//! 타일 권한 카드 — 세션 서버 쪽(순수 몸통과 불변식은 `crate::tile_permission` 머리말).
//!
//! - `/agent-permission` 문지기: 경로 → 출처 → POST → 권한 결정 토큰(그 스트림 · 지금 산 회차만 — 신호 · MCP 토큰은 401) → 본문 상한(413) 순.
//! - 로컬 Claude · Codex 모두 메신저 다리가 돌보는 스트림만 카드를 세운다. 결정은 [`resolve_from_bridge`] 하나로 훅에 돌려준다.
//! - 카드 사건은 다리만 받는다. 본문 · 토큰은 로그에 남기지 않는다.
//! - 잠금 순서: 카드 표 잠금 안에서 다리를 부르지 않는다. 다리 잠금은 세션 코어 · 카드 표와 겹쳐 쥐지 않는다.

use std::sync::{Condvar, LazyLock, Mutex, MutexGuard, Once};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::hub;
use crate::loopback_http::{bearer, header_value, read_body_capped, respond};
use crate::tile_permission::{parse_envelope, Asked, Decision, Ev, Outcome, Phase, Table, HOLD_MS, MAX_BODY_BYTES};

struct State {
    table: Mutex<Table>,
    cv: Condvar,
}

static STATE: LazyLock<State> = LazyLock::new(|| State { table: Mutex::new(Table::default()), cv: Condvar::new() });

fn table() -> MutexGuard<'static, Table> {
    STATE.table.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_ms() -> u64 {
    crate::agent_signal::now_ms()
}

/// 질문의 일반 `PreToolUse` 가 늦어도 대기 · 알림을 지우지 않게 — 판정 · 상태 갱신 · 방송은 카드 표의 같은 잠금 안
pub(crate) fn forward_signal(sig: &crate::agent_signal::AgentSignal, at: u64, emit: &super::signal_http::Emit) {
    let t = table();
    if sig.cli == Some("codex") && sig.event == crate::agent_signal::SignalEvent::Tool && t.codex_question_waiting(&sig.stream) {
        return;
    }
    let step = crate::agent_state::record(sig, at);
    let mut payload = sig.payload(at as i64);
    crate::agent_state::attach(&mut payload, &step);
    emit(payload);
    // 메신저 다리는 카드 표 잠금 밖에서 부른다(잠금 순서)
    drop(t);
    super::messenger_bridge::on_signal(sig, &step);
}

/// 신호 방송은 재진입 없는 채널 쓰기뿐 — 카드 표 잠금 안에서 순서를 지킨다(`hub::emit`)
fn emit_signal(payload: Value) {
    hub::emit(crate::agent_signal::EVENT, payload);
}

/// 빈칸 · `#` 이 있어 Tauri 창 라벨이 될 수 없어야 한다 — 이 라벨로 결정하는 길은 [`resolve_from_bridge`] 하나다.
pub(crate) const BRIDGE_WINDOW: &str = "#messenger bridge";

/// 세션이 끝나면 None. 창을 모두 떼도 다리가 돌보는 로컬 세션은 카드를 받는다.
fn watchers(stream: &str) -> Option<&'static [&'static str]> {
    crate::session_core::core().live_epoch(stream)?;
    Some(if super::messenger_bridge::tends(stream) { &[BRIDGE_WINDOW] } else { &[] })
}

/// 카드 표 잠금을 놓은 뒤에만 다리를 부른다.
fn emit(evs: Vec<Ev>) {
    if !evs.is_empty() {
        super::messenger_bridge::on_card_events(&evs);
    }
}

/// 질문 카드는 뺀다. 세션 코어 · 카드 표 잠금을 차례로 잡는다(겹쳐 쥐지 않는다).
pub(crate) fn standing_cards(stream: &str) -> Vec<Value> {
    let Some(epoch) = crate::session_core::core().live_epoch(stream) else { return Vec::new() };
    let cards = table().snapshot(stream, epoch);
    cards.into_iter().filter(|c| c.get("kind").and_then(Value::as_str) != Some("question")).collect()
}

