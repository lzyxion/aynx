//! 관문의 **정적 파일** — exe 에 박힌 같은 프런트 빌드를 내고, `tauri.conf.json` 의 CSP 를 헤더로 붙인다.
//!
//! - **경로는 여기서 먼저 걸러 낸다**([`safe_asset_path`]) — 개발 빌드의 tauri 자산 해석은 `..` 를 걷지 않고 디스크를 읽는다.
//! - `Asset::csp_header` 는 쓰지 않는다 — 개발 빌드는 `None` 이고 릴리스는 브라우저에 뜻 없는 웹뷰 초기화 스크립트 해시가 섞인다.
//!   인라인 스크립트 해시는 **실제로 내는 바이트**에서 뽑는다(릴리스는 tauri 가 HTML 을 다시 직렬화한다).

use std::cmp::Reverse;
use std::collections::HashMap;
use std::future::Future;
use std::io::{self, Write};
use std::path::Path;
use std::sync::{LazyLock, Mutex, Once};
use std::time::Instant;

use hyper::body::Bytes;
use hyper::header::{HeaderMap, ACCEPT_ENCODING};
use sha2::{Digest, Sha256};
use tauri::utils::config::{Csp, CspDirectiveSources, FrontendDist};
use tokio::sync::watch;

/// 빌드 산출물의 이름은 `[A-Za-z0-9._~-]` 와 `/` 뿐이다 — 퍼센트 인코딩·역슬래시·`:` 는 받지 않는다.
pub(crate) fn safe_asset_path(path: &str) -> Option<String> {
    let rest = path.strip_prefix('/')?;
    if rest.is_empty() {
        return Some("index.html".to_string());
    }
    if rest.len() > 512
        || !rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'-' | b'/'))
    {
        return None;
    }
    let trimmed = rest.strip_suffix('/').unwrap_or(rest);
    if trimmed
        .split('/')
        .any(|seg| seg.is_empty() || seg == "." || seg == "..")
    {
        return None;
    }
    Some(trimmed.to_string())
}

/// 해시 바이트는 브라우저가 CSP 해시를 재는 것과 같아야 한다(줄 끝 CRLF·CR → LF — tauri `normalize_script_for_csp` 와 같은 규칙).
pub(crate) fn inline_script_hashes(html: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase(); // ASCII 만 바꾸므로 바이트 위치가 같다
    let mut hashes = Vec::new();
    let mut at = 0;
    while let Some(found) = lower[at..].find("<script") {
        let tag_start = at + found;
        let after_name = tag_start + "<script".len();
        if !lower[after_name..].starts_with(|c: char| c == '>' || c.is_ascii_whitespace() || c == '/') {
            at = after_name;
            continue;
        }
        let Some(tag_end) = lower[after_name..].find('>').map(|i| after_name + i) else {
            break;
        };
        let attrs = &lower[after_name..tag_end];
        let body_start = tag_end + 1;
        let Some(body_end) = lower[body_start..].find("</script").map(|i| body_start + i) else {
            break;
        };
        let has_src = attrs
            .split(|c: char| c.is_ascii_whitespace())
            .any(|a| a == "src" || a.starts_with("src="));
        let body = &html[body_start..body_end];
        if !has_src && !body.is_empty() {
            let normalized = body.replace("\r\n", "\n").replace('\r', "\n");
            let digest = Sha256::digest(normalized.as_bytes());
            hashes.push(format!("'sha256-{}'", data_encoding::BASE64.encode(&digest)));
        }
        at = body_end;
    }
    hashes
}

/// `script-src` 가 없으면 `default-src` 를 물려받아 만든 뒤 해시를 더한다(브라우저가 하는 것과 같은 바닥).
pub(crate) fn gateway_csp(csp: &Csp, script_hashes: &[String]) -> String {
    let mut map: HashMap<String, CspDirectiveSources> = csp.clone().into();
    if !script_hashes.is_empty() {
        let base = map.get("default-src").cloned().unwrap_or_default();
        map.entry("script-src".to_string())
            .or_insert(base)
            .extend(script_hashes.to_vec());
    }
    let mut directives: Vec<(String, Vec<String>)> = map
        .into_iter()
        .map(|(k, v)| {
            let sources: Vec<String> = v.into();
            (k, sources.into_iter().filter(|s| !s.is_empty()).collect())
        })
        .collect();
    directives.sort_by(|a, b| a.0.cmp(&b.0));
    directives
        .into_iter()
        .map(|(k, v)| if v.is_empty() { k } else { format!("{k} {}", v.join(" ")) })
        .collect::<Vec<_>>()
        .join("; ")
}

