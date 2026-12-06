//! 브라우저 페이지 표 — 페이지 id → (주인 창 라벨, 값). 순수(창 · 웹뷰를 모른다)라 주인 확인과 id 모양을 시험으로 지킨다.
//!
//! - 페이지는 **연 창의 것**이다. 다른 창의 명령은 그 id 에 닿지 못한다 — [`Table::get`] · [`Table::remove`] 가 주인을 함께 받는다.
//! - id 는 프런트가 고른다(타일 id 등). 모양만 본다([`valid_id`]). 창이 달라도 같은 id 는 둘일 수 없다.
//! - [`Hosts`] 는 (주인, id) → 호스트 창 핸들 값만 — `Send` 라 찍기 일꾼이 UI 스레드를 거치지 않고 읽는다(`win.rs` `HOSTS`).

use std::collections::HashMap;

pub(crate) const ID_MAX: usize = 64;

/// 영숫자 · `-` · `_` 1~[`ID_MAX`]자.
pub(crate) fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= ID_MAX && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Miss {
    NotFound,
    /// 다른 창이 연 페이지다.
    NotOwner,
    Exists,
}

struct Row<T> {
    owner: String,
    value: T,
}

pub(crate) struct Table<T> {
    rows: HashMap<String, Row<T>>,
}

impl<T> Default for Table<T> {
    fn default() -> Self {
        Self { rows: HashMap::new() }
    }
}

impl<T> Table<T> {
    pub(crate) fn contains(&self, id: &str) -> bool {
        self.rows.contains_key(id)
    }

    /// 이미 있는 id 면 값을 돌려준다 — 부른 쪽이 그 값을 안전하게 치운다.
    pub(crate) fn insert(&mut self, id: String, owner: String, value: T) -> Result<(), (Miss, T)> {
        if self.rows.contains_key(&id) {
            return Err((Miss::Exists, value));
        }
        self.rows.insert(id, Row { owner, value });
        Ok(())
    }

    pub(crate) fn get(&self, id: &str, owner: &str) -> Result<&T, Miss> {
        match self.rows.get(id) {
            None => Err(Miss::NotFound),
            Some(r) if r.owner != owner => Err(Miss::NotOwner),
            Some(r) => Ok(&r.value),
        }
    }

    pub(crate) fn remove(&mut self, id: &str, owner: &str) -> Result<T, Miss> {
        self.get(id, owner)?;
        Ok(self.rows.remove(id).map(|r| r.value).expect("방금 확인한 줄"))
    }

    /// 그 창의 페이지들(id, 값).
    pub(crate) fn of_window<'a>(&'a self, owner: &'a str) -> impl Iterator<Item = (&'a str, &'a T)> + 'a {
        self.rows.iter().filter(move |(_, r)| r.owner == owner).map(|(id, r)| (id.as_str(), &r.value))
    }

    /// 모든 페이지(id, 값) — 주인 확인이 없으니 창 메시지처럼 **명령이 아닌 길**에서만 쓴다.
    pub(crate) fn all(&self) -> impl Iterator<Item = (&str, &T)> {
        self.rows.iter().map(|(id, r)| (id.as_str(), &r.value))
    }

    pub(crate) fn take_window(&mut self, owner: &str) -> Vec<T> {
        let ids: Vec<String> = self.rows.iter().filter(|(_, r)| r.owner == owner).map(|(id, _)| id.clone()).collect();
        ids.into_iter().filter_map(|id| self.rows.remove(&id)).map(|r| r.value).collect()
    }

    pub(crate) fn take_all(&mut self) -> Vec<T> {
        self.rows.drain().map(|(_, r)| r.value).collect()
    }
}

