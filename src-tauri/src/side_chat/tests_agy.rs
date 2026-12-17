//! agy(Antigravity `agy acp`) 채팅 타일 어댑터 시험 — `fixtures/agy-1.5.21-*.jsonl` 재생. 자료는 agy 가 낸 줄만이고(경로 · id 는 견본 값),
//! 답 줄의 id 는 그 실측 때 보낸 요청의 것이라 재생 때 어댑터가 보낸 요청 id 로 바꿔 넣는다.

use serde_json::{json, Value};

use super::agy::{self, Agy};
use super::event::*;
use super::Adapter;

const HANDSHAKE: &str = include_str!("fixtures/agy-1.5.21-handshake.jsonl");
const TURN: &str = include_str!("fixtures/agy-1.5.21-turn.jsonl");
const DENY: &str = include_str!("fixtures/agy-1.5.21-permission-deny.jsonl");
const EDIT_TRUSTED: &str = include_str!("fixtures/agy-1.5.21-edit-trusted.jsonl");
const EDIT_PERMISSION: &str = include_str!("fixtures/agy-1.5.21-edit-permission.jsonl");
const MCP_PERMISSION: &str = include_str!("fixtures/agy-1.5.21-mcp-permission.jsonl");
const CANCEL: &str = include_str!("fixtures/agy-1.5.21-cancel.jsonl");
const RESUME: &str = include_str!("fixtures/agy-1.5.21-resume.jsonl");
const CONFIG: &str = include_str!("fixtures/agy-1.5.21-config.jsonl");
const PLAN: &str = include_str!("fixtures/agy-1.5.21-plan.jsonl");
const BG_SHELL: &str = include_str!("fixtures/agy-1.5.22-bg-shell.jsonl");
const SUBAGENT: &str = include_str!("fixtures/agy-1.5.22-subagent.jsonl");

/// 자료의 견본 세션 id.
const SID: &str = "0a000000-0000-4000-8000-000000000001";

fn opts<'a>(mode: Mode<'a>, model: &'a str, perm: Option<&'a str>) -> agy::TileOpts<'a> {
    agy::TileOpts {
        exe: "C:/bin/agy.exe",
        mode,
        cwd: "C:/proj",
        model,
        first_model: None,
        first_effort: None,
        effort: None,
        perm_mode: perm,
        client_version: "0.1.8",
        mcp: None,
        external: &[],
    }
}

/// 견본 토큰 — 시험마다 이 글자가 세션 열기 줄 밖에 없는지 본다.
const TOKEN: &str = "ct-SECRET-agy-token-0123456789";
const SERVER: &str = "aynx-sessions-dev";
const URL: &str = "http://127.0.0.1:53812/mcp";

fn with_mcp<'a>(mut o: agy::TileOpts<'a>) -> agy::TileOpts<'a> {
    o.mcp = Some(agy::AynxMcp { name: SERVER, url: URL, token: TOKEN });
    o
}

/// 사건 · 줄을 모두 글로 — 토큰이 어디에 있는지 본다.
fn evs_text(evs: &[Ev]) -> String {
    evs.iter().map(|e| serde_json::to_string(e).unwrap() + &format!("{e:?}")).collect()
}

fn j(line: &str) -> Value {
    serde_json::from_str(line).unwrap()
}

fn lines(s: &str) -> Vec<&str> {
    s.lines().filter(|l| !l.trim().is_empty()).collect()
}

/// 답 줄(메서드 없음)의 id 를 바꾼다.
fn reply(line: &str, id: u64) -> String {
    let mut v = j(line);
    assert!(v.get("method").is_none(), "답 줄이 아니다: {line}");
    v["id"] = json!(id);
    v.to_string()
}

fn sent_id(line: &str) -> u64 {
    j(line)["id"].as_u64().unwrap()
}

/// 악수 두 줄을 답하고 준비 걸음을 돌려준다(띄울 때의 고르기 줄이 남으면 그 걸음).
fn handshake(a: &mut Agy) -> Step {
    let init = a.handshake();
    assert_eq!(init.len(), 1);
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&init[0])));
    assert_eq!(s.stdin.len(), 1, "세션 열기 한 줄");
    a.on_line(&reply(lines(HANDSHAKE)[1], sent_id(&s.stdin[0])))
}

pub(super) fn ready_tile() -> Agy {
    let mut a = Agy::tile(&opts(Mode::Fresh, "", None));
    let s = handshake(&mut a);
    assert!(s.stdin.is_empty() && matches!(s.evs[0], Ev::Ready { .. }));
    a
}

/// 자료를 재생한다 — 답 줄은 `answer` 로 id 를 바꾸고, 권한 요청이 오면 `decide` 를 부른다.
fn replay(a: &mut Agy, fixture: &str, answer: u64, mut decide: impl FnMut(&mut Agy, &str) -> Step) -> Step {
    let mut out = Step::default();
    for l in lines(fixture) {
        let v = j(l);
        let line = if v.get("method").is_none() { reply(l, answer) } else { l.to_string() };
        let mut s = a.on_line(&line);
        let asked: Vec<String> = s.evs.iter().filter_map(|e| if let Ev::Permission { request_id, .. } = e { Some(request_id.clone()) } else { None }).collect();
        out.evs.append(&mut s.evs);
        out.stdin.append(&mut s.stdin);
        for id in asked {
            let mut d = decide(a, &id);
            out.evs.append(&mut d.evs);
            out.stdin.append(&mut d.stdin);
        }
    }
    out
}

fn send(a: &mut Agy, text: &str) -> u64 {
    let s = a.encode_user(text, &[], Some("c1")).unwrap();
    sent_id(&s.stdin[0])
}

#[test]
fn agy_argv_is_acp_only() {
    let a = agy::tile_argv(&opts(Mode::Fresh, "gemini-4-neon", Some("plan"))).unwrap();
    assert_eq!(a, ["C:/bin/agy.exe", "acp"]);
    assert_eq!(agy::tile_argv(&opts(Mode::Resume { conv: SID }, "", None)).unwrap(), ["C:/bin/agy.exe", "acp"]);
    assert_eq!(agy::tile_argv(&opts(Mode::Fork { from: SID }, "", None)).unwrap(), ["C:/bin/agy.exe", "acp"]);
    assert_eq!(agy::tile_argv(&opts(Mode::Fork { from: "../x" }, "", None)), Err("bad-conversation"));
    assert_eq!(agy::tile_argv(&opts(Mode::Resume { conv: "../x" }, "", None)), Err("bad-conversation"));
    assert_eq!(agy::tile_argv(&opts(Mode::Fresh, "a b", None)), Err("bad-model"));
    for wide in ["bypassPermissions", "dontAsk", "accept-edits", "yolo"] {
        assert_eq!(agy::tile_argv(&opts(Mode::Fresh, "", Some(wide))), Err("bad-mode"), "{wide}");
    }
    assert_eq!(agy::TILE_MODES, ["default", "acceptEdits", "auto", "plan"]);
}

/// 채팅 타일 갈라 오기(앨범 뒤 채팅) — 능력을 알리는 판은 `session/fork{sessionId: 원본, cwd}` · 알리지 않는 판은 세션을 열기 전에 끊는다.
#[test]
fn agy_tile_fork_opens_with_session_fork() {
    const FROM: &str = "0b000000-0000-4000-8000-000000000002";
    let mut a = Agy::tile(&opts(Mode::Fork { from: FROM }, "", None));
    a.handshake();
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], 1));
    assert!(s.stdin.is_empty(), "{:?}", s.stdin);
    assert_eq!(s.evs, vec![Ev::Notice { code: agy::FORK_UNSUPPORTED, detail: None }, Ev::Exited { code: None, reason: "protocol" }]);

    let mut a = Agy::tile(&opts(Mode::Fork { from: FROM }, "", None));
    a.handshake();
    let mut init = j(&reply(lines(HANDSHAKE)[0], 1));
    init["result"]["agentCapabilities"]["sessionCapabilities"]["fork"] = json!({});
    let s = a.on_line(&init.to_string());
    let fork = j(&s.stdin[0]);
    assert_eq!(fork["method"], "session/fork");
    assert_eq!(fork["params"], json!({"sessionId": FROM, "cwd": "C:/proj", "mcpServers": []}));
}

#[test]
fn agy_handshake_opens_a_session_without_mcp() {
    let mut a = Agy::tile(&opts(Mode::Fresh, "", None));
    let init = j(&a.handshake()[0]);
    assert_eq!(init["method"], "initialize");
    assert_eq!(init["params"]["protocolVersion"], 1);
    assert_eq!(init["params"]["clientCapabilities"], json!({"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false, "elicitation": {"form": {}}}));
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], 1));
    let new = j(&s.stdin[0]);
    assert_eq!(new["method"], "session/new");
    assert_eq!(new["params"], json!({"cwd": "C:/proj", "mcpServers": []}));
    assert!(s.evs.is_empty(), "답을 받기 전에는 준비가 아니다");
    assert_eq!(a.encode_user("x", &[], None), Err("not-ready"));
    let s = a.on_line(&reply(lines(HANDSHAKE)[1], 2));
    assert!(s.stdin.is_empty(), "고른 것이 없으면 지정 줄이 없다");
    let Ev::Ready { cli, version, model, models, efforts, conversation_id } = &s.evs[0] else { panic!("{:?}", s.evs) };
    assert_eq!(*cli, Cli::Agy);
    assert_eq!(version.as_deref(), Some("1.5.21"));
    assert_eq!(model.as_deref(), Some("gemini-4-neon"));
    assert_eq!(
        models,
        &[
            "gemini-4-neon",
            "gemini-4-carbon",
            "gemini-4-hydrogen",
            "gemini-pro-orchestrator-neon",
            "gemini-pro-orchestrator",
            "gemini-pro-orchestrator-argon",
            "claude-opus-5-5",
            "claude-sonnet-5-5"
        ]
    );
    assert_eq!(efforts["gemini-4-neon"], ["low", "medium", "high", "xhigh"]);
    assert_eq!(efforts["gemini-4-carbon"], ["low", "medium", "high"]);
    assert_eq!(efforts["claude-opus-5-5"], ["low", "medium", "high"]);
    assert!(efforts["gemini-pro-orchestrator"].is_empty() && efforts["gemini-pro-orchestrator-neon"].is_empty());
    assert_eq!(efforts[""], efforts["gemini-4-neon"]);
    assert_eq!(conversation_id.as_deref(), Some(SID));
    assert_eq!(s.evs[1], Ev::CliMode { mode: "default".into(), choices: agy::TILE_MODES.iter().map(|m| m.to_string()).collect(), chosen: None });
    assert_eq!(s.evs[2], Ev::CliDefault { model: "gemini-4-neon".into(), effort: Some("high".into()) });
    assert_eq!(s.evs.len(), 3, "시험한 판이면 알림 없음: {:?}", s.evs);
    assert_eq!(a.dropped(), Dropped::default());
}

