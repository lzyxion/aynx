//! 채팅 타일 Codex 어댑터의 작업(하위 에이전트 · 백그라운드 터미널)과 하위 스레드 줄 가르기 — 픽스처는 codex-cli 0.172.0 실측(spike12)의 꼴에서
//! 필요한 줄만 골라 id · 경로 · 글을 무해한 값으로 바꾼 것이다. `{"fixture":…}` 줄은 그 자리에서 사람이 보낸 제어(끊기 · 멈추기)의 표지이고,
//! `"STOP_ID"` · `"INT_ID"` · `"TERM_ID"` 는 그 제어 요청의 id 자리다. 하위 스레드의 승인 요청은 스키마 꼴로 시험이 짓는다(실측에 없었다).

use serde_json::{json, Value};

use super::codex::{self, Codex};
use super::event::*;
use super::Adapter;

const M: &str = "01a00000-0000-7000-8000-0000000000e0";
const S: &str = "01a00000-0000-7000-8000-0000000000e2";
const ST: &str = "01a00000-0000-7000-8000-0000000000e3";
const SPAWN: &str = "call_fake0000000000000000000000a1";
const EX1: &str = "exec-00000000-0000-4000-8000-0000000000b1";
const EX2: &str = "exec-00000000-0000-4000-8000-0000000000b2";

const FG: &str = include_str!("fixtures/codex-0.172.0-task-fg-agent.jsonl");
const BG_AGENT: &str = include_str!("fixtures/codex-0.172.0-task-bg-agent.jsonl");
const BG_SHELL: &str = include_str!("fixtures/codex-0.172.0-task-bg-shell.jsonl");
const INTERRUPT: &str = include_str!("fixtures/codex-0.172.0-task-interrupt.jsonl");
const AGENT_STOP: &str = include_str!("fixtures/codex-0.172.0-task-agent-stop.jsonl");

/// 악수 답을 먹인 어댑터 — 요청 id 는 1 initialize · 2 model/list · (3 collaborationMode/list) · 다음 thread/start.
fn ready(tile: bool) -> Codex {
    let mut a = if tile {
        Codex::tile(&codex::TileOpts {
            exe: "C:/bin/codex.exe",
            mode: Mode::Fresh,
            cwd: "C:/src/proj",
            model: "",
            first_model: None,
            first_effort: None,
            effort: None,
            client_version: "0.1.0",
            mcp: None,
            external: &[],
            perm_mode: None,
            fork_through: None,
            auto_compact_tokens: None,
        })
    } else {
        Codex::new(&codex::Opts {
            exe: "C:/bin/codex.exe",
            mode: Mode::Fresh,
            cwd: "C:/d/sidechat/bb",
            model: "",
            effort: None,
            mcp_names: &[],
            client_version: "0.1.0",
            mcp: None,
            external: &[],
        })
    };
    a.handshake();
    let thread_id = if tile { 4 } else { 3 };
    let mut ls = vec![
        json!({"id": 1, "result": {"userAgent": "fake"}}),
        json!({"id": 2, "result": {"data": [{"id": "gpt-x", "hidden": false, "supportedReasoningEfforts": [{"reasoningEffort": "high"}]}]}}),
    ];
    if tile {
        ls.push(json!({"id": 3, "result": {"data": []}}));
    }
    ls.push(json!({"id": thread_id, "result": {"thread": {"id": M, "cliVersion": "0.172.0"}, "model": "gpt-x", "reasoningEffort": "high"}}));
    for l in ls {
        a.on_line(&l.to_string());
    }
    a
}

fn lines(src: &str) -> Vec<Value> {
    src.lines().filter(|l| !l.trim().is_empty()).map(|l| serde_json::from_str(l).unwrap()).collect()
}

/// 표지 줄 전까지 먹인다(표지 줄은 건너뛴다) — 요청 id 자리는 `ids` 로 갈음한다.
fn feed_until(a: &mut Codex, ls: &[Value], at: &mut usize, ids: &[(&str, u64)]) -> Vec<Ev> {
    let mut evs = Vec::new();
    while *at < ls.len() {
        let v = &ls[*at];
        if v.get("fixture").is_some() {
            *at += 1;
            break;
        }
        let mut line = v.to_string();
        for (k, id) in ids {
            line = line.replace(&format!("\"{k}\""), &id.to_string());
        }
        evs.extend(a.on_line(&line).evs);
        *at += 1;
    }
    evs
}

