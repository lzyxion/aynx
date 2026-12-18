//! Antigravity(`agy`) 대화 — 로컬 지난 대화 목록 · 기록 보기 · 잇기 · 제목 · 지우기와 로컬 사용량(`agent_usage`).
//! 원격 목록 · 훅 표([`super::TARGETS`]) 밖이라 원격 명령에는 오르지 않는다.
//!
//! - 기록 = `<루트>/brain/<id>/.system_generated/logs/transcript_full.jsonl`(짧은 판 `transcript.jsonl` 은 읽지 않는다).
//! - 요약 DB = `<루트>/conversation_summaries.db` 의 `conversation_summaries`(**읽기 전용 · 최선 노력 · 로컬만** — `codex_state` 와 같은
//!   방어선: 없음 · 잠김 · 스키마 변경은 조용히 건너뛰고 메타 캐시 `<루트>/cache/conversation_metadata.json` 으로 물러선다).
//! - 제목 우선순위 = `annotations/<id>.pbtxt` 의 `title:"…"` → 요약 DB `title` → 메타 캐시 `Title` → 요약 DB `preview` → 기록 첫 말.
//!   서브에이전트 자식 대화(`nesting_depth > 0` 또는 `parent_conversation_id != ""`)와 빈 대화(`step_count == 0`)는 목록에서 뺀다.
//! - 글자는 화면 전용(부모 머리말 "개인정보") — `Debug` 없음 · 오류 · 로그에 싣지 않는다.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, TransactionBehavior};
use serde_json::Value;

use super::{Chunk, FileStamp, Parsed};

const DB_FILE: &str = "conversation_summaries.db";
const TEXT_MAX: u32 = 4096;
const BUSY_WAIT: Duration = Duration::from_millis(200);
/// 메타 파일 상한 — 넘으면 읽지 않는다(못 찾음).
const META_MAX_BYTES: u64 = 16 * 1024 * 1024;
const ANNOTATION_MAX_BYTES: u64 = 64 * 1024;

/// `Debug` 없음 — 사용자 글자.
#[derive(Clone, Default)]
pub(super) struct SummaryRow {
    pub(super) cwd: String,
    pub(super) title: Option<String>,
    pub(super) preview: Option<String>,
    pub(super) step_count: i64,
    pub(super) is_child: bool,
}

pub(super) fn roots() -> Vec<PathBuf> {
    match dirs::home_dir() {
        Some(h) => vec![h.join(".gemini").join("antigravity-cli")],
        None => Vec::new(),
    }
}

/// `agy --conversation <id>` — 터미널 재개 명령.
pub(super) fn resume_argv(id: &str) -> Vec<String> {
    vec!["agy".into(), "--conversation".into(), id.into()]
}

/// `transcript_full.jsonl` 앞 · 꼬리 표본에서 시작 시각 · 마지막 모델 · 첫 말(폴백)을 뽑아 캐시한다.
/// id · cwd · AI 제목은 요약 DB/메타 캐시가 채운다([`scan_root`]).
pub(super) fn parse(c: &Chunk) -> Option<Parsed> {
    let mut out = Parsed::default();
    for v in &c.head {
        if out.started_at.is_none() {
            out.started_at = super::ms_of(&v["created_at"]);
        }
        let ty = v["type"].as_str().unwrap_or("");
        if ty == "USER_INPUT" || ty == "PLANNER_RESPONSE" {
            out.turns = true;
        }
        if out.prompt.is_none() && ty == "USER_INPUT" && v["source"].as_str() == Some("USER_EXPLICIT") {
            if let Some(raw) = v["content"].as_str() {
                out.prompt = user_request_title(raw);
            }
        }
    }
    for v in c.tail.iter().rev().chain(c.head.iter().rev()) {
        if v["type"].as_str() == Some("PLANNER_RESPONSE") {
            out.turns = true;
            if let Some(m) = super::str_of(&v["model"]) {
                out.model = Some(m.to_owned());
                break;
            }
        }
    }
    Some(out)
}

/// `<USER_REQUEST>…</USER_REQUEST>` 안의 첫 줄(없으면 원문)을 제목으로 다듬는다.
fn user_request_title(raw: &str) -> Option<String> {
    let body = match raw.find("<USER_REQUEST>") {
        Some(s) => {
            let after = &raw[s + "<USER_REQUEST>".len()..];
            match after.find("</USER_REQUEST>") {
                Some(e) => &after[..e],
                None => after,
            }
        }
        None => raw,
    };
    super::one_line(body)
}

