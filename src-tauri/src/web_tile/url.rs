//! 브라우저 타일의 순수 판정 — 페이지가 갈 수 있는 주소와 페이지에서 읽어 온 바탕색. 창 · 웹뷰를 모른다(시험이 지킨다).
//!
//! - 갈 수 있는 주소는 `http` · `https`(호스트가 있는 것) · `about:blank` 셋뿐이다. `file:` · `data:` · `blob:` · `javascript:` · 브라우저 내부
//!   (`edge:` · `chrome:` · `view-source:`) · 외부 앱 스킴(`mailto:` · `ms-settings:` …)은 막는다 — 외부 앱 실행도 이 문이 막는다.
//! - 앱 프로토콜 호스트([`APP_HOSTS`] — Tauri 가 WebView2 에서 `http(s)://<스킴>.localhost` 로 내는 것)도 막는다. 페이지에는 그 처리기가 없어
//!   어차피 닿지 않지만(연결 거절) 이 문이 한 겹 더다. 그 밖의 `localhost` 포트(개발 서버 · 포트 포워드)는 연다.
//! - 페이지가 낸 바탕색은 믿지 않는다 — `rgb()` · `rgba()` 숫자만 읽어 **우리가 다시 쓴 글자**를 돌려준다([`page_colour`]).

use tauri::Url;

/// 명령이 받는 주소의 길이 상한(바이트). 페이지가 스스로 가는 주소에는 걸지 않는다(크로뮴이 이미 잰다).
pub(crate) const URL_MAX: usize = 16 * 1024;

/// 사건으로 올리는 주소의 길이 상한 — 막힌 `data:` 주소는 수 MB 일 수 있다.
pub(crate) const EVENT_URL_MAX: usize = 2048;

/// Tauri 의 커스텀 프로토콜이 Windows 에서 쓰는 호스트(`tauri://` 앱 · `ipc://` 명령 · `asset://` 파일). 이 앱이 더 등록하면 여기 더한다.
pub(crate) const APP_HOSTS: &[&str] = &["tauri.localhost", "ipc.localhost", "asset.localhost"];

/// 페이지가 이 주소로 가도 되는가 — 탐색 처리기(페이지가 시작한 이동 포함)와 명령이 같은 문을 쓴다.
pub(crate) fn allowed(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else {
        return false;
    };
    match u.scheme() {
        "http" | "https" => match u.host_str() {
            Some(host) if !host.is_empty() => !APP_HOSTS.iter().any(|h| host.eq_ignore_ascii_case(h)),
            _ => false,
        },
        "about" => u.path() == "blank" && u.query().is_none(),
        _ => false,
    }
}

/// 명령이 받은 주소를 정리해 돌려준다(크로뮴에 넘길 글자). 열 수 없는 주소면 `None`.
/// 주소창의 "example.com" 같은 손 입력을 고치는 일은 프런트 몫이다 — 여기는 절대 주소만 받는다.
pub(crate) fn navigable(url: &str) -> Option<String> {
    let url = url.trim();
    if url.is_empty() || url.len() > URL_MAX || !allowed(url) {
        return None;
    }
    Url::parse(url).ok().map(String::from)
}

/// 사건 몸에 실을 주소 — [`EVENT_URL_MAX`] 바이트에서 글자 경계로 자른다.
pub(crate) fn clip(url: &str) -> String {
    if url.len() <= EVENT_URL_MAX {
        return url.to_string();
    }
    let mut end = EVENT_URL_MAX;
    while !url.is_char_boundary(end) {
        end -= 1;
    }
    url[..end].to_string()
}

/// `rgb(r, g, b)` · `rgba(r, g, b, a)` 를 읽는다 — 정수 0~255 · 알파 0~1. `getComputedStyle` 이 내는 쉼표 꼴만 받는다.
fn parse_rgb_fn(s: &str) -> Option<([u8; 3], Option<f64>)> {
    let s = s.trim();
    if s.len() > 64 {
        return None;
    }
    let inner = s
        .strip_prefix("rgba(")
        .or_else(|| s.strip_prefix("rgb("))?
        .strip_suffix(')')?;
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    if parts.len() != 3 && parts.len() != 4 {
        return None;
    }
    let mut rgb = [0u8; 3];
    for (slot, p) in rgb.iter_mut().zip(&parts) {
        if p.is_empty() || p.len() > 3 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *slot = p.parse::<u8>().ok()?;
    }
    let alpha = match parts.get(3) {
        None => None,
        Some(a) => {
            if a.is_empty() || a.len() > 8 || !a.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
                return None;
            }
            let v: f64 = a.parse().ok()?;
            if !(0.0..=1.0).contains(&v) {
                return None;
            }
            Some(v)
        }
    };
    Some((rgb, alpha))
}

/// 페이지가 계산해 낸 바탕색을 검사하고 **다시 쓴** 글자로 돌려준다(`rgb(…)` · `rgba(…)`). 그 밖의 글자는 `None`.
pub(crate) fn page_colour(s: &str) -> Option<String> {
    let ([r, g, b], alpha) = parse_rgb_fn(s)?;
    Some(match alpha {
        None => format!("rgb({r}, {g}, {b})"),
        Some(a) => format!("rgba({r}, {g}, {b}, {})", (a * 1000.0).round() / 1000.0),
    })
}