fn j(line: &str) -> Value {
    serde_json::from_str(line).unwrap()
}

fn tasks_of(evs: &[Ev]) -> Vec<&TaskView> {
    evs.iter().filter_map(|e| if let Ev::Task { task } = e { Some(task) } else { None }).collect()
}

fn bg_of(evs: &[Ev]) -> Vec<Vec<(String, &'static str, String)>> {
    evs.iter()
        .filter_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks.iter().map(|t| (t.id.clone(), t.kind, t.description.clone())).collect()) } else { None })
        .collect()
}

fn count(evs: &[Ev], f: impl Fn(&Ev) -> bool) -> usize {
    evs.iter().filter(|e| f(e)).count()
}

/// 하위 에이전트의 메시지 · 출력 델타 · 경고 글은 어떤 사건에도 없다.
fn no_secret(evs: &[Ev]) {
    let s = serde_json::to_string(evs).unwrap();
    assert!(!s.contains("SECRET-SUB"), "{s}");
    for task in tasks_of(evs) {
        for label in [&task.agent_type, &task.model, &task.effort].into_iter().flatten() {
            assert!(!label.contains("SECRET") && !label.contains('\n') && label.len() <= 64, "{label}");
        }
    }
}

fn stdin_id(line: &str) -> u64 {
    j(line)["id"].as_u64().unwrap()
}

