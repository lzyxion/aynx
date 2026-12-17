use super::funnel::{port_is_funneled, self_dns_name, targets_port};
use super::gateway::{asset_response, check_request, Allowed, Reject};
use super::static_files::{compressible, gateway_csp, inline_script_hashes, negotiate_encoding, safe_asset_path, Encoding};
use super::*;

use http_body_util::BodyExt;
use hyper::header::{HeaderMap, HeaderValue, ACCEPT_ENCODING};
use hyper::Method;
use tauri::utils::config::Csp;

const HOST: &str = "mypc.tailnet-abcd.ts.net";

fn allowed(loopback: bool) -> Allowed {
    Allowed {
        host: Some(HOST.to_string()),
        port: 47822,
        loopback,
    }
}

// ── 문지기: Host · Origin · 메서드 ─────────────────────────────────────────────

#[test]
fn host_must_be_the_configured_ts_net_name() {
    let a = allowed(false);
    assert_eq!(check_request(&Method::GET, "/", &[HOST], None, &a), Ok(()));
    assert_eq!(check_request(&Method::GET, "/", &["MyPC.Tailnet-ABCD.ts.net"], None, &a), Ok(()));
    // `tailscale serve --https=<포트>` 면 Host 에 포트가 붙는다.
    assert_eq!(check_request(&Method::GET, "/", &["mypc.tailnet-abcd.ts.net:47821"], None, &a), Ok(()));
    for bad in [
        "evil.example.com",
        "mypc.tailnet-abcd.ts.net.evil.com",
        "xmypc.tailnet-abcd.ts.net",
        "mypc.tailnet-abcd.ts.net:",
        "mypc.tailnet-abcd.ts.net:99999",
        "mypc.tailnet-abcd.ts.net:80x",
        "127.0.0.1:47822",
        "localhost:47822",
        "",
    ] {
        assert_eq!(check_request(&Method::GET, "/", &[bad], None, &a), Err(Reject::Host), "{bad}");
    }
    // 없음 · 둘
    assert_eq!(check_request(&Method::GET, "/", &[], None, &a), Err(Reject::Host));
    assert_eq!(check_request(&Method::GET, "/", &[HOST, HOST], None, &a), Err(Reject::Host));
    // 중계 자리의 공개 포트(8443–8446)로 온 요청은 관문 것이 아니다 — 중계된 페이지와 같은 출처다.
    for relay in [
        "mypc.tailnet-abcd.ts.net:8443",
        "MyPC.Tailnet-ABCD.ts.net:08443",
        "mypc.tailnet-abcd.ts.net:8444",
        "mypc.tailnet-abcd.ts.net:8445",
        "mypc.tailnet-abcd.ts.net:8446",
    ] {
        assert_eq!(check_request(&Method::GET, "/", &[relay], None, &a), Err(Reject::Host), "{relay}");
        let origin = format!("https://{relay}");
        assert_eq!(check_request(&Method::POST, "/remote/unlock", &[relay], Some(&origin), &a), Err(Reject::Host), "{relay}");
    }
}