/// 원격 창만의 `frame-src` — 중계 출처를 더한다(데스크톱 앱의 CSP 는 그대로). 다른 출처와 함께 둔 `'none'` 은 뜻이 없어 걷는다.
pub(crate) fn with_frame_src(csp: &Csp, sources: &[String]) -> Csp {
    let mut map: HashMap<String, CspDirectiveSources> = csp.clone().into();
    if sources.is_empty() {
        return Csp::DirectiveMap(map);
    }
    let mut list: Vec<String> = map.remove("frame-src").map(Into::into).unwrap_or_default();
    list.retain(|s| !s.is_empty() && s != "'none'");
    list.extend(sources.iter().cloned());
    map.insert("frame-src".to_string(), CspDirectiveSources::List(list));
    Csp::DirectiveMap(map)
}

const IMMUTABLE_PREFIX: &str = "_app/immutable/";

/// HTML 은 CSP 해시·부트스트랩이 빌드마다 바뀌어 저장하지 않는다.
pub(crate) fn cache_control(path: &str, is_html: bool) -> &'static str {
    if is_html {
        "no-store"
    } else if path.starts_with(IMMUTABLE_PREFIX) {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    }
}

// 부팅 표처럼 요청마다 달라지는 값이 실린 응답을 압축하면 BREACH 위험이 있다 — 해시 번들만 허용한다.
pub(super) fn compressible(path: &str, mime: &str) -> bool {
    if !path.starts_with(IMMUTABLE_PREFIX) {
        return false;
    }
    let mime = mime.split(';').next().unwrap_or_default().trim().to_ascii_lowercase();
    match mime.as_str() {
        "text/html" => false,
        "application/javascript" | "application/json" | "image/svg+xml" => true,
        _ => mime.starts_with("text/"),
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub(super) enum Encoding {
    Br,
    Gzip,
}

impl Encoding {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Br => "br",
            Self::Gzip => "gzip",
        }
    }

    fn compress(self, mut source: &[u8]) -> io::Result<Bytes> {
        let mut out = Vec::new();
        match self {
            Self::Br => {
                let params = brotli::enc::BrotliEncoderParams {
                    quality: 5,
                    lgwin: 22,
                    ..Default::default()
                };
                brotli::BrotliCompress(&mut source, &mut out, &params)?;
            }
            Self::Gzip => {
                let mut encoder = flate2::write::GzEncoder::new(&mut out, flate2::Compression::default());
                encoder.write_all(source)?;
                encoder.finish()?;
            }
        }
        Ok(Bytes::from(out.into_boxed_slice()))
    }
}

pub(super) fn negotiate_encoding(headers: &HeaderMap) -> Option<Encoding> {
    let (mut br, mut gzip, mut wildcard) = (None, None, None);
    for item in headers
        .get_all(ACCEPT_ENCODING)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(','))
    {
        let mut parts = item.split(';');
        let name = parts.next().unwrap_or_default().trim();
        let slot = if name.eq_ignore_ascii_case("br") {
            &mut br
        } else if name.eq_ignore_ascii_case("gzip") {
            &mut gzip
        } else if name == "*" {
            &mut wildcard
        } else {
            continue;
        };
        // 명시한 q=0 을 * 이나 같은 이름의 다른 항목이 되살리면 안 된다.
        *slot.get_or_insert(true) &= parts.all(|param| {
            param.split_once('=').is_some_and(|(k, v)| {
                k.trim().eq_ignore_ascii_case("q") && v.trim().parse::<f32>().is_ok_and(|q| q > 0.0 && q <= 1.0)
            })
        });
    }
    if br.or(wildcard).unwrap_or(false) {
        Some(Encoding::Br)
    } else if gzip.or(wildcard).unwrap_or(false) {
        Some(Encoding::Gzip)
    } else {
        None
    }
}