/// 버그 0절 — 하위 스레드의 `turn/started` · `turn/completed` · 말 · 명령 줄 · 사용량은 본 대화의 턴 · 줄 · 맥락 칩에 닿지 않는다.
/// 앞에서 기다리는 에이전트는 그 띄움 줄(`Agent` · 이름 마디)에 진행이 실리고, 하위 턴의 끝으로 끝난다 · 기다림 · 끝 표지는 줄을 만들지 않는다.
#[test]
fn codex_tile_sub_thread_stays_out_of_the_main_turn() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let before = a.dropped();
    let ls = lines(FG);
    let mut evs = Vec::new();
    for (i, v) in ls.iter().enumerate() {
        evs.extend(a.on_line(&v.to_string()).evs);
        // 하위 턴이 선 뒤의 끊기 — 본 스레드 · 본 턴으로 간다
        if v["method"] == "turn/started" && v["params"]["threadId"] == S {
            let s = a.encode_interrupt().unwrap();
            assert_eq!(j(&s.stdin[0])["params"], json!({"threadId": M, "turnId": "01a00000-0000-7000-8000-0000000000e1"}), "줄 {i}");
            a.on_line(&json!({"id": stdin_id(&s.stdin[0]), "result": {}}).to_string());
        }
    }
    no_secret(&evs);
    assert_eq!(a.dropped().unknown, before.unknown, "하위 스레드 줄은 모르는 줄로 세지 않는다");
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnStarted { .. })), 1);
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnEnded { .. })), 1);
    assert!(matches!(evs.last(), Some(Ev::TurnEnded { outcome: Outcome::Ok, .. })), "턴 끝은 본 턴의 끝 하나");
    let accepted: Vec<&Option<String>> = evs.iter().filter_map(|e| if let Ev::UserAccepted { client_id, .. } = e { Some(client_id) } else { None }).collect();
    assert_eq!(accepted, [&Some("c1".to_string())]);
    let texts: Vec<&str> = evs.iter().filter_map(|e| if let Ev::Text { item, .. } = e { item.as_deref() } else { None }).collect();
    assert_eq!(texts, ["msg_main1", "msg_main2"]);
    assert_eq!(count(&evs, |e| matches!(e, Ev::ToolOutput { .. })), 0, "하위 명령의 출력 델타");
    let ctx: Vec<u64> = evs.iter().filter_map(|e| if let Ev::ContextUsage { used, .. } = e { Some(*used) } else { None }).collect();
    assert_eq!(ctx, [23486, 24991], "하위 스레드 사용량은 맥락 칩에 닿지 않는다");
    // 도구 줄은 에이전트 줄 하나
    let tools: Vec<(&str, &str, &str)> = evs
        .iter()
        .filter_map(|e| if let Ev::ToolStarted { item, name, summary, .. } = e { Some((item.as_str(), name.as_str(), summary.as_str())) } else { None })
        .collect();
    assert_eq!(tools, [(SPAWN, "Agent", "ping")]);
    let finished: Vec<&str> = evs.iter().filter_map(|e| if let Ev::ToolFinished { item, .. } = e { Some(item.as_str()) } else { None }).collect();
    assert_eq!(finished, [SPAWN]);
    let ts = tasks_of(&evs);
    assert!(ts.iter().all(|t| t.id == S && t.item.as_deref() == Some(SPAWN) && t.kind == "agent" && !t.background && t.description == "ping"), "{ts:?}");
    assert_eq!((ts[0].status, ts[0].tools, ts[0].activity.as_deref()), ("running", None, None));
    let last = ts.last().unwrap();
    assert_eq!((last.status, last.tools, last.activity.as_deref(), last.ms), ("completed", Some(1), Some("ping -n 6 127.0.0.1"), Some(16847)));
    assert!(ts.iter().any(|t| t.status == "running" && t.activity.as_deref() == Some("ping -n 6 127.0.0.1")), "도는 동안 지금 하는 일");
    // 하위 스레드 사용량은 작업의 토큰으로만 — `last`(99999)이지 누적 `total`(399999)이 아니다 · 본 스레드 값(23486)은 작업에 없다
    assert_eq!((ts[0].tokens, last.tokens), (None, Some(99999)));
    assert!(ts.iter().all(|t| t.tokens.is_none_or(|n| n == 99999)), "{ts:?}");
    // 종류 자리 = 이름 마디 · 모델 · 강도는 띄움 항목에서 — 끝까지 유지
    assert!(ts.iter().all(|t| (t.agent_type.as_deref(), t.model.as_deref(), t.effort.as_deref()) == (Some("ping"), Some("gpt-x"), Some("high"))), "{ts:?}");
    assert!(bg_of(&evs).is_empty(), "앞에서 끝난 에이전트는 백그라운드 목록에 들지 않는다");
    assert!(!evs.iter().any(|e| matches!(e, Ev::TaskTurn { .. })), "Codex 는 스스로 턴을 열지 않는다");
}

/// 사이드 채팅 · 프로듀서 갈래는 하위 스레드 줄을 버리기만 한다 — 턴 · 글 · 사용량이 섞이지 않고 작업 사건도 없다.
#[test]
fn codex_side_chat_drops_sub_thread_lines() {
    let mut a = ready(false);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let evs: Vec<Ev> = lines(FG).iter().flat_map(|v| a.on_line(&v.to_string()).evs).collect();
    no_secret(&evs);
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnEnded { .. })), 1);
    assert!(matches!(evs.last(), Some(Ev::TurnEnded { outcome: Outcome::Ok, .. })));
    assert_eq!(count(&evs, |e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. } | Ev::ContextUsage { .. })), 0);
    assert!(!evs.iter().any(|e| matches!(e, Ev::ToolStarted { item, .. } if item == EX1)), "하위 명령 줄");
    // 본 스레드의 활동 표지는 예전 그대로(이름만 단 도구 줄)
    assert!(evs.iter().any(|e| matches!(e, Ev::ToolStarted { name, .. } if name == "subAgentActivity")));
    assert_eq!(a.encode_stop_task(S), Err("unsupported"));
}

