//! Codex 어댑터 — `codex app-server`(stdio 줄 단위 JSON-RPC · experimental). 순수 — 파일 읽기는 서버 몫이다
//! (docs/log/2026-10-23-side-chat-structured-spike.md).
//!
//! - 사용자 MCP 서버는 이름마다 `-c mcp_servers.<이름>.enabled=false` 로 끈다 — `-c mcp_servers={}` 는 합쳐져 안 꺼진다.
//! - `tools.web_search.context_size` 는 설정 스키마의 값이어야 한다 — 틀린 값이면 Codex 가 설정 읽기에서 죽는다.
//! - 일반 사이드 채팅에는 전역 지침 파일을 싣지 않는다 — `developerInstructions` 는 앱 고정 지침 + 사람의 사이드 채팅 지침뿐이다.
//! - 승인 요청이 아닌 서버 요청(`item/tool/requestUserInput` · 폼 · URL elicitation · 모르는 것)은 곧바로 거절 · 취소로 답한다 — 영영 기다리지 않게.
//! - 채팅 타일([`tile_argv`] · [`Codex::tile`])은 위의 끄기 · 정책 · 지침을 싣지 않는다 — 사용자 `config.toml` 이 정한다.
//!   축이 둘이다 — 권한([`TILE_MODES`] · [`preset`] 하나가 `approvalPolicy` · `sandboxPolicy` · `approvalsReviewer` 셋을 정한다)과 작업 모드([`COLLAB_MODES`] ·
//!   `collaborationMode`). 사람이 그 축을 고른 뒤에만 `turn/start` 에 싣고, 고르지 않은 축 · 고른 축의 고르지 않은 세부는 CLI 의 것 그대로다.
//!   **넓히는 짝(`never` + `dangerFullAccess`)은 사람이 그 타일에서 고른 `fullAccess` 하나뿐**이고 `"untrusted"` 를 내는 길은 없다. 어댑터는 승인 요청에
//!   스스로 허용으로 답하지 않는다(`autoReview` 의 검토는 CLI 가 한다). 계획 = `collaborationMode` — 그래서 채팅 타일 악수만 `experimentalApi:true` 다.
//! - 채팅 타일의 [이 대화에서 늘 허용] = 일반 명령 승인의 `acceptForSession`(같은 명령 글자만 덮는다) · MCP 도구 승인의 `_meta.persist: "session"`
//!   (그 서버의 그 도구만 — CLI 가 `persist` 로 제안한 요청만, [`mcp_session_ok`]). 파일 승인 · apply_patch 감싸개에 주면 그 세션의 모든 패치를
//!   묻지 않으므로 내지 않는다. `acceptWithExecpolicyAmendment`(실행 정책을 고친다) · `availableDecisions` · MCP 의 `always` 는 쓰지 않는다.
//! - 채팅 타일의 질문(`item/tool/requestUserInput`)은 카드 — 비밀 질문(`isSecret`)이 하나라도 있으면 글을 어디에도 싣지 않고 터미널 안내로 거절한다.
//! - 채팅 타일의 스킬 목록은 악수 끝 `skills/list` 한 번 — 사건에는 이름 · 설명만, 경로는 어댑터에만 남아 사람이 고른 이름의 `skill` 항목에 실린다.
//!   `thread/compact/start` 는 턴 중에도 CLI 가 받아 돌던 턴을 끊으므로 어댑터 · 서버가 먼저 거절한다. 맥락 사용량은 `tokenUsage` 알림에서 받기만 한다.
//! - 외부 MCP 서버의 도구 승인은 늘 `prompt` 다 — 묻지 않기는 CLI 에 맡기지 않고 세션 서버가 채팅의 모드 · 허용 목록으로 답한다. 예외는 채팅 타일에서
//!   사람이 카드에서 누른 [이 대화에서 늘 허용] 하나(CLI 의 세션 기억 — 설정 파일에 남지 않는다).
//! - 한 번 실은 모델 · 강도는 다음 턴에도 남는다(`null` 은 "그대로") — CLI 기본으로 되돌리려면 처음 값(이어 간 대화는 서버가 넘긴 값 · 아니면 스레드가 처음
//!   알린 `model` · `reasoningEffort`)을 이름으로 다시 싣는다(실측). 모델 되돌리기의 확인은 `thread/settings/updated.threadSettings.model` 이다.
//! - 채팅 타일 되감기 = `thread/revert{threadId, beforeTurnId}` — 대화만 자르고 파일은 그대로다. 미리 보기는 `thread/turns/list` 읽기로 빠질 턴을 센다.
//!   CLI 는 턴 중 · 승인 대기 중에도 되감으니(돌던 턴을 끊는다) 어댑터 · 서버가 먼저 거절한다. `thread/reverted` 는 버린다.
//! - `imageGeneration` 의 끝 줄은 그림 바이트를 품어 1 MiB 를 넘는다 — 서버의 줄 상한(`server/chat_proc/spawn.rs` 의 `STDOUT_LINE_MAX`)이 받쳐야 한다.
//! - 채팅 타일 검토(`review/start` · inline)는 **턴 id 가 둘**이다 — 답 · 항목 · `turn/completed` 는 A, `turn/started` 는 B(`rootTurnId: A`)이고
//!   B 의 끝은 오지 않으며 **끊기는 B 로만** 된다. 그래서 `live_turn` 은 B, 턴 끝은 A 의 completed. CLI 가 지은 지시 `userMessage{clientId:null}` 은 사람 말이 아니다.
//! - 채팅 타일 목표(`thread/goal/*`)는 출처를 알리지 않는다 — Aynx 가 정한 것은 [`Codex::goal_set_by_us`] 로만 안다. `active` 목표는 끊기만으로 멈추지 않고,
//!   `thread/resume` 만으로도 CLI 가 스스로 턴을 연다(막을 수 없다 — 사람 글 없는 턴은 그대로 그린다).
//! - 속도 등급은 턴 몸의 `serviceTierForTurn` 에만 — CLI 는 없는 값도 받으므로 그 모델의 `serviceTiers` 밖은 어댑터가 거절한다(`review/start` 에는 칸이 없다).
//! - MCP 상태 읽기(`mcpServerStatus/list`)는 쪽이 크다 — 작은 쪽으로 나눠 읽고 이름 · 상태 · 인증 낱말 · 도구 수 · 플러그인 여부만 꺼낸다([`mcp_rows_codex`]).
//! - **하위 에이전트는 따로 스레드이고 그 알림이 같은 연결로 섞여 온다**(`params.threadId` 로만 가려진다) — 본 스레드가 아닌 줄은 본 대화의 줄 · 턴 상태 ·
//!   사용량에 닿지 않는다. 채팅 타일은 작업 진행(이름 마디 · 도구 수 · 마지막 도구 · 턴 끝 · 뿌리 스레드의 `last` 토큰)으로만 쓰고 메시지 · 생각 · 출력 글은 싣지 않으며, 사이드 채팅 · 프로듀서는 버린다.
//!   하위 스레드의 승인 요청은 카드로 뜨고, 그 스레드의 턴이 도는 동안은 본 턴이 끝나도 거두지 않는다.
//! - 채팅 타일 백그라운드 작업에는 알리는 칸이 없다 — 본 턴(하위 턴)이 끝날 때 `item/completed` 를 받지 않은 unified exec 명령(`processId`) · 턴이 도는
//!   하위 에이전트를 백그라운드로 본다. 목록 요청(`backgroundTerminals/list`)은 부르지 않고 시작 · 끝 줄로 센다. 끊기(`turn/interrupt`)는 명령을 죽이지
//!   않으며, Codex 는 작업이 끝나도 스스로 턴을 열지 않는다(실측). 모델이 떼어 낸 프로세스(`Start-Process` 등)는 Codex 도 모른다.
//!   셸 출력은 `item/commandExecution/outputDelta` 가 본 턴이 끝난 뒤에도 그대로 온다(0.177.4 실측 · ConPTY 이스케이프 섞임) — 명령마다 꼬리만 모아
//!   사람이 연 상세 카드의 당김 op 에만 답한다([`Adapter::task_output`] · 사건에 싣지 않는다). 백그라운드로 넘어가지 않고 끝난 명령의 꼬리는 버린다.
//! - 채팅 타일 턴 중 글(0.172.0 실측) = `turn/steer{expectedTurnId}` — 답 `{turnId}` 는 받아 줄 세운 것이고, 대화에 적히면 `item/started` · `item/completed`
//!   `userMessage{clientId}` 가 온다(돌던 명령 중에도 곧 적힌다 · 승인 대기 중이면 결정 뒤). 거절은 -32600 셋 — 검토 · 압축 턴(`activeTurnNotSteerable`
//!   — 검토는 `turn/started` 의 B 가 아니라 답의 A 가 도는 턴이다) · 턴 없음 · id 어긋남. 턴 중 `turn/start` 는 일반 턴이면 같은 턴에 끼우고(같은 턴 id ·
//!   새 `turn/started` 없음) 검토 · 압축 턴이면 -32603 이다. 끊기 직전에 받아 줄 세운 글은 적힌 채 끝나기도 하고(그 뒤 새 턴 없음) 버려지기도 한다 —
//!   적히지 않은 채 턴이 끝난 글만 [`Ev::UserBounced`] 로 알린다(서버가 새 턴으로 다시 보낸다 — 적힌 글은 다시 보내지 않는다).

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use serde_json::{json, Value};

use crate::codex_mcp::{mcp_name_ok, push_external_mcp_args};
pub(crate) use crate::codex_mcp::McpNames;

use super::event::{
    cap, clip, commands_ev, effort_ok, goal_view, image_markdown, mcp_row_name, mcp_summary, model_ok, one_line, push_mcp_row, rewind_error, rewind_ev, semver3,
    slash_desc, slash_name_ok, str_of, task_id_ok, task_label, task_text, tier_ok, tiers_of, tile_input, uuid_ok, word_ok, BgTask, Cli, CompactPhase, Decision, Dropped, Ev,
    GoalAction, GoalView, McpRow, Mode, Outcome, PermKind, ResolvedBy, ReviewPhase, ReviewTarget, RewindMore, RewindPhase, SessionAllow, SlashCommand, Step,
    TaskView, TileAnswer, Tier, UserImage, BG_TASKS_MAX, COMMANDS_MAX, DETAIL_MAX, MCP_ROWS_MAX,
};
use super::claude::TILE_USE_TERMINAL;
use super::task_out::{Ring, TaskOutput};
use super::{event::TurnUsage, speed::SpeedMeter, Adapter};

/// 확인한 버전의 시작 — CLI 가 며칠마다 올라 정확 일치로는 경고가 늘 뜨니 0.x 안에서 이 버전 이상을 받는다(0.x 는 minor 로 오른다).
/// 그 밖(낮은 버전 · 1.0 이상 · 못 읽은 버전)은 `notice{untested-version}` 만 낸다.
pub(crate) const TESTED_FROM: [u64; 3] = [0, 163, 0];

pub(crate) fn tested(version: Option<&str>) -> bool {
    version.and_then(semver3).is_some_and(|v| v[0] == 0 && v >= TESTED_FROM)
}

const UNSUPPORTED: i64 = -32601;

pub(crate) struct Opts<'a> {
    pub exe: &'a str,
    pub mode: Mode<'a>,
    pub cwd: &'a str,
    pub model: &'a str,
    pub effort: Option<&'a str>,
    pub mcp_names: &'a [String],
    pub client_version: &'a str,
    /// 채팅 토큰은 인자에 싣지 않는다 — 그 프로세스의 환경 변수 `token_env` 에만(서버가 넣는다).
    pub mcp: Option<Mcp<'a>>,
    /// `mcp_names` 와 같은 이름은 싣지 않는다 — 사용자 표와 합쳐지면 그쪽 env · 명령이 섞인다.
    pub external: &'a [crate::agent_mcp::McpServer],
}

/// 채팅 타일 인자 재료 — 사용자 `config.toml` 의 MCP · 훅 · 플러그인 · 정책을 그대로 쓴다.
pub(crate) struct TileOpts<'a> {
    pub exe: &'a str,
    /// Fresh | Resume | Fork.
    pub mode: Mode<'a>,
    pub cwd: &'a str,
    pub model: &'a str,
    /// 이어 가는 대화의 처음 모델 · 강도(서버가 기억한 것) — 고르지 않은 칸에 이름으로 싣는다(`null` 은 마지막 값을 잇는다). 어댑터는 고르지 않은 것으로 다룬다.
    pub first_model: Option<&'a str>,
    pub first_effort: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub client_version: &'a str,
    /// 토큰 값은 싣지 않는다 — `token_env` 이름만. `tools` 는 보지 않는다(빈 배열을 넘긴다).
    pub mcp: Option<Mcp<'a>>,
    /// 서버가 브로커로 준비한 외부 서버(`agent_mcp::launch_ok` 를 지난 것).
    pub external: &'a [crate::agent_mcp::McpServer],
    /// 사람이 그 타일 칩에서 고른 권한 · 새 타일이 물려받은 사람의 마지막 권한([`TILE_MODES`] · 옛 저장 값 [`LEGACY_PLAN`] = `readOnly` + 계획) — `turn/start` 에 싣는다. `None` = 사용자 config 그대로.
    /// 작업 모드는 [`Codex::with_collab_mode`] 로.
    pub perm_mode: Option<&'a str>,
    /// Fork 만 — 원본의 이 턴까지 이어받는다(`thread/fork` 의 `lastTurnId` · 그 턴 포함).
    pub fork_through: Option<&'a str>,
    /// 자동 압축 토큰 수(`-c model_auto_compact_token_limit`) — 도는 app-server 에서는 바꿀 수 없어 띄울 때만 싣는다. `None` = 사용자 config 그대로.
    pub auto_compact_tokens: Option<u64>,
}

/// 채팅 타일 권한 칩이 낼 수 있는 값 — 늘 넷 다 고를 수 있다. `plan` 은 권한이 아니다([`COLLAB_MODES`]).
pub(crate) const TILE_MODES: [&str; 4] = ["readOnly", "auto", "autoReview", "fullAccess"];
/// 작업 모드 칩 — `plan` 은 `collaborationMode/list` 가 알렸을 때만 고를 수 있다.
pub(crate) const COLLAB_MODES: [&str; 2] = ["default", "plan"];
/// 권한 칸에 계획이 들던 때의 저장 값 — 받으면 `readOnly` + 작업 모드 `plan` 으로 읽는다.
pub(crate) const LEGACY_PLAN: &str = "plan";

/// 권한 낱말 → (`approvalPolicy`, `sandboxPolicy.type`, `approvalsReviewer`) — 표는 `codex_launch::permission_preset` 하나(Codex 작업자와 같은 표).
fn preset(mode: &str) -> Option<(&'static str, &'static str, &'static str)> {
    crate::codex_launch::permission_preset(mode)
}

/// CLI 가 알린 정책을 칩 낱말로 — 넷 밖은 `custom`(보이기만 · 고를 수 없다). 검토자 칸이 없는 CLI 는 사람 검토 · 옛 이름 `guardian_subagent` = `auto_review` ·
/// 묻지 않는 `fullAccess` 는 검토자를 보지 않는다.
pub(crate) fn codex_mode(approval: Option<&str>, sandbox: Option<&str>, reviewer: Option<&str>) -> &'static str {
    let reviewer = match reviewer {
        None => "user",
        Some("guardian_subagent") => "auto_review",
        Some(r) => r,
    };
    TILE_MODES
        .into_iter()
        .find(|m| preset(m).is_some_and(|(a, s, r)| approval == Some(a) && sandbox == Some(s) && (*m == "fullAccess" || r == reviewer)))
        .unwrap_or("custom")
}

/// CLI 가 알린 지금 설정(스레드 답 · `thread/settings/updated` — 바뀐 칸만 올 수 있어 온 칸만 고친다). 낱말이 아닌 값(세분 정책 등)은 `"custom"`.
#[derive(Debug, Default, Clone)]
struct Native {
    approval: Option<String>,
    sandbox: Option<String>,
    reviewer: Option<String>,
    collab: Option<String>,
}

impl Native {
    fn merge(&mut self, s: &Value) {
        let word = |v: &Value| v.as_str().unwrap_or("custom").to_string();
        if let Some(a) = s.get("approvalPolicy").filter(|v| !v.is_null()) {
            self.approval = Some(word(a));
        }
        if let Some(sb) = s.get("sandboxPolicy").or(s.get("sandbox")).filter(|v| !v.is_null()) {
            self.sandbox = Some(word(&sb["type"]));
        }
        if let Some(r) = s.get("approvalsReviewer").filter(|v| !v.is_null()) {
            self.reviewer = Some(word(r));
        }
        // `null` = 작업 모드를 실은 적 없음(기본)
        if let Some(c) = s.get("collaborationMode") {
            let m = c["mode"].as_str().unwrap_or("default");
            self.collab = Some(if COLLAB_MODES.contains(&m) { m.to_string() } else { "custom".into() });
        }
    }

    /// 정책 칸을 아직 못 받았으면 모른다.
    fn perm(&self) -> Option<&'static str> {
        let approval = self.approval.as_deref()?;
        Some(codex_mode(Some(approval), self.sandbox.as_deref(), self.reviewer.as_deref()))
    }
}

