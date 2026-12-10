//! "로컬 서버 보기" 중계의 순수 규칙 — 대상 주소 검증 · 요청/응답 머리 바꾸기 · 문지기(Host · Origin · Sec-Fetch). 상태도 I/O 도 없다(시험은
//! `relay_tests.rs`).
//!
//! - 서버 대상은 **메인 PC 루프백의 http 하나**이고 호스트는 글자 그대로 `localhost` · `127.0.0.1` · `[::1]` 셋만 받는다. URL 파서에 맡기지 않는다
//!   — WHATWG 파서는 `0x7f.1` · `2130706433` 을 127.0.0.1 로 풀어 "적은 것" 과 "닿는 곳" 이 갈린다. 폴더 대상(로컬 html)의 규칙은 `relay_files.rs`.
//! - 요청의 `Host` 는 사용자가 적은 대상 그대로 바꾼다(vite 6 은 Host 가 tailnet 이름이면 막는다 — 실측). 관문 쿠키 둘은 대상에 닿지 않는다.
//! - 틀: 중계된 페이지는 관문 출처(원격 창)의 iframe 안에만 들어간다 — 대상의 틀 차단은 걷고 중계의 `frame-ancestors` 로 바꾼다. 관문 자신은
//!   어떤 틀에도 들어가지 않는다(관문 판정 [`fetch_site_ok`] 는 iframe 을 받지 않는다).

use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};

use super::gate::{DEVICE_COOKIE, SESSION_COOKIE};
use super::gateway::Allowed;

/// 중계 자신의 경로 — 대상 서버로 넘기지 않는다.
pub(crate) const RESERVED_PREFIX: &str = "/.aynx-relay/";
pub(crate) const OPEN_PATH: &str = "/.aynx-relay/open";
/// 자리 0 의 tailnet 쪽 포트 — 자리 `i` 는 `8443 + i`(`serve.rs` 의 `Public::Relay`).
pub(crate) const PUBLIC_PORT: u16 = 8443;
pub(crate) const SLOTS: usize = 4;
const MAX_URL: usize = 2048;

/// 중계 자리 — tailnet 포트 8443–8446 하나와 127.0.0.1 리스너 하나([`crate::instance::relay_ports`]). 자리마다 출처가 달라 대상끼리 저장소가
/// 나뉘고 서로의 응답을 읽지 못한다(쿠키는 포트를 가리지 않아 넷이 함께 쓴다). 칸이 이 모듈 밖에서 안 보여 [`Slot::ALL`] 밖의 값(= 다른 포트)이 만들어지지 않는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) struct Slot(u8);

impl Slot {
    pub(crate) const ALL: [Slot; SLOTS] = [Slot(0), Slot(1), Slot(2), Slot(3)];
    /// 스위치가 사람 확인까지 받아 거는 자리(8443).
    pub(crate) const FIRST: Slot = Slot(0);

    #[cfg(test)]
    pub(crate) fn new(index: usize) -> Option<Slot> {
        Slot::ALL.get(index).copied()
    }

    pub(crate) const fn index(self) -> usize {
        self.0 as usize
    }

    pub(crate) const fn public_port(self) -> u16 {
        PUBLIC_PORT + self.0 as u16
    }

    /// 이 인스턴스의 127.0.0.1 포트.
    pub(crate) const fn loopback_port(self) -> u16 {
        crate::instance::relay_port(crate::instance::DEV, self.index())
    }
}

/// 세션 하나의 새 표가 쓸 자리 — `placed` = 그 세션의 (자리, 건 대상, 건 때), `up` = 지금 선 자리(번호 순). ① 같은 대상이 걸린 자리
/// ② 아무것도 걸리지 않은 자리 ③ 가장 오래전에 건 자리. 선 자리가 없으면 `None`.
pub(crate) fn pick_slot(placed: &[(Slot, &Target, std::time::Instant)], target: &Target, up: &[Slot]) -> Option<Slot> {
    let at = |s: Slot| placed.iter().find(|(p, _, _)| *p == s);
    up.iter()
        .copied()
        .find(|s| at(*s).is_some_and(|(_, t, _)| *t == target))
        .or_else(|| up.iter().copied().find(|s| at(*s).is_none()))
        .or_else(|| up.iter().copied().min_by_key(|s| at(*s).map(|(_, _, when)| *when)))
}