/// 기다리지 않는 에이전트 — 본 턴이 끝나면 백그라운드 목록에 들고(작업 중), 턴 밖 승인 요청은 카드로 뜨고 다음 사람 턴 끝에도 남아 같은 id 로 답하며,
/// 하위 턴이 끝나면 목록에서 빠진다. 끝나도 CLI 는 턴을 열지 않는다.
#[test]
fn codex_tile_background_agent() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(BG_AGENT);
    let mut at = 0;
    let mut evs = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(ls[at - 1]["fixture"], "main-turn-done");
    let end = evs.iter().position(|e| matches!(e, Ev::TurnEnded { .. })).unwrap();
    assert_eq!(end, evs.len() - 1, "목록은 턴 끝보다 먼저 낸다");
    assert_eq!(bg_of(&evs), vec![vec![(S.to_string(), "agent", "ping".to_string())]]);
    let last = *tasks_of(&evs).last().unwrap();
    assert!(last.background && last.status == "running");
    // 턴 밖 — 하위 스레드의 승인 요청
    let ask = |id: u64| {
        json!({"method": "item/commandExecution/requestApproval", "id": id, "params": {"threadId": S, "turnId": ST, "itemId": "exec-sub-x",
            "command": "npm test", "cwd": "C:/src/proj", "startedAtMs": 1, "environmentId": null}})
        .to_string()
    };
    let s = a.on_line(&ask(91));
    assert!(matches!(&s.evs[..], [Ev::Permission { request_id, .. }] if request_id == "91"), "{:?}", s.evs);
    // 사람 턴 하나가 지나가도 남는다
    a.encode_user("meanwhile", &[], Some("c2")).unwrap();
    let t2 = "01a00000-0000-7000-8000-0000000000f2";
    a.on_line(&json!({"method": "turn/started", "params": {"threadId": M, "turn": {"id": t2}}}).to_string());
    let s = a.on_line(&json!({"method": "turn/completed", "params": {"threadId": M, "turn": {"id": t2, "status": "completed"}}}).to_string());
    assert!(!s.evs.iter().any(|e| matches!(e, Ev::PermissionResolved { .. })), "턴이 도는 하위 스레드의 요청은 본 턴 끝에 거두지 않는다: {:?}", s.evs);
    let d = a.encode_decision("91", Decision::Allow, None).unwrap();
    assert_eq!(j(&d.stdin[0]), json!({"jsonrpc": "2.0", "id": 91, "result": {"decision": "accept"}}));
    // 답하지 않은 요청은 그 하위 턴의 끝에 거둔다
    a.on_line(&ask(92));
    let rest = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(at, ls.len());
    assert!(rest.iter().any(|e| matches!(e, Ev::PermissionResolved { request_id, by: ResolvedBy::Cli, .. } if request_id == "92")));
    no_secret(&rest);
    let ts = tasks_of(&rest);
    let last = *ts.last().unwrap();
    assert_eq!((last.status, last.tools, last.activity.as_deref(), last.ms), ("completed", Some(1), Some("ping -n 15 127.0.0.1"), Some(25571)));
    assert_eq!(bg_of(&rest), vec![Vec::new()], "끝나면 목록에서 빠진다");
    assert!(!rest.iter().any(|e| matches!(e, Ev::TurnStarted { .. } | Ev::TaskTurn { .. } | Ev::ToolStarted { .. })), "{rest:?}");
    evs.extend(rest);
    no_secret(&evs);
}

