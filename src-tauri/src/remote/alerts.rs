//! 폰 앱의 알림 길 `GET /remote/alerts` — 턴 완료 · 실패 · 권한 대기 · 작업안 승인 대기를 제목 + 한 줄로 지어 붙은 기기에 흘린다(→ docs/invariants.md 전문 13).
//!
//! - 받기만 한다. 요청 몸을 읽지 않고, 숨은 창 · 볼트 "창 0개" 셈 · 원격 창 수 · 접속 기록(`activity.rs`)에 들어가지 않으며 세션의 무입력 시계를 되감지 않는다.
//! - 페어링한 기기면 원격 세션이 잠겨 있어도 받는다 — 그래서 제목은 `<어디> · <타일>` 또는 작업안 이름, 본문은 `[대화 제목 · ]무슨 일`뿐이다(대화 제목은 첫 사용자 말의 앞부분일 수 있다 · 그 밖의 대화 글 · 명령 · 출력 · AI 설명 없음).
//! - 다른 출처의 브라우저 요청은 최상위 이동까지 거절한다([`fetch_ok`]) — 쿠키를 실은 하위 자원 · 틀 · 링크가 흐름을 열지 못하게.
//! - 기기마다 연결 하나(새 연결이 앞의 것을 끊는다) · 기기 폐기면 곧바로 끊는다([`drop_device`]).
//! - AI 타일의 같은 사건으로 메신저 알림도 여기서 보낸다(`messenger::agent`). 보낼지는 두 갈래가 한 규칙이다([`routes`] — 종류 스위치 · 1분 넘는 턴 ·
//!   전송 조건 `presence` 는 같고, 폰은 `phone_app` · 메신저는 켠 채널). 앱 · OS 알림 스위치는 보지 않는다.
//! - 이름은 그 타일을 쥔 메인 PC 창이 알린 이름표다(메신저 알림의 이름도 이것 — [`alert_labels_publish`] · 창이 부서지면 [`forget_window`]). 거울 스냅숏에는 싣지 않는다.
//! - `event: status` 는 상시 알림의 실행 중 · 권한 대기 · 완료 수 셋뿐이다(번호 · 보관 없음 · 인사 바로 뒤 한 번 + 바뀔 때). 폰 스위치와 상관없이 간다.
//!   주 창이 있으면 거울 스냅숏에서, 없으면(트레이) 세션 서버의 표에서 센다(`tally.rs`).

use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use hyper::body::{Body, Bytes, Frame};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Response, StatusCode};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use super::auth::Auth;
use super::gate::{cookie, DEVICE_COOKIE};
use crate::i18n::tr;
use crate::settings::MessengerPrefs;

pub(crate) const PATH: &str = "/remote/alerts";
pub(crate) const KEEP_MAX: usize = 20;
pub(crate) const KEEP_FOR: Duration = Duration::from_secs(15 * 60);
pub(crate) const PING_EVERY: Duration = Duration::from_secs(5 * 60);
/// 상시 알림 수를 몰아 보내는 간격 — 거울 스냅숏 · 서버 사건은 자주 온다.
pub(crate) const STATUS_EVERY: Duration = Duration::from_secs(1);
/// 인사 + 수 + 보관분 전부가 들어간다. 넘치면(읽지 않는 연결) 끊는다 — 다시 붙으면 보관분을 받는다.
const QUEUE: usize = 64;
/// 권한 카드 · 작업안의 "처음 본 것" 기억.
const SEEN_MAX: usize = 256;
const LABEL_MAX: usize = 80;
const PING: &[u8] = b": ping\n\n";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Kind {
    Stop,
    Failed,
    Permission,
    Plan,
}

impl Kind {
    pub(crate) fn word(self) -> &'static str {
        match self {
            Kind::Stop => "stop",
            Kind::Failed => "failed",
            Kind::Permission => "permission",
            Kind::Plan => "plan",
        }
    }

    fn of_chat(word: &str) -> Option<Kind> {
        match word {
            "stop" => Some(Kind::Stop),
            "failed" => Some(Kind::Failed),
            "permission" => Some(Kind::Permission),
            _ => None,
        }
    }
}

