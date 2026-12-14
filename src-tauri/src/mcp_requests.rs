//! 에이전트가 낸 **외부 MCP 서버 등록 요청** — MCP 도구 `request_mcp_server` 가 넣고, 사람이 그 요청을 낸 타일의 카드에서 [등록] · [거절]한다
//! (2026-12-14 사용자 결정 — docs/invariants.md 전문 3 · 4).
//!
//! - **등록은 사람만** — MCP 에는 받아들이는 길이 없다. 카드의 [등록]이 Tauri `mcp_request_take` 로 요청을 꺼내고, 프런트가 사람이 넣은 비밀
//!   값을 볼트에 넣은 뒤 설정 저장(`save_settings`)으로 목록에 더한다 — 설정 화면에서 손으로 더한 것과 같은 길이다.
//! - **비밀 값은 받지 않는다** — 환경변수 · 머리글은 이름만 받고 참조(`secret_ref`)는 빈 채로 둔다. 값은 카드에서 사람이 넣는다(전문 3).
//! - **출처는 인증한 호출자에서만**(`mcp::plan::plan_origin` 과 같은 규칙) — 인자로 받으면 AI 가 남의 타일에 카드를 띄운다. 타일이 아닌
//!   호출자(전역 토큰 · 사이드 채팅 · 오케스트레이션 역할)는 요청할 수 없다.
//! - 요청은 세션 서버 메모리에만 있다(다시 뜨면 사라진다) · [`TTL_MS`] 뒤 만료 · 최대 [`MAX_PENDING`]개.

use std::sync::{LazyLock, Mutex};

use serde::Serialize;
use serde_json::{json, Value};

use crate::agent_mcp::{McpEnv, McpOAuth, McpServer};
use crate::operations::PlanOrigin;
use crate::server::ipc::Grade;

pub(crate) const TOOL: &str = "request_mcp_server";
/// `{ requestId, state: "pending" | "taken" | "expired" }` — 창은 "바뀌었다" 신호로만 쓰고 목록을 다시 읽는다.
pub(crate) const EVT_STATE: &str = "mcp-request-state";

const TTL_MS: u64 = 30 * 60 * 1000;
const MAX_PENDING: usize = 16;
const SUMMARY_MAX: usize = 300;
/// 검증용 자리표 — 빈 참조는 `validate` 가 거절하므로 검증할 때만 채우고 저장 전에 비운다.
const PENDING_REF: &str = "pending";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpRequest {
    pub request_id: String,
    /// 설정 `[[ai.mcp_servers]]` 와 같은 모양 — `env` · `headers` 의 `secret_ref` 는 비어 있다.
    pub server: McpServer,
    /// AI 가 쓴 설명 — 카드는 `AI` 표지와 함께만 그린다.
    pub summary: String,
    pub requested_by: Option<String>,
    pub origin: PlanOrigin,
    pub created_ms: u64,
    pub expires_ms: u64,
}

static REQUESTS: LazyLock<Mutex<Vec<McpRequest>>> = LazyLock::new(|| Mutex::new(Vec::new()));

fn now_ms() -> u64 {
    crate::operations::now_ms()
}

fn emit(request_id: &str, state: &str) {
    crate::server::hub::emit(EVT_STATE, json!({ "requestId": request_id, "state": state }));
}

/// 만료를 걷고 걷은 id 를 돌려준다(알림은 잠금 밖에서).
fn expire(list: &mut Vec<McpRequest>, now: u64) -> Vec<String> {
    let mut gone = Vec::new();
    list.retain(|r| {
        let keep = r.expires_ms > now;
        if !keep {
            gone.push(r.request_id.clone());
        }
        keep
    });
    gone
}

fn str_list(args: &Value, key: &str, max: usize) -> Result<Vec<String>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(items)) if items.len() <= max => items
            .iter()
            .map(|v| v.as_str().map(str::to_owned).ok_or_else(|| format!("`{key}` must be an array of strings")))
            .collect(),
        Some(_) => Err(format!("`{key}` must be an array of at most {max} strings")),
    }
}

/// 이름만 받는다 — 값처럼 보이는 `NAME=value` 는 거절한다(값이 MCP 를 지나면 안 된다).
fn names(args: &Value, key: &str, max: usize) -> Result<Vec<McpEnv>, String> {
    let list = str_list(args, key, max)?;
    if list.iter().any(|n| n.contains('=') || n.contains(':')) {
        return Err(format!(
            "`{key}` takes names only — never send secret values through MCP. The person types the values into the card in Aynx"
        ));
    }
    Ok(list.into_iter().map(|name| McpEnv { name, secret_ref: String::new() }).collect())
}