/// 관문 GET 은 다른 출처(같은 이름의 다른 포트 = 중계 포함)에서 최상위 문서 이동만 받는다. 앱 자신의 요청 · ws · POST 는 그대로다.
#[test]
fn gateway_gets_from_other_origins_are_top_level_navigations_only() {
    use super::gateway::fetch_ok;
    let h = |pairs: &[(&'static str, &'static str)]| {
        let mut m = hyper::HeaderMap::new();
        for (k, v) in pairs {
            m.insert(*k, hyper::header::HeaderValue::from_static(v));
        }
        m
    };
    let site = |s, m, d| h(&[("sec-fetch-site", s), ("sec-fetch-mode", m), ("sec-fetch-dest", d)]);
    // 중계된 페이지의 `<img>` · no-cors fetch · iframe · 스크립트.
    for (m, d) in [("no-cors", "image"), ("no-cors", "empty"), ("cors", "empty"), ("navigate", "iframe"), ("no-cors", "script")] {
        assert!(!fetch_ok(&Method::GET, &site("same-site", m, d)), "same-site {m} {d}");
        assert!(!fetch_ok(&Method::GET, &site("cross-site", m, d)), "cross-site {m} {d}");
    }
    // 다른 곳에서 링크로 여는 것 · 앱 자신 · 주소창 · 머리 없는 도구.
    assert!(fetch_ok(&Method::GET, &site("same-site", "navigate", "document")));
    assert!(fetch_ok(&Method::GET, &site("cross-site", "navigate", "document")));
    assert!(fetch_ok(&Method::GET, &site("same-origin", "no-cors", "script")));
    assert!(fetch_ok(&Method::GET, &site("same-origin", "cors", "empty")));
    assert!(fetch_ok(&Method::GET, &site("none", "navigate", "document")));
    assert!(fetch_ok(&Method::GET, &h(&[])));
    // `/remote/ws`(앱 자신 — same-origin) · POST(Origin 판정이 따로 막는다).
    assert!(fetch_ok(&Method::GET, &site("same-origin", "websocket", "empty")));
    assert!(fetch_ok(&Method::POST, &site("same-origin", "cors", "empty")));
    assert!(fetch_ok(&Method::POST, &site("same-site", "cors", "empty")));
}

#[test]
fn loopback_host_only_in_dev_and_only_on_our_port() {
    let dev = allowed(true);
    assert_eq!(check_request(&Method::GET, "/", &["127.0.0.1:47822"], None, &dev), Ok(()));
    assert_eq!(check_request(&Method::GET, "/", &["localhost:47822"], None, &dev), Ok(()));
    for bad in ["127.0.0.1", "127.0.0.1:47821", "localhost", "[::1]:47822", "0.0.0.0:47822"] {
        assert_eq!(check_request(&Method::GET, "/", &[bad], None, &dev), Err(Reject::Host), "{bad}");
    }
    // 이름 미설정 개발 빌드 — 루프백만
    let bare = Allowed { host: None, port: 47822, loopback: true };
    assert_eq!(check_request(&Method::GET, "/", &["127.0.0.1:47822"], None, &bare), Ok(()));
    assert_eq!(check_request(&Method::GET, "/", &[HOST], None, &bare), Err(Reject::Host));
}

#[test]
fn origin_must_be_the_same_origin() {
    let a = allowed(true);
    let ok = format!("https://{HOST}");
    assert_eq!(check_request(&Method::GET, "/", &[HOST], Some(&ok), &a), Ok(()));
    assert_eq!(
        check_request(&Method::GET, "/", &["127.0.0.1:47822"], Some("http://127.0.0.1:47822"), &a),
        Ok(())
    );
    // 다른 https 포트에 건 serve(8443 은 중계 몫이라 관문이 받지 않는다).
    let with_port = format!("{HOST}:47821");
    assert_eq!(
        check_request(&Method::GET, "/", &[&with_port], Some(&format!("https://{with_port}")), &a),
        Ok(())
    );
    for bad in [
        format!("http://{HOST}"),
        format!("https://{HOST}:8443"),
        "https://evil.example.com".to_string(),
        "null".to_string(),
        String::new(),
        "http://127.0.0.1:47822".to_string(),
    ] {
        assert_eq!(check_request(&Method::GET, "/", &[HOST], Some(&bad), &a), Err(Reject::Origin), "{bad}");
    }
}

#[test]
fn only_get_and_host_is_checked_first() {
    let a = allowed(false);
    for m in [Method::POST, Method::PUT, Method::DELETE, Method::HEAD, Method::OPTIONS] {
        assert_eq!(check_request(&m, "/", &[HOST], None, &a), Err(Reject::Method), "{m}");
    }
    assert_eq!(check_request(&Method::POST, "/", &["evil.example.com"], None, &a), Err(Reject::Host));
}