/// 알림을 누르면 폰이 열 타일 — 창마다 같은 이름이라 메인 PC 의 `pane.id` 가 아니다(스트림 id = `historyStreamId ?? id` · 채팅 id).
/// 작업안 알림에는 없다(폰은 작업안 화면을 연다). 이름표 · 대화 글이 아니라 가리키는 값뿐이다(docs/invariants.md 전문 13).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Target {
    Stream(String),
    Chat(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Alert {
    pub id: u64,
    pub kind: Kind,
    pub title: String,
    pub body: String,
    pub to: Option<Target>,
}

/// `last` = 지금까지 낸 마지막 번호 — 방금 화면을 떠난 앱이 그 앞의 알림(페이지가 이미 보였다)을 건너뛰는 자리다.
pub(crate) fn hello_frame(epoch: &str, last: u64) -> Bytes {
    Bytes::from(format!("event: hello\ndata: {}\n\n", json!({ "epoch": epoch, "last": last })))
}

/// JSON 한 줄 — 글 속 줄바꿈은 이스케이프돼 묶음을 깨지 않는다.
pub(crate) fn alert_frame(a: &Alert) -> Bytes {
    let mut data = json!({ "kind": a.kind.word(), "title": a.title, "body": a.body });
    match &a.to {
        Some(Target::Stream(s)) => data["stream"] = json!(s),
        Some(Target::Chat(c)) => data["chat"] = json!(c),
        None => {}
    }
    Bytes::from(format!("id: {}\ndata: {}\n\n", a.id, data))
}

/// 상시 알림의 AI 타일 수. `None` = 셀 수 없음(주 창의 거울이 없고 세션 서버의 표도 읽지 못했다).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Counts {
    pub running: u32,
    pub waiting: u32,
    /// 턴이 끝났고 사람이 아직 보지 않은 타일(탭의 완료 점과 같은 기준).
    pub finished: u32,
}

/// `id:` 줄이 없다 — 알림 번호 · 보관 · 다시 보내기와 섞이지 않는다. 세 칸은 늘 함께, 모르면 `{}`.
pub(crate) fn status_frame(c: Option<Counts>) -> Bytes {
    let data = match c {
        Some(c) => json!({ "running": c.running, "waiting": c.waiting, "finished": c.finished }),
        None => json!({}),
    };
    Bytes::from(format!("event: status\ndata: {data}\n\n"))
}

/// 순수 — 거울 스냅숏의 `views[*].agent` 를 센다(원격 창의 탭 점과 같은 값). 스냅숏이 없으면 `None`.
pub(crate) fn count_views(snapshot: Option<&Value>) -> Option<Counts> {
    let snap = snapshot?;
    let mut c = Counts { running: 0, waiting: 0, finished: 0 };
    for view in snap.get("views").and_then(Value::as_object).into_iter().flat_map(|m| m.values()) {
        match view.get("agent").and_then(Value::as_str) {
            Some("running") => c.running += 1,
            Some("permission") => c.waiting += 1,
            Some("finished") => c.finished += 1,
            _ => {}
        }
    }
    Some(c)
}

// ── 모음 ──

pub(crate) struct Hub {
    epoch: String,
    next: u64,
    kept: VecDeque<(Alert, Instant)>,
    /// 열쇠 = 기기 id.
    subs: HashMap<String, mpsc::Sender<Bytes>>,
    seen: VecDeque<String>,
    /// 마지막으로 알린 수(최신 한 건) — 알림 보관과 따로다. 처음은 모름(아직 세지 않았다).
    status: Option<Counts>,
}

impl Hub {
    pub(crate) fn new(epoch: String) -> Hub {
        Hub {
            epoch,
            next: 1,
            kept: VecDeque::new(),
            subs: HashMap::new(),
            seen: VecDeque::new(),
            status: None,
        }
    }

    /// 바뀌었을 때만 붙은 기기 모두에 보낸다(참 = 보냈다).
    pub(crate) fn set_status(&mut self, status: Option<Counts>) -> bool {
        if self.status == status {
            return false;
        }
        self.status = status;
        let frame = status_frame(status);
        self.subs.retain(|_, tx| tx.try_send(frame.clone()).is_ok());
        true
    }

