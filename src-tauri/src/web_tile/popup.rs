//! 브라우저 타일 페이지의 새 창 — 사람이 연 것만 받는다(팝업 차단). 기능 칸(위치 · 크기)이 없으면 사건 `newWindow`(프런트가 그 페이지
//! 타일의 새 페이지 탭으로 연다 — 꽉 찼으면 옆의 새 브라우저 타일) · 있으면 **작은 OS 창**(OAuth 로그인 등). 불변은 부모(`web_tile.rs`) 머리말 — 팝업도 같다.
//!
//! - wry 의 새 창 처리기는 지연(deferral)을 잡고 우리 클로저를 **사건이 끝난 뒤** UI 스레드에 올린다(`dispatch_handler`) — 그래서 그 안에서
//!   웹뷰를 지어도 교착이 없다. wry 는 `IsUserInitiated` 를 주지 않아 우리 처리기(`hook::watch_new_windows`)가 같은 사건에서 적어 두고
//!   클로저가 꺼낸다([`Asks`]). 적힌 것이 없으면 거절한다.
//! - **`IsUserInitiated` 만 믿지 않는다** — 호스트가 탐색시킨 문서는 처음부터 사용자 활성화가 켜져 있어(약 15초) 입력 없이도 참이다.
//!   그 순간의 실제 입력을 더 본다([`human`]): 앱 창(팝업이면 그 창)이 앞 · 마지막 입력이 1초 안 · 커서가 그 페이지 위거나 페이지가
//!   키보드를 쥐었다. 마우스를 움직이기만 해도 입력이 새로 적히는 한계 · CDP 클릭(OS 입력이 아님)은 거절되는 것은 알고 받는다.
//! - `NewWindowResponse::Allow`(WebView2 기본 팝업 창)는 쓰지 않는다 — 그 창에는 주소 문 · 권한 거절 · 웹 메시지 끄기가 걸리지 않는다.
//! - 팝업은 opener 의 환경(같은 프로필)으로 짓고 `Create` 로 넘긴다(`SetNewWindow`) — `window.opener` · `postMessage` · `window.close()` 가 산다.
//!   **아직 탐색하지 않은** 웹뷰여야 한다(주소 없이 지으면 wry 는 탐색하지 않는다). 설정은 다음 탐색부터 먹는데 그 탐색이 `SetNewWindow` 다.
//! - 웹뷰는 우리 팝업 창의 자식(`build_as_child`)이다 — wry 가 팝업 창을 서브클래스하지 않아 그냥 drop 해도 된다. `window.close()` 는 wry 가
//!   컨테이너만 부수므로 우리 처리기가 팝업 창에 WM_CLOSE 를 보낸다.
//! - 주인(owner)은 앱 창이다(앱 위에 뜨고 함께 최소화된다). 주인 페이지가 닫히면(`close` · 창 파괴 · 다시 읽기 · 앱 끝) 함께 닫는다.
//! - 표(`POPUPS`)를 빌린 채 wry 를 놓지 않는다 — 꺼낸 뒤 놓는다(`win.rs` 와 같은 규칙).

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::rc::Rc;
use std::sync::Once;

