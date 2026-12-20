//! 원격 창 다리 — 원격 브라우저의 `invoke` · `Channel` · 이벤트를 Tauri 자신의 IPC 길에 잇는다.
//!
//! - ws 연결 하나 = 숨은 `WebviewWindow` 하나(기기마다가 아니다) — 라벨이 페이지 수명과 같아 옛 페이지의 늦은 Channel · 이벤트가 새 페이지로
//!   새지 않는다. 연결이 끝나면 리스너를 모두 걷고 창을 부순다.
//! - 이 파일이 `InvokeRequest` · `Webview::on_message` 를 쓰는 유일한 곳이다 — tauri 문서상 공개 안정 API 가 아니라 tauri 를 올릴 때 여기와
//!   통합 시험(`bridge_*`)부터 본다. `invoke_key()` 는 절대 브라우저로 내보내지 않는다.
//! - URL 은 앱 자신의 출처(`Origin::Local`)라 앱 명령은 ACL 을 안 본다 — 그래서 앱 명령의 문은 [`invoke`] 첫머리의 [`admit`] 하나다
//!   (`remote/deny.rs` 의 표 + 재확인 표 소비 + `save_settings` 칸 단위 문). 플러그인 · core 명령은 `capabilities/remote.json` 의 ACL 을 본다.
//! - 이벤트 문: 원격의 `plugin:event|emit` · `emit_to` 는 ACL 을 지나도 [`admit_event`] 가 이름으로 거른다 — 메인 PC 창의 리스너가 받는 순간
//!   메인 PC 전용 일을 하는 이벤트를 원격이 낼 수 없게.
//! - responder 가 불리지 않고 버려지면 [`Reply`] 의 `Drop` 이 오류 응답을 보낸다 — 원격 쪽 promise 가 영영 매달리지 않게.
//! - 동기 명령은 부른 스레드에서 돈다(메인 스레드 아님) → 블로킹 풀에서 부른다.
//! - Channel 은 [`channel_interceptor`] 가 모두 가로채 ws 로 보낸다 — 숨은 웹뷰로는 한 바이트도 가지 않는다. `end` 는 잃는다: drop 때의
//!   `{end:true}` 는 가로채기를 거치지 않고 숨은 웹뷰에 eval 로 간다(tauri `channel.rs`) — 그 콜백은 페이지가 닫힐 때까지 남는다(작은 누수).
//! - 원격 JS 의 `listen` 은 Tauri 로 넘기지 않고 Rust 리스너로 대신 단다 — 의미는 데스크톱 JS 리스너와 같다(`Any` 는 `emit_to("main")` 도 받는다).

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Map, Value};
use tauri::http::{HeaderMap, HeaderName, HeaderValue};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeError, InvokeResponse, InvokeResponseBody};
use tauri::webview::InvokeRequest;
use tauri::{AppHandle, EventId, Listener, Runtime, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::mpsc;

use super::auth::Auth;
use super::deny::{self, Class};
use super::frames::{self, Encoded, ListenTarget};
use super::windows::is_remote_label;

/// 넘으면 그 연결을 끊는다 — 느린 폰이 GUI 메모리를 끝없이 먹지 않게. 프런트 `deviceDownloadTooBig` 시험이 이 값을 읽는다.
const MAX_QUEUED: usize = 64 * 1024 * 1024;
const MAX_HEADERS: usize = 16;
const SLOW_INVOKE: Duration = Duration::from_millis(1000);
const MAX_SLOW_LOGS: usize = 32;

pub(crate) enum Out {
    Text(String),
    Binary(Vec<u8>),
    /// `bye` 를 보내고 닫는다.
    Close(&'static str),
}

#[derive(Clone)]
pub(crate) struct Outbox {
    tx: mpsc::UnboundedSender<Out>,
    queued: Arc<AtomicUsize>,
    slow_logs_left: Arc<AtomicUsize>,
}

impl Outbox {
    pub(crate) fn new() -> (Outbox, mpsc::UnboundedReceiver<Out>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (
            Outbox {
                tx,
                queued: Arc::new(AtomicUsize::new(0)),
                slow_logs_left: Arc::new(AtomicUsize::new(MAX_SLOW_LOGS)),
            },
            rx,
        )
    }

    fn push(&self, out: Out, len: usize) {
        if self.queued.fetch_add(len, Ordering::SeqCst) + len > MAX_QUEUED {
            let _ = self.tx.send(Out::Close("slow"));
            return;
        }
        let _ = self.tx.send(out);
    }

    pub(crate) fn text(&self, s: String) {
        let n = s.len();
        self.push(Out::Text(s), n);
    }

    pub(crate) fn binary(&self, b: Vec<u8>) {
        let n = b.len();
        self.push(Out::Binary(b), n);
    }

    pub(crate) fn close(&self, reason: &'static str) {
        let _ = self.tx.send(Out::Close(reason));
    }

    /// ws 쓰기 쪽이 부른다.
    pub(crate) fn sent(&self, len: usize) {
        self.queued.fetch_sub(len, Ordering::SeqCst);
    }

    pub(super) fn take_slow_log(&self, elapsed: Duration) -> bool {
        elapsed >= SLOW_INVOKE
            && self
                .slow_logs_left
                .try_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_sub(1))
                .is_ok()
    }
}

struct Conn {
    media_peer: Option<std::net::Ipv4Addr>,
    gen: u64,
    out: Outbox,
    listeners: Vec<EventId>,
    /// 그 원격 창의 원격 세션 열쇠 — 세션에 묶이는 명령(`remote_relay_ticket`)이 창 라벨로 찾는다.
    session: [u8; 32],
}

/// 가로채기(아무 스레드)와 ws 태스크가 같이 본다.
static CONNS: LazyLock<Mutex<HashMap<String, Conn>>> = LazyLock::new(Mutex::default);

fn conns() -> std::sync::MutexGuard<'static, HashMap<String, Conn>> {
    CONNS.lock().unwrap_or_else(|e| e.into_inner())
}

