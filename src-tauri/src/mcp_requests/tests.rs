use serde_json::json;

use super::*;

// 저장소는 프로세스 전역이라 시험마다 다른 타일(origin)을 쓴다 — 병렬 시험이 서로의 요청을 보지 않게.
fn tile(stream: &str) -> Option<PlanOrigin> {
    Some(PlanOrigin::Tile { stream: stream.into() })
}

fn mine(origin: &Option<PlanOrigin>) -> Vec<McpRequest> {
    list_in().into_iter().filter(|r| Some(&r.origin) == origin.as_ref()).collect()
}

fn http_args(name: &str) -> Value {
    json!({ "name": name, "transport": "http", "url": "https://mcp.example.com/mcp", "headers": ["Authorization"], "summary": "issue tracker" })
}

#[test]
fn a_tile_request_waits_for_the_person_and_is_taken_once() {
    let o = tile("t-happy");
    let out = request(o.clone(), Some("탭 1".into()), Some(&http_args("tracker")), &[]).unwrap();
    assert_eq!(out["status"], "awaitingPerson");
    let id = out["requestId"].as_str().unwrap().to_owned();
    let open = mine(&o);
    assert_eq!(open.len(), 1);
    let s = &open[0].server;
    assert!(s.enabled && s.project_id.is_none() && !s.side_chat);
    assert_eq!(s.headers.len(), 1);
    assert!(s.headers[0].secret_ref.is_empty(), "참조는 비어 있다 — 값은 카드에서 사람이 넣는다");
    assert_eq!(open[0].requested_by.as_deref(), Some("탭 1"));
    assert!(take_in(&id).is_some());
    assert!(take_in(&id).is_none(), "두 번 꺼내지 못한다");
    assert!(mine(&o).is_empty());
}

#[test]
fn only_a_tile_can_request() {
    let err = request(None, None, Some(&http_args("x")), &[]).unwrap_err();
    assert!(err.starts_with("not-a-tile"), "{err}");
}

#[test]
fn secret_values_never_ride_the_request() {
    let o = tile("t-secret");
    for (key, val) in [("headers", "Authorization: Bearer abc"), ("env", "API_KEY=abc")] {
        let mut a = json!({ "name": "s", "transport": if key == "env" { "stdio" } else { "http" }, "summary": "x" });
        if key == "env" {
            a["command"] = json!("npx");
        } else {
            a["url"] = json!("https://mcp.example.com/mcp");
        }
        a[key] = json!([val]);
        let err = request(o.clone(), None, Some(&a), &[]).unwrap_err();
        assert!(err.contains("names only"), "{key}: {err}");
    }
    // 스키마에 값 칸이 없다 — 알 수 없는 인자도 받지 않는다(이름 · 설명 · 연결 모양만).
    let schema = tool_schema();
    assert_eq!(schema["inputSchema"]["additionalProperties"], false);
    assert!(mine(&o).is_empty());
}

#[test]
fn invalid_or_taken_names_are_refused() {
    let o = tile("t-invalid");
    let bad = json!({ "name": "Bad Name", "transport": "stdio", "command": "npx", "summary": "x" });
    assert!(request(o.clone(), None, Some(&bad), &[]).unwrap_err().starts_with("invalid-server"));
    let no_summary = json!({ "name": "ok", "transport": "stdio", "command": "npx" });
    assert!(request(o.clone(), None, Some(&no_summary), &[]).is_err());
    let unknown_agent = json!({ "name": "ok", "transport": "stdio", "command": "npx", "summary": "x", "agents": ["vim"] });
    assert!(request(o.clone(), None, Some(&unknown_agent), &[]).is_err());
    let existing = McpServer {
        name: "tracker".into(),
        enabled: false,
        agents: None,
        project_id: None,
        env: vec![],
        headers: vec![],
        transport: "stdio".into(),
        command: Some("x".into()),
        args: vec![],
        url: None,
        side_chat: false,
        oauth: None,
        legacy_no_ask: None,
    };
    let err = request(o.clone(), None, Some(&http_args("tracker")), &[existing]).unwrap_err();
    assert!(err.starts_with("already-registered"), "{err}");
    assert!(mine(&o).is_empty());
}

#[test]
fn a_new_request_with_the_same_name_from_the_same_tile_replaces_the_old() {
    let o = tile("t-replace");
    let first = request(o.clone(), None, Some(&http_args("dup")), &[]).unwrap();
    let mut again = http_args("dup");
    again["summary"] = json!("fixed url");
    request(o.clone(), None, Some(&again), &[]).unwrap();
    let open = mine(&o);
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].summary, "fixed url");
    assert!(take_in(first["requestId"].as_str().unwrap()).is_none());
    take_in(&open[0].request_id);
}

#[test]
fn expired_requests_are_swept_and_cannot_be_taken() {
    let mut list = vec![McpRequest {
        request_id: "old".into(),
        server: parse(Some(&http_args("old"))).unwrap().0,
        summary: "x".into(),
        requested_by: None,
        origin: PlanOrigin::Tile { stream: "t-exp".into() },
        created_ms: 0,
        expires_ms: 10,
    }];
    assert_eq!(expire(&mut list, 11), vec!["old".to_string()]);
    assert!(list.is_empty());
}

/// 미리 등록한 OAuth 앱의 공개 client id · 콜백 포트는 요청에 실린다 — HTTP 전용 · 헤더와 함께면 거절(검증은 설정 화면과 같다).
#[test]
fn oauth_client_settings_ride_the_request() {
    let o = tile("t-oauth");
    let a = json!({ "name": "login", "transport": "http", "url": "https://mcp.example.com/mcp", "summary": "docs",
        "oauthClientId": "client-123", "oauthCallbackPort": 8765 });
    request(o.clone(), None, Some(&a), &[]).unwrap();
    let open = mine(&o);
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].server.oauth, Some(McpOAuth { client_id: "client-123".into(), callback_port: Some(8765) }));
    assert!(take_in(&open[0].request_id).is_some());

    let mut stdio = json!({ "name": "s", "transport": "stdio", "command": "npx", "summary": "x", "oauthClientId": "client-123" });
    assert!(request(o.clone(), None, Some(&stdio), &[]).unwrap_err().starts_with("invalid-server"));
    stdio = json!({ "name": "h", "transport": "http", "url": "https://mcp.example.com/mcp", "summary": "x",
        "headers": ["Authorization"], "oauthClientId": "client-123" });
    assert!(request(o.clone(), None, Some(&stdio), &[]).unwrap_err().starts_with("invalid-server"));
    let port_only = json!({ "name": "p", "transport": "http", "url": "https://mcp.example.com/mcp", "summary": "x", "oauthCallbackPort": 8765 });
    assert!(request(o.clone(), None, Some(&port_only), &[]).is_err());
    let props = &tool_schema()["inputSchema"]["properties"];
    assert!(props.get("oauthClientId").is_some() && props.get("oauthCallbackPort").is_some());
    assert!(mine(&o).is_empty());
}
