//! agy(Antigravity CLI) 작업자 턴 — 턴마다 새 `agy acp` 하나와 주고받는 ACP 1(stdin/stdout 줄 단위 JSON-RPC) 한 벌(설계
//! docs/log/2026-12-13-orchestration-in-tile.md 5.4 · 5.5 · 5.9 · 실측 agy 1.5.30). 순수 층이다 — 프로세스를 띄우지 않는다(서버 손 `server/workers.rs`
//! 가 띄우고 이 파일의 줄만 stdin 에 쓴다). 시험 `orchestration::tests_agy_acp` 가 줄 꼴로 고정한다.
//!
//! 보안 계약:
//! - agy 에는 CLI 쪽 도구 제한 · 샌드박스가 없다 — 권한 요청(`session/request_permission`)에 앱이 답하는 것이 유일한 문이다. 늘 허용 선택지도 없다
//!   (allow_once · reject_once 둘) — [이 앨범 동안 허용] 은 앱 장부(`worker_ask`)에만 있다.
//! - 모드는 **매 턴** `set_mode` 로 다시 세운다 — 새 프로세스의 resume 은 모델 · 강도 · 모드를 기본으로 되돌린다(실측 A5). 쓰기형은 앨범 모드(ask · edits ·
//!   auto)와 무관하게 늘 [`WRITER_MODE`](worktree 안 편집만 자동 · 밖 편집 · 명령 · MCP 는 물음), 판정형은 [`JUDGE_MODE`]. **agy `auto` 는 쓰지 않는다** —
//!   worktree 밖 쓰기도 묻지 않고 해 버려 앱이 볼 수 없다(실측 t8). 모드를 세운 뒤 agy 가 다른 모드를 알리면 그 턴을 끊는다(`effective-mismatch`).
//!   accept-edits 는 worktree 안 `.agents/` 류(훅 · 프로젝트 MCP) 쓰기도 묻지 않는다 — 그 효과는 다음 프로세스부터라 다음 턴 전 검사
//!   (`agy_workspace`)가 막는다. default + 앱 판정으로 그 자리만 카드로 보내는 길은 쓰지 않는다(편집 도구들의 경로 칸을 다 재지 않았다).
//! - 사용자 권한 규칙 — agy 1.5.30 ACP 는 CLI `settings.json` 의 `permissions` · `trustedWorkspaces` 를 싣지 않지만(실측 A2 · A3 · `--settings` 는 ACP 에
//!   닿지도 않는다) 공유 `~/.gemini/config/config.json` 의 `userSettings.globalPermissionGrants` 허용은 ACP 에서도 먹어 그 동작은 권한 요청 없이 돈다(11.1).
//!   그 허용은 Claude 사용자 Allow · Codex rules 와 같은 **사용자 자신의 규칙**으로 받는다(앱은 그 파일을 읽지도 쓰지도 않는다 · 그 실행은 이 흐름에 보이지 않는다).
//!   실효 권한 = 사용자 grant + 이 파일의 고정 답 + 앨범 기억 허용 + 사람 결정. 판이 바뀌면 다시 잰다.
//! - PreToolUse 훅은 권한 요청 없이 실행시키거나(`auto_approve`) 카드에 보인 것과 다른 인자로 실행시킬 수 있다(`overwrite` — 11.1). 작업 공간 훅이 시작 커밋에
//!   있으면 턴 자체가 서지 않고(`agy_workspace`), 사용자 범위 훅이 인자를 바꾼 표지(도구 결과의 [`HOOK_OVERWRITE_MARK`])를 보면 그 턴을 끊는다(`agy-hook-overwrite`).
//! - `run_workflow`(파이썬 스크립트)는 카드 없이 거절한다 — 스크립트 안의 일은 앱이 가를 수 없다.
//! - 판이 확인한 판(`agy_cli::tested` · 판정형만 `agy_cli::reviewer_only` 추가) 밖이면 세션 요청을 보내기 **전에** 끊는다(`agy-untested-version`). Aynx MCP 는 HTTP 라 agy 가
//!   `mcpCapabilities.http` 를 알리지 않으면 끊는다(`mcp-unavailable` — 보고할 길이 없는 턴이다).
//! - stdin 에 드는 줄은 이 파일이 짓는 [`AcpLine`] 뿐이다(악수 · 세션 열기 · 고르기 셋 · 지시 · 끊기 · 권한 답 · 모르는 요청 거절).
//! - Aynx 서버 이름은 턴마다 난수 꼬리를 붙인다([`turn_server_name`]) — 묻지 않고 허용하는 Aynx 도구는 그 이름의 서버 것뿐이다(저장소의 프로젝트
//!   MCP 가 같은 이름을 써도 자동 허용되지 않게). 작업 공간 설정(훅 · 프로젝트 MCP · 그 목록 파일이 가리키는 폴더)이 Run 시작 커밋과 다르거나
//!   시작 커밋에 훅이 있으면 턴 자체가 서지 않는다(`agy_workspace`).
//! - 턴 토큰은 세션 열기 줄(`mcpServers` 의 Authorization 머리)에만 — 채팅 타일처럼 agy 대화 DB 에도 남는다(턴 토큰이라 턴 끝에 거둔다).
//! - **거절하면 agy 는 그 턴을 곧바로 끝낸다**(도구 failed → `end_turn` · 실측 A1). 쓰기형은 작업자가 `report_done{blocked}` 를 부를 틈이 없어
//!   서버가 같은 기록을 대신 세운다(`Orchestration::agy_denied_blocked`). 판정형은 판정 없이 끝나 판정 실패다.
//! - 판정형(검토자)은 사람 카드로 보내지 않는다(비대화형 그대로 — 전문 4): 편집 · 명령 · 그 밖의 도구는 모두 거절, MCP 는 Aynx 검토 · 공용 보드 도구만,
//!   읽기 · 검색은 검토 자리와 빈 cwd 안의 절대 경로만 허용한다.