    #[cfg(test)]
    pub(crate) fn epoch(&self) -> &str {
        &self.epoch
    }

    fn prune(&mut self, now: Instant) {
        while self.kept.front().is_some_and(|(_, at)| now.saturating_duration_since(*at) >= KEEP_FOR) {
            self.kept.pop_front();
        }
        while self.kept.len() > KEEP_MAX {
            self.kept.pop_front();
        }
    }

    /// 번호를 붙여 보관하고 붙은 기기 모두에 보낸다 — 못 받는 연결은 끊는다.
    pub(crate) fn push(&mut self, kind: Kind, title: String, body: String, to: Option<Target>, now: Instant) -> Alert {
        let alert = Alert {
            id: self.next,
            kind,
            title,
            body,
            to,
        };
        self.next += 1;
        self.kept.push_back((alert.clone(), now));
        self.prune(now);
        let frame = alert_frame(&alert);
        self.subs.retain(|_, tx| tx.try_send(frame.clone()).is_ok());
        alert
    }

    /// 인사 바로 뒤에 지금 수를 한 번, 같은 `epoch` 면 `after` 뒤의 보관분을 싣는다. 그 기기의 앞 연결은 보내는 쪽이 떨어져 끝난다.
    pub(crate) fn subscribe(&mut self, device: &str, epoch: Option<&str>, after: Option<u64>, now: Instant) -> mpsc::Receiver<Bytes> {
        self.prune(now);
        let (tx, rx) = mpsc::channel(QUEUE);
        let _ = tx.try_send(hello_frame(&self.epoch, self.next - 1));
        let _ = tx.try_send(status_frame(self.status));
        if epoch == Some(self.epoch.as_str()) {
            let after = after.unwrap_or(0);
            for (a, _) in self.kept.iter().filter(|(a, _)| a.id > after) {
                let _ = tx.try_send(alert_frame(a));
            }
        }
        self.subs.insert(device.to_string(), tx);
        rx
    }

    pub(crate) fn drop_device(&mut self, device: &str) -> bool {
        self.subs.remove(device).is_some()
    }

    /// 아직 받는 연결이 하나라도 있다.
    pub(crate) fn listening(&self) -> bool {
        self.subs.values().any(|tx| !tx.is_closed())
    }

    /// 처음이면 참 — 같은 권한 카드 · 작업안이 다시 와도 한 번만 알린다.
    pub(crate) fn first(&mut self, key: &str) -> bool {
        if self.seen.iter().any(|k| k == key) {
            return false;
        }
        if self.seen.len() >= SEEN_MAX {
            self.seen.pop_front();
        }
        self.seen.push_back(key.to_string());
        true
    }
}

fn new_epoch() -> String {
    let mut buf = [0u8; 6];
    if getrandom::fill(&mut buf).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        buf.copy_from_slice(&nanos.to_le_bytes()[..6]);
    }
    data_encoding::HEXLOWER.encode(&buf)
}

static HUB: LazyLock<Mutex<Hub>> = LazyLock::new(|| Mutex::new(Hub::new(new_epoch())));

fn lock(hub: &Mutex<Hub>) -> MutexGuard<'_, Hub> {
    hub.lock().unwrap_or_else(|e| e.into_inner())
}

/// 앱이 뜰 때 `epoch` 를 정하고 트레이 똑딱이를 띄운다.
pub(crate) fn install() {
    LazyLock::force(&HUB);
    // 트레이에서는 채팅 타일의 턴 시작 · 권한 해소와 실행 신호의 시효가 사건으로 오지 않는다.
    tauri::async_runtime::spawn(async {
        let mut every = tokio::time::interval(super::tally::TICK_EVERY);
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            every.tick().await;
            if !super::mirror::has_snapshot() && lock(&HUB).listening() {
                status_soon();
            }
        }
    });
}

pub(crate) fn drop_device(device: &str) {
    lock(&HUB).drop_device(device);
}

fn publish(kind: Kind, title: String, body: String, to: Option<Target>) {
    lock(&HUB).push(kind, title, body, to, Instant::now());
}

