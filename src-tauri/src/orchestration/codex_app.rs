//! Codex 쓰기형 작업자 턴 — 턴마다 새 `codex app-server` 하나와 주고받는 JSON-RPC 한 벌(설계 docs/log/2026-12-13-orchestration-in-tile.md
//! 5.5 · 5.8). 순수 층이다 — 프로세스를 띄우지 않는다(서버 손 `server/workers.rs` 가 띄우고 이 파일의 줄만 stdin 에 쓴다).
//!
//! 보안 계약(5.8 — 하나라도 빠지면 작업자가 자기 worktree 의 `.codex/`(config · rules)로 다음 턴의 권한을 넓히고, 사용자 `config.toml` 에
//! 주 저장소 trust 가 영구로 써진다). 시험 `orchestration::tests_codex_app` 이 줄 꼴로 고정한다.
//! - `thread/start` **와** `thread/resume` 둘 다 `config.projects` 에 worktree 의 **소문자 · 역슬래시 키**([`project_keys`])를 `untrusted` 로 싣는다.
//!   `-c 'projects."…"'` 꼴은 따옴표가 키에 남아 안 먹는다 — 인자로 옮기지 않는다.
//! - `approvalPolicy` 와 `sandbox` 를 **늘 함께**([`policy`]) — 한 축만 주면 다른 축은 사용자 · 프로젝트 값이 실린다. 스레드 답의 실효 값이
//!   보낸 것보다 넓으면 그 턴을 끊는다(`effective-mismatch` — [`effective_ok`]).
//! - `notify: []` · `windows.sandbox` · 편집 등급의 `sandbox_workspace_write` 네 칸(`writable_roots: []` 포함)을 매 턴 싣는다(사용자 config 에 기대지
//!   않는다). 스레드 답의 `sandbox.writableRoots` 가 비지 않으면 그 턴을 끊는다.
//! - 키 정규화는 Codex 내부 동작이다 — `initialize` 답의 판(major.minor)이 확인한 판([`TESTED`])에 없으면 thread 요청을 보내기 **전에**
//!   그 턴을 끊는다(`codex-untested-version`). 사용자 config 가 옛 꼴이라 thread 요청이 설정 오류면 `codex-config-invalid`.
//! - stdin 에 드는 줄은 이 파일이 짓는 [`AppLine`] 뿐이다(생성자가 이 파일 밖에 없다 — 악수 · 지시 · 끊기 · 승인 답 · 모르는 요청 거절).
//!   승인 답은 고정 낱말이다 — `availableDecisions` 를 믿지 않고, `acceptWithExecpolicyAmendment`(사용자 rules 에 영구 기록) ·
//!   MCP `persist:"always"`(사용자 config 에 영구 기록)는 내지 않는다.

use std::collections::BTreeMap;

use serde_json::{json, Value};

use super::model::AlbumMode;
use super::turn::{AskIn, AskReply, Control, Grade, TurnArgs, TurnEvent, TurnLog};

/// 확인한 판(major, minor)의 표 — 보안이 Codex 의 `[projects]` 키 정규화(소문자 · 역슬래시)에 기대므로 여기 없는 판에서는 작업자를 띄우지 않는다.
/// 범위가 아니다 — 재지 않은 사이 판(0.178)도 막는다. 진짜 CLI 로 `scripts/dev/codex-trust-probe.mjs` 를 모두 통과한 판만 더한다.
/// 더하면 화면 문구 `orch.turn.reason.codex-untested-version`(ko · en)의 판 숫자도 함께 고친다(시험 `untested_version_text_names_the_tested_versions`).
pub(crate) const TESTED: [(u64, u64); 2] = [(0, 177), (0, 179)];

/// 승인 카드의 도구 칸 — 명령 · 파일 바꾸기. MCP 는 Claude 와 같은 꼴 `mcp__<서버>__<도구>`.
pub(crate) const COMMAND_TOOL: &str = "commandExecution";
pub(crate) const FILE_TOOL: &str = "fileChange";

