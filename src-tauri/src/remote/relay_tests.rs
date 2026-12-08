//! "로컬 서버 보기" 중계 — 순수 규칙(대상 · 머리 · 문지기 · 앱 포트) · 표 · 무입력 시계, 그리고 실제 소켓으로 중계 리스너를 지나는 시험.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hyper::header::{HeaderMap, HeaderValue};
use hyper::Method;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Notify};

use super::auth::{self, Auth, AuthState, PairPoll};
use super::gate::{DEVICE_COOKIE, SESSION_COOKIE};
use super::gateway::Allowed;
use super::relay::{self, open_session_quiet, Ctx, PortGuard, Relay};
use super::relay_rules::*;

const HOST: &str = "mypc.tailnet-abcd.ts.net";
const S: Duration = Duration::from_secs(1);
/// 시험 중계의 세션 · 대상 재확인 간격.
const CHECK: Duration = Duration::from_millis(200);

fn t(host: &str, port: u16) -> Target {
    Target { host: host.into(), port }
}

// ── 대상 ──────────────────────────────────────────────────────────────────

#[test]
fn targets_are_loopback_http_only() {
    let ok = [
        ("http://localhost:5173", t("localhost", 5173), "/"),
        ("http://LOCALHOST:5173/a/b?c=1#frag", t("localhost", 5173), "/a/b?c=1"),
        ("HTTP://127.0.0.1:3000/", t("127.0.0.1", 3000), "/"),
        ("http://[::1]:8080/x", t("[::1]", 8080), "/x"),
        ("http://localhost", t("localhost", 80), "/"),
        ("http://localhost:5173?x=1", t("localhost", 5173), "/?x=1"),
        ("  http://localhost:5173/  ", t("localhost", 5173), "/"),
        // 비 ASCII 는 UTF-8 퍼센트 인코딩 · 이미 인코딩된 것은 그대로.
        ("http://localhost:5173/문서?q=한", t("localhost", 5173), "/%EB%AC%B8%EC%84%9C?q=%ED%95%9C"),
        ("http://localhost:5173/%EB%AC%B8?a=%20", t("localhost", 5173), "/%EB%AC%B8?a=%20"),
    ];
    for (url, target, path) in ok {
        assert_eq!(parse_target(url), Ok((target, path.to_string())), "{url}");
    }
    let bad = [
        ("https://localhost:5173", TargetError::Scheme),
        ("ftp://localhost:21", TargetError::Scheme),
        ("javascript://localhost:1/%0aalert(1)", TargetError::Scheme),
        ("localhost:5173", TargetError::Shape),
        ("", TargetError::Shape),
        ("http://", TargetError::Shape),
        ("http://user@localhost:5173", TargetError::Shape),
        ("http://localhost:5173@evil.com", TargetError::Shape),
        ("http://localhost:5173/a b", TargetError::Shape),
        ("http://localhost:5173\\@evil.com", TargetError::Shape),
        ("http://localhost:5173/\u{0}", TargetError::Shape),
        ("http://localhost.evil.com:5173", TargetError::NotLoopback),
        ("http://evil.com", TargetError::NotLoopback),
        ("http://localhost.:5173", TargetError::NotLoopback),
        ("http://0x7f.1:5173", TargetError::NotLoopback),
        ("http://0x7f000001:5173", TargetError::NotLoopback),
        ("http://2130706433:5173", TargetError::NotLoopback),
        ("http://0177.0.0.1:5173", TargetError::NotLoopback),
        ("http://127.1:5173", TargetError::NotLoopback),
        ("http://127.0.0.2:5173", TargetError::NotLoopback),
        ("http://0.0.0.0:5173", TargetError::NotLoopback),
        ("http://[::ffff:127.0.0.1]:5173", TargetError::NotLoopback),
        ("http://[0:0:0:0:0:0:0:1]:5173", TargetError::NotLoopback),
        ("http://192.168.0.10:5173", TargetError::NotLoopback),
        ("http://localhost%2e:5173", TargetError::NotLoopback),
        ("http://localhost:0", TargetError::Port),
        ("http://localhost:65536", TargetError::Port),
        ("http://localhost:abc", TargetError::Port),
        ("http://localhost:", TargetError::Port),
        ("http://localhost:+80", TargetError::Port),
        ("http://localhost:5173:1", TargetError::Shape),
        ("http://[::1]x:5173", TargetError::Shape),
        ("http://localhost:5173//evil.com/x", TargetError::Path),
        ("http://localhost:5173/.aynx-relay/open?t=x", TargetError::Path),
        ("http://localhost:5173/.AYNX-RELAY/x", TargetError::Path),
        ("http://localhost:5173/a\u{3000}b", TargetError::Shape),
    ];
    for (url, want) in bad {
        assert_eq!(parse_target(url).map(|_| ()), Err(want), "{url}");
    }
    assert!(parse_target(&format!("http://localhost:5173/{}", "a".repeat(3000))).is_err());
    for e in [TargetError::Shape, TargetError::Scheme, TargetError::NotLoopback, TargetError::Port, TargetError::Path] {
        assert!(!e.message().is_empty());
    }
}

#[test]
fn target_addresses_skip_name_resolution() {
    use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
    let v4 = SocketAddr::from((Ipv4Addr::LOCALHOST, 5173));
    let v6 = SocketAddr::from((Ipv6Addr::LOCALHOST, 5173));
    assert_eq!(t("localhost", 5173).addrs(), vec![v4, v6]);
    assert_eq!(t("127.0.0.1", 5173).addrs(), vec![v4]);
    assert_eq!(t("[::1]", 5173).addrs(), vec![v6]);
    assert_eq!(t("localhost", 5173).authority(), "localhost:5173");
    assert_eq!(t("[::1]", 80).origin(), "http://[::1]:80");
}

// ── 문지기 ────────────────────────────────────────────────────────────────

fn allowed(loopback: bool) -> Allowed {
    Allowed {
        host: Some(HOST.to_string()),
        port: 47824,
        loopback,
    }
}

