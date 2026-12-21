//! **브라우저 타일 엔진** — 사람이 보는 웹 페이지를 앱 창 안에 띄운다. 페이지는 Tauri 웹뷰가 아니라 wry 로 **직접** 지은
//! WebView2(`build_as_child`)이고, 이 모듈이 표 · 수명 · 자리 · 앞뒤 · 포커스를 쥔다. 이 PC 의 AI 타일만 웹 페이지와 사람이 연 로컬 html 을 읽고 조작한다.
//! 포워드는 읽기에 Read, 조작에 Ask 이상이 필요하다. 계획 = docs/log/2026-12-05-browser-tile-plan.md · 보안 제약 =
//! docs/invariants.md 전문 15.
//!
//! 불변(페이지에는 Tauri IPC 가 없다):
//! - 페이지에 IPC 처리기 · 커스텀 프로토콜 · 초기화 스크립트를 **걸지 않는다**. 웹 메시지는 끈다(`IsWebMessageEnabled(false)` — 설정은 **다음
//!   탐색부터** 먹으므로 빈 채로 짓고 끈 뒤에 탐색한다). wry 가 스스로 심는 `window.ipc` 한 줄은 웹 메시지가 꺼져 갈 곳이 없다.
//! - 페이지 프로필은 앱 웹뷰와 따로다(`instance::web_profile_dir` — 개발 · 릴리스도 갈린다). 로그인(쿠키)은 남는다.
//! - **SmartScreen(피싱 · 악성 코드 차단)은 페이지에서 켠 채다** — wry 기본 브라우저 인자는 그것을 끄므로 `win.rs` 가 인자를 직접 준다
//!   (`PAGE_BROWSER_ARGS`) · 평판 검사 설정도 켬으로 둔다.
//! - 갈 수 있는 주소는 `url.rs` 의 문 하나(http · https · about:blank · 사람이 연 로컬 html 은 로컬 html 을 연 타일 안에서만) — 막으면 사건 `blocked`.
//!   사이트 권한 요청은 모두 거절 · 다운로드는
//!   WebView2 기본(받기 폴더) · 실패한 이동은 Chromium 오류 페이지 그대로(사용자 결정) · 개발자 도구는 페이지 · 팝업에만.
//! - **새 창은 사람이 연 것만**(`IsUserInitiated` + 그 순간의 실제 입력 — `popup::human`) — 기능 칸이 없으면 사건 `newWindow`(프런트가 그
//!   타일의 새 페이지 탭으로), 있으면 작은 OS 창(`popup.rs`).
//!   팝업도 페이지와 같다: 같은 프로필 · IPC 처리기 · 커스텀 프로토콜 · 초기화 스크립트 없음 · 웹 메시지 끔 · 같은 주소 문 · 권한 거절.
//!   WebView2 기본 팝업(`NewWindowResponse::Allow`)은 쓰지 않는다 — 그 창에는 이 규칙이 걸리지 않는다.
//! - `web_tile_*` 명령은 부른 창이 연 페이지에만 닿는다. 원격 창은 `remote/deny.rs`와 여기서 모두 거절한다.
//!   메인 PC가 허용한 원격 사람의 화면 공유와 조작은 `remote/browser_view.rs`에서만 받는다.
//! - 페이지 사진(`web_tile_snap` · `snap.rs`)은 부른 창의 프런트 메모리로만 간다 — 자리가 움직이는 동안(탭 슬라이드 · 배치 애니메이션)
//!   페이지 대신 그리는 데만 쓰고 디스크 · AI · MCP · 원격 창으로 보내지 않는다.
//!   찍기는 UI 스레드를 거치지 않는다 — 호스트는 `Send` 표(`win.rs` `HOSTS`)에서 읽는다(아래 함정).
//! - 페이지 아이콘(사건 `favicon` · `hook.rs`)은 WebView2 가 PNG 로 다시 쓴 그림만 부른 창의 프런트로 간다 — 그 창의 타일 아이콘으로
//!   보이고 북마크에 담는 데만 쓰며 AI · MCP · 원격 창으로 보내지 않는다. 앱이 사이트에 따로 요청하지 않는다.
//!
//! 함정(어기면 조용히 깨진다):
//! - `wry::WebView` 는 `!Send` — UI 스레드 thread_local(`win.rs` · `popup.rs`)에만 살고 `run_on_main_thread` 로만 만진다.
//! - **창 직속 자식 WebView 를 부모 창이 살아 있는 동안 drop 하지 않는다** — wry 0.55 의 drop 은 자식이어도 **부모 창**의 wry 서브클래스를
//!   떼어 앱 페이지의 포커스 · 크기 따라가기가 깨진다. 그래서 페이지마다 우리 **호스트 HWND** 아래에 짓는다(아래 "닫기").
//! - 창 이동 알림(`NotifyParentWindowPositionChanged`)은 wry 가 창 직속 웹뷰에만 준다 — 페이지 몫은 우리 창 서브클래스(WM_MOVE)가 한다.
//! - 앞으로 = `TAURI_DRAG_RESIZE_BORDERS` **바로 아래**(맨 위면 위쪽 크기 조절 띠가 죽는다) · 뒤로 = HWND_BOTTOM.
//! - 가라앉힘(`web_tile_sink`) = 페이지 하나만 뒤로(숨기기 · 닫기 전에). 다시 보일 때까지 `web_tile_z(front)` 가 올리지 않고, 다른 페이지가
//!   뒤로 갈 때는 그 밑에 다시 깐다(`z_steps`) — 위에 있으면 다른 페이지의 구멍으로 비친다.
//! - 오래 숨은 페이지는 재운다(`web_tile_suspend` — WebView2 `TrySuspend`). 보이면 저절로 깨고, 숨은 채 페이지를 움직이는 이동 · 기록은
//!   먼저 깨운다(`win.rs` `wake`) · 바탕색 읽기는 재운 페이지를 깨우지 않고 거절한다.
//! - 창이 다시 활성화되면 wry 서브클래스가 앱 페이지로 포커스를 옮긴다 — 페이지가 쥐고 있었으면 80ms 뒤 돌려준다(WM_ACTIVATE).
//! - 페이지가 키보드를 쥐면 앱 단축키는 `AcceleratorKeyPressed` 에서 가로채 사건 `key` 로 넘긴다 — 창마다 프런트가 보낸 조합만(`keys.rs`).
//! - **찍기(`web_tile_snap`)에 `on_ui` 를 넣지 않는다** — 조작이 시작될 때 UI 스레드가 수십 ms 막혀 앞뒤 `on_ui` 가 찍기를 문(120ms)
//!   밖으로 밀었다(12-06 실측). 호스트 표(`HOSTS`)는 `PAGES` 와 함께 넣고 빼고, 그 표를 쥔 채 찍지 않는다.
//! - **열기(`web_tile_open`)는 첫 프레임을 기다린 뒤 돌아온다**(`win.rs` `first_frame` — 호스트 아래 Chromium 표면 창을 본다). 빼면 콜드
//!   프로필의 첫 열기에 프런트가 연 구멍으로 바탕 화면이 비친다(`open()` 이 돌아올 때 아직 칠하지 않았다 — 12-08 실측).
//! - 페이지 짓기(`build_as_child`)는 메시지를 펌프한다 — 그사이 다른 명령 · 창 파괴 · F5 가 끼어들 수 있어 지은 뒤 다시 확인한다.
//!   표(`RefCell`)를 빌린 채로 wry 를 부르지 않는다.
//!
//! 닫기 — 호스트 HWND 를 골랐다(놀이터의 Close + DestroyWindow + `mem::forget` 대신):
//! - wry 가 drop 에서 떼는 "부모 서브클래스" 가 우리 호스트 쪽이라 해가 없다 → **그냥 drop 한다**. 컨트롤러 · 환경 COM 참조와 처리기 클로저가
//!   새지 않아, 마지막 페이지가 닫히면 페이지 프로필의 WebView2 프로세스도 내려갈 수 있다(forget 은 닫을 때마다 그것들을 남긴다).
//! - 자리 · 앞뒤 · 모서리(region) · 보이기는 호스트 한 장에 건다. 값은 창 클래스 하나와 크기 바꿀 때 SetWindowPos 한 번 더.
//!
//! 좌표: 명령의 사각형은 **창 클라이언트 영역의 논리 px**(DIP)다 — 프런트는 CSS px × UI 배율(웹뷰 확대)을 보낸다. 물리 px 는 여기서 창 DPI 로 바꾼다.
//!
//! 사건: 이름 하나([`EVENT`]) · 몸에 창 라벨(`window`) — `emit_to` 는 다른 창의 `Any` 리스너에도 가므로 받는 쪽이 거른다.
//!
//! OS 분기는 `imp` 하나 — Windows = `win.rs` · `hook.rs` · `popup.rs` · `snap.rs`, 나머지는 거절 스텁.

