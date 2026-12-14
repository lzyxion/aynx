//! Codex 상태 DB(`<CODEX_HOME>/state_5.sqlite` 의 `threads`) — **읽기 전용 · 최선 노력 · 로컬만**.
//! 롤아웃 앞 · 꼬리 표본이 턴 줄도 첫 말도 못 보는 대화(0.172 페이지형 — `session_index.jsonl` 에도 없다)의 "대화라는 증거" 와 제목만 얻는다.
//! - 없음 · 잠김 · 옛 판(표나 칸이 없다) · 질의 실패는 모두 "행 없음" — 파일만 보는 길 그대로다. 열기는 훑기 한 번에 한 번, id 는 PK 조회.
//! - 받지 않는 행: 보관(`archived`) · `exec` · 구조형 출처(서브에이전트) · 에이전트 별명/역할이 있는 행 · 롤아웃과 cwd 가 다른 행(그 롤아웃에만 — [`ThreadRow::fits`]).
//! - 글자는 화면 전용(부모 머리말 "개인정보") — `Debug` 없음 · 오류에 싣지 않는다 · 긴 글은 SQL 에서 잘라 읽는다. 쓰기는 없다(이름은 `rename` 의 app-server 길).

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, TransactionBehavior};

use super::{app_fixed, codex_injected, one_line, producer_brief, prompt_title};

pub(crate) const DB_FILE: &str = "state_5.sqlite";
/// 첫 말 · 제목은 이만큼만 읽는다 — 제목은 80자로 잘리고, 태그 앞에서 자를 때 필요한 앞부분이면 된다.
const TEXT_MAX: u32 = 4096;
const BUSY_WAIT: Duration = Duration::from_millis(200);

/// `Debug` 없음 — 사용자 글자.
#[derive(Clone, Default)]
pub(crate) struct ThreadRow {
    /// 사람이 붙인 이름(`name`) — 목록의 Custom 자리(`session_index.jsonl` 이 먼저다).
    pub(crate) name: Option<String>,
    /// 저장된 제목(`title`) — 표본이 본 첫 말보다 먼저다. 주입 글 · 태그는 뺐다.
    pub(crate) title: Option<String>,
    /// 첫 말(`first_user_message`) — 저장된 제목도 표본의 첫 말도 없을 때만 쓴다.
    pub(crate) first: Option<String>,
    /// 대화라는 증거 — 사람 사건이 있었거나(`has_user_event`) 받아들인 제목 · 첫 말이 있다. 이름만으로는 서지 않는다.
    pub(crate) convo: bool,
    /// 첫 말이 프로듀서 지침 머리글(갈라 온 Codex 프로듀서) — 제목은 갈라 온 대화의 것
    pub(crate) briefed: bool,
    /// DB 의 cwd 를 편 것(비었으면 `None` = 어느 롤아웃이든 맞다) — 같은 id 의 롤아웃마다 [`ThreadRow::fits`] 로 따로 본다.
    cwd_key: Option<String>,
}

impl ThreadRow {
    /// 이 행이 메타 cwd 가 `meta_cwd` 인 롤아웃의 것인가 — 다르면 그 롤아웃에는 얹지 않는다.
    pub(crate) fn fits(&self, meta_cwd: &str) -> bool {
        self.cwd_key.as_deref().is_none_or(|k| k == same_dir_key(meta_cwd))
    }
}

