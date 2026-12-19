//! 채팅 타일 Claude 어댑터의 작업(하위 에이전트 · 셸) 줄 — 픽스처는 Claude Code 2.1.332 실측(spike11)에서 필요한 줄만 골라 id · 경로 · 지시 · 요약 ·
//! 출력을 무해한 값으로 바꾼 것이다. `{"fixture":…}` 줄은 그 자리에서 사람이 보낸 제어(멈추기 · 끊기)의 표지다.

use serde_json::{json, Value};

use super::claude::{self, Claude};
use super::event::*;
use super::Adapter;

const S1: &str = "11111111-2222-4333-8444-000000000001";
/// 픽스처의 대화 id — 손으로 지은 `init` 도 같은 값(대화 바뀜 알림이 끼지 않게).
const SID: &str = "11111111-2222-4333-8444-0000000000b1";

fn tile() -> Claude {
    let o = claude::TileOpts {
        exe: "C:/bin/claude.exe",
        mode: Mode::Fresh,
        session_id: S1,
        resume_at: None,
        model: "",
        first_model: None,
        effort: None,
        mcp_config_file: "C:/d/chat-tile/.run/ct-a-1/mcp.json",
        perm_mode: None,
        cwd: "C:/src/proj",
        checkpoints: true,
        add_dir: None,
        compact_at: None,
    };
    let mut a = Claude::tile(&o);
    a.handshake();
    let init = json!({"type": "control_response", "response": {"subtype": "success", "request_id": "r1",
        "response": {"models": [{"value": "default", "resolvedModel": "claude-haiku-5-5"}], "claude_code_version": "2.1.332"}}});
    a.on_line(&init.to_string());
    a
}

fn lines(src: &str) -> Vec<Value> {
    src.lines().filter(|l| !l.trim().is_empty()).map(|l| serde_json::from_str(l).unwrap()).collect()
}

/// 표지 줄 전까지 먹인다 — 사건을 모아 돌려준다.
fn feed_until(a: &mut Claude, ls: &[Value], at: &mut usize, stop_rid: Option<&str>) -> Vec<Ev> {
    let mut evs = Vec::new();
    while *at < ls.len() {
        let v = &ls[*at];
        if v.get("fixture").is_some() {
            break;
        }
        let mut line = v.to_string();
        if let Some(rid) = stop_rid {
            line = line.replace("\"STOP_RID\"", &format!("\"{rid}\""));
        }
        evs.extend(a.on_line(&line).evs);
        *at += 1;
    }
    evs
}

fn tasks_of(evs: &[Ev]) -> Vec<&TaskView> {
    evs.iter().filter_map(|e| if let Ev::Task { task } = e { Some(task) } else { None }).collect()
}

fn bg_of(evs: &[Ev]) -> Vec<Vec<(String, &'static str)>> {
    evs.iter()
        .filter_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks.iter().map(|t| (t.id.clone(), t.kind)).collect()) } else { None })
        .collect()
}

/// 작업의 마지막 답 · 출력 파일 · 하위 에이전트의 대화는 어떤 사건에도 · 작업 지시는 작업 사건에 없다.
/// (본 대화의 `Agent` 도구 줄 입력에 든 지시는 기록 보기와 같은 도구 입력이다 — 이 기능이 더한 것이 아니다.)
fn no_secret(evs: &[Ev]) {
    let s = serde_json::to_string(evs).unwrap();
    for bad in ["SECRET-TASK-SUMMARY", "task.output", "SECRET-TASK-OUTPUT", "SECRET-SUB-"] {
        assert!(!s.contains(bad), "{bad}: {s}");
    }
    let task_evs: Vec<&Ev> = evs.iter().filter(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. } | Ev::TaskTurn { .. })).collect();
    let t = serde_json::to_string(&task_evs).unwrap();
    assert!(!t.contains("SECRET-"), "{t}");
    for task in tasks_of(evs) {
        for label in [&task.agent_type, &task.model, &task.effort].into_iter().flatten() {
            assert!(!label.contains("SECRET") && !label.contains('\n') && label.len() <= 64, "{label}");
        }
    }
}