pub(crate) mod bookmark_list;
pub(crate) mod tab_list;
mod keys;
mod table;
mod url;

/// 원격 중계(`remote/relay_files.rs`)도 이 판정으로 표를 낸다 — 규칙을 두 벌로 짓지 않는다.
pub(crate) use url::local_page;

pub(crate) fn browser_url(raw: &str) -> Option<String> {
    let url = url::navigable(raw)?;
    let parsed = tauri::Url::parse(&url).ok()?;
    let host = parsed.host_str()?.trim_end_matches('.');
    (url::allowed(&url) && !url::APP_HOSTS.contains(&host)).then_some(url)
}

#[cfg(windows)]
mod cursor;
#[cfg(windows)]
mod hook;
#[cfg(windows)]
mod popup;
#[cfg(windows)]
mod snap;
#[cfg(windows)]
mod win;
#[cfg(windows)]
pub(crate) use win::inspect::{browser_request, turn::browser_finished};
#[cfg(windows)]
pub(crate) use win::inspect::cast::{remote_bookmarks, remote_drop, remote_open, remote_page, remote_pages, remote_wake};
#[cfg(not(windows))]
pub(crate) fn browser_request(_: &tauri::AppHandle, _: &serde_json::Value) {}
#[cfg(not(windows))]
pub(crate) fn browser_finished(_: &tauri::AppHandle, _: &str, _: &serde_json::Value) {}
#[cfg(any(windows, test))]
mod page_text;
#[cfg(windows)]
use win as imp;

use std::path::Path;
use std::sync::OnceLock;
use std::thread::ThreadId;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Webview};

use crate::i18n::tr;

/// 페이지 사건 하나의 이름 — 몸은 [`Notice`].
pub(crate) const EVENT: &str = "web-tile";

/// UI 스레드 일의 대답을 기다리는 한도 — 페이지 짓기(환경 · 컨트롤러 생성)가 가장 길다.
const UI_TIMEOUT: Duration = Duration::from_secs(15);
/// 페이지 바탕색 읽기(스크립트 한 줄)의 한도 — 바쁜 페이지가 막을 수 있다. 재우기(`web_tile_suspend`)의 답도 이 한도로 기다린다.
const EVAL_TIMEOUT: Duration = Duration::from_secs(3);
/// 사이트 데이터 지우기(WebView2 `ClearBrowsingDataAll`)의 한도 — 캐시가 크면 오래 걸린다.
const CLEAR_TIMEOUT: Duration = Duration::from_secs(60);

static APP: OnceLock<AppHandle> = OnceLock::new();
static UI_THREAD: OnceLock<ThreadId> = OnceLock::new();

/// `lib::run` 첫머리(이벤트 고리를 돌릴 스레드)에서 한 번 — 창 사건(`on_page_load`)은 `setup` 보다 먼저 올 수 있다.
pub(crate) fn mark_ui_thread() {
    let _ = UI_THREAD.set(std::thread::current().id());
}

/// `setup` 에서 한 번 — 창 서브클래스의 늦은 포커스 되돌림이 쓸 손잡이.
pub(crate) fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