/// 외부 MCP 를 싣는 에이전트 id(터미널 모양 또는 채팅 모양).
fn agent_ids() -> Vec<&'static str> {
    crate::agent_args::TARGETS.iter().filter(|t| t.mcp || t.chat_mcp).map(|t| t.id).collect()
}

/// MCP 인자 → 등록할 서버(켬 · 전역 · 사이드 채팅 안 고름). 검증은 설정 화면과 같은 `agent_mcp::validate`.
fn parse(args: Option<&Value>) -> Result<(McpServer, String), String> {
    let args = args.filter(|a| a.is_object()).ok_or("Arguments are required")?;
    let text = |k: &str| args.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    let name = text("name").ok_or("`name` is required")?;
    let transport = text("transport").ok_or("`transport` is required (stdio or http)")?;
    let summary = text("summary").ok_or("`summary` is required — plain text for the person: what the server is and why it is needed")?;
    if summary.chars().count() > SUMMARY_MAX {
        return Err(format!("`summary` must be at most {SUMMARY_MAX} characters"));
    }
    let agents = match args.get("agents") {
        None | Some(Value::Null) => None,
        Some(_) => {
            let list = str_list(args, "agents", 8)?;
            let known = agent_ids();
            if list.is_empty() || list.iter().any(|a| !known.contains(&a.as_str())) {
                return Err(format!("`agents` must be a non-empty subset of {known:?} — or leave it out for every agent"));
            }
            Some(list)
        }
    };
    let oauth = match (text("oauthClientId"), args.get("oauthCallbackPort")) {
        (None, None | Some(Value::Null)) => None,
        (None, Some(_)) => return Err("`oauthCallbackPort` needs `oauthClientId`".into()),
        (Some(client_id), port) => {
            let callback_port = match port {
                None | Some(Value::Null) => None,
                Some(v) => Some(
                    v.as_u64()
                        .and_then(|n| u16::try_from(n).ok())
                        .ok_or("`oauthCallbackPort` must be an integer port number")?,
                ),
            };
            Some(McpOAuth { client_id, callback_port })
        }
    };
    let mut server = McpServer {
        name,
        enabled: true,
        agents,
        project_id: None,
        env: names(args, "env", 128)?,
        headers: names(args, "headers", 32)?,
        transport,
        command: text("command"),
        args: str_list(args, "args", 256)?,
        url: text("url"),
        side_chat: false,
        oauth,
        legacy_no_ask: None,
    };
    let mut probe = server.clone();
    for e in probe.env.iter_mut().chain(probe.headers.iter_mut()) {
        e.secret_ref = PENDING_REF.into();
    }
    if let Some(why) = crate::agent_mcp::validate(&probe) {
        return Err(format!("invalid-server: {why}"));
    }
    for e in server.env.iter_mut().chain(server.headers.iter_mut()) {
        e.secret_ref.clear();
    }
    Ok((server, summary))
}

/// MCP 도구 몸 — 요청을 **넣을 뿐**이다. `origin` 이 없으면(타일이 아닌 호출자) 거절한다.
pub(crate) fn request(
    origin: Option<PlanOrigin>,
    requested_by: Option<String>,
    args: Option<&Value>,
    existing: &[McpServer],
) -> Result<Value, String> {
    let origin = origin.ok_or(
        "not-a-tile: only an agent running in an Aynx AI tile can request an MCP server — the card opens in that tile",
    )?;
    let (server, summary) = parse(args)?;
    if existing.iter().any(|s| s.project_id.is_none() && s.name == server.name) {
        return Err(format!(
            "already-registered: Aynx already has an MCP server named `{}` — the person edits it in Aynx settings",
            server.name
        ));
    }
    let now = now_ms();
    let (expired, req) = {
        let mut list = REQUESTS.lock().map_err(|_| "internal: request store")?;
        let expired = expire(&mut list, now);
        // 같은 타일의 같은 이름은 새 요청이 갈아 끼운다(AI 가 고쳐 다시 낸 것).
        list.retain(|r| !(r.origin == origin && r.server.name == server.name));
        if list.len() >= MAX_PENDING {
            return Err("too-many-requests: wait until the person answers the open requests".into());
        }
        let req = McpRequest {
            request_id: crate::token::generate_token().ok_or("internal: no randomness")?[..16].to_owned(),
            server,
            summary,
            requested_by,
            origin,
            created_ms: now,
            expires_ms: now + TTL_MS,
        };
        list.push(req.clone());
        (expired, req)
    };
    for id in expired {
        emit(&id, "expired");
    }
    emit(&req.request_id, "pending");
    Ok(json!({
        "requestId": req.request_id,
        "status": "awaitingPerson",
        "expiresAt": req.expires_ms,
        "note": "A card opened in your Aynx tile. Nothing is registered until the person presses Register there \
                 (they type any secret values into the card). Tell the person, then end your turn. \
                 Once registered, the server loads only in tiles opened after that — not in this tile, even if you restart the CLI here.",
    }))
}

