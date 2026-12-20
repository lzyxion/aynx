//! 채팅 타일 실행 재료 — 파일은 쓰지만 아무것도 띄우지 않는다(띄우기는 공용 코어 `chat_proc::start` 하나).
//!
//! - **제한 인자가 없다** — 사용자 설정 · 지침 · 도구 · 훅 · 사용자 MCP 를 그대로 쓴다(인자는 어댑터의 `tile_argv` 고정 배열 하나).
//!   권한 모드 · Codex 협업 모드는 사람이 그 타일에서 고른 값(`State.perm_mode` · `State.collab_mode` — 서버가 고를 수 있는 값만 넣는다)일 때만 어댑터가 싣는다.
//!   권한 모드는 새 타일이 물려받은 사람의 마지막 값(`last.rs` — 계획 · 협업 모드는 기억하지 않는다)도 그 자리에 든다.
//!   사용자 추가 인자(`[ai.args]`)는 싣지 않고, 사용자 CLI 설정 파일은 쓰지 않는다.
//!   자동 압축 기준은 `State.compact_applied`(띄울 때 사람의 CLI 별 값에서 정한 것) 하나 — Claude `--settings` 글자 JSON · Codex `-c` 토큰 수(원격도 같다).
//!   첨부 자리 `--add-dir` 하나는 싣는다 — 사람이 첨부한 파일의 읽기에 카드가 뜨지 않게(Claude 만 · 2.1.332 실측).
//! - agy 는 첨부 자리 인자 없이 뜬다 — 실행 파일은 [`crate::agy_cli::find`](PATH 밖 설치 자리도 본다).
//! - 토큰 값은 Claude 임시 자리의 `--mcp-config` 본문 · Codex 프로세스 환경 · agy 어댑터의 세션 열기 줄에만. 임시 자리는 `<데이터 루트>/chat-tile/.run/<id>-<세대>/`.
//!   원격 채팅 타일([`prepare_remote`])은 Claude `mcp.json` 글자 · Codex `env` 글자에만 싣는다(원격 실행 폴더의 0600 파일 — 실행 인자에는 경로 · 주소만).
//! - 외부 MCP 는 AI 타일과 같은 고르기를 이 프로세스가 저장된 설정에서 직접 읽는다 — op 몸 · 프런트 인자에 목록이 없다. 대상 판정은 채팅 타일 능력
//!   (`chat_mcp_agent` — agy 포함)이고, 세 CLI 모두 같은 준비 모양(`external_mcp`)을 받는다.
//! - Claude 는 파일 체크포인트 환경 하나([`CLAUDE_CHECKPOINT_ENV`])를 싣는다 — 사본은 CLI 자신의 `~/.claude/file-history`(앱은 쓰지 않는다).
//!   Codex · 사이드 채팅 · 프로듀서 · 헤드리스 턴에는 싣지 않는다.
//! - Claude 는 요금제 한도 mod 도 터미널 타일과 같은 값으로 싣는다(`claude_usage::tile_env` — `-p` 에서도 `session.measure` 가 돈다 · 2.1.332 실측).
//!   `headless_env` 가 물려받은 값을 지운 뒤에 더하는 값이라 남는다.

use std::path::PathBuf;

use super::super::chat_proc::{Launch, ProcId, Spot};
use super::super::hub;
use super::super::ipc::WireError;
#[cfg(test)]
use super::lock;
use super::{cli_name, fail, State};
use crate::orchestration::turn;
use crate::side_chat::event::Mode;
use crate::side_chat::{agy, claude, codex, Adapter, Cli, Ev};

pub(crate) const CLAUDE_CHECKPOINT_ENV: &str = "CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING";

pub(super) fn chat_tile_root() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(f) = lock(&super::FAKE).as_ref() {
        return Some(f.root.clone());
    }
    Some(crate::instance::data_root()?.join("chat-tile"))
}

fn mcp_port() -> Option<u16> {
    #[cfg(test)]
    if let Some(f) = lock(&super::FAKE).as_ref() {
        return f.mcp_port;
    }
    hub::signal_port()
}