use webview2_com::Microsoft::Web::WebView2::Win32::*;
use windows::core::{w, Interface, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE};
use windows::Win32::Graphics::Gdi::{ClientToScreen, GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::UI::HiDpi::{AdjustWindowRectExForDpi, GetDpiForWindow};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::WindowsAndMessaging::*;
use wry::dpi::{PhysicalPosition, PhysicalSize};
use wry::{NewWindowFeatures, NewWindowResponse, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

use super::win::{alive, com, has_page, hwnd, whiten_on_commit, Parent};
use super::{url, Sink, Theme, What};
use crate::i18n::tr;

const POPUP_CLASS: PCWSTR = w!("AYNX_WEB_POPUP");
/// 기능 칸에 크기가 없을 때(위치만 있을 때) · 너무 작을 때의 안쪽 크기(논리 px).
const DEFAULT_SIZE: (f64, f64) = (500.0, 600.0);
const MIN_SIZE: (f64, f64) = (200.0, 150.0);
/// 한 번에 떠 있을 수 있는 팝업 — 사람이 연 것만 받지만 끝없이 쌓이지 않게.
const POPUP_MAX: usize = 8;
/// 사람이 연 창으로 볼 마지막 입력의 나이(ms).
const INPUT_FRESH_MS: u32 = 1000;
/// 적어 둔 판정의 한도 — wry 쪽이 꺼내지 못한 것(그 사건에서 wry 가 실패)이 쌓이지 않게.
const ASKS_MAX: usize = 16;

fn style() -> WINDOW_STYLE {
    WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN
}

// ---------------------------------------------------------------------------
// 판정 — 순수
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Verdict {
    /// 사람이 열지 않았다(팝업 차단) · 팝업이 너무 많다.
    Deny,
    /// 주소 문(`url.rs`)이 막는 주소 — 사건 `blocked`.
    Blocked,
    /// 그 타일의 새 페이지 탭 — 사건 `newWindow`.
    Tile,
    /// 작은 OS 창.
    Popup,
}

pub(super) fn verdict(user: bool, allowed: bool, features: bool, popups: usize) -> Verdict {
    if !user {
        Verdict::Deny
    } else if !allowed {
        Verdict::Blocked
    } else if !features {
        Verdict::Tile
    } else if popups >= POPUP_MAX {
        Verdict::Deny
    } else {
        Verdict::Popup
    }
}

/// 물리 px 사각형(왼 · 위 · 오른 · 아래).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Edges {
    pub l: i32,
    pub t: i32,
    pub r: i32,
    pub b: i32,
}

impl From<RECT> for Edges {
    fn from(r: RECT) -> Self {
        Edges { l: r.left, t: r.top, r: r.right, b: r.bottom }
    }
}

/// 팝업 창의 바깥 사각형과 안쪽 크기(물리 px).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Frame {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub cw: i32,
    pub ch: i32,
}

/// `pos` · `size` 는 기능 칸(논리 px — 위치는 작업 영역 기준) · `k` 는 배율 · `chrome` 은 테두리 · 제목줄 두께(안쪽 → 바깥).
/// 위치가 없으면 주인 창 가운데 · 작업 영역 밖으로 나가지 않는다 · 작업 영역보다 크면 줄인다.
pub(super) fn frame(pos: Option<(f64, f64)>, size: Option<(f64, f64)>, k: f64, work: Edges, owner: Edges, chrome: Edges) -> Frame {
    let pick = |v: f64, d: f64| if v.is_finite() && v > 0.0 { v } else { d };
    let (w0, h0) = size.map_or(DEFAULT_SIZE, |(w, h)| (pick(w, DEFAULT_SIZE.0), pick(h, DEFAULT_SIZE.1)));
    let max_cw = (work.r - work.l - chrome.l - chrome.r).max(1);
    let max_ch = (work.b - work.t - chrome.t - chrome.b).max(1);
    let cw = ((w0.max(MIN_SIZE.0) * k).round() as i32).min(max_cw).max(1);
    let ch = ((h0.max(MIN_SIZE.1) * k).round() as i32).min(max_ch).max(1);
    let (w, h) = (cw + chrome.l + chrome.r, ch + chrome.t + chrome.b);
    let (x, y) = match pos {
        Some((px, py)) if px.is_finite() && py.is_finite() => (work.l + (px * k).round() as i32, work.t + (py * k).round() as i32),
        _ => (owner.l + (owner.r - owner.l - w) / 2, owner.t + (owner.b - owner.t - h) / 2),
    };
    Frame { x: x.min(work.r - w).max(work.l), y: y.min(work.b - h).max(work.t), w, h, cw, ch }
}

// ---------------------------------------------------------------------------
// 사람이 열었는가 — 우리 처리기가 넣고 wry 의 클로저가 꺼낸다
// ---------------------------------------------------------------------------

/// 웹뷰 하나의 새 창 요청들(주소 · 사람이 열었는가). 같은 사건 안에서 넣고 사건이 끝난 뒤 꺼내므로 순서가 맞는다.
#[derive(Clone, Default)]
pub(super) struct Asks(Rc<RefCell<VecDeque<(String, bool)>>>);

