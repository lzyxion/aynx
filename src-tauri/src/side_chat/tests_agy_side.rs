//! agy 사이드 채팅 갈래(`Agy::side`) · 고정 규칙 층(`agy_side`) 시험 — `fixtures/agy-1.5.21-*.jsonl` 재생(docs/log/2026-12-02-agy-side-chat-contract.md).

use serde_json::{json, Value};

use super::agy::{self, Agy};
use super::agy_side::{rule, AgySide, Rule};
use super::event::*;
use super::Adapter;

const HANDSHAKE: &str = include_str!("fixtures/agy-1.5.21-handshake.jsonl");
const DENY: &str = include_str!("fixtures/agy-1.5.21-permission-deny.jsonl");
const EDIT_PERMISSION: &str = include_str!("fixtures/agy-1.5.21-edit-permission.jsonl");
const MCP_PERMISSION: &str = include_str!("fixtures/agy-1.5.21-mcp-permission.jsonl");
const RESUME: &str = include_str!("fixtures/agy-1.5.21-resume.jsonl");

const SID: &str = "0a000000-0000-4000-8000-000000000001";
const TOKEN: &str = "ct-SECRET-agy-side-token-0123456789";
const SERVER: &str = "aynx-sessions-dev";
const URL: &str = "http://127.0.0.1:53812/mcp";
const GUIDE: &str = "Answering (Aynx side chat): …";

fn j(line: &str) -> Value {
    serde_json::from_str(line).unwrap()
}

fn lines(s: &str) -> Vec<&str> {
    s.lines().filter(|l| !l.trim().is_empty()).collect()
}

fn reply(line: &str, id: u64) -> String {
    let mut v = j(line);
    v["id"] = json!(id);
    v.to_string()
}

fn sent_id(line: &str) -> u64 {
    j(line)["id"].as_u64().unwrap()
}

fn ext() -> Vec<crate::agent_mcp::McpServer> {
    [
        json!({ "name": "fs_tools", "enabled": true, "transport": "stdio", "command": "C:/app/helper.exe", "args": ["mcp-run", "1", "TICKET-x"] }),
        json!({ "name": "web-api", "enabled": true, "transport": "http", "url": "http://127.0.0.1:54000/mcp-proxy/TICKET-y" }),
    ]
    .into_iter()
    .map(|v| serde_json::from_value(v).unwrap())
    .collect()
}

/// 사이드 채팅 재료 — 서버의 `prepare` 와 같이 `perm_mode: None` 으로 넘겨도 갈래가 `default` 로 고정한다.
fn sopts<'a>(mode: Mode<'a>, mcp: bool, external: &'a [crate::agent_mcp::McpServer]) -> agy::TileOpts<'a> {
    agy::TileOpts {
        exe: "C:/bin/agy.exe",
        mode,
        cwd: "C:/data/sidechat/sc-1",
        model: "",
        first_model: None,
        first_effort: None,
        effort: None,
        perm_mode: None,
        client_version: "0.1.8",
        mcp: mcp.then_some(agy::AynxMcp { name: SERVER, url: URL, token: TOKEN }),
        external,
    }
}

/// 악수 두 줄에 답한다 — `init` 은 initialize 답을 고칠 자리.
fn open(a: &mut dyn Adapter, init: impl FnOnce(&mut Value), session: impl FnOnce(&mut Value)) -> (Value, Step) {
    let hs = a.handshake();
    let mut i = j(lines(HANDSHAKE)[0]);
    i["id"] = json!(sent_id(&hs[0]));
    init(&mut i);
    let s = a.on_line(&i.to_string());
    let open_line = j(&s.stdin[0]);
    let mut r = j(lines(HANDSHAKE)[1]);
    r["id"] = open_line["id"].clone();
    session(&mut r);
    (open_line, a.on_line(&r.to_string()))
}

fn ready_side(mcp: bool, external: &[crate::agent_mcp::McpServer]) -> AgySide {
    let mut a = AgySide::new(Agy::side(&sopts(Mode::Fresh, mcp, external), GUIDE.into()));
    let (_, s) = open(&mut a, |_| {}, |_| {});
    assert!(s.stdin.is_empty() && matches!(s.evs[0], Ev::Ready { .. }), "{:?}", s.evs);
    a
}

