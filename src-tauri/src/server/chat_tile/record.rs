//! 원격 채팅 타일의 대화 기록 — 그 호스트의 기록 파일을 이 타일의 길(`RemoteIo` — 찾기 exec 하나 + SFTP 읽기)로 **읽기만** 한다.
//! 기록 쪽(`chat_tile_transcript_remote`) · Claude 되감기 판정(기준점 · 마지막 사람 말 · 압축 경계) · 대화 되감기 표지 기다리기가 쓴다.
//!
//! - 되감은 기록은 로컬과 같은 규칙으로 읽는다 — Claude 는 표지가 있으면 통째로 받아 버린 갈래를 빼고(`claude_cut_in`) · Codex 는 되감기
//!   조각을 이어 받는다(`agent_transcript::segment_chain`). 되감지 않은 기록은 끝에서 거꾸로 창 하나씩(로컬과 같은 커서).
//! - 통째로 받는 것은 [`WHOLE_MAX`] 까지 — 넘으면 Claude 되감기는 거절하고 기록 쪽은 창 읽기(되감기 전 모양)로 보인다.
//! - 경로는 찾기 exec 의 답(목록과 같은 검증)뿐 — 화면이 넘긴 경로 · id 는 받지 않는다. 본문은 화면으로만(로그 없음).

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde_json::Value;

use super::super::chat_proc::remote::RemoteIo;
use super::super::ipc::WireError;
use super::{cli_name, fail};
use crate::agent_transcript::{self as tx, RewindPoint, TranscriptPage, WindowPage};
use crate::side_chat::Cli;

const FIND_TIMEOUT: Duration = Duration::from_secs(10);
/// 통째로 받는 기록 · 창 읽기의 상한(원격 기록 보기와 같다).
const WHOLE_MAX: u64 = 40 * 1024 * 1024;
const WINDOW_FIRST: u64 = 512 * 1024;
/// Codex 첫 줄(`session_meta` — 지침을 품어 수십 KB)의 상한.
const META_MAX: u64 = 4 * 1024 * 1024;
/// 표지를 찾을 꼬리 — CLI 는 되감기 답 바로 뒤에 표지 한 줄을 쓴다.
const MARK_SCAN_MAX: u64 = 1024 * 1024;

fn lost() -> WireError {
    super::remote::lost()
}

fn short() -> String {
    "the remote transcript changed while it was read".into()
}

