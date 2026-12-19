//! AI 가 조작하는 자리를 보이는 커서와 이름표. 페이지에는 아무것도 넣지 않고, 페이지 호스트 HWND 안 맨 위에 투명한 자식 창을 올린다.
//! 호스트의 자식이라 페이지와 함께 옮겨지고 숨고 잘린다. 사람의 마우스는 움직이지 않고, 누름은 아래 페이지로 지나간다.
//!
//! - UI 스레드에서만 부른다. 상태는 창(`GWLP_USERDATA`)이 쥐고 `WM_NCDESTROY` 에서 놓는다. 호스트가 부서지면 함께 사라진다.
//! - 투명한 자식 창(`WS_EX_LAYERED`)은 `app-manifest.xml` 의 `supportedOS` 가 있어야 만들어진다. 못 만들면 커서 없이 조작한다.
//! - 조작은 커서가 닿기를 기다리지 않는다.

use std::sync::Once;
use std::time::{Duration, Instant};

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::*;

use super::win::hwnd;

const CLASS: PCWSTR = w!("AYNX_WEB_TILE_AI_CURSOR");
const TRAVEL: Duration = Duration::from_millis(320);
const RIPPLE: Duration = Duration::from_millis(450);
const STAY: Duration = Duration::from_secs(4);
const FADE: Duration = Duration::from_millis(400);
/// 화살표 끝과 창 테두리의 가장 좁은 사이(논리 px). 누름 물결이 들어갈 만큼이다.
const MARGIN: f64 = 20.0;
const ARROW: [(f64, f64); 4] = [(0.0, 0.0), (15.5, 9.2), (8.6, 10.7), (5.0, 16.9)];
const TAG: (f64, f64) = (14.0, 17.0);
const TAG_HEIGHT: f64 = 20.0;
const COLOR: [f64; 3] = [0x67 as f64, 0x50 as f64, 0xA4 as f64];
const WHITE: [f64; 3] = [255.0; 3];

struct Cursor {
    who: &'static str,
    scale: f64,
    art: Art,
    from: (f64, f64),
    to: (f64, f64),
    start: Instant,
    /// 누른 자리에 닿는 때.
    hit: Option<Instant>,
    until: Instant,
}

/// 물결을 뺀 그림.
struct Art {
    size: (i32, i32),
    /// 그림 안에서 화살표 끝의 자리(논리 px).
    tip: (f64, f64),
    tag_width: f64,
    /// 이름표를 화살표의 왼쪽 · 위로 옮겼는지.
    flip: (bool, bool),
    /// 미리 곱한 BGRA.
    px: Vec<[f64; 4]>,
}

/// 화살표 끝에서 페이지 오른쪽 · 아래 끝까지(논리 px)가 이름표보다 좁으면 반대쪽에 둔다.
fn flip(room: (f64, f64), tag_width: f64) -> (bool, bool) {
    (room.0 < TAG.0 + tag_width + 3.0, room.1 < TAG.1 + TAG_HEIGHT + 3.0)
}

fn eased(t: f64) -> f64 {
    1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(3)
}

impl Cursor {
    fn at(&self, now: Instant) -> (f64, f64) {
        let t = eased(now.saturating_duration_since(self.start).as_secs_f64() / TRAVEL.as_secs_f64());
        (self.from.0 + (self.to.0 - self.from.0) * t, self.from.1 + (self.to.1 - self.from.1) * t)
    }

    /// 물결의 진행(0~1). 물결이 없으면 None.
    fn ripple(&self, now: Instant) -> Option<f64> {
        let t = now.checked_duration_since(self.hit?)?.as_secs_f64() / RIPPLE.as_secs_f64();
        (t <= 1.0).then_some(t)
    }

    fn alpha(&self, now: Instant) -> u8 {
        let t = now.saturating_duration_since(self.until).as_secs_f64() / FADE.as_secs_f64();
        (255.0 * (1.0 - t.clamp(0.0, 1.0))) as u8
    }
}