#[test]
fn host_must_be_the_name_on_8443() {
    let a = allowed(false);
    assert_eq!(relay_origin(&["mypc.tailnet-abcd.ts.net:8443"], &a).as_deref(), Some("https://mypc.tailnet-abcd.ts.net:8443"));
    assert_eq!(relay_origin(&["MyPC.Tailnet-ABCD.ts.net:8443"], &a).as_deref(), Some("https://mypc.tailnet-abcd.ts.net:8443"));
    for bad in [
        HOST, "mypc.tailnet-abcd.ts.net:443", "mypc.tailnet-abcd.ts.net:8444", "evil.com:8443", "mypc.tailnet-abcd.ts.net.evil.com:8443",
        "127.0.0.1:47824", "localhost:47824", "",
    ] {
        assert_eq!(relay_origin(&[bad], &a), None, "{bad}");
    }
    assert_eq!(relay_origin(&[], &a), None);
    assert_eq!(relay_origin(&["mypc.tailnet-abcd.ts.net:8443", "mypc.tailnet-abcd.ts.net:8443"], &a), None);
    let dev = allowed(true);
    assert_eq!(relay_origin(&["127.0.0.1:47824"], &dev).as_deref(), Some("http://127.0.0.1:47824"));
    assert_eq!(relay_origin(&["localhost:47824"], &dev).as_deref(), Some("http://localhost:47824"));
    for bad in ["127.0.0.1:47822", "127.0.0.1", "[::1]:47824"] {
        assert_eq!(relay_origin(&[bad], &dev), None, "{bad}");
    }
}

fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
    let mut h = HeaderMap::new();
    for (k, v) in pairs {
        h.append(hyper::header::HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
    }
    h
}

#[test]
fn origin_and_fetch_metadata_gate() {
    let o = "https://mypc.tailnet-abcd.ts.net:8443";
    assert!(admit(&headers(&[]), o));
    assert!(admit(&headers(&[("origin", o)]), o));
    assert!(admit(&headers(&[("origin", "HTTPS://MYPC.tailnet-abcd.ts.net:8443")]), o));
    for bad in ["https://mypc.tailnet-abcd.ts.net", "https://mypc.tailnet-abcd.ts.net:10000", "null", "", "http://localhost:5173"] {
        assert!(!admit(&headers(&[("origin", bad)]), o), "{bad}");
    }
    assert!(!admit(&headers(&[("origin", o), ("origin", o)]), o), "Origin 둘");
    // 같은 이름의 다른 포트(same-site)는 최상위 문서 이동과 iframe 이동만(원격 창의 타일).
    let site = |s: &str, m: &str, d: &str| headers(&[("sec-fetch-site", s), ("sec-fetch-mode", m), ("sec-fetch-dest", d)]);
    assert!(admit(&site("same-site", "navigate", "document"), o));
    assert!(admit(&site("same-site", "navigate", "iframe"), o));
    assert!(!admit(&site("cross-site", "navigate", "iframe"), o), "cross-site 의 틀");
    assert!(admit(&site("cross-site", "navigate", "document"), o));
    for (m, d) in [("no-cors", "script"), ("no-cors", "image"), ("no-cors", "empty"), ("cors", "empty"), ("navigate", "frame"), ("navigate", "object"), ("no-cors", "iframe")] {
        assert!(!admit(&site("same-site", m, d), o), "same-site {m} {d}");
    }
    // 관문 판정은 그대로 — same-site 의 틀도 거절.
    assert!(!fetch_site_ok(&site("same-site", "navigate", "iframe")));
    assert!(fetch_site_ok(&site("same-site", "navigate", "document")));
    assert!(is_iframe_request(&site("same-origin", "navigate", "iframe")));
    assert!(!is_iframe_request(&site("same-site", "navigate", "document")));
    assert!(!admit(&headers(&[("sec-fetch-site", "cross-site"), ("sec-fetch-mode", "cors")]), o));
    assert!(admit(&headers(&[("sec-fetch-site", "same-origin"), ("sec-fetch-mode", "cors")]), o));
    assert!(admit(&headers(&[("sec-fetch-site", "none"), ("sec-fetch-mode", "navigate")]), o));
    assert!(is_service_worker_script(&headers(&[("service-worker", "script")])));
    assert!(!is_service_worker_script(&headers(&[])));
}

#[test]
fn websocket_needs_get_and_both_tokens() {
    let ws = headers(&[("upgrade", "websocket"), ("connection", "keep-alive, Upgrade")]);
    assert!(wants_websocket(&Method::GET, &ws));
    assert!(!wants_websocket(&Method::POST, &ws));
    assert!(!wants_websocket(&Method::GET, &headers(&[("upgrade", "websocket")])));
    assert!(!wants_websocket(&Method::GET, &headers(&[("upgrade", "h2c"), ("connection", "upgrade")])));
}

// ── 머리 ──────────────────────────────────────────────────────────────────

#[test]
fn gate_cookies_never_reach_the_target() {
    let line = format!("{DEVICE_COOKIE}=aaa; theme=dark; {SESSION_COOKIE}=bbb; sid=1");
    assert_eq!(strip_gate_cookies([line.as_str()].into_iter()).as_deref(), Some("theme=dark; sid=1"));
    let only = format!("{DEVICE_COOKIE}=aaa; {SESSION_COOKIE}=bbb");
    assert_eq!(strip_gate_cookies([only.as_str()].into_iter()), None);
    assert_eq!(strip_gate_cookies(["__host-PL_SES=x; a=1", "b=2"].into_iter()).as_deref(), Some("a=1; b=2"), "대소문자 · 여러 줄");
    assert_eq!(strip_gate_cookies(["  ;  ; "].into_iter()), None);
}

#[test]
fn request_headers_look_local_to_the_target() {
    let relay = "https://mypc.tailnet-abcd.ts.net:8443";
    let src = headers(&[
        ("host", "mypc.tailnet-abcd.ts.net:8443"),
        ("cookie", &format!("{DEVICE_COOKIE}=a; vite=1; {SESSION_COOKIE}=b")),
        ("origin", relay),
        ("referer", "https://mypc.tailnet-abcd.ts.net:8443/src/main.ts?x"),
        ("connection", "keep-alive, x-secret"),
        ("x-secret", "hop"),
        ("keep-alive", "timeout=5"),
        ("transfer-encoding", "chunked"),
        ("x-forwarded-for", "100.64.0.2"),
        ("x-forwarded-proto", "https"),
        ("tailscale-user-login", "me@example.com"),
        ("accept", "text/html"),
        ("content-type", "application/json"),
    ]);
    let out = upstream_headers(&src, &t("localhost", 5173), relay, false);
    assert_eq!(out["host"], "localhost:5173");
    assert_eq!(out["cookie"], "vite=1");
    assert_eq!(out["origin"], "http://localhost:5173");
    assert_eq!(out["referer"], "http://localhost:5173/src/main.ts?x");
    assert_eq!(out["accept"], "text/html");
    assert_eq!(out["content-type"], "application/json");
    for gone in ["connection", "x-secret", "keep-alive", "transfer-encoding", "x-forwarded-for", "x-forwarded-proto", "tailscale-user-login", "upgrade"] {
        assert!(!out.contains_key(gone), "{gone}");
    }
    // 관문 쿠키뿐이면 Cookie 머리가 없다 · 다른 곳 Referer 는 뺀다.
    let src = headers(&[("cookie", &format!("{SESSION_COOKIE}=b")), ("referer", "https://mypc.tailnet-abcd.ts.net/")]);
    let out = upstream_headers(&src, &t("127.0.0.1", 3000), relay, false);
    assert!(!out.contains_key("cookie"));
    assert!(!out.contains_key("referer"));
    assert!(!out.contains_key("origin"));
    // 중계 출처 자체 · 같은 출처의 다른 이름은 바꾸지 않는다.
    let src = headers(&[("referer", "https://mypc.tailnet-abcd.ts.net:84430/x")]);
    assert!(!upstream_headers(&src, &t("localhost", 5173), relay, false).contains_key("referer"));
    // WebSocket — 업그레이드 머리만 다시 단다.
    let src = headers(&[("upgrade", "websocket"), ("connection", "Upgrade"), ("sec-websocket-key", "k"), ("sec-websocket-version", "13"), ("origin", relay)]);
    let out = upstream_headers(&src, &t("localhost", 5173), relay, true);
    assert_eq!(out["upgrade"], "websocket");
    assert_eq!(out["connection"], "Upgrade");
    assert_eq!(out["sec-websocket-key"], "k");
    assert_eq!(out["origin"], "http://localhost:5173");
}