/// AI 타일과 같은 설정 판정(`[ai] mcp_sessions_*`).
fn sessions_on(agent: &str) -> bool {
    #[cfg(test)]
    if lock(&super::FAKE).is_some() {
        return lock(&TEST_PREFS).as_ref().is_none_or(|p| crate::agent_mcp::chat_tile_pref_on(agent, p));
    }
    crate::agent_mcp::chat_tile_sessions_on(agent)
}

/// 가짜 CLI 시험에서 설정 파일 대신 읽는 `[ai]` — `None` = 켬.
#[cfg(test)]
pub(super) static TEST_PREFS: std::sync::Mutex<Option<crate::settings::AiPrefs>> = std::sync::Mutex::new(None);

/// `Debug` 를 파생하지 않는다(토큰).
struct ChatMcp {
    name: &'static str,
    url: String,
    token: String,
}

/// `None` 이면 그 프로세스는 Aynx MCP 없이 뜬다.
fn chat_mcp(id: &str, cli: Cli, proc: ProcId) -> Option<ChatMcp> {
    let mcp = chat_mcp_on(id, cli, proc, mcp_port()?)?;
    crate::chat_token::mark_local_tile(id, proc);
    Some(mcp)
}

/// `port` = 그 CLI 가 닿는 세션 서버 포트(원격이면 `-R` 의 원격 포트).
fn chat_mcp_on(id: &str, cli: Cli, proc: ProcId, port: u16) -> Option<ChatMcp> {
    if !sessions_on(cli_name(cli)) {
        return None;
    }
    let token = crate::chat_token::issue_tile(id, proc)?;
    Some(ChatMcp {
        name: crate::instance::mcp_name(crate::instance::DEV),
        url: format!("{}/mcp", crate::tile_env::base_url(port)),
        token,
    })
}

pub(super) fn picked_servers(agent: &str, cwd: &str) -> Vec<crate::agent_mcp::McpServer> {
    #[cfg(test)]
    if let Some(f) = lock(&super::FAKE).as_ref() {
        return crate::agent_mcp::chat_tile_selected(&f.servers, agent, None);
    }
    crate::agent_mcp::chat_tile_servers(agent, Some(cwd))
}

/// 비밀 값이 있는 서버는 브로커가 티켓을 박은 모양으로 바꾼다 — 값은 볼트에서 그 자식 · 프록시로만 간다. 볼트가 잠겼으면 그 서버만 뺀다.
/// AI 타일처럼 사용자 Codex 설정과 같은 이름도 덮어 싣는다.
pub(super) fn external_mcp(cli: Cli, cwd: &str, notices: &mut Vec<Ev>) -> Vec<crate::agent_mcp::McpServer> {
    let picked = picked_servers(cli_name(cli), cwd);
    if picked.is_empty() {
        return Vec::new();
    }
    let (out, locked, failed) = prepare_external(picked, cwd);
    for (code, names) in [("mcp-locked", locked), ("mcp-failed", failed)] {
        if !names.is_empty() {
            notices.push(Ev::Notice { code, detail: Some(names.join(", ")) });
        }
    }
    out
}

/// 고른 서버를 띄울 모양으로 — 채팅 타일과 오케스트레이션 작업자 턴(`server::workers`)이 함께 쓴다. `(띄울 것, 볼트 잠김 이름, 실패 이름)`.
pub(crate) fn prepare_external(picked: Vec<crate::agent_mcp::McpServer>, cwd: &str) -> (Vec<crate::agent_mcp::McpServer>, Vec<String>, Vec<String>) {
    let vault_open = hub::vault().is_some_and(|v| v.is_unlocked());
    let broker = hub::broker();
    let (mut out, mut locked, mut failed) = (Vec::new(), Vec::new(), Vec::new());
    for s in picked {
        let secret = !s.env.is_empty() || !s.headers.is_empty();
        if secret && !vault_open {
            locked.push(s.name);
            continue;
        }
        let prepared = if !secret { Some(s.clone()) } else { broker.as_ref().and_then(|b| b.prepare(&s, Some(cwd)).ok()) };
        match prepared.filter(crate::agent_mcp::launch_ok) {
            Some(p) => out.push(p),
            None => failed.push(s.name),
        }
    }
    (out, locked, failed)
}

fn attach_root() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(f) = lock(&super::FAKE).as_ref() {
        return Some(f.root.join("attachments"));
    }
    crate::agent_attachments::attachments_root().ok()
}