/// 아래 그림 위에 색을 얹는다(미리 곱한 알파).
fn over(px: &mut [f64; 4], rgb: [f64; 3], a: f64) {
    let a = a.clamp(0.0, 1.0);
    for (c, v) in px.iter_mut().zip([rgb[2], rgb[1], rgb[0], 255.0]) {
        *c = v * a + *c * (1.0 - a);
    }
}

/// 다각형까지의 거리(안쪽은 음수).
fn polygon(p: (f64, f64), shape: &[(f64, f64)]) -> f64 {
    let (mut d, mut inside) = (f64::MAX, false);
    for (i, &a) in shape.iter().enumerate() {
        let b = shape[(i + 1) % shape.len()];
        let (e, v) = ((b.0 - a.0, b.1 - a.1), (p.0 - a.0, p.1 - a.1));
        let t = ((v.0 * e.0 + v.1 * e.1) / (e.0 * e.0 + e.1 * e.1)).clamp(0.0, 1.0);
        d = d.min((v.0 - e.0 * t).hypot(v.1 - e.1 * t));
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) + a.0 {
            inside = !inside;
        }
    }
    if inside { -d } else { d }
}

/// 양 끝이 둥근 알약까지의 거리.
fn pill(p: (f64, f64), at: (f64, f64), width: f64, height: f64) -> f64 {
    let r = height / 2.0;
    let x = p.0.clamp(at.0 + r, at.0 + width - r);
    (p.0 - x).hypot(p.1 - at.1 - r) - r
}

/// 메모리 DIB 하나를 만들어 쓰고 되돌린다.
unsafe fn canvas<R>(w: i32, h: i32, f: impl FnOnce(HDC, &mut [u32]) -> R) -> Option<R> {
    let dc = CreateCompatibleDC(None);
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    let out = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).ok().map(|bitmap| {
        let old = SelectObject(dc, bitmap.into());
        // SAFETY: 방금 만든 w×h 32bpp DIB 의 화소이고 아래에서 지우기 전까지만 쓴다.
        let out = f(dc, std::slice::from_raw_parts_mut(bits.cast(), (w * h) as usize));
        SelectObject(dc, old);
        let _ = DeleteObject(bitmap.into());
        out
    });
    let _ = DeleteDC(dc);
    out
}

/// 이름 글자의 덮임(0~1)과 크기.
unsafe fn label(who: &str, k: f64) -> Option<(i32, i32, Vec<f64>)> {
    let mut text: Vec<u16> = who.encode_utf16().collect();
    let font = CreateFontW(
        -(12.0 * k).round() as i32, 0, 0, 0, 600, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
        ANTIALIASED_QUALITY, 0, w!("Segoe UI"),
    );
    let mut size = SIZE::default();
    canvas(1, 1, |dc, _| {
        let old = SelectObject(dc, font.into());
        let _ = GetTextExtentPoint32W(dc, &text, &mut size);
        SelectObject(dc, old);
    });
    let out = (size.cx > 0 && size.cy > 0).then(|| {
        canvas(size.cx, size.cy, |dc, px| {
            let old = SelectObject(dc, font.into());
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, COLORREF(0x00FF_FFFF));
            let mut area = RECT { left: 0, top: 0, right: size.cx, bottom: size.cy };
            DrawTextW(dc, &mut text, &mut area, DT_SINGLELINE | DT_NOPREFIX);
            let _ = GdiFlush();
            SelectObject(dc, old);
            (size.cx, size.cy, px.iter().map(|p| f64::from(*p as u8) / 255.0).collect())
        })
    });
    let _ = DeleteObject(font.into());
    out.flatten()
}