#[test]
fn response_headers_keep_the_gate_safe() {
    let relay = "https://mypc.tailnet-abcd.ts.net:8443";
    let src = headers(&[
        ("set-cookie", "__Host-pl_ses=evil; Path=/; Secure"),
        ("set-cookie", "__host-pl_dev=evil; Path=/; Secure"),
        ("set-cookie", "vite=1; Path=/"),
        ("set-cookie", "wide=1; Domain=.tailnet-abcd.ts.net; Path=/; HttpOnly"),
        ("set-cookie", "wide2=1;domain=mypc.tailnet-abcd.ts.net"),
        ("location", "http://localhost:5173/next?a=1"),
        ("clear-site-data", "\"cookies\""),
        ("alt-svc", "h3=\":9000\"; ma=86400"),
        ("strict-transport-security", "max-age=31536000; includeSubDomains"),
        ("content-security-policy", "default-src 'self'"),
        ("transfer-encoding", "chunked"),
        ("connection", "close"),
        ("content-type", "text/html"),
    ]);
    let out = downstream_headers(&src, &t("localhost", 5173), relay, &anc(), false);
    let cookies: Vec<&str> = out.get_all("set-cookie").iter().map(|v| v.to_str().unwrap()).collect();
    assert_eq!(cookies, ["vite=1; Path=/", "wide=1; Path=/; HttpOnly", "wide2=1"], "Domain 은 걷고 호스트 쿠키로");
    assert_eq!(out["location"], "https://mypc.tailnet-abcd.ts.net:8443/next?a=1");
    let csp: Vec<&str> = out.get_all("content-security-policy").iter().map(|v| v.to_str().unwrap()).collect();
    assert_eq!(csp, ["default-src 'self'", ANC], "대상 정책 + 중계의 틀 정책 따로 한 줄");
    assert_eq!(out["content-type"], "text/html");
    for gone in ["clear-site-data", "transfer-encoding", "connection", "alt-svc", "strict-transport-security"] {
        assert!(!out.contains_key(gone), "{gone}");
    }
    let up = downstream_headers(&headers(&[("upgrade", "websocket"), ("connection", "upgrade"), ("sec-websocket-accept", "x")]), &t("localhost", 5173), relay, &anc(), true);
    assert_eq!(up["upgrade"], "websocket");
    assert_eq!(up["sec-websocket-accept"], "x");
}

const ANC: &str = "frame-ancestors https://mypc.tailnet-abcd.ts.net https://mypc.tailnet-abcd.ts.net:*";

fn anc() -> HeaderValue {
    HeaderValue::from_static(ANC)
}

#[test]
fn target_frame_blocks_are_replaced_by_the_relay_policy() {
    let relay = "https://mypc.tailnet-abcd.ts.net:8443";
    let src = headers(&[
        ("x-frame-options", "DENY"),
        ("content-security-policy", "default-src 'self'; frame-ancestors 'none'; img-src data:"),
        ("content-security-policy", "Frame-Ancestors 'self' https://a.example ; script-src 'self'"),
        ("content-security-policy", "frame-ancestors 'self'"),
        ("content-security-policy", "frame-ancestors 'none', default-src 'none'"),
        ("content-security-policy-report-only", "frame-ancestors 'none'"),
    ]);
    let out = downstream_headers(&src, &t("localhost", 5173), relay, &anc(), false);
    assert!(!out.contains_key("x-frame-options"));
    let csp: Vec<&str> = out.get_all("content-security-policy").iter().map(|v| v.to_str().unwrap()).collect();
    assert_eq!(csp, ["default-src 'self'; img-src data:", "script-src 'self'", "default-src 'none'", ANC]);
    assert_eq!(out["content-security-policy-report-only"], "frame-ancestors 'none'");
    // 대상에 CSP 가 없어도 틀 정책은 붙는다.
    let out = downstream_headers(&headers(&[]), &t("localhost", 5173), relay, &anc(), false);
    assert_eq!(out["content-security-policy"], ANC);

    assert_eq!(strip_frame_ancestors("frame-ancestors 'self'"), None);
    assert_eq!(strip_frame_ancestors(" ; FRAME-ANCESTORS *;"), None);
    assert_eq!(strip_frame_ancestors("default-src 'self';frame-ancestors-x a").as_deref(), Some("default-src 'self'; frame-ancestors-x a"));
}

#[test]
fn frame_policies_name_only_the_gateway_and_relay_origins() {
    assert_eq!(frame_ancestors(Some(HOST), false, 47821), ANC);
    assert_eq!(frame_ancestors(None, true, 47822), "frame-ancestors http://127.0.0.1:47822 http://localhost:47822");
    assert_eq!(
        frame_ancestors(Some(HOST), true, 47822),
        "frame-ancestors https://mypc.tailnet-abcd.ts.net https://mypc.tailnet-abcd.ts.net:* http://127.0.0.1:47822 http://localhost:47822"
    );
    // 비거나 머리 값을 만들 수 없으면 닫힌다.
    assert_eq!(frame_ancestors(None, false, 1), "frame-ancestors 'none'");
    assert_eq!(frame_ancestors(Some("a.ts.net; script-src *"), false, 1), "frame-ancestors 'none'");
    assert_eq!(frame_ancestors(Some("a\nb"), false, 1), "frame-ancestors 'none'");

    assert_eq!(relay_frame_sources(Some(HOST), false, 47823), ["https://mypc.tailnet-abcd.ts.net:8443"]);
    assert_eq!(relay_frame_sources(None, true, 47824), ["http://127.0.0.1:47824", "http://localhost:47824"]);
    assert!(relay_frame_sources(None, false, 47824).is_empty());
}