#[test]
fn ts_host_shape() {
    assert!(valid_ts_host(HOST));
    for bad in ["", "ts.net", "tailnet.ts.net", "mypc..ts.net", "MyPC.tailnet.ts.net", "mypc.tailnet.ts.net.", "my_pc.t.ts.net", "-a.b.ts.net", "a.b.example.com"] {
        assert!(!valid_ts_host(bad), "{bad}");
    }
}

#[test]
fn config_defaults_and_errors() {
    let off = Config::from_prefs(&RemotePrefs::default(), false);
    assert_eq!(off, Config { enabled: false, port: 47821, host: None });
    assert_eq!(Config::from_prefs(&RemotePrefs::default(), true).port, 47822);
    assert_eq!(crate::instance::remote_port(false), 47821);
    assert_eq!(crate::instance::remote_port(true), 47822);
    let prefs = RemotePrefs {
        enabled: Some(true),
        port: Some(0),
        host: Some(" MyPC.Tailnet-ABCD.ts.net ".to_string()),
        relay: None,
    };
    let cfg = Config::from_prefs(&prefs, false);
    assert_eq!(cfg.port, 47821);
    assert_eq!(cfg.host.as_deref(), Some(HOST));
    assert_eq!(config_error(&cfg, false), None);
    // 릴리스는 이름이 있어야 한다 · 개발 빌드는 루프백 시험용으로 이름 없이도 연다
    let bare = Config { enabled: true, port: 47821, host: None };
    assert!(config_error(&bare, false).is_some());
    assert_eq!(config_error(&bare, true), None);
    let wrong = Config { enabled: true, port: 47821, host: Some("example.com".into()) };
    assert!(config_error(&wrong, true).is_some());
}

// ── Funnel ────────────────────────────────────────────────────────────────

/// `tailscale serve --bg --https=443 http://127.0.0.1:47821` 만 건 상태(tailnet 안) — Funnel 아님.
const SERVE_ONLY: &str = r#"{
  "TCP": { "443": { "HTTPS": true } },
  "Web": { "mypc.tailnet-abcd.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:47821" } } } }
}"#;

/// 같은 자리를 `tailscale funnel` 로 연 상태.
const FUNNELED: &str = r#"{
  "TCP": { "443": { "HTTPS": true } },
  "Web": { "mypc.tailnet-abcd.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:47821" } } } },
  "AllowFunnel": { "mypc.tailnet-abcd.ts.net:443": true }
}"#;

#[test]
fn funnel_json_detects_only_our_port() {
    assert_eq!(port_is_funneled(SERVE_ONLY, 47821), Ok(false));
    assert_eq!(port_is_funneled(FUNNELED, 47821), Ok(true));
    // 다른 포트를 Funnel 로 낸 것은 우리 일이 아니다.
    assert_eq!(port_is_funneled(FUNNELED, 47822), Ok(false));
    // 빈 설정
    for empty in ["", "  ", "{}", "null"] {
        assert_eq!(port_is_funneled(empty, 47821), Ok(false), "{empty:?}");
    }
    assert!(port_is_funneled("not json", 47821).is_err());
}