/// 메신저 다리의 결정 — `Allow | Deny` 둘뿐(세션 허용 · 풀기 · 답 · 사유 없음)이고 훅 응답으로만 간다(PTY 에 쓰지 않는다).
/// 다리가 그 스트림을 돌보지 않으면 `Err("not-viewing")`. 다리 잠금을 쥐지 않은 채 불러야 한다.
pub(crate) fn resolve_from_bridge(stream: &str, epoch: u64, request_id: &str, allow: bool) -> Result<bool, &'static str> {
    if !watchers(stream).unwrap_or_default().contains(&BRIDGE_WINDOW) {
        return Err("not-viewing");
    }
    let decision = if allow { Decision::Allow } else { Decision::Deny };
    let (applied, evs) = table().decide(stream, epoch, request_id, decision)?;
    if applied {
        STATE.cv.notify_all();
    }
    emit(evs);
    Ok(applied)
}

/// 자기 토큰만 거둔다.
pub(crate) fn revoke(stream: &str, owner: u64) -> bool {
    if !crate::tile_permission::revoke(stream, owner) {
        return false;
    }
    let evs = table().forget_stream(stream);
    STATE.cv.notify_all();
    emit(evs);
    true
}

static SWEEPER: Once = Once::new();

fn start_sweeper() {
    SWEEPER.call_once(|| {
        let _ = std::thread::Builder::new().name("aynx-perm-sweep".into()).spawn(|| loop {
            std::thread::sleep(Duration::from_millis(500));
            sweep_once();
        });
    });
}

/// 돌봄 여부는 카드 표 잠금 밖에서 읽는다.
fn sweep_once() {
    let streams = table().pending_streams();
    if streams.is_empty() {
        return;
    }
    let seen: std::collections::HashMap<_, _> = streams.into_iter().map(|s| {
        let tended = watchers(&s).map(|w| !w.is_empty());
        (s, tended)
    }).collect();
    // 표를 놓은 사이 처음 선 스트림은 다음 시계에서 본다.
    let evs = table().sweep(now_ms(), |s| seen.get(s).copied().unwrap_or(Some(true)));
    if !evs.is_empty() {
        STATE.cv.notify_all();
    }
    emit(evs);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

/// 퍼센트 해독 없이 모양만 본다(스트림 · id 는 그 글자들만 받는다).
fn query(url: &str) -> Option<(String, Phase, Option<String>)> {
    let q = url.split_once('?')?.1;
    let (mut stream, mut phase, mut id) = (None, None, None);
    for kv in q.split('&') {
        match kv.split_once('=') {
            Some(("stream", v)) if crate::tile_env::stream_ok(v) => stream = Some(v.to_string()),
            Some(("phase", v)) => phase = Phase::parse(v),
            Some(("id", v)) if v.len() == 32 && v.bytes().all(|b| b.is_ascii_hexdigit()) => id = Some(v.to_string()),
            _ => {}
        }
    }
    Some((stream?, phase?, id))
}

fn respond_json(request: tiny_http::Request, body: &Value) -> bool {
    let response = tiny_http::Response::from_string(body.to_string()).with_status_code(200);
    let response = match tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]) {
        Ok(h) => response.with_header(h),
        Err(_) => response,
    };
    request.respond(response).is_ok()
}

fn outcome_body(o: &Outcome) -> Value {
    match o {
        Outcome::Decided(v) => json!({ "state": "decided", "output": v }),
        Outcome::Release => json!({ "state": "release" }),
    }
}

/// 메신저 다리의 문지기 — 서 있으면 넣지 않는다.
pub(crate) fn asking(stream: &str) -> bool {
    table().asking(stream)
}

pub(crate) fn interrupted(stream: &str) {
    table().clear_tui(stream);
}