pub(crate) fn app() -> Option<&'static AppHandle> {
    APP.get()
}

/// 표는 UI 스레드의 thread_local 이다 — 다른 스레드에서 읽으면 **빈 표**를 본다(조용한 실패).
pub(crate) fn on_ui_thread() -> bool {
    UI_THREAD.get().is_some_and(|t| *t == std::thread::current().id())
}

// ---------------------------------------------------------------------------
// 모양
// ---------------------------------------------------------------------------

/// 창 클라이언트 영역의 논리 px(DIP) — 프런트의 CSS px × UI 배율.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// 좌표 · 크기 한도(논리 px) — 어느 모니터 배치에서도 넘지 않는 값.
const COORD_MAX: f64 = 100_000.0;
const ZOOM_MIN: f64 = 0.25;
const ZOOM_MAX: f64 = 5.0;

pub(crate) fn checked_zoom(factor: f64) -> Result<f64, String> {
    if factor.is_finite() && (ZOOM_MIN..=ZOOM_MAX).contains(&factor) {
        Ok(factor)
    } else {
        Err(tr!(ko: "확대 배율이 올바르지 않습니다", en: "Invalid zoom factor"))
    }
}

impl Rect {
    fn checked(self) -> Result<Self, String> {
        let ok = [self.x, self.y, self.w, self.h].iter().all(|v| v.is_finite() && v.abs() <= COORD_MAX)
            && self.w >= 0.0
            && self.h >= 0.0;
        if ok {
            Ok(self)
        } else {
            Err(tr!(ko: "브라우저 타일의 자리가 올바르지 않습니다", en: "Invalid browser tile bounds"))
        }
    }
}

/// 물리 px 사각형(창 클라이언트 기준).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Phys {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// 논리 → 물리. 가장자리를 따로 반올림해 이웃한 타일과 1px 틈 · 겹침이 생기지 않게 한다. 크기는 1 이상.
pub(crate) fn to_physical(r: Rect, scale: f64) -> Phys {
    let p = |v: f64| (v * scale).round() as i32;
    let (l, t, rr, b) = (p(r.x), p(r.y), p(r.x + r.w), p(r.y + r.h));
    Phys { x: l, y: t, w: (rr - l).max(1), h: (b - t).max(1) }
}

/// 앞뒤 명령이 옮길 페이지(목록 순번)와 방향 — 가라앉은 페이지는 앞으로 올리지 않는다. 뒤로 갈 때는 가라앉은 페이지를 마지막에 건다
/// (HWND_BOTTOM 은 나중에 건 것이 맨 밑이다).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn z_steps(front: bool, sunk: &[bool]) -> Vec<(usize, bool)> {
    let live = sunk.iter().enumerate().filter(|(_, s)| !**s).map(|(i, _)| (i, front));
    let under = sunk.iter().enumerate().filter(|(_, s)| **s).map(|(i, _)| (i, false));
    if front {
        live.collect()
    } else {
        live.chain(under).collect()
    }
}

/// 모서리 반지름(논리 px) → 물리 px. 0 이하 · 이상한 값은 0(모서리 없음).
pub(crate) fn radius_px(radius: f64, scale: f64) -> i32 {
    if radius.is_finite() && radius > 0.0 {
        (radius.min(COORD_MAX) * scale).round() as i32
    } else {
        0
    }
}

/// 페이지의 `prefers-color-scheme` — 프런트가 설정 `[web] page_theme` 과 앱 테마로 정한다. `System` = OS 설정을 따른다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HistoryAction {
    Back,
    Forward,
    Reload,
    Stop,
}

