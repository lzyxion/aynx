//! 채팅 호출자별 MCP 도구 목록 · 안내 · 권한 판정.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::chat_read::{scope, LINKED_TILE_CLOSED, NOT_LINKED, NOT_READABLE, NOT_THE_LINKED_SESSION};
use super::*;
use crate::context::{report, SessionContext, Store};
use crate::operations::{OperationStore, ResultStore};
use crate::orchestration::Caller;

fn mirror() -> HashMap<String, SessionContext> {
    let mut m = HashMap::new();
    report(&mut m, "sc-a".into(), "pwsh".into(), "local".into(), "p1".into(), true);
    report(&mut m, "sc-b".into(), "secret".into(), "ssh".into(), "p2".into(), false);
    // 호스트 목록 밖 원격 타일 — AI 권한 끔 고정.
    report(&mut m, "sc-r".into(), "web".into(), "ssh".into(), "p3".into(), true);
    m.get_mut("sc-a").unwrap().scrollback = vec!["a-line".into()];
    m
}

fn rpc(caller: &Caller, map: HashMap<String, SessionContext>, body: Value) -> Value {
    let store: Store = Arc::new(Mutex::new(map));
    let ops: OperationStore = Default::default();
    let results: ResultStore = Default::default();
    let signal = McpSignal::default();
    let reply = dispatch_as(
        caller,
        None,
        &store,
        &ops,
        &results,
        &signal,
        &body.to_string(),
        crate::delegation::Delegation::default,
        &DbEnv::none(),
    );
    match reply {
        RpcReply::Json(s) => serde_json::from_str(&s).unwrap(),
        RpcReply::Accepted => Value::Null,
    }
}

pub(crate) fn call(caller: &Caller, name: &str, args: Value) -> (bool, String) {
    let v = rpc(caller, mirror(), json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": name, "arguments": args } }));
    let r = &v["result"];
    (r["isError"].as_bool().unwrap_or(false), r["content"][0]["text"].as_str().unwrap().to_string())
}

/// 시험 `producer_tools_list`(2단계 단계 2 — 설계 2-7 · 사용자 결정 O5): 프로듀서 목록 = 13(작업안 여섯은 칸을 켰을 때만) + DB(뒷면이 있으면 늘 일곱 ·
/// 쓰기 초안도 같은 칸) + 타일 도구 + 조율 도구 전부 — 띄울 때의 칸 값으로 고정 · 안내는 오케스트레이션 절 · 작업안 도구 호출은 **지금** 칸
/// 값으로 다시 판정(꺼졌으면 `producer-plan-tools-off` — 목록에 있어도).
#[test]
fn producer_tools_list() {
    let names = |c: &Caller| -> Vec<String> {
        let v = rpc(c, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        v["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect()
    };
    let p_off = crate::server::chat_proc::ProcId::next();
    let p_on = crate::server::chat_proc::ProcId::next();
    crate::chat_token::insert_producer_for_test("pc-tl-off", p_off, "C:/repo", false);
    crate::chat_token::insert_producer_for_test("pc-tl-on", p_on, "C:/repo", true);
    let off = Caller::Producer { chat: "pc-tl-off".into(), proc: p_off };
    let on = Caller::Producer { chat: "pc-tl-on".into(), proc: p_on };
    let l_off = names(&off);
    let l_on = names(&on);
    for t in crate::chat_token::READ_TOOLS.iter().chain(["adopt_run", "get_run", "wait_run", "spawn_worker", "complete_run", "post_board", "read_board"].iter()) {
        assert!(l_off.iter().any(|n| n == t) && l_on.iter().any(|n| n == t), "{t}");
    }
    for t in ["create_execution_plan", "request_execution", "get_operation", "wait_for_operation", "get_operation_results", "get_auto_approval_policy"] {
        assert!(!l_off.iter().any(|n| n == t), "꺼짐이면 목록에 없다: {t}");
        assert!(l_on.iter().any(|n| n == t), "켜짐이면 목록에: {t}");
    }
    let init = rpc(&off, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }));
    assert!(init["result"]["instructions"].as_str().unwrap().contains("swarm is already open"), "사람이 연 스웜 안내");
    let planned = rpc(&on, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }));
    let short = init["result"]["instructions"].as_str().unwrap();
    let full = planned["result"]["instructions"].as_str().unwrap();
    assert!(!short.contains("create_execution_plan") && full.contains("create_execution_plan"));
    assert!(short.contains("model provider") && short.len() < full.len() / 2);
    // 호출마다 지금 값 — 목록에 있어도 꺼졌으면 거절, 켜졌으면 기존 관문으로.
    super::rpc::PLAN_TOOLS_NOW_FOR_TEST.with(|c| c.set(Some(false)));
    let (err, text) = call(&on, "get_auto_approval_policy", json!({}));
    assert!(err && text.starts_with("producer-plan-tools-off"), "{text}");
    super::rpc::PLAN_TOOLS_NOW_FOR_TEST.with(|c| c.set(Some(true)));
    let (err, text) = call(&on, "get_auto_approval_policy", json!({}));
    assert!(!err, "{text}");
    super::rpc::PLAN_TOOLS_NOW_FOR_TEST.with(|c| c.set(None));
    // 읽기 도구는 칸과 무관.
    let (err, _) = call(&off, "list_sessions", json!({}));
    assert!(!err);
    crate::chat_token::revoke("pc-tl-off", p_off);
    crate::chat_token::revoke("pc-tl-on", p_on);
}

