//! 사이드 채팅 — 채팅 사이드 독의 백엔드. 어댑터([`claude`] · [`codex`] · [`agy`])는 순수하다 — 프로세스를 띄우지 않고 파일 · 환경을 읽지 않는다
//! (docs/log/2026-10-23-side-chat-v2-design.md).
//!
//! **stdin 에 닿는 입력은 사람 글 · 결정과 서버의 고정 방 깨움뿐**(→ docs/invariants.md 전문 4) — 어댑터가 스스로 짓는 줄은 악수 · CLI 가 물은 것에 대한
//! 고정 답(모르는 요청 거절 · 대화형 도구 거절) · 채팅 타일의 목록 읽기(Codex `skills/list` — 악수 끝 한 번) · 사람이 연 MCP 상태 읽기의 다음 쪽
//! (Codex `mcpServerStatus/list`) · agy 의 악수 · 세션 열기/잇기(서버가 준 Aynx 세션 서버 · 외부 서버 · 사이드 채팅 지침을 싣는다) · 띄울 때의 모델 · 강도 · 모드 지정(사람이 고른 · 물려받은 값 ·
//! 사이드 채팅은 늘 `default`) · 모르는 요청 거절 · 끊기 때 대기 카드의 `cancelled` 답 · agy 사이드 채팅의 고정 규칙 둘([`agy_side`] — Aynx 읽기 목록 허용 ·
//! 싣지 않은 서버 · 파일 읽기/검색 밖 비-MCP 도구 거절)뿐이고, 사람 글은 [`Adapter::encode_user`] · 결정은 [`Adapter::encode_decision`] 으로만 든다(채팅 타일 · 사이드 채팅은 더해
//! 사람이 부른 압축 [`Adapter::encode_compact`] · MCP 상태 읽기 [`Adapter::encode_mcp_status`] · 모델 메뉴의 설정 읽기 [`Adapter::encode_cli_settings`] ·
//! 속도 등급 [`Adapter::encode_set_tier`](stdin 없음), 채팅 타일은 또 사람의 칩
//! [`Adapter::encode_set_perm_mode`] · [`Adapter::encode_set_collab_mode`] · 자동 압축 기준 [`Adapter::encode_set_compact_at`] · 늘 허용 · 질문 답 [`Adapter::encode_tile_answer`] · 되감기 [`Adapter::encode_rewind`] ·
//! 검토 [`Adapter::encode_review`] · 목표 [`Adapter::encode_goal`] · 모델 되돌리기 [`Adapter::encode_model_default`] ·
//! 백그라운드 작업 멈추기 [`Adapter::encode_stop_task`]).
//! 맥락 사용량 · MCP 상태 · 목표 상태 · 작업 진행 · 백그라운드 목록은 CLI 가 알린 줄에서 받기만 한다.
//! 권한 결정은 사람의 그 자리 결정, 또는 사람이 그 채팅에 정한 모드 · 허용 목록([`perm`])에 따라 세션 서버가 대신 낸 **허용**이다(agy 사이드 채팅은
//! 그 앞에서 [`agy_side`] 의 고정 규칙 둘이 모드와 무관하게 허용 · 거절한다).
//! 사람이 그 글에 붙인 그림(첨부 자리 안의 파일만 · 서버가 본다)도 그 사람 글의 일부로 같은 줄에 든다.

pub(crate) mod personas;
pub(crate) mod room;
pub mod store;

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod agy;
pub(crate) mod agy_producer;
pub(crate) mod agy_side;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod claude;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod codex;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod event;
pub(crate) mod guard;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod task_out;
pub(crate) mod perm;
mod speed;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_agy;
#[cfg(test)]
mod tests_agy_side;
#[cfg(test)]
mod tests_tasks;
#[cfg(test)]
mod tests_tasks_codex;
#[cfg(test)]
mod tests_steer;

#[cfg_attr(not(test), allow(unused_imports))]
pub(crate) use event::{Cli, Decision, Ev, Step, UserImage};

/// 답변 지침(모델이 읽는 고정 글 · 사이드 채팅의 두 CLI 공용 · 직업 · OS 를 가정하지 않는 범용 글). 프로듀서 채팅에는 싣지 않는다.
pub(crate) const ANSWER_GUIDE: &str = "\
Answering (Aynx side chat):
- Lead with the answer, then explain only as far as it helps.
- Keep it concise and well structured: short paragraphs, lists when there are several items, no filler preamble, no restating the question, no closing summary.
- Put code, commands, file paths and configuration in fenced code blocks with a language tag.
- Before recommending anything destructive or hard to undo, say what it changes.
- When a session is linked to this chat, base the answer on what it shows and quote only the relevant lines.
- If the request is ambiguous, ask one short clarifying question instead of guessing; if you are unsure, say so.";