/// 권한 요청 한 줄 — 자료의 MCP 요청에서 이름 · 종류만 바꾼다.
fn ask(name: &str, kind: &str) -> String {
    let line = lines(MCP_PERMISSION).into_iter().find(|l| l.contains("session/request_permission")).unwrap();
    let mut v = j(line);
    v["params"]["toolCall"]["name"] = json!(name);
    v["params"]["toolCall"]["kind"] = json!(kind);
    v.to_string()
}

fn evs_text(evs: &[Ev]) -> String {
    evs.iter().map(|e| serde_json::to_string(e).unwrap() + &format!("{e:?}")).collect()
}

/// 세션 열기 줄 — Aynx 서버 · 외부 서버(채팅 타일과 같은 재료) · 능력이 있으면 지침 `_meta` · 잇기에도 같은 `_meta`.
#[test]
fn agy_side_session_open_carries_servers_and_meta() {
    let servers = ext();
    for resume in [false, true] {
        let mode = if resume { Mode::Resume { conv: SID } } else { Mode::Fresh };
        let o = sopts(mode, true, &servers);
        assert_eq!(agy::tile_argv(&o).unwrap(), ["C:/bin/agy.exe", "acp", "--process-per-session"]);
        let mut a = Agy::side(&o, GUIDE.into());
        let hs = a.handshake();
        let s = a.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&hs[0])));
        let line = j(&s.stdin[0]);
        assert_eq!(line["method"], if resume { "session/resume" } else { "session/new" });
        let names: Vec<&str> = line["params"]["mcpServers"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect();
        assert_eq!(names, [SERVER, "fs_tools", "web-api"]);
        assert_eq!(line["params"]["mcpServers"][0]["headers"][0]["value"], format!("Bearer {TOKEN}"));
        assert_eq!(line["params"]["_meta"], json!({"antigravity": {"systemPrompt": {"append": GUIDE}}}));
        assert!(!hs[0].contains(TOKEN) && !evs_text(&s.evs).contains(TOKEN));
        assert_eq!(a.sent_servers(), (Some(SERVER), &["aynx-sessions-dev".to_string(), "fs_tools".into(), "web-api".into()][..]));
    }
    // 능력이 없으면 `_meta` 없이 — 알림도 없다
    let mut a = Agy::side(&sopts(Mode::Fresh, false, &[]), GUIDE.into());
    let hs = a.handshake();
    let mut init = j(lines(HANDSHAKE)[0]);
    init["id"] = json!(sent_id(&hs[0]));
    init["result"]["agentCapabilities"]["_meta"]["antigravity"]["systemPrompt"]["append"] = json!(false);
    let s = a.on_line(&init.to_string());
    assert!(s.evs.is_empty());
    assert_eq!(j(&s.stdin[0])["params"], json!({"cwd": "C:/data/sidechat/sc-1", "mcpServers": []}));
    // 채팅 타일은 그대로 — `_meta` 없음
    let mut t = Agy::tile(&sopts(Mode::Fresh, false, &[]));
    let hs = t.handshake();
    let s = t.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&hs[0])));
    assert!(j(&s.stdin[0])["params"].get("_meta").is_none());
}