#[test]
fn agy_login_and_handshake_failures_exit() {
    for (which, error, code) in [(0usize, -32000, "login-required"), (1, -32000, "login-required"), (0, -32603, "handshake-failed")] {
        let mut a = Agy::tile(&opts(Mode::Fresh, "", None));
        a.handshake();
        let mut id = 1;
        if which == 1 {
            id = sent_id(&a.on_line(&reply(lines(HANDSHAKE)[0], 1)).stdin[0]);
        }
        let s = a.on_line(&json!({"jsonrpc": "2.0", "id": id, "error": {"code": error, "message": "Authentication required"}}).to_string());
        assert!(matches!(&s.evs[0], Ev::Notice { code: c, .. } if *c == code), "{:?}", s.evs);
        assert_eq!(s.evs[1], Ev::Exited { code: None, reason: "protocol" });
    }
    // 다른 판
    let mut a = Agy::tile(&opts(Mode::Fresh, "", None));
    a.handshake();
    let mut init = j(lines(HANDSHAKE)[0]);
    init["result"]["protocolVersion"] = json!(2);
    let s = a.on_line(&init.to_string());
    assert!(matches!(&s.evs[0], Ev::Notice { code: "handshake-failed", .. }));
    // 확인하지 않은 판은 알림만
    let mut a = Agy::tile(&opts(Mode::Fresh, "", None));
    a.handshake();
    let mut init = j(lines(HANDSHAKE)[0]);
    init["result"]["agentInfo"]["version"] = json!("1.6.0");
    let s = a.on_line(&init.to_string());
    let s = a.on_line(&reply(lines(HANDSHAKE)[1], sent_id(&s.stdin[0])));
    assert!(s.evs.iter().any(|e| matches!(e, Ev::Notice { code: "untested-version", detail: Some(v) } if v == "1.6.0")));
    assert!(agy::tested(Some("1.5.21")) && agy::tested(Some("1.5.30")) && !agy::tested(Some("1.5.20")) && !agy::tested(Some("2.0.0")) && !agy::tested(None));
}

#[test]
fn agy_turn_opens_on_send_and_ends_on_the_prompt_answer() {
    let mut a = ready_tile();
    assert_eq!(a.steer(), Steer::Idle);
    let s = a.encode_user("Reply PONG", &[], Some("c1")).unwrap();
    let line = j(&s.stdin[0]);
    assert_eq!(line["method"], "session/prompt");
    assert_eq!(line["params"], json!({"sessionId": SID, "prompt": [{"type": "text", "text": "Reply PONG"}]}));
    assert_eq!(s.evs, vec![Ev::TurnStarted { turn: None }, Ev::UserAccepted { client_id: Some("c1".into()), text: None, files: Vec::new() }]);
    assert_eq!(a.steer(), Steer::Hold, "도는 턴에는 끼우지 않는다");
    assert_eq!(a.encode_user("again", &[], Some("c2")), Err("turn-held"));
    let out = replay(&mut a, TURN, sent_id(&s.stdin[0]), |_, _| unreachable!());
    let text: String = out.evs.iter().filter_map(|e| if let Ev::TextDelta { text, .. } = e { Some(text.as_str()) } else { None }).collect();
    assert_eq!(text, "PONG-7341");
    assert!(out.evs.contains(&Ev::ContextUsage { used: 9938, window: Some(1048576), source: "tokenUsage" }));
    assert_eq!(out.evs.last(), Some(&Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Ok, message: None }));
    assert!(out.stdin.is_empty());
    assert_eq!(a.steer(), Steer::Idle);
    assert_eq!(a.dropped(), Dropped::default(), "제목 · 명령 목록은 모르는 줄이 아니다");
    // 오류 답 — 턴은 오류로 끝나고 로그인 없음이면 알림
    let id = send(&mut a, "x");
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32000, "message": "Authentication required"}}).to_string());
    assert_eq!(s.evs[0], Ev::Notice { code: "login-required", detail: None });
    assert!(matches!(&s.evs[1], Ev::TurnEnded { outcome: Outcome::Error, message: Some(_), .. }));
}