/// 폴더를 지금 만든다(없으면 `--add-dir` 가 실패한다). 못 만들면 `None` — 허용 없이 띄운다(그 읽기는 권한 카드).
/// 경로는 `files_checked` 가 CLI 에 주는 첨부 경로와 같은 모양(실제 경로 · `\\?\` 없음)이어야 그 안으로 본다.
pub(super) fn attach_dir(root: &std::path::Path) -> Option<String> {
    std::fs::create_dir_all(root).ok()?;
    Some(super::super::side_chat::plain_path(&std::fs::canonicalize(root).ok()?))
}

/// 파일을 쓰지만 아무것도 띄우지 않는다. 인자 검사(`tile_argv`)가 어댑터를 짓기 **전**이다 — 어댑터의 규칙(`agy` fork 거절 · 잘못된 대화 id)을 여기서 먼저 잡는다.
pub(super) fn prepare(id: &str, st: &State, proc: ProcId) -> Result<Launch, WireError> {
    let root = chat_tile_root().ok_or_else(|| fail("no-data-root", "the app data folder is unknown"))?;
    let cwd = PathBuf::from(&st.cwd);
    if !cwd.is_dir() {
        return Err(fail("bad-cwd", "the tile folder is missing"));
    }
    let dir = root.join(".run").join(format!("{id}-{proc}"));
    std::fs::create_dir_all(&dir).map_err(|e| fail("temp-dir", e.to_string()))?;
    let mut spot = Spot::new(dir);
    let name = cli_name(st.cli);
    let found = match st.cli {
        Cli::Agy => crate::agy_cli::find(),
        Cli::Claude | Cli::Codex => crate::orchestration::spawn::find_exe(name, std::env::var_os("PATH").as_deref()),
    };
    let exe = found
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or_else(|| fail("cli-not-found", format!("{name} was not found on PATH (an .exe is required)")));
    #[cfg(test)]
    let exe = match lock(&super::FAKE).as_ref() {
        Some(f) => Ok(f.exe.clone()),
        None => exe,
    };
    let exe = exe?;
    let bad = |w: &'static str| fail(w, "the chat tile settings were refused");
    let mut add: Vec<(String, String)> = Vec::new();
    let mut notices = Vec::new();
    let mode = match (st.conversation.as_deref(), st.fork_from.as_deref()) {
        (Some(c), _) => Mode::Resume { conv: c },
        (None, Some(from)) => Mode::Fork { from },
        (None, None) => Mode::Fresh,
    };
    // [여기서 분기] — Claude 의 자를 자리는 띄울 때마다 기록에서 다시 고른다(열기 뒤 원본에 턴이 늘어도 같은 자리)
    let fork_at = st.fork_at.as_deref().filter(|_| matches!(mode, Mode::Fork { .. }));
    let claude_at = match (st.cli, mode, fork_at) {
        (Cli::Claude, Mode::Fork { from }, Some(at)) => super::claude_fork_cut(from, at)?,
        _ => None,
    };
    // 이어 가는 대화는 마지막 모델로 뜬다 — 고르지 않았으면 그 대화의 처음 값을 이름으로 싣는다(새 대화에는 싣지 않는다)
    let first = st.first.as_ref().filter(|_| st.conversation.is_some());
    let first_model = first.map(|f| f.0.as_str());
    let first_effort = first.and_then(|f| f.1.as_deref());
    // 토큰 값은 이 프로세스의 실행 재료에만 싣는다. 실패한 띄우기는 부르는 쪽(`spawn`)이 거둔다
    let mcp = chat_mcp(id, st.cli, proc);
    let ext = external_mcp(st.cli, &st.cwd, &mut notices);
    let names: Vec<String> = ext.iter().map(|s| s.name.clone()).collect();
    if !names.is_empty() || !st.mcp.is_empty() {
        notices.insert(0, Ev::McpServers { names });
    }
    let (argv, adapter): (Vec<String>, Box<dyn Adapter>) = match st.cli {
        Cli::Claude => {
            let body = match &mcp {
                Some(m) => serde_json::json!({"mcpServers": {
                    (m.name): crate::agent_mcp::tile_claude_entry(&m.url, &m.token)
                }}).to_string(),
                None => claude::MCP_CONFIG_EMPTY.to_string(),
            };
            let mcp_file = spot.write("mcp.json", &claude::mcp_config_with(&body, &ext)).map_err(|e| fail("temp-file", e))?;
            let fresh = match mode {
                Mode::Fresh | Mode::Fork { .. } => crate::orchestration::spawn::new_uuid().ok_or_else(|| fail("uuid", "no randomness"))?,
                Mode::Resume { .. } => String::new(),
            };
            let add_dir = attach_root().and_then(|r| attach_dir(&r));
            let o = claude::TileOpts {
                exe: &exe,
                mode,
                session_id: &fresh,
                resume_at: claude_at.as_deref(),
                model: &st.model,
                first_model,
                effort: st.effort.as_deref(),
                mcp_config_file: &mcp_file,
                perm_mode: st.perm_mode.as_deref(),
                cwd: &st.cwd,
                checkpoints: true,
                add_dir: add_dir.as_deref(),
                compact_at: st.compact_applied.and_then(|p| u8::try_from(p).ok()),
            };
            add.push((CLAUDE_CHECKPOINT_ENV.into(), "1".into()));
            // 시험은 앱 폴더에 mod 파일을 쓰지 않는다
            #[cfg(not(test))]
            add.extend(crate::claude_usage::tile_env("chat"));
            let a = claude::tile_argv(&o).map_err(bad)?;
            (a, Box::new(claude::Claude::tile(&o)))
        }
        Cli::Codex => {
            let cwd_s = st.cwd.clone();
            let o = codex::TileOpts {
                exe: &exe,
                mode,
                cwd: &cwd_s,
                model: &st.model,
                first_model,
                first_effort,
                effort: st.effort.as_deref(),
                client_version: env!("CARGO_PKG_VERSION"),
                mcp: mcp.as_ref().map(|m| codex::Mcp { name: m.name, url: &m.url, token_env: crate::tile_env::MCP_TOKEN_ENV, tools: &[] }),
                external: &ext,
                perm_mode: st.perm_mode.as_deref(),
                fork_through: fork_at,
                auto_compact_tokens: st.compact_applied,
            };
            if let Some(m) = &mcp {
                add.push((crate::tile_env::MCP_TOKEN_ENV.to_string(), m.token.clone()));
            }
            let mut a = codex::tile_argv(&o).map_err(bad)?;
            if let Some(m) = &mcp {
                a.extend(["-c".into(), crate::agent_mcp::tile_codex_timeout(m.name)]);
            }
            let launch = crate::codex_launch::codex_launch_env();
            crate::codex_launch::apply_tile_path(&mut add, launch.as_ref());
            a.extend(crate::codex_launch::codex_extra_args(launch.as_ref()));
            // 속도 등급 · 협업 모드는 턴 몸에만 — 실행 인자 · 사용자 config 에는 싣지 않는다
            (a, Box::new(codex::Codex::tile(&o).with_tier(st.tier.as_deref()).with_collab_mode(st.collab_mode.as_deref())))
        }
        Cli::Agy => {
            let o = agy::TileOpts {
                exe: &exe,
                mode,
                cwd: &st.cwd,
                model: &st.model,
                first_model,
                first_effort,
                effort: st.effort.as_deref(),
                perm_mode: st.perm_mode.as_deref(),
                client_version: env!("CARGO_PKG_VERSION"),
                // agy 는 세션 열기 줄(ACP `mcpServers`)로 받는다 — 토큰 · 티켓은 agy 의 대화 DB 에도 남는다(docs/invariants.md 전문 3 · 9)
                mcp: mcp.as_ref().map(|m| agy::AynxMcp { name: m.name, url: &m.url, token: &m.token }),
                external: &ext,
            };
            let a = agy::tile_argv(&o).map_err(bad)?;
            (a, Box::new(agy::Agy::tile(&o)))
        }
    };
    #[cfg(test)]
    let argv = match lock(&super::FAKE).as_ref() {
        Some(f) => {
            add.extend(f.env.iter().cloned());
            super::note_argv_for_test(&argv);
            std::iter::once(f.exe.clone()).chain(f.args.iter().cloned()).collect()
        }
        None => argv,
    };
    let env = turn::headless_env(std::env::vars(), &add);
    Ok(Launch { name, exe, argv, cwd, env, adapter, spot, notices })
}

