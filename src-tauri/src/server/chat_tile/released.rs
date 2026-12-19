//! 모두 닫기(`close_all` — 앱 끝 · 서버 끝)가 놓은 **채팅 타일 대화의 표지** — 서버가 다시 떠도 같은 타일이 그 대화를 곧바로 다시 세우게.
//!
//! - 대화 장부(`agent_state::convo`)의 놓인 시각은 메모리뿐이라 서버와 함께 사라진다. 그러면 닫히기 직전의 턴이 쓴 줄(Claude) ·
//!   닫힐 때 CLI 가 남긴 마지막 줄(Codex)이 "방금 쓰임"(2분)으로 보여 같은 타일의 resume 이 막힌다. 이 파일은 그 시각 하나만 서버 수명 밖에 둔다.
//! - **판정은 장부 규칙 그대로**(`convo::busy`) — 표지는 그 행의 `released_at` 자리만 채운다. 놓인 뒤 유예보다 늦은 쓰기 · 다른 곳의 link 는
//!   여전히 막힌다. 표지는 **같은 채팅 id** 에만 쓰인다(다른 타일 · 사이드 채팅은 이 표지로 풀리지 않는다).
//! - 값은 대화 id · 채팅 id · 놓인 시각뿐이다(경로 · 글 · 토큰 없음). 자리는 인스턴스의 `<데이터 루트>/chat-tile/released.json`.
//! - 읽기 실패 · 모양이 틀림 · 오래됨 · 미래 시각 = **표지 없음**(옛 판과 같은 동작).
//! - 빈 모두 닫기는 쓰지 않는다 — 서버 끝의 둘째 `close_all` 이 앞의 표지를 지우지 않게. 쓰기는 있던 표지에 합친다.
//! - 표 · 항목 · 장부 잠금을 쥔 채 부르지 않는다(파일 I/O). 이 파일의 잠금은 [`IO`] 하나다.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::{lock, ID_PREFIX};
use crate::agent_state::convo::KEEP_MS;
use crate::side_chat::event::uuid_ok;
use crate::side_chat::store;

const FILE: &str = "released.json";
const VERSION: u32 = 1;
const CAP: usize = 64;
/// 이보다 오래된 표지는 쓸 일이 없다 — 마지막 쓰기가 놓인 뒤 유예 안이면 2분 창도 그 뒤에 닫힌다.
const MAX_AGE_MS: u64 = KEEP_MS;

/// `Debug` 는 id 둘 · 시각뿐이다.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Mark {
    /// 소문자 대화 id
    pub conv: String,
    pub chat: String,
    /// 장부가 놓은 시각(epoch ms)
    pub at: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Doc {
    v: u32,
    marks: Vec<Mark>,
}

static IO: Mutex<()> = Mutex::new(());

fn mark_ok(m: &Mark) -> bool {
    uuid_ok(&m.conv)
        && m.conv == m.conv.to_ascii_lowercase()
        && store::id_ok(&m.chat)
        && m.chat.starts_with(ID_PREFIX)
        && m.chat.len() > ID_PREFIX.len()
}

fn fresh(m: &Mark, now_ms: u64) -> bool {
    m.at <= now_ms && now_ms - m.at < MAX_AGE_MS
}

/// 순수 — 판 · 칸 · 값 하나라도 틀리면 전부 버린다(표지 없음).
pub(super) fn parse(bytes: &[u8]) -> Option<Vec<Mark>> {
    let d: Doc = serde_json::from_slice(bytes).ok()?;
    (d.v == VERSION && d.marks.len() <= CAP && d.marks.iter().all(mark_ok)).then_some(d.marks)
}

/// 순수 — 같은 대화는 새 표지가 갈아 끼운다 · 오래된 것은 빼고 새것부터 [`CAP`] 개.
pub(super) fn merge(old: Vec<Mark>, new: &[Mark], now_ms: u64) -> Vec<Mark> {
    let mut out: Vec<Mark> = old.into_iter().filter(|m| fresh(m, now_ms) && !new.iter().any(|n| n.conv == m.conv)).collect();
    out.extend(new.iter().filter(|m| mark_ok(m) && fresh(m, now_ms)).cloned());
    out.sort_by_key(|b| std::cmp::Reverse(b.at));
    out.truncate(CAP);
    out
}

/// 순수 — 그 채팅이 놓은 그 대화의 시각.
pub(super) fn find(marks: &[Mark], conv: &str, chat: &str, now_ms: u64) -> Option<u64> {
    marks.iter().find(|m| m.conv.eq_ignore_ascii_case(conv) && m.chat == chat && fresh(m, now_ms)).map(|m| m.at)
}

fn path() -> Option<PathBuf> {
    Some(super::launch::chat_tile_root()?.join(FILE))
}

/// 쓰는 쪽은 짧은 표지 [`CAP`] 개(수 KiB)뿐이다 — 이보다 큰 파일은 깨진 것으로 보고 표지 없음.
const MAX_BYTES: u64 = 64 * 1024;

fn read_marks(p: &std::path::Path) -> Vec<Mark> {
    use std::io::Read;
    let mut b = Vec::new();
    let read = std::fs::File::open(p).and_then(|f| f.take(MAX_BYTES + 1).read_to_end(&mut b));
    match read {
        Ok(n) if n as u64 <= MAX_BYTES => parse(&b).unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// 빈 목록이면 파일에 손대지 않는다. 실패는 로그 한 줄(경로 없음) — 다음 열기가 옛 규칙(2분)으로 물러설 뿐이다.
pub(super) fn note(new: &[Mark], now_ms: u64) {
    if new.is_empty() {
        return;
    }
    let Some(p) = path() else { return };
    let _g = lock(&IO);
    let marks = merge(read_marks(&p), new, now_ms);
    let saved = serde_json::to_vec(&Doc { v: VERSION, marks })
        .map_err(std::io::Error::other)
        .and_then(|bytes| {
            if let Some(dir) = p.parent() {
                std::fs::create_dir_all(dir)?;
            }
            crate::fs_atomic::write_atomic(&p, &bytes)
        });
    if saved.is_err() {
        super::log::line("chat tile: could not save the release marks");
    }
}

pub(super) fn released_at(conv: &str, chat: &str, now_ms: u64) -> Option<u64> {
    let p = path()?;
    let _g = lock(&IO);
    find(&read_marks(&p), conv, chat, now_ms)
}