#[test]
fn locations_are_rewritten_only_for_the_target() {
    let relay = "https://mypc.tailnet-abcd.ts.net:8443";
    let target = t("localhost", 5173);
    for (loc, want) in [
        ("http://localhost:5173/a", "https://mypc.tailnet-abcd.ts.net:8443/a"),
        ("HTTP://LOCALHOST:5173", "https://mypc.tailnet-abcd.ts.net:8443/"),
        ("http://127.0.0.1:5173/b?c", "https://mypc.tailnet-abcd.ts.net:8443/b?c"),
        ("http://[::1]:5173?q", "https://mypc.tailnet-abcd.ts.net:8443/?q"),
        ("//localhost:5173/s", "https://mypc.tailnet-abcd.ts.net:8443/s"),
        ("/relative", "/relative"),
        ("next", "next"),
        ("http://localhost:3000/a", "http://localhost:3000/a"),
        ("https://localhost:5173/a", "https://localhost:5173/a"),
        ("http://evil.com:5173/a", "http://evil.com:5173/a"),
        ("http://user@localhost:5173/a", "http://user@localhost:5173/a"),
        ("http://한글", "http://한글"),
    ] {
        assert_eq!(rewrite_location(loc, &target, relay), want, "{loc}");
    }
    assert_eq!(rewrite_location("http://localhost/x", &t("localhost", 80), relay), "https://mypc.tailnet-abcd.ts.net:8443/x");
}

// ── 앱 포트 ───────────────────────────────────────────────────────────────

#[test]
fn app_ports_and_unknown_owners_are_refused() {
    let fixed = [47821, 47823];
    let me = 100;
    let is_app = |o: &Owner| is_app_owner(o, me, Some(200));
    let owner = |pid: u32, ppid: u32, image: &str, parent_image: &str| Owner { pid, ppid, image: image.into(), parent_image: parent_image.into() };
    let user = owner(300, 50, "node.exe", "Code.exe");
    assert_eq!(port_refusal(47821, &fixed, Some(&[]), is_app), Some(PortRefusal::App));
    assert_eq!(port_refusal(5173, &fixed, Some(std::slice::from_ref(&user)), is_app), None);
    assert_eq!(port_refusal(5173, &fixed, Some(&[]), is_app), None, "아무도 듣지 않음 — 붙을 때 다시 본다");
    // 세션 서버(포워드) · 웹뷰(GUI 의 자식 — CDP) · GUI 자신 · 다른 Aynx 인스턴스(관문 · 세션 서버) · 그 웹뷰(부모가 Aynx).
    for app in [
        owner(200, 1, "aynx.exe", "explorer.exe"),
        owner(400, me, "msedgewebview2.exe", "aynx.exe"),
        owner(me, 1, "aynx.exe", "explorer.exe"),
        owner(500, 1, "Aynx.exe", "explorer.exe"),
        owner(600, 700, "msedgewebview2.exe", "AYNX.EXE"),
        owner(800, 1, "aynx-dev.exe", ""),
    ] {
        assert_eq!(port_refusal(9222, &fixed, Some(&[user.clone(), app.clone()]), is_app), Some(PortRefusal::App), "{app:?}");
    }
    for name in ["aynx.exe", "AYNX.exe", "aynx", "aynx-dev.exe", "aynx_lib-0123.exe"] {
        assert!(is_aynx_image(name), "{name}");
    }
    for name in ["", "aynxfoo.exe", "myaynx.exe", "node.exe", "msedgewebview2.exe", "aynx.exe.bak"] {
        assert!(!is_aynx_image(name), "{name}");
    }
    assert_eq!(port_refusal(5173, &fixed, None, is_app), Some(PortRefusal::Unknown), "모르면 닫는다");
    assert!(PortRefusal::App.message(9222).contains("9222"));
}

/// 이 시험 프로세스가 듣는 포트는 앱 포트로 거절된다(Windows — 실제 OS 표).
#[cfg(windows)]
#[test]
fn own_listener_is_refused_by_the_os_table() {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let err = relay::check_app_port(port, 1, 2).unwrap_err();
    assert!(err.contains(&port.to_string()), "{err}");
    drop(l);
    assert_eq!(relay::check_app_port(port, 1, 2), Ok(()), "닫힌 포트");
    assert!(relay::check_app_port(1, 1, 2).is_err(), "관문 포트");
}

/// `[::1]` 에만 듣는 리스너도 OS 표(IPv6)에서 주인이 이 프로세스로 나온다.
#[cfg(windows)]
#[test]
fn ipv6_only_listener_is_found_in_the_os_table() {
    let Ok(l) = std::net::TcpListener::bind("[::1]:0") else {
        eprintln!("IPv6 루프백이 없어 건너뜀");
        return;
    };
    let port = l.local_addr().unwrap().port();
    let owners = relay::listener_owners(port).expect("Windows 는 표를 읽는다");
    let me = owners.iter().find(|o| o.pid == std::process::id()).expect("주인이 나여야");
    assert!(!me.image.is_empty(), "{me:?}");
    assert!(relay::check_app_port(port, 1, 2).is_err());
}

// ── 표 · 시계 ─────────────────────────────────────────────────────────────

#[test]
fn tickets_are_one_shot_short_lived_and_session_bound() {
    let r = Relay::default();
    let (a, b) = ([1u8; 32], [2u8; 32]);
    let t0 = Instant::now();
    let tk = r.issue(&a, t("localhost", 5173), "/x".into(), t0).unwrap();
    assert_eq!(r.take(tk.as_str(), &b, t0), None, "다른 세션");
    assert_eq!(r.take(tk.as_str(), &a, t0), None, "다른 세션이 쓰려 한 순간 끝났다");
    let tk = r.issue(&a, t("localhost", 5173), "/x".into(), t0).unwrap();
    assert_eq!(r.take(tk.as_str(), &a, t0 + S), Some((t("localhost", 5173), "/x".to_string())));
    assert_eq!(r.take(tk.as_str(), &a, t0 + S), None, "한 번만");
    let tk = r.issue(&a, t("localhost", 5173), "/".into(), t0).unwrap();
    assert_eq!(r.take(tk.as_str(), &a, t0 + relay::TICKET_TTL), None, "수명 끝");
    assert_eq!(r.take("not-a-ticket", &a, t0), None);
    // 대상 — 처음 · 바뀜만 참.
    assert!(r.set_target(&a, t("localhost", 5173)));
    assert!(!r.set_target(&a, t("localhost", 5173)));
    assert!(r.set_target(&a, t("localhost", 3000)));
    assert_eq!(r.target(&a), Some(t("localhost", 3000)));
    assert_eq!(r.target(&b), None);
}

