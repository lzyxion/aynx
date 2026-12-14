//! 셸 작업 출력 꼬리 — 사람이 연 상세 카드가 1초마다 당기는 읽기 op `chat_tile_task_output`(판 60).
//!
//! - **셸 작업만** — 표의 작업 목록(끝난 것 포함)이나 백그라운드 목록에 셸로 있는 id 만 받고, 출처는 어댑터가 쥔 것뿐이다
//!   ([`crate::side_chat::task_out`] — 화면이 넘긴 경로는 받지 않는다). 에이전트 작업의 출력 · 요약 · 지시는 길이 없다.
//! - 출력은 이 op 의 답으로만 나간다 — 사건 · 스냅숏 · 로그 · 영속 파일 · MCP · 메신저 다리에 싣지 않고, 로그에는 이 op 를 남기지 않는다.
//! - 띄우지 않고 stdin 에 아무것도 쓰지 않는다. 파일은 잠금 밖에서 끝만 읽는다(통째로 올리지 않는다).

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde_json::{json, Value};

use super::super::ipc::WireError;
use super::{check_epoch, fail, find, lock, remote, StopTaskBody};
use crate::side_chat::event::task_id_ok;
use crate::side_chat::task_out::{shape, TaskOutput, RING_MAX};

pub(super) fn no_output() -> WireError {
    fail("no-output", "the output of that shell task is not known yet")
}

/// 블로킹 — `serve` 가 블로킹 풀에서 부른다.
pub(super) fn op(b: StopTaskBody) -> Result<Value, WireError> {
    let gone = || fail("no-such-task", "that shell task is not in this chat tile");
    if !task_id_ok(&b.task_id) {
        return Err(gone());
    }
    let chat = find(&b.chat)?;
    let (src, side) = {
        let mut st = lock(&chat.st);
        check_epoch(&st, b.epoch)?;
        let shell = st.tasks.iter().any(|t| t.id == b.task_id && t.kind == "shell") || st.background.iter().any(|t| t.id == b.task_id && t.kind == "shell");
        if !shell {
            return Err(gone());
        }
        let side = st.remote.clone();
        let Some(a) = st.core.adapter() else { return Err(no_output()) };
        (a.task_output(&b.task_id), side)
    };
    let (raw, cut) = match src {
        TaskOutput::Text { text, more } => (text.into_bytes(), more),
        TaskOutput::File(path) => match side {
            Some(side) => remote::task_tail(&side, &path, RING_MAX as u64)?,
            None => tail_file(Path::new(&path), RING_MAX as u64).map_err(|_| no_output())?,
        },
        TaskOutput::NotYet => return Err(no_output()),
        TaskOutput::NoSuch => return Err(gone()),
        TaskOutput::Unsupported => return Err(fail("unsupported", "this CLI does not report shell task output")),
    };
    let (text, more) = shape(&raw, cut);
    Ok(json!({ "text": text, "more": more }))
}

/// 끝 많아야 `max` 바이트 · 앞이 남았나. 링크를 따라가지 않고 보통 파일만 — 하위 에이전트의 출력 파일은 대화 기록을 잇는 링크일 수 있다.
pub(super) fn tail_file(path: &Path, max: u64) -> std::io::Result<(Vec<u8>, bool)> {
    let m = std::fs::symlink_metadata(path)?;
    if !path.is_absolute() || !m.file_type().is_file() {
        return Err(std::io::Error::other("not a plain file"));
    }
    let start = m.len().saturating_sub(max);
    let mut f = std::fs::File::open(path)?;
    f.seek(SeekFrom::Start(start))?;
    let mut out = Vec::new();
    f.take(max).read_to_end(&mut out)?;
    Ok((out, start > 0))
}