/// [`EVENT`] 의 몸 — `{ window, id, kind, … }`.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Notice<'a> {
    pub window: &'a str,
    pub id: &'a str,
    #[serde(flatten)]
    pub what: What,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum What {
    Control { state: &'static str },
    /// 보이는 AI 커서의 누름 효과와 동기화한다. 좌표와 입력 내용은 싣지 않는다.
    AiHit,
    /// 주소가 바뀌었다(같은 문서 안의 `pushState` 포함).
    Url { url: String },
    Title { title: String },
    History { back: bool, forward: bool },
    /// 허용된 이동이 시작됐다.
    LoadStart { url: String },
    /// 이동이 끝났다(성공 · 실패 · 204 · 다운로드로 바뀐 이동 · 중지) — 바로 앞에 그때 페이지 주소의 `url` 이 온다(밀려난 앞 이동은 빼고 ·
    /// `hook.rs`). 실패면 `errorStatus` = WebView2 `COREWEBVIEW2_WEB_ERROR_STATUS`(막은 이동도 실패로 온다) — 화면은 Chromium 오류 페이지다.
    LoadEnd {
        success: bool,
        #[serde(rename = "errorStatus")]
        error_status: i32,
    },
    Focus { focused: bool },
    /// 사람이 연 `target=_blank` · 기능 칸 없는 `window.open` — 프런트가 그 타일의 새 페이지 탭으로 연다(페이지는 opener 를 잃는다).
    NewWindow { url: String },
    /// `browserExited` · `rendererExited` · `rendererUnresponsive` — 다시 읽지 않는다(프런트가 정한다).
    Crashed { reason: &'static str },
    /// 문(`url.rs`)이 막은 이동.
    Blocked { url: String },
    /// 페이지가 키보드를 쥔 동안 눌린 앱 단축키(`keys.rs` 의 조합) — 페이지에는 가지 않았다.
    Key { combo: String },
    /// 페이지 아이콘이 바뀌었다 — `url` = 그때의 페이지 주소 · `png` = WebView2 가 PNG 로 다시 쓴 그림(base64). 아이콘이 없거나 한도를
    /// 넘으면 빈 글자다(`hook.rs`).
    Favicon { url: String, png: String },
    /// 페이지의 소리 재생 · 음소거 상태(둘 중 하나가 바뀔 때마다).
    Audio { playing: bool, muted: bool },
    /// 페이지 확대/축소 배율(Ctrl+± · Ctrl+휠 · 명령 뒤).
    Zoom { factor: f64 },
}

/// 한 페이지의 사건을 그 주인 창으로 — 페이지 처리기들이 하나씩 쥔다.
#[derive(Clone)]
pub(crate) struct Sink {
    app: AppHandle,
    window: String,
    id: String,
}

impl Sink {
    pub(crate) fn new(app: &AppHandle, window: &str, id: &str) -> Self {
        Self { app: app.clone(), window: window.to_string(), id: id.to_string() }
    }

    pub(crate) fn send(&self, what: What) {
        let notice = Notice { window: &self.window, id: &self.id, what };
        let _ = self.app.emit_to(self.window.as_str(), EVENT, notice);
    }

    /// 페이지가 가져간 키보드를 앱 페이지로 돌린다. 포커스 사건 안에서 부르므로 사건이 끝난 뒤로 미룬다.
    pub(crate) fn return_focus(&self) {
        let sink = self.clone();
        tauri::async_runtime::spawn(async move {
            if let Some(webview) = sink.app.get_webview_window(&sink.window) {
                imp::return_focus(webview.as_ref(), sink.window, sink.id);
            }
        });
    }
}

// ---------------------------------------------------------------------------
// 문구
// ---------------------------------------------------------------------------

pub(crate) fn miss_message(miss: table::Miss) -> String {
    match miss {
        table::Miss::NotFound => tr!(ko: "브라우저 페이지가 없습니다", en: "No such browser page"),
        table::Miss::NotOwner => tr!(ko: "다른 창의 브라우저 페이지입니다", en: "That browser page belongs to another window"),
        table::Miss::Exists => crate::errors::with_reason(
            crate::errors::EXISTS,
            tr!(ko: "같은 id 의 브라우저 페이지가 이미 있습니다", en: "A browser page with this id already exists"),
        ),
    }
}

pub(crate) fn busy_message() -> String {
    tr!(ko: "브라우저 타일이 바쁩니다 — 다시 시도하세요", en: "The browser tile is busy — try again")
}

pub(crate) fn window_gone_message() -> String {
    tr!(ko: "창이 닫히거나 다시 읽혀 브라우저 페이지를 열지 않았습니다", en: "The window closed or reloaded, so the browser page was not opened")
}

fn blocked_message() -> String {
    tr!(
        ko: "브라우저 타일에서 열 수 없는 주소입니다(http · https · 이 PC 의 html 파일만)",
        en: "This address cannot be opened in a browser tile (http, https and HTML files on this PC only)"
    )
}

// ---------------------------------------------------------------------------
// 명령 공용
// ---------------------------------------------------------------------------

/// 부른 창의 라벨 — 페이지의 주인. 원격 창 · 창의 제 웹뷰가 아닌 것은 거절한다.
fn owner_of(webview: &Webview) -> Result<String, String> {
    let window = webview.window();
    let label = window.label();
    if crate::remote::is_remote_label(label) {
        return Err(crate::remote::deny::unsupported_message("web_tile_open"));
    }
    // 이 앱의 창은 웹뷰가 하나(라벨이 같다)다. 페이지는 Tauri 웹뷰가 아니라 명령을 부를 수 없다.
    if webview.label() != label {
        return Err(tr!(ko: "창의 웹뷰만 브라우저 타일을 다룹니다", en: "Only a window's own webview can control browser tiles"));
    }
    Ok(label.to_string())
}

fn checked_id(id: &str) -> Result<(), String> {
    if table::valid_id(id) {
        Ok(())
    } else {
        Err(tr!(ko: "브라우저 페이지 id 가 올바르지 않습니다", en: "Invalid browser page id"))
    }
}

fn checked_bg(bg: &str) -> Result<[u8; 3], String> {
    url::parse_bg(bg).ok_or_else(|| tr!(ko: "바탕색이 올바르지 않습니다", en: "Invalid background colour"))
}

/// UI 스레드에서 `f` 를 돌리고 답을 기다린다 — **UI 스레드에서 부르지 않는다**(명령은 tokio 일꾼에서 돈다).
async fn on_ui<R: Send + 'static>(app: &AppHandle, f: impl FnOnce() -> R + Send + 'static) -> Result<R, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|e| e.to_string())?;
    match tokio::time::timeout(UI_TIMEOUT, rx).await {
        Ok(Ok(v)) => Ok(v),
        _ => Err(tr!(ko: "브라우저 타일이 응답하지 않습니다", en: "The browser tile did not respond")),
    }
}

/// 페이지가 포커스를 쥐고 있다가 뒤로 가거나 숨거나 닫히면 키보드를 앱 페이지로 돌린다.
fn focus_app_if(had_focus: bool, webview: &Webview) {
    if had_focus {
        let _ = imp::focus_app(webview);
    }
}

// ---------------------------------------------------------------------------
// 명령 — 전부 async · 부른 창의 페이지에만
// ---------------------------------------------------------------------------

/// 페이지를 연다 — 빈 채로 짓고 웹 메시지를 끈 뒤 `url` 로 간다. 자리는 `rect` 이되 **뒤(HWND_BOTTOM)** 로 둔다 — 앱 페이지의 구멍이
/// 열린 뒤 프런트가 `web_tile_z(front)` 로 올린다(칠하기 전 컨테이너가 바탕 화면을 비추지 않게). 모서리는 `web_tile_bounds` 가 건다.
/// 새 페이지의 첫 프레임이 섰다고 볼 수 있을 때까지 기다린 뒤 돌아온다(`win.rs` `first_frame` — 머리말 함정).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn web_tile_open(
    app: AppHandle,
    webview: Webview,
    id: String,
    tile: Option<String>,
    url: String,
    rect: Rect,
    theme: Theme,
    bg: String,
) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let url = url::navigable(&url).ok_or_else(blocked_message)?;
    let rect = rect.checked()?;
    let bg = checked_bg(&bg)?;
    let top = imp::top_of(&webview)?;
    let a = app.clone();
    let (o, i) = (owner.clone(), id.clone());
    on_ui(&app, move || imp::open(&a, imp::Open { owner: o, id: i, tile, url, rect, theme, bg, top })).await??;
    imp::first_frame(&owner, &id).await;
    Ok(())
}