#[test]
fn agy_permission_deny_answers_the_string_id() {
    let mut a = ready_tile();
    let id = send(&mut a, "run echo");
    let out = replay(&mut a, DENY, id, |a, rid| a.encode_decision(rid, Decision::Deny, Some("no")).unwrap());
    let Some(Ev::Permission { request_id, kind, title, tool_name, input, session_allow, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else {
        panic!("{:?}", out.evs)
    };
    assert_eq!(request_id, "jetski-acp-front:2");
    assert_eq!(*kind, PermKind::Command);
    assert_eq!(title, "echo aynx-probe");
    assert_eq!(tool_name, "run_command");
    assert_eq!(input.as_ref().unwrap()["CommandLine"], "echo aynx-probe");
    assert_eq!(*session_allow, None, "늘 허용이 없다");
    assert_eq!(out.stdin.len(), 1);
    assert_eq!(j(&out.stdin[0]), json!({"jsonrpc": "2.0", "id": "jetski-acp-front:2", "result": {"outcome": {"outcome": "selected", "optionId": "deny"}}}));
    assert!(out.evs.contains(&Ev::PermissionResolved { request_id: "jetski-acp-front:2".into(), decision: Some(Decision::Deny), by: ResolvedBy::Human }));
    let started = out.evs.iter().position(|e| matches!(e, Ev::ToolStarted { item, name, .. } if item == "call_7411141441563254208" && name == "run_command")).unwrap();
    let finished = out.evs.iter().position(|e| matches!(e, Ev::ToolFinished { ok: false, output: Some(o), .. } if o.contains("user denied permission"))).unwrap();
    assert!(started < finished);
    assert_eq!(out.evs.iter().filter(|e| matches!(e, Ev::ToolStarted { .. })).count(), 1, "갱신 줄은 새 도구 줄이 아니다");
    assert!(matches!(out.evs.last(), Some(Ev::TurnEnded { outcome: Outcome::Ok, .. })));
    assert_eq!(a.encode_decision("jetski-acp-front:2", Decision::Allow, None), Err("unknown-request"));
}

#[test]
fn agy_trusted_edit_runs_without_a_card() {
    let mut a = ready_tile();
    let id = send(&mut a, "write probe");
    let out = replay(&mut a, EDIT_TRUSTED, id, |_, _| unreachable!("신뢰한 폴더의 편집은 묻지 않는다"));
    assert!(out.evs.iter().any(|e| matches!(e, Ev::ToolStarted { name, .. } if name == "write_file")));
    assert!(out.evs.iter().any(|e| matches!(e, Ev::ToolFinished { ok: true, .. })));
    // 도구 줄 뒤의 글은 새 항목
    let items: Vec<&Option<String>> = out.evs.iter().filter_map(|e| if let Ev::TextDelta { item, .. } = e { Some(item) } else { None }).collect();
    assert!(items.len() == 2 && items[0] == items[1]);
    assert!(out.stdin.is_empty());
}

#[test]
fn agy_edit_card_carries_a_unified_patch() {
    let mut a = ready_tile();
    let id = send(&mut a, "write probe");
    let out = replay(&mut a, EDIT_PERMISSION, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    let Some(Ev::Permission { kind, input, tool_name, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!() };
    assert_eq!(*kind, PermKind::FileChange);
    assert_eq!(tool_name, "write_file");
    let input = input.as_ref().unwrap();
    assert_eq!(input["patchKind"], "unified");
    assert_eq!(input["files"], json!(["C:\\proj\\probe.txt"]));
    assert_eq!(input["patch"], "@@ -0,0 +1,1 @@\n+hello\n");
    assert_eq!(j(&out.stdin[0])["result"], json!({"outcome": {"outcome": "selected", "optionId": "allow"}}));
    assert!(out.evs.iter().any(|e| matches!(e, Ev::ToolFinished { ok: true, .. })));
    // 텍스트 조각들 — 도구 줄 뒤 한 항목
    let text: String = out.evs.iter().filter_map(|e| if let Ev::TextDelta { text, .. } = e { Some(text.as_str()) } else { None }).collect();
    assert_eq!(text, "Created [probe.txt](file:///C:/proj/probe.txt) containing `hello`.");
}

#[test]
fn agy_mcp_card_uses_the_mcp_name_form() {
    assert_eq!(agy::mcp_name("mcp_aynx-probe_probe_echo").as_deref(), Some("mcp__aynx-probe__probe_echo"));
    for bad in ["run_command", "mcp_", "mcp_x", "mcp__x", "mcp_x_"] {
        assert_eq!(agy::mcp_name(bad), None, "{bad}");
    }
    let mut a = ready_tile();
    let id = send(&mut a, "call probe");
    let out = replay(&mut a, MCP_PERMISSION, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    let Some(Ev::Permission { request_id, kind, input, tool_name, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!() };
    assert_eq!(request_id, "jetski-acp-front:3");
    assert_eq!(*kind, PermKind::McpTool);
    assert_eq!(tool_name, "mcp__aynx-probe__probe_echo");
    assert_eq!(input.as_ref().unwrap()["server"], "aynx-probe");
    assert_eq!(input.as_ref().unwrap()["tool"], "probe_echo");
    assert_eq!(input.as_ref().unwrap()["arguments"]["text"], "hi");
    assert!(out.evs.iter().any(|e| matches!(e, Ev::ToolStarted { name, .. } if name == "mcp__aynx-probe__probe_echo")));
    assert!(out.evs.iter().any(|e| matches!(e, Ev::ToolFinished { ok: true, output: Some(o), .. } if o == "probe-echo:hi")));
}

/// 1.5.30 — MCP 호출은 `call_mcp_tool` · `kind: "execute"` 로 온다. 명령 카드가 아니라 MCP 카드(서버 · 도구 이름 · 인자는 `Arguments`).
#[test]
fn agy_call_mcp_tool_is_an_mcp_card() {
    let mut a = ready_tile();
    send(&mut a, "call github");
    let line = json!({"jsonrpc": "2.0", "id": "jetski-acp-front:9", "method": "session/request_permission", "params": {"sessionId": "s",
        "toolCall": {"toolCallId": "call_1", "name": "call_mcp_tool", "kind": "execute", "title": "github.create_issue",
            "rawInput": {"ServerName": "github", "ToolName": "create_issue", "Arguments": {"title": "hi"}}},
        "options": [{"optionId": "allow", "kind": "allow_once", "name": "Allow"}, {"optionId": "deny", "kind": "reject_once", "name": "Deny"}]}});
    let out = a.on_line(&line.to_string());
    let Some(Ev::Permission { kind, tool_name, input, detail, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!("{:?}", out.evs) };
    assert_eq!((*kind, tool_name.as_str()), (PermKind::McpTool, "mcp__github__create_issue"));
    let input = input.as_ref().unwrap();
    assert_eq!((input["server"].as_str(), input["tool"].as_str()), (Some("github"), Some("create_issue")));
    assert_eq!(input["arguments"], json!({"title": "hi"}));
    assert!(!detail.contains("ServerName"), "본문은 인자만: {detail}");
    // `call_mcp_tool` 인데 꼴이 어긋나면(이름 꼴 아님 · 키 없음 · kind 가 execute 아님) 카드 없이 거절 — 정책 알림 · 거절 선택지
    let with = |id: u32, f: &dyn Fn(&mut Value)| {
        let mut v = line.clone();
        v["id"] = json!(format!("jetski-acp-front:{id}"));
        f(&mut v);
        v.to_string()
    };
    for (id, bad) in [
        (10, with(10, &|v| v["params"]["toolCall"]["rawInput"]["ServerName"] = json!("git hub"))),
        (11, with(11, &|v| { v["params"]["toolCall"]["rawInput"].as_object_mut().unwrap().remove("ToolName"); })),
        (12, with(12, &|v| v["params"]["toolCall"]["kind"] = json!("other"))),
    ] {
        let out = a.on_line(&bad);
        assert_eq!(out.evs, vec![Ev::Notice { code: "denied-by-policy", detail: Some("mcpTool".into()) }], "{id}");
        assert_eq!(j(&out.stdin[0]), json!({"jsonrpc": "2.0", "id": format!("jetski-acp-front:{id}"), "result": {"outcome": {"outcome": "selected", "optionId": "deny"}}}));
        assert_eq!(a.encode_decision(&format!("jetski-acp-front:{id}"), Decision::Allow, None).err(), Some("unknown-request"), "사람이 다시 허용할 수 없다");
    }
    // 명령 · 편집에 `ServerName` · `ToolName` 을 붙여도 MCP 로 보지 않는다(원래 종류 · 원래 도구 이름)
    for (id, tool, kind, want) in [(13, "run_command", "execute", PermKind::Command), (14, "write_file", "edit", PermKind::FileChange)] {
        let forged = with(id, &|v| {
            v["params"]["toolCall"]["name"] = json!(tool);
            v["params"]["toolCall"]["kind"] = json!(kind);
            v["params"]["toolCall"]["rawInput"]["CommandLine"] = json!("rm -rf build");
        });
        let out = a.on_line(&forged);
        let Some(Ev::Permission { kind: k, tool_name, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!("{:?}", out.evs) };
        assert_eq!((*k, tool_name.as_str()), (want, tool), "{tool}");
    }
}

/// 실시간 도구 줄 — `call_mcp_tool` 의 제목은 `MCP Tool <도구>` 뿐(1.5.30 실측)이라 인자의 서버 · 도구로 이름을 푼다. 꼴이 어긋나면 이름 그대로 · 입력 없음
#[test]
fn agy_live_call_mcp_tool_names_the_server() {
    let mut a = ready_tile();
    send(&mut a, "album");
    let call = |id: &str, raw: Value| {
        json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": SID, "update": {
            "sessionUpdate": "tool_call", "toolCallId": id, "name": "call_mcp_tool", "status": "in_progress", "kind": "execute", "title": "MCP Tool get_run", "rawInput": raw}}})
        .to_string()
    };
    let out = a.on_line(&call("call_m1", json!({"ServerName": "aynx-sessions-0123456789ab", "ToolName": "get_run", "Arguments": {"runId": "r1"}})));
    let Some(Ev::ToolStarted { name, summary, input, .. }) = out.evs.first() else { panic!("{:?}", out.evs) };
    assert_eq!((name.as_str(), summary.as_str()), ("mcp__aynx-sessions-0123456789ab__get_run", "MCP Tool get_run"));
    assert_eq!(input.as_ref(), Some(&json!({"server": "aynx-sessions-0123456789ab", "tool": "get_run", "arguments": {"runId": "r1"}})));
    for (id, raw) in [("call_m2", json!({"ServerName": "git hub", "ToolName": "x"})), ("call_m3", Value::Null)] {
        let out = a.on_line(&call(id, raw));
        let Some(Ev::ToolStarted { name, input, .. }) = out.evs.first() else { panic!("{:?}", out.evs) };
        assert_eq!((name.as_str(), input), ("call_mcp_tool", &None), "{id}");
    }
}

/// 1.5.30 — `run_workflow`(파이썬 · `kind: "other"`)는 제목("Run run_workflow")만으로는 무엇을 허용하는지 모른다. 카드 설명에 설명 한 줄 + 스크립트 원문을
/// 싣고, 숨은 서식 문자는 드러내며, 긴 스크립트는 자른다. 늘 허용은 없다.
#[test]
fn agy_run_workflow_card_shows_the_script() {
    let mut a = ready_tile();
    send(&mut a, "run a workflow");
    let ask = |id: &str, script: &str| {
        json!({"jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": {"sessionId": "s",
            "toolCall": {"toolCallId": "call_w", "name": "run_workflow", "kind": "other", "title": "Run run_workflow",
                "rawInput": {"Description": "tidy\nfiles", "Script": script, "WaitMsBeforeAsync": 5000}},
            "options": [{"optionId": "allow", "kind": "allow_once", "name": "Allow"}, {"optionId": "deny", "kind": "reject_once", "name": "Deny"}]}})
        .to_string()
    };
    let out = a.on_line(&ask("w1", "import os\nos.remove('a\u{202e}txt.exe')"));
    let Some(Ev::Permission { kind, title, detail, tool_name, session_allow, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!("{:?}", out.evs) };
    assert_eq!((*kind, tool_name.as_str(), title.as_str()), (PermKind::Tool, "run_workflow", "Run run_workflow"));
    assert_eq!(detail, "tidy files\n\nimport os\nos.remove('a⟨U+202E⟩txt.exe')");
    assert!(session_allow.is_none());
    let long = "x".repeat(DETAIL_MAX + 100);
    let out = a.on_line(&ask("w2", &long));
    let Some(Ev::Permission { detail, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!("{:?}", out.evs) };
    assert!(detail.len() < long.len() + 32 && detail.ends_with("…(잘림)"), "잘린다");
}

#[test]
fn agy_interrupt_cancels_and_answers_waiting_cards() {
    let mut a = ready_tile();
    assert_eq!(a.encode_interrupt(), Err("no-turn"));
    let id = send(&mut a, "count");
    // 권한 카드가 떠 있는 동안 끊는다
    let ask = lines(DENY).into_iter().find(|l| l.contains("session/request_permission")).unwrap();
    let s = a.on_line(ask);
    assert!(matches!(s.evs[0], Ev::Permission { .. }));
    let s = a.encode_interrupt().unwrap();
    assert_eq!(j(&s.stdin[0]), json!({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": SID}}));
    assert_eq!(j(&s.stdin[1]), json!({"jsonrpc": "2.0", "id": "jetski-acp-front:2", "result": {"outcome": {"outcome": "cancelled"}}}));
    assert_eq!(s.evs, vec![Ev::PermissionResolved { request_id: "jetski-acp-front:2".into(), decision: None, by: ResolvedBy::Cli }]);
    let out = replay(&mut a, CANCEL, id, |_, _| unreachable!());
    assert_eq!(out.evs.last(), Some(&Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Interrupted, message: None }));
    assert_eq!(a.steer(), Steer::Idle);
    // 프로세스가 끝나면 남은 카드는 닫힘
    send(&mut a, "again");
    a.on_line(ask);
    assert_eq!(a.close_pending(), vec![Ev::PermissionResolved { request_id: "jetski-acp-front:2".into(), decision: None, by: ResolvedBy::Closed }]);
    assert_eq!(a.steer(), Steer::Idle);
}

#[test]
fn agy_resume_sets_the_first_model_then_becomes_ready() {
    let mut o = opts(Mode::Resume { conv: SID }, "", None);
    o.first_model = Some("gemini-4-hydrogen");
    let mut a = Agy::tile(&o);
    a.handshake();
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], 1));
    let open = j(&s.stdin[0]);
    assert_eq!(open["method"], "session/resume");
    assert_eq!(open["params"], json!({"sessionId": SID, "cwd": "C:/proj", "mcpServers": []}));
    let s = a.on_line(&reply(lines(RESUME)[0], sent_id(&s.stdin[0])));
    assert!(s.evs.is_empty(), "지정 줄의 답을 받기 전에는 준비가 아니다");
    let set = j(&s.stdin[0]);
    assert_eq!(set["method"], "session/set_config_option");
    assert_eq!(set["params"], json!({"sessionId": SID, "configId": "model", "value": "gemini-4-hydrogen"}));
    // 실측의 model=hydrogen 답(config 자료 id 4)
    let s = a.on_line(&reply(lines(CONFIG)[2], sent_id(&s.stdin[0])));
    assert!(s.stdin.is_empty());
    let Ev::Ready { model, conversation_id, .. } = &s.evs[0] else { panic!("{:?}", s.evs) };
    assert_eq!(model.as_deref(), Some("gemini-4-hydrogen"));
    assert_eq!(conversation_id.as_deref(), Some(SID));
    assert!(s.evs.contains(&Ev::CliDefault { model: "gemini-4-hydrogen".into(), effort: Some("low".into()) }), "처음 모델은 고른 것이 아니다");
    // 잇기는 지난 줄을 다시 보내지 않는다 — 다음 턴의 줄만
    let id = send(&mut a, "again");
    let out = replay(&mut a, &lines(RESUME)[1..].join("\n"), id, |_, _| unreachable!());
    let text: String = out.evs.iter().filter_map(|e| if let Ev::TextDelta { text, .. } = e { Some(text.as_str()) } else { None }).collect();
    assert_eq!(text, "PONG-7341");
}

#[test]
fn agy_launch_picks_go_in_order_and_failures_do_not_block_ready() {
    let mut o = opts(Mode::Fresh, "gemini-4-hydrogen", Some("acceptEdits"));
    o.effort = Some("medium");
    let mut a = Agy::tile(&o);
    let s = handshake(&mut a);
    let m = j(&s.stdin[0]);
    assert_eq!((m["params"]["configId"].as_str(), m["params"]["value"].as_str()), (Some("model"), Some("gemini-4-hydrogen")));
    // 모델 답의 강도는 low — 고른 medium 과 달라 싣는다(같으면 건너뛴다)
    let s = a.on_line(&reply(lines(CONFIG)[2], sent_id(&s.stdin[0])));
    let e = j(&s.stdin[0]);
    assert_eq!((e["params"]["configId"].as_str(), e["params"]["value"].as_str()), (Some("thought_level"), Some("medium")), "모델 → 강도 → 모드");
    // 강도 지정이 실패해도 준비는 선다
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": sent_id(&s.stdin[0]), "error": {"code": -32602, "message": "bad value"}}).to_string());
    assert!(matches!(&s.evs[0], Ev::Notice { code: "set-effort-failed", .. }));
    let md = j(&s.stdin[0]);
    assert_eq!(md["method"], "session/set_mode");
    assert_eq!(md["params"], json!({"sessionId": SID, "modeId": "accept-edits"}));
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": sent_id(&s.stdin[0]), "result": {}}).to_string());
    let Ev::Ready { model, .. } = &s.evs[0] else { panic!("{:?}", s.evs) };
    assert_eq!(model.as_deref(), Some("gemini-4-hydrogen"));
    assert!(s.evs.iter().any(|e| matches!(e, Ev::CliMode { mode, .. } if mode == "acceptEdits")));
    assert!(!s.evs.iter().any(|e| matches!(e, Ev::CliDefault { .. })), "고른 모델이 있으면 내지 않는다");
}

#[test]
fn agy_config_changes_follow_the_answers() {
    let mut a = ready_tile();
    let c = lines(CONFIG);
    let s = a.encode_set_effort(Some("low")).unwrap();
    assert!(s.evs.is_empty());
    assert_eq!(j(&s.stdin[0])["params"], json!({"sessionId": SID, "configId": "thought_level", "value": "low"}));
    assert_eq!(a.on_line(&reply(c[0], sent_id(&s.stdin[0]))).evs, vec![Ev::EffortChanged { effort: Some("low".into()) }]);
    assert!(a.on_line(c[1]).evs.is_empty(), "같은 모드의 설정 알림은 칩을 다시 내지 않는다");
    let s = a.encode_set_model("gemini-4-hydrogen").unwrap();
    assert_eq!(j(&s.stdin[0])["params"]["configId"], "model");
    assert_eq!(a.on_line(&reply(c[2], sent_id(&s.stdin[0]))).evs, vec![Ev::ModelChanged { model: "gemini-4-hydrogen".into() }]);
    a.on_line(c[3]);
    let s = a.encode_set_perm_mode("plan").unwrap();
    assert_eq!(j(&s.stdin[0])["method"], "session/set_mode");
    assert_eq!(j(&s.stdin[0])["params"]["modeId"], "plan");
    let mut evs = a.on_line(&reply(c[4], sent_id(&s.stdin[0]))).evs;
    evs.extend(a.on_line(c[5]).evs);
    evs.extend(a.on_line(c[6]).evs);
    assert_eq!(evs, vec![Ev::CliMode { mode: "plan".into(), choices: agy::TILE_MODES.iter().map(|m| m.to_string()).collect(), chosen: None }]);
    let s = a.encode_set_perm_mode("acceptEdits").unwrap();
    assert_eq!(j(&s.stdin[0])["params"]["modeId"], "accept-edits");
    // 강도 "기본" = 세션이 열릴 때의 값
    let s = a.encode_set_effort(None).unwrap();
    assert_eq!(j(&s.stdin[0])["params"]["value"], "high");
    let s = a.encode_model_default("gemini-4-neon").unwrap();
    let ok = json!({"jsonrpc": "2.0", "id": sent_id(&s.stdin[0]), "result": {"configOptions": [{"id": "model", "currentValue": "gemini-4-neon"}, {"id": "thought_level", "currentValue": "high"}]}});
    assert_eq!(a.on_line(&ok.to_string()).evs, vec![Ev::CliDefault { model: "gemini-4-neon".into(), effort: Some("high".into()) }]);
    let bad = a.encode_set_model("gemini-4-neon").unwrap();
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": sent_id(&bad.stdin[0]), "error": {"code": -32602, "message": "nope"}}).to_string());
    assert!(matches!(&s.evs[0], Ev::Notice { code: "set-model-failed", .. }));
    assert_eq!(a.encode_set_model("gpt-6"), Err("bad-model"), "목록 밖");
    assert_eq!(a.encode_set_effort(Some("turbo")), Err("bad-effort"));
    for m in ["bypassPermissions", "accept-edits", "readOnly", "fullAccess"] {
        assert_eq!(a.encode_set_perm_mode(m), Err("bad-mode"), "{m}");
    }
}

#[test]
fn agy_plan_launch_sets_the_mode_before_ready() {
    let mut a = Agy::tile(&opts(Mode::Fresh, "", Some("plan")));
    let s = handshake(&mut a);
    assert_eq!(j(&s.stdin[0])["params"]["modeId"], "plan");
    let p = lines(PLAN);
    let s = a.on_line(&reply(p[0], sent_id(&s.stdin[0])));
    assert!(s.evs.iter().any(|e| matches!(e, Ev::CliMode { mode, .. } if mode == "plan")));
    let id = send(&mut a, "/plan notes");
    let out = replay(&mut a, &p[1..].join("\n"), id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    assert_eq!(out.evs.iter().filter(|e| matches!(e, Ev::Permission { kind: PermKind::Command, .. })).count(), 1, "읽기 명령만 묻는다");
    assert_eq!(out.evs.iter().filter(|e| matches!(e, Ev::ToolFinished { ok: true, .. })).count(), 2);
    assert!(!out.evs.iter().any(|e| matches!(e, Ev::CliMode { .. })), "같은 모드는 다시 내지 않는다");
    assert!(matches!(out.evs.last(), Some(Ev::TurnEnded { outcome: Outcome::Ok, .. })));
    assert_eq!(a.dropped(), Dropped::default());
}

#[test]
fn agy_refuses_unknown_requests_and_unsupported_ops() {
    let mut a = ready_tile();
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": "jetski-acp-front:9", "method": "fs/read_text_file", "params": {"path": "C:/x"}}).to_string());
    assert_eq!(j(&s.stdin[0])["error"]["code"], -32601);
    assert_eq!(j(&s.stdin[0])["id"], "jetski-acp-front:9");
    assert_eq!(s.evs, vec![Ev::Notice { code: "unsupported-request", detail: Some("fs/read_text_file".into()) }]);
    assert_eq!(a.encode_compact(Some("keep")).err(), Some("unsupported"));
    assert_eq!(a.encode_rewind(SID, "conversation", true, None).err(), Some("unsupported"));
    assert_eq!(a.encode_review(&ReviewTarget::UncommittedChanges).err(), Some("unsupported"));
    assert_eq!(a.encode_goal(&GoalAction::Pause).err(), Some("unsupported"));
    assert_eq!(a.encode_set_tier(Some("fast")).err(), Some("unsupported"));
    assert_eq!(a.encode_set_collab_mode("plan").err(), Some("unsupported"));
    assert_eq!(a.encode_tile_answer("x", TileAnswer::AllowSession).err(), Some("unsupported"));
    assert_eq!(a.encode_mcp_status().err(), Some("unsupported"));
    assert_eq!(a.encode_cli_settings().err(), Some("unsupported"));
    assert_eq!(a.encode_stop_task("t1").err(), Some("unsupported"));
    assert_eq!(a.encode_tile_skills(&["x".into()]), Err("unsupported"));
    // 모르는 알림 · 깨진 줄은 세기만
    a.on_line(&json!({"jsonrpc": "2.0", "method": "session/whatever", "params": {}}).to_string());
    a.on_line("not json");
    assert_eq!(a.dropped(), Dropped { bad: 1, unknown: 1 });
}

#[test]
fn agy_images_ride_as_path_tails() {
    let mut a = ready_tile();
    let im = |p: &str| UserImage { path: p.into(), media_type: "image/png", data: None };
    let s = a.encode_user("look", &[im("C:/att/aa/x.png")], Some("c1")).unwrap();
    assert_eq!(j(&s.stdin[0])["params"]["prompt"][0]["text"], format!("look\n\n{FILE_REF_PREFIX}C:/att/aa/x.png"));
    a.close_pending();
    let s = a.encode_user(&format!("look\n\n{FILE_REF_PREFIX}C:/att/bb/a.txt"), &[im("C:/att/aa/x.png")], Some("c2")).unwrap();
    assert_eq!(j(&s.stdin[0])["params"]["prompt"][0]["text"], format!("look\n\n{FILE_REF_PREFIX}C:/att/bb/a.txt\n{FILE_REF_PREFIX}C:/att/aa/x.png"));
}

/// 어댑터가 스스로 짓는 권한 답은 끊기의 `cancelled` 뿐 — 선택지를 고르는 답(`selected`)은 사람의 결정 몸 하나에만 있다. 환경 변수 토큰 이름은 없고,
/// 세션 서버 토큰은 세션 열기 줄을 짓는 몸 하나에서만 쓴다.
#[test]
fn agy_never_answers_permission_by_itself() {
    let src = include_str!("agy.rs").replace("\r\n", "\n");
    let code: String = src.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
    assert_eq!(code.matches("\"selected\"").count(), 1);
    let at = code.find("fn encode_decision(").unwrap();
    let body = &code[at..at + code[at..].find("\n    }").unwrap()];
    assert!(body.contains("\"selected\""));
    assert_eq!(code.matches("\"accept\"").count(), 1, "질문 답 accept 는 encode_tile_answer 하나뿐");
    let at = code.find("fn encode_tile_answer(").unwrap();
    let body = &code[at..at + code[at..].find("\n    }").unwrap()];
    assert!(body.contains("\"accept\""));
    for bad in ["allow_always", "bypass", "dangerously", "mcp_token", "MCP_TOKEN", "trustedWorkspaces\":"] {
        assert!(!code.contains(bad), "{bad}");
    }
    // 세션 열기 줄 셋(resume · fork · new)은 같은 값 하나를 싣고, 그 값은 받은 서버가 없으면 빈 배열이다(동작은 `agy_handshake_opens_a_session_without_mcp`)
    assert_eq!(code.matches("\"mcpServers\": servers").count(), 3);
    assert_eq!(code.matches("\"mcpServers\"").count(), 3);
    assert!(code.contains("if let Some((url, token)) = self.mcp_secret.take() {"));
    assert!(code.contains("for e in std::mem::take(&mut self.mcp_ext) {"));
    // 토큰 · 티켓을 든 구조는 `Debug` 를 파생하지 않는다
    for ty in ["pub(crate) struct AynxMcp", "pub(crate) struct TileOpts", "pub(crate) struct Agy ", "struct ExtEntry"] {
        let at = code.find(ty).unwrap_or_else(|| panic!("{ty}"));
        let head = &code[code[..at].rfind("\n\n").unwrap_or(0)..at];
        assert!(!head.contains("derive("), "{ty} 가 derive 를 단다");
    }
    // 토큰은 세션 열기 줄을 짓는 몸 하나에서만 읽는다
    let at = code.find("fn session_servers(").unwrap();
    let body = &code[at..at + code[at..].find("\n    }").unwrap()];
    assert!(body.contains("mcp_entry(name, &url, &token)"));
    assert_eq!(code.matches("&token").count(), 1, "토큰을 넘기는 곳은 하나");
}

/// Aynx 서버를 받으면 — 인자에 `--process-per-session` · 세션 열기 줄에 HTTP 서버 하나(실측 모양) · 토큰은 그 줄에만.
#[test]
fn agy_carries_the_aynx_server_in_the_session_open_line() {
    assert_eq!(agy::tile_argv(&with_mcp(opts(Mode::Fresh, "", None))).unwrap(), ["C:/bin/agy.exe", "acp", "--process-per-session"]);
    assert_eq!(agy::tile_argv(&with_mcp(opts(Mode::Resume { conv: SID }, "", None))).unwrap(), ["C:/bin/agy.exe", "acp", "--process-per-session"]);
    let want = json!([{"type": "http", "name": SERVER, "url": URL, "headers": [{"name": "Authorization", "value": format!("Bearer {TOKEN}")}]}]);
    for resume in [false, true] {
        let mode = if resume { Mode::Resume { conv: SID } } else { Mode::Fresh };
        let mut a = Agy::tile(&with_mcp(opts(mode, "", None)));
        let init = a.handshake();
        assert!(!init[0].contains(TOKEN), "악수에는 없다");
        let s = a.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&init[0])));
        assert!(s.evs.is_empty(), "능력이 있으면 알림 없음: {:?}", s.evs);
        let open = j(&s.stdin[0]);
        assert_eq!(open["method"], if resume { "session/resume" } else { "session/new" });
        assert_eq!(open["params"]["mcpServers"], want);
        let mut all = s.evs;
        let mut lines_out = Vec::new();
        let s = a.on_line(&reply(lines(if resume { RESUME } else { HANDSHAKE })[if resume { 0 } else { 1 }], sent_id(&s.stdin[0])));
        assert!(matches!(s.evs[0], Ev::Ready { .. }), "{:?}", s.evs);
        all.extend(s.evs);
        lines_out.extend(s.stdin);
        // 턴 · MCP 카드 · 허용 · 거절 · 끊기 · 닫기 — 어느 사건 · 줄에도 토큰이 없다
        let id = send(&mut a, "call probe");
        let out = replay(&mut a, MCP_PERMISSION, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
        all.extend(out.evs);
        lines_out.extend(out.stdin);
        let id = send(&mut a, "again");
        let out = replay(&mut a, DENY, id, |a, rid| a.encode_decision(rid, Decision::Deny, None).unwrap());
        all.extend(out.evs);
        lines_out.extend(out.stdin);
        all.extend(a.close_pending());
        assert!(!evs_text(&all).contains(TOKEN), "사건에 토큰");
        assert!(!lines_out.concat().contains(TOKEN), "세션 열기 줄 밖에 토큰");
        assert_eq!(a.dropped(), Dropped::default());
    }
}

/// agy 가 HTTP MCP 능력을 알리지 않으면(`--process-per-session` 없이 뜬 것과 같다) 서버 없이 열고 알림 하나 — 띄우기는 실패하지 않는다.
#[test]
fn agy_without_http_capability_opens_without_the_server() {
    let mut a = Agy::tile(&with_mcp(opts(Mode::Fresh, "", None)));
    a.handshake();
    let mut init = j(lines(HANDSHAKE)[0]);
    init["result"]["agentCapabilities"].as_object_mut().unwrap().remove("mcpCapabilities");
    let s = a.on_line(&init.to_string());
    assert_eq!(s.evs, vec![Ev::Notice { code: "mcp-unavailable", detail: None }]);
    assert_eq!(j(&s.stdin[0])["params"], json!({"cwd": "C:/proj", "mcpServers": []}));
    assert!(!s.stdin[0].contains(TOKEN) && !evs_text(&s.evs).contains(TOKEN));
    let s = a.on_line(&reply(lines(HANDSHAKE)[1], sent_id(&s.stdin[0])));
    assert!(matches!(s.evs[0], Ev::Ready { .. }), "준비는 선다");
    // 서버를 받지 않은 타일은 능력이 있어도 알림 없이 빈 배열
    let mut a = Agy::tile(&opts(Mode::Fresh, "", None));
    a.handshake();
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], 1));
    assert!(s.evs.is_empty());
    assert_eq!(j(&s.stdin[0])["params"]["mcpServers"], json!([]));
}

/// 실은 서버의 도구 이름은 그 이름으로 자른다(서버 이름에 `_` 가 있어도) · 모르는 서버는 첫 `_` 규칙 · 카드는 허용 · 거절 둘뿐.
#[test]
fn agy_known_server_names_its_tools() {
    let o = |name| agy::TileOpts { mcp: Some(agy::AynxMcp { name, url: URL, token: TOKEN }), ..opts(Mode::Fresh, "", None) };
    // 자료의 서버 이름 그대로 — 허용 · 거절
    for (decision, option) in [(Decision::Allow, "allow"), (Decision::Deny, "deny")] {
        let mut a = Agy::tile(&o("aynx-probe"));
        handshake(&mut a);
        let id = send(&mut a, "call probe");
        let out = replay(&mut a, MCP_PERMISSION, id, |a, rid| a.encode_decision(rid, decision, None).unwrap());
        let Some(Ev::Permission { kind, tool_name, input, session_allow, .. }) = out.evs.iter().find(|e| matches!(e, Ev::Permission { .. })) else { panic!() };
        assert_eq!((*kind, tool_name.as_str()), (PermKind::McpTool, "mcp__aynx-probe__probe_echo"));
        assert_eq!((input.as_ref().unwrap()["server"].as_str(), input.as_ref().unwrap()["tool"].as_str()), (Some("aynx-probe"), Some("probe_echo")));
        assert_eq!(*session_allow, None);
        assert_eq!(j(&out.stdin[0]), json!({"jsonrpc": "2.0", "id": "jetski-acp-front:3", "result": {"outcome": {"outcome": "selected", "optionId": option}}}));
        assert!(out.evs.iter().any(|e| matches!(e, Ev::ToolStarted { name, .. } if name == "mcp__aynx-probe__probe_echo")));
    }
    // 밑줄 든 서버 이름 — 첫 `_` 규칙이면 틀리는 자리
    let fixture = MCP_PERMISSION.replace("mcp_aynx-probe_probe_echo", "mcp_my_srv_probe_echo");
    let mut a = Agy::tile(&o("my_srv"));
    handshake(&mut a);
    let id = send(&mut a, "call probe");
    let out = replay(&mut a, &fixture, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    assert!(out.evs.iter().any(|e| matches!(e, Ev::Permission { tool_name, .. } if tool_name == "mcp__my_srv__probe_echo")));
    // 우리가 싣지 않은 서버(사용자 agy 설정)는 첫 `_` 규칙
    let mut a = Agy::tile(&o("aynx-sessions"));
    handshake(&mut a);
    let id = send(&mut a, "call probe");
    let out = replay(&mut a, MCP_PERMISSION, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    assert!(out.evs.iter().any(|e| matches!(e, Ev::Permission { tool_name, .. } if tool_name == "mcp__aynx-probe__probe_echo")));
}

// ── 외부 MCP 서버(12-02) ──

/// 견본 실행 재료 — 서버가 준비한 모양(브로커 도우미 인자 · 헤더 프록시 URL). 이 글자들이 세션 열기 줄 밖에 없는지 본다.
const HELPER: &str = "C:/app/aynx-helper-path.exe";
const STDIO_TICKET: &str = "TICKET-stdio-0123456789abcdef";
const PROXY_URL: &str = "http://127.0.0.1:54000/mcp-proxy/TICKET-http-0123456789abcdef";

fn ext_servers() -> Vec<crate::agent_mcp::McpServer> {
    [
        json!({ "name": "fs_tools", "enabled": true, "transport": "stdio", "command": HELPER, "args": ["mcp-run", "53999", STDIO_TICKET] }),
        json!({ "name": "web-api", "enabled": true, "transport": "http", "url": PROXY_URL }),
    ]
    .into_iter()
    .map(|v| serde_json::from_value(v).unwrap())
    .collect()
}

fn secrets_in(s: &str) -> bool {
    [TOKEN, HELPER, STDIO_TICKET, PROXY_URL, "TICKET-"].iter().any(|x| s.contains(x))
}

/// 외부 서버는 Aynx 서버 뒤에 실측 모양 그대로(stdio 는 `type` 없음 · 환경 · 머리글은 빈 배열) · HTTP 가 있으면 `--process-per-session` ·
/// stdio 만이면 달지 않는다 · 재료는 세션 열기 줄 밖(사건 · 다른 줄 · `Debug`)에 없다.
#[test]
fn agy_carries_external_servers_in_the_measured_shapes() {
    fn o(mcp: bool, ext: &[crate::agent_mcp::McpServer]) -> agy::TileOpts<'_> {
        let base = if mcp { with_mcp(opts(Mode::Fresh, "", None)) } else { opts(Mode::Fresh, "", None) };
        agy::TileOpts { external: ext, ..base }
    }
    let servers = ext_servers();
    let all = &servers[..];
    let stdio_only = &servers[..1];
    let pps = |o: &agy::TileOpts| agy::tile_argv(o).unwrap().iter().any(|a| a == "--process-per-session");
    assert!(pps(&o(false, all)) && pps(&o(true, all)) && pps(&o(true, stdio_only)));
    assert!(!pps(&o(false, stdio_only)), "stdio 만이면 인자 없음");
    let stdio = json!({"name": "fs_tools", "command": HELPER, "args": ["mcp-run", "53999", STDIO_TICKET], "env": []});
    let http = json!({"type": "http", "name": "web-api", "url": PROXY_URL, "headers": []});
    let aynx = json!({"type": "http", "name": SERVER, "url": URL, "headers": [{"name": "Authorization", "value": format!("Bearer {TOKEN}")}]});
    for (mcp, want) in [(true, json!([aynx, stdio, http])), (false, json!([stdio, http]))] {
        let mut a = Agy::tile(&o(mcp, all));
        let init = a.handshake();
        assert!(!secrets_in(&init[0]));
        let s = a.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&init[0])));
        assert!(s.evs.is_empty(), "{:?}", s.evs);
        assert_eq!(j(&s.stdin[0])["params"]["mcpServers"], want);
        let mut evs = s.evs;
        let s = a.on_line(&reply(lines(HANDSHAKE)[1], sent_id(&s.stdin[0])));
        evs.extend(s.evs);
        let mut out = s.stdin;
        let id = send(&mut a, "call probe");
        let r = replay(&mut a, MCP_PERMISSION, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
        evs.extend(r.evs);
        out.extend(r.stdin);
        evs.extend(a.close_pending());
        assert!(!secrets_in(&evs_text(&evs)), "사건에 실행 재료");
        assert!(!secrets_in(&out.concat()), "세션 열기 줄 밖에 실행 재료");
    }
}