fn rid_of(step: &Step) -> String {
    serde_json::from_str::<Value>(&step.stdin[0]).unwrap()["request_id"].as_str().unwrap().to_string()
}

const FG: &str = include_str!("fixtures/claude-2.1.332-task-fg-agent.jsonl");
const BG_AGENT: &str = include_str!("fixtures/claude-2.1.332-task-bg-agent.jsonl");
const BG_SHELL: &str = include_str!("fixtures/claude-2.1.332-task-bg-shell.jsonl");
const INTERRUPT: &str = include_str!("fixtures/claude-2.1.332-task-interrupt.jsonl");
const STOP: &str = include_str!("fixtures/claude-2.1.332-task-stop.jsonl");

/// 앞에서 도는 에이전트 — 그 도구 줄에 설명 · 진행 · 합계. 하위 에이전트의 대화 줄 · 셸은 대화에 섞이지 않는다 · 백그라운드 목록 없음.
#[test]
fn claude_tile_foreground_agent_progress() {
    let mut a = tile();
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(FG);
    let mut at = 0;
    let evs = feed_until(&mut a, &ls, &mut at, None);
    assert_eq!(at, ls.len());
    no_secret(&evs);
    let started = evs.iter().find_map(|e| if let Ev::ToolStarted { name, summary, item, .. } = e { Some((name.as_str(), summary.as_str(), item.as_str())) } else { None });
    assert_eq!(started, Some(("Agent", "Run ping command", "toolu_fake0001")), "요약 = input.description");
    let ts = tasks_of(&evs);
    assert_eq!(ts.len(), 4, "시작 · 진행 · 모델 · 끝 — 하위 에이전트의 셸은 빠진다: {ts:?}");
    assert!(ts.iter().all(|t| t.item.as_deref() == Some("toolu_fake0001") && t.kind == "agent" && !t.background));
    assert_eq!((ts[0].status, ts[0].description.as_str(), ts[0].started_at), ("running", "Run ping command", None));
    assert_eq!((ts[1].activity.as_deref(), ts[1].tools, ts[1].ms), (Some("Running Ping localhost six times"), Some(1), Some(1668)));
    assert_eq!((ts[3].status, ts[3].tools, ts[3].ms), ("completed", Some(1), Some(10403)));
    // 토큰 = `usage.total_tokens`(그 에이전트의 마지막 응답 크기) · 시작 줄에는 없다
    assert_eq!((ts[0].tokens, ts[1].tokens, ts[3].tokens), (None, Some(24837), Some(28651)));
    // 종류는 시작부터 · 모델은 하위 에이전트의 첫 응답에서(갱신 한 번) · 강도는 Claude 에 없다
    assert!(ts.iter().all(|t| t.agent_type.as_deref() == Some("general-purpose") && t.effort.is_none()));
    assert_eq!(ts.iter().map(|t| t.model.as_deref()).collect::<Vec<_>>(), [None, None, Some("claude-haiku-5-5"), Some("claude-haiku-5-5")]);
    assert_eq!(ts[2].status, "running");
    assert!(bg_of(&evs).is_empty() && !evs.iter().any(|e| matches!(e, Ev::TaskTurn { .. })));
    // 하위 에이전트의 도구 결과는 본 대화 줄이 아니다 · 그 에이전트의 권한 요청은 카드로 온다
    let finished: Vec<&str> = evs.iter().filter_map(|e| if let Ev::ToolFinished { item, .. } = e { Some(item.as_str()) } else { None }).collect();
    assert_eq!(finished, ["toolu_fake0001"]);
    assert!(evs.iter().any(|e| matches!(e, Ev::Permission { tool_name, .. } if tool_name == "Bash")));
    assert!(matches!(&evs[..2], [Ev::TurnStarted { .. }, Ev::UserAccepted { client_id: Some(c), .. }] if c == "c1"));
}

