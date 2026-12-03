//! agy 채팅 타일 대화의 폴더 장부 — 잇기(`resume_cwd`)가 먼저 본다. `<데이터 루트>/chat-tile/agy-convs.json` 한 장.
//!
//! - agy 의 메타 캐시(`conversation_metadata.json`)는 agy 가 `session/list` 를 받을 때만 갱신돼 새 대화가 없다(실측) — 그래서 서버가 스스로 적는다.
//! - **적는 곳은 `on_event` 의 `TurnStarted` 하나**(그 세대에 대화를 처음 굳힐 때) · 값은 서버가 이미 검증해 쥔 `st.cwd` 뿐 — 화면이 넘긴 경로는 받지 않는다.
//! - 읽을 때 틀린 줄은 버린다(파일이 깨졌으면 빈 장부) · 최근 [`CAP`] 개. 표 · 항목 잠금을 쥔 채 부르지 않는다(파일 I/O) — 이 파일의 잠금은 [`IO`] 하나다.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};

use super::lock;
use crate::side_chat::event::uuid_ok;

const FILE: &str = "agy-convs.json";
const VERSION: u64 = 1;
pub(super) const CAP: usize = 1000;
const MAX_BYTES: u64 = 1024 * 1024;
const CWD_MAX: usize = 4096;

static IO: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Entry {
    /// 소문자 대화 id
    pub conv: String,
    pub cwd: String,
    /// 적은 시각(epoch ms)
    pub at: u64,
}

fn entry_of(v: &Value) -> Option<Entry> {
    let conv = v["conv"].as_str().filter(|c| uuid_ok(c) && *c == c.to_ascii_lowercase())?;
    let cwd = v["cwd"].as_str().filter(|c| c.len() <= CWD_MAX && !c.chars().any(char::is_control) && Path::new(c).is_absolute())?;
    Some(Entry { conv: conv.to_string(), cwd: cwd.to_string(), at: v["at"].as_u64()? })
}

/// 순수 — 판이 다르거나 깨졌으면 빈 장부 · 틀린 줄 · 같은 대화의 옛 줄은 버린다 · 새것부터 [`CAP`] 개.
pub(super) fn parse(bytes: &[u8]) -> Vec<Entry> {
    let Ok(v) = serde_json::from_slice::<Value>(bytes) else { return Vec::new() };
    if v["v"].as_u64() != Some(VERSION) {
        return Vec::new();
    }
    let rows: Vec<Entry> = v["convs"].as_array().into_iter().flatten().filter_map(entry_of).collect();
    merge(rows, None)
}

/// 순수 — 같은 대화는 새 줄이 갈아 끼운다 · 새것부터 [`CAP`] 개.
pub(super) fn merge(old: Vec<Entry>, new: Option<Entry>) -> Vec<Entry> {
    let mut out: Vec<Entry> = old;
    out.extend(new);
    out.sort_by_key(|e| std::cmp::Reverse(e.at));
    let mut seen = std::collections::HashSet::new();
    out.retain(|e| seen.insert(e.conv.clone()));
    out.truncate(CAP);
    out
}

fn path() -> Option<PathBuf> {
    // 시험은 가짜 루트에만 — 사용자 데이터 폴더에 쓰지 않는다
    #[cfg(test)]
    if lock(&super::FAKE).is_none() {
        return None;
    }
    Some(super::launch::chat_tile_root()?.join(FILE))
}

fn read(p: &Path) -> Vec<Entry> {
    use std::io::Read;
    let mut b = Vec::new();
    match std::fs::File::open(p).and_then(|f| f.take(MAX_BYTES + 1).read_to_end(&mut b)) {
        Ok(n) if n as u64 <= MAX_BYTES => parse(&b),
        _ => Vec::new(),
    }
}

/// 실패는 로그 한 줄(경로 · id 없음) — 다음 잇기가 agy 메타 캐시로 물러설 뿐이다.
pub(super) fn note(conv: &str, cwd: &str, now_ms: u64) {
    let Some(new) = entry_of(&json!({ "conv": conv.to_ascii_lowercase(), "cwd": cwd, "at": now_ms })) else { return };
    let Some(p) = path() else { return };
    let _g = lock(&IO);
    let rows: Vec<Value> = merge(read(&p), Some(new)).into_iter().map(|e| json!({ "conv": e.conv, "cwd": e.cwd, "at": e.at })).collect();
    let saved = serde_json::to_vec(&json!({ "v": VERSION, "convs": rows })).map_err(std::io::Error::other).and_then(|bytes| {
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir)?;
        }
        crate::fs_atomic::write_atomic(&p, &bytes)
    });
    if saved.is_err() {
        super::log::line("chat tile: could not save the agy conversation folders");
    }
}

pub(crate) fn cwd_of(conv: &str) -> Option<String> {
    let p = path()?;
    let _g = lock(&IO);
    read(&p).into_iter().find(|e| e.conv.eq_ignore_ascii_case(conv)).map(|e| e.cwd)
}

/// 사건 처리(`on_event`)는 항목 잠금 안이다 — 다른 스레드가 적는다.
pub(super) fn note_soon(conv: String, cwd: String) {
    let now = u64::try_from(crate::agent_sessions::edit::now_ms()).unwrap_or(0);
    std::thread::spawn(move || note(&conv, &cwd, now));
}