pub(crate) fn handle_http(mut request: tiny_http::Request) {
    let url = request.url().to_string();
    if url.split('?').next() != Some(crate::tile_permission::PATH) {
        respond(request, 404, "{\"error\":\"not found\"}");
        return;
    }
    if !super::signal_http::signal_origin_ok(header_value(&request, "Host"), header_value(&request, "Origin")) {
        respond(request, 403, "{\"error\":\"forbidden\"}");
        return;
    }
    if *request.method() != tiny_http::Method::Post {
        respond(request, 405, "{\"error\":\"method not allowed\"}");
        return;
    }
    let auth = header_value(&request, "Authorization").map(str::to_owned);
    let Some((stream, phase, id)) = query(&url) else {
        respond(request, 401, "{\"error\":\"unauthorized\"}");
        return;
    };
    let Some(epoch) = bearer(auth.as_deref()).and_then(|t| crate::tile_permission::authenticate(&stream, t)) else {
        respond(request, 401, "{\"error\":\"unauthorized\"}");
        return;
    };
    let body = match read_body_capped(&mut request, MAX_BODY_BYTES) {
        Ok(b) => b,
        Err(true) => {
            respond(request, 413, "{\"error\":\"body too large\"}");
            return;
        }
        Err(false) => {
            respond(request, 400, "{\"error\":\"bad body\"}");
            return;
        }
    };
    match phase {
        Phase::Wait => match id {
            Some(id) => hold(request, &stream, &id),
            None => respond(request, 400, "{\"error\":\"bad id\"}"),
        },
        Phase::Pre | Phase::Post | Phase::Ask => {
            let env = match parse_envelope(&body) {
                Ok(e) => e,
                Err(why) => {
                    respond(request, 400, &json!({ "error": why }).to_string());
                    return;
                }
            };
            match phase {
                Phase::Pre => {
                    let mut t = table();
                    t.pre(&stream, &env, now_ms());
                    clear_tui(&mut t, &stream);
                    drop(t);
                    respond(request, 204, "");
                }
                Phase::Post => {
                    let evs = {
                        let mut t = table();
                        let evs = t.post(&stream, &env);
                        clear_tui(&mut t, &stream);
                        evs
                    };
                    respond(request, 204, "");
                    emit(evs);
                }
                _ => {
                    let tended = watchers(&stream).is_some_and(|w| !w.is_empty());
                    let (asked, evs) = {
                        let mut t = table();
                        let (asked, evs) = t.ask(&stream, epoch, env, now_ms(), tended);
                        if t.codex_question_waiting(&stream) {
                            emit_signal(crate::agent_state::question_signal(&stream, true));
                        }
                        (asked, evs)
                    };
                    emit(evs);
                    match asked {
                        Asked::Now(o) => {
                            respond_json(request, &outcome_body(&o));
                        }
                        Asked::Pending(id) => {
                            start_sweeper();
                            hold(request, &stream, &id);
                        }
                    }
                }
            }
        }
    }
}

/// 응답 쓰기가 실패하면 훅이 죽은 것이라 그 카드를 치운다.
fn hold(request: tiny_http::Request, stream: &str, id: &str) {
    let mut t = table();
    if let Some(o) = t.begin_poll(stream, id) {
        drop(t);
        respond_json(request, &outcome_body(&o));
        return;
    }
    let until = Instant::now() + Duration::from_millis(HOLD_MS);
    loop {
        if let Some(o) = t.take(id) {
            drop(t);
            respond_json(request, &outcome_body(&o));
            return;
        }
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            t.end_poll(id, now_ms());
            drop(t);
            if !respond_json(request, &json!({ "state": "pending", "id": id })) {
                let evs = table().hook_lost(id);
                emit(evs);
            }
            return;
        }
        t = STATE.cv.wait_timeout(t, left).map(|(g, _)| g).unwrap_or_else(|e| e.into_inner().0);
    }
}