/// 백그라운드 에이전트 — 턴이 먼저 끝나고, 턴 밖의 권한 요청은 다음 턴 끝에도 남고, 끝나면 CLI 가 사람 글 없이 연 턴이 말풍선과 짝짓지 않는다.
#[test]
fn claude_tile_background_agent_and_auto_turn() {
    let mut a = tile();
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(BG_AGENT);
    let mut evs = Vec::new();
    let mut perm_at = None;
    for (i, v) in ls.iter().enumerate() {
        if v.get("fixture").is_some() {
            continue;
        }
        let step = a.on_line(&v.to_string());
        if step.evs.iter().any(|e| matches!(e, Ev::Permission { .. })) {
            perm_at = Some(i);
            evs.extend(step.evs);
            // 턴 밖 — 사람 턴 하나가 지나가도 그 에이전트의 요청은 남는다
            a.encode_user("meanwhile", &[], Some("c2")).unwrap();
            let s = a.on_line(&json!({"type": "system", "subtype": "init", "session_id": SID}).to_string());
            assert!(matches!(&s.evs[..], [Ev::TurnStarted { .. }, Ev::UserAccepted { client_id: Some(c), .. }] if c == "c2"), "{:?}", s.evs);
            let s = a.on_line(&json!({"type": "result", "subtype": "success", "is_error": false, "result": "ok"}).to_string());
            assert!(!s.evs.iter().any(|e| matches!(e, Ev::PermissionResolved { .. })), "살아 있는 에이전트의 요청은 턴 끝에 거두지 않는다: {:?}", s.evs);
            let d = a.encode_decision("perm-1", Decision::Allow, None).unwrap();
            assert!(d.stdin[0].contains("\"behavior\":\"allow\""));
            continue;
        }
        evs.extend(step.evs);
    }
    assert!(perm_at.is_some());
    no_secret(&evs);
    let bg = bg_of(&evs);
    assert_eq!(bg.first().unwrap(), &vec![("a0000000000000001".to_string(), "agent")]);
    assert_eq!(bg.last().unwrap(), &Vec::<(String, &str)>::new());
    let ts = tasks_of(&evs);
    assert!(ts[0].background && ts[0].status == "running" && ts[0].item.as_deref() == Some("toolu_fake0001"));
    assert_eq!(ts.last().unwrap().status, "completed");
    assert!(ts.iter().all(|t| t.agent_type.as_deref() == Some("general-purpose")));
    assert_eq!(ts.last().unwrap().model.as_deref(), Some("claude-haiku-5-5"));
    // 첫 턴은 사람 턴 · 마지막 턴은 CLI 가 연 턴 — 표시 줄 하나 · 말풍선 짝 없음
    let starts = evs.iter().filter(|e| matches!(e, Ev::TurnStarted { .. })).count();
    assert_eq!(starts, 2);
    let accepted: Vec<Option<String>> = evs.iter().filter_map(|e| if let Ev::UserAccepted { client_id, .. } = e { Some(client_id.clone()) } else { None }).collect();
    assert_eq!(accepted, [Some("c1".to_string())]);
    let turn = evs.iter().find_map(|e| if let Ev::TaskTurn { tasks } = e { Some(tasks.clone()) } else { None }).unwrap();
    assert_eq!(turn, vec![TaskNote { kind: "agent", status: "completed", description: "Run ping command".into() }]);
    let i = evs.iter().position(|e| matches!(e, Ev::TaskTurn { .. })).unwrap();
    assert!(matches!(evs[i - 1], Ev::TurnStarted { .. }), "TurnStarted 바로 뒤");
}