/// HTTP 능력이 없으면 HTTP(Aynx · 외부)만 빼고 stdio 는 남긴다 — 알림 하나 · 재료 없음.
#[test]
fn agy_without_http_capability_keeps_stdio_externals() {
    let servers = ext_servers();
    let mut a = Agy::tile(&agy::TileOpts { external: &servers, ..with_mcp(opts(Mode::Fresh, "", None)) });
    a.handshake();
    let mut init = j(lines(HANDSHAKE)[0]);
    init["result"]["agentCapabilities"].as_object_mut().unwrap().remove("mcpCapabilities");
    let s = a.on_line(&init.to_string());
    assert_eq!(s.evs, vec![Ev::Notice { code: "mcp-unavailable", detail: None }]);
    let servers = j(&s.stdin[0])["params"]["mcpServers"].clone();
    assert_eq!(servers.as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect::<Vec<_>>(), ["fs_tools"]);
    assert!(!s.stdin[0].contains(TOKEN) && !s.stdin[0].contains(PROXY_URL) && !secrets_in(&evs_text(&s.evs)));
    // 외부 stdio 만이고 능력이 없어도 알림 없음
    let only = vec![ext_servers().remove(0)];
    let mut a = Agy::tile(&agy::TileOpts { external: &only, ..opts(Mode::Fresh, "", None) });
    a.handshake();
    let s = a.on_line(&init.to_string());
    assert!(s.evs.is_empty());
    assert_eq!(j(&s.stdin[0])["params"]["mcpServers"].as_array().unwrap().len(), 1);
}

