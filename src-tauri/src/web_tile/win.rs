//! 브라우저 타일의 Windows 엔진 — 페이지 표(UI 스레드 thread_local) · 호스트 HWND · 짓기 · 닫기 · 자리 · 앞뒤 · 모서리 · 창 서브클래스.
//! 새 창(팝업)은 `popup.rs` — 페이지를 닫으면 그 페이지의 팝업도 닫는다.
//! 불변과 함정은 부모(`web_tile.rs`) 머리말에 있다. [`top_of`] · [`focus_app`] · [`snap`] · [`first_frame`] 밖의 함수는 **UI 스레드에서만**
//! 부른다(표가 thread_local 이라 다른 스레드에서는 빈 표를 본다). [`snap`] · [`first_frame`] 은 `Send` 인 호스트 표(`HOSTS`)만 읽는다.
//!
//! - 표(`PAGES`)를 빌린 채 wry 를 부르지 않는다 — `build_as_child` 는 메시지를 펌프하고, 페이지 drop 은 포커스 사건을 다시 부른다. 그래서 표에서
//!   **꺼낸 뒤** 놓는다.
//! - 앱 바탕색(`bg`)은 **첫 문서가 뜨기 전**에만 기본 바탕(DefaultBackgroundColor)으로 쓴다 — 뜨면(`ContentLoading`) 흰색으로 바꾸고
//!   다시 덮지 않는다. 배경을 칠하지 않은 페이지는 흰 캔버스를 전제로 글자색을 고른다(앱이 다크면 검은 바탕에 검은 글자가 됐다).
//! - 창 서브클래스(창마다 하나 · 페이지가 있는 동안): WM_MOVE → 페이지에 이동 알림 · WM_ACTIVATE → 페이지 포커스 되돌림 · WM_DESTROY → 그 창의
//!   페이지를 **자식 HWND 가 아직 살아 있을 때** 닫는다(Tauri 의 `Destroyed` 는 자식이 이미 부서진 뒤다).

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::mem::ManuallyDrop;
use std::num::NonZeroIsize;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{Mutex, MutexGuard, Once, PoisonError};
use std::time::Duration;

use tauri::{AppHandle, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{ClearBrowsingDataCompletedHandler, ContentLoadingEventHandler, TrySuspendCompletedHandler};
use windows::core::{w, Interface, BOOL, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::*;
use wry::dpi::{PhysicalPosition, PhysicalSize};
use wry::raw_window_handle::{HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle};
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

use super::popup::{self, Asks, Opener, Seat};
use super::table::{Hosts, Miss, Table};
use super::{busy_message, miss_message, radius_px, to_physical, url, window_gone_message, HistoryAction, Phys, Rect, Sink, Theme, What};
use crate::i18n::tr;

#[path = "inspect.rs"]
pub(crate) mod inspect;
pub(super) use inspect::turn::local_control;

/// 짓는 동안 호스트를 두는 곳(물리 px) — 아직 칠하지 않은 컨테이너가 화면에 비치지 않게.
const OFFSCREEN: i32 = -30_000;
/// Alt+Tab 복귀 뒤 페이지 포커스를 돌려줄 때까지 — wry 의 MoveFocus(앱 페이지)가 먼저 끝나야 한다(그것도 비동기다).
const REFOCUS_DELAY: Duration = Duration::from_millis(80);
const HOST_CLASS: PCWSTR = w!("AYNX_WEB_TILE_HOST");
/// 창 서브클래스 id — wry 의 서브클래스 id 들과 겹치지 않는 값.
const SUBCLASS_ID: usize = 0xA71E_0B01;
/// 페이지 브라우저 인자 — **SmartScreen 은 켠 채**(wry 기본은 `msSmartScreenProtection` 까지 끈다). 이 값을 주면 wry 기본 인자를 **통째로**
/// 갈아 끼우므로 기본의 자동 재생 허용(`--autoplay-policy=…`)도 빠진다. 한 프로필의 페이지는 모두 같은 값이어야 한다 — 다르면 WebView2 가
/// 환경 만들기를 거절한다(앱 웹뷰는 프로필 폴더가 달라 상관없다).
/// 경고: 색 관리를 끄고 sRGB 로 고정한다(앱 웹뷰 `instance::APP_BROWSER_ARGS` 와 함께). WebView2 가 실행마다 색 관리를 달리 해서 사진
/// (`web_tile_snap`)과 진짜 페이지 색이 어긋났다(12-06 실측).
const PAGE_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI --force-color-profile=srgb";

/// 페이지 자신의 바탕: html → body → color-scheme 캔버스. 답은 `url::page_colour` 가 다시 검사한다.
const BG_JS: &str = r#"(() => {
  const ok = (c) => c && c !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(c);
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    const c = getComputedStyle(el).backgroundColor;
    if (ok(c)) return c;
  }
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
    && /dark/.test(getComputedStyle(document.documentElement).colorScheme);
  return dark ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)';
})()"#;

pub(super) struct Open {
    pub(super) tile: Option<String>,
    pub(super) owner: String,
    pub(super) id: String,
    pub(super) url: String,
    pub(super) rect: Rect,
    pub(super) theme: Theme,
    pub(super) bg: [u8; 3],
    pub(super) top: isize,
}

/// 한 페이지 — UI 스레드 전용(`wry::WebView` 는 `!Send`).
struct Page {
    document: Rc<inspect::Document>,
    /// 부모는 늘 [`Page::host`] 다 — 그래서 drop 해도 창의 wry 서브클래스가 다치지 않는다(부모 머리말 "닫기").
    wv: ManuallyDrop<wry::WebView>,
    ctl: ICoreWebView2Controller,
    core: ICoreWebView2,
    host: isize,
    top: isize,
    /// 가라앉았다(`sink`) — 다시 보일 때까지 앞으로 올리지 않는다.
    sunk: Cell<bool>,
    /// 페이지 테마 · 앱 바탕 — 새 창 처리기와 함께 쥐고 `theme` 이 고친다(팝업 제목줄 · 팝업의 첫 문서 전 바탕).
    look: Rc<Cell<(Theme, [u8; 3])>>,
    /// 첫 문서가 떴다 — 기본 바탕은 흰색이고 `theme` 이 앱 바탕으로 덮지 않는다(`whiten_on_commit`).
    committed: Rc<Cell<bool>>,
    /// 명령이 이 페이지를 로컬 html 로 연 적이 있다(끄지 않는다). 탐색 처리기와 함께 쥐고, 켜졌으면 페이지가 로컬 html 로 갈 수 있다.
    local: Rc<Cell<bool>>,
    /// 개발자 도구를 연 적이 있다 — 닫힘을 알 길이 없어 그 뒤로는 재우지 않는다(재우면 도구 창도 멈춘다).
    inspected: Cell<bool>,
    _ctx: WebContext,
}

