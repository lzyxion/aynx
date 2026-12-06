//! 페이지 WebView2 의 사건 처리기 — wry 가 주지 않는 것(주소 · 기록 · 이동 결과 · 포커스 · 렌더러 죽음 · 사이트 권한 · 앱 단축키 · 새 창이
//! 사람이 연 것인지 · `window.close()`). Windows 전용. 권한 · 새 창 · 닫기 처리기는 팝업(`popup.rs`)에도 건다.
//!
//! - 처리기는 UI 스레드에서 불리고 **표(`win.rs` 의 PAGES)를 빌리지 않는다** — 페이지를 닫는 중(`Close`)에도 포커스 사건이 다시 들어온다.
//!   포커스 기록은 `win::set_focused` 의 따로 된 칸만 만진다.
//! - 사이트 권한(카메라 · 마이크 · 위치 · 알림 · 클립보드 읽기 …)은 **모두 거절**한다(사용자 결정). wry 의 클립보드 허용 처리기는 걸지 않았다
//!   (`with_clipboard` 기본 끔).
//! - 이동이 끝나면(성공 · 실패 · 204 · 다운로드로 바뀐 이동 · 중지 모두) 그때의 `Source` 로 주소를 다시 알린다 — `loadStart` 가 주소 칸을
//!   가려던 주소로 바꿔 두었는데, 페이지가 옮겨 가지 않은 끝에는 SourceChanged 가 오지 않는다. 실패는 Chromium 오류 페이지 그대로다(사용자
//!   결정). 다운로드는 듣지도 손대지도 않는다(기본 = 받기 폴더).

use std::cell::Cell;
use std::rc::Rc;

use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    take_pwstr, AcceleratorKeyPressedEventHandler, FocusChangedEventHandler, HistoryChangedEventHandler,
    NavigationCompletedEventHandler, NavigationStartingEventHandler, NewWindowRequestedEventHandler, PermissionRequestedEventHandler,
    ProcessFailedEventHandler, SourceChangedEventHandler, WindowCloseRequestedEventHandler,
};
use windows::core::{BOOL, PWSTR};
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VIRTUAL_KEY, VK_CONTROL, VK_MENU, VK_SHIFT};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};

use super::popup::{Asks, Seat};
use super::{keys, url, Sink, What};

/// # Safety
/// UI 스레드에서만 — 컨트롤러 · 코어는 그 스레드의 살아 있는 COM 객체여야 한다.
pub(super) unsafe fn install(
    sink: &Sink,
    id: &str,
    top: isize,
    ctl: &ICoreWebView2Controller,
    core: &ICoreWebView2,
) -> windows::core::Result<()> {
    let mut tok = 0i64;

    let (s, page) = (sink.clone(), id.to_string());
    ctl.add_GotFocus(
        &FocusChangedEventHandler::create(Box::new(move |_, _| {
            super::win::set_focused(top, &page, true);
            s.send(What::Focus { focused: true });
            Ok(())
        })),
        &mut tok,
    )?;
    let (s, page) = (sink.clone(), id.to_string());
    ctl.add_LostFocus(
        &FocusChangedEventHandler::create(Box::new(move |_, _| {
            super::win::set_focused(top, &page, false);
            s.send(What::Focus { focused: false });
            Ok(())
        })),
        &mut tok,
    )?;

    // 탐색 처리기가 못 보는 같은 문서 안 이동(`pushState`)도 여기로 온다.
    let s = sink.clone();
    core.add_SourceChanged(
        &SourceChangedEventHandler::create(Box::new(move |wv, _| {
            if let Some(wv) = wv {
                send_source(&s, &wv);
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let s = sink.clone();
    core.add_HistoryChanged(
        &HistoryChangedEventHandler::create(Box::new(move |wv, _| {
            if let Some(wv) = wv {
                let (mut back, mut forward) = (BOOL::default(), BOOL::default());
                wv.CanGoBack(&mut back)?;
                wv.CanGoForward(&mut forward)?;
                s.send(What::History { back: back.as_bool(), forward: forward.as_bool() });
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let last = Rc::new(LastNav::default());
    let l = last.clone();
    core.add_NavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut id = 0u64;
                args.NavigationId(&mut id)?;
                l.start(id);
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let s = sink.clone();
    core.add_NavigationCompleted(
        &NavigationCompletedEventHandler::create(Box::new(move |wv, args| {
            let Some(args) = args else { return Ok(()) };
            let (mut ok, mut status, mut id) = (BOOL::default(), COREWEBVIEW2_WEB_ERROR_STATUS::default(), 0u64);
            args.IsSuccess(&mut ok)?;
            args.WebErrorStatus(&mut status)?;
            args.NavigationId(&mut id)?;
            if let (true, Some(wv)) = (last.end(id), wv.as_ref()) {
                send_source(&s, wv);
            }
            s.send(What::LoadEnd { success: ok.as_bool(), error_status: status.0 });
            Ok(())
        })),
        &mut tok,
    )?;

    // 다시 읽지 않는다 — 죽은 화면과 [다시 읽기]는 프런트가 그린다.
    let s = sink.clone();
    core.add_ProcessFailed(
        &ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            args.ProcessFailedKind(&mut kind)?;
            let reason = match kind {
                COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => "browserExited",
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => "rendererExited",
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => "rendererUnresponsive",
                // iframe 렌더러 · GPU · 유틸리티 — WebView2 가 스스로 다시 띄우거나 페이지 일부만 죽는다.
                _ => return Ok(()),
            };
            s.send(What::Crashed { reason });
            Ok(())
        })),
        &mut tok,
    )?;

    deny_permissions(core)?;
    accelerators(sink, ctl)
}

/// 지금 페이지의 주소를 `url` 로.
fn send_source(s: &Sink, wv: &ICoreWebView2) {
    let mut p = PWSTR::null();
    // SAFETY: UI 스레드의 처리기 안 — 사건을 보낸 코어다.
    if unsafe { wv.Source(&mut p) }.is_ok() {
        s.send(What::Url { url: url::clip(&take_pwstr(p)) });
    }
}

/// 가장 늦게 시작한 이동(순수) — 이동 id 는 리디렉트에도 같다. 다음 이동에 밀려난 앞 이동의 끝에는 주소를 알리지 않는다: 그때의
/// `Source` 는 아직 옛 페이지라 새 이동이 `loadStart` 로 바꿔 둔 주소 칸을 되돌린다.
#[derive(Debug, Default)]
pub(super) struct LastNav(Cell<Option<u64>>);

impl LastNav {
    pub(super) fn start(&self, id: u64) {
        self.0.set(Some(id));
    }

    /// `true` = 지금 이동의 끝(시작을 못 본 끝도) — 주소를 알린다.
    pub(super) fn end(&self, id: u64) -> bool {
        if self.0.get().is_some_and(|last| last != id) {
            return false;
        }
        self.0.set(None);
        true
    }
}

/// 페이지 · 팝업 모두.
///
/// # Safety
/// UI 스레드에서만.
pub(super) unsafe fn deny_permissions(core: &ICoreWebView2) -> windows::core::Result<()> {
    let mut tok = 0i64;
    core.add_PermissionRequested(
        &PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
            }
            Ok(())
        })),
        &mut tok,
    )
}

/// 새 창 요청이 사람이 연 것인지 적어 둔다 — `popup::Asks` 가 꺼낸다. wry 의 처리기는 판정을 사건 뒤로 미루므로(지연) 지은 뒤에 걸어도
/// 같은 사건에서 이 기록이 먼저 선다. `IsUserInitiated` 만으로는 모자라 그 순간의 실제 입력도 본다(`popup::human`).
///
/// # Safety
/// UI 스레드에서만.
pub(super) unsafe fn watch_new_windows(core: &ICoreWebView2, asks: Asks, seat: Seat) -> windows::core::Result<()> {
    let mut tok = 0i64;
    core.add_NewWindowRequested(
        &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut p = PWSTR::null();
            args.Uri(&mut p)?;
            let mut user = BOOL::default();
            args.IsUserInitiated(&mut user)?;
            // 사건 안에서 잰다 — 판정(wry 의 클로저)은 메시지 하나 뒤다.
            asks.put(take_pwstr(p), user.as_bool() && super::popup::human(&super::popup::sense(&seat)));
            Ok(())
        })),
        &mut tok,
    )
}

