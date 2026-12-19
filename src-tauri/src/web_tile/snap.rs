//! 페이지 사진 — 자리가 움직이는 동안(탭 슬라이드 · 배치 애니메이션) 앱이 페이지 대신 그릴 JPEG(`web_tile_snap`). 호스트 HWND 를
//! PrintWindow(PW_RENDERFULLCONTENT)로 찍고 WIC 로 굽는다. 바이트는 메모리로만 오간다.
//! 브라우저 읽기는 별도로 캡처한 JPEG 을 줄일 때만 같은 WIC 인코더를 쓴다.
//!
//! - **UI 스레드에서 부르지 않는다**(blocking 일꾼). PrintWindow 는 호스트(UI 스레드의 창)에 메시지를 보내고 기다리지만, UI 스레드는 일꾼을
//!   기다리지 않으니 막히지 않는다. 호스트의 보임 · 크기도 이 스레드에서 읽는다(다른 스레드의 창도 읽힌다 — 부모 머리말 함정).
//! - 창 DC 의 BitBlt 는 WebView2(DirectComposition) 를 검게 찍는다 — PrintWindow 만 쓴다.
//! - 32bpp DIB 로 찍는다(실측한 길). JPEG 인코더는 24bpp 만 받아 WIC 변환기를 거친다 — 화소 고리를 Rust 로 돌리면 개발 빌드에서 느리다.
//! - 페이지가 앱 뒤에 있을 때 찍으면 그 위에 뜬 앱 층(토스트 등)이 사진에 같이 찍힌다(실측).

use std::ffi::c_void;
use std::mem::ManuallyDrop;

use windows::core::{w, PWSTR};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_ContainerFormatJpeg, GUID_WICPixelFormat24bppBGR, GUID_WICPixelFormat32bppBGR, IWICBitmapFrameEncode,
    IWICBitmapFrameDecode, IWICBitmapSource, IWICImagingFactory, IWICPalette, WICBitmapDitherTypeNone, WICBitmapEncoderNoCache,
    WICBitmapInterpolationModeFant, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnLoad,
};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::System::Com::StructuredStorage::{IPropertyBag2, PROPBAG2};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
};
use windows::Win32::System::Variant::{VARIANT, VARIANT_0, VARIANT_0_0, VARIANT_0_0_0, VT_R4};
use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, IsWindowVisible, PW_RENDERFULLCONTENT};

use super::win::{com, hwnd};
use crate::i18n::tr;

const JPEG_QUALITY: f32 = 0.85;
/// 한 변 · 넓이 한도(물리 px) — 8K 화면 하나를 덮고 남는 값. 넘으면 찍지 않는다(프런트는 바탕색으로).
const MAX_SIDE: i32 = 16_384;
const MAX_PIXELS: i64 = 40_000_000;

pub(super) fn failed() -> String {
    tr!(ko: "브라우저 페이지를 찍지 못했습니다", en: "Could not capture the browser page")
}

fn size_ok(w: i32, h: i32) -> bool {
    (1..=MAX_SIDE).contains(&w) && (1..=MAX_SIDE).contains(&h) && i64::from(w) * i64::from(h) <= MAX_PIXELS
}

/// 8×8 점이 모두 검정이면 빈 그림으로 본다(찍기가 조용히 실패한 꼴). 정말 검은 페이지도 버리지만 그 자리는 페이지 바탕색(검정)으로 채워진다.
fn blank(bits: &[u8], w: usize, h: usize) -> bool {
    (0..64).all(|k| {
        let (x, y) = ((k % 8) * w / 8 + w / 16, (k / 8) * h / 8 + h / 16);
        let at = (y * w + x) * 4;
        bits.get(at..at + 3).is_none_or(|px| px == [0, 0, 0])
    })
}