/// 원격 채팅 타일의 실행 재료 — 파일을 쓰지 않고 이 PC 의 환경을 싣지 않는다. 인자는 로컬과 같은 어댑터 배열(`tile_argv`)이고 실행 파일은 이름뿐이다
/// (원격 PATH · 로그인 셸에서 중계가 찾는다). 외부 MCP 는 싣지 않는다 — 고른 것이 있으면 알림 하나. 사용자 추가 인자 · 호스트 인자도 싣지 않는다.
/// Aynx MCP 는 로컬 채팅 타일과 같은 판정 · 같은 범위(그 세대의 채팅 타일 토큰 — 전문 11)이고, 토큰 값은 `env`(Codex) · `mcp_json`(Claude) 글자에만 있다.
/// **`Debug` 를 파생하지 않는다**(토큰).
pub(super) struct RemotePrep {
    pub cli: &'static str,
    pub args: Vec<String>,
    /// 원격 `env` 파일 글자 — 중계가 읽자마자 지운다.
    pub env: String,
    /// Claude `--mcp-config` 파일 글자 — 원격 실행 폴더에 0600 으로 쓰고 `Ready` 뒤 지운다.
    pub mcp_json: Option<String>,
    pub adapter: Box<dyn Adapter>,
    pub notices: Vec<Ev>,
    /// 장부에 적는 대화 — 이어 가는 대화 · Claude 가 새로 정한 세션 id. Codex 새 대화는 아직 모른다.
    pub conv: Option<String>,
    /// Aynx MCP 를 실었다(장부에는 이 참거짓만).
    pub aynx: bool,
}