impl Drop for Page {
    fn drop(&mut self) {
        // SAFETY: 여기서 한 번만 놓는다 — wry 가 Close · 컨테이너 DestroyWindow · 호스트에서 서브클래스 떼기(호스트엔 없다)를 한다.
        unsafe { ManuallyDrop::drop(&mut self.wv) };
        destroy_host(self.host, self.top);
    }
}

thread_local! {
    static PAGES: RefCell<Table<Page>> = RefCell::new(Table::default());
    /// 창(최상위 HWND) → 키보드 포커스를 쥔 페이지 id. 페이지 처리기가 적는다(`set_focused`).
    static FOCUSED: RefCell<HashMap<isize, String>> = RefCell::new(HashMap::new());
    /// 창이 비활성이 된 순간 포커스를 쥐고 있던 페이지 — 다시 활성화되면 돌려준다.
    static AT_DEACTIVATE: RefCell<HashMap<isize, String>> = RefCell::new(HashMap::new());
    /// 서브클래스를 건 창 → 라벨.
    static SUBCLASSED: RefCell<HashMap<isize, String>> = RefCell::new(HashMap::new());
    /// 창 라벨마다 수명 세대 — 파괴 · 다시 읽기가 올린다. 짓는 사이(메시지 펌프)에 바뀌었으면 지은 페이지를 버린다.
    static EPOCH: RefCell<HashMap<String, u64>> = RefCell::new(HashMap::new());
}

/// 페이지 → 호스트 HWND — 찍기 일꾼이 UI 스레드를 거치지 않고 읽는다(`PAGES` 는 `!Send`). `PAGES` 에 넣고 빼는 자리에서 함께 고친다.
/// 경고: 이 표를 쥔 채 찍지 않는다 — 닫기(UI 스레드)가 표를 기다리고 PrintWindow 는 UI 스레드를 기다린다.
static HOSTS: Mutex<Hosts> = Mutex::new(Hosts::new());

fn hosts() -> MutexGuard<'static, Hosts> {
    HOSTS.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(super) fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut c_void)
}

pub(super) fn alive(top: isize) -> bool {
    // SAFETY: 핸들 값을 묻기만 한다.
    unsafe { IsWindow(Some(hwnd(top))).as_bool() }
}

fn scale(top: isize) -> f64 {
    // SAFETY: 핸들 값을 묻기만 한다(죽은 창이면 0).
    match unsafe { GetDpiForWindow(hwnd(top)) } {
        0 => 1.0,
        dpi => dpi as f64 / 96.0,
    }
}

/// 표를 읽는다 — 빌려 있으면(다시 들어옴) 바쁨.
fn read<R>(f: impl FnOnce(&Table<Page>) -> R) -> Result<R, String> {
    debug_assert!(super::on_ui_thread(), "web_tile 표는 UI 스레드에서만");
    PAGES.with(|t| t.try_borrow().map(|t| f(&t)).map_err(|_| busy_message()))
}

/// 표를 고친다 — 꺼낸 페이지는 **돌려받아 빌림 밖에서** 놓는다.
fn write<R>(f: impl FnOnce(&mut Table<Page>) -> R) -> Result<R, String> {
    debug_assert!(super::on_ui_thread(), "web_tile 표는 UI 스레드에서만");
    PAGES.with(|t| t.try_borrow_mut().map(|mut t| f(&mut t)).map_err(|_| busy_message()))
}

fn page<R>(owner: &str, id: &str, f: impl FnOnce(&Page) -> Result<R, String>) -> Result<R, String> {
    read(|t| t.get(id, owner).map_err(miss_message).and_then(f))?
}

fn epoch_of(label: &str) -> u64 {
    EPOCH.with(|e| e.borrow().get(label).copied().unwrap_or(0))
}

fn bump_epoch(label: &str) {
    EPOCH.with(|e| *e.borrow_mut().entry(label.to_string()).or_insert(0) += 1);
}

/// 페이지 처리기(GotFocus · LostFocus)가 부른다 — 표는 건드리지 않는다.
pub(super) fn set_focused(top: isize, id: &str, focused: bool) {
    FOCUSED.with(|f| {
        let Ok(mut f) = f.try_borrow_mut() else { return };
        if focused {
            f.insert(top, id.to_string());
        } else if f.get(&top).is_some_and(|cur| cur == id) {
            f.remove(&top);
        }
    });
}

fn focused_page(top: isize) -> Option<String> {
    FOCUSED.with(|f| f.try_borrow().ok().and_then(|f| f.get(&top).cloned()))
}

/// 그 페이지가 키보드를 쥐었는가 — 새 창 처리기가 부른다(표는 빌리지 않는다).
pub(super) fn page_focused(top: isize, id: &str) -> bool {
    focused_page(top).is_some_and(|f| f == id)
}

pub(super) fn com(e: windows::core::Error) -> String {
    e.message()
}

// ---------------------------------------------------------------------------
// 호스트 HWND
// ---------------------------------------------------------------------------

/// wry 에 넘기는 부모 — 우리 호스트 HWND · 팝업 창.
pub(super) struct Parent(pub(super) isize);

impl HasWindowHandle for Parent {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let raw = NonZeroIsize::new(self.0).ok_or(HandleError::Unavailable)?;
        // SAFETY: `self.0` 은 방금 만든 살아 있는 호스트 HWND 이고, 빌림은 `build_as_child` 호출보다 오래 가지 않는다.
        Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(raw))) })
    }
}

/// 표(`PAGES`)를 빌리지 않는다 — `build_as_child` 가 메시지를 펌프하는 중에도, 사진 찍기(`snap.rs` 의 PrintWindow)의 WM_PRINT 로도 들어온다.
unsafe extern "system" fn host_proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if msg == WM_SETFOCUS {
        // wry 의 컨테이너가 하는 것처럼 — 포커스는 안쪽 문서로 넘긴다.
        if let Some(child) = super::cursor::page_child(h) {
            let _ = SetFocus(Some(child));
        }
    }
    DefWindowProcW(h, msg, wp, lp)
}