impl Asks {
    pub(super) fn put(&self, uri: String, user: bool) {
        if let Ok(mut q) = self.0.try_borrow_mut() {
            if q.len() >= ASKS_MAX {
                q.pop_front();
            }
            q.push_back((uri, user));
        }
    }

    /// 그 주소의 가장 이른 요청 — 없으면 거짓(닫힌 쪽).
    pub(super) fn take(&self, uri: &str) -> bool {
        let Ok(mut q) = self.0.try_borrow_mut() else { return false };
        match q.iter().position(|(u, _)| u == uri) {
            Some(i) => q.remove(i).is_some_and(|(_, user)| user),
            None => false,
        }
    }
}

/// 새 창을 연 웹뷰의 자리 — 실제 입력을 잴 창들.
#[derive(Clone)]
pub(super) enum Seat {
    /// 앱 창(`top`) 안의 페이지 — 커서는 호스트 HWND 위 · 포커스는 페이지 기록(`win::page_focused`).
    Page { top: isize, host: isize, id: String },
    /// 팝업 창 — 웹뷰 하나뿐이라 창이 앞이면 키보드도 그 페이지다.
    Popup(isize),
}

/// 새 창 요청 그 순간의 입력 상태.
#[derive(Debug, Clone, Copy)]
pub(super) struct Senses {
    /// 마지막 OS 입력(키보드 · 마우스) 뒤로 지난 ms.
    pub idle_ms: u32,
    /// 그 웹뷰의 창이 앞 창이다.
    pub foreground: bool,
    /// 커서가 그 웹뷰 위에 있다.
    pub cursor_inside: bool,
    /// 그 웹뷰가 키보드를 쥐었다.
    pub focused: bool,
}

/// `IsUserInitiated` 위에 더하는 실제 입력 확인 — 셋 다 맞아야 한다.
pub(super) fn human(s: &Senses) -> bool {
    s.foreground && s.idle_ms <= INPUT_FRESH_MS && (s.cursor_inside || s.focused)
}

/// 화면 px 사각형 안인가(오른쪽 · 아래 끝은 밖).
fn contains(e: Edges, x: i32, y: i32) -> bool {
    x >= e.l && x < e.r && y >= e.t && y < e.b
}

/// 창 클라이언트 영역의 화면 사각형 — 숨은 창 · 읽지 못하면 `None`.
fn client_on_screen(h: isize) -> Option<Edges> {
    // SAFETY: 창 상태를 읽기만 한다.
    unsafe {
        if !IsWindowVisible(hwnd(h)).as_bool() {
            return None;
        }
        let mut r = RECT::default();
        GetClientRect(hwnd(h), &mut r).ok()?;
        let mut o = POINT::default();
        ClientToScreen(hwnd(h), &mut o).as_bool().then_some(Edges { l: o.x, t: o.y, r: o.x + r.right, b: o.y + r.bottom })
    }
}

/// UI 스레드 — 새 창 사건 안에서 부른다.
pub(super) fn sense(seat: &Seat) -> Senses {
    // SAFETY: 입력 · 창 상태를 읽기만 한다.
    let (idle_ms, fg, cursor) = unsafe {
        let mut last = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        let idle = if GetLastInputInfo(&mut last).as_bool() { GetTickCount().wrapping_sub(last.dwTime) } else { u32::MAX };
        let mut pt = POINT::default();
        (idle, GetForegroundWindow().0 as isize, GetCursorPos(&mut pt).ok().map(|()| pt))
    };
    let over = |h: isize| cursor.zip(client_on_screen(h)).is_some_and(|(p, e)| contains(e, p.x, p.y));
    match seat {
        Seat::Page { top, host, id } => Senses {
            idle_ms,
            foreground: fg == *top,
            cursor_inside: over(*host),
            focused: super::win::page_focused(*top, id),
        },
        Seat::Popup(h) => Senses { idle_ms, foreground: fg == *h, cursor_inside: over(*h), focused: fg == *h },
    }
}

