//! 주 창 브라우저 타일의 페이지 탭 목록(순서 · 고른 탭 · 열린 페이지 id) — 원격 공유 목록이 메인 PC 와 같은 순서로 탭을 싣게 한다.
//! 페이지가 없는 탭은 이름과 주소만 오른다. 아직 열지 않은 탭은 원격이 고르면 메인 PC 프런트가 화면 밖에서 열고(`browser-wake-tab`),
//! 빈 탭에 주소를 넣거나 빈 새 탭을 열고 닫는 것은 조작 허용일 때만이다(`browser-tab-open` · `browser-tab-drop`). 메인 PC 에서 고른 탭은 바꾸지 않는다.
use std::collections::{BTreeMap, HashMap};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Tab {
    key: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    title: String,
    /// 열린 페이지의 id — 있으면 원격 목록은 그 페이지의 줄을 이 자리에 싣는다
    #[serde(default)]
    page: Option<String>,
    #[serde(default)]
    current: bool,
}

#[derive(Clone)]
pub(crate) struct Entry {
    pub(crate) key: String,
    /// 페이지가 없는 탭의 주소 — 빈 글자 = 빈 새 탭
    pub(crate) url: String,
    pub(crate) title: String,
    pub(crate) page: Option<String>,
    pub(crate) current: bool,
}

// 타일 하나의 탭 한도(`web/spec.ts` 의 MAX_WEB_TABS)보다 넉넉히.
const MAX_TABS: usize = 64;
// 원격의 거듭된 누름 · 재시도가 같은 탭을 여러 번 열지 않게.
const WAKE_GAP: Duration = Duration::from_secs(3);

#[derive(Default)]
struct Table {
    // 원격 목록 순서가 갱신마다 흔들리지 않게 정렬된 표를 쓴다.
    tiles: BTreeMap<String, Vec<Entry>>,
    woken: HashMap<(String, String), Instant>,
}

static TABLE: LazyLock<Mutex<Table>> = LazyLock::new(Default::default);

fn table() -> std::sync::MutexGuard<'static, Table> {
    TABLE.lock().unwrap_or_else(|e| e.into_inner())
}