/// `ids` = 소문자 id(겹쳐도 된다 — 한 번씩만 읽는다). 돌려주는 열쇠는 받은 id 그대로이고, cwd 대조는 쓰는 쪽이 [`ThreadRow::fits`] 로 한다.
pub(crate) fn rows_at(db: &Path, ids: &[&str]) -> HashMap<String, ThreadRow> {
    let mut out = HashMap::new();
    if ids.is_empty() || !db.is_file() {
        return out;
    }
    let Some(mut conn) = open(db) else { return out };
    // 읽기 트랜잭션 하나 — 잠금 기다림은 첫 읽기(칸 목록) 한 번뿐이고, 모든 id 를 같은 스냅숏에서 읽는다.
    let Ok(tx) = conn.transaction_with_behavior(TransactionBehavior::Deferred) else { return out };
    let Some(sql) = select_sql(&tx) else { return out };
    let Ok(mut st) = tx.prepare(&sql) else { return out };
    let mut seen = HashSet::new();
    for id in ids {
        if !seen.insert(*id) {
            continue;
        }
        let got = match st.query_row([*id], |r| {
            Ok(Raw {
                name: r.get(0)?,
                first: r.get(1)?,
                title: r.get(2)?,
                user_event: r.get::<_, Option<i64>>(3)?.unwrap_or(0) != 0,
                archived: r.get::<_, Option<i64>>(4)?.unwrap_or(0) != 0,
                source: r.get(5)?,
                cwd: r.get(6)?,
                agent: r.get(7)?,
            })
        }) {
            Ok(raw) => raw,
            Err(rusqlite::Error::QueryReturnedNoRows) => continue,
            // 잠김 · 깨짐 — 남은 id 마다 다시 기다리지 않는다.
            Err(_) => break,
        };
        if let Some(row) = accept(got) {
            out.insert((*id).to_owned(), row);
        }
    }
    out
}

/// `root` 는 `<CODEX_HOME>/sessions` — 목록 표(`SessionTarget::state_rows`)의 자리.
pub(crate) fn rows(root: &Path, ids: &[&str]) -> HashMap<String, ThreadRow> {
    match root.parent() {
        Some(home) => rows_at(&home.join(DB_FILE), ids),
        None => HashMap::new(),
    }
}

fn open(db: &Path) -> Option<Connection> {
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    conn.busy_timeout(BUSY_WAIT).ok()?;
    conn.pragma_update(None, "query_only", true).ok()?;
    Some(conn)
}

/// 칸 이름은 고정 목록에서만 고른다(받은 글자를 SQL 에 넣지 않는다). 판마다 칸이 달라 없는 칸은 NULL 로 읽는다.
fn select_sql(conn: &Connection) -> Option<String> {
    let mut have = HashSet::new();
    let mut st = conn.prepare("SELECT name FROM pragma_table_info('threads')").ok()?;
    let names = st.query_map([], |r| r.get::<_, String>(0)).ok()?;
    for n in names.flatten() {
        have.insert(n.to_ascii_lowercase());
    }
    if !have.contains("id") || !["name", "first_user_message", "title"].iter().any(|c| have.contains(*c)) {
        return None;
    }
    let col = |c: &str| if have.contains(c) { c.to_owned() } else { "NULL".to_owned() };
    let text = |c: &str| if have.contains(c) { format!("substr({c}, 1, {TEXT_MAX})") } else { "NULL".to_owned() };
    let agent = match (have.contains("agent_nickname"), have.contains("agent_role")) {
        (true, true) => "coalesce(nullif(trim(agent_nickname), ''), nullif(trim(agent_role), ''))".to_owned(),
        (true, false) => "nullif(trim(agent_nickname), '')".to_owned(),
        (false, true) => "nullif(trim(agent_role), '')".to_owned(),
        (false, false) => "NULL".to_owned(),
    };
    let archived = if have.contains("archived") {
        "archived".to_owned()
    } else if have.contains("archived_at") {
        "(archived_at IS NOT NULL)".to_owned()
    } else {
        "NULL".to_owned()
    };
    Some(format!(
        "SELECT {}, {}, {}, {}, {}, {}, {}, {agent} FROM threads WHERE id = ?1",
        text("name"),
        text("first_user_message"),
        text("title"),
        col("has_user_event"),
        archived,
        text("source"),
        text("cwd"),
    ))
}

struct Raw {
    name: Option<String>,
    first: Option<String>,
    title: Option<String>,
    user_event: bool,
    archived: bool,
    source: Option<String>,
    cwd: Option<String>,
    agent: Option<String>,
}