fn draw(who: &str, k: f64, room: (f64, f64)) -> Option<Art> {
    // SAFETY: 이 함수가 만든 GDI 개체만 쓰고 지운다.
    let (tw, th, text) = unsafe { label(who, k) }?;
    let tag_width = f64::from(tw) / k + 18.0;
    let flip = flip(room, tag_width);
    let tag = (if flip.0 { -tag_width - 2.0 } else { TAG.0 }, if flip.1 { -TAG_HEIGHT - 4.0 } else { TAG.1 });
    let tip = (MARGIN.max(4.0 - tag.0), MARGIN.max(4.0 - tag.1));
    let w = ((tip.0 + MARGIN.max(tag.0 + tag_width + 4.0)) * k).ceil() as i32;
    let h = ((tip.1 + (ARROW[3].1 + 5.0).max(tag.1 + TAG_HEIGHT + 5.0)) * k).ceil() as i32;
    let text_at = (((tip.0 + tag.0 + 9.0) * k).round() as i32, ((tip.1 + tag.1 + TAG_HEIGHT / 2.0) * k).round() as i32 - th / 2);
    let mut out = vec![[0.0; 4]; (w * h) as usize];
    for (i, px) in out.iter_mut().enumerate() {
        let (x, y) = (i as i32 % w, i as i32 / w);
        let p = ((f64::from(x) + 0.5) / k - tip.0, (f64::from(y) + 0.5) / k - tip.1);
        let cover = |d: f64| 0.5 - d * k;
        let shadow = polygon((p.0, p.1 - 1.0), &ARROW).min(pill((p.0, p.1 - 1.0), tag, tag_width, TAG_HEIGHT));
        over(px, [0.0; 3], 0.3 * (1.0 - shadow / 3.0).clamp(0.0, 1.0));
        over(px, COLOR, cover(pill(p, tag, tag_width, TAG_HEIGHT)));
        let (tx, ty) = (x - text_at.0, y - text_at.1);
        if (0..tw).contains(&tx) && (0..th).contains(&ty) {
            over(px, WHITE, text[(ty * tw + tx) as usize]);
        }
        let arrow = polygon(p, &ARROW);
        over(px, WHITE, cover(arrow - 0.8));
        over(px, COLOR, cover(arrow + 0.8));
    }
    Some(Art { size: (w, h), tip, tag_width, flip, px: out })
}

unsafe fn paint(h: HWND, c: &Cursor, ripple: Option<f64>, alpha: u8) {
    let (w, height) = c.art.size;
    canvas(w, height, |dc, px| {
        for (i, (to, base)) in px.iter_mut().zip(&c.art.px).enumerate() {
            let mut p = *base;
            if let Some(t) = ripple {
                let (x, y) = ((i as i32 % w) as f64 + 0.5, (i as i32 / w) as f64 + 0.5);
                let d = ((x / c.scale - c.art.tip.0).hypot(y / c.scale - c.art.tip.1) - (4.5 + 13.5 * eased(t))).abs() - 1.0;
                // 물결은 화살표와 이름표 밑에 깐다.
                let a = (0.5 - d * c.scale).clamp(0.0, 1.0) * 0.9 * (1.0 - t) * (1.0 - p[3] / 255.0);
                for (v, rgb) in p.iter_mut().zip([COLOR[2], COLOR[1], COLOR[0], 255.0]) {
                    *v += rgb * a;
                }
            }
            *to = u32::from_le_bytes(p.map(|v| v.round().clamp(0.0, 255.0) as u8));
        }
        let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: alpha, AlphaFormat: AC_SRC_ALPHA as u8 };
        let _ = UpdateLayeredWindow(
            h, None, None, Some(&SIZE { cx: w, cy: height }), Some(dc), Some(&POINT::default()), COLORREF(0), Some(&blend), ULW_ALPHA,
        );
    });
}

unsafe fn state<'a>(h: HWND) -> Option<&'a mut Cursor> {
    (GetWindowLongPtrW(h, GWLP_USERDATA) as *mut Cursor).as_mut()
}