#[test]
fn funnel_json_variants() {
    // AllowFunnel false
    let off = FUNNELED.replace("\"mypc.tailnet-abcd.ts.net:443\": true", "\"mypc.tailnet-abcd.ts.net:443\": false");
    assert_eq!(port_is_funneled(&off, 47821), Ok(false));
    // 경로 여럿 중 하나가 우리 포트 · localhost · 포트만
    let multi = r#"{"Web":{"h.t.ts.net:8443":{"Handlers":{"/a":{"Path":"/srv"},"/b":{"Proxy":"localhost:47821/x"}}}},
                    "AllowFunnel":{"h.t.ts.net:8443":true}}"#;
    assert_eq!(port_is_funneled(multi, 47821), Ok(true));
    // TCP 전달
    let tcp = r#"{"TCP":{"10000":{"TCPForward":"127.0.0.1:47821"}},"AllowFunnel":{"h.t.ts.net:10000":true}}"#;
    assert_eq!(port_is_funneled(tcp, 47821), Ok(true));
    // 전경 `tailscale funnel 47821`
    let fg = format!(r#"{{"Foreground":{{"abc123":{FUNNELED}}}}}"#);
    assert_eq!(port_is_funneled(&fg, 47821), Ok(true));
    // 다른 기기를 가리키는 프록시
    let remote = FUNNELED.replace("http://127.0.0.1:47821", "http://10.0.0.5:47821");
    assert_eq!(port_is_funneled(&remote, 47821), Ok(false));
}

#[test]
fn proxy_targets() {
    assert!(targets_port("http://127.0.0.1:47821", 47821));
    assert!(targets_port("https+insecure://localhost:47821/", 47821));
    assert!(targets_port("47821", 47821));
    assert!(targets_port("127.0.0.1:47821", 47821));
    assert!(!targets_port("http://127.0.0.1:478210", 47821));
    assert!(!targets_port("http://127.0.0.1:4782", 47821));
    assert!(!targets_port("http://example.com:47821", 47821));
    assert!(!targets_port("text:hello", 47821));
}

// ── 정적 파일 · CSP ─────────────────────────────────────────────────────────

/// `tauri.conf.json` 의 CSP — 관문이 런타임에 `app.config()` 로 읽는 것과 같은 칸(출처 하나).
fn conf_csp() -> Csp {
    let conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).expect("tauri.conf.json");
    serde_json::from_value(conf["app"]["security"]["csp"].clone()).expect("csp")
}

#[test]
fn csp_header_is_the_config_policy_plus_inline_hashes() {
    let csp = conf_csp();
    let header = gateway_csp(&csp, &[]);
    for d in [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
    ] {
        assert!(header.split("; ").any(|x| x == d), "{d} 없음: {header}");
    }
    let hashed = gateway_csp(&csp, &["'sha256-abc='".to_string()]);
    assert!(hashed.contains("script-src 'self' 'wasm-unsafe-eval' 'sha256-abc='"), "{hashed}");
    // script-src 가 없는 정책이면 default-src 를 물려받는다.
    let bare = Csp::Policy("default-src 'self'; img-src data:".to_string());
    assert_eq!(gateway_csp(&bare, &["'sha256-x'".into()]), "default-src 'self'; img-src data:; script-src 'self' 'sha256-x'");
}

/// 원격 창의 CSP 는 중계 출처만 틀로 품는다 — 앱의 `frame-src 'none'` 을 바꾸고, 관문 자신의 `frame-ancestors 'none'` 은 그대로.
#[test]
fn gateway_csp_frames_only_the_relay_origin() {
    use super::relay_rules::relay_frame_sources;
    use super::static_files::with_frame_src;
    let csp = conf_csp();
    let named = gateway_csp(&with_frame_src(&csp, &relay_frame_sources(Some("mypc.tailnet-abcd.ts.net"), false, &[47823, 47825, 47827, 47829])), &[]);
    let h = "https://mypc.tailnet-abcd.ts.net";
    let want = format!("frame-src {h}:8443 {h}:8444 {h}:8445 {h}:8446");
    assert!(named.split("; ").any(|d| d == want), "{named}");
    assert!(named.split("; ").any(|d| d == "frame-ancestors 'none'"), "{named}");
    let dev = gateway_csp(&with_frame_src(&csp, &relay_frame_sources(None, true, &[47824, 47826])), &[]);
    assert!(
        dev.split("; ").any(|d| d == "frame-src http://127.0.0.1:47824 http://localhost:47824 http://127.0.0.1:47826 http://localhost:47826"),
        "{dev}"
    );
    // 기존 출처 뒤에 덧붙이고, 없으면 새로 만든다.
    let src = vec!["https://r:8443".to_string()];
    let with = Csp::Policy("default-src 'self'; frame-src https://x".to_string());
    assert_eq!(gateway_csp(&with_frame_src(&with, &src), &[]), "default-src 'self'; frame-src https://x https://r:8443");
    let bare = Csp::Policy("default-src 'self'".to_string());
    assert_eq!(gateway_csp(&with_frame_src(&bare, &src), &[]), "default-src 'self'; frame-src https://r:8443");
    assert_eq!(gateway_csp(&with_frame_src(&csp, &[]), &[]), gateway_csp(&csp, &[]), "더할 것이 없으면 그대로");
}