/// `window.close()` — wry 는 컨테이너만 부순다. 팝업 창을 닫는다(표에서 놓기는 그 창 프로시저가 한다).
///
/// # Safety
/// UI 스레드에서만.
pub(super) unsafe fn close_requests(core: &ICoreWebView2, popup: isize) -> windows::core::Result<()> {
    let mut tok = 0i64;
    core.add_WindowCloseRequested(
        &WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
            let _ = PostMessageW(Some(super::win::hwnd(popup)), WM_CLOSE, WPARAM(0), LPARAM(0));
            Ok(())
        })),
        &mut tok,
    )
}

/// 앱 단축키를 창에 넘긴다 — 창의 집합(`keys.rs`)에 든 조합만 페이지에서 빼앗고, 나머지는 페이지 · 브라우저 기본 키로 간다.
/// 반복(누르고 있기)도 넘긴다 — 타일 크기 조절이 키 반복으로 이어진다.
///
/// # Safety
/// UI 스레드에서만.
unsafe fn accelerators(sink: &Sink, ctl: &ICoreWebView2Controller) -> windows::core::Result<()> {
    let mut tok = 0i64;
    let s = sink.clone();
    ctl.add_AcceleratorKeyPressed(
        &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            args.KeyEventKind(&mut kind)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                return Ok(());
            }
            let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
            args.PhysicalKeyStatus(&mut status)?;
            let Some(code) = keys::code_of(status.ScanCode, status.IsExtendedKey.as_bool()) else { return Ok(()) };
            // 처리기는 그 키 메시지를 꺼낸 UI 스레드에서 돈다 — 그때의 수식 키 상태다.
            let down = |vk: VIRTUAL_KEY| GetKeyState(i32::from(vk.0)) < 0;
            let mods = keys::Mods { ctrl: down(VK_CONTROL), alt: down(VK_MENU), shift: down(VK_SHIFT) };
            let Some(combo) = keys::combo(mods, code) else { return Ok(()) };
            if keys::takes(&s.window, &combo) {
                args.SetHandled(true)?;
                s.send(What::Key { combo });
            }
            Ok(())
        })),
        &mut tok,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_current_navigation_reports_its_address() {
        let n = LastNav::default();
        n.start(1);
        n.start(1); // 리디렉트
        assert!(n.end(1));
        assert!(n.end(1), "시작을 못 본 끝도 알린다");
    }

    #[test]
    fn a_superseded_navigation_keeps_quiet() {
        let n = LastNav::default();
        n.start(2);
        n.start(3);
        assert!(!n.end(2), "옛 페이지의 주소로 새 이동의 주소 칸을 되돌리지 않는다");
        assert!(n.end(3));
    }
}