/// 백그라운드 터미널 — 턴 끝에 끝나지 않은 unified exec 명령이 목록에 들고(도구 줄 = 작업), 자연 종료로 빠지고, [중지] = 그 스레드의 terminate 한 줄 ·
/// 확인은 뒤의 끝 줄(failed −1 → 멈춤). 빠진 뒤 · 목록 밖 id 는 보내지 않는다. 셸만 남은 것은 작업 중이 아니다(서버 · 화면 판정 — 종류가 셸).
#[test]
fn codex_tile_background_terminals_and_stop() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(BG_SHELL);
    let mut at = 0;
    let evs = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(ls[at - 1]["fixture"], "main-turn-done");
    let names: Vec<(&str, &str)> = evs.iter().filter_map(|e| if let Ev::ToolStarted { item, name, .. } = e { Some((item.as_str(), name.as_str())) } else { None }).collect();
    assert_eq!(names, [(EX1, "command"), (EX2, "command")]);
    let ts = tasks_of(&evs);
    assert_eq!(ts.iter().map(|t| (t.id.as_str(), t.item.as_deref(), t.kind, t.background, t.status)).collect::<Vec<_>>(),
        [(EX1, Some(EX1), "shell", true, "running"), (EX2, Some(EX2), "shell", true, "running")]);
    assert_eq!(ts[0].description, "ping -n 60 127.0.0.1");
    assert_eq!(bg_of(&evs).last().unwrap().iter().map(|(id, k, _)| (id.as_str(), *k)).collect::<Vec<_>>(), [(EX1, "shell"), (EX2, "shell")]);
    assert!(evs.iter().position(|e| matches!(e, Ev::BackgroundTasks { .. })).unwrap() < evs.iter().position(|e| matches!(e, Ev::TurnEnded { .. })).unwrap());
    // 자연 종료 — 옛 턴 id 로 온 끝 줄
    let e1 = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(ls[at - 1]["fixture"], "terminate");
    assert!(e1.iter().any(|e| matches!(e, Ev::ToolFinished { item, ok: true, .. } if item == EX2)));
    assert_eq!(tasks_of(&e1).iter().map(|t| (t.id.as_str(), t.status, t.ms)).collect::<Vec<_>>(), [(EX2, "completed", Some(39465))]);
    assert_eq!(bg_of(&e1).last().unwrap().len(), 1);
    assert_eq!(a.encode_stop_task(EX2), Err("no-such-task"), "끝나 빠진 것");
    assert_eq!(a.encode_stop_task("exec-nope"), Err("no-such-task"));
    // 멈추기
    let s = a.encode_stop_task(EX1).unwrap();
    assert!(s.evs.is_empty(), "사건은 CLI 의 줄이 낸다");
    assert_eq!(s.stdin.len(), 1);
    let line = j(&s.stdin[0]);
    assert_eq!((line["method"].as_str(), &line["params"]), (Some("thread/backgroundTerminals/terminate"), &json!({"threadId": M, "processId": "14350"})));
    let e2 = feed_until(&mut a, &ls, &mut at, &[("STOP_ID", stdin_id(&s.stdin[0]))]);
    assert_eq!(at, ls.len());
    assert!(!e2.iter().any(|e| matches!(e, Ev::Notice { .. })), "성공 답은 조용하다");
    assert_eq!(tasks_of(&e2).iter().map(|t| (t.id.as_str(), t.status)).collect::<Vec<_>>(), [(EX1, "stopped")]);
    assert_eq!(bg_of(&e2), vec![Vec::new()]);
    assert!(e2.iter().any(|e| matches!(e, Ev::ToolFinished { item, ok: false, .. } if item == EX1)));
    assert_eq!(a.encode_stop_task(EX1), Err("no-such-task"), "목록에서 빠졌다");
    // 실패 답은 알림 하나 · 프로세스가 끝나면 목록도 잊는다
    a.encode_user("again", &[], Some("c2")).unwrap();
    let t2 = "01a00000-0000-7000-8000-0000000000f3";
    a.on_line(&json!({"method": "turn/started", "params": {"threadId": M, "turn": {"id": t2}}}).to_string());
    a.on_line(&json!({"method": "item/started", "params": {"threadId": M, "turnId": t2, "item": {"type": "commandExecution", "id": "exec-x9", "command": "npm run dev", "processId": "77", "status": "inProgress"}}}).to_string());
    a.on_line(&json!({"method": "turn/completed", "params": {"threadId": M, "turn": {"id": t2, "status": "completed"}}}).to_string());
    let s = a.encode_stop_task("exec-x9").unwrap();
    let err = json!({"id": stdin_id(&s.stdin[0]), "error": {"code": -32600, "message": "nope"}});
    assert_eq!(a.on_line(&err.to_string()).evs, vec![Ev::Notice { code: "stop-task-failed", detail: Some("nope".into()) }]);
    a.close_pending();
    assert_eq!(a.encode_stop_task("exec-x9"), Err("no-such-task"));
}