/// 작업자의 Windows 샌드박스 백엔드 — 지금 작업자 규칙 그대로(스토어판 pwsh 는 `codex_launch` 의 PATH 걸러내기가 맡는다).
const WINDOWS_SANDBOX: &str = "unelevated";

const INIT_ID: u64 = 1;
const THREAD_ID: u64 = 2;
const TURN_ID: u64 = 3;
const INTERRUPT_ID: u64 = 4;

const UNSUPPORTED: i64 = -32601;
const FILES_MAX: usize = 64;
const MCP_IDENT_MAX: usize = 128;

/// stdin 한 줄 — 이 파일만 짓는다.
pub(crate) struct AppLine(String);

impl AppLine {
    pub(crate) fn into_string(self) -> String {
        self.0
    }
}

fn line(v: Value) -> AppLine {
    AppLine(v.to_string())
}

fn request(id: u64, method: &str, params: Value) -> AppLine {
    line(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
}

// ---------------------------------------------------------------------------
// 판 · 키 · 정책
// ---------------------------------------------------------------------------

/// `initialize` 답의 `userAgent`(`<clientInfo.name>/<Codex 판> (…)`)에서 판을 꺼낸다.
pub(crate) fn version_of(user_agent: &str) -> Option<String> {
    let first = user_agent.split_whitespace().next()?;
    let v = first.split_once('/')?.1;
    semver3(v).map(|_| v.to_string())
}

/// 못 읽은 판도 확인하지 않은 판이다.
pub(crate) fn version_ok(version: Option<&str>) -> bool {
    version.and_then(semver3).is_some_and(|v| TESTED.contains(&(v[0], v[1])))
}

/// `"0.177.3"` → `[0, 177, 3]` — 시험판 꼬리 · 빈 조각 · 조각 수가 다르면 `None`.
fn semver3(s: &str) -> Option<[u64; 3]> {
    let mut out = [0u64; 3];
    let mut parts = s.split('.');
    for slot in &mut out {
        let p = parts.next().filter(|p| !p.is_empty() && p.len() <= 9 && p.bytes().all(|b| b.is_ascii_digit()))?;
        *slot = p.parse().ok()?;
    }
    parts.next().is_none().then_some(out)
}

/// worktree 경로의 `[projects]` 키 — 첫째가 Codex 가 쓰는 꼴(소문자 · 역슬래시 · 끝 구분자 없음 · `\\?\` 머리 없음). 같은 경로의 사용자 키가 여러
/// 대소문자로 있으면 소문자 키가 이긴다(실측 f · f2 · f3) — 원래 표기 · ASCII 소문자 표기도 함께 덮는다(덮기는 많아도 해가 없다).
pub(crate) fn project_keys(path: &str) -> Vec<String> {
    let p = crate::worktree::strip_verbatim(path.trim()).replace('/', "\\");
    let mut p = p.as_str();
    // `c:\` 는 그대로 — 드라이브 뿌리의 구분자는 경로의 일부다
    while p.len() > 3 && p.ends_with('\\') {
        p = &p[..p.len() - 1];
    }
    let mut out: Vec<String> = Vec::new();
    for k in [p.to_lowercase(), p.to_ascii_lowercase(), p.to_string()] {
        if !k.is_empty() && !out.contains(&k) {
            out.push(k);
        }
    }
    out
}

/// `config.projects` 덮기 — 받은 경로와 그 실제 경로(정션 · 짧은 이름을 편 것 — Codex 가 cwd 를 펴서 판정해도 맞게)의 키 모두 `untrusted`.
pub(crate) fn projects_override(cwd: &str) -> Value {
    let mut keys = project_keys(cwd);
    if let Ok(real) = std::fs::canonicalize(cwd) {
        for k in project_keys(&real.to_string_lossy()) {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
    }
    Value::Object(keys.into_iter().map(|k| (k, json!({"trust_level": "untrusted"}))).collect())
}

/// 앨범 모드 · 등급 → 채팅 타일 권한 낱말(세 축은 `codex_launch::permission_preset` — 채팅 타일과 같은 표). Ask ≙ `auto`(Ask for approval) · Edits · Auto ≙
/// `autoReview`(Approve for me) · Full ≙ `fullAccess`. 판정형은 이 길이 아니다(`exec`).
pub(crate) fn tile_word(grade: Grade, mode: AlbumMode) -> Option<&'static str> {
    Some(match (grade, mode) {
        (Grade::Full, _) => "fullAccess",
        (Grade::Edit, AlbumMode::Ask) => "auto",
        (Grade::Edit, AlbumMode::Edits | AlbumMode::Auto) => "autoReview",
        (Grade::ReadOnly, _) => return None,
    })
}

/// thread 요청의 세 축 — `sandbox` 는 thread 몸의 kebab 꼴, `sandbox_type` 은 스레드 답(`sandbox.type`)의 꼴.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Policy {
    pub approval: &'static str,
    pub sandbox: &'static str,
    pub sandbox_type: &'static str,
    pub reviewer: &'static str,
}