/// 화면 밖 · 맨 아래(HWND_BOTTOM)에 호스트를 만든다.
fn create_host(top: isize, w: i32, h: i32) -> Result<isize, String> {
    static CLASS: Once = Once::new();
    // SAFETY: UI 스레드의 Win32 호출 — 클래스 등록은 한 번, 부모는 살아 있는 최상위 창이다(부른 쪽이 확인).
    unsafe {
        let inst = GetModuleHandleW(PCWSTR::null()).map_err(com)?;
        CLASS.call_once(|| {
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(host_proc),
                hInstance: inst.into(),
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                lpszClassName: HOST_CLASS,
                ..Default::default()
            };
            RegisterClassExW(&class);
        });
        let host = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            HOST_CLASS,
            PCWSTR::null(),
            WS_CHILD | WS_CLIPCHILDREN | WS_VISIBLE,
            OFFSCREEN,
            OFFSCREEN,
            w,
            h,
            Some(hwnd(top)),
            None,
            Some(inst.into()),
            None,
        )
        .map_err(com)?;
        let _ = SetWindowPos(host, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        Ok(host.0 as isize)
    }
}

/// 창이 먼저 부서졌으면 호스트도 이미 없다 — 그 값이 다른 창에 다시 쓰였을 수 있어 부모까지 맞춰 보고 부순다.
fn destroy_host(host: isize, top: isize) {
    // SAFETY: 살아 있고 부모가 우리 창인 호스트만 부순다.
    unsafe {
        let h = hwnd(host);
        if IsWindow(Some(h)).as_bool() && GetAncestor(h, GA_PARENT) == hwnd(top) {
            let _ = DestroyWindow(h);
        }
    }
}

/// `TAURI_DRAG_RESIZE_BORDERS` — 장식 없는 창의 가장자리 크기 조절 띠(자식 HWND).
fn drag_borders(top: isize) -> Option<HWND> {
    // SAFETY: 자식 창을 찾기만 한다.
    unsafe { FindWindowExW(Some(hwnd(top)), None, w!("TAURI_DRAG_RESIZE_BORDERS"), PCWSTR::null()) }.ok()
}