/// 페어링 + 세션 하나 — (기기 토큰, 세션 토큰).
fn opened(st: &mut AuthState, now: Instant, idle: Duration) -> (String, String) {
    let (ticket, notice) = st.pair_request(now, "Edge".into(), None, None).unwrap();
    st.pair_respond(&notice.request_id, true, now).unwrap();
    let PairPoll::Allowed { token, device_id } = st.pair_poll(ticket.poll.as_str(), now, "s") else {
        panic!("허용이어야");
    };
    let ses = st.open_session(&device_id, idle, now).unwrap();
    (token.as_str().to_string(), ses.as_str().to_string())
}

fn cookie_headers(dev: &str, ses: &str) -> HeaderMap {
    headers(&[("cookie", &format!("{DEVICE_COOKIE}={dev}; {SESSION_COOKIE}={ses}"))])
}

#[test]
fn relay_requests_do_not_rewind_the_idle_clock() {
    let t0 = Instant::now();
    let mut st = AuthState::new(Vec::new());
    let (dev, ses) = opened(&mut st, t0, 10 * S);
    let auth = Auth::for_test(st);
    let h = cookie_headers(&dev, &ses);
    assert!(open_session_quiet(&auth, &h, t0 + 9 * S).is_some());
    let key = auth::session_key(&ses).unwrap();
    assert!(!auth.lock().session_alive(&key, t0 + 11 * S), "중계 요청이 시계를 되감았다");
    assert!(open_session_quiet(&auth, &h, t0 + 11 * S).is_none());
    // 기기 쿠키만 · 다른 기기의 세션은 열림이 아니다.
    let mut st = AuthState::new(Vec::new());
    let (dev_a, _) = opened(&mut st, t0, 60 * S);
    let (_, ses_b) = opened(&mut st, t0, 60 * S);
    let auth = Auth::for_test(st);
    assert!(open_session_quiet(&auth, &headers(&[("cookie", &format!("{DEVICE_COOKIE}={dev_a}"))]), t0).is_none());
    assert!(open_session_quiet(&auth, &cookie_headers(&dev_a, &ses_b), t0).is_none());
}

// ── 실제 소켓 ─────────────────────────────────────────────────────────────

/// 날것의 HTTP 로 답하는 작은 대상 서버. 받은 요청 머리를 모은다.
struct Upstream {
    port: u16,
    heads: Arc<Mutex<Vec<String>>>,
    release: Arc<Notify>,
}

async fn read_head(s: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    while !buf.ends_with(b"\r\n\r\n") {
        if s.read(&mut byte).await.ok()? == 0 {
            return None;
        }
        buf.push(byte[0]);
    }
    Some(String::from_utf8_lossy(&buf).into_owned())
}

async fn upstream() -> Upstream {
    upstream_at("127.0.0.1:0").await
}

async fn upstream_at(bind: &str) -> Upstream {
    let l = TcpListener::bind(bind).await.unwrap();
    let port = l.local_addr().unwrap().port();
    let heads: Arc<Mutex<Vec<String>>> = Arc::default();
    let release = Arc::new(Notify::new());
    let (h, rel) = (Arc::clone(&heads), Arc::clone(&release));
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else { return };
            let h = Arc::clone(&h);
            let rel = Arc::clone(&rel);
            tokio::spawn(async move {
                let Some(head) = read_head(&mut s).await else { return };
                h.lock().unwrap().push(head.clone());
                let path = head.split_whitespace().nth(1).unwrap_or("").to_string();
                match path.as_str() {
                    "/hello" => {
                        let body = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nSet-Cookie: {SESSION_COOKIE}=evil; Path=/; Secure\r\nSet-Cookie: app=1\r\n\
                             Clear-Site-Data: \"cookies\"\r\nLocation: http://localhost:{port}/next\r\nX-Frame-Options: DENY\r\n\
                             Content-Security-Policy: frame-ancestors 'none'; default-src 'self'\r\nConnection: close\r\n\r\nok"
                        );
                        let _ = s.write_all(body.as_bytes()).await;
                    }
                    "/stream" => {
                        let _ = s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nfirst\r\n").await;
                        rel.notified().await;
                        let _ = s.write_all(b"6\r\nsecond\r\n0\r\n\r\n").await;
                    }
                    "/ws" => {
                        let _ = s
                            .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: x\r\n\r\n")
                            .await;
                        let mut buf = [0u8; 64];
                        while let Ok(n) = s.read(&mut buf).await {
                            if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                                break;
                            }
                        }
                    }
                    _ => {
                        let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    }
                }
            });
        }
    });
    Upstream { port, heads, release }
}

struct Rig {
    port: u16,
    auth: Arc<Auth>,
    relay: Arc<Relay>,
    halt: watch::Sender<bool>,
    dev: String,
    ses: String,
    /// 페어링만 된 기기.
    paired_dev: String,
}

async fn rig(guard: PortGuard) -> Rig {
    let now = Instant::now();
    let mut st = AuthState::new(Vec::new());
    let (dev, ses) = opened(&mut st, now, 600 * S);
    let (ticket, notice) = st.pair_request(now, "Phone".into(), None, None).unwrap();
    st.pair_respond(&notice.request_id, true, now).unwrap();
    let PairPoll::Allowed { token, .. } = st.pair_poll(ticket.poll.as_str(), now, "s") else {
        panic!("허용이어야");
    };
    let auth = Arc::new(Auth::for_test(st));
    let relay = Arc::new(Relay::default());
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let mut ctx = Ctx::new(
        Arc::clone(&auth),
        Arc::clone(&relay),
        Allowed { host: Some(HOST.into()), port, loopback: true },
        47822,
        Some(format!("https://{HOST}/")),
        "http://127.0.0.1:47822/".into(),
        guard,
    );
    ctx.check_every = CHECK;
    let (halt, halted) = watch::channel(false);
    tokio::spawn(relay::serve(l, Arc::new(ctx), halted));
    Rig {
        port,
        auth,
        relay,
        halt,
        dev,
        ses,
        paired_dev: token.as_str().to_string(),
    }
}

fn allow_all() -> PortGuard {
    Arc::new(|_| Ok(()))
}

async fn send(port: u16, request: &str) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    s.write_all(request.as_bytes()).await.unwrap();
    let mut out = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), s.read_to_end(&mut out)).await.expect("시한").unwrap();
    String::from_utf8_lossy(&out).into_owned()
}

fn get(rig: &Rig, path: &str, cookie: &str, extra: &str) -> String {
    format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nCookie: {cookie}\r\n{extra}Connection: close\r\n\r\n", rig.port)
}