#[test]
fn inline_script_hash_matches_the_browser() {
    // MDN 의 CSP 해시 예(`alert('Hello, world.');`).
    let html = "<html><body><script>alert('Hello, world.');</script></body></html>";
    assert_eq!(inline_script_hashes(html), vec!["'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='".to_string()]);
    // src 있는 것 · 빈 것은 빼고, 대소문자·속성·CRLF 를 견딘다.
    let html = "<SCRIPT type=\"module\" src=\"/a.js\"></SCRIPT><script></script>\
                <script type=\"text/javascript\">alert('Hello, world.');</script><scripts>x</scripts>";
    assert_eq!(inline_script_hashes(html).len(), 1);
    let crlf = "<script>a\r\nb</script>";
    let lf = "<script>a\nb</script>";
    assert_eq!(inline_script_hashes(crlf), inline_script_hashes(lf));
}

fn accept_encoding(value: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT_ENCODING, HeaderValue::from_str(value).unwrap());
    headers
}

#[test]
fn encoding_negotiation_respects_explicit_refusals() {
    use Encoding::{Br, Gzip};
    assert_eq!(negotiate_encoding(&HeaderMap::new()), None);
    for (value, expected) in [
        ("", None),
        ("identity, deflate, zstd", None),
        ("br", Some(Br)),
        ("gzip", Some(Gzip)),
        ("gzip, deflate, br", Some(Br)),
        (" GZip ; Q = 1.0 , \tBR ; q=0.25 ", Some(Br)),
        ("br;q=0, gzip", Some(Gzip)),
        ("gzip; q=0.000, br;Q=0.0", None),
        ("*", Some(Br)),
        ("*;q=0", None),
        ("br;q=0, *", Some(Gzip)),
        ("*, GZIP;q=0, Br ; q = 0", None),
        ("*;q=0, gzip;q=0.1", Some(Gzip)),
        ("br;q=invalid, gzip", Some(Gzip)),
    ] {
        assert_eq!(negotiate_encoding(&accept_encoding(value)), expected, "{value:?}");
    }
    let mut headers = accept_encoding("br, gzip");
    headers.append(ACCEPT_ENCODING, HeaderValue::from_static("br;q=0"));
    assert_eq!(negotiate_encoding(&headers), Some(Gzip));
}

#[test]
fn only_immutable_text_assets_are_compressible() {
    for (path, mime) in [
        ("chunks/X.js", "text/javascript"),
        ("chunks/X.mjs", "application/javascript; charset=UTF-8"),
        ("assets/X.css", "text/css"),
        ("assets/X.json", "application/json"),
        ("assets/X.svg", "image/svg+xml"),
        ("assets/X.txt", "text/plain"),
    ] {
        assert!(compressible(&format!("_app/immutable/{path}"), mime), "{path}");
    }
    for (path, mime) in [
        ("index.html", "text/html"),
        ("remote/polyfill.js", "text/javascript"),
        ("remote/gate.js", "text/javascript"),
        ("remote/asset", "image/svg+xml"),
        ("_app/version.json", "application/json"),
        ("_app/immutable-copy/X.js", "text/javascript"),
        ("_app/immutable/missing.js", "text/html; charset=utf-8"),
        ("_app/immutable/assets/X.woff2", "font/woff2"),
        ("_app/immutable/assets/X.png", "image/png"),
    ] {
        assert!(!compressible(path, mime), "{path}");
    }
}