/// 찌르기가 왔다.
static STATUS_DUE: AtomicBool = AtomicBool::new(false);
/// 세는 일꾼이 돈다 — 하나뿐이라 늦게 끝난 낡은 값이 새 값을 덮지 않는다.
static STATUS_BUSY: AtomicBool = AtomicBool::new(false);

/// 거울 스냅숏 · 서버 사건이 바뀌었다 — [`STATUS_EVERY`] 뒤에 세어, 바뀌었으면 보낸다. 세는 동안 온 찌르기는 한 번 더 센다.
pub(crate) fn status_soon() {
    STATUS_DUE.store(true, Ordering::Release);
    if STATUS_BUSY.swap(true, Ordering::AcqRel) {
        return;
    }
    tauri::async_runtime::spawn(async {
        loop {
            tokio::time::sleep(STATUS_EVERY).await;
            STATUS_DUE.store(false, Ordering::Release);
            let counts = status_now().await;
            lock(&HUB).set_status(counts);
            STATUS_BUSY.store(false, Ordering::Release);
            // 내려놓은 뒤에 온 찌르기가 새 일꾼을 띄웠으면 그쪽에 맡긴다.
            if !STATUS_DUE.load(Ordering::Acquire) || STATUS_BUSY.swap(true, Ordering::AcqRel) {
                break;
            }
        }
    });
}

/// 주 창의 거울이 있으면 그것, 없으면 세션 서버의 표. 기다리는 사이 거울이 올라왔으면 거울이 이긴다.
async fn status_now() -> Option<Counts> {
    if let Some(c) = super::mirror::counts() {
        return Some(c);
    }
    let tallied = super::tally::counts_now().await;
    super::mirror::counts().or(tallied)
}

// ── 흐르는 응답 몸 ──

/// 보내는 쪽이 떨어지면 끝난다(같은 기기의 새 연결 · 폐기 · 못 받음).
pub(crate) struct AlertStream {
    rx: mpsc::Receiver<Bytes>,
    ping: tokio::time::Interval,
}

impl AlertStream {
    /// 런타임 안에서만.
    pub(crate) fn new(rx: mpsc::Receiver<Bytes>, every: Duration) -> AlertStream {
        let mut ping = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
        ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        AlertStream { rx, ping }
    }
}

impl Body for AlertStream {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        let this = self.get_mut();
        match this.rx.poll_recv(cx) {
            Poll::Ready(Some(b)) => return Poll::Ready(Some(Ok(Frame::data(b)))),
            Poll::Ready(None) => return Poll::Ready(None),
            Poll::Pending => {}
        }
        if this.ping.poll_tick(cx).is_ready() {
            return Poll::Ready(Some(Ok(Frame::data(Bytes::from_static(PING)))));
        }
        Poll::Pending
    }
}

// ── 길 ──

/// 브라우저가 싣는 `Sec-Fetch-Site` 가 있으면 같은 출처 · 주소창만 — 네이티브 클라이언트는 이 머리가 없다.
pub(crate) fn fetch_ok(headers: &HeaderMap) -> bool {
    headers
        .get_all("sec-fetch-site")
        .iter()
        .all(|v| matches!(v.as_bytes(), b"same-origin" | b"none"))
}

/// 문지기(Host · Origin)와 GET 몸 거절은 이미 지났다. 페어링 기기면 원격 세션 없이도 연다 — 세션은 보지도 되감지도 않는다.
pub(crate) fn open_in(hub: &Mutex<Hub>, auth: &Auth, headers: &HeaderMap, query: Option<&str>, ping: Duration) -> Result<AlertStream, StatusCode> {
    if !fetch_ok(headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    let device = cookie(headers, DEVICE_COOKIE)
        .and_then(|t| auth.lock().device_for(t))
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let epoch = super::static_files::query_param(query, "epoch");
    let after = super::static_files::query_param(query, "after").and_then(|a| a.parse::<u64>().ok());
    let rx = lock(hub).subscribe(&device, epoch.as_deref(), after, Instant::now());
    Ok(AlertStream::new(rx, ping))
}

/// 새로 붙은 기기를 위해 곧 다시 센다(트레이에서는 마지막 수가 낡았을 수 있다).
pub(crate) fn open(auth: &Auth, headers: &HeaderMap, query: Option<&str>) -> Result<AlertStream, StatusCode> {
    let stream = open_in(&HUB, auth, headers, query, PING_EVERY)?;
    status_soon();
    Ok(stream)
}

/// 끝나면 연결도 닫는다 — 수명 상한을 벗어난 연결이 다음 요청을 받지 않게.
pub(crate) fn response(stream: AlertStream) -> Response<AlertStream> {
    let mut r = Response::new(stream);
    let h = r.headers_mut();
    for (name, value) in [
        (header::CONTENT_TYPE, "text/event-stream"),
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CONNECTION, "close"),
    ] {
        h.insert(name, HeaderValue::from_static(value));
    }
    r
}