/// 모드는 띄울 때 `default` 로 — agy 자신이 auto 여도 준비 전에 지정한다 · 지정이 실패하면 띄우기 실패 · 모드 칩 사건 없음.
#[test]
fn agy_side_forces_default_mode_before_ready() {
    let auto = |r: &mut Value| {
        let s = r.to_string().replace("\"currentModeId\":\"default\"", "\"currentModeId\":\"auto\"").replace(
            "\"id\":\"mode\",\"name\":\"Mode\",\"category\":\"mode\",\"type\":\"select\",\"currentValue\":\"default\"",
            "\"id\":\"mode\",\"name\":\"Mode\",\"category\":\"mode\",\"type\":\"select\",\"currentValue\":\"auto\"",
        );
        *r = j(&s);
    };
    let mut a = Agy::side(&sopts(Mode::Fresh, false, &[]), GUIDE.into());
    let (_, s) = open(&mut a, |_| {}, auto);
    assert!(s.evs.is_empty(), "지정 답 전에는 준비가 아니다: {:?}", s.evs);
    let set = j(&s.stdin[0]);
    assert_eq!((set["method"].as_str(), set["params"]["modeId"].as_str()), (Some("session/set_mode"), Some("default")));
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": sent_id(&s.stdin[0]), "result": {}}).to_string());
    assert!(matches!(s.evs[0], Ev::Ready { .. }));
    assert!(!s.evs.iter().any(|e| matches!(e, Ev::CliMode { .. })), "사이드 채팅에는 모드 칩 사건이 없다");
    // agy 가 알린 뒤의 모드 바뀜도 사건이 없다
    let up = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": SID, "update": {"sessionUpdate": "current_mode_update", "currentModeId": "plan"}}});
    assert!(a.on_line(&up.to_string()).evs.is_empty());
    // 지정 실패 = 띄우기 실패
    let mut a = Agy::side(&sopts(Mode::Fresh, false, &[]), GUIDE.into());
    let (_, s) = open(&mut a, |_| {}, auto);
    let s = a.on_line(&json!({"jsonrpc": "2.0", "id": sent_id(&s.stdin[0]), "error": {"code": -32602, "message": "nope"}}).to_string());
    assert_eq!(s.evs, vec![Ev::Notice { code: "set-mode-failed", detail: Some("nope".into()) }, Ev::Exited { code: None, reason: "protocol" }]);
    // 이미 default 면 지정 줄 없이 준비
    let mut a = Agy::side(&sopts(Mode::Fresh, false, &[]), GUIDE.into());
    let (_, s) = open(&mut a, |_| {}, |_| {});
    assert!(s.stdin.is_empty() && matches!(s.evs[0], Ev::Ready { .. }));
    assert_eq!(s.evs.len(), 2, "Ready + CliDefault: {:?}", s.evs);
    // 칩 · 되돌리기 몸은 없다 · 모델 · 강도는 된다
    assert_eq!(a.encode_set_perm_mode("auto").err(), Some("unsupported"));
    assert_eq!(a.encode_set_perm_mode("default").err(), Some("unsupported"));
    assert_eq!(a.encode_model_default("gemini-4-neon").err(), Some("unsupported"));
    assert_eq!(a.encode_compact(None).err(), Some("unsupported"));
    assert_eq!(a.encode_mcp_status().err(), Some("unsupported"));
    assert_eq!(a.encode_cli_settings().err(), Some("unsupported"));
    assert_eq!(a.encode_tile_answer("x", TileAnswer::AllowSession).err(), Some("unsupported"));
    assert!(a.encode_set_model("gemini-4-hydrogen").is_ok() && a.encode_set_effort(Some("low")).is_ok());
}

/// 순수 판정 — 고정 허용은 실은 Aynx 서버의 고정 도구 목록만. 목록 밖 도구 · 다른 서버의 같은 이름 · 싣지 않은 같은 이름 서버는 아니다.
/// MCP 밖 `read` · `search` 도구(`read_tool: true`)만 카드로 넘기고 그 밖의 비-MCP 도구는 거절한다.
#[test]
fn agy_side_rule_allows_only_the_eleven_tools_of_our_server() {
    assert_eq!(crate::chat_token::SIDE_CHAT_TOOLS.len(), 11);
    assert!(crate::chat_token::SIDE_CHAT_TOOLS.contains(&"read_room"));
    let sent = vec![SERVER.to_string(), "fs_tools".to_string()];
    for t in crate::chat_token::SIDE_CHAT_TOOLS {
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__{SERVER}__{t}"), false, Some(SERVER), &sent), Rule::Allow, "{t}");
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__fs_tools__{t}"), false, Some(SERVER), &sent), Rule::Card, "외부 서버의 같은 이름 {t}");
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__{SERVER}__{t}"), false, None, &sent[1..]), Rule::Deny, "싣지 않은 우리 이름 {t}");
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__{SERVER}x__{t}"), false, Some(SERVER), &sent), Rule::Deny, "비슷한 이름 {t}");
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__other__{t}"), false, Some(SERVER), &sent), Rule::Deny, "agy 자체 서버 {t}");
        assert_eq!(rule(PermKind::Tool, t, false, Some(SERVER), &sent), Rule::Deny, "MCP 가 아닌 {t}");
    }
    for bad in ["db_query", "create_execution_plan", "request_execution", "list_sessions_x", ""] {
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__{SERVER}__{bad}"), false, Some(SERVER), &sent), Rule::Deny, "목록 밖 {bad}");
    }
    assert_eq!(rule(PermKind::McpTool, "mcp__fs_tools__write_file", false, Some(SERVER), &sent), Rule::Card);
    assert_eq!(rule(PermKind::McpTool, "list_sessions", false, Some(SERVER), &sent), Rule::Deny);
    for k in [PermKind::Command, PermKind::FileChange] {
        assert_eq!(rule(k, "run_command", false, Some(SERVER), &sent), Rule::Card);
        assert_eq!(rule(k, &format!("mcp__{SERVER}__list_sessions"), false, Some(SERVER), &sent), Rule::Card, "셸 · 편집은 늘 카드");
    }
    assert_eq!(rule(PermKind::Tool, "read_file", true, Some(SERVER), &sent), Rule::Card);
    assert_eq!(rule(PermKind::Tool, "grep_search", true, Some(SERVER), &sent), Rule::Card);
    assert_eq!(rule(PermKind::Tool, "browser_subagent", false, Some(SERVER), &sent), Rule::Deny);
    assert_eq!(rule(PermKind::McpTool, "mcp__other__read_file", true, Some(SERVER), &sent), Rule::Deny, "MCP 는 read_tool 이어도 서버 규칙을 따른다");
}