/// 주인 창의 사람이 AI 작업을 잠시 맡거나 원래 호출자에게 돌려준다.
#[tauri::command]
pub async fn web_tile_control(app: AppHandle, webview: Webview, id: String, take: bool) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    on_ui(&app, move || imp::local_control(&owner, &id, take)).await?
}

/// 자리 + 아래 두 모서리 반지름(논리 px — 0 이면 모서리 없음). 페이지 칸은 타일 머리줄 아래라 위 모서리는 늘 각이다.
#[tauri::command]
pub async fn web_tile_bounds(app: AppHandle, webview: Webview, id: String, rect: Rect, radius: f64) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let rect = rect.checked()?;
    on_ui(&app, move || imp::bounds(&owner, &id, rect, radius)).await?
}

/// 부른 창의 페이지 **전부**를 앞(true) · 뒤(false)로. 뒤로 갈 때 페이지가 키보드를 쥐고 있었으면 앱 페이지로 돌린다.
/// 돌려주는 값 = 그때 페이지가 포커스를 쥐고 있었는가(프런트가 앞으로 돌아올 때 되돌릴지 정한다).
#[tauri::command]
pub async fn web_tile_z(app: AppHandle, webview: Webview, front: bool) -> Result<bool, String> {
    let owner = owner_of(&webview)?;
    let had = on_ui(&app, move || imp::z(&owner, front)).await??;
    focus_app_if(had && !front, &webview);
    Ok(had)
}

/// 보이기 · 숨기기. 다시 보일 때는 **뒤로** 온다(칠한 뒤 프런트가 앞으로 올린다). 숨길 때 페이지가 포커스를 쥐고 있었으면 앱으로 돌리고 `true`.
#[tauri::command]
pub async fn web_tile_visible(app: AppHandle, webview: Webview, id: String, visible: bool) -> Result<bool, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let had = on_ui(&app, move || imp::visible(&owner, &id, visible)).await??;
    focus_app_if(had, &webview);
    Ok(had)
}

/// 페이지 하나를 앱 페이지 **뒤로** 가라앉힌다 — 숨기기 · 닫기 전에(`web_tile_z` 는 창의 페이지 전부를 옮겨 하나만 못 보낸다).
/// 다시 `web_tile_visible(true)` 할 때까지 앞으로 올라오지 않는다. 페이지가 포커스를 쥐고 있었으면 앱 페이지로 돌린다.
#[tauri::command]
pub async fn web_tile_sink(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let had = on_ui(&app, move || imp::sink(&owner, &id)).await??;
    focus_app_if(had, &webview);
    Ok(())
}

/// 보이는 페이지의 사진(JPEG 바이트) — 자리가 움직이는 동안(탭 슬라이드 · 배치 애니메이션) 프런트가 페이지 대신 그린다. 실패하면 프런트는
/// 페이지 바탕색으로 채운다.
/// 경고: UI 스레드를 거치지 않는다 — 호스트 찾기 · 크기 · 찍기 · 다시 맞춰 보기가 모두 blocking 일꾼에서다(머리말 함정).
#[tauri::command]
pub async fn web_tile_snap(webview: Webview, id: String) -> Result<tauri::ipc::Response, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let jpeg = tokio::task::spawn_blocking(move || imp::snap(&owner, &id)).await.map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(jpeg))
}

/// 이동 — 돌려주는 값은 정리한 주소.
#[tauri::command]
pub async fn web_tile_navigate(app: AppHandle, webview: Webview, id: String, url: String) -> Result<String, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let url = url::navigable(&url).ok_or_else(blocked_message)?;
    let to = url.clone();
    on_ui(&app, move || imp::navigate(&owner, &id, &to)).await??;
    Ok(url)
}

/// 뒤로 · 앞으로 · 새로 고침 · 멈춤.
#[tauri::command]
pub async fn web_tile_history(app: AppHandle, webview: Webview, id: String, action: HistoryAction) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    on_ui(&app, move || imp::history(&owner, &id, action)).await?
}

/// 페이지 자신의 바탕색(html → body → color-scheme 캔버스) — 크기 조절 틈을 칠할 색. 페이지가 계산한 값이라 `rgb()` · `rgba()` 숫자만 받아
/// 다시 쓴 글자를 돌려준다(`url::page_colour`).
#[tauri::command]
pub async fn web_tile_bg(app: AppHandle, webview: Webview, id: String) -> Result<String, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    on_ui(&app, move || imp::read_bg(&owner, &id, tx)).await??;
    let raw = match tokio::time::timeout(EVAL_TIMEOUT, rx).await {
        Ok(Ok(raw)) => raw,
        _ => return Err(tr!(ko: "페이지가 바탕색에 답하지 않습니다", en: "The page did not report its background colour")),
    };
    // ExecuteScript 의 답은 JSON 이다 — 긴 답은 풀기 전에 버린다.
    let colour = (raw.len() <= 256)
        .then(|| serde_json::from_str::<String>(&raw).ok())
        .flatten()
        .and_then(|s| url::page_colour(&s));
    colour.ok_or_else(|| tr!(ko: "페이지 바탕색을 읽지 못했습니다", en: "Could not read the page background colour"))
}

/// 부른 창의 페이지들에 테마와 앱 바탕색. 바탕색은 **첫 문서가 뜨기 전**의 페이지에만 칠한다 — 뜬 뒤에는 흰색이다(`win.rs` 의
/// `whiten_on_commit`). 테마(`prefers-color-scheme`)는 **페이지 프로필 전체**에 걸린다 — 마지막에 부른 창의 값이 모든 페이지에 간다.
#[tauri::command]
pub async fn web_tile_theme(app: AppHandle, webview: Webview, theme: Theme, bg: String) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    let bg = checked_bg(&bg)?;
    on_ui(&app, move || imp::theme(&owner, theme, bg)).await?
}