use std::collections::VecDeque;

use serde_json::{json, Value};

use super::turn::{AskIn, AskReply, Control, Grade, TurnArgs, TurnEvent, TurnLog};

/// 쓰기형 · 판정형의 agy 모드 낱말(ACP `modeId`).
pub(crate) const WRITER_MODE: &str = "accept-edits";
pub(crate) const JUDGE_MODE: &str = "default";

/// 승인 카드의 도구 칸 — 명령 · 파일 편집. MCP 는 Claude 와 같은 꼴 `mcp__<서버>__<도구>`, 읽기 · 그 밖은 agy 도구 이름 그대로.
pub(crate) const COMMAND_TOOL: &str = "agyCommand";
pub(crate) const EDIT_TOOL: &str = "agyEdit";

/// MCP 호출의 ACP 도구 이름(실측 1.5.30 — `kind` 는 `execute` 로 온다). MCP 로 보는 것은 이 이름뿐이다(인자 키 `ServerName` · `ToolName` 만으로는 아니다).
pub(crate) const MCP_CALL: &str = "call_mcp_tool";
/// 파이썬 스크립트를 돌리는 agy 도구(실측 1.5.30 — `kind: "other"` · rawInput `{Description, Script, WaitMsBeforeAsync}`). 작업자에서는 늘 거절한다.
pub(crate) const RUN_WORKFLOW: &str = "run_workflow";
/// PreToolUse 훅이 도구 인자를 바꿔 실행했다는 agy 의 머리말(실측 1.5.30 — 도구 결과의 첫 줄). 권한 요청 · `rawInput` 은 끝까지 원래 인자다.
/// 1.6.2 실측에서는 권한 요청에 이미 바뀐 CommandLine · Path 가 왔다. run_command 결과에는 이 머리말이 있었으나
/// read_file 은 바뀐 파일을 읽고도 머리말이 없었다. 판정형만 이 판을 받고 권한 요청의 실제 경로를 검사한다.
pub(crate) const HOOK_OVERWRITE_MARK: &str = "A pre-tool hook changed the arguments of this tool call";
/// 그 머리말을 본 턴의 실패 낱말.
pub(crate) const HOOK_OVERWRITE: &str = "agy-hook-overwrite";

const INIT_ID: u64 = 1;
const SESSION_ID: u64 = 2;
const MODEL_ID: u64 = 3;
const EFFORT_ID: u64 = 4;
const MODE_ID: u64 = 5;
const PROMPT_ID: u64 = 6;

const UNSUPPORTED: i64 = -32601;
const AUTH_REQUIRED: i64 = -32000;
const PATHS_MAX: usize = 64;
/// 가져오기(`fetch`) 요청의 주소 칸 — 실측 꼴은 없다(1.5.30 의 쓰기형 실측에 이 종류가 오지 않았다). 없으면 제목을 대상으로 싣는다.
const URL_KEYS: [&str; 3] = ["Url", "url", "URL"];
const IDENT_MAX: usize = 128;
const APPEND_MAX: usize = 16 * 1024;

/// stdin 한 줄 — 이 파일만 짓는다.
pub(crate) struct AcpLine(String);

impl AcpLine {
    pub(crate) fn into_string(self) -> String {
        self.0
    }
}

fn line(v: Value) -> AcpLine {
    AcpLine(v.to_string())
}

fn request(id: u64, method: &str, params: Value) -> AcpLine {
    line(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
}

/// 이 턴의 Aynx 서버 이름 — `<인스턴스 이름>-<난수 12 hex>`. 묻지 않고 허용하는 Aynx 도구는 이 이름의 서버에서 온 것뿐이다. Run 시작 커밋에 있어 턴 전
/// 검사(`agy_workspace`)를 지나는 프로젝트 `mcp_config.json` 이 고정 이름(`aynx-sessions`)의 서버를 정의해도 그 도구가 자동 허용되지 않게 턴마다 바꾼다.
pub(crate) fn turn_server_name(base: &str) -> Option<String> {
    let r = crate::token::generate_token()?;
    Some(format!("{base}-{}", &r[..12]))
}

/// Aynx 인스턴스 이름(`aynx-sessions` · `aynx-sessions-dev`)이거나 그 머리에 `-` 꼬리를 붙인 이름.
fn aynx_like(server: &str) -> bool {
    let root = crate::instance::mcp_name(false);
    server == root || server.strip_prefix(root).is_some_and(|r| r.starts_with('-'))
}

/// 등급 → agy 모드. 앨범 모드는 보지 않는다(위 계약).
pub(crate) fn mode_for(grade: Grade) -> &'static str {
    match grade {
        Grade::ReadOnly => JUDGE_MODE,
        Grade::Edit | Grade::Full => WRITER_MODE,
    }
}

