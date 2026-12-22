//! 채팅 모양 AI 타일 표 — 세션 서버에 한 벌. 프로세스 몸은 공용 코어 `server::chat_proc` 이고 이 파일은 셋째 주인이다.
//! 세션이 아니다 — `session_core` 에 오르지 않고 떨어진 세션 목록 · 거울 · 트레이의 세션 수에 들지 않는다. `serve::Busy` 에는 도는 턴만 든다([`running_turns`]).
//!
//! - 열쇠는 `ct-` 로 시작한다 — 사이드 채팅 · 프로듀서 표는 이 id 를 `[wrong-chat-kind]` 로 거절한다.
//! - **띄우는 곳은 [`start_ready`] 하나 — 보내기 몸([`send_text`] — 창 · 메신저 다리 · 방에서 승인하거나 위임한 글) · 되감기 미리 보기 · 검토 · 목표 정하기 · 이어 하기
//!   (같은 대화의 resume · 사람 글 없음)만 부른다**([`spawn`]). `open` 은 표에 세우기만 한다. 속도 · 자동 압축 기준 · MCP 상태 · 설정 읽기 · 목표 멈춤 · 지우기는 띄우지 않는다.
//! - 권한 답과 제어는 사람만 한다. 방에서 승인하거나 위임한 글은 [`assistant_send`] 로 쉬는 로컬 타일에만 보낸다(전문 4).
//!   턴 중에 받아 쥔 사람 글은 그 턴이 끝난 뒤 서버가 넘긴다([`queue`] — 사람이 보낸 그 글 그대로 한 번).
//! - **턴 중 보내기**: 도는 턴에는 끼워 넣고(`passed` — CLI 가 같은 턴에서 읽는다) · 끼워 넣을 수 없는 턴(Claude 압축 · Codex 검토 · 압축)에는 쥔다(`held`).
//!   카드 대기 중에도 받는다(카드의 답이 아니다). `/` 글 · 압축 · 되감기 · 검토 · 목표 · 모델 되돌리기는 턴 중이면 지금처럼 `[turn-running]`.
//! - **메신저 다리의 창구는 [`bridge_targets`](판정 재료 읽기) · [`bridge_send`](짝지은 사람의 글 — 보내기 몸 그대로 · 첨부 · 스킬 · `/` 글 없음) ·
//!   [`bridge_cards`](도구 권한 카드 읽기) · [`bridge_resolve`](짝지은 사람의 [허용] · [거절] — 결정 몸 [`decide_plain`] 그대로 · 도구 권한 카드만 · 사유 없음) 넷뿐**이고,
//!   다리에 사건을 미는 곳은 `on_event` 하나다(잠금 순서 채팅 → 다리 한 방향 · 시험 `chat_tile_bridge_surface` · `bridge_chat_tile_upper_bound`).
//!   다리 글은 `clientId` 가 `mb-` 로 시작할 뿐 창의 글과 같은 사람 말풍선이고, 다리의 결정은 창의 결정과 같은 `by: human` 이다. 계획 승인 · 질문 답 ·
//!   늘 허용은 창에서만. 다리는 이 표의 다른 op 에 닿지 않는다. **원격 채팅 타일은 넣기 · 카드 답에서 빠진다**(알림은 간다 — 다리 5단계에서 함께).
//! - 작업(하위 에이전트 · 셸 — Claude `system/task_*` · Codex 하위 스레드 · unified exec 명령)은 받기만 한다 — 진행 · 백그라운드 목록에 서버가 처음 본 시각만 얹고(`startedAt`), 띄우거나 프로세스가 끝나면 목록을 비운다.
//!   **백그라운드 에이전트가 살아 있으면 도는 턴과 같이 본다**(떼어 둔 항목의 TTL) — 셸만 남은 것은 아니다(끝나지 않는 개발 서버가 항목을 영영 붙들지 않게).
//!   셸 작업의 출력 꼬리는 사람이 연 상세 카드가 당기는 읽기 op 의 답으로만 나간다([`task_output`] — 사건 · 스냅숏 · 로그에 없음).
//! - **목표는 사람이 정한다** — 서버는 스스로 목표를 정하거나 · 이어 하거나 · 멈추거나 · 지우지 않는다(Aynx 밖에서 선 목표도 사람 단추만). [중지]만 `active`
//!   Codex 목표의 멈춤을 함께 보낸다(끊기만으로는 CLI 가 곧 다음 턴을 연다). 목표 글 · 지침 · 브랜치 · sha · MCP 이름은 로그에 남기지 않는다.
//! - MCP 상태는 어댑터의 허용 목록 줄만 받아 두고, 스냅숏이 `aynx`(Aynx 세션 서버) · `picked`(Aynx 가 실은 외부 서버) 표를 얹는다.
//!   모델 메뉴의 설정 읽기(Claude)는 어댑터가 실효 모델 · 강도 낱말만 `cliDefault` 로 낸다 — 답의 나머지는 이 표에 오지 않는다.
//! - Default 는 "이 대화가 처음 쓰던 모델로 되돌리기" 다 — 처음 모델([`State::first`] · 메모리뿐)을 모르면 거절한다(`[default-unknown]` · 창은 `defaultKnown` 으로 잠근다).
//! - 압축 op 는 **띄우지 않는다**(프로세스가 없으면 `[not-started]`) · 턴 중이면 `[turn-running]` — Codex 는 턴 중의 압축으로 돌던 턴을 끊는다.
//! - 되감기는 미리 보기 → 실행 두 걸음 — 실행은 같은 세대 · 기준점 · 범위의 `can:true` 미리 보기 뒤에만 받고(`[preview-first]`) 띄우지 않는다.
//!   두 CLI 모두 턴 중 · 권한 대기 중에도 되감으므로 `[turn-running]` 이 유일한 방어다. Claude 기준점 · 마지막 사람 말은 서버가 기록 파일에서 읽는다(프런트 글자가 아니다 ·
//!   원격 채팅 타일은 그 호스트의 기록을 이 타일의 길로 — [`record`]).
//!   Claude 대화 되감기의 `done` 은 기록에 표지가 적힐 때까지(상한 [`MARK_WAIT`]) 잡아 둔다 — 창들이 다시 읽는 기록이 이미 잘려 있게. 그동안 CLI 에는 보내는 것이 없다.
//! - 스킬은 이름만 받는다 — 경로는 어댑터가 제 목록에서 찾는다. 목록 · 맥락 사용량은 CLI 가 알린 것을 받아 두기만 한다.
//! - 권한 모드는 **CLI 자신의 모드**다 — 사람이 고른 값([`offered`] 를 지난 것)과 명세가 실은 값([`open_modes`] — 새 타일은 사람이 마지막으로 고른 값)만
//!   `perm_mode` 에 남아 다시 띄울 때 실린다. Claude bypass · 묻지 않기는 고를 수 없다.
//!   Codex 의 전체 접근(`fullAccess`)은 **사람이 칩에서 고른 값으로만** 선다(그 타일 · 그 값을 물려받은 새 타일) — 서버는 낱말 넷(`auto` · `autoReview` · `fullAccess` · `readOnly`)만
//!   받고 CLI 정책 글자(승인 정책 · 샌드박스 이름)는 어댑터만 안다. Codex 계획은 권한 모드가 아니라 **협업 모드**(`collab_mode` · `default` | `plan`)다.
//! - **Codex 는 CLI 가 알린 값을 사람이 고른 값으로 굳히지 않는다**(권한 · 협업 모두 — 알린 모드를 따라가는 것은 Claude 뿐). 열기의 옛 `permMode: "plan"` 은
//!   협업 `plan` + 권한 `readOnly`(옛 계획의 샌드박스)로 옮긴다([`open_modes`]).
//! - 사람의 모델 · 강도 · 권한 모드 op 가 성공하면 CLI 별 마지막 고르기([`last`] — 새 타일이 물려받는다)를 채팅 잠금 밖에서 적는다. 다른 길은 적지 않는다
//!   (협업 모드 op 도 적지 않는다). Claude 계획 모드는 기억하지 않는다.
//! - 자동 압축 기준([`op_set_compact_at`])은 CLI 자신의 옵션일 뿐이다 — 서버는 스스로 압축하지 않는다. 값은 CLI 별 하나([`last`])이고 그 CLI 의 모든 타일에
//!   걸린다. 맞추는 곳은 [`retune_compact`] 하나 — Codex 는 쉬는 때 끄고 다시 띄운다(끝 까닭 [`COMPACT_RETUNE`]).
//! - agy(Antigravity · ACP)는 이 표에만 선다 — Aynx 세션 서버만 세션 열기 줄로 싣고(외부 MCP 없음) 권한 답은 허용 · 거절뿐이다. Claude · Codex 전용 op(되감기 · 압축 · 검토 ·
//!   목표 · 속도 · 자동 압축 기준 · 협업 모드 · MCP 상태 · 설정 읽기 · 작업 멈추기 · 늘 허용 · 질문 답)는 `[unsupported]` 다.
//! - 결정의 몸에는 결정 낱말(+ 질문 답)뿐 — 늘 허용이 실을 제안 · 규칙 · 목적지는 어댑터가 제 대기 장부에서 고른다(프런트가 고르지 못한다).
//! - 사건 `chat-tile-event` 는 본문이 있어 `client::RELAYED` 에 넣지 않는다 — 받을 구독을 몸의 `subs` 에 싣는다.
//!   완료 확인(`chat_tile_seen` · 판 47)은 표를 바꾸지 않고 방송만 한다 — 몸이 채팅 id · 세대 · 번호뿐이라 `chat-tile-seen` 은 `RELAYED` 로 모든 창에 간다.
//!
//! ## 수명
//!
//! - 닫기 = 곧바로. 보조 창 파괴 = 그 창이 책임 창인 항목 닫기(이관 중 제외). 리로드 · 떠나기 · 연결 끊김 = 구독만 떼고 [`DETACH_TTL`] —
//!   도는 턴은 끝까지, 쉬거나 권한을 기다리면 TTL 에 닫는다. 새 항목은 첫 구독 전까지 떼어 둔 상태다.
//! - 서버 수명: 도는 턴(권한 카드 대기 · 띄우는 중 · 백그라운드만 남은 것은 아니다)은 서버의 바쁜 이유라 창이 모두 꺼져도 끝까지 간다.
//!   쉬는 항목은 붙잡지 않는다 — 서버 고아 종료에 닫히고 다음 보내기가 resume 한다.
//! - **끝 정리는 토큰 먼저**(채팅 타일 토큰은 칸이 곧 생존) — `on_ending` 은 그 세대만 거두고, 표에서 빼는 닫기는 칸째 잊는다.
//! - 대화 장부의 열림은 **항목 수명** — 항목이 대화를 쥐면 link, 표에서 빠질 때만 release([`unlink`]). 프로세스 끝은 놓지 않는다.
//!   모두 닫기가 놓은 대화만 놓인 시각이 서버 수명 밖에 남는다([`released`] — 같은 채팅 id 의 resume 에만 쓰인다).
//! - resume 거절 낱말은 갈래마다 다르다 — 열려 있음 `[conversation-busy]` · 방금 쓰임 `[conversation-recent]` · 파일 없음 `[conversation-not-found]`.
//! - 사이드 채팅 표에 있는 대화의 resume 은 `[conversation-in-side-chat]` — 장부가 아니라 두 표를 맞대 본다.
//!   산 앨범의 프로듀서가 쥔 대화는 `[conversation-in-use]` — 앨범이 끝나면 잇는다. Codex 조정자 임시 자리면 Run 저장소에서, 장부에 없으면 검증한 타일 폴더에서 잇는다.
//! - `/album` 전환의 창구는 [`album`] 셋(확인 · 예약 → 풀기 · 닫기)뿐이다 — 산 항목의 인자 · 토큰을 바꾸지 않는다.
//! - **첨부는 사본을 두지 않는다** — cwd 가 사용자 저장소라 앱 첨부 자리의 경로 줄만 글에 붙인다(서버가 그 자리 안의 실제 파일인지 다시 본다).
//!
//! **로그**: 채팅 id · 세대 · pid · 끝 코드 · 버린 줄 수 · 되감기 범위와 결과 낱말 · 검토 대상 종류 · 목표 낱말과 한도 · 작업 멈춤(작업 id 없이)만. 글 · 모델 답 · 도구 출력 · 경로 · 토큰 ·
//! 기준점 · 목표 글 · 검토 지침 · MCP 줄 · CLI 오류 글은 남기지 않는다.

pub(crate) mod album;
pub(crate) mod convs;
mod last;
mod launch;
mod observe;
mod queue;
mod record;
mod released;
mod remote;
mod task_output;
#[cfg(test)]
mod tests_remote;

pub(crate) use last::EVENT as LAST_EVENT;
pub(crate) use launch::prepare_external;

#[cfg(test)]
pub(super) mod tests;

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};

use super::chat_proc::{self, Core, ProcExit, ProcId, Status};
use super::ipc::WireError;
use super::messenger_bridge::logic::{
    chat_bg_done, chat_card_brief, chat_gate, chat_gone_reason, chat_turn_notify, slash_text, BgEntry, ChatCard, ChatNote, ChatView, Refusal as BridgeRefusal, BRIDGE_CLIENT,
};
use super::side_chat::{DETACH_TTL, FOLDER_MISSING, STALE_CHAT};
use super::{hub, log};
use crate::errors::{with_reason, SESSION_GONE};
use crate::side_chat::event::{
    compact_at_ok, model_ok, PermKind, review_target, rewind_scope, slash_name_ok, task_id_ok, tier_ok, uuid_ok, word_ok, BgTask, CompactPhase, GoalAction, GoalView, McpRow, RewindPhase,
    SlashCommand, Steer, TaskView, TileAnswer, Tier, TurnSpeedView, TurnUsage, GOAL_BUDGETS, OBJECTIVE_CHARS,
};
use crate::side_chat::{store, Cli, Decision, Ev};

pub(crate) const EVENT: &str = "chat-tile-event";
/// 몸이 채팅 id · 세대 · 번호뿐이라(본문 · 토큰 · 폴더 없음) GUI 가 모든 창에 중계한다.
pub(crate) const SEEN_EVENT: &str = "chat-tile-seen";
/// 턴 완료 · 실패 · 권한 대기의 한 줄 — 몸은 채팅 id · 종류 · CLI · 폴더 끝 이름 · 권한 요청 id 뿐(글 · 카드 내용 없음). GUI 가 폰 알림 길에만 쓰고 창에는 중계하지 않는다.
pub(crate) const NOTE_EVENT: &str = "chat-tile-note";
pub(crate) const CHAT_TILE: &str = "chat-tile";
pub(crate) const ID_PREFIX: &str = "ct-";
const TEXT_MAX: usize = 256 * 1024;
const CLIENT_ID_MAX: usize = 64;
const SENT_MAX: usize = 32;
/// 질문 답 몸(직렬화) — 바이트.
const ANSWERS_MAX: usize = 64 * 1024;

/// 칩이 내는 값 — Claude `auto` · Codex 넷 모두 CLI 가 choices 를 알렸으면 그 안에 있을 때만(알리기 전에는 받아 둔다).
const CLAUDE_MODES: [&str; 3] = ["default", "acceptEdits", "plan"];
/// `auto` = 묻기(Ask) · `autoReview` = CLI 의 자동 검토 · `fullAccess` = CLI 자신의 전체 접근 프리셋(사람이 칩에서 고를 때만).
const CODEX_MODES: [&str; 4] = ["auto", "autoReview", "fullAccess", "readOnly"];
/// agy 모드 — Claude 와 같은 낱말(어댑터가 agy 낱말로 옮긴다). 계획도 권한 모드 칩의 값이다.
const AGY_MODES: [&str; 4] = ["default", "acceptEdits", "auto", "plan"];
/// Codex 협업 모드 — 권한 모드와 따로 간다.
const CODEX_COLLAB: [&str; 2] = ["default", "plan"];
/// 판 43 까지의 Codex 계획 낱말 — 열기에서만 읽고([`open_modes`]) 고를 수는 없다.
const LEGACY_CODEX_PLAN: &str = "plan";

/// 마지막으로 CLI 가 알린 모드 · 고를 수 있는 값(권한 · 협업 같은 꼴).
#[derive(Clone)]
struct CliModeSeen {
    mode: String,
    choices: Vec<String>,
}

/// **고를 수 있는 값만** — Claude bypass · 묻지 않기 · `custom` · CLI 정책 글자는 여기를 지나지 못한다. 순수.
/// 띄우기 전의 Claude `auto` 는 다음 띄우기의 인자로만 실린다 — 미지원 모델이면 CLI 가 `default` 로 뜨고 `shape` 가 그 알림을 따라간다.
fn offered(cli: Cli, seen: Option<&CliModeSeen>, mode: &str) -> bool {
    let told = |m: &str| seen.is_some_and(|s| s.choices.iter().any(|c| c == m));
    match cli {
        Cli::Claude => CLAUDE_MODES.contains(&mode) || (mode == "auto" && (seen.is_none() || told("auto"))),
        Cli::Codex => CODEX_MODES.contains(&mode) && (seen.is_none() || told(mode)),
        Cli::Agy => AGY_MODES.contains(&mode) && (seen.is_none() || told(mode)),
    }
}

/// Codex 협업 모드 — `default`(계획에서 나오기)는 늘 · `plan` 은 CLI 가 알린 choices 가 있으면 그 안에 있을 때만. 순수.
fn collab_offered(seen: Option<&CliModeSeen>, mode: &str) -> bool {
    CODEX_COLLAB.contains(&mode) && (mode == "default" || seen.is_none_or(|s| s.choices.iter().any(|c| c == mode)))
}

/// 열기 · 명세에서 받는 값 — Claude `auto` 도 받는다(미지원 모델이면 CLI 가 오류 없이 `default` 로 뜨고 `shape` 가 그 알림을 따라간다).
fn open_mode_ok(cli: Cli, mode: &str) -> bool {
    match cli {
        Cli::Claude => CLAUDE_MODES.contains(&mode) || mode == "auto",
        Cli::Codex => CODEX_MODES.contains(&mode),
        Cli::Agy => AGY_MODES.contains(&mode),
    }
}

