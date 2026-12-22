//! S4 사람 명령 계약. S2의 가짜 실행 손으로 실제 예약과 효과 직전 재검사를 확인한다.

use super::super::album_change::handle;
use super::*;
use crate::audit::AuditRecord;

fn observed(dir: Option<std::path::PathBuf>) -> (H, mpsc::Receiver<AuditRecord>, mpsc::Receiver<Value>) {
    let (audit, audits) = mpsc::channel();
    let (emit, events) = mpsc::channel();
    let h = harness_observed(
        dir,
        Arc::new(move |_, v| {
            emit.send(v).unwrap();
        }),
        Some(audit),
    );
    audits.try_iter().for_each(drop);
    events.try_iter().for_each(drop);
    (h, audits, events)
}

fn next(h: &H) -> Value {
    let a = h.run().album.unwrap();
    json!({"members": a.members.iter().map(|m| json!({"artist": m.artist, "grade": m.grade,
        "allowedCommands": m.allowed_commands})).collect::<Vec<_>>(),
        "accept": a.accept, "verifyAuto": a.verify_auto, "planTools": a.plan_tools, "wakeMax": a.wake_max, "autoMerge": a.auto_merge})
}

fn change(h: &H, next: Value, widen: bool, confirmed: bool) -> Result<Value, OrchError> {
    let mut b = json!({"runId": h.id, "expectRev": h.run().album.unwrap().rev, "next": next});
    if widen {
        b["riskConfirmed"] = json!(confirmed);
    }
    handle(
        if widen {
            "orchestration_album_widen"
        } else {
            "orchestration_album_set"
        },
        b,
        &h.o,
    )
}

fn verify(h: &H) {
    h.edit(|r| {
        r.verify = Some(
            serde_json::from_value(json!({"command": "사람의 고정 검증",
        "commandSha": "고정", "timeoutMinutes": 10, "autoRun": false,
        "keepDirs": [], "cacheKeyFiles": [], "extraEnvNames": []}))
            .unwrap(),
        )
    });
}

#[test]
fn album_set_rejects_widening() {
    type Edit = fn(&mut Value);
    let cases: &[Edit] = &[
        |a| a["members"][0]["grade"] = json!("full"),
        |a| a["members"][0]["allowedCommands"] = json!(["cargo test"]),
        |a| a["verifyAuto"] = json!(true),
        |a| a["planTools"] = json!(true),
        |a| a["autoMerge"] = json!(true),
        |a| a["wakeMax"] = json!(31),
        |a| a["accept"]["require"] = json!([]),
        |a| a["accept"]["require"][0]["passes"] = json!(1),
        |a| a["accept"]["maxRework"] = json!(4),
    ];
    for edit in cases {
        let (h, audits, events) = observed(None);
        verify(&h);
        h.edit(|r| {
            r.album.as_mut().unwrap().accept.require.push(AcceptRule {
                role: JUDGE.into(),
                passes: 2,
            })
        });
        let before = serde_json::to_value(h.run()).unwrap();
        let mut a = next(&h);
        edit(&mut a);
        assert_eq!(change(&h, a, false, false).unwrap_err().code, "widens");
        assert_eq!(serde_json::to_value(h.run()).unwrap(), before);
        assert!(audits.try_recv().is_err() && events.try_recv().is_err());
    }
}

/// 자동 병합 — 검증 명령이 있어야 켜진다(서버 판정) · 칸을 빼면 꺼짐(좁힘 · `_set` 으로 된다).
#[test]
fn auto_merge_needs_a_verify_command_and_turns_off_by_omission() {
    let h = harness();
    let mut a = next(&h);
    a["autoMerge"] = json!(true);
    assert_eq!(change(&h, a.clone(), true, true).unwrap_err().code, "no-verify-command");
    assert!(!h.run().album.unwrap().auto_merge);
    verify(&h);
    assert_eq!(change(&h, a, true, true).unwrap()["widened"], true);
    assert!(h.run().album.unwrap().auto_merge);
    let mut off = next(&h);
    off.as_object_mut().unwrap().remove("autoMerge");
    assert_eq!(change(&h, off, false, false).unwrap()["widened"], false);
    assert!(!h.run().album.unwrap().auto_merge);
}

#[test]
fn album_widen_requires_risk_confirm() {
    for feature in ["full", "verifyAuto", "planTools", "autoMerge"] {
        let h = harness();
        verify(&h);
        let mut a = next(&h);
        if feature == "full" {
            a["members"][0]["grade"] = json!("full");
        } else {
            a[feature] = json!(true);
        }
        assert_eq!(change(&h, a.clone(), true, false).unwrap_err().code, "risk-not-confirmed");
        assert_eq!(h.run().album.unwrap().rev, 1);
        assert_eq!(change(&h, a, true, true).unwrap()["rev"], 2);
        assert_eq!(h.run().album.unwrap().risk_confirmed_at, Some(1_000_000));
        // 확인한 위험을 남기고 다른 칸을 좁히는 것은 ALLOW로 된다.
        let mut a = next(&h);
        a["wakeMax"] = json!(0);
        assert_eq!(change(&h, a, false, false).unwrap()["rev"], 3);
        assert_eq!(h.run().album.unwrap().risk_confirmed_at, Some(1_000_000));
    }
}

#[test]
fn album_rev_conflict() {
    let (h, audits, events) = observed(None);
    let a = next(&h);
    let b = json!({"runId": h.id, "expectRev": 1, "next": a});
    assert_eq!(handle("orchestration_album_set", b.clone(), &h.o).unwrap()["rev"], 2);
    let before = serde_json::to_value(h.run()).unwrap();
    audits.try_iter().for_each(drop);
    events.try_iter().for_each(drop);
    // 충돌을 구성 검사보다 먼저 돌려준다.
    let mut stale = b;
    stale["next"]["members"][0]["artist"] = json!("없음");
    assert_eq!(handle("orchestration_album_set", stale, &h.o).unwrap_err().code, "album-changed");
    assert_eq!(serde_json::to_value(h.run()).unwrap(), before);
    assert!(audits.try_recv().is_err() && events.try_recv().is_err());
}