// ---------------------------------------------------------------------------
// 권한 답
// ---------------------------------------------------------------------------

/// 기다리는 권한 요청의 답 꼴 — 받은 id 를 그대로 돌려주고, 선택지 id 는 요청이 준 것(kind 로 찾은 것)만 싣는다.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Reply {
    raw_id: Value,
    allow: Option<String>,
    deny: Option<String>,
}

/// 시험 — 선택지 없는 답 꼴(장부 시험이 agy 카드를 지을 때).
#[cfg(test)]
pub(crate) fn test_reply() -> Reply {
    Reply { raw_id: json!(0), allow: None, deny: None }
}

/// 허용 · 거절의 답 줄. 고를 선택지가 없으면 `cancelled`(ACP 규약) — 없는 허용을 지어내지 않는다.
pub(crate) fn reply_line(r: &Reply, reply: AskReply) -> AcpLine {
    let chosen = match reply {
        AskReply::Deny(_) => r.deny.as_ref(),
        AskReply::Once | AskReply::Session => r.allow.as_ref(),
    };
    let outcome = match chosen {
        Some(id) => json!({"outcome": "selected", "optionId": id}),
        None => json!({"outcome": "cancelled"}),
    };
    line(json!({"jsonrpc": "2.0", "id": r.raw_id, "result": {"outcome": outcome}}))
}

fn error_reply(raw_id: &Value, method: &str) -> AcpLine {
    let message = format!("Aynx worker turns do not handle {method}");
    line(json!({"jsonrpc": "2.0", "id": raw_id, "error": {"code": UNSUPPORTED, "message": message}}))
}

fn ident_ok(s: &str) -> bool {
    (1..=IDENT_MAX).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
}

fn word(v: &Value) -> Option<String> {
    checked_word(v.as_str()?)
}