/// 중계 자리 넷의 tailnet 포트 가운데 하나인가 — 관문은 이 포트들로 온 요청을 받지 않는다.
pub(crate) fn is_public_port(port: u16) -> bool {
    Slot::ALL.iter().any(|s| s.public_port() == port)
}

/// 세션의 중계 대상 — 루프백 http 서버 하나, 또는 사람이 누른 로컬 html 이 든 폴더 하나(`relay_files.rs`).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) enum Target {
    Server(Server),
    Folder(Folder),
}

impl Target {
    /// 기록 줄 · 표의 화면 표시용 글자.
    pub(crate) fn label(&self) -> String {
        match self {
            Target::Server(s) => s.authority(),
            Target::Folder(f) => f.label(),
        }
    }
}

/// 읽기만 내주는 폴더. `root` 는 정규 경로(`canonicalize`)이고 `entry` 는 그 바로 아래의 html 파일 이름이다.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct Folder {
    pub root: std::path::PathBuf,
    pub entry: String,
}

impl Folder {
    fn label(&self) -> String {
        let full = self.root.join(&self.entry).display().to_string();
        full.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(full)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct Server {
    /// 소문자 — `localhost` · `127.0.0.1` · `[::1]`.
    pub host: String,
    pub port: u16,
}

impl Server {
    /// `Host` 머리 · 기록 줄에 쓰는 글자.
    pub(crate) fn authority(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }

    pub(crate) fn origin(&self) -> String {
        format!("http://{}", self.authority())
    }

    /// 이름 풀이를 하지 않는다(hosts 파일을 믿지 않는다). `localhost` 는 v4 · v6 둘 다 — vite 는 `::1` 에만 듣기도 한다.
    pub(crate) fn addrs(&self) -> Vec<std::net::SocketAddr> {
        use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
        let v4 = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
        let v6 = SocketAddr::from((Ipv6Addr::LOCALHOST, self.port));
        match self.host.as_str() {
            "127.0.0.1" => vec![v4],
            "[::1]" => vec![v6],
            _ => vec![v4, v6],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TargetError {
    /// 모양이 아님(길이 · 공백 · 제어 문자 · userinfo · `\`).
    Shape,
    /// http 가 아님.
    Scheme,
    /// 루프백 이름 셋이 아님.
    NotLoopback,
    Port,
    /// 경로가 `//` 로 시작하거나 중계 자신의 경로.
    Path,
}

impl TargetError {
    pub(crate) fn message(self) -> String {
        use crate::i18n::tr;
        match self {
            TargetError::Shape => tr!(ko: "주소 모양이 올바르지 않습니다.", en: "The address is not well formed."),
            TargetError::Scheme => tr!(ko: "http 주소만 열 수 있습니다.", en: "Only http addresses can be opened."),
            TargetError::NotLoopback => tr!(
                ko: "메인 PC 의 localhost · 127.0.0.1 · [::1] 주소만 열 수 있습니다.",
                en: "Only localhost, 127.0.0.1 or [::1] addresses on the main PC can be opened."
            ),
            TargetError::Port => tr!(ko: "포트가 올바르지 않습니다.", en: "The port is not valid."),
            TargetError::Path => tr!(ko: "열 수 없는 경로입니다.", en: "This path cannot be opened."),
        }
    }
}

/// `http://localhost:5173/a?b` → (대상, `/a?b`). 조각(`#…`)은 버린다. 포트가 없으면 80.
pub(crate) fn parse_target(url: &str) -> Result<(Server, String), TargetError> {
    let url = url.trim();
    if url.is_empty() || url.len() > MAX_URL || url.chars().any(|c| c.is_whitespace() || c.is_control()) || url.contains('\\') {
        return Err(TargetError::Shape);
    }
    let (scheme, rest) = url.split_once("://").ok_or(TargetError::Shape)?;
    if !scheme.eq_ignore_ascii_case("http") {
        return Err(TargetError::Scheme);
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    if authority.is_empty() || authority.contains('@') {
        return Err(TargetError::Shape);
    }
    let (host, port) = split_authority(authority).ok_or(TargetError::Shape)?;
    let host = host.to_ascii_lowercase();
    if !is_loopback_name(&host) {
        return Err(TargetError::NotLoopback);
    }
    let port = match port {
        None => 80,
        Some(p) => parse_port(p).ok_or(TargetError::Port)?,
    };
    let tail = encode_non_ascii(tail.split('#').next().unwrap_or(""));
    let path = match tail.as_str() {
        "" => "/".to_string(),
        t if t.starts_with('?') => format!("/{t}"),
        t => t.to_string(),
    };
    if path.starts_with("//") || is_reserved(&path) || path.parse::<hyper::http::uri::PathAndQuery>().is_err() {
        return Err(TargetError::Path);
    }
    Ok((Server { host, port }, path))
}

/// 비 ASCII 바이트만 `%XX`(UTF-8) 로 — 이미 인코딩된 `%..` 는 그대로. `Location` · 요청 줄에 담을 수 있게.
pub(crate) fn encode_non_ascii(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

fn is_loopback_name(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// `[v6]:port` · `name:port` · `name`. 포트 칸은 있으면 비어 있지 않아야 한다.
fn split_authority(authority: &str) -> Option<(&str, Option<&str>)> {
    if authority.starts_with('[') {
        let close = authority.find(']')?;
        let (host, after) = authority.split_at(close + 1);
        return match after {
            "" => Some((host, None)),
            a => a.strip_prefix(':').map(|p| (host, Some(p))),
        };
    }
    match authority.split_once(':') {
        Some((h, p)) if !p.contains(':') => Some((h, Some(p))),
        Some(_) => None,
        None => Some((authority, None)),
    }
}

fn parse_port(p: &str) -> Option<u16> {
    if p.is_empty() || p.len() > 5 || !p.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    p.parse::<u16>().ok().filter(|p| *p != 0)
}

/// 대소문자를 가리지 않는다 — 대상 서버가 경로 대소문자를 무시하더라도 중계 자신의 경로가 새지 않게.
pub(crate) fn is_reserved(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.starts_with(RESERVED_PREFIX) || lower == RESERVED_PREFIX.trim_end_matches('/')
}

// ── 문지기 ──

/// `Host` 하나가 설정한 이름 + 이 자리의 tailnet 포트(개발 빌드는 `127.0.0.1:<이 자리 리스너 포트>` · `localhost:<…>`)이면 그 출처.
/// 다른 자리의 포트는 받지 않는다. 메서드는 가리지 않는다.
pub(crate) fn relay_origin(hosts: &[&str], allowed: &Allowed, public_port: u16) -> Option<String> {
    let [host] = hosts else {
        return None;
    };
    let host = host.to_ascii_lowercase();
    if let Some(name) = allowed.host.as_deref() {
        if host == format!("{name}:{public_port}") {
            return Some(format!("https://{host}"));
        }
    }
    if allowed.loopback && (host == format!("127.0.0.1:{}", allowed.port) || host == format!("localhost:{}", allowed.port)) {
        return Some(format!("http://{host}"));
    }
    None
}

/// `Origin` 이 있으면 중계 출처와 같아야 한다(`null` · 여럿 거절). 다른 포트의 같은 이름(same-site — 관문 쿠키가 실린다)은 하위 자원을 끌어
/// 쓰지 못하고 최상위 문서 이동과 iframe 이동만 된다(원격 창의 새 탭 링크와 타일의 틀이 그 길).
pub(crate) fn admit(headers: &HeaderMap, relay_origin: &str) -> bool {
    let origins: Vec<&HeaderValue> = headers.get_all(header::ORIGIN).iter().collect();
    match origins.as_slice() {
        [] => {}
        [one] if one.to_str().is_ok_and(|o| o.eq_ignore_ascii_case(relay_origin)) => {}
        _ => return false,
    }
    fetch_site(headers, true)
}

/// 관문 쪽 판정 — 다른 출처(같은 이름의 다른 포트 포함)에서 온 요청은 최상위 문서 이동만. 관문 쿠키는 SameSite=Strict 여도 같은 이름의 다른
/// 포트(same-site)에서 실리므로, 중계된 페이지의 `<img>` · no-cors fetch · iframe 이 관문의 시계 · 부팅 표를 건드리지 못하게 한다.
/// `Sec-Fetch-*` 가 없는 요청(옛 브라우저 · 앱 밖 도구)은 통과 — Origin · 쿠키 판정이 따로 있다.
pub(crate) fn fetch_site_ok(headers: &HeaderMap) -> bool {
    fetch_site(headers, false)
}

/// `same_site_iframe` = 중계만. cross-site 의 iframe 은 어느 쪽도 받지 않는다.
fn fetch_site(headers: &HeaderMap, same_site_iframe: bool) -> bool {
    let fetch = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("");
    let site = fetch("sec-fetch-site");
    if !matches!(site, "same-site" | "cross-site") {
        return true;
    }
    fetch("sec-fetch-mode") == "navigate"
        && match fetch("sec-fetch-dest") {
            "document" => true,
            "iframe" => same_site_iframe && site == "same-site",
            _ => false,
        }
}

/// 틀 안에서 온 문서 요청인가 — 안내 쪽이 관문으로 가는 링크를 빼는 데만 쓴다.
pub(crate) fn is_iframe_request(headers: &HeaderMap) -> bool {
    headers.get("sec-fetch-dest").is_some_and(|v| v.as_bytes() == b"iframe")
}

/// 원격 창(관문 문서)이 틀로 품을 중계 출처들(자리 넷) — 관문 CSP 의 `frame-src` 에 더한다. `loopback_ports` = 자리 순서의 리스너 포트.
pub(crate) fn relay_frame_sources(host: Option<&str>, loopback: bool, loopback_ports: &[u16]) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(name) = host {
        out.extend(Slot::ALL.iter().map(|s| format!("https://{name}:{}", s.public_port())));
    }
    if loopback {
        for port in loopback_ports {
            out.push(format!("http://127.0.0.1:{port}"));
            out.push(format!("http://localhost:{port}"));
        }
    }
    out
}

/// 중계 응답의 `Content-Security-Policy: frame-ancestors …` — 관문 출처(원격 창)만 품을 수 있다. `https://<이름>:*` 는 손으로 다른 https 포트에
/// 건 관문 몫. 만들 수 없으면(이름이 머리 값이 못 되면) 어디에도 품기지 않는 쪽으로 닫는다.
pub(crate) fn frame_ancestors(host: Option<&str>, loopback: bool, gateway_port: u16) -> HeaderValue {
    let mut sources = Vec::new();
    if let Some(name) = host {
        sources.push(format!("https://{name}"));
        sources.push(format!("https://{name}:*"));
    }
    if loopback {
        sources.push(format!("http://127.0.0.1:{gateway_port}"));
        sources.push(format!("http://localhost:{gateway_port}"));
    }
    if sources.is_empty() || sources.iter().any(|s| s.contains([';', ',', ' ', '\''])) {
        return HeaderValue::from_static(FRAME_ANCESTORS_NONE);
    }
    HeaderValue::from_str(&format!("frame-ancestors {}", sources.join(" "))).unwrap_or_else(|_| HeaderValue::from_static(FRAME_ANCESTORS_NONE))
}

const FRAME_ANCESTORS_NONE: &str = "frame-ancestors 'none'";

/// CSP 머리 값 하나(쉼표로 묶인 정책 여럿일 수 있다)에서 `frame-ancestors` 지시문만 뺀다. 다 빠지면 `None`(머리를 버린다).
pub(crate) fn strip_frame_ancestors(value: &str) -> Option<String> {
    let policies: Vec<String> = value
        .split(',')
        .filter_map(|policy| {
            let kept: Vec<&str> = policy
                .split(';')
                .map(str::trim)
                .filter(|d| !d.is_empty())
                .filter(|d| !d.split_ascii_whitespace().next().unwrap_or("").eq_ignore_ascii_case("frame-ancestors"))
                .collect();
            (!kept.is_empty()).then(|| kept.join("; "))
        })
        .collect();
    (!policies.is_empty()).then(|| policies.join(", "))
}

/// 서비스 워커 스크립트 받기 — 한 대상의 워커가 같은 출처(중계)의 다음 대상까지 가로채지 못하게 거절한다.
pub(crate) fn is_service_worker_script(headers: &HeaderMap) -> bool {
    headers.contains_key("service-worker")
}

/// `GET` + `Upgrade: websocket` + `Connection: upgrade`.
pub(crate) fn wants_websocket(method: &hyper::Method, headers: &HeaderMap) -> bool {
    method == hyper::Method::GET && has_token(headers, &header::UPGRADE, "websocket") && has_token(headers, &header::CONNECTION, "upgrade")
}

fn has_token(headers: &HeaderMap, name: &HeaderName, want: &str) -> bool {
    headers
        .get_all(name)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .any(|t| t.trim().eq_ignore_ascii_case(want))
}

// ── 머리 ──

const HOP_BY_HOP: [&str; 9] = [
    "connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "proxy-authorization",
    "proxy-authenticate",
];

/// `Connection` 이 이름 댄 머리도 이 홉 것이다.
fn hop_names(headers: &HeaderMap) -> Vec<String> {
    let mut names: Vec<String> = HOP_BY_HOP.iter().map(|s| s.to_string()).collect();
    for v in headers.get_all(header::CONNECTION).iter().filter_map(|v| v.to_str().ok()) {
        names.extend(v.split(',').map(|t| t.trim().to_ascii_lowercase()).filter(|t| !t.is_empty()));
    }
    names
}

fn is_gate_cookie(name: &str) -> bool {
    name.eq_ignore_ascii_case(DEVICE_COOKIE) || name.eq_ignore_ascii_case(SESSION_COOKIE)
}

/// 관문 쿠키 둘을 뺀 `Cookie` 줄 — 다 빠지면 `None`.
pub(crate) fn strip_gate_cookies<'a>(values: impl Iterator<Item = &'a str>) -> Option<String> {
    let kept: Vec<&str> = values
        .flat_map(|v| v.split(';'))
        .map(str::trim)
        .filter(|pair| !pair.is_empty())
        .filter(|pair| !is_gate_cookie(pair.split('=').next().unwrap_or("").trim()))
        .collect();
    (!kept.is_empty()).then(|| kept.join("; "))
}

/// 중계 출처로 시작하면 대상 출처로 바꾼다. 아니면 `None`(그 머리를 뺀다).
fn swap_origin_prefix(value: &str, from: &str, to: &str) -> Option<String> {
    let head = value.get(..from.len())?;
    if !head.eq_ignore_ascii_case(from) {
        return None;
    }
    let rest = &value[from.len()..];
    (rest.is_empty() || rest.starts_with('/')).then(|| format!("{to}{rest}"))
}

/// 대상에 보낼 머리. 홉 머리 · `X-Forwarded-*` · `Forwarded` · `Tailscale-*` 는 빼고(대상에는 루프백에서 온 요청으로 보인다), `Host` · `Cookie` ·
/// `Origin` · `Referer` 는 바꾼다. WebSocket 이면 업그레이드 머리만 다시 단다.
pub(crate) fn upstream_headers(src: &HeaderMap, target: &Server, relay_origin: &str, websocket: bool) -> HeaderMap {
    let hop = hop_names(src);
    let mut out = HeaderMap::new();
    for (name, value) in src {
        let n = name.as_str();
        if hop.iter().any(|h| h == n)
            || matches!(n, "host" | "cookie" | "origin" | "referer" | "forwarded")
            || n.starts_with("x-forwarded-")
            || n.starts_with("tailscale-")
        {
            continue;
        }
        out.append(name.clone(), value.clone());
    }
    let set = |out: &mut HeaderMap, name: HeaderName, value: &str| {
        if let Ok(v) = HeaderValue::from_str(value) {
            out.insert(name, v);
        }
    };
    set(&mut out, header::HOST, &target.authority());
    if let Some(cookie) = strip_gate_cookies(src.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok())) {
        set(&mut out, header::COOKIE, &cookie);
    }
    let origin = target.origin();
    if let Some(o) = src.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if o.eq_ignore_ascii_case(relay_origin) {
            set(&mut out, header::ORIGIN, &origin);
        }
    }
    if let Some(r) = src.get(header::REFERER).and_then(|v| v.to_str().ok()).and_then(|r| swap_origin_prefix(r, relay_origin, &origin)) {
        set(&mut out, header::REFERER, &r);
    }
    if websocket {
        set(&mut out, header::CONNECTION, "Upgrade");
        set(&mut out, header::UPGRADE, "websocket");
    }
    out
}

/// 원격 브라우저에 돌려줄 머리. 대상이 이름 전체에 걸 수 있는 머리는 버린다 — `Clear-Site-Data`(관문 쿠키까지 지운다) · `Alt-Svc`(중계 출처의
/// 요청을 다른 포트로 돌린다) · `Strict-Transport-Security`(호스트 전체의 정책). 관문 쿠키 이름의 `Set-Cookie` 는 버리고 나머지 쿠키는 `Domain` 을
/// 걷어 호스트 쿠키로만 둔다(tailnet 의 다른 이름으로 흘리지 못하게). 대상 출처를 가리키는 절대 `Location` 은 중계 출처로 바꾼다.
/// 틀 차단(`X-Frame-Options` · CSP 의 `frame-ancestors`)은 걷고 중계의 `frame-ancestors`(`ancestors`)를 **따로 한 줄** 단다 — CSP 머리가
/// 여럿이면 교집합이라 대상의 다른 지시문은 그대로 듣는다. `-Report-Only` 는 건드리지 않는다.
pub(crate) fn downstream_headers(src: &HeaderMap, target: &Server, relay_origin: &str, ancestors: &HeaderValue, upgrade: bool) -> HeaderMap {
    let hop = hop_names(src);
    let mut out = HeaderMap::new();
    for (name, value) in src {
        let n = name.as_str();
        if hop.iter().any(|h| h == n) || matches!(n, "clear-site-data" | "alt-svc" | "strict-transport-security" | "x-frame-options") {
            continue;
        }
        if name == header::CONTENT_SECURITY_POLICY {
            if let Some(nv) = value.to_str().ok().and_then(strip_frame_ancestors).and_then(|v| HeaderValue::from_str(&v).ok()) {
                out.append(header::CONTENT_SECURITY_POLICY, nv);
            }
            continue;
        }
        if name == header::SET_COOKIE {
            let Ok(v) = value.to_str() else { continue };
            if is_gate_cookie(v.split('=').next().unwrap_or("").trim()) {
                continue;
            }
            if let Ok(nv) = HeaderValue::from_str(&strip_cookie_domain(v)) {
                out.append(header::SET_COOKIE, nv);
            }
            continue;
        }
        if name == header::LOCATION {
            if let Ok(v) = value.to_str() {
                if let Ok(nv) = HeaderValue::from_str(&rewrite_location(v, target, relay_origin)) {
                    out.append(header::LOCATION, nv);
                }
            }
            continue;
        }
        out.append(name.clone(), value.clone());
    }
    out.append(header::CONTENT_SECURITY_POLICY, ancestors.clone());
    if upgrade {
        out.insert(header::CONNECTION, HeaderValue::from_static("Upgrade"));
        out.insert(header::UPGRADE, HeaderValue::from_static("websocket"));
    }
    out
}

/// `Set-Cookie` 의 `Domain=` 속성을 뺀다(이름=값과 다른 속성은 그대로).
pub(crate) fn strip_cookie_domain(line: &str) -> String {
    let mut parts = line.split(';');
    let first = parts.next().unwrap_or("").trim();
    let mut out = first.to_string();
    for attr in parts.map(str::trim).filter(|a| !a.is_empty()) {
        if attr.split('=').next().unwrap_or("").trim().eq_ignore_ascii_case("domain") {
            continue;
        }
        out.push_str("; ");
        out.push_str(attr);
    }
    out
}

/// `http://<루프백 이름>:<대상 포트>…`(또는 `//…`)이면 중계 출처로. 루프백 이름 셋은 서로 같은 곳으로 본다(대상이 `localhost` 인데
/// `127.0.0.1` 로 돌려보내는 서버). 상대 주소 · 다른 곳은 그대로.
pub(crate) fn rewrite_location(loc: &str, target: &Server, relay_origin: &str) -> String {
    let rest = if loc.get(..7).is_some_and(|s| s.eq_ignore_ascii_case("http://")) {
        &loc[7..]
    } else if let Some(r) = loc.strip_prefix("//") {
        r
    } else {
        return loc.to_string();
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    let Some((host, port)) = split_authority(authority) else {
        return loc.to_string();
    };
    let port = match port {
        None => Some(80),
        Some(p) => parse_port(p),
    };
    if is_loopback_name(&host.to_ascii_lowercase()) && port == Some(target.port) {
        let tail = if tail.is_empty() { "/" } else { tail };
        let tail = if tail.starts_with('/') { tail.to_string() } else { format!("/{tail}") };
        return format!("{relay_origin}{tail}");
    }
    loc.to_string()
}

// ── 앱 포트 ──

/// 그 포트에서 듣는 프로세스 하나. 실행 파일 이름은 경로 없는 파일 이름(모르면 빈 글자).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Owner {
    pub pid: u32,
    pub ppid: u32,
    pub image: String,
    pub parent_image: String,
}

/// `aynx.exe` · `Aynx.exe` · `aynx-dev.exe` 류(대소문자 무시) — 다른 워크트리 · 다른 빌드의 Aynx 도 앱이다.
pub(crate) fn is_aynx_image(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    stem == "aynx" || stem.starts_with("aynx-") || stem.starts_with("aynx_")
}

/// 그 리스너가 앱(어느 인스턴스든)의 것인가 — 나 · 내 자식 · 내 세션 서버, 또는 주인이나 그 부모의 실행 파일이 Aynx(웹뷰 CDP 는 Aynx 의 자식이 듣는다).
pub(crate) fn is_app_owner(o: &Owner, me: u32, server_pid: Option<u32>) -> bool {
    o.pid == me || o.ppid == me || Some(o.pid) == server_pid || is_aynx_image(&o.image) || is_aynx_image(&o.parent_image)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PortRefusal {
    /// 앱 자신(관문 · 중계 · 세션 서버 · 그 SSH 포트 포워드 · 앱 웹뷰)의 포트.
    App,
    /// 이 OS 에서는 듣는 프로세스를 알 수 없다 — 닫히는 쪽.
    Unknown,
}

/// `fixed` = 앱이 아는 포트(관문 · 중계 · 세션 서버). `owners = None` = 이 OS 에서는 모름. `is_app` 이 참인 주인이 하나라도 있으면 거절.
pub(crate) fn port_refusal(port: u16, fixed: &[u16], owners: Option<&[Owner]>, is_app: impl Fn(&Owner) -> bool) -> Option<PortRefusal> {
    if fixed.contains(&port) {
        return Some(PortRefusal::App);
    }
    match owners {
        None => Some(PortRefusal::Unknown),
        Some(list) if list.iter().any(is_app) => Some(PortRefusal::App),
        Some(_) => None,
    }
}

impl PortRefusal {
    pub(crate) fn message(self, port: u16) -> String {
        use crate::i18n::tr;
        match self {
            PortRefusal::App => tr!(
                ko: "{port} 포트는 Aynx 가 쓰고 있어 열 수 없습니다. 앱 자신의 포트와 SSH 포트 포워딩은 열지 않습니다.",
                en: "Port {port} is used by Aynx and cannot be opened. The app's own ports and SSH port forwards are not opened.",
                port = port
            ),
            PortRefusal::Unknown => tr!(
                ko: "이 OS 에서는 그 포트를 누가 쓰는지 확인할 수 없어 열지 않습니다.",
                en: "Not opened: this OS cannot tell which process uses that port."
            ),
        }
    }
}