/// (주인 창 라벨, 페이지 id) → 호스트 창 핸들 값. 페이지는 몇 개뿐이라 줄을 차례로 본다.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct Hosts {
    rows: Vec<(String, String, isize)>,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Hosts {
    pub(crate) const fn new() -> Self {
        Self { rows: Vec::new() }
    }

    /// 같은 열쇠는 새 값으로 바꾼다.
    pub(crate) fn put(&mut self, owner: &str, id: &str, host: isize) {
        self.remove(owner, id);
        self.rows.push((owner.to_string(), id.to_string(), host));
    }

    pub(crate) fn get(&self, owner: &str, id: &str) -> Option<isize> {
        self.rows.iter().find(|(o, i, _)| o == owner && i == id).map(|r| r.2)
    }

    pub(crate) fn remove(&mut self, owner: &str, id: &str) {
        self.rows.retain(|(o, i, _)| !(o == owner && i == id));
    }

    pub(crate) fn remove_window(&mut self, owner: &str) {
        self.rows.retain(|(o, _, _)| o != owner);
    }

    pub(crate) fn clear(&mut self) {
        self.rows.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn id_shape() {
        let (longest, too_long) = ("x".repeat(ID_MAX), "x".repeat(ID_MAX + 1));
        for ok in ["a", "pane-3", "web_tile_1", "A1b2-C3", longest.as_str()] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["", " ", "a b", "a/b", "a.b", "../x", "가", "a\0", too_long.as_str()] {
            assert!(!valid_id(bad), "{bad:?}");
        }
    }

    #[test]
    fn only_the_owner_reaches_a_page() {
        let mut t = Table::default();
        t.insert("p1".into(), "main".into(), 1).unwrap();
        assert_eq!(t.get("p1", "main"), Ok(&1));
        assert_eq!(t.get("p1", "tear-7"), Err(Miss::NotOwner));
        assert_eq!(t.get("p2", "main"), Err(Miss::NotFound));
        assert_eq!(t.remove("p1", "tear-7"), Err(Miss::NotOwner));
        assert!(t.contains("p1"), "남의 닫기는 아무것도 지우지 않는다");
        assert_eq!(t.remove("p1", "main"), Ok(1));
        assert!(!t.contains("p1"));
        assert_eq!(t.remove("p1", "main"), Err(Miss::NotFound));
    }

    #[test]
    fn an_id_is_unique_across_windows_and_the_loser_gets_its_value_back() {
        let mut t = Table::default();
        t.insert("p".into(), "main".into(), 1).unwrap();
        assert_eq!(t.insert("p".into(), "main".into(), 2), Err((Miss::Exists, 2)));
        assert_eq!(t.insert("p".into(), "tear-1".into(), 3), Err((Miss::Exists, 3)));
        assert_eq!(t.get("p", "main"), Ok(&1), "먼저 연 것이 남는다");
    }

    #[test]
    fn window_teardown_takes_only_that_window() {
        let mut t = Table::default();
        t.insert("a".into(), "main".into(), 1).unwrap();
        t.insert("b".into(), "main".into(), 2).unwrap();
        t.insert("c".into(), "tear-1".into(), 3).unwrap();
        let mut mine: Vec<i32> = t.of_window("main").map(|(_, v)| *v).collect();
        mine.sort();
        assert_eq!(mine, vec![1, 2]);
        let mut gone = t.take_window("main");
        gone.sort();
        assert_eq!(gone, vec![1, 2]);
        assert_eq!(t.of_window("main").count(), 0);
        assert_eq!(t.get("c", "tear-1"), Ok(&3));
        assert!(t.take_window("nobody").is_empty());
        assert_eq!(t.all().count(), 1);
        assert_eq!(t.take_all(), vec![3]);
        assert_eq!(t.all().count(), 0);
    }

    #[test]
    fn hosts_are_found_by_owner_and_id() {
        let mut h = Hosts::new();
        h.put("main", "p1", 10);
        h.put("tear-1", "p2", 20);
        assert_eq!(h.get("main", "p1"), Some(10));
        assert_eq!(h.get("tear-1", "p1"), None, "다른 창의 열쇠로는 찾지 못한다");
        h.put("main", "p1", 11);
        assert_eq!(h.get("main", "p1"), Some(11));
        h.remove("main", "p1");
        assert_eq!(h.get("main", "p1"), None);
        h.put("main", "p3", 30);
        h.remove_window("tear-1");
        assert_eq!(h.get("tear-1", "p2"), None);
        assert_eq!(h.get("main", "p3"), Some(30));
        h.clear();
        assert_eq!(h.get("main", "p3"), None);
    }
}