/// 지금 길의 `-R` 원격 포트와 Claude `mcp.json` 의 원격 절대 경로.
pub(super) struct RemoteMcp {
    pub port: u16,
    pub config: String,
}

/// 원격 포워드가 없는 길이면 `mcp` = `None` — Aynx MCP 없이 띄우고 알림 하나.
pub(super) fn prepare_remote(id: &str, st: &State, proc: ProcId, add_dir: Option<&str>, mcp: Option<RemoteMcp>) -> Result<RemotePrep, WireError> {
    let name = cli_name(st.cli);
    let bad = |w: &'static str| fail(w, "the chat tile settings were refused");
    let mut notices = Vec::new();
    if !st.mcp.is_empty() {
        notices.push(Ev::McpServers { names: Vec::new() });
    }
    if !picked_servers(name, &st.cwd).is_empty() {
        notices.push(Ev::Notice { code: "mcp-remote-skip", detail: None });
    }
    if mcp.is_none() && sessions_on(name) {
        notices.push(Ev::Notice { code: "mcp-remote-forward", detail: None });
    }
    let config = mcp.as_ref().map(|m| m.config.clone()).unwrap_or_default();
    let aynx = mcp.and_then(|m| chat_mcp_on(id, st.cli, proc, m.port));
    let mode = match (st.conversation.as_deref(), st.fork_from.as_deref()) {
        (Some(c), _) => Mode::Resume { conv: c },
        (None, Some(from)) => Mode::Fork { from },
        (None, None) => Mode::Fresh,
    };
    let first = st.first.as_ref().filter(|_| st.conversation.is_some());
    let first_model = first.map(|f| f.0.as_str());
    let first_effort = first.and_then(|f| f.1.as_deref());
    let mut vars: Vec<(&str, &str)> = Vec::new();
    let mut mcp_json = None;
    let (argv, adapter, conv): (Vec<String>, Box<dyn Adapter>, Option<String>) = match st.cli {
        Cli::Claude => {
            let fresh = match mode {
                Mode::Fresh | Mode::Fork { .. } => crate::orchestration::spawn::new_uuid().ok_or_else(|| fail("uuid", "no randomness"))?,
                Mode::Resume { .. } => String::new(),
            };
            let o = claude::TileOpts {
                exe: name,
                mode,
                session_id: &fresh,
                resume_at: None,
                model: &st.model,
                first_model,
                effort: st.effort.as_deref(),
                // Aynx MCP 가 없으면 파일 대신 빈 목록 글자 — 인자에는 경로만 간다
                mcp_config_file: if aynx.is_some() { config.as_str() } else { claude::MCP_CONFIG_EMPTY },
                perm_mode: st.perm_mode.as_deref(),
                cwd: &st.cwd,
                checkpoints: true,
                add_dir,
                compact_at: st.compact_applied.and_then(|p| u8::try_from(p).ok()),
            };
            mcp_json = aynx.as_ref().map(|m| claude::mcp_config(m.name, &m.url, &m.token));
            vars.push((CLAUDE_CHECKPOINT_ENV, "1"));
            let a = claude::tile_argv(&o).map_err(bad)?;
            let conv = st.conversation.clone().or(Some(fresh.clone()));
            (a, Box::new(claude::Claude::tile(&o)), conv)
        }
        Cli::Codex => {
            let o = codex::TileOpts {
                exe: name,
                mode,
                cwd: &st.cwd,
                model: &st.model,
                first_model,
                first_effort,
                effort: st.effort.as_deref(),
                client_version: env!("CARGO_PKG_VERSION"),
                mcp: aynx.as_ref().map(|m| codex::Mcp { name: m.name, url: &m.url, token_env: crate::tile_env::MCP_TOKEN_ENV, tools: &[] }),
                external: &[],
                perm_mode: st.perm_mode.as_deref(),
                fork_through: None,
                auto_compact_tokens: st.compact_applied,
            };
            if let Some(m) = &aynx {
                vars.push((crate::tile_env::MCP_TOKEN_ENV, &m.token));
            }
            let a = codex::tile_argv(&o).map_err(bad)?;
            (a, Box::new(codex::Codex::tile(&o).with_tier(st.tier.as_deref()).with_collab_mode(st.collab_mode.as_deref())), st.conversation.clone())
        }
        Cli::Agy => return Err(fail("bad-cli", "this CLI cannot run on a remote host")),
    };
    let env = crate::remote_chat::env_body(&vars).map_err(|_| bad("bad-env"))?;
    Ok(RemotePrep { cli: name, args: argv.into_iter().skip(1).collect(), env, mcp_json, adapter, notices, conv, aynx: aynx.is_some() })
}