/// 앞 = 크기 조절 띠 **바로 아래**(띠가 없으면 맨 위) · 뒤 = 맨 아래(앱 페이지 뒤 — 앱 페이지의 투명 구멍으로 보인다).
fn set_z(p: &Page, front: bool) {
    let after = if front { drag_borders(p.top).unwrap_or(HWND_TOP) } else { HWND_BOTTOM };
    // SAFETY: 우리 호스트의 z 만 바꾼다.
    unsafe {
        let _ = SetWindowPos(hwnd(p.host), Some(after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

/// 아래 두 모서리만 굽힌다(반지름 물리 px — 0 이면 걷는다). 크기가 바뀔 때마다 다시 건다(창 좌표의 모양이다).
fn set_region(host: HWND, w: i32, h: i32, r: i32) {
    // SAFETY: 성공한 SetWindowRgn 은 영역을 OS 가 가진다 — 실패했을 때만 우리가 지운다.
    unsafe {
        if r <= 0 {
            SetWindowRgn(host, None, true);
            return;
        }
        let d = r * 2;
        // 지름만큼 위로 넘친 둥근 사각형이라 위 두 모서리는 창 밖에서 굽는다.
        let rgn = CreateRoundRectRgn(0, -d, w + 1, h + 1, d, d);
        if SetWindowRgn(host, Some(rgn), true) == 0 {
            let _ = DeleteObject(rgn.into());
        }
    }
}

/// 호스트를 `to` 로, 컨테이너를 호스트 크기로. 보이는 넓이 = 호스트 ∩ 컨테이너라 커질 때는 안쪽 먼저, 작아질 때는 바깥 먼저 —
/// 칠하지 않은 호스트 띠가 비치지 않게.
fn place(p: &Page, to: Phys, radius: i32) -> Result<(), String> {
    let host = hwnd(p.host);
    let mut cur = RECT::default();
    // SAFETY: 우리 호스트의 크기를 읽기만 한다.
    unsafe {
        let _ = GetClientRect(host, &mut cur);
    }
    let grows = to.w > cur.right - cur.left || to.h > cur.bottom - cur.top;
    let fit = || {
        let size = PhysicalSize::new(to.w.max(1) as u32, to.h.max(1) as u32);
        p.wv
            .set_bounds(wry::Rect { position: PhysicalPosition::new(0, 0).into(), size: size.into() })
            .map_err(|e| e.to_string())
    };
    // SAFETY: 우리 호스트를 옮기기만 한다(z 는 그대로).
    let mv = || unsafe { SetWindowPos(host, None, to.x, to.y, to.w, to.h, SWP_NOACTIVATE | SWP_NOZORDER) }.map_err(com);
    if grows {
        fit()?;
        mv()?;
    } else {
        mv()?;
        fit()?;
    }
    set_region(host, to.w, to.h, radius);
    p.document.resize_view(&p.core, to.w, to.h, scale(p.top));
    Ok(())
}

// ---------------------------------------------------------------------------
// 짓기
// ---------------------------------------------------------------------------

/// 빈 페이지를 짓고 웹 메시지를 끈 뒤 처리기를 건다. **메시지를 펌프한다** — 표를 빌리지 않은 채로 부른다.
#[allow(clippy::too_many_arguments)]
fn build(sink: &Sink, id: &str, host: isize, top: isize, size: Phys, theme: Theme, bg: [u8; 3], dir: PathBuf) -> Result<Page, String> {
    let mut ctx = WebContext::new(Some(dir));
    let (nav, title) = (sink.clone(), sink.clone());
    let look = Rc::new(Cell::new((theme, bg)));
    let local = Rc::new(Cell::new(false));
    let nav_local = local.clone();
    let document = Rc::new(inspect::Document::new(sink.clone()));
    let events = document.clone();
    let asks = Asks::default();
    let (opener, page_asks) = (Opener { sink: sink.clone(), top, look: look.clone() }, asks.clone());
    let bounds = wry::Rect {
        position: PhysicalPosition::new(0, 0).into(),
        size: PhysicalSize::new(size.w.max(1) as u32, size.h.max(1) as u32).into(),
    };
    // IPC 처리기 · 커스텀 프로토콜 · 초기화 스크립트 · URL 은 넣지 않는다(부모 머리말 "불변").
    let wv = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_bounds(bounds)
        .with_visible(true)
        .with_focused(false)
        .with_devtools(true)
        // wry 기본은 꺼짐 — 끄면 Ctrl+± · Ctrl+0 · Ctrl+휠 확대가 페이지에서 죽는다(앱은 이 키를 가로채지 않는다 · `page-keys.ts`)
        .with_hotkeys_zoom(true)
        .with_background_color((bg[0], bg[1], bg[2], 255))
        .with_additional_browser_args(PAGE_BROWSER_ARGS)
        .with_navigation_handler(move |uri| {
            let ok = url::allowed(&uri) || (nav_local.get() && url::local_page(&uri));
            let url = url::clip(&uri);
            nav.send(if ok { What::LoadStart { url } } else { What::Blocked { url } });
            ok
        })
        .with_document_title_changed_handler(move |t| title.send(What::Title { title: url::clip(&t) }))
        .with_new_window_req_handler(move |uri, features| {
            let reply = popup::request(&opener, &page_asks, uri.clone(), features);
            if matches!(reply, wry::NewWindowResponse::Deny) {
                if let Some(out) = events.events.borrow_mut().as_mut() {
                    out["blockedWindow"] = serde_json::json!(crate::mcp::browser::public_url(&uri));
                }
            }
            reply
        })
        .build_as_child(&Parent(host))
        .map_err(|e| tr!(ko: "브라우저 페이지를 만들지 못했습니다: {e}", en: "Could not create the browser page: {e}"))?;
    // 여기부터는 실패해도 `page` 를 놓으면 안전하게 닫힌다.
    let page = Page {
        document,
        ctl: wv.controller(),
        core: wv.webview(),
        wv: ManuallyDrop::new(wv),
        host,
        top,
        sunk: Cell::new(false),
        look,
        committed: Rc::default(),
        local,
        inspected: Cell::new(false),
        _ctx: ctx,
    };
    // SAFETY: UI 스레드 — 방금 지은 페이지의 COM 객체다.
    unsafe {
        let s = page.core.Settings().map_err(com)?;
        // 다음 탐색부터 먹는다 — 아직 아무 데도 가지 않았다.
        s.SetIsWebMessageEnabled(false).map_err(com)?;
        s.SetAreHostObjectsAllowed(false).map_err(com)?;
        // SmartScreen 평판 검사 — 기본이 켬이지만 명시한다(이 설정이 없는 옛 런타임은 기본 그대로).
        if let Ok(s8) = s.cast::<ICoreWebView2Settings8>() {
            s8.SetIsReputationCheckingRequired(true).map_err(com)?;
        }
        super::hook::install(sink, id, top, &page.ctl, &page.core, &page.document).map_err(com)?;
        super::hook::watch_new_windows(&page.core, asks, Seat::Page { top, host, id: id.to_string() }, Some(page.document.clone())).map_err(com)?;
        whiten_on_commit(&page.core, &page.ctl, page.committed.clone()).map_err(com)?;
        set_scheme(&page.core, theme).map_err(com)?;
    }
    Ok(page)
}

/// `prefers-color-scheme` — **페이지 프로필 전체**에 걸린다(앱 웹뷰의 프로필과는 따로다).
unsafe fn set_scheme(core: &ICoreWebView2, theme: Theme) -> windows::core::Result<()> {
    let scheme = match theme {
        Theme::Dark => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
        Theme::Light => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT,
        Theme::System => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO,
    };
    core.cast::<ICoreWebView2_13>()?.Profile()?.SetPreferredColorScheme(scheme)
}

/// 문서가 뜬 뒤의 기본 바탕 — 일반 브라우저의 캔버스.
const WHITE: [u8; 3] = [255, 255, 255];

/// 기본 바탕(DefaultBackgroundColor) — 배경을 칠하지 않은 문서 뒤에 보이는 색.
///
/// # Safety
/// UI 스레드 — 살아 있는 컨트롤러.
unsafe fn set_default_bg(ctl: &ICoreWebView2Controller, rgb: [u8; 3]) -> windows::core::Result<()> {
    ctl.cast::<ICoreWebView2Controller2>()?.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { R: rgb[0], G: rgb[1], B: rgb[2], A: 255 })
}

/// 첫 문서가 커밋되면(`ContentLoading` — 새 문서가 화면을 갈아 끼우기 직전 · 오류 페이지 포함) 기본 바탕을 흰색으로 바꾸고 `committed`
/// 를 세운다. `NavigationCompleted` 는 늦다 — 오래 읽는 페이지는 그동안 앱 바탕 위에 그려진다.
///
/// # Safety
/// UI 스레드 — 아직 탐색하지 않은 웹뷰의 코어 · 컨트롤러(페이지 · 팝업).
pub(super) unsafe fn whiten_on_commit(
    core: &ICoreWebView2,
    ctl: &ICoreWebView2Controller,
    committed: Rc<Cell<bool>>,
) -> windows::core::Result<()> {
    let ctl = ctl.clone();
    let mut tok = 0i64;
    core.add_ContentLoading(
        &ContentLoadingEventHandler::create(Box::new(move |_, _| {
            if !committed.replace(true) {
                set_default_bg(&ctl, WHITE)?;
            }
            Ok(())
        })),
        &mut tok,
    )
}

/// 표에 넣는다 — 실패하면 페이지를 빌림 밖에서 놓고 그 까닭을 돌려준다.
fn insert(id: String, owner: String, page: Page) -> Result<(), String> {
    let key = (owner.clone(), id.clone(), page.host);
    let rejected = PAGES.with(|t| match t.try_borrow_mut() {
        Ok(mut t) => t.insert(id, owner, page).err().map(|(m, p)| (miss_message(m), p)),
        Err(_) => Some((busy_message(), page)),
    });
    match rejected {
        None => {
            hosts().put(&key.0, &key.1, key.2);
            Ok(())
        }
        Some((message, page)) => {
            drop(page);
            Err(message)
        }
    }
}

// ---------------------------------------------------------------------------
// 명령의 몸 — UI 스레드
// ---------------------------------------------------------------------------

/// 부른 창의 최상위 HWND(어느 스레드에서나).
pub(super) fn top_of(webview: &Webview) -> Result<isize, String> {
    webview.window().hwnd().map(|h| h.0 as isize).map_err(|e| e.to_string())
}

pub(super) fn open(app: &AppHandle, req: Open) -> Result<(), String> {
    let Open { owner, id, tile, url, rect, theme, bg, top } = req;
    if read(|t| t.contains(&id))? {
        return Err(miss_message(Miss::Exists));
    }
    if !alive(top) {
        return Err(window_gone_message());
    }
    let dir = crate::instance::web_profile_dir(app)
        .ok_or_else(|| tr!(ko: "브라우저 프로필 폴더를 정하지 못했습니다", en: "Could not resolve the browser profile folder"))?;
    let epoch = epoch_of(&owner);
    let to = to_physical(rect, scale(top));
    let host = create_host(top, to.w, to.h)?;
    let sink = Sink::new(app, &owner, &id);
    let page = match build(&sink, &id, host, top, to, theme, bg, dir) {
        Ok(p) => p,
        Err(e) => {
            destroy_host(host, top);
            return Err(e);
        }
    };
    // 짓는 사이 창이 부서졌거나 다시 읽혔다 — 새 프런트는 이 페이지를 모른다.
    if epoch_of(&owner) != epoch || !alive(top) {
        return Err(window_gone_message());
    }
    // 탐색 처리기가 첫 이동부터 보므로 탐색 전에 세운다.
    if url::local_page(&url) {
        page.local.set(true);
    }
    page.document.tile.replace(tile);
    page.wv.load_url(&url).map_err(|e| e.to_string())?;
    // 앱 페이지의 구멍이 아직 닫혀 있으니 뒤에 둔다 — 프런트가 칠한 뒤 앞으로 올린다.
    place(&page, to, 0)?;
    set_z(&page, false);
    insert(id, owner.clone(), page)?;
    ensure_subclass(top, &owner);
    Ok(())
}

pub(super) fn bounds(owner: &str, id: &str, rect: Rect, radius: f64) -> Result<(), String> {
    page(owner, id, |p| {
        let k = scale(p.top);
        place(p, to_physical(rect, k), radius_px(radius, k))
    })
}

/// 부른 창의 페이지를 모두 앞 · 뒤로. 돌려주는 값 = 그 창의 페이지가 포커스를 쥐고 있었는가.
pub(super) fn z(owner: &str, front: bool) -> Result<bool, String> {
    read(|t| {
        let list: Vec<(&str, &Page)> = t.of_window(owner).collect();
        let sunk: Vec<bool> = list.iter().map(|(_, p)| p.sunk.get()).collect();
        for (i, f) in super::z_steps(front, &sunk) {
            set_z(list[i].1, f);
        }
        list.iter().any(|(id, p)| focused_page(p.top).is_some_and(|f| f == *id))
    })
}

/// 페이지 하나를 뒤로 가라앉힌다. 돌려주는 값 = 그 페이지가 포커스를 쥐고 있었는가.
pub(super) fn sink(owner: &str, id: &str) -> Result<bool, String> {
    page(owner, id, |p| {
        p.sunk.set(true);
        if !crate::remote::browser_view::background() { p.document.stop_cast(); }
        set_z(p, false);
        Ok(focused_page(p.top).is_some_and(|f| f == id))
    })
}

pub(super) fn visible(owner: &str, id: &str, visible: bool) -> Result<bool, String> {
    let (host, core, ctl, doc, had) = read(|t| {
        let p = t.get(id, owner).map_err(miss_message)?;
        let had = !visible && focused_page(p.top).is_some_and(|f| f == id);
        if visible {
            p.document.restore_sleep.set(false);
            p.sunk.set(false);
            set_z(p, false);
            // 가라앉은 페이지는 그 밑으로 — 이 페이지의 구멍이 열렸을 때 그 페이지가 비치지 않게
            for (_, q) in t.of_window(owner).filter(|(_, q)| q.sunk.get()) {
                set_z(q, false);
            }
        }
        p.document.shown.set(visible);
        p.document.hidden_at.set((!visible).then(std::time::Instant::now));
        if !visible && !crate::remote::browser_view::background() { p.document.stop_cast(); }
        Ok::<_, String>((p.host, p.core.clone(), p.ctl.clone(), p.document.clone(), had))
    })??;
    // wry 의 set_visible(false)는 안쪽 HWND 도 숨긴다. 호스트만 숨겨야 읽을 때 컨트롤러만 켜도 그릴 수 있다.
    unsafe {
        let _ = ShowWindow(hwnd(host), if visible { SW_SHOWNA } else { SW_HIDE });
        doc.sync_visibility(&core, &ctl);
        if visible {
            wake(&core);
            ctl.SetIsVisible(true).map_err(com)?;
        } else if !doc.reading.get() && !doc.casting_hidden() {
            ctl.SetIsVisible(false).map_err(com)?;
        }
    }
    Ok(had)
}

pub(super) fn navigate(owner: &str, id: &str, url: &str) -> Result<(), String> {
    page(owner, id, |p| {
        if url::local_page(url) {
            p.local.set(true);
        }
        wake(&p.core);
        p.wv.load_url(url).map_err(|e| e.to_string())
    })
}

pub(super) fn history(owner: &str, id: &str, action: HistoryAction) -> Result<(), String> {
    page(owner, id, |p| {
        // 문서가 자동으로 깨운다고 적은 것은 Navigate 뿐이다
        wake(&p.core);
        // SAFETY: UI 스레드 — 페이지의 코어.
        unsafe {
            match action {
                HistoryAction::Back => p.core.GoBack(),
                HistoryAction::Forward => p.core.GoForward(),
                HistoryAction::Reload => p.core.Reload(),
                HistoryAction::Stop => p.core.Stop(),
            }
        }
        .map_err(com)
    })
}

pub(super) fn set_muted(owner: &str, id: &str, muted: bool) -> Result<bool, String> {
    page(owner, id, |p| {
        // SAFETY: UI 스레드 — 페이지의 코어.
        unsafe {
            let core8 = p.core.cast::<ICoreWebView2_8>().map_err(com)?;
            core8.SetIsMuted(muted).map_err(com)?;
            let mut actual = BOOL::default();
            core8.IsMuted(&mut actual).map_err(com)?;
            Ok(actual.as_bool())
        }
    })
}

pub(super) fn set_zoom(owner: &str, id: &str, factor: f64) -> Result<f64, String> {
    page(owner, id, |p| {
        if p.document.saved_zoom.get().is_some() {
            p.document.saved_zoom.set(Some(factor));
            return Ok(factor);
        }
        // SAFETY: UI 스레드 — 페이지의 컨트롤러.
        unsafe {
            p.ctl.SetZoomFactor(factor).map_err(com)?;
            let mut actual = 1.0f64;
            p.ctl.ZoomFactor(&mut actual).map_err(com)?;
            Ok(actual)
        }
    })
}

/// 바탕색 스크립트를 건다 — 답(JSON)은 `tx` 로 온다(UI 스레드의 나중 콜백).
pub(super) fn read_bg(owner: &str, id: &str, tx: tokio::sync::oneshot::Sender<String>) -> Result<(), String> {
    let tx = Mutex::new(Some(tx));
    page(owner, id, move |p| {
        // 재운 페이지는 깨우지 않는다 — 숨은 채 깨면 다시 재울 때까지 깬 채 남는다. 프런트가 다시 보일 때 읽는다.
        if is_suspended(&p.core) {
            return Err(tr!(ko: "재운 페이지입니다", en: "The page is suspended"));
        }
        p.wv
            .evaluate_script_with_callback(BG_JS, move |raw| {
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(raw);
                }
            })
            .map_err(|e| e.to_string())
    })
}

/// 앱 바탕은 첫 문서가 아직 뜨지 않은 페이지(`committed` 거짓)에만 — 뜬 페이지는 흰색 그대로다.
pub(super) fn theme(owner: &str, theme: Theme, bg: [u8; 3]) -> Result<(), String> {
    read(|t| {
        let mut scheme_set = false;
        for (_, p) in t.of_window(owner) {
            p.look.set((theme, bg));
            // SAFETY: UI 스레드 — 페이지의 컨트롤러 · 코어.
            unsafe {
                if !p.committed.get() {
                    set_default_bg(&p.ctl, bg).map_err(com)?;
                }
                if !scheme_set {
                    // 프로필 전체라 한 번이면 된다.
                    set_scheme(&p.core, theme).map_err(com)?;
                    scheme_set = true;
                }
            }
        }
        Ok(())
    })?
}

pub(super) fn focus(owner: &str, id: &str) -> Result<(), String> {
    // SAFETY: UI 스레드 — 페이지의 컨트롤러.
    page(owner, id, |p| {
        p.document.human_focus();
        unsafe { p.ctl.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }.map_err(com)
    })
}

/// blocking 일꾼에서 — UI 스레드에서 부르지 않는다. 찍은 뒤 같은 호스트가 표에 아직 있는지 다시 본다 — 그사이 닫혀 그 HWND 값이 다른
/// 창에 다시 쓰였으면 남의 그림이다.
pub(super) fn snap(owner: &str, id: &str) -> Result<Vec<u8>, String> {
    let host = hosts().get(owner, id).ok_or_else(|| miss_message(Miss::NotFound))?;
    super::snap::jpeg(host, || hosts().get(owner, id) == Some(host))
}

/// Chromium 이 페이지를 그리는 표면 창의 클래스 — 호스트 아래에 생기면 곧 첫 프레임이 선다.
const SURFACE_CLASS: &str = "Intermediate D3D Window";
/// 실측(12-08 paintprobe): 콜드 프로필은 자리에 놓은 뒤 30~62ms 에 표면 창이 생기고 그 뒤 26~35ms 에 첫 프레임 — 생긴 뒤 60ms 면 6/6 칠해져 있었다.
const SURFACE_POLL: Duration = Duration::from_millis(5);
/// 표면 창을 쓰지 않는 환경(소프트웨어 렌더링 등)에서 열기가 늦어지지 않게 — 넘기면 기다리지 않고 돌아간다.
const SURFACE_LIMIT: Duration = Duration::from_millis(300);
const SURFACE_SETTLE: Duration = Duration::from_millis(60);

/// tokio 일꾼에서 — 새 페이지의 첫 프레임이 섰다고 볼 수 있을 때까지 기다린다(구멍을 열기 전에). UI 스레드를 거치지 않고 호스트 표만 읽는다.
pub(super) async fn first_frame(owner: &str, id: &str) {
    let start = tokio::time::Instant::now();
    loop {
        // 표는 이 문장 안에서 놓는다 — await 너머로 쥐지 않는다.
        let Some(host) = hosts().get(owner, id) else { return };
        if has_surface(host) {
            tokio::time::sleep(SURFACE_SETTLE).await;
            return;
        }
        if start.elapsed() >= SURFACE_LIMIT {
            return;
        }
        tokio::time::sleep(SURFACE_POLL).await;
    }
}

fn has_surface(host: isize) -> bool {
    unsafe extern "system" fn visit(h: HWND, lp: LPARAM) -> BOOL {
        let mut buf = [0u16; 64];
        // SAFETY: 자손 창의 클래스 이름을 읽기만 한다.
        let n = unsafe { GetClassNameW(h, &mut buf) } as usize;
        if String::from_utf16_lossy(&buf[..n]) == SURFACE_CLASS {
            // SAFETY: lp 는 아래 `found` 의 주소 — EnumChildWindows 가 돌아오기 전까지만 쓴다.
            unsafe { *(lp.0 as *mut bool) = true };
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut found = false;
    // SAFETY: 자손 창을 훑기만 한다(어느 스레드에서나) — 죽은 핸들이면 아무것도 찾지 않는다.
    unsafe {
        let _ = EnumChildWindows(Some(hwnd(host)), Some(visit), LPARAM(&mut found as *mut bool as isize));
    }
    found
}

/// 주인 페이지가 아직 있는가 — 팝업을 짓는 사이(메시지 펌프)에 닫혔을 수 있다.
pub(super) fn has_page(owner: &str, id: &str) -> bool {
    read(|t| t.get(id, owner).is_ok()).unwrap_or(false)
}

/// 페이지 프로필(모든 페이지 · 팝업이 같이 쓴다)의 사이트 데이터를 WebView2 에 지우게 한다 — 답은 `tx` 로. 열린 페이지가 없으면 `false`
/// (부른 쪽이 프로필 폴더를 지운다).
pub(super) fn clear_data(tx: tokio::sync::oneshot::Sender<Result<(), String>>) -> Result<bool, String> {
    // 프로필 일이라 어느 페이지든 되지만, 재운 페이지에서 될지는 문서에 없어 깬 페이지를 먼저 고른다
    let pick = |t: &Table<Page>| {
        let first = t.all().next().map(|(_, p)| p.core.clone());
        t.all().map(|(_, p)| &p.core).find(|c| !is_suspended(c)).cloned().or(first)
    };
    let Some(core) = read(pick)? else {
        return Ok(false);
    };
    // SAFETY: UI 스레드 — 페이지의 코어.
    unsafe {
        let profile = core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()).and_then(|p| p.cast::<ICoreWebView2Profile2>());
        let done = ClearBrowsingDataCompletedHandler::create(Box::new(move |r| {
            let _ = tx.send(r.map_err(com));
            Ok(())
        }));
        profile.and_then(|p| p.ClearBrowsingDataAll(&done)).map_err(com)?;
    }
    Ok(true)
}

/// 그 창의 앱 페이지가 키보드를 쥐고 있는가 — 포커스 HWND 가 창 안이고 어느 페이지 호스트 밑도 아니다. 표를 못 읽으면 `false`.
fn app_holds_focus(top: isize) -> bool {
    // SAFETY: UI 스레드 — 포커스 HWND 와 부모 관계를 읽기만 한다.
    unsafe {
        let f = GetFocus();
        if f.0.is_null() || f == hwnd(top) || !IsChild(hwnd(top), f).as_bool() {
            return false;
        }
        let in_page = |host: isize| f == hwnd(host) || IsChild(hwnd(host), f).as_bool();
        read(|t| !t.all().any(|(_, p)| p.top == top && in_page(p.host))).unwrap_or(false)
    }
}

/// 부른 창의 앱 페이지로 키보드 포커스(어느 스레드에서나 — `with_webview` 가 UI 스레드로 미룬다).
/// 경고: 앱 페이지가 이미 쥐고 있으면 부르지 않는다 — 쥔 웹뷰에 MoveFocus 를 또 부르면 앱 문서에 `blur` → `focus` 가 튄다. 한 키에
/// 뒤로 보내기(`web_tile_z`)와 프런트의 요청이 겹쳐, 창 `blur` 에 닫히는 세션 목록이 열리자마자 닫혔다.
pub(super) fn focus_app(webview: &Webview) -> Result<(), String> {
    let top = top_of(webview).ok();
    webview
        .with_webview(move |pw| {
            if top.is_some_and(app_holds_focus) {
                return;
            }
            // SAFETY: with_webview 콜백은 UI 스레드에서 돈다 — 그 창의 컨트롤러다.
            let _ = unsafe { pw.controller().MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) };
        })
        .map_err(|e| e.to_string())
}

/// 페이지가 스스로 가져간 포커스를 앱 페이지로 돌린다.
/// 경고: 대화 상자가 닫힐 때는 실제 포커스가 앱에 있는데 GotFocus 만 온다. 그대로 두면 다음에 사람이 그 페이지를 눌러도 사건이 오지 않는다.
/// 페이지에 실제 포커스를 한 번 주고 거둬야 LostFocus 가 온다.
pub(super) fn return_focus(webview: &Webview, owner: String, id: String) {
    let _ = webview.with_webview(move |pw| {
        let _ = page(&owner, &id, |p| unsafe { p.ctl.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }.map_err(com));
        // SAFETY: with_webview 콜백은 UI 스레드에서 돈다 — 그 창의 컨트롤러다.
        let _ = unsafe { pw.controller().MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) };
    });
}

pub(super) fn devtools(owner: &str, id: &str) -> Result<(), String> {
    page(owner, id, |p| {
        p.inspected.set(true);
        wake(&p.core);
        // SAFETY: UI 스레드 — 페이지의 코어.
        unsafe { p.core.OpenDevToolsWindow() }.map_err(com)
    })
}

/// 재웠는가(`IsSuspended`) — 이 기능이 없는 런타임이면 `false`.
fn is_suspended(core: &ICoreWebView2) -> bool {
    let mut s = BOOL::default();
    // SAFETY: UI 스레드 — 페이지의 코어. 값을 읽기만 한다.
    core.cast::<ICoreWebView2_3>().is_ok_and(|c| unsafe { c.IsSuspended(&mut s) }.is_ok() && s.as_bool())
}

/// 재운 페이지를 깨운다(`Resume`) — 깬 페이지에는 아무것도 하지 않는다.
fn wake(core: &ICoreWebView2) {
    if is_suspended(core) {
        // SAFETY: UI 스레드 — 페이지의 코어.
        let _ = core.cast::<ICoreWebView2_3>().map(|c| unsafe { c.Resume() });
    }
}

/// 숨은 페이지를 재운다(WebView2 `TrySuspend` — Edge 의 절전 탭). 돌려주는 값 = 요청을 걸었는가 — 걸었으면 결과(`isSuccessful`)는 `tx` 로
/// 온다. 다시 보이면(`visible`) 깬다.
/// 경고: 보이는 페이지(컨트롤러 `IsVisible`)에는 TrySuspend 가 `ERROR_INVALID_STATE` 로 실패한다 — 가라앉기만 한 페이지도 보이는 채다.
pub(super) fn suspend(owner: &str, id: &str, tx: tokio::sync::oneshot::Sender<bool>) -> Result<bool, String> {
    page(owner, id, move |p| {
        if p.inspected.get() || p.document.reading.get() || p.document.suspending.get() || p.document.casting_hidden() {
            return Ok(false);
        }
        // SAFETY: UI 스레드 — 페이지의 컨트롤러 · 코어.
        unsafe {
            let mut shown = BOOL::default();
            p.ctl.IsVisible(&mut shown).map_err(com)?;
            if shown.as_bool() {
                return Ok(false);
            }
            let Ok(core3) = p.core.cast::<ICoreWebView2_3>() else { return Ok(false) };
            if is_suspended(&p.core) {
                let _ = tx.send(true);
                return Ok(true);
            }
            // 프런트도 거르지만 소리 사건이 오기 전일 수 있다
            let mut playing = BOOL::default();
            if let Ok(core8) = p.core.cast::<ICoreWebView2_8>() {
                if core8.IsDocumentPlayingAudio(&mut playing).is_ok() && playing.as_bool() {
                    return Ok(false);
                }
            }
            let doc = p.document.clone();
            let done = TrySuspendCompletedHandler::create(Box::new(move |r, ok| {
                doc.suspending.set(false);
                let _ = tx.send(r.is_ok() && ok);
                Ok(())
            }));
            p.document.suspending.set(true);
            if let Err(e) = core3.TrySuspend(&done) {
                p.document.suspending.set(false);
                return Err(com(e));
            }
        }
        Ok(true)
    })
}

/// 돌려주는 값 = 닫은 페이지가 포커스를 쥐고 있었는가.
pub(super) fn close(owner: &str, id: &str) -> Result<bool, String> {
    let page = write(|t| t.remove(id, owner))?.map_err(miss_message)?;
    hosts().remove(owner, id);
    let (top, had) = (page.top, focused_page(page.top).is_some_and(|f| f == id));
    popup::close_for(owner, Some(id));
    drop(page);
    release_if_idle(top);
    Ok(had)
}

/// 돌려주는 값 = 그 창의 페이지가 포커스를 쥐고 있었는가.
pub(super) fn close_window(owner: &str) -> bool {
    let Ok(pages) = write(|t| t.take_window(owner)) else {
        return false;
    };
    hosts().remove_window(owner);
    let tops: HashSet<isize> = pages.iter().map(|p| p.top).collect();
    let had = tops.iter().any(|t| focused_page(*t).is_some());
    popup::close_for(owner, None);
    drop(pages);
    for top in tops {
        release_if_idle(top);
    }
    had
}

/// 창 파괴 · 다시 읽기 — 그 창의 페이지를 닫고, 짓고 있던 것은 버리게 세대를 올린다.
pub(super) fn forget_window(label: &str) {
    bump_epoch(label);
    // 표를 빌린 채 다시 들어왔으면(드묾) 이벤트 고리에서 한 번 더.
    if write(|_| ()).is_err() {
        if let Some(app) = super::app() {
            let label = label.to_string();
            let _ = app.run_on_main_thread(move || {
                close_window(&label);
            });
        }
        return;
    }
    close_window(label);
}

pub(super) fn close_all() {
    let pages = write(|t| t.take_all()).unwrap_or_default();
    hosts().clear();
    let tops: HashSet<isize> = pages.iter().map(|p| p.top).collect();
    popup::close_all();
    drop(pages);
    for top in tops {
        release_if_idle(top);
    }
}

// ---------------------------------------------------------------------------
// 창 서브클래스 — WM_MOVE · WM_ACTIVATE · WM_DESTROY
// ---------------------------------------------------------------------------

fn ensure_subclass(top: isize, owner: &str) {
    let fresh = SUBCLASSED.with(|s| s.try_borrow_mut().map(|mut s| s.insert(top, owner.to_string()).is_none()).unwrap_or(false));
    if !fresh {
        return;
    }
    // wry 의 서브클래스보다 나중에 걸어 먼저 돈다.
    // SAFETY: 살아 있는 우리 창에 우리 프로시저를 건다 — WM_NCDESTROY · 마지막 페이지에서 뗀다.
    let ok = unsafe { SetWindowSubclass(hwnd(top), Some(top_proc), SUBCLASS_ID, 0) }.as_bool();
    if !ok {
        SUBCLASSED.with(|s| {
            if let Ok(mut s) = s.try_borrow_mut() {
                s.remove(&top);
            }
        });
    }
}

/// 그 창에 페이지가 하나도 없으면 서브클래스와 포커스 기록을 걷는다.
fn release_if_idle(top: isize) {
    let idle = read(|t| !t.all().any(|(_, p)| p.top == top)).unwrap_or(false);
    if !idle {
        return;
    }
    let was = SUBCLASSED.with(|s| s.try_borrow_mut().map(|mut s| s.remove(&top).is_some()).unwrap_or(false));
    if was && alive(top) {
        // SAFETY: 우리가 건 서브클래스를 뗀다(자기 프로시저 안에서 불러도 된다).
        unsafe {
            let _ = RemoveWindowSubclass(hwnd(top), Some(top_proc), SUBCLASS_ID);
        }
    }
    forget_focus(top);
}

fn forget_focus(top: isize) {
    FOCUSED.with(|f| {
        if let Ok(mut f) = f.try_borrow_mut() {
            f.remove(&top);
        }
    });
    AT_DEACTIVATE.with(|f| {
        if let Ok(mut f) = f.try_borrow_mut() {
            f.remove(&top);
        }
    });
}

/// wry 는 창 직속 웹뷰에만 창 이동을 알린다 — IME 후보 창 · `<select>` 팝업 · `screenX` 가 페이지 몫도 필요하다.
fn notify_moved(top: isize) {
    let _ = read(|t| {
        for (_, p) in t.all().filter(|(_, p)| p.top == top) {
            // SAFETY: UI 스레드 — 페이지의 컨트롤러.
            let _ = unsafe { p.ctl.NotifyParentWindowPositionChanged() };
        }
    });
}

/// wry 의 서브클래스는 창이 포커스를 받으면 앱 페이지로 옮긴다 — Alt+Tab 으로 돌아오면 페이지가 포커스를 잃는다. 비활성 순간 쥐고 있던
/// 페이지를 적어 두고 다시 활성화되면(클릭 활성화는 클릭이 정한다) 늦게 돌려준다.
fn on_activate(top: isize, state: u32) {
    match state {
        WA_INACTIVE => {
            let had = focused_page(top);
            AT_DEACTIVATE.with(|f| {
                if let Ok(mut f) = f.try_borrow_mut() {
                    match had {
                        Some(id) => f.insert(top, id),
                        None => f.remove(&top),
                    };
                }
            });
        }
        WA_ACTIVE => {
            let Some(id) = AT_DEACTIVATE.with(|f| f.try_borrow().ok().and_then(|f| f.get(&top).cloned())) else {
                return;
            };
            let Some(app) = super::app().cloned() else { return };
            std::thread::spawn(move || {
                std::thread::sleep(REFOCUS_DELAY);
                let _ = app.run_on_main_thread(move || refocus(top, &id));
            });
        }
        _ => {}
    }
}

fn refocus(top: isize, id: &str) {
    let _ = read(|t| {
        if let Some((_, p)) = t.all().find(|(pid, p)| *pid == id && p.top == top) {
            // SAFETY: UI 스레드 — 페이지의 컨트롤러.
            let _ = unsafe { p.ctl.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) };
        }
    });
}