/// `*** Begin Patch` ~ 마지막 `*** End Patch`(포함) — 실행되는 바로 그 글. `-Command '…'` 안이면 `''` 를 `'` 로, 큰따옴표 글이면 백틱 이스케이프
/// (`` `n `` · `` `t `` · `` `" `` · ``` `` ```)를 푼다. here-string(`@'…'@`)은 진짜 줄바꿈이라 그대로. 없으면 `None`.
pub(crate) fn apply_patch_text(command: &str) -> Option<String> {
    const BEGIN: &str = "*** Begin Patch";
    const END: &str = "*** End Patch";
    let start = command.find(BEGIN)?;
    let end = command.rfind(END)? + END.len();
    if end <= start {
        return None;
    }
    let before = &command[..start];
    let mut raw = command[start..end].to_string();
    if before.contains("-Command '") {
        raw = raw.replace("''", "'");
    }
    let opener = before.trim_end_matches([' ', '\t']).chars().last();
    if opener != Some('"') {
        return Some(raw);
    }
    let mut out = String::with_capacity(raw.len());
    let mut it = raw.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '`' => match it.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some('0') => out.push('\0'),
                Some(x) => out.push(x),
                None => out.push('`'),
            },
            '"' if it.peek() == Some(&'"') => {
                it.next();
                out.push('"');
            }
            _ => out.push(c),
        }
    }
    Some(out)
}

fn patch_command(full: &str) -> bool {
    crate::codex_launch::is_patch_command(full)
}

/// MCP 도구 이름의 상한(MCP 명세 1~128자) — 카드 제목도 이만큼만 싣는다.
const MCP_IDENT_MAX: usize = 128;

fn mcp_ident_ok(s: &str) -> bool {
    (1..=MCP_IDENT_MAX).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
}

/// MCP 도구 승인에 [이 대화에서 늘 허용] 을 낼 수 있나 — CLI 가 지은 도구 승인 꼴 그대로일 때만(Codex 0.172 `mcp_tool_call.rs`): 폼 모드 · 빈
/// 객체 스키마 · `_meta.tool_name` 과 서버 이름이 온전 · `_meta.persist` 가 `"session"` 이거나 그것을 품은 배열. 그 밖(URL · 입력 칸이 있는 폼 ·
/// 옛 CLI · 꼴이 어긋남)은 한 번 허용 · 거절만 — 세션 범위를 막 시작한 도구 이름으로 짐작하지 않는다.
fn mcp_session_ok(p: &Value) -> bool {
    let meta = &p["_meta"];
    let schema_empty = p["requestedSchema"].as_object().is_some_and(|o| {
        o.get("type").and_then(Value::as_str) == Some("object")
            && o.get("properties").and_then(Value::as_object).is_some_and(serde_json::Map::is_empty)
            && o.get("required").is_none_or(|r| r.as_array().is_some_and(Vec::is_empty))
            && o.keys().all(|k| matches!(k.as_str(), "type" | "properties" | "required"))
    });
    let persist = match &meta["persist"] {
        Value::String(s) => s == "session",
        Value::Array(a) => a.iter().any(|x| x == "session"),
        _ => false,
    };
    meta["codex_approval_kind"] == "mcp_tool_call"
        && p["mode"] == "form"
        && p.get("url").is_none()
        && schema_empty
        && persist
        && p["serverName"].as_str().is_some_and(mcp_ident_ok)
        && meta["tool_name"].as_str().is_some_and(mcp_ident_ok)
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Mcp<'a> {
    pub name: &'a str,
    pub url: &'a str,
    pub token_env: &'a str,
    pub tools: &'a [&'a str],
}

pub(crate) fn mcp_server_names(config_toml: &str) -> McpNames {
    crate::codex_mcp::try_mcp_server_names(config_toml).unwrap_or_default()
}