pub(crate) fn fixed_guide() -> String {
    format!("{ANSWER_GUIDE}\n\n{SEARCH_GUIDE}")
}

/// Codex 사이드 채팅의 `developerInstructions` — 상한은 Claude 지침 파일과 같아야 한다.
pub(crate) fn codex_instructions(person: Option<&str>) -> String {
    let mut out = fixed_guide();
    let Some(p) = person.map(str::trim).filter(|p| !p.is_empty()) else {
        return out;
    };
    let mut body = crate::orchestration::spawn::sanitize_text(p);
    let max = crate::orchestration::turn::INSTRUCTIONS_DOC_MAX;
    let cut = body.len() > max;
    if cut {
        let mut end = max;
        while !body.is_char_boundary(end) {
            end -= 1;
        }
        body.truncate(end);
    }
    out.push_str("\n\nSide chat instructions (from the person):\n");
    out.push_str(&body);
    if cut {
        out.push_str("\n\n(truncated)");
    }
    out
}

/// 웹 검색 지침(모델이 읽는 고정 글 · 사이드 채팅의 두 CLI 공용). 도구 이름을 부르지 않는다 — 두 CLI 의 검색 도구가 다르다.
pub(crate) const SEARCH_GUIDE: &str = "\
Web search (Aynx side chat):
- For facts that may be recent, changing or uncertain (versions, releases, prices, news, APIs, schedules), search the web instead of answering from memory.
- Use several short, focused queries and cross-check the results rather than trusting a single one.
- Prefer primary and official sources (vendor docs, release notes, standards, original announcements) and confirm a specific detail there before stating it.
- Open the relevant pages to confirm details instead of relying on search snippets alone.
- Cite each source in parentheses right after the sentence (or at the end of the paragraph) it supports, as a Markdown link named after the site or document, e.g. Tauri 2 supports channels ([Tauri docs](https://v2.tauri.app/)). Put several sources in one pair of parentheses, separated by commas: ([A](url1), [B](url2)).
- Link a word itself only when the link is what you are talking about (a download page, a repository the person asked for).
- When it matters, say which date or version the information refers to.
- If sources disagree or you could not confirm something, say so plainly.
- Answer in the language the person writes in.";

/// 어댑터들의 같은 얼굴. 오류 값은 프런트가 받는 짧은 낱말(`not-ready` · `no-turn` · `bad-model` · `bad-effort` · `unknown-request` · `bad-mode` ·
/// `bad-answer` · `no-session-allow` · `turn-running` · `bad-skill` · `unsupported` · `rewind-running` · `bad-anchor` · `bad-tier` · `no-such-task` · `turn-held`)이다.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) trait Adapter: Send {
    fn cli(&self) -> Cli;
    fn handshake(&mut self) -> Vec<String>;
    fn on_line(&mut self, line: &str) -> Step;
    /// 출력 공백이 길어진 채팅의 속도 표시를 일시정지한다.
    fn speed_idle(&mut self) -> Option<Ev> {
        None
    }
    /// `client_id` 는 프런트의 낙관 표시 id — 받아들여지면 `userAccepted{clientId}` 로 돌아온다.
    fn encode_user(&mut self, text: &str, images: &[UserImage], client_id: Option<&str>) -> Result<Step, &'static str>;
    fn encode_interrupt(&mut self) -> Result<Step, &'static str>;
    fn encode_set_model(&mut self, model: &str) -> Result<Step, &'static str>;
    /// 다시 띄우지 않는다.
    fn encode_set_effort(&mut self, effort: Option<&str>) -> Result<Step, &'static str>;
    fn encode_decision(&mut self, request_id: &str, decision: Decision, message: Option<&str>) -> Result<Step, &'static str>;
    /// 채팅 타일만 — 기본 몸 `Err("unsupported")`. 사이드 채팅 · 프로듀서 어댑터(같은 타입의 `tile: false`)와 `ProducerGuard` 는 이 몸을 쓴다.
    fn encode_set_perm_mode(&mut self, _mode: &str) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만(Codex) — 사람이 고른 작업 모드(`default` | `plan`). 권한 축은 건드리지 않는다. 답은 `Ev::CliCollab`.
    fn encode_set_collab_mode(&mut self, _mode: &str) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — [이 대화에서 늘 허용] · 질문 답. 무엇을 실을지는 어댑터가 제 대기 장부에서 고른다(프런트가 보낸 글자를 믿지 않는다). 오류면 대기에서 빼지 않는다.
    fn encode_tile_answer(&mut self, _request_id: &str, _answer: event::TileAnswer<'_>) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일 · 사이드 채팅 — 사람이 부른 맥락 압축. 턴 중 · 보낸 글이 아직 턴을 열지 않았으면 `Err("turn-running")`.
    fn encode_compact(&mut self, _instructions: Option<&str>) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 사람이 부른 되감기(미리 보기 · 실행). 답은 `Ev::Rewind` 로. `last_seen` = 서버가 기록에서 읽은 현재 갈래의 마지막 사람 말(Claude 대화 되감기만 쓴다).
    /// 턴 중 · 보낸 글이 아직 턴을 열지 않았으면 `Err("turn-running")` · 답을 기다리는 되감기가 있으면 `Err("rewind-running")`.
    fn encode_rewind(&mut self, _anchor: &str, _scope: &str, _dry_run: bool, _last_seen: Option<&str>) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 다음 `encode_user` 가 실을 스킬(이름 → 경로는 어댑터의 목록에서). stdin 을 짓지 않는다. 모르는 이름 `Err("bad-skill")`.
    fn encode_tile_skills(&mut self, _names: &[String]) -> Result<(), &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 사람이 고른 검토(Codex). 턴 중 · 보낸 글이 아직 턴을 열지 않았으면 `Err("turn-running")`.
    fn encode_review(&mut self, _target: &event::ReviewTarget) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 사람이 정한 · 멈춘 · 이어 간 · 지운 목표(Codex). `origin:"user"` 는 이 몸에서만 싣는다.
    fn encode_goal(&mut self, _action: &event::GoalAction<'_>) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일 · 사이드 채팅 — 다음 턴부터의 속도 등급(Codex · `None` = CLI 기본). stdin 을 짓지 않는다. 그 모델의 목록 밖이면 `Err("bad-tier")`.
    fn encode_set_tier(&mut self, _tier: Option<&str>) -> Result<(), &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만(Claude) — CLI 자신의 자동 압축 기준(모델 창의 `pct` % · `None` = CLI 기본)을 도는 CLI 에 싣는다. 턴 중에도 받는다.
    /// Codex 는 도는 app-server 에서 바꿀 길이 없어 서버가 다시 띄운다(`Err("unsupported")`).
    fn encode_set_compact_at(&mut self, _pct: Option<u8>) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일 · 사이드 채팅 — 사람이 연 MCP 상태 풍선의 읽기 한 번. 답은 `Ev::McpStatus{source:"list"}` 로.
    fn encode_mcp_status(&mut self) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 사람이 누른 Default: 이 대화의 처음 모델(서버가 기억한 것)을 이름으로 다시 지정하고 고르지 않은 상태로 돌아간다.
    /// CLI 가 그 모델이 됐음을 확인하면 `Ev::CliDefault` 를 낸다(Claude = `set_model` 의 답 · Codex = 다음 턴의 `thread/settings/updated` 또는 이미 그 모델).
    fn encode_model_default(&mut self, _model: &str) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일 · 사이드 채팅(Claude) — 사람이 연 모델 메뉴의 설정 읽기 한 번. 답은 `Ev::CliDefault`(실효 모델 · 강도 낱말)로 · 모르면 사건 없음.
    fn encode_cli_settings(&mut self) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 사람이 누른 백그라운드 작업 [중지] 한 번. 어댑터가 아는 지금 목록 밖의 id 는 `Err("no-such-task")`.
    fn encode_stop_task(&mut self, _task_id: &str) -> Result<Step, &'static str> {
        Err("unsupported")
    }
    /// 채팅 타일만 — 셸 작업 하나의 출력 출처(사람이 연 상세 카드의 당김 op 만 묻는다). 읽기만 — stdin · 사건을 짓지 않는다.
    fn task_output(&self, _task_id: &str) -> task_out::TaskOutput {
        task_out::TaskOutput::Unsupported
    }
    /// 채팅 타일만 — 지금 `encode_user` 하면 그 글이 새 턴을 여는지 · 도는 턴에 끼는지 · 끼울 수 없는 턴인지. 사이드 채팅 · 프로듀서는 묻지 않는다.
    fn steer(&self) -> event::Steer {
        event::Steer::Idle
    }
    /// 채팅 타일의 원격 다시 붙기 — 앞 주인이 이미 답한 요청을 대기에서 조용히 뺀다(stdin · 사건 없음). 뺐으면 `true`.
    fn forget_request(&mut self, _request_id: &str) -> bool {
        false
    }
    /// 채팅 타일의 원격 다시 붙기 — 이 뒤로 짓는 요청 id 를 `generation` 번째 다시 붙기의 칸으로 띄운다(앞 주인들의 id 와 겹치지 않게).
    fn rejoined(&mut self, _generation: u32) {}
    fn close_pending(&mut self) -> Vec<Ev>;
    fn dropped(&self) -> event::Dropped;
}

/// 다시 붙기 세대의 요청 번호 칸 — 세대마다 2^32 개(JSON 정수 2^53 안).
pub(crate) fn rejoin_seq(seq: u64, generation: u32) -> u64 {
    seq.max((u64::from(generation.min(0xF_FFFF)) + 1) << 32)
}