fn checked_word(s: &str) -> Option<String> {
    (!s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.:[]".contains(&b))).then(|| s.to_string())
}

fn conv_id(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    (!s.is_empty() && s.len() <= 80 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).then(|| s.to_string())
}

fn text(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?.trim();
    (!s.is_empty()).then(|| super::spawn::sanitize_text(s).chars().take(max).collect())
}

fn option_id(p: &Value, kind: &str) -> Option<String> {
    let o = p["options"].as_array()?.iter().find(|o| o["kind"] == kind)?;
    o["optionId"].as_str().filter(|s| !s.is_empty() && s.len() <= IDENT_MAX && !s.chars().any(char::is_control)).map(str::to_string)
}

/// 경로 비교 꼴 — `\\?\` 머리 없음 · 역슬래시 · 끝 구분자 없음 · 소문자(Windows). `..` 조각이 든 경로는 `None`(안 · 밖을 글자로 가를 수 없다).
pub(crate) fn path_key(p: &str) -> Option<String> {
    let p = crate::worktree::strip_verbatim(p.trim()).replace('/', "\\");
    if p.is_empty() || p.split('\\').any(|c| c == "..") {
        return None;
    }
    let mut p = p.as_str();
    while p.len() > 3 && p.ends_with('\\') {
        p = &p[..p.len() - 1];
    }
    Some(if cfg!(windows) { p.to_lowercase() } else { p.to_string() })
}

/// `path` 가 `roots` 중 하나와 같거나 그 아래인가.
pub(crate) fn inside(path: &str, roots: &[String]) -> bool {
    let Some(p) = path_key(path) else { return false };
    roots.iter().filter_map(|r| path_key(r)).any(|r| p == r || p.strip_prefix(r.as_str()).is_some_and(|rest| rest.starts_with('\\') || r.ends_with('\\')))
}

/// 권한 요청의 경로들 — `locations[].path` 와 인자의 경로 칸(채팅 타일과 같은 표 `agy_cli::PATH_KEYS`).
fn paths_of(tc: &Value, raw: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let from_loc = tc["locations"].as_array().into_iter().flatten().filter_map(|l| l["path"].as_str());
    let from_raw = crate::agy_cli::PATH_KEYS.into_iter().filter_map(|k| raw[k].as_str());
    for p in from_loc.chain(from_raw) {
        let p = p.trim();
        if !p.is_empty() && !out.iter().any(|x| x == p) && out.len() < PATHS_MAX {
            out.push(p.to_string());
        }
    }
    out
}

/// 검토자의 cwd 는 검토 자리와 다르다. 상대 경로는 추측하지 않고, 정션을 따라간 실체도
/// 허용한 자리 안이어야 한다. 없는 파일은 agy 가 직접 읽어 보게 한다 — 거절하면 판정 없이 턴이 끝난다.
fn review_path_inside(path: &str, roots: &[String]) -> bool {
    use std::io::ErrorKind::NotFound;

    let p = std::path::Path::new(path);
    if !p.is_absolute() || path.trim() != path || !inside(path, roots) {
        return false;
    }
    let mut candidate = p;
    let target = loop {
        match candidate.canonicalize() {
            Ok(real) if candidate == p || real.is_dir() => break real,
            // 끊어진 링크 · 정션은 항목 자체가 남아 있다. 항목도 없을 때만 부모를 본다.
            Err(e) if e.kind() == NotFound && candidate.symlink_metadata().is_err_and(|e| e.kind() == NotFound) => {
                let Some(parent) = candidate.parent() else { return false };
                candidate = parent;
            }
            _ => return false,
        }
    };
    roots.iter().any(|root| {
        let root = std::path::Path::new(root);
        root.symlink_metadata().is_ok_and(|m| m.is_dir() && !m.is_symlink())
            && root.canonicalize().is_ok_and(|dir| target.starts_with(dir))
    })
}

/// 카드 목록의 수 제한과 무관하게 모든 경로를 검사한다. 1.6.x 는 훅 적용 뒤의 rawInput 이
/// 필수다. 1.5.x 의 위치만 있는 요청도 허용한 자리 안에서만 받는다.
fn reviewer_paths_ok(tc: &Value, raw: &Value, roots: &[String], strict: bool) -> bool {
    let valid = |p: &Value| p.as_str().is_some_and(|s| review_path_inside(s, roots));
    if strict && tc["name"] == "read_file" && raw.get("Path").is_none() {
        return false;
    }
    let mut paths = crate::agy_cli::PATH_KEYS.into_iter().filter_map(|key| raw.get(key)).peekable();
    let locations = tc["locations"].as_array();
    (paths.peek().is_some() || (!strict && locations.is_some_and(|loc| !loc.is_empty())))
        && paths.all(valid)
        && locations.into_iter().flatten().all(|l| valid(&l["path"]))
}

/// 하위 에이전트의 도구 id — `<uuid>:<call_id>`.
fn sub_agent_call(id: &str) -> bool {
    id.split_once(':').is_some_and(|(pre, rest)| crate::agent_sessions::uuid_shape(pre) && !rest.is_empty())
}

// ---------------------------------------------------------------------------
// 출력 해석 — 턴 기록(`TurnLog::feed`)이 먼저 먹는 상태 없는 판독
// ---------------------------------------------------------------------------

fn login_or(e: &Value, other: &'static str) -> &'static str {
    if e["code"].as_i64() == Some(AUTH_REQUIRED) {
        "login-required"
    } else {
        other
    }
}

/// `configOptions` 의 한 칸 지금 값.
fn config_value(opts: &Value, id: &str) -> Option<String> {
    opts.as_array()?.iter().find(|o| o["id"] == id).and_then(|o| word(&o["currentValue"]))
}

/// agy 한 줄 → 사건. 본문(모델 글 · 도구 입력 · 출력)은 버린다. `resume` = 이어 가는 세션(resume 답에 id 가 없으면 그것이 대화다).
pub(crate) fn acp_event(line: &[u8], resume: Option<&str>) -> Option<TurnEvent> {
    let v: Value = serde_json::from_slice(line).ok()?;
    let o = v.as_object()?;
    let method = o.get("method").and_then(Value::as_str);
    Some(match (method, o.get("id")) {
        // 서버 요청은 [`AcpTurn::on_line`] 이 답한다
        (Some(_), Some(_)) => TurnEvent::Known,
        (Some("session/update"), None) => update_event(&v["params"]["update"]),
        (Some(_), None) => TurnEvent::Known,
        (None, Some(id)) => {
            let err = v.get("error");
            let r = &v["result"];
            match (id.as_u64(), err) {
                (Some(INIT_ID), Some(e)) => TurnEvent::Fail(login_or(e, "handshake-failed")),
                (Some(INIT_ID), None) => {
                    // 역할을 아는 AcpTurn::on_line 이 판 → HTTP MCP 순으로 확인한다.
                    if r["protocolVersion"] != 1 {
                        TurnEvent::Fail("handshake-failed")
                    } else {
                        TurnEvent::Known
                    }
                }
                (Some(SESSION_ID), Some(e)) => TurnEvent::Fail(login_or(e, "handshake-failed")),
                (Some(SESSION_ID), None) => TurnEvent::Init {
                    conversation: conv_id(&r["sessionId"]).or_else(|| resume.map(str::to_string)),
                    model: config_value(&r["configOptions"], "model"),
                    // 이 답의 모드는 고르기 전 값이다 — 세운 모드는 [`AcpTurn`] 이 확인한다
                    permission_mode: None,
                    cli_version: None,
                    mcp: Vec::new(),
                    tools: Vec::new(),
                },
                (Some(MODEL_ID | EFFORT_ID), Some(_)) => TurnEvent::Fail("agy-config-failed"),
                (Some(MODE_ID), Some(_)) => TurnEvent::Fail("set-mode-failed"),
                (Some(PROMPT_ID), Some(e)) => TurnEvent::End { ok: false, word: Some(login_or(e, "turn-failed").into()), conversation: None, denials: 0 },
                (Some(PROMPT_ID), None) => match r["stopReason"].as_str() {
                    Some("end_turn") => TurnEvent::End { ok: true, word: None, conversation: None, denials: 0 },
                    Some("cancelled") => TurnEvent::End { ok: false, word: Some("interrupted".into()), conversation: None, denials: 0 },
                    _ => TurnEvent::End { ok: false, word: Some("turn-failed".into()), conversation: None, denials: 0 },
                },
                _ => TurnEvent::Known,
            }
        }
        (None, None) => TurnEvent::Unknown,
    })
}

fn update_event(u: &Value) -> TurnEvent {
    match u["sessionUpdate"].as_str().unwrap_or("") {
        "tool_call" => TurnEvent::Tools { count: 1, last: tool_word(u) },
        // 훅이 인자를 바꿔 실행함 — 사람이 본 카드 · 앨범 기억 허용의 열쇠와 실제 실행이 어긋났다. 그 턴을 끊는다
        "tool_call_update" if hook_overwrote(u) => TurnEvent::Fail(HOOK_OVERWRITE),
        // 거절된 도구 — `permission check failed for … : user denied permission`(실측 A1)
        "tool_call_update" if u["status"] == "failed" && u["rawOutput"].as_str().is_some_and(|o| o.contains("denied permission")) => TurnEvent::Denied,
        _ => TurnEvent::Known,
    }
}

/// 진행 칸에 보일 도구 이름 — MCP 호출(`call_mcp_tool`)은 `rawInput.ToolName` 이 이름 꼴이면 그 이름(Codex 의 `mcpToolCall` 과 같은 맨 이름).
fn tool_word(u: &Value) -> String {
    let name = word(&u["name"]);
    if name.as_deref() == Some(MCP_CALL) {
        if let Some(t) = word(&u["rawInput"]["ToolName"]) {
            return t;
        }
    }
    name.unwrap_or_else(|| "tool".into())
}

/// 도구 결과의 첫머리가 [`HOOK_OVERWRITE_MARK`] 인가 — `rawOutput`(글 · `{output}`)과 `content[].content.text` 를 본다(실측 꼴은 둘 다 같은 글).
/// 머리말만 본다 — 명령 출력 속의 같은 글은 그 뒤(`Command output:` 아래)에 온다.
fn hook_overwrote(u: &Value) -> bool {
    let starts = |v: &Value| v.as_str().is_some_and(|s| s.trim_start().starts_with(HOOK_OVERWRITE_MARK));
    starts(&u["rawOutput"])
        || starts(&u["rawOutput"]["output"])
        || u["content"].as_array().into_iter().flatten().any(|c| starts(&c["content"]["text"]) || starts(&c["text"]))
}

// ---------------------------------------------------------------------------
// 턴 하나의 흐름
// ---------------------------------------------------------------------------

/// 줄 하나를 읽고 낼 것 — stdin 줄(이 파일이 지은 것) 또는 서버 손이 맡을 제어(사람 승인 대기).
pub(crate) enum AcpOut {
    Line(AcpLine),
    Control(Control),
}

/// `initialize` → `session/new` · `session/resume` → `set_config_option`(model · thought_level — 아티스트 설정이 있을 때) → `set_mode`(늘) →
/// `session/prompt` → (권한 요청들) → prompt 답(`stopReason`). 끝내기(stdin 닫기 · 트리 종료)는 서버 손이 [`TurnLog`] 를 보고 한다.
/// `Debug` 를 파생하지 않는다(지시 본문 · 토큰).
pub(crate) struct AcpTurn {
    judge: bool,
    cwd: String,
    resume: Option<String>,
    prompt: String,
    model: Option<String>,
    effort: Option<String>,
    mode: &'static str,
    /// 세션 열기 줄의 `_meta.antigravity.systemPrompt.append` — agy 가 능력을 알렸을 때만 싣는다.
    append: Option<String>,
    /// `(이름, url, 턴 토큰)` — 세션 열기 줄을 지을 때 꺼내 쓰고 비운다.
    aynx: Option<(String, String, String)>,
    aynx_name: String,
    /// Aynx 서버에서 묻지 않고 허용하는 도구(작업자 · 검토자 표).
    allowed: Vec<String>,
    /// 외부 서버 `(HTTP 인가, 항목)` — 꺼내 쓰고 비운다.
    external: Vec<(bool, Value)>,
    /// 읽기 · 검색 요청을 묻지 않고 허용하는 자리(쓰기형 = worktree · 지시 파일 폴더, 판정형 = 검토 자리 · 빈 cwd).
    read_roots: Vec<String>,
    session: Option<String>,
    setup: VecDeque<u64>,
    mode_set: bool,
    prompted: bool,
    cancelled: bool,
}

impl AcpTurn {
    /// 지시 첫 글자가 `[` 가 아니거나 cwd 가 없거나 난수가 없으면 `Err`(사유 글). `external` = 앨범이 고른 외부 MCP(서버가 준비한 실행 모양) —
    /// 판정형에는 싣지 않는다.
    pub(crate) fn new(i: &TurnArgs<'_>, token: &str, external: &[crate::agent_mcp::McpServer], read_roots: Vec<String>) -> Result<Self, &'static str> {
        if !i.prompt.starts_with('[') {
            return Err("the instruction must start with [");
        }
        let cwd = i.cwd.ok_or("the turn has no working folder")?.to_string();
        let aynx_name = turn_server_name(i.mcp_name).ok_or("no randomness source")?;
        let judge = i.grade == Grade::ReadOnly;
        let (model, effort) = super::turn::model_effort_of(i.model_args);
        let append = i
            .developer_instructions
            .map(str::trim)
            .filter(|d| !d.is_empty())
            .map(|d| super::spawn::sanitize_text(d).chars().take(APPEND_MAX).collect::<String>());
        let mut names: Vec<&str> = vec![i.mcp_name, &aynx_name];
        let mut ext = Vec::new();
        if !judge {
            for s in external {
                if !crate::agent_mcp::launch_ok(s) || names.contains(&s.name.as_str()) {
                    continue;
                }
                names.push(&s.name);
                ext.push(crate::agy_cli::external_entry(s));
            }
        }
        Ok(AcpTurn {
            judge,
            cwd,
            resume: i.resume.map(str::to_string),
            prompt: i.prompt.to_string(),
            model,
            effort,
            mode: mode_for(i.grade),
            append,
            aynx: Some((aynx_name.clone(), i.mcp_url.to_string(), token.to_string())),
            aynx_name,
            allowed: i.mcp_tools.iter().map(|t| t.to_string()).collect(),
            external: ext,
            read_roots,
            session: None,
            setup: VecDeque::new(),
            mode_set: false,
            prompted: false,
            cancelled: false,
        })
    }

    /// 이 턴의 Aynx 서버 이름([`turn_server_name`]).
    #[cfg(test)]
    pub(crate) fn aynx_name(&self) -> &str {
        &self.aynx_name
    }

    /// stdin 첫 줄 — `initialize` 하나. 판 · 능력을 본 뒤에야 세션 요청을 보낸다. 클라이언트 fs · terminal 능력은 알리지 않는다.
    pub(crate) fn first_lines(&self) -> Vec<String> {
        let params = json!({"protocolVersion": 1,
            "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false},
            "clientInfo": {"name": "aynx", "title": "Aynx", "version": env!("CARGO_PKG_VERSION")}});
        vec![request(INIT_ID, "initialize", params).into_string()]
    }

    /// 중지 · 시한 — 도는 턴이 있으면 한 번만 `session/cancel`(알림 — 턴 끝은 prompt 답의 `cancelled` 가 알린다).
    pub(crate) fn interrupt(&mut self) -> Option<AcpLine> {
        if self.cancelled || !self.prompted {
            return None;
        }
        let session = self.session.clone()?;
        self.cancelled = true;
        Some(line(json!({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": session}})))
    }

    /// `log` 는 같은 줄을 먼저 먹은 턴 기록 — 끊을 까닭(판 · 능력 · 고르기 실패)이 섰으면 다음 요청을 보내지 않는다. 세운 모드가 바뀌면 여기서 끊는다.
    pub(crate) fn on_line(&mut self, bytes: &[u8], log: &mut TurnLog) -> Vec<AcpOut> {
        let Ok(v) = serde_json::from_slice::<Value>(bytes) else { return Vec::new() };
        let Some(o) = v.as_object() else { return Vec::new() };
        match (o.get("method").and_then(Value::as_str), o.get("id")) {
            (Some(method), Some(raw_id)) => self.on_request(method, raw_id, &v["params"], log),
            (Some("session/update"), None) => {
                self.check_mode(&v["params"]["update"], log);
                Vec::new()
            }
            (None, Some(id)) if v.get("error").is_none() => {
                let r = &v["result"];
                // 거절한 판도 화면에 보이게 남긴다. 이 턴의 역할을 확인하기 전에는 세션 줄(토큰)을 보내지 않는다.
                if id == INIT_ID {
                    log.cli_version = word(&r["agentInfo"]["version"]);
                    let version = log.cli_version.as_deref();
                    if !(crate::agy_cli::tested(version) || self.judge && crate::agy_cli::reviewer_only(version)) {
                        log.abort.get_or_insert("agy-untested-version");
                    } else if r["agentCapabilities"]["mcpCapabilities"]["http"] != true {
                        log.abort.get_or_insert("mcp-unavailable");
                    }
                }
                if log.abort.is_some() {
                    return Vec::new();
                }
                match id.as_u64() {
                    Some(INIT_ID) => {
                        let append_ok = r["agentCapabilities"]["_meta"]["antigravity"]["systemPrompt"]["append"] == true;
                        vec![AcpOut::Line(self.session_line(append_ok))]
                    }
                    Some(SESSION_ID) => {
                        self.session = conv_id(&r["sessionId"]).or_else(|| self.resume.clone());
                        if self.session.is_none() {
                            return Vec::new();
                        }
                        self.setup = [MODEL_ID, EFFORT_ID, MODE_ID].into_iter().collect();
                        self.next_setup().into_iter().map(AcpOut::Line).collect()
                    }
                    Some(MODEL_ID) => {
                        // 턴 기록의 모델은 세션 답(고르기 전 기본값)이 아니라 바꾼 뒤의 값 — 답에 칸이 없으면 받아들여진 요청 값
                        let applied = config_value(&r["configOptions"], "model")
                            .or_else(|| self.model.as_deref().and_then(checked_word));
                        if let Some(m) = applied {
                            log.model = Some(m);
                        }
                        self.next_setup().into_iter().map(AcpOut::Line).collect()
                    }
                    Some(EFFORT_ID) => self.next_setup().into_iter().map(AcpOut::Line).collect(),
                    Some(MODE_ID) => {
                        self.mode_set = true;
                        self.next_setup().into_iter().map(AcpOut::Line).collect()
                    }
                    _ => Vec::new(),
                }
            }
            _ => Vec::new(),
        }
    }

    /// 새 세션 · 이어 가기 — 둘 다 `cwd` 와 `mcpServers` 를 다시 싣는다(서버 목록은 프로세스마다 붙는다 · cwd 는 처음 세션에 고정 — 실측 A5).
    fn session_line(&mut self, append_ok: bool) -> AcpLine {
        let mut servers = Vec::new();
        if let Some((name, url, token)) = self.aynx.take() {
            servers.push(crate::agy_cli::aynx_entry(&name, &url, &token));
        }
        servers.extend(std::mem::take(&mut self.external).into_iter().map(|(_, e)| e));
        let (method, mut params) = match &self.resume {
            Some(id) => ("session/resume", json!({"sessionId": id, "cwd": self.cwd, "mcpServers": servers})),
            None => ("session/new", json!({"cwd": self.cwd, "mcpServers": servers})),
        };
        // 잇기에도 다시 싣는다(남는지는 미실측) · 능력이 없으면 싣지 않는다(지시문의 고정 규칙은 첫 지시에도 있다)
        if let Some(text) = self.append.clone().filter(|_| append_ok) {
            params["_meta"] = json!({"antigravity": {"systemPrompt": {"append": text}}});
        }
        request(SESSION_ID, method, params)
    }

    /// 고르기 다음 줄 — 모델 · 강도는 역할 설정이 있을 때만, 모드는 늘. 남은 것이 없으면 지시.
    fn next_setup(&mut self) -> Option<AcpLine> {
        let session = self.session.clone()?;
        while let Some(step) = self.setup.pop_front() {
            let config = |id: &str, value: &str| request(step, "session/set_config_option", json!({"sessionId": session, "configId": id, "value": value}));
            match step {
                MODEL_ID => {
                    if let Some(m) = self.model.clone() {
                        return Some(config("model", &m));
                    }
                }
                EFFORT_ID => {
                    if let Some(e) = self.effort.clone() {
                        return Some(config("thought_level", &e));
                    }
                }
                _ => return Some(request(MODE_ID, "session/set_mode", json!({"sessionId": session, "modeId": self.mode}))),
            }
        }
        if self.prompted || !self.mode_set {
            return None;
        }
        self.prompted = true;
        let prompt = json!([{"type": "text", "text": self.prompt}]);
        Some(request(PROMPT_ID, "session/prompt", json!({"sessionId": session, "prompt": prompt})))
    }

    /// 세운 뒤의 모드 알림(`current_mode_update` · `config_option_update`)이 다른 모드면 끊는다 — 작업자가 묻지 않는 모드로 옮겨 가는 길을 막는다.
    fn check_mode(&self, u: &Value, log: &mut TurnLog) {
        if !self.mode_set {
            return;
        }
        let now = match u["sessionUpdate"].as_str().unwrap_or("") {
            "current_mode_update" => u["currentModeId"].as_str().map(str::to_string),
            "config_option_update" => u["configOptions"].as_array().and_then(|a| a.iter().find(|o| o["id"] == "mode")).and_then(|o| o["currentValue"].as_str()).map(str::to_string),
            _ => None,
        };
        if now.is_some_and(|m| m != self.mode) {
            log.abort.get_or_insert("effective-mismatch");
        }
    }

    fn on_request(&mut self, method: &str, raw_id: &Value, p: &Value, log: &mut TurnLog) -> Vec<AcpOut> {
        let request_id = match raw_id {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        if request_id.is_empty() || request_id.len() > 128 || request_id.chars().any(char::is_control) {
            return vec![AcpOut::Line(error_reply(raw_id, method))];
        }
        match method {
            "session/request_permission" => self.on_permission(request_id, raw_id, p, log),
            // `ask_question` 폼 — 작업자 자리에는 답할 사람이 없다(이 능력을 알리지 않았다)
            "elicitation/create" => vec![AcpOut::Line(line(json!({"jsonrpc": "2.0", "id": raw_id, "result": {"action": "decline"}})))],
            _ => vec![AcpOut::Line(error_reply(raw_id, method))],
        }
    }

    /// 판별 차례 — MCP(`call_mcp_tool` 만 — 1.5.30 은 MCP 호출을 `kind: "execute"` 로 보낸다)를 먼저 → 편집 → 명령 → 읽기 · 검색 → 그 밖.
    fn on_permission(&mut self, request_id: String, raw_id: &Value, p: &Value, log: &mut TurnLog) -> Vec<AcpOut> {
        let tc = &p["toolCall"];
        let name = tc["name"].as_str().unwrap_or("");
        let strict = self.judge && !crate::agy_cli::tested(log.cli_version.as_deref());
        let raw = if !strict && tc["rawInput"].is_null() { &tc["args"] } else { &tc["rawInput"] };
        let reply = Reply { raw_id: raw_id.clone(), allow: option_id(p, "allow_once"), deny: option_id(p, "reject_once") };
        let sub_agent = tc["toolCallId"].as_str().is_some_and(sub_agent_call);
        let allow = |r: &Reply| vec![AcpOut::Line(reply_line(r, AskReply::Once))];
        // 수는 거절된 도구의 failed 알림(`TurnEvent::Denied`)이 센다 — 여기서는 종류만 적는다
        let deny = |r: &Reply, log: &mut TurnLog| {
            if !log.denial_kinds.contains(&"policy") {
                log.denial_kinds.push("policy");
            }
            vec![AcpOut::Line(reply_line(r, AskReply::Deny("")))]
        };
        let title = text(&tc["title"], 512);
        let ask_with = |reply: Reply, tool: String, input: Value, display: Option<String>, mcp_server: Option<String>, reason: Option<String>| {
            vec![AcpOut::Control(Control::Ask(Box::new(AskIn {
                request_id: request_id.clone(),
                tool,
                input,
                display,
                description: None,
                reason,
                mcp_server,
                sub_agent,
                codex: None,
                agy: Some(reply),
            })))]
        };
        let ask = |reply: Reply, tool: String, input: Value, display: Option<String>, mcp_server: Option<String>| {
            ask_with(reply, tool, input, display, mcp_server, title.clone())
        };
        // MCP 는 도구 이름 `call_mcp_tool` + `kind: "execute"`(실측 꼴)일 때만이다. `ServerName` · `ToolName` 은 모델이 쓰는 인자라 다른 요청에
        // 붙어 와도 보지 않는다(명령 · 편집이 Aynx 자동 허용 · MCP 기억 허용을 타지 않게). 그 이름인데 꼴이 어긋나면 거절한다
        if name == MCP_CALL {
            let (s, t) = (raw["ServerName"].as_str().unwrap_or(""), raw["ToolName"].as_str().unwrap_or(""));
            if tc["kind"].as_str() != Some("execute") || !ident_ok(s) || !ident_ok(t) {
                return deny(&reply, log);
            }
            if s == self.aynx_name {
                // 작업자 · 검토자 도구는 묻지 않는다(Claude `--allowedTools` · Codex `approval_mode` 와 같은 표). 그 밖의 Aynx 도구는 토큰이 받지 않는다
                return if self.allowed.iter().any(|a| a == t) { allow(&reply) } else { deny(&reply, log) };
            }
            if aynx_like(s) {
                // 이 턴 이름이 아닌데 Aynx 이름을 쓰는 서버(프로젝트 MCP 등) — 사람 카드에 Aynx 것처럼 보이지 않게 거절한다
                return deny(&reply, log);
            }
            if self.judge {
                return deny(&reply, log);
            }
            return ask(reply, format!("mcp__{s}__{t}"), json!({}), Some(format!("{s} · {t}")), Some(s.to_string()));
        }
        // 파이썬 스크립트 — 셸 명령과 같은 권한 판정을 타지만 카드에 실을 명령 글이 없고 스크립트 안의 일은 앱이 볼 수 없다. 카드 없이 거절한다(쓰기형 · 판정형)
        if name == RUN_WORKFLOW {
            return deny(&reply, log);
        }
        let kind = tc["kind"].as_str().unwrap_or("");
        if self.judge {
            return if matches!(kind, "read" | "search") && reviewer_paths_ok(tc, raw, &self.read_roots, strict) {
                allow(&reply)
            } else {
                deny(&reply, log)
            };
        }
        let paths = paths_of(tc, raw);
        match kind {
            "edit" => ask(reply, EDIT_TOOL.into(), json!({"paths": paths}), None, None),
            "execute" => {
                let input = match raw["CommandLine"].as_str().filter(|c| !c.trim().is_empty()) {
                    Some(c) => json!({"command": c}),
                    None => json!({}),
                };
                ask(reply, COMMAND_TOOL.into(), input, word(&tc["name"]), None)
            }
            "read" | "search" => {
                if !paths.is_empty() && paths.iter().all(|x| inside(x, &self.read_roots)) {
                    allow(&reply)
                } else {
                    let input = paths.first().map(|x| json!({"path": x})).unwrap_or_else(|| json!({}));
                    ask(reply, word(&tc["name"]).unwrap_or_else(|| "read".into()), input, None, None)
                }
            }
            // 지우기 · 옮기기 · 가져오기 · 그 밖 — 카드에는 알 수 있는 대상(경로 · 주소, 없으면 제목)을 싣는다. 기억할 수 없다(`worker_ask::allow_key`)
            _ => {
                // 장부가 기억 열쇠로 읽는 이름(명령 · 편집 · MCP 꼴)은 이 갈래의 도구 이름으로 쓰지 않는다
                let tool = word(&tc["name"])
                    .filter(|n| ![COMMAND_TOOL, EDIT_TOOL, "Bash", super::codex_app::COMMAND_TOOL, super::codex_app::FILE_TOOL].contains(&n.as_str()) && !n.starts_with("mcp__"))
                    .unwrap_or_else(|| "tool".into());
                if !paths.is_empty() {
                    ask(reply, tool, json!({"paths": paths}), None, None)
                } else if let Some(u) = URL_KEYS.into_iter().find_map(|k| text(&raw[k], 1024)) {
                    ask(reply, tool, json!({"url": u}), None, None)
                } else if let Some(t) = title.clone() {
                    // 제목이 곧 대상 글이다 — 이유 칸에 같은 글을 다시 싣지 않는다
                    ask_with(reply, tool, json!({"target": t}), None, None, None)
                } else {
                    ask(reply, tool, json!({}), None, None)
                }
            }
        }
    }
}