#[test]
fn board_tools_require_album_roles_even_when_called_by_name() {
    for caller in [
        Caller::Global,
        Caller::Tile { stream: "tile-board".into() },
        Caller::ChatTile { chat: "ct-board".into(), proc: crate::server::chat_proc::ProcId::next() },
        Caller::SideChat { chat: "sc-board".into() },
    ] {
        let list = rpc(&caller, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        let tools = list["result"]["tools"].as_array().unwrap();
        let init = rpc(&caller, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }));
        for name in ["post_board", "read_board"] {
            assert!(!tools.iter().any(|t| t["name"] == name), "{caller:?} {name}");
            assert!(!init["result"]["instructions"].as_str().unwrap().contains(name), "{caller:?} {name}");
            let mut args = json!({"runId":"run-board", "gen":1});
            if name == "post_board" {
                args["requestId"] = json!("p");
                args["body"] = json!("@all hello");
            }
            let (err, text) = call(&caller, name, args);
            let refusal = if matches!(caller, Caller::Global) { "not-a-tile" } else { "Unknown tool" };
            assert!(err && text.starts_with(refusal), "{caller:?} {name}: {text}");
        }
    }
}

#[test]
fn coordinator_shortens_only_read_descriptions_and_preserves_db_disclosure() {
    let caller = Caller::Producer { chat: "pc-short".into(), proc: crate::server::chat_proc::ProcId::next() };
    check_read_descriptions(&caller);
}

#[test]
fn chat_tile_instructions_fit_with_plan_db_and_swarm_guidance() {
    let init = schema::initialize_result_for(schema::Instructions::ChatTileHint);
    let text = init["instructions"].as_str().unwrap();
    assert!(text.chars().count() <= 4096, "Claude Code would truncate the server instructions");
    let preview: String = text.chars().take(250).collect();
    for tool in ["list_sessions", "get_scrollback", "list_db_connections"] {
        assert!(preview.contains(tool), "missing {tool} in the tool search preview");
    }
    for required in [
        "read-and-plan-only", "never plan targets", "get_scrollback", "get_auto_approval_policy",
        "approveAll:true", "aiLevel=all", "wait_for_operation", "expiresAt", "maxAffected",
        "rows to the model provider", "query tile", "headless", "SQLite needs no password", "/swarm <goal>",
    ] {
        assert!(text.contains(required), "missing {required}");
    }
}

#[test]
fn chat_tile_shortens_read_descriptions_and_keeps_registration() {
    let chat = Caller::ChatTile { chat: "ct-short".into(), proc: crate::server::chat_proc::ProcId::next() };
    check_read_descriptions(&chat);
    let list = schema::tools_list_for(&chat, true, false);
    let tools = list["tools"].as_array().unwrap();
    let description = |name: &str| tools.iter().find(|t| t["name"] == name).unwrap()["description"].as_str().unwrap();
    assert!(description("list_sessions").contains("approveAll:true"));
    assert!(description("list_db_connections").contains("auto-approval on"));
    assert!(description("db_query").contains("audited"));
    assert_eq!(tools.last(), Some(&crate::mcp_requests::tool_schema()));
}