// ---------------------------------------------------------------------------
// 요청 처리 — wry 의 클로저(UI 스레드 · 사건이 끝난 뒤)
// ---------------------------------------------------------------------------

/// 새 창을 연 페이지 — 사건은 그 페이지로 간다(`sink`). 팝업이 또 연 창도 처음 페이지의 것이다.
#[derive(Clone)]
pub(super) struct Opener {
    pub sink: Sink,
    pub top: isize,
    /// 페이지 테마 · 앱 바탕 — 페이지와 같이 쥔다(`win::theme` 이 고친다).
    pub look: Rc<Cell<(Theme, [u8; 3])>>,
}

struct Popup {
    /// 먼저 놓인다 — 컨트롤러를 닫고 컨테이너를 부순다.
    wv: wry::WebView,
    ctl: ICoreWebView2Controller,
    owner: String,
    page: String,
    _asks: Asks,
}

thread_local! {
    /// 팝업 창 HWND → 팝업.
    static POPUPS: RefCell<HashMap<isize, Popup>> = RefCell::new(HashMap::new());
}

fn count() -> usize {
    POPUPS.with(|p| p.try_borrow().map(|p| p.len()).unwrap_or(POPUP_MAX))
}

pub(super) fn request(from: &Opener, asks: &Asks, uri: String, f: NewWindowFeatures) -> NewWindowResponse {
    let user = asks.take(&uri);
    let features = f.position.is_some() || f.size.is_some();
    match verdict(user, url::allowed(&uri), features, count()) {
        Verdict::Deny => NewWindowResponse::Deny,
        Verdict::Blocked => {
            from.sink.send(What::Blocked { url: url::clip(&uri) });
            NewWindowResponse::Deny
        }
        Verdict::Tile => {
            from.sink.send(What::NewWindow { url: url::clip(&uri) });
            NewWindowResponse::Deny
        }
        Verdict::Popup => match open(from, &uri, &f) {
            Ok(webview) => NewWindowResponse::Create { webview },
            Err(e) => {
                eprintln!("[aynx] 브라우저 타일 팝업을 열지 못했습니다: {e}");
                NewWindowResponse::Deny
            }
        },
    }
}

/// 숨긴 팝업 창 → 같은 환경의 빈 웹뷰 → 강화 → 주인이 아직 있으면 표에 넣고 보인다. **메시지를 펌프한다.**
fn open(from: &Opener, uri: &str, f: &NewWindowFeatures) -> Result<ICoreWebView2, String> {
    if !alive(from.top) {
        return Err(gone());
    }
    let at = place(from.top, f);
    let (theme, bg) = from.look.get();
    let h = create_window(from.top, &at, &url::clip(uri), dark_title(theme))?;
    let asks = Asks::default();
    let (nav, nest, nest_asks) = (from.sink.clone(), from.clone(), asks.clone());
    let bounds = wry::Rect {
        position: PhysicalPosition::new(0, 0).into(),
        size: PhysicalSize::new(at.cw.max(1) as u32, at.ch.max(1) as u32).into(),
    };
    // IPC 처리기 · 커스텀 프로토콜 · 초기화 스크립트 · URL 은 넣지 않는다(부모 머리말 "불변").
    let built = WebViewBuilder::new()
        .with_environment(f.opener.environment.clone())
        .with_bounds(bounds)
        .with_visible(true)
        .with_focused(false)
        .with_devtools(true)
        .with_hotkeys_zoom(true)
        .with_background_color((bg[0], bg[1], bg[2], 255))
        .with_navigation_handler(move |uri| {
            let ok = url::allowed(&uri);
            if !ok {
                nav.send(What::Blocked { url: url::clip(&uri) });
            }
            ok
        })
        .with_document_title_changed_handler(move |t| set_title(h, &t))
        // 팝업이 또 연 창도 같은 규칙 — 타일은 처음 연 페이지 옆에 선다.
        .with_new_window_req_handler(move |uri, f| request(&nest, &nest_asks, uri, f))
        .build_as_child(&Parent(h));
    let wv = match built {
        Ok(wv) => wv,
        Err(e) => {
            destroy(h);
            return Err(e.to_string());
        }
    };
    let (ctl, core) = (wv.controller(), wv.webview());
    let popup = Popup { wv, ctl, owner: from.sink.window.clone(), page: from.sink.id.clone(), _asks: asks.clone() };
    // SAFETY: UI 스레드 — 방금 지은 팝업의 코어. 아직 탐색하지 않았다.
    let hardened = unsafe { harden(&core, &popup.ctl, h, &asks) };
    // 짓는 사이 주인 페이지가 닫혔으면 버린다.
    let failed = match hardened {
        Err(e) => Some(com(e)),
        Ok(()) if !alive(from.top) || !has_page(&from.sink.window, &from.sink.id) => Some(gone()),
        Ok(()) => None,
    };
    if let Some(e) = failed {
        drop(popup);
        destroy(h);
        return Err(e);
    }
    let rejected = POPUPS.with(|p| match p.try_borrow_mut() {
        Ok(mut p) => {
            p.insert(h, popup);
            None
        }
        Err(_) => Some(popup),
    });
    if let Some(popup) = rejected {
        drop(popup);
        destroy(h);
        return Err(super::busy_message());
    }
    // SAFETY: 우리 팝업 창을 보인다 — 활성화되어 앱 창의 포커스를 가져간다.
    unsafe {
        let _ = ShowWindow(hwnd(h), SW_SHOWNORMAL);
    }
    Ok(core)
}