pub(crate) fn argv(o: &Opts<'_>) -> Result<Vec<String>, &'static str> {
    if !model_ok(o.model) || o.effort.is_some_and(|e| !word_ok(e)) {
        return Err("bad-model");
    }
    match o.mode {
        Mode::Resume { conv: id } | Mode::Fork { from: id } if !uuid_ok(id) => return Err("bad-conversation"),
        _ => {}
    }
    let mut a: Vec<String> = [o.exe, "app-server", "--disable", "hooks", "--disable", "plugins", "--disable", "apps"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let ours = o.mcp.map(|m| m.name);
    for n in o.mcp_names.iter().filter(|n| mcp_name_ok(n) && Some(n.as_str()) != ours) {
        a.push("-c".into());
        a.push(format!("mcp_servers.{n}.enabled=false"));
    }
    a.extend(["-c".into(), "web_search=\"live\"".into(), "-c".into(), "tools.web_search.context_size=\"high\"".into()]);
    // 값은 작은따옴표로 감싸 싣는다 — 작은따옴표가 든 값은 거른다.
    if let Some(m) = o.mcp {
        let plain = |s: &str| !s.is_empty() && !s.contains('\'') && !s.chars().any(char::is_control);
        if !mcp_name_ok(m.name) || !plain(m.url) || !mcp_name_ok(m.token_env) || !m.tools.iter().all(|t| mcp_name_ok(t)) {
            return Err("bad-mcp");
        }
        let s = m.name;
        for v in [
            format!("mcp_servers.{s}.url='{}'", m.url),
            format!("mcp_servers.{s}.bearer_token_env_var='{}'", m.token_env),
            format!("mcp_servers.{s}.enabled=true"),
        ] {
            a.extend(["-c".into(), v]);
        }
        for t in m.tools {
            a.extend(["-c".into(), format!("mcp_servers.{s}.tools.{t}.approval_mode='approve'")]);
        }
    }
    push_external_mcp_args(&mut a, o.external, ours, o.mcp_names);
    Ok(a)
}

/// 끄기(`--disable` · `enabled=false`) · 정책(`approval_mode` · `windows.sandbox`) · 도구 미리 허용을 싣지 않는다 — 사용자 설정을 그대로 따른다.
pub(crate) fn tile_argv(o: &TileOpts<'_>) -> Result<Vec<String>, &'static str> {
    if !model_ok(o.model) || [o.effort, o.first_model, o.first_effort].into_iter().flatten().any(|w| !word_ok(w)) {
        return Err("bad-model");
    }
    match o.mode {
        Mode::Resume { conv: id } | Mode::Fork { from: id } if !uuid_ok(id) => return Err("bad-conversation"),
        _ => {}
    }
    if o.fork_through.is_some_and(|t| !matches!(o.mode, Mode::Fork { .. }) || !uuid_ok(t)) {
        return Err("bad-conversation");
    }
    let mut a: Vec<String> = vec![o.exe.to_string(), "app-server".to_string()];
    let ours = o.mcp.map(|m| m.name);
    if let Some(m) = o.mcp {
        let plain = |s: &str| !s.is_empty() && !s.contains('\'') && !s.chars().any(char::is_control);
        if !mcp_name_ok(m.name) || !plain(m.url) || !mcp_name_ok(m.token_env) {
            return Err("bad-mcp");
        }
        let s = m.name;
        for v in [
            format!("mcp_servers.{s}.url='{}'", m.url),
            format!("mcp_servers.{s}.bearer_token_env_var='{}'", m.token_env),
            format!("mcp_servers.{s}.enabled=true"),
        ] {
            a.extend(["-c".into(), v]);
        }
    }
    for x in o.external {
        let n = x.name.as_str();
        if !mcp_name_ok(n) || Some(n) == ours || !crate::agent_mcp::launch_ok(x) {
            continue;
        }
        for v in crate::agent_mcp::codex_overrides(x) {
            a.extend(["-c".into(), v]);
        }
    }
    if let Some(n) = o.auto_compact_tokens {
        a.extend(["-c".into(), format!("model_auto_compact_token_limit={n}")]);
    }
    Ok(a)
}

/// 프로듀서 인자 — `windows.sandbox` 는 사용자 `config.toml` 에 기대지 않게 고정하고, `notify=[]` 는 턴마다 외부 프로그램을 띄우는
/// 사용자 `notify` 를 끈다. 외부 MCP 는 부르는 쪽이 비워 준다.
pub(crate) fn producer_argv(o: &Opts<'_>) -> Result<Vec<String>, &'static str> {
    let mut a = argv(o)?;
    if let Some(i) = a.iter().position(|x| x == "web_search=\"live\"") {
        a[i] = "web_search=\"disabled\"".into();
    }
    if let Some(i) = a.iter().position(|x| x == "tools.web_search.context_size=\"high\"") {
        a.drain(i - 1..=i);
    }
    a.extend(["-c".into(), "windows.sandbox=\"unelevated\"".into(), "-c".into(), "notify=[]".into()]);
    Ok(a)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Purpose {
    Initialize,
    ModelList,
    /// 채팅 타일만 — 계획 모드가 있는지.
    CollabList,
    Thread,
    TurnStart,
    Interrupt,
    /// 채팅 타일만 — 악수 끝의 스킬 목록 읽기.
    SkillsList,
    /// 채팅 타일 · 사이드 채팅 — 사람이 부른 압축.
    Compact,
    /// 채팅 타일만 — 사람이 부른 되감기의 미리 보기(턴 목록 읽기) · 실행. 몸은 `rewind_req`.
    RewindPreview,
    Revert,
    /// 채팅 타일만 — 사람 op 의 목표 줄 · 검토.
    Goal,
    Review,
    /// 채팅 타일 · 사이드 채팅 — 사람이 연 MCP 상태 읽기(몇째 읽기인지 — 늦은 옛 쪽은 버린다).
    McpList(u32),
    /// 채팅 타일만 — 사람이 누른 작업 [중지]의 `turn/interrupt` · `thread/backgroundTerminals/terminate`. 멈춤은 뒤따르는 끝 줄로만 안다.
    StopTask,
    /// 채팅 타일만 — 도는 턴에 끼워 넣은 사람 글(`turn/steer`). 그 글은 `steering` 의 요청 id 로 찾는다.
    Steer,
}

/// 채팅 타일 — 하위 에이전트 스레드 하나. `task` = 그 에이전트 작업의 id(본 대화가 띄운 하위 스레드 id — 그 아래 스레드도 같은 작업에 든다).
struct SubThread {
    task: String,
    turn: Option<String>,
}

/// 채팅 타일 — `item/completed` 를 아직 받지 않은 unified exec 명령(`processId` 있음). `view` 는 백그라운드로 넘어간 뒤에만 있다.
struct Term {
    thread: String,
    process: String,
    /// 본 스레드 명령이면 그 도구 줄 id(= 작업 id).
    main: bool,
    description: String,
    view: Option<TaskView>,
    stopping: bool,
    born: u64,
    out: Ring,
}

/// 기억하는 하위 스레드 · 에이전트 작업 · 터미널 수 · 끝난 백그라운드 셸의 출력 꼬리 수.
const SUBS_MAX: usize = 64;
const AGENTS_MAX: usize = 64;
const TERMS_MAX: usize = 64;
const DONE_OUTS_MAX: usize = 16;

/// 하위 스레드 줄 가운데 도구로 세지 않는 것 — 말 · 생각 · 사람 말 · 하위 활동 표지.
const SUB_NOT_TOOL: [&str; 6] = ["userMessage", "agentMessage", "reasoning", "plan", "subAgentActivity", "contextCompaction"];

fn agent_name(path: &str) -> String {
    task_text(path.trim_end_matches('/').rsplit('/').next().unwrap_or(""))
}

/// 백그라운드 터미널 멈추기의 `processId` — 숫자 글만(아니면 CLI 가 `-32600`).
fn process_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit())
}

/// 한 쪽 크기 · 쪽 수 상한 — 쪽마다 도구 스키마가 실려 몸이 크다(실측 7 줄에 약 720KB).
const MCP_PAGE: u32 = 8;
const MCP_PAGES_MAX: u32 = (MCP_ROWS_MAX as u32) / MCP_PAGE;

/// 사람이 연 MCP 상태 읽기 하나 — 쪽을 모은다.
struct McpRead {
    gen: u32,
    rows: Vec<McpRow>,
    pages: u32,
}

fn codex_mcp_state(s: &str) -> &'static str {
    match s {
        "connected" => "connected",
        "starting" => "connecting",
        "authenticationRequired" => "needsAuth",
        "failed" => "failed",
        "cancelled" => "cancelled",
        "disabled" => "disabled",
        _ => "unknown",
    }
}

fn codex_mcp_auth(s: &str) -> Option<&'static str> {
    match s {
        "oAuth" => Some("oauth"),
        "bearerToken" => Some("bearer"),
        "notLoggedIn" => Some("notLoggedIn"),
        "unsupported" => Some("none"),
        _ => None,
    }
}

/// **허용 목록** — `name` · `runtimeStatus` · `authStatus` · `tools`(열쇠 수만) · `pluginId`(있음/없음만). `httpOrigin` · `serverInfo` · `serverCapabilities` ·
/// `toolsError` · `resources` · `toolListMeta` 는 열지 않는다. `runtimeStatus` 가 없으면 `prev` 의 같은 이름 상태를 둔다.
fn mcp_rows_codex(data: &Value, prev: &[McpRow]) -> Vec<McpRow> {
    let mut out = Vec::new();
    for s in data.as_array().into_iter().flatten() {
        let Some(name) = s["name"].as_str().and_then(mcp_row_name) else { continue };
        let state = match s["runtimeStatus"].as_str() {
            Some(r) => codex_mcp_state(r),
            None => prev.iter().find(|p| p.name == name).map_or("unknown", |p| p.state),
        };
        let tools = s["tools"].as_object().map(|o| o.len() as u32).or_else(|| s["tools"].as_array().map(|a| a.len() as u32));
        let scope = if s["pluginId"].as_str().is_some_and(|p| !p.is_empty()) { "plugin" } else { "config" };
        push_mcp_row(&mut out, McpRow { name, state, auth: s["authStatus"].as_str().and_then(codex_mcp_auth), tools, scope });
    }
    out
}

/// [이 대화에서 늘 허용] 의 답 꼴 — 요청을 받을 때 어댑터가 고른다(사람 결정은 이 값을 바꾸지 못한다).
#[derive(Clone, Copy, PartialEq)]
enum SessionReply {
    /// 일반 명령 승인 — `{decision: acceptForSession}`.
    Command,
    /// MCP 도구 승인 — `{action: accept, content: null, _meta: {persist: session}}`. CLI 가 `_meta.persist` 로 세션 기억을 제안하고
    /// 도구 이름을 실은 요청만([`mcp_session_ok`]).
    McpTool,
}

/// 답에는 받은 id 를 그대로(숫자 · 문자열) 돌려준다. `elicitation` 이면 답 꼴이 `{action}` 이다.
struct Pending {
    raw_id: Value,
    elicitation: bool,
    /// 채팅 타일만 — [이 대화에서 늘 허용] 을 받을 수 있는 요청과 그 답 꼴.
    session: Option<SessionReply>,
    /// 채팅 타일의 질문 — `questions` 배열(답은 질문 `id` 열쇠).
    question: Option<Value>,
    /// 채팅 타일 — 하위 스레드가 물었다. 그 스레드의 턴이 도는 동안은 본 턴이 끝나도 CLI 가 답을 기다린다.
    thread: Option<String>,
}

pub(crate) struct Codex {
    cwd: String,
    model: String,
    effort: Option<String>,
    mode: ModeOwned,
    client_version: String,
    approval: &'static str,
    instructions: String,
    seq: u64,
    requests: BTreeMap<u64, Purpose>,
    thread: Option<String>,
    version: Option<String>,
    thread_model: Option<String>,
    thread_effort: Option<String>,
    effort_sent: bool,
    /// 채팅 타일 — 이 대화의 처음 모델 · 강도(서버가 넘긴 것 · Default 되돌리기가 정한 것). 고르지 않은 칸에 이름으로 싣는다.
    first_model: Option<String>,
    first_effort: Option<String>,
    /// 채팅 타일 — CLI 가 지금 쓰는 모델(스레드 답 · `thread/settings/updated`) · Default 되돌리기가 그 확인을 기다린다.
    cli_model: Option<String>,
    restoring: bool,
    models: Option<Vec<String>>,
    efforts: BTreeMap<String, Vec<String>>,
    ready: bool,
    live_turn: Option<String>,
    queued: VecDeque<Option<String>>,
    pending: BTreeMap<String, Pending>,
    /// 파일 승인 요청에는 diff 가 없어 같은 itemId 의 `item/started` 것을 쥐었다가 붙인다.
    /// (경로들, 설명 글 `path\n<diff>`, 채팅 타일 카드의 diff — `tile_change_diff`)
    files: BTreeMap<String, (Vec<String>, String, String)>,
    tools: BTreeSet<String>,
    /// 옛 CLI 의 승인 요청(elicitation)에는 도구 이름 칸(`_meta.tool_name`)이 없어 막 시작한 도구 이름을 붙인다 — 보이기만, 늘 허용에는 쓰지 않는다.
    mcp_calls: BTreeMap<String, String>,
    dropped: Dropped,
    /// 채팅 타일 — 스레드 몸에 정책 · 지침을 싣지 않고, 권한 모드 · 계획 · 질문 · 늘 허용을 다룬다.
    tile: bool,
    /// 채팅 타일 · 사이드 채팅 — 맥락 사용량 · 압축 · MCP 상태 · CLI 기본 모델 · 속도 등급을 다룬다(프로듀서는 거짓). 모두 안정 API 라 악수는 그대로다.
    meters: bool,
    speed: SpeedMeter,
    total_out_seen: Option<u64>,
    turn_out_base: u64,
    // 스레드 누계에서 턴 시작 직전 값을 뺀다. resume · fork는 첫 누계가 오기 전까지 기준을 모른다.
    usage_seen: Option<TurnUsage>,
    usage_base: Option<TurnUsage>,
    /// 사람이 고른 권한([`TILE_MODES`]) · 작업 모드([`COLLAB_MODES`]).
    perm_mode: Option<String>,
    collab_mode: Option<String>,
    /// CLI 가 알린 지금 설정.
    native: Native,
    plan_ok: bool,
    /// `collaborationMode/list` 가 답했다(오류 포함) — 답 전에는 계획 지원을 모르는 것이지 없는 것이 아니다.
    collab_known: bool,
    /// 이 프로세스가 권한 칸을 한 번 실었다 — 그 뒤로는 매 턴 싣는다(CLI 가 알린 값이 늦을 수 있어 그것으로 거르지 않는다).
    policy_sent: bool,
    /// `collaborationMode` 를 한 번 실었다 — 계획에서 나올 때 `default` 를 실어야 한다(남는 칸이다).
    collab_sent: bool,
    mode_sent: Option<(String, Vec<String>)>,
    collab_ev_sent: Option<(String, Vec<String>)>,
    /// 채팅 타일 — `skills/list` 의 켜진 스킬(줄 · 경로). 경로는 사건 · 스냅숏에 싣지 않는다.
    skills: Vec<(SlashCommand, String)>,
    cmd_sent: Option<Vec<SlashCommand>>,
    /// 다음 `encode_user` 가 실을 스킬(이름 · 경로).
    skills_pending: Vec<(String, String)>,
    ctx_sent: Option<(u64, Option<u64>)>,
    /// 마지막 `tokenUsage` 의 맥락 크기 · 최대치.
    last_used: Option<u64>,
    window: Option<u64>,
    /// 압축 op 가 보낸 `thread/compact/start` 의 턴이 아직 끝나지 않았다.
    compact_req: bool,
    /// 지금 압축 항목의 `trigger` · 시작 때의 맥락 크기 · 항목 사이에 온 `tokenUsage`(압축 뒤 크기 — 항목 끝보다 먼저 온다).
    compact_trigger: Option<&'static str>,
    compact_pre: Option<u64>,
    compact_post: Option<u64>,
    /// 채팅 타일 — 스레드 답의 `historyMode`(`legacy` 는 되감지 못한다).
    history_mode: Option<String>,
    /// 답을 기다리는 되감기의 기준 턴(미리 보기 · 실행은 요청의 `Purpose` 가 가른다) · 마지막 미리 보기가 센 턴 수 `(기준 턴, 수)`.
    rewind_req: Option<String>,
    rewind_turns: Option<(String, u32)>,
    /// MCP 상태(들어온 순서) · 마지막으로 낸 것 · 사람이 연 읽기.
    mcp: Vec<McpRow>,
    mcp_sent: Option<Vec<McpRow>>,
    mcp_read: Option<McpRead>,
    mcp_gen: u32,
    /// 채팅 타일 — 마지막으로 낸 목표.
    goal: Option<GoalView>,
    /// 이 프로세스에서 Aynx 가 `set` 으로 보낸 목표 글(다듬은 것) — CLI 는 출처를 알리지 않아 이것과 같은 글만 Aynx 의 목표로 본다.
    goal_set_by_us: Option<String>,
    /// 답을 기다리는 목표 줄이 실패하면 되돌릴 값.
    goal_prev: Option<Option<String>>,
    /// 모델마다 속도 등급(등급이 있는 모델만) · 스레드의 지금 값 · 사람이 고른 값.
    tiers: BTreeMap<String, Vec<Tier>>,
    thread_tier: Option<String>,
    tier: Option<String>,
    /// 사람이 부른 검토가 끝나지 않았다 · CLI 가 지은 표지 이름 · 턴이 서면 낼 시작 표지 · 답의 턴 id(A).
    review_req: bool,
    review_label: Option<String>,
    review_note: bool,
    review_root: Option<String>,
    /// 채팅 타일 — 하위 스레드(id →) · 에이전트 작업(하위 스레드 id →, 들어온 순서) · 살아 있는 unified exec 명령(item id →) ·
    /// 백그라운드 목록의 id(들어온 순서) · 마지막으로 낸 목록.
    subs: BTreeMap<String, SubThread>,
    agents: BTreeMap<String, TaskView>,
    agent_order: VecDeque<(u64, String)>,
    terms: BTreeMap<String, Term>,
    /// 끝난 백그라운드 셸의 출력 꼬리(오래된 것부터 잊는다).
    done_outs: VecDeque<(String, Ring)>,
    /// 작업이 선 차례 — 같은 턴 끝에 함께 넘어간 것은 이 차례로 목록에 든다.
    born: u64,
    bg_order: Vec<String>,
    bg_sent: Option<Vec<BgTask>>,
    /// 채팅 타일 — 끼워 넣었고 아직 대화에 적히지 않은 글 `(clientId, 요청 id, 성공 답을 받았다)`. 적히면(`item/started userMessage`) 뺀다.
    steering: Vec<(String, u64, bool)>,
    /// 끼워 넣기를 "끼울 수 없는 턴" 으로 거절한 턴 — 그 턴이 도는 동안은 쥔다.
    no_steer: Option<String>,
    /// 끼워 넣기가 턴 없음 · id 어긋남으로 거절된 턴 — 그 턴 id 로는 다시 끼우지 않고 `turn/start`(도는 일반 턴이면 CLI 가 끼운다)로 보낸다.
    steer_miss: Option<String>,
}

/// 답의 `cwd` 는 `/` 구분자로 온다.
fn same_dir(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    norm(a) == norm(b)
}

/// `skills/list` 답 — 이 cwd 의 항목(없으면 첫 항목)의 켜진 스킬. 꼴이 틀리면 `None`.
fn skills_of(result: &Value, cwd: &str) -> Option<Vec<(SlashCommand, String)>> {
    let data = result["data"].as_array()?;
    let entry = data.iter().find(|d| d["cwd"].as_str().is_some_and(|c| same_dir(c, cwd))).or(data.first())?;
    let mut out: Vec<(SlashCommand, String)> = Vec::new();
    for s in entry["skills"].as_array()? {
        let (Some(name), Some(path)) = (s["name"].as_str(), s["path"].as_str()) else { continue };
        if s["enabled"] != true || !slash_name_ok(name) || path.trim().is_empty() || out.iter().any(|(c, _)| c.name == name) {
            continue;
        }
        let desc = [&s["interface"]["shortDescription"], &s["shortDescription"], &s["description"]]
            .into_iter()
            .filter_map(Value::as_str)
            .find(|d| !d.trim().is_empty())
            .unwrap_or("");
        let line = SlashCommand { name: name.to_string(), description: slash_desc(desc), hint: String::new(), kind: "skill", aliases: Vec::new() };
        out.push((line, path.to_string()));
        if out.len() >= COMMANDS_MAX {
            break;
        }
    }
    Some(out)
}

fn thread_usage(total: &Value) -> Option<TurnUsage> {
    let input = total["inputTokens"].as_u64()?;
    let cached = total["cachedInputTokens"].as_u64()?;
    let output = total["outputTokens"].as_u64()?;
    (cached <= input).then_some(TurnUsage { input, cached, output })
}

fn usage_delta(base: TurnUsage, end: TurnUsage) -> Option<TurnUsage> {
    let input = end.input.checked_sub(base.input)?;
    let cached = end.cached.checked_sub(base.cached)?;
    let output = end.output.checked_sub(base.output)?;
    (cached <= input && (input > 0 || output > 0)).then_some(TurnUsage { input, cached, output })
}

enum ModeOwned {
    Fresh,
    Resume(String),
    /// 원본 · 이어받을 마지막 턴(없으면 끝까지).
    Fork(String, Option<String>),
}

/// 세지 않고 버린다. 뒤 둘은 채팅 타일 악수(`experimentalApi:true`)에서만 온다.
const QUIET: [&str; 14] = [
    "thread/started",
    "thread/status/changed",
    "thread/tokenUsage/updated",
    "thread/goal/cleared",
    "account/updated",
    "account/rateLimits/updated",
    "remoteControl/status/changed",
    "mcpServer/startupStatus/updated",
    "hook/started",
    "hook/completed",
    "warning",
    "deprecationNotice",
    "turn/moderationMetadata",
    "thread/readState/changed",
];

impl Codex {
    pub(crate) fn new(o: &Opts<'_>) -> Self {
        Codex {
            cwd: o.cwd.to_string(),
            model: o.model.to_string(),
            effort: o.effort.map(str::to_string),
            mode: match o.mode {
                Mode::Fresh => ModeOwned::Fresh,
                Mode::Resume { conv } => ModeOwned::Resume(conv.to_string()),
                Mode::Fork { from } => ModeOwned::Fork(from.to_string(), None),
            },
            client_version: o.client_version.to_string(),
            approval: "on-request",
            instructions: super::fixed_guide(),
            seq: 0,
            requests: BTreeMap::new(),
            thread: None,
            version: None,
            thread_model: None,
            thread_effort: None,
            effort_sent: false,
            first_model: None,
            first_effort: None,
            cli_model: None,
            restoring: false,
            models: None,
            efforts: BTreeMap::new(),
            ready: false,
            live_turn: None,
            queued: VecDeque::new(),
            pending: BTreeMap::new(),
            files: BTreeMap::new(),
            tools: BTreeSet::new(),
            mcp_calls: BTreeMap::new(),
            dropped: Dropped::default(),
            tile: false,
            meters: false,
            speed: SpeedMeter::default(),
            total_out_seen: None,
            turn_out_base: 0,
            usage_seen: matches!(o.mode, Mode::Fresh).then(TurnUsage::default),
            usage_base: None,
            perm_mode: None,
            collab_mode: None,
            native: Native::default(),
            plan_ok: false,
            collab_known: false,
            policy_sent: false,
            collab_sent: false,
            mode_sent: None,
            collab_ev_sent: None,
            skills: Vec::new(),
            cmd_sent: None,
            skills_pending: Vec::new(),
            ctx_sent: None,
            last_used: None,
            window: None,
            compact_req: false,
            compact_trigger: None,
            compact_pre: None,
            compact_post: None,
            history_mode: None,
            rewind_req: None,
            rewind_turns: None,
            mcp: Vec::new(),
            mcp_sent: None,
            mcp_read: None,
            mcp_gen: 0,
            goal: None,
            goal_set_by_us: None,
            goal_prev: None,
            tiers: BTreeMap::new(),
            thread_tier: None,
            tier: None,
            review_req: false,
            review_label: None,
            review_note: false,
            review_root: None,
            subs: BTreeMap::new(),
            agents: BTreeMap::new(),
            agent_order: VecDeque::new(),
            born: 0,
            terms: BTreeMap::new(),
            done_outs: VecDeque::new(),
            bg_order: Vec::new(),
            bg_sent: None,
            steering: Vec::new(),
            no_steer: None,
            steer_miss: None,
        }
    }

    /// 검토 장부 — 요청을 보낼 때(`req`)와 끝 · 실패 · 닫힘 때.
    fn review_reset(&mut self, req: bool) {
        (self.review_req, self.review_note, self.review_label, self.review_root) = (req, false, None, None);
    }

    /// 턴이 돌거나 · 보낸 글 · 압축 · 검토가 아직 턴을 열지 않았다.
    fn turn_busy(&self) -> bool {
        self.live_turn.is_some() || !self.queued.is_empty() || self.compact_req || self.review_req
    }

    /// 지금 모델(사람이 고른 것 · 없으면 스레드의 것).
    fn current_model(&self) -> Option<&str> {
        if self.model.is_empty() {
            self.thread_model.as_deref()
        } else {
            Some(&self.model)
        }
    }

    /// 사람이 고른 등급이 지금 모델의 목록에 있을 때만 — 없으면 칸째 뺀다(스레드 값 · 사용자 config).
    fn tier_for_turn(&self) -> Option<String> {
        let t = self.tier.as_deref()?;
        let list = self.tiers.get(self.current_model()?)?;
        list.iter().any(|x| x.id == t).then(|| t.to_string())
    }

    /// 바뀌었을 때만.
    fn goal_ev(&mut self, g: Option<GoalView>) -> Option<Ev> {
        if self.goal == g {
            return None;
        }
        self.goal = g.clone();
        Some(Ev::Goal { goal: g })
    }

    /// CLI 가 알린 `ThreadGoal` — 출처는 알리지 않는다. Aynx 가 보낸 글이면 Aynx 의 것 · 처음 보는 목표가 턴 안(`turn`)에서 섰으면 모델이 정한 것(표) ·
    /// 그 밖(붙을 때 이미 있던 목표)은 출처를 모른다 — 사람이 앞서 정한 것일 수 있어 표를 달지 않는다. 같은 목표는 처음 판정을 잇는다.
    fn goal_from(&mut self, g: &Value, turn: Option<&str>) -> Option<Ev> {
        let ours = self.goal_set_by_us.as_deref().is_some_and(|o| g["objective"].as_str().map(str::trim) == Some(o));
        let mut view = goal_view(g, false)?;
        view.auto = match self.goal.as_ref() {
            _ if ours => false,
            Some(prev) if prev.objective == view.objective => prev.auto,
            _ => turn.is_some(),
        };
        self.goal_ev(Some(view))
    }

    /// 바뀌었을 때만(`list` 는 사람이 물었으니 늘 낸다).
    fn mcp_ev(&mut self, source: &'static str) -> Option<Ev> {
        if source != "list" && self.mcp_sent.as_ref() == Some(&self.mcp) {
            return None;
        }
        self.mcp_sent = Some(self.mcp.clone());
        Some(Ev::McpStatus { servers: self.mcp.clone(), source })
    }

    /// `mcpServer/startupStatus/updated` — 이름 · 상태 낱말 · 실패 까닭 낱말만(`error` 글은 읽지 않는다).
    fn on_mcp_startup(&mut self, p: &Value) -> Option<Ev> {
        let name = p["name"].as_str().and_then(mcp_row_name)?;
        let state = match p["status"].as_str().unwrap_or("") {
            "starting" => "connecting",
            "ready" => "connected",
            "failed" if p["failureReason"] == "reauthenticationRequired" => "needsAuth",
            "failed" => "failed",
            "cancelled" => "cancelled",
            _ => "unknown",
        };
        match self.mcp.iter_mut().find(|r| r.name == name) {
            Some(r) => r.state = state,
            None => push_mcp_row(&mut self.mcp, McpRow { name, state, auth: None, tools: None, scope: "config" }),
        }
        self.mcp_ev("startup")
    }

    /// 사람이 연 읽기의 한 쪽 — 다음 쪽이 있으면 그 읽기의 몸으로 이어 묻는다(상한 안에서).
    fn on_mcp_page(&mut self, gen: u32, error: Option<String>, r: &Value) -> Step {
        if self.mcp_read.as_ref().is_none_or(|m| m.gen != gen) {
            return Step::default();
        }
        let Some(mut read) = self.mcp_read.take() else { return Step::default() };
        if error.is_some() || !r["data"].is_array() {
            return Step::ev(Ev::Notice { code: "mcp-status-failed", detail: None });
        }
        for row in mcp_rows_codex(&r["data"], &self.mcp) {
            push_mcp_row(&mut read.rows, row);
        }
        let next = r["nextCursor"].as_str().filter(|c| !c.is_empty()).map(str::to_string);
        if let (Some(cursor), Some(thread)) = (next, self.thread.clone()) {
            if read.pages < MCP_PAGES_MAX && read.rows.len() < MCP_ROWS_MAX {
                read.pages += 1;
                let params = json!({"threadId": thread, "detail": "toolsAndAuthOnly", "limit": MCP_PAGE, "cursor": cursor});
                let line = self.request(Purpose::McpList(gen), "mcpServerStatus/list", params);
                self.mcp_read = Some(read);
                return Step::line(line);
            }
        }
        self.mcp = read.rows;
        Step { evs: self.mcp_ev("list").into_iter().collect(), stdin: Vec::new() }
    }

    fn rewind_ok(&self) -> bool {
        self.history_mode.as_deref() != Some("legacy")
    }

    fn on_rewind_answer(&mut self, purpose: Purpose, error: Option<String>, r: &Value) -> Step {
        let Some(anchor) = self.rewind_req.take() else {
            self.dropped.unknown += 1;
            return Step::default();
        };
        let failed = |e: String| RewindMore { error: Some(rewind_error(&e)), ..Default::default() };
        let ev = match (purpose, error) {
            (Purpose::RewindPreview, None) => {
                let ids: Vec<&str> = r["data"].as_array().into_iter().flatten().filter_map(|t| t["id"].as_str()).collect();
                match ids.iter().position(|id| *id == anchor) {
                    Some(i) => {
                        let n = (i + 1) as u32;
                        self.rewind_turns = Some((anchor.clone(), n));
                        rewind_ev(RewindPhase::Preview, &anchor, "conversation", true, RewindMore { turns: Some(n), ..Default::default() })
                    }
                    None if r["nextCursor"].as_str().is_some_and(|c| !c.is_empty()) => {
                        rewind_ev(RewindPhase::Preview, &anchor, "conversation", true, RewindMore::default())
                    }
                    None => rewind_ev(RewindPhase::Preview, &anchor, "conversation", false, failed("turn not found".into())),
                }
            }
            (Purpose::RewindPreview, Some(e)) => rewind_ev(RewindPhase::Preview, &anchor, "conversation", false, failed(e)),
            (_, None) => {
                if let Some(m) = str_of(&r["thread"]["historyMode"]) {
                    self.history_mode = Some(m);
                }
                let turns = self.rewind_turns.take().filter(|(a, _)| *a == anchor).map(|(_, n)| n);
                rewind_ev(RewindPhase::Done, &anchor, "conversation", true, RewindMore { turns, ..Default::default() })
            }
            (_, Some(e)) => rewind_ev(RewindPhase::Failed, &anchor, "conversation", false, failed(e)),
        };
        Step::ev(ev)
    }

    pub(crate) fn tile(o: &TileOpts<'_>) -> Self {
        let base = Opts {
            exe: o.exe,
            mode: o.mode,
            cwd: o.cwd,
            model: o.model,
            effort: o.effort,
            mcp_names: &[],
            client_version: o.client_version,
            mcp: o.mcp,
            external: o.external,
        };
        let legacy = o.perm_mode == Some(LEGACY_PLAN);
        let perm_mode = if legacy { Some("readOnly") } else { o.perm_mode.filter(|m| TILE_MODES.contains(m)) };
        let word = |w: Option<&str>| w.filter(|w| word_ok(w)).map(str::to_string);
        let mut inner = Codex::new(&base);
        if let (ModeOwned::Fork(_, through), Some(t)) = (&mut inner.mode, o.fork_through.filter(|t| uuid_ok(t))) {
            *through = Some(t.to_string());
        }
        Codex {
            tile: true,
            meters: true,
            instructions: String::new(),
            perm_mode: perm_mode.map(str::to_string),
            collab_mode: legacy.then(|| LEGACY_PLAN.to_string()),
            first_model: word(o.first_model),
            first_effort: word(o.first_effort),
            ..inner
        }
    }

    /// 사람이 고른 속도 등급. 턴 몸에만 싣는다(실행 인자 · 스레드 몸 · 사용자 config 에는 없다).
    pub(crate) fn with_tier(mut self, tier: Option<&str>) -> Self {
        self.tier = tier.filter(|t| self.meters && tier_ok(t)).map(str::to_string);
        self
    }

    /// 사이드 채팅 — 맥락 사용량 · 압축 · MCP 상태 · CLI 기본 모델 · 속도 등급을 연다(인자 · 정책 · 악수는 그대로). [`Self::with_tier`] 보다 먼저.
    pub(crate) fn with_meters(mut self) -> Self {
        self.meters = true;
        self
    }

    /// 채팅 타일 — 서버가 기억한 작업 모드([`COLLAB_MODES`] 밖은 버린다 · `None` = 그대로). 다시 띄울 때 쓴다.
    pub(crate) fn with_collab_mode(mut self, mode: Option<&str>) -> Self {
        if let Some(m) = mode.filter(|m| self.tile && COLLAB_MODES.contains(m)) {
            self.collab_mode = Some(m.to_string());
        }
        self
    }

    fn collab_choices(&self) -> Vec<String> {
        COLLAB_MODES.iter().filter(|m| **m != "plan" || self.plan_ok).map(|s| s.to_string()).collect()
    }

    /// 고른 계획을 실을 수 없으면 턴을 막는 이유 — 조용히 기본으로 보내면 넓은 권한(Full Access)이 계획 없이 돈다.
    /// 목록이 아직 답하지 않았으면 막지 않는다(CLI 가 판단한다). 풀려면 사람이 Default 를 고르거나 모델을 고른다.
    fn collab_blocked(&self) -> Option<&'static str> {
        if !self.tile || self.collab_mode.as_deref() != Some("plan") {
            return None;
        }
        if self.collab_known && !self.plan_ok {
            return Some("unsupported");
        }
        // `collaborationMode.settings.model` 은 이름이어야 한다
        (self.model.is_empty() && self.thread_model.is_none()).then_some("not-ready")
    }

    /// 채팅 타일 · 준비된 뒤 · 바뀌었을 때만.
    fn mode_ev(&mut self) -> Option<Ev> {
        if !self.tile || !self.ready {
            return None;
        }
        let mode = self.perm_mode.clone().or_else(|| self.native.perm().map(str::to_string))?;
        let now = (mode, TILE_MODES.iter().map(|s| s.to_string()).collect::<Vec<String>>());
        if self.mode_sent.as_ref() == Some(&now) {
            return None;
        }
        self.mode_sent = Some(now.clone());
        Some(Ev::CliMode { mode: now.0, choices: now.1, chosen: None })
    }

    /// [`Self::mode_ev`] 의 작업 모드 짝 — CLI 가 알리지 않았으면 `default`. 고른 계획은 고를 수 없어도 그대로 알린다
    /// (choices 밖이면 프런트가 낯선 값으로 보이고 Default 로 풀 수 있다).
    fn collab_ev(&mut self) -> Option<Ev> {
        if !self.tile || !self.ready {
            return None;
        }
        let mode = self.collab_mode.clone().or_else(|| self.native.collab.clone()).unwrap_or_else(|| "default".into());
        let now = (mode, self.collab_choices());
        if self.collab_ev_sent.as_ref() == Some(&now) {
            return None;
        }
        self.collab_ev_sent = Some(now.clone());
        Some(Ev::CliCollab { mode: now.0, choices: now.1, chosen: None })
    }

    /// `turn/start` 의 정책 칸 — 축마다 사람이 고른 것이 있을 때만(남는 칸이다). 권한은 처음 한 번만 CLI 가 이미 그 모드면 싣지 않는다 —
    /// 사용자 config 의 세부(네트워크 · 쓰기 경로)를 덮지 않게. 한 번 실은 뒤로는 매 턴 싣는다.
    fn add_policy(&mut self, params: &mut Value) {
        if !self.tile {
            return;
        }
        if let Some((m, (approval, sandbox, reviewer))) = self.perm_mode.clone().and_then(|m| preset(&m).map(|p| (m, p))) {
            if self.policy_sent || self.native.perm() != Some(m.as_str()) {
                params["approvalPolicy"] = json!(approval);
                params["sandboxPolicy"] = json!({"type": sandbox});
                params["approvalsReviewer"] = json!(reviewer);
                self.policy_sent = true;
            }
        }
        // 실을 수 없는 계획은 [`Self::collab_blocked`] 가 턴 전에 막는다
        let collab = match self.collab_mode.as_deref() {
            Some("plan") => "plan",
            Some(_) if self.collab_sent || self.native.collab.as_deref().is_some_and(|c| c != "default") => "default",
            _ => return,
        };
        let model = if self.model.is_empty() { self.thread_model.clone().map(Value::String).unwrap_or(Value::Null) } else { json!(self.model) };
        params["collaborationMode"] =
            json!({"mode": collab, "settings": {"model": model, "reasoning_effort": self.effort, "developer_instructions": null}});
        self.collab_sent = true;
    }

    pub(crate) fn room_instructions(mut self, instructions: String) -> Self {
        self.instructions = instructions;
        self
    }

    pub(crate) fn person_instructions(mut self, person: Option<&str>) -> Self {
        self.instructions = super::codex_instructions(person);
        self
    }

    /// `approvalPolicy: never` — 읽기 전용 샌드박스 밖이 필요한 명령은 승인 요청 없이 실패한다.
    pub(crate) fn producer(mut self, instructions: String) -> Self {
        self.approval = "never";
        self.instructions = instructions;
        self
    }

    fn request(&mut self, purpose: Purpose, method: &str, params: Value) -> String {
        self.seq += 1;
        self.requests.insert(self.seq, purpose);
        json!({"jsonrpc": "2.0", "id": self.seq, "method": method, "params": params}).to_string()
    }

    /// 빈 값 = CLI 기본(`null`) — 채팅 타일이 이 대화의 처음 모델을 알면 그 이름(한 번 실은 모델은 `null` 로 돌아오지 않는다).
    fn model_json(&self) -> Value {
        match (self.model.is_empty(), &self.first_model) {
            (false, _) => json!(self.model),
            (true, Some(m)) => json!(m),
            (true, None) => Value::Null,
        }
    }

    /// 고르지 않았을 때 CLI 가 쓸 강도 — 처음 값을 알면 그것, 아니면 스레드가 처음 알린 값.
    fn unpicked_effort(&self) -> Option<String> {
        self.first_effort.clone().or_else(|| self.thread_effort.clone())
    }

    /// Default 되돌리기의 확인 — CLI 가 처음 모델이 된 것을 본 뒤에만 낸다(틀린 이름을 보이느니 안 보인다).
    fn restored_ev(&mut self) -> Option<Ev> {
        if !self.restoring || !self.model.is_empty() || self.cli_model.is_none() || self.cli_model != self.first_model {
            return None;
        }
        self.restoring = false;
        Some(Ev::CliDefault { model: self.cli_model.clone()?, effort: self.unpicked_effort() })
    }

    fn thread_request(&mut self) -> String {
        // `baseInstructions` 는 기본 지침을 갈아 끼우니 쓰지 않는다.
        let base = if self.tile {
            json!({"cwd": self.cwd, "model": self.model_json()})
        } else {
            json!({"cwd": self.cwd, "model": self.model_json(), "approvalPolicy": self.approval, "sandbox": "read-only",
                "developerInstructions": self.instructions})
        };
        let (method, params) = match &self.mode {
            ModeOwned::Fresh => ("thread/start", base),
            ModeOwned::Resume(id) => ("thread/resume", with(base, &[("threadId", json!(id)), ("excludeTurns", json!(true))])),
            ModeOwned::Fork(id, through) => {
                let mut p = with(base, &[("threadId", json!(id)), ("excludeTurns", json!(true))]);
                if let Some(t) = through {
                    p["lastTurnId"] = json!(t);
                }
                ("thread/fork", p)
            }
        };
        self.request(Purpose::Thread, method, params)
    }

    fn maybe_ready(&mut self) -> Vec<Ev> {
        if self.ready || self.thread.is_none() || self.models.is_none() {
            return Vec::new();
        }
        self.ready = true;
        let mut efforts = self.efforts.clone();
        if let Some(l) = self.thread_model.as_ref().and_then(|m| self.efforts.get(m)) {
            efforts.insert(String::new(), l.clone());
        }
        let mut evs = vec![Ev::Ready {
            cli: Cli::Codex,
            version: self.version.clone(),
            model: self.thread_model.clone().or_else(|| (!self.model.is_empty()).then(|| self.model.clone())),
            models: self.models.clone().unwrap_or_default(),
            efforts,
            conversation_id: self.thread.clone(),
        }];
        // 고른 모델이 없을 때의 스레드 값이 CLI 기본이다 — `model/list` 의 `isDefault` · `defaultReasoningEffort` 는 사용자 config 를 따르지 않는다(실측)
        if let Some(model) = self.thread_model.clone().filter(|m| self.meters && self.model.is_empty() && word_ok(m)) {
            evs.push(Ev::CliDefault { model, effort: self.unpicked_effort() });
        }
        evs.extend(self.mode_ev());
        evs.extend(self.collab_ev());
        if self.meters && (!self.tiers.is_empty() || self.thread_tier.is_some()) {
            evs.push(Ev::ServiceTiers { by_model: self.tiers.clone(), thread: self.thread_tier.clone() });
        }
        if !tested(self.version.as_deref()) {
            evs.push(Ev::Notice { code: "untested-version", detail: self.version.clone() });
        }
        evs
    }

    fn on_response(&mut self, v: &Value) -> Step {
        let Some(purpose) = v["id"].as_u64().and_then(|id| self.requests.remove(&id)) else {
            self.dropped.unknown += 1;
            return Step::default();
        };
        let error = v.get("error").map(|e| one_line(e["message"].as_str().unwrap_or("error")));
        let r = &v["result"];
        match (purpose, error) {
            (Purpose::Initialize, None) => {
                let mut stdin = vec![json!({"jsonrpc": "2.0", "method": "initialized"}).to_string()];
                stdin.push(self.request(Purpose::ModelList, "model/list", json!({})));
                if self.tile {
                    stdin.push(self.request(Purpose::CollabList, "collaborationMode/list", json!({})));
                }
                stdin.push(self.thread_request());
                // 채팅 타일만 — `/` 메뉴의 스킬 목록은 여기서 한 번 읽는다(`skills/changed` 뒤 다시 읽지 않는다)
                if self.tile {
                    let cwds = json!({"cwds": [self.cwd]});
                    stdin.push(self.request(Purpose::SkillsList, "skills/list", cwds));
                }
                Step { evs: Vec::new(), stdin }
            }
            (Purpose::Initialize | Purpose::Thread, Some(e)) => Step {
                evs: vec![Ev::Notice { code: "handshake-failed", detail: Some(e) }, Ev::Exited { code: None, reason: "protocol" }],
                stdin: Vec::new(),
            },
            (Purpose::ModelList, e) => {
                let models = if e.is_some() {
                    Vec::new()
                } else {
                    r["data"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|m| m["hidden"] != true)
                        .filter_map(|m| m["id"].as_str().map(str::to_string))
                        .collect()
                };
                if e.is_none() {
                    self.efforts = model_list_efforts(r);
                    if self.meters {
                        self.tiers = model_list_tiers(r);
                    }
                }
                self.models = Some(models);
                Step { evs: self.maybe_ready(), stdin: Vec::new() }
            }
            // 오류는 악수 실패가 아니다 — 칩에 계획이 없을 뿐
            (Purpose::CollabList, e) => {
                self.collab_known = true;
                self.plan_ok = e.is_none()
                    && r["data"].as_array().into_iter().flatten().any(|m| {
                        [&m["mode"], &m["name"]].into_iter().filter_map(Value::as_str).any(|s| s.eq_ignore_ascii_case("plan"))
                    });
                Step { evs: self.collab_ev().into_iter().collect(), stdin: Vec::new() }
            }
            (Purpose::Thread, None) => {
                let Some(id) = r["thread"]["id"].as_str() else {
                    return Step {
                        evs: vec![Ev::Notice { code: "handshake-failed", detail: None }, Ev::Exited { code: None, reason: "protocol" }],
                        stdin: Vec::new(),
                    };
                };
                self.thread = Some(id.to_string());
                self.version = str_of(&r["thread"]["cliVersion"]);
                self.thread_model = str_of(&r["model"]);
                self.thread_effort = str_of(&r["reasoningEffort"]).filter(|e| word_ok(e));
                self.cli_model = self.thread_model.clone();
                if self.tile {
                    self.native.merge(r);
                    self.history_mode = str_of(&r["thread"]["historyMode"]);
                }
                if self.meters {
                    self.thread_tier = r["serviceTier"].as_str().filter(|t| tier_ok(t)).map(str::to_string);
                }
                let mut evs = self.maybe_ready();
                if self.tile {
                    // 칸이 없거나 모르는 값이면 되감을 수 있다고 본다 — CLI 가 거절하면 `Failed` 로 말한다
                    evs.push(Ev::RewindCaps { files: false, conversation: self.rewind_ok() });
                }
                Step { evs, stdin: Vec::new() }
            }
            (Purpose::TurnStart, None) => {
                if self.live_turn.is_none() {
                    self.live_turn = str_of(&r["turn"]["id"]);
                }
                Step::default()
            }
            (Purpose::TurnStart, Some(e)) => {
                self.queued.pop_front();
                Step::ev(Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Error, message: Some(e) })
            }
            (Purpose::Interrupt, None) => Step::default(),
            (Purpose::Interrupt, Some(e)) => Step::ev(Ev::Notice { code: "interrupt-failed", detail: Some(e) }),
            // 오류 · 꼴이 틀림은 악수 실패가 아니다 — 메뉴에 스킬이 없을 뿐
            (Purpose::SkillsList, e) => {
                let Some(list) = e.is_none().then(|| skills_of(r, &self.cwd)).flatten() else {
                    self.dropped.unknown += 1;
                    return Step::default();
                };
                self.skills = list;
                let now: Vec<SlashCommand> = self.skills.iter().map(|(c, _)| c.clone()).collect();
                if self.cmd_sent.as_ref() == Some(&now) {
                    return Step::default();
                }
                self.cmd_sent = Some(now.clone());
                Step::ev(commands_ev(now, Vec::new()))
            }
            (p @ (Purpose::RewindPreview | Purpose::Revert), e) => self.on_rewind_answer(p, e, r),
            (Purpose::Compact, None) => Step::default(),
            (Purpose::Compact, Some(e)) => {
                self.compact_req = false;
                Step::ev(Ev::Notice { code: "compact-failed", detail: Some(e) })
            }
            (Purpose::Goal, None) => {
                self.goal_prev = None;
                let ev = r["goal"].is_object().then(|| self.goal_from(&r["goal"], None)).flatten();
                Step { evs: ev.into_iter().collect(), stdin: Vec::new() }
            }
            (Purpose::Goal, Some(e)) => {
                if let Some(prev) = self.goal_prev.take() {
                    self.goal_set_by_us = prev;
                }
                Step::ev(Ev::Notice { code: "goal-failed", detail: Some(e) })
            }
            // 턴은 `turn/started`(B) 가 연다 — 답의 턴 id(A)는 끝을 알아보는 데만 쓴다
            (Purpose::Review, None) => {
                self.review_root = str_of(&r["turn"]["id"]);
                Step::default()
            }
            (Purpose::Review, Some(e)) => {
                self.review_reset(false);
                Step::ev(Ev::Notice { code: "review-failed", detail: Some(e) })
            }
            (Purpose::McpList(gen), e) => self.on_mcp_page(gen, e, r),
            // `{terminated:false}` 는 이미 끝난 것이다(실측) — 오류가 아니다. 멈춤은 뒤따르는 끝 줄로만 안다
            (Purpose::StopTask, None) => Step::default(),
            (Purpose::StopTask, Some(e)) => Step::ev(Ev::Notice { code: "stop-task-failed", detail: Some(e) }),
            // 받아 줄 세웠다 — 읽힘은 뒤따르는 `item/started userMessage{clientId}`
            (Purpose::Steer, None) => {
                if let Some(s) = self.steering.iter_mut().find(|s| Some(s.1) == v["id"].as_u64()) {
                    s.2 = true;
                }
                Step::default()
            }
            // -32600 셋(실측): 검토 · 압축 턴 = `activeTurnNotSteerable` · 턴 없음 · id 어긋남. 어느 쪽이든 글은 CLI 에 없다 — 서버가 쥐고 다시 보낸다
            (Purpose::Steer, Some(_)) => {
                let Some(at) = self.steering.iter().position(|s| Some(s.1) == v["id"].as_u64()) else { return Step::default() };
                let (id, _, _) = self.steering.remove(at);
                if v["error"]["data"]["codexErrorInfo"]["activeTurnNotSteerable"].is_object() {
                    self.no_steer = self.live_turn.clone();
                } else {
                    self.steer_miss = self.live_turn.clone();
                }
                Step::ev(Ev::UserBounced { client_id: id })
            }
        }
    }

    /// 같은 값이면 내지 않는다.
    fn context_ev(&mut self, used: u64, window: Option<u64>) -> Option<Ev> {
        if !self.meters || self.ctx_sent == Some((used, window)) {
            return None;
        }
        self.ctx_sent = Some((used, window));
        Some(Ev::ContextUsage { used, window, source: "tokenUsage" })
    }

    fn on_server_request(&mut self, v: &Value, method: &str) -> Step {
        let raw_id = v["id"].clone();
        let key = raw_id.to_string();
        let p = &v["params"];
        let mut session = false;
        // 하위 스레드의 승인도 카드로 뜨고 같은 id 로 답한다 — 어느 스레드인지는 거두는 때만 가른다
        let sub = if self.tile && !self.is_main(p) { str_of(&p["threadId"]) } else { None };
        let ev = match method {
            "item/commandExecution/requestApproval" => {
                let reason = p["reason"].as_str().unwrap_or("");
                let cwd = p["cwd"].as_str().unwrap_or("");
                let full = full_command(p);
                session = self.tile && !patch_command(&full);
                let input = self.tile.then(|| {
                    let item = p["itemId"].as_str().and_then(|i| self.files.get(i));
                    patch_command(&full).then(|| tile_patch_input(p, &full, item)).flatten().unwrap_or_else(|| tile_command_input(p))
                });
                let title = one_line(&display_command(p));
                Ev::Permission {
                    request_id: key.clone(),
                    kind: PermKind::Command,
                    detail: cap(&[reason, cwd].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join("\n")),
                    tool_name: "commandExecution".into(),
                    input: input.and_then(tile_input),
                    session_allow: session.then(|| SessionAllow { kind: "command", detail: title.clone() }),
                    title,
                }
            }
            "item/fileChange/requestApproval" => {
                let (paths, diff, shown) = p["itemId"].as_str().and_then(|i| self.files.get(i)).cloned().unwrap_or_default();
                let reason = p["reason"].as_str().unwrap_or("");
                let input = (self.tile && !shown.is_empty()).then(|| tile_file_input(&paths, &shown, reason)).flatten();
                Ev::Permission {
                    request_id: key.clone(),
                    kind: PermKind::FileChange,
                    title: one_line(&paths.join(", ")),
                    detail: cap(&[reason, diff.as_str()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join("\n")),
                    tool_name: "fileChange".into(),
                    input,
                    session_allow: None,
                }
            }
            "item/tool/requestUserInput" if self.tile => {
                let Some((ev, questions)) = tile_question(&key, p) else {
                    // 비밀 질문 · 못 그리는 꼴 — 질문 글을 어디에도 싣지 않는다
                    let line = json!({"jsonrpc": "2.0", "id": raw_id, "error": {"code": UNSUPPORTED, "message": TILE_USE_TERMINAL}}).to_string();
                    return Step { evs: vec![Ev::Notice { code: "needs-terminal", detail: Some(method.into()) }], stdin: vec![line] };
                };
                self.pending.insert(key, Pending { raw_id, elicitation: false, session: None, question: Some(questions), thread: sub });
                return Step::ev(ev);
            }
            "mcpServer/elicitation/request" if p["_meta"]["codex_approval_kind"] == "mcp_tool_call" => {
                let server = p["serverName"].as_str().unwrap_or("").to_string();
                // 요청의 `_meta.tool_name` 이 기준 — 같은 서버의 도구가 동시에 물을 수 있다. 그 칸이 없는 옛 CLI 만 막 시작한 도구 이름으로 짐작한다
                let tool = match p["_meta"].get("tool_name") {
                    None => self.mcp_calls.get(&server).cloned().unwrap_or_default(),
                    Some(t) => t.as_str().map(|t| clip(&one_line(t), MCP_IDENT_MAX).0).unwrap_or_default(),
                };
                let session = (self.tile && mcp_session_ok(p)).then_some(SessionReply::McpTool);
                let params = &p["_meta"]["tool_params"];
                let shown = if params.as_object().is_some_and(|o| !o.is_empty()) {
                    serde_json::to_string_pretty(params).unwrap_or_default()
                } else {
                    p["message"].as_str().unwrap_or("").to_string()
                };
                let title = if tool.is_empty() { server.clone() } else { format!("{server} · {tool}") };
                // 인자가 상한을 넘으면 이름만 — 카드는 인자를 `detail` 로 그린다
                let input = self.tile.then(|| {
                    let args = if params.is_object() { params.clone() } else { json!({}) };
                    tile_input(json!({"server": server, "tool": tool, "arguments": args})).unwrap_or_else(|| json!({"server": server, "tool": tool}))
                });
                let ev = Ev::Permission {
                    request_id: key.clone(),
                    kind: PermKind::McpTool,
                    title: one_line(&title),
                    detail: cap(&shown),
                    tool_name: format!("mcp__{server}__{tool}"),
                    input: input.and_then(tile_input),
                    session_allow: session.map(|_| SessionAllow { kind: "mcp", detail: format!("{server} · {tool}") }),
                };
                self.pending.insert(key, Pending { raw_id, elicitation: true, session, question: None, thread: sub });
                return Step::ev(ev);
            }
            "mcpServer/elicitation/request" => {
                let line = json!({"jsonrpc": "2.0", "id": raw_id, "result": {"action": "cancel"}}).to_string();
                return Step { evs: vec![Ev::Notice { code: "unsupported-request", detail: Some(method.into()) }], stdin: vec![line] };
            }
            _ => {
                let message =
                    if self.tile { TILE_USE_TERMINAL.to_string() } else { format!("Aynx side chat does not handle {method} — ask in plain text") };
                let line = json!({"jsonrpc": "2.0", "id": raw_id, "error": {"code": UNSUPPORTED, "message": message}}).to_string();
                return Step { evs: vec![Ev::Notice { code: "unsupported-request", detail: Some(one_line(method)) }], stdin: vec![line] };
            }
        };
        let session = session.then_some(SessionReply::Command);
        self.pending.insert(key, Pending { raw_id, elicitation: false, session, question: None, thread: sub });
        Step::ev(ev)
    }

    fn on_notification(&mut self, v: &Value, method: &str) -> Step {
        let p = &v["params"];
        let item = &p["item"];
        let item_id = || item["id"].as_str().unwrap_or("").to_string();
        // 하위 에이전트 스레드의 줄은 같은 연결로 섞여 온다 — 본 대화의 줄 · 턴 상태 · 사용량에 닿지 않게 여기서 가른다(채팅 타일은 작업 진행으로만 쓰고,
        // 사이드 채팅 · 프로듀서는 버린다). 거둔 요청 알림은 어느 스레드 것이든 그 요청 장부를 본다
        if method != "serverRequest/resolved" && !self.is_main(p) {
            return if self.tile { self.on_sub(method, p) } else { Step::default() };
        }
        let ev = match method {
            // 사람 글 없이 서는 턴(목표 · resume 뒤 CLI 스스로)도 같은 길이다. 검토 턴은 여기 id(B)로만 끊긴다
            "turn/started" => {
                self.live_turn = str_of(&p["turn"]["id"]);
                if self.tile {
                    self.usage_base = self.usage_seen.take().filter(|_| !self.compact_req);
                }
                if self.meters && !self.compact_req {
                    self.turn_out_base = self.total_out_seen.unwrap_or(0);
                    self.speed.on_turn_start_now();
                }
                let mut evs = vec![Ev::TurnStarted { turn: self.live_turn.clone() }];
                if std::mem::take(&mut self.review_note) {
                    evs.push(Ev::Review { phase: ReviewPhase::Started, label: self.review_label.clone().unwrap_or_default(), text: None });
                }
                return Step { evs, stdin: Vec::new() };
            }
            "turn/completed" => {
                let t = &p["turn"];
                let (outcome, message) = match t["status"].as_str().unwrap_or("") {
                    "completed" => (Outcome::Ok, None),
                    "interrupted" => (Outcome::Interrupted, None),
                    _ => (Outcome::Error, Some(one_line(t["error"]["message"].as_str().unwrap_or("turn failed")))),
                };
                // 검토 턴의 끝은 A 로 온다 — 화면에는 연 턴(B)의 끝으로 알린다
                let review_end = self.review_req && self.review_root.is_some() && str_of(&t["id"]) == self.review_root;
                let turn = if review_end { self.live_turn.clone() } else { str_of(&t["id"]) };
                // 끊긴 검토도 CLI 는 끝 항목을 낸다 — 끝 표지는 턴의 결말로 가른다
                let review_mark = review_end.then(|| Ev::Review {
                    phase: if outcome == Outcome::Interrupted { ReviewPhase::Stopped } else { ReviewPhase::Done },
                    label: self.review_label.clone().unwrap_or_default(),
                    text: None,
                });
                if review_end {
                    self.review_reset(false);
                }
                self.live_turn = None;
                self.files.clear();
                self.compact_req = false;
                // 시작한 압축 항목이 끝나지 않은 턴 — 끊었으면 멈춤, 아니면 실패로 "압축하는 중" 줄을 닫는다
                let unfinished = self.meters && self.compact_trigger.is_some();
                (self.compact_trigger, self.compact_pre, self.compact_post) = (None, None, None);
                let mut evs = if self.tile { self.resolve_turn(None) } else { self.resolve_all(ResolvedBy::Cli) };
                // 끝나지 않은 명령 · 하위 에이전트는 백그라운드로 남는다 — 턴 끝보다 먼저 낸다(화면이 턴 끝 알림을 고를 때 목록을 안다)
                if self.tile {
                    evs.extend(self.main_turn_left());
                }
                if unfinished {
                    evs.push(match outcome {
                        Outcome::Interrupted => Ev::Notice { code: "compact-canceled", detail: None },
                        _ => Ev::Notice { code: "compact-failed", detail: Some(message.clone().unwrap_or_else(|| "turn ended".into())) },
                    });
                }
                evs.extend(review_mark);
                if self.meters {
                    evs.extend(self.speed.on_turn_end_now());
                }
                let usage = self.usage_base.take().zip(self.usage_seen).and_then(|(base, end)| usage_delta(base, end));
                evs.push(Ev::TurnEnded { turn, outcome, message, usage });
                // 받아 줄 세웠는데 적히지 않은 끼워 넣기는 끊기에 버려진 것이다 — 턴 끝 뒤에 알려 서버가 새 턴으로 보낸다.
                // 아직 답이 없는 것은 그 답(오류)이 알린다
                if self.tile {
                    let (lost, wait): (Vec<_>, Vec<_>) = std::mem::take(&mut self.steering).into_iter().partition(|s| s.2);
                    self.steering = wait;
                    evs.extend(lost.into_iter().map(|(client_id, _, _)| Ev::UserBounced { client_id }));
                }
                (self.no_steer, self.steer_miss) = (None, None);
                return Step { evs, stdin: Vec::new() };
            }
            // MCP 상태 · 압축 · 맥락 사용량은 사이드 채팅도(`meters`), 그 밖의 `self.tile` 갈래는 채팅 타일만 — 프로듀서는 지금 그대로(`QUIET` · 모르는 알림 · 도구 줄)
            "mcpServer/startupStatus/updated" if self.meters => return Step { evs: self.on_mcp_startup(p).into_iter().collect(), stdin: Vec::new() },
            "thread/goal/updated" if self.tile => {
                let ev = p["goal"].is_object().then(|| self.goal_from(&p["goal"], p["turnId"].as_str())).flatten();
                return Step { evs: ev.into_iter().collect(), stdin: Vec::new() };
            }
            "thread/goal/cleared" if self.tile => {
                self.goal_set_by_us = None;
                return Step { evs: self.goal_ev(None).into_iter().collect(), stdin: Vec::new() };
            }
            "item/started" if self.tile && item["type"] == "enteredReviewMode" => {
                let label = clip(&one_line(item["review"].as_str().unwrap_or("")), 120).0;
                self.review_label = Some(label.clone());
                if self.live_turn.is_none() {
                    self.review_note = true;
                    return Step::default();
                }
                Ev::Review { phase: ReviewPhase::Started, label, text: None }
            }
            "item/completed" if self.tile && item["type"] == "enteredReviewMode" => return Step::default(),
            "item/started" if self.tile && item["type"] == "exitedReviewMode" => return Step::default(),
            // 결과 글은 뒤따르는 `agentMessage` 와 같다 — 표지에는 싣지 않고, 끝 표지는 턴 끝에 낸다
            "item/completed" if self.tile && item["type"] == "exitedReviewMode" => return Step::default(),
            // 검토 턴에서 CLI 가 지은 지시 글 — 사람 말이 아니다(보낸 글의 자리도 쓰지 않는다)
            "item/started" if self.tile && self.review_req && item["type"] == "userMessage" && item["clientId"].is_null() => return Step::default(),
            "item/agentMessage/delta" => Ev::TextDelta { item: str_of(&p["itemId"]), text: p["delta"].as_str().unwrap_or("").into() },
            // 채팅 타일만 — 계획 항목은 글 덩어리(`#plan` 꼬리 · 승인 요청 없음). 사이드 채팅은 모르는 알림 · 도구 줄 그대로
            "item/plan/delta" if self.tile => {
                Ev::TextDelta { item: Some(format!("{}#plan", p["itemId"].as_str().unwrap_or(""))), text: p["delta"].as_str().unwrap_or("").into() }
            }
            "item/started" if self.tile && item["type"] == "plan" => return Step::default(),
            "item/completed" if self.tile && item["type"] == "plan" => {
                Ev::Text { item: Some(format!("{}#plan", item_id())), text: item["text"].as_str().unwrap_or("").into() }
            }
            // 압축 항목은 도구 줄이 아니라 압축 표지. 프로듀서는 모르는 종류 갈래(도구 줄) 그대로
            "item/started" if self.meters && item["type"] == "contextCompaction" => {
                let trigger = if self.compact_req { "manual" } else { "auto" };
                self.compact_trigger = Some(trigger);
                self.compact_pre = self.last_used;
                self.compact_post = None;
                let mut step = Step::ev(Ev::Compaction { phase: CompactPhase::Started, trigger: Some(trigger.into()), pre_tokens: None, post_tokens: None });
                step.evs.extend(self.speed.on_pause_now());
                return step;
            }
            "item/completed" if self.meters && item["type"] == "contextCompaction" => {
                let trigger = self.compact_trigger.take().unwrap_or(if self.compact_req { "manual" } else { "auto" });
                let pre = self.compact_pre.take().or(self.last_used);
                Ev::Compaction { phase: CompactPhase::Done, trigger: Some(trigger.into()), pre_tokens: pre, post_tokens: self.compact_post.take() }
            }
            // 맥락 사용량은 받기만 — 압축 직후의 `last` 는 `totalTokens` 만 차 있다
            "thread/tokenUsage/updated" if self.meters => {
                let tu = &p["tokenUsage"];
                if self.tile {
                    // 같은 알림이 여러 번 오거나 도구 요청이 섞여도 마지막 누계만 센다.
                    self.usage_seen = thread_usage(&tu["total"]);
                }
                if let Some(total) = tu["total"]["outputTokens"].as_u64() {
                    self.total_out_seen = Some(total);
                    if self.compact_trigger.is_none() {
                        self.speed.on_exact_total(total.saturating_sub(self.turn_out_base));
                    }
                } else if self.compact_trigger.is_none() {
                    if let Some(last_out) = tu["last"]["outputTokens"].as_u64() {
                        self.speed.on_exact_step(last_out);
                    }
                }
                let Some(total) = tu["last"]["totalTokens"].as_u64() else { return Step::default() };
                let used = total.saturating_sub(tu["last"]["reasoningOutputTokens"].as_u64().unwrap_or(0));
                if let Some(w) = tu["modelContextWindow"].as_u64() {
                    self.window = Some(w);
                }
                self.last_used = Some(used);
                if self.compact_trigger.is_some() {
                    self.compact_post = Some(used);
                }
                return Step { evs: self.context_ev(used, self.window).into_iter().collect(), stdin: Vec::new() };
            }
            // 옛 압축 알림 · 스킬 바뀜(목록은 악수 끝에 한 번만 읽는다) · 되감기 끝(답이 이미 말했다)
            "thread/compacted" if self.meters => return Step::default(),
            "skills/changed" | "thread/reverted" if self.tile => return Step::default(),
            "thread/settings/updated" if self.tile => {
                self.native.merge(&p["threadSettings"]);
                let mut evs: Vec<Ev> = self.mode_ev().into_iter().chain(self.collab_ev()).collect();
                if let Some(m) = str_of(&p["threadSettings"]["model"]).filter(|m| word_ok(m)) {
                    self.cli_model = Some(m);
                    evs.extend(self.restored_ev());
                }
                return Step { evs, stdin: Vec::new() };
            }
            // 채팅 타일만 — 하위 에이전트를 띄운 표지가 에이전트 줄이다. 끝 · 다른 활동 표지 · 기다림(`wait`)은 따로 줄을 만들지 않는다(그 줄에 접힌다)
            "item/started" | "item/completed" if self.tile && item["type"] == "subAgentActivity" => {
                let mut step = self.on_spawn(item, method == "item/started");
                self.speed.pause_for(&mut step.evs);
                return step;
            }
            "item/started" | "item/completed" if self.tile && item["type"] == "collabAgentToolCall" && item["tool"] == "wait" => return Step::default(),
            "item/commandExecution/outputDelta" => {
                if self.tile {
                    self.term_out(p);
                }
                Ev::ToolOutput { item: p["itemId"].as_str().unwrap_or("").into(), text: p["delta"].as_str().unwrap_or("").into() }
            }
            "item/started" => match item["type"].as_str().unwrap_or("") {
                "userMessage" => {
                    let id = str_of(&item["clientId"]);
                    // 끼워 넣은 글은 턴을 열지 않았다 — 턴 여는 글의 자리(`queued`)를 쓰지 않는다
                    if let Some(at) = id.as_ref().and_then(|c| self.steering.iter().position(|s| s.0 == *c)) {
                        self.steering.remove(at);
                        return Step::ev(Ev::UserAccepted { client_id: id, text: None, files: Vec::new() });
                    }
                    let queued = self.queued.pop_front().flatten();
                    Ev::UserAccepted { client_id: id.or(queued), text: None, files: Vec::new() }
                }
                "agentMessage" | "reasoning" => return Step::default(),
                kind => {
                    let id = item_id();
                    let (name, summary) = match kind {
                        "commandExecution" => ("command".to_string(), display_command(item)),
                        "fileChange" => {
                            let paths: Vec<String> =
                                item["changes"].as_array().into_iter().flatten().filter_map(|c| str_of(&c["path"])).collect();
                            let diff: String = item["changes"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .map(|c| format!("{}\n{}", c["path"].as_str().unwrap_or(""), c["diff"].as_str().unwrap_or("")))
                                .collect::<Vec<_>>()
                                .join("\n");
                            let shown = if self.tile { tile_change_diff(item["changes"].as_array().map(Vec::as_slice).unwrap_or(&[])) } else { String::new() };
                            self.files.insert(id.clone(), (paths.clone(), diff, shown));
                            ("fileChange".to_string(), paths.join(", "))
                        }
                        "webSearch" => ("webSearch".to_string(), web_summary(item)),
                        "imageGeneration" => ("imageGeneration".to_string(), String::new()),
                        // 이름은 Claude 와 같은 꼴 `mcp__<서버>__<도구>` 로 낸다
                        "mcpToolCall" => {
                            let server = item["server"].as_str().unwrap_or("").to_string();
                            let tool = item["tool"].as_str().unwrap_or("").to_string();
                            let name = format!("mcp__{server}__{tool}");
                            self.mcp_calls.insert(server, tool);
                            (name, mcp_summary(&item["arguments"]))
                        }
                        other => (other.to_string(), item["tool"].as_str().or(item["name"].as_str()).unwrap_or("").to_string()),
                    };
                    self.tools.insert(id.clone());
                    if self.tile && kind == "commandExecution" {
                        let main = self.thread.clone().unwrap_or_default();
                        self.track_term(item, &main, true);
                    }
                    Ev::ToolStarted { item: id, name, summary: one_line(&summary), input: None }
                }
            },
            "item/completed" => match item["type"].as_str().unwrap_or("") {
                "agentMessage" => Ev::Text { item: str_of(&item["id"]), text: item["text"].as_str().unwrap_or("").into() },
                "userMessage" | "reasoning" => return Step::default(),
                kind => {
                    let id = item_id();
                    // 백그라운드로 넘어간 명령의 끝은 턴 뒤 옛 턴 id 로 온다 — 도구 줄과 함께 작업 · 목록도 닫는다
                    let task_evs = if self.tile && kind == "commandExecution" { self.term_done(item) } else { Vec::new() };
                    if !self.tools.remove(&id) {
                        if task_evs.is_empty() {
                            self.dropped.unknown += 1;
                        }
                        return Step { evs: task_evs, stdin: Vec::new() };
                    }
                    if !task_evs.is_empty() {
                        let ok = item["status"] == "completed" && item["exitCode"].as_i64().unwrap_or(0) == 0;
                        let mut evs = vec![Ev::ToolFinished { item: id, ok, output: item["aggregatedOutput"].as_str().map(cap) }];
                        evs.extend(task_evs);
                        return Step { evs, stdin: Vec::new() };
                    }
                    let status = item["status"].as_str().unwrap_or("completed");
                    let (ok, output) = match kind {
                        "commandExecution" => (
                            status == "completed" && item["exitCode"].as_i64().unwrap_or(0) == 0,
                            item["aggregatedOutput"].as_str().map(cap),
                        ),
                        "webSearch" => return web_finished(item, id),
                        "fileChange" => {
                            self.files.remove(&id);
                            (status == "completed", None)
                        }
                        "imageGeneration" => return image_finished(item, id),
                        "mcpToolCall" => {
                            let text: Vec<&str> =
                                item["result"]["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect();
                            let output = item["error"]["message"]
                                .as_str()
                                .map(one_line)
                                .or_else(|| (!text.is_empty()).then(|| cap(&text.join("\n"))));
                            (status == "completed", output)
                        }
                        _ => (!matches!(status, "failed" | "declined"), None),
                    };
                    Ev::ToolFinished { item: id, ok, output }
                }
            },
            "serverRequest/resolved" => {
                let key = p["requestId"].to_string();
                if self.pending.remove(&key).is_none() {
                    return Step::default(); // 사람이 이미 답했다(그때 resolved 를 냈다).
                }
                Ev::PermissionResolved { request_id: key, decision: None, by: ResolvedBy::Cli }
            }
            "error" => {
                let code = if p["willRetry"] == true { "cli-retrying" } else { "cli-error" };
                Ev::Notice { code, detail: p["error"]["message"].as_str().map(one_line) }
            }
            "item/reasoning/textDelta" | "item/reasoning/summaryTextDelta"
            | "item/commandExecution/delta" | "item/fileChange/delta" | "item/plan/delta" if self.meters => {
                // 계획(사이드) · 명령 · 편집 알림은 종전과 같이 모르는 알림으로 센다. 생성량에만 쓰고 글은 내지 않는다.
                if !method.starts_with("item/reasoning/") {
                    self.dropped.unknown += 1;
                }
                return Step { evs: self.speed_chunk(p).into_iter().collect(), stdin: Vec::new() };
            }
            m if QUIET.contains(&m) || m.starts_with("item/reasoning/") => return Step::default(),
            _ => {
                self.dropped.unknown += 1;
                return Step::default();
            }
        };
        let text_delta = matches!(ev, Ev::TextDelta { .. });
        let mut step = Step::ev(ev);
        if self.meters {
            if text_delta {
                step.evs.extend(self.speed_chunk(p));
            }
            self.speed.pause_for(&mut step.evs);
        }
        step
    }

    fn speed_chunk(&mut self, params: &Value) -> Option<Ev> {
        if self.compact_trigger.is_some() {
            return None;
        }
        self.speed.on_chunk_now(params["delta"].as_str()?)
    }

    fn resolve_all(&mut self, by: ResolvedBy) -> Vec<Ev> {
        std::mem::take(&mut self.pending)
            .into_keys()
            .map(|request_id| Ev::PermissionResolved { request_id, decision: None, by })
            .collect()
    }

    /// 본 스레드의 줄 — `threadId` 가 없거나(옛 판 · 스레드 전) 본 스레드 id 다.
    fn is_main(&self, p: &Value) -> bool {
        match (p["threadId"].as_str(), self.thread.as_deref()) {
            (Some(t), Some(main)) => t == main,
            _ => true,
        }
    }

    /// 턴 끝에 거두는 요청 — 본 턴(`None`)이면 턴이 도는 하위 스레드의 것은 남기고, 하위 턴이면 그 스레드의 것만.
    fn resolve_turn(&mut self, thread: Option<&str>) -> Vec<Ev> {
        let live = |t: &str| self.subs.get(t).is_some_and(|s| s.turn.is_some());
        let ended: Vec<String> = self
            .pending
            .iter()
            .filter(|(_, p)| match thread {
                None => !p.thread.as_deref().is_some_and(live),
                Some(t) => p.thread.as_deref() == Some(t),
            })
            .map(|(k, _)| k.clone())
            .collect();
        ended
            .into_iter()
            .map(|request_id| {
                self.pending.remove(&request_id);
                Ev::PermissionResolved { request_id, decision: None, by: ResolvedBy::Cli }
            })
            .collect()
    }

    fn task_ev(&self, id: &str) -> Option<Ev> {
        let view = self.agents.get(id).cloned().or_else(|| self.terms.get(id).and_then(|t| t.view.clone()))?;
        Some(Ev::Task { task: view })
    }

    /// 지금 목록 — 바뀌었을 때만. 에이전트는 백그라운드로 넘어가 도는 동안 · 터미널은 백그라운드로 넘어가 끝나지 않은 동안.
    fn bg_ev(&mut self) -> Option<Ev> {
        let (agents, terms) = (&self.agents, &self.terms);
        self.bg_order.retain(|id| {
            agents.get(id).is_some_and(|a| a.background && a.status == "running") || terms.get(id).is_some_and(|t| t.view.is_some())
        });
        let now: Vec<BgTask> = self
            .bg_order
            .iter()
            .take(BG_TASKS_MAX)
            .filter_map(|id| match (self.agents.get(id), self.terms.get(id)) {
                (Some(a), _) => Some(BgTask { id: id.clone(), kind: "agent", description: a.description.clone(), command: None, started_at: None }),
                (None, Some(t)) => {
                    Some(BgTask { id: id.clone(), kind: "shell", description: t.description.clone(), command: Some(t.description.clone()), started_at: None })
                }
                _ => None,
            })
            .collect();
        if self.bg_sent.as_ref() == Some(&now) || (self.bg_sent.is_none() && now.is_empty()) {
            return None;
        }
        self.bg_sent = Some(now.clone());
        Some(Ev::BackgroundTasks { tasks: now })
    }

    fn enter_bg(&mut self, id: &str) {
        if !self.bg_order.iter().any(|x| x == id) {
            self.bg_order.push(id.to_string());
        }
    }

    /// 본 스레드의 `subAgentActivity` — `started` 가 에이전트 줄(도구 이름 `Agent` · 요약 = 이름 마디)과 작업을 연다. 띄움 표지의 끝은 그 줄만 닫는다.
    /// 다른 활동(`completed` · `interacted` · `interrupted`)은 줄을 만들지 않는다 — 작업의 끝은 하위 스레드의 `turn/completed` 로 안다.
    fn on_spawn(&mut self, item: &Value, started: bool) -> Step {
        let id = item["id"].as_str().filter(|s| word_ok(s)).map(str::to_string);
        if item["kind"] != "started" {
            return Step::default();
        }
        let Some(item_id) = id else { return Step::default() };
        if !started {
            if !self.tools.remove(&item_id) {
                return Step::default();
            }
            return Step::ev(Ev::ToolFinished { item: item_id, ok: true, output: None });
        }
        let Some(thread) = item["agentThreadId"].as_str().filter(|s| task_id_ok(s)).map(str::to_string) else { return Step::default() };
        let name = agent_name(item["agentPath"].as_str().unwrap_or(""));
        self.tools.insert(item_id.clone());
        let mut evs = vec![Ev::ToolStarted { item: item_id.clone(), name: "Agent".into(), summary: name.clone(), input: None }];
        self.remember_sub(&thread, &thread);
        let mut view = TaskView::running(thread.clone(), Some(item_id), "agent", false, name.clone());
        // Codex 에는 종류 값이 없다 — 이름 마디를 종류 자리에 쓴다
        view.agent_type = task_label(&Value::String(name));
        view.model = task_label(&item["model"]);
        view.effort = task_label(&item["reasoningEffort"]);
        if self.agents.insert(thread.clone(), view).is_none() {
            self.born += 1;
            self.agent_order.push_back((self.born, thread.clone()));
        }
        while self.agent_order.len() > AGENTS_MAX {
            let at = self.agent_order.iter().position(|(_, i)| self.agents.get(i).is_none_or(|a| a.status != "running")).unwrap_or(0);
            if let Some((_, old)) = self.agent_order.remove(at) {
                self.agents.remove(&old);
            }
        }
        evs.extend(self.task_ev(&thread));
        Step { evs, stdin: Vec::new() }
    }

    fn remember_sub(&mut self, thread: &str, task: &str) {
        self.subs.entry(thread.to_string()).or_insert_with(|| SubThread { task: task.to_string(), turn: None });
        // 턴이 없는 스레드부터 잊는다
        while self.subs.len() > SUBS_MAX {
            let Some(old) = self.subs.iter().find(|(_, s)| s.turn.is_none()).map(|(k, _)| k.clone()).or_else(|| self.subs.keys().next().cloned()) else { break };
            self.subs.remove(&old);
        }
    }

    /// unified exec 명령(`processId` 있음)만 — 끝(`item/completed`)을 받을 때까지 쥔다.
    fn track_term(&mut self, item: &Value, thread: &str, main: bool) {
        let (Some(id), Some(process)) = (item["id"].as_str().filter(|s| task_id_ok(s)), item["processId"].as_str().filter(|s| process_ok(s))) else { return };
        if thread.is_empty() || self.terms.len() >= TERMS_MAX && !self.terms.contains_key(id) {
            return;
        }
        let description = task_text(&display_command(item));
        self.born += 1;
        let born = self.born;
        self.terms.insert(
            id.to_string(),
            Term { thread: thread.to_string(), process: process.to_string(), main, description, view: None, stopping: false, born, out: Ring::default() },
        );
    }

    /// 출력 조각 — 끝을 받지 않은 명령만.
    fn term_out(&mut self, p: &Value) {
        if let (Some(t), Some(d)) = (p["itemId"].as_str().and_then(|id| self.terms.get_mut(id)), p["delta"].as_str()) {
            t.out.push(d);
        }
    }

    /// 터미널 하나를 백그라운드 작업으로 — 본 스레드 명령이면 그 도구 줄에 싣는다.
    fn term_to_bg(&mut self, id: &str) -> Option<Ev> {
        let t = self.terms.get_mut(id).filter(|t| t.view.is_none())?;
        let mut view = TaskView::running(id.to_string(), t.main.then(|| id.to_string()).filter(|s| word_ok(s)), "shell", true, t.description.clone());
        // 설명이 곧 명령줄이다(`commandActions` 의 명령)
        view.command = Some(t.description.clone());
        t.view = Some(view);
        self.enter_bg(id);
        self.task_ev(id)
    }

    /// 명령의 끝 — 백그라운드로 넘어간 것이면 작업을 닫고 목록에서 뺀다. 사람이 멈춘 것은 멈춤.
    fn term_done(&mut self, item: &Value) -> Vec<Ev> {
        let Some(t) = item["id"].as_str().and_then(|id| self.terms.remove(id)) else { return Vec::new() };
        let Some(mut view) = t.view else { return Vec::new() };
        self.done_outs.push_back((view.id.clone(), t.out));
        if self.done_outs.len() > DONE_OUTS_MAX {
            self.done_outs.pop_front();
        }
        // 멈추라고 보낸 뒤 제 발로 끝난 것(`terminated:false`)은 완료다
        view.status = match (item["status"].as_str(), item["exitCode"].as_i64()) {
            (Some("completed"), Some(0) | None) => "completed",
            _ if t.stopping => "stopped",
            _ => "failed",
        };
        view.ms = item["durationMs"].as_u64().or(view.ms);
        // 끝난 작업의 합계는 이 사건으로만 남는다(서버 · 화면이 쥔다) — 목록에서는 곧 뺀다
        let mut evs = vec![Ev::Task { task: view }];
        evs.extend(self.bg_ev());
        evs
    }

    /// 본 턴의 끝 — 끝나지 않은 본 스레드 명령과 턴이 도는 하위 에이전트는 백그라운드로 넘어간다.
    fn main_turn_left(&mut self) -> Vec<Ev> {
        let main = self.thread.clone().unwrap_or_default();
        let mut evs = Vec::new();
        let mut left: Vec<(u64, String, bool)> =
            self.terms.iter().filter(|(_, t)| t.thread == main && t.view.is_none()).map(|(k, t)| (t.born, k.clone(), true)).collect();
        left.extend(
            self.agent_order.iter().filter(|(_, id)| self.agents.get(id).is_some_and(|a| a.status == "running" && !a.background)).map(|(n, id)| (*n, id.clone(), false)),
        );
        left.sort();
        for (_, id, term) in left {
            if term {
                evs.extend(self.term_to_bg(&id));
                continue;
            }
            if let Some(a) = self.agents.get_mut(&id) {
                a.background = true;
            }
            self.enter_bg(&id);
            evs.extend(self.task_ev(&id));
        }
        evs.extend(self.bg_ev());
        evs
    }

    /// 하위 에이전트 스레드의 줄 — 작업 진행 재료로만. 메시지 · 생각 글은 싣지 않고(출력 델타는 그 명령의 셸 꼬리에만 모은다), 사용량은 뿌리 스레드의 토큰 수만 작업에 싣는다.
    fn on_sub(&mut self, method: &str, p: &Value) -> Step {
        let Some(tid) = p["threadId"].as_str().map(str::to_string) else { return Step::default() };
        let Some(task) = self.subs.get(&tid).map(|s| s.task.clone()) else { return Step::default() };
        let root = tid == task;
        let item = &p["item"];
        let mut evs = Vec::new();
        match method {
            "turn/started" => {
                if let Some(s) = self.subs.get_mut(&tid) {
                    s.turn = str_of(&p["turn"]["id"]);
                }
                let main_idle = self.live_turn.is_none();
                if let Some(a) = self.agents.get_mut(&task).filter(|_| root) {
                    if a.status != "running" {
                        (a.status, a.ms) = ("running", None);
                    }
                    a.background = a.background || main_idle;
                    if a.background {
                        self.enter_bg(&task);
                    }
                    evs.extend(self.task_ev(&task));
                    evs.extend(self.bg_ev());
                }
            }
            "turn/completed" => {
                if let Some(s) = self.subs.get_mut(&tid) {
                    s.turn = None;
                }
                // 하위가 돌리던 명령은 턴이 끝나도 죽지 않는다(끊어도 · 실측) — 남은 것은 셸 작업으로 목록에 낸다
                // 사람이 멈추라고 보낸 터미널은 끝 줄을 기다린다(목록에 잠깐 끼지 않게)
                let left: Vec<String> = self.terms.iter().filter(|(_, t)| t.thread == tid && t.view.is_none() && !t.stopping).map(|(k, _)| k.clone()).collect();
                for id in left {
                    evs.extend(self.term_to_bg(&id));
                }
                if let Some(a) = self.agents.get_mut(&task).filter(|_| root) {
                    let t = &p["turn"];
                    a.status = match t["status"].as_str().unwrap_or("") {
                        "completed" => "completed",
                        "interrupted" => "stopped",
                        _ => "failed",
                    };
                    a.ms = t["durationMs"].as_u64().or(a.ms);
                    evs.extend(self.task_ev(&task));
                }
                evs.extend(self.bg_ev());
                evs.extend(self.resolve_turn(Some(&tid)));
            }
            // 하위가 띄운 하위 — 같은 작업으로 센다
            "item/started" if item["type"] == "subAgentActivity" => {
                if let Some(child) = item["agentThreadId"].as_str().filter(|s| task_id_ok(s) && item["kind"] == "started") {
                    self.remember_sub(child, &task);
                }
            }
            "item/started" => {
                let kind = item["type"].as_str().unwrap_or("");
                if kind.is_empty() || SUB_NOT_TOOL.contains(&kind) {
                    return Step::default();
                }
                if kind == "commandExecution" {
                    self.track_term(item, &tid, false);
                }
                let activity = if kind == "commandExecution" { task_text(&display_command(item)) } else { task_text(kind) };
                if let Some(a) = self.agents.get_mut(&task).filter(|a| a.status == "running") {
                    a.tools = Some(a.tools.unwrap_or(0).saturating_add(1));
                    if !activity.is_empty() {
                        a.activity = Some(activity);
                    }
                    evs.extend(self.task_ev(&task));
                }
            }
            "item/completed" if item["type"] == "commandExecution" => evs.extend(self.term_done(item)),
            "item/commandExecution/outputDelta" => self.term_out(p),
            // 뿌리 스레드의 마지막 요청 크기만 — `total` 은 요청마다 더해지는 누적이라 Claude 값과 뜻이 다르다(실측)
            "thread/tokenUsage/updated" if root => {
                let n = p["tokenUsage"]["last"]["totalTokens"].as_u64();
                if let Some(a) = self.agents.get_mut(&task).filter(|a| n.is_some() && a.tokens != n) {
                    a.tokens = n;
                    evs.extend(self.task_ev(&task));
                }
            }
            _ => {}
        }
        Step { evs, stdin: Vec::new() }
    }
}

/// 검색어 · 연 주소 — 시작 알림은 대개 검색어가 비어 있어 끝날 때 다시 쓴다
fn web_summary(item: &Value) -> String {
    let action = &item["action"];
    [&item["query"], &action["query"], &action["url"]]
        .into_iter()
        .filter_map(Value::as_str)
        .find(|s| !s.trim().is_empty())
        .unwrap_or("")
        .to_string()
}

/// 끝난 검색은 같은 줄에 요약을 다시 싣고(시작 때 빈 검색어 → 아이콘만 남던 줄), 결과는 `제목\n주소` 줄들로 — 화면이 주소에서 사이트를 뽑는다
fn web_finished(item: &Value, id: String) -> Step {
    let results: Vec<String> = item["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let url = r["url"].as_str().filter(|u| !u.trim().is_empty())?;
            Some(match r["title"].as_str().map(one_line).filter(|t| !t.is_empty()) {
                Some(title) => format!("{title}\n{url}"),
                None => url.to_string(),
            })
        })
        .collect();
    let summary = web_summary(item);
    let output = if results.is_empty() { (!summary.trim().is_empty()).then(|| one_line(&summary)) } else { Some(cap(&results.join("\n"))) };
    let evs = vec![
        Ev::ToolStarted { item: id.clone(), name: "webSearch".into(), summary: one_line(&summary), input: None },
        Ev::ToolFinished { item: id, ok: true, output },
    ];
    Step { evs, stdin: Vec::new() }
}

/// `result`(그림 바이트)는 어디에도 싣지 않는다 — 통로 · 화면은 경로만 안다.
fn image_finished(item: &Value, id: String) -> Step {
    let prompt = item["revisedPrompt"].as_str().unwrap_or("");
    let failure = item["failure"].as_object().map(|f| f.get("type").and_then(Value::as_str).unwrap_or("failed").to_string());
    let path = item["savedPath"].as_str().filter(|p| !p.trim().is_empty());
    let ok = item["status"].as_str() == Some("completed") && failure.is_none() && path.is_some();
    let output = match &failure {
        Some(f) => Some(one_line(f)),
        None => (!prompt.trim().is_empty()).then(|| cap(prompt)),
    };
    let mut evs = vec![Ev::ToolFinished { item: id.clone(), ok, output }];
    if let (true, Some(path)) = (ok, path) {
        evs.push(Ev::Text { item: Some(format!("{id}#image")), text: image_markdown(prompt, path) });
    }
    Step { evs, stdin: Vec::new() }
}

/// 숨긴 모델도 넣는다 — 지금 채팅이 그 모델일 수 있다.
pub(crate) fn model_list_efforts(result: &Value) -> BTreeMap<String, Vec<String>> {
    let mut out = BTreeMap::new();
    for m in result["data"].as_array().into_iter().flatten() {
        let Some(id) = m["id"].as_str().filter(|v| word_ok(v)) else { continue };
        let levels: Vec<String> = m["supportedReasoningEfforts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|o| o["reasoningEffort"].as_str())
            .filter(|e| word_ok(e))
            .map(str::to_string)
            .collect();
        out.insert(id.to_string(), levels);
    }
    out
}

/// 모델마다 `serviceTiers[]` — 등급이 하나라도 있는 모델만 든다.
pub(crate) fn model_list_tiers(result: &Value) -> BTreeMap<String, Vec<Tier>> {
    let mut out = BTreeMap::new();
    for m in result["data"].as_array().into_iter().flatten() {
        let Some(id) = m["id"].as_str().filter(|v| word_ok(v)) else { continue };
        let tiers = tiers_of(&m["serviceTiers"]);
        if !tiers.is_empty() {
            out.insert(id.to_string(), tiers);
        }
    }
    out
}

fn with(mut base: Value, kv: &[(&str, Value)]) -> Value {
    for (k, v) in kv {
        base[*k] = v.clone();
    }
    base
}

/// 채팅 타일 명령 카드 — 사람이 허용하는 **실제 명령 전체**. 너무 길면 자르고 `commandTruncated` 를 단다.
fn tile_command_input(p: &Value) -> Value {
    let full = full_command(p);
    let (reason, _) = clip(p["reason"].as_str().unwrap_or(""), TILE_REASON_MAX);
    let cwd: String = clip(p["cwd"].as_str().unwrap_or(""), TILE_REASON_MAX).0;
    let mut max = TILE_COMMAND_MAX;
    loop {
        let (command, cut) = clip(&full, max);
        let mut o = json!({"command": command, "cwd": (!cwd.is_empty()).then_some(&cwd), "reason": (!reason.is_empty()).then_some(&reason)});
        if cut {
            o["commandTruncated"] = json!(true);
        }
        // 이스케이프로 부푼 명령은 더 자른다 — 카드가 명령 없이 서지 않게
        if o.to_string().len() <= super::event::DETAIL_MAX || max == 0 {
            return o;
        }
        max /= 2;
    }
}

const TILE_COMMAND_MAX: usize = 10 * 1024;
const TILE_REASON_MAX: usize = 2 * 1024;
/// 패치 카드의 명령 — 명령 전체는 카드 아래에 늘 보이므로 앞만.
const TILE_PATCH_COMMAND_MAX: usize = 4 * 1024;

fn full_command(p: &Value) -> String {
    match &p["command"] {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "),
        _ => display_command(p),
    }
}

/// 상한을 넘으면 패치를 반씩 줄인다 — 그래도 넘으면 `None`.
fn fit_patch(mut base: Value, patch: &str) -> Option<Value> {
    let mut max = patch.len();
    loop {
        let (text, cut) = clip(patch, max);
        base["patch"] = json!(text);
        if cut {
            base["patchTruncated"] = json!(true);
        }
        if base.to_string().len() <= DETAIL_MAX {
            return Some(base);
        }
        if max == 0 {
            return None;
        }
        max /= 2;
    }
}

/// apply_patch 감싸개 명령 카드 — 재료는 ① 명령 글의 패치(실행되는 바로 그것) ② 같은 `itemId` 의 `fileChange` 항목 diff. 둘 다 없거나 넘치면 `None`.
fn tile_patch_input(p: &Value, full: &str, item: Option<&(Vec<String>, String, String)>) -> Option<Value> {
    let (patch, kind, files) = match (apply_patch_text(full), item) {
        (Some(t), _) => {
            let f = crate::tile_permission::patch_files(&t);
            (t, "applyPatch", f)
        }
        (None, Some((paths, _, shown))) if !shown.is_empty() => (shown.clone(), "unified", paths.clone()),
        _ => return None,
    };
    let (command, cmd_cut) = clip(full, TILE_PATCH_COMMAND_MAX);
    let (reason, _) = clip(p["reason"].as_str().unwrap_or(""), TILE_REASON_MAX);
    let (cwd, _) = clip(p["cwd"].as_str().unwrap_or(""), TILE_REASON_MAX);
    let mut base = json!({"command": command, "cwd": (!cwd.is_empty()).then_some(&cwd), "reason": (!reason.is_empty()).then_some(&reason),
        "patchKind": kind, "files": files});
    if cmd_cut {
        base["commandTruncated"] = json!(true);
    }
    fit_patch(base, &patch)
}

/// 채팅 타일 카드의 diff(`unified`) — 파일 이름은 카드 머리(`files`)가 한 번만 보인다. 새 파일 · 지운 파일의 `diff` 는 몸 글 그대로라
/// 모든 줄을 `+` / `-` 로 짓고, 고친 파일은 CLI 의 unified diff 그대로. 파일이 둘 이상이면 파일마다 `diff --git` 머리로 가른다.
fn tile_change_diff(changes: &[Value]) -> String {
    let many = changes.len() > 1;
    let mut out = String::new();
    for c in changes {
        let path = c["path"].as_str().unwrap_or("");
        let body = c["diff"].as_str().unwrap_or("");
        if many {
            out.push_str(&format!("diff --git a/{path} b/{path}\n"));
        }
        let kind = c["kind"]["type"].as_str().or(c["kind"].as_str()).unwrap_or("update");
        if kind == "add" || kind == "delete" {
            let lines: Vec<&str> = body.split_terminator('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
            let n = lines.len();
            let (sign, head) = if kind == "add" { ('+', format!("@@ -0,0 +1,{n} @@")) } else { ('-', format!("@@ -1,{n} +0,0 @@")) };
            out.push_str(&head);
            out.push('\n');
            for l in lines {
                out.push(sign);
                out.push_str(l);
                out.push('\n');
            }
        } else {
            out.push_str(body);
            if !body.is_empty() && !body.ends_with('\n') {
                out.push('\n');
            }
        }
    }
    out
}

/// 파일 승인 카드 — 앞선 `item/started{fileChange}` 의 diff(`tile_change_diff`).
fn tile_file_input(paths: &[String], diff: &str, reason: &str) -> Option<Value> {
    let (reason, _) = clip(reason, TILE_REASON_MAX);
    let base = json!({"files": paths, "patchKind": "unified", "reason": (!reason.is_empty()).then_some(&reason)});
    fit_patch(base, diff)
}

/// 질문 카드 — 1~8 개 · 질문마다 `id` · `question` 글. **비밀 질문(`isSecret`)이 하나라도 있으면 `None`**(글을 싣지 않는다).
fn tile_question(key: &str, p: &Value) -> Option<(Ev, Value)> {
    let qs = p["questions"].as_array()?;
    let ok = (1..=8).contains(&qs.len())
        && qs.iter().all(|q| q["isSecret"] != true && q["id"].as_str().is_some_and(|s| !s.is_empty()) && q["question"].is_string());
    if !ok {
        return None;
    }
    let questions = Value::Array(qs.clone());
    let input = tile_input(json!({"questions": questions}))?;
    let title = qs[0]["header"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or("request_user_input");
    let text: Vec<&str> = qs.iter().filter_map(|q| q["question"].as_str()).collect();
    let ev = Ev::Permission {
        request_id: key.to_string(),
        kind: PermKind::Tool,
        title: one_line(title),
        detail: cap(&text.join("\n")),
        tool_name: "request_user_input".into(),
        input: Some(input),
        session_allow: None,
    };
    Some((ev, questions))
}

fn display_command(v: &Value) -> String {
    v["commandActions"][0]["command"]
        .as_str()
        .or(v["command"].as_str())
        .unwrap_or("")
        .to_string()
}

impl Adapter for Codex {
    fn cli(&self) -> Cli {
        Cli::Codex
    }

    /// `experimentalApi` 는 채팅 타일만 참(`collaborationMode` 가 그것을 요구한다) — 사이드 채팅 · 프로듀서는 거짓 그대로.
    fn handshake(&mut self) -> Vec<String> {
        let params = json!({"clientInfo": {"name": "aynx", "title": "Aynx", "version": self.client_version},
            "capabilities": {"experimentalApi": self.tile}});
        vec![self.request(Purpose::Initialize, "initialize", params)]
    }

    fn on_line(&mut self, line: &str) -> Step {
        let v: Value = match serde_json::from_str(line) {
            Ok(v @ Value::Object(_)) => v,
            _ => {
                self.dropped.bad += 1;
                return Step::default();
            }
        };
        match (v["method"].as_str().map(str::to_string), v.get("id").is_some()) {
            (Some(m), true) => {
                let mut step = self.on_server_request(&v, &m);
                if self.meters && self.is_main(&v["params"]) {
                    self.speed.pause_for(&mut step.evs);
                }
                step
            }
            (Some(m), false) => self.on_notification(&v, &m),
            (None, true) => self.on_response(&v),
            (None, false) => {
                self.dropped.unknown += 1;
                Step::default()
            }
        }
    }

    fn speed_idle(&mut self) -> Option<Ev> {
        self.speed.idle_now()
    }

    /// 채팅 타일의 스킬 항목은 글 뒤에 — 글의 `$이름` 도 그대로 간다(둘 다 실어도 주입은 한 번).
    /// 실을 수 없는 계획이면 아무것도 먹지 않고 거절한다(고른 스킬도 다음 턴에 남는다).
    fn encode_user(&mut self, text: &str, images: &[UserImage], client_id: Option<&str>) -> Result<Step, &'static str> {
        if let Some(why) = self.collab_blocked() {
            return Err(why);
        }
        // 사이드 채팅은 압축 턴만 걸린다(검토 · 끼워 넣기 거절은 채팅 타일에만 선다)
        if self.meters && self.steer() == super::event::Steer::Hold {
            return Err("turn-held");
        }
        let picked = std::mem::take(&mut self.skills_pending);
        let thread = self.thread.clone().filter(|_| self.ready).ok_or("not-ready")?;
        let mut input: Vec<Value> = images.iter().map(|im| json!({"type": "localImage", "path": im.path})).collect();
        if images.is_empty() || !text.trim().is_empty() {
            input.push(json!({"type": "text", "text": text, "text_elements": []}));
        }
        if self.tile {
            input.extend(picked.into_iter().map(|(name, path)| json!({"type": "skill", "name": name, "path": path})));
        }
        // 채팅 타일 — 도는 일반 턴에는 `turn/steer`(같은 턴 · 다음 모델 요청에서 읽힌다 · 모델 · 강도 · 정책 칸은 뜻이 없다). 끼울 수 없는 턴은 서버가
        // 쥐고(`steer`) 여기 오지 않는다. 턴 id 를 아직 모르거나 그 id 로 거절당했으면 `turn/start` — CLI 에는 "새 턴 또는 도는 턴에 끼우기" 다(실측)
        let steer_to = self.live_turn.clone().filter(|t| self.tile && self.steer_miss.as_ref() != Some(t));
        if let (Some(turn), Some(c)) = (steer_to, client_id) {
            let params = json!({"threadId": thread, "expectedTurnId": turn, "input": input, "clientUserMessageId": c});
            let line = self.request(Purpose::Steer, "turn/steer", params);
            self.steering.push((c.to_string(), self.seq, false));
            return Ok(Step::line(line));
        }
        let mut params = json!({"threadId": thread, "input": input, "model": self.model_json()});
        if let Some(e) = &self.effort {
            params["effort"] = json!(e);
            self.effort_sent = true;
        } else if let Some(d) = self.first_effort.as_ref().or(self.thread_effort.as_ref().filter(|_| self.effort_sent)) {
            params["effort"] = json!(d);
        }
        if let Some(c) = client_id {
            params["clientUserMessageId"] = json!(c);
        }
        if let Some(t) = self.tier_for_turn().filter(|_| self.meters) {
            params["serviceTierForTurn"] = json!(t);
        }
        self.add_policy(&mut params);
        self.queued.push_back(client_id.map(str::to_string));
        Ok(Step::line(self.request(Purpose::TurnStart, "turn/start", params)))
    }

    fn encode_interrupt(&mut self) -> Result<Step, &'static str> {
        let (Some(thread), Some(turn)) = (self.thread.clone(), self.live_turn.clone()) else {
            return Err("no-turn");
        };
        Ok(Step::line(self.request(Purpose::Interrupt, "turn/interrupt", json!({"threadId": thread, "turnId": turn}))))
    }

    fn encode_set_model(&mut self, model: &str) -> Result<Step, &'static str> {
        if !word_ok(model) {
            return Err("bad-model");
        }
        self.model = model.to_string();
        self.restoring = false;
        Ok(Step::ev(Ev::ModelChanged { model: model.to_string() }))
    }

    /// 다음 턴부터 처음 모델을 이름으로 싣는다 — CLI 가 이미 그 모델이면(고른 모델이 아직 턴에 실리지 않았다) 곧바로 확인을 낸다.
    fn encode_model_default(&mut self, model: &str) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        if !word_ok(model) {
            return Err("bad-model");
        }
        self.model.clear();
        self.first_model = Some(model.to_string());
        self.restoring = true;
        Ok(Step { evs: self.restored_ev().into_iter().collect(), stdin: Vec::new() })
    }

    fn encode_set_effort(&mut self, effort: Option<&str>) -> Result<Step, &'static str> {
        if effort.is_some_and(|e| !effort_ok(&self.efforts, e)) {
            return Err("bad-effort");
        }
        self.effort = effort.map(str::to_string);
        Ok(Step::ev(Ev::EffortChanged { effort: self.effort.clone() }))
    }

    fn encode_decision(&mut self, request_id: &str, decision: Decision, _message: Option<&str>) -> Result<Step, &'static str> {
        let p = self.pending.get(request_id).ok_or("unknown-request")?;
        // 질문의 허용은 답(`encode_tile_answer`)으로만
        if decision == Decision::Allow && p.question.is_some() {
            return Err("bad-answer");
        }
        let p = self.pending.remove(request_id).ok_or("unknown-request")?;
        let word = match decision {
            Decision::Allow => "accept",
            Decision::Deny => "decline",
        };
        // MCP 도구 승인은 elicitation 답 꼴(스키마 `McpServerElicitationRequestResponse`) · 답하지 않은 질문은 빈 답
        let result = if p.question.is_some() {
            json!({"answers": {}})
        } else if p.elicitation {
            json!({"action": word, "content": null})
        } else {
            json!({"decision": word})
        };
        Ok(Step {
            evs: vec![Ev::PermissionResolved {
                request_id: request_id.to_string(),
                decision: Some(decision),
                by: ResolvedBy::Human,
            }],
            stdin: vec![json!({"jsonrpc": "2.0", "id": p.raw_id, "result": result}).to_string()],
        })
    }

    /// stdin 없음 — 다음 `turn/start` 부터 싣는다. 작업 모드는 건드리지 않는다(옛 값 [`LEGACY_PLAN`] 만 `readOnly` + 계획).
    fn encode_set_perm_mode(&mut self, mode: &str) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        if mode == LEGACY_PLAN {
            let mut s = self.encode_set_collab_mode(LEGACY_PLAN)?;
            self.perm_mode = Some("readOnly".into());
            if let Some(e) = self.mode_ev() {
                s.evs.insert(0, e);
            }
            return Ok(s);
        }
        if !TILE_MODES.contains(&mode) {
            return Err("bad-mode");
        }
        self.perm_mode = Some(mode.to_string());
        Ok(Step { evs: self.mode_ev().into_iter().collect(), stdin: Vec::new() })
    }

    /// stdin 없음 — 다음 `turn/start` 부터 싣는다. 권한은 건드리지 않는다.
    fn encode_set_collab_mode(&mut self, mode: &str) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        if !self.collab_choices().iter().any(|c| c == mode) {
            return Err("bad-mode");
        }
        // `collaborationMode.settings.model` 은 이름이어야 한다
        if mode == "plan" && self.model.is_empty() && self.thread_model.is_none() {
            return Err("not-ready");
        }
        self.collab_mode = Some(mode.to_string());
        Ok(Step { evs: self.collab_ev().into_iter().collect(), stdin: Vec::new() })
    }

    fn encode_tile_answer(&mut self, request_id: &str, answer: TileAnswer<'_>) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        let p = self.pending.get(request_id).ok_or("unknown-request")?;
        let result = match answer {
            TileAnswer::AllowSession => match p.session {
                Some(SessionReply::Command) => json!({"decision": "acceptForSession"}),
                // `always`(설정 파일에 남는다)는 내지 않는다
                Some(SessionReply::McpTool) => json!({"action": "accept", "content": null, "_meta": {"persist": "session"}}),
                None => return Err("no-session-allow"),
            },
            TileAnswer::Answers(given) => {
                let qs = p.question.as_ref().ok_or("bad-answer")?;
                let checked = crate::tile_permission::checked_answers(&json!({"questions": qs}), given).ok_or("bad-answer")?;
                let ids = qs.as_array().into_iter().flatten().map(|q| q["id"].as_str().unwrap_or(""));
                let answers: serde_json::Map<String, Value> =
                    ids.zip(checked).map(|(id, (_, a, _))| (id.to_string(), json!({"answers": [a]}))).collect();
                json!({"answers": answers})
            }
        };
        let p = self.pending.remove(request_id).ok_or("unknown-request")?;
        Ok(Step {
            evs: vec![Ev::PermissionResolved { request_id: request_id.to_string(), decision: Some(Decision::Allow), by: ResolvedBy::Human }],
            stdin: vec![json!({"jsonrpc": "2.0", "id": p.raw_id, "result": result}).to_string()],
        })
    }

    /// CLI 는 턴 중의 압축을 막지 않고 돌던 턴을 끊는다 — 그래서 여기서 먼저 거절한다. 지침은 받지 않는다.
    fn encode_compact(&mut self, instructions: Option<&str>) -> Result<Step, &'static str> {
        if !self.meters || instructions.is_some() {
            return Err("unsupported");
        }
        let thread = self.thread.clone().filter(|_| self.ready).ok_or("not-ready")?;
        if self.turn_busy() {
            return Err("turn-running");
        }
        self.compact_req = true;
        Ok(Step::line(self.request(Purpose::Compact, "thread/compact/start", json!({"threadId": thread}))))
    }

    /// 미리 보기의 `thread/turns/list` 는 이 사람 op 의 몸이다(대화를 바꾸지 않는 읽기). `last_seen` 은 쓰지 않는다.
    fn encode_rewind(&mut self, anchor: &str, scope: &str, dry_run: bool, _last_seen: Option<&str>) -> Result<Step, &'static str> {
        if !self.tile || scope != "conversation" || !self.rewind_ok() {
            return Err("unsupported");
        }
        let thread = self.thread.clone().filter(|_| self.ready).ok_or("not-ready")?;
        if self.turn_busy() {
            return Err("turn-running");
        }
        if self.rewind_req.is_some() {
            return Err("rewind-running");
        }
        if !uuid_ok(anchor) {
            return Err("bad-anchor");
        }
        self.rewind_req = Some(anchor.to_string());
        let line = if dry_run {
            let params = json!({"threadId": thread, "limit": 100, "sortDirection": "desc", "itemsView": "notLoaded"});
            self.request(Purpose::RewindPreview, "thread/turns/list", params)
        } else {
            self.request(Purpose::Revert, "thread/revert", json!({"threadId": thread, "beforeTurnId": anchor}))
        };
        Ok(Step::line(line))
    }

    /// 경로는 어댑터 자신의 목록(`skills/list` 답)에서만 — 프런트는 이름만 준다.
    fn encode_tile_skills(&mut self, names: &[String]) -> Result<(), &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        let picked = names
            .iter()
            .map(|n| self.skills.iter().find(|(c, _)| c.name == *n).map(|(c, p)| (c.name.clone(), p.clone())).ok_or("bad-skill"))
            .collect::<Result<Vec<_>, _>>()?;
        self.skills_pending = picked;
        Ok(())
    }

    /// 같은 대화 안(inline)의 턴 — 따로 스레드를 만들지 않는다. 대상은 서버가 본 것만 온다.
    fn encode_review(&mut self, target: &ReviewTarget) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        let thread = self.thread.clone().filter(|_| self.ready).ok_or("not-ready")?;
        if self.turn_busy() {
            return Err("turn-running");
        }
        self.review_reset(true);
        let params = json!({"threadId": thread, "target": target.cli_json(), "delivery": "inline"});
        Ok(Step::line(self.request(Purpose::Review, "review/start", params)))
    }

    /// `origin:"user"` 은 이 몸에서만 — 사람 op(목표 · 끊기의 멈춤)가 부를 때뿐이다. 사건은 답 · 알림이 낸다.
    fn encode_goal(&mut self, action: &GoalAction<'_>) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        let thread = self.thread.clone().filter(|_| self.ready).ok_or("not-ready")?;
        self.goal_prev = Some(self.goal_set_by_us.clone());
        let (method, params) = match action {
            GoalAction::Set { objective, budget } => {
                self.goal_set_by_us = Some(objective.trim().to_string());
                let p = json!({"threadId": thread, "objective": objective.trim(), "status": "active", "origin": "user", "tokenBudget": budget});
                ("thread/goal/set", p)
            }
            GoalAction::Pause => ("thread/goal/set", json!({"threadId": thread, "status": "paused", "origin": "user"})),
            GoalAction::Resume => ("thread/goal/set", json!({"threadId": thread, "status": "active", "origin": "user"})),
            GoalAction::Clear => {
                self.goal_set_by_us = None;
                ("thread/goal/clear", json!({"threadId": thread, "origin": "user"}))
            }
        };
        Ok(Step::line(self.request(Purpose::Goal, method, params)))
    }

    /// stdin 없음 — 다음 턴 몸부터. 모델 목록을 안 뒤에는 그 모델의 등급 밖을 거절한다(CLI 는 없는 값도 받는다).
    fn encode_set_tier(&mut self, tier: Option<&str>) -> Result<(), &'static str> {
        if !self.meters {
            return Err("unsupported");
        }
        if let Some(t) = tier {
            let listed = self.models.is_some() && self.current_model().is_some();
            if !tier_ok(t) || (listed && !self.current_model().and_then(|m| self.tiers.get(m)).is_some_and(|l| l.iter().any(|x| x.id == t))) {
                return Err("bad-tier");
            }
        }
        self.tier = tier.map(str::to_string);
        Ok(())
    }

    /// 사람이 연 풍선의 읽기 — 작은 쪽부터(다음 쪽은 답이 이어 묻는다).
    fn encode_mcp_status(&mut self) -> Result<Step, &'static str> {
        if !self.meters {
            return Err("unsupported");
        }
        let thread = self.thread.clone().filter(|_| self.ready).ok_or("not-ready")?;
        self.mcp_gen += 1;
        let gen = self.mcp_gen;
        self.mcp_read = Some(McpRead { gen, rows: Vec::new(), pages: 1 });
        let params = json!({"threadId": thread, "detail": "toolsAndAuthOnly", "limit": MCP_PAGE});
        Ok(Step::line(self.request(Purpose::McpList(gen), "mcpServerStatus/list", params)))
    }

    /// 지금 백그라운드 목록에 있는 id 만 — 셸은 그 스레드의 `thread/backgroundTerminals/terminate`, 에이전트는 그 작업 스레드들의 `turn/interrupt` 와
    /// (끊어도 명령은 살아남으므로 · 실측) 그 스레드들의 살아 있는 터미널 `terminate`. 턴 중에도 받는다. 사건은 CLI 의 끝 줄이 낸다.
    fn encode_stop_task(&mut self, task_id: &str) -> Result<Step, &'static str> {
        if !self.tile {
            return Err("unsupported");
        }
        if !self.ready {
            return Err("not-ready");
        }
        if !self.bg_order.iter().any(|t| t == task_id) {
            return Err("no-such-task");
        }
        let mut sends: Vec<(&'static str, Value)> = Vec::new();
        if let Some(t) = self.terms.get_mut(task_id).filter(|t| t.view.is_some()) {
            t.stopping = true;
            sends.push(("thread/backgroundTerminals/terminate", json!({"threadId": t.thread, "processId": t.process})));
        } else if self.agents.contains_key(task_id) {
            let mut threads: Vec<(&String, &SubThread)> = self.subs.iter().filter(|(_, s)| s.task == task_id).collect();
            threads.sort_by_key(|(t, _)| t.as_str() != task_id);
            for (t, s) in &threads {
                if let Some(turn) = &s.turn {
                    sends.push(("turn/interrupt", json!({"threadId": t, "turnId": turn})));
                }
            }
            let owned: Vec<String> = threads.iter().map(|(t, _)| (*t).clone()).collect();
            for term in self.terms.values_mut().filter(|x| owned.contains(&x.thread)) {
                term.stopping = true;
                sends.push(("thread/backgroundTerminals/terminate", json!({"threadId": term.thread, "processId": term.process})));
            }
        }
        if sends.is_empty() {
            return Err("no-such-task");
        }
        let stdin = sends.into_iter().map(|(m, params)| self.request(Purpose::StopTask, m, params)).collect();
        Ok(Step { evs: Vec::new(), stdin })
    }

    /// 백그라운드로 넘어간 셸(끝난 것은 최근 [`DONE_OUTS_MAX`] 개)의 모은 꼬리 — 하위 에이전트가 띄운 셸도 셸 작업이다(그 에이전트의 말 · 생각은 아니다).
    fn task_output(&self, task_id: &str) -> TaskOutput {
        if !self.tile {
            return TaskOutput::Unsupported;
        }
        if let Some(t) = self.terms.get(task_id).filter(|t| t.view.is_some()) {
            return t.out.output();
        }
        match self.done_outs.iter().find(|(id, _)| id == task_id) {
            Some((_, r)) => r.output(),
            None => TaskOutput::NoSuch,
        }
    }

    /// 검토 · 압축 턴은 끼울 수 없다(`turn/steer` 도 턴 중 `turn/start` 도 거절 — 실측). 승인 · 질문 대기 중의 일반 턴은 받아 줄 세우고 카드는 그대로다(실측).
    fn steer(&self) -> super::event::Steer {
        use super::event::Steer;
        if self.review_req || self.compact_req || self.live_turn.as_ref().is_some_and(|t| self.no_steer.as_ref() == Some(t)) {
            Steer::Hold
        } else if self.turn_busy() {
            Steer::Join
        } else {
            Steer::Idle
        }
    }

    fn close_pending(&mut self) -> Vec<Ev> {
        self.steering.clear();
        (self.no_steer, self.steer_miss) = (None, None);
        self.live_turn = None;
        self.subs.clear();
        self.agents.clear();
        self.agent_order.clear();
        self.terms.clear();
        self.done_outs.clear();
        self.bg_order.clear();
        self.bg_sent = None;
        self.queued.clear();
        self.skills_pending.clear();
        self.mcp_read = None;
        self.review_reset(false);
        self.rewind_req = None;
        self.compact_req = false;
        (self.compact_trigger, self.compact_pre, self.compact_post) = (None, None, None);
        self.files.clear();
        self.mcp_calls.clear();
        self.resolve_all(ResolvedBy::Closed)
    }

    fn dropped(&self) -> Dropped {
        self.dropped
    }

    fn forget_request(&mut self, request_id: &str) -> bool {
        self.pending.remove(request_id).is_some()
    }

    fn rejoined(&mut self, generation: u32) {
        self.seq = super::rejoin_seq(self.seq, generation);
    }
}