/// 살아 있는 턴의 끊기 — 본 턴만 끝나고 전경 명령은 백그라운드 터미널이 된다. 멈춤을 보냈는데 `terminated:false`(이미 끝남)는 조용하고,
/// 뒤의 끝 줄이 제 발로 끝난 것이면 완료다.
#[test]
fn codex_tile_interrupt_moves_the_foreground_command_to_background() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(INTERRUPT);
    let mut at = 0;
    let evs = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(ls[at - 1]["fixture"], "interrupt");
    assert!(tasks_of(&evs).is_empty() && bg_of(&evs).is_empty(), "도는 턴의 명령은 도구 줄의 진행만");
    let s = a.encode_interrupt().unwrap();
    assert_eq!(j(&s.stdin[0])["method"], "turn/interrupt");
    let evs = feed_until(&mut a, &ls, &mut at, &[("INT_ID", stdin_id(&s.stdin[0]))]);
    assert_eq!(ls[at - 1]["fixture"], "after-interrupt");
    assert!(evs.iter().any(|e| matches!(e, Ev::TurnEnded { outcome: Outcome::Interrupted, .. })));
    assert_eq!(tasks_of(&evs).iter().map(|t| (t.id.as_str(), t.kind, t.status)).collect::<Vec<_>>(), [(EX1, "shell", "running")]);
    assert_eq!(bg_of(&evs).last().unwrap()[0].0, EX1);
    assert_eq!(a.encode_interrupt(), Err("no-turn"), "끊을 본 턴은 없다 — 백그라운드 작업은 목록에서 멈춘다");
    let s = a.encode_stop_task(EX1).unwrap();
    let quiet = a.on_line(&json!({"id": stdin_id(&s.stdin[0]), "result": {"terminated": false}}).to_string());
    assert_eq!(quiet, Step::default(), "terminated:false 는 오류가 아니다");
    let rest = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(tasks_of(&rest).iter().map(|t| (t.id.as_str(), t.status)).collect::<Vec<_>>(), [(EX1, "completed")]);
    assert_eq!(bg_of(&rest), vec![Vec::new()]);
}

/// 에이전트 멈추기 — 그 하위 스레드의 `turn/interrupt` + 그 스레드의 살아 있는 터미널 terminate. 끊긴 하위 턴 = 멈춤 · 멈추라고 보낸 터미널은
/// 목록에 끼지 않는다.
#[test]
fn codex_tile_stop_agent_interrupts_and_terminates() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(AGENT_STOP);
    let mut at = 0;
    let evs = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(ls[at - 1]["fixture"], "stop");
    assert_eq!(bg_of(&evs).last().unwrap().iter().map(|(id, k, _)| (id.as_str(), *k)).collect::<Vec<_>>(), [(S, "agent")]);
    let s = a.encode_stop_task(S).unwrap();
    let sent: Vec<Value> = s.stdin.iter().map(|l| j(l)).collect();
    assert_eq!(sent.iter().map(|v| (v["method"].as_str().unwrap(), v["params"].clone())).collect::<Vec<_>>(), [
        ("turn/interrupt", json!({"threadId": S, "turnId": ST})),
        ("thread/backgroundTerminals/terminate", json!({"threadId": S, "processId": "56336"})),
    ]);
    let rest = feed_until(&mut a, &ls, &mut at, &[("INT_ID", stdin_id(&s.stdin[0])), ("TERM_ID", stdin_id(&s.stdin[1]))]);
    assert_eq!(at, ls.len());
    no_secret(&rest);
    assert!(!rest.iter().any(|e| matches!(e, Ev::Notice { .. } | Ev::TurnEnded { .. } | Ev::ToolFinished { .. })), "{rest:?}");
    // 끊긴 하위 턴의 마지막 사용량이 먼저 온다(토큰만 바뀐 진행)
    assert_eq!(
        tasks_of(&rest).iter().map(|t| (t.id.as_str(), t.status, t.ms, t.tokens)).collect::<Vec<_>>(),
        [(S, "running", None, Some(99999)), (S, "stopped", Some(7649), Some(99999))]
    );
    assert_eq!(bg_of(&rest), vec![Vec::new()]);
    assert_eq!(a.encode_stop_task(S), Err("no-such-task"));
}