/// # Safety
/// UI 스레드 — 아직 탐색하지 않은 팝업의 코어 · 컨트롤러.
unsafe fn harden(core: &ICoreWebView2, ctl: &ICoreWebView2Controller, h: isize, asks: &Asks) -> windows::core::Result<()> {
    let s = core.Settings()?;
    s.SetIsWebMessageEnabled(false)?;
    s.SetAreHostObjectsAllowed(false)?;
    if let Ok(s8) = s.cast::<ICoreWebView2Settings8>() {
        s8.SetIsReputationCheckingRequired(true)?;
    }
    super::hook::deny_permissions(core)?;
    super::hook::watch_new_windows(core, asks.clone(), Seat::Popup(h), None)?;
    // 팝업도 페이지와 같다 — 앱 바탕은 첫 문서 전에만. `win::theme` 은 팝업을 고치지 않으니 플래그는 처리기만 쥔다.
    whiten_on_commit(core, ctl, Rc::default())?;
    super::hook::close_requests(core, h)
}

fn gone() -> String {
    tr!(ko: "브라우저 페이지가 닫혀 팝업을 열지 않았습니다", en: "The browser page closed, so the popup was not opened")
}

// ---------------------------------------------------------------------------
// 팝업 창
// ---------------------------------------------------------------------------

/// 주인 창의 모니터 · 배율로 자리를 정한다.
fn place(top: isize, f: &NewWindowFeatures) -> Frame {
    // SAFETY: 살아 있는 주인 창의 자리 · 모니터 · DPI 를 읽기만 한다.
    unsafe {
        let dpi = match GetDpiForWindow(hwnd(top)) {
            0 => 96,
            d => d,
        };
        let mut owner = RECT::default();
        let _ = GetWindowRect(hwnd(top), &mut owner);
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let work = if GetMonitorInfoW(MonitorFromWindow(hwnd(top), MONITOR_DEFAULTTONEAREST), &mut mi).as_bool() {
            mi.rcWork
        } else {
            owner
        };
        let mut chrome = RECT::default();
        let _ = AdjustWindowRectExForDpi(&mut chrome, style(), false, WINDOW_EX_STYLE::default(), dpi);
        let chrome = Edges { l: -chrome.left, t: -chrome.top, r: chrome.right, b: chrome.bottom };
        frame(
            f.position.map(|p| (p.x, p.y)),
            f.size.map(|s| (s.width, s.height)),
            f64::from(dpi) / 96.0,
            work.into(),
            owner.into(),
            chrome,
        )
    }
}

