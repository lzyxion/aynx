//! `/album` 전환의 채팅 타일 쪽 창구 셋 — 프로듀서 op `producer_tile_album` 만 부른다(설계 docs/log/2026-12-13-orchestration-in-tile.md 4.1 · 5.1).
//!
//! - **산 채팅 타일의 인자 · 도구 · 토큰은 바꾸지 않는다**(→ docs/invariants.md 전문 9). [`source`] 가 확인하고 예약 → 프로듀서가 이 대화에서 갈라 와
//!   서고 첫 말을 보낸 **뒤에** [`close`] 가 항목을 닫는다(토큰 먼저 — 지금 닫기 길 그대로). 프로듀서 쪽이 실패하면 [`release`] 가 예약만 푼다.
//! - 예약(`album_moving`) 동안 그 타일은 새 턴을 받지 않는다(`[tile-moving]` — 띄우기 · 보내기 · 검토 · 목표 · 되감기 미리 보기 · 압축).
//! - 내보내는 것은 CLI · 모델 · 강도 · 폴더 · 대화 id · 칩 낱말 · 고른 외부 MCP 이름뿐 — 글 · 토큰은 나가지 않는다.

use super::{find, launch, lock, Cli, State, Status, WireError};

/// 출발 타일에서 읽은 재료.
pub(crate) struct Source {
    /// `claude` | `codex` | `agy`.
    pub cli: &'static str,
    pub model: String,
    pub effort: Option<String>,
    pub cwd: String,
    /// 갈라 올 대화 — 이어 가는 대화(없으면 아직 첫 턴 전인 갈라 온 원본). `None` = 대화 없음(타일 폴더로 저장소를 정한다).
    pub conversation: Option<String>,
    /// 칩 값 — 사람이 고른 것, 없으면 CLI 가 알린 것. `None` = 모른다.
    pub perm: Option<String>,
    /// Codex 협업 모드(계획) — 같은 규칙.
    pub collab: Option<String>,
    /// 그 타일이 Aynx 설정에서 고른 외부 MCP 이름(채팅 타일과 같은 고르기).
    pub external_mcp: Vec<String>,
}

/// 끄면 잃을 것이 있는 때 — 턴 · 띄우는 중 · 권한 대기 · 받아 둔 글 · 백그라운드 작업 · 되감기 · 도는 목표.
fn busy(st: &State) -> bool {
    matches!(st.core.status(), Status::Starting | Status::Running)
        || st.core.has_pending()
        || !st.queue.is_empty()
        || !st.background.is_empty()
        || st.held.is_some()
        || st.rewinding.is_some()
        || st.goal.as_ref().is_some_and(|g| g.status == "active")
}

/// 확인 + 예약. 로컬 타일만(`[remote-not-supported]`) · 쉬는 때만(`[tile-busy]` — 다른 `/album` 의 예약도) · 첫 말 전의 답 분기는 아니다(`[branch-pending]`).
pub(crate) fn source(id: &str) -> Result<Source, WireError> {
    let chat = find(id)?;
    let mut s = {
        let mut st = lock(&chat.st);
        if st.remote.is_some() {
            return Err(super::fail("remote-not-supported", "an album opens only from a chat on this PC"));
        }
        let cli = match st.cli {
            Cli::Claude => "claude",
            Cli::Codex => "codex",
            Cli::Agy => "agy",
        };
        if st.album_moving || busy(&st) {
            return Err(super::fail("tile-busy", "the chat is working — open the album after the turn ends"));
        }
        // 첫 말 전의 [여기서 분기] 타일 — 원본 대화로 갈라 가면 자른 뒤 턴까지 딸려 간다
        if st.conversation.is_none() && st.fork_at.is_some() {
            return Err(super::fail("branch-pending", "send a first message in this branch before opening an album"));
        }
        st.album_moving = true;
        Source {
            cli,
            model: st.model.clone(),
            effort: st.effort.clone(),
            cwd: st.cwd.clone(),
            conversation: st.conversation.clone().or_else(|| st.fork_from.clone()),
            perm: st.perm_mode.clone().or_else(|| st.cli_mode.as_ref().map(|c| c.mode.clone())),
            collab: st.collab_mode.clone().or_else(|| st.cli_collab.as_ref().map(|c| c.mode.clone())),
            external_mcp: Vec::new(),
        }
    };
    // 설정 읽기(블로킹)는 잠금 밖
    s.external_mcp = launch::picked_servers(s.cli, &s.cwd).into_iter().map(|m| m.name).collect();
    Ok(s)
}

/// 프로듀서 쪽 실패 — 예약만 푼다(타일은 그대로).
pub(crate) fn release(id: &str) {
    if let Ok(chat) = find(id) {
        lock(&chat.st).album_moving = false;
    }
}

/// 프로듀서가 선 뒤 — 항목을 닫는다(토큰 먼저 · 장부 · 프로세스). 이미 없으면 `false`.
pub(crate) fn close(id: &str) -> bool {
    super::close(id).is_some()
}

/// 시험 — 백그라운드 작업 하나를 얹어 쉬지 않는 타일로 만든다.
#[cfg(test)]
pub(crate) fn busy_for_test(id: &str, on: bool) {
    let chat = find(id).unwrap();
    let mut st = lock(&chat.st);
    st.background.clear();
    if on {
        st.background.push(crate::side_chat::event::BgTask { id: "t1".into(), kind: "shell", description: String::new(), command: None, started_at: None });
    }
}

#[cfg(test)]
pub(crate) fn moving_for_test(id: &str) -> bool {
    lock(&find(id).unwrap().st).album_moving
}

/// 시험 — 이어 가는 대화를 얹는다(agy 타일은 가짜 대화 색인 없이 그 대화에서 갈라 온다).
#[cfg(test)]
pub(crate) fn conversation_for_test(id: &str, conv: &str) {
    lock(&find(id).unwrap().st).conversation = Some(conv.to_string());
}