/// 키보드 포커스를 페이지로.
#[tauri::command]
pub async fn web_tile_focus(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    on_ui(&app, move || imp::focus(&owner, &id)).await?
}

/// 키보드 포커스를 부른 창의 앱 페이지로.
#[tauri::command]
pub async fn web_tile_focus_app(webview: Webview) -> Result<(), String> {
    owner_of(&webview)?;
    imp::focus_app(&webview)
}

/// 페이지가 키보드를 쥔 동안 앱이 받을 조합(`src/lib/keybindings.ts` 꼴) — 부른 창의 페이지 전부에 걸린다. 부를 때마다 통째로 바꾼다.
#[tauri::command]
pub async fn web_tile_keys(webview: Webview, combos: Vec<String>) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    let set = keys::checked(combos)
        .map_err(|()| tr!(ko: "브라우저 타일 단축키가 너무 많습니다", en: "Too many browser tile shortcuts"))?;
    keys::set_window(&owner, set);
    Ok(())
}

/// 페이지의 개발자 도구(따로 뜨는 창). 앱 페이지의 개발자 도구와 상관없다.
#[tauri::command]
pub async fn web_tile_devtools(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    on_ui(&app, move || imp::devtools(&owner, &id)).await?
}

/// 주 창 타일의 페이지 탭 목록을 알린다 — 원격 공유 목록이 이 순서를 따르고 페이지 없는 탭은 이름만 싣는다(`tab_list.rs`).
/// 다른 창 몫은 받지 않는다(원격 목록이 주 창 페이지만 싣는 것과 같다).
#[tauri::command]
pub async fn web_tile_tabs(webview: Webview, tile: String, tabs: Vec<tab_list::Tab>) -> Result<(), String> {
    if owner_of(&webview)? != "main" {
        return Ok(());
    }
    tab_list::set(&tile, tabs).map_err(|()| tr!(ko: "브라우저 탭 목록이 올바르지 않습니다", en: "Invalid browser tab list"))
}

/// 주 창의 북마크를 알린다 — 화면 공유를 켠 원격 기기의 빈 탭이 같은 목록을 읽기만 한다(`bookmark_list.rs`).
#[tauri::command]
pub async fn web_tile_bookmarks(webview: Webview, marks: Vec<bookmark_list::Mark>) -> Result<(), String> {
    if owner_of(&webview)? != "main" {
        return Ok(());
    }
    bookmark_list::set(marks).map_err(|()| tr!(ko: "북마크 목록이 올바르지 않습니다", en: "Invalid bookmark list"))
}

/// 페이지의 소리를 끄거나 켠다 — WebView2 자체 음소거 상태(`SetIsMuted`).
#[tauri::command]
pub async fn web_tile_mute(app: AppHandle, webview: Webview, id: String, muted: bool) -> Result<bool, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    on_ui(&app, move || imp::set_muted(&owner, &id, muted)).await?
}

/// 오래 숨은 페이지를 재운다(WebView2 `TrySuspend` — 스크립트 타이머 · 애니메이션이 멈춘다). 돌려주는 값 = 재웠는가. 보이는 페이지 ·
/// 소리를 내는 페이지 · 개발자 도구를 연 적 있는 페이지는 재우지 않는다(`false`). 다시 보이면 깬다(`web_tile_visible`).
#[tauri::command]
pub async fn web_tile_suspend(app: AppHandle, webview: Webview, id: String) -> Result<bool, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let (tx, rx) = tokio::sync::oneshot::channel::<bool>();
    if !on_ui(&app, move || imp::suspend(&owner, &id, tx)).await?? {
        return Ok(false);
    }
    Ok(matches!(tokio::time::timeout(EVAL_TIMEOUT, rx).await, Ok(Ok(true))))
}

/// 페이지의 확대/축소 배율을 바꾼다(`0.25..=5.0`).
#[tauri::command]
pub async fn web_tile_zoom(app: AppHandle, webview: Webview, id: String, factor: f64) -> Result<f64, String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let factor = checked_zoom(factor)?;
    on_ui(&app, move || imp::set_zoom(&owner, &id, factor)).await?
}

#[tauri::command]
pub async fn web_tile_close(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    checked_id(&id)?;
    let had = on_ui(&app, move || imp::close(&owner, &id)).await??;
    focus_app_if(had, &webview);
    Ok(())
}

/// 페이지 프로필의 사이트 데이터(쿠키 · 저장소 · 캐시)를 지운다 — 앱 자신의 저장소는 건드리지 않는다. 열린 페이지가 있으면 WebView2 에
/// 맡기고, 없으면 프로필 폴더(`instance::web_profile_dir`)를 지운다.
#[tauri::command]
pub async fn web_tile_clear_data(app: AppHandle, webview: Webview) -> Result<(), String> {
    owner_of(&webview)?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    if on_ui(&app, move || imp::clear_data(tx)).await?? {
        return match tokio::time::timeout(CLEAR_TIMEOUT, rx).await {
            Ok(Ok(done)) => done.map_err(clear_failed),
            _ => Err(clear_failed(tr!(ko: "응답 없음", en: "no response"))),
        };
    }
    let dir = crate::instance::web_profile_dir(&app)
        .ok_or_else(|| tr!(ko: "브라우저 프로필 폴더를 정하지 못했습니다", en: "Could not resolve the browser profile folder"))?;
    tokio::task::spawn_blocking(move || clear_profile_dir(&dir)).await.map_err(|e| e.to_string())?
}

fn clear_failed(e: String) -> String {
    tr!(ko: "사이트 데이터를 지우지 못했습니다. 잠시 뒤 다시 시도하세요({e})", en: "Could not clear site data. Try again in a moment ({e})")
}