/// Aynx 이름 · 같은 이름 · 실행 모양이 아닌 외부 서버는 싣지 않는다(Claude 의 `mcp_config_with` 처럼 Aynx 서버를 덮지 않는다).
#[test]
fn agy_skips_clashing_and_duplicate_externals() {
    let mut servers = ext_servers();
    let mut clash = servers[1].clone();
    clash.name = SERVER.into();
    let dup = servers[0].clone();
    let mut bad = servers[0].clone();
    bad.name = "broken".into();
    bad.command = None;
    servers.extend([clash, dup, bad]);
    let mut a = Agy::tile(&agy::TileOpts { external: &servers, ..with_mcp(opts(Mode::Fresh, "", None)) });
    let init = a.handshake();
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&init[0])));
    let names: Vec<String> = j(&s.stdin[0])["params"]["mcpServers"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(names, [SERVER, "fs_tools", "web-api"]);
    assert_eq!(j(&s.stdin[0])["params"]["mcpServers"][0]["url"], URL, "Aynx 서버가 그대로");
}

/// 도구 이름은 실은 서버 이름 전부에서 긴 것 먼저 자른다(`-` · `_` 든 이름).
#[test]
fn agy_external_tool_names_use_the_longest_server_name() {
    let mut servers = ext_servers();
    let mut short = servers[0].clone();
    short.name = "fs".into();
    servers.push(short);
    for (tool, want) in [
        ("mcp_fs_tools_read_file", "mcp__fs_tools__read_file"),
        ("mcp_fs_list", "mcp__fs__list"),
        ("mcp_web-api_get_page", "mcp__web-api__get_page"),
        ("mcp_aynx-probe_probe_echo", "mcp__aynx-probe__probe_echo"),
    ] {
        let mut a = Agy::tile(&agy::TileOpts { external: &servers, ..opts(Mode::Fresh, "", None) });
        handshake(&mut a);
        let id = send(&mut a, "call");
        let fixture = MCP_PERMISSION.replace("mcp_aynx-probe_probe_echo", tool);
        let out = replay(&mut a, &fixture, id, |a, rid| a.encode_decision(rid, Decision::Deny, None).unwrap());
        assert!(out.evs.iter().any(|e| matches!(e, Ev::Permission { tool_name, kind: PermKind::McpTool, .. } if tool_name == want)), "{tool}: {:?}", out.evs);
    }
}