/// 알림 턴과 사람 글이 겹친다 — 글이 대기 중이면 사람 턴으로 열고(그 글 짝), 그 뒤 글 없이 선 턴이 알림 턴이다. 알림 턴이 대기 글을 먹지 않는다.
#[test]
fn claude_tile_auto_turn_never_takes_a_queued_message() {
    let mut a = tile();
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(BG_SHELL);
    let cut = ls.iter().position(|v| v["subtype"] == "task_updated").unwrap();
    let mut evs: Vec<Ev> = ls[..cut].iter().flat_map(|v| a.on_line(&v.to_string()).evs).collect();
    // 작업이 끝나기 직전 사람이 보냈다
    a.encode_user("next", &[], Some("c2")).unwrap();
    for v in &ls[cut..] {
        let line = v.to_string();
        if v["type"] == "system" && v["subtype"] == "init" {
            let s = a.on_line(&line);
            assert!(matches!(&s.evs[..], [Ev::TurnStarted { .. }, Ev::UserAccepted { client_id: Some(c), .. }, ..] if c == "c2"), "대기 글은 사람 턴: {:?}", s.evs);
            evs.extend(s.evs);
            continue;
        }
        evs.extend(a.on_line(&line).evs);
    }
    no_secret(&evs);
    assert!(!evs.iter().any(|e| matches!(e, Ev::TaskTurn { .. })), "사람 턴으로 연 턴에는 표시 줄이 없다");
    // 그 턴이 알림 턴이었다(origin) — 알림은 지워져 다음 글 없는 턴이 옛 알림을 달지 않는다
    let s = a.on_line(&json!({"type": "system", "subtype": "init", "session_id": SID}).to_string());
    assert_eq!(s.evs.iter().filter(|e| matches!(e, Ev::UserAccepted { .. })).count(), 0);
    assert!(s.evs.contains(&Ev::TaskTurn { tasks: Vec::new() }), "{:?}", s.evs);
    a.on_line(&json!({"type": "result", "subtype": "success", "is_error": false, "result": "ok"}).to_string());
    // 글 없이 선 턴 뒤 사람 글 — 제 글과 짝
    a.encode_user("third", &[], Some("c3")).unwrap();
    let s = a.on_line(&json!({"type": "system", "subtype": "init", "session_id": SID}).to_string());
    assert!(matches!(&s.evs[..], [Ev::TurnStarted { .. }, Ev::UserAccepted { client_id: Some(c), .. }] if c == "c3"));
}

/// 백그라운드 셸 — 진행 줄은 없다 · 끝나면 알림 턴의 표시 줄은 셸.
#[test]
fn claude_tile_background_shell() {
    let mut a = tile();
    a.encode_user("go", &[], Some("c1")).unwrap();
    let evs: Vec<Ev> = lines(BG_SHELL).iter().flat_map(|v| a.on_line(&v.to_string()).evs).collect();
    no_secret(&evs);
    let ts = tasks_of(&evs);
    assert_eq!(ts.iter().map(|t| t.status).collect::<Vec<_>>(), ["running", "completed"]);
    assert!(ts.iter().all(|t| t.kind == "shell" && t.background && t.activity.is_none()));
    assert_eq!(bg_of(&evs).first().unwrap()[0].1, "shell");
    let turn = evs.iter().find_map(|e| if let Ev::TaskTurn { tasks } = e { Some(tasks.clone()) } else { None }).unwrap();
    assert_eq!(turn, vec![TaskNote { kind: "shell", status: "completed", description: "로컬호스트에 ping 12회 실행".into() }]);
}