#[tokio::test]
async fn asset_response_carries_csp_and_security_headers() {
    let csp = conf_csp();
    let html = b"<!doctype html><script>alert('Hello, world.');</script>".to_vec();
    let r = asset_response("index.html", html, "text/html".into(), &csp, &accept_encoding("br")).await;
    let h = r.headers();
    assert!(!h.contains_key("content-encoding"));
    assert!(!h.contains_key("vary"));
    assert_eq!(h["content-type"], "text/html; charset=utf-8");
    assert_eq!(h["cache-control"], "no-store");
    assert_eq!(h["x-content-type-options"], "nosniff");
    assert_eq!(h["referrer-policy"], "no-referrer");
    let policy = h["content-security-policy"].to_str().unwrap();
    assert!(policy.contains("'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='"), "{policy}");
    assert!(policy.contains("frame-ancestors 'none'"));

    let js = asset_response("_app/immutable/entry/start.js", b"x".to_vec(), "text/javascript".into(), &csp, &HeaderMap::new()).await;
    assert_eq!(js.headers()["vary"], "Accept-Encoding");
    assert!(!js.headers().contains_key("content-encoding"));
    assert_eq!(js.headers()["content-type"], "text/javascript");
    assert_eq!(js.headers()["cache-control"], "public, max-age=31536000, immutable");
    assert!(js.headers().contains_key("content-security-policy"));
    assert_eq!(js.headers()["x-content-type-options"], "nosniff");
}

#[tokio::test]
async fn precompressed_bundle_is_a_brotli_hit_for_the_request_path_only() {
    use std::future::ready;
    use std::io::Read;
    let path = "_app/immutable/chunks/warm.js";
    let embedded = tauri::utils::assets::AssetKey::from(path);
    let paths = [
        safe_asset_path(embedded.as_ref()).unwrap(),
        "_app/immutable/assets/image.png".to_string(),
        "_app/immutable/missing.js".to_string(),
        "index.html".to_string(),
    ];
    let source = b"const warm = true;".repeat(1024);
    let (count, original, compressed) = static_files::COMPRESSED
        .precompress(paths, |key| {
            ready(match key.as_str() {
                "_app/immutable/assets/image.png" => Some((vec![42], "image/png".into())),
                "_app/immutable/missing.js" => None,
                "index.html" => Some((vec![42], "text/html".into())),
                _ => Some((source.clone(), "text/javascript".into())),
            })
        })
        .await;
    assert_eq!((count, original), (1, source.len()));

    let request = safe_asset_path("/_app/immutable/chunks/warm.js").unwrap();
    let cold = b"const warm = false;".to_vec();
    let csp = conf_csp();
    for encoding in ["br", "gzip"] {
        let r = asset_response(&request, cold.clone(), "text/javascript".into(), &csp, &accept_encoding(encoding)).await;
        assert_eq!(r.headers()["content-encoding"], encoding);
        let bytes = r.into_body().collect().await.unwrap().to_bytes();
        let mut decoded = Vec::new();
        if encoding == "br" {
            assert_eq!(bytes.len(), compressed);
            brotli::BrotliDecompress(&mut bytes.as_ref(), &mut decoded).unwrap();
            assert_eq!(decoded, source);
        } else {
            flate2::read::GzDecoder::new(bytes.as_ref()).read_to_end(&mut decoded).unwrap();
            assert_eq!(decoded, cold);
        }
    }
}