#[allow(dead_code)]
pub(crate) fn live() -> usize {
    conns().len()
}

/// 앱 자신의 출처 — `on_message` 가 `Origin::Local` 로 보게(tauri `tauri_protocol_url` 과 같은 규칙).
fn local_url() -> tauri::Url {
    #[cfg(any(windows, target_os = "android"))]
    let s = "http://tauri.localhost/";
    #[cfg(not(any(windows, target_os = "android")))]
    let s = "tauri://localhost/";
    tauri::Url::parse(s).expect("고정 URL")
}

/// 블로킹 풀에서 — 창 생성은 이벤트 고리에 맡기고 기다린다. 이미 그 라벨이 있으면 실패.
pub(crate) async fn open_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<WebviewWindow<R>, String> {
    let app = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let url = WebviewUrl::External(tauri::Url::parse("about:blank").map_err(|e| e.to_string())?);
        WebviewWindowBuilder::new(&app, &label, url)
            .title("Aynx remote")
            .visible(false)
            .skip_taskbar(true)
            .focused(false)
            .decorations(false)
            .additional_browser_args(crate::instance::APP_BROWSER_ARGS)
            .build()
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn register(label: &str, gen: u64, out: Outbox, session: [u8; 32]) {
    conns().insert(
        label.to_string(),
        Conn {
            media_peer: None,
            gen,
            out,
            listeners: Vec::new(),
            session,
        },
    );
}

/// 살아 있는 원격 창 라벨이면 그 세션 열쇠. 메인 PC 창은 `None`.
pub(crate) fn session_of(label: &str) -> Option<[u8; 32]> {
    if !is_remote_label(label) {
        return None;
    }
    conns().get(label).map(|c| c.session)
}

/// 현재 조작 중인 연결의 기기 표시명을 찾을 때만 쓴다. 세션 키는 관문 안에서만 쓴다.
#[cfg(windows)]
pub(super) fn browser_session_for(connection: u64) -> Option<[u8; 32]> {
    conns().values().find(|c| c.gen == connection).map(|c| c.session)
}

/// 화면 조작은 같은 기기와 세션에서도 재연결하면 다시 시작해야 한다.
pub(super) fn browser_connection(label: &str) -> Option<(u64, [u8; 32])> {
    if !is_remote_label(label) {
        return None;
    }
    conns().get(label).map(|c| (c.gen, c.session))
}

pub(super) fn set_media_peer(label:&str,peer:Option<std::net::Ipv4Addr>){
    if let Some(conn)=conns().get_mut(label){conn.media_peer=peer;}
}

pub(super) fn media_peer(label:&str)->Option<std::net::Ipv4Addr>{
    conns().get(label)?.media_peer
}

pub(crate) fn unregister<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>, label: &str) {
    let removed = conns().remove(label);
    if let Some(conn) = removed {
        for id in conn.listeners {
            app.unlisten(id);
        }
    }
    let _ = window.destroy();
}