pub(crate) fn policy(grade: Grade, mode: AlbumMode) -> Option<Policy> {
    let (approval, sandbox_type, reviewer) = crate::codex_launch::permission_preset(tile_word(grade, mode)?)?;
    let sandbox = match sandbox_type {
        "readOnly" => "read-only",
        "workspaceWrite" => "workspace-write",
        "dangerFullAccess" => "danger-full-access",
        _ => return None,
    };
    Some(Policy { approval, sandbox, sandbox_type, reviewer })
}

/// 스레드 답의 실효 값(`<approval>:<sandbox.type>:<reviewer>:<writableRoots 수>` — [`app_event`] 가 짓는다)이 보낸 낱말(`want` = [`tile_word`])과 맞나.
/// 검토자만 `auto_review` 대신 `user` 로 온 것은 받는다(사람에게 오는 쪽 — 더 좁다). worktree 밖 쓰기 자리(`writableRoots`)가 하나라도 실리면
/// 어긋남이다(보낸 것은 빈 목록 — 넷째 칸이 없으면 0 으로 읽는다).
pub(crate) fn effective_ok(want: &str, got: Option<&str>) -> bool {
    let Some((a, s, r)) = crate::codex_launch::permission_preset(want) else { return false };
    let mut it = got.unwrap_or("").split(':');
    let (ga, gs, gr) = (it.next().unwrap_or(""), it.next().unwrap_or(""), it.next().unwrap_or("user"));
    let roots = it.next().unwrap_or("0");
    a == ga && s == gs && (want == "fullAccess" || (roots == "0" && (r == gr || (r == "auto_review" && gr == "user"))))
}

/// `thread/start`(첫 턴) · `thread/resume`(이어지는 턴)의 몸 — 둘 다 같은 덮기를 싣는다. `developerInstructions` 는 첫 턴만(resume 에서는 바뀌지 않는다 — 실측 T6).
pub(crate) fn thread_request(i: &TurnArgs<'_>) -> Option<(&'static str, Value)> {
    let p = policy(i.grade, i.perm.mode)?;
    let cwd = i.cwd?;
    let (model, effort) = super::turn::model_effort_of(i.model_args);
    let mut config = json!({
        "projects": projects_override(cwd),
        "notify": [],
        "windows": {"sandbox": WINDOWS_SANDBOX},
    });
    if i.grade == Grade::Edit {
        // 칸 넷을 모두 싣는다 — 한 칸만 주면 사용자 `config.toml` 의 `[sandbox_workspace_write]` 나머지(특히 `writable_roots`)가 남아 worktree 밖
        // 쓰기를 열 수 있다. 네트워크는 지금 Edit 동작 그대로 켜고, tmp 두 칸은 Codex 기본값(쓰기 허용)이다. 키 이름은 Codex 설정 스키마(`SandboxWorkspaceWrite`)
        config["sandbox_workspace_write"] = json!({
            "writable_roots": [],
            "network_access": true,
            "exclude_tmpdir_env_var": false,
            "exclude_slash_tmp": false,
        });
    }
    if let Some(e) = effort {
        config["model_reasoning_effort"] = json!(e);
    }
    let mut params = json!({"cwd": cwd, "approvalPolicy": p.approval, "sandbox": p.sandbox, "approvalsReviewer": p.reviewer, "config": config});
    if let Some(m) = model {
        params["model"] = json!(m);
    }
    match i.resume {
        Some(id) => {
            params["threadId"] = json!(id);
            Some(("thread/resume", params))
        }
        None => {
            if let Some(d) = i.developer_instructions.filter(|d| !d.trim().is_empty()) {
                let d: String = super::spawn::sanitize_text(d).chars().take(super::turn::INSTRUCTIONS_DOC_MAX).collect();
                params["developerInstructions"] = json!(d);
            }
            Some(("thread/start", params))
        }
    }
}