/// 다음 그림까지의 ms. None 이면 다 사라졌다.
unsafe fn step(h: HWND) -> Option<u32> {
    let c = state(h)?;
    let now = Instant::now();
    if now >= c.until + FADE {
        return None;
    }
    let (x, y) = c.at(now);
    let origin = |v: f64, tip: f64| (v - tip * c.scale).round() as i32;
    let _ = SetWindowPos(h, None, origin(x, c.art.tip.0), origin(y, c.art.tip.1), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    let ripple = c.ripple(now);
    let moving = now < c.start + TRAVEL || c.hit.is_some_and(|t| now < t + RIPPLE);
    paint(h, c, ripple, c.alpha(now));
    Some(if moving || now >= c.until { 10 } else { (c.until - now).as_millis() as u32 + 1 })
}

unsafe fn run(h: HWND) {
    match step(h) {
        Some(ms) => { SetTimer(Some(h), 1, ms, None); }
        None => { let _ = DestroyWindow(h); }
    }
}

unsafe extern "system" fn proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_TIMER => {
            run(h);
            return LRESULT(0);
        }
        WM_NCHITTEST => return LRESULT(HTTRANSPARENT as isize),
        WM_NCDESTROY => {
            let old = SetWindowLongPtrW(h, GWLP_USERDATA, 0) as *mut Cursor;
            if !old.is_null() {
                drop(Box::from_raw(old));
            }
        }
        _ => {}
    }
    DefWindowProcW(h, msg, wp, lp)
}

fn find(host: HWND) -> Option<HWND> {
    // SAFETY: 자식 창을 찾기만 한다.
    unsafe { FindWindowExW(Some(host), None, CLASS, PCWSTR::null()) }.ok()
}

/// 호스트의 첫 자식이 커서일 수 있다. 포커스는 커서가 아닌 자식이 받아야 한다.
pub(super) fn page_child(host: HWND) -> Option<HWND> {
    let cursor = find(host);
    // SAFETY: 자식 창을 차례로 읽기만 한다.
    unsafe {
        let mut child = GetWindow(host, GW_CHILD).ok()?;
        while Some(child) == cursor {
            child = GetWindow(child, GW_HWNDNEXT).ok()?;
        }
        Some(child)
    }
}

unsafe fn create(host: HWND, who: &'static str, scale: f64, to: (f64, f64), area: RECT, art: Art) -> Option<HWND> {
    static REGISTER: Once = Once::new();
    let inst = GetModuleHandleW(PCWSTR::null()).ok()?;
    REGISTER.call_once(|| {
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(proc),
            hInstance: inst.into(),
            lpszClassName: CLASS,
            ..Default::default()
        };
        RegisterClassExW(&class);
    });
    let h = CreateWindowExW(
        WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE, CLASS, PCWSTR::null(), WS_CHILD, 0, 0, art.size.0, art.size.1,
        Some(host), None, Some(inst.into()), None,
    ).ok()?;
    let now = Instant::now();
    let from = (f64::from(area.right) / 2.0, f64::from(area.bottom) / 2.0);
    let c = Cursor { who, scale, art, from, to, start: now, hit: None, until: now + STAY };
    SetWindowLongPtrW(h, GWLP_USERDATA, Box::into_raw(Box::new(c)) as isize);
    Some(h)
}