#[test]
fn album_change_rejects_ended_and_orphaned() {
    for (state, code) in [
        (RunState::Done, "run-stopped"),
        (RunState::Stopped, "run-stopped"),
        (RunState::Orphaned, "run-orphaned"),
    ] {
        let h = harness();
        h.edit(|r| r.state = state);
        assert_eq!(change(&h, next(&h), true, true).unwrap_err().code, code);
        assert_eq!(
            handle("orchestration_rename_album", json!({"runId": h.id, "name": "새 이름"}), &h.o)
                .unwrap_err()
                .code,
            code
        );
    }
    for state in [RunState::Running, RunState::Paused, RunState::Stopping] {
        let h = harness();
        h.edit(|r| r.state = state);
        change(&h, next(&h), false, false).unwrap();
        assert_eq!(h.run().state, state);
    }
}

#[test]
fn album_change_rejects_invalid_limits_and_verify_metadata() {
    let h = harness();
    verify(&h);
    let before = serde_json::to_value(h.run()).unwrap();
    for (key, value) in [
        // 검증 칸은 받지만 해시 · 자동 실행 · 모르는 칸은 몸에 들어올 수 없다(해시는 서버가 짓는다).
        ("verify", json!({"command": "모델 글", "commandSha": "가짜"})),
        ("verify", json!({"command": "모델 글", "autoRun": true})),
        ("verify", json!({"command": "한 줄\n두 줄"})),
        ("verify", json!({"timeoutMinutes": 5})),
        ("command", json!("모델 글")),
        ("limits", json!({"turnMinutes": 999})),
        ("turnMinutes", json!(999)),
        ("rev", json!(999)),
        ("riskConfirmed", json!(true)),
        ("members", Value::Null),
    ] {
        let mut a = next(&h);
        a[key] = value;
        assert_eq!(change(&h, a, true, true).unwrap_err().code, "bad-args", "{key}");
        assert_eq!(serde_json::to_value(h.run()).unwrap(), before);
    }
    for key in ["members", "accept", "verifyAuto", "planTools", "wakeMax"] {
        let mut a = next(&h);
        a.as_object_mut().unwrap().remove(key);
        assert_eq!(change(&h, a, false, false).unwrap_err().code, "bad-args");
    }
    let mut a = next(&h);
    a["wakeMax"] = json!(0);
    change(&h, a, false, false).unwrap();
    let after = serde_json::to_value(h.run()).unwrap();
    assert_eq!(after["verify"], before["verify"]);
    assert_eq!(after["limits"], before["limits"]);
}

#[test]
fn album_change_validates_members_and_rules() {
    let h = harness();
    for (key, value, want) in [
        ("wakeMax", json!(201), "bad-args"),
        ("verifyAuto", json!(true), "no-verify-command"),
        ("members", json!([{"artist": "a-12345678", "grade": "edit"}]), "unknown-role"),
        ("members", json!([{"artist": JUDGE, "grade": "edit"}]), "bad-args"),
        (
            "members",
            json!([{"artist": WRITE, "grade": "edit", "allowedCommands": ["x(*)"]}]),
            "bad-args",
        ),
        (
            "members",
            json!([{"artist": WRITE, "grade": "read"}, {"artist": WRITE, "grade": "read"}]),
            "bad-args",
        ),
        (
            "accept",
            json!({"require": [{"role": WRITE, "passes": 1}], "maxRework": 3}),
            "bad-args",
        ),
        (
            "accept",
            json!({"require": [{"role": JUDGE, "passes": 0}], "maxRework": 3}),
            "bad-args",
        ),
    ] {
        let mut a = next(&h);
        a[key] = value;
        assert_eq!(change(&h, a, true, true).unwrap_err().code, want, "{key}");
        assert_eq!(h.run().album.unwrap().rev, 1);
    }
}

#[test]
fn limits_extend_from_start_and_resume_wakes_the_live_coordinator() {
    use std::sync::atomic::{AtomicU64, Ordering};
    use super::super::wake::{Due, BATCH_MS};
    let clock = Arc::new(AtomicU64::new(1_000_000));
    let c = clock.clone();
    let h = harness_with_clock(None, Arc::new(|_, _| {}), None, Arc::new(move || c.load(Ordering::SeqCst)));
    let start = h.run().created_at;
    clock.store(start + 121 * 60_000, Ordering::SeqCst);
    h.o.tick();
    assert_eq!(h.run().pause_reason.as_deref(), Some("coordination-limit"));
    // 원격 ALLOW인 _set과 재개만으로는 시간 한도를 풀 수 없다.
    assert_eq!(change(&h, with_limits(&h, 480), false, false).unwrap_err().code, "widens");
    assert_eq!(h.o.resume(&h.id).unwrap_err().code, "limit-reached");
    assert!(h.spawn(WRITE, "paused").unwrap_err().contains("스웜 권한"));
    for (minutes, code) in [(119, "deadline-passed"), (121, "deadline-passed"), (481, "bad-args")] {
        let n = with_limits(&h, minutes);
        assert_eq!(change(&h, n, true, false).unwrap_err().code, code);
        assert_eq!(h.run().album.unwrap().rev, 1);
    }
    change(&h, with_limits(&h, 480), true, false).unwrap();
    let run = h.run();
    assert_eq!(run.coordination_deadline_at, start + 480 * 60_000);
    assert_eq!(run.execution_deadline_at, start + 510 * 60_000);
    assert_eq!(run.state, RunState::Paused);
    h.o.resume(&h.id).unwrap();
    assert_eq!(h.run().state, RunState::Running);
    let seat = h.o.lock().runs[&h.id].coordinator.as_ref().unwrap().1.clone();
    assert!(matches!(h.o.wake_check(&seat, true, None, None), Due::At(_)));
    clock.fetch_add(BATCH_MS, Ordering::SeqCst);
    assert!(h.o.wake_reserve(&seat, None, None).unwrap().text.contains("resumed"));
}