/// `id` 는 부르는 쪽이 모양을 확인했다(경로 글자 없음).
pub(super) fn transcript(root: &Path, id: &str) -> PathBuf {
    root.join("brain").join(id).join(".system_generated").join("logs").join("transcript_full.jsonl")
}

/// 기록 파일과 기록된 폴더 — 요약 DB 먼저, 없으면 메타 캐시. 폴더를 모르면 `None`.
pub(super) fn locate(root: &Path, id: &str) -> Option<(PathBuf, String)> {
    let path = transcript(root, id);
    if !path.is_file() {
        return None;
    }
    let cwd = db_summary_one(root, id)
        .map(|r| r.cwd)
        .filter(|c| !c.is_empty())
        .or_else(|| cache_summary_one(root, id).and_then(|s| s["WorkspaceURIs"][0].as_str().and_then(file_uri_path)))?;
    Some((path, cwd))
}

/// [`transcript`] 의 경로에서 id.
pub(super) fn id_of(root: &Path, path: &Path) -> Option<String> {
    let rest = path.strip_prefix(root.join("brain")).ok()?;
    let id = rest.components().next()?.as_os_str().to_str()?;
    (transcript(root, id) == path).then(|| id.to_string())
}

/// `brain/<uuid>/.system_generated/logs/transcript_full.jsonl` 을 mtime 내림차순으로 모은다(목록 · 사용량 공용).
pub(super) fn candidates(root: &Path) -> Vec<FileStamp> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(root.join("brain")) else {
        return out;
    };
    for e in rd.flatten() {
        let Ok(ft) = e.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let name = e.file_name();
        let Some(id) = name.to_str().filter(|s| super::uuid_shape(s)) else {
            continue;
        };
        let p = transcript(root, id);
        if p.is_file() {
            if let Some(st) = super::stamp(p) {
                out.push(st);
            }
        }
    }
    out.sort_by_key(|f| std::cmp::Reverse(f.mtime_ms));
    out.truncate(super::MAX_FILES_PER_AGENT);
    out
}

/// 로컬 지난 대화 목록 훑기 — 요약 DB(폴백 메타 캐시)를 한 번 읽어 `candidates` 와 합친다.
pub(super) fn scan_root(root: &Path, parse_cached: impl Fn(&FileStamp) -> Option<Arc<Parsed>>) -> Vec<(FileStamp, Parsed)> {
    let mut summaries = db_summaries(root);
    if summaries.is_empty() {
        summaries = cache_summaries(root);
    } else {
        for (k, v) in cache_summaries(root) {
            summaries.entry(k).or_insert(v);
        }
    }
    let mut out = Vec::new();
    for f in candidates(root) {
        let Some(raw_id) = id_of(root, &f.path) else {
            continue;
        };
        let id = raw_id.to_ascii_lowercase();
        let Some(row) = summaries.get(&id) else {
            continue;
        };
        if row.is_child || row.step_count <= 0 || row.cwd.is_empty() {
            continue;
        }
        let sampled = parse_cached(&f);
        let ann_title = annotation_title(root, &raw_id);
        let ai_title = ann_title.or_else(|| row.title.clone());
        let prompt = row.preview.clone().or_else(|| sampled.as_ref().and_then(|p| p.prompt.clone()));
        let started_at = sampled.as_ref().and_then(|p| p.started_at);
        let model = sampled.as_ref().and_then(|p| p.model.clone());
        out.push((
            f,
            Parsed {
                id,
                cwd: row.cwd.clone(),
                branch: None,
                custom_title: None,
                ai_title,
                prompt,
                started_at,
                model,
                // agy 는 강도가 모델 id 에 들어 있다(`…-high`)
                effort: None,
                forked_from: None,
                // agy 프로듀서 지침은 사람 자리 말이 아니다(`--agent` 파일) — 제목은 agy 의 것
                briefed: false,
                turns: true,
            },
        ));
    }
    out
}

/// annotations 먼저 → 요약 DB `title` → 메타 캐시 `Title` → 요약 DB `preview`.
pub(super) fn title(root: &Path, id: &str) -> Option<String> {
    annotation_title(root, id)
        .or_else(|| db_summary_one(root, id).and_then(|r| r.title.or(r.preview)))
        .or_else(|| cache_summary_one(root, id).and_then(|s| s["Title"].as_str().and_then(super::one_line)))
}