fn accept(raw: Raw) -> Option<ThreadRow> {
    if raw.archived || raw.agent.is_some() || !source_ok(raw.source.as_deref()) {
        return None;
    }
    let title = raw.title.as_deref().and_then(human_title);
    let first = raw.first.as_deref().and_then(human_title);
    Some(ThreadRow {
        name: raw.name.as_deref().and_then(one_line),
        convo: raw.user_event || title.is_some() || first.is_some(),
        briefed: raw.first.as_deref().is_some_and(producer_brief),
        title,
        first,
        cwd_key: raw.cwd.as_deref().map(str::trim).filter(|c| !c.is_empty()).map(same_dir_key),
    })
}

/// DB 의 cwd 는 `\\?\C:\…` · `\\?\UNC\…` 로 적히고 롤아웃 메타는 보통 꼴이다 — 양쪽 다 머리를 떼고 비교한다.
fn same_dir_key(path: &str) -> String {
    crate::worktree::comparable(&crate::worktree::strip_verbatim(path.trim()))
}

/// 롤아웃 메타(`codex_meta`)와 같은 판정 — 문자열 출처만 · `exec` 는 아님. 판에 따라 JSON 따옴표째 적힌다.
fn source_ok(src: Option<&str>) -> bool {
    let Some(s) = src.map(str::trim).filter(|s| !s.is_empty()) else { return true };
    if s.starts_with('{') || s.starts_with('[') {
        return false;
    }
    let s = s.trim_matches('"');
    !s.eq_ignore_ascii_case("exec") && !s.to_ascii_lowercase().contains("subagent")
}

/// 주입 글(`<environment_context>` · AGENTS.md …) · 앱 고정 글은 사람 말이 아니다 — 목록의 첫 말과 같은 다듬기.
pub(crate) fn human_title(text: &str) -> Option<String> {
    if text.trim().is_empty() || codex_injected(text) || app_fixed(text) {
        return None;
    }
    prompt_title(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(cwd: &str, first: &str, title: &str) -> Raw {
        Raw {
            name: None,
            first: Some(first.to_owned()),
            title: Some(title.to_owned()),
            user_event: false,
            archived: false,
            source: Some("cli".to_owned()),
            cwd: Some(cwd.to_owned()),
            agent: None,
        }
    }

    #[test]
    fn verbatim_cwd_matches_plain_meta() {
        let fits = |db: &str, meta: &str| accept(raw(db, "hi", "hi")).unwrap().fits(meta);
        assert!(fits(r"\\?\C:\src\proj", r"C:\src\proj"));
        assert!(fits(r"\\?\UNC\srv\share\proj", r"\\srv\share\proj\"));
        assert!(fits(r"C:\src\proj", r"\\?\c:\SRC\proj"));
        assert!(!fits(r"\\?\C:\src\other", r"C:\src\proj"));
        assert!(fits("  ", r"C:\src\proj"), "빈 cwd 는 어느 롤아웃이든 맞다");
    }

    #[test]
    fn saved_title_and_first_message_are_kept_apart() {
        let row = accept(raw(r"C:\p", "fix the bug please", "Login fix")).unwrap();
        assert_eq!((row.title.as_deref(), row.first.as_deref()), (Some("Login fix"), Some("fix the bug please")));
        let row = accept(raw(r"C:\p", "fix the bug please", "")).unwrap();
        assert_eq!((row.title.as_deref(), row.convo), (None, true));
    }

    /// (12-14 실기 7) 갈라 온 Codex 프로듀서는 저장된 제목 · 첫 말이 앱 지침 머리글이다 — 제목으로 쓰지 않고 표식만 남긴다
    #[test]
    fn producer_brief_is_never_a_saved_title() {
        let brief = format!("{}You are the producer…", crate::side_chat::event::BRIEF_OPEN);
        let row = accept(raw(r"C:\p", &brief, &brief)).unwrap();
        assert_eq!((row.title.as_deref(), row.first.as_deref(), row.briefed), (None, None, true));
        let notice = format!("{} Album run-x", crate::orchestration::wake::PREFIX);
        let row = accept(raw(r"C:\p", "hi", &notice)).unwrap();
        assert_eq!((row.title.as_deref(), row.briefed), (None, false));
    }
}
