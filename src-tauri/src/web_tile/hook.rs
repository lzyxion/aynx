//! 페이지 WebView2 의 사건 처리기 — wry 가 주지 않는 것(주소 · 기록 · 이동 결과 · 포커스 · 렌더러 죽음 · 사이트 권한 · 앱 단축키 · 페이지
//! 아이콘 · 새 창이 사람이 연 것인지 · `window.close()`). Windows 전용. 권한 · 새 창 · 닫기 처리기는 팝업(`popup.rs`)에도 건다.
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
    take_pwstr, AcceleratorKeyPressedEventHandler, FaviconChangedEventHandler, FocusChangedEventHandler, GetFaviconCompletedHandler,
    HistoryChangedEventHandler, IsDocumentPlayingAudioChangedEventHandler, IsMutedChangedEventHandler, NavigationCompletedEventHandler,
    NavigationStartingEventHandler, NewWindowRequestedEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler,
    SourceChangedEventHandler, WindowCloseRequestedEventHandler, ZoomFactorChangedEventHandler,
};
use windows::core::{Interface, BOOL, PWSTR};
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, VIRTUAL_KEY, VK_CONTROL, VK_LBUTTON, VK_MBUTTON, VK_MENU, VK_RBUTTON, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};

use super::popup::{Asks, Seat};
use super::{keys, url, Sink, What};

/// 사람이 지금 마우스를 누르고 있는가. 앱이 CDP 로 보낸 클릭은 여기 잡히지 않는다.
fn pressing() -> bool {
    // SAFETY: 단추 상태를 읽기만 한다.
    [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].iter().any(|k| unsafe { GetAsyncKeyState(i32::from(k.0)) } < 0)
}

