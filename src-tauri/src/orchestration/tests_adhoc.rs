//! 임시 역할 · 쓰기형의 작업 폴더 선택. 첫 턴 · 재개 · 멘션 모두 지금 앨범 범위에서 판정한다.

use serde_json::json;

use super::config::{INSTRUCTIONS_MAX, LIMIT_TABLE, NAME_MAX};
use super::model::*;
use super::test_album::{JUDGE, WRITER};
use super::tests_headless::{call, harness, Act};
use super::turn::Grade;

#[test]
fn worker_and_review_defaults_are_below_the_caps() {
    let counts = |l: Limits| (l.max_concurrent_workers, l.max_total_workers, l.max_reviews);
    assert_eq!(counts(Limits::default()), (6, 20, 12));
    assert_eq!(counts(LimitsInput::default().resolve()), (6, 20, 12));
    let large = LimitsInput {
        max_concurrent_workers: Some(99),
        max_total_workers: Some(99),
        max_reviews: Some(99),
        ..Default::default()
    };
    assert_eq!(counts(large.resolve()), (8, 32, 30));
    assert_eq!(LIMIT_TABLE[0], ("max_concurrent_workers", 6, 8));
    assert_eq!(LIMIT_TABLE[1], ("max_total_workers", 20, 32));
    assert_eq!(LIMIT_TABLE[4], ("max_reviews", 12, 30));
}

