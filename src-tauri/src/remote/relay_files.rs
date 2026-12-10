//! "로컬 서버 보기" 중계의 폴더 대상 — 원격 창의 사람이 누른 메인 PC 의 로컬 html 과 그 폴더 아래를 **읽기만** 내준다(`relay.rs` 가 부른다 ·
//! 시험은 `relay_files_tests.rs` · 소켓 시험은 `relay_tests.rs`).
//!
//! 불변식(→ docs/invariants.md 전문 13 · 15):
//! - 표를 낼 수 있는 파일은 메인 PC 창의 `openLocalPage` 와 같은 판정(`web_tile::local_page`)을 지나고 실제로 있는 파일이다. 정규 경로가
//!   네트워크(`\\?\UNC\`)이거나 앱이 쥔 폴더([`crate::instance::owned_roots`]) 안이면 거절한다. 문(페어링 + 열린 세션 · 1회용 표 · 기기 · 자리마다
//!   대상 하나 · 메인 PC 스위치 · 같은 `relay_rules::admit`)은 서버 대상과 같다.
//! - GET · HEAD 만. 경로는 퍼센트 디코딩 한 번 뒤 조각마다 거르고([`segment_ok`]), 정규화한 경로가 `root` 아래인지와 그 아래 조각이 다시
//!   [`segment_ok`] 를 지나는지 본다 — 심볼릭 링크 · 정션 · 8.3 짧은 이름(`GIT~1` = `.git`)으로 밖이나 점 파일에 닿지 못하게. 앱이 쥔 폴더 아래로
//!   풀리면 404. 폴더 목록은 만들지 않는다.
//! - 페이지는 격리 없이 중계 출처로 뜬다(2026-12-10 사용자 결정 — `sandbox` 로 가르면 하위 요청에 관문 쿠키가 실리지 않아 옆 파일이 401).
//!   그래서 **페이지 스크립트는 그 폴더 아래의 허용 확장자 파일을 읽을 수 있다**(중계된 서버 페이지와 같은 위치) — 무엇을 내주는가는 확장자
//!   목록([`mime_of`] — 웹 자산뿐 · `txt` · `json` · `md` · 확장자 없는 파일은 404) · 점 파일 · 앱 폴더 제외가 정한다.
//!   **`Access-Control-Allow-Origin` 은 어떤 응답에도 달지 않는다**(다른 출처가 읽게 열지 않는다).

use std::io;
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::task::{Context, Poll};

use http_body_util::{Either, Full};
use hyper::body::{Body as HttpBody, Bytes, Frame, SizeHint};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Method, Response, StatusCode};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC};
use tokio::io::{AsyncRead, ReadBuf};

use super::relay::Body;
use super::relay_rules::Folder;

/// 한 파일의 크기 상한 — 넘으면 413.
pub(crate) const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const CHUNK: usize = 64 * 1024;

/// 처음 경로의 파일 이름 조각.
const SEGMENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

// ── 순수 판정 ──

/// 내주는 확장자와 그 형식(소문자 비교). 목록 밖이면 `None` — 내주지 않는다.
pub(crate) fn mime_of(name: &str) -> Option<&'static str> {
    let (_, ext) = name.rsplit_once('.')?;
    Some(match ext.to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "map" => "application/json",
        _ => return None,
    })
}

/// Windows 장치 이름(`CON` · `COM1` · `LPT¹` …) — 확장자가 붙어도(`nul.txt`) 장치를 가리킨다.
fn is_device_name(seg: &str) -> bool {
    let stem = seg.split('.').next().unwrap_or("").trim_end_matches(' ').to_lowercase();
    match stem.as_str() {
        "con" | "prn" | "aux" | "nul" | "conin$" | "conout$" | "clock$" => true,
        s => {
            let mut chars = s.chars();
            let head: String = chars.by_ref().take(3).collect();
            let digit = chars.next();
            (head == "com" || head == "lpt")
                && matches!(digit, Some('0'..='9' | '¹' | '²' | '³'))
                && chars.next().is_none()
        }
    }
}

/// 경로 조각 하나(디코딩한 것)를 내줄 수 있는가 — 빈 조각 · `.` · `..` · 점으로 시작(`.env` · `.git`) · 끝이 `.` 이나 공백 · `\` · `/` · `:`(ADS ·
/// 드라이브) · Windows 가 파일 이름에 받지 않는 글자 · 제어 문자(NUL 포함) · 장치 이름은 거절.
pub(crate) fn segment_ok(seg: &str) -> bool {
    if seg.is_empty() || seg.starts_with('.') || seg.ends_with('.') || seg.ends_with(' ') {
        return false;
    }
    if seg.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
        return false;
    }
    !is_device_name(seg)
}