/// 호스트를 찍어 JPEG 바이트로 — 보이는 호스트만(숨긴 호스트는 그리지 않아 검게 나온다). `still` = 찍은 뒤에도 같은 페이지의 호스트인가.
pub(super) fn jpeg(host: isize, still: impl FnOnce() -> bool) -> Result<Vec<u8>, String> {
    let _dpi = PerMonitorDpi::enter();
    let mut r = RECT::default();
    // SAFETY: 핸들 값을 묻기만 한다 — 그사이 부서졌으면 실패가 온다.
    unsafe {
        if !IsWindowVisible(hwnd(host)).as_bool() {
            return Err(failed());
        }
        GetClientRect(hwnd(host), &mut r).map_err(com)?;
    }
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    if !size_ok(w, h) {
        return Err(failed());
    }
    let dib = Dib::new(w, h)?;
    // SAFETY: 우리 DC 에 그린다 — 호스트가 그사이 부서졌으면 FALSE 가 온다.
    let ok = unsafe {
        let ok = PrintWindow(hwnd(host), dib.dc, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool();
        let _ = GdiFlush();
        ok
    };
    if !ok || !still() || blank(dib.bits(), w as usize, h as usize) {
        return Err(failed());
    }
    let _com = Com::init();
    encode(dib.bits(), w as u32, h as u32).map_err(|e| format!("{}: {}", failed(), com(e)))
}

fn encode(bits: &[u8], w: u32, h: u32) -> windows::core::Result<Vec<u8>> {
    // SAFETY: 이 스레드에서 COM 을 연 뒤(`Com`) 만든 WIC 객체만 쓰고, 모두 이 함수 안에서 놓는다.
    unsafe {
        let wic: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let src = wic.CreateBitmapFromMemory(w, h, &GUID_WICPixelFormat32bppBGR, w * 4, bits)?;
        encode_source(&wic, &src, w, h)
    }
}

fn capture_size(w: u32, h: u32, dpr: f64) -> Option<(u32, u32)> {
    if w == 0 || h == 0 || !dpr.is_finite() || dpr <= 0.0 {
        return None;
    }
    let divisor = dpr.max(1.0).max(f64::from(w.max(h)) / 1600.0);
    let side = |n| (f64::from(n) / divisor).round().max(1.0) as u32;
    Some((side(w), side(h)))
}

fn decode(wic: &IWICImagingFactory, bytes: &[u8]) -> Option<(IWICBitmapFrameDecode, u32, u32)> {
    unsafe {
        let stream = SHCreateMemStream(Some(bytes))?;
        let decoder = wic.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnLoad).ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let (mut w, mut h) = (0, 0);
        frame.GetSize(&mut w, &mut h).ok()?;
        Some((frame, w, h))
    }
}

// 그림 한 픽셀에 해당하는 CSS px. 축소와 확대를 모두 되돌리고 양 축의 반올림 오차도 따로 반영한다.
fn image_scale(w: u32, h: u32, width: u32, height: u32, dpr: f64) -> (f64, f64) {
    (w as f64 / width as f64 / dpr, h as f64 / height as f64 / dpr)
}

pub(super) fn resize_capture(data: String, dpr: f64) -> Option<(String, (f64, f64))> {
    use data_encoding::BASE64;
    let bytes = BASE64.decode(data.as_bytes()).ok()?;
    let _com = Com::init();
    unsafe {
        let wic: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
        let (frame, w, h) = decode(&wic, &bytes)?;
        let (width, height) = capture_size(w, h, dpr)?;
        let scale = image_scale(w,h,width,height,dpr);
        if (width, height) == (w, h) {
            return Some((data, scale));
        }
        let scaler = wic.CreateBitmapScaler().ok()?;
        scaler.Initialize(&frame, width, height, WICBitmapInterpolationModeFant).ok()?;
        let jpeg = encode_source(&wic, &scaler, width, height).ok()?;
        Some((BASE64.encode(&jpeg), scale))
    }
}