/// 숨은 창이 밖에서 부서졌다(GUI 종료 등) — 그 연결을 닫게 한다.
pub(crate) fn window_gone(label: &str) {
    if let Some(conn) = conns().get(label) {
        conn.out.close("window");
    }
}

/// 메인 PC 창이 모두 사라지고 트레이도 없을 때 — 숨은 창만 남아 Tauri 가 끝나지 않는 일을 막는다.
pub(crate) fn close_all() {
    for conn in conns().values() {
        conn.out.close("app");
    }
}

/// `remote-` 라벨 웹뷰의 Channel 전송은 모두 여기서 끝난다(`true` = 소비). 연결이 이미 없으면 버린다(숨은 웹뷰로 eval 하지 않는다).
pub(crate) fn channel_interceptor<R: Runtime>(
    webview: &Webview<R>,
    callback: CallbackFn,
    index: usize,
    body: &InvokeResponseBody,
) -> bool {
    let label = webview.label();
    if !is_remote_label(label) {
        return false;
    }
    let target = conns().get(label).map(|c| (c.gen, c.out.clone()));
    if let Some((gen, out)) = target {
        out.binary(frames::channel(gen, callback.0, index, body));
    }
    true
}

// 명령 이름도 원격이 보낸 문자열이다 — 긴 값이나 개행 등으로 로그를 오염시키지 않게 한다.
pub(super) fn log_command(cmd: &str) -> &str {
    if (1..=80).contains(&cmd.len()) && cmd.bytes().all(|b| b.is_ascii_alphanumeric() || b"_:|.-".contains(&b)) {
        cmd
    } else {
        "?"
    }
}

/// 불리면 응답을, 불리지 않고 버려지면 오류를 보낸다.
pub(super) struct Reply {
    id: u32,
    out: Outbox,
    started: Instant,
    label: String,
    cmd: String,
    done: bool,
}

impl Reply {
    pub(super) fn new(id: u32, out: &Outbox, started: Instant, label: &str, cmd: &str) -> Reply {
        Reply {
            id,
            out: out.clone(),
            started,
            label: label.to_string(),
            cmd: log_command(cmd).to_string(),
            done: false,
        }
    }

    fn fail(&mut self, why: String) {
        self.send(&InvokeResponse::Err(InvokeError(Value::String(why))));
    }

    pub(super) fn send(&mut self, response: &InvokeResponse) {
        self.done = true;
        match frames::response(self.id, response) {
            Encoded::Text(t) => self.out.text(t),
            Encoded::Binary(b) => self.out.binary(b),
        }
        let elapsed = self.started.elapsed();
        if self.out.take_slow_log(elapsed) {
            let status = if matches!(response, InvokeResponse::Ok(_)) { "ok" } else { "err" };
            eprintln!("[aynx] 원격 관문: 느린 명령 {} {} {} ms ({status})", self.label, self.cmd, elapsed.as_millis());
        }
    }
}