// ── 규칙 · 글 ──

/// 터미널 모양 AI 타일의 `agent-signal` — 프런트 `agentSignal` 과 같은 조건(권한 = `waiting` + `permission` · 완료 = 서버가 붙인 `notify`).
pub(crate) fn signal_kind(body: &Value) -> Option<Kind> {
    let event = body.get("event").and_then(Value::as_str)?;
    if event == "session-end" {
        return None;
    }
    if event == "waiting" && body.get("detail").and_then(Value::as_str) == Some("permission") {
        return Some(Kind::Permission);
    }
    (body.get("notify").and_then(Value::as_bool) == Some(true)).then_some(Kind::Stop)
}

/// 턴 완료 · 실패는 이보다 짧으면 보내지 않는다(폰 · 메신저 모두).
pub(crate) const AGENT_STOP_MIN_MS: u64 = 60_000;

/// 알림이 가는 갈래.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Route {
    /// `[messenger] phone_app`
    Phone,
    /// 켠 채널(`discord` · `slack` · `telegram`)이 하나라도 있을 때
    Messenger,
}

/// 순수 — 그 갈래의 스위치와 그 종류의 스위치(실패는 `agent_stop` 칸). 턴 시간을 모르면 거르지 않는다.
/// 전송 조건(`when` · 자리 비움)은 [`routes`] 가 `presence` 로 본다.
pub(crate) fn wanted(route: Route, kind: Kind, prefs: &MessengerPrefs, turn_ms: Option<u64>) -> bool {
    let open = match route {
        Route::Phone => prefs.phone_app != Some(false),
        Route::Messenger => !crate::operations::notify::channels(prefs).is_empty(),
    };
    open && match kind {
        Kind::Stop | Kind::Failed => prefs.agent_stop != Some(false) && turn_ms.is_none_or(|ms| ms >= AGENT_STOP_MIN_MS),
        Kind::Permission => prefs.agent_permission != Some(false),
        Kind::Plan => prefs.operation_pending != Some(false),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Routes {
    pub phone: bool,
    pub messenger: bool,
}

/// 순수 — 이 사건을 보낼 갈래. 전송 조건은 두 갈래에 같다.
pub(crate) fn routes(kind: Kind, prefs: &MessengerPrefs, turn_ms: Option<u64>, facts: crate::presence::Facts) -> Routes {
    let now = crate::presence::send_now(prefs, facts);
    Routes {
        phone: now && wanted(Route::Phone, kind, prefs, turn_ms),
        messenger: now && wanted(Route::Messenger, kind, prefs, turn_ms),
    }
}

/// 무슨 일인지만 — 에이전트 이름은 제목에 있다. 작업안(`Plan`)은 이 글을 쓰지 않는다(`None`).
pub(crate) fn agent_body(kind: Kind) -> Option<String> {
    match kind {
        Kind::Stop => Some(tr!(ko: "작업이 끝났습니다", en: "Turn finished")),
        Kind::Permission => Some(tr!(ko: "권한을 묻고 있습니다", en: "Asking for permission")),
        Kind::Failed => Some(tr!(ko: "답변이 실패했습니다", en: "Failed to answer")),
        Kind::Plan => None,
    }
}

/// `<어디> · <타일>`(어디가 없으면 `<타일>`). 이름표가 없으면(창 없음 · 트레이) `<에이전트>[ · <폴더>]`(메신저 다리의 대체 이름과 같은 꼴).
/// 비지 않는다 — 폰 앱은 빈 제목의 알림을 버린다. 이름표 갈래는 메신저 이름표(`alert-labels.ts` 의 `namesText`)와 같은 꼴이다.
pub(crate) fn title(named: Option<&Named>, agent: Option<&str>, folder: Option<&str>) -> String {
    if let Some(n) = named {
        return match &n.place {
            Some(w) => format!("{w} · {}", n.tile),
            None => n.tile.clone(),
        };
    }
    let who = agent.map_or_else(|| tr!(ko: "AI 에이전트", en: "AI agent"), str::to_string);
    match folder {
        Some(f) => format!("{who} · {f}"),
        None => who,
    }
}

/// 홈 폴더의 끝 이름은 계정 이름이다 — 대체 이름에 넣지 않는다(폰 잠금 화면에 뜬다).
pub(crate) fn not_home<'a>(folder: Option<&'a str>, home: Option<&str>) -> Option<&'a str> {
    folder.filter(|f| !home.is_some_and(|h| h.eq_ignore_ascii_case(f)))
}