/// `ask_question` (`elicitation/create` · `mode: "form"`) — 단일 · 복수(쉼표 든 선택지 포함) · 자유 입력 · 거절 · 끊기 · 사이드 채팅 거부.
#[test]
fn agy_elicitation_ask_question_card_answers_declines_and_cancels() {
    let req = |id: &str| {
        json!({
            "jsonrpc": "2.0",
            "method": "elicitation/create",
            "id": id,
            "params": {
                "sessionId": SID,
                "toolCallId": "call_q",
                "mode": "form",
                "message": "The agent has 2 questions.",
                "requestedSchema": {
                    "type": "object",
                    "properties": {
                        "q2": {
                            "type": "array",
                            "title": "Pick fruits",
                            "items": {"anyOf": [
                                {"const": "1", "title": "Apple, fresh"},
                                {"const": "2", "title": "Banana"},
                                {"const": "3", "title": "Cherry"}
                            ]}
                        },
                        "q2_other": {"type": "string", "title": "Other"},
                        "q1": {
                            "type": "string",
                            "title": "Pick a color",
                            "oneOf": [
                                {"const": "1", "title": "Red"},
                                {"const": "2", "title": "Blue"}
                            ]
                        },
                        "q1_other": {"type": "string", "title": "Other"}
                    }
                }
            }
        })
        .to_string()
    };

    // 1. 선택지 + 쉼표 든 복수 선택 + Other 동시 답
    let mut a = ready_tile();
    send(&mut a, "ask me");
    let s = a.on_line(&req("1"));
    assert!(s.stdin.is_empty());
    let Some(Ev::Permission { request_id, kind, tool_name, input, .. }) = s.evs.first() else { panic!("{:?}", s.evs) };
    assert_eq!((request_id.as_str(), *kind, tool_name.as_str()), ("1", PermKind::Tool, "ask_question"));
    let qs = input.as_ref().unwrap()["questions"].as_array().unwrap();
    assert_eq!(qs.len(), 2);
    assert_eq!((qs[0]["question"].as_str(), qs[0]["multiSelect"].as_bool(), qs[0]["isOther"].as_bool()), (Some("Pick a color"), Some(false), Some(true)));
    assert_eq!((qs[1]["question"].as_str(), qs[1]["multiSelect"].as_bool(), qs[1]["isOther"].as_bool()), (Some("Pick fruits"), Some(true), Some(true)));
    // 답 없는 허용은 거절
    assert_eq!(a.encode_decision("1", Decision::Allow, None), Err("bad-answer"));
    let ans = json!({"Pick a color": "Blue", "Pick fruits": "Apple, fresh, Cherry, Mango"});
    let r = a.encode_tile_answer("1", TileAnswer::Answers(&ans)).unwrap();
    assert_eq!(r.evs, vec![Ev::PermissionResolved { request_id: "1".into(), decision: Some(Decision::Allow), by: ResolvedBy::Human }]);
    assert_eq!(
        j(&r.stdin[0]),
        json!({"jsonrpc": "2.0", "id": "1", "result": {"action": "accept", "content": {"q1": "2", "q2": ["1", "3"], "q2_other": "Mango"}}})
    );

    // 2. 단일 선택 Other 자유 입력
    let _ = a.on_line(&req("2"));
    let other_ans = json!({"Pick a color": "Purple", "Pick fruits": "Banana"});
    let r = a.encode_tile_answer("2", TileAnswer::Answers(&other_ans)).unwrap();
    assert_eq!(
        j(&r.stdin[0])["result"],
        json!({"action": "accept", "content": {"q1_other": "Purple", "q2": ["2"]}})
    );

    // 3. 거절 → decline
    let _ = a.on_line(&req("3"));
    let r = a.encode_decision("3", Decision::Deny, None).unwrap();
    assert_eq!(r.evs, vec![Ev::PermissionResolved { request_id: "3".into(), decision: Some(Decision::Deny), by: ResolvedBy::Human }]);
    assert_eq!(j(&r.stdin[0]), json!({"jsonrpc": "2.0", "id": "3", "result": {"action": "decline"}}));

    // 4. 끊기 → cancel
    let _ = a.on_line(&req("4"));
    let r = a.encode_interrupt().unwrap();
    assert_eq!(j(&r.stdin[1]), json!({"jsonrpc": "2.0", "id": "4", "result": {"action": "cancel"}}));
    assert_eq!(r.evs, vec![Ev::PermissionResolved { request_id: "4".into(), decision: None, by: ResolvedBy::Cli }]);

    // 5. 사이드 채팅 — clientCapabilities 에 elicitation 없음 · 오면 곧바로 decline
    let mut side = Agy::side(&opts(Mode::Fresh, "", None), "guide".into());
    let init = j(&side.handshake()[0]);
    assert!(init["params"]["clientCapabilities"].get("elicitation").is_none());
    let s = side.on_line(&req("5"));
    assert_eq!(s.evs, vec![Ev::Notice { code: "unsupported-request", detail: Some("elicitation/create".into()) }]);
    assert_eq!(j(&s.stdin[0]), json!({"jsonrpc": "2.0", "id": "5", "result": {"action": "decline"}}));
}