/// 끊기는 앞에서 도는 것만 멈춘다 — 백그라운드 셸은 목록에 남고, 끝나면 알림 턴이 선다.
#[test]
fn claude_tile_interrupt_keeps_background() {
    let mut a = tile();
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(INTERRUPT);
    let mut at = 0;
    let mut evs = feed_until(&mut a, &ls, &mut at, None);
    assert_eq!(ls[at]["fixture"], "interrupt");
    let s = a.encode_interrupt().unwrap();
    let rid = rid_of(&s);
    at += 1;
    while at < ls.len() {
        if ls[at].get("fixture").is_none() {
            evs.extend(a.on_line(&ls[at].to_string().replace("\"INT_RID\"", &format!("\"{rid}\""))).evs);
        }
        at += 1;
    }
    no_secret(&evs);
    let fg = tasks_of(&evs).into_iter().filter(|t| !t.background).map(|t| t.status).collect::<Vec<_>>();
    assert_eq!(fg, ["running", "stopped"]);
    assert!(evs.iter().any(|e| matches!(e, Ev::TurnEnded { outcome: Outcome::Interrupted, .. })));
    let bg = bg_of(&evs);
    assert!(bg.iter().filter(|l| !l.is_empty()).count() >= 2, "끊은 뒤에도 목록에 남는다: {bg:?}");
    let turn = evs.iter().find_map(|e| if let Ev::TaskTurn { tasks } = e { Some(tasks.clone()) } else { None }).unwrap();
    assert_eq!((turn.len(), turn[0].kind, turn[0].status), (1, "shell", "completed"));
}

/// 사람의 [중지] — 지금 목록의 id 만 · 칸 이름은 `task_id` · 답은 뒤의 작업 끝 · 목록 줄로 안다. 멈춘 셸은 알림 턴을 기다리지 않고, 멈춘 에이전트는 기다린다.
#[test]
fn claude_tile_stop_task() {
    let mut a = tile();
    assert_eq!(Claude::new(&claude::Opts {
        exe: "c", mode: Mode::Fresh, session_id: S1, model: "", effort: None, settings_file: "", mcp_config_file: "", append_file: None, mcp_allowed: &[],
    })
    .encode_stop_task("b00000001"), Err("unsupported"), "사이드 채팅에는 없다");
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(STOP);
    let mut at = 0;
    let mut evs = feed_until(&mut a, &ls, &mut at, None);
    // 없는 id · 틀린 칸 이름은 어댑터가 보내지 않는다
    assert_eq!(ls[at]["task"], "fake-missing-task");
    assert_eq!(a.encode_stop_task("fake-missing-task"), Err("no-such-task"));
    at += 2; // 그 답 줄은 우리가 보내지 않은 요청의 것이다
    assert_eq!(ls[at]["field"], "taskId");
    at += 2;
    // 셸 멈추기
    assert_eq!(ls[at]["task"], "b00000001");
    let s = a.encode_stop_task("b00000001").unwrap();
    let line: Value = serde_json::from_str(&s.stdin[0]).unwrap();
    assert_eq!(line["request"], json!({"subtype": "stop_task", "task_id": "b00000001"}));
    assert!(s.evs.is_empty(), "사건은 CLI 의 줄이 낸다");
    at += 1;
    let e1 = feed_until(&mut a, &ls, &mut at, Some(&rid_of(&s)));
    assert!(tasks_of(&e1).iter().any(|t| t.id == "b00000001" && t.status == "stopped"));
    assert_eq!(bg_of(&e1), vec![vec![("a0000000000000002".to_string(), "agent")]]);
    assert!(!e1.iter().any(|e| matches!(e, Ev::Notice { .. })), "성공 답은 조용하다");
    assert_eq!(a.encode_stop_task("b00000001"), Err("no-such-task"), "목록에서 빠졌다");
    // 에이전트 멈추기 — 그 안의 셸 끝 줄 · 하위 대화 줄은 무시 · CLI 가 알림 턴을 연다
    assert_eq!(ls[at]["task"], "a0000000000000002");
    let s = a.encode_stop_task("a0000000000000002").unwrap();
    at += 1;
    let e2 = feed_until(&mut a, &ls, &mut at, Some(&rid_of(&s)));
    assert_eq!(tasks_of(&e2).iter().map(|t| (t.id.as_str(), t.status)).collect::<Vec<_>>(), [("a0000000000000002", "stopped")]);
    let turn = e2.iter().find_map(|e| if let Ev::TaskTurn { tasks } = e { Some(tasks.clone()) } else { None }).unwrap();
    assert_eq!(turn, vec![TaskNote { kind: "agent", status: "stopped", description: "Run ping and report".into() }], "멈춘 셸은 알림 턴을 열지 않는다");
    // 그 에이전트가 기다리던 권한 요청은 작업 끝에 거둔다
    assert!(e2.iter().any(|e| matches!(e, Ev::PermissionResolved { request_id, by: ResolvedBy::Cli, .. } if request_id == "perm-2")));
    evs.extend(e1);
    evs.extend(e2);
    no_secret(&evs);
    // 실패 답은 알림 하나(글은 CLI 한 줄)
    a.on_line(&json!({"type": "system", "subtype": "background_tasks_changed", "tasks": [{"task_id": "b00000009", "task_type": "local_bash", "description": "x"}]}).to_string());
    let s = a.encode_stop_task("b00000009").unwrap();
    let err = json!({"type": "control_response", "response": {"subtype": "error", "request_id": rid_of(&s), "error": "nope"}});
    assert_eq!(a.on_line(&err.to_string()).evs, vec![Ev::Notice { code: "stop-task-failed", detail: Some("nope".into()) }]);
    // 프로세스가 끝나면 목록도 잊는다
    a.close_pending();
    assert_eq!(a.encode_stop_task("b00000009"), Err("no-such-task"));
}