fn home_leaf() -> Option<String> {
    dirs::home_dir()?.file_name()?.to_str().map(str::to_string)
}

pub(crate) fn display(cli: &str) -> Option<&'static str> {
    crate::agent_sessions::target(cli).ok().map(|t| t.display)
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum Tile<'a> {
    /// 로컬 · SSH 타일의 스트림(프런트 `sessionStreamOf` = `historyStreamId` 또는 타일 id).
    Stream(&'a str),
    /// 채팅 타일의 `chat.chatId`.
    Chat(&'a str),
}

fn label(s: &str) -> Option<String> {
    let s: String = s.chars().filter(|c| !c.is_control()).take(LABEL_MAX).collect();
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

// ── 이름표(어디 · 타일) ──
//
// 프런트 `app/messenger-label` `tileNames` 가 짓고 그 타일을 쥔 창이 알린다. 메인 PC 창만 쓴다(원격은 `deny::HOME_ONLY` + 여기서 한 번 더).
// 값은 로그 · `Debug` 에 내지 않는다.

/// 창마다(스트림 + 채팅 합).
pub(crate) const TILE_LABELS_MAX: usize = 256;
pub(crate) const LABEL_KEY_MAX: usize = 128;

/// `Debug` 를 붙이지 않는다 — 프로젝트 · 탭 이름이 로그에 나가지 않게.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Named {
    /// 몸의 `where`(프로젝트 범위 · 탭 이름) — 없을 수 있다.
    pub place: Option<String>,
    /// 몸의 `tile` — 그 타일 자신의 이름. 비면 항목을 버린다.
    pub tile: String,
    /// 몸의 `title` — 그 타일 머리줄의 대화 제목(본문 앞).
    pub title: Option<String>,
}

#[derive(Default)]
struct WindowLabels {
    streams: HashMap<String, Named>,
    chats: HashMap<String, Named>,
}

/// 열쇠 = 창 label.
#[derive(Default)]
pub(crate) struct Labels {
    windows: HashMap<String, WindowLabels>,
}

impl Labels {
    /// 그 창의 이름표를 통째로 바꾼다. 다듬기 — 열쇠 길이 · 항목 수 상한 · 두 칸 모두 `label()`.
    pub(crate) fn set(&mut self, window: &str, body: &Value) {
        let mut room = TILE_LABELS_MAX;
        let mut take = |field: &str| -> HashMap<String, Named> {
            let mut out = HashMap::new();
            let Some(map) = body.get(field).and_then(Value::as_object) else {
                return out;
            };
            for (key, v) in map {
                if room == 0 {
                    break;
                }
                if key.is_empty() || key.len() > LABEL_KEY_MAX {
                    continue;
                }
                let text = |k: &str| v.get(k).and_then(Value::as_str).and_then(label);
                let Some(tile) = text("tile") else {
                    continue;
                };
                out.insert(key.clone(), Named { place: text("where"), tile, title: text("title") });
                room -= 1;
            }
            out
        };
        let streams = take("streams");
        let chats = take("chats");
        if streams.is_empty() && chats.is_empty() {
            self.windows.remove(window);
        } else {
            self.windows.insert(window.to_string(), WindowLabels { streams, chats });
        }
    }

    pub(crate) fn forget(&mut self, window: &str) {
        self.windows.remove(window);
    }

    /// 모든 창에서.
    pub(crate) fn find(&self, want: Tile) -> Option<&Named> {
        self.windows.values().find_map(|w| match want {
            Tile::Stream(s) => w.streams.get(s),
            Tile::Chat(c) => w.chats.get(c),
        })
    }

    #[cfg(test)]
    pub(crate) fn count(&self, window: &str) -> usize {
        self.windows.get(window).map_or(0, |w| w.streams.len() + w.chats.len())
    }
}

static LABELS: LazyLock<Mutex<Labels>> = LazyLock::new(|| Mutex::new(Labels::default()));

fn labels() -> MutexGuard<'static, Labels> {
    LABELS.lock().unwrap_or_else(|e| e.into_inner())
}