fn check_read_descriptions(caller: &Caller) {
    let global = schema::tools_list_result_for(true);
    let mut reduced = schema::tools_list_for(caller, true, true);
    let short = reduced["tools"].as_array_mut().unwrap();
    let mut sizes = (0, 0);
    let mut count = 0;
    for original in global["tools"].as_array().unwrap() {
        let tool = short.iter_mut().find(|t| t["name"] == original["name"]).unwrap();
        if matches!(caller, Caller::ChatTile { .. }) && tool["name"] == "list_sessions" {
            let arg = tool["inputSchema"]["properties"].as_object_mut().unwrap().remove("brief").unwrap();
            assert_eq!(arg["type"], "boolean");
        }
        if tool["description"] != original["description"] {
            let name = tool["name"].as_str().unwrap();
            assert!(crate::chat_token::READ_TOOLS.contains(&name)
                || crate::chat_token::PRODUCER_DB_SCHEMA_TOOLS.contains(&name) || name == "db_query");
            if name == "db_query" {
                assert!(tool["description"].as_str().unwrap().contains("rows you read are sent to your model provider"));
            }
            sizes.0 += original.to_string().len();
            sizes.1 += tool.to_string().len();
            count += 1;
            tool["description"] = original["description"].clone();
        }
        assert_eq!(tool, original);
    }
    assert_eq!(count, 13);
    assert!(sizes.1 < sizes.0 * 3 / 4, "{sizes:?}");
}

#[test]
fn board_schemas_use_the_authenticated_role() {
    for caller in [
        Caller::Producer { chat: "pc-board".into(), proc: crate::server::chat_proc::ProcId::next() },
        Caller::Worker { run_id: "run-board".into(), gen: 1, attempt_id: "att-w".into() },
        Caller::Reviewer { run_id: "run-board".into(), gen: 1, attempt_id: "att-r".into() },
    ] {
        let producer = matches!(caller, Caller::Producer { .. });
        let list = rpc(&caller, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        let tools = list["result"]["tools"].as_array().unwrap();
        let init = rpc(&caller, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }));
        let instructions = init["result"]["instructions"].as_str().unwrap();
        if !producer {
            assert!(!instructions.contains("list_sessions") && !instructions.contains("db_query"));
            assert!(instructions.contains("report_review") && instructions.contains("report_done"));
        }
        for name in ["post_board", "read_board"] {
            assert!(instructions.contains(name), "{caller:?} {name}");
            let tool = tools.iter().find(|t| t["name"] == name).unwrap();
            assert!(tool.get("annotations").is_none());
            let schema = &tool["inputSchema"];
            let props = schema["properties"].as_object().unwrap();
            assert_eq!(schema["additionalProperties"], false);
            let mut required = if producer { vec!["runId", "gen"] } else { vec![] };
            for key in ["runId", "gen"] {
                assert_eq!(props.contains_key(key), producer, "{caller:?} {name} {key}");
            }
            assert!(!props.contains_key("author"));
            if name == "post_board" {
                required.extend(["requestId", "body"]);
                assert_eq!(props["kind"]["enum"], json!(["note", "question", "decision", "handoff", "status"]));
                assert_eq!(props["mentions"]["items"]["type"], "string");
                assert_eq!(props["replyTo"]["type"], "string");
            } else {
                assert_eq!(props["afterSeq"]["type"], "integer");
                assert_eq!(props["limit"]["type"], "integer");
                assert_eq!(props["onlyMentionsForMe"]["type"], "boolean");
            }
            assert_eq!(schema.get("required").cloned().unwrap_or_else(|| json!([])), json!(required));
        }
    }
}