/// 칸 꼴 — 틀린 id 는 버리고 · 글은 한 줄 · 상한 · 모르는 종류는 other.
#[test]
fn claude_tile_task_fields_are_clipped() {
    let mut a = tile();
    let long = "x".repeat(1000);
    let s = a.on_line(&json!({"type": "system", "subtype": "task_started", "task_id": "bad id!", "task_type": "local_agent", "description": "d"}).to_string());
    assert!(s.evs.is_empty());
    let s = a.on_line(&json!({"type": "system", "subtype": "task_started", "task_id": "t1", "tool_use_id": "toolu_1", "task_type": "local_weird",
        "description": format!("a\nb {long}"), "prompt": "SECRET-TASK-PROMPT", "is_backgrounded": true}).to_string());
    let t = tasks_of(&s.evs)[0].clone();
    assert_eq!(t.kind, "other");
    assert!(!t.description.contains('\n') && t.description.len() <= 240, "{}", t.description.len());
    no_secret(&s.evs);
    assert!(a.on_line(&json!({"type": "system", "subtype": "task_progress", "task_id": "nope", "description": "x"}).to_string()).evs.is_empty(), "모르는 작업");
    // 토큰은 `usage` 가 빠진 진행 줄에서 앞 값을 지킨다
    let tok = |a: &mut Claude, usage: Value| tasks_of(&a.on_line(&json!({"type": "system", "subtype": "task_progress", "task_id": "t1", "description": "y", "usage": usage}).to_string()).evs)[0].tokens;
    assert_eq!(tok(&mut a, json!({"total_tokens": 500, "tool_uses": 1})), Some(500));
    assert_eq!(tok(&mut a, json!({"tool_uses": 2})), Some(500));
    // 종류 · 모델은 한 줄 · 64 바이트 · 모델은 그 작업 도구 id 의 하위 응답 첫 줄에서 한 번만
    let sub = |a: &mut Claude, parent: &str, model: &str| {
        a.on_line(&json!({"type": "assistant", "parent_tool_use_id": parent, "message": {"model": model, "role": "assistant", "content": [{"type": "text", "text": "SECRET-SUB-ANSWER"}]}}).to_string()).evs
    };
    assert!(sub(&mut a, "toolu_other", "m").is_empty(), "모르는 도구 id");
    let s = a.on_line(&json!({"type": "system", "subtype": "task_started", "task_id": "t2", "tool_use_id": "toolu_2", "task_type": "local_agent",
        "description": "d", "subagent_type": format!("ty\npe{long}")}).to_string());
    let t = tasks_of(&s.evs)[0].clone();
    assert!(t.agent_type.as_deref().is_some_and(|x| x.starts_with("ty pe") && x.len() <= 64), "{t:?}");
    let s = sub(&mut a, "toolu_2", "claude-sub-model");
    no_secret(&s);
    assert_eq!(tasks_of(&s).iter().map(|t| (t.id.as_str(), t.model.as_deref())).collect::<Vec<_>>(), [("t2", Some("claude-sub-model"))]);
    assert!(sub(&mut a, "toolu_2", "claude-sub-model").is_empty() && sub(&mut a, "toolu_2", "other").is_empty(), "한 번만");
    let p = a.on_line(&json!({"type": "system", "subtype": "task_progress", "task_id": "t2", "description": "y"}).to_string());
    assert_eq!(tasks_of(&p.evs)[0].model.as_deref(), Some("claude-sub-model"), "진행 줄이 지우지 않는다");
    let s = a.on_line(&json!({"type": "system", "subtype": "background_tasks_changed", "tasks": (0..40).map(|i| json!({"task_id": format!("t{i}"), "task_type": "local_bash", "description": "d"})).collect::<Vec<_>>()}).to_string());
    assert_eq!(bg_of(&s.evs)[0].len(), BG_TASKS_MAX);
}