fn encode_source(wic: &IWICImagingFactory, src: &IWICBitmapSource, w: u32, h: u32) -> windows::core::Result<Vec<u8>> {
    unsafe {
        let conv = wic.CreateFormatConverter()?;
        conv.Initialize(src, &GUID_WICPixelFormat24bppBGR, WICBitmapDitherTypeNone, None::<&IWICPalette>, 0.0, WICBitmapPaletteTypeCustom)?;
        let stream = SHCreateMemStream(None).ok_or_else(windows::core::Error::from_win32)?;
        let enc = wic.CreateEncoder(&GUID_ContainerFormatJpeg, std::ptr::null())?;
        enc.Initialize(&stream, WICBitmapEncoderNoCache)?;
        let (mut frame, mut props): (Option<IWICBitmapFrameEncode>, Option<IPropertyBag2>) = (None, None);
        enc.CreateNewFrame(&mut frame, &mut props)?;
        let (frame, props) = (frame.ok_or_else(windows::core::Error::empty)?, props.ok_or_else(windows::core::Error::empty)?);
        let name = PROPBAG2 { pstrName: PWSTR(w!("ImageQuality").as_ptr().cast_mut()), ..Default::default() };
        let quality = VARIANT {
            Anonymous: VARIANT_0 {
                Anonymous: ManuallyDrop::new(VARIANT_0_0 {
                    vt: VT_R4,
                    wReserved1: 0,
                    wReserved2: 0,
                    wReserved3: 0,
                    Anonymous: VARIANT_0_0_0 { fltVal: JPEG_QUALITY },
                }),
            },
        };
        props.Write(1, &name, &quality)?;
        frame.Initialize(&props)?;
        frame.SetSize(w, h)?;
        let mut format = GUID_WICPixelFormat24bppBGR;
        frame.SetPixelFormat(&mut format)?;
        frame.WriteSource(&conv, std::ptr::null())?;
        frame.Commit()?;
        enc.Commit()?;

        let mut stat = STATSTG::default();
        stream.Stat(&mut stat, STATFLAG_NONAME)?;
        let len = u32::try_from(stat.cbSize).map_err(|_| windows::core::Error::empty())?;
        let mut out = vec![0u8; len as usize];
        stream.Seek(0, STREAM_SEEK_SET, None)?;
        let mut got = 0u32;
        stream.Read(out.as_mut_ptr().cast(), len, Some(&raw mut got)).ok()?;
        out.truncate(got as usize);
        Ok(out)
    }
}

/// 위에서 아래로 놓인 32bpp DIB 와 그것을 고른 메모리 DC.
struct Dib {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut c_void,
    len: usize,
}

impl Dib {
    fn new(w: i32, h: i32) -> Result<Self, String> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: 새 DC · DIB 를 만들어 고른다 — 실패하면 만든 것만 지운다(나머지는 Drop).
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return Err(failed());
            }
            let mut bits = std::ptr::null_mut();
            let bmp = match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(b) if !bits.is_null() => b,
                Ok(b) => {
                    let _ = DeleteObject(b.into());
                    let _ = DeleteDC(dc);
                    return Err(failed());
                }
                Err(e) => {
                    let _ = DeleteDC(dc);
                    return Err(com(e));
                }
            };
            let old = SelectObject(dc, bmp.into());
            Ok(Self { dc, bmp, old, bits, len: w as usize * h as usize * 4 })
        }
    }

    fn bits(&self) -> &[u8] {
        // SAFETY: CreateDIBSection 이 준 `len` 바이트 — DIB 가 사는 동안(self) 유효하다. 쓰기(PrintWindow)는 GdiFlush 뒤 끝났다.
        unsafe { std::slice::from_raw_parts(self.bits as *const u8, self.len) }
    }
}