fn with_limits(h: &H, minutes: u32) -> Value {
    let mut body = next(h);
    let l = h.run().limits;
    body["limits"] = json!({"maxConcurrentWorkers": l.max_concurrent_workers, "maxTotalWorkers": l.max_total_workers,
        "turnMinutes": l.turn_minutes, "maxReviews": l.max_reviews, "coordinationMinutes": minutes});
    body
}

#[test]
fn mixed_limit_changes_require_widen_against_the_current_limits() {
    let h = harness();
    assert_eq!(change(&h, with_limits(&h, 60), false, false).unwrap()["widened"], false);
    let before = h.run().limits;
    // 시작 때보다 낮아도 현재 60분보다 길다. 다른 칸을 함께 줄여도 전체가 넓힘이다.
    let mut mixed = with_limits(&h, 90);
    mixed["limits"]["maxTotalWorkers"] = json!(before.max_total_workers - 1);
    assert_eq!(change(&h, mixed.clone(), false, false).unwrap_err().code, "widens");
    assert_eq!(h.run().limits, before);
    assert_eq!(change(&h, mixed, true, false).unwrap()["widened"], true);
    let after = h.run().limits;
    assert_eq!((after.coordination_minutes, after.max_total_workers), (90, before.max_total_workers - 1));
}