fn open_cookie(rig: &Rig) -> String {
    format!("{DEVICE_COOKIE}={}; {SESSION_COOKIE}={}; theme=dark", rig.dev, rig.ses)
}

fn status(resp: &str) -> &str {
    resp.split_whitespace().nth(1).unwrap_or("")
}

fn has_header(resp: &str, line: &str) -> bool {
    resp.split("\r\n\r\n").next().unwrap_or("").lines().any(|l| l.eq_ignore_ascii_case(line))
}

/// 앱의 표 → `/open` → 그 세션의 대상. 표는 한 번 · 그 세션만 · 대상이 바뀔 때 저장소를 지운다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn open_sets_the_target_once_per_ticket() {
    let up = upstream().await;
    let rig = rig(allow_all()).await;
    let key = auth::session_key(&rig.ses).unwrap();
    let tk = rig.relay.issue(&key, t("127.0.0.1", up.port), "/app/?x=1".into(), Instant::now()).unwrap();
    let open = format!("/.aynx-relay/open?t={}", tk.as_str());
    // 페어링만 된 기기는 열지 못한다(표를 쓰지도 않는다).
    let paired = format!("{DEVICE_COOKIE}={}", rig.paired_dev);
    assert_eq!(status(&send(rig.port, &get(&rig, &open, &paired, "")).await), "401");
    let r = send(rig.port, &get(&rig, &open, &open_cookie(&rig), "")).await;
    assert_eq!(status(&r), "302", "{r}");
    assert!(has_header(&r, "location: /app/?x=1"), "{r}");
    assert!(has_header(&r, "clear-site-data: \"cache\", \"storage\""), "{r}");
    assert!(has_header(&r, "referrer-policy: no-referrer"), "{r}");
    assert_eq!(rig.relay.target(&key), Some(t("127.0.0.1", up.port)));
    assert_eq!(status(&send(rig.port, &get(&rig, &open, &open_cookie(&rig), "")).await), "410", "한 번만");
    // 같은 대상을 다시 열면 지우지 않는다.
    let tk = rig.relay.issue(&key, t("127.0.0.1", up.port), "/".into(), Instant::now()).unwrap();
    let r = send(rig.port, &get(&rig, &format!("/.aynx-relay/open?t={}", tk.as_str()), &open_cookie(&rig), "")).await;
    assert_eq!(status(&r), "302");
    assert!(!r.to_ascii_lowercase().contains("clear-site-data"), "{r}");
    // POST · 다른 /.aynx-relay/ 경로는 대상에 가지 않는다.
    let post = format!("POST {open} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", rig.port);
    assert_eq!(status(&send(rig.port, &post).await), "405");
    assert_eq!(status(&send(rig.port, &get(&rig, "/.aynx-relay/x", &open_cookie(&rig), "")).await), "404");
    assert!(up.heads.lock().unwrap().is_empty(), "중계 자신의 경로가 대상에 닿았다");
    // 비 ASCII 경로는 인코딩해 보낸다 · 갈 곳을 못 만들면 대상을 바꾸지 않는다.
    let tk = rig.relay.issue(&key, t("localhost", 3000), "/문서".into(), Instant::now()).unwrap();
    let r = send(rig.port, &get(&rig, &format!("/.aynx-relay/open?t={}", tk.as_str()), &open_cookie(&rig), "")).await;
    assert_eq!(status(&r), "302", "{r}");
    assert!(has_header(&r, "location: /%EB%AC%B8%EC%84%9C"), "{r}");
    let tk = rig.relay.issue(&key, t("localhost", 4000), "/a\u{7f}".into(), Instant::now()).unwrap();
    let r = send(rig.port, &get(&rig, &format!("/.aynx-relay/open?t={}", tk.as_str()), &open_cookie(&rig), "")).await;
    assert_eq!(status(&r), "400", "{r}");
    assert_eq!(rig.relay.target(&key), Some(t("localhost", 3000)), "갈 곳 없이 대상만 바뀌었다");
    let _ = rig.halt.send(true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn requests_pass_only_for_open_sessions_and_never_carry_gate_cookies() {
    let up = upstream().await;
    let rig = rig(allow_all()).await;
    let key = auth::session_key(&rig.ses).unwrap();
    // 대상이 없으면 안내 쪽.
    assert_eq!(status(&send(rig.port, &get(&rig, "/hello", &open_cookie(&rig), "")).await), "404");
    rig.relay.set_target(&key, t("127.0.0.1", up.port));
    // 열림이 아닌 쿠키 · 쿠키 없음 · 엉뚱한 Host · 다른 출처.
    let paired = format!("{DEVICE_COOKIE}={}", rig.paired_dev);
    assert_eq!(status(&send(rig.port, &get(&rig, "/hello", &paired, "")).await), "401");
    assert_eq!(status(&send(rig.port, &get(&rig, "/hello", "a=1", "")).await), "401");
    let wrong_host = format!("GET /hello HTTP/1.1\r\nHost: evil.com\r\nCookie: {}\r\nConnection: close\r\n\r\n", open_cookie(&rig));
    assert_eq!(status(&send(rig.port, &wrong_host).await), "421");
    let other_origin = get(&rig, "/hello", &open_cookie(&rig), &format!("Origin: https://{HOST}\r\n"));
    assert_eq!(status(&send(rig.port, &other_origin).await), "403");
    let sw = get(&rig, "/sw.js", &open_cookie(&rig), "Service-Worker: script\r\n");
    assert_eq!(status(&send(rig.port, &sw).await), "403");
    assert!(up.heads.lock().unwrap().is_empty(), "막힌 요청이 대상에 닿았다");

    let r = send(rig.port, &get(&rig, "/hello", &open_cookie(&rig), "X-Forwarded-For: 100.64.0.9\r\n")).await;
    assert_eq!(status(&r), "200", "{r}");
    assert!(r.ends_with("ok"), "{r}");
    assert!(has_header(&r, "set-cookie: app=1"), "{r}");
    assert!(!r.contains(SESSION_COOKIE), "관문 쿠키 이름의 Set-Cookie 가 지나갔다: {r}");
    assert!(!r.to_ascii_lowercase().contains("clear-site-data"), "{r}");
    assert!(has_header(&r, &format!("location: http://127.0.0.1:{}/next", rig.port)), "{r}");
    let head = up.heads.lock().unwrap().last().cloned().unwrap();
    let lower = head.to_ascii_lowercase();
    assert!(lower.contains(&format!("host: 127.0.0.1:{}\r\n", up.port)), "{head}");
    assert!(lower.contains("cookie: theme=dark\r\n"), "{head}");
    assert!(!head.contains(DEVICE_COOKIE) && !head.contains(SESSION_COOKIE), "관문 쿠키가 대상에 닿았다: {head}");
    assert!(!lower.contains("x-forwarded-for"), "{head}");

    // 대상 포트가 앱 포트로 바뀐 경우(붙을 때 다시 본다).
    let refuse = rig_refusing(up.port).await;
    let rkey = auth::session_key(&refuse.ses).unwrap();
    refuse.relay.set_target(&rkey, t("127.0.0.1", up.port));
    let before = up.heads.lock().unwrap().len();
    assert_eq!(status(&send(refuse.port, &get(&refuse, "/hello", &open_cookie(&refuse), "")).await), "403");
    assert_eq!(up.heads.lock().unwrap().len(), before);
    let _ = rig.halt.send(true);
    let _ = refuse.halt.send(true);
}

/// 시험 중계(`rig`)의 틀 정책 — 이름 + 개발 루프백, 관문 포트 47822.
const RIG_ANCESTORS: &str =
    "frame-ancestors https://mypc.tailnet-abcd.ts.net https://mypc.tailnet-abcd.ts.net:* http://127.0.0.1:47822 http://localhost:47822";

/// 원격 창 타일의 틀(same-site iframe 이동)로 열어도 `/open` 은 새 탭과 같고, 안내 쪽 · 대상 응답은 관문 출처만 품을 수 있으며 틀 안의
/// 안내 쪽에는 관문 링크가 없다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn iframe_navigations_open_the_same_way_and_fit_in_the_tile() {
    let up = upstream().await;
    let rig = rig(allow_all()).await;
    let key = auth::session_key(&rig.ses).unwrap();
    let frame = "Sec-Fetch-Site: same-site\r\nSec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: iframe\r\n";
    let tk = rig.relay.issue(&key, t("127.0.0.1", up.port), "/hello".into(), Instant::now()).unwrap();
    let open = format!("/.aynx-relay/open?t={}", tk.as_str());
    let r = send(rig.port, &get(&rig, &open, &open_cookie(&rig), frame)).await;
    assert_eq!(status(&r), "302", "{r}");
    assert!(has_header(&r, "location: /hello"), "{r}");
    assert!(has_header(&r, "clear-site-data: \"cache\", \"storage\""), "{r}");
    assert_eq!(rig.relay.target(&key), Some(t("127.0.0.1", up.port)));
    // 표는 한 번 — 둘째는 틀 안의 안내 쪽(링크 없음 · 관문 출처만 품음).
    let r = send(rig.port, &get(&rig, &open, &open_cookie(&rig), frame)).await;
    assert_eq!(status(&r), "410", "{r}");
    assert!(!r.contains("<a "), "틀 안에 관문 링크: {r}");
    assert!(has_header(&r, &format!("content-security-policy: {RIG_ANCESTORS}")), "{r}");
    assert!(!r.contains("frame-ancestors 'none'"), "{r}");
    // 틀 밖(새 탭)의 안내 쪽에는 링크가 있다.
    let r = send(rig.port, &get(&rig, &open, &open_cookie(&rig), "")).await;
    assert_eq!(status(&r), "410", "{r}");
    assert!(r.contains("<a href=\"http://127.0.0.1:47822/\">"), "{r}");
    assert!(has_header(&r, &format!("content-security-policy: {RIG_ANCESTORS}")), "{r}");
    // cross-site 의 틀은 거절 · 대상에 닿지 않는다.
    let cross = "Sec-Fetch-Site: cross-site\r\nSec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: iframe\r\n";
    assert_eq!(status(&send(rig.port, &get(&rig, "/hello", &open_cookie(&rig), cross)).await), "403");
    assert!(up.heads.lock().unwrap().is_empty(), "막힌 요청이 대상에 닿았다");
    // 대상의 틀 차단은 걷히고 중계의 틀 정책이 따로 붙는다.
    let r = send(rig.port, &get(&rig, "/hello", &open_cookie(&rig), frame)).await;
    assert_eq!(status(&r), "200", "{r}");
    assert!(!r.to_ascii_lowercase().contains("x-frame-options"), "{r}");
    assert!(has_header(&r, "content-security-policy: default-src 'self'"), "{r}");
    assert!(has_header(&r, &format!("content-security-policy: {RIG_ANCESTORS}")), "{r}");
    assert!(!r.contains("frame-ancestors 'none'"), "{r}");
    let _ = rig.halt.send(true);
}