#[test]
fn agy_available_commands_update_emits_commands_only_for_tile() {
    let mut a = ready_tile();
    let s = a.on_line(lines(TURN)[0]);
    let Some(Ev::Commands { commands, terminal }) = s.evs.first() else { panic!("{:?}", s.evs) };
    assert!(terminal.is_empty());
    let names: Vec<&str> = commands.iter().map(|c| c.name.as_str()).collect();
    assert!(names.contains(&"compact") && names.contains(&"goal") && names.contains(&"plan") && names.contains(&"swarm"));
    assert!(commands.iter().all(|c| c.kind == "builtin"));
    // 잘못된 이름 · 중복 제거 + input.hint 싣기
    let custom = json!({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": SID,
            "update": {
                "sessionUpdate": "available_commands_update",
                "availableCommands": [
                    {"name": "compact", "description": "Compact now", "input": {"hint": "<message>"}},
                    {"name": "COMPACT", "description": "duplicate"},
                    {"name": "bad name", "description": "invalid"}
                ]
            }
        }
    });
    let s = a.on_line(&custom.to_string());
    assert_eq!(
        s.evs,
        vec![Ev::Commands {
            commands: vec![SlashCommand { name: "compact".into(), description: "Compact now".into(), hint: "<message>".into(), kind: "builtin", aliases: vec![] }],
            terminal: vec![],
        }]
    );
    // 사이드 채팅은 명령 목록을 싣지 않는다
    let mut side = Agy::side(&opts(Mode::Fresh, "", None), "guide".into());
    assert!(side.on_line(lines(TURN)[0]).evs.is_empty());
}

#[test]
fn agy_compact_sends_slash_compact_and_reports_lifecycle() {
    let mut early = Agy::tile(&opts(Mode::Fresh, "", None));
    assert_eq!(early.encode_compact(None), Err("not-ready"));

    let mut a = ready_tile();
    assert_eq!(a.encode_compact(Some("keep notes")), Err("unsupported"));
    // 턴을 한 번 돌려 ctx_sent(9938)를 채운다
    let id = send(&mut a, "hi");
    assert_eq!(a.encode_compact(None), Err("turn-running"));
    let _ = replay(&mut a, TURN, id, |_, _| unreachable!());

    // 1. 정상 압축: /compact 전송 · 압축 중 usage_update 무시 · 완료 시 Compaction{Done} + preCompact + TurnEnded
    let s = a.encode_compact(None).unwrap();
    let cid = sent_id(&s.stdin[0]);
    assert_eq!(j(&s.stdin[0])["method"], "session/prompt");
    assert_eq!(j(&s.stdin[0])["params"], json!({"sessionId": SID, "prompt": [{"type": "text", "text": "/compact"}]}));
    assert_eq!(
        s.evs,
        vec![
            Ev::TurnStarted { turn: None },
            Ev::Compaction { phase: CompactPhase::Started, trigger: Some("manual".into()), pre_tokens: None, post_tokens: None },
        ]
    );
    assert_eq!(a.encode_compact(None), Err("turn-running"));
    let mid = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": SID, "update": {"sessionUpdate": "usage_update", "used": 17907, "size": 1048576}}});
    assert!(a.on_line(&mid.to_string()).evs.is_empty(), "압축 호출 자체의 usage_update 는 무시한다");
    let done = a.on_line(&json!({"jsonrpc": "2.0", "id": cid, "result": {"stopReason": "end_turn"}}).to_string());
    assert_eq!(
        done.evs,
        vec![
            Ev::Compaction { phase: CompactPhase::Done, trigger: Some("manual".into()), pre_tokens: Some(9938), post_tokens: None },
            Ev::ContextUsage { used: 9938, window: Some(1048576), source: "preCompact" },
            Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Ok, message: None },
        ]
    );
    // 압축 뒤 다음 턴에서 같은 수여도 다시 낸다
    let same = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": SID, "update": {"sessionUpdate": "usage_update", "used": 9938, "size": 1048576}}});
    assert_eq!(a.on_line(&same.to_string()).evs, vec![Ev::ContextUsage { used: 9938, window: Some(1048576), source: "tokenUsage" }]);

    // 2. 중지(cancelled) → compact-canceled
    let s = a.encode_compact(None).unwrap();
    let cid = sent_id(&s.stdin[0]);
    let stop = a.on_line(&json!({"jsonrpc": "2.0", "id": cid, "result": {"stopReason": "cancelled"}}).to_string());
    assert_eq!(
        stop.evs,
        vec![
            Ev::Notice { code: "compact-canceled", detail: None },
            Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Interrupted, message: None },
        ]
    );

    // 3. 오류 → compact-failed
    let s = a.encode_compact(None).unwrap();
    let cid = sent_id(&s.stdin[0]);
    let err = a.on_line(&json!({"jsonrpc": "2.0", "id": cid, "error": {"code": -32603, "message": "boom"}}).to_string());
    assert_eq!(
        err.evs,
        vec![
            Ev::Notice { code: "compact-failed", detail: Some("boom".into()) },
            Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Error, message: Some("boom".into()) },
        ]
    );
}

#[test]
fn agy_background_shell_promotes_and_completes_without_sync_false_positives() {
    // 1. 실측 백그라운드 셸: `run_command` 가 열린 채 `agent_message_chunk` 도착 시 승격 → 끝 줄 도착 시 해제
    let mut a = ready_tile();
    let id = send(&mut a, "run slow bg");
    let out = replay(&mut a, BG_SHELL, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    let tasks: Vec<&TaskView> = out.evs.iter().filter_map(|e| if let Ev::Task { task } = e { Some(task) } else { None }).collect();
    assert_eq!(tasks.len(), 2, "승격(running) + 완료(completed): {tasks:?}");
    assert_eq!(tasks[0].id, "call_16596094990746383277");
    assert_eq!(tasks[0].item.as_deref(), Some("call_16596094990746383277"));
    assert_eq!((tasks[0].kind, tasks[0].background, tasks[0].status), ("shell", true, "running"));
    assert_eq!(tasks[0].description, "Slow bg probe");
    assert_eq!(tasks[1].status, "completed");

    let bgs: Vec<&Vec<BgTask>> = out.evs.iter().filter_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks) } else { None }).collect();
    assert_eq!(bgs.len(), 2, "등록 1회 + 해제 1회: {bgs:?}");
    assert_eq!(bgs[0].len(), 1);
    assert_eq!((bgs[0][0].id.as_str(), bgs[0][0].kind, bgs[0][0].description.as_str()), ("call_16596094990746383277", "shell", "Slow bg probe"));
    assert!(bgs[1].is_empty());

    // 승격은 텍스트 조각 직전에, 완료는 ToolFinished 뒤 · TurnEnded 전에 온다
    let promoted = out.evs.iter().position(|e| matches!(e, Ev::Task { task } if task.status == "running")).unwrap();
    let text = out.evs.iter().position(|e| matches!(e, Ev::TextDelta { text, .. } if text == "BG_LAUNCHED")).unwrap();
    let done = out.evs.iter().position(|e| matches!(e, Ev::Task { task } if task.status == "completed")).unwrap();
    let ended = out.evs.iter().position(|e| matches!(e, Ev::TurnEnded { .. })).unwrap();
    assert!(promoted < text && text < done && done < ended);

    // 2. 동기 `run_command` 및 같은 단계의 병렬 `run_command` 는 백그라운드 작업을 만들지 않는다
    let mut a = ready_tile();
    let id = send(&mut a, "parallel sync");
    for call in ["call_sync_1", "call_sync_2"] {
        let line = json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call", "toolCallId": call, "name": "run_command",
                "status": "in_progress", "kind": "execute", "title": "echo hi",
                "rawInput": {"CommandLine": "echo hi", "toolSummary": "Echo"}
            }}
        });
        assert!(!a.on_line(&line.to_string()).evs.iter().any(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. })));
    }
    for call in ["call_sync_1", "call_sync_2"] {
        let line = json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call_update", "toolCallId": call, "name": "run_command", "status": "completed"
            }}
        });
        assert!(!a.on_line(&line.to_string()).evs.iter().any(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. })));
    }
    let done = a.on_line(&json!({"jsonrpc": "2.0", "id": id, "result": {"stopReason": "end_turn"}}).to_string());
    assert!(!done.evs.iter().any(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. })));
    assert_eq!(a.encode_stop_task("call_sync_1"), Err("unsupported"));
}