pub(super) static COMPRESSED: LazyLock<CompressionCache> = LazyLock::new(|| CompressionCache::new(48 * 1024 * 1024));

pub(super) async fn load_asset<R: tauri::Runtime>(app: &tauri::AppHandle<R>, path: String) -> Option<(Vec<u8>, String)> {
    let resolver = app.asset_resolver();
    tokio::task::spawn_blocking(move || resolver.get(path).map(|a| (a.bytes, a.mime_type)))
        .await
        .ok()
        .flatten()
}

fn disk_bundle_entries(dist: &Path) -> Vec<(String, u64)> {
    let mut files = Vec::new();
    let mut dirs = vec![IMMUTABLE_PREFIX.to_string()];
    while let Some(dir) = dirs.pop() {
        let Ok(entries) = std::fs::read_dir(dist.join(&dir)) else { continue };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            let Some(path) = safe_asset_path(&format!("/{dir}{}", entry.file_name().to_string_lossy())) else { continue };
            if meta.is_dir() {
                dirs.push(format!("{path}/"));
            } else if meta.is_file() {
                files.push((path, meta.len()));
            }
        }
    }
    files
}

pub(super) fn bundle_paths<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Vec<String> {
    // iter() 의 바이트는 이미 압축돼 있을 수 있다 — 원본과 MIME 은 요청과 같이 get() 으로만 읽는다.
    let mut files: Vec<_> = app
        .asset_resolver()
        .iter()
        .filter_map(|(key, bytes)| safe_asset_path(&key).map(|path| (path, bytes.len() as u64)))
        .filter(|(path, _)| path.starts_with(IMMUTABLE_PREFIX))
        .collect();
    // devUrl 이 있는 개발 빌드는 내장 목록이 비어 있다. frontendDist 는 tauri.conf.json 기준 상대 경로일 수 있다.
    let build = &app.config().build;
    if files.is_empty() && tauri::is_dev() && build.dev_url.is_some() {
        if let Some(FrontendDist::Directory(dist)) = &build.frontend_dist {
            files = disk_bundle_entries(&Path::new(env!("CARGO_MANIFEST_DIR")).join(dist));
        }
    }
    files.sort_unstable_by_key(|(path, size)| Reverse((path.ends_with(".js") || path.ends_with(".css"), *size)));
    files.into_iter().map(|(path, _)| path).collect()
}

pub(super) fn precompress_once(app: &tauri::AppHandle, stopped: watch::Receiver<bool>) {
    static STARTED: Once = Once::new();
    if *stopped.borrow() {
        return;
    }
    STARTED.call_once(|| {
        let app = app.clone();
        tokio::spawn(async move {
            let started = Instant::now();
            let list_app = app.clone();
            let paths = tokio::task::spawn_blocking(move || bundle_paths(&list_app)).await.unwrap_or_default();
            let paths = paths.into_iter().take_while(|_| !*stopped.borrow() && stopped.has_changed().is_ok());
            let (count, original, compressed) = COMPRESSED.precompress(paths, |path| load_asset(&app, path)).await;
            let ms = started.elapsed().as_millis();
            eprintln!("[aynx] 원격 관문: 번들 미리 압축 {count}개 · 원본 {original} B → {compressed} B · {ms} ms");
        });
    });
}

pub(super) struct CompressionCache(Mutex<CacheState>);

struct CacheState {
    entries: HashMap<(String, Encoding), Bytes>,
    remaining: usize,
}

impl CompressionCache {
    pub(super) fn new(limit: usize) -> Self {
        Self(Mutex::new(CacheState {
            entries: HashMap::new(),
            remaining: limit,
        }))
    }