const BG_SHELL_OUT: &str = include_str!("fixtures/claude-2.1.346-task-bg-shell-output.jsonl");
const OUT_PATH: &str = r"C:\Users\SECRET-USER\AppData\Local\Temp\claude\0000000000000000\11111111-2222-4333-8444-0000000000b1\tasks\b00000002.output";

fn out_of(a: &Claude, id: &str) -> Option<String> {
    match a.task_output(id) {
        super::task_out::TaskOutput::File(p) => Some(p),
        super::task_out::TaskOutput::NotYet => None,
        _ => panic!("셸 작업이 아니다: {id}"),
    }
}

/// 셸 작업(2.1.346 실측 꼴) — 명령줄은 작업 · 목록 줄에(목록이 시작 줄보다 먼저 와 얹어 다시 낸다), 출력 파일은 `tool_result` 의 구조 칸에서
/// 꼴을 본 경로만 어댑터에 남고 작업 사건에는 없다. 에이전트 · 모르는 id 는 출처가 없다.
#[test]
fn claude_tile_shell_command_and_output_file() {
    let mut a = tile();
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(BG_SHELL_OUT);
    let at = ls.iter().position(|v| v["type"] == "user").unwrap();
    let mut evs: Vec<Ev> = ls[..at].iter().flat_map(|v| a.on_line(&v.to_string()).evs).collect();
    assert_eq!(tasks_of(&evs)[0].command.as_deref(), Some("npm run dev -- --port 5173"));
    let rows: Vec<Vec<Option<String>>> = evs
        .iter()
        .filter_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks.iter().map(|t| t.command.clone()).collect()) } else { None })
        .collect();
    assert_eq!(rows, [vec![None], vec![Some("npm run dev -- --port 5173".to_string())]]);
    assert_eq!(out_of(&a, "b00000002"), None, "tool_result 전");
    evs.extend(ls[at..].iter().flat_map(|v| a.on_line(&v.to_string()).evs));
    assert_eq!(out_of(&a, "b00000002").as_deref(), Some(OUT_PATH));
    no_secret_tasks(&evs);
    assert!(matches!(a.task_output("nope"), super::task_out::TaskOutput::NoSuch));
    // 사이드 채팅 갈래는 길이 없다
    let side = Claude::new(&claude::Opts {
        exe: "C:/bin/claude.exe", mode: Mode::Fresh, session_id: S1, model: "", effort: None, settings_file: "s", mcp_config_file: "m", append_file: None, mcp_allowed: &[],
    });
    assert!(matches!(side.task_output("b00000002"), super::task_out::TaskOutput::Unsupported));
}