#[test]
fn agy_subagent_tracks_lifecycle_activity_and_never_leaks_prompt() {
    let mut a = ready_tile();
    let id = send(&mut a, "delegate");
    let out = replay(&mut a, SUBAGENT, id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());

    // Prompt 원문은 어떤 사건에도 실리지 않는다
    assert!(!evs_text(&out.evs).contains("SECRET_PROMPT_DO_NOT_LEAK"));

    // 본 대화 도구 줄은 `invoke_subagent` 하나뿐 — 하위 에이전트의 `<uuid>:call_...` 은 중복 도구 줄로 나지 않는다
    let started: Vec<(&str, &str)> = out
        .evs
        .iter()
        .filter_map(|e| if let Ev::ToolStarted { name, summary, .. } = e { Some((name.as_str(), summary.as_str())) } else { None })
        .collect();
    // 줄 요약은 `Role` 만 — 종류는 칩으로 따로 보이고, 백그라운드 목록 설명(아래)은 종류까지 붙인다
    assert_eq!(started, vec![("invoke_subagent", "File Reader")]);
    assert_eq!(out.evs.iter().filter(|e| matches!(e, Ev::ToolFinished { .. })).count(), 1);

    // 하위 에이전트의 권한 요청은 정상적으로 카드로 나고 답할 수 있다
    assert!(out.evs.iter().any(|e| matches!(e, Ev::Permission { request_id, tool_name, .. } if request_id == "jetski-acp-front:3" && tool_name == "run_command")));
    assert_eq!(out.stdin.len(), 1);

    // Task 흐름: 시작(running, activity: None) → 하위 도구 시작(activity: Some) → 하위 도구 끝(activity: None) → 턴 끝(completed)
    let tasks: Vec<&TaskView> = out.evs.iter().filter_map(|e| if let Ev::Task { task } = e { Some(task) } else { None }).collect();
    assert_eq!(tasks.len(), 4, "{tasks:?}");
    assert_eq!((tasks[0].id.as_str(), tasks[0].kind, tasks[0].status, tasks[0].description.as_str()), ("call_7346732835411953363", "agent", "running", "File Reader (research)"));
    assert_eq!(tasks[0].activity, None);
    assert_eq!(tasks[1].activity.as_deref(), Some("Run sleep and output"));
    assert_eq!(tasks[2].activity, None);
    assert_eq!(tasks[3].status, "completed");
    // 도구 수 · 토큰은 싣지 않는다 — agy 는 하위 도구 호출을 일부만 알리고 토큰은 주지 않는다
    assert!(tasks.iter().all(|t| t.tools.is_none() && t.tokens.is_none()), "{tasks:?}");
    // 종류 = `TypeName` · 모델 = `Model` · 강도는 없다 — 끝까지 유지 · 지시 원문은 새 칸에도 없다
    assert!(tasks.iter().all(|t| (t.agent_type.as_deref(), t.model.as_deref(), t.effort.as_deref()) == (Some("research"), Some("flash_lite"), None)), "{tasks:?}");

    let bgs: Vec<&Vec<BgTask>> = out.evs.iter().filter_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks) } else { None }).collect();
    assert_eq!(bgs.len(), 2);
    assert_eq!(bgs[0].len(), 1);
    assert_eq!(bgs[0][0].kind, "agent");
    assert!(bgs[1].is_empty());

    // 턴 끝 작업 마감은 TurnEnded 바로 앞
    let finished_task = out.evs.iter().position(|e| matches!(e, Ev::Task { task } if task.status == "completed")).unwrap();
    let cleared_bg = out.evs.iter().rposition(|e| matches!(e, Ev::BackgroundTasks { tasks } if tasks.is_empty())).unwrap();
    let ended = out.evs.iter().position(|e| matches!(e, Ev::TurnEnded { .. })).unwrap();
    assert!(finished_task < cleared_bg && cleared_bg < ended);
}

/// `Role` 이 없으면 `TypeName` · 둘 다 없으면 빈 요약 — `Prompt` 로 메우지 않는다.
#[test]
fn agy_subagent_row_summary_falls_back_to_type_name_only() {
    let mut a = ready_tile();
    let _id = send(&mut a, "delegate");
    let started = |a: &mut Agy, call: &str, raw: Value| -> Vec<String> {
        let line = json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call", "toolCallId": call, "name": "invoke_subagent", "status": "in_progress", "rawInput": raw
            }}
        });
        a.on_line(&line.to_string()).evs.into_iter().filter_map(|e| if let Ev::ToolStarted { summary, .. } = e { Some(summary) } else { None }).collect()
    };
    assert_eq!(started(&mut a, "call_sub_a", json!({"Prompt": "SECRET", "TypeName": "research"})), ["research"]);
    assert_eq!(started(&mut a, "call_sub_b", json!({"Prompt": "SECRET", "Role": "  "})), [""]);
}

#[test]
fn agy_subagent_edge_cases_and_side_chat_silence() {
    // 1. `invoke_subagent` 자체가 실패하면 즉시 failed + 백그라운드 해제
    let mut a = ready_tile();
    let _id = send(&mut a, "fail spawn");
    let _ = a.on_line(
        &json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call", "toolCallId": "call_sub_fail", "name": "invoke_subagent",
                "status": "in_progress", "rawInput": {"Role": "Broken", "TypeName": "research"}
            }}
        })
        .to_string(),
    );
    let fail = a.on_line(
        &json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call_update", "toolCallId": "call_sub_fail", "name": "invoke_subagent", "status": "failed"
            }}
        })
        .to_string(),
    );
    assert!(fail.evs.iter().any(|e| matches!(e, Ev::Task { task } if task.id == "call_sub_fail" && task.status == "failed")));
    assert!(fail.evs.iter().any(|e| matches!(e, Ev::BackgroundTasks { tasks } if tasks.is_empty())));

    // 2. `manage_subagents(Action: "kill_all")` 완료 시 살아 있는 에이전트를 stopped 로 마감
    let _ = a.on_line(
        &json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call", "toolCallId": "call_sub_1", "name": "invoke_subagent",
                "status": "in_progress", "rawInput": {"Role": "Worker", "TypeName": "research"}
            }}
        })
        .to_string(),
    );
    let _ = a.on_line(
        &json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call", "toolCallId": "call_kill", "name": "manage_subagents",
                "status": "in_progress", "rawInput": {"Action": "kill_all"}
            }}
        })
        .to_string(),
    );
    let killed = a.on_line(
        &json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call_update", "toolCallId": "call_kill", "name": "manage_subagents", "status": "completed"
            }}
        })
        .to_string(),
    );
    assert!(killed.evs.iter().any(|e| matches!(e, Ev::Task { task } if task.id == "call_sub_1" && task.status == "stopped")));
    assert!(killed.evs.iter().any(|e| matches!(e, Ev::BackgroundTasks { tasks } if tasks.is_empty())));

    // 3. 턴 취소(cancelled) 시 남은 실행 중 작업은 stopped + 백그라운드 해제
    let mut a = ready_tile();
    let id = send(&mut a, "cancel");
    let _ = a.on_line(
        &json!({
            "jsonrpc": "2.0", "method": "session/update",
            "params": {"sessionId": SID, "update": {
                "sessionUpdate": "tool_call", "toolCallId": "call_sub_cancel", "name": "invoke_subagent",
                "status": "in_progress", "rawInput": {"Role": "Worker", "TypeName": "self"}
            }}
        })
        .to_string(),
    );
    let canceled = a.on_line(&json!({"jsonrpc": "2.0", "id": id, "result": {"stopReason": "cancelled"}}).to_string());
    assert!(canceled.evs.iter().any(|e| matches!(e, Ev::Task { task } if task.id == "call_sub_cancel" && task.status == "stopped")));
    assert!(canceled.evs.iter().any(|e| matches!(e, Ev::BackgroundTasks { tasks } if tasks.is_empty())));

    // 4. 사이드 채팅은 백그라운드 셸 · 하위 에이전트에서 Task · BackgroundTasks 를 내지 않는다
    let mut side = Agy::side(&opts(Mode::Fresh, "", None), "guide".into());
    let _ = handshake(&mut side);
    for fixture in [BG_SHELL, SUBAGENT] {
        let sid = send(&mut side, "side");
        let out = replay(&mut side, fixture, sid, |s, rid| s.encode_decision(rid, Decision::Allow, None).unwrap());
        assert!(!out.evs.iter().any(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. })));
    }
}

/// 백그라운드 셸의 출력 꼬리 — agy 는 도는 동안 조각을 보내지 않아 끝 줄 전에는 모르고(`NotYet`), 끝 줄의 `rawOutput` 을 쥔다 · 명령줄은 작업 · 목록 줄에 ·
/// 동기 셸 · 모르는 id 는 없음. 꼬리는 작업 · 목록 사건에 없다.
#[test]
fn agy_background_shell_output_tail_and_command() {
    use super::task_out::TaskOutput;
    const CALL: &str = "call_16596094990746383277";
    let mut a = ready_tile();
    let id = send(&mut a, "run slow bg");
    let ls = lines(BG_SHELL);
    let (head, tail) = ls.split_at(7);
    let mut out = replay(&mut a, &head.join("\n"), id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap());
    let task = out.evs.iter().find_map(|e| if let Ev::Task { task } = e { Some(task.clone()) } else { None }).expect("승격");
    assert_eq!(task.command.as_deref(), Some("Start-Sleep -Seconds 15; Write-Output SLOW_BG_OK"));
    let bg = out.evs.iter().find_map(|e| if let Ev::BackgroundTasks { tasks } = e { Some(tasks.clone()) } else { None }).unwrap();
    assert_eq!(bg[0].command, task.command);
    assert!(matches!(a.task_output(CALL), TaskOutput::NotYet), "끝 줄 전");
    out.evs.extend(replay(&mut a, &tail.join("\n"), id, |a, rid| a.encode_decision(rid, Decision::Allow, None).unwrap()).evs);
    let TaskOutput::Text { text, more } = a.task_output(CALL) else { panic!("끝 줄의 꼬리") };
    assert!(text.contains("SLOW_BG_OK") && !more, "{text}");
    assert!(matches!(a.task_output("call_nope"), TaskOutput::NoSuch));
    let tasks: Vec<&Ev> = out.evs.iter().filter(|e| matches!(e, Ev::Task { .. } | Ev::BackgroundTasks { .. })).collect();
    assert!(!serde_json::to_string(&tasks).unwrap().contains("Command output"));
}