// ---------------------------------------------------------------------------
// 셸 감싸개 · 승인 답
// ---------------------------------------------------------------------------

/// 감싸개 실행 파일로 믿는 폴더(소문자 · 역슬래시 · 끝 구분자) — 보통 사용자가 쓸 수 없는 시스템 자리만. 작업자가 쓸 수 있는 자리의 `pwsh.exe` 를
/// 감싸개로 보면 그 실행 파일이 기억한 명령의 허용을 얻는다.
pub(crate) fn shell_roots() -> Vec<String> {
    #[cfg(windows)]
    {
        let mut out = Vec::new();
        for (var, sub) in [("ProgramFiles", "PowerShell"), ("ProgramW6432", "PowerShell"), ("SystemRoot", "System32\\WindowsPowerShell")] {
            if let Some(v) = std::env::var_os(var).map(|v| v.to_string_lossy().into_owned()).filter(|v| !v.trim().is_empty()) {
                let r = format!("{}\\{sub}\\", v.trim().trim_end_matches(['\\', '/'])).replace('/', "\\").to_lowercase();
                if !out.contains(&r) {
                    out.push(r);
                }
            }
        }
        out
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// 기억 열쇠 — Codex 가 명령에 씌운 셸 감싸개(`"<믿는 폴더>\…\pwsh.exe" -Command '<명령>'`)를 한 겹 벗긴 글. 벗길 수 없으면 원문 그대로.
pub(crate) fn command_key(full: &str) -> String {
    command_key_with(full, &shell_roots())
}

pub(crate) fn command_key_with(full: &str, roots: &[String]) -> String {
    unwrap_shell(full, roots).unwrap_or_else(|| full.to_string())
}

fn unwrap_shell(full: &str, roots: &[String]) -> Option<String> {
    let s = full.trim();
    let (exe, rest) = match s.strip_prefix('"') {
        Some(r) => {
            let end = r.find('"')?;
            (&r[..end], &r[end + 1..])
        }
        None => s.split_at(s.find(' ')?),
    };
    // 표시 글의 경로는 역슬래시가 겹쳐 온다(`C:\\Program Files\\…`)
    let mut exe = exe.replace('/', "\\");
    while exe.contains("\\\\") {
        exe = exe.replace("\\\\", "\\");
    }
    let exe = exe.to_lowercase();
    let name = exe.rsplit('\\').next().unwrap_or("");
    // `.` · `..` 조각이 있으면 글자 머리로 안 · 밖을 가를 수 없다(`…\PowerShell\..\..\Users\…\pwsh.exe` 가 믿는 폴더 머리를 단다)
    if exe.split('\\').any(|c| c == "." || c == "..") {
        return None;
    }
    if !matches!(name, "pwsh.exe" | "powershell.exe") || !roots.iter().any(|r| exe.starts_with(r.as_str())) {
        return None;
    }
    let mut rest = rest.trim_start();
    loop {
        let (tok, after) = rest.split_at(rest.find(' ').unwrap_or(rest.len()));
        match tok.to_ascii_lowercase().as_str() {
            "-noprofile" | "-nologo" | "-noninteractive" => rest = after.trim_start(),
            "-command" | "-c" => {
                rest = after.trim_start();
                break;
            }
            _ => return None,
        }
    }
    // 작은따옴표 글자 하나가 끝까지 — 안의 `''` 는 `'` 하나다. 짝 없는 `'` 가 있으면 한 덩어리가 아니다
    let body = rest.strip_prefix('\'')?.strip_suffix('\'')?;
    let mut out = String::with_capacity(body.len());
    let mut it = body.chars();
    while let Some(c) = it.next() {
        if c == '\'' && it.next() != Some('\'') {
            return None;
        }
        out.push(c);
    }
    (!out.trim().is_empty()).then_some(out)
}

/// 기다리는 승인 요청의 답 꼴 — 받은 id 를 그대로 돌려준다.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Reply {
    raw_id: Value,
    kind: ReplyKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReplyKind {
    /// `session` = `acceptForSession` 을 낼 수 있다(apply_patch 감싸개는 아니다 — 그 세션의 모든 패치를 덮는다).
    Command { session: bool },
    File,
    /// `session` = CLI 가 `persist` 후보에 `"session"` 을 실었다.
    Mcp { session: bool },
}

/// 사람 결정 · 기억 허용 · 서버 거절의 답 줄. `AskReply::Session` 은 그 프로세스(= 그 턴) 안의 세션 기억일 뿐이고 설정 파일에 남지 않는다.
pub(crate) fn reply_line(r: &Reply, reply: AskReply) -> AppLine {
    let result = match (r.kind, reply) {
        (ReplyKind::Command { .. } | ReplyKind::File, AskReply::Deny(_)) => json!({"decision": "decline"}),
        (ReplyKind::Command { session: true }, AskReply::Session) => json!({"decision": "acceptForSession"}),
        (ReplyKind::Command { .. } | ReplyKind::File, _) => json!({"decision": "accept"}),
        (ReplyKind::Mcp { .. }, AskReply::Deny(_)) => json!({"action": "decline", "content": null}),
        (ReplyKind::Mcp { session: true }, AskReply::Session) => json!({"action": "accept", "content": null, "_meta": {"persist": "session"}}),
        (ReplyKind::Mcp { .. }, _) => json!({"action": "accept", "content": null}),
    };
    line(json!({"jsonrpc": "2.0", "id": r.raw_id, "result": result}))
}

fn error_reply(raw_id: &Value, method: &str) -> AppLine {
    let message = format!("Aynx worker turns do not handle {method}");
    line(json!({"jsonrpc": "2.0", "id": raw_id, "error": {"code": UNSUPPORTED, "message": message}}))
}

/// 승인 요청의 명령 글 — 확인한 판은 글 하나, 옛 꼴은 낱말 배열. 그 밖이면 빈 글(기억할 수 없고 카드에는 도구 이름이 선다).
fn command_text(p: &Value) -> String {
    match &p["command"] {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "),
        _ => String::new(),
    }
}

fn mcp_ident_ok(s: &str) -> bool {
    (1..=MCP_IDENT_MAX).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
}

fn text(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?.trim();
    (!s.is_empty()).then(|| super::spawn::sanitize_text(s).chars().take(max).collect())
}

// ---------------------------------------------------------------------------
// 출력 해석 — exec JSONL 해석과 같은 TurnEvent
// ---------------------------------------------------------------------------

fn word(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    (!s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.:[]".contains(&b))).then(|| s.to_string())
}

fn conv_id(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    (!s.is_empty() && s.len() <= 80 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).then(|| s.to_string())
}

/// thread 요청의 오류 — 사용자 config 를 읽지 못한 것(실측: 옛 `profile = "x"` → -32600 "failed to load configuration: …")이면 따로 가른다.
fn thread_error(e: &Value) -> &'static str {
    let m = e["message"].as_str().unwrap_or("").to_ascii_lowercase();
    if m.contains("configuration") || m.contains("config") {
        "codex-config-invalid"
    } else {
        "handshake-failed"
    }
}

/// app-server 한 줄 → (그 줄의 스레드, 사건). 본문(모델 글 · 명령 출력 · 도구 인자)은 버린다. 서버 요청 · 모르는 알림은 `Known`
/// (요청은 [`AppTurn::on_line`] 이 답한다). JSON 이 아니면 `None`.
pub(crate) fn app_event(line: &[u8]) -> Option<(Option<String>, TurnEvent)> {
    let v: Value = serde_json::from_slice(line).ok()?;
    let o = v.as_object()?;
    let p = &v["params"];
    let thread = conv_id(&p["threadId"]);
    let method = o.get("method").and_then(Value::as_str);
    let ev = match (method, o.get("id")) {
        (Some(_), Some(_)) => TurnEvent::Known,
        (Some("item/completed"), None) => {
            let item = &p["item"];
            let declined = item["status"] == "declined";
            match item["type"].as_str().unwrap_or("") {
                "commandExecution" | "fileChange" if declined => TurnEvent::Denied,
                t @ ("commandExecution" | "fileChange" | "mcpToolCall" | "webSearch") => TurnEvent::Tools {
                    count: 1,
                    last: match (t, word(&item["tool"])) {
                        ("mcpToolCall", Some(tool)) => tool,
                        ("commandExecution", _) => "command_execution".into(),
                        ("fileChange", _) => "file_change".into(),
                        ("mcpToolCall", _) => "mcp_tool_call".into(),
                        _ => "web_search".into(),
                    },
                },
                _ => TurnEvent::Known,
            }
        }
        (Some("turn/completed"), None) => {
            let status = p["turn"]["status"].as_str().unwrap_or("");
            TurnEvent::End {
                ok: status == "completed",
                word: match status {
                    "completed" => None,
                    "interrupted" => Some("interrupted".into()),
                    _ => Some("turn-failed".into()),
                },
                conversation: None,
                denials: 0,
            }
        }
        (Some(_), None) => TurnEvent::Known,
        (None, Some(id)) => match (id.as_u64(), v.get("error")) {
            (Some(INIT_ID), Some(_)) => TurnEvent::Fail("handshake-failed"),
            (Some(INIT_ID), None) => {
                if version_ok(v["result"]["userAgent"].as_str().and_then(version_of).as_deref()) {
                    TurnEvent::Known
                } else {
                    TurnEvent::Fail("codex-untested-version")
                }
            }
            (Some(THREAD_ID), Some(e)) => TurnEvent::Fail(thread_error(e)),
            (Some(THREAD_ID), None) => {
                let r = &v["result"];
                // 쓰기 자리 수 — 배열이 아니면(모르는 꼴) 넓다고 본다
                let roots = match &r["sandbox"]["writableRoots"] {
                    Value::Null => 0,
                    Value::Array(a) => a.len(),
                    _ => usize::MAX,
                };
                let effective = format!(
                    "{}:{}:{}:{roots}",
                    word(&r["approvalPolicy"]).unwrap_or_default(),
                    word(&r["sandbox"]["type"]).unwrap_or_default(),
                    word(&r["approvalsReviewer"]).unwrap_or_else(|| "user".into()),
                );
                TurnEvent::Init {
                    conversation: conv_id(&r["thread"]["id"]),
                    model: word(&r["model"]),
                    permission_mode: Some(effective),
                    cli_version: word(&r["thread"]["cliVersion"]),
                    mcp: Vec::new(),
                    tools: Vec::new(),
                }
            }
            (Some(TURN_ID), Some(_)) => TurnEvent::End { ok: false, word: Some("turn-start-failed".into()), conversation: None, denials: 0 },
            _ => TurnEvent::Known,
        },
        (None, None) => TurnEvent::Unknown,
    };
    let thread = match &ev {
        // 스레드 답의 id 가 곧 이 턴의 스레드다
        TurnEvent::Init { conversation, .. } => conversation.clone(),
        _ => thread,
    };
    Some((thread, ev))
}

// ---------------------------------------------------------------------------
// 턴 하나의 흐름
// ---------------------------------------------------------------------------

/// 줄 하나를 읽고 낼 것 — stdin 줄(이 파일이 지은 것) 또는 서버 손이 맡을 제어(승인 대기 · 거둠).
pub(crate) enum AppOut {
    Line(AppLine),
    Control(Control),
}

/// `initialize` → `initialized` + thread 요청 → 스레드 답 → `turn/start` → (승인 요청들) → `turn/completed`. 끝내기(stdin 닫기 · 트리 종료)는
/// 서버 손이 [`TurnLog`] 를 보고 한다. `Debug` 를 파생하지 않는다(지시 본문).
pub(crate) struct AppTurn {
    thread_req: Option<AppLine>,
    prompt: String,
    thread: Option<String>,
    turn: Option<String>,
    interrupted: bool,
    /// 파일 승인 요청에는 경로가 없어 같은 itemId 의 `item/started{fileChange}` 것을 쥔다.
    files: BTreeMap<String, Vec<String>>,
}

impl AppTurn {
    /// 지시 첫 글자가 `[` 가 아니거나 등급이 쓰기형이 아니면 `None`.
    pub(crate) fn new(i: &TurnArgs<'_>) -> Option<Self> {
        if !i.prompt.starts_with('[') {
            return None;
        }
        let (method, params) = thread_request(i)?;
        Some(AppTurn {
            thread_req: Some(request(THREAD_ID, method, params)),
            prompt: i.prompt.to_string(),
            thread: None,
            turn: None,
            interrupted: false,
            files: BTreeMap::new(),
        })
    }

    /// stdin 첫 줄 — `initialize` 하나. 판을 본 뒤에야 thread 요청을 보낸다.
    pub(crate) fn first_lines(&self) -> Vec<String> {
        let params = json!({"clientInfo": {"name": "aynx", "title": "Aynx", "version": env!("CARGO_PKG_VERSION")},
            "capabilities": {"experimentalApi": false}});
        vec![request(INIT_ID, "initialize", params).into_string()]
    }

    /// 중지 · 시한 — 도는 턴이 있으면 한 번만 `turn/interrupt`.
    pub(crate) fn interrupt(&mut self) -> Option<AppLine> {
        if self.interrupted {
            return None;
        }
        let (thread, turn) = (self.thread.clone()?, self.turn.clone()?);
        self.interrupted = true;
        Some(request(INTERRUPT_ID, "turn/interrupt", json!({"threadId": thread, "turnId": turn})))
    }

    fn is_main(&self, p: &Value) -> bool {
        p["threadId"].as_str().is_none_or(|t| Some(t) == self.thread.as_deref())
    }

    /// `log` 는 같은 줄을 먼저 먹은 턴 기록 — 끊을 까닭(판 · 설정 오류)이 섰으면 다음 요청을 보내지 않는다.
    pub(crate) fn on_line(&mut self, bytes: &[u8], log: &TurnLog) -> Vec<AppOut> {
        let Ok(v) = serde_json::from_slice::<Value>(bytes) else { return Vec::new() };
        let Some(o) = v.as_object() else { return Vec::new() };
        let p = &v["params"];
        match (o.get("method").and_then(Value::as_str), o.get("id")) {
            (Some(method), Some(raw_id)) => self.on_request(method, raw_id, p),
            (Some("turn/started"), None) if self.is_main(p) => {
                self.turn = p["turn"]["id"].as_str().map(str::to_string);
                Vec::new()
            }
            (Some("item/started"), None) if p["item"]["type"] == "fileChange" => {
                let item = &p["item"];
                if let Some(id) = item["id"].as_str() {
                    let paths: Vec<String> =
                        item["changes"].as_array().into_iter().flatten().filter_map(|c| text(&c["path"], 1024)).take(FILES_MAX).collect();
                    if self.files.len() >= FILES_MAX {
                        self.files.pop_first();
                    }
                    self.files.insert(id.to_string(), paths);
                }
                Vec::new()
            }
            (Some("serverRequest/resolved"), None) => match p.get("requestId").filter(|r| !r.is_null()) {
                Some(r) => vec![AppOut::Control(Control::Cancel { request_id: r.to_string() })],
                None => Vec::new(),
            },
            (None, Some(id)) if log.abort.is_none() => match id.as_u64() {
                Some(INIT_ID) if v.get("error").is_none() => {
                    let mut out = vec![AppOut::Line(line(json!({"jsonrpc": "2.0", "method": "initialized"})))];
                    out.extend(self.thread_req.take().map(AppOut::Line));
                    out
                }
                Some(THREAD_ID) if v.get("error").is_none() => {
                    let Some(thread) = v["result"]["thread"]["id"].as_str().map(str::to_string) else { return Vec::new() };
                    self.thread = Some(thread.clone());
                    let input = json!([{"type": "text", "text": self.prompt}]);
                    vec![AppOut::Line(request(TURN_ID, "turn/start", json!({"threadId": thread, "input": input})))]
                }
                Some(TURN_ID) if v.get("error").is_none() => {
                    if self.turn.is_none() {
                        self.turn = v["result"]["turn"]["id"].as_str().map(str::to_string);
                    }
                    Vec::new()
                }
                _ => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// 승인 요청 셋은 대기 카드로, 그 밖의 서버 요청은 곧바로 거절한다(영영 기다리지 않게).
    fn on_request(&mut self, method: &str, raw_id: &Value, p: &Value) -> Vec<AppOut> {
        let request_id = raw_id.to_string();
        let sub_agent = !self.is_main(p);
        let reason = text(&p["reason"], 512);
        let ask = |tool: String, input: Value, display: Option<String>, mcp_server: Option<String>, reason: Option<String>, kind: ReplyKind| {
            vec![AppOut::Control(Control::Ask(Box::new(AskIn {
                request_id: request_id.clone(),
                tool,
                input,
                display,
                description: None,
                reason,
                mcp_server,
                sub_agent,
                codex: Some(Reply { raw_id: raw_id.clone(), kind }),
                agy: None,
            })))]
        };
        if request_id.len() > 128 || request_id.chars().any(char::is_control) {
            return vec![AppOut::Line(error_reply(raw_id, method))];
        }
        match method {
            "item/commandExecution/requestApproval" => {
                let full = command_text(p);
                let session = !crate::codex_launch::is_patch_command(&full);
                ask(COMMAND_TOOL.into(), json!({"command": full}), None, None, reason, ReplyKind::Command { session })
            }
            "item/fileChange/requestApproval" => {
                let paths = p["itemId"].as_str().and_then(|i| self.files.get(i)).cloned().unwrap_or_default();
                let input = json!({"paths": paths, "grantRoot": text(&p["grantRoot"], 1024)});
                ask(FILE_TOOL.into(), input, None, None, reason, ReplyKind::File)
            }
            "mcpServer/elicitation/request" if p["_meta"]["codex_approval_kind"] == "mcp_tool_call" => {
                let (server, tool) = (p["serverName"].as_str().unwrap_or(""), p["_meta"]["tool_name"].as_str().unwrap_or(""));
                if !mcp_ident_ok(server) || !mcp_ident_ok(tool) {
                    return vec![AppOut::Line(reply_line(&Reply { raw_id: raw_id.clone(), kind: ReplyKind::Mcp { session: false } }, AskReply::Deny("")))];
                }
                let session = match &p["_meta"]["persist"] {
                    Value::String(s) => s == "session",
                    Value::Array(a) => a.iter().any(|x| x == "session"),
                    _ => false,
                };
                let name = format!("mcp__{server}__{tool}");
                ask(name, json!({}), Some(format!("{server} · {tool}")), Some(server.into()), None, ReplyKind::Mcp { session })
            }
            // 폼 · URL 입력을 묻는 elicitation — 작업자 자리에는 답할 사람이 없다
            "mcpServer/elicitation/request" => {
                vec![AppOut::Line(line(json!({"jsonrpc": "2.0", "id": raw_id, "result": {"action": "decline", "content": null}})))]
            }
            _ => vec![AppOut::Line(error_reply(raw_id, method))],
        }
    }
}