/// 원격 다시 붙기 — 앱이 stdin 으로 보낸 서버 요청(승인 · 질문)의 답이면 그 요청 키(대기 장부와 같은 꼴 — id 값의 JSON 글자)와 답.
/// 허용 = 명령 승인 `decision: accept*` · 질문 · MCP 승인 `action: accept`. 그 밖(거절 · 취소 · error)은 거절로 본다.
pub(crate) fn answered_request(line: &str) -> Option<(String, Decision)> {
    let v: Value = serde_json::from_str(line).ok()?;
    if v.get("method").is_some() || !(v.get("result").is_some() || v.get("error").is_some()) || v["id"].is_null() {
        return None;
    }
    let r = &v["result"];
    let allow = r["decision"].as_str().is_some_and(|d| d.starts_with("accept")) || r["action"] == "accept";
    Some((v["id"].to_string(), if allow { Decision::Allow } else { Decision::Deny }))
}

#[cfg(test)]
mod speed_tests {
    use super::*;
    use crate::side_chat::tests::xopts;

    #[test]
    fn tile_usage_uses_thread_deltas_and_omits_missing_baselines() {
        let mut a = Codex::new(&xopts(Mode::Fresh, &[])).with_meters();
        a.tile = true;
        let start = r#"{"method":"turn/started","params":{"turn":{"id":"id"}}}"#;
        let end = r#"{"method":"turn/completed","params":{"turn":{"id":"id","status":"completed"}}}"#;
        let usage = |n| json!({"method":"thread/tokenUsage/updated","params":{"tokenUsage":{
            "total":{"inputTokens":n,"cachedInputTokens":n/2,"outputTokens":n/10}}}}).to_string();
        a.on_line(start);
        a.on_line(&usage(30));
        a.on_line(&usage(50));
        a.on_line(&usage(50));
        assert!(matches!(a.on_line(end).evs.last(), Some(Ev::TurnEnded { usage: Some(TurnUsage { input: 50, cached: 25, output: 5 }), .. })));
        a.on_line(start);
        a.on_line(&usage(90));
        assert!(matches!(a.on_line(end).evs.last(), Some(Ev::TurnEnded { usage: Some(TurnUsage { input: 40, cached: 20, output: 4 }), .. })));
        a.on_line(start);
        assert!(matches!(a.on_line(end).evs.last(), Some(Ev::TurnEnded { usage: None, .. })));
        for n in [100, 20] {
            a.on_line(start);
            a.on_line(&usage(n));
            assert!(matches!(a.on_line(end).evs.last(), Some(Ev::TurnEnded { usage: None, .. })));
        }
    }