async fn rig_refusing(port: u16) -> Rig {
    rig(Arc::new(move |p| if p == port { Err("app".into()) } else { Ok(()) })).await
}

/// 응답 몸을 모으지 않고 흘린다 — 대상이 둘째 조각을 보내기 전에 첫 조각이 원격에 닿는다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn responses_stream() {
    let up = upstream().await;
    let rig = rig(allow_all()).await;
    rig.relay.set_target(&auth::session_key(&rig.ses).unwrap(), t("127.0.0.1", up.port));
    let mut s = TcpStream::connect(("127.0.0.1", rig.port)).await.unwrap();
    s.write_all(get(&rig, "/stream", &open_cookie(&rig), "").as_bytes()).await.unwrap();
    let mut got = Vec::new();
    let mut buf = [0u8; 256];
    let deadline = Instant::now() + Duration::from_secs(10);
    while !String::from_utf8_lossy(&got).contains("first") {
        assert!(Instant::now() < deadline, "첫 조각이 오지 않았다: {}", String::from_utf8_lossy(&got));
        let n = tokio::time::timeout(Duration::from_secs(10), s.read(&mut buf)).await.unwrap().unwrap();
        assert!(n > 0, "끊겼다");
        got.extend_from_slice(&buf[..n]);
    }
    assert!(!String::from_utf8_lossy(&got).contains("second"));
    up.release.notify_one();
    tokio::time::timeout(Duration::from_secs(10), s.read_to_end(&mut got)).await.unwrap().unwrap();
    assert!(String::from_utf8_lossy(&got).contains("second"));
    let _ = rig.halt.send(true);
}