fn valid_key(key: &str) -> bool {
    (1..=32).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// 타일의 목록을 바꾼다(빈 목록 = 지움). 페이지가 없는 탭 가운데 원격에서 볼 수 없는 주소(로컬 html 등)는 싣지 않는다.
pub(crate) fn set(tile: &str, tabs: Vec<Tab>) -> Result<(), ()> {
    if tile.is_empty() || tile.len() > 256 || tabs.len() > MAX_TABS {
        return Err(());
    }
    let list: Vec<_> = tabs
        .into_iter()
        .filter(|t| valid_key(&t.key))
        .filter_map(|t| {
            let page = t.page.filter(|id| super::table::valid_id(id));
            let url = match (&page, t.url.trim()) {
                (Some(_), _) | (None, "") => String::new(),
                (None, raw) => crate::remote::browser_view::destination(raw)?,
            };
            Some(Entry { key: t.key, url, title: t.title.chars().take(200).collect(), page, current: t.current })
        })
        .collect();
    let mut t = table();
    if list.is_empty() {
        t.tiles.remove(tile);
    } else {
        t.tiles.insert(tile.to_owned(), list);
    }
    let Table { tiles, woken } = &mut *t;
    woken.retain(|(tile, key), _| key == NEW_TAB || tiles.get(tile).is_some_and(|l| l.iter().any(|r| &r.key == key)));
    Ok(())
}

/// 주 창이 닫히거나 다시 읽힌다 — 새 프런트가 다시 알린다.
pub(crate) fn clear() {
    *table() = Table::default();
}

pub(crate) fn list() -> Vec<(String, Vec<Entry>)> {
    table().tiles.iter().map(|(tile, tabs)| (tile.clone(), tabs.clone())).collect()
}

fn entry(tile: &str, key: &str) -> Option<Entry> {
    table().tiles.get(tile)?.iter().find(|r| r.key == key).cloned()
}

/// 아직 열지 않은 탭(페이지 없음 · 주소 있음)의 주소
pub(crate) fn dormant_url(tile: &str, key: &str) -> Option<String> {
    entry(tile, key).filter(|r| r.page.is_none() && !r.url.is_empty()).map(|r| r.url)
}

/// 페이지가 없는 빈 새 탭인가
pub(crate) fn blank(tile: &str, key: &str) -> bool {
    entry(tile, key).is_some_and(|r| r.page.is_none() && r.url.is_empty())
}

/// 메인 PC 에서 고른 탭인가
pub(crate) fn current(tile: &str, key: &str) -> bool {
    entry(tile, key).is_some_and(|r| r.current)
}

pub(crate) fn has_tile(tile: &str) -> bool {
    table().tiles.contains_key(tile)
}

/// 새 탭 열기의 되풀이 막기 열쇠 — 탭 열쇠(영숫자)와 겹치지 않는다
pub(crate) const NEW_TAB: &str = "+";

/// 이 탭을 지금 열라고 알려도 되는가 — 같은 탭은 `WAKE_GAP` 에 한 번.
pub(crate) fn first_wake(tile: &str, key: &str, now: Instant) -> bool {
    let mut t = table();
    let slot = (tile.to_owned(), key.to_owned());
    if t.woken
        .get(&slot)
        .is_some_and(|at| now.saturating_duration_since(*at) < WAKE_GAP)
    {
        return false;
    }
    t.woken.insert(slot, now);
    true
}

/// 원격 공유 목록 — 타일마다 메인 PC 의 탭 순서로 싣는다. `live` = 공유할 수 있는 페이지 줄(페이지 id · 타일 · 줄),
/// `allowed` = 주소 검사를 지난 아직 열지 않은 탭의 주소. 목록에 없는 페이지 줄은 끝에 붙인다. 모두 32줄까지.
/// 메인 PC 에서 고른 탭에 페이지가 없으면(빈 탭 · 여는 중) 그 줄이 따라가기 대상이다 — 그 타일의 페이지 줄은 따라가기를 내려놓는다.
pub(crate) fn arrange(
    mut live: Vec<(String, String, serde_json::Value)>,
    lists: Vec<(String, Vec<Entry>)>,
    allowed: &std::collections::HashSet<String>,
) -> Vec<serde_json::Value> {
    use serde_json::json;
    let mut out = Vec::new();
    for (tile, tabs) in lists {
        let idle_current = tabs.iter().any(|t| t.current && t.page.is_none());
        for t in tabs {
            let blank = t.url.is_empty();
            match &t.page {
                Some(id) => {
                    if let Some(i) = live.iter().position(|(page, owner, _)| page == id && owner == &tile) {
                        let (_, _, mut row) = live.remove(i);
                        if idle_current {
                            row["follow"] = false.into();
                        }
                        out.push(row);
                    }
                }
                None if blank || allowed.contains(&t.url) => out.push(json!({
                    "key":format!("wake/{tile}/{}",t.key),"tile":tile,"wake":t.key,"blank":blank,"title":t.title,
                    "url":t.url,"visible":t.current,"follow":t.current,"actions":[],"recent":false,"mine":false,"waiting":false
                })),
                None => {}
            }
        }
    }
    out.extend(live.into_iter().map(|(_, _, row)| row));
    out.truncate(32);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_rows_follow_the_main_pc_tab_order_and_blank_current_tab() {
        use serde_json::json;
        let row = |id: &str, tile: &str| (id.to_owned(), tile.to_owned(), json!({"key":format!("page/{id}"),"follow":true}));
        let entry = |key: &str, url: &str, page: Option<&str>, current: bool| Entry {
            key: key.into(),
            url: url.into(),
            title: String::new(),
            page: page.map(Into::into),
            current,
        };
        let allowed = std::collections::HashSet::from(["https://ok.example/".to_owned()]);
        let lists = vec![(
            "k:a".to_owned(),
            vec![
                entry("p1", "https://ok.example/", None, false),
                entry("p2", "", Some("w2"), false),
                entry("p3", "", None, true),
                entry("p4", "https://blocked.example/", None, false),
                entry("p5", "", Some("w-gone"), false),
            ],
        )];
        let out = arrange(vec![row("w9", "k:b"), row("w2", "k:a")], lists, &allowed);
        let keys: Vec<_> = out.iter().map(|r| r["key"].as_str().unwrap()).collect();
        assert_eq!(keys, ["wake/k:a/p1", "page/w2", "wake/k:a/p3", "page/w9"]);
        // 고른 탭이 빈 탭이면 그 줄을 따라가고, 같은 타일의 페이지 줄은 내려놓는다 · 다른 타일은 그대로
        assert_eq!(out[2]["follow"], true);
        assert_eq!(out[2]["blank"], true);
        assert_eq!(out[1]["follow"], false);
        assert_eq!(out[3]["follow"], true);
        let many = vec![("k:c".to_owned(), (0..40).map(|i| entry(&format!("p{i}"), "", None, false)).collect())];
        assert_eq!(arrange(Vec::new(), many, &allowed).len(), 32);
    }

    fn tab(key: &str, url: &str) -> Tab {
        Tab { key: key.into(), url: url.into(), title: "t".into(), page: None, current: false }
    }

    #[test]
    fn tab_list_keeps_order_blank_tabs_and_only_remote_viewable_addresses() {
        let tile = "tab-list-test-a";
        let mut open = tab("p0", "file:///C:/page.html");
        open.page = Some("w0011".into());
        open.current = true;
        set(
            tile,
            vec![
                open,
                tab("p1", "https://example.org/"),
                tab("p2", "file:///C:/page.html"),
                tab("p3", "https://me:pw@example.org/"),
                tab("bad/key", "https://example.org/"),
                tab("p4", ""),
            ],
        )
        .unwrap();
        let (_, rows) = list().into_iter().find(|(t, _)| t == tile).unwrap();
        let keys: Vec<_> = rows.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(keys, ["p0", "p1", "p4"]);
        // 열린 페이지 탭의 주소는 싣지 않는다 — 줄은 페이지에서 온다
        assert_eq!((rows[0].url.as_str(), rows[0].page.as_deref(), rows[0].current), ("", Some("w0011"), true));
        assert!(dormant_url(tile, "p1").is_some());
        assert_eq!(dormant_url(tile, "p0"), None);
        assert_eq!(dormant_url(tile, "p4"), None);
        assert!(blank(tile, "p4") && !blank(tile, "p0") && !blank(tile, "p1"));
        assert!(current(tile, "p0") && !current(tile, "p4") && !current(tile, "nope"));
        assert!(has_tile(tile));
        assert!(set("", vec![]).is_err());
        assert!(set(tile, (0..=MAX_TABS).map(|i| tab(&format!("p{i}"), "https://example.org/")).collect()).is_err());
        set(tile, vec![]).unwrap();
        assert!(!has_tile(tile));
        assert_eq!(dormant_url(tile, "p1"), None);
    }

    #[test]
    fn tab_list_wake_is_throttled_per_tab_and_forgotten_with_the_tab() {
        let tile = "tab-list-test-b";
        set(tile, vec![tab("p1", "https://example.org/"), tab("p2", "https://example.org/")]).unwrap();
        let now = Instant::now();
        assert!(first_wake(tile, "p1", now));
        assert!(!first_wake(tile, "p1", now + Duration::from_secs(1)));
        assert!(first_wake(tile, "p2", now));
        assert!(first_wake(tile, NEW_TAB, now));
        set(tile, vec![tab("p2", "https://example.org/")]).unwrap();
        let soon = now + Duration::from_secs(1);
        assert!(first_wake(tile, "p1", soon));
        assert!(!first_wake(tile, "p2", soon));
        assert!(!first_wake(tile, NEW_TAB, soon));
        assert!(first_wake(tile, "p2", now + WAKE_GAP));
        set(tile, vec![]).unwrap();
    }
}