/// 제목줄을 어둡게 할까 — 페이지 테마를 따른다(`System` 이면 OS 의 앱 모드 · 못 읽으면 밝게).
fn dark_title(theme: Theme) -> bool {
    match theme {
        Theme::Dark => true,
        Theme::Light => false,
        Theme::System => system_dark(),
    }
}

/// OS 의 앱 모드가 다크인가 — `AppsUseLightTheme` 가 0.
fn system_dark() -> bool {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (key, name) = (wide(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"), wide("AppsUseLightTheme"));
    let mut value: u32 = 1;
    let mut bytes = std::mem::size_of::<u32>() as u32;
    // SAFETY: 키 · 값 이름은 NUL 로 끝나는 UTF-16, `value` 는 4바이트 쓰기 가능한 자리다.
    let rc = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            (&mut value as *mut u32).cast(),
            &mut bytes,
        )
    };
    rc == 0 && value == 0
}

/// 숨긴 채 만든다 — 웹뷰를 지은 뒤 보인다. 주인은 앱 창 · 제목줄 색은 페이지 테마 · 아이콘은 앱 창의 것.
fn create_window(top: isize, at: &Frame, title: &str, dark: bool) -> Result<isize, String> {
    static CLASS: Once = Once::new();
    // SAFETY: UI 스레드의 Win32 호출 — 클래스 등록은 한 번, 주인은 살아 있는 최상위 창이다(부른 쪽이 확인).
    unsafe {
        let inst = GetModuleHandleW(PCWSTR::null()).map_err(com)?;
        CLASS.call_once(|| {
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(popup_proc),
                hInstance: inst.into(),
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                lpszClassName: POPUP_CLASS,
                ..Default::default()
            };
            RegisterClassExW(&class);
        });
        let h = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            POPUP_CLASS,
            &HSTRING::from(title),
            style(),
            at.x,
            at.y,
            at.w,
            at.h,
            Some(hwnd(top)),
            None,
            Some(inst.into()),
            None,
        )
        .map_err(com)?;
        if dark {
            let on = BOOL::from(true);
            let _ = DwmSetWindowAttribute(
                h,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                (&on as *const BOOL).cast::<c_void>(),
                std::mem::size_of::<BOOL>() as u32,
            );
        }
        for kind in [ICON_SMALL, ICON_BIG] {
            let icon = SendMessageW(hwnd(top), WM_GETICON, Some(WPARAM(kind as usize)), None);
            if icon.0 != 0 {
                SendMessageW(h, WM_SETICON, Some(WPARAM(kind as usize)), Some(LPARAM(icon.0)));
            }
        }
        Ok(h.0 as isize)
    }
}

fn set_title(h: isize, title: &str) {
    // SAFETY: 우리 팝업 창의 제목만 바꾼다(이미 부서졌으면 실패할 뿐).
    unsafe {
        let _ = SetWindowTextW(hwnd(h), &HSTRING::from(url::clip(title)));
    }
}

fn destroy(h: isize) {
    // SAFETY: 우리가 만든 팝업 창만 부순다.
    unsafe {
        if IsWindow(Some(hwnd(h))).as_bool() {
            let _ = DestroyWindow(hwnd(h));
        }
    }
}

fn with(h: isize, f: impl FnOnce(&Popup)) {
    POPUPS.with(|p| {
        if let Ok(p) = p.try_borrow() {
            if let Some(popup) = p.get(&h) {
                f(popup);
            }
        }
    });
}