pub(crate) fn list_in() -> Vec<McpRequest> {
    let (expired, list) = {
        let Ok(mut list) = REQUESTS.lock() else { return Vec::new() };
        (expire(&mut list, now_ms()), list.clone())
    };
    for id in expired {
        emit(&id, "expired");
    }
    list
}

/// 꺼내면 사라진다 — [등록] · [거절] 모두 이것 하나(두 창이 같은 요청을 두 번 등록하지 않게).
pub(crate) fn take_in(request_id: &str) -> Option<McpRequest> {
    let taken = {
        let mut list = REQUESTS.lock().ok()?;
        let at = list.iter().position(|r| r.request_id == request_id)?;
        let req = list.remove(at);
        (req.expires_ms > now_ms()).then_some(req)
    };
    emit(request_id, if taken.is_some() { "taken" } else { "expired" });
    taken
}

pub(crate) fn tool_schema() -> Value {
    json!({
        "name": TOOL,
        "description": "Asks the person to **register an external MCP server in Aynx** (instead of `claude mcp add` / `codex mcp add` — Aynx loads its own list into every agent it starts). \
    This only opens a card in your Aynx tile — **nothing is registered until the person presses Register there**, and you cannot approve it. \
    Never put secret values in the arguments: list the environment variable names (stdio) or HTTP header names (http) the server needs, and the person types the values into the card (they go to the Aynx vault). \
    Servers that sign in with OAuth need no header; if one needs a pre-registered OAuth app, pass its public client id (oauthClientId, and oauthCallbackPort if the app fixes one) — never a client secret. After registering, the person signs in from a terminal-form AI tile (Claude: /mcp, Codex: codex mcp login <name>). \
    Once registered the server loads for agents Aynx starts on this PC afterwards (not on SSH hosts, not this running session).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "name": { "type": "string", "description": "1–48 lowercase letters, digits, _ or -" },
                "transport": { "type": "string", "enum": ["stdio", "http"] },
                "command": { "type": "string", "description": "stdio only — the executable (e.g. npx, uvx)" },
                "args": { "type": "array", "items": { "type": "string" }, "description": "stdio only" },
                "url": { "type": "string", "description": "http only — http:// or https://" },
                "env": { "type": "array", "items": { "type": "string" }, "description": "stdio only — environment variable NAMES whose values the person fills in" },
                "headers": { "type": "array", "items": { "type": "string" }, "description": "http only — header NAMES (e.g. Authorization) whose values the person fills in" },
                "oauthClientId": { "type": "string", "description": "http only — public OAuth client id, only for servers that need a pre-registered OAuth app (loads into Claude only). Never a client secret" },
                "oauthCallbackPort": { "type": "integer", "minimum": 1024, "maximum": 65535, "description": "http only — the OAuth redirect port that app is registered with" },
                "agents": { "type": "array", "items": { "type": "string", "enum": agent_ids() }, "description": "Which agents load it — leave out for all" },
                "summary": { "type": "string", "description": "Plain text for the person, at most 300 characters: what this server is and why you need it" }
            },
            "required": ["name", "transport", "summary"],
            "additionalProperties": false
        }
    })
}

// ---------------------------------------------------------------------------
// GUI — Tauri 명령(몸은 세션 서버 op `mcp_requests_list` · `mcp_request_take`).
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn mcp_requests_list() -> Result<Value, String> {
    crate::server::ai_proxy::call(Grade::Read, "mcp_requests_list", json!({})).await
}

/// 사람이 누른 [등록] · [거절] — 꺼낸 요청(없거나 만료면 `null`)을 돌려준다. 등록(볼트 · 설정 저장)은 프런트가 이어서 한다.
#[tauri::command]
pub async fn mcp_request_take(request_id: String) -> Result<Value, String> {
    crate::server::ai_proxy::call(Grade::Write, "mcp_request_take", json!({ "requestId": request_id })).await
}

#[cfg(test)]
mod tests;