/// 이름이 `instance::WEB_PROFILE_DIR` 인 폴더만 지운다 — 경로가 잘못 와도 앱 자신의 저장소를 지우지 않게. 없으면 지울 것도 없다.
fn clear_profile_dir(dir: &Path) -> Result<(), String> {
    if dir.file_name().and_then(|n| n.to_str()) != Some(crate::instance::WEB_PROFILE_DIR) {
        return Err(clear_failed(dir.display().to_string()));
    }
    match std::fs::remove_dir_all(dir) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(clear_failed(e.to_string())),
    }
}

/// 부른 창의 페이지를 모두 닫는다.
#[tauri::command]
pub async fn web_tile_close_all(app: AppHandle, webview: Webview) -> Result<(), String> {
    let owner = owner_of(&webview)?;
    let had = on_ui(&app, move || imp::close_window(&owner)).await?;
    focus_app_if(had, &webview);
    Ok(())
}

// ---------------------------------------------------------------------------
// 수명 — `lib.rs` 의 창 사건이 UI 스레드에서 부른다
// ---------------------------------------------------------------------------

/// 창이 부서졌다 — 그 창의 페이지를 닫는다.
pub(crate) fn window_destroyed(label: &str) {
    keys::forget(label);
    imp::forget_window(label);
    if label == "main" {
        tab_list::clear();
        bookmark_list::clear();
    }
}

/// 창의 제 웹뷰가 다시 읽힌다(F5 · 렌더러 크래시 다시 읽기) — 새 프런트가 페이지를 다시 연다.
pub(crate) fn window_reloading(label: &str) {
    keys::forget(label);
    imp::forget_window(label);
    if label == "main" {
        tab_list::clear();
        bookmark_list::clear();
    }
}

/// 앱이 끝난다.
pub(crate) fn exit() {
    imp::close_all();
}

// ---------------------------------------------------------------------------
// 아직 구현하지 않은 OS — 명령은 거절, 수명은 할 일 없음
// ---------------------------------------------------------------------------

#[cfg(not(windows))]
mod imp {
    use tauri::{AppHandle, Webview};

    use super::{HistoryAction, Rect, Theme};
    use crate::i18n::tr;

    pub(super) struct Open {
        pub tile: Option<String>,
        pub owner: String,
        pub id: String,
        pub url: String,
        pub rect: Rect,
        pub theme: Theme,
        pub bg: [u8; 3],
        pub top: isize,
    }

    fn unsupported() -> String {
        tr!(ko: "이 OS 에서는 브라우저 타일을 쓸 수 없습니다", en: "Browser tiles are not available on this OS")
    }