/// 요청 경로(쿼리 뺀 것) → 폴더 안의 조각들. `/` 는 `entry`. 조각마다 퍼센트 디코딩 한 번(UTF-8 이 아니면 거절) 뒤 [`segment_ok`].
/// 끝이 `/` 인 경로(폴더)는 빈 조각이라 거절된다.
pub(crate) fn request_segments(path: &str, entry: &str) -> Option<Vec<String>> {
    let rest = path.strip_prefix('/')?;
    if rest.is_empty() {
        return Some(vec![entry.to_string()]);
    }
    rest.split('/')
        .map(|raw| {
            let seg = percent_encoding::percent_decode_str(raw).decode_utf8().ok()?.into_owned();
            segment_ok(&seg).then_some(seg)
        })
        .collect()
}

/// 정규 경로가 앱이 쥔 폴더(정규 경로) 아래인가.
pub(crate) fn under_app(real: &Path, app_roots: &[PathBuf]) -> bool {
    app_roots.iter().any(|r| real.starts_with(r))
}

/// 정규화한 `real` 이 정규 `root` 아래이고, 그 아래 조각이 모두 [`segment_ok`] 이며, 앱 폴더 밖이면 그 형식. IO 없음.
pub(crate) fn contained(real: &Path, root: &Path, app_roots: &[PathBuf]) -> Option<&'static str> {
    let rel = real.strip_prefix(root).ok()?;
    let mut last = None;
    for c in rel.components() {
        let Component::Normal(s) = c else {
            return None;
        };
        let s = s.to_str()?;
        if !segment_ok(s) {
            return None;
        }
        last = Some(s);
    }
    if under_app(real, app_roots) {
        return None;
    }
    mime_of(last?)
}