/// 로컬임을 확인하지 못한 타일에는 세션 읽기 일곱, 방에는 방 읽기 셋까지. 전송 제안 · 작업안 · DB ·
/// 조율 도구와 모르는 이름에는 없다(Codex 는 이 힌트가 있으면 Auto 에서 묻지 않는다).
#[test]
fn read_only_hint_only_on_session_reads() {
    let p_tile = crate::server::chat_proc::ProcId::next();
    let p_prod = crate::server::chat_proc::ProcId::next();
    crate::chat_token::insert_producer_for_test("pc-roh", p_prod, "C:/repo", true);
    let callers = [
        Caller::ChatTile { chat: "ct-roh".into(), proc: p_tile },
        Caller::SideChat { chat: "sc-roh".into() },
        Caller::Global,
        Caller::Tile { stream: "tile-roh".into() },
        Caller::Producer { chat: "pc-roh".into(), proc: p_prod },
    ];
    for c in &callers {
        let v = rpc(c, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        let tools = v["result"]["tools"].as_array().unwrap();
        for t in tools {
            let n = t["name"].as_str().unwrap();
            let hinted = t["annotations"]["readOnlyHint"] == json!(true);
            assert_eq!(hinted, crate::chat_token::READ_TOOLS.contains(&n)
                || matches!(n, "read_room" | "read_chat_tile_summary" | "list_linked_tiles"), "{c:?} · {n}");
        }
        for r in crate::chat_token::READ_TOOLS {
            assert!(tools.iter().any(|t| t["name"] == r && t["annotations"]["readOnlyHint"] == json!(true)), "{c:?} · {r}");
        }
    }
    // 변경 · 작업안 · 조율 도구는 이름으로도 못 박는다(프로듀서 목록에 다 있다).
    let v = rpc(&callers[4], mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
    let tools = v["result"]["tools"].as_array().unwrap();
    for n in ["create_execution_plan", "request_execution", "wait_for_operation", "spawn_worker", "complete_run", "adopt_run"] {
        let t = tools.iter().find(|t| t["name"] == n).unwrap_or_else(|| panic!("{n} 이 프로듀서 목록에 없다"));
        assert!(t.get("annotations").is_none(), "{n}");
    }
    assert!(!tools.iter().any(|t| t["name"] == "send_command"), "모르는 이름은 목록에 없다");
    crate::chat_token::revoke("pc-roh", p_prod);
}

/// 목록은 **늘** 방 도구 넷과 세션 읽기 일곱(연결 여부 · 맡긴 저장소 · DB 권한과 무관 — Codex 는 대화 중 갱신을 받지 않는다) · 스키마는 전역의 그 칸 그대로 ·
/// 안내는 사이드 채팅 갈래(작업안 · DB 절 없음).
#[test]
fn side_chat_tools_are_the_seven_session_reads_and_four_room_tools() {
    let c = Caller::SideChat { chat: "tlist01".into() };
    let v = rpc(&c, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
    let tools = v["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(names, crate::chat_token::SIDE_CHAT_TOOLS);
    let board = tools.iter().find(|t| t["name"] == "read_room").unwrap();
    let schema = &board["inputSchema"]["properties"];
    assert!(schema.get("roomId").is_none());
    assert_eq!(schema["limit"]["maximum"], 100);
    assert_eq!(schema["limit"]["default"], 30);
    let (err, text) = call(&c, "read_room", json!({"roomId":"rm-spoof"}));
    assert!(err && text.contains("not-in-room"));
    let (err, text) = call(&Caller::Global, "read_room", json!({}));
    assert!(err && text.contains("Unknown tool"));
    let global = base_tools();
    assert_eq!(tools.len(), 11);
    for name in ["list_linked_tiles", "read_chat_tile_summary", "propose_tile_dispatch"] {
        let schema = &tools.iter().find(|t| t["name"] == name).unwrap()["inputSchema"];
        assert!(schema["properties"].get("roomId").is_none());
        assert_eq!(schema["additionalProperties"], false);
        let (err, text) = call(&c, name, json!({"roomId":"rm-spoof"}));
        assert!(err && text.contains("not-in-room"));
        for other in [Caller::Global, Caller::Tile { stream:"any".into() }] {
            let (err, text) = call(&other, name, json!({}));
            assert!(err && text.contains("Unknown tool"), "{text}");
        }
    }
    for t in tools.iter().filter(|t| crate::chat_token::READ_TOOLS.contains(&t["name"].as_str().unwrap())) {
        let same = global["tools"].as_array().unwrap().iter().find(|g| g["name"] == t["name"]).unwrap();
        assert_eq!(t, same, "스키마는 전역과 같다");
    }
    for bad in ["create_execution_plan", "request_execution", "get_operation", "wait_for_operation", "get_operation_results", "get_auto_approval_policy"] {
        assert!(!names.contains(&bad), "{bad}");
    }
    let init = rpc(&c, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }));
    let text = init["result"]["instructions"].as_str().unwrap();
    assert!(text.contains("linked") && text.contains("not-linked"), "{text}");
    assert!(!text.contains("create_execution_plan") && !text.contains("db_query") && !text.contains("start_run"));
}

fn links(x: &[&str]) -> Vec<String> {
    x.iter().map(|s| s.to_string()).collect()
}

#[test]
fn empty_room_lists_no_sessions() {
    let chat = "room-scope-empty";
    let proc = crate::server::chat_proc::ProcId::next();
    crate::chat_token::issue(chat, proc).unwrap();
    crate::chat_token::set_room(chat, "rm-empty");
    let result = super::chat_read::call(chat, Some("list_sessions"), None, &Store::default(), Default::default);
    crate::chat_token::revoke(chat, proc);
    assert_eq!(result.unwrap(), json!({"sessions":[]}));
}

#[test]
fn room_scope_includes_local_windows_and_only_permitted_ssh_links() {
    use super::chat_read::scope_with;
    let mut m = mirror();
    report(&mut m, "local2".into(), "shell".into(), "local".into(), "p5".into(), false);
    m.get_mut("sc-r").unwrap().host_alias = Some("web".into());
    let allowed = crate::delegation::Delegation::parse(r#"
[[target]]
alias = "web"
expect_user = "u"
expect_host = "h"
expect_port = 22
read = true
"#).unwrap();
    let off = crate::delegation::Delegation::default();
    let args = json!({"sessions":["sc-a","sc-r"]});
    let links = links(&["sc-r"]);
    let local = scope_with(&[], true, None, &m, &allowed).unwrap();
    assert!(local.len() == 2 && local.contains_key("sc-a") && local.contains_key("local2"));
    assert!(scope_with(&[], true, Some(&args), &m, &allowed).unwrap_err().starts_with(NOT_THE_LINKED_SESSION));
    assert!(scope_with(&links, true, Some(&args), &m, &off).unwrap_err().starts_with(NOT_READABLE));
    assert_eq!(scope_with(&links, true, Some(&args), &m, &allowed).unwrap().len(), 3);
    assert!(scope_with(&[], true, None, &HashMap::new(), &allowed).unwrap().is_empty());
    assert!(scope_with(&links, true, Some(&json!({"session":"sc-r"})), &HashMap::new(), &allowed)
        .unwrap_err().starts_with(LINKED_TILE_CLOSED));
}

/// 판정(순수) — 연결 없음 → (가리킨 세션마다) 묶음 밖 → 닫힌 타일 → 읽기 권한 순. 지나면 묶음 가운데 읽을 수 있는 세션들만 든 거울.
#[test]
fn scope_judges_link_then_permission_then_target() {
    let m = mirror();
    let d = crate::delegation::Delegation::default();
    let err = |l: &[&str], args: Value| scope(&links(l), Some(&args), &m, &d).unwrap_err();
    assert!(err(&[], json!({})).starts_with(&format!("{NOT_LINKED}:")));
    assert!(err(&["sc-gone"], json!({})).starts_with(&format!("{LINKED_TILE_CLOSED}:")));
    let off = err(&["sc-b"], json!({ "session": "sc-b" }));
    assert!(off.starts_with(&format!("{NOT_READABLE}:")) && off.contains("host"), "{off}");
    let remote = err(&["sc-r"], json!({}));
    assert!(remote.starts_with(&format!("{NOT_READABLE}:")) && remote.contains("host"), "{remote}");
    assert!(err(&["sc-a"], json!({ "session": "sc-b" })).starts_with(&format!("{NOT_THE_LINKED_SESSION}:")));
    assert!(err(&["sc-a"], json!({ "sessions": ["sc-a", "sc-b"] })).starts_with(&format!("{NOT_THE_LINKED_SESSION}:")));
    assert!(err(&["sc-a"], json!({ "sessions": [1] })).starts_with(&format!("{NOT_THE_LINKED_SESSION}:")));
    let ok = scope(&links(&["sc-a"]), Some(&json!({ "session": "sc-a", "sessions": ["sc-a"] })), &m, &d).unwrap();
    assert_eq!(ok.keys().collect::<Vec<_>>(), vec!["sc-a"]);
    assert!(scope(&links(&["sc-a"]), None, &m, &d).is_ok());
    // 여럿 — 읽기 권한은 세션마다: 꺼진 sc-b · 닫힌 sc-gone 을 가리키면 그것만 거절, 거울에는 읽을 수 있는 sc-a 만.
    let many = ["sc-b", "sc-a", "sc-gone"];
    assert!(err(&many, json!({ "session": "sc-b" })).starts_with(&format!("{NOT_READABLE}:")));
    assert!(err(&many, json!({ "session": "sc-gone" })).starts_with(&format!("{LINKED_TILE_CLOSED}:")));
    assert!(err(&many, json!({ "sessions": ["sc-a", "sc-b"] })).starts_with(&format!("{NOT_READABLE}:")));
    assert!(err(&many, json!({ "session": "sc-r" })).starts_with(&format!("{NOT_THE_LINKED_SESSION}:")));
    let ok = scope(&links(&many), Some(&json!({ "session": "sc-a" })), &m, &d).unwrap();
    assert_eq!(ok.keys().collect::<Vec<_>>(), vec!["sc-a"]);
    assert_eq!(scope(&links(&many), None, &m, &d).unwrap().len(), 1);
    // 읽을 수 있는 연결이 하나도 없으면 첫 연결의 까닭.
    assert!(err(&["sc-b", "sc-gone"], json!({})).starts_with(&format!("{NOT_READABLE}:")));
    assert!(err(&["sc-gone", "sc-b"], json!({})).starts_with(&format!("{LINKED_TILE_CLOSED}:")));
}

/// 디스패치 — 연결은 서버 표(`crate::chat_token`)에서만 읽고, 연결된 세션 하나만 · 기존 읽기 구현 그대로 · 작업안 · DB · 조율 · 대기 도구는
/// 모르는 도구(갈래 맨 앞에서 갈라진다).
#[test]
fn side_chat_reads_only_the_linked_session() {
    let chat = "tread01";
    let c = Caller::SideChat { chat: chat.into() };
    let (e, t) = call(&c, "list_sessions", json!({}));
    assert!(e && t.starts_with("not-linked:"), "{t}");
    crate::chat_token::set_links(chat, links(&["sc-a"]));
    let (e, t) = call(&c, "get_scrollback", json!({ "session": "sc-a" }));
    assert!(!e && t.contains("a-line"), "{t}");
    let (e, t) = call(&c, "list_sessions", json!({}));
    let rows: Value = serde_json::from_str(&t).unwrap();
    assert!(!e && rows.as_array().unwrap().len() == 1 && rows[0]["id"] == "sc-a", "{t}");
    let (e, t) = call(&c, "get_session_snapshot", json!({ "session": "sc-b" }));
    assert!(e && t.starts_with("not-the-linked-session:"), "{t}");
    for other in ["create_execution_plan", "request_execution", "wait_for_operation", "get_operation_results", "db_query", "get_run", "read_worker"] {
        let (e, t) = call(&c, other, json!({}));
        assert!(e && t.starts_with("Unknown tool"), "{other}: {t}");
    }
    // 다른 채팅의 연결은 보지 않는다.
    let (e, t) = call(&Caller::SideChat { chat: "tread02".into() }, "list_sessions", json!({}));
    assert!(e && t.starts_with("not-linked:"), "{t}");
    crate::chat_token::set_links(chat, links(&["sc-b"]));
    let (e, t) = call(&c, "get_scrollback", json!({ "session": "sc-b" }));
    assert!(e && t.starts_with("not-readable:"), "{t}");
    crate::chat_token::forget(chat);
}

/// 여러 타일 연결 — 둘 다 읽히고 연결하지 않은 셋째는 거절 · 하나의 읽기 권한이 꺼지면 그것만 `not-readable` · 목록에는 읽을 수 있는 것만.
#[test]
fn side_chat_reads_each_linked_session_on_its_own() {
    let chat = "tread03";
    let c = Caller::SideChat { chat: chat.into() };
    let mut m = mirror();
    report(&mut m, "sc-c".into(), "bash".into(), "local".into(), "p4".into(), true);
    m.get_mut("sc-c").unwrap().scrollback = vec!["c-line".into()];
    let call_in = |m: &HashMap<String, SessionContext>, name: &str, args: Value| {
        let v = rpc(&c, m.clone(), json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": name, "arguments": args } }));
        let r = &v["result"];
        (r["isError"].as_bool().unwrap_or(false), r["content"][0]["text"].as_str().unwrap().to_string())
    };
    crate::chat_token::set_links(chat, links(&["sc-a", "sc-c"]));
    let (e, t) = call_in(&m, "get_scrollback", json!({ "session": "sc-a" }));
    assert!(!e && t.contains("a-line"), "{t}");
    let (e, t) = call_in(&m, "get_scrollback", json!({ "session": "sc-c" }));
    assert!(!e && t.contains("c-line"), "{t}");
    let (e, t) = call_in(&m, "get_scrollback", json!({ "session": "sc-b" }));
    assert!(e && t.starts_with("not-the-linked-session:"), "{t}");
    let (e, t) = call_in(&m, "list_sessions", json!({}));
    let rows: Value = serde_json::from_str(&t).unwrap();
    let mut ids: Vec<&str> = rows.as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect();
    ids.sort();
    assert!(!e && ids == ["sc-a", "sc-c"], "{t}");
    // 같은 자리에 읽을 수 없는 SSH 타일이 오면 그것만 목록에서 빠진다.
    m.get_mut("sc-c").unwrap().kind = "ssh".into();
    let (e, t) = call_in(&m, "get_scrollback", json!({ "session": "sc-c" }));
    assert!(e && t.starts_with("not-readable:"), "{t}");
    let (e, t) = call_in(&m, "get_scrollback", json!({ "session": "sc-a" }));
    assert!(!e && t.contains("a-line"), "{t}");
    let (e, t) = call_in(&m, "list_sessions", json!({}));
    let rows: Value = serde_json::from_str(&t).unwrap();
    assert!(!e && rows.as_array().unwrap().len() == 1 && rows[0]["id"] == "sc-a", "{t}");
    crate::chat_token::forget(chat);
}

#[test]
fn brief_sessions_is_opt_in_and_preserves_visibility_and_safety_fields() {
    let tile = Caller::Tile { stream: "tile-x".into() };
    let chat = Caller::ChatTile { chat: "ct-x".into(), proc: crate::server::chat_proc::ProcId::next() };
    let sessions = mirror();
    let list = |who: &Caller, args: Value| {
        let reply = rpc(who, sessions.clone(), json!({
            "jsonrpc":"2.0", "id":2, "method":"tools/call",
            "params":{"name":"list_sessions", "arguments":args}
        }));
        let result = &reply["result"];
        assert_ne!(result["isError"], true, "{result}");
        serde_json::from_str::<Value>(result["content"][0]["text"].as_str().unwrap()).unwrap()
    };
    let full = list(&chat, json!({}));
    assert_eq!(list(&chat, json!({"brief":false})), full);
    assert_eq!(list(&tile, json!({"brief":true})), full);
    let brief = list(&chat, json!({"brief":true}));
    assert_eq!(brief.as_array().unwrap().len(), 1);
    assert_eq!(brief[0]["id"], "sc-a");
    for field in ["id", "code", "label", "kind", "mode", "connected", "stale", "approveAll", "running"] {
        assert_eq!(brief[0].get(field).unwrap(), &full[0][field]);
    }
    assert!(brief[0].get("lastCommand").is_none() && full[0].get("lastCommand").is_some());
    assert!(brief.to_string().len() < full.to_string().len() / 2);
}

/// 채팅 타일은 터미널 타일과 안내, 읽기 설명, 세션 목록의 선택 인자만 다르다. 어느 쪽도 조율할 수 없다.
#[test]
fn chat_tile_cannot_coordinate() {
    let tile = Caller::Tile { stream: "tile-x".into() };
    let chat = Caller::ChatTile { chat: "ct-x".into(), proc: crate::server::chat_proc::ProcId::next() };
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} });
    let terminal = rpc(&tile, mirror(), body.clone());
    let mut listed = rpc(&chat, mirror(), body);
    let original = terminal["result"]["tools"].as_array().unwrap();
    for (tool, source) in listed["result"]["tools"].as_array_mut().unwrap().iter_mut().zip(original) {
        if tool["name"] == "list_sessions" {
            tool["inputSchema"]["properties"].as_object_mut().unwrap().remove("brief").unwrap();
        }
        if crate::chat_token::READ_TOOLS.contains(&tool["name"].as_str().unwrap()) {
            tool["description"] = source["description"].clone();
        }
    }
    assert_eq!(listed["result"], terminal["result"]);
    let init = rpc(&chat, mirror(), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }));
    assert_eq!(init["result"], schema::initialize_result_for(schema::Instructions::ChatTileHint));
    let tools: Vec<&str> = crate::orchestration::preallowed_tools()
        .chain(crate::orchestration::COORDINATOR_TOOLS.iter().copied())
        .chain(crate::orchestration::TILE_TOOLS.iter().copied())
        .collect();
    for t in &tools {
        assert!(!crate::orchestration::is_tool_for(&chat, t), "{t}");
        let (e, text) = call(&chat, t, json!({}));
        assert!(e && text.starts_with("Unknown tool"), "{t}: {text}");
    }
}