/// 프런트가 넘긴 바탕색(첫 문서가 뜨기 전에 보이는 칠) — `#rgb` · `#rrggbb` · `rgb()` · `rgba()`. 알파는 버린다(WebView2 바탕은 불투명만 받는다).
pub(crate) fn parse_bg(s: &str) -> Option<[u8; 3]> {
    let s = s.trim();
    if let Some(hex) = s.strip_prefix('#') {
        if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let v = |i: usize, n: usize| u8::from_str_radix(&hex[i..i + n], 16).ok();
        return match hex.len() {
            3 => Some([v(0, 1)? * 17, v(1, 1)? * 17, v(2, 1)? * 17]),
            6 => Some([v(0, 2)?, v(2, 2)?, v(4, 2)?]),
            _ => None,
        };
    }
    parse_rgb_fn(s).map(|(rgb, _)| rgb)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_addresses_pass() {
        for u in [
            "https://example.com/",
            "http://example.com/a?b=c#d",
            "https://user@example.com:8443/x",
            "http://localhost:5173/",
            "http://127.0.0.1:8080/",
            "http://foo.localhost:3000/",
            "about:blank",
            "HTTPS://EXAMPLE.COM/",
        ] {
            assert!(allowed(u), "{u}");
        }
    }

    #[test]
    fn everything_else_is_blocked() {
        for u in [
            "file:///C:/Windows/win.ini",
            "file://server/share/x",
            "data:text/html,<script>1</script>",
            "blob:https://example.com/0d4f",
            "javascript:alert(1)",
            "edge://settings",
            "chrome://gpu",
            "view-source:https://example.com",
            "mailto:a@example.com",
            "ms-settings:privacy",
            "ftp://example.com/",
            "ws://example.com/",
            "about:srcdoc",
            "about:blank?x=1",
            "about:settings",
            "http://tauri.localhost/",
            "https://tauri.localhost/index.html",
            "http://ipc.localhost/list_shells",
            "http://IPC.localhost/list_shells",
            "http://asset.localhost/C%3A/x.png",
            "http://tauri.localhost:1420/",
            "tauri://localhost/",
            "asset://localhost/x",
            "http://",
            "not a url",
            "",
        ] {
            assert!(!allowed(u), "{u}");
        }
    }

    #[test]
    fn navigable_trims_normalises_and_caps() {
        assert_eq!(navigable("  https://Example.com  ").as_deref(), Some("https://example.com/"));
        assert_eq!(navigable("about:blank").as_deref(), Some("about:blank"));
        assert_eq!(navigable("example.com"), None, "손 입력 고치기는 프런트 몫");
        assert_eq!(navigable("file:///C:/x"), None);
        let long = format!("https://example.com/{}", "a".repeat(URL_MAX));
        assert_eq!(navigable(&long), None);
    }

    #[test]
    fn clip_keeps_char_boundaries() {
        assert_eq!(clip("https://a/"), "https://a/");
        let long = "가".repeat(EVENT_URL_MAX);
        let c = clip(&long);
        assert!(c.len() <= EVENT_URL_MAX && c.chars().all(|ch| ch == '가'));
    }

    #[test]
    fn page_colour_accepts_only_rgb_and_rewrites_it() {
        assert_eq!(page_colour("rgb(18, 18, 18)").as_deref(), Some("rgb(18, 18, 18)"));
        assert_eq!(page_colour(" rgb(255,255,255) ").as_deref(), Some("rgb(255, 255, 255)"));
        assert_eq!(page_colour("rgba(0, 0, 0, 0)").as_deref(), Some("rgba(0, 0, 0, 0)"));
        assert_eq!(page_colour("rgba(10, 20, 30, 0.5)").as_deref(), Some("rgba(10, 20, 30, 0.5)"));
        assert_eq!(page_colour("rgba(10, 20, 30, 0.33333)").as_deref(), Some("rgba(10, 20, 30, 0.333)"));
        for bad in [
            "",
            "red",
            "#fff",
            "transparent",
            "rgb(256, 0, 0)",
            "rgb(-1, 0, 0)",
            "rgb(1, 2)",
            "rgb(1, 2, 3, 4, 5)",
            "rgb(1.5, 2, 3)",
            "rgba(1, 2, 3, 2)",
            "rgba(1, 2, 3, -0.1)",
            "rgb(1, 2, 3); background:url(x)",
            "rgb(1, 2, 3)</style>",
            "oklch(0.5 0.1 200)",
            "color(srgb 1 0 0)",
            "rgb(1 2 3)",
            "rgb(0x10, 2, 3)",
            "rgb(1, 2, 3) rgb(1, 2, 3)",
        ] {
            assert_eq!(page_colour(bad), None, "{bad}");
        }
        let long = format!("rgb({}1, 2, 3)", " ".repeat(80));
        assert_eq!(page_colour(&long), None);
    }

    #[test]
    fn bg_argument_shapes() {
        assert_eq!(parse_bg("#191c20"), Some([0x19, 0x1c, 0x20]));
        assert_eq!(parse_bg("#FFF"), Some([255, 255, 255]));
        assert_eq!(parse_bg("rgb(25, 28, 32)"), Some([25, 28, 32]));
        assert_eq!(parse_bg("rgba(25, 28, 32, 0.9)"), Some([25, 28, 32]));
        for bad in ["", "#", "#12", "#12345", "#gggggg", "#1234567", "black", "rgb(1,2)", "#é12"] {
            assert_eq!(parse_bg(bad), None, "{bad}");
        }
    }
}