/// 출력 경로 꼴 — 구조 칸이 없으면 글에서 · 다른 대화 · 다른 작업 · `..` 는 버리고 끝 줄의 `output_file` 로 늦게 채운다 · 에이전트 끝 줄의 출력 파일은 쥐지 않는다.
#[test]
fn claude_tile_output_path_is_checked() {
    let fresh = || {
        let mut a = tile();
        a.encode_user("go", &[], Some("c1")).unwrap();
        let ls = lines(BG_SHELL_OUT);
        let at = ls.iter().position(|v| v["type"] == "user").unwrap();
        for v in &ls[..at] {
            a.on_line(&v.to_string());
        }
        a
    };
    let result = |text: &str, meta: Value| {
        json!({"type": "user", "message": {"role": "user", "content": [{"tool_use_id": "toolu_fake0002", "type": "tool_result", "content": text}]},
            "parent_tool_use_id": null, "session_id": SID, "tool_use_result": meta}).to_string()
    };
    let said = |p: &str| format!("Command running in background with ID: b00000002. Output is being written to: {p}. You will be notified when it completes.");
    // 글에서
    let mut a = fresh();
    a.on_line(&result(&said(OUT_PATH), Value::Null));
    assert_eq!(out_of(&a, "b00000002").as_deref(), Some(OUT_PATH));
    // 다른 대화 · 다른 작업 · `..` · 다른 작업 id 의 구조 칸 — 버린다
    for bad in [
        OUT_PATH.replace("0000000000b1", "0000000000b9"),
        OUT_PATH.replace("b00000002.output", "b00000003.output"),
        OUT_PATH.replace(r"\tasks\", r"\tasks\..\tasks\"),
    ] {
        let mut a = fresh();
        a.on_line(&result(&said(&bad), json!({"backgroundTaskId": "b00000002", "backgroundOutputPath": bad})));
        assert_eq!(out_of(&a, "b00000002"), None, "{bad}");
    }
    let mut a = fresh();
    a.on_line(&result("tool output", json!({"backgroundTaskId": "b00000009", "backgroundOutputPath": OUT_PATH})));
    assert_eq!(out_of(&a, "b00000002"), None, "다른 작업의 구조 칸");
    // 끝 줄의 `output_file` — 같은 꼴 검사
    a.on_line(&json!({"type": "system", "subtype": "task_notification", "task_id": "b00000002", "status": "completed", "output_file": OUT_PATH.replace("b00000002.output", "x.output")}).to_string());
    assert_eq!(out_of(&a, "b00000002"), None);
    let mut a = fresh();
    a.on_line(&json!({"type": "system", "subtype": "task_notification", "task_id": "b00000002", "status": "completed", "output_file": OUT_PATH}).to_string());
    assert_eq!(out_of(&a, "b00000002").as_deref(), Some(OUT_PATH));
    // 에이전트 — 출력 파일은 그 대화 기록이다
    let mut a = tile();
    a.on_line(&json!({"type": "system", "subtype": "task_started", "task_id": "a00000001", "tool_use_id": "toolu_a", "task_type": "local_agent", "description": "d", "is_backgrounded": true}).to_string());
    a.on_line(&json!({"type": "system", "subtype": "task_notification", "task_id": "a00000001", "status": "completed",
        "output_file": OUT_PATH.replace("b00000002", "a00000001")}).to_string());
    assert!(matches!(a.task_output("a00000001"), super::task_out::TaskOutput::NoSuch));
}

/// 작업 · 목록 · 알림 턴 사건에는 출력 경로 · 요약이 없다(도구 줄의 결과 글은 기록 보기와 같은 도구 결과다).
fn no_secret_tasks(evs: &[Ev]) {
    let task_evs: Vec<&Ev> = evs.iter().filter(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. } | Ev::TaskTurn { .. })).collect();
    let t = serde_json::to_string(&task_evs).unwrap();
    assert!(!t.contains("SECRET-") && !t.contains(".output"), "{t}");
}