    pub(super) async fn precompress<F: Future<Output = Option<(Vec<u8>, String)>>>(
        &self,
        paths: impl IntoIterator<Item = String>,
        mut load: impl FnMut(String) -> F,
    ) -> (usize, usize, usize) {
        let (mut count, mut original, mut compressed) = (0, 0, 0);
        for path in paths {
            {
                let Ok(cache) = self.0.lock() else { break };
                if cache.remaining == 0 {
                    break;
                }
                if cache.entries.contains_key(&(path.clone(), Encoding::Br)) {
                    continue;
                }
            }
            let Some((bytes, mime)) = load(path.clone()).await else { continue };
            if !compressible(&path, &mime) {
                continue;
            }
            let source = Bytes::from(bytes);
            if let Some(br) = self.get_or_compress(&path, Encoding::Br, &source).await {
                count += 1;
                original += source.len();
                compressed += br.len();
            }
        }
        (count, original, compressed)
    }

    pub(super) async fn get_or_compress(&self, path: &str, encoding: Encoding, source: &Bytes) -> Option<Bytes> {
        let key = (path.to_owned(), encoding);
        {
            let cache = self.0.lock().ok()?;
            if let Some(hit) = cache.entries.get(&key) {
                return Some(hit.clone());
            }
            if cache.remaining == 0 {
                return None;
            }
        }
        let source = source.clone();
        let bytes = tokio::task::spawn_blocking(move || encoding.compress(&source)).await.ok()?.ok()?;
        let mut cache = self.0.lock().ok()?;
        if let Some(hit) = cache.entries.get(&key) {
            return Some(hit.clone());
        }
        if bytes.len() > cache.remaining {
            // 자리가 없을 때마다 같은 번들을 다시 압축하지 않는다.
            cache.remaining = 0;
            return None;
        }
        cache.remaining -= bytes.len();
        cache.entries.insert(key, bytes.clone());
        Some(bytes)
    }
}

// ── 원격 창 ──────────────────────────────────────────────────────────

pub(crate) const POLYFILL_PATH: &str = "/remote/polyfill.js";
/// `ASSET_PATH` · `WS_PATH` 는 `polyfill.js` 가 글자 그대로 쓴다.
pub(crate) const ASSET_PATH: &str = "/remote/asset";
pub(crate) const WS_PATH: &str = "/remote/ws";

fn attr_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
    out
}

/// `<head>` 바로 뒤 — 폴리필은 다른 어떤 스크립트보다 먼저 돌아야 한다. 부팅 값은 `<meta>` 라 CSP 해시가 필요 없다.
pub(crate) fn inject_remote_boot(html: &str, boot_json: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut at = 0;
    let head_end = loop {
        let i = at + lower[at..].find("<head")?;
        let after = i + "<head".len();
        if lower[after..].starts_with(|c: char| c == '>' || c.is_ascii_whitespace()) {
            break after + lower[after..].find('>')? + 1;
        }
        at = after;
    };
    let mut out = String::with_capacity(html.len() + boot_json.len() + 160);
    out.push_str(&html[..head_end]);
    out.push_str("<meta name=\"aynx-remote\" content=\"");
    out.push_str(&attr_escape(boot_json));
    out.push_str("\"><script src=\"");
    out.push_str(POLYFILL_PATH);
    out.push_str("\"></script>");
    out.push_str(&html[head_end..]);
    Some(out)
}

pub(crate) fn path_separators() -> (&'static str, &'static str) {
    #[cfg(windows)]
    return ("\\", ";");
    #[cfg(not(windows))]
    return ("/", ":");
}

/// 둘 이상이면 `None`.
pub(crate) fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    let mut found = None;
    for pair in query?.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == name {
            if found.is_some() {
                return None;
            }
            let v = v.replace('+', " ");
            found = Some(percent_encoding::percent_decode_str(&v).decode_utf8().ok()?.into_owned());
        }
    }
    found
}

/// 래스터 그림 확장자만(`wallpaper.rs` 의 목록과 같다) — SVG 는 스크립트를 품어 받지 않는다.
/// 스코프 판정(`asset_protocol_scope`)은 부르는 쪽이 이 뒤에 한다.
pub(crate) fn asset_request(raw: &str) -> Option<(std::path::PathBuf, &'static str)> {
    use std::path::{Component, Path};
    if raw.is_empty() || raw.len() > 4096 || raw.contains('\0') {
        return None;
    }
    let path = Path::new(raw);
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return None;
    }
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => return None,
    };
    Some((path.to_path_buf(), mime))
}