/// 창이 부서졌다(GUI `lib.rs` 의 창 파괴 처리).
pub(crate) fn forget_window(label: &str) {
    labels().forget(label);
}

/// 메인 PC 창이 자기가 쥔 탭의 타일 이름표를 알린다. 원격 창은 거절(`deny::HOME_ONLY` 와 같은 판단).
#[tauri::command]
pub async fn alert_labels_publish(window: tauri::Window, labels: Value) -> Result<(), String> {
    if super::is_remote_label(window.label()) {
        return Err("[alert-labels-home-only] only home windows publish tile labels".into());
    }
    self::labels().set(window.label(), &labels);
    Ok(())
}

/// 순수 — (제목, 본문). 앱 이름은 싣지 않는다(폰 알림 머리에 이미 뜬다). 작업안이면 `None`. 본문 앞의 대화 제목은 이름표에서만 온다.
pub(crate) fn alert_text(labels: &Labels, kind: Kind, want: Tile, cli: Option<&str>, folder: Option<&str>, home: Option<&str>) -> Option<(String, String)> {
    let event = agent_body(kind)?;
    let named = labels.find(want);
    let body = match named.and_then(|n| n.title.as_deref()) {
        Some(t) => format!("{t} · {event}"),
        None => event,
    };
    let agent = cli.and_then(display);
    Some((title(named, agent, not_home(folder, home)), body))
}

fn agent_alert(kind: Kind, want: Tile, cli: Option<&str>, folder: Option<&str>) -> Option<(String, String)> {
    let home = home_leaf();
    alert_text(&labels(), kind, want, cli, folder, home.as_deref())
}

/// 설정을 읽지 못하면 아무 데도 보내지 않는다.
async fn prefs_now() -> Option<MessengerPrefs> {
    tauri::async_runtime::spawn_blocking(crate::settings::messenger_prefs).await.ok()
}

/// 세션 서버가 잰 그 턴의 걸린 시간(`turnMs` — 터미널 모양은 `agent_state::attach`, 채팅 타일은 `chat_tile::TurnClock`).
fn turn_ms(body: &Value) -> Option<u64> {
    body.get("turnMs").and_then(Value::as_u64)
}

fn convo(agent: Option<&str>, id: Option<&str>) -> Option<crate::messenger::agent::Convo> {
    let (agent, id) = (agent?, id?);
    (!agent.is_empty() && !id.is_empty()).then(|| crate::messenger::agent::Convo { agent: agent.to_string(), id: id.to_string() })
}

/// 순수 — 터미널 모양 타일의 대화: 서버 표가 실은 `agentState`(`cli` · `agentRunId`), 없으면 신호 자신의 `cli` · `session`.
pub(crate) fn signal_conversation(body: &Value) -> Option<crate::messenger::agent::Convo> {
    let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    let state = body.get("agentState").unwrap_or(&Value::Null);
    let agent = text(state, "cli").or_else(|| text(body, "cli"));
    let id = text(state, "agentRunId").or_else(|| text(body, "session"));
    convo(agent.as_deref(), id.as_deref())
}

/// 순수 — 서버 대화 장부에서 그 스트림이 쥔 대화. 신호가 아직 대화를 밝히지 않았을 때(띄우며 적은 연결 — Codex 재개)만 본다.
pub(crate) fn ledger_conversation(rows: &[crate::agent_state::convo::ConvoLinkRow], stream: &str) -> Option<crate::messenger::agent::Convo> {
    let row = rows.iter().find(|r| r.streams.iter().any(|s| s == stream))?;
    convo(Some(&row.agent), Some(&row.id))
}