impl Drop for Dib {
    fn drop(&mut self) {
        // SAFETY: 우리가 만든 DC · DIB — 옛 개체를 다시 고른 뒤 지운다.
        unsafe {
            let _ = SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bmp.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

/// 이 스레드의 COM — 연 것만 닫는다(이미 다른 모드로 열려 있으면 그대로 쓴다).
struct Com(bool);

impl Com {
    fn init() -> Self {
        // SAFETY: 이 스레드의 COM 초기화 — 짝은 Drop.
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: 위에서 연 것을 닫는다. WIC 객체는 먼저 놓았다.
            unsafe { CoUninitialize() };
        }
    }
}

/// 호스트 크기를 물리 px 로 읽고 그대로 찍으려고 이 스레드를 모니터별 DPI 로 — 일꾼 스레드는 다시 쓰이니 되돌린다.
struct PerMonitorDpi(DPI_AWARENESS_CONTEXT);

impl PerMonitorDpi {
    fn enter() -> Self {
        // SAFETY: 이 스레드의 DPI 문맥만 바꾼다.
        Self(unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) })
    }
}

impl Drop for PerMonitorDpi {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: 이 스레드의 DPI 문맥을 되돌린다.
            unsafe { SetThreadDpiAwarenessContext(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{blank, capture_size, decode, encode, resize_capture, size_ok, Com};

    #[test]
    fn capture_size_limits_css_pixels_and_long_edge() {
        assert_eq!(capture_size(1920, 1080, 1.5), Some((1280, 720)));
        assert_eq!(capture_size(2400, 4800, 2.0), Some((800, 1600)));
        assert_eq!(capture_size(3200, 1, 1.0), Some((1600, 1)));
        assert_eq!(capture_size(800, 600, 0.75), Some((800, 600)));
        assert_eq!(capture_size(100, 0, 1.0), None);
        assert_eq!(capture_size(100, 50, f64::NAN), None);
    }

    #[test]
    fn capture_resizes_real_jpeg_and_keeps_small_original() {
        use data_encoding::BASE64;
        use super::{CoCreateInstance, CLSCTX_INPROC_SERVER, CLSID_WICImagingFactory};
        let _com = Com::init();
        let data = BASE64.encode(&encode(&[128; 80 * 60 * 4], 80, 60).unwrap());
        assert_eq!(resize_capture(data.clone(), 1.0).unwrap().0, data);
        let small = resize_capture(data, 2.0).unwrap().0;
        assert_eq!(super::image_scale(1920,1080,1024,576,1.5*1.25), (1.0,1.0));
        assert_eq!(super::image_scale(4800,2400,1600,800,2.0), (1.5,1.5));
        assert_eq!(super::image_scale(800,600,800,600,0.8), (1.25,1.25));
        let wic = unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }.unwrap();
        let (_, w, h) = decode(&wic, &BASE64.decode(small.as_bytes()).unwrap()).unwrap();
        assert_eq!((w, h), (40, 30));
    }

    #[test]
    fn encodes_jpeg_from_32bpp() {
        let _com = Com::init();
        let (w, h) = (40u32, 30u32);
        let bits: Vec<u8> = (0..w * h * 4).map(|i| (i % 251) as u8).collect();
        let jpeg = encode(&bits, w, h).expect("jpeg");
        assert_eq!(jpeg[..2], [0xFF, 0xD8]);
        assert_eq!(jpeg[jpeg.len() - 2..], [0xFF, 0xD9]);
    }

    #[test]
    fn size_limits() {
        assert!(size_ok(2670, 1622));
        assert!(size_ok(1, 1));
        assert!(!size_ok(0, 100));
        assert!(!size_ok(100, -1));
        assert!(!size_ok(16_385, 10));
        assert!(!size_ok(16_384, 16_384));
    }

    #[test]
    fn blank_needs_every_sample_black() {
        let (w, h) = (64, 32);
        let mut bits = vec![0u8; w * h * 4];
        assert!(blank(&bits, w, h));
        // 알파 바이트만 찬 것은 여전히 검정
        bits.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255);
        assert!(blank(&bits, w, h));
        // 첫 표본점(x=w/16, y=h/16) 하나라도 색이 있으면 빈 그림이 아니다
        let at = ((h / 16) * w + w / 16) * 4;
        bits[at + 1] = 1;
        assert!(!blank(&bits, w, h));
        // 짧은 버퍼는 빈 그림
        assert!(blank(&[], w, h));
    }
}