#[tokio::test]
async fn precompression_stops_reading_when_the_cache_fills() {
    let cache = static_files::CompressionCache::new(1);
    let paths = ["a", "b"].map(|name| format!("_app/immutable/{name}.js"));
    let mut reads = 0;
    let totals = cache
        .precompress(paths, |_| {
            reads += 1;
            std::future::ready(Some((vec![42; 100], "text/javascript".into())))
        })
        .await;
    assert_eq!(totals, (0, 0, 0));
    assert_eq!(reads, 1);
}

#[cfg(dev)]
#[tokio::test]
async fn dev_bundle_paths_use_the_dist_and_prioritize_large_scripts() {
    use std::fs;
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::utils::config::FrontendDist;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let dist = std::env::temp_dir().join(format!("aynx-bundle-{}-{nanos}", std::process::id()));
    fs::create_dir(&dist).unwrap();
    let chunks = dist.join("_app/immutable/chunks");
    fs::create_dir_all(&chunks).unwrap();
    fs::write(chunks.join("entry.A-b.js"), "const x = 1;").unwrap();
    fs::write(chunks.join("small.js"), "x").unwrap();
    fs::write(chunks.join("large.json"), "[123456789, 987654321]").unwrap();
    fs::write(chunks.join("has space.js"), "skip").unwrap();
    fs::write(dist.join("_app/version.json"), "{}").unwrap();
    let mut context = mock_context(noop_assets());
    let build = &mut context.config_mut().build;
    build.dev_url = Some("http://localhost:1420".parse().unwrap());
    build.frontend_dist = Some(FrontendDist::Directory(dist.clone()));
    let app = mock_builder().build(context).unwrap();
    let paths = static_files::bundle_paths(app.handle());
    let first = static_files::load_asset(app.handle(), paths[0].clone()).await;
    fs::remove_dir_all(&dist).unwrap();
    assert_eq!(paths, [
        "_app/immutable/chunks/entry.A-b.js",
        "_app/immutable/chunks/small.js",
        "_app/immutable/chunks/large.json",
    ]);
    assert_eq!(first, Some((b"const x = 1;".to_vec(), "text/javascript".into())));
}

#[tokio::test]
async fn full_compression_cache_keeps_hits_and_stops_admitting_misses() {
    use hyper::body::Bytes;
    let cache = static_files::CompressionCache::new(64);
    let small = Bytes::from_static(b"let x = 1;");
    let large = Bytes::from_iter(0..=255);
    let get = |path| cache.get_or_compress(path, Encoding::Gzip, &small);
    let first = get("first.js").await.unwrap();
    assert!(first.len() * 2 <= 64);
    assert!(cache.get_or_compress("large.js", Encoding::Gzip, &large).await.is_none());
    assert!(get("another.js").await.is_none());
    assert_eq!(get("first.js").await.unwrap().as_ptr(), first.as_ptr());
}

#[tokio::test]
async fn compressed_responses_round_trip_and_share_only_the_same_encoding() {
    use std::io::Read;
    let csp = conf_csp();
    let path = "_app/immutable/chunks/roundtrip.js";
    let source = "const msg = '원격 창';\n".repeat(2048).into_bytes();
    for (offer, expected) in [("gzip, br", "br"), ("br;q=0, gzip", "gzip")] {
        let request = accept_encoding(offer);
        let response = || asset_response(path, source.clone(), "text/javascript".into(), &csp, &request);
        let (first, second) = tokio::join!(response(), response());
        let (parts, body) = first.into_parts();
        let h = parts.headers;
        let bytes = body.collect().await.unwrap().to_bytes();
        assert_eq!(h["content-encoding"], expected);
        assert_eq!(h["content-length"], bytes.len().to_string());
        assert_eq!(h["vary"], "Accept-Encoding");
        assert_eq!(h["content-type"], "text/javascript");
        assert_eq!(h["cache-control"], "public, max-age=31536000, immutable");
        assert_eq!(h["content-security-policy"], gateway_csp(&csp, &[]));
        assert_eq!(h["x-content-type-options"], "nosniff");
        assert_eq!(h["referrer-policy"], "no-referrer");
        assert!(bytes.len() < source.len());
        let again = second.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(again.as_ptr(), bytes.as_ptr());
        let mut decoded = Vec::new();
        if expected == "br" {
            brotli::BrotliDecompress(&mut bytes.as_ref(), &mut decoded).unwrap();
        } else {
            flate2::read::GzDecoder::new(bytes.as_ref()).read_to_end(&mut decoded).unwrap();
        }
        assert_eq!(decoded, source);
    }
    let plain = asset_response(path, source.clone(), "text/javascript".into(), &csp, &accept_encoding("*;q=0")).await;
    assert_eq!(plain.headers()["vary"], "Accept-Encoding");
    assert!(!plain.headers().contains_key("content-encoding"));
    assert_eq!(plain.into_body().collect().await.unwrap().to_bytes(), source);
}