// ── 사건 입구(GUI `server/client.rs`) — 폰 알림과 메신저 알림이 여기서 갈린다 ──

pub(crate) fn on_agent_signal(body: &Value) {
    let Some(kind) = signal_kind(body) else {
        return;
    };
    let Some(stream) = body.get("stream").and_then(Value::as_str).map(str::to_string) else {
        return;
    };
    let cli = body.get("cli").and_then(Value::as_str).map(str::to_string);
    let ms = turn_ms(body);
    let mut convo = signal_conversation(body);
    tauri::async_runtime::spawn(async move {
        let Some(prefs) = prefs_now().await else {
            return;
        };
        let go = routes(kind, &prefs, ms, crate::presence::facts());
        if !go.phone && !go.messenger {
            return;
        }
        let Some((title, text)) = agent_alert(kind, Tile::Stream(&stream), cli.as_deref(), None) else {
            return;
        };
        if go.phone {
            publish(kind, title.clone(), text, Some(Target::Stream(stream.clone())));
        }
        if go.messenger {
            if convo.is_none() && prefs.include_conversation != Some(false) {
                convo = ledger_conversation(&crate::server::proxy::conversation_links_now().await, &stream);
            }
            crate::messenger::agent::send(&prefs, kind, stream, title, ms, convo).await;
        }
    });
}

/// 세션 서버의 `chat-tile-note`(판정은 서버가 끝냈다). 메신저 몫의 스트림은 채팅 id 다.
pub(crate) fn on_chat_note(body: &Value) {
    let Some(kind) = body.get("kind").and_then(Value::as_str).and_then(Kind::of_chat) else {
        return;
    };
    let Some(chat) = body.get("chat").and_then(Value::as_str).map(str::to_string) else {
        return;
    };
    if let Some(request) = body.get("requestId").and_then(Value::as_str) {
        if !lock(&HUB).first(&format!("chat\u{1f}{chat}\u{1f}{request}")) {
            return;
        }
    }
    let cli = body.get("cli").and_then(Value::as_str).map(str::to_string);
    let folder = body.get("folder").and_then(Value::as_str).and_then(label);
    let ms = turn_ms(body);
    let convo = convo(cli.as_deref(), body.get("conv").and_then(Value::as_str));
    tauri::async_runtime::spawn(async move {
        let Some(prefs) = prefs_now().await else {
            return;
        };
        let go = routes(kind, &prefs, ms, crate::presence::facts());
        if !go.phone && !go.messenger {
            return;
        }
        let Some((title, text)) = agent_alert(kind, Tile::Chat(&chat), cli.as_deref(), folder.as_deref()) else {
            return;
        };
        if go.phone {
            publish(kind, title.clone(), text, Some(Target::Chat(chat.clone())));
        }
        if go.messenger {
            crate::messenger::agent::send(&prefs, kind, chat, title, ms, convo).await;
        }
    });
}

/// `operation-state` 의 `awaitingApproval` — 자동 승인 훑기를 기다린 뒤 아직 대기면, 처음 본 작업안만.
pub(crate) fn on_operation_state(body: &Value) {
    let awaiting = body
        .get("state")
        .and_then(|s| serde_json::from_value::<crate::operations::OperationState>(s.clone()).ok())
        == Some(crate::operations::OperationState::AwaitingApproval);
    let Some(id) = body.get("operationId").and_then(Value::as_str).filter(|_| awaiting).map(str::to_string) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(crate::operations::notify::PENDING_GRACE).await;
        let Some(prefs) = prefs_now().await else {
            return;
        };
        if !routes(Kind::Plan, &prefs, None, crate::presence::facts()).phone {
            return;
        }
        let Some(op) = crate::server::ai_proxy::pending_operation(&id).await else {
            return;
        };
        if !lock(&HUB).first(&format!("op\u{1f}{id}")) {
            return;
        }
        let (title, body) = crate::operations::notify::pending_alert(&op);
        publish(Kind::Plan, title, body, None);
    });
}