/// # Safety
/// UI 스레드에서만 — 컨트롤러 · 코어는 그 스레드의 살아 있는 COM 객체여야 한다.
pub(super) unsafe fn install(
    sink: &Sink,
    id: &str,
    top: isize,
    ctl: &ICoreWebView2Controller,
    core: &ICoreWebView2,
    document: &Rc<super::win::inspect::Document>,
) -> windows::core::Result<()> {
    let mut tok = 0i64;

    let (s, page, doc) = (sink.clone(), id.to_string(), document.clone());
    ctl.add_GotFocus(
        &FocusChangedEventHandler::create(Box::new(move |_, _| {
            if doc.keeps_app() && !pressing() {
                if !doc.returning.replace(true) {
                    s.return_focus();
                }
                return Ok(());
            }
            super::win::set_focused(top, &page, true);
            doc.human_focus();
            s.send(What::Focus { focused: true });
            Ok(())
        })),
        &mut tok,
    )?;
    let (s, page, doc) = (sink.clone(), id.to_string(), document.clone());
    ctl.add_LostFocus(
        &FocusChangedEventHandler::create(Box::new(move |_, _| {
            doc.returning.set(false);
            super::win::set_focused(top, &page, false);
            s.send(What::Focus { focused: false });
            Ok(())
        })),
        &mut tok,
    )?;

    // 탐색 처리기가 못 보는 같은 문서 안 이동(`pushState`)도 여기로 온다.
    let s = sink.clone();
    let doc = document.clone();
    core.add_SourceChanged(
        &SourceChangedEventHandler::create(Box::new(move |wv, _| {
            doc.changed();
            if let Some(wv) = wv {
                send_source(&s, &wv);
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let s = sink.clone();
    let doc = document.clone();
    core.add_HistoryChanged(
        &HistoryChangedEventHandler::create(Box::new(move |wv, _| {
            if let Some(wv) = wv {
                let (mut back, mut forward) = (BOOL::default(), BOOL::default());
                wv.CanGoBack(&mut back)?;
                wv.CanGoForward(&mut forward)?;
                doc.history.set((back.as_bool(), forward.as_bool()));
                s.send(What::History { back: back.as_bool(), forward: forward.as_bool() });
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let last = Rc::new(LastNav::default());
    let l = last.clone();
    let doc = document.clone();
    core.add_NavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut id = 0u64;
                args.NavigationId(&mut id)?;
                l.start(id);
                let mut kind = COREWEBVIEW2_NAVIGATION_KIND_NEW_DOCUMENT;
                let _ = args.cast::<ICoreWebView2NavigationStartingEventArgs3>().and_then(|a| a.NavigationKind(&mut kind));
                doc.start(id, kind == COREWEBVIEW2_NAVIGATION_KIND_BACK_OR_FORWARD);
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let s = sink.clone();
    let doc = document.clone();
    core.add_ContentLoading(
        &webview2_com::ContentLoadingEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut id = 0;
                args.NavigationId(&mut id)?;
                doc.commit(id);
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let doc = document.clone();
    core.add_NavigationCompleted(
        &NavigationCompletedEventHandler::create(Box::new(move |wv, args| {
            let Some(args) = args else { return Ok(()) };
            let (mut ok, mut status, mut id) = (BOOL::default(), COREWEBVIEW2_WEB_ERROR_STATUS::default(), 0u64);
            args.IsSuccess(&mut ok)?;
            args.WebErrorStatus(&mut status)?;
            args.NavigationId(&mut id)?;
            if let (true, Some(wv)) = (last.end(id), wv.as_ref()) {
                doc.finish(id);
                send_source(&s, wv);
            }
            s.send(What::LoadEnd { success: ok.as_bool(), error_status: status.0 });
            Ok(())
        })),
        &mut tok,
    )?;

    // 다시 읽지 않는다 — 죽은 화면과 [다시 읽기]는 프런트가 그린다.
    let s = sink.clone();
    let doc = document.clone();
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
            doc.invalidate();
            s.send(What::Crashed { reason });
            Ok(())
        })),
        &mut tok,
    )?;

    deny_permissions(core)?;
    favicons(sink, core)?;
    audio(sink, core)?;
    zoom(sink, ctl, document.clone())?;
    accelerators(sink, ctl)
}

/// 아이콘 한 장의 한도 — 넘으면 아이콘이 없는 것으로 친다(사건 몸이 커지지 않게).
const FAVICON_MAX: usize = 256 * 1024;
const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";

/// 사건 `favicon` 의 `png`(순수) — PNG 가 아니거나 비었으면 빈 글자.
pub(super) fn favicon_body(bytes: Option<&[u8]>) -> String {
    match bytes {
        Some(b) if b.len() > PNG_MAGIC.len() && b.starts_with(PNG_MAGIC) => data_encoding::BASE64.encode(b),
        _ => String::new(),
    }
}

/// 스트림을 처음부터 끝까지 — `max` 를 넘거나 읽지 못하면 `None`.
///
/// # Safety
/// 살아 있는 스트림.
unsafe fn read_stream(stream: &IStream, max: usize) -> Option<Vec<u8>> {
    stream.Seek(0, STREAM_SEEK_SET, None).ok()?;
    let mut out = Vec::new();
    let mut buf = [0u8; 16 * 1024];
    loop {
        let mut n = 0u32;
        if stream.Read(buf.as_mut_ptr().cast(), buf.len() as u32, Some(&mut n)).is_err() {
            return None;
        }
        if n == 0 {
            return Some(out);
        }
        out.extend_from_slice(&buf[..n as usize]);
        if out.len() > max {
            return None;
        }
    }
}

/// 페이지 아이콘을 사건 `favicon` 으로 — 브라우저가 이미 받아 둔 그림을 PNG 로 꺼낸다(앱이 사이트에 따로 요청하지 않는다). 아이콘 주소는
/// 프런트로 보내지 않는다. 페이지에만 건다(팝업에는 없다).
///
/// # Safety
/// UI 스레드에서만.
unsafe fn favicons(sink: &Sink, core: &ICoreWebView2) -> windows::core::Result<()> {
    // 이 인터페이스가 없는 옛 런타임에서는 아이콘 없이 간다.
    let Ok(core) = core.cast::<ICoreWebView2_15>() else { return Ok(()) };
    let mut tok = 0i64;
    let s = sink.clone();
    core.add_FaviconChanged(
        &FaviconChangedEventHandler::create(Box::new(move |wv, _| {
            let Some(wv) = wv else { return Ok(()) };
            // 그림은 늦게 온다 — 어느 페이지의 아이콘인지는 지금 적어 둔다.
            let mut p = PWSTR::null();
            wv.Source(&mut p)?;
            let page = url::clip(&take_pwstr(p));
            let wv = wv.cast::<ICoreWebView2_15>()?;
            let mut p = PWSTR::null();
            wv.FaviconUri(&mut p)?;
            // 새 문서마다 빈 주소로 한 번 온 뒤 제 아이콘으로 다시 온다. 빈 주소일 때 GetFavicon 은 브라우저의 기본 지구본 그림을 준다 —
            // 그것을 사이트 아이콘으로 담지 않게 꺼내지 않는다.
            if take_pwstr(p).is_empty() {
                s.send(What::Favicon { url: page, png: String::new() });
                return Ok(());
            }
            let s = s.clone();
            wv.GetFavicon(
                COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG,
                &GetFaviconCompletedHandler::create(Box::new(move |res, stream| {
                    let bytes = match (res, stream) {
                        (Ok(()), Some(stream)) => read_stream(&stream, FAVICON_MAX),
                        _ => None,
                    };
                    s.send(What::Favicon { url: page, png: favicon_body(bytes.as_deref()) });
                    Ok(())
                })),
            )
        })),
        &mut tok,
    )
}

/// 지금 페이지의 주소를 `url` 로.
fn send_source(s: &Sink, wv: &ICoreWebView2) {
    let mut p = PWSTR::null();
    // SAFETY: UI 스레드의 처리기 안 — 사건을 보낸 코어다.
    if unsafe { wv.Source(&mut p) }.is_ok() {
        s.send(What::Url { url: url::clip(&take_pwstr(p)) });
    }
}

fn send_audio(s: &Sink, wv: &ICoreWebView2_8) {
    let (mut playing, mut muted) = (BOOL::default(), BOOL::default());
    // SAFETY: UI 스레드의 처리기 안 — 사건을 보낸 코어다.
    if unsafe { wv.IsDocumentPlayingAudio(&mut playing) }.is_ok() && unsafe { wv.IsMuted(&mut muted) }.is_ok() {
        s.send(What::Audio { playing: playing.as_bool(), muted: muted.as_bool() });
    }
}

/// 페이지의 소리 재생 · 음소거 상태를 사건 `audio` 로(표 `PAGES` 는 빌리지 않는다).
///
/// # Safety
/// UI 스레드에서만.
unsafe fn audio(sink: &Sink, core: &ICoreWebView2) -> windows::core::Result<()> {
    // 이 인터페이스가 없는 옛 런타임에서는 소리 표시 없이 간다.
    let Ok(core8) = core.cast::<ICoreWebView2_8>() else { return Ok(()) };
    let mut tok = 0i64;
    let s = sink.clone();
    core8.add_IsDocumentPlayingAudioChanged(
        &IsDocumentPlayingAudioChangedEventHandler::create(Box::new(move |wv, _| {
            if let Some(wv) = wv {
                if let Ok(wv8) = wv.cast::<ICoreWebView2_8>() {
                    send_audio(&s, &wv8);
                }
            }
            Ok(())
        })),
        &mut tok,
    )?;
    let s = sink.clone();
    core8.add_IsMutedChanged(
        &IsMutedChangedEventHandler::create(Box::new(move |wv, _| {
            if let Some(wv) = wv {
                if let Ok(wv8) = wv.cast::<ICoreWebView2_8>() {
                    send_audio(&s, &wv8);
                }
            }
            Ok(())
        })),
        &mut tok,
    )
}

/// 페이지 확대/축소 배율 변화를 사건 `zoom` 으로.
///
/// # Safety
/// UI 스레드에서만.
unsafe fn zoom(sink: &Sink, ctl: &ICoreWebView2Controller, doc: Rc<super::win::inspect::Document>) -> windows::core::Result<()> {
    let mut tok = 0i64;
    let s = sink.clone();
    ctl.add_ZoomFactorChanged(
        &ZoomFactorChangedEventHandler::create(Box::new(move |ctl, _| {
            if let Some(ctl) = ctl {
                let mut factor = 1.0f64;
                if ctl.ZoomFactor(&mut factor).is_ok() && factor.is_finite() && factor > 0.0 {
                    // AI용 임시 배율이 사이트별 사용자 설정을 덮어쓰지 않게 한다.
                    if doc.saved_zoom.get().is_some() {
                        if factor != 1.0 { let _ = ctl.SetZoomFactor(1.0); }
                    } else {
                        s.send(What::Zoom { factor });
                    }
                }
            }
            Ok(())
        })),
        &mut tok,
    )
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
pub(super) unsafe fn watch_new_windows(core: &ICoreWebView2, asks: Asks, seat: Seat,
    document: Option<Rc<super::win::inspect::Document>>) -> windows::core::Result<()> {
    let mut tok = 0i64;
    core.add_NewWindowRequested(
        &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut p = PWSTR::null();
            args.Uri(&mut p)?;
            let mut user = BOOL::default();
            args.IsUserInitiated(&mut user)?;
            // 사건 안에서 잰다 — 판정(wry 의 클로저)은 메시지 하나 뒤다.
            let uri = take_pwstr(p);
            // 원격 클릭에 따른 새 창은 만들지 않는다. 그 클릭에 한 번만 주소를 돌려주고 같은 타일의 이동 문을 거친다.
            if let Some(tx) = document.as_ref().and_then(|d| d.remote_link.take()) {
                asks.put(uri.clone(), false);
                if user.as_bool() { let _ = tx.send(uri); }
            } else {
                asks.put(uri, user.as_bool() && super::popup::human(&super::popup::sense(&seat)));
            }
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

    #[test]
    fn only_a_png_becomes_a_favicon_body() {
        let png = [PNG_MAGIC, b"rest"].concat();
        assert_eq!(favicon_body(Some(&png)), data_encoding::BASE64.encode(&png));
        assert_eq!(favicon_body(Some(b"<svg onload=alert(1)>")), "");
        assert_eq!(favicon_body(Some(PNG_MAGIC)), "", "머리만 있는 것은 그림이 아니다");
        assert_eq!(favicon_body(Some(b"")), "");
        assert_eq!(favicon_body(None), "");
    }
}