#[test]
fn adhoc_writer_rechecks_album_on_resume_and_mention() {
    let (h, run, c) = harness("adhoc-write", vec![]);
    let task = h.task(&c, "t");
    let members = {
        let mut g = h.o.lock();
        let r = &mut g.runs.get_mut(&run).unwrap().run;
        r.origin.producer_config = Some(ProducerConfig {
            cli: "codex".into(),
            model: "producer-model".into(),
            effort: None,
        });
        r.album_allows.push(AlbumAllow {
            rule: AllowRule::Bash { command: "git status".into() },
            approval_id: "allow".into(),
            at: 1,
        });
        let album = r.album.as_mut().unwrap();
        album.mode = AlbumMode::Auto;
        album.external_mcp.push("docs".into());
        assert!(album.members.iter().any(|m| m.grade == MemberGrade::Full));
        album.members.clone()
    };
    let args = json!({"requestId":"s", "taskId": task, "adhoc":{
        "name":"  New Writer  ", "model":"gpt-test", "effort":"high", "instructions":"PRIVATE_ROLE_BODY"
    }});
    let result = call(&h.o, &c, "spawn_worker", args.clone()).unwrap();
    assert_eq!(call(&h.o, &c, "spawn_worker", args).unwrap(), result);
    let att = result["attemptId"].as_str().unwrap();
    let id = format!("adhoc-{}", &att[4..12]);
    let role = h.last_job(att).turn.role;
    assert_eq!(role.id, id);
    assert_eq!(role.name, "New Writer");
    assert_eq!(role.kind, AttemptKind::Write);
    assert_eq!(role.cli, WorkerCli::Codex);
    assert_eq!(role.grade, Grade::Edit);
    assert_eq!(role.model.as_deref(), Some("gpt-test"));
    assert_eq!(role.effort.as_deref(), Some("high"));
    assert_eq!(role.instructions.as_deref(), Some("PRIVATE_ROLE_BODY"));
    assert_eq!(role.mode, AlbumMode::Auto);
    assert_eq!(role.external_mcp, ["docs"]);
    assert_eq!(role.remembered, ["Bash(git status)"]);
    assert!(role.allowed_commands.is_empty());
    assert_eq!(h.o.turn_preflight(&run, att).unwrap().unwrap().0, role);

    for view in [h.o.run_detail(&run).unwrap(), call(&h.o, &c, "get_run", json!({})).unwrap()] {
        let a = &view["attempts"][0];
        assert_eq!(a["roleId"], id);
        assert_eq!(a["roleName"], "New Writer");
        assert_eq!(a["adhoc"], true);
        assert!(a.get("adhocRole").is_none());
        assert!(!view.to_string().contains("PRIVATE_ROLE_BODY"));
    }
    let mut saved = h.o.lock().runs[&run].run.clone();
    assert_eq!(saved.album.as_ref().unwrap().members, members);
    assert_eq!(saved.attempts.len(), 1);
    let a = &saved.attempts[0];
    assert_eq!(a.adhoc_role.as_ref().unwrap().name, role.name);
    assert!(!format!("{a:?}").contains("PRIVATE_ROLE_BODY"));
    assert_eq!(serde_json::from_value::<Attempt>(json!(a)).unwrap(), *a);
    assert!(!serde_json::to_string(&h.audits()).unwrap().contains("PRIVATE_ROLE_BODY"));
    let inputs = h.o.album_inputs(&run);
    for (cli, kind) in [(WorkerCli::Claude, AttemptKind::Write), (WorkerCli::Codex, AttemptKind::Judge)] {
        let mut changed = a.clone();
        changed.cli = cli;
        changed.kind = Some(kind);
        assert_eq!(super::album::role_for_turn(&saved, &inputs, &changed).unwrap_err().code, "role-changed");
    }
    saved.delegation = None;
    assert_eq!(super::album::role_for_turn(&saved, &inputs, &saved.attempts[0]).unwrap_err().code, "repo-changed");

    h.finish(att, Act::Nothing);
    {
        let mut g = h.o.lock();
        let r = &mut g.runs.get_mut(&run).unwrap().run;
        r.album_allows.clear();
        let album = r.album.as_mut().unwrap();
        album.rev += 1;
        album.mode = AlbumMode::Ask;
        album.external_mcp.clear();
    }
    call(&h.o, &c, "send_prompt", json!({"requestId":"resume", "attemptId":att, "text":"continue"})).unwrap();
    let resumed = h.last_job(att).turn;
    assert_eq!(resumed.n, 2);
    assert!(resumed.resume.is_some());
    assert_eq!(resumed.role.mode, AlbumMode::Ask);
    assert!(resumed.role.external_mcp.is_empty() && resumed.role.remembered.is_empty());
    assert_eq!(resumed.role.grade, Grade::Edit);
    assert_eq!(resumed.role.instructions, role.instructions);
    h.finish(att, Act::Nothing);
    call(&h.o, &c, "post_board", json!({"requestId":"ping", "body":"@new writer PRIVATE_BOARD_BODY"})).unwrap();
    let wake = h.last_job(att).turn;
    assert_eq!(wake.n, 3);
    assert_eq!(wake.resume, resumed.resume);
    assert_eq!(wake.role, resumed.role);
    let text = wake.text.unwrap();
    assert!(text.contains("read_board") && !text.contains("PRIVATE_BOARD_BODY"));
    h.finish(att, Act::Nothing);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn temporary_judge_cannot_replace_a_required_artist() {
    let (h, run, c) = harness("adhoc-judge", vec![(JUDGE, 1)]);
    let task = h.task(&c, "t");
    let writer = h.spawn_ok(&c, "w", &task, WRITER);
    h.finish(&writer, Act::Report("write.txt"));
    {
        let mut g = h.o.lock();
        let r = &mut g.runs.get_mut(&run).unwrap().run;
        r.album.as_mut().unwrap().external_mcp.push("docs".into());
        r.album_allows.push(AlbumAllow {
            rule: AllowRule::Mcp { server: "docs".into(), tool: "read".into() },
            approval_id: "allow".into(),
            at: 1,
        });
    }
    let result = call(&h.o, &c, "spawn_worker", json!({
        "requestId":"j", "taskId":task, "adhoc":{"name":"검토", "kind":"judge", "cli":"agy"}
    })).unwrap();
    let att = result["attemptId"].as_str().unwrap();
    let j = h.last_job(att);
    assert!(j.review.is_some());
    let role = j.turn.role;
    assert_eq!(role.grade, Grade::ReadOnly);
    assert_eq!(role.cli, WorkerCli::Agy);
    assert_eq!(role.kind, AttemptKind::Judge);
    assert!(role.external_mcp.is_empty() && role.remembered.is_empty() && role.allowed_commands.is_empty());
    assert_eq!(h.o.turn_preflight(&run, att).unwrap().unwrap().0, role);
    h.finish(att, Act::Verdict("pass"));
    let view = h.o.run_detail(&run).unwrap();
    assert_eq!(view["remaining"]["reviews"], 11);
    assert_eq!(view["remaining"]["totalWorkers"], 19);
    let err = call(&h.o, &c, "update_task", json!({
        "requestId":"accept", "taskId":task, "version":view["tasks"][0]["version"], "state":"accepted"
    })).unwrap_err();
    assert!(err.starts_with("accept-rule-unmet"), "{err}");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn invalid_adhoc_args_never_reserve_a_worker() {
    let (h, run, c) = harness("adhoc-invalid", vec![]);
    let task = h.task(&c, "t");
    let spawn = |mut args: serde_json::Value| {
        args["taskId"] = json!(task);
        args["requestId"] = json!("s");
        call(&h.o, &c, "spawn_worker", args)
    };
    for args in [
        json!({}),
        json!({"role":WRITER, "adhoc":{"name":"a"}}),
        json!({"cli":"codex", "adhoc":{"name":"a"}}),
        json!({"adhoc":{}}),
        json!({"adhoc":{"name":"a", "grade":"full"}}),
        json!({"adhoc":{"name":"a", "cli":"unknown"}}),
        json!({"adhoc":{"name":"a", "kind":"worker"}}),
        json!({"adhoc":{"name":"a", "model":7}}),
        json!({"adhoc":{"name":"a", "instructions":null}}),
    ] {
        let err = spawn(args).unwrap_err();
        assert!(err.starts_with("bad-args"), "{err}");
    }
    for profile in [
        json!({"name":"   "}),
        json!({"name":"a\nb"}),
        json!({"name":"a\n"}),
        json!({"name":"가".repeat(NAME_MAX + 1)}),
        json!({"name":"a", "model":"bad model"}),
        json!({"name":"a", "model":"--flag"}),
        json!({"name":"a", "cli":"codex", "effort":"max"}),
        json!({"name":"a", "effort":"huge"}),
        json!({"name":"a", "instructions":"a\0b"}),
        json!({"name":"a", "instructions":"x".repeat(INSTRUCTIONS_MAX + 1)}),
    ] {
        let err = spawn(json!({"adhoc":profile})).unwrap_err();
        assert!(err.starts_with("role-invalid"), "{err}");
    }
    assert!(h.o.lock().runs[&run].run.attempts.is_empty());
    let result = spawn(json!({"adhoc":{"name":"Valid"}})).unwrap();
    assert_eq!(result["role"]["cli"], "claude");
    h.finish(result["attemptId"].as_str().unwrap(), Act::Nothing);
}

#[test]
fn adhoc_schema_fits_the_coordination_budget() {
    let tools = super::coordinator_tool_schemas();
    let spawn = tools.iter().find(|t| t["name"] == "spawn_worker").unwrap();
    let schema = &spawn["inputSchema"];
    assert_eq!(schema["required"], json!(["runId", "gen", "requestId", "taskId"]));
    assert_eq!(schema["properties"]["adhoc"]["required"], json!(["name"]));
    assert_eq!(schema["properties"]["workspace"]["enum"], json!(["isolated", "shared"]));
    let total = tools.iter().chain(&super::tile_tool_schemas()).map(|t| t.to_string().len()).sum::<usize>();
    assert!(total <= 7 * 1024 + 512, "{total}");
}

/// 진짜 git · MCP 갈래. 동시 요청 둘도 첫 자리를 하나만 만들고, 단독 자리와 섞이지 않는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn shared_writers_join_one_run_worktree_while_isolated_stay_separate() {
    let (h, run, c) = harness("shared-writers", vec![]);
    let a = h.task(&c, "a");
    let b = h.task(&c, "b");
    let old = h.o.lock().runs[&run].run.clone();
    assert!(json!(old).get("sharedWorktree").is_none());
    let o = &h.o;
    let spawn = |req: &str, task: &str| {
        let result = super::tests::mcp_call(&c, o, "spawn_worker", json!({
            "runId":run, "gen":1, "requestId":req, "taskId":task, "workspace":"shared", "role":WRITER
        }));
        assert!(result.get("isError").is_none(), "{result}");
    };
    std::thread::scope(|scope| {
        scope.spawn(|| spawn("sa", &a));
        spawn("sb", &b);
    });
    let first = h.o.lock().runs[&run].run.clone();
    let w = first.shared_worktree.as_ref().unwrap();
    assert_eq!(first.attempts.len(), 2);
    assert_ne!(w.branch, "main");
    assert_eq!(Some(&w.base_commit), first.start_commit().as_ref());
    assert!(super::worktree::inside(first.worktree_dir.as_ref(), w.path.as_ref()));
    let ledger = crate::worktree::load_sidecar(&h.o.sidecar().unwrap());
    assert_eq!(ledger.len(), 1);
    assert_eq!(crate::worktree::run_of(&ledger, &crate::worktree::path_key(&w.path)), Some(run.clone()));
    for x in &first.attempts {
        assert!(h.live(&x.id));
        assert_eq!(x.workspace, WorkspaceMode::Shared);
        assert_eq!(x.worktree.as_ref(), Some(&w.path));
        assert_eq!(x.branch.as_ref(), Some(&w.branch));
        assert_eq!(h.last_job(&x.id).start_commit, old.start_commit());
    }
    let x = &first.attempts[0].id;
    h.finish(x, Act::Nothing);
    call(&h.o, &c, "send_prompt", json!({"requestId":"resume", "attemptId":x, "text":"continue"})).unwrap();
    let resumed = h.last_job(x);
    assert_eq!(resumed.workspace, WorkspaceMode::Shared);
    assert_eq!(resumed.start_commit, old.start_commit());
    assert_eq!(resumed.reuse.unwrap().path, w.path);
    let i = h.task(&c, "i");
    let j = h.task(&c, "j");
    h.spawn_ok(&c, "si", &i, WRITER);
    call(&h.o, &c, "spawn_worker", json!({
        "requestId":"sj", "taskId":j, "adhoc":{"name":"solo"}, "workspace":"isolated"
    })).unwrap();
    let view = h.o.run_detail(&run).unwrap();
    assert_eq!(view["sharedWorktree"], json!(w));
    assert_eq!(view["attempts"][0]["workspace"], "shared");
    let current = h.o.lock().runs[&run].run.clone();
    let saved = json!(current);
    assert!(saved["attempts"][2].get("workspace").is_none());
    assert_eq!(serde_json::from_value::<Run>(saved).unwrap(), current);
    let isolated = &current.attempts[2..];
    assert_ne!(isolated[0].worktree, isolated[1].worktree);
    for x in isolated {
        assert!(h.live(&x.id));
        assert_eq!(x.workspace, WorkspaceMode::Isolated);
        assert_ne!(x.worktree.as_ref().unwrap(), &w.path);
    }
}

#[test]
fn shared_rejects_invalid_parameters_and_other_owners() {
    let (h, run, c) = harness("shared-owner", vec![]);
    let a = h.task(&c, "a");
    let b = h.task(&c, "b");
    let spawn = |req: &str, role: &str, workspace: &str| {
        call(&h.o, &c, "spawn_worker", json!({"requestId":req, "taskId":b, "role":role, "workspace":workspace}))
    };
    for (role, mode) in [(WRITER, "other"), (JUDGE, "shared")] {
        assert!(spawn("invalid", role, mode).unwrap_err().starts_with("invalid-argument"));
    }
    assert!(h.o.lock().runs[&run].run.attempts.is_empty());
    let v = call(&h.o, &c, "spawn_worker", json!({
        "requestId":"sa", "taskId":a, "adhoc":{"name":"writer"}, "workspace":"shared"
    })).unwrap();
    let att = v["attemptId"].as_str().unwrap();
    h.finish(att, Act::Nothing);
    h.o.human_stop_worker(&run, att).unwrap();
    let err = call(&h.o, &c, "spawn_worker", json!({
        "requestId":"reuse", "taskId":a, "role":WRITER, "reuseWorktreeOf":att
    })).unwrap_err();
    assert!(err.starts_with("invalid-argument"), "{err}");
    let w = h.o.lock().runs[&run].run.shared_worktree.clone().unwrap();
    let key = h.o.begin_worktree_removal(&run, &w.path).unwrap();
    assert!(spawn("busy", WRITER, "shared").unwrap_err().starts_with("worktree-in-use"));
    h.o.end_worktree_claim(&run, &key);
    let side = h.o.sidecar().unwrap();
    let repo = h.o.lock().runs[&run].run.repo.clone();
    crate::worktree::record_run_added(&side, &w.path, repo.as_ref(), &w.branch, "other-run").unwrap();
    let result = spawn("other", WRITER, "shared").unwrap();
    assert!(!h.live(result["attemptId"].as_str().unwrap()));
    assert_eq!(h.o.lock().runs[&run].run.shared_worktree, Some(w));
}