fn clear_tui(t: &mut Table, stream: &str) {
    let question = t.codex_question_waiting(stream);
    t.clear_tui(stream);
    if question {
        emit_signal(crate::agent_state::question_signal(stream, false));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::sync::Arc;

    fn send(port: u16, raw: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(15))).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut buf = Vec::new();
        let _ = s.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    }

    fn req(port: u16, path: &str, tok: &str, body: &str) -> String {
        format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {tok}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn live_permission_plane() {
        let emit: super::super::signal_http::Emit = Arc::new(|_| {});
        let plane = super::super::signal_http::start(emit, None).expect("평면");
        let port = plane.port;
        let stream = format!("perm-live-{}", std::process::id());
        let window = "perm-live-window";
        let id = 3_950_000_000u32 + (std::process::id() % 1000);
        let keys = crate::session_core::core().commit(&stream, crate::session_core::Kind::Local, id, window, Instant::now());
        let owner = 7_700_000_000u64;
        let perm = crate::tile_permission::issue(&stream, owner).unwrap();
        assert!(crate::tile_permission::bind_epoch(&stream, owner, keys.session_epoch));
        let sig = crate::agent_signal::issue(&stream, None).unwrap();
        let q = |phase: &str| format!("{}?stream={stream}&phase={phase}", crate::tile_permission::PATH);
        let ask_body = json!({"cli": "claude", "tool": "Bash", "digest": "b".repeat(64), "input": {"command": "rm -rf build"}, "session": "c1"}).to_string();

        // 토큰은 서로의 경로에서 통하지 않는다.
        assert!(send(port, &req(port, &q("ask"), &sig.token, &ask_body)).starts_with("HTTP/1.1 401"), "신호 토큰으로 권한 경로");
        let signal = format!(r#"{{"stream":"{stream}","event":"stop"}}"#);
        assert!(send(port, &req(port, "/agent-signal", &perm, &signal)).starts_with("HTTP/1.1 401"), "권한 토큰으로 신호 경로");
        assert!(send(port, &req(port, "/agent-signal", &sig.token, &signal)).starts_with("HTTP/1.1 204"));
        assert!(send(port, &req(port, &format!("{}?stream=other&phase=ask", crate::tile_permission::PATH), &perm, &ask_body)).starts_with("HTTP/1.1 401"), "남의 스트림");

        // Codex 질문은 카드 없이도 대기 점을 세운다.
        let codex_body = json!({"cli": "codex", "tool": "request_user_input", "digest": "c".repeat(64), "toolUseId": "call-1", "session": "x1",
            "input": {"questions": [{"id": "c", "header": "C", "question": "Which?", "options": [{"label": "A"}]}]}}).to_string();
        let now = send(port, &req(port, &q("ask"), &perm, &codex_body));
        assert!(now.contains(r#""state":"release""#), "{now}");
        let state = || crate::agent_state::snapshot().into_iter().find(|(s, _)| s == &stream).unwrap().1.state;
        assert_eq!(state(), Some(crate::agent_state::Phase::Permission), "TUI 질문도 대기 신호");
        let tool_signal = format!(r#"{{"stream":"{stream}","event":"tool","cli":"codex"}}"#);
        assert!(send(port, &req(port, "/agent-signal", &sig.token, &tool_signal)).starts_with("HTTP/1.1 204"));
        assert_eq!(state(), Some(crate::agent_state::Phase::Permission), "늦은 일반 PreToolUse 는 질문 대기를 덮지 않는다");
        assert!(table().snapshot(&stream, keys.session_epoch).is_empty());
        assert!(asking(&stream));
        assert!(send(port, &req(port, &q("pre"), &perm, &ask_body)).starts_with("HTTP/1.1 204"));
        assert_eq!(state(), Some(crate::agent_state::Phase::Running), "다음 도구의 신호가 먼저 왔어도 pre 에서 대기를 푼다");

        // 셸 세션은 살아 있고 CLI 만 끝남 — 다음 Claude 훅이 Codex 질문 대기를 물려받지 않는다
        assert!(send(port, &req(port, &q("ask"), &perm, &codex_body)).contains(r#""state":"release""#));
        let ended = format!(r#"{{"stream":"{stream}","event":"session-end","cli":"codex"}}"#);
        assert!(send(port, &req(port, "/agent-signal", &sig.token, &ended)).starts_with("HTTP/1.1 204"));
        assert!(!table().codex_question_waiting(&stream));
        assert!(!asking(&stream));
        assert!(send(port, &req(port, &q("pre"), &perm, &ask_body)).starts_with("HTTP/1.1 204"));
        assert!(!crate::agent_state::snapshot().iter().any(|(s, _)| s == &stream), "Claude pre 에서 Codex 실행 신호를 만들지 않는다");

        let release = send(port, &req(port, &q("ask"), &perm, &ask_body));
        assert!(release.contains(r#""state":"release""#), "{release}");
        assert!(standing_cards(&stream).is_empty());
        assert!(send(port, &req(port, &q("ask"), &perm, &codex_body)).contains(r#""state":"release""#));
        assert!(send(port, &req(port, &q("post"), &perm, &codex_body)).starts_with("HTTP/1.1 204"));
        assert_eq!(state(), Some(crate::agent_state::Phase::Running));

        assert!(revoke(&stream, owner));
        assert!(send(port, &req(port, &q("ask"), &perm, &ask_body)).starts_with("HTTP/1.1 401"), "거둔 뒤");
        let (s, o) = sig.key();
        crate::agent_signal::revoke(&s, o);
        crate::session_core::core().remove_id(crate::session_core::Kind::Local, id);
    }
}
