//! 에이전트 대화 목록 — 에이전트 CLI 가 남긴 지난 대화를 프로젝트 · 워크트리별로 보여 주고 재개 · 분기(포크) 명령을 짓는다 (docs/log/2026-09-26-agent-sessions.md).
//! 화면의 단어는 "대화"다. 코드 이름 `agent_sessions` 는 CLI 들이 스스로를 "session" 이라 부르는 말 그대로 둔다.
//! 대화 파일은 90 MB 까지 자라므로 통째로 읽지 않는다 — 앞과 꼬리만 읽고 `(경로, mtime, 크기)` 캐시에 둔다.
//! 묶기 비교는 `crate::worktree::comparable` 한 벌이다 — OS 분기가 없다.
//! Codex 는 표본이 턴을 못 본 대화(0.172 페이지형)를 로컬 상태 DB(`codex_state`)의 증거 · 이름 · 저장된 제목 · 첫 말로 받는다 — 원격 목록은 표본만 본다.
//!
//! ## 개인정보 — 제목은 화면에만
//!
//! 첫 프롬프트는 사용자가 친 글자라 화면으로만 간다 — MCP · 로그 · 설정 파일에 싣지 않고, 이 모듈의 자료형은 `Debug` 를 파생하지 않는다.
//! 본문 · 도구 출력 · `last-prompt` 는 파싱 중에도 담지 않는다 — 첫 프롬프트 한 줄을 자를 때까지만 손에 든다.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::i18n::tr;

const TITLE_MAX_CHARS: usize = 80;
/// 제목(`ai-title`)은 주기적으로 다시 적혀 꼬리 64 KB 면 찾는다.
const TAIL_BYTES: u64 = 64 * 1024;
/// 앞 읽기가 줄 가운데서 끝났을 때 그 줄의 끝을 찾아 더 읽는 상한 — 그림 몇 장을 붙인 첫 말이 들어갈 만큼.
const HEAD_LINE_EXTRA_MAX: u64 = 4 * 1024 * 1024;
const MAX_FILES_PER_AGENT: usize = 600;
const MAX_CWDS: usize = 256;
const LIMIT_DEFAULT: usize = 50;
const LIMIT_MAX: usize = 500;
const OTHERS_MAX: usize = 100;
const INDEX_TAIL_BYTES: u64 = 1024 * 1024;
/// 꼬리 창에 모델 줄이 없을 때(끝의 큰 첨부 · 도구 출력 줄) 그 앞을 거슬러 읽는 상한 — 최근 200개 실측에서 마지막 모델 줄은
/// Claude 200 KB · Codex 3.4 MB 안에 있었다. 못 찾으면 앞 창의 값으로 둔다.
const LAST_PICK_SCAN_MAX: u64 = 4 * 1024 * 1024;
const LAST_PICK_WINDOW: u64 = 256 * 1024;
const CACHE_MAX: usize = 8192;

// ── 에이전트 표 — 에이전트마다 다른 것은 여기에만 있다 ──

pub(crate) struct Chunk {
    /// Claude 는 이것이 대화 id 다.
    pub(crate) stem: String,
    pub(crate) head: Vec<Value>,
    /// 앞과 겹치지 않는다(파일이 작으면 비어 있다).
    pub(crate) tail: Vec<Value>,
}

/// `Debug` 없음(모듈 머리말 "개인정보").
#[derive(Clone, Default)]
pub(crate) struct Parsed {
    pub(crate) id: String,
    /// 기록된 시작 cwd.
    pub(crate) cwd: String,
    branch: Option<String>,
    custom_title: Option<String>,
    ai_title: Option<String>,
    prompt: Option<String>,
    started_at: Option<i64>,
    model: Option<String>,
    /// `model` 과 같은 줄의 추론 강도(Claude 답 줄 `effort` · Codex `turn_context.effort`) — 없으면 CLI 기본.
    effort: Option<String>,
    forked_from: Option<String>,
    /// 첫 사람 자리의 말이 프로듀서 지침 머리글이다(갈라 온 Codex 프로듀서) — 제목은 갈라 온 대화의 것([`inherit_fork_titles`]).
    briefed: bool,
    /// 표본(앞 · 꼬리)에서 대화를 봤다(Codex = 턴 줄). 거짓인 Codex 메타는 상태 DB 의 증거가 있어야 목록에 선다([`admitted`]).
    turns: bool,
}

impl Parsed {
    pub(crate) fn sampled_turns(&self) -> bool {
        self.turns
    }
}

pub(crate) enum Layout {
    /// Claude — `projects/<슬러그>/<id>.jsonl`. 하위 폴더(서브에이전트)는 보지 않는다.
    DirPerProject,
    /// Codex — `sessions/YYYY/MM/DD/rollout-….jsonl`. 이름 순이 곧 시작 순이다.
    DateTree,
    /// Antigravity — `brain/<id>/…/transcript_full.jsonl` + 요약 DB([`agy`]). 로컬 지난 대화 목록 · 사용량에 오른다.
    BrainDir,
}

pub(crate) enum SessionSource {
    JsonlFiles {
        layout: Layout,
        head_bytes: u64,
        /// 대화가 아니면(빈 대화 · 사이드체인 · 비대화형) `None`. Codex 는 메타만 맞으면 `Some` 이고 턴을 봤는지는
        /// [`Parsed::sampled_turns`] — 상태 DB 가 없는 쪽(원격)은 그것이 참인 것만 받는다.
        parse: fn(&Chunk) -> Option<Parsed>,
        /// 목록의 `model` · `effort` 를 싣는 줄 — 꼬리 창에 없으면 거슬러 읽는다([`scan_back`]).
        last: Option<&'static LastPick>,
    },
}

/// 한 줄의 (모델, 강도).
type ModelEffort = (String, Option<String>);

/// 모델 · 강도를 함께 싣는 기록 줄(Claude 답 줄 · Codex `turn_context`).
pub(crate) struct LastPick {
    /// 이 글자가 없는 줄(큰 첨부 · 도구 출력)은 JSON 으로 풀지 않는다 — 두 CLI 모두 빈칸 없는 JSON 을 쓴다.
    pub(crate) needle: &'static str,
    pub(crate) pick: fn(&Value) -> Option<ModelEffort>,
}

const CLAUDE_PICK: LastPick = LastPick { needle: "\"type\":\"assistant\"", pick: claude_pick };
const CODEX_PICK: LastPick = LastPick { needle: "\"type\":\"turn_context\"", pick: codex_pick };

type CustomTitles = fn(&Path) -> HashMap<String, String>;
/// 루트와 id 들 → 받아들인 상태 DB 행(cwd 대조는 파일마다 [`admitted`] 가 한다) — 훑기 한 번에 한 번 부른다.
type StateRows = fn(&Path, &[&str]) -> HashMap<String, codex_state::ThreadRow>;

/// 지난 대화를 남기는 에이전트 CLI 하나 — 에이전트를 더하는 자리는 이 표 한 줄이다.
pub(crate) struct SessionTarget {
    /// 안정 id — `agent_hooks::TARGETS` · `pane-icons.ts` 의 `aiIconName` 과 같은 글자.
    pub id: &'static str,
    /// 제품 이름이라 번역하지 않는다.
    pub display: &'static str,
    pub(crate) roots: fn() -> Vec<PathBuf>,
    pub(crate) source: SessionSource,
    /// 명령 줄에 들어가는 값이라 이 모양이 아니면 명령을 짓지 않는다.
    pub(crate) id_ok: fn(&str) -> bool,
    pub(crate) resume_argv: fn(&str) -> Vec<String>,
    pub(crate) fork_argv: Option<fn(&str) -> Vec<String>>,
    custom_titles: Option<CustomTitles>,
    /// 로컬 목록 · 제목만 — 원격 목록은 부르지 않는다.
    state_rows: Option<StateRows>,
    pub(crate) usage: Option<crate::agent_usage::UsageSource>,
    pub(crate) limits: crate::agent_usage::LimitSource,
    pub(crate) transcript: crate::agent_transcript::LineEvents,
    pub(crate) rename: Option<rename::Rename>,
    pub(crate) delete: Option<delete::Delete>,
}