/// 네트워크 위치(`\\?\UNC\…` · `\\서버\…`) — 매핑한 드라이브도 정규화하면 이렇게 풀린다.
fn is_network(real: &Path) -> bool {
    let s = real.to_string_lossy();
    s.starts_with(r"\\?\UNC\") || (s.starts_with(r"\\") && !s.starts_with(r"\\?\"))
}

// ── 파일 확인(블로킹) ──

/// 앱이 쥔 폴더의 정규 경로 — 아직 없는 폴더는 `\\?\` 를 붙인 글자 그대로(나중에 생겨도 같은 꼴로 견준다).
pub(crate) fn app_roots() -> Vec<PathBuf> {
    crate::instance::owned_roots()
        .into_iter()
        .map(|r| {
            std::fs::canonicalize(&r).unwrap_or_else(|_| {
                if cfg!(windows) && r.is_absolute() {
                    PathBuf::from(format!(r"\\?\{}", r.display()))
                } else {
                    r
                }
            })
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FolderError {
    /// 로컬 html 주소가 아니다.
    Shape,
    Missing,
    Network,
    AppFolder,
}

impl FolderError {
    pub(crate) fn message(self) -> String {
        use crate::i18n::tr;
        match self {
            FolderError::Shape => tr!(ko: "이 PC 의 html 파일만 열 수 있습니다.", en: "Only HTML files on this PC can be opened."),
            FolderError::Missing => tr!(ko: "파일을 찾지 못했습니다.", en: "The file was not found."),
            FolderError::Network => tr!(ko: "네트워크 위치의 파일은 열지 않습니다.", en: "Files on a network location are not opened."),
            FolderError::AppFolder => tr!(ko: "Aynx 가 쓰는 폴더의 파일은 열지 않습니다.", en: "Files in folders that Aynx uses are not opened."),
        }
    }
}

/// `file:///C:/…/x.html` → (그 파일이 든 폴더 대상, 처음 경로 `/x.html[?…]`). 블로킹(파일 확인).
pub(crate) fn folder_target(url: &str, app_roots: &[PathBuf]) -> Result<(Folder, String), FolderError> {
    let url = url.trim();
    if !crate::web_tile::local_page(url) {
        return Err(FolderError::Shape);
    }
    let parsed = tauri::Url::parse(url).map_err(|_| FolderError::Shape)?;
    let file = parsed.to_file_path().map_err(|_| FolderError::Shape)?;
    let real = std::fs::canonicalize(&file).map_err(|_| FolderError::Missing)?;
    if is_network(&real) {
        return Err(FolderError::Network);
    }
    if !std::fs::metadata(&real).is_ok_and(|m| m.is_file()) {
        return Err(FolderError::Missing);
    }
    let (Some(root), Some(entry)) = (real.parent(), real.file_name().and_then(|n| n.to_str())) else {
        return Err(FolderError::Shape);
    };
    // 링크를 따라간 끝이 html 이 아니면(`x.html` → `secret.txt`) 거절 — 경로가 아니라 닿는 파일로 본다.
    if !segment_ok(entry) || mime_of(entry) != Some("text/html") {
        return Err(FolderError::Shape);
    }
    if under_app(&real, app_roots) {
        return Err(FolderError::AppFolder);
    }
    let mut path = format!("/{}", percent_encoding::utf8_percent_encode(entry, SEGMENT));
    if let Some(q) = parsed.query() {
        path.push('?');
        path.push_str(q);
    }
    Ok((
        Folder {
            root: root.to_path_buf(),
            entry: entry.to_string(),
        },
        path,
    ))
}

pub(crate) struct Found {
    pub path: PathBuf,
    pub mime: &'static str,
    pub len: u64,
}

/// 요청 경로 → 내줄 파일. 블로킹. `Err` = 그 상태로 답한다(404 · 413).
pub(crate) fn resolve(folder: &Folder, path: &str, app_roots: &[PathBuf]) -> Result<Found, StatusCode> {
    let segs = request_segments(path, &folder.entry).ok_or(StatusCode::NOT_FOUND)?;
    mime_of(segs.last().ok_or(StatusCode::NOT_FOUND)?).ok_or(StatusCode::NOT_FOUND)?;
    let mut joined = folder.root.clone();
    joined.extend(&segs);
    let real = std::fs::canonicalize(&joined).map_err(|_| StatusCode::NOT_FOUND)?;
    let mime = contained(&real, &folder.root, app_roots).ok_or(StatusCode::NOT_FOUND)?;
    let meta = std::fs::metadata(&real).map_err(|_| StatusCode::NOT_FOUND)?;
    if !meta.is_file() {
        return Err(StatusCode::NOT_FOUND);
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    Ok(Found { path: real, mime, len: meta.len() })
}

// ── 응답 ──

/// 폴더 응답 모두에 — 틀 정책 · 캐시 없음 · nosniff. ACAO 는 없다(머리말).
pub(crate) fn guard_headers(h: &mut HeaderMap, ancestors: &HeaderValue) {
    h.insert(header::CONTENT_SECURITY_POLICY, ancestors.clone());
    super::relay::no_store(h);
}

fn empty(status: StatusCode, ancestors: &HeaderValue) -> Response<Body> {
    let mut r = Response::new(Either::Right(Full::new(Bytes::new())));
    *r.status_mut() = status;
    guard_headers(r.headers_mut(), ancestors);
    r
}

/// 세션 · 대상 판정을 마친 요청에 답한다.
pub(crate) async fn respond(method: &Method, path: &str, folder: &Folder, app_roots: &[PathBuf], ancestors: &HeaderValue) -> Response<Body> {
    let head = method == Method::HEAD;
    if !head && method != Method::GET {
        let mut r = empty(StatusCode::METHOD_NOT_ALLOWED, ancestors);
        r.headers_mut().insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return r;
    }
    let (f, p, roots) = (folder.clone(), path.to_string(), app_roots.to_vec());
    let found = match tokio::task::spawn_blocking(move || resolve(&f, &p, &roots)).await {
        Ok(Ok(found)) => found,
        Ok(Err(status)) => return empty(status, ancestors),
        Err(_) => return empty(StatusCode::INTERNAL_SERVER_ERROR, ancestors),
    };
    let body = if head {
        Either::Right(Full::new(Bytes::new()))
    } else {
        match tokio::fs::File::open(&found.path).await {
            Ok(file) => Either::Left(Either::Right(FileBody::new(file, found.len))),
            Err(_) => return empty(StatusCode::NOT_FOUND, ancestors),
        }
    };
    let mut r = Response::new(body);
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(found.mime));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(found.len));
    guard_headers(h, ancestors);
    r
}

/// 파일을 조각으로 흘린다 — 통째로 메모리에 올리지 않는다. 잰 길이만큼만 보내고, 그 전에 끝나면(파일이 줄었다) 오류로 연결을 끊는다.
pub(crate) struct FileBody {
    file: tokio::fs::File,
    left: u64,
    buf: Box<[u8]>,
}

impl FileBody {
    fn new(file: tokio::fs::File, len: u64) -> FileBody {
        FileBody {
            file,
            left: len,
            buf: vec![0u8; CHUNK].into_boxed_slice(),
        }
    }
}

impl HttpBody for FileBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        let this = self.get_mut();
        if this.left == 0 {
            return Poll::Ready(None);
        }
        let want = this.left.min(this.buf.len() as u64) as usize;
        let mut rb = ReadBuf::new(&mut this.buf[..want]);
        match Pin::new(&mut this.file).poll_read(cx, &mut rb) {
            Poll::Ready(Ok(())) => {
                let n = rb.filled().len();
                if n == 0 {
                    this.left = 0;
                    return Poll::Ready(Some(Err(io::Error::from(io::ErrorKind::UnexpectedEof))));
                }
                this.left -= n as u64;
                Poll::Ready(Some(Ok(Frame::data(Bytes::copy_from_slice(rb.filled())))))
            }
            Poll::Ready(Err(e)) => Poll::Ready(Some(Err(e))),
            Poll::Pending => Poll::Pending,
        }
    }

    fn is_end_stream(&self) -> bool {
        self.left == 0
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.left)
    }
}