#[test]
fn asset_paths_are_filtered() {
    assert_eq!(safe_asset_path("/").as_deref(), Some("index.html"));
    assert_eq!(safe_asset_path("/_app/immutable/chunks/DJQCpgoZ.js").as_deref(), Some("_app/immutable/chunks/DJQCpgoZ.js"));
    assert_eq!(safe_asset_path("/favicon.png").as_deref(), Some("favicon.png"));
    for bad in [
        "",
        "relative",
        "/../secret",
        "/_app/../../x",
        "/./x",
        "//x",
        "/a//b",
        "/%2e%2e/x",
        "/a\\b",
        "/C:/Windows",
        "/a b",
        "/a\0b",
    ] {
        assert_eq!(safe_asset_path(bad), None, "{bad:?}");
    }
    assert_eq!(safe_asset_path(&format!("/{}", "a".repeat(600))), None);
}

#[test]
fn status_serializes_for_the_ui() {
    let s = RemoteStatus {
        enabled: true,
        listening: true,
        port: 47821,
        host: HOST.into(),
        funnel: "unknown",
        tailscale_cli: true,
        error: Some("x".into()),
        relay: relay::RelayStatus {
            enabled: true,
            listening: false,
            public_port: 8443,
            port: 47823,
            slots: vec![relay::RelaySlotStatus { public_port: 8444, port: 47825, listening: true, ready: false }],
            error: None,
        },
    };
    let v = serde_json::to_value(&s).unwrap();
    assert_eq!(
        v,
        serde_json::json!({"enabled": true, "listening": true, "port": 47821, "host": HOST, "funnel": "unknown", "tailscaleCli": true, "error": "x",
            "relay": {"enabled": true, "listening": false, "publicPort": 8443, "port": 47823,
                "slots": [{"publicPort": 8444, "port": 47825, "listening": true, "ready": false}]}})
    );
    let d = serde_json::to_value(relay::RelayStatus::default()).unwrap();
    assert_eq!(d["slots"].as_array().map(Vec::len), Some(4), "{d}");
    let v = serde_json::to_value(RemoteStatus::default()).unwrap();
    assert!(v.get("error").is_none());
}

#[test]
fn self_dns_name_reads_magicdns() {
    let json = r#"{"Version":"1.80.0","Self":{"DNSName":"MyPC.tail1234.ts.net.","HostName":"MyPC"},"MagicDNSSuffix":"tail1234.ts.net"}"#;
    assert_eq!(self_dns_name(json).as_deref(), Some("mypc.tail1234.ts.net"));
    // MagicDNS 꺼짐 · 모양이 아님 · 칸 없음 · JSON 아님
    assert_eq!(self_dns_name(r#"{"Self":{"DNSName":""}}"#), None);
    assert_eq!(self_dns_name(r#"{"Self":{"DNSName":"mypc.example.com."}}"#), None);
    assert_eq!(self_dns_name(r#"{"Self":{}}"#), None);
    assert_eq!(self_dns_name("not json"), None);
}