    pub(super) fn top_of(_webview: &Webview) -> Result<isize, String> {
        Err(unsupported())
    }
    pub(super) fn open(_app: &AppHandle, _req: Open) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) async fn first_frame(_owner: &str, _id: &str) {}
    pub(super) fn bounds(_owner: &str, _id: &str, _rect: Rect, _radius: f64) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn z(_owner: &str, _front: bool) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn local_control(_owner: &str, _id: &str, _take: bool) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn visible(_owner: &str, _id: &str, _visible: bool) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn sink(_owner: &str, _id: &str) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn snap(_owner: &str, _id: &str) -> Result<Vec<u8>, String> {
        Err(unsupported())
    }
    pub(super) fn navigate(_owner: &str, _id: &str, _url: &str) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn history(_owner: &str, _id: &str, _action: HistoryAction) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn read_bg(_owner: &str, _id: &str, _tx: tokio::sync::oneshot::Sender<String>) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn theme(_owner: &str, _theme: Theme, _bg: [u8; 3]) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn focus(_owner: &str, _id: &str) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn focus_app(_webview: &Webview) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn return_focus(_webview: &Webview, _owner: String, _id: String) {}
    pub(super) fn devtools(_owner: &str, _id: &str) -> Result<(), String> {
        Err(unsupported())
    }
    pub(super) fn set_muted(_owner: &str, _id: &str, _muted: bool) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn set_zoom(_owner: &str, _id: &str, _factor: f64) -> Result<f64, String> {
        Err(unsupported())
    }
    pub(super) fn suspend(_owner: &str, _id: &str, _tx: tokio::sync::oneshot::Sender<bool>) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn close(_owner: &str, _id: &str) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn close_window(_owner: &str) -> bool {
        false
    }
    pub(super) fn clear_data(_tx: tokio::sync::oneshot::Sender<Result<(), String>>) -> Result<bool, String> {
        Err(unsupported())
    }
    pub(super) fn forget_window(_label: &str) {}
    pub(super) fn close_all() {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rect_must_be_finite_and_bounded() {
        let r = |x, y, w, h| Rect { x, y, w, h };
        assert!(r(0.0, 0.0, 800.0, 600.0).checked().is_ok());
        assert!(r(-20.0, 10.5, 0.0, 0.0).checked().is_ok(), "왼쪽 밖 · 크기 0 은 된다(크기는 물리 1 로 올린다)");
        for bad in [
            r(f64::NAN, 0.0, 1.0, 1.0),
            r(0.0, f64::INFINITY, 1.0, 1.0),
            r(0.0, 0.0, -1.0, 1.0),
            r(0.0, 0.0, 1.0, -1.0),
            r(0.0, 0.0, COORD_MAX + 1.0, 1.0),
            r(-COORD_MAX - 1.0, 0.0, 1.0, 1.0),
        ] {
            assert!(bad.checked().is_err(), "{bad:?}");
        }
    }

    #[test]
    fn physical_edges_round_separately_so_neighbours_meet() {
        // 150% — 두 타일이 논리 100.5 에서 맞닿는다: 왼쪽 끝 = 오른쪽 시작.
        let a = to_physical(Rect { x: 10.0, y: 20.0, w: 90.5, h: 50.0 }, 1.5);
        let b = to_physical(Rect { x: 100.5, y: 20.0, w: 99.5, h: 50.0 }, 1.5);
        assert_eq!(a.x + a.w, b.x);
        assert_eq!(a, Phys { x: 15, y: 30, w: 136, h: 75 });
        assert_eq!(to_physical(Rect { x: 0.0, y: 0.0, w: 0.0, h: 0.2 }, 1.0), Phys { x: 0, y: 0, w: 1, h: 1 });
        assert_eq!(to_physical(Rect { x: 1.0, y: 2.0, w: 3.0, h: 4.0 }, 1.0), Phys { x: 1, y: 2, w: 3, h: 4 });
    }

    #[test]
    fn radius_is_scaled_and_never_negative() {
        assert_eq!(radius_px(11.0, 1.5), 17);
        assert_eq!(radius_px(0.0, 2.0), 0);
        assert_eq!(radius_px(-3.0, 2.0), 0);
        assert_eq!(radius_px(f64::NAN, 2.0), 0);
    }

    #[test]
    fn notice_shape_is_flat_with_the_window_label() {
        let v = |what| serde_json::to_value(Notice { window: "main", id: "p1", what }).unwrap();
        assert_eq!(v(What::AiHit), serde_json::json!({ "window": "main", "id": "p1", "kind": "aiHit" }));
        assert_eq!(
            v(What::Url { url: "https://a/".into() }),
            serde_json::json!({ "window": "main", "id": "p1", "kind": "url", "url": "https://a/" })
        );
        assert_eq!(
            v(What::LoadEnd { success: false, error_status: 12 }),
            serde_json::json!({ "window": "main", "id": "p1", "kind": "loadEnd", "success": false, "errorStatus": 12 })
        );
        assert_eq!(v(What::NewWindow { url: "https://b/".into() })["kind"], "newWindow");
        assert_eq!(v(What::LoadStart { url: "https://b/".into() })["kind"], "loadStart");
        assert_eq!(v(What::Crashed { reason: "rendererExited" })["reason"], "rendererExited");
        assert_eq!(v(What::Focus { focused: true })["focused"], true);
        assert_eq!(v(What::History { back: true, forward: false })["back"], true);
        assert_eq!(v(What::Blocked { url: "file:///x".into() })["kind"], "blocked");
        assert_eq!(v(What::Title { title: "t".into() })["title"], "t");
        assert_eq!(
            v(What::Key { combo: "Ctrl+KeyL".into() }),
            serde_json::json!({ "window": "main", "id": "p1", "kind": "key", "combo": "Ctrl+KeyL" })
        );
        assert_eq!(
            v(What::Favicon { url: "https://a/".into(), png: "iVBORw==".into() }),
            serde_json::json!({ "window": "main", "id": "p1", "kind": "favicon", "url": "https://a/", "png": "iVBORw==" })
        );
        assert_eq!(
            v(What::Audio { playing: true, muted: false }),
            serde_json::json!({ "window": "main", "id": "p1", "kind": "audio", "playing": true, "muted": false })
        );
        assert_eq!(
            v(What::Zoom { factor: 1.25 }),
            serde_json::json!({ "window": "main", "id": "p1", "kind": "zoom", "factor": 1.25 })
        );
    }

    #[test]
    fn zoom_must_be_finite_and_bounded() {
        for ok in [0.25, 1.0, 1.5, 5.0] {
            assert_eq!(checked_zoom(ok).unwrap(), ok);
        }
        for bad in [0.0, -1.0, 0.24, 5.01, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(checked_zoom(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn command_arguments_deserialize_from_the_frontend_shapes() {
        let r: Rect = serde_json::from_value(serde_json::json!({ "x": 1, "y": 2.5, "w": 3, "h": 4 })).unwrap();
        assert_eq!(r, Rect { x: 1.0, y: 2.5, w: 3.0, h: 4.0 });
        assert_eq!(serde_json::from_value::<Theme>(serde_json::json!("dark")).unwrap(), Theme::Dark);
        assert_eq!(serde_json::from_value::<Theme>(serde_json::json!("light")).unwrap(), Theme::Light);
        assert_eq!(serde_json::from_value::<Theme>(serde_json::json!("system")).unwrap(), Theme::System);
        assert!(serde_json::from_value::<Theme>(serde_json::json!("Dark")).is_err());
        for (s, a) in [("back", HistoryAction::Back), ("forward", HistoryAction::Forward), ("reload", HistoryAction::Reload), ("stop", HistoryAction::Stop)] {
            assert_eq!(serde_json::from_value::<HistoryAction>(serde_json::json!(s)).unwrap(), a);
        }
        assert!(serde_json::from_value::<HistoryAction>(serde_json::json!("home")).is_err());
    }

    #[test]
    fn sunk_pages_never_come_front_and_lie_under_the_others() {
        assert_eq!(z_steps(true, &[false, true, false]), vec![(0, true), (2, true)]);
        assert_eq!(z_steps(false, &[true, false, true]), vec![(1, false), (0, false), (2, false)]);
        assert!(z_steps(true, &[true]).is_empty());
        assert!(z_steps(false, &[]).is_empty());
    }

    #[test]
    fn clearing_site_data_only_removes_the_page_profile_folder() {
        let root = std::env::temp_dir().join(format!("aynx-web-clear-{}", std::process::id()));
        let profile = root.join(crate::instance::WEB_PROFILE_DIR);
        let other = root.join("EBWebView");
        std::fs::create_dir_all(profile.join("EBWebView/Default")).unwrap();
        std::fs::write(profile.join("EBWebView/Default/Cookies"), b"x").unwrap();
        std::fs::create_dir_all(&other).unwrap();
        assert!(clear_profile_dir(&other).is_err(), "앱 웹뷰 폴더는 거절");
        assert!(other.exists());
        assert!(clear_profile_dir(&root).is_err());
        assert!(clear_profile_dir(&profile).is_ok());
        assert!(!profile.exists());
        assert!(clear_profile_dir(&profile).is_ok(), "없으면 지울 것도 없다");
        assert!(other.exists());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn exists_miss_carries_the_reason_code() {
        assert!(crate::errors::has_reason(&miss_message(table::Miss::Exists), crate::errors::EXISTS));
        assert!(!crate::errors::has_reason(&miss_message(table::Miss::NotOwner), crate::errors::EXISTS));
    }
}