/// 순수 — 열기 몸의 `(permMode, collabMode)` 를 표에 적을 값으로. 틀린 값은 버린다(복원을 막지 않는다) · `None` 은 "서버 값 그대로".
/// Codex 의 옛 `permMode: "plan"`(판 43 까지 — 읽기 전용 샌드박스의 계획)은 권한 `readOnly` + 협업 `plan` 이다 — 몸에 따로 실린 `collabMode` 가
/// 있으면 협업은 그것이 이긴다. 옛 명세가 없는 칸(`None`)은 그대로 `None` — 사용자 CLI 설정을 이어받는다. Claude 는 협업 모드가 없다.
fn open_modes(cli: Cli, perm: Option<String>, collab: Option<String>) -> (Option<String>, Option<String>) {
    match cli {
        Cli::Claude | Cli::Agy => (perm.filter(|m| open_mode_ok(cli, m)), None),
        Cli::Codex => {
            let collab = collab.filter(|c| CODEX_COLLAB.contains(&c.as_str()));
            if perm.as_deref() == Some(LEGACY_CODEX_PLAN) {
                return (Some("readOnly".into()), collab.or_else(|| Some(LEGACY_CODEX_PLAN.into())));
            }
            (perm.filter(|m| open_mode_ok(cli, m)), collab)
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn fail(reason: &str, message: impl Into<String>) -> WireError {
    WireError::new(CHAT_TILE, with_reason(reason, message.into()))
}

pub(crate) fn is_op(op: &str) -> bool {
    matches!(
        op,
        "chat_tile_open"
            | "chat_tile_send"
            | "chat_tile_interrupt"
            | "chat_tile_set_model"
            | "chat_tile_set_effort"
            | "chat_tile_set_perm_mode"
            | "chat_tile_set_collab_mode"
            | "chat_tile_decide"
            | "chat_tile_compact"
            | "chat_tile_rewind"
            | "chat_tile_review"
            | "chat_tile_goal"
            | "chat_tile_set_tier"
            | "chat_tile_set_compact_at"
            | "chat_tile_mcp_status"
            | "chat_tile_cli_settings"
            | "chat_tile_stop_task"
            | "chat_tile_task_output"
            | "chat_tile_cancel_held"
            | "chat_tile_last"
            | "chat_tile_seen"
            | "chat_tile_close"
            | "chat_tile_subscribe"
            | "chat_tile_unsubscribe"
            | "chat_tile_attach"
            | "chat_tile_list"
            | "chat_tile_transcript_remote"
            | "chat_tile_connect"
    )
}

fn cli_name(cli: Cli) -> &'static str {
    match cli {
        Cli::Claude => "claude",
        Cli::Codex => "codex",
        Cli::Agy => "agy",
    }
}

// ---------------------------------------------------------------------------
// 표
// ---------------------------------------------------------------------------

/// 같은 `subGen` 만 지운다.
struct Sub {
    conn: u64,
    window: String,
    gen: u64,
}

/// `Debug` 를 파생하지 않는다(본문).
struct Sent {
    client_id: String,
    text: String,
    /// 첨부의 파일 이름만.
    files: Vec<String>,
}

pub(super) struct State {
    pub(super) cli: Cli,
    pub(super) model: String,
    pub(super) effort: Option<String>,
    /// `/` 로 적은 이 PC 의 절대 경로 — fresh 는 서버가 다시 본 타일 폴더, resume 은 대화 색인의 기록된 cwd.
    pub(super) cwd: String,
    /// 턴이 한 번 선 것만 — 다음 띄우기가 resume 한다.
    pub(super) conversation: Option<String>,
    /// `conversation` 이 서기 전의 첫 띄우기만 쓴다.
    pub(super) fork_from: Option<String>,
    /// [여기서 분기] — 원본의 이 턴(사람 줄 기준점)까지만 이어받는다. `fork_from` 과 함께 서고 함께 지운다.
    /// 자를 자리는 띄울 때 기록에서 다시 고른다 — 그 사이 원본에 턴이 늘어도 같은 자리에서 자른다.
    pub(super) fork_at: Option<String>,
    conv_seen: Option<String>,
    /// 대화 장부에 이 채팅 id 로 link 한 대화 — 표에서 빠질 때 release 와 짝을 맞춘다.
    linked: Option<String>,
    /// 책임 창 — 이 라벨의 보조 창이 부서지면 닫는다. 원격 창이 연 항목은 `None`. 화면에 싣지 않는다.
    home: Option<String>,
    subs: Vec<Sub>,
    /// 구독이 0 이 된 순간부터.
    detached: Option<Instant>,
    sent: VecDeque<Sent>,
    /// 턴 중에 받은 사람 글(보낸 순서 — [`queue`]). 읽히거나 빠지면 뺀다 · 프로세스가 끝나면 비운다.
    queue: Vec<queue::Waiting>,
    /// 넘긴 글이 막 튕겼다 — 그 사건을 낸 뒤 쥔 글을 넘긴다.
    bounced: bool,
    pub(super) mcp: Vec<String>,
    /// 사람이 그 타일에서 고른(Claude 는 고른 뒤 CLI 가 옮긴 것도) 모드 — 다시 띄울 때 싣는다. None = 사용자 CLI 설정 그대로.
    pub(super) perm_mode: Option<String>,
    /// 띄운 뒤에도 지우지 않는다(다음 CLI 가 곧 다시 알린다).
    cli_mode: Option<CliModeSeen>,
    /// Codex 만 — 사람이 그 타일에서 고른 협업 모드(`default` | `plan`). 다시 띄울 때 싣는다. None = CLI 기본 그대로. CLI 가 알린 값으로 채우지 않는다.
    pub(super) collab_mode: Option<String>,
    /// Codex 만 — 마지막으로 CLI 가 알린 협업 모드 · 고를 수 있는 값. 띄운 뒤에도 지우지 않는다.
    cli_collab: Option<CliModeSeen>,
    /// 마지막 `Ev::Commands` · `Ev::ContextUsage` · `Ev::Compaction{Done}` — 띄운 뒤에도 지우지 않는다.
    commands: Option<CommandsSeen>,
    context: Option<ContextSeen>,
    speed: Option<TurnSpeedView>,
    last_usage: Option<TurnUsage>,
    last_compaction: Option<CompactSeen>,
    /// 마지막 `Ev::RewindCaps` — 띄운 뒤에도 지우지 않는다.
    rewind_caps: Option<RewindCaps>,
    /// 보낸 되감기 요청의 답을 기다린다 — 하나뿐.
    rewinding: Option<Rewinding>,
    /// 기록에 표지가 적히기를 기다리는 Claude 대화 되감기 `done` — 그동안 `rewindGen` 도 그대로다.
    held: Option<Held>,
    /// 마지막으로 `can:true` 로 끝난 미리 보기 — 세대가 바뀌면 지운다.
    rewind_ok: Option<Previewed>,
    /// 대화 되감기가 끝날 때마다 +1 — 다른 창이 기록을 처음부터 다시 읽는다.
    rewind_gen: u64,
    /// 마지막 `Ev::McpStatus` · `Ev::Goal` · `Ev::ServiceTiers` — 띄운 뒤에도 지우지 않는다(다음 CLI 가 곧 다시 알린다). MCP 줄은 띄우면 `stale`.
    mcp_status: Option<McpSeen>,
    /// 사람이 연 읽기의 답을 기다린다 — 답이 오거나 [`MCP_WAIT`] 가 지나면 다음 읽기를 받는다.
    mcp_asked: Option<Instant>,
    /// 모델 메뉴의 설정 읽기가 답을 기다린다 — `cliDefault` 가 오거나 [`SETTINGS_WAIT`] 가 지나면 다음 읽기를 받는다(모르는 답은 사건이 없다).
    settings_asked: Option<Instant>,
    goal: Option<GoalView>,
    /// 사람이 `set` 으로 정한 목표 글 — 다시 띄운 CLI 가 알린 같은 목표를 밖의 것으로 보이지 않게(CLI 는 출처를 알리지 않는다).
    goal_ours: Option<String>,
    /// 사람이 고른 Codex 속도 등급 — 다시 띄울 때 어댑터에 싣는다(턴 몸에만).
    pub(super) tier: Option<String>,
    tiers: Option<TiersSeen>,
    /// CLI 가 마지막 `Ready` 에 알린 모델 — 사람이 고른 것이 없을 때 속도 등급 표의 열쇠다(다시 붙은 창이 칩을 잃지 않게).
    cli_model: Option<String>,
    /// 모델을 고르지 않고 뜬 CLI 가 알린 `(모델, 강도)` — 칩에 흐리게 보일 지금 값. 사람이 모델을 고르거나 프로세스가 끝나면 지운다(그 뒤의 기본은 모른다).
    cli_default: Option<(String, Option<String>)>,
    /// 이 대화가 처음 쓰던 `(모델, 강도)` — Default 가 이름으로 되돌릴 값. 새 대화로 뜬 세대의 `CliDefault` 에서만 배우고([`State::first_learn`])
    /// 고르기 · 프로세스 끝에도 지우지 않는다. 메모리뿐 — 명세 · 파일에 없다(타일을 다시 열면 모른다).
    pub(super) first: Option<(String, Option<String>)>,
    /// 지금 세대가 이어 갈 대화 없이 떴다 — 이어 간 대화의 `CliDefault` 는 그 대화의 마지막 모델이라 배우지 않는다.
    first_learn: bool,
    /// agy 만 — 이 세대가 대화 폴더를 장부([`convs`])에 적었다.
    agy_noted: bool,
    /// 이 프로세스가 알린 작업(최근 [`TASKS_KEEP`] 개 · 끝난 것은 합계까지) · 지금 백그라운드 목록 — 띄우면 비운다. 끝나면 목록과 도는 작업을 비운다.
    tasks: Vec<TaskView>,
    background: Vec<BgTask>,
    /// 막 끝난 턴의 마지막 모델 글 — `shape` 가 꼬리가 비기 전에 떼어 두고 `on_event` 가 다리에 넘긴다. 스냅숏 · 로그에 없다.
    turn_text: Option<String>,
    // 로컬 타일의 한 턴만 보존한다. 기록 파일 · 다리에 보내는 전문과 따로 둔다.
    last_turn_text: Option<String>,
    last_turn_failed: bool,
    turn_clock: TurnClock,
    /// 원격 호스트에서 도는 항목(`chat_tile_open{host}` · 판 57) — 대상 · 공유 전송로 핀 · 끊김(판 58). `None` = 이 PC.
    remote: Option<remote::Side>,
    /// 마지막 프로세스 끝의 까닭 — 띄우자마자 끝난 보내기가 까닭 낱말로 거절한다(원격 CLI 없음).
    last_exit: Option<&'static str>,
    /// `/album` 전환 예약([`album`]) — 프로듀서가 서는 동안 새 턴을 받지 않는다(`[tile-moving]`).
    album_moving: bool,
    /// 지금 프로세스에 실은 자동 압축 기준(CLI 단위 — Claude %, Codex 토큰 수). 띄울 때 [`spawn`] 이 정하고 [`retune_compact`] 만 고친다.
    /// 다시 붙은 원격 실행은 모른다(`None`).
    pub(super) compact_applied: Option<u64>,
    core: Core,
}

/// 폰 알림 길의 턴 완료 · 실패에 싣는 걸린 시간(1분 기준) — 프런트 `chat-tile-notify.ts` 의 `startedAt` · `deferredAt` 과 같은 셈이다.
/// 백그라운드 에이전트로 미룬 턴은 처음 미룬 턴의 시작부터 잰다. 사람 글이 연 턴은 미룬 작업의 끝이 아니다.
#[derive(Default)]
pub(super) struct TurnClock {
    started: Option<u64>,
    deferred: Option<u64>,
}

impl TurnClock {
    /// `done` = 이 사건이 턴 완료 · 실패 알림을 낸다 — 그 알림의 걸린 시간(ms). 시작을 못 봤으면 `None`.
    pub(super) fn step(&mut self, ev: &Ev, note: Option<&ChatNote>, done: bool, now: u64) -> Option<u64> {
        match ev {
            Ev::TurnStarted { .. } => self.started = Some(now),
            Ev::UserAccepted { .. } => self.deferred = None,
            _ => {}
        }
        if let (false, Some(ChatNote::Ended { outcome: crate::side_chat::event::Outcome::Ok, bg_agents, .. })) = (done, note) {
            if *bg_agents > 0 && self.deferred.is_none() {
                self.deferred = self.started;
            }
        }
        let ms = if done { self.deferred.take().or(self.started).map(|at| now.saturating_sub(at)) } else { None };
        if matches!(ev, Ev::Exited { .. }) {
            *self = TurnClock::default();
        }
        ms
    }
}

/// 스냅숏에 싣는 작업 수 — 넘으면 끝난 것부터 뺀다.
const TASKS_KEEP: usize = 64;

/// 처음 본 시각 — 같은 id 를 이미 알면 그 값(진행 · 목록이 다시 와도 시계가 돌아가지 않게).
fn task_seen_at(st: &State, id: &str) -> Option<u64> {
    st.tasks
        .iter()
        .find(|t| t.id == id)
        .and_then(|t| t.started_at)
        .or_else(|| st.background.iter().find(|t| t.id == id).and_then(|t| t.started_at))
}

/// 백그라운드 에이전트가 살아 있다(AI CLI 를 부른 셸 포함 · `BgTask::works`) — 떼어 둔 항목의 TTL 이 도는 턴과 같이 본다. 셸만 남은 것은 아니다.
fn bg_agents(st: &State) -> bool {
    st.background.iter().any(BgTask::works)
}

fn note_task(st: &mut State, task: &TaskView) {
    match st.tasks.iter_mut().find(|t| t.id == task.id) {
        Some(t) => *t = task.clone(),
        None => st.tasks.push(task.clone()),
    }
    while st.tasks.len() > TASKS_KEEP {
        let at = st.tasks.iter().position(|t| t.status != "running").unwrap_or(0);
        st.tasks.remove(at);
    }
}

/// 이 아래 `*Seen` · `*_view` · `*_wire` 는 사이드 채팅 표(`server::side_chat`)도 쓴다 — 프런트가 같은 부품으로 읽으니 꼴을 함께 바꾼다.
#[derive(Clone)]
pub(super) struct McpSeen {
    pub(super) servers: Vec<McpRow>,
    pub(super) source: &'static str,
    pub(super) stale: bool,
}

impl McpSeen {
    pub(super) fn view(&self, picked: &[String]) -> Value {
        json!({ "source": self.source, "stale": self.stale, "servers": mcp_rows_view(&self.servers, crate::instance::mcp_name(crate::instance::DEV), picked) })
    }
}

#[derive(Clone)]
pub(super) struct TiersSeen {
    pub(super) by_model: BTreeMap<String, Vec<Tier>>,
    pub(super) thread: Option<String>,
}

impl TiersSeen {
    pub(super) fn view(&self) -> Value {
        json!({ "byModel": self.by_model, "thread": self.thread })
    }
}

/// 창에 내는 `mcpStatus` 사건 — 스냅숏과 같은 표 둘(`aynx` · `picked`)을 얹는다(어댑터는 그것들을 모른다).
pub(super) fn mcp_status_wire(servers: &[McpRow], source: &str, picked: &[String]) -> Value {
    json!({ "t": "mcpStatus", "source": source, "servers": mcp_rows_view(servers, crate::instance::mcp_name(crate::instance::DEV), picked) })
}

/// 창에 내는 `cliDefault` 사건 — `known` = 이 대화의 처음 모델을 알아 Default 로 되돌릴 수 있다.
pub(super) fn cli_default_wire(model: &str, effort: Option<&str>, known: bool) -> Value {
    json!({ "t": "cliDefault", "model": model, "effort": effort, "defaultKnown": known })
}

pub(super) fn cli_default_view(d: &(String, Option<String>)) -> Value {
    json!({ "model": d.0, "effort": d.1 })
}

/// 실측 한 번에 약 7.5초 — 쪽을 나눠 읽는 시한.
const MCP_WAIT: Duration = Duration::from_secs(15);
/// 설정 읽기 — 답이 오지 않을 때 다음 읽기를 받는 시한(MCP 상태와 같다).
const SETTINGS_WAIT: Duration = Duration::from_secs(15);

/// 순수 — 스냅숏의 MCP 줄. 어댑터의 허용 목록 칸에 표 둘만 얹는다.
fn mcp_rows_view(rows: &[McpRow], aynx: &str, picked: &[String]) -> Vec<Value> {
    rows.iter()
        .map(|r| {
            json!({ "name": r.name, "state": r.state, "auth": r.auth, "tools": r.tools, "scope": r.scope,
                "aynx": r.name == aynx, "picked": picked.contains(&r.name) })
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct RewindCaps {
    files: bool,
    conversation: bool,
}

#[derive(PartialEq, Eq)]
struct Previewed {
    anchor: String,
    scope: &'static str,
    proc: ProcId,
}

struct Rewinding {
    at: Instant,
    /// Claude 대화 되감기 실행 — 표지를 기다릴 기록과 보내기 전 길이.
    watch: Option<Mark>,
    /// 기준점이 압축 경계 앞이다 — CLI 의 기준점 거절을 `before_compact` 로 읽는다.
    before_compact: bool,
}

/// 표지를 기다릴 기록 — 이 PC 의 파일 · 원격 채팅 타일이면 그 호스트의 파일(이 타일의 길로 읽기만).
enum Mark {
    Local(PathBuf, u64),
    Remote(Arc<dyn chat_proc::remote::RemoteIo>, String, u64),
}

impl Mark {
    /// 블로킹 — 잠금 밖에서.
    fn seen(&self) -> bool {
        match self {
            Mark::Local(path, from) => crate::agent_transcript::claude_marked_since(path, *from),
            Mark::Remote(io, path, from) => record::marked_since(&**io, path, *from),
        }
    }

    /// (상한, 간격) — 원격은 살필 때마다 왕복이 든다.
    fn pace(&self) -> (Duration, Duration) {
        match self {
            Mark::Local(..) => (MARK_WAIT, MARK_POLL),
            Mark::Remote(..) => (REMOTE_MARK_WAIT, REMOTE_MARK_POLL),
        }
    }
}

/// 받은 그대로의 사건과 그 번호 — 놓을 때 같은 번호로 낸다(창들이 빈틈으로 보지 않게).
struct Held {
    proc: ProcId,
    seq: u64,
    ev: Ev,
    hold: u64,
}

/// 답이 이만큼 없으면 다음 되감기 op 가 기다림을 버린다(서버는 스스로 사건을 짓지 않는다).
const REWIND_WAIT: Duration = Duration::from_secs(30);
/// CLI 는 대화 되감기 답을 낸 뒤에 기록에 표지를 쓴다 — 그때까지 `done` 을 잡아 두는 상한 · 살피는 간격.
const MARK_WAIT: Duration = Duration::from_secs(2);
const MARK_POLL: Duration = Duration::from_millis(25);
const REMOTE_MARK_WAIT: Duration = Duration::from_secs(5);
const REMOTE_MARK_POLL: Duration = Duration::from_millis(150);
static NEXT_HOLD: AtomicU64 = AtomicU64::new(1);

/// 순수 — 캡을 아직 모르면(띄운 적 없음) CLI 의 정적 범위: Claude = 셋 · Codex = 대화 · agy = 없음.
fn scope_ok(cli: Cli, caps: Option<&RewindCaps>, scope: &str) -> bool {
    let (files, conversation) = match (cli, caps) {
        (_, Some(c)) => (c.files, c.conversation),
        (Cli::Claude, None) => (true, true),
        (Cli::Codex, None) => (false, true),
        (Cli::Agy, None) => (false, false),
    };
    match scope {
        "files" => cli == Cli::Claude && files,
        "conversation" => conversation,
        "both" => cli == Cli::Claude && files && conversation,
        _ => false,
    }
}

#[derive(Clone)]
struct CommandsSeen {
    commands: Vec<SlashCommand>,
    terminal: Vec<String>,
}

#[derive(Clone)]
pub(super) struct ContextSeen {
    pub(super) used: u64,
    pub(super) window: Option<u64>,
    pub(super) source: &'static str,
}

impl ContextSeen {
    pub(super) fn view(&self) -> Value {
        json!({ "used": self.used, "window": self.window, "source": self.source })
    }
}

#[derive(Clone)]
pub(super) struct CompactSeen {
    pub(super) trigger: Option<String>,
    pub(super) pre_tokens: Option<u64>,
    pub(super) post_tokens: Option<u64>,
}

impl CompactSeen {
    pub(super) fn view(&self) -> Value {
        json!({ "trigger": self.trigger, "preTokens": self.pre_tokens, "postTokens": self.post_tokens })
    }
}

pub(super) struct ChatTile {
    id: String,
    st: Mutex<State>,
    cv: Condvar,
}

#[derive(Default)]
struct Table {
    chats: HashMap<String, Arc<ChatTile>>,
    /// 끊긴 뒤에 끝난 구독은 덧붙이지 않는다.
    conns: HashSet<u64>,
    next_sub: u64,
}

static TABLE: LazyLock<Mutex<Table>> = LazyLock::new(Default::default);
/// 두 채팅 표의 resume 은 서로의 열림 확인부터 제 표 등록까지 한 번에 한다.
pub(super) static RESUME_LOCK: Mutex<()> = Mutex::new(());

/// `bad-chat` → `wrong-chat-kind` 순서.
fn id_check(id: &str) -> Result<(), WireError> {
    if !store::id_ok(id) {
        return Err(fail("bad-chat", "invalid chat tile id"));
    }
    if !(id.starts_with(ID_PREFIX) && id.len() > ID_PREFIX.len()) {
        return Err(fail("wrong-chat-kind", "a chat tile id starts with ct-"));
    }
    Ok(())
}

fn find(id: &str) -> Result<Arc<ChatTile>, WireError> {
    id_check(id)?;
    lock(&TABLE)
        .chats
        .get(id)
        .cloned()
        .ok_or_else(|| fail(SESSION_GONE, "this chat tile is not open on the session server"))
}

/// 사람 op 의 문 — 세대가 같고, 원격 길이 끊긴 채 떼어 둔 실행이 아닐 때만(보내기 · 결정 · 제어 모두 `[remote-disconnected]`) ·
/// 남은 원격 실행에 다시 붙으며 다시 읽는 중 · 읽기만 폴백이 아닐 때만(`[remote-observing]`).
fn check_epoch(st: &State, epoch: u64) -> Result<(), WireError> {
    if st.core.id().get() != epoch {
        return Err(fail(STALE_CHAT, format!("stale chat tile process (now {})", st.core.id())));
    }
    if st.remote.as_ref().is_some_and(remote::Side::detached) {
        return Err(remote::lost());
    }
    if st.remote.as_ref().is_some_and(remote::Side::observing) {
        return Err(remote::observing());
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 코어의 주인 — 사건 · 장부 · 끝 정리
// ---------------------------------------------------------------------------

fn emit(chat: &ChatTile, st: &State, proc: ProcId, seq: u64, ev: &Ev) {
    let subs: Vec<Value> = st.subs.iter().map(|s| json!({ "conn": s.conn, "window": s.window, "subGen": s.gen })).collect();
    let body = json!({ "chat": chat.id, "epoch": proc, "seq": seq, "ev": ev_wire(st, ev), "subs": subs });
    hub::emit(EVENT, body);
}

/// 창에 내는 사건 — MCP 줄에는 스냅숏과 같은 표 둘을, CLI 기본에는 처음 모델을 아는지를 얹는다(어댑터는 그것들을 모른다).
fn ev_wire(st: &State, ev: &Ev) -> Value {
    match ev {
        Ev::McpStatus { servers, source } => mcp_status_wire(servers, source, &st.mcp),
        Ev::CliDefault { model, effort } => cli_default_wire(model, effort.as_deref(), st.first.is_some()),
        _ => json!(ev),
    }
}

/// 장부의 link 를 지금 이어 갈 대화에 맞춘다 — 대화가 바뀌면 옛 것을 놓는다.
fn relink(chat: &ChatTile, st: &mut State) {
    if st.linked == st.conversation {
        return;
    }
    let agent = cli_name(st.cli);
    if let Some(old) = st.linked.take() {
        crate::agent_state::release_stream(agent, &old, &chat.id);
    }
    if let Some(c) = st.conversation.as_deref() {
        crate::agent_state::link_stream(agent, c, &chat.id);
        st.linked = Some(c.to_string());
    }
}

/// 항목이 표에서 빠질 때만 — 프로세스 끝이 아니라 항목 끝이 열림의 끝이다(잎이 남으면 다음 보내기가 같은 대화를 잇는다).
fn unlink(chat: &ChatTile, st: &mut State) {
    if let Some(c) = st.linked.take() {
        crate::agent_state::release_stream(cli_name(st.cli), &c, &chat.id);
    }
}

/// 그 대화를 쥔 항목이 있나(`conversation` 또는 `conv_seen` · 프로세스 유무 무관). 블로킹 — 부르는 쪽은 잠금을 쥐지 않는다.
pub(crate) fn holds_conversation(cli: Cli, conv: &str) -> bool {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    chats.iter().any(|c| {
        let st = lock(&c.st);
        st.cli == cli && [&st.conversation, &st.conv_seen].into_iter().flatten().any(|x| x.eq_ignore_ascii_case(conv))
    })
}

impl chat_proc::Host for ChatTile {
    type St = State;

    fn state(&self) -> MutexGuard<'_, State> {
        lock(&self.st)
    }

    fn core(st: &mut State) -> &mut Core {
        &mut st.core
    }

    /// 다른 창(원격)이 사람 말풍선을 그리게 보낸 글을 얹는다. Claude 가 옮긴 모드(계획 승인 · 제안 수락)는 사람이 고른 적이 있을 때만 따라간다 —
    /// 사용자 설정을 명세에 굳히지 않는다. **Codex 는 따라가지 않는다** — 알린 값(사용자 config 의 전체 접근 포함)이 사람이 고른 값이 되지 않게.
    fn shape(&self, st: &mut State, ev: &mut Ev) {
        // CLI 에 없는 넘긴 글 — 쥔 글로 되돌린 `userQueued{held}` 로 낸다(창에 튕김 꼴은 나가지 않는다)
        if let Ev::UserBounced { client_id } = ev {
            let id = std::mem::take(client_id);
            *ev = match queue::bounce(st, &id) {
                Some(e) => {
                    st.bounced = true;
                    e
                }
                None => Ev::Notice { code: "steer-bounced", detail: None },
            };
        }
        if let Ev::CliMode { mode, choices, chosen } = ev {
            let seen = CliModeSeen { mode: mode.clone(), choices: choices.clone() };
            if st.cli == Cli::Claude && st.perm_mode.is_some() && offered(st.cli, Some(&seen), mode) {
                st.perm_mode = Some(mode.clone());
            }
            *chosen = st.perm_mode.clone();
        }
        if let Ev::CliCollab { chosen, .. } = ev {
            *chosen = st.collab_mode.clone();
        }
        // resume 한 CLI 는 압축 전 기준점을 "못 찾음" 으로 거절한다 — 다시 해도 안 되는 까닭으로 바꿔 알린다
        if let Ev::Rewind { phase: RewindPhase::Failed, scope, error: Some(e), .. } = ev {
            let before_compact = st.rewinding.as_ref().is_some_and(|r| r.before_compact);
            if let Some(w) = failure_word(before_compact, scope, e) {
                *e = w.to_string();
            }
        }
        // 다시 띄운 CLI 는 사람이 정한 목표도 출처 없이 알린다 — 서버가 기억한 글이면 Aynx 의 목표다
        if let Ev::Goal { goal: Some(g) } = ev {
            if st.goal_ours.as_deref() == Some(g.objective.trim()) {
                g.auto = false;
            }
        }
        // 작업 시각은 서버 시계 하나 — 창마다 세는 걸린 시간이 같은 기준을 쓴다
        if let Ev::Task { task } = ev {
            task.started_at = task_seen_at(st, &task.id).or_else(|| Some(crate::agent_sessions::edit::now_ms().max(0) as u64));
        }
        if let Ev::BackgroundTasks { tasks } = ev {
            for t in tasks.iter_mut() {
                t.started_at = task_seen_at(st, &t.id).or_else(|| Some(crate::agent_sessions::edit::now_ms().max(0) as u64));
            }
        }
        if let Ev::UserAccepted { client_id, text, files } = ev {
            let at = match client_id.as_deref() {
                Some(id) => st.sent.iter().position(|s| s.client_id == id),
                None => (!st.sent.is_empty()).then_some(0),
            };
            if let Some(s) = at.and_then(|i| st.sent.drain(..=i).next_back()) {
                *text = Some(crate::side_chat::event::Said(s.text));
                *files = s.files;
            }
        }
        // 기록 전 — `TurnEnded` 를 기록하면 꼬리가 빈다
        if let Ev::TurnEnded { .. } = ev {
            st.turn_text = last_model_text(st.core.live_turn());
            if st.remote.is_none() {
                st.last_turn_text = st.turn_text.as_deref().map(|s| s[..s.floor_char_boundary(16 * 1024)].to_owned());
                st.last_turn_failed = matches!(ev, Ev::TurnEnded { outcome: crate::side_chat::event::Outcome::Error, .. });
            }
        }
    }

    fn on_event(&self, st: &mut State, proc: ProcId, seq: u64, ev: &Ev) {
        // 잡아 둔 `done` 은 뒤 사건보다 먼저 — 번호 순서 그대로(프로세스 끝도 여기서 푼다)
        if st.held.is_some() {
            release_held(self, st);
        }
        // 목록을 갈아 끼우기 전 — 백그라운드 목록의 "앞" 이 재료다
        let note = bridge_note(st, ev);
        match ev {
            Ev::Ready { conversation_id, model, .. } => {
                if conversation_id.is_some() {
                    st.conv_seen = conversation_id.clone();
                }
                if model.is_some() {
                    st.cli_model = model.clone();
                }
                remote::ready(st);
                self.cv.notify_all();
            }
            // 첫 턴 전의 새 대화는 CLI 에 아직 없다 — 턴이 선 뒤에만 이어 갈 대화 · 장부에 적는다.
            Ev::TurnStarted { .. } => {
                // 속도는 지우지 않는다 — 새 턴의 첫 속도 사건까지 지난 값을 둬 다시 붙는 창에서도 속도 칸이 빠지지 않게 한다
                st.speed.iter_mut().for_each(TurnSpeedView::finish);
                if st.conv_seen.is_some() {
                    st.conversation = st.conv_seen.clone();
                    st.fork_from = None;
                    st.fork_at = None;
                }
                relink(self, st);
                remote::note_conv(st);
                // agy 메타 캐시에는 새 대화가 없다 — 잇기의 폴더는 서버가 쥔 `st.cwd` 로 적는다(세대마다 한 번)
                if let (Cli::Agy, false, Some(conv)) = (st.cli, st.agy_noted, st.conversation.clone()) {
                    st.agy_noted = true;
                    convs::note_soon(conv, st.cwd.clone());
                }
            }
            Ev::Notice { code: "conversation-changed", detail: Some(id) } => {
                st.conv_seen = Some(id.clone());
                if st.core.status() == Status::Running {
                    st.conversation = Some(id.clone());
                    st.fork_from = None;
                    st.fork_at = None;
                    relink(self, st);
                    remote::note_conv(st);
                }
            }
            Ev::McpServers { names } => st.mcp = names.clone(),
            Ev::CliMode { mode, choices, .. } => st.cli_mode = Some(CliModeSeen { mode: mode.clone(), choices: choices.clone() }),
            Ev::CliCollab { mode, choices, .. } => st.cli_collab = Some(CliModeSeen { mode: mode.clone(), choices: choices.clone() }),
            Ev::Commands { commands, terminal } => st.commands = Some(CommandsSeen { commands: commands.clone(), terminal: terminal.clone() }),
            Ev::ContextUsage { used, window, source } => {
                if let (Cli::Codex, Some(w)) = (st.cli, *window) {
                    lock(&CODEX_WINDOWS).insert(st.model.clone(), w);
                }
                st.context = Some(ContextSeen { used: *used, window: *window, source });
            }
            Ev::TurnSpeed { .. } => st.speed = TurnSpeedView::from_event(ev),
            Ev::TurnEnded { usage, .. } => {
                st.last_usage = *usage;
                st.speed.iter_mut().for_each(TurnSpeedView::finish);
            }
            Ev::Compaction { phase: CompactPhase::Done, trigger, pre_tokens, post_tokens } => {
                st.last_compaction = Some(CompactSeen { trigger: trigger.clone(), pre_tokens: *pre_tokens, post_tokens: *post_tokens })
            }
            Ev::RewindCaps { files, conversation } => st.rewind_caps = Some(RewindCaps { files: *files, conversation: *conversation }),
            Ev::McpStatus { servers, source } => {
                if *source == "list" {
                    st.mcp_asked = None;
                }
                st.mcp_status = Some(McpSeen { servers: servers.clone(), source, stale: false });
            }
            Ev::Notice { code: "mcp-status-failed", .. } => st.mcp_asked = None,
            Ev::Goal { goal } => {
                if goal.is_none() {
                    st.goal_ours = None;
                }
                st.goal = goal.clone();
            }
            Ev::ServiceTiers { by_model, thread } => st.tiers = Some(TiersSeen { by_model: by_model.clone(), thread: thread.clone() }),
            // 고른 모델이 있으면(이 프로세스가 뜬 뒤 고른 것 포함) 받지 않는다
            Ev::CliDefault { model, effort } => {
                st.settings_asked = None;
                if st.model.is_empty() {
                    st.cli_default = Some((model.clone(), effort.clone()));
                    if st.first_learn {
                        learn_first(&mut st.first, model, effort.as_deref());
                    }
                }
            }
            Ev::Rewind { phase: RewindPhase::Done, scope, .. } if *scope != "files" => {
                st.last_turn_text = None;
                st.last_turn_failed = false;
                // 창들이 `rewindGen` 을 보고 곧바로 기록을 다시 읽는다 — 표지가 적힌 뒤에 낸다(CLI 에는 아무것도 보내지 않는다)
                if let Some(mark) = st.rewinding.as_mut().and_then(|r| r.watch.take()) {
                    let hold = NEXT_HOLD.fetch_add(1, Ordering::Relaxed);
                    st.rewind_ok = None;
                    st.held = Some(Held { proc, seq, ev: ev.clone(), hold });
                    watch_marker(self.id.clone(), hold, mark);
                    return;
                }
                rewind_ended(self, st, proc, ev);
            }
            Ev::Rewind { .. } => rewind_ended(self, st, proc, ev),
            Ev::Task { task } => note_task(st, task),
            Ev::BackgroundTasks { tasks } => st.background = tasks.clone(),
            Ev::UserAccepted { client_id: Some(c), .. } => st.queue.retain(|w| w.client_id != *c),
            Ev::Exited { reason, .. } => {
                st.last_exit = Some(*reason);
                remote::ended(st);
                st.speed.iter_mut().for_each(TurnSpeedView::finish);
                st.rewinding = None;
                st.rewind_ok = None;
                st.cli_default = None;
                // 작업은 그 프로세스와 함께 끝났다 — 끝난 합계만 남긴다
                st.background.clear();
                st.tasks.retain(|t| t.status != "running");
                self.cv.notify_all();
            }
            _ => {}
        }
        // 다시 붙기의 다시 읽기 — 표만 맞춘다(창 · 알림 · 다리에는 지난 일이다). 창은 따라잡은 뒤 번호 틈에서 스냅숏을 다시 받는다
        if st.remote.as_ref().is_some_and(remote::Side::replaying) {
            return;
        }
        emit(self, st, proc, seq, ev);
        let done = matches!(note.as_ref().and_then(alert_kind), Some("stop" | "failed"));
        let turn_ms = st.turn_clock.step(ev, note.as_ref(), done, crate::agent_signal::now_ms());
        let conv = st.conversation.as_deref().or(st.conv_seen.as_deref());
        if let Some(body) = note.as_ref().and_then(|n| alert_note(&self.id, st.cli, &st.cwd, conv, n, ev, turn_ms)) {
            hub::emit(NOTE_EVENT, body);
        }
        if done && st.remote.is_none() {
            let id = self.id.clone();
            let status = if note.as_ref().and_then(alert_kind) == Some("failed") { "failed" } else { "done" };
            super::side_chat_room::queue_tile_completed(id, crate::side_chat::room::LinkedTileKind::Chat, status);
        }
        // 잠금 순서는 채팅 → 다리 한 방향 — 다리는 다리 잠금 · 비교 · 태스크 넘기기만 한다
        if let Some(note) = note {
            super::messenger_bridge::on_chat_event(&self.id, note);
        }
        // 받아 둔 글 — 끝 사건 뒤에 빠짐을 · 턴 끝 · 튕김 뒤에 쥔 글 넘기기를(stdin 은 다른 스레드가 쓴다)
        let bounced = std::mem::take(&mut st.bounced);
        match ev {
            Ev::Exited { .. } => queue::drop_all(self, st),
            _ if (bounced || matches!(ev, Ev::TurnEnded { .. })) && st.queue.iter().any(|w| w.held) => queue::flush_soon(self.id.clone()),
            _ => {}
        }
        remote::watch_step(self, st);
    }

    /// **그 세대의 토큰을 먼저** 거둔다 — 끝 사건을 본 쪽에게 남은 것이 없게. 장부는 놓지 않는다([`unlink`]).
    fn on_ending(&self, _st: &mut State, proc: ProcId) {
        crate::chat_token::revoke(&self.id, proc);
    }

    fn on_link(&self, st: &mut State, proc: ProcId, attached: bool) {
        remote::on_link(self, st, proc, attached);
    }

    fn on_caught_up(&self, st: &mut State, proc: ProcId) {
        remote::caught_up(self, st, proc);
    }

    fn on_exit(&self, e: ProcExit) {
        log::line(format!(
            "chat tile {} — process {} ended ({}, code {:?}, dropped {} bad · {} unknown line(s))",
            self.id, e.proc, e.reason, e.code, e.dropped.bad, e.dropped.unknown
        ));
        wake_reaper();
    }
}

/// 순수 — 압축 경계 앞 기준점의 대화 거절이면 `before_compact`. 같은 프로세스는 그 기준점을 받으므로 미리 막지 않고 거절만 바꿔 읽는다.
fn failure_word(before_compact: bool, scope: &str, error: &str) -> Option<&'static str> {
    (before_compact && scope != "files" && matches!(error, "stale_target" | "target_not_found")).then_some("before_compact")
}

/// 순수 — 처음 값은 덮지 않는다. 같은 모델의 강도만 늦게 채운다(Claude 의 강도는 설정 읽기의 답에만 있다).
fn learn_first(first: &mut Option<(String, Option<String>)>, model: &str, effort: Option<&str>) {
    match first {
        None => *first = Some((model.to_string(), effort.map(str::to_string))),
        Some((m, e @ None)) if m == model => *e = effort.map(str::to_string),
        Some(_) => {}
    }
}

/// 순수 — 턴 꼬리의 마지막 모델 글(이어진 조각은 같은 항목끼리 잇고 `Text` 는 갈음한다 · 도구 같은 다른 사건이 끼면 새 조각). 비었으면 `None`.
pub(super) fn last_model_text(evs: &[Ev]) -> Option<String> {
    let mut pieces: Vec<(Option<&str>, String)> = Vec::new();
    let mut open = false;
    for ev in evs {
        let (item, text, replace) = match ev {
            Ev::TextDelta { item, text } => (item.as_deref(), text, false),
            Ev::Text { item, text } => (item.as_deref(), text, true),
            _ => {
                open = false;
                continue;
            }
        };
        match pieces.last_mut() {
            Some((i, acc)) if open && *i == item => {
                if replace {
                    acc.clear();
                }
                acc.push_str(text);
            }
            _ => pieces.push((item, text.clone())),
        }
        open = true;
    }
    pieces.into_iter().rev().map(|(_, t)| t).find(|t| !t.trim().is_empty())
}

fn bg_entries(st: &State, l: &[BgTask]) -> Vec<BgEntry> {
    l.iter().map(|b| BgEntry { kind: if b.works() { "agent" } else { b.kind }, status: st.tasks.iter().find(|t| t.id == b.id).map(|t| t.status) }).collect()
}

/// 메신저 다리에 미는 재료 — 다리가 보는 사건만(글 조각마다 부르지 않는다). 백그라운드 목록을 갈아 끼우기 전에 부른다.
fn bridge_note(st: &mut State, ev: &Ev) -> Option<ChatNote> {
    let cli = cli_name(st.cli);
    Some(match ev {
        Ev::UserAccepted { client_id, .. } => ChatNote::Accepted { bridge: client_id.as_deref().is_some_and(|c| c.starts_with(BRIDGE_CLIENT)) },
        Ev::TurnEnded { outcome, .. } => ChatNote::Ended {
            outcome: *outcome,
            bg_agents: st.background.iter().filter(|t| t.works()).count(),
            text: st.turn_text.take(),
            cli,
            conversation: st.conversation.clone().or_else(|| st.conv_seen.clone()),
        },
        Ev::BackgroundTasks { tasks } => ChatNote::Background {
            cli,
            running: st.core.status() == Status::Running,
            before: bg_entries(st, &st.background),
            after: bg_entries(st, tasks),
        },
        Ev::Permission { .. } => ChatNote::Permission { card: bridge_card(ev, st.core.id().get()) },
        Ev::PermissionResolved { request_id, decision, by } => ChatNote::Resolved { request_id: request_id.clone(), reason: chat_gone_reason(*decision, *by) },
        Ev::Exited { .. } => ChatNote::Exited,
        _ => return None,
    })
}

/// 순수 — 알림 종류. 판정은 다리 · 프런트 `chat-tile-notify.ts` 와 같은 표(백그라운드 에이전트가 남은 턴은 미루고 Codex 는 마지막 에이전트가 빠질 때).
fn alert_kind(note: &ChatNote) -> Option<&'static str> {
    Some(match note {
        ChatNote::Ended { outcome, bg_agents, .. } => chat_turn_notify(*outcome, *bg_agents)?.word(),
        ChatNote::Background { cli, running, before, after } => chat_bg_done(cli, *running, before, after)?.word(),
        ChatNote::Permission { .. } => "permission",
        _ => return None,
    })
}

/// 순수 — [`NOTE_EVENT`] 의 몸. `turnMs` 는 턴 완료 · 실패의 걸린 시간([`TurnClock`])이 있을 때만.
/// `conv` 는 대화 id(가리킴)뿐이다. GUI 가 메신저 알림에 대화 제목 · 발췌를 붙일 때 그 파일을 찾는다(켠 사람에게만).
fn alert_note(chat: &str, cli: Cli, cwd: &str, conv: Option<&str>, note: &ChatNote, ev: &Ev, turn_ms: Option<u64>) -> Option<Value> {
    let kind = alert_kind(note)?;
    let folder = cwd.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().filter(|f| !f.is_empty() && !f.ends_with(':'));
    let request = match ev {
        Ev::Permission { request_id, .. } => Some(request_id.as_str()),
        _ => None,
    };
    let mut body = json!({ "chat": chat, "kind": kind, "cli": cli_name(cli), "folder": folder, "conv": conv, "requestId": request });
    if let Some(ms) = turn_ms {
        body["turnMs"] = json!(ms);
    }
    Some(body)
}

/// 다리가 단추로 답할 수 있는 카드 — **도구 권한뿐**. 계획 승인 · 질문(Claude `AskUserQuestion` · `EnterPlanMode` · `ExitPlanMode` · Codex `request_user_input` · agy `ask_question`)은
/// 앱에서만 — 둘 다 `PermKind::Tool` 이라 종류만으로는 가르지 못해 도구 이름으로 가른다.
fn bridge_answerable(kind: PermKind, tool: &str) -> bool {
    match kind {
        PermKind::Command | PermKind::FileChange | PermKind::McpTool => true,
        PermKind::Tool => !crate::side_chat::claude::INTERACTIVE.contains(&tool) && tool != "request_user_input" && tool != "ask_question",
    }
}

/// 카드 하나의 다리 몫 — 도구 권한 카드만 · 도구 이름은 사람 말로 · 제목 · 내용은 한 줄 요약으로만 나간다(계획 글 · 질문 글은 싣지 않는다).
fn bridge_card(ev: &Ev, epoch: u64) -> Option<ChatCard> {
    let Ev::Permission { request_id, kind, title, detail, tool_name, .. } = ev else { return None };
    bridge_answerable(*kind, tool_name).then(|| {
        let (tool, summary) = chat_card_brief(*kind, tool_name, title, detail);
        ChatCard { request_id: request_id.clone(), epoch, tool, summary }
    })
}

/// 되감기 답(미리 보기 · 끝 · 실패)의 장부 반영.
fn rewind_ended(chat: &ChatTile, st: &mut State, proc: ProcId, ev: &Ev) {
    let Ev::Rewind { phase, anchor, scope, can, .. } = ev else { return };
    st.rewinding = None;
    st.rewind_ok = (*phase == RewindPhase::Preview && *can).then(|| Previewed { anchor: anchor.clone(), scope, proc });
    if *phase != RewindPhase::Preview {
        let word = if *phase == RewindPhase::Done { "done" } else { "failed" };
        log::line(format!("chat tile {} — rewind {scope} {word} (process {proc})", chat.id));
    }
    // 대화가 바뀌었다 — 맥락 크기 · 마지막 압축은 옛 대화의 것이다
    if *phase == RewindPhase::Done && *scope != "files" {
        st.rewind_gen += 1;
        st.context = None;
        st.last_compaction = None;
    }
}

/// 잡아 둔 `done` 을 받은 번호 그대로 낸다.
fn release_held(chat: &ChatTile, st: &mut State) {
    let Some(h) = st.held.take() else { return };
    rewind_ended(chat, st, h.proc, &h.ev);
    emit(chat, st, h.proc, h.seq, &h.ev);
}

/// 기록을 잠금 밖에서 살핀다 — 표지가 보이거나 상한([`MARK_WAIT`] · 원격 [`REMOTE_MARK_WAIT`])이 지나면 잡아 둔 `done` 을 놓는다.
/// 읽기만 한다(stdin 길 없음). 원격은 이미 빌린 길만 쓴다 — 이 스레드는 SSH 를 열지 않는다.
fn watch_marker(id: String, hold: u64, mark: Mark) {
    std::thread::spawn(move || {
        let (wait, poll) = mark.pace();
        let end = Instant::now() + wait;
        while Instant::now() < end && !mark.seen() {
            std::thread::sleep(poll);
        }
        let Some(chat) = lock(&TABLE).chats.get(&id).cloned() else { return };
        let mut st = lock(&chat.st);
        if st.held.as_ref().is_some_and(|h| h.hold == hold) {
            release_held(&chat, &mut st);
        }
    });
}

/// [`start_ready`] 에서만. 부르는 쪽이 채팅 잠금을 쥐고 있어 코어의 스레드들은 세대 · 프로세스 칸이 선 뒤에야 줄을 반영한다.
fn spawn(chat: &Arc<ChatTile>, st: &mut State) -> Result<(), WireError> {
    let proc = ProcId::next();
    // 띄우지 못하면 이 세대의 토큰을 곧바로 거둔다
    let revoke = |e: WireError| {
        crate::chat_token::revoke(&chat.id, proc);
        e
    };
    // 실행 재료(`launch`)가 이 값을 싣는다 — Codex 는 그 모델의 창을 알 때만
    st.compact_applied = compact_target(st.cli, last::compact_at(st.cli), codex_window(&st.model)).flatten();
    if st.remote.is_some() {
        // 원격 — 토큰은 원격 실행 폴더의 0600 파일 · 그 프로세스 환경에만(전문 11)
        remote::spawn(chat, st, proc).map_err(revoke)?;
        log::line(format!("chat tile {} — started {} on a remote host (process {proc})", chat.id, cli_name(st.cli)));
    } else {
        let l = launch::prepare(&chat.id, st, proc).map_err(revoke)?;
        let pid = chat_proc::start(chat, st, proc, l).map_err(|(w, m)| revoke(fail(w, m)))?;
        log::line(format!("chat tile {} — started {} (process {proc}, pid {pid})", chat.id, cli_name(st.cli)));
    }
    fresh_proc(st);
    st.first_learn = st.conversation.is_none();
    Ok(())
}

/// 새 세대가 섰다(띄우기 · 다시 붙기) — 앞 세대의 것을 걷는다.
fn fresh_proc(st: &mut State) {
    st.conv_seen = None;
    st.sent.clear();
    st.first_learn = false;
    st.agy_noted = false;
    // 다른 세대의 미리 보기는 쓰지 않는다
    st.rewinding = None;
    st.rewind_ok = None;
    // 새 프로세스는 아직 MCP 상태를 알리지 않았다
    st.mcp_asked = None;
    st.settings_asked = None;
    // 새 프로세스는 목록을 알리지 않는다(다시 띄우면 빈 목록 — 실측)
    st.tasks.clear();
    st.background.clear();
    if let Some(m) = st.mcp_status.as_mut() {
        m.stale = true;
    }
}

/// 다시 붙은 원격 실행을 끄는 데 기다리는 시한 — 중계 kill 은 TERM 뒤 5초 · KILL 뒤 2초까지 기다린다.
const RENEW_WAIT: Duration = Duration::from_secs(40);

/// 쉬는 때 — 턴 · 권한 대기 · 받아 둔 글 · 백그라운드 작업 · 되감기 · 도는 목표가 없다(끄면 잃을 것이 없다).
fn quiet(st: &State) -> bool {
    st.core.status() == Status::Ready
        && !st.core.has_pending()
        && st.queue.is_empty()
        && st.background.is_empty()
        && st.held.is_none()
        && st.rewinding.is_none()
        && !st.goal.as_ref().is_some_and(|g| g.status == "active")
}

/// 다시 붙은 원격 실행은 토큰이 거둬진 채 돈다 — **쉬는 때의 사람 보내기만** 그 실행을 끄고 끝을 기다린다(다음 [`start_ready`] 가 같은 대화를
/// 새 세대 · 새 토큰으로 띄운다 · 전문 11). 턴 중이면 그대로 둔다. [`send_text`] 에서만.
fn renew<'a>(chat: &'a Arc<ChatTile>, mut st: MutexGuard<'a, State>) -> Result<MutexGuard<'a, State>, WireError> {
    if !st.remote.as_ref().is_some_and(remote::Side::mcp_off) || !quiet(&st) {
        return Ok(st);
    }
    let old = st.core.id();
    log::line(format!("chat tile {} — restarting the remote CLI to turn Aynx MCP back on (process {old})", chat.id));
    st.core.kill(remote::RENEW);
    let (st, _) = chat.cv.wait_timeout_while(st, RENEW_WAIT, |s| s.core.has_proc() && s.core.id() == old).unwrap_or_else(|e| e.into_inner());
    if st.core.has_proc() && st.core.id() == old {
        return Err(fail("start-timeout", "the remote CLI did not stop in time"));
    }
    Ok(st)
}

/// Codex 모델(고른 값 · `""` = 기본) → CLI 가 마지막으로 알린 모델 창(토큰). 서버 수명 · 파일 없음 — 자동 압축 토큰 수의 재료다.
static CODEX_WINDOWS: LazyLock<Mutex<HashMap<String, u64>>> = LazyLock::new(Default::default);

fn codex_window(model: &str) -> Option<u64> {
    lock(&CODEX_WINDOWS).get(model).copied()
}

/// 순수 — 사람이 고른 기준(`pct`)을 CLI 단위로(Claude %, Codex 창의 그 % 토큰 수). 바깥 `None` = 아직 모른다(Codex 창을 못 봤다 — 맞추지 않는다).
fn compact_target(cli: Cli, pct: Option<u8>, window: Option<u64>) -> Option<Option<u64>> {
    match (cli, pct) {
        (Cli::Agy, _) | (_, None) => Some(None),
        (Cli::Claude, Some(p)) => Some(Some(u64::from(p))),
        (Cli::Codex, Some(p)) => window.map(|w| Some(w * u64::from(p) / 100)),
    }
}

/// 도는 CLI 를 사람이 고른 자동 압축 기준에 맞춘다 — **`encode_set_compact_at` 을 부르는 유일한 곳**. 부르는 곳은 기준 op(그 채팅만)와 [`send_text`]
/// (사람 보내기)뿐이다 — 서버는 스스로 압축하지 않고 다른 채팅에 보내지도 않는다. Claude 는 대화 중 요청(턴 중에도) · Codex 는 도는 app-server 에서
/// 바꿀 길이 없어 쉬는 때만 끄고 끝을 기다린다(다음 [`start_ready`] 가 같은 대화를 새 값으로 띄운다 · 턴 중이면 그대로 둔다). 답은 "지금 실었다".
fn retune_compact<'a>(chat: &'a Arc<ChatTile>, mut st: MutexGuard<'a, State>, pct: Option<u8>) -> Result<(MutexGuard<'a, State>, bool), WireError> {
    if !st.core.has_proc() {
        return Ok((st, false));
    }
    let Some(want) = compact_target(st.cli, pct, codex_window(&st.model)).filter(|w| *w != st.compact_applied) else {
        return Ok((st, false));
    };
    match st.cli {
        Cli::Claude => {
            let Some(a) = st.core.adapter() else { return Ok((st, false)) };
            let step = a.encode_set_compact_at(pct).map_err(|w| fail(w, "the auto-compact threshold was not changed"))?;
            st.compact_applied = want;
            chat_proc::apply(&**chat, &mut st, step);
            Ok((st, true))
        }
        Cli::Codex if quiet(&st) => {
            let old = st.core.id();
            log::line(format!("chat tile {} — restarting the CLI for a new auto-compact threshold (process {old})", chat.id));
            st.core.kill(COMPACT_RETUNE);
            let (st, _) = chat.cv.wait_timeout_while(st, RENEW_WAIT, |s| s.core.has_proc() && s.core.id() == old).unwrap_or_else(|e| e.into_inner());
            if st.core.has_proc() && st.core.id() == old {
                return Err(fail("start-timeout", "the CLI did not stop in time"));
            }
            Ok((st, false))
        }
        _ => Ok((st, false)),
    }
}

/// 자동 압축 기준을 다시 싣느라 끈 끝의 까닭 — 화면은 끝 알림을 그리지 않는다(다음 보내기가 같은 대화를 잇는다).
pub(super) const COMPACT_RETUNE: &str = "compact-retune";

/// 프로세스가 없으면 띄우고 준비를 기다린다 — **`spawn(` 을 부르는 유일한 함수**. 부르는 곳은 [`send_text`] · `op_rewind`(미리 보기) · `op_review` ·
/// `op_goal`(정하기 · 이어 하기)뿐.
fn start_ready<'a>(chat: &'a Arc<ChatTile>, mut st: MutexGuard<'a, State>) -> Result<MutexGuard<'a, State>, WireError> {
    if st.album_moving {
        return Err(moving());
    }
    if !st.core.has_proc() {
        spawn(chat, &mut st)?;
    }
    let deadline = Instant::now() + Duration::from_millis(crate::orchestration::turn::START_MS);
    while st.core.status() == Status::Starting && st.core.has_proc() {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            st.core.kill("start-timeout");
            return Err(fail("start-timeout", "the CLI did not become ready in time"));
        }
        st = chat.cv.wait_timeout(st, left).unwrap_or_else(|e| e.into_inner()).0;
    }
    Ok(st)
}

fn moving() -> WireError {
    fail("tile-moving", "this chat is turning into an album")
}

// ---------------------------------------------------------------------------
// op
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ModeBody {
    Fresh {
        #[serde(default)]
        cwd: Option<String>,
    },
    Resume {
        conv: String,
        #[serde(rename = "handoffStream")]
        handoff_stream: Option<String>,
        /// Codex 조정자 대화이고 서버 장부에 해당 Run 이 없을 때만 이 폴더를 검증해 쓴다.
        #[serde(default)]
        cwd: Option<String>,
    },
    Fork {
        from: String,
        #[serde(default)]
        cwd: Option<String>,
        /// [여기서 분기] — 그 턴의 사람 줄 기준점(Claude 는 user 줄 `uuid` · Codex 는 턴 id). 없으면 대화 끝까지.
        #[serde(default)]
        at: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenBody {
    chat: String,
    cli: String,
    model: String,
    #[serde(default)]
    effort: Option<String>,
    mode: ModeBody,
    /// GUI 가 웹뷰 라벨로 채운다(원격 창은 `null`) — 책임 창으로만 쓴다.
    #[serde(default)]
    window: Option<String>,
    /// 명세가 기억한 모드 — 틀린 값은 거절하지 않고 버린다(복원을 막지 않는다). Codex 의 옛 `plan` 은 [`open_modes`] 가 옮긴다.
    #[serde(default)]
    perm_mode: Option<String>,
    /// 명세가 기억한 Codex 협업 모드(판 44) — 틀린 값 · Claude 는 버린다.
    #[serde(default)]
    collab_mode: Option<String>,
    /// 명세가 기억한 Codex 속도 등급 — 꼴이 틀리면 `[bad-tier]` · Claude 는 버린다.
    #[serde(default)]
    tier: Option<String>,
    /// 판 57 — 원격 호스트 별칭. 있으면 그 호스트의 중계가 CLI 를 띄운다(agy 는 `[bad-cli]`).
    #[serde(default)]
    host: Option<String>,
    /// 빠른 접속 대상(`host` 는 그 표시 이름).
    #[serde(default)]
    adhoc: Option<crate::ssh::AdhocTarget>,
    /// SSH 관문의 사람 답 — 터미널 열기와 같은 칸.
    #[serde(default)]
    ssh: Option<remote::SshGate>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendBody {
    chat: String,
    epoch: u64,
    text: String,
    client_id: String,
    /// 서버가 첨부 자리 안의 그림인지 다시 본다.
    #[serde(default)]
    images: Vec<String>,
    /// 서버가 첨부 자리 안의 파일인지 다시 본다 — 옮기지 않는다.
    #[serde(default)]
    files: Vec<String>,
    /// 이름만 — 경로는 어댑터가 제 목록에서 찾는다.
    #[serde(default)]
    skills: Vec<String>,
}

/// 한 번 보내기에 싣는 스킬 수.
const SKILLS_MAX: usize = 8;
/// 압축 지침 — 바이트.
const INSTRUCTIONS_MAX: usize = 4 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompactBody {
    chat: String,
    epoch: u64,
    #[serde(default)]
    instructions: Option<String>,
}

/// 기준점 · 범위 낱말 · 미리 보기 여부뿐 — CLI 에 닿는 다른 칸은 없다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RewindBody {
    chat: String,
    epoch: u64,
    anchor: String,
    scope: String,
    dry_run: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EpochBody {
    chat: String,
    epoch: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelBody {
    chat: String,
    epoch: u64,
    model: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EffortBody {
    chat: String,
    epoch: u64,
    #[serde(default)]
    effort: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermModeBody {
    chat: String,
    epoch: u64,
    mode: String,
}

/// 제안 · 규칙 · 목적지 · 모드 칸은 없다 — 늘 허용이 실을 것은 어댑터가 대기 장부에서 고른다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DecideBody {
    chat: String,
    epoch: u64,
    request_id: String,
    decision: String,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    answers: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatBody {
    chat: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubBody {
    chat: String,
    window: String,
    #[serde(default)]
    sub_gen: Option<u64>,
}

fn body<T: for<'de> Deserialize<'de>>(v: Value) -> Result<T, WireError> {
    // serde 문구는 몸(사람 글)을 되풀이할 수 있다 — 싣지 않는다
    serde_json::from_value(v).map_err(|_| WireError::new(super::ipc::frame::code::BAD_BODY, "bad chat tile request body"))
}

/// 블로킹 — `serve` 가 블로킹 풀에서 부른다.
pub(crate) fn handle(op: &str, b: Value, conn: u64) -> Result<Value, WireError> {
    match op {
        "chat_tile_open" => op_open(body(b)?),
        "chat_tile_send" => op_send(body(b)?),
        "chat_tile_interrupt" => op_interrupt(body(b)?),
        "chat_tile_set_model" => op_set_model(body(b)?),
        "chat_tile_set_effort" => op_set_effort(body(b)?),
        "chat_tile_set_perm_mode" => op_set_perm_mode(body(b)?),
        "chat_tile_set_collab_mode" => op_set_collab_mode(body(b)?),
        "chat_tile_decide" => op_decide(body(b)?),
        "chat_tile_compact" => op_compact(body(b)?),
        "chat_tile_rewind" => op_rewind(body(b)?),
        "chat_tile_review" => op_review(body(b)?),
        "chat_tile_goal" => op_goal(body(b)?),
        "chat_tile_set_tier" => op_set_tier(body(b)?),
        "chat_tile_set_compact_at" => op_set_compact_at(body(b)?),
        "chat_tile_mcp_status" => op_mcp_status(body(b)?),
        "chat_tile_cli_settings" => op_cli_settings(body(b)?),
        "chat_tile_stop_task" => op_stop_task(body(b)?),
        "chat_tile_task_output" => task_output::op(body(b)?),
        "chat_tile_cancel_held" => queue::op_cancel_held(body(b)?),
        "chat_tile_close" => {
            let c: ChatBody = body(b)?;
            id_check(&c.chat)?;
            let Some(chat) = close(&c.chat) else { return Ok(json!(false)) };
            // 닫기 응답 뒤에 같은 대화를 TUI 로 재개할 수 있다. 감시 스레드가 CLI 종료를 확인하고 proc 을 걷을 때까지 기다린다.
            let (st, _) = chat.cv.wait_timeout_while(lock(&chat.st), Duration::from_secs(10), |s| s.core.has_proc())
                .unwrap_or_else(|e| e.into_inner());
            if st.core.has_proc() {
                return Err(fail("close-timeout", "the chat CLI has not exited yet"));
            }
            Ok(json!(true))
        }
        "chat_tile_subscribe" => op_subscribe(body(b)?, conn),
        "chat_tile_unsubscribe" => op_unsubscribe(body(b)?, conn),
        "chat_tile_attach" => {
            let c: ChatBody = body(b)?;
            let chat = find(&c.chat)?;
            let st = lock(&chat.st);
            Ok(snapshot(&chat, &st))
        }
        "chat_tile_list" => Ok(list()),
        "chat_tile_transcript_remote" => {
            let t: TranscriptBody = body(b)?;
            let chat = find(&t.chat)?;
            remote::transcript(&chat, t.before, t.limit)
        }
        // 판 58 — 사람의 [다시 연결]. 관문 답은 열기와 같은 칸 · 사람의 답이 필요하면 `ssh-open` 그대로
        "chat_tile_connect" => {
            let c: ConnectBody = body(b)?;
            let chat = find(&c.chat)?;
            remote::reconnect(&chat, c.ssh.unwrap_or_default().creds(), None)?;
            let st = lock(&chat.st);
            Ok(snapshot(&chat, &st))
        }
        "chat_tile_last" => Ok(last::table()),
        "chat_tile_seen" => Ok(op_seen(body(b)?)),
        _ => Err(WireError::new(super::ipc::frame::code::UNKNOWN_OP, format!("unknown op: {op}"))),
    }
}

#[derive(Deserialize)]
struct ConnectBody {
    chat: String,
    #[serde(default)]
    ssh: Option<remote::SshGate>,
}

/// 원격 항목의 기록 한 쪽 — 대화는 서버가 쥔 것이다(몸에 대화 id · 경로가 없다).
#[derive(Deserialize)]
struct TranscriptBody {
    chat: String,
    #[serde(default)]
    before: Option<u64>,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct SeenBody {
    chat: String,
    epoch: u64,
    seq: u64,
}

/// 완료 확인 — 표를 바꾸지 않고 방송만 한다. 판정은 사이드 채팅과 같은 함수(다른 세대 · 아직 없는 번호는 버린다) · 없는 채팅은 오류가 아니다.
fn op_seen(b: SeenBody) -> Value {
    let payload = find(&b.chat).ok().and_then(|chat| {
        let st = lock(&chat.st);
        super::side_chat::seen_payload(&chat.id, st.core.id().get(), st.core.seq(), b.epoch, b.seq)
    });
    let sent = payload.is_some();
    if let Some(p) = payload {
        hub::emit(SEEN_EVENT, p);
    }
    json!({ "sent": sent })
}

/// 책임 창 · 구독 창 · 토큰 · 임시 경로 · 보낸 글 장부(`sent`)는 싣지 않는다 — 받아 둔 글(`queued`)은 사람 글 · 첨부 이름 · 상태만.
fn snapshot(chat: &ChatTile, st: &State) -> Value {
    let mut snap = json!({
        "chat": chat.id,
        "cli": st.cli,
        "model": st.model,
        "effort": st.effort,
        "cwd": st.cwd,
        "epoch": st.core.id(),
        // 잡아 둔 `done` 은 아직 안 낸 사건이다 — 지금 붙는 창도 그것을 받게 그 앞 번호를
        "seq": st.held.as_ref().map_or(st.core.seq(), |h| h.seq - 1),
        "status": st.core.status(),
        "conversationId": st.conv_seen.as_ref().or(st.conversation.as_ref()),
        "forkFrom": st.fork_from,
        "forkAt": st.fork_at,
        "mcpServers": st.mcp,
        "liveTurn": st.core.live_turn(),
        "pending": st.core.pending(),
        "permMode": st.perm_mode,
        "cliMode": st.cli_mode.as_ref().map(|c| json!({ "mode": c.mode, "choices": c.choices })),
        "collabMode": st.collab_mode,
        "cliCollab": st.cli_collab.as_ref().map(|c| json!({ "mode": c.mode, "choices": c.choices })),
        "commands": st.commands.as_ref().map(|c| json!({ "commands": c.commands, "terminal": c.terminal })),
        "context": st.context.as_ref().map(ContextSeen::view),
        "lastCompaction": st.last_compaction.as_ref().map(CompactSeen::view),
        "rewind": st.rewind_caps.map(|c| json!({ "files": c.files, "conversation": c.conversation })),
        "rewindGen": st.rewind_gen,
        "mcpStatus": st.mcp_status.as_ref().map(|m| m.view(&st.mcp)),
        "goal": st.goal,
        "tier": st.tier,
        "tiers": st.tiers.as_ref().map(TiersSeen::view),
        "cliModel": st.cli_model,
        "cliDefault": st.cli_default.as_ref().map(cli_default_view),
        "defaultKnown": st.first.is_some(),
        "tasks": st.tasks,
        "background": st.background,
        // 판 46 — 턴 중 보내기를 받는다(옛 서버의 스냅숏에는 이 칸이 없다 · 창은 그때 턴 중 보내기를 막는다)
        "steer": true,
        "queued": queue::view(st),
        // 판 57 — 원격 항목의 호스트 별칭 · 길의 생사(`null` = 이 PC) · 판 58 — 끊김(`detached`)
        "remote": st.remote.as_ref().map(remote::Side::view),
    });
    if let Some(usage) = &st.last_usage {
        snap["lastUsage"] = json!(usage);
    }
    if let Some(speed) = &st.speed {
        snap["speed"] = json!(speed);
    }
    snap
}

fn list() -> Value {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    let mut rows: Vec<Value> = chats
        .iter()
        .map(|c| {
            let st = lock(&c.st);
            json!({
                "chat": c.id,
                "cli": st.cli,
                "model": st.model,
                "effort": st.effort,
                "epoch": st.core.id(),
                "status": st.core.status(),
                "conversationId": st.conv_seen.as_ref().or(st.conversation.as_ref()),
                "subs": st.subs.len(),
                "detached": st.detached.is_some(),
                // 판 55 — 주 창이 없을 때 GUI 가 폰 상태 수를 센다(`remote/tally.rs`)
                "pending": st.core.pending().len(),
                "bgAgents": st.background.iter().filter(|t| t.works()).count(),
                "remote": st.remote.is_some(),
            })
        })
        .collect();
    rows.sort_by(|a, b| a["chat"].as_str().cmp(&b["chat"].as_str()));
    json!(rows)
}

fn bad_cwd() -> WireError {
    fail("bad-cwd", "the tile folder is missing or not a local folder")
}

/// UNC(`\\wsl$` 포함)는 이 PC 의 폴더로 치지 않는다.
fn local_dir(p: &Path) -> bool {
    let s = p.to_string_lossy();
    p.is_absolute() && !s.starts_with(r"\\") && !s.starts_with("//") && p.is_dir()
}

fn fresh_cwd(cwd: Option<&str>) -> Result<String, WireError> {
    let p = match cwd {
        Some(s) => PathBuf::from(s),
        None => PathBuf::from(std::env::var_os("USERPROFILE").ok_or_else(bad_cwd)?),
    };
    if !local_dir(&p) {
        return Err(bad_cwd());
    }
    Ok(p.to_string_lossy().replace('\\', "/"))
}

fn conv_roots(t: &'static crate::agent_sessions::SessionTarget) -> Vec<PathBuf> {
    #[cfg(test)]
    if let Some(f) = lock(&FAKE).as_ref() {
        return f.conv_roots.iter().filter(|(a, _)| *a == t.id).map(|(_, p)| p.clone()).collect();
    }
    (t.roots)()
}

/// 대화 색인과 장부로 cwd 를 정하고, 다른 타일 · 사이드 채팅 · 다른 곳에서 열린 대화는 거절한다. 블로킹(파일) — 표 잠금 앞에서.
fn resume_cwd(cli: Cli, chat: &str, conv: &str, handoff_stream: Option<&str>, producer_cwd: Option<&str>) -> Result<String, WireError> {
    use crate::agent_sessions::{recorded_cwd_in, target, CwdMiss};
    let t = target(cli_name(cli)).map_err(|_| fail("bad-cli", "unknown chat tile CLI"))?;
    let roots = conv_roots(t);
    // agy 는 서버 장부가 먼저 — 없으면 agy 메타 캐시(새 대화가 늦게 오른다)
    let ledger = if cli == Cli::Agy { convs::cwd_of(conv) } else { None };
    let cwd = match ledger {
        Some(c) if !Path::new(&c).is_dir() => return Err(fail(FOLDER_MISSING, "the conversation's folder no longer exists")),
        Some(c) => PathBuf::from(c),
        None => {
            let (recorded, missing) = match recorded_cwd_in(t, &roots, conv) {
                Ok(cwd) => (cwd, false),
                Err(CwdMiss::NoFolder(cwd)) => (cwd, true),
                Err(CwdMiss::BadId) => return Err(fail("bad-conversation", "invalid conversation id")),
                Err(CwdMiss::NotFound) => return Err(fail("conversation-not-found", "that conversation was not found for this CLI")),
            };
            if let Some(id) = super::producer::codex_producer(cli, &recorded) {
                // 보관으로 Run 이 장부에서 빠진 때만 타일이 기억한 폴더를 아래에서 검증한다.
                super::producer::producer_repo(&id).map(PathBuf::from)
                    .or_else(|| producer_cwd.map(PathBuf::from))
                    .ok_or_else(|| fail(FOLDER_MISSING, "the conversation's folder no longer exists"))?
            } else if missing {
                return Err(fail(FOLDER_MISSING, "the conversation's folder no longer exists"));
            } else {
                PathBuf::from(recorded)
            }
        }
    };
    if !cwd.is_absolute() {
        return Err(fail(FOLDER_MISSING, "the conversation's folder no longer exists"));
    }
    if !local_dir(&cwd) {
        return Err(bad_cwd());
    }
    // 사이드 채팅은 장부에 link 하지 않는다 — 그 표를 직접 본다
    if super::side_chat::holds_conversation(cli, conv) {
        return Err(fail("conversation-in-side-chat", "this conversation is held by a side chat"));
    }
    // 산 앨범의 프로듀서 대화 — 앨범이 끝나면 그 자리 채팅 타일이 잇는다
    if super::producer::holds_conversation(cli, conv) {
        return Err(fail("conversation-in-use", "this conversation is coordinating an album that is still running"));
    }
    // 이 채팅 자신의 link 는 판정에서 뺀다 — 서버가 다시 뜬 뒤 같은 잎이 다시 세울 때
    let mut links = crate::agent_state::conversation_links();
    for r in &mut links {
        r.streams.retain(|s| s != chat);
    }
    // 그 대화를 이 터미널 하나만 쥐었으면 최근 쓰기도 자기 것이다. 채팅 항목끼리는 넘겨받지 않는다.
    let row = crate::agent_state::convo::row_of(&links, t.id, conv);
    let sole_terminal = handoff_stream.filter(|s| {
        !s.is_empty() && !s.starts_with(ID_PREFIX)
            && row.is_some_and(|r| r.streams.len() == 1 && r.streams[0] == *s)
    });
    if let Some(stream) = sole_terminal {
        use crate::agent_state::Phase;
        if crate::agent_state::get(stream).is_some_and(|s| matches!(s.state, Some(Phase::Running | Phase::Permission))) {
            return Err(fail("turn-running", "the terminal is working"));
        }
        return Ok(cwd.to_string_lossy().replace('\\', "/"));
    }
    let now = crate::agent_sessions::edit::now_ms();
    if let Some(at) = released::released_at(conv, chat, u64::try_from(now).unwrap_or(0)) {
        with_release(&mut links, t.id, conv, at);
    }
    use crate::agent_sessions::edit::{check_idle, Refusal};
    check_idle(t, &roots, conv, now, &links).map_err(|r| match r {
        Refusal::Linked(m) => fail("conversation-busy", m),
        Refusal::RecentWrite(m) => fail("conversation-recent", m),
        Refusal::NotFound(m) => fail("conversation-not-found", m),
    })?;
    Ok(cwd.to_string_lossy().replace('\\', "/"))
}

/// 포크 원본 대화를 색인에서 확인하고, `into` 가 있으면 그 폴더(다른 워크트리)에서 · 없으면 기록된 폴더에서 연다. 원본을 쓰지 않아 열림 판정을 건너뛴다.
fn fork_cwd(cli: Cli, from: &str, into: Option<&str>) -> Result<String, WireError> {
    use crate::agent_sessions::{conversation_file, recorded_cwd_in, target, CwdMiss};
    let t = target(cli_name(cli)).map_err(|_| fail("bad-cli", "unknown chat tile CLI"))?;
    let roots = conv_roots(t);
    if let Some(dir) = into {
        let p = PathBuf::from(dir);
        if !local_dir(&p) {
            return Err(bad_cwd());
        }
        if conversation_file(t, &roots, from).is_err() {
            return Err(fail("conversation-not-found", "that conversation was not found for this CLI"));
        }
        return Ok(p.to_string_lossy().replace('\\', "/"));
    }
    let cwd = match recorded_cwd_in(t, &roots, from) {
        Ok(cwd) => PathBuf::from(cwd),
        Err(CwdMiss::NoFolder(_)) => return Err(fail(FOLDER_MISSING, "the conversation's folder no longer exists")),
        Err(CwdMiss::BadId) => return Err(fail("bad-conversation", "invalid conversation id")),
        Err(CwdMiss::NotFound) => return Err(fail("conversation-not-found", "that conversation was not found for this CLI")),
    };
    if !cwd.is_absolute() {
        return Err(fail(FOLDER_MISSING, "the conversation's folder no longer exists"));
    }
    if !local_dir(&cwd) {
        return Err(bad_cwd());
    }
    Ok(cwd.to_string_lossy().replace('\\', "/"))
}

/// [여기서 분기]의 기준점 — 꼴을 보고, Claude 는 그 기록의 현재 갈래에 있는 사람 줄인지까지 본다(Codex 는 띄울 때 CLI 가 `turn not found` 로 거절한다).
/// agy 는 자를 길이 없다. 블로킹(파일).
fn fork_at_checked(cli: Cli, from: &str, at: Option<&str>) -> Result<Option<String>, WireError> {
    let Some(at) = at else { return Ok(None) };
    if cli == Cli::Agy {
        return Err(fail("unsupported", "branching from an answer is not supported for this CLI"));
    }
    if !uuid_ok(at) {
        return Err(fail("bad-anchor", "the branch point is malformed"));
    }
    let at = at.to_ascii_lowercase();
    if cli == Cli::Claude {
        claude_fork_cut(from, &at)?;
    }
    Ok(Some(at))
}

/// Claude [여기서 분기]의 `--resume-session-at` 값 — `None` 이면 끝까지. 기준점이 현재 갈래에 없으면 `[bad-anchor]`. 블로킹(파일).
pub(super) fn claude_fork_cut(conv: &str, through: &str) -> Result<Option<String>, WireError> {
    let bad = || fail("bad-anchor", "that message is not in this conversation's record");
    let t = crate::agent_sessions::target("claude").map_err(|_| bad())?;
    let path = crate::agent_sessions::conversation_file(t, &conv_roots(t), conv).map_err(|_| bad())?;
    crate::agent_transcript::claude_fork_cut(&path, through).ok_or_else(bad)
}

/// 순수 — 지난 서버가 남긴 놓인 시각을 장부 행에 얹는다(더 늦은 쪽). link 는 건드리지 않는다 — 다른 곳의 열림은 그대로 막힌다.
fn with_release(links: &mut Vec<crate::agent_state::convo::ConvoLinkRow>, agent: &str, conv: &str, at: u64) {
    match links.iter_mut().find(|r| r.agent == agent && r.id.eq_ignore_ascii_case(conv)) {
        Some(r) => r.released_at = Some(r.released_at.map_or(at, |x| x.max(at))),
        None => links.push(crate::agent_state::convo::ConvoLinkRow {
            agent: agent.to_owned(),
            id: conv.to_ascii_lowercase(),
            streams: Vec::new(),
            released_at: Some(at),
        }),
    }
}

fn tile_enabled() -> bool {
    #[cfg(test)]
    if let Some(on) = *lock(&TEST_ENABLED) {
        return on;
    }
    crate::settings::chat_tile_enabled()
}

/// 열기가 세울 대화 · 폴더 — 이미 표에 있는 같은 대화면 판정을 건너뛰고 세우지 않는다(`None`).
struct Plan {
    conversation: Option<String>,
    fork_from: Option<String>,
    fork_at: Option<String>,
    cwd: String,
}

/// 표에 세우기만 한다(띄우지 않는다). 파일 읽기(색인 · 장부)는 표 잠금 앞에서.
fn op_open(mut b: OpenBody) -> Result<Value, WireError> {
    b.effort = super::producer::blank_none(b.effort);
    b.tier = super::producer::blank_none(b.tier);
    id_check(&b.chat)?;
    let cli = match b.cli.as_str() {
        "claude" => Cli::Claude,
        "codex" => Cli::Codex,
        "agy" => Cli::Agy,
        _ => return Err(fail("bad-cli", "unknown chat tile CLI")),
    };
    // agy 갈라 오기는 `session/fork{cwd}`(1.5.30 · `sessionCapabilities.fork` 를 알릴 때만 — 없으면 어댑터가 `agy-fork-unsupported` 로 끊는다).
    // 쓰는 곳은 agy 프로듀서 대화의 앨범 뒤 채팅 — 프로듀서 대화의 cwd 는 서버 자리라 저장소(`cwd`)로 갈라 온다
    // 빈 모델 = CLI 기본
    if !model_ok(&b.model) || b.effort.as_deref().is_some_and(|e| !word_ok(e)) {
        return Err(fail("bad-model", "invalid model"));
    }
    if b.tier.as_deref().is_some_and(|t| !tier_ok(t)) {
        return Err(fail("bad-tier", "invalid speed tier"));
    }
    if cli != Cli::Codex {
        b.tier = None;
    }
    let (conv, fork_id) = match &b.mode {
        ModeBody::Resume { conv, .. } if uuid_ok(conv) => (Some(conv.to_ascii_lowercase()), None),
        ModeBody::Fork { from, .. } if uuid_ok(from) => (None, Some(from.to_ascii_lowercase())),
        ModeBody::Resume { .. } | ModeBody::Fork { .. } => return Err(fail("bad-conversation", "invalid conversation id")),
        ModeBody::Fresh { .. } => (None, None),
    };
    // 원격 — 길 빌리기 · 중계 깔기 · 폴더 확인은 표 잠금 앞에서(네트워크)
    let side = match b.host.take() {
        None => None,
        Some(alias) => {
            remote::cli_ok(cli)?;
            if !crate::remote_chat::chat_ok(&b.chat) {
                return Err(fail("bad-chat", "invalid chat tile id"));
            }
            if matches!(b.mode, ModeBody::Fork { .. }) {
                return Err(fail("unsupported", "forking a remote conversation is not supported yet"));
            }
            let target = remote::Target { alias, adhoc: b.adhoc.take() };
            Some(remote::open_link(target, b.ssh.take().unwrap_or_default().creds())?)
        }
    };
    // 남은 이 채팅의 실행 — 이 열기가 항목을 새로 세울 때만 다시 붙는다([`remote::readopt`]). 같은 대화를 다른 채팅 id 로 이어 열면 그 실행을 이어받는다
    // (같은 대화에 CLI 를 둘 띄우지 않는다)
    let left = side.as_ref().and_then(|s| {
        remote::left_run(&b.chat, &s.target, cli).or_else(|| conv.as_deref().and_then(|c| remote::take_over(&b.chat, &s.target, cli, c)))
    });
    let remote_cwd = match (&side, &b.mode, &conv) {
        (Some(s), ModeBody::Resume { .. }, Some(c)) => Some(remote::resume_dir(s, &b.chat, cli, c)?),
        (Some(s), ModeBody::Fresh { cwd }, _) => Some(remote::dir(s, cwd.as_deref().unwrap_or(""))?),
        _ => None,
    };
    let _resume = conv.as_ref().map(|_| lock(&RESUME_LOCK));
    // 둘째 바퀴는 표가 그 사이 바뀌어 건너뛴 판정이 필요할 때만 돈다.
    for full in [false, true] {
        let same: Option<Option<String>> = lock(&TABLE).chats.get(&b.chat).cloned().and_then(|c| {
            let st = lock(&c.st);
            (st.cli == cli).then(|| st.conversation.clone())
        });
        let skip = !full && conv.is_some() && same.as_ref().is_some_and(|c| *c == conv);
        let plan = match (&b.mode, &conv, &fork_id) {
            (_, Some(_), _) if skip => None,
            (ModeBody::Resume { handoff_stream, cwd, .. }, Some(c), _) => Some(Plan {
                conversation: Some(c.clone()),
                fork_from: None,
                fork_at: None,
                cwd: match &remote_cwd {
                    Some(d) => d.clone(),
                    None => resume_cwd(cli, &b.chat, c, handoff_stream.as_deref(), cwd.as_deref())?,
                },
            }),
            (ModeBody::Fork { cwd, at, .. }, _, Some(from)) => {
                let cwd = fork_cwd(cli, from, cwd.as_deref())?;
                if same.is_none() && !tile_enabled() {
                    return Err(fail("chat-tile-off", "the chat form for AI tiles is turned off in the settings"));
                }
                let fork_at = fork_at_checked(cli, from, at.as_deref())?;
                Some(Plan { conversation: None, fork_from: Some(from.clone()), fork_at, cwd })
            }
            (ModeBody::Fresh { cwd }, _, _) => {
                let cwd = match &remote_cwd {
                    Some(d) => d.clone(),
                    None => fresh_cwd(cwd.as_deref())?,
                };
                if same.is_none() && !tile_enabled() {
                    return Err(fail("chat-tile-off", "the chat form for AI tiles is turned off in the settings"));
                }
                Some(Plan { conversation: None, fork_from: None, fork_at: None, cwd })
            }
            (ModeBody::Resume { .. } | ModeBody::Fork { .. }, _, _) => unreachable!("틀린 대화 id 는 위에서 거절했다"),
        };
        let mut created = false;
        let (chat, old) = {
            let mut t = lock(&TABLE);
            let old = t.chats.get(&b.chat).cloned();
            // 다른 호스트(또는 이 PC ⇄ 원격)로 다시 세우면 옛 항목을 닫는다
            let reuse = old
                .as_ref()
                .filter(|c| {
                    let s = lock(&c.st);
                    s.cli == cli && remote::same_place(s.remote.as_ref(), side.as_ref())
                })
                .cloned();
            let chat = match (reuse, &plan) {
                (Some(c), _) => c,
                (None, None) => continue,
                (None, Some(p)) => {
                    // 새 항목의 세대는 0 · 첫 구독 전까지 떼어 둔다(구독 없이 떠난 창의 항목을 TTL 이 거둔다)
                    let c = Arc::new(ChatTile {
                        id: b.chat.clone(),
                        st: Mutex::new(State {
                            cli,
                            model: b.model.clone(),
                            effort: b.effort.clone(),
                            cwd: p.cwd.clone(),
                            conversation: p.conversation.clone(),
                            fork_from: p.fork_from.clone(),
                            fork_at: p.fork_at.clone(),
                            conv_seen: None,
                            linked: None,
                            home: b.window.clone(),
                            subs: Vec::new(),
                            detached: Some(Instant::now()),
                            sent: VecDeque::new(),
                            queue: Vec::new(),
                            bounced: false,
                            mcp: Vec::new(),
                            perm_mode: None,
                            cli_mode: None,
                            collab_mode: None,
                            cli_collab: None,
                            commands: None,
                            context: None,
                            speed: None,
                            last_usage: None,
                            last_compaction: None,
                            rewind_caps: None,
                            rewinding: None,
                            held: None,
                            rewind_ok: None,
                            rewind_gen: 0,
                            mcp_status: None,
                            mcp_asked: None,
                            settings_asked: None,
                            goal: None,
                            goal_ours: None,
                            tier: None,
                            tiers: None,
                            cli_model: None,
                            cli_default: None,
                            first: None,
                            first_learn: false,
                            agy_noted: false,
                            tasks: Vec::new(),
                            background: Vec::new(),
                            turn_text: None,
                            last_turn_text: None,
                            last_turn_failed: false,
                            turn_clock: TurnClock::default(),
                            remote: side.clone(),
                            last_exit: None,
                            album_moving: false,
                            compact_applied: None,
                            core: Core::new(),
                        }),
                        cv: Condvar::new(),
                    });
                    t.chats.insert(b.chat.clone(), Arc::clone(&c));
                    created = true;
                    c
                }
            };
            let replaced = old.filter(|o| !Arc::ptr_eq(o, &chat));
            (chat, replaced)
        };
        if let Some(o) = old {
            // 다른 CLI 로 다시 세웠다 — 옛 세대의 토큰 칸은 새 항목에 아직 없다
            crate::chat_token::forget(&o.id);
            let mut ost = lock(&o.st);
            unlink(&o, &mut ost);
            ost.core.kill("closed");
        }
        let mut st = lock(&chat.st);
        if let Some(w) = b.window {
            st.home = Some(w);
        }
        if let Some(s) = side.clone() {
            remote::refresh(&mut st, s);
        }
        // 프로세스가 없을 때만 띄울 뜻을 바꾼다 — 이어 갈 대화가 있는 항목을 새 대화로 덮지 않는다
        if !st.core.has_proc() {
            st.model = b.model;
            st.effort = b.effort;
            // `None` 은 서버가 쥔 값을 지우지 않는다 — 원격 창이 고른 값을 메인 PC 명세가 아직 모를 수 있다
            let (perm, collab) = open_modes(cli, b.perm_mode.take(), b.collab_mode.take());
            if let Some(m) = perm {
                st.perm_mode = Some(m);
            }
            if let Some(c) = collab {
                st.collab_mode = Some(c);
            }
            if let Some(t) = b.tier.take() {
                st.tier = Some(t);
            }
            match plan {
                Some(Plan { conversation: Some(c), cwd, .. }) => {
                    // 다른 대화를 이 항목에 세운다 — 그 대화의 처음 모델은 모른다
                    if st.conversation.as_ref() != Some(&c) {
                        st.first = None;
                    }
                    st.conversation = Some(c);
                    st.fork_from = None;
                    st.fork_at = None;
                    st.cwd = cwd;
                }
                Some(Plan { conversation: None, fork_from: Some(f), fork_at, cwd }) if st.conversation.is_none() => {
                    st.fork_from = Some(f);
                    st.fork_at = fork_at;
                    st.cwd = cwd;
                }
                Some(Plan { conversation: None, fork_from: None, cwd, .. }) if st.conversation.is_none() => st.cwd = cwd,
                _ => {}
            }
        }
        // resume 은 보내기 전부터 열림이다 — 다른 창의 목록 · 이름 바꾸기 · 지우기 판정이 보게
        relink(&chat, &mut st);
        drop(st);
        if let Some(row) = left.filter(|_| created) {
            drop(_resume);
            remote::readopt(&chat, row);
        }
        wake_reaper();
        let st = lock(&chat.st);
        return Ok(snapshot(&chat, &st));
    }
    Err(fail(SESSION_GONE, "the chat tile changed while opening — try again"))
}

/// 창의 보내기 — 몸 검사 · 첨부 판정 뒤 [`send_text`].
fn op_send(b: SendBody) -> Result<Value, WireError> {
    if (b.text.trim().is_empty() && b.images.is_empty() && b.files.is_empty()) || b.text.len() > TEXT_MAX {
        return Err(fail("bad-text", "the message is empty or too long"));
    }
    if b.client_id.is_empty() || b.client_id.len() > CLIENT_ID_MAX {
        return Err(fail("bad-text", "clientId must be 1 to 64 bytes"));
    }
    if b.images.len() + b.files.len() > super::side_chat::IMAGES_MAX {
        return Err(fail("too-many-attachments", "too many attachments in one message"));
    }
    let dup = b.skills.iter().enumerate().any(|(i, s)| b.skills[..i].contains(s));
    if b.skills.len() > SKILLS_MAX || dup || !b.skills.iter().all(|s| slash_name_ok(s)) {
        return Err(fail("bad-skill", "the skill names are invalid"));
    }
    let chat = find(&b.chat)?;
    // 파일을 읽는 일이라 채팅 잠금 앞에서 — CLI 는 항목마다 고정이다. 이유 낱말은 사이드 채팅의 것 그대로
    let cli = lock(&chat.st).cli;
    let as_tile = |e: WireError| WireError::new(CHAT_TILE, e.message);
    let images = super::side_chat::chat_images(&b.images, cli == Cli::Claude).map_err(as_tile)?;
    let files = super::side_chat::files_checked(&b.files).map_err(as_tile)?;
    // 원격 항목 — 길을 확인하고(끊겼으면 다시 빌린다) 다시 본 첨부를 원격 첨부 자리에 올린다. 꼬리표 · Codex 그림은 원격 경로를 싣는다
    let (images, files) = match remote::ensure(&chat)? {
        Some((io, home)) if !images.is_empty() || !files.is_empty() => {
            let mut images = images;
            let files = remote::upload(&*io, &home, &chat.id, cli, &mut images, &files)?;
            (images, files)
        }
        _ => (images, files),
    };
    let st = lock(&chat.st);
    let (epoch, delivery) = send_text(&chat, st, b.epoch, &b.text, &images, &files, &b.skills, &b.client_id)?;
    Ok(json!({ "epoch": epoch, "delivery": delivery }))
}

/// **보내기 몸** — [`op_send`] · [`bridge_send`] · [`assistant_send`] 만 부른다. CLI 에 쓰는 것은 [`queue::deliver`] 하나.
/// 돌려주는 것은 그 글이 간 세대와 길 — `turn`(새 턴) · `passed`(도는 턴에 넘김 · 아직 읽지 않음) · `held`(끼워 넣을 수 없는 턴 — 서버가 쥔다).
/// `/` 로 시작하는 글은 쉬는 때만(턴 중에는 `[turn-running]` — 명령은 끼워 넣지 않는다).
#[allow(clippy::too_many_arguments)]
fn send_text<'a>(
    chat: &'a Arc<ChatTile>,
    st: MutexGuard<'a, State>,
    epoch: u64,
    said: &str,
    images: &[crate::side_chat::UserImage],
    files: &[super::side_chat::AttachedFile],
    skills: &[String],
    client_id: &str,
) -> Result<(u64, &'static str), WireError> {
    check_epoch(&st, epoch)?;
    let st = renew(chat, st)?;
    let pct = last::compact_at(st.cli);
    let (st, _) = retune_compact(chat, st, pct)?;
    let mut st = start_ready(chat, st)?;
    // 준비 중 잠금이 풀린 사이 다른 턴이 먼저 섰어도 방의 글을 그 턴에 끼워 넣지 않는다.
    if client_id.starts_with("sc-") && chat_gate(true, &bridge_view(chat, &st), false).is_err() {
        return Err(fail("dispatch-not-ready", "the chat tile is busy"));
    }
    let epoch = st.core.id().get();
    let Some(a) = st.core.adapter() else {
        if st.last_exit == Some(chat_proc::remote::CLI_MISSING) {
            return Err(fail(chat_proc::remote::CLI_MISSING, format!("{} is not installed on the remote host", cli_name(st.cli))));
        }
        return Err(fail("exited", "the CLI exited before it was ready"));
    };
    // 스킬 이름은 지금 본다(쥘 글도) — 어댑터에 실리는 것은 넘길 때([`queue::deliver`])뿐이라 여기서는 보고 비운다
    if !skills.is_empty() {
        a.encode_tile_skills(skills).map_err(|w| fail(w, "the skill was not found"))?;
        let _ = a.encode_tile_skills(&[]);
    }
    let way = a.steer();
    let held_before = st.queue.iter().any(|w| w.held);
    if (way != Steer::Idle || held_before) && slash_text(said) {
        return Err(fail("turn-running", "a turn is running — send the command after it ends"));
    }
    if st.queue.iter().any(|w| w.client_id == client_id) {
        return Err(fail("bad-text", "a message with this clientId is already waiting"));
    }
    // 꼬리는 서버가 다시 본 경로로만 짓는다 — 사용자 저장소(cwd)에는 쓰지 않는다
    let text = super::side_chat::with_file_refs(said, files);
    let names: Vec<String> = images
        .iter()
        .map(|im| im.path.as_str())
        .chain(files.iter().map(|f| f.path()))
        .filter_map(|p| Path::new(p).file_name().map(|n| n.to_string_lossy().into_owned()))
        .collect();
    let out = queue::Outgoing { text, images: images.to_vec(), skills: skills.to_vec() };
    // 쥔 글이 있으면 그 뒤에 선다 — 보낸 순서대로 넘긴다
    if way == Steer::Hold || held_before {
        st.queue.push(queue::Waiting { client_id: client_id.to_string(), said: said.to_string(), files: names, out, held: true });
        let ev = st.queue[st.queue.len() - 1].queued_ev();
        queue::queue_ev(chat, &mut st, ev);
        queue::flush_held(chat, &mut st);
        return match st.queue.iter().find(|w| w.client_id == client_id) {
            Some(w) if w.held => Ok((epoch, "held")),
            Some(_) => Ok((epoch, "passed")),
            // 넘기지 못해 빠졌다(`userDropped{failed}` 를 이미 냈다)
            None => Err(fail("not-sent", "the message was not sent")),
        };
    }
    queue::deliver(chat, &mut st, client_id, said, &names, &out)?;
    if way == Steer::Idle {
        return Ok((epoch, "turn"));
    }
    let w = queue::Waiting { client_id: client_id.to_string(), said: said.to_string(), files: names, out, held: false };
    let ev = w.queued_ev();
    st.queue.push(w);
    queue::queue_ev(chat, &mut st, ev);
    Ok((epoch, "passed"))
}

// ---------------------------------------------------------------------------
// 메신저 다리의 창구 — 목록 읽기와 보내기 둘뿐(→ docs/invariants.md 전문 4)
// ---------------------------------------------------------------------------

fn bridge_view(chat: &ChatTile, st: &State) -> ChatView {
    ChatView {
        id: chat.id.clone(),
        epoch: st.core.id().get(),
        cli: cli_name(st.cli),
        // 받아 둔 사람 글이 있으면 바쁜 타일이다 — 다리 글이 그 앞으로 끼지 않게(쥔 글을 넘기기 전 · 넘긴 글이 읽히기 전)
        status: if st.queue.is_empty() { st.core.status() } else { Status::Running },
        pending: st.core.pending().len(),
        bg_agents: st.background.iter().filter(|t| t.works()).count(),
        goal_active: st.goal.as_ref().is_some_and(|g| g.status == "active"),
        rewinding: st.held.is_some() || st.rewinding.as_ref().is_some_and(|r| r.at.elapsed() <= REWIND_WAIT),
        conversation: st.conversation.clone(),
        cwd: st.cwd.clone(),
        remote: st.remote.is_some(),
    }
}

/// 다리가 고를 재료 — 표의 항목마다 판정 · 이름표 재료뿐(글 · 답 · 토큰 없음). 블로킹 · 잠금은 하나씩 잡고 놓는다.
pub(crate) fn bridge_targets() -> Vec<ChatView> {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    let mut v: Vec<ChatView> = chats.iter().map(|c| bridge_view(c, &lock(&c.st))).collect();
    v.sort_by(|a, b| a.id.cmp(&b.id));
    v
}

/// **다리의 넣기** — 짝지은 사람의 메신저 글을 창의 보내기와 같은 몸([`send_text`])으로만 보낸다. 채팅 잠금 안에서 문지기를 다시 본다 ·
/// 첨부 · 스킬 없음 · `/` 글은 거절 · 다른 사람 op 에는 닿지 않는다. 블로킹 — 다리는 다리 잠금을 쥐지 않은 채 블로킹 풀에서 부른다.
pub(crate) fn bridge_send(id: &str, epoch: u64, text: &str, enabled: bool) -> Result<(), BridgeRefusal> {
    if slash_text(text) {
        return Err(BridgeRefusal::Slash);
    }
    if text.trim().is_empty() || text.len() > TEXT_MAX {
        return Err(BridgeRefusal::NotSent);
    }
    let chat = find(id).map_err(|_| BridgeRefusal::NoTile)?;
    let st = lock(&chat.st);
    chat_gate(enabled, &bridge_view(&chat, &st), false)?;
    let hex = crate::token::generate_token().ok_or(BridgeRefusal::NotSent)?;
    let client_id = format!("{BRIDGE_CLIENT}{}", &hex[..32]);
    send_text(&chat, st, epoch, text, &[], &[], &[], &client_id).map(|_| ()).map_err(|_| BridgeRefusal::NotSent)
}

pub(crate) struct AssistantLocalTile {
    pub id: String,
    pub cli: String,
    pub name: String,
    pub status: String,
}

/// 표 잠금을 놓고 각 타일의 상태만 읽는다. 대화 본문이나 폴더 전체 경로는 목록에 싣지 않는다.
pub(crate) fn assistant_local_tiles() -> Vec<AssistantLocalTile> {
    let chats: Vec<_> = lock(&TABLE).chats.values().cloned().collect();
    let mut tiles: Vec<_> = chats.iter().filter_map(|chat| assistant_tile(chat, &lock(&chat.st))).collect();
    tiles.sort_by(|a, b| a.id.cmp(&b.id));
    tiles
}

pub(crate) struct AssistantTileSummary {
    pub name: String,
    pub id: String,
    pub cli: String,
    pub status: String,
    pub last_turn_text: Option<String>,
}

fn assistant_tile(chat: &ChatTile, st: &State) -> Option<AssistantLocalTile> {
    if st.remote.is_some() {
        return None;
    }
    let view = bridge_view(chat, st);
    let status = if view.pending > 0 {
        "permission"
    } else if matches!(view.status, Status::Running | Status::Starting) || view.bg_agents > 0 || view.goal_active || view.rewinding {
        "running"
    } else if st.last_turn_failed {
        "error"
    } else {
        "idle"
    };
    let leaf = st.cwd.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or_default();
    let name = if leaf.is_empty() { view.cli.to_owned() } else { format!("{leaf} · {}", view.cli) };
    Some(AssistantLocalTile {
        id: chat.id.clone(),
        cli: view.cli.into(),
        name: name.chars().filter(|c| !c.is_control()).take(256).collect(),
        status: status.into(),
    })
}

pub(crate) fn assistant_summary(id: &str) -> Option<AssistantTileSummary> {
    let chat = find(id).ok()?;
    let st = lock(&chat.st);
    let tile = assistant_tile(&chat, &st)?;
    Some(AssistantTileSummary {
        id: tile.id,
        cli: tile.cli,
        name: tile.name,
        status: tile.status,
        last_turn_text: st.last_turn_text.clone(),
    })
}

pub(crate) fn assistant_send(id: &str, text: &str) -> Result<(), String> {
    if slash_text(text) || text.trim().is_empty() || text.chars().count() > 8192 {
        return Err("[invalid-prompt]".into());
    }
    let chat = find(id).map_err(|_| "[dispatch-unsupported-tile]")?;
    let st = lock(&chat.st);
    chat_gate(true, &bridge_view(&chat, &st), false).map_err(|r| match r {
        BridgeRefusal::Remote => "[dispatch-unsupported-tile]",
        _ => "[dispatch-not-ready]",
    })?;
    let epoch = st.core.id().get();
    let hex = crate::token::generate_token().ok_or("[dispatch-failed]")?;
    let client_id = format!("sc-{}", &hex[..32]);
    send_text(&chat, st, epoch, text, &[], &[], &[], &client_id).map(|_| ()).map_err(|_| "[dispatch-failed]".into())
}

/// 지금 서 있는 카드 가운데 다리가 단추로 답할 수 있는 것(→ [`bridge_card`]). 블로킹 · 부르는 쪽은 잠금을 쥐지 않는다.
pub(crate) fn bridge_cards(id: &str) -> Vec<ChatCard> {
    let Ok(chat) = find(id) else { return Vec::new() };
    let st = lock(&chat.st);
    // 원격 채팅 타일은 다리 밖이다(알림은 단추 없이 간다)
    if st.remote.is_some() {
        return Vec::new();
    }
    let epoch = st.core.id().get();
    st.core.pending().into_iter().filter_map(|e| bridge_card(e, epoch)).collect()
}

/// **다리의 카드 답** — 짝지은 사람의 [허용] · [거절] 누름을 창의 결정과 같은 결정 몸([`decide_plain`] · 사유 없음)으로만 보낸다. 도구 권한 카드만 ·
/// 계획 · 질문 · 세션 허용 · 질문 답은 없다. `Ok(false)` = 이미 풀린 요청(먼저 온 결정이 이겼다) · `Err` = 세대가 바뀜 · 표에 없음 · 다리가 답하지 못하는 카드.
/// 블로킹 — 다리는 다리 잠금을 쥐지 않은 채 블로킹 풀에서 부른다.
pub(crate) fn bridge_resolve(id: &str, epoch: u64, request_id: &str, allow: bool) -> Result<bool, ()> {
    let chat = find(id).map_err(|_| ())?;
    let mut st = lock(&chat.st);
    if st.remote.is_some() {
        return Err(());
    }
    check_epoch(&st, epoch).map_err(|_| ())?;
    if !st.core.is_pending(request_id) {
        return Ok(false);
    }
    if !st.core.pending().into_iter().any(|e| bridge_card(e, epoch).is_some_and(|c| c.request_id == request_id)) {
        return Err(());
    }
    let decision = if allow { Decision::Allow } else { Decision::Deny };
    decide_plain(&chat, &mut st, request_id, decision, None).map(|_| true).map_err(|_| ())
}

fn op_interrupt(b: EpochBody) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    // 읽기만 폴백의 [중지] — 그 실행에 보낼 길이 없어 끈다(다음 보내기가 같은 대화를 잇는다)
    if st.core.id().get() == b.epoch && st.core.live().is_some() && st.remote.as_ref().is_some_and(remote::Side::watching) {
        st.core.kill(remote::OBSERVED);
        return Ok(json!(true));
    }
    check_epoch(&st, b.epoch)?;
    let goal_active = st.cli == Cli::Codex && st.goal.as_ref().is_some_and(|g| g.status == "active");
    let Some(a) = st.core.adapter() else { return Ok(json!(false)) };
    let step = a.encode_interrupt().ok();
    // 사람의 [중지] 는 active 목표도 멈춘다 — 끊기만으로는 목표가 남아 CLI 가 곧 다음 턴을 연다
    let pause = if goal_active { a.encode_goal(&GoalAction::Pause).ok() } else { None };
    let sent = step.is_some() || pause.is_some();
    if let Some(step) = step {
        chat_proc::apply(&*chat, &mut st, step);
    }
    if let Some(pause) = pause {
        log::line(format!("chat tile {} — goal pause with stop (process {})", chat.id, st.core.id()));
        chat_proc::apply(&*chat, &mut st, pause);
    }
    Ok(json!(sent))
}

/// 프로세스가 없으면 다음 띄우기가 쓴다. 빈 값(Default)은 프로세스도 이어 갈 대화도 없으면 값만 비우고, 그 밖에는 **이 대화가 처음 쓰던 모델**
/// ([`State::first`])을 이름으로 다시 지정한다 — 두 CLI 모두 대화 중 기본으로 돌아가는 길이 없고, 같은 대화로 다시 띄워도 마지막 모델로 뜬다(실측).
/// 프로세스가 없으면 다음 띄우기가 그 모델을 싣는다. 처음 모델을 모르면 `[default-unknown]` · 일하는 중이면 `[turn-running]`.
fn op_set_model(b: ModelBody) -> Result<Value, WireError> {
    let (v, (cli, model, effort)) = set_model(b)?;
    last::note_pick(cli, &model, effort.as_deref());
    Ok(v)
}

/// 기억에 적을 그 채팅의 한 쌍 — 채팅 잠금을 놓은 뒤 적는다.
type PickNote = (Cli, String, Option<String>);

fn pick_note(st: &State) -> PickNote {
    (st.cli, st.model.clone(), st.effort.clone())
}

fn set_model(b: ModelBody) -> Result<(Value, PickNote), WireError> {
    if !model_ok(&b.model) {
        return Err(fail("bad-model", "invalid model"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    let back = b.model.is_empty() && (st.core.has_proc() || st.conversation.is_some());
    if back && st.model.is_empty() {
        return Ok((json!(false), pick_note(&st)));
    }
    let first = match &st.first {
        Some((m, _)) if back => Some(m.clone()),
        None if back => return Err(fail("default-unknown", "the model this conversation started with is unknown")),
        _ => None,
    };
    if back && (st.core.status() == Status::Running || st.core.has_pending()) {
        return Err(fail("turn-running", "a turn is running — change the model after it ends"));
    }
    let step = match (st.core.adapter(), first.as_deref()) {
        (None, _) => None,
        (Some(a), Some(m)) => Some(a.encode_model_default(m)),
        (Some(a), None) => Some(a.encode_set_model(&b.model)),
    }
    .transpose()
    .map_err(|w| fail(w, "the model was not changed"))?;
    st.model = b.model;
    st.cli_default = None;
    let note = pick_note(&st);
    let Some(step) = step else { return Ok((json!(false), note)) };
    chat_proc::apply(&*chat, &mut st, step);
    Ok((json!(true), note))
}

/// `null` = CLI 기본.
fn op_set_effort(b: EffortBody) -> Result<Value, WireError> {
    let (v, (cli, model, effort)) = set_effort(b)?;
    last::note_pick(cli, &model, effort.as_deref());
    Ok(v)
}

fn set_effort(mut b: EffortBody) -> Result<(Value, PickNote), WireError> {
    b.effort = super::producer::blank_none(b.effort);
    if b.effort.as_deref().is_some_and(|e| !word_ok(e)) {
        return Err(fail("bad-effort", "invalid reasoning effort"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    let Some(a) = st.core.adapter() else {
        st.effort = b.effort;
        return Ok((json!(false), pick_note(&st)));
    };
    let step = a.encode_set_effort(b.effort.as_deref()).map_err(|w| fail(w, "the reasoning effort was not changed"))?;
    st.effort = b.effort;
    let note = pick_note(&st);
    chat_proc::apply(&*chat, &mut st, step);
    Ok((json!(true), note))
}

/// 칩 — 이 함수가 `encode_set_perm_mode` 를 부르는 유일한 곳이다. 프로세스가 없으면 다음 띄우기가 쓴다. 턴 중에도 받는다(TUI 의 Shift+Tab 처럼).
fn op_set_perm_mode(b: PermModeBody) -> Result<Value, WireError> {
    let (v, cli, mode) = set_perm_mode(b)?;
    last::note_mode(cli, &mode);
    Ok(v)
}

fn set_perm_mode(b: PermModeBody) -> Result<(Value, Cli, String), WireError> {
    if !word_ok(&b.mode) {
        return Err(fail("bad-mode", "invalid permission mode"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if !offered(st.cli, st.cli_mode.as_ref(), &b.mode) {
        return Err(fail("bad-mode", "this permission mode cannot be chosen here"));
    }
    let cli = st.cli;
    let Some(a) = st.core.adapter() else {
        st.perm_mode = Some(b.mode.clone());
        return Ok((json!(false), cli, b.mode));
    };
    let step = a.encode_set_perm_mode(&b.mode).map_err(|w| fail(w, "the permission mode was not changed"))?;
    st.perm_mode = Some(b.mode.clone());
    chat_proc::apply(&*chat, &mut st, step);
    Ok((json!(true), cli, b.mode))
}

/// Codex 협업 모드 칩(`default` | `plan`) — 이 함수가 `encode_set_collab_mode` 를 부르는 유일한 곳이다. 권한 모드와 같은 꼴: 프로세스가 없으면 다음 띄우기가 쓰고,
/// 턴 중에도 받는다. Claude 는 `[unsupported]`(계획은 Claude 권한 모드다).
fn op_set_collab_mode(b: PermModeBody) -> Result<Value, WireError> {
    if !word_ok(&b.mode) {
        return Err(fail("bad-mode", "invalid collaboration mode"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if st.cli != Cli::Codex {
        return Err(fail("unsupported", "this CLI has no collaboration modes in the chat form"));
    }
    if !collab_offered(st.cli_collab.as_ref(), &b.mode) {
        return Err(fail("bad-mode", "this collaboration mode cannot be chosen here"));
    }
    let Some(a) = st.core.adapter() else {
        st.collab_mode = Some(b.mode);
        return Ok(json!(false));
    };
    let step = a.encode_set_collab_mode(&b.mode).map_err(|w| fail(w, "the collaboration mode was not changed"))?;
    st.collab_mode = Some(b.mode);
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

/// 결정 낱말 넷 — 그 밖의 것은 어댑터에 닿지 않는다.
enum Decided<'a> {
    Plain(Decision),
    Tile(TileAnswer<'a>),
}

/// **권한 요청의 답은 사람의 결정뿐** — 창의 이 op(허용 · 거절은 결정 몸 [`decide_plain`] · 늘 허용 · 질문 답은 이 함수가 `encode_tile_answer` 를
/// 부르는 유일한 곳)와 메신저 다리의 [`bridge_resolve`](허용 · 거절만). 두 곳이 같은 카드에 답하면 둘째는 `[unknown-request]`(대기는 채팅 잠금 안에서 빠진다).
/// 늘 허용이 실을 제안은 어댑터가 고르고, 그것이 모드 제안이면 칩을 고른 것과 같이 `perm_mode` 에 남긴다(다시 띄워도).
fn op_decide(b: DecideBody) -> Result<Value, WireError> {
    let decided = match b.decision.as_str() {
        "allow" => Decided::Plain(Decision::Allow),
        "deny" => Decided::Plain(Decision::Deny),
        "allowSession" => Decided::Tile(TileAnswer::AllowSession),
        "answer" => match &b.answers {
            Some(v @ Value::Object(_)) if serde_json::to_string(v).is_ok_and(|s| s.len() <= ANSWERS_MAX) => Decided::Tile(TileAnswer::Answers(v)),
            _ => return Err(fail("bad-answer", "the answers are missing or too large")),
        },
        _ => return Err(fail("bad-decision", "unknown decision")),
    };
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if !st.core.is_pending(&b.request_id) {
        return Err(fail("unknown-request", "no such permission request is waiting"));
    }
    let answer = match decided {
        Decided::Plain(decision) => {
            decide_plain(&chat, &mut st, &b.request_id, decision, b.message.as_deref())?;
            return Ok(json!(true));
        }
        Decided::Tile(answer) => answer,
    };
    let session_mode = match answer {
        TileAnswer::AllowSession => session_mode(&st, &b.request_id),
        _ => None,
    };
    let Some(a) = st.core.adapter() else {
        return Err(fail("unknown-request", "no such permission request is waiting"));
    };
    let step = a.encode_tile_answer(&b.request_id, answer).map_err(|w| fail(w, "the decision was not sent"))?;
    // 어댑터가 받아들인 뒤에만 — 거절이면 그 요청은 대기에 남는다
    if let Some(m) = session_mode {
        st.perm_mode = Some(m);
    }
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

/// **허용 · 거절의 결정 몸** — 이 함수가 `encode_decision` 을 부르는 유일한 곳이다. 부르는 곳은 창의 결정 [`op_decide`] · 다리의 카드 답
/// [`bridge_resolve`](사유 없음) 둘. 부르는 쪽이 채팅 잠금 안에서 세대 · 대기를 이미 봤다.
fn decide_plain(chat: &ChatTile, st: &mut State, request_id: &str, decision: Decision, message: Option<&str>) -> Result<(), WireError> {
    let Some(a) = st.core.adapter() else {
        return Err(fail("unknown-request", "no such permission request is waiting"));
    };
    let step = a.encode_decision(request_id, decision, message).map_err(|w| fail(w, "the decision was not sent"))?;
    chat_proc::apply(chat, st, step);
    Ok(())
}

/// 늘 허용이 모드 제안(`acceptEdits`)이면 그 모드 — 서버 자신의 대기 기록에서 읽는다(프런트 글자가 아니다). Claude 만 — Codex 의 권한 모드는 칩에서만 선다.
fn session_mode(st: &State, request_id: &str) -> Option<String> {
    if st.cli != Cli::Claude {
        return None;
    }
    st.core.pending().into_iter().find_map(|e| match e {
        Ev::Permission { request_id: id, session_allow: Some(s), .. } if id == request_id && s.kind == "mode" => {
            offered(st.cli, st.cli_mode.as_ref(), &s.detail).then(|| s.detail.clone())
        }
        _ => None,
    })
}

/// 사람이 부른 맥락 압축 — 이 함수가 `encode_compact` 를 부르는 유일한 곳이다. **띄우지 않는다**(프로세스가 없으면 `[not-started]`).
/// 지침은 사람 글이라 남기지 않는다.
fn op_compact(b: CompactBody) -> Result<Value, WireError> {
    let instructions = super::producer::blank_none(b.instructions).filter(|s| !s.trim().is_empty());
    if instructions.as_deref().is_some_and(|s| s.len() > INSTRUCTIONS_MAX || s.chars().any(|c| c.is_control() && c != '\n' && c != '\r')) {
        return Err(fail("bad-instructions", "the compaction instructions are too long or contain control characters"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if st.cli == Cli::Codex && instructions.is_some() {
        return Err(fail("bad-instructions", "Codex compaction takes no instructions"));
    }
    if st.cli == Cli::Agy && instructions.is_some() {
        return Err(fail("bad-instructions", "Antigravity compaction takes no instructions"));
    }
    if st.core.status() == Status::Running {
        return Err(fail("turn-running", "a turn is running — compact after it ends"));
    }
    if st.album_moving {
        return Err(moving());
    }
    if !st.core.has_proc() {
        return Err(fail("not-started", "the CLI is not running — send a message first"));
    }
    // Codex · Antigravity 는 빈 세션의 압축도 받는다 — 끝난 턴이 없으면 압축할 것이 없다
    if matches!(st.cli, Cli::Codex | Cli::Agy) && st.conversation.is_none() {
        return Err(fail("nothing-to-compact", "there is nothing to compact yet"));
    }
    let Some(a) = st.core.adapter() else {
        return Err(fail("not-started", "the CLI is not running — send a message first"));
    };
    let step = a.encode_compact(instructions.as_deref()).map_err(|w| fail(w, "the conversation was not compacted"))?;
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

/// 잠금 안의 판정 — 기록을 읽는 동안 잠금을 놓으므로 다시 잡은 뒤 한 번 더 부른다.
fn rewind_checks(st: &mut State, epoch: u64, scope: &str) -> Result<(), WireError> {
    check_epoch(st, epoch)?;
    if !scope_ok(st.cli, st.rewind_caps.as_ref(), scope) {
        // Codex 파일은 터미널 모양에서도 되돌릴 길이 없다 — 다른 자리를 약속하지 않는다
        return Err(fail("unsupported", "this CLI cannot rewind that in the chat form"));
    }
    if st.conversation.is_none() {
        return Err(fail("nothing-to-rewind", "no turn has finished in this conversation yet"));
    }
    // 두 CLI 모두 턴 중 · 권한 대기 중에도 되감는다 — 이 판정이 유일한 방어다
    if st.core.status() == Status::Running || st.core.has_pending() {
        return Err(fail("turn-running", "a turn is running — rewind after it ends"));
    }
    if st.held.is_none() && st.rewinding.as_ref().is_some_and(|r| r.at.elapsed() > REWIND_WAIT) {
        st.rewinding = None;
    }
    if st.rewinding.is_some() {
        return Err(fail("rewind-running", "a rewind is already in progress"));
    }
    Ok(())
}

/// Claude 기준점은 기록 파일의 **현재 갈래의 진짜 사람 줄**이어야 한다 — 그 파일의 마지막 사람 말(`last_seen`) · 압축 경계 앞인지 · 지금 길이도
/// 같은 읽기에서. 블로킹(파일).
fn claude_last_seen(conv: &str, anchor: &str) -> Result<(crate::agent_transcript::RewindPoint, PathBuf, u64), WireError> {
    let bad = || fail("bad-anchor", "that message is not in this conversation's record");
    let t = crate::agent_sessions::target("claude").map_err(|_| bad())?;
    let path = crate::agent_sessions::conversation_file(t, &conv_roots(t), conv).map_err(|_| bad())?;
    let len = std::fs::metadata(&path).map_err(|_| bad())?.len();
    let point = crate::agent_transcript::claude_rewind_point(&path, anchor).ok_or_else(bad)?;
    Ok((point, path, len))
}

/// **사람이 부른 되감기** — 이 함수가 `encode_rewind` 를 부르는 유일한 곳이다. 미리 보기(`dryRun`)가 먼저 · 실행은 띄우지 않는다.
/// 프런트에서 오는 것은 기준점 · 범위 낱말 · 미리 보기 여부뿐이다.
fn op_rewind(b: RewindBody) -> Result<Value, WireError> {
    if !uuid_ok(&b.anchor) {
        return Err(fail("bad-anchor", "the rewind anchor is malformed"));
    }
    let Some(scope) = rewind_scope(&b.scope) else {
        return Err(fail("bad-scope", "the rewind scope must be files, conversation or both"));
    };
    let chat = find(&b.chat)?;
    let (cli, conv) = {
        let mut st = lock(&chat.st);
        rewind_checks(&mut st, b.epoch, scope)?;
        (st.cli, st.conversation.clone().unwrap_or_default())
    };
    // 원격 채팅 타일의 기록은 그 호스트에 있다 — 이 타일의 길로 읽는다(파일 되감기는 원격 CLI 가 원격 파일에 한다)
    let link = remote::ensure(&chat)?.map(|(io, _)| io);
    let point = match (cli, link) {
        (Cli::Claude, Some(io)) => {
            let (p, path, len) = record::claude_point(&*io, &conv, &b.anchor)?;
            Some((p, Mark::Remote(io, path, len)))
        }
        (Cli::Claude, None) => {
            let (p, path, len) = claude_last_seen(&conv, &b.anchor)?;
            Some((p, Mark::Local(path, len)))
        }
        (Cli::Codex | Cli::Agy, _) => None,
    };
    let last_seen = point.as_ref().map(|(p, _)| p.last_seen.clone());
    let mut st = lock(&chat.st);
    rewind_checks(&mut st, b.epoch, scope)?;
    if st.conversation.as_deref() != Some(conv.as_str()) {
        return Err(fail("bad-anchor", "the conversation changed — try again"));
    }
    if !b.dry_run {
        if !st.core.has_proc() {
            return Err(fail("not-started", "the CLI is not running — preview the rewind first"));
        }
        let want = Previewed { anchor: b.anchor.clone(), scope, proc: st.core.id() };
        if st.rewind_ok.as_ref() != Some(&want) {
            return Err(fail("preview-first", "preview this rewind first"));
        }
    } else if !st.core.has_proc() {
        // 그 대화의 resume 만 — 사람 글은 없다
        st = start_ready(&chat, st)?;
    }
    let Some(a) = st.core.adapter() else {
        return Err(fail("exited", "the CLI exited before it was ready"));
    };
    let step = a.encode_rewind(&b.anchor, scope, b.dry_run, last_seen.as_deref()).map_err(|w| fail(w, "the rewind was not sent"))?;
    let before_compact = point.as_ref().is_some_and(|(p, _)| p.before_compact);
    let watch = point.filter(|_| !b.dry_run && scope != "files").map(|(_, mark)| mark);
    st.rewinding = Some(Rewinding { at: Instant::now(), watch, before_compact });
    let what = if b.dry_run { "preview" } else { "apply" };
    log::line(format!("chat tile {} — rewind {scope} {what} (process {})", chat.id, st.core.id()));
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!({ "epoch": st.core.id() }))
}

/// 대상 꼴은 서버가 본다 — serde 오류 글을 내지 않는다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewBody {
    chat: String,
    epoch: u64,
    target: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoalBody {
    chat: String,
    epoch: u64,
    action: String,
    #[serde(default)]
    objective: Option<String>,
    #[serde(default, rename = "tokenBudget")]
    budget: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TierBody {
    chat: String,
    epoch: u64,
    #[serde(default)]
    tier: Option<String>,
}

/// 순수 · 표 앞 — 낱말 넷 · `set` 만 목표 글(다듬은 뒤 1–4000 글자 · 줄바꿈 밖 제어 문자 없음)과 고정 한도 다섯 중 하나.
fn goal_action<'a>(action: &str, objective: Option<&'a str>, budget: Option<u64>) -> Result<GoalAction<'a>, WireError> {
    let objective = objective.map(str::trim).filter(|s| !s.is_empty());
    let extra = objective.is_some() || budget.is_some();
    match action {
        "set" => {
            let o = objective.filter(|o| o.chars().count() <= OBJECTIVE_CHARS && !o.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')));
            let o = o.ok_or_else(|| fail("bad-objective", "the goal is empty or too long"))?;
            let budget = budget.filter(|n| GOAL_BUDGETS.contains(n)).ok_or_else(|| fail("bad-budget", "choose one of the token budgets"))?;
            Ok(GoalAction::Set { objective: o, budget })
        }
        "pause" | "resume" | "clear" if extra => Err(fail("bad-goal", "only a new goal takes a text and a budget")),
        "pause" => Ok(GoalAction::Pause),
        "resume" => Ok(GoalAction::Resume),
        "clear" => Ok(GoalAction::Clear),
        _ => Err(fail("bad-goal", "unknown goal action")),
    }
}

/// **사람이 고른 검토**(Codex · 같은 대화 안) — 이 함수가 `encode_review` 를 부르는 유일한 곳이다. 프로세스가 없으면 같은 대화를 띄운다(사람 글 없음).
/// **Aynx 는 git 을 부르지 않는다** — 브랜치 · 커밋이 있는지는 CLI 가 판정한다. 로그에는 대상 종류 낱말만.
fn op_review(b: ReviewBody) -> Result<Value, WireError> {
    let target = review_target(&b.target).ok_or_else(|| fail("bad-review-target", "the review target is malformed"))?;
    let chat = find(&b.chat)?;
    let st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if st.cli != Cli::Codex {
        return Err(fail("unsupported", "Claude reviews run as /code-review in a message"));
    }
    if st.core.status() == Status::Running {
        return Err(fail("turn-running", "a turn is running — review after it ends"));
    }
    let mut st = start_ready(&chat, st)?;
    let Some(a) = st.core.adapter() else {
        return Err(fail("exited", "the CLI exited before it was ready"));
    };
    let step = a.encode_review(&target).map_err(|w| fail(w, "the review was not started"))?;
    log::line(format!("chat tile {} — review {} (process {})", chat.id, target.kind(), st.core.id()));
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!({ "epoch": st.core.id() }))
}

/// **사람이 정한 목표**(Codex) — 정하기 · 멈춤 · 이어 하기 · 지우기. 이 함수와 [`op_interrupt`](멈춤)만 `encode_goal` 을 부른다 — 서버는 목표를
/// 스스로 정하거나 · 이어 하거나 · 멈추거나 · 지우지 않는다. 정하기 · 이어 하기만 띄울 수 있다. 목표 글은 사람 글이라 남기지 않는다.
fn op_goal(b: GoalBody) -> Result<Value, WireError> {
    let action = goal_action(&b.action, b.objective.as_deref(), b.budget)?;
    let starts = matches!(action, GoalAction::Set { .. } | GoalAction::Resume);
    let chat = find(&b.chat)?;
    let st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if st.cli != Cli::Codex {
        return Err(fail("unsupported", "Claude goals are set with /goal in a message"));
    }
    if starts && st.core.status() == Status::Running {
        return Err(fail("turn-running", "a turn is running — set the goal after it ends"));
    }
    match (&action, st.goal.as_ref()) {
        (GoalAction::Set { .. }, _) => {}
        (_, None) => return Err(fail("no-goal", "there is no goal")),
        (GoalAction::Resume, Some(g)) if !matches!(g.status, "paused" | "blocked" | "budgetLimited" | "usageLimited") => {
            return Err(fail("no-goal", "the goal is not paused"));
        }
        _ => {}
    }
    let mut st = if st.core.has_proc() {
        st
    } else if starts {
        start_ready(&chat, st)?
    } else {
        return Err(fail("not-started", "the CLI is not running — send a message first"));
    };
    let Some(a) = st.core.adapter() else {
        return Err(fail("exited", "the CLI exited before it was ready"));
    };
    let step = a.encode_goal(&action).map_err(|w| fail(w, "the goal was not changed"))?;
    if let GoalAction::Set { objective, budget } = &action {
        st.goal_ours = Some(objective.to_string());
        log::line(format!("chat tile {} — goal set, budget {budget} (process {})", chat.id, st.core.id()));
    } else {
        log::line(format!("chat tile {} — goal {} (process {})", chat.id, action.word(), st.core.id()));
    }
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!({ "epoch": st.core.id() }))
}

/// 다음 턴부터의 Codex 속도 등급 — 이 함수가 `encode_set_tier` 를 부르는 유일한 곳이다. stdin 없음 · 띄우지 않는다(프로세스가 없으면 다음 띄우기가 쓴다).
fn op_set_tier(mut b: TierBody) -> Result<Value, WireError> {
    b.tier = super::producer::blank_none(b.tier);
    if b.tier.as_deref().is_some_and(|t| !tier_ok(t)) {
        return Err(fail("bad-tier", "invalid speed tier"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    let codex = st.cli == Cli::Codex;
    if !codex && b.tier.is_some() {
        return Err(fail("unsupported", "this CLI has no speed tiers in the chat form"));
    }
    let Some(a) = st.core.adapter() else {
        st.tier = b.tier;
        return Ok(json!(false));
    };
    if codex {
        a.encode_set_tier(b.tier.as_deref()).map_err(|w| fail(w, "that speed is not available for this model"))?;
    }
    st.tier = b.tier;
    Ok(json!(true))
}

/// 받는 꼴은 넓게(범위 밖 수도 `[bad-compact-at]` 으로 거절하게).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompactAtBody {
    chat: String,
    epoch: u64,
    #[serde(default)]
    pct: Option<u64>,
}

/// **사람이 고른 CLI 별 자동 압축 기준**(모델 창의 5–95 % · `null` = CLI 기본) — 그 CLI 의 모든 채팅 타일에 걸리는 한 값이라 [`last`] 에 적는다.
/// 이 채팅만 지금 맞추고([`retune_compact`]) 다른 채팅은 제 다음 사람 보내기가 맞춘다. 띄우지 않는다. 답 `true` = 도는 CLI 에 지금 실었다
/// (Codex 는 늘 다음 띄우기가 싣는다). agy 는 `[unsupported]`.
fn op_set_compact_at(b: CompactAtBody) -> Result<Value, WireError> {
    let pct = match b.pct {
        Some(p) => Some(u8::try_from(p).ok().filter(|p| compact_at_ok(*p)).ok_or_else(|| fail("bad-compact-at", "choose 5 to 95 percent"))?),
        None => None,
    };
    let chat = find(&b.chat)?;
    let st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    let cli = st.cli;
    if cli == Cli::Agy {
        return Err(fail("unsupported", "this CLI has no auto-compact threshold"));
    }
    let (st, now) = retune_compact(&chat, st, pct)?;
    drop(st);
    last::note_compact_at(cli, pct);
    Ok(json!(now))
}

/// **사람이 연 MCP 상태 풍선의 읽기** — 이 함수가 `encode_mcp_status` 를 부르는 유일한 곳이다. 띄우지 않는다 · 턴 중에도 받는다(대화를 바꾸지 않는 읽기).
/// 답은 사건 `mcpStatus{list}` 로 온다. 로그 없음.
fn op_mcp_status(b: EpochBody) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if !st.core.has_proc() {
        return Ok(json!(false));
    }
    if st.mcp_asked.is_some_and(|at| at.elapsed() < MCP_WAIT) {
        return Err(fail("mcp-status-busy", "the MCP status is still being read"));
    }
    let Some(a) = st.core.adapter() else { return Ok(json!(false)) };
    let step = match a.encode_mcp_status() {
        Ok(step) => step,
        Err("unsupported") => return Ok(json!(false)),
        Err(w) => return Err(fail(w, "the MCP status was not read")),
    };
    st.mcp_asked = Some(Instant::now());
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

/// **사람이 연 모델 메뉴의 설정 읽기**(Claude) — 이 함수가 `encode_cli_settings` 를 부르는 유일한 곳이다. 띄우지 않는다 · 턴 중에도 받는다(대화를 바꾸지 않는 읽기).
/// 답은 사건 `cliDefault`(실효 모델 · 강도 낱말)로만 오고, 모르면 아무것도 오지 않는다. Codex 는 스레드 값을 이미 알려 보낼 것이 없다(`false`). 로그 없음.
fn op_cli_settings(b: EpochBody) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if st.cli != Cli::Claude || !st.core.has_proc() {
        return Ok(json!(false));
    }
    if st.settings_asked.is_some_and(|at| at.elapsed() < SETTINGS_WAIT) {
        return Err(fail("cli-settings-busy", "the CLI settings are still being read"));
    }
    let Some(a) = st.core.adapter() else { return Ok(json!(false)) };
    let step = match a.encode_cli_settings() {
        Ok(step) => step,
        Err("unsupported") => return Ok(json!(false)),
        Err(w) => return Err(fail(w, "the CLI settings were not read")),
    };
    st.settings_asked = Some(Instant::now());
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StopTaskBody {
    chat: String,
    epoch: u64,
    task_id: String,
}

/// **사람이 누른 백그라운드 작업 [중지]** — 이 함수가 `encode_stop_task` 를 부르는 유일한 곳이다. 지금 목록에 있는 id 만 받는다 · 띄우지 않는다 ·
/// 턴 중에도 받는다. 답은 "보냈다" 뿐 — CLI 는 없는 id 에도 성공으로 답하므로(Claude · Codex 의 `terminated:false`) 멈춤은 뒤따르는 작업 끝 · 목록 사건으로만 안다.
fn op_stop_task(b: StopTaskBody) -> Result<Value, WireError> {
    let gone = || fail("no-such-task", "that background task is not running");
    if !task_id_ok(&b.task_id) {
        return Err(gone());
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    if !st.background.iter().any(|t| t.id == b.task_id) {
        return Err(gone());
    }
    let Some(a) = st.core.adapter() else { return Err(gone()) };
    let step = a.encode_stop_task(&b.task_id).map_err(|w| fail(w, "the task was not stopped"))?;
    log::line(format!("chat tile {} — stop task (process {})", chat.id, st.core.id()));
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

/// 같은 `(연결, 창)` 의 옛 구독은 갈음한다. 이미 끊긴 연결이면 덧붙이지 않고 스냅숏만.
fn op_subscribe(b: SubBody, conn: u64) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let (gen, alive) = {
        let mut t = lock(&TABLE);
        t.next_sub += 1;
        (t.next_sub, t.conns.contains(&conn))
    };
    let mut st = lock(&chat.st);
    if alive {
        st.subs.retain(|s| !(s.conn == conn && s.window == b.window));
        st.subs.push(Sub { conn, window: b.window, gen });
        st.detached = None;
    } else if st.subs.is_empty() && st.detached.is_none() {
        st.detached = Some(Instant::now());
    }
    // 모은 조각을 먼저 낸다 — 스냅숏 뒤 사건이 이어지게
    chat_proc::flush(&*chat, &mut st);
    let snap = snapshot(&chat, &st);
    drop(st);
    if !alive {
        wake_reaper();
    }
    Ok(json!({ "subGen": gen, "snapshot": snap }))
}

fn op_unsubscribe(b: SubBody, conn: u64) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    let before = st.subs.len();
    st.subs.retain(|s| !(s.conn == conn && s.window == b.window && Some(s.gen) == b.sub_gen));
    let removed = st.subs.len() != before;
    if removed && st.subs.is_empty() && st.detached.is_none() {
        st.detached = Some(Instant::now());
    }
    drop(st);
    if removed {
        wake_reaper();
    }
    Ok(json!(removed))
}

/// 멱등 — 순서 고정: **토큰 먼저** → 장부 → 프로세스. 턴이 돌거나 답을 기다리는 원격 실행은 끄지 않고 남긴다([`remote::leave`]).
fn close(id: &str) -> Option<Arc<ChatTile>> {
    let chat = lock(&TABLE).chats.remove(id)?;
    crate::chat_token::forget(id);
    let mut st = lock(&chat.st);
    unlink(&chat, &mut st);
    let left = leave_or_kill(&chat, &mut st);
    drop(st);
    if let Some(l) = left {
        l.mark_soon();
    }
    Some(chat)
}

/// 닫기의 프로세스 끝 — 턴이 돌거나 답을 기다리는 원격 실행은 남기고(표지는 부르는 쪽이 잠금 밖에서) 나머지는 끈다
/// (쉬는 원격 실행은 중계 kill · 끊긴 채면 장부의 `killPending`).
fn leave_or_kill(chat: &ChatTile, st: &mut State) -> Option<remote::Leaving> {
    let left = remote::leave(chat, st);
    if left.is_none() {
        st.core.kill("closed");
    }
    left
}

// ---------------------------------------------------------------------------
// 수명 — 구독 · 창 · TTL · 모두 닫기
// ---------------------------------------------------------------------------

pub(crate) fn conn_opened(conn: u64) {
    lock(&TABLE).conns.insert(conn);
}

pub(crate) fn conn_gone(conn: u64) -> usize {
    lock(&TABLE).conns.remove(&conn);
    drop_subs(|s| s.conn == conn)
}

/// 리로드 · 떠나기 — `gens` 의 **그 세대만** 지운다(같은 라벨의 새 페이지가 건 구독은 남는다). 닫지 않는다.
pub(crate) fn detach_window(window: &str, gens: &[u64]) -> usize {
    drop_subs(|s| s.window == window && gens.contains(&s.gen))
}

/// 남은 구독이 없으면 그 순간부터 떼어 둔다(TTL).
fn drop_subs(pick: impl Fn(&Sub) -> bool) -> usize {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    let now = Instant::now();
    let mut n = 0;
    for c in chats {
        let mut st = lock(&c.st);
        let before = st.subs.len();
        st.subs.retain(|s| !pick(s));
        if st.subs.len() == before {
            continue;
        }
        n += before - st.subs.len();
        if st.subs.is_empty() && st.detached.is_none() {
            st.detached = Some(now);
        }
    }
    if n > 0 {
        wake_reaper();
    }
    n
}

/// 보조 창 파괴 — 구독을 떼고, 그 창이 책임 창이고 이관 중(`held`)이 아닌 항목을 닫는다. 닫은 수.
pub(crate) fn close_window(window: &str, gens: &[u64], held: &HashSet<String>) -> usize {
    detach_window(window, gens);
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    let doomed: Vec<String> = chats
        .iter()
        .filter(|c| !held.contains(&c.id) && lock(&c.st).home.as_deref() == Some(window))
        .map(|c| c.id.clone())
        .collect();
    doomed.iter().filter(|id| close(id).is_some()).count()
}

pub(crate) fn browser_window(id: &str) -> Option<String> {
    let tile = find(id).ok()?;
    let home = lock(&tile.st).home.clone();
    home
}

pub(crate) fn browser_cli(id: &str) -> Option<&'static str> {
    let tile = find(id).ok()?;
    let cli = lock(&tile.st).cli;
    Some(cli_name(cli))
}

/// 창 이관 — 받은 창이 책임 창이 된다.
pub(crate) fn set_home(ids: &[String], window: &str) {
    let chats: Vec<Arc<ChatTile>> = {
        let t = lock(&TABLE);
        ids.iter().filter_map(|id| t.chats.get(id).cloned()).collect()
    };
    for c in chats {
        lock(&c.st).home = Some(window.to_string());
    }
}

/// 놓은 대화는 표지로 남긴다([`released`]) — 서버가 다시 떠도 같은 타일의 resume 이 닫히기 직전의 쓰기 · 닫힘의 꼬리 쓰기에 막히지 않게.
/// 턴이 돌거나 답을 기다리는 원격 실행은 끄지 않고 남긴다([`remote::leave`]) — 같은 타일 · 같은 대화가 다시 열리면 이어 붙는다. 표지는 [`remote::MARK_WAIT`] 까지 기다린다.
pub(crate) fn close_all() -> usize {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.drain().map(|(_, c)| c).collect();
    let mut owned: Vec<(Cli, String, String)> = Vec::new();
    let mut marks = Vec::new();
    for c in &chats {
        crate::chat_token::forget(&c.id);
        let mut st = lock(&c.st);
        if let Some(conv) = st.linked.clone() {
            owned.push((st.cli, conv.to_ascii_lowercase(), c.id.clone()));
        }
        unlink(c, &mut st);
        marks.extend(leave_or_kill(c, &mut st));
    }
    remote::mark_all(marks);
    note_released(&owned);
    chats.len()
}

/// 잠금 밖 — 장부에서 정말 놓인(남은 스트림 없음) 대화만 그 놓인 시각으로 적는다.
fn note_released(owned: &[(Cli, String, String)]) {
    if owned.is_empty() {
        return;
    }
    let rows = crate::agent_state::conversation_links();
    let marks: Vec<released::Mark> = owned
        .iter()
        .filter_map(|(cli, conv, chat)| {
            let r = crate::agent_state::convo::row_of(&rows, cli_name(*cli), conv)?;
            let at = r.released_at.filter(|_| r.streams.is_empty())?;
            Some(released::Mark { conv: conv.clone(), chat: chat.clone(), at })
        })
        .collect();
    released::note(&marks, crate::agent_signal::now_ms());
}

/// 프로젝트 시작 화면의 남은 원격 채팅 실행 줄 — 장부 파일을 읽는다(블로킹).
pub(crate) fn remote_runs(alias: &str, folder: &str) -> Vec<Value> {
    remote::runs_for(alias, folder)
}

/// 터미널로 이어 열기 전 — 그 원격 대화에 남은 채팅 실행이 있나(장부 파일을 읽는다 · 블로킹).
pub(crate) fn remote_conv_left(alias: &str, cli: &str, conv: &str) -> bool {
    remote::conv_left(alias, cli, conv)
}

/// 지난 대화 목록 — 그 호스트에 남은 채팅 실행의 `(CLI, 대화)`(장부 파일을 읽는다 · 블로킹).
pub(crate) fn remote_left_convs(alias: &str) -> Vec<(String, String)> {
    remote::left_convs(alias)
}

pub(crate) fn live_count() -> usize {
    lock(&TABLE).chats.len()
}

/// 순수 — 서버를 붙잡는 턴(`serve::Busy`): 모델 · 도구가 도는 턴만. 권한 카드를 기다리는 턴은 사람이 없으면 끝나지 않아 세지 않고(떼어 둔 TTL 도
/// 그 항목을 닫는다 — [`expire`] · 원격이면 남긴다) · 띄우는 중 · 백그라운드만 남은 타일도 세지 않는다.
fn holds_server(status: Status, has_pending: bool) -> bool {
    status == Status::Running && !has_pending
}

/// 도는 턴 수 — 표 잠금은 사본만, 항목 잠금은 하나씩(표 → 항목 순서).
/// 원격 턴은 붙어 있거나 자동 다시 붙기가 도는 동안만 센다 — 사람의 답을 기다리며 멈춘 끊김은 서버를 붙잡지 않는다(창이 없으면 TTL 이 닫는다).
pub(crate) fn running_turns() -> usize {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    chats
        .iter()
        .filter(|c| {
            let st = lock(&c.st);
            holds_server(st.core.status(), st.core.has_pending()) && !st.remote.as_ref().is_some_and(remote::Side::parked)
        })
        .count()
}

/// 자원 모니터의 뿌리 `(채팅 id, 산 CLI pid)` — 표 잠금은 사본만, 항목 잠금은 하나씩 손잡이 복사만(표 → 항목 순서). 끝난 프로세스는 뺀다.
pub(crate) fn live_pids() -> Vec<(String, u32)> {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    chats
        .into_iter()
        .filter_map(|c| {
            let job = lock(&c.st).core.job()?;
            job.running_pid().map(|pid| (c.id.clone(), pid))
        })
        .collect()
}

/// ms · 0 = [`DETACH_TTL`].
static TTL_OVERRIDE_MS: AtomicU64 = AtomicU64::new(0);

fn ttl() -> Duration {
    match TTL_OVERRIDE_MS.load(Ordering::SeqCst) {
        0 => DETACH_TTL,
        ms => Duration::from_millis(ms),
    }
}

#[cfg(test)]
pub(crate) fn set_detach_ttl_for_test(d: Option<Duration>) {
    TTL_OVERRIDE_MS.store(d.map_or(0, |d| d.as_millis().max(1) as u64), Ordering::SeqCst);
    wake_reaper();
}

/// 도는 턴 · 살아 있는 백그라운드 에이전트는 끝까지 두지만, 사람이 없어 끝날 수 없는 권한 요청을 기다리는 항목은 TTL 에 닫는다.
/// 원격 길이 끊긴 항목도 TTL 에 닫는다 — 턴을 볼 수 없다(닫기의 kill 이 닿지 않으면 장부의 `killPending` 이 다음 접속에서 끈다).
/// 닫을 때 턴이 도는 · 답을 기다리는 원격 실행은 끄지 않고 남긴다([`remote::leave`]).
fn expire(now: Instant) -> (usize, Option<Instant>) {
    let ttl = ttl();
    let mut t = lock(&TABLE);
    let mut next: Option<Instant> = None;
    let mut doomed = Vec::new();
    for (id, c) in &t.chats {
        let st = lock(&c.st);
        let Some(at) = st.detached else { continue };
        let due = at + ttl;
        if due > now {
            next = Some(next.map_or(due, |n| n.min(due)));
        } else if (st.core.status() == Status::Running || bg_agents(&st)) && !st.core.has_pending() && !st.remote.as_ref().is_some_and(remote::Side::detached) {
            let again = now + Duration::from_secs(1);
            next = Some(next.map_or(again, |n| n.min(again)));
        } else {
            doomed.push(id.clone());
        }
    }
    let gone: Vec<Arc<ChatTile>> = doomed.iter().filter_map(|id| t.chats.remove(id)).collect();
    drop(t);
    for c in &gone {
        crate::chat_token::forget(&c.id);
        let mut st = lock(&c.st);
        unlink(c, &mut st);
        let left = leave_or_kill(c, &mut st);
        drop(st);
        if let Some(l) = left {
            l.mark_soon();
        }
    }
    (gone.len(), next)
}

static REAPER: LazyLock<(Mutex<bool>, Condvar)> = LazyLock::new(|| (Mutex::new(false), Condvar::new()));

/// 시계 스레드 하나 — 깨우면 곧바로, 아니면 가장 이른 시한에 다시 본다.
fn wake_reaper() {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        std::thread::spawn(|| loop {
            let (gone, next) = expire(Instant::now());
            if gone > 0 {
                log::line(format!("chat tile: closed {gone} detached tile(s) after the {} s grace", ttl().as_secs()));
            }
            let (m, cv) = &*REAPER;
            let mut woke = lock(m);
            if !*woke {
                let wait = next.map_or(Duration::from_secs(3600), |n| n.saturating_duration_since(Instant::now()));
                woke = cv.wait_timeout(woke, wait).unwrap_or_else(|e| e.into_inner()).0;
            }
            *woke = false;
        });
    });
    let (m, cv) = &*REAPER;
    *lock(m) = true;
    cv.notify_all();
}

// ---------------------------------------------------------------------------
// 시험 — 가짜 CLI
// ---------------------------------------------------------------------------

/// 모델을 부르지 않는 가짜 CLI.
#[cfg(test)]
pub(crate) struct FakeCli {
    pub exe: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub root: PathBuf,
    /// `None` = Aynx MCP 없음(토큰을 뽑지 않는다).
    pub mcp_port: Option<u16>,
    /// `(에이전트 id, 루트)`
    pub conv_roots: Vec<(&'static str, PathBuf)>,
    /// 저장된 설정 대신 쓰는 외부 MCP 목록.
    pub servers: Vec<crate::agent_mcp::McpServer>,
}

#[cfg(test)]
static FAKE: Mutex<Option<FakeCli>> = Mutex::new(None);
#[cfg(test)]
static TEST_ENABLED: Mutex<Option<bool>> = Mutex::new(None);
/// 가짜로 바꾸기 전의 실행 인자.
#[cfg(test)]
static TEST_ARGV: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[cfg(test)]
pub(crate) fn set_fake_for_test(f: Option<FakeCli>) {
    *lock(&FAKE) = f;
}

#[cfg(test)]
pub(crate) fn set_enabled_for_test(on: Option<bool>) {
    *lock(&TEST_ENABLED) = on;
}

/// 다른 표의 통합 시험(메신저 다리)이 쓰는 채팅 타일 가짜 CLI(`tests::fake_tile_cli`) — 실제 설정과 무관하게 채팅 타일을 켠다.
#[cfg(test)]
pub(crate) fn tile_fake_for_test(root: &Path, cli: &str, env: Vec<(String, String)>) {
    let mut env = env;
    env.push((tests::TILE_FAKE_ENV.into(), cli.into()));
    set_fake_for_test(Some(FakeCli {
        exe: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
        args: [tests::TILE_FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
        env,
        root: root.to_path_buf(),
        mcp_port: None,
        conv_roots: Vec::new(),
        servers: Vec::new(),
    }));
    set_enabled_for_test(Some(true));
}

#[cfg(test)]
fn note_argv_for_test(a: &[String]) {
    *lock(&TEST_ARGV) = a.to_vec();
}

#[cfg(test)]
pub(crate) fn argv_for_test() -> Vec<String> {
    lock(&TEST_ARGV).clone()
}