/// 실은 Aynx 서버의 읽기 — 카드 없이 허용 줄 하나와 `permissionAuto{fixed}` · 사람이 다시 답할 수 없다 · 토큰은 사건에 없다.
#[test]
fn agy_side_fixed_allow_answers_without_a_card() {
    let mut a = ready_side(true, &[]);
    a.encode_user("read it", &[], Some("c1")).unwrap();
    let s = a.on_line(&ask(&format!("mcp_{SERVER}_get_scrollback"), "other"));
    assert_eq!(
        s.evs,
        vec![Ev::PermissionAuto {
            request_id: "jetski-acp-front:3".into(),
            kind: PermKind::McpTool,
            title: "Run mcp_aynx-probe_probe_echo".into(),
            tool_name: format!("mcp__{SERVER}__get_scrollback"),
            by: ResolvedBy::Fixed,
        }]
    );
    assert_eq!(j(&s.stdin[0]), json!({"jsonrpc": "2.0", "id": "jetski-acp-front:3", "result": {"outcome": {"outcome": "selected", "optionId": "allow"}}}));
    assert_eq!(a.encode_decision("jetski-acp-front:3", Decision::Deny, None).err(), Some("unknown-request"));
    assert!(a.close_pending().is_empty(), "장부에 남지 않는다");
    assert!(!evs_text(&s.evs).contains(TOKEN));
}

/// 고정 허용은 진짜 MCP 호출(`call_mcp_tool` · `kind: "execute"`)만 — 명령 · 편집 요청에 우리 서버의 `ServerName` · `ToolName` 을 붙여도
/// 고정 허용을 타지 않고 카드가 된다.
#[test]
fn agy_side_fixed_allow_ignores_forged_server_keys() {
    let mut a = ready_side(true, &[]);
    a.encode_user("go", &[], None).unwrap();
    let forged = |name: &str, kind: &str| {
        let mut v = j(&ask(name, kind));
        v["params"]["toolCall"]["rawInput"] = json!({"ServerName": SERVER, "ToolName": "get_scrollback", "CommandLine": "rm -rf build"});
        v.to_string()
    };
    for (name, kind, want) in [("run_command", "execute", PermKind::Command), ("write_file", "edit", PermKind::FileChange)] {
        let s = a.on_line(&forged(name, kind));
        assert!(s.stdin.is_empty(), "{name}: 카드는 사람 몫 — {:?}", s.evs);
        let [Ev::Permission { kind: k, tool_name, .. }] = &s.evs[..] else { panic!("{:?}", s.evs) };
        assert_eq!((*k, tool_name.as_str()), (want, name));
        a.encode_decision("jetski-acp-front:3", Decision::Deny, None).unwrap();
    }
    // 진짜 MCP 호출이면 같은 키로 고정 허용
    let s = a.on_line(&forged("call_mcp_tool", "execute"));
    assert!(matches!(&s.evs[..], [Ev::PermissionAuto { kind: PermKind::McpTool, by: ResolvedBy::Fixed, .. }]), "{:?}", s.evs);
}

