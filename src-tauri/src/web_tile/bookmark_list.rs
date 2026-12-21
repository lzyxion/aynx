//! 주 창의 브라우저 북마크(이름 · 주소 · 아이콘) — 화면 공유를 켠 원격 기기의 빈 탭이 메인 PC 와 같은 목록을 보인다(사용자 결정 2026-12-21).
//! 원격에서는 읽기만 한다. 주소는 원격 주소 검사(`destination`)를 지난 것만, 아이콘은 프런트가 다시 그린 PNG 데이터 URL 만 싣는다.
use std::sync::{LazyLock, Mutex};

#[derive(serde::Deserialize, serde::Serialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
pub(crate) struct Mark {
    pub(crate) url: String,
    #[serde(default)]
    title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
}

// 프런트의 상한(`web/bookmarks.ts` MAX_WEB_BOOKMARKS · `web/favicon.ts` FAVICON_ICON_MAX)과 같다.
const MAX_MARKS: usize = 200;
const ICON_MAX: usize = 8192;
const ICON_PREFIX: &str = "data:image/png;base64,";

static LIST: LazyLock<Mutex<Vec<Mark>>> = LazyLock::new(Default::default);

fn valid_icon(icon: &str) -> bool {
    icon.len() <= ICON_MAX
        && icon.strip_prefix(ICON_PREFIX).is_some_and(|b| {
            let body = b.trim_end_matches('=');
            !body.is_empty() && b.len() - body.len() <= 2 && body.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/')
        })
}

/// 목록을 바꾼다 — 원격에서 볼 수 없는 주소는 빼고, 맞지 않는 아이콘은 버린다.
pub(crate) fn set(marks: Vec<Mark>) -> Result<(), ()> {
    if marks.len() > MAX_MARKS {
        return Err(());
    }
    let list = marks
        .into_iter()
        .filter_map(|m| {
            Some(Mark {
                url: crate::remote::browser_view::destination(&m.url)?,
                title: m.title.chars().take(200).collect(),
                icon: m.icon.filter(|i| valid_icon(i)),
            })
        })
        .collect();
    *LIST.lock().unwrap_or_else(|e| e.into_inner()) = list;
    Ok(())
}

/// 주 창이 닫히거나 다시 읽힌다 — 새 프런트가 다시 알린다.
pub(crate) fn clear() {
    LIST.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

pub(crate) fn list() -> Vec<Mark> {
    LIST.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mark(url: &str, icon: Option<&str>) -> Mark {
        Mark { url: url.into(), title: "t".repeat(300), icon: icon.map(Into::into) }
    }

    #[test]
    fn bookmark_list_keeps_remote_viewable_addresses_and_png_icons_only() {
        let png = "data:image/png;base64,iVBORw0KGgo=";
        set(vec![
            mark("https://example.org/", Some(png)),
            mark("file:///C:/page.html", None),
            mark("https://me:pw@example.org/", None),
            mark("https://example.com/", Some("data:image/svg+xml;base64,PHN2Zz4=")),
            mark("https://example.net/", Some(&format!("{ICON_PREFIX}{}", "A".repeat(ICON_MAX)))),
        ])
        .unwrap();
        let got = list();
        let urls: Vec<_> = got.iter().map(|m| m.url.as_str()).collect();
        assert_eq!(urls, ["https://example.org/", "https://example.com/", "https://example.net/"]);
        assert_eq!(got[0].icon.as_deref(), Some(png));
        assert_eq!(got[1].icon, None);
        assert_eq!(got[2].icon, None);
        assert_eq!(got[0].title.chars().count(), 200);
        assert!(set((0..=MAX_MARKS).map(|_| mark("https://example.org/", None)).collect()).is_err());
        clear();
        assert!(list().is_empty());
    }
}