impl Drop for Reply {
    fn drop(&mut self) {
        if !self.done {
            self.fail("응답 없이 끝났습니다 — invoke dropped".into());
        }
    }
}

/// 이름 · 값이 이상한 것과 상한 넘는 것은 버린다.
pub(crate) fn headers_from(map: &Map<String, Value>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    for (k, v) in map.iter().take(MAX_HEADERS) {
        let (Ok(name), Some(value)) = (HeaderName::from_bytes(k.as_bytes()), v.as_str()) else {
            continue;
        };
        if let Ok(value) = HeaderValue::from_str(value) {
            headers.insert(name, value);
        }
    }
    headers
}

pub(crate) struct Caller<'a> {
    pub auth: &'a Auth,
    pub session: &'a [u8; 32],
    /// 폴리필이 `POST /remote/reauth` 로 받은 1회용 표. 원시(이진) invoke 에는 없다.
    pub reauth: Option<&'a str>,
}

/// 원격 창의 문. `Err` 면 그 invoke 는 Tauri 에 닿지 않는다. `plugin:*` 는 ACL 몫이라 지나간다. 재확인 명령은 표가 이 세션 · 이 명령의 것일 때만 —
/// 표는 맞든 틀리든 여기서 끝난다(한 번).
pub(crate) fn admit(cmd: &str, caller: &Caller<'_>) -> Result<(), String> {
    if cmd.starts_with("plugin:") {
        return Ok(());
    }
    match deny::class_of(cmd) {
        Class::Allow => Ok(()),
        Class::HomeOnly => Err(deny::home_only_message(&deny::command_label(cmd))),
        Class::Unsupported => Err(deny::unsupported_message(cmd)),
        Class::Unknown => Err(deny::unknown_message(cmd)),
        Class::Reauth => {
            // 서버의 판정(만료 · 상한 · 정책 · 권한)은 이 뒤 명령 몸이 그대로 한다 — 여기는 "어느 기기가 재확인하고 보냈나" 만 적는다(값 · 인자 없음).
            let who = caller.reauth.and_then(|t| {
                let mut st = caller.auth.lock();
                if !st.take_reauth(t, caller.session, cmd, Instant::now()) {
                    return None;
                }
                let device = st.session_key_device(caller.session).unwrap_or_default();
                let name = st.device_name(&device);
                Some((device, name))
            });
            match who {
                Some((device, name)) => {
                    super::activity::record_with(super::activity::Kind::Reauthorized, &device, &name, &deny::command_label(cmd));
                    Ok(())
                }
                None => Err(deny::reauth_message()),
            }
        }
    }
}

/// 원격 창의 이벤트 문(`deny.rs` 머리말 "이벤트 문") — [`deny::REMOTE_EMIT`] 만 지나간다(기본 거절). 몸을 못 읽으면 거절.
pub(crate) fn admit_event(cmd: &str, body: &InvokeBody) -> Result<(), String> {
    if cmd != "plugin:event|emit" && cmd != "plugin:event|emit_to" {
        return Ok(());
    }
    let event = match body {
        InvokeBody::Json(args) => args.get("event").and_then(Value::as_str).unwrap_or(""),
        InvokeBody::Raw(_) => "",
    };
    if deny::emit_allowed(event) {
        Ok(())
    } else {
        Err(deny::emit_message(event))
    }
}

/// 지금 저장된 설정과 견준다(블로킹 — 파일을 읽는다). 몸을 못 읽으면 닫히는 쪽(거절).
fn admit_settings(body: &InvokeBody) -> Result<(), String> {
    let refuse = || deny::unknown_message(deny::SAVE_SETTINGS);
    let InvokeBody::Json(args) = body else {
        return Err(refuse());
    };
    let incoming = args
        .get("settings")
        .cloned()
        .and_then(|v| serde_json::from_value::<crate::settings::AppSettings>(v).ok())
        .ok_or_else(refuse)?;
    let (current, next) = crate::settings::current_and_sanitized(incoming);
    match deny::settings_home_only(&current, &next, crate::instance::DEV) {
        Some(why) => Err(why),
        None => Ok(()),
    }
}