/// 끊긴 하위 턴이 남긴 터미널(사람이 멈추지 않은 것)은 셸 작업으로 목록에 든다(threadId = 하위 · 본 대화 도구 줄은 없다).
#[test]
fn codex_tile_sub_terminal_left_after_sub_turn_is_listed() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(AGENT_STOP);
    let mut at = 0;
    feed_until(&mut a, &ls, &mut at, &[]);
    let done = json!({"method": "turn/completed", "params": {"threadId": S, "turn": {"id": ST, "status": "interrupted", "durationMs": 10}}});
    let evs = a.on_line(&done.to_string()).evs;
    let ts = tasks_of(&evs);
    assert!(ts.iter().any(|t| t.id == EX1 && t.kind == "shell" && t.item.is_none() && t.background), "{ts:?}");
    assert_eq!(bg_of(&evs).last().unwrap().iter().map(|(id, k, _)| (id.as_str(), *k)).collect::<Vec<_>>(), [(EX1, "shell")]);
    let s = a.encode_stop_task(EX1).unwrap();
    assert_eq!(j(&s.stdin[0])["params"], json!({"threadId": S, "processId": "56336"}));
}

/// 하위 스레드 토큰 — 뿌리 하위 스레드의 `last` 만 · 바뀔 때만 사건 · 손자 스레드 · 본 스레드 값은 작업에 싣지 않는다.
#[test]
fn codex_tile_sub_tokens_only_from_the_root_sub_thread() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(AGENT_STOP);
    let mut at = 0;
    feed_until(&mut a, &ls, &mut at, &[]);
    let usage = |thread: &str, last: u64| {
        json!({"method": "thread/tokenUsage/updated", "params": {"threadId": thread, "turnId": "x",
            "tokenUsage": {"total": {"totalTokens": last * 10}, "last": {"totalTokens": last}, "modelContextWindow": 258400}}})
        .to_string()
    };
    let s = a.on_line(&usage(S, 1200));
    assert_eq!(tasks_of(&s.evs).iter().map(|t| (t.id.as_str(), t.tokens)).collect::<Vec<_>>(), [(S, Some(1200))]);
    assert!(!s.evs.iter().any(|e| matches!(e, Ev::ContextUsage { .. })), "본 대화 맥락 칩에 닿지 않는다");
    assert_eq!(a.on_line(&usage(S, 1200)), Step::default(), "같은 값은 다시 내지 않는다");
    assert_eq!(a.on_line(&json!({"method": "thread/tokenUsage/updated", "params": {"threadId": S, "tokenUsage": {}}}).to_string()), Step::default(), "값 없음");
    // 하위가 띄운 하위(손자) — 같은 작업이지만 토큰은 싣지 않는다
    let grand = "01a00000-0000-7000-8000-0000000000e9";
    a.on_line(&json!({"method": "item/started", "params": {"threadId": S, "turnId": ST, "item": {"type": "subAgentActivity", "id": "call_g", "kind": "started", "agentThreadId": grand, "agentPath": "/root/ping/g"}}}).to_string());
    assert_eq!(a.on_line(&usage(grand, 777)), Step::default());
    let s = a.on_line(&usage(S, 1500));
    assert_eq!(tasks_of(&s.evs)[0].tokens, Some(1500));
}