#[test]
fn limits_are_human_only_and_survive_reload_and_the_next_swarm() {
    let dir = std::env::temp_dir().join(format!("aynx-limits-{}", new_id("run").unwrap()));
    std::fs::create_dir_all(&dir).unwrap();
    let (h, audits, _events) = observed(Some(dir.clone()));
    for (key, raised) in [("maxConcurrentWorkers", 7), ("maxTotalWorkers", 21), ("maxReviews", 3), ("turnMinutes", 74), ("coordinationMinutes", 121)] {
        let mut n = with_limits(&h, 100);
        n["limits"][key] = json!(raised);
        assert_eq!(change(&h, n, false, false).unwrap_err().code, "widens");
    }
    let mut n = with_limits(&h, 240);
    n["limits"]["maxTasks"] = json!(1000);
    assert_eq!(change(&h, n, true, false).unwrap_err().code, "bad-args");
    let mut n = with_limits(&h, 240);
    n["limits"]["maxReviews"] = json!(12);
    n["limits"]["maxTotalWorkers"] = json!(30);
    n["limits"]["turnMinutes"] = json!(80);
    assert_eq!(change(&h, n, true, false).unwrap()["widened"], true);
    let entry = audits.try_iter().find(|a| a.event == "album_changed").unwrap();
    let limit = entry.orchestration.unwrap().limits.unwrap();
    assert_eq!((limit.coordination_minutes, limit.max_total_workers), (240, 30));
    assert_eq!((limit.max_reviews, limit.turn_minutes), (12, 80));
    let mut old = serde_json::to_value(limit).unwrap();
    for key in ["maxReviews", "turnMinutes"] {
        old.as_object_mut().unwrap().remove(key).unwrap();
    }
    let old: crate::audit::AuditLimits = serde_json::from_value(old).unwrap();
    assert_eq!((old.max_reviews, old.turn_minutes), (0, 0));
    h.o.flush_saves();
    let saved = super::super::persist::load_orphans(&dir, |_, e| panic!("{e}")).pop().unwrap();
    assert_eq!(saved.limits, h.run().limits);
    assert_eq!(saved.execution_deadline_at, h.run().execution_deadline_at);
    let artists = inputs().artists.unwrap();
    let last = h.o.last_album(&saved.repo, &artists);
    let tile = super::super::album_tile::build(&artists, &last, &[], AlbumMode::Ask, Vec::new()).unwrap();
    assert_eq!(tile.input.validate(1).unwrap().1, saved.limits);
    drop(h);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn limits_cannot_revive_expired_or_stopping_runs() {
    for stopping in [false, true] {
        let h = harness();
        h.edit(|run| {
            if stopping {
                run.state = RunState::Stopping;
            } else {
                run.execution_deadline_at = 1_000_000;
            }
        });
        assert_eq!(change(&h, with_limits(&h, 480), true, false).unwrap_err().code, "run-stopped");
    }
}

#[test]
fn raising_reviews_reopens_the_budget() {
    let h = harness();
    let report = h.reported();
    let mut n = with_limits(&h, 120);
    n["limits"]["maxReviews"] = json!(1);
    change(&h, n, false, false).unwrap();
    let first = h.spawn(JUDGE, "first").unwrap();
    h.job();
    h.finish_judge(first["attemptId"].as_str().unwrap(), &report, ReviewVerdict::Pass);
    assert!(h.spawn(JUDGE, "exhausted").unwrap_err().contains("maxReviews"));
    assert!(h.o.notices_view().as_array().unwrap().iter().any(|n| n["detail"] == "maxReviews"));
    let mut n = with_limits(&h, 120);
    n["limits"]["maxReviews"] = json!(2);
    change(&h, n, true, false).unwrap();
    h.spawn(JUDGE, "second").unwrap();
    assert_eq!(h.run().review_count(), 2);
}

#[test]
fn shrinking_below_usage_preserves_turns_and_raising_reopens_slots() {
    let h = harness();
    let a = h.spawn(WRITE, "first").unwrap()["attemptId"].as_str().unwrap().to_string();
    let first = h.job();
    let spawn = |id: &str| {
        let task = h.call("create_task", json!({"requestId": format!("task-{id}"), "title": id, "goal": "작업"})).unwrap();
        h.call("spawn_worker", json!({"requestId": id, "taskId": task["task"]["id"], "role": WRITE}))
    };
    let b = spawn("second").unwrap()["attemptId"].as_str().unwrap().to_string();
    let _second = h.job();
    let mut n = with_limits(&h, 90);
    n["limits"]["maxConcurrentWorkers"] = json!(1);
    n["limits"]["maxTotalWorkers"] = json!(1);
    n["limits"]["turnMinutes"] = json!(10);
    assert_eq!(change(&h, n, false, false).unwrap()["widened"], false);
    assert_eq!(first.turn.turn_minutes, 73);
    assert_eq!(h.run().live_workers(), 2);
    assert!(spawn("concurrent").unwrap_err().contains("maxConcurrentWorkers"));
    let limits = || {
        h.o.notices_view().as_array().unwrap().iter().filter(|n| n["kind"] == "limit")
            .map(|n| n["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
    };
    assert!(limits().is_empty());
    h.idle(&a);
    h.idle(&b);
    assert!(spawn("total").unwrap_err().contains("maxTotalWorkers"));
    let ids = limits();
    assert_eq!(ids.len(), 1);
    assert_eq!(h.o.notices_ack(&ids), 1);
    assert!(spawn("again").unwrap_err().contains("maxTotalWorkers"));
    assert!(limits().is_empty());
    let mut n = with_limits(&h, 90);
    n["limits"]["maxTotalWorkers"] = json!(2);
    change(&h, n, true, false).unwrap();
    assert!(spawn("two").unwrap_err().contains("maxTotalWorkers"));
    assert_eq!(limits().len(), 1);
    assert_ne!(limits(), ids);
    let mut n = with_limits(&h, 90);
    n["limits"]["maxTotalWorkers"] = json!(3);
    change(&h, n, true, false).unwrap();
    spawn("third").unwrap();
    assert_eq!(h.job().turn.turn_minutes, 10);
}

#[test]
fn album_change_applies_next_turn() {
    let h = harness();
    verify(&h);
    let a = h.spawn(WRITE, "first").unwrap()["attemptId"].as_str().unwrap().to_string();
    let running = h.job();
    let gen = h.run().gen;
    let mut n = next(&h);
    n["members"][0]["grade"] = json!("full");
    n["members"][0]["allowedCommands"] = json!(["cargo check"]);
    n["verifyAuto"] = json!(true);
    n["planTools"] = json!(true);
    n["wakeMax"] = json!(31);
    n["accept"]["require"] = json!([{"role": JUDGE, "passes": 1}]);
    change(&h, n, true, true).unwrap();
    assert_eq!(h.run().gen, gen, "구성 rev는 조정자 세대가 아니다");
    assert_eq!(running.turn.role.grade, Grade::Edit);
    assert!(running.turn.role.allowed_commands.is_empty(), "이미 도는 턴은 그대로");
    assert_eq!(h.o.turn_preflight(&h.id, &a).unwrap().unwrap().0.grade, Grade::Full);
    assert!(h.o.unattended_verify_ok(&h.id).is_ok());
    assert!(h.o.album_verify_preflight(&h.id, true).is_ok());
    let r = h.run();
    assert_eq!(
        album::accept_gate(&r, &inputs(), &r.tasks[0], Reviewer::Coordinator)
            .unwrap_err()
            .code,
        "accept-rule-unmet"
    );
    assert_eq!(
        h.o.album_producer_policy("pc-album-test").unwrap().unwrap(),
        ("C:/repo".into(), true, 31)
    );
    let task = h
        .call("create_task", json!({"requestId": "full-task", "title": "넓힌 뒤", "goal": "작업"}))
        .unwrap();
    let spawned = h
        .call(
            "spawn_worker",
            json!({"requestId": "full-spawn", "taskId": task["task"]["id"], "role": WRITE}),
        )
        .unwrap();
    let full_spawn = h.job();
    assert_eq!(full_spawn.turn.role.grade, Grade::Full);
    assert_eq!(full_spawn.turn.role.allowed_commands, ["cargo check"]);
    h.idle(spawned["attemptId"].as_str().unwrap());
    h.idle(&a);
    h.resume(&a, "full-turn").unwrap();
    let full = h.job();
    assert_eq!(full.turn.role.grade, Grade::Full);
    assert_eq!(full.turn.role.allowed_commands, ["cargo check"]);
    let mut n = next(&h);
    n["members"][0]["grade"] = json!("edit");
    n["members"][0]["allowedCommands"] = json!([]);
    n["verifyAuto"] = json!(false);
    n["planTools"] = json!(false);
    n["wakeMax"] = json!(0);
    change(&h, n, false, false).unwrap();
    assert_eq!(full.turn.role.grade, Grade::Full);
    let (fresh, minutes) = h.o.turn_preflight(&h.id, &a).unwrap().unwrap();
    assert_eq!(fresh.grade, Grade::Edit);
    assert!(fresh.allowed_commands.is_empty());
    assert_eq!(minutes, 73);
    assert_eq!(h.o.unattended_verify_ok(&h.id), Err("confirm-required"));
    assert_eq!(h.o.album_verify_preflight(&h.id, true), Err("confirm-required"));
    assert_eq!(
        h.o.album_producer_policy("pc-album-test").unwrap().unwrap(),
        ("C:/repo".into(), false, 0)
    );
    h.idle(&a);
    h.resume(&a, "edit-turn").unwrap();
    assert_eq!(h.job().turn.role.grade, Grade::Edit);
    h.idle(&a);
    // 다음 spawn_worker도 현재 rev를 읽는다.
    let t = h
        .call("create_task", json!({"requestId": "second-task", "title": "다음", "goal": "작업"}))
        .unwrap();
    h.call(
        "spawn_worker",
        json!({"requestId": "second-spawn", "taskId": t["task"]["id"], "role": WRITE}),
    )
    .unwrap();
    assert_eq!(h.job().turn.role.grade, Grade::Edit);
    let mut n = next(&h);
    n["members"][0]["grade"] = json!("read");
    change(&h, n, false, false).unwrap();
    assert_eq!(h.o.turn_preflight(&h.id, &a).unwrap_err().code, "role-read-only");
    assert_eq!(code(h.resume(&a, "read-turn")), "role-read-only");
    let mut n = next(&h);
    n["members"].as_array_mut().unwrap().remove(0);
    change(&h, n, false, false).unwrap();
    assert_eq!(h.o.turn_preflight(&h.id, &a).unwrap_err().code, "role-removed");
    assert_eq!(code(h.resume(&a, "removed-turn")), "role-removed");
    // 수락 규칙을 넓힘 명령으로 풀면 바로 다음 판정은 통과한다.
    let mut n = next(&h);
    n["accept"]["require"] = json!([]);
    change(&h, n, true, false).unwrap();
    let r = h.run();
    assert!(album::accept_gate(&r, &inputs(), &r.tasks[0], Reviewer::Coordinator).is_ok());
}

#[test]
fn album_audit_no_text() {
    let dir = std::env::temp_dir().join(format!("aynx-s4-{}", new_id("run").unwrap()));
    std::fs::create_dir_all(&dir).unwrap();
    let (h, audits, events) = observed(Some(dir.clone()));
    verify(&h);
    let mut n = next(&h);
    n["members"][0]["allowedCommands"] = json!(["비밀 아닌 허용 명령"]);
    n["planTools"] = json!(true);
    let result = change(&h, n, true, true).unwrap();
    let records: Vec<_> = audits.try_iter().filter(|a| a.event == "album_changed").collect();
    assert_eq!(records.len(), 1);
    let detail = serde_json::to_value(records[0].orchestration.as_ref().unwrap()).unwrap();
    assert_eq!(
        detail,
        json!({"gen": 1, "actor": "human", "rev": 2, "widened": true,
        "members": [{"artist": WRITE, "grade": "edit"}, {"artist": JUDGE, "grade": "read"}],
        "allowedCommands": 1, "verifyAuto": false, "planTools": true, "autoMerge": false, "wakeMax": 30})
    );
    let text = serde_json::to_string(&records[0]).unwrap();
    for body in ["비밀 아닌 허용 명령", "사람의 고정 검증", "지금 지침", "앨범 시험", "현재"] {
        assert!(!text.contains(body), "{body}");
    }
    assert_eq!(
        events.try_iter().collect::<Vec<_>>(),
        [json!({"runId": h.id, "seq": result["latestSeq"]})]
    );
    let r = h.run();
    let line = r.log.last().unwrap();
    assert_eq!(line.actor, Actor::Human);
    assert_eq!(line.action, "album_changed");
    assert_eq!(line.outcome, "rev 2");
    assert!(line.target.is_none());
    h.o.flush_saves();
    let saved: Value = serde_json::from_slice(&std::fs::read(dir.join(super::super::persist::file_name(&h.id))).unwrap()).unwrap();
    assert_eq!(saved["run"]["album"]["rev"], 2);
    assert_eq!(
        saved["run"]["album"]["members"][0]["allowedCommands"],
        json!(["비밀 아닌 허용 명령"])
    );
    assert_eq!(
        h.o.run_detail_fresh(&h.id).unwrap()["album"]["members"][0]["allowedCommands"],
        json!(["비밀 아닌 허용 명령"])
    );
    assert_eq!(h.call("get_run", json!({})).unwrap()["album"], json!({"rev": 2}));
    drop(h);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn album_changed_wakes_from_human_ledger() {
    use std::sync::atomic::{AtomicU64, Ordering};
    let clock = Arc::new(AtomicU64::new(1_000_000));
    let c = clock.clone();
    let h = harness_with_clock(None, Arc::new(|_, _| {}), None, Arc::new(move || c.load(Ordering::SeqCst)));
    let from = h.run().seq;
    let mut n = next(&h);
    n["members"][0]["grade"] = json!("read");
    change(&h, n, false, false).unwrap();
    let r = h.run();
    let note = super::super::wake::WakeNote::build(&r, from, r.seq).unwrap();
    assert_eq!(note.items.len(), 1);
    assert_eq!(note.items[0].what.word(), "album-changed");
    assert_eq!(note.items[0].seq, r.seq);
    assert!(note.items[0].task.is_none() && note.items[0].attempt.is_none());
    let text = super::super::wake::wake_text(&note);
    assert!(text.contains("album-changed"));
    assert!(!text.contains("rev 2") && !text.contains("앨범 시험"));
    assert!(super::super::wake::parse_wake_note(&text).is_some());
    let seat = h.o.lock().runs[&h.id].coordinator.as_ref().unwrap().1.clone();
    assert_eq!(
        h.o.wake_check(&seat, true, None, None),
        super::super::wake::Due::At(1_000_000 + super::super::wake::BATCH_MS)
    );
    clock.fetch_add(super::super::wake::BATCH_MS, Ordering::SeqCst);
    assert_eq!(h.o.wake_check(&seat, true, None, None), super::super::wake::Due::Now);
    let wake = h.o.wake_reserve(&seat, None, None).unwrap();
    assert!(wake.text.contains("album-changed"));
    assert_eq!(h.run().wakes.last().unwrap().items[0].what, "album-changed");
}

#[test]
fn album_rename_human_only_and_name_rules() {
    let (h, audits, events) = observed(None);
    let before = h.run().album.unwrap();
    for bad in ["".into(), "   ".into(), "a\nb".into(), "a\0b".into(), "가".repeat(81)] {
        assert_eq!(
            handle("orchestration_rename_album", json!({"runId": h.id, "name": bad}), &h.o)
                .unwrap_err()
                .code,
            "bad-args"
        );
    }
    for name in ["가".repeat(80), "  새 앨범  ".into()] {
        let result = handle("orchestration_rename_album", json!({"runId": h.id, "name": name}), &h.o).unwrap();
        assert_eq!(result["name"], name.trim());
        assert_eq!(h.run().name, name.trim());
        let line = h.run().log.pop().unwrap();
        assert_eq!(line.actor, Actor::Human);
        assert_eq!(line.action, "album_renamed");
        assert_eq!(line.outcome, "renamed");
    }
    assert_eq!(
        serde_json::to_value(h.run().album.unwrap()).unwrap(),
        serde_json::to_value(before).unwrap()
    );
    assert_eq!(events.try_iter().count(), 2);
    assert!(audits.try_recv().is_err(), "이름 본문을 감사에 더하지 않는다");
}

#[test]
fn album_config_has_no_mcp_writer() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = vec![root.join("mcp.rs")];
    files.extend(
        std::fs::read_dir(root.join("mcp"))
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "rs")),
    );
    files.extend(
        [
            "server/ai.rs",
            "server/serve.rs",
            "orchestration/tools.rs",
            "orchestration/ops.rs",
            "server/orchestration_proxy.rs",
        ]
        .map(|p| root.join(p)),
    );
    let commands = ["orchestration_album_widen", "orchestration_album_set", "orchestration_rename_album", "orchestration_album_allow_remove"];
    for path in files {
        let src = std::fs::read_to_string(&path).unwrap();
        for writer in [
            "album_widen",
            "album_set",
            "rename_album",
            "album_allow_remove",
            "change_album",
            "start_album_core",
            "artist_set",
            "artist_remove",
            "write_artists",
        ] {
            assert!(!src.contains(writer), "{}: {writer}", path.display());
        }
    }
    let lib = include_str!("../lib.rs");
    let h = harness();
    for cmd in commands {
        assert_eq!(lib.matches(cmd).count(), 1);
        // 목록 판정과 실제 디스패치를 모든 MCP 역할에서 함께 확인한다.
        let callers = [
            h.caller.clone(), Caller::Global, Caller::SideChat { chat: "side".into() },
            Caller::Tile { stream: "tile".into() },
            Caller::Producer { chat: "pc-writer".into(), proc: crate::server::chat_proc::ProcId::next() },
            Caller::Worker { run_id: h.id.clone(), gen: 1, attempt_id: "worker".into() },
            Caller::Reviewer { run_id: h.id.clone(), gen: 1, attempt_id: "judge".into() },
        ];
        for caller in &callers {
            assert!(!super::super::is_tool_for(caller, cmd));
            let request = json!({"runId": h.id, "expectRev": 1, "next": with_limits(&h, 240), "riskConfirmed": true});
            let e = h.o.call_tool(caller, cmd, Some(&request)).unwrap_err();
            assert!(e.contains("Unknown tool"), "{cmd}: {e}");
        }
        assert!(!super::super::preallowed_tools().any(|name| name == cmd));
        assert_eq!(
            crate::server::ipc::frame::required_grade(cmd),
            Some(crate::server::ipc::Grade::Write)
        );
        assert!(crate::server::producer::is_producer_op(cmd));
    }
    assert!(!crate::server::producer::is_producer_op("producer_tile_album_basic"));
    assert_eq!(crate::server::ipc::frame::required_grade("producer_tile_album_basic"), None);
}

#[test]
fn album_change_reads_artists_outside_lock_and_preserves_joins() {
    let h = harness();
    let n = next(&h);
    let id = h.id.clone();
    let o = Arc::new(h.o);
    let weak = Arc::downgrade(&o);
    o.set_album_source(Arc::new(move |_| {
        assert!(
            weak.upgrade().unwrap().inner.try_lock().is_ok(),
            "아티스트 목록은 Run 잠금 밖에서 읽는다"
        );
        inputs()
    }));
    handle("orchestration_album_set", json!({"runId": id, "expectRev": 1, "next": n}), &o).unwrap();
    assert_eq!(o.lock().runs[&id].run.album.as_ref().unwrap().members[0].joined_rev, 1);
    let mut removed = n.clone();
    removed["members"].as_array_mut().unwrap().remove(0);
    handle("orchestration_album_set", json!({"runId": id, "expectRev": 2, "next": removed}), &o).unwrap();
    let mut rejoined = n;
    rejoined["members"][0]["grade"] = json!("read");
    handle(
        "orchestration_album_set",
        json!({"runId": id, "expectRev": 3, "next": rejoined}),
        &o,
    )
    .unwrap();
    let a = o.lock().runs[&id].run.album.clone().unwrap();
    assert_eq!(a.members[0].joined_rev, 4);
    assert_eq!(a.members[0].name, format!("현재 {WRITE}"));
    assert_eq!(a.members[1].joined_rev, 1);
}

#[test]
fn album_rev_conflict_serializes_writers() {
    let (h, audits, events) = observed(None);
    let n = next(&h);
    let id = h.id.clone();
    let o = Arc::new(h.o);
    let readers = Arc::new(std::sync::Barrier::new(2));
    o.set_album_source(Arc::new(move |_| {
        readers.wait();
        inputs()
    }));
    let handles: Vec<_> = [0, 1]
        .into_iter()
        .map(|cap| {
            let o = o.clone();
            let mut n = n.clone();
            n["wakeMax"] = json!(cap);
            let id = id.clone();
            std::thread::spawn(move || handle("orchestration_album_set", json!({"runId": id, "expectRev": 1, "next": n}), &o))
        })
        .collect();
    let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(results.into_iter().find_map(Result::err).unwrap().code, "album-changed");
    assert_eq!(o.lock().runs[&id].run.album.as_ref().unwrap().rev, 2);
    assert_eq!(audits.try_iter().count(), 1);
    assert_eq!(events.try_iter().count(), 1);
}

// ---------------------------------------------------------------------------
// 4b — [앨범 권한] 의 검증 칸(첫 검증 전까지 사람이 정하고 바꾼다)
// ---------------------------------------------------------------------------

fn with_verify(h: &H, v: Value) -> Value {
    let mut a = next(h);
    a["verify"] = v;
    a
}

/// 잠금 전 — 넣기 · 바꾸기 · 시한 늘리기 · 환경 이름 더하기는 넓힘(`_set` 은 `widens` · `_widen` 은 위험 확인), 시한 줄이기 · 지우기는 좁힘.
/// 해시는 서버가 다시 짓고 감사에는 길이 · 해시만 간다.
#[test]
fn verify_set_before_first_verification_is_a_widening() {
    let (h, audits, _events) = observed(None);
    assert!(h.run().verify.is_none());
    let put = with_verify(&h, json!({"command": "npm test", "timeoutMinutes": 5}));
    assert_eq!(change(&h, put.clone(), false, false).unwrap_err().code, "widens");
    assert_eq!(change(&h, put.clone(), true, false).unwrap_err().code, "risk-not-confirmed");
    assert!(h.run().verify.is_none() && h.run().album.unwrap().rev == 1);
    let r = change(&h, put, true, true).unwrap();
    assert_eq!(r["widened"], true);
    let v = h.run().verify.unwrap();
    assert_eq!((v.command.as_str(), v.timeout_minutes, v.auto_run), ("npm test", 5, false));
    assert_eq!(v.command_sha, super::super::verify::sha256_hex(b"npm test"));
    let rec: Vec<_> = audits.try_iter().filter(|a| a.event == "album_changed").collect();
    let detail = serde_json::to_value(rec[0].orchestration.as_ref().unwrap()).unwrap();
    assert_eq!((detail["commandLen"].clone(), detail["commandSha"].clone()), (json!(8), json!(v.command_sha)));
    assert!(!serde_json::to_string(&rec[0]).unwrap().contains("npm test"), "감사에 글자 없음");
    // 바꾸기 · 시한 늘리기 · 환경 이름 더하기 · 보존 폴더 더하기 = 넓힘
    for (body, what) in [
        (json!({"command": "npm ci && npm test", "timeoutMinutes": 5}), "명령 바꾸기"),
        (json!({"command": "npm test", "timeoutMinutes": 6}), "시한 늘리기"),
        (json!({"command": "npm test", "timeoutMinutes": 5, "extraEnvNames": ["NODE_ENV"]}), "환경 이름"),
        (json!({"command": "npm test", "timeoutMinutes": 5, "keepDirs": ["node_modules"]}), "보존 폴더"),
    ] {
        assert_eq!(change(&h, with_verify(&h, body.clone()), false, false).unwrap_err().code, "widens", "{what}");
        assert_eq!(change(&h, with_verify(&h, body), true, false).unwrap_err().code, "risk-not-confirmed", "{what}");
    }
    // 같은 값은 바뀐 것이 아니다 · 시한 줄이기는 좁힘(`_set`)
    assert_eq!(change(&h, with_verify(&h, json!({"command": "npm test", "timeoutMinutes": 5})), false, false).unwrap()["widened"], false);
    assert_eq!(change(&h, with_verify(&h, json!({"command": "npm test", "timeoutMinutes": 2})), false, false).unwrap()["widened"], false);
    assert_eq!(h.run().verify.unwrap().timeout_minutes, 2);
    // 자동 병합은 같은 몸의 새 검증 명령으로 판정한다
    let mut on = with_verify(&h, json!({"command": "npm test", "timeoutMinutes": 2}));
    on["autoMerge"] = json!(true);
    assert_eq!(change(&h, on, true, true).unwrap()["widened"], true);
    // 지우기는 좁힘이지만 자동 병합이 켜진 채면 `no-verify-command`
    let mut gone = with_verify(&h, json!({"command": "  "}));
    let keep_on = gone.clone();
    assert_eq!(keep_on["autoMerge"], true);
    assert_eq!(change(&h, keep_on, true, true).unwrap_err().code, "no-verify-command");
    gone["autoMerge"] = json!(false);
    assert_eq!(change(&h, gone, false, false).unwrap()["widened"], false);
    assert!(h.run().verify.is_none());
}

fn job(phase: &str, extra: Value) -> IntegrationJob {
    let mut j = json!({"jobId": "job-1", "taskId": "t", "gen": 1, "taskVersion": 1, "attemptId": "a", "reportId": "r",
        "reportCommit": "c", "phase": phase, "requestId": "q", "by": "coordinator", "startedAt": 1});
    for (k, v) in extra.as_object().unwrap() {
        j[k] = v.clone();
    }
    serde_json::from_value(j).unwrap()
}

/// 첫 검증이 서면(대기 · 실행 · 끝 · 덮어쓰기) 검증 칸은 `verify-locked` — 같은 값을 다시 보내거나 칸을 빼는 몸은 받는다.
/// 검증 없이 지나간 통합 작업은 잠그지 않는다.
#[test]
fn verify_locked_after_first_verification() {
    let approval = json!({"by": "human", "candidate": "c", "commandSha": "고정", "old": "o", "at": 1});
    let result = json!({"verifyId": "v", "jobId": "job-1", "candidate": "c", "commandSha": "고정", "envPolicy": "allow-v1", "hermetic": true,
        "exitCode": 1, "outcome": "fail", "durationMs": 1, "outBytes": 0, "tailSha256": "", "approvedBy": "human", "at": 2});
    for (phase, extra) in [
        ("awaiting-approval", json!({"awaitingAt": 1})),
        ("verifying", json!({"approval": approval})),
        ("aborted", json!({"approval": approval, "verify": result})),
        ("integrated", json!({"override": {"failedJobId": "j0", "verifyId": "v", "candidate": "c", "old": "o", "by": "human", "at": 1}})),
    ] {
        let h = harness();
        verify(&h);
        let j = job(phase, extra);
        h.edit(|r| r.jobs.push(j));
        assert!(super::super::verify::verify_locked(&h.run()), "{phase}");
        let before = h.run().verify;
        let moved = with_verify(&h, json!({"command": "다른 명령", "timeoutMinutes": 10}));
        assert_eq!(change(&h, moved, true, true).unwrap_err().code, "verify-locked", "{phase}");
        assert_eq!(change(&h, with_verify(&h, json!({"command": ""})), false, false).unwrap_err().code, "verify-locked", "지우기도");
        assert_eq!(h.run().verify, before);
        let same = with_verify(&h, json!({"command": "사람의 고정 검증", "timeoutMinutes": 10}));
        assert_eq!(change(&h, same, false, false).unwrap()["widened"], false);
        let mut other = next(&h);
        other["wakeMax"] = json!(1);
        change(&h, other, false, false).unwrap();
        assert_eq!(h.run().verify, before, "검증 칸 없는 몸은 그대로");
        assert_eq!(h.o.run_detail_fresh(&h.id).unwrap()["verifyLocked"], true);
    }
    // 검증 없는 앨범에서 바로 통합된 작업은 잠그지 않는다
    let h = harness();
    h.edit(|r| r.jobs.push(job("integrated", json!({}))));
    assert!(!super::super::verify::verify_locked(&h.run()));
    assert_eq!(h.o.run_detail_fresh(&h.id).unwrap()["verifyLocked"], false);
    change(&h, with_verify(&h, json!({"command": "cargo test"})), true, true).unwrap();
    assert_eq!(h.run().verify.unwrap().command, "cargo test");
}

/// 서버 넓힘 표 — 명령 넣기 · 바꾸기 · 시한 늘림 · 보존 폴더 · 환경 이름 더하기 · 캐시 키 빼기는 넓힘, 지우기 · 줄이기는 좁힘.
#[test]
fn verify_widens_table() {
    use super::super::album::verify_widens;
    let cfg = |cmd: &str, t: u32, keep: &[&str], keys: &[&str], env: &[&str]| VerifyConfig {
        command: cmd.into(),
        command_sha: String::new(),
        timeout_minutes: t,
        auto_run: false,
        keep_dirs: keep.iter().map(|s| s.to_string()).collect(),
        cache_key_files: keys.iter().map(|s| s.to_string()).collect(),
        extra_env_names: env.iter().map(|s| s.to_string()).collect(),
    };
    let base = cfg("npm test", 10, &["node_modules"], &["package-lock.json"], &["NODE_ENV"]);
    let w = |n: Option<&VerifyConfig>| verify_widens(Some(&base), n);
    assert!(verify_widens(None, Some(&base)), "넣기");
    assert!(!verify_widens(Some(&base), None), "지우기");
    assert!(!verify_widens(None, None));
    assert!(!w(Some(&base)));
    assert!(w(Some(&cfg("npm ci", 10, &["node_modules"], &["package-lock.json"], &["NODE_ENV"]))), "명령");
    assert!(w(Some(&cfg("npm test", 11, &["node_modules"], &["package-lock.json"], &["NODE_ENV"]))), "시한 늘림");
    assert!(!w(Some(&cfg("npm test", 9, &["node_modules"], &["package-lock.json"], &["NODE_ENV"]))), "시한 줄임");
    assert!(w(Some(&cfg("npm test", 10, &["node_modules", "target"], &["package-lock.json"], &["NODE_ENV"]))), "보존 폴더 더함");
    assert!(!w(Some(&cfg("npm test", 10, &[], &["package-lock.json"], &["NODE_ENV"]))), "보존 폴더 뺌");
    assert!(w(Some(&cfg("npm test", 10, &["node_modules"], &[], &["NODE_ENV"]))), "캐시 키 뺌");
    assert!(!w(Some(&cfg("npm test", 10, &["node_modules"], &["package-lock.json", "Cargo.lock"], &["NODE_ENV"]))), "캐시 키 더함");
    assert!(w(Some(&cfg("npm test", 10, &["node_modules"], &["package-lock.json"], &["NODE_ENV", "CI_TOKEN"]))), "환경 이름 더함");
    assert!(!w(Some(&cfg("npm test", 10, &["node_modules"], &["package-lock.json"], &["node_env"]))), "대소문자만 다름");
}

/// 원격 창 — 넓힘(`_widen`)은 REAUTH, `_set` 은 ALLOW 다. 검증 명령 넣기 · 바꾸기는 넓힘이라 원격 창의 `_set` 으로는 서지 않는다.
#[test]
fn verify_change_follows_remote_widen_rule() {
    assert_eq!(crate::remote::deny::class_of("orchestration_album_widen"), crate::remote::deny::Class::Reauth);
    assert_eq!(crate::remote::deny::class_of("orchestration_album_set"), crate::remote::deny::Class::Allow);
    let h = harness();
    assert_eq!(change(&h, with_verify(&h, json!({"command": "npm test"})), false, false).unwrap_err().code, "widens");
    verify(&h);
    assert_eq!(change(&h, with_verify(&h, json!({"command": "rm -rf /", "timeoutMinutes": 10})), false, false).unwrap_err().code, "widens");
    // 지우기는 좁힘 — 원격 창의 `_set` 으로 된다
    assert_eq!(change(&h, with_verify(&h, json!({"command": ""})), false, false).unwrap()["widened"], false);
}

/// 다음 `/album` 은 같은 저장소 지난 앨범의 검증 값을 잇는다 — [앨범 권한] 에서 정한 값도.
#[test]
fn next_album_inherits_verify_set_in_permissions() {
    let h = harness();
    assert!(h.o.last_album(&h.run().repo, &Vec::new()).verify.is_none());
    change(&h, with_verify(&h, json!({"command": "cargo test", "timeoutMinutes": 7, "keepDirs": ["target"]})), true, true).unwrap();
    let artists = inputs().artists.unwrap();
    let last = h.o.last_album(&h.run().repo, &artists);
    let v = last.verify.as_ref().unwrap();
    assert_eq!((v.command.as_str(), v.timeout_minutes, v.keep_dirs.clone()), ("cargo test", 7, vec!["target".to_string()]));
    let tile = super::super::album_tile::build(&artists, &last, &[], AlbumMode::Ask, Vec::new()).unwrap();
    assert_eq!((tile.input.verify.command.as_str(), tile.input.verify.timeout_minutes), ("cargo test", Some(7)));
    let (_, _, verify) = tile.input.validate(1).unwrap();
    assert_eq!(verify.unwrap().command_sha, super::super::verify::sha256_hex(b"cargo test"));
}