/// 표에서 꺼내 놓고 창을 부순다. 표가 빌려 있으면(다시 들어옴) 나중에 다시 닫는다.
fn close(h: isize) {
    let taken = POPUPS.with(|p| p.try_borrow_mut().map(|mut p| p.remove(&h)));
    match taken {
        Ok(popup) => {
            drop(popup);
            destroy(h);
        }
        Err(_) => {
            // SAFETY: 우리 팝업 창에 닫기를 다시 보낸다.
            unsafe {
                let _ = PostMessageW(Some(hwnd(h)), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
    }
}

/// 주인 페이지(`page` 가 없으면 그 창의 페이지 전부)의 팝업을 닫는다.
pub(super) fn close_for(owner: &str, page: Option<&str>) {
    let list: Vec<isize> = POPUPS.with(|p| {
        p.try_borrow()
            .map(|p| {
                p.iter().filter(|(_, x)| x.owner == owner && page.is_none_or(|id| x.page == id)).map(|(h, _)| *h).collect()
            })
            .unwrap_or_default()
    });
    for h in list {
        close(h);
    }
}

pub(super) fn close_all() {
    let list: Vec<isize> = POPUPS.with(|p| p.try_borrow().map(|p| p.keys().copied().collect()).unwrap_or_default());
    for h in list {
        close(h);
    }
}

unsafe extern "system" fn popup_proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let key = h.0 as isize;
    match msg {
        WM_SIZE if wp.0 as u32 != SIZE_MINIMIZED => {
            let mut r = RECT::default();
            let _ = GetClientRect(h, &mut r);
            let size = PhysicalSize::new((r.right - r.left).max(1) as u32, (r.bottom - r.top).max(1) as u32);
            with(key, |p| {
                let _ = p.wv.set_bounds(wry::Rect { position: PhysicalPosition::new(0, 0).into(), size: size.into() });
            });
        }
        // 창 직속 웹뷰가 아니라 wry 가 이동을 알리지 않는다 — IME 후보 창 · `<select>` 가 따라오게.
        WM_MOVE => with(key, |p| {
            let _ = p.ctl.NotifyParentWindowPositionChanged();
        }),
        WM_SETFOCUS => with(key, |p| {
            let _ = p.ctl.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        }),
        WM_DPICHANGED => {
            // SAFETY: WM_DPICHANGED 의 lParam 은 OS 가 권하는 새 사각형이다.
            let r = *(lp.0 as *const RECT);
            let _ = SetWindowPos(h, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            return LRESULT(0);
        }
        WM_CLOSE => {
            close(key);
            return LRESULT(0);
        }
        // 주인 창이 부서지면 OS 가 팝업을 먼저 부순다 — 표에 남은 것을 놓는다.
        WM_DESTROY => {
            let taken = POPUPS.with(|p| p.try_borrow_mut().ok().and_then(|mut p| p.remove(&key)));
            drop(taken);
        }
        _ => {}
    }
    DefWindowProcW(h, msg, wp, lp)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn senses(idle_ms: u32, foreground: bool, cursor_inside: bool, focused: bool) -> Senses {
        Senses { idle_ms, foreground, cursor_inside, focused }
    }

    #[test]
    fn a_new_window_needs_real_input_at_that_moment() {
        assert!(human(&senses(30, true, true, false)), "페이지 위에서 방금 누름");
        assert!(human(&senses(30, true, false, true)), "포커스를 쥔 페이지에서 Enter");
        assert!(human(&senses(INPUT_FRESH_MS, true, true, true)));
        // 앱이 막 연 페이지가 혼자 연 창(호스트 탐색의 활성화) — 입력이 오래됐다
        assert!(!human(&senses(1200, true, true, true)));
        assert!(!human(&senses(u32::MAX, true, true, true)), "입력 시각을 못 읽으면 닫힌 쪽");
        // 다른 앱 · 개발자 도구가 앞이다
        assert!(!human(&senses(10, false, true, true)));
        // 앱의 다른 곳을 누르는 중 — 커서도 포커스도 그 페이지가 아니다
        assert!(!human(&senses(10, true, false, false)));
    }

    #[test]
    fn cursor_containment_excludes_the_far_edges() {
        let e = Edges { l: 10, t: 20, r: 110, b: 220 };
        assert!(contains(e, 10, 20));
        assert!(contains(e, 109, 219));
        assert!(!contains(e, 110, 100));
        assert!(!contains(e, 50, 220));
        assert!(!contains(e, 9, 100));
    }

    #[test]
    fn only_user_initiated_windows_open() {
        assert_eq!(verdict(false, true, false, 0), Verdict::Deny, "스크립트가 혼자 연 창은 막는다");
        assert_eq!(verdict(false, true, true, 0), Verdict::Deny);
        assert_eq!(verdict(true, false, true, 0), Verdict::Blocked, "주소 문이 먼저다");
        assert_eq!(verdict(true, true, false, 0), Verdict::Tile, "기능 칸 없음 = 새 페이지 탭");
        assert_eq!(verdict(true, true, true, 0), Verdict::Popup, "위치 · 크기 = 작은 OS 창");
        assert_eq!(verdict(true, true, true, POPUP_MAX), Verdict::Deny);
        assert_eq!(verdict(true, true, false, POPUP_MAX), Verdict::Tile, "타일은 팝업 수와 상관없다");
    }

    #[test]
    fn popup_addresses_pass_the_same_gate() {
        for (uri, ok) in [
            ("https://accounts.google.com/o/oauth2/auth?x=1", true),
            ("about:blank", true),
            ("javascript:alert(1)", false),
            ("file:///C:/Windows/win.ini", false),
            ("http://tauri.localhost/", false),
            ("data:text/html,hi", false),
        ] {
            assert_eq!(url::allowed(uri), ok, "{uri}");
            let v = verdict(true, url::allowed(uri), true, 0);
            assert_eq!(v == Verdict::Popup, ok, "{uri}");
        }
    }

    #[test]
    fn asks_match_by_address_and_fail_closed() {
        let a = Asks::default();
        assert!(!a.take("https://a/"), "적힌 것이 없으면 거절");
        a.put("https://a/".into(), true);
        a.put("https://b/".into(), false);
        assert!(!a.take("https://b/"));
        assert!(a.take("https://a/"));
        assert!(!a.take("https://a/"), "한 번만 꺼낸다");
        for i in 0..ASKS_MAX + 4 {
            a.put(format!("https://{i}/"), true);
        }
        assert!(!a.take("https://0/"), "한도를 넘으면 오래된 것부터 버린다");
        assert!(a.take(&format!("https://{}/", ASKS_MAX + 3)));
    }

    const WORK: Edges = Edges { l: 0, t: 0, r: 1920, b: 1040 };
    const OWNER: Edges = Edges { l: 100, t: 100, r: 1300, b: 900 };
    const CHROME: Edges = Edges { l: 8, t: 31, r: 8, b: 8 };

    #[test]
    fn frame_centres_on_the_owner_and_scales() {
        let f = frame(None, Some((500.0, 600.0)), 1.5, WORK, OWNER, CHROME);
        assert_eq!((f.cw, f.ch), (750, 900));
        assert_eq!((f.w, f.h), (766, 939));
        assert_eq!((f.x, f.y), (100 + (1200 - 766) / 2, 100 + (800 - 939) / 2), "주인보다 크면 위로 넘친다(작업 영역 안)");
        let d = frame(Some((10.0, 20.0)), None, 1.0, WORK, OWNER, CHROME);
        assert_eq!((d.cw, d.ch), (500, 600), "위치만 있으면 기본 크기");
        assert_eq!((d.x, d.y), (10, 20), "위치는 작업 영역 기준");
    }

    #[test]
    fn frame_stays_inside_the_work_area() {
        let big = frame(None, Some((5000.0, 5000.0)), 1.0, WORK, OWNER, CHROME);
        assert_eq!((big.x, big.y, big.x + big.w, big.y + big.h), (0, 0, 1920, 1040));
        let off = frame(Some((-400.0, 9000.0)), Some((300.0, 300.0)), 1.0, WORK, OWNER, CHROME);
        assert_eq!(off.x, 0);
        assert_eq!(off.y + off.h, 1040);
        let tiny = frame(None, Some((10.0, f64::NAN)), 1.0, WORK, OWNER, CHROME);
        assert_eq!((tiny.cw, tiny.ch), (200, 600), "너무 작으면 하한 · 이상한 값은 기본");
        let second = Edges { l: 1920, t: 0, r: 3840, b: 1040 };
        let s = frame(Some((100.0, 100.0)), Some((400.0, 300.0)), 1.0, second, second, CHROME);
        assert_eq!((s.x, s.y), (2020, 100), "둘째 모니터의 작업 영역 기준");
    }
}