fn claude_roots() -> Vec<PathBuf> {
    let base = match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        Some(d) => PathBuf::from(d),
        None => match dirs::home_dir() {
            Some(h) => h.join(".claude"),
            None => return Vec::new(),
        },
    };
    vec![base.join("projects")]
}

/// 보관함(`archived_sessions`)은 보지 않는다.
fn codex_roots() -> Vec<PathBuf> {
    let base = match std::env::var_os("CODEX_HOME").filter(|v| !v.is_empty()) {
        Some(d) => PathBuf::from(d),
        None => match dirs::home_dir() {
            Some(h) => h.join(".codex"),
            None => return Vec::new(),
        },
    };
    vec![base.join("sessions")]
}

fn claude_resume(id: &str) -> Vec<String> {
    vec!["claude".into(), "--resume".into(), id.into()]
}

fn claude_fork(id: &str) -> Vec<String> {
    vec![
        "claude".into(),
        "--resume".into(),
        id.into(),
        "--fork-session".into(),
    ]
}

fn codex_resume(id: &str) -> Vec<String> {
    vec!["codex".into(), "resume".into(), id.into()]
}

fn codex_fork(id: &str) -> Vec<String> {
    vec!["codex".into(), "fork".into(), id.into()]
}

pub(crate) const TARGETS: &[SessionTarget] = &[
    SessionTarget {
        id: "claude",
        display: "Claude Code",
        roots: claude_roots,
        source: SessionSource::JsonlFiles {
            layout: Layout::DirPerProject,
            head_bytes: 64 * 1024,
            parse: claude_parse,
            last: Some(&CLAUDE_PICK),
        },
        id_ok: uuid_shape,
        resume_argv: claude_resume,
        fork_argv: Some(claude_fork),
        custom_titles: None,
        state_rows: None,
        usage: Some(crate::agent_usage::CLAUDE_USAGE),
        limits: crate::agent_usage::LimitSource::HelperFile,
        transcript: crate::agent_transcript::claude_events,
        rename: Some(rename::claude_rename),
        delete: Some(delete::claude_delete),
    },
    SessionTarget {
        id: "codex",
        display: "Codex",
        roots: codex_roots,
        // 128 KB — 주입된 개발자 지침 · AGENTS.md 뒤에 첫 프롬프트가 온다.
        source: SessionSource::JsonlFiles {
            layout: Layout::DateTree,
            head_bytes: 128 * 1024,
            parse: codex_sample,
            last: Some(&CODEX_PICK),
        },
        id_ok: uuid_shape,
        resume_argv: codex_resume,
        fork_argv: Some(codex_fork),
        custom_titles: Some(codex_custom_titles),
        state_rows: Some(codex_state::rows),
        usage: Some(crate::agent_usage::CODEX_USAGE),
        limits: crate::agent_usage::LimitSource::RolloutTail,
        transcript: crate::agent_transcript::codex_events,
        rename: Some(rename::codex_rename),
        delete: Some(delete::codex_delete),
    },
];

/// 원격 · 훅 표([`TARGETS`]) 밖의 로컬 CLI(agy) — 로컬 지난 대화 목록 · 재개 · 기록 보기 · 지우기 · 로컬 사용량 · 한도를 지원한다.
/// CLI 포크 명령 · 이름 바꾸기 · 원격 목록은 없다(분기는 채팅 타일의 ACP `session/fork` 로만).
pub(crate) const AGY: SessionTarget = SessionTarget {
    id: "agy",
    display: "Antigravity",
    roots: agy::roots,
    source: SessionSource::JsonlFiles {
        layout: Layout::BrainDir,
        head_bytes: 64 * 1024,
        parse: agy::parse,
        last: None,
    },
    id_ok: uuid_shape,
    resume_argv: agy::resume_argv,
    fork_argv: None,
    custom_titles: None,
    state_rows: None,
    usage: Some(crate::agent_usage::AGY_USAGE),
    limits: crate::agent_usage::LimitSource::AgyCli,
    transcript: crate::agent_transcript::agy_events,
    rename: None,
    delete: Some(delete::agy_delete),
};

/// `agent_usage` 전용 — `agy` 의 `brain/<uuid>/.system_generated/logs/transcript_full.jsonl` 목록.
pub(crate) fn agy_candidates(root: &Path) -> Vec<FileStamp> {
    agy::candidates(root)
}

/// id 로 찾는 조회(기록 · 잇기 · 제목) — [`AGY`] 도 찾는다. 목록에 오른 대화만 다루는 명령은 [`listed_target`].
pub(crate) fn target(id: &str) -> Result<&'static SessionTarget, String> {
    TARGETS
        .iter()
        .chain(std::iter::once(&AGY))
        .find(|t| t.id == id)
        .ok_or_else(|| tr!(ko: "모르는 에이전트입니다: {id}", en: "Unknown agent: {id}"))
}

/// 지난 대화 목록에 오르는 CLI 만 — 터미널 명령 · 이름 바꾸기 · 지우기 · 원격 · 사용량.
pub(crate) fn listed_target(id: &str) -> Result<&'static SessionTarget, String> {
    TARGETS
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(|| tr!(ko: "모르는 에이전트입니다: {id}", en: "Unknown agent: {id}"))
}

// ── 공용 판정 ──

/// 훅 신호의 `session` 도 이 함수로 거른다(`crate::agent_signal`).
pub(crate) fn uuid_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

pub(crate) fn one_line(s: &str) -> Option<String> {
    let joined = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.is_empty() {
        return None;
    }
    if joined.chars().count() <= TITLE_MAX_CHARS {
        return Some(joined);
    }
    let cut: String = joined.chars().take(TITLE_MAX_CHARS).collect();
    Some(format!("{}…", cut.trim_end()))
}

/// 프롬프트 뒤에 도구가 붙인 표식(옵시디언 플러그인의 `<linked_content …>` 등)이 따라올 수 있어 태그처럼 보이는 첫 토막에서 자른다.
fn prompt_title(text: &str) -> Option<String> {
    let b = text.as_bytes();
    let cut = (0..b.len())
        .find(|&i| {
            b[i] == b'<'
                && b.get(i + 1)
                    .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        })
        .unwrap_or(b.len());
    let head = &text[..cut]; // `<` 는 ASCII 라 글자 경계다
    let mut out = String::with_capacity(head.len());
    let mut depth = 0usize;
    for c in head.chars() {
        match c {
            '<' => depth += 1,
            '>' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    one_line(&out)
}

pub(crate) fn str_of(v: &Value) -> Option<&str> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty())
}