/// 창이 부서지기 시작했다(자식은 아직 산다) — 그 창의 페이지를 지금 닫는다.
fn forget_top(top: isize) {
    let label = SUBCLASSED.with(|s| s.try_borrow().ok().and_then(|s| s.get(&top).cloned()));
    if let Some(label) = label {
        forget_window(&label);
    }
}

unsafe extern "system" fn top_proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
    let top = h.0 as isize;
    match msg {
        WM_MOVE | WM_MOVING => notify_moved(top),
        WM_ACTIVATE => on_activate(top, (wp.0 & 0xFFFF) as u32),
        WM_DESTROY => forget_top(top),
        WM_NCDESTROY => {
            let _ = RemoveWindowSubclass(h, Some(top_proc), SUBCLASS_ID);
            SUBCLASSED.with(|s| {
                if let Ok(mut s) = s.try_borrow_mut() {
                    s.remove(&top);
                }
            });
            forget_focus(top);
        }
        _ => {}
    }
    DefSubclassProc(h, msg, wp, lp)
}

#[cfg(test)]
mod tests {
    use super::PAGE_BROWSER_ARGS;

    /// 페이지 인자는 wry 기본을 통째로 갈아 끼운다 — SmartScreen 을 끄는 낱말이 다시 들어오면 안 된다.
    #[test]
    fn page_args_keep_smartscreen_on() {
        assert!(!PAGE_BROWSER_ARGS.contains("SmartScreen"), "{PAGE_BROWSER_ARGS}");
        assert!(!PAGE_BROWSER_ARGS.contains("autoplay"), "{PAGE_BROWSER_ARGS}");
        assert_eq!(PAGE_BROWSER_ARGS, "--disable-features=msWebOOUI,msPdfOOUI --force-color-profile=srgb");
    }
}