/// 다시 붙기 어댑터 — 남은 원격 실행에 붙는다. 인자 · 토큰 · 파일을 짓지 않는다(그 실행의 Aynx MCP 는 꺼진 채 — 다음 쉬는 보내기가 새 세대로).
/// `conv` = 그 실행이 쥔 대화(Claude 는 준비 사건의 대화 id 가 이것이다) · `answered` = 앞 주인이 답한 요청 id 와 답(장부).
pub(super) fn rejoin_adapter(
    st: &State,
    conv: Option<&str>,
    answered: std::collections::HashMap<String, crate::side_chat::Decision>,
) -> Result<Box<dyn Adapter>, WireError> {
    let name = cli_name(st.cli);
    let mode = match conv {
        Some(c) => Mode::Resume { conv: c },
        None => Mode::Fresh,
    };
    let inner: Box<dyn Adapter> = match st.cli {
        Cli::Claude => {
            let o = claude::TileOpts {
                exe: name,
                mode,
                session_id: conv.unwrap_or(""),
                resume_at: None,
                model: &st.model,
                first_model: None,
                effort: st.effort.as_deref(),
                mcp_config_file: claude::MCP_CONFIG_EMPTY,
                perm_mode: st.perm_mode.as_deref(),
                cwd: &st.cwd,
                checkpoints: true,
                add_dir: None,
                compact_at: None,
            };
            Box::new(claude::Claude::tile(&o))
        }
        Cli::Codex => {
            let o = codex::TileOpts {
                exe: name,
                mode,
                cwd: &st.cwd,
                model: &st.model,
                first_model: None,
                first_effort: None,
                effort: st.effort.as_deref(),
                client_version: env!("CARGO_PKG_VERSION"),
                mcp: None,
                external: &[],
                perm_mode: st.perm_mode.as_deref(),
                fork_through: None,
                auto_compact_tokens: None,
            };
            Box::new(codex::Codex::tile(&o).with_tier(st.tier.as_deref()).with_collab_mode(st.collab_mode.as_deref()))
        }
        Cli::Agy => return Err(fail("bad-cli", "this CLI cannot run on a remote host")),
    };
    Ok(Box::new(super::observe::Rejoin::new(inner, answered)))
}