fn annotation_title(root: &Path, id: &str) -> Option<String> {
    read_capped(&root.join("annotations").join(format!("{id}.pbtxt")), ANNOTATION_MAX_BYTES).and_then(|t| pbtxt_title(&t))
}

fn read_capped(path: &Path, max: u64) -> Option<String> {
    let md = std::fs::metadata(path).ok()?;
    if !md.is_file() || md.len() > max {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

// ── 요약 SQLite DB (`conversation_summaries.db`, 읽기 전용) ──

fn open_db(db: &Path) -> Option<Connection> {
    if !db.is_file() {
        return None;
    }
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    conn.busy_timeout(BUSY_WAIT).ok()?;
    conn.pragma_update(None, "query_only", true).ok()?;
    Some(conn)
}

/// 고정 칸 목록만 고른다(SQL 에 외부 글자를 넣지 않는다). 판마다 없는 칸은 NULL/기본값으로 읽는다.
fn select_sql(conn: &Connection, single: bool) -> Option<String> {
    let mut have = HashSet::new();
    let mut st = conn.prepare("SELECT name FROM pragma_table_info('conversation_summaries')").ok()?;
    for n in st.query_map([], |r| r.get::<_, String>(0)).ok()?.flatten() {
        have.insert(n.to_ascii_lowercase());
    }
    if !have.contains("conversation_id") || !have.contains("workspace_uris") {
        return None;
    }
    let text = |c: &str| if have.contains(c) { format!("substr({c}, 1, {TEXT_MAX})") } else { "NULL".to_owned() };
    let int_col = |c: &str, def: i64| if have.contains(c) { c.to_owned() } else { def.to_string() };
    let where_clause = if single { " WHERE lower(conversation_id) = lower(?1)" } else { "" };
    Some(format!(
        "SELECT conversation_id, {title}, {preview}, {steps}, workspace_uris, {depth}, {parent} FROM conversation_summaries{where_clause}",
        title = text("title"),
        preview = text("preview"),
        steps = int_col("step_count", 1),
        depth = int_col("nesting_depth", 0),
        parent = text("parent_conversation_id"),
    ))
}

fn parse_workspace_uris(raw: &str) -> Option<String> {
    let arr: Vec<String> = serde_json::from_str(raw).ok()?;
    arr.iter().find_map(|u| file_uri_path(u))
}

fn row_from_sql(r: &rusqlite::Row<'_>) -> rusqlite::Result<Option<(String, SummaryRow)>> {
    let id: String = r.get(0)?;
    if !super::uuid_shape(&id) {
        return Ok(None);
    }
    let title = r.get::<_, Option<String>>(1)?.and_then(|s| super::one_line(&s));
    let preview = r.get::<_, Option<String>>(2)?.and_then(|s| super::one_line(&s));
    let step_count = r.get::<_, Option<i64>>(3)?.unwrap_or(1);
    let uris = r.get::<_, Option<String>>(4)?.unwrap_or_default();
    let cwd = parse_workspace_uris(&uris).unwrap_or_default();
    let depth = r.get::<_, Option<i64>>(5)?.unwrap_or(0);
    let parent = r.get::<_, Option<String>>(6)?.unwrap_or_default();
    let is_child = depth > 0 || !parent.trim().is_empty();
    Ok(Some((
        id.to_ascii_lowercase(),
        SummaryRow { cwd, title, preview, step_count, is_child },
    )))
}

fn db_summaries(root: &Path) -> HashMap<String, SummaryRow> {
    let mut out = HashMap::new();
    let Some(mut conn) = open_db(&root.join(DB_FILE)) else {
        return out;
    };
    let Ok(tx) = conn.transaction_with_behavior(TransactionBehavior::Deferred) else {
        return out;
    };
    let Some(sql) = select_sql(&tx, false) else {
        return out;
    };
    let Ok(mut st) = tx.prepare(&sql) else {
        return out;
    };
    let Ok(rows) = st.query_map([], row_from_sql) else {
        return out;
    };
    for r in rows {
        match r {
            Ok(Some((id, row))) => {
                out.insert(id, row);
            }
            Ok(None) => {}
            Err(_) => break,
        }
    }
    out
}

fn db_summary_one(root: &Path, id: &str) -> Option<SummaryRow> {
    let conn = open_db(&root.join(DB_FILE))?;
    let sql = select_sql(&conn, true)?;
    conn.query_row(&sql, [id], row_from_sql).ok().flatten().map(|(_, row)| row)
}

// ── 폴백: 메타 캐시 (`cache/conversation_metadata.json`) ──

fn cache_summary_one(root: &Path, id: &str) -> Option<Value> {
    let text = read_capped(&root.join("cache").join("conversation_metadata.json"), META_MAX_BYTES)?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let convs = v["conversations"].as_object()?;
    let entry = convs.get(id).or_else(|| convs.iter().find(|(k, _)| k.eq_ignore_ascii_case(id)).map(|(_, e)| e))?;
    entry.get("summary").filter(|s| s.is_object()).cloned()
}

fn cache_summaries(root: &Path) -> HashMap<String, SummaryRow> {
    let mut out = HashMap::new();
    let Some(text) = read_capped(&root.join("cache").join("conversation_metadata.json"), META_MAX_BYTES) else {
        return out;
    };
    let Ok(v) = serde_json::from_str::<Value>(&text) else {
        return out;
    };
    let Some(convs) = v["conversations"].as_object() else {
        return out;
    };
    for (k, entry) in convs {
        if !super::uuid_shape(k) {
            continue;
        }
        let Some(s) = entry.get("summary").filter(|x| x.is_object()) else {
            continue;
        };
        let Some(cwd) = s["WorkspaceURIs"][0].as_str().and_then(file_uri_path) else {
            continue;
        };
        let step_count = s["NumSteps"].as_i64().unwrap_or(1);
        let title = s["Title"].as_str().and_then(super::one_line);
        let preview = s["Preview"].as_str().and_then(super::one_line);
        out.insert(
            k.to_ascii_lowercase(),
            SummaryRow { cwd, title, preview, step_count, is_child: false },
        );
    }
    out
}

/// `file:///C:/a%20b` → `C:/a b` · `file:///home/x` → `/home/x`. 다른 꼴(호스트 있는 URI · 상대)은 `None`.
pub(super) fn file_uri_path(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file://")?;
    if !rest.starts_with('/') {
        return None;
    }
    let decoded = percent_decode(rest)?;
    let b = decoded.as_bytes();
    let path = if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' { &decoded[1..] } else { &decoded[..] };
    (!path.is_empty() && !path.chars().any(char::is_control)).then(|| path.to_string())
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `title:"…"` 한 줄 — `\"` · `\\` 만 푼다(그 밖의 이스케이프가 있으면 읽지 않는다).
pub(super) fn pbtxt_title(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|l| l.starts_with("title:"))?;
    let body = line["title:".len()..].trim().strip_prefix('"')?.strip_suffix('"')?;
    let mut out = String::with_capacity(body.len());
    let mut it = body.chars();
    while let Some(c) = it.next() {
        match c {
            '\\' => match it.next()? {
                c @ ('"' | '\\') => out.push(c),
                _ => return None,
            },
            c => out.push(c),
        }
    }
    super::one_line(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0a000000-0000-4000-8000-000000000001";
    const CHILD: &str = "0a000000-0000-4000-8000-000000000002";
    const EMPTY: &str = "0a000000-0000-4000-8000-000000000003";

    #[test]
    fn agy_file_uri_and_title_readers() {
        assert_eq!(file_uri_path("file:///C:/proj").as_deref(), Some("C:/proj"));
        assert_eq!(file_uri_path("file:///C:/a%20b/%ED%95%9C").as_deref(), Some("C:/a b/한"));
        assert_eq!(file_uri_path("file:///home/x").as_deref(), Some("/home/x"));
        for bad in ["C:/proj", "file://server/share", "file:///C:/a%2", "file:///C:/a%0Ab", "http://x/"] {
            assert_eq!(file_uri_path(bad), None, "{bad}");
        }
        assert_eq!(pbtxt_title("title:\"Creating Notes.txt File\"\n").as_deref(), Some("Creating Notes.txt File"));
        assert_eq!(pbtxt_title("x: 1\ntitle: \"a \\\"b\\\" \\\\ c\"").as_deref(), Some("a \"b\" \\ c"));
        assert_eq!(pbtxt_title("title:\"a\\nb\""), None);
        assert_eq!(pbtxt_title("name:\"x\""), None);
    }

    #[test]
    fn agy_locate_reads_folder_and_title_from_the_cache() {
        let root = std::env::temp_dir().join(format!("aynx-agy-sessions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let path = transcript(&root, ID);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, include_str!("../side_chat/fixtures/agy-1.5.21-transcript.jsonl")).unwrap();
        assert_eq!(locate(&root, ID), None, "메타가 없으면 폴더를 모른다");
        assert_eq!(id_of(&root, &path).as_deref(), Some(ID));
        assert_eq!(id_of(&root, &root.join("brain").join(ID).join("x.jsonl")), None);
        std::fs::create_dir_all(root.join("annotations")).unwrap();
        std::fs::write(root.join("annotations").join(format!("{ID}.pbtxt")), "title:\"From Annotation\"").unwrap();
        assert_eq!(title(&root, ID).as_deref(), Some("From Annotation"), "메타가 없으면 annotations");
        std::fs::create_dir_all(root.join("cache")).unwrap();
        let meta = serde_json::json!({"conversations": {ID: {"summary": {"Title": "Command to Reply PONG-7341", "WorkspaceURIs": ["file:///C:/proj"]}}}});
        std::fs::write(root.join("cache").join("conversation_metadata.json"), meta.to_string()).unwrap();
        assert_eq!(locate(&root, ID), Some((path.clone(), "C:/proj".to_string())));
        assert_eq!(title(&root, ID).as_deref(), Some("From Annotation"), "annotations 가 먼저");
        std::fs::remove_file(root.join("annotations").join(format!("{ID}.pbtxt"))).unwrap();
        assert_eq!(title(&root, ID).as_deref(), Some("Command to Reply PONG-7341"), "없으면 메타 캐시");
        std::fs::write(root.join("cache").join("conversation_metadata.json"), "{not json").unwrap();
        assert_eq!(locate(&root, ID), None, "모르는 꼴은 조용히 못 찾음");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn agy_db_scan_reads_summaries_and_skips_children_and_empty() {
        let root = std::env::temp_dir().join(format!("aynx-agy-db-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for id in [ID, CHILD, EMPTY] {
            let p = transcript(&root, id);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, include_str!("../side_chat/fixtures/agy-1.5.21-transcript.jsonl")).unwrap();
        }
        let conn = Connection::open(root.join(DB_FILE)).unwrap();
        conn.execute_batch(
            "CREATE TABLE conversation_summaries (
                conversation_id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                preview TEXT NOT NULL DEFAULT '',
                step_count INTEGER NOT NULL DEFAULT 0,
                workspace_uris TEXT NOT NULL DEFAULT '',
                nesting_depth INTEGER NOT NULL DEFAULT 0,
                parent_conversation_id TEXT NOT NULL DEFAULT ''
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO conversation_summaries VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            (ID, "DB Title", "Preview prompt", 6_i64, r#"["file:///C:/proj/app"]"#, 0_i64, ""),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO conversation_summaries VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            (CHILD, "Subagent", "Child", 4_i64, r#"["file:///C:/proj/app"]"#, 1_i64, ID),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO conversation_summaries VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            (EMPTY, "", "", 0_i64, r#"["file:///C:/proj/app"]"#, 0_i64, ""),
        )
        .unwrap();
        drop(conn);

        assert_eq!(locate(&root, ID), Some((transcript(&root, ID), "C:/proj/app".to_string())));
        assert_eq!(title(&root, ID).as_deref(), Some("DB Title"));

        let got = scan_root(&root, |f| {
            super::super::read_chunk(&f.path, 64 * 1024).ok().and_then(|c| parse(&c)).map(Arc::new)
        });
        assert_eq!(got.len(), 1, "자식 · 빈 대화는 뺀다");
        let (_, p) = &got[0];
        assert_eq!(p.id, ID);
        assert_eq!(p.cwd, "C:/proj/app");
        assert_eq!(p.ai_title.as_deref(), Some("DB Title"));
        assert_eq!(p.prompt.as_deref(), Some("Preview prompt"));
        assert_eq!(p.model.as_deref(), Some("gemini-4-neon-high"));
        assert!(p.started_at.is_some());
        assert_eq!(resume_argv(ID), vec!["agy", "--conversation", ID]);
        let _ = std::fs::remove_dir_all(&root);
    }
}