/// 문([`admit`])을 지나야 숨은 창의 웹뷰로 Tauri IPC 에 넣는다.
#[allow(clippy::too_many_arguments)]
pub(crate) fn invoke<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    id: u32,
    cmd: String,
    body: InvokeBody,
    headers: HeaderMap,
    out: &Outbox,
    caller: &Caller<'_>,
) {
    let started = Instant::now();
    if let Err(why) = admit(&cmd, caller).and_then(|()| admit_event(&cmd, &body)) {
        eprintln!("[aynx] 원격 창: 거절 — {}", log_command(&cmd));
        out.text(frames::res_err(id, &Value::String(why)));
        return;
    }
    let reply = Reply::new(id, out, started, window.label(), &cmd);
    dispatch(app, window, cmd, body, headers, reply);
}

/// 시험 전용 — 문 없이 넣는다(시험 명령 `rt_*` 은 분류 표에 없다).
#[cfg(test)]
pub(crate) fn invoke_ungated<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    id: u32,
    cmd: String,
    body: InvokeBody,
    headers: HeaderMap,
    out: &Outbox,
) {
    let reply = Reply::new(id, out, Instant::now(), window.label(), &cmd);
    dispatch(app, window, cmd, body, headers, reply);
}

/// [`invoke`] 밖에서 부르지 않는다(시험만 [`invoke_ungated`]).
fn dispatch<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    cmd: String,
    body: InvokeBody,
    headers: HeaderMap,
    mut reply: Reply,
) {
    let settings_gate = cmd == deny::SAVE_SETTINGS;
    let request = InvokeRequest {
        cmd,
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: local_url(),
        body,
        headers,
        invoke_key: app.invoke_key().to_string(),
    };
    let webview: Webview<R> = window.as_ref().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if settings_gate {
            if let Err(why) = admit_settings(&request.body) {
                eprintln!("[aynx] 원격 창: 설정 저장 거절(메인 PC 전용 칸)");
                reply.fail(why);
                return;
            }
        }
        webview.on_message(
            request,
            Box::new(move |_webview, _cmd, response, _callback, _error| reply.send(&response)),
        );
    });
}

/// 리스너 id(= JS 의 eventId)를 돌려준다.
pub(crate) fn listen<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    event: &str,
    target: &Value,
    handler: u32,
) -> Result<EventId, String> {
    if !frames::valid_event_name(event) {
        return Err(format!("이벤트 이름이 올바르지 않습니다: {event}"));
    }
    let label = window.label().to_string();
    let Some(out) = conns().get(&label).map(|c| c.out.clone()) else {
        return Err("원격 창이 닫혔습니다".into());
    };
    let name = event.to_string();
    let relay = move |e: tauri::Event| out.text(frames::event(handler, &name, e.id(), e.payload()));
    let id = match frames::listen_target(target, &label) {
        ListenTarget::Any => app.listen_any(event, relay),
        ListenTarget::Own => window.listen(event, relay),
        ListenTarget::Other => return Err("원격 창은 다른 창 대상의 이벤트를 들을 수 없습니다".into()),
    };
    match conns().get_mut(&label) {
        Some(conn) => conn.listeners.push(id),
        None => {
            app.unlisten(id);
            return Err("원격 창이 닫혔습니다".into());
        }
    }
    Ok(id)
}

/// 이 연결이 단 리스너만 걷는다 — 남의 id 를 걷지 못하게.
pub(crate) fn unlisten<R: Runtime>(app: &AppHandle<R>, label: &str, id: EventId) {
    let owned = conns().get_mut(label).is_some_and(|c| {
        let before = c.listeners.len();
        c.listeners.retain(|l| *l != id);
        c.listeners.len() != before
    });
    if owned {
        app.unlisten(id);
    }
}