/// 칸 꼴 — 틀린 id 는 작업을 만들지 않고 · 이름 마디는 한 줄 · 상한 · 숫자가 아닌 processId 는 터미널로 세지 않는다 · 모르는 하위 스레드 줄은 버린다.
#[test]
fn codex_tile_task_fields_are_checked() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    a.on_line(&json!({"method": "turn/started", "params": {"threadId": M, "turn": {"id": "t1"}}}).to_string());
    let bad = json!({"method": "item/started", "params": {"threadId": M, "item": {"type": "subAgentActivity", "id": "call_x", "kind": "started", "agentThreadId": "bad id!", "agentPath": "/root/x"}}});
    assert!(a.on_line(&bad.to_string()).evs.is_empty());
    let long = format!("/root/{}\nb", "x".repeat(1000));
    let ok = json!({"method": "item/started", "params": {"threadId": M, "item": {"type": "subAgentActivity", "id": "call_y", "kind": "started", "agentThreadId": "sub-1", "agentPath": long}}});
    let s = a.on_line(&ok.to_string());
    let t = tasks_of(&s.evs)[0].clone();
    assert!(!t.description.contains('\n') && t.description.len() <= 240, "{}", t.description.len());
    let cmd = json!({"method": "item/started", "params": {"threadId": M, "item": {"type": "commandExecution", "id": "exec-y", "command": "x", "processId": "p1", "status": "inProgress"}}});
    a.on_line(&cmd.to_string());
    let unknown = json!({"method": "turn/completed", "params": {"threadId": "other-thread", "turn": {"id": "z", "status": "completed"}}});
    assert_eq!(a.on_line(&unknown.to_string()), Step::default(), "모르는 하위 스레드");
    let s = a.on_line(&json!({"method": "turn/completed", "params": {"threadId": M, "turn": {"id": "t1", "status": "completed"}}}).to_string());
    let bg = bg_of(&s.evs);
    assert_eq!(bg.last().unwrap().iter().map(|(id, k, _)| (id.as_str(), *k)).collect::<Vec<_>>(), [("sub-1", "agent")], "숫자가 아닌 processId 는 목록에 없다");
}

fn out_text(a: &Codex, id: &str) -> Option<String> {
    match a.task_output(id) {
        super::task_out::TaskOutput::Text { text, .. } => Some(text),
        super::task_out::TaskOutput::NoSuch => None,
        _ => panic!("모은 꼬리도 없음도 아니다: {id}"),
    }
}

/// 셸 출력 꼬리 — 백그라운드로 넘어간 터미널만(본 턴 뒤에 온 조각 포함) · 끝난 것도 최근 몇 개 · 명령줄은 작업 · 목록 줄에 · 모르는 id 는 없음 ·
/// 사이드 채팅 갈래는 길이 없다. 꼬리는 작업 · 목록 사건에 없다.
#[test]
fn codex_tile_shell_output_tail_and_command() {
    let mut a = ready(true);
    a.encode_user("go", &[], Some("c1")).unwrap();
    let ls = lines(BG_SHELL);
    let mut at = 0;
    let mut evs = feed_until(&mut a, &ls, &mut at, &[]);
    assert_eq!(tasks_of(&evs)[0].command.as_deref(), Some("ping -n 60 127.0.0.1"));
    let rows: Vec<Option<String>> = evs.iter().rev().find_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks.iter().map(|t| t.command.clone()).collect()) } else { None }).unwrap();
    assert!(rows.iter().all(|c| c.as_deref().is_some_and(|c| c.starts_with("ping -n"))), "{rows:?}");
    assert_eq!(out_text(&a, EX1).as_deref(), Some("SECRET-SUB-output"), "전경 때 온 조각도 그 명령의 꼬리다");
    // 본 턴이 끝난 뒤에 오는 조각
    a.on_line(&json!({"method": "item/commandExecution/outputDelta", "params": {"threadId": M, "itemId": EX1, "delta": "\r\nReply 1\r\n\x1b[32mReply 2\x1b[0m\r\n"}}).to_string());
    assert!(out_text(&a, EX1).unwrap().ends_with("\x1b[32mReply 2\x1b[0m\r\n"), "다듬기는 서버가");
    evs.extend(feed_until(&mut a, &ls, &mut at, &[]));
    assert_eq!(out_text(&a, EX2).as_deref(), Some("SECRET-SUB-output"), "끝난 백그라운드 셸도 꼬리가 남는다");
    assert_eq!(out_text(&a, "exec-nope"), None);
    let tasks: Vec<&Ev> = evs.iter().filter(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. })).collect();
    assert!(!serde_json::to_string(&tasks).unwrap().contains("SECRET-SUB"));
    a.close_pending();
    assert_eq!(out_text(&a, EX2), None, "프로세스가 끝나면 잊는다");
    assert!(matches!(ready(false).task_output(EX1), super::task_out::TaskOutput::Unsupported));
}