/// WebSocket 업그레이드가 지나가 바이트가 오가고, 중계가 멈추면 끊긴다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn websocket_upgrades_pass_and_close_on_halt() {
    let up = upstream().await;
    let rig = rig(allow_all()).await;
    rig.relay.set_target(&auth::session_key(&rig.ses).unwrap(), t("127.0.0.1", up.port));
    let mut s = TcpStream::connect(("127.0.0.1", rig.port)).await.unwrap();
    let req = format!(
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nCookie: {cookie}\r\nOrigin: http://127.0.0.1:{port}\r\nUpgrade: websocket\r\n\
         Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
        port = rig.port,
        cookie = open_cookie(&rig)
    );
    s.write_all(req.as_bytes()).await.unwrap();
    let head = tokio::time::timeout(Duration::from_secs(10), read_head(&mut s)).await.unwrap().unwrap();
    assert_eq!(status(&head), "101", "{head}");
    assert!(has_header(&head, "upgrade: websocket"), "{head}");
    s.write_all(b"ping").await.unwrap();
    let mut buf = [0u8; 4];
    tokio::time::timeout(Duration::from_secs(10), s.read_exact(&mut buf)).await.unwrap().unwrap();
    assert_eq!(&buf, b"ping");
    let seen = up.heads.lock().unwrap().last().cloned().unwrap().to_ascii_lowercase();
    assert!(seen.contains(&format!("origin: http://127.0.0.1:{}\r\n", up.port)), "{seen}");
    assert!(seen.contains("upgrade: websocket"), "{seen}");
    let _ = rig.halt.send(true);
    let mut rest = Vec::new();
    let closed = tokio::time::timeout(Duration::from_secs(5), s.read_to_end(&mut rest)).await;
    assert!(closed.is_ok(), "멈춘 뒤에도 업그레이드된 연결이 남았다");
}

/// 업그레이드까지 마치고 바이트 하나가 오가는 것을 본 연결.
async fn open_ws(rig: &Rig) -> TcpStream {
    let mut s = TcpStream::connect(("127.0.0.1", rig.port)).await.unwrap();
    let req = format!(
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nCookie: {cookie}\r\nUpgrade: websocket\r\n\
         Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
        port = rig.port,
        cookie = open_cookie(rig)
    );
    s.write_all(req.as_bytes()).await.unwrap();
    let head = tokio::time::timeout(Duration::from_secs(10), read_head(&mut s)).await.unwrap().unwrap();
    assert_eq!(status(&head), "101", "{head}");
    s.write_all(b"p").await.unwrap();
    let mut b = [0u8; 1];
    tokio::time::timeout(Duration::from_secs(10), s.read_exact(&mut b)).await.unwrap().unwrap();
    s
}

/// 첫 조각까지 받은 흐르는 응답.
async fn open_stream(rig: &Rig) -> TcpStream {
    let mut s = TcpStream::connect(("127.0.0.1", rig.port)).await.unwrap();
    s.write_all(get(rig, "/stream", &open_cookie(rig), "").as_bytes()).await.unwrap();
    let mut got = Vec::new();
    let mut buf = [0u8; 256];
    while !String::from_utf8_lossy(&got).contains("first") {
        let n = tokio::time::timeout(Duration::from_secs(10), s.read(&mut buf)).await.unwrap().unwrap();
        assert!(n > 0, "끊겼다");
        got.extend_from_slice(&buf[..n]);
    }
    s
}

/// 상대가 끊을 때까지 읽는다 — 시한 안에 끊기면 참.
async fn closes_within(s: &mut TcpStream, within: Duration) -> bool {
    let mut rest = Vec::new();
    tokio::time::timeout(within, s.read_to_end(&mut rest)).await.is_ok()
}

/// 대상이 바뀌거나 세션이 끝나면 열린 WebSocket · 흐르는 응답이 재확인 간격 안에 끊긴다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn open_connections_close_when_the_target_changes_or_the_session_ends() {
    let up = upstream().await;
    let rig = rig(allow_all()).await;
    let key = auth::session_key(&rig.ses).unwrap();
    let first = t("127.0.0.1", up.port);
    rig.relay.set_target(&key, first.clone());

    let mut ws = open_ws(&rig).await;
    let mut stream = open_stream(&rig).await;
    assert!(!closes_within(&mut ws, 3 * CHECK).await, "대상이 그대로인데 끊겼다");
    rig.relay.set_target(&key, t("localhost", 1));
    assert!(closes_within(&mut ws, 10 * CHECK).await, "대상이 바뀐 뒤에도 WebSocket 이 남았다");
    assert!(closes_within(&mut stream, 10 * CHECK).await, "대상이 바뀐 뒤에도 흐르는 응답이 남았다");

    rig.relay.set_target(&key, first);
    let mut ws = open_ws(&rig).await;
    let mut stream = open_stream(&rig).await;
    assert!(rig.auth.lock().close_session(&rig.ses));
    assert!(closes_within(&mut ws, 10 * CHECK).await, "세션이 끝난 뒤에도 WebSocket 이 남았다");
    assert!(closes_within(&mut stream, 10 * CHECK).await, "세션이 끝난 뒤에도 흐르는 응답이 남았다");
    up.release.notify_waiters();
    let _ = rig.halt.send(true);
}

/// `localhost` 대상이 `[::1]` 에만 들어도 v4 거절을 기다리지 않고 붙고, 붙은 주소를 다음에 먼저 쓴다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn localhost_reaches_an_ipv6_only_server_without_waiting_for_v4() {
    use std::net::{Ipv6Addr, SocketAddr};
    let Ok(probe) = std::net::TcpListener::bind("[::1]:0") else {
        eprintln!("IPv6 루프백이 없어 건너뜀");
        return;
    };
    drop(probe);
    let up = upstream_at("[::1]:0").await;
    let (_, won) = relay::race(t("localhost", up.port).addrs()).await.expect("붙어야");
    assert_eq!(won, SocketAddr::from((Ipv6Addr::LOCALHOST, up.port)));

    let rig = rig(allow_all()).await;
    rig.relay.set_target(&auth::session_key(&rig.ses).unwrap(), t("localhost", up.port));
    for round in 0..2 {
        let started = Instant::now();
        let r = send(rig.port, &get(&rig, "/hello", &open_cookie(&rig), "")).await;
        assert_eq!(status(&r), "200", "{r}");
        assert!(started.elapsed() < Duration::from_millis(1500), "{round}번째: {:?}", started.elapsed());
    }
    let _ = rig.halt.send(true);
}

/// 끝난 옛 회차는 다음 회차가 낸 표 · 대상을 지우지 않는다.
#[test]
fn an_old_run_does_not_clear_the_new_runs_state() {
    let inner = Arc::new(Mutex::new(super::Inner::default()));
    let relay = Relay::default();
    let key = [7u8; 32];
    inner.lock().unwrap().relay_generation = 1;
    let old = relay::RelayHandle { inner: Arc::clone(&inner), generation: 1 };
    inner.lock().unwrap().relay_generation = 2;
    let tk = relay.issue(&key, t("localhost", 5173), "/".into(), Instant::now()).unwrap();
    relay.set_target(&key, t("localhost", 5173));
    old.clear_if_current(&relay);
    assert_eq!(relay.target(&key), Some(t("localhost", 5173)), "옛 회차가 새 대상을 지웠다");
    let new = relay::RelayHandle { inner: Arc::clone(&inner), generation: 2 };
    new.clear_if_current(&relay);
    assert_eq!(relay.target(&key), None);
    assert_eq!(relay.take(tk.as_str(), &key, Instant::now()), None);
}