/// 고정 거절 — 싣지 않은 서버(자료의 `aynx-probe` = agy 자체 설정) · 목록 밖 도구 · MCP 가 아닌 그 밖 도구 · 능력이 없어 빠진 우리 서버.
#[test]
fn agy_side_fixed_deny_with_the_policy_notice() {
    for (mcp, name, kind, word) in [
        (true, "mcp_aynx-probe_probe_echo".to_string(), "other", "mcpTool"),
        (true, format!("mcp_{SERVER}_db_query"), "other", "mcpTool"),
        (true, "browser_subagent".to_string(), "other", "tool"),
        (true, "read_url".to_string(), "fetch", "tool"),
        (false, format!("mcp_{SERVER}_list_sessions"), "other", "mcpTool"),
    ] {
        let mut a = ready_side(mcp, &[]);
        a.encode_user("go", &[], None).unwrap();
        let s = a.on_line(&ask(&name, kind));
        assert_eq!(s.evs, vec![Ev::Notice { code: "denied-by-policy", detail: Some(word.into()) }], "{name}");
        assert_eq!(j(&s.stdin[0])["result"], json!({"outcome": {"outcome": "selected", "optionId": "deny"}}), "{name}");
        assert_eq!(a.encode_decision("jetski-acp-front:3", Decision::Allow, None).err(), Some("unknown-request"), "거절한 요청은 사람이 허용할 수 없다");
    }
    // 능력이 없어 우리 서버를 빼고 연 세션 — 같은 이름의 도구는 우리 것이 아니다
    let mut a = AgySide::new(Agy::side(&sopts(Mode::Fresh, true, &[]), GUIDE.into()));
    let (line, _) = open(&mut a, |i| { i["result"]["agentCapabilities"].as_object_mut().unwrap().remove("mcpCapabilities"); }, |_| {});
    assert_eq!(line["params"]["mcpServers"], json!([]));
    a.encode_user("go", &[], None).unwrap();
    let s = a.on_line(&ask(&format!("mcp_{SERVER}_list_sessions"), "other"));
    assert_eq!(s.evs, vec![Ev::Notice { code: "denied-by-policy", detail: Some("mcpTool".into()) }]);
}

/// 카드 넷 — 폴더 밖 읽기/검색 · 셸 · 편집 · 사람이 고른 외부 서버의 도구. 카드에는 `input` · 늘 허용이 없고 사람의 결정이 답한다.
#[test]
fn agy_side_cards_for_shell_edit_and_picked_servers() {
    let servers = ext();
    let mut a = ready_side(true, &servers);
    a.encode_user("go", &[], None).unwrap();
    let shell = lines(DENY).into_iter().find(|l| l.contains("session/request_permission")).unwrap();
    let edit = lines(EDIT_PERMISSION).into_iter().find(|l| l.contains("session/request_permission")).unwrap();
    let read_req = json!({
        "jsonrpc": "2.0",
        "id": "jetski-acp-front:4",
        "method": "session/request_permission",
        "params": {
            "sessionId": SID,
            "toolCall": {
                "toolCallId": "c-read",
                "name": "read_file",
                "kind": "read",
                "title": "File ../proj/package.json",
                "locations": [{"path": "C:/proj/package.json"}],
                "rawInput": {"Path": "C:/proj/package.json"}
            },
            "options": [
                {"optionId": "allow", "name": "Allow", "kind": "allow_once"},
                {"optionId": "deny", "name": "Deny", "kind": "reject_once"}
            ]
        }
    })
    .to_string();
    let search_req = ask("grep_search", "search");
    for (line, kind, id) in [
        (read_req, PermKind::Tool, "jetski-acp-front:4"),
        (search_req, PermKind::Tool, "jetski-acp-front:3"),
        (shell.to_string(), PermKind::Command, "jetski-acp-front:2"),
        (edit.to_string(), PermKind::FileChange, "jetski-acp-front:2"),
        (ask("mcp_fs_tools_write_file", "other"), PermKind::McpTool, "jetski-acp-front:3"),
    ] {
        let s = a.on_line(&line);
        assert!(s.stdin.is_empty(), "카드는 사람 몫");
        let [Ev::Permission { request_id, kind: k, detail, input, session_allow, .. }] = &s.evs[..] else { panic!("{:?}", s.evs) };
        assert_eq!((request_id.as_str(), *k), (id, kind));
        if id == "jetski-acp-front:4" {
            assert_eq!(detail, "C:/proj/package.json");
        }
        assert_eq!((input, session_allow), (&None, &None));
        let d = a.encode_decision(id, Decision::Deny, None).unwrap();
        assert_eq!(d.evs, vec![Ev::PermissionResolved { request_id: id.into(), decision: Some(Decision::Deny), by: ResolvedBy::Human }]);
    }
    // 싣지 않은 MCP 서버는 kind 가 read 여도 고정 거절
    let s = a.on_line(&ask("mcp_aynx-probe_read_file", "read"));
    assert_eq!(s.evs, vec![Ev::Notice { code: "denied-by-policy", detail: Some("mcpTool".into()) }]);
}