/// 강도 낱말만(`high` · `xhigh` · `persistent` …) — 모양이 틀리면 CLI 기본으로 둔다.
fn effort_of(v: &Value) -> Option<String> {
    str_of(v)
        .filter(|e| e.len() <= 32 && e.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .map(str::to_owned)
}

pub(crate) fn ms_of(ts: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(ts.as_str()?)
        .ok()
        .map(|d| d.timestamp_millis())
}

fn branch_of(v: &Value) -> Option<String> {
    str_of(v).filter(|b| *b != "HEAD").map(str::to_owned)
}

// ── Claude Code ──

// 폴더 이름(슬러그)은 읽지 않는다 — 손실 변환(`a.b` 와 `a-b` 가 같다)이라 파일 안의 `cwd` 로 가른다.

fn claude_prompt(v: &Value) -> Option<String> {
    if v["isMeta"] == true || v["isCompactSummary"] == true || v["isSidechain"] == true {
        return None;
    }
    if let Some(kind) = v["origin"]["kind"].as_str() {
        if kind != "human" {
            return None;
        }
    }
    let content = &v["message"]["content"];
    let text = match content {
        Value::String(s) => s.as_str(),
        Value::Array(parts) => {
            if parts.iter().any(|p| p["type"] == "tool_result") {
                return None;
            }
            parts
                .iter()
                .find(|p| p["type"] == "text")
                .and_then(|p| p["text"].as_str())?
        }
        _ => return None,
    };
    let t = text.trim_start();
    if t.starts_with('<') || t.starts_with("[Request interrupted") || t.starts_with("Caveat:") || app_fixed(t) {
        return None;
    }
    prompt_title(t)
}

/// 모델이 있는 답 줄 — `<synthetic>` 은 모델이 아니다. 강도는 같은 줄의 것.
fn claude_pick(v: &Value) -> Option<ModelEffort> {
    if v["type"] != "assistant" || v["isSidechain"] == true {
        return None;
    }
    let m = str_of(&v["message"]["model"]).filter(|m| !m.starts_with('<'))?;
    Some((m.to_owned(), effort_of(&v["effort"])))
}

fn codex_pick(v: &Value) -> Option<ModelEffort> {
    if v["type"] != "turn_context" {
        return None;
    }
    let m = str_of(&v["payload"]["model"])?;
    Some((m.to_owned(), effort_of(&v["payload"]["effort"])))
}

fn claude_parse(c: &Chunk) -> Option<Parsed> {
    if !uuid_shape(&c.stem) {
        return None;
    }
    let mut p = Parsed {
        id: c.stem.to_ascii_lowercase(),
        ..Default::default()
    };
    let mut convo = false;
    let mut summary: Option<String> = None;
    for (in_head, v) in c
        .head
        .iter()
        .map(|v| (true, v))
        .chain(c.tail.iter().map(|v| (false, v)))
    {
        let ty = v["type"].as_str().unwrap_or("");
        if matches!(ty, "user" | "assistant" | "attachment" | "system") {
            if v["isSidechain"] == true {
                return None;
            }
            if p.cwd.is_empty() {
                if let Some(cwd) = str_of(&v["cwd"]) {
                    p.cwd = cwd.to_owned();
                }
            }
            if p.started_at.is_none() {
                p.started_at = ms_of(&v["timestamp"]);
            }
            if let Some(b) = branch_of(&v["gitBranch"]) {
                p.branch = Some(b);
            }
        }
        match ty {
            "user" => {
                if v["isMeta"] != true {
                    convo = true;
                }
                if in_head && p.prompt.is_none() {
                    p.prompt = claude_prompt(v);
                }
            }
            "assistant" => {
                convo = true;
                if let Some((m, e)) = claude_pick(v) {
                    p.model = Some(m);
                    p.effort = e;
                }
            }
            "ai-title" => {
                if let Some(t) = str_of(&v["aiTitle"]).and_then(one_line) {
                    p.ai_title = Some(t);
                }
            }
            "custom-title" => {
                if let Some(t) = str_of(&v["customTitle"]).and_then(one_line) {
                    p.custom_title = Some(t);
                }
            }
            // 옛 판의 요약 — AI 제목이 없을 때만.
            "summary" => {
                if let Some(t) = str_of(&v["summary"]).and_then(one_line) {
                    summary = Some(t);
                }
            }
            _ => {}
        }
    }
    if !convo || p.cwd.is_empty() {
        return None;
    }
    if p.ai_title.is_none() {
        p.ai_title = summary;
    }
    p.turns = true;
    Some(p)
}

// ── Codex ──

pub(crate) fn codex_injected(text: &str) -> bool {
    let t = text.trim_start();
    t.starts_with('<') || t.starts_with("# AGENTS.md") || t.starts_with("# AGENTS")
}

/// 앱이 사람 자리에 넣은 고정 글(프로듀서 지침 머리글 · 깨움 알림) — 어디에서도 제목이 되지 않는다(기록 보기는 따로 그린다 — `codex_injected` 에 넣지 않는다).
pub(crate) fn app_fixed(text: &str) -> bool {
    let t = text.trim_start();
    producer_brief(t) || t.starts_with(crate::orchestration::wake::PREFIX)
}

pub(crate) fn producer_brief(text: &str) -> bool {
    text.trim_start().starts_with(crate::side_chat::event::BRIEF_OPEN.trim_end())
}

/// 사람 자리 줄의 글(`codex_prompt` 와 같은 두 꼴)
fn codex_user_texts(v: &Value) -> Vec<&str> {
    let pl = &v["payload"];
    match v["type"].as_str() {
        Some("event_msg") if pl["type"] == "user_message" => pl["message"].as_str().into_iter().collect(),
        Some("response_item") if pl["role"] == "user" => pl["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect()).unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// 신형은 `event_msg.user_message`, 페이지형(`paginated`)은 `response_item` 의 `role:"user"` 만 남는다 — 둘 다 본다.
fn codex_prompt(v: &Value) -> Option<String> {
    let pl = &v["payload"];
    match v["type"].as_str()? {
        "event_msg" if pl["type"] == "user_message" => pl["message"]
            .as_str()
            .filter(|t| !codex_injected(t) && !app_fixed(t))
            .and_then(prompt_title),
        "response_item" if pl["role"] == "user" => pl["content"]
            .as_array()?
            .iter()
            .filter_map(|c| c["text"].as_str())
            .find(|t| !t.trim().is_empty() && !codex_injected(t) && !app_fixed(t))
            .and_then(prompt_title),
        _ => None,
    }
}

fn codex_meta(first: &Value) -> Option<&Value> {
    if first["type"] != "session_meta" {
        return None;
    }
    let pl = &first["payload"];
    match &pl["source"] {
        Value::String(s) if s == "exec" => None,
        Value::String(_) | Value::Null => Some(pl),
        _ => None,
    }
}

/// 표본에서 턴을 본 대화만 — 원격 목록 · 시험이 쓰는 옛 판정.
#[cfg(test)]
fn codex_parse(c: &Chunk) -> Option<Parsed> {
    codex_sample(c).filter(|p| p.turns)
}

/// 메타가 맞으면 `Some` — 턴을 봤는지는 `turns`(목록 표 `parse` — [`Parsed::sampled_turns`]).
fn codex_sample(c: &Chunk) -> Option<Parsed> {
    let meta = codex_meta(c.head.first()?)?;
    let id = str_of(&meta["id"])
        .filter(|s| uuid_shape(s))?
        .to_ascii_lowercase();
    let mut p = Parsed {
        id,
        cwd: str_of(&meta["cwd"])?.to_owned(),
        branch: branch_of(&meta["git"]["branch"]),
        started_at: ms_of(&meta["timestamp"]),
        forked_from: str_of(&meta["forked_from_id"])
            .filter(|s| uuid_shape(s))
            .map(str::to_ascii_lowercase),
        ..Default::default()
    };
    for (in_head, v) in c
        .head
        .iter()
        .skip(1)
        .map(|v| (true, v))
        .chain(c.tail.iter().map(|v| (false, v)))
    {
        if v["type"] == "turn_context" {
            p.turns = true;
            if let Some((m, e)) = codex_pick(v) {
                p.model = Some(m);
                p.effort = e;
            }
        } else if in_head && p.prompt.is_none() {
            if !p.briefed && codex_user_texts(v).iter().any(|t| producer_brief(t)) {
                p.briefed = true;
            }
            p.prompt = codex_prompt(v);
        }
    }
    Some(p)
}

/// 나중 줄이 이긴다. `root` 는 `<CODEX_HOME>/sessions` 다.
fn codex_custom_titles(root: &Path) -> HashMap<String, String> {
    let Some(home) = root.parent() else {
        return HashMap::new();
    };
    let Ok(bytes) = read_tail(&home.join("session_index.jsonl"), INDEX_TAIL_BYTES) else {
        return HashMap::new();
    };
    codex_titles_from(&bytes)
}

/// 로컬과 원격이 같은 규칙을 지난다.
pub(crate) fn codex_titles_from(bytes: &[u8]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for v in json_lines(bytes) {
        if let (Some(id), Some(name)) = (
            str_of(&v["id"]),
            str_of(&v["thread_name"]).and_then(one_line),
        ) {
            if uuid_shape(id) {
                out.insert(id.to_ascii_lowercase(), name);
            }
        }
    }
    out
}

// ── 파일 읽기 — 앞과 꼬리만 ──

pub(crate) fn json_lines(buf: &[u8]) -> Vec<Value> {
    buf.split(|b| *b == b'\n')
        .filter(|l| l.iter().any(|b| !b.is_ascii_whitespace()))
        .filter_map(|l| serde_json::from_slice(l).ok())
        .collect()
}

pub(crate) fn read_tail(path: &Path, n: u64) -> std::io::Result<Vec<u8>> {
    let mut f = std::fs::File::open(path)?;
    let size = f.metadata()?.len();
    let start = size.saturating_sub(n);
    f.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::new();
    f.take(n).read_to_end(&mut buf)?;
    if start > 0 {
        let cut = buf
            .iter()
            .position(|b| *b == b'\n')
            .map_or(buf.len(), |i| i + 1);
        buf.drain(..cut);
    }
    Ok(buf)
}

/// 앞이 줄 가운데서 끝나면 그 줄의 끝까지 더 읽는다 — 그림을 붙인 첫 말은 한 줄이 수십~수백 KB 라, 앞이 그 줄을 자르면 목록에서 그 대화가 빠진다.
/// 함께 주는 것은 앞 · 꼬리 창 사이(앞 창 끝 줄 다음 ~ 꼬리 창 첫 온전한 줄) — 사이가 없으면 `None`.
fn read_chunk_gap(path: &Path, head: u64) -> std::io::Result<(Chunk, Option<(u64, u64)>)> {
    let mut f = std::fs::File::open(path)?;
    let size = f.metadata()?.len();
    let mut head_buf = Vec::new();
    (&mut f).take(head).read_to_end(&mut head_buf)?;
    if (head_buf.len() as u64) < size && head_buf.last().is_some_and(|b| *b != b'\n') {
        let mut more = Vec::new();
        let mut piece = [0u8; 64 * 1024];
        while (more.len() as u64) < HEAD_LINE_EXTRA_MAX {
            let n = f.read(&mut piece)?;
            if n == 0 {
                break;
            }
            if let Some(i) = piece[..n].iter().position(|b| *b == b'\n') {
                more.extend_from_slice(&piece[..=i]);
                break;
            }
            more.extend_from_slice(&piece[..n]);
        }
        head_buf.extend_from_slice(&more);
    }
    let head = head_buf.len() as u64;
    let mut tail_buf = None;
    let mut gap = None;
    if size > head {
        // 꼬리는 한 바이트 앞부터 — `chunk_from_parts` 가 꼬리의 첫 줄을 잘린 줄로 보고 버리므로, 꼬리가 줄 첫머리에서 시작하면 온전한 줄 하나를 잃는다.
        let start = size.saturating_sub(TAIL_BYTES).max(head).saturating_sub(1);
        f.seek(SeekFrom::Start(start))?;
        let mut buf = Vec::new();
        (&mut f).take(TAIL_BYTES + 1).read_to_end(&mut buf)?;
        let lo = head_buf.iter().rposition(|b| *b == b'\n').map_or(0, |i| i as u64 + 1);
        let hi = start + buf.iter().position(|b| *b == b'\n').map_or(buf.len(), |i| i + 1) as u64;
        gap = (hi > lo).then_some((lo, hi));
        tail_buf = Some(buf);
    }
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok((chunk_from_parts(stem, head_buf, tail_buf), gap))
}

#[cfg(test)]
fn read_chunk(path: &Path, head: u64) -> std::io::Result<Chunk> {
    read_chunk_gap(path, head).map(|(c, _)| c)
}

/// `[lo, hi)` 를 끝에서부터 창 단위로 거슬러 마지막 모델 줄을 찾는다(`lo` · `hi` 는 줄 첫머리). `max` 바이트를 넘으면 `None`.
/// 창 첫 조각은 앞 줄의 끝이라 다음 창에 붙여 온전한 줄로만 푼다 — 상한에 걸린 조각은 버린다.
fn scan_back(path: &Path, lo: u64, hi: u64, last: &LastPick, max: u64) -> Option<ModelEffort> {
    let mut f = std::fs::File::open(path).ok()?;
    let finder = memchr::memmem::Finder::new(last.needle.as_bytes());
    let floor = lo.max(hi.saturating_sub(max));
    let mut pos = hi;
    let mut carry: Vec<u8> = Vec::new();
    while pos > floor {
        let n = (pos - floor).min(LAST_PICK_WINDOW);
        pos -= n;
        let mut buf = vec![0u8; usize::try_from(n).ok()?];
        f.seek(SeekFrom::Start(pos)).ok()?;
        f.read_exact(&mut buf).ok()?;
        buf.extend_from_slice(&carry);
        let body = if pos > lo {
            match buf.iter().position(|b| *b == b'\n') {
                Some(i) => i + 1,
                None => {
                    carry = buf;
                    continue;
                }
            }
        } else {
            0
        };
        for line in buf[body..].split(|b| *b == b'\n').rev() {
            if finder.find(line).is_none() {
                continue;
            }
            if let Some(r) = serde_json::from_slice::<Value>(line).ok().and_then(|v| (last.pick)(&v)) {
                return Some(r);
            }
        }
        buf.truncate(body);
        carry = buf;
    }
    None
}

/// 원격 — 꼬리 창에 모델 줄이 없으면 원격이 골라 보낸 줄(`tac | grep -m 1` · 없으면 `tail -c | grep | tail -n 1`)로 덮는다. 없으면 앞 창의 값 그대로.
pub(crate) fn with_last_line(mut p: Parsed, c: &Chunk, last: Option<&LastPick>, line: Option<&[u8]>) -> Parsed {
    let (Some(l), Some(bytes)) = (last, line) else { return p };
    if c.tail.iter().any(|v| (l.pick)(v).is_some()) {
        return p;
    }
    let found = bytes
        .split(|b| *b == b'\n')
        .rev()
        .find_map(|x| serde_json::from_slice::<Value>(x).ok().and_then(|v| (l.pick)(&v)));
    if let Some((m, e)) = found {
        p.model = Some(m);
        p.effort = e;
    }
    p
}

/// 꼬리 창에 모델 줄이 없을 때만 거슬러 읽어 덮는다 — 못 찾으면 앞 창의 값 그대로.
fn with_last_pick(mut p: Parsed, c: &Chunk, gap: Option<(u64, u64)>, last: Option<&LastPick>, path: &Path, max: u64) -> Parsed {
    let (Some(l), Some((lo, hi))) = (last, gap) else { return p };
    if c.tail.iter().any(|v| (l.pick)(v).is_some()) {
        return p;
    }
    if let Some((m, e)) = scan_back(path, lo, hi, l, max) {
        p.model = Some(m);
        p.effort = e;
    }
    p
}

/// 로컬 [`read_chunk`] 와 원격(`crate::agent_sessions_remote`)이 같은 다듬기를 지난다.
pub(crate) fn chunk_from_parts(
    stem: String,
    mut head_buf: Vec<u8>,
    tail: Option<Vec<u8>>,
) -> Chunk {
    let mut tail_buf = Vec::new();
    if let Some(mut t) = tail {
        let end = head_buf
            .iter()
            .rposition(|b| *b == b'\n')
            .map_or(0, |i| i + 1);
        head_buf.truncate(end);
        let cut = t
            .iter()
            .position(|b| *b == b'\n')
            .map_or(t.len(), |i| i + 1);
        t.drain(..cut);
        tail_buf = t;
    }
    Chunk {
        stem,
        head: json_lines(&head_buf),
        tail: json_lines(&tail_buf),
    }
}

#[derive(Clone)]
pub(crate) struct FileStamp {
    pub(crate) path: PathBuf,
    pub(crate) mtime_ms: i64,
    pub(crate) size: u64,
}

pub(crate) fn stamp(path: PathBuf) -> Option<FileStamp> {
    let md = std::fs::metadata(&path).ok()?;
    if !md.is_file() {
        return None;
    }
    let mtime_ms = md
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as i64;
    Some(FileStamp {
        path,
        mtime_ms,
        size: md.len(),
    })
}

pub(crate) fn is_jsonl(p: &Path) -> bool {
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("jsonl"))
}

pub(crate) fn entries_desc(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = match std::fs::read_dir(dir) {
        Ok(rd) => rd.filter_map(|e| e.ok().map(|e| e.path())).collect(),
        Err(_) => return Vec::new(),
    };
    v.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    v
}

pub(crate) fn candidates(layout: &Layout, root: &Path) -> Vec<FileStamp> {
    let mut out: Vec<FileStamp> = Vec::new();
    match layout {
        Layout::DirPerProject => {
            // 서브에이전트(`<id>/subagents/…`)는 한 단 더 아래라 여기서 빠진다.
            for dir in entries_desc(root).into_iter().filter(|d| d.is_dir()) {
                out.extend(
                    entries_desc(&dir)
                        .into_iter()
                        .filter(|p| is_jsonl(p))
                        .filter_map(stamp),
                );
            }
        }
        Layout::DateTree => {
            'walk: for y in entries_desc(root).into_iter().filter(|d| d.is_dir()) {
                for m in entries_desc(&y).into_iter().filter(|d| d.is_dir()) {
                    for d in entries_desc(&m).into_iter().filter(|d| d.is_dir()) {
                        for f in entries_desc(&d).into_iter().filter(|p| is_jsonl(p)) {
                            if let Some(s) = stamp(f) {
                                out.push(s);
                            }
                            if out.len() >= MAX_FILES_PER_AGENT * 2 {
                                break 'walk;
                            }
                        }
                    }
                }
            }
        }
        Layout::BrainDir => {}
    }
    out.sort_by_key(|f| std::cmp::Reverse(f.mtime_ms));
    out.truncate(MAX_FILES_PER_AGENT);
    out
}

// ── 캐시 ──

struct CacheEntry {
    mtime_ms: i64,
    size: u64,
    agent: &'static str,
    /// `None` = 대화가 아니다 — 그것도 기억해 다시 읽지 않는다.
    parsed: Option<Arc<Parsed>>,
}

static CACHE: LazyLock<Mutex<HashMap<PathBuf, CacheEntry>>> = LazyLock::new(Default::default);

/// 입출력은 잠금 밖에서 한다.
fn parsed_of(t: &SessionTarget, f: &FileStamp) -> Option<Arc<Parsed>> {
    {
        let cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = cache.get(&f.path) {
            if e.mtime_ms == f.mtime_ms && e.size == f.size && e.agent == t.id {
                return e.parsed.clone();
            }
        }
    }
    let SessionSource::JsonlFiles {
        head_bytes, parse, last, ..
    } = &t.source;
    let parsed = read_chunk_gap(&f.path, *head_bytes)
        .ok()
        .and_then(|(c, gap)| parse(&c).map(|p| with_last_pick(p, &c, gap, *last, &f.path, LAST_PICK_SCAN_MAX)))
        .map(Arc::new);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if cache.len() >= CACHE_MAX {
        cache.clear();
    }
    cache.insert(
        f.path.clone(),
        CacheEntry {
            mtime_ms: f.mtime_ms,
            size: f.size,
            agent: t.id,
            parsed: parsed.clone(),
        },
    );
    parsed
}

// ── 목록 ──

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TitleSource {
    Custom,
    Ai,
    Prompt,
    Fallback,
}

/// `Debug` 없음 — 제목은 사용자 글자일 수 있다.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub agent: &'static str,
    pub id: String,
    pub cwd: String,
    pub branch: Option<String>,
    pub title: String,
    pub title_source: TitleSource,
    pub started_at: Option<i64>,
    /// 마지막 활동(파일 mtime, epoch ms).
    pub updated_at: i64,
    pub model: Option<String>,
    /// `model` 과 같은 기록 줄의 추론 강도 — 채팅 타일로 다시 열 때 그 대화의 값을 잇는다.
    pub effort: Option<String>,
    pub forked_from: Option<String>,
    pub cwd_exists: bool,
    /// 제목을 이을 갈라 온 대화(지침 머리글로 시작한 프로듀서 대화 — 제 제목이 대체 글일 때만) — 화면에 싣지 않는다
    #[serde(skip)]
    inherit: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CwdSessions {
    /// 요청에 받은 글자 그대로.
    pub cwd: String,
    pub exists: bool,
    pub sessions: Vec<AgentSession>,
    pub more: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionList {
    pub groups: Vec<CwdSessions>,
    pub others: Vec<AgentSession>,
    pub others_more: bool,
    /// 상한에 잘린 대화 수(대화의 cwd 마다) — 화면이 범위마다 "더 있음" 을 센다. 후보 파일 상한(`MAX_FILES_PER_AGENT`) 밖은 모른다.
    pub hidden: Vec<HiddenDir>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HiddenDir {
    pub cwd: String,
    pub count: usize,
}

pub(crate) fn record(
    t: &SessionTarget,
    p: &Parsed,
    updated_at: i64,
    custom: Option<&String>,
    cwd_exists: bool,
) -> AgentSession {
    // 지침 머리글로 시작한 갈라 온 대화는 뒤의 사람 말도 제목으로 쓰지 않는다 — 갈라 온 대화의 제목을 잇는다(없으면 대체 글)
    let own = !p.briefed;
    let (title, title_source) = if let Some(c) = custom.or(p.custom_title.as_ref()) {
        (c.clone(), TitleSource::Custom)
    } else if let Some(a) = p.ai_title.as_ref().filter(|_| own) {
        (a.clone(), TitleSource::Ai)
    } else if let Some(pr) = p.prompt.as_ref().filter(|_| own) {
        (pr.clone(), TitleSource::Prompt)
    } else {
        let t = match &p.branch {
            Some(b) => format!("{} · {b}", t.display),
            None => t.display.to_owned(),
        };
        (t, TitleSource::Fallback)
    };
    AgentSession {
        agent: t.id,
        id: p.id.clone(),
        cwd: p.cwd.clone(),
        branch: p.branch.clone(),
        title,
        title_source,
        started_at: p.started_at,
        updated_at,
        model: p.model.clone(),
        effort: p.effort.clone(),
        forked_from: p.forked_from.clone(),
        cwd_exists,
        inherit: p.forked_from.clone().filter(|_| p.briefed && title_source == TitleSource::Fallback),
    }
}

/// 갈라 온 대화를 몇 대까지 거슬러 볼지 — 프로듀서 대화를 다시 갈라 온 대화까지
const FORK_TITLE_DEPTH: u8 = 3;

/// 갈라 온 대화의 제목(대체 글이면 없다)
fn fork_parent_title(t: &'static SessionTarget, roots: &[PathBuf], parent: &str, depth: u8) -> Option<(String, TitleSource)> {
    if depth == 0 {
        return None;
    }
    let path = conversation_file(t, roots, parent).ok()?;
    title_of_depth(t, roots, &path, depth - 1).filter(|(_, src)| *src != TitleSource::Fallback)
}

/// 프로듀서 대화의 제목 = 앨범을 열기 전 그 채팅(갈라 온 대화)의 제목 — 목록에 있으면 그 줄, 없으면 파일을 찾아 읽는다.
fn inherit_fork_titles(sources: &[(&'static SessionTarget, Vec<PathBuf>)], lists: &mut [&mut Vec<AgentSession>]) {
    let mut known: HashMap<(&'static str, String), (String, TitleSource)> = HashMap::new();
    for s in lists.iter().flat_map(|l| l.iter()) {
        if s.inherit.is_none() && s.title_source != TitleSource::Fallback {
            known.insert((s.agent, s.id.clone()), (s.title.clone(), s.title_source));
        }
    }
    for s in lists.iter_mut().flat_map(|l| l.iter_mut()) {
        let Some(parent) = s.inherit.clone() else { continue };
        let got = known.get(&(s.agent, parent.clone())).cloned().or_else(|| {
            let (t, roots) = sources.iter().find(|(t, _)| t.id == s.agent)?;
            fork_parent_title(t, roots, &parent, FORK_TITLE_DEPTH)
        });
        if let Some((title, src)) = got {
            s.title = title;
            s.title_source = src;
        }
    }
}

/// 상태 DB 를 한 번 열어 이 파일들의 행을 모은다 — 같은 id 는 한 번. 표에 `state_rows` 가 없으면 비어 있다.
fn state_rows_of<'a>(
    t: &SessionTarget,
    root: &Path,
    ps: impl Iterator<Item = &'a Parsed>,
) -> HashMap<String, codex_state::ThreadRow> {
    let Some(read) = t.state_rows else {
        return HashMap::new();
    };
    let ids: Vec<&str> = ps.map(|p| p.id.as_str()).collect();
    read(root, &ids)
}

/// 상태 DB 행을 파일 표본에 얹는다 — 행은 id 로 찾고 **이 파일의** 메타 cwd 와 맞을 때만 쓴다(같은 id 의 다른 파일이 cwd 가 달라도).
/// 이름은 사람이 붙인 이름 자리(`session_index.jsonl` 이 여전히 먼저), 제목은 저장된 제목 → 표본의 첫 말 → DB 의 첫 말.
/// `need_convo` — 목록은 표본이 턴을 봤거나 행이 대화라는 증거일 때만 받는다. id 를 아는 제목 조회([`conversation_title_of`])는 묻지 않는다.
fn admitted(
    p: Arc<Parsed>,
    rows: &HashMap<String, codex_state::ThreadRow>,
    need_convo: bool,
) -> Option<Arc<Parsed>> {
    let row = rows.get(&p.id).filter(|r| r.fits(&p.cwd));
    if need_convo && !p.turns && !row.is_some_and(|r| r.convo) {
        return None;
    }
    let Some(row) = row else { return Some(p) };
    // 표본이 첫 말을 못 본 파일도 DB 의 첫 말이 지침 머리글이면 같다
    let briefed = row.briefed && p.prompt.is_none() && !p.briefed;
    let name = row.name.as_ref().filter(|_| p.custom_title.is_none());
    let prompt = row
        .title
        .as_ref()
        .or_else(|| row.first.as_ref().filter(|_| p.prompt.is_none()))
        .filter(|t| p.prompt.as_ref() != Some(*t));
    if name.is_none() && prompt.is_none() && !briefed {
        return Some(p);
    }
    let mut q = (*p).clone();
    q.briefed |= briefed;
    if let Some(n) = name {
        q.custom_title = Some(n.clone());
    }
    if let Some(pr) = prompt {
        q.prompt = Some(pr.clone());
    }
    Some(Arc::new(q))
}

/// 대화방 캐릭터의 CLI 대화인가 — 본문은 방에 있으니 목록에 세우지 않는다. 지운 방 · 개발 앱의 방도 걸리게 폴더 이름 꼴로만 본다.
fn room_member_cwd(cwd: &str) -> bool {
    let c = crate::worktree::comparable(cwd);
    let mut parts = c.split('/').skip_while(|p| *p != "sidechat").skip(1);
    parts.next().is_some_and(crate::side_chat::room::member_id_reserved)
}

/// `keys` 는 [`crate::worktree::comparable`] 로 편 것.
fn owner_of(keys: &[String], cwd: &str) -> Option<usize> {
    let c = crate::worktree::comparable(cwd);
    keys.iter()
        .enumerate()
        .filter(|(_, k)| {
            !k.is_empty()
                && (c == **k
                    || c.strip_prefix(k.as_str())
                        .is_some_and(|rest| rest.starts_with('/') || k.ends_with('/')))
        })
        .max_by_key(|(_, k)| k.len())
        .map(|(i, _)| i)
}

fn scan(
    sources: &[(&'static SessionTarget, Vec<PathBuf>)],
    cwds: &[String],
    limit: usize,
) -> AgentSessionList {
    let keys: Vec<String> = cwds
        .iter()
        .map(|c| crate::worktree::comparable(c))
        .collect();
    let mut groups: Vec<Vec<AgentSession>> = vec![Vec::new(); cwds.len()];
    let mut others: Vec<AgentSession> = Vec::new();
    let mut exists: HashMap<String, bool> = HashMap::new();
    // 같은 대화가 파일 둘에 적힐 수 있다(포크한 Codex 대화를 다시 이을 때) — 에이전트 · id 마다 가장 최근 파일 하나만 남긴다.
    let mut seen: std::collections::HashSet<(&'static str, String)> =
        std::collections::HashSet::new();
    for (t, roots) in sources {
        let SessionSource::JsonlFiles { layout, .. } = &t.source;
        for root in roots {
            if matches!(layout, Layout::BrainDir) {
                for (f, p) in agy::scan_root(root, |f| parsed_of(t, f)) {
                    if room_member_cwd(&p.cwd) || !seen.insert((t.id, p.id.clone())) {
                        continue;
                    }
                    let key = crate::worktree::comparable(&p.cwd);
                    let ok = *exists
                        .entry(key)
                        .or_insert_with(|| Path::new(&p.cwd).is_dir());
                    let rec = record(t, &p, f.mtime_ms, None, ok);
                    match owner_of(&keys, &p.cwd) {
                        Some(i) => groups[i].push(rec),
                        None => others.push(rec),
                    }
                }
                continue;
            }
            let titles = t.custom_titles.map(|f| f(root)).unwrap_or_default();
            let files: Vec<(FileStamp, Arc<Parsed>)> = candidates(layout, root)
                .into_iter()
                .filter_map(|f| parsed_of(t, &f).map(|p| (f, p)))
                .collect();
            let rows = state_rows_of(t, root, files.iter().map(|(_, p)| &**p));
            for (f, p) in files {
                // 거르기가 먼저 — 받지 않은 최근 파일이 같은 id 의 옛 대화 파일을 가리지 않게
                let Some(p) = admitted(p, &rows, true) else { continue };
                if room_member_cwd(&p.cwd) || !seen.insert((t.id, p.id.clone())) {
                    continue;
                }
                let key = crate::worktree::comparable(&p.cwd);
                let ok = *exists
                    .entry(key)
                    .or_insert_with(|| Path::new(&p.cwd).is_dir());
                let rec = record(t, &p, f.mtime_ms, titles.get(&p.id), ok);
                match owner_of(&keys, &p.cwd) {
                    Some(i) => groups[i].push(rec),
                    None => others.push(rec),
                }
            }
        }
    }
    {
        let mut lists: Vec<&mut Vec<AgentSession>> = groups.iter_mut().collect();
        lists.push(&mut others);
        inherit_fork_titles(sources, &mut lists);
    }
    let mut hidden: HashMap<String, usize> = HashMap::new();
    let mut cut = |v: &mut Vec<AgentSession>, n: usize| -> bool {
        v.sort_by_key(|s| std::cmp::Reverse(s.updated_at));
        for s in v.iter().skip(n) {
            *hidden.entry(s.cwd.clone()).or_default() += 1;
        }
        let more = v.len() > n;
        v.truncate(n);
        more
    };
    // 더 보기(`limit` 를 키운 읽기)는 등록 밖 대화도 같이 늘린다
    let others_more = cut(&mut others, OTHERS_MAX.max(limit));
    let groups = cwds
        .iter()
        .zip(groups)
        .map(|(cwd, mut sessions)| {
            let more = cut(&mut sessions, limit);
            CwdSessions {
                cwd: cwd.clone(),
                exists: Path::new(cwd).is_dir(),
                sessions,
                more,
            }
        })
        .collect();
    let mut hidden: Vec<HiddenDir> = hidden.into_iter().map(|(cwd, count)| HiddenDir { cwd, count }).collect();
    hidden.sort_by(|a, b| a.cwd.cmp(&b.cwd));
    AgentSessionList {
        groups,
        others,
        others_more,
        hidden,
    }
}

fn list_blocking(cwds: Vec<String>, limit: Option<usize>) -> AgentSessionList {
    let mut seen = std::collections::HashSet::new();
    let cwds: Vec<String> = cwds
        .into_iter()
        .map(|c| c.trim().to_owned())
        .filter(|c| !c.is_empty() && seen.insert(crate::worktree::comparable(c)))
        .take(MAX_CWDS)
        .collect();
    let limit = limit.unwrap_or(LIMIT_DEFAULT).clamp(1, LIMIT_MAX);
    let sources: Vec<(&'static SessionTarget, Vec<PathBuf>)> = TARGETS
        .iter()
        .chain(std::iter::once(&AGY))
        .map(|t| (t, (t.roots)()))
        .collect();
    scan(&sources, &cwds, limit)
}

#[tauri::command]
pub async fn agent_sessions_list(
    cwds: Vec<String>,
    limit_per_cwd: Option<usize>,
) -> Result<AgentSessionList, String> {
    tauri::async_runtime::spawn_blocking(move || list_blocking(cwds, limit_per_cwd))
        .await
        .map_err(|e| e.to_string())
}

// ── 재개 · 포크 명령 ──

/// `Debug` — 폴더와 명령(에이전트 이름 · 인자 · id)뿐이라 사용자 글자가 없다.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchSpec {
    pub cwd: String,
    pub command: String,
}

/// 대화 id 는 이미 모양을 봤지만 명령 줄에 들어가는 값이라 여기서 한 번 더 막는다.
pub(crate) fn join_argv(argv: &[String]) -> Result<String, String> {
    let safe = |a: &String| {
        !a.is_empty()
            && a.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    if argv.is_empty() || !argv.iter().all(safe) {
        return Err(tr!(ko: "명령을 지을 수 없습니다", en: "Could not build the command"));
    }
    Ok(argv.join(" "))
}

/// [`locate`] 의 Claude 빠른 길. 지운 · 옮긴 파일의 낡은 항목을 믿지 않는다 — 루트 아래 · 파일이 아직 있는 것만. 같은 id 면 가장 최근 파일(목록이 보여 주는 것)이 이긴다.
fn cached_hit(agent: &str, roots: &[PathBuf], id: &str) -> Option<(PathBuf, String)> {
    let mut hit: Vec<(i64, PathBuf, String)> = {
        let cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        cache
            .iter()
            .filter(|(path, e)| e.agent == agent && roots.iter().any(|r| path.starts_with(r)))
            .filter_map(|(path, e)| {
                e.parsed
                    .as_ref()
                    .filter(|p| p.id == id)
                    .map(|p| (e.mtime_ms, path.clone(), p.cwd.clone()))
            })
            .collect()
    };
    hit.sort_by_key(|(m, _, _)| std::cmp::Reverse(*m));
    hit.into_iter()
        .find(|(_, path, _)| path.is_file())
        .map(|(_, path, cwd)| (path, cwd))
}

/// id 를 아는 조회의 한 길. Claude 는 목록 캐시([`cached_hit`])를 먼저 보고, 못 맞히면 이름이 곧 id 인 파일을 파싱해 확정한다.
/// Codex 는 캐시도 파싱(앞 · 꼬리 표본)도 거치지 않는다 — 턴 줄이 가운데에만 있는 최신 파일을 표본이 못 알아보면 목록 뒤의 캐시에는
/// 표본이 알아본 옛 파일만 남아, 그것이 이기면 낡은 mtime 이 `edit::locate_idle` 로 간다. 이름에 id 가 든 파일을 최근 mtime 먼저
/// (같으면 이름 내림차순) 첫 줄 메타로만 고른다([`codex_meta_cwd`]).
fn locate(t: &'static SessionTarget, roots: &[PathBuf], id: &str) -> Option<(PathBuf, String)> {
    let SessionSource::JsonlFiles { layout, .. } = &t.source;
    if matches!(layout, Layout::DirPerProject) {
        if let Some(hit) = cached_hit(t.id, roots, id) {
            return Some(hit);
        }
    }
    for root in roots {
        let hit = match layout {
            Layout::DirPerProject => entries_desc(root)
                .into_iter()
                .filter_map(|d| stamp(d.join(format!("{id}.jsonl"))))
                .find_map(|f| parsed_of(t, &f).filter(|p| p.id == id).map(|p| (f.path, p.cwd.clone()))),
            Layout::DateTree => {
                let mut files: Vec<FileStamp> = codex_named_paths(root, id).into_iter().filter_map(stamp).collect();
                files.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms).then_with(|| b.path.file_name().cmp(&a.path.file_name())));
                files.into_iter().find_map(|f| codex_meta_cwd(&f.path, id).map(|cwd| (f.path, cwd)))
            }
            Layout::BrainDir => agy::locate(root, id),
        };
        if hit.is_some() {
            return hit;
        }
    }
    None
}

/// 받는 것은 [`codex_meta`] 가 받는 출처(exec · 서브에이전트 제외) · 같은 id(포크는 부모 id 도 이름에 품는다) · 빈 칸 아닌 cwd 뿐이다.
/// 턴 줄은 보지 않으니 id 를 아는 조회만 쓴다 — 목록의 거르기는 그대로이고, 캐시에도 넣지 않는다.
fn codex_meta_cwd(path: &Path, id: &str) -> Option<String> {
    let first = first_line_json(path)?;
    let meta = codex_meta(&first)?;
    str_of(&meta["id"]).filter(|x| x.eq_ignore_ascii_case(id))?;
    str_of(&meta["cwd"]).map(str::to_owned)
}

/// `into` — 분기를 기록된 폴더가 아니라 이 폴더에서 연다(기록된 폴더가 지워졌어도 된다).
/// 재개에는 받지 않는다 — 같은 대화를 다른 폴더에서 이으면 그 대화가 두 폴더에 걸친다.
fn launch_spec_in(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    id: &str,
    mode: &str,
    into: Option<&str>,
) -> Result<LaunchSpec, String> {
    if !(t.id_ok)(id) {
        return Err(
            tr!(ko: "대화 id 모양이 올바르지 않습니다", en: "The conversation id is malformed"),
        );
    }
    let id = id.to_ascii_lowercase();
    let argv = match mode {
        "resume" => (t.resume_argv)(&id),
        "fork" => match t.fork_argv {
            Some(f) => f(&id),
            None => {
                return Err(tr!(
                    ko: "{name} 은(는) 분기할 수 없습니다",
                    en: "{name} cannot branch a conversation",
                    name = t.display
                ))
            }
        },
        other => return Err(tr!(ko: "모르는 방식입니다: {other}", en: "Unknown mode: {other}")),
    };
    if let Some(into) = into {
        if mode != "fork" {
            return Err(tr!(
                ko: "다른 폴더로 가져오기는 분기할 때만 됩니다",
                en: "Only a branch can move to another folder"
            ));
        }
        if !Path::new(into).is_dir() {
            return Err(
                tr!(ko: "폴더가 없습니다: {into}", en: "The folder does not exist: {into}"),
            );
        }
        locate(t, roots, &id)
            .ok_or_else(|| tr!(ko: "그 대화를 찾지 못했습니다", en: "Could not find that conversation"))?;
        return Ok(LaunchSpec {
            cwd: into.to_string(),
            command: join_argv(&argv)?,
        });
    }
    // agy 는 서버 폴더 장부를 먼저 본다 — 새 채팅 타일 대화가 메타 캐시에 늦게 오르더라도 곧바로 터미널 전환이 되게
    let ledger = if t.id == AGY.id { crate::server::chat_tile::convs::cwd_of(&id) } else { None };
    let cwd = match ledger {
        Some(c) if !Path::new(&c).is_dir() => {
            return Err(tr!(
                ko: "대화의 폴더가 없습니다: {cwd}",
                en: "The conversation's folder no longer exists: {cwd}",
                cwd = c
            ));
        }
        Some(c) => c,
        None => recorded_cwd_in(t, roots, &id).map_err(|m| match m {
            CwdMiss::BadId => {
                tr!(ko: "대화 id 모양이 올바르지 않습니다", en: "The conversation id is malformed")
            }
            CwdMiss::NotFound => {
                tr!(ko: "그 대화를 찾지 못했습니다", en: "Could not find that conversation")
            }
            CwdMiss::NoFolder(cwd) => tr!(
                ko: "대화의 폴더가 없습니다: {cwd}",
                en: "The conversation's folder no longer exists: {cwd}"
            ),
        })?,
    };
    Ok(LaunchSpec {
        cwd,
        command: join_argv(&argv)?,
    })
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CwdMiss {
    BadId,
    NotFound,
    NoFolder(String),
}

/// 화면이 넘긴 경로는 받지 않는다 — 기록된 cwd 는 [`conversation_file`] 과 같은 길([`locate`])로 고른 파일의 것이고, 지금 폴더로 있을 때만 준다.
pub(crate) fn recorded_cwd_in(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    id: &str,
) -> Result<String, CwdMiss> {
    if !(t.id_ok)(id) {
        return Err(CwdMiss::BadId);
    }
    let id = id.to_ascii_lowercase();
    let (_, cwd) = locate(t, roots, &id).ok_or(CwdMiss::NotFound)?;
    if !Path::new(&cwd).is_dir() {
        return Err(CwdMiss::NoFolder(cwd));
    }
    Ok(cwd)
}

/// 화면이 넘긴 경로는 받지 않는다 — 돌려주는 경로는 언제나 그 에이전트의 루트 아래이고 같은 id 로 확인된 파일이다([`locate`] — Claude 는
/// 목록 캐시나 파싱, Codex 는 첫 줄 메타).
/// 예외 — Claude 는 파싱이 대화를 못 알아봐도 이름이 곧 id 인 파일을 쓴다([`named_file`]): 큰 요청 기록 줄이 앞 · 꼬리를 차지하는 동안 파싱이 `None` 이다.
pub(crate) fn conversation_file(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    id: &str,
) -> Result<PathBuf, String> {
    if !(t.id_ok)(id) {
        return Err(
            tr!(ko: "대화 id 모양이 올바르지 않습니다", en: "The conversation id is malformed"),
        );
    }
    let id = id.to_ascii_lowercase();
    locate(t, roots, &id)
        .map(|(path, _)| path)
        .or_else(|| named_file(t, roots, &id))
        .ok_or_else(|| tr!(ko: "그 대화를 찾지 못했습니다", en: "Could not find that conversation"))
}

/// 첫 줄 하나(줄 상한 [`HEAD_LINE_EXTRA_MAX`]) — Codex 의 `session_meta` 는 지침을 품어 수십 KB 다.
pub(crate) fn first_line_json(path: &Path) -> Option<Value> {
    let f = std::fs::File::open(path).ok()?;
    let mut line = Vec::new();
    std::io::BufRead::read_until(&mut std::io::BufReader::new(f.take(HEAD_LINE_EXTRA_MAX)), b'\n', &mut line).ok()?;
    serde_json::from_slice(&line).ok()
}

/// Codex 대화 하나의 롤아웃 파일들(되감기 조각 포함) — 이름에 id 가 들고 첫 줄 `session_meta.id == id` 인 것 · 이름(만든 순) 순. 목록 · 색인과 따로 논다.
pub(crate) fn codex_files_of(roots: &[PathBuf], id: &str) -> Vec<PathBuf> {
    const FILES_MAX: usize = 64;
    let id = id.to_ascii_lowercase();
    let mut out: Vec<PathBuf> = roots.iter().flat_map(|root| codex_named_paths(root, &id)).collect();
    out.retain(|p| {
        first_line_json(p).is_some_and(|v| v["type"] == "session_meta" && str_of(&v["payload"]["id"]).is_some_and(|x| x.eq_ignore_ascii_case(&id)))
    });
    out.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    let over = out.len().saturating_sub(FILES_MAX);
    out.drain(..over);
    out
}

/// 이름에 `id` 가 든 Codex 기록 파일(모든 뿌리) — 분기한 대화의 앞 기록(`history_base`)이 가리키는 부모 파일 찾기. 내용은 읽지 않는다.
pub(crate) fn codex_named_files(roots: &[PathBuf], id: &str) -> Vec<PathBuf> {
    roots.iter().flat_map(|root| codex_named_paths(root, id)).collect()
}

/// `<root>/YYYY/MM/DD/` 아래 이름에 `id` 가 든 `.jsonl` — 이름만 보고 내용은 읽지 않는다. 순서는 정하지 않는다.
fn codex_named_paths(root: &Path, id: &str) -> Vec<PathBuf> {
    let id = id.to_ascii_lowercase();
    let mut out = Vec::new();
    for y in entries_desc(root).into_iter().filter(|d| d.is_dir()) {
        for m in entries_desc(&y).into_iter().filter(|d| d.is_dir()) {
            for d in entries_desc(&m).into_iter().filter(|d| d.is_dir()) {
                out.extend(entries_desc(&d).into_iter().filter(|p| {
                    is_jsonl(p) && p.file_name().is_some_and(|n| n.to_string_lossy().to_ascii_lowercase().contains(&id))
                }));
            }
        }
    }
    out
}

/// `id` 는 부르는 쪽이 모양을 확인했다(경로 글자 없음).
fn named_file(t: &'static SessionTarget, roots: &[PathBuf], id: &str) -> Option<PathBuf> {
    let SessionSource::JsonlFiles { layout, .. } = &t.source;
    // agy 는 폴더를 몰라도(메타가 늦게 적힌다) 기록은 읽는다
    if matches!(layout, Layout::BrainDir) {
        return roots.iter().map(|r| agy::transcript(r, id)).find(|p| p.is_file());
    }
    if !matches!(layout, Layout::DirPerProject) {
        return None;
    }
    roots
        .iter()
        .flat_map(|root| entries_desc(root).into_iter().filter(|d| d.is_dir()))
        .filter_map(|d| stamp(d.join(format!("{id}.jsonl"))))
        .max_by_key(|f| f.mtime_ms)
        .map(|f| f.path)
}

/// 목록과 같은 제목. 메신저 알림(`crate::messenger`)이 켠 사람에게만 싣는다. `path` 는 [`conversation_file`] 이 고른 것이어야 한다.
pub(crate) fn conversation_title_at(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    path: &Path,
) -> Option<String> {
    conversation_title_of(t, roots, path).map(|(title, _)| title)
}

/// [`conversation_title_at`] 과 출처 — 목록과 같은 규칙([`admitted`] 가 상태 DB 행을 얹은 뒤 [`record`] — 이름 → AI 제목 → 저장된 제목 · 첫 말 → 대체 글).
/// id 를 아는 조회라 대화라는 증거는 묻지 않는다(그 대화가 맞는지는 `path` 를 고른 [`conversation_file`] 이 봤다).
pub(crate) fn conversation_title_of(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    path: &Path,
) -> Option<(String, TitleSource)> {
    title_of_depth(t, roots, path, FORK_TITLE_DEPTH)
}

fn title_of_depth(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    path: &Path,
    depth: u8,
) -> Option<(String, TitleSource)> {
    if let SessionSource::JsonlFiles { layout: Layout::BrainDir, .. } = &t.source {
        let root = roots.iter().find(|r| path.starts_with(r))?;
        return agy::title(root, &agy::id_of(root, path)?).map(|title| (title, TitleSource::Ai));
    }
    let f = stamp(path.to_path_buf())?;
    let p = parsed_of(t, &f)?;
    let root = roots.iter().find(|r| path.starts_with(r));
    let titles = match (t.custom_titles, root) {
        (Some(read), Some(root)) => read(root),
        _ => HashMap::new(),
    };
    let rows = match root {
        Some(root) => state_rows_of(t, root, std::iter::once(&*p)),
        None => HashMap::new(),
    };
    let p = admitted(p, &rows, false)?;
    let r = record(t, &p, f.mtime_ms, titles.get(&p.id), true);
    if let Some(parent) = &r.inherit {
        if let Some(got) = fork_parent_title(t, roots, parent, depth) {
            return Some(got);
        }
    }
    Some((r.title, r.title_source))
}

#[cfg(test)]
pub(crate) fn launch_lines_for_tests(
    claude_id: &str,
    codex_id: &str,
) -> Vec<(&'static str, &'static str, String)> {
    let mut out = Vec::new();
    for t in TARGETS {
        let id = if t.id == "codex" { codex_id } else { claude_id };
        out.push((t.id, "resume", join_argv(&(t.resume_argv)(id)).unwrap()));
        if let Some(f) = t.fork_argv {
            out.push((t.id, "fork", join_argv(&f(id)).unwrap()));
        }
    }
    out
}

#[tauri::command]
pub async fn agent_session_launch_spec(
    agent: String,
    id: String,
    mode: String,
    into: Option<String>,
) -> Result<LaunchSpec, String> {
    let t = target(&agent)?;
    tauri::async_runtime::spawn_blocking(move || {
        launch_spec_in(t, &(t.roots)(), &id, &mode, into.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

mod agy;
pub(crate) mod codex_rpc;
pub(crate) mod codex_state;
pub(crate) mod delete;
pub(crate) mod edit;
pub(crate) mod rename;

#[cfg(test)]
mod tests;