/// 커서를 호스트의 물리 px 자리로 보낸다. `hit` 이면 닿을 때 물결을 그린다.
pub(super) fn go(host: isize, who: &'static str, scale: f64, to: (f64, f64), hit: bool) {
    if !(0.25..=8.0).contains(&scale) || !to.0.is_finite() || !to.1.is_finite() {
        return;
    }
    let host = hwnd(host);
    // SAFETY: 우리 호스트의 자식 창만 만들고 고친다.
    unsafe {
        let now = Instant::now();
        let old = find(host);
        let mut area = RECT::default();
        if GetClientRect(host, &mut area).is_err() {
            return;
        }
        let room = ((f64::from(area.right) - to.0) / scale, (f64::from(area.bottom) - to.1) / scale);
        let same = |c: &mut Cursor| c.who == who && c.scale == scale && c.art.flip == flip(room, c.art.tag_width);
        let h = match old.filter(|h| state(*h).is_some_and(same)) {
            Some(h) => h,
            None => {
                let from = old.and_then(|h| state(h)).map(|c| c.at(now));
                if let Some(h) = old {
                    let _ = DestroyWindow(h);
                }
                let Some(h) = draw(who, scale, room).and_then(|art| create(host, who, scale, to, area, art)) else { return };
                if let (Some(from), Some(c)) = (from, state(h)) {
                    c.from = from;
                }
                h
            }
        };
        if let Some(c) = state(h) {
            if c.to != to {
                c.from = c.at(now);
                c.to = to;
                c.start = now;
            }
            c.hit = hit.then(|| now.max(c.start + TRAVEL));
            c.until = now + STAY;
        }
        run(h);
        let _ = SetWindowPos(h, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }
}

/// 자리가 없는 동작(키 · 기다리기)은 있던 커서를 그대로 둔 채 머무는 시간만 늘린다.
pub(super) fn stay(host: isize) {
    if let Some(h) = find(hwnd(host)) {
        // SAFETY: 우리가 만든 커서 창의 상태다.
        unsafe {
            if let Some(c) = state(h) {
                c.until = Instant::now() + STAY;
            }
            run(h);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picture_has_arrow_label_and_clear_corner() {
        let wide = (500.0, 500.0);
        for k in [1.0, 1.5, 2.0] {
            for (room, left, up) in [(wide, false, false), ((10.0, 500.0), true, false), ((500.0, 10.0), false, true), ((10.0, 10.0), true, true)] {
                let Art { size: (w, h), tip, tag_width, flip, px } = draw("Claude", k, room).unwrap();
                let at = |x: f64, y: f64| px[(((y + tip.1) * k) as i32 * w + ((x + tip.0) * k) as i32) as usize];
                assert_eq!(px.len(), (w * h) as usize);
                assert_eq!(flip, (left, up));
                assert_eq!(at(-15.0, 1.0)[3], 0.0, "물결 자리는 비어 있다");
                assert_eq!(at(6.0, 7.0).map(|v| v.round()), [164.0, 80.0, 103.0, 255.0], "화살표 속");
                let tag = (if left { -6.0 } else { TAG.0 + 4.0 }, if up { -14.0 } else { TAG.1 + 10.0 });
                assert!(at(tag.0, tag.1)[3] > 250.0, "이름표");
                assert!(tip.0 >= MARGIN && tip.1 >= MARGIN && (!left || tip.0 > tag_width), "그림 안에 다 들어간다");
                assert!(px.iter().any(|p| p.iter().all(|v| *v > 250.0)), "흰 글자 또는 테두리");
                assert!(px.iter().all(|p| p[..3].iter().all(|c| *c <= p[3] + 0.01)), "미리 곱한 알파");
            }
        }
        let width = |who| draw(who, 1.0, wide).unwrap().size.0;
        assert!(width("Antigravity") > width("Claude"));
    }

    #[test]
    fn travels_then_ripples_then_fades() {
        let now = Instant::now();
        let c = Cursor {
            who: "AI", scale: 1.0, art: Art { size: (1, 1), tip: (0.0, 0.0), tag_width: 1.0, flip: (false, false), px: vec![] }, from: (0.0, 0.0), to: (100.0, 50.0), start: now, hit: Some(now + TRAVEL),
            until: now + STAY,
        };
        assert_eq!(c.at(now), (0.0, 0.0));
        assert_eq!(c.at(now + TRAVEL), (100.0, 50.0));
        assert!(c.ripple(now).is_none());
        assert!(c.ripple(now + TRAVEL + RIPPLE / 2).is_some());
        assert!(c.ripple(now + STAY).is_none());
        assert_eq!((c.alpha(now + STAY), c.alpha(now + STAY + FADE)), (255, 0));
    }
}