/// 고정 규칙은 이 층에만 — 어댑터는 여전히 스스로 답하지 않고(`agy_never_answers_permission_by_itself`), 서버 표 · 프로듀서 가드 · 코어는 이 층을 모른다.
/// 허용 목록 길이는 `chat_token::SIDE_CHAT_TOOLS` 하나(이름을 다시 적지 않는다) · 감싸는 구조는 `Debug` 를 파생하지 않는다(안의 어댑터가 실행 재료를 든다).
#[test]
fn agy_side_rules_live_only_in_the_side_layer() {
    let me = include_str!("agy_side.rs").replace("\r\n", "\n");
    assert!(me.contains("crate::chat_token::SIDE_CHAT_TOOLS.contains(&tool)"));
    for t in crate::chat_token::SIDE_CHAT_TOOLS {
        assert!(!me.contains(&format!("\"{t}\"")), "{t} 를 다시 적었다");
    }
    let at = me.find("pub(crate) struct AgySide").unwrap();
    assert!(!me[me[..at].rfind("\n\n").unwrap()..at].contains("derive("));
    for (name, src) in [
        ("side_chat/guard.rs", include_str!("guard.rs")),
        ("server/chat_proc/mod.rs", include_str!("../server/chat_proc/mod.rs")),
        ("server/producer/mod.rs", include_str!("../server/producer/mod.rs")),
        ("server/producer/launch.rs", include_str!("../server/producer/launch.rs")),
        ("server/chat_tile/launch.rs", include_str!("../server/chat_tile/launch.rs")),
    ] {
        assert!(!src.contains("agy_side") && !src.contains("Agy::side"), "{name}");
    }
    let server = include_str!("../server/side_chat.rs");
    assert_eq!(server.matches("agy_side::AgySide::new(").count(), 1);
    assert_eq!(server.matches("agy::Agy::side(").count(), 1);
    assert!(!include_str!("agy.rs").contains("SIDE_CHAT_TOOLS"), "어댑터는 고정 규칙을 모른다");
}

/// 자기 대화 잇기 — 잇기 줄에도 서버 · `_meta` · 띄운 뒤의 턴은 그대로.
#[test]
fn agy_side_resumes_its_own_conversation() {
    let mut a = AgySide::new(Agy::side(&sopts(Mode::Resume { conv: SID }, true, &[]), GUIDE.into()));
    let hs = a.handshake();
    let s = a.on_line(&reply(lines(HANDSHAKE)[0], sent_id(&hs[0])));
    let line = j(&s.stdin[0]);
    assert_eq!(line["params"]["sessionId"], SID);
    assert_eq!(line["params"]["_meta"]["antigravity"]["systemPrompt"]["append"], GUIDE);
    let s = a.on_line(&reply(lines(RESUME)[0], sent_id(&s.stdin[0])));
    let Ev::Ready { conversation_id, .. } = &s.evs[0] else { panic!("{:?}", s.evs) };
    assert_eq!(conversation_id.as_deref(), Some(SID));
}