    #[test]
    fn codex_uses_turn_delta_of_total_usage_and_preserves_drop_diagnostics() {
        let mut a = Codex::new(&xopts(Mode::Fresh, &[])).with_meters();
        let start = r#"{"method":"turn/started","params":{"turn":{"id":"t1"}}}"#;
        let end = r#"{"method":"turn/completed","params":{"turn":{"id":"t1","status":"completed"}}}"#;
        let reasoning = r#"{"method":"item/reasoning/textDelta","params":{"delta":"abcdefghijklmnop"}}"#;
        let command = r#"{"method":"item/commandExecution/delta","params":{"delta":"abcdefghijklmnop"}}"#;
        let usage = |n: u64| json!({"method": "thread/tokenUsage/updated", "params": {"tokenUsage": {"total": {"outputTokens": n}}}}).to_string();

        a.on_line(&usage(120));
        a.on_line(start);
        let dropped = a.dropped().unknown;
        a.speed.set_test_ms(600);
        assert!(a.on_line(reasoning).evs.is_empty());
        a.speed.set_test_ms(1_000);
        assert!(matches!(&a.on_line(command).evs[..], [Ev::TurnSpeed { tokens: 8, ttft_ms: Some(600), .. }]));
        assert_eq!(a.dropped().unknown, dropped + 1);
        a.on_line(&usage(140));
        assert!(matches!(&a.on_line(end).evs[..], [Ev::TurnSpeed { tok_s: 50, tokens: 20, exact: true, live: false, .. }, Ev::TurnEnded { .. }]));
    }
}