/// 그 CLI 의 목록 규칙과 대화의 기록 파일(경로 · 크기).
type Found = (&'static crate::agent_sessions::SessionTarget, Vec<(String, u64)>);

/// 그 대화의 기록 파일(경로 · 크기) — Claude 는 하나 · Codex 는 이름에 id 가 든 것 전부.
fn files(io: &dyn RemoteIo, cli: Cli, conv: &str) -> Result<Found, WireError> {
    let t = crate::agent_sessions::listed_target(cli_name(cli)).map_err(|_| fail("bad-cli", "unknown chat tile CLI"))?;
    if !(t.id_ok)(conv) {
        return Err(fail("bad-conversation", "invalid conversation id"));
    }
    let id = conv.to_ascii_lowercase();
    let o = io.exec(&crate::agent_sessions_remote::record_find_command(t, &id), FIND_TIMEOUT).map_err(|_| lost())?;
    Ok((t, crate::agent_sessions_remote::record_files(&o.stdout, t, &id)))
}

/// 파일 앞부분 `len` 바이트 — 모자라면(그 사이 줄었다) 믿지 않는다.
fn read_exact(io: &dyn RemoteIo, path: &str, len: u64) -> Result<Vec<u8>, WireError> {
    let b = io.read_range(path, 0, len).map_err(|_| lost())?;
    if b.len() as u64 != len {
        return Err(fail("remote-read", short()));
    }
    Ok(b)
}

/// 화면이 읽는 흐름.
enum Source {
    /// 되감지 않은 파일 하나 — 끝에서 창 하나씩.
    File { path: String, size: u64 },
    /// 통째로 받은 흐름(되감은 Claude 기록 · 이은 Codex 조각)과 버린 갈래.
    Whole { bytes: Vec<u8>, cut: HashSet<String> },
}

fn source(io: &dyn RemoteIo, cli: Cli, conv: &str) -> Result<Option<(&'static crate::agent_sessions::SessionTarget, Source)>, WireError> {
    let (t, files) = files(io, cli, conv)?;
    let src = match cli {
        Cli::Codex => codex_source(io, files, &conv.to_ascii_lowercase())?,
        _ => claude_source(io, files.into_iter().next())?,
    };
    Ok(src.map(|s| (t, s)))
}

fn claude_source(io: &dyn RemoteIo, file: Option<(String, u64)>) -> Result<Option<Source>, WireError> {
    let Some((path, size)) = file else { return Ok(None) };
    let marked = io.exec(&crate::agent_sessions_remote::rewound_command(&path), FIND_TIMEOUT).is_ok_and(|o| o.code == Some(0));
    if !marked || size > WHOLE_MAX {
        return Ok(Some(Source::File { path, size }));
    }
    let bytes = read_exact(io, &path, size)?;
    let cut = tx::claude_cut_in(&bytes);
    Ok(Some(Source::Whole { bytes, cut }))
}

/// 첫 줄 JSON — 줄이 길면 상한까지 넓혀 읽는다.
fn first_line(io: &dyn RemoteIo, path: &str) -> Option<Value> {
    let mut max = 64 * 1024;
    loop {
        let b = io.read_range(path, 0, max).ok()?;
        if let Some(nl) = b.iter().position(|c| *c == b'\n') {
            return serde_json::from_slice(&b[..nl]).ok();
        }
        if (b.len() as u64) < max || max >= META_MAX {
            return serde_json::from_slice(&b).ok();
        }
        max = (max * 4).min(META_MAX);
    }
}

/// 조각이 하나면 그 파일 그대로 · 여럿이거나 분기한 대화(첫 줄 `history_base` 가 부모를 가리킴)면 로컬과 같은 사슬로 이어 통째로.
fn codex_source(io: &dyn RemoteIo, files: Vec<(String, u64)>, id: &str) -> Result<Option<Source>, WireError> {
    let metas: RefCell<HashMap<String, Option<Value>>> = RefCell::default();
    let meta = |p: &String| metas.borrow_mut().entry(p.clone()).or_insert_with(|| first_line(io, p)).clone();
    if files.len() <= 1 && !files.first().is_some_and(|(p, _)| meta(p).is_some_and(|v| v["payload"]["history_base"]["thread_id"].is_string())) {
        return Ok(files.into_iter().next().map(|(path, size)| Source::File { path, size }));
    }
    // 로컬 `codex_files_of` 와 같은 거르기 — 첫 줄이 그 대화의 `session_meta` 인 것 · 이름(만든 순) 순
    let mut valid: Vec<String> = files
        .iter()
        .map(|(p, _)| p.clone())
        .filter(|p| meta(p).is_some_and(|v| v["type"] == "session_meta" && v["payload"]["id"].as_str().is_some_and(|x| x.eq_ignore_ascii_case(id))))
        .collect();
    valid.sort_by(|a, b| a.rsplit('/').next().cmp(&b.rsplit('/').next()));
    let Some(newest) = valid.last().cloned() else { return Ok(None) };
    let sizes: RefCell<HashMap<String, u64>> = RefCell::new(files.into_iter().collect());
    // 분기한 대화의 부모 — 같은 찾기 exec 로 그 id 의 파일(경로 · 크기)을 받는다
    let other = |tid: &str| -> Vec<String> {
        let Ok((_, found)) = self::files(io, Cli::Codex, tid) else { return Vec::new() };
        let mut s = sizes.borrow_mut();
        found.into_iter().map(|(p, n)| {
            s.insert(p.clone(), n);
            p
        }).collect()
    };
    let seg = tx::SegFiles {
        stem: |p: &String| p.rsplit('/').next().unwrap_or(p).trim_end_matches(".jsonl").to_string(),
        size: |p: &String| sizes.borrow().get(p).copied(),
        meta,
        line_end: |p: &String, off: u64| io.read_range(p, off - 1, 1).is_ok_and(|b| b == b"\n"),
        other,
    };
    let chain = tx::segment_chain(&valid, &newest, id, &seg);
    let total: u64 = chain.iter().map(|(_, n)| n).sum();
    if chain.len() <= 1 || total > WHOLE_MAX {
        let size = sizes.borrow().get(&newest).copied().unwrap_or(0);
        return Ok(Some(Source::File { path: newest, size }));
    }
    let mut bytes = Vec::with_capacity(total as usize);
    for (p, n) in &chain {
        bytes.extend(read_exact(io, p, *n)?);
    }
    Ok(Some(Source::Whole { bytes, cut: HashSet::new() }))
}

/// 되감지 않은 파일의 한 쪽 — 끝(또는 커서)에서 창을 넓혀 가며.
fn window_page(io: &dyn RemoteIo, path: &str, size: u64, before: Option<u64>, limit: usize, parse: tx::LineEvents) -> Result<TranscriptPage, WireError> {
    let end = before.map_or(size, |b| b.min(size));
    let mut window = WINDOW_FIRST;
    loop {
        let start = end.saturating_sub(window);
        let data = io.read_range(path, start, end - start).map_err(|_| lost())?;
        if data.len() as u64 != end - start {
            return Err(fail("remote-read", short()));
        }
        match tx::page_in_window(size, start, &data, before, limit, parse).map_err(|e| fail("remote-read", e))? {
            WindowPage::Page(p) => return Ok(p),
            WindowPage::NeedMore if window < WHOLE_MAX => window = (window * 4).min(WHOLE_MAX),
            WindowPage::NeedMore => return Err(fail("remote-read", "could not read further back in the remote transcript")),
        }
    }
}

/// 기록 한 쪽 — 없으면 `None`. 블로킹 · 잠금 밖.
pub(super) fn page(io: &dyn RemoteIo, cli: Cli, conv: &str, before: Option<u64>, limit: Option<usize>) -> Result<Option<TranscriptPage>, WireError> {
    let Some((t, src)) = source(io, cli, conv)? else { return Ok(None) };
    let limit = limit.unwrap_or_else(tx::default_limit);
    let page = match src {
        Source::File { path, size } => window_page(io, &path, size, before, limit, t.transcript)?,
        Source::Whole { bytes, cut } => tx::page_in_bytes(&bytes, before, limit, t.transcript, &cut).map_err(|e| fail("remote-read", e))?,
    };
    Ok(Some(page))
}

/// Claude 되감기 판정의 원격판 — (판정, 기록 경로, 지금 길이). 기준점은 이 기록의 현재 갈래의 진짜 사람 줄이어야 한다. 블로킹 · 잠금 밖.
pub(super) fn claude_point(io: &dyn RemoteIo, conv: &str, anchor: &str) -> Result<(RewindPoint, String, u64), WireError> {
    let bad = || fail("bad-anchor", "that message is not in this conversation's record");
    let (_, files) = files(io, Cli::Claude, conv)?;
    let (path, size) = files.into_iter().next().ok_or_else(bad)?;
    if size > WHOLE_MAX {
        return Err(fail("record-too-large", "this conversation's record is too large to rewind on the remote host"));
    }
    let bytes = read_exact(io, &path, size)?;
    let point = tx::claude_rewind_point_in(&bytes, anchor).ok_or_else(bad)?;
    Ok((point, path, size))
}

/// `from` 바이트 뒤에 대화 되감기 표지가 적혔나 — 읽지 못하면 아니라고 본다(기다림의 상한이 놓는다). 블로킹.
pub(super) fn marked_since(io: &dyn RemoteIo, path: &str, from: u64) -> bool {
    let at = from.saturating_sub(tx::rewound_mark_len() - 1);
    io.read_range(path, at, MARK_SCAN_MAX).is_ok_and(|b| tx::has_rewound_mark(&b))
}
