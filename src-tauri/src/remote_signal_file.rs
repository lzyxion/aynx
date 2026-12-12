//! 원격 신호 파일 — 원격 타일의 훅이 신호를 쏠 주소 · 토큰을 셸 환경 대신 서버의 작은 파일(`~/.config/aynx/signal/<스트림>.env`)로 건넨다.
//! 셸에는 비밀이 아닌 것만 간다 — 토큰 · 포트가 tmux 명령 문자열 · 화면 · 셸 이력에 남지 않고, 재접속 뒤 tmux 안의 옛 셸 · CLI 도
//! 다음 훅부터 새 값을 탄다. 훅 스크립트는 이 파일에서 키만 읽는다(소스하지 않는다). 호스트 옵션 `agent` 가 켜졌으면 PATH 심이 읽는 키도 싣는다.
//!
//! - 폴더 0700 · 파일 0600. 신호 토큰은 그 타일의 상태 점 신호에만 통한다(MCP 는 못 연다).
//! - **Aynx 세션 도구(전문 11 — 원격 AI 터미널)** 를 받는 타일이면 같은 폴더에 Claude `--mcp-config` 파일(`<스트림>.mcp.json` · 0600 · 그 타일 토큰)을 쓰고,
//!   `.env` 에 심이 붙일 낱말(`AYNX_MCP_ARGS_<ID>` — 경로 · 토큰 변수 이름뿐)과 Codex 가 읽을 토큰 한 줄을 더한다. 둘 다 접속마다 갈아 쓰고 닫을 때 지운다.
//! - 원자 교체: 임시 파일에 다 쓴 뒤 rename. russh-sftp 는 `posix-rename` 을 열지 않아 대상을 지우고 다시 rename 한다 — 그 두 왕복
//!   사이에 훅이 돌면 그 신호 하나만 조용히 빠진다(반쪽 파일은 보이지 않는다).
//! - 세대: 첫 줄의 표식과 생성 시각. 쓸어 내기는 표식이 있고 [`STALE_AFTER_SECS`] 넘게 묵었고 살아 있는 토큰이 없는 스트림의 것만 지운다.
//! - 지우기는 그 스트림의 토큰을 주인으로서 거뒀고 그 주인이 파일을 썼을 때만 — 재연결이 쓴 새 파일을 옛 세션의 닫기가 지우지 않게.
//! - 폴백: 셸 통합을 끈 호스트 · SFTP 를 못 여는 서버 · 쓰기 실패면 파일 없이 export 한다. 이미 깔린 훅 스크립트가 옛 판이면 같은 SFTP 로
//!   맞추고, 못 하면 폴백한다.

use std::time::Duration;

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags};
use tokio::io::AsyncWriteExt;

use crate::i18n::tr;
use crate::tile_env::stream_ok;

/// 홈 기준 상대 SFTP 경로. 훅 스크립트는 `$HOME/.config/aynx/signal/` 을 본다 — `$XDG_CONFIG_HOME` 은 앱이 SFTP 로 알 수 없어 보지 않는다.
pub(crate) const DIR: &str = ".config/aynx/signal";
const PARENTS: [&str; 2] = [".config", ".config/aynx"];
/// 이 앱이 만든 파일을 알아보는 표식 — 쓸어 내기는 이것이 있는 파일만 지운다.
pub(crate) const MARKER: &str = "# aynx-signal-env 1";
pub(crate) const FILE_MODE: u32 = 0o600;
pub(crate) const DIR_MODE: u32 = 0o700;
/// 고아 파일로 치는 나이. 살아 있는 토큰이 있는 스트림의 파일은 나이와 상관없이 둔다.
pub(crate) const STALE_AFTER_SECS: u64 = 7 * 24 * 3600;
/// 넘으면 export 로 폴백한다.
const WRITE_BUDGET: Duration = Duration::from_secs(5);
const REMOVE_BUDGET: Duration = Duration::from_secs(2);

/// 스트림 모양이 틀리면 `None` — `/` 가 없으므로 폴더 밖으로 못 나간다.
pub(crate) fn path_of(stream: &str) -> Option<String> {
    stream_ok(stream).then(|| format!("{DIR}/{stream}.env"))
}

/// Claude `--mcp-config` 파일 — 신호 파일 옆.
pub(crate) fn mcp_path_of(stream: &str) -> Option<String> {
    stream_ok(stream).then(|| format!("{DIR}/{stream}{MCP_SUFFIX}"))
}

const MCP_SUFFIX: &str = ".mcp.json";

/// 서버 루프백의 포워드(`http://127.0.0.1:<포트>`)만 — 스크립트도 같은 모양만 쓴다.
fn url_ok(url: &str) -> bool {
    url.strip_prefix("http://127.0.0.1:")
        .is_some_and(|p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()))
}

pub(crate) const NO_DAEMON_KEY: &str = "AYNX_NO_DAEMON";
/// 낱말 사이 구분 글자 — `parse_args` 를 지난 낱말에는 제어 문자가 없어 섞이지 않는다. 심이 `IFS` 로 나눈다.
pub(crate) const ARGS_SEP: char = '\u{1f}';

pub(crate) fn args_key(agent: &str) -> String {
    format!("AYNX_ARGS_{}", agent.to_ascii_uppercase())
}

/// 에이전트 활성화가 켜진 타일의 파일에 더하는 키 — PATH 심(`crate::agent_shim`)이 읽는다. 비밀이 아니다.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct AgentKeys {
    /// (에이전트 id, `parse_args` 를 지난 낱말들) — 낱말이 없으면 키를 적지 않는다.
    pub args: Vec<(&'static str, Vec<String>)>,
    pub no_daemon: bool,
}

pub(crate) fn mcp_args_key(agent: &str) -> String {
    format!("AYNX_MCP_ARGS_{}", agent.to_ascii_uppercase())
}

/// 원격 터미널 타일의 Aynx 세션 도구 재료 — 세션 서버가 뽑은 그 타일 토큰(`crate::tile_token`). **`Debug` 를 파생하지 않는다**(토큰).
pub(crate) struct RemoteMcp {
    /// 앱이 건 `-R` 의 원격 포트 — 신호와 같은 포워드 · 같은 리스너의 `/mcp`.
    pub port: u16,
    pub token: String,
    /// 설정(`[ai] mcp_sessions_*`)이 그 에이전트에 세션 서버를 싣는가.
    pub claude: bool,
    pub codex: bool,
}

/// 원격에 실은 낱말 — **토큰 값은 없다**(Claude 는 설정 파일의 절대 경로 · Codex 는 토큰 변수 이름). 심과 autorun 장식이 같은 낱말을 쓴다.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct McpWords {
    pub claude: Vec<String>,
    pub codex: Vec<String>,
    /// 이 스트림 `.env` 의 원격 절대 경로 — 심 없는 autorun 의 Codex 가 토큰 한 줄을 읽는다.
    pub env_file: String,
}

/// 낱말에 들어가 셸 · 심의 나누기를 흔들 글자가 없는 절대 경로만.
fn home_ok(home: &str) -> bool {
    home.starts_with('/')
        && home.len() <= 1024
        && !home
            .chars()
            .any(|c| c.is_control() || c == ARGS_SEP || c == '\'' || crate::agent_args::is_forbidden(c))
}

/// `home` = SFTP 가 본 원격 홈(절대 경로). 로컬 AI 타일과 같은 낱말이다(`agent_mcp` — Claude `--mcp-config` · Codex `-c` 둘).
pub(crate) fn mcp_words(home: &str, stream: &str, port: u16, claude: bool, codex: bool) -> Option<McpWords> {
    if !home_ok(home) || !stream_ok(stream) || port == 0 {
        return None;
    }
    let home = home.trim_end_matches('/');
    let name = crate::instance::mcp_name(crate::instance::DEV);
    let url = format!("{}/mcp", crate::tile_env::base_url(port));
    Some(McpWords {
        claude: if claude {
            vec!["--mcp-config".into(), format!("{home}/{DIR}/{stream}{MCP_SUFFIX}")]
        } else {
            Vec::new()
        },
        codex: if codex {
            vec![
                "-c".into(),
                format!("mcp_servers.{name}.url='{url}'"),
                "-c".into(),
                format!("mcp_servers.{name}.bearer_token_env_var='{}'", crate::tile_env::MCP_TOKEN_ENV),
            ]
        } else {
            Vec::new()
        },
        env_file: format!("{home}/{DIR}/{stream}.env"),
    })
}

/// Claude `--mcp-config` 파일 글자 — Aynx 서버 하나(`--strict-mcp-config` 없이 싣으니 사용자 MCP 는 그대로 산다).
fn mcp_json(port: u16, token: &str) -> String {
    crate::side_chat::claude::mcp_config(
        crate::instance::mcp_name(crate::instance::DEV),
        &format!("{}/mcp", crate::tile_env::base_url(port)),
        token,
    )
}

fn token_ok(token: &str) -> bool {
    !token.is_empty() && token.bytes().all(|b| b.is_ascii_hexdigit())
}

/// 값 모양이 틀리면 `None` — 줄바꿈 · 따옴표가 끼어 스크립트의 읽기나 curl 설정 줄을 흔들 수 없게.
pub(crate) fn body(
    signal: Option<(&str, &str)>,
    agent: Option<&AgentKeys>,
    generated_ms: u64,
) -> Option<String> {
    body_with(signal, agent, None, generated_ms)
}

/// [`body`] + Aynx 세션 도구 — 낱말 키 둘과 Codex 가 읽을 토큰 한 줄(Codex 낱말이 있을 때만).
pub(crate) fn body_with(
    signal: Option<(&str, &str)>,
    agent: Option<&AgentKeys>,
    mcp: Option<(&McpWords, &str)>,
    generated_ms: u64,
) -> Option<String> {
    let mut out = format!("{MARKER} generated={generated_ms}\n");
    if let Some((url, token)) = signal {
        if !url_ok(url) || token.is_empty() || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        out.push_str(&format!(
            "{}={url}\n{}={token}\n",
            crate::tile_env::MCP_URL_ENV,
            crate::tile_env::SIGNAL_TOKEN_ENV,
        ));
    }
    if let Some(keys) = agent {
        for (id, words) in &keys.args {
            if words.is_empty() {
                continue;
            }
            let ok_id = !id.is_empty() && id.bytes().all(|b| b.is_ascii_lowercase());
            let ok_words = words
                .iter()
                .all(|w| !w.is_empty() && !w.chars().any(char::is_control));
            if !ok_id || !ok_words {
                return None;
            }
            let joined = words.join(&ARGS_SEP.to_string());
            out.push_str(&format!("{}={joined}\n", args_key(id)));
        }
        if keys.no_daemon {
            out.push_str(&format!("{NO_DAEMON_KEY}=1\n"));
        }
    }
    if let Some((words, token)) = mcp {
        if !token_ok(token) {
            return None;
        }
        for (id, w) in [("claude", &words.claude), ("codex", &words.codex)] {
            if w.is_empty() {
                continue;
            }
            if !w.iter().all(|x| !x.is_empty() && !x.chars().any(char::is_control)) {
                return None;
            }
            out.push_str(&format!("{}={}\n", mcp_args_key(id), w.join(&ARGS_SEP.to_string())));
        }
        if !words.codex.is_empty() {
            out.push_str(&format!("{}={token}\n", crate::tile_env::MCP_TOKEN_ENV));
        }
    }
    Some(out)
}

/// 첫 줄이 우리 표식일 때만 생성 시각 — 아니면 남의 파일이라 지우지 않는다.
pub(crate) fn generated_at(body: &str) -> Option<u64> {
    body.lines()
        .next()?
        .strip_prefix(MARKER)?
        .trim()
        .strip_prefix("generated=")?
        .parse()
        .ok()
}

/// 내용(표식)은 부른 쪽이 읽어 다시 본다.
pub(crate) fn sweep_candidate(
    name: &str,
    mtime_secs: Option<u32>,
    now_secs: u64,
    live: impl Fn(&str) -> bool,
) -> bool {
    let Some(stream) = stream_of(name) else {
        return false;
    };
    let old = mtime_secs.is_some_and(|m| now_secs.saturating_sub(u64::from(m)) > STALE_AFTER_SECS);
    old && !live(stream)
}

fn stream_of(name: &str) -> Option<&str> {
    name.strip_suffix(".env")
        .or_else(|| name.strip_suffix(".env.tmp"))
        .or_else(|| name.strip_suffix(MCP_SUFFIX))
        .or_else(|| name.strip_suffix(".mcp.json.tmp"))
        .filter(|s| stream_ok(s))
}

/// 우리가 쓴 파일인가 — `.env` 는 첫 줄 표식의 생성 시각이 묵었을 때, MCP 설정 파일은 표식 줄을 둘 수 없어 그 모양으로 본다(나이는 mtime 이 이미 걸렀다).
fn ours_to_sweep(name: &str, body: &str, now_ms: u64) -> bool {
    if name.ends_with(MCP_SUFFIX) || name.ends_with(".mcp.json.tmp") {
        return body.starts_with("{\"mcpServers\":");
    }
    generated_at(body).is_some_and(|g| now_ms.saturating_sub(g) / 1000 > STALE_AFTER_SECS)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

// ── SFTP ──

type Handle = russh::client::Handle<crate::ssh::SshHandler>;

fn perms(mode: u32) -> FileAttributes {
    FileAttributes {
        permissions: Some(mode),
        ..Default::default()
    }
}

/// 원자 교체 — 만든 뒤 한 번 더 setstat 해 그 권한을 못 입히면 실패한다.
async fn replace_file(sftp: &SftpSession, target: &str, bytes: &[u8], mode: u32) -> Result<(), String> {
    let tmp = format!("{target}.tmp");
    let _ = sftp.remove_file(tmp.clone()).await;
    let mut file = sftp
        .open_with_flags_and_attributes(
            tmp.clone(),
            OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
            perms(mode),
        )
        .await
        .map_err(|e| e.to_string())?;
    let written = async {
        file.write_all(bytes).await?;
        file.flush().await?;
        file.shutdown().await
    }
    .await;
    drop(file);
    let set = match written {
        Ok(()) => sftp.set_metadata(tmp.clone(), perms(mode)).await.map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    if let Err(e) = set {
        let _ = sftp.remove_file(tmp).await;
        return Err(e);
    }
    if sftp.rename(tmp.clone(), target.to_owned()).await.is_ok() {
        return Ok(());
    }
    // SFTP v3 rename 은 이미 있는 대상을 거절한다(OpenSSH).
    let _ = sftp.remove_file(target.to_owned()).await;
    if let Err(e) = sftp.rename(tmp.clone(), target.to_owned()).await {
        let _ = sftp.remove_file(tmp).await;
        return Err(e.to_string());
    }
    Ok(())
}

/// 있을 때만 맞춘다 — 없으면 훅을 안 깐 서버다.
async fn refresh_hook_script(sftp: &SftpSession) -> Result<(), String> {
    let path = crate::agent_hooks::REMOTE_SCRIPT_SFTP;
    let want = crate::agent_hooks::remote_script_body().as_bytes();
    match sftp.read(path).await {
        Ok(have) if have != want => replace_file(sftp, path, want, 0o755).await,
        _ => Ok(()),
    }
}

/// 실패는 조용히 넘긴다(다음 접속이 다시 본다).
async fn sweep(sftp: &SftpSession) {
    let Ok(read) = sftp.read_dir(DIR).await else {
        return;
    };
    let now = now_ms();
    let old: Vec<String> = read
        .filter_map(|e| {
            let name = e.file_name();
            sweep_candidate(&name, e.metadata().mtime, now / 1000, |_| false).then_some(name)
        })
        .collect();
    if old.is_empty() {
        return;
    }
    let names: Vec<String> = old
        .into_iter()
        .filter(|n| stream_of(n).is_some_and(|s| !crate::agent_signal::is_live(s)))
        .collect();
    for name in names {
        let full = format!("{DIR}/{name}");
        let ours = sftp
            .read(full.clone())
            .await
            .ok()
            .is_some_and(|b| ours_to_sweep(&name, &String::from_utf8_lossy(&b), now));
        if ours {
            let _ = sftp.remove_file(full).await;
        }
    }
}

async fn prepare_dir(sftp: &SftpSession) -> Result<(), String> {
    refresh_hook_script(sftp).await.map_err(|e| {
        tr!(
            ko: "서버의 훅 스크립트를 이 판으로 맞추지 못했습니다: {e}",
            en: "Could not bring the server's hook script up to date: {e}"
        )
    })?;
    for d in PARENTS {
        let _ = sftp.create_dir(d).await;
    }
    let _ = sftp.create_dir(DIR).await;
    // 못 입혀도 파일 자체가 0600 이다.
    let _ = sftp.set_metadata(DIR, perms(DIR_MODE)).await;
    Ok(())
}

/// MCP 설정 파일을 먼저 쓴다 — `.env` 의 낱말이 가리킬 때 이미 있어야 한다. 실패는 Aynx 세션 도구만 빠진다(`None` · 신호는 그대로).
/// Claude 를 싣지 않으면 지난 접속의 설정 파일을 지운다(그 토큰은 이미 거뒀다).
async fn place_mcp(sftp: &SftpSession, stream: &str, mcp: &RemoteMcp) -> Option<McpWords> {
    let json_path = mcp_path_of(stream)?;
    if !token_ok(&mcp.token) {
        return None;
    }
    let home = sftp.canonicalize(".").await.ok()?;
    let mut words = mcp_words(&home, stream, mcp.port, mcp.claude, mcp.codex)?;
    if words.claude.is_empty() {
        let _ = sftp.remove_file(json_path).await;
    } else if replace_file(sftp, &json_path, mcp_json(mcp.port, &mcp.token).as_bytes(), FILE_MODE).await.is_err() {
        words.claude.clear();
    }
    (!words.claude.is_empty() || !words.codex.is_empty()).then_some(words)
}

async fn write_on(
    sftp: &SftpSession,
    stream: &str,
    target: &str,
    signal: Option<(&str, &str)>,
    agent: Option<&AgentKeys>,
    mcp: Option<&RemoteMcp>,
) -> Result<Option<McpWords>, String> {
    prepare_dir(sftp).await?;
    let placed = match mcp {
        Some(m) => place_mcp(sftp, stream, m).await,
        None => None,
    };
    let with = placed.as_ref().zip(mcp).map(|(w, m)| (w, m.token.as_str()));
    let content = body_with(signal, agent, with, now_ms()).ok_or_else(|| "bad value".to_string());
    let written = match content {
        Ok(c) => replace_file(sftp, target, c.as_bytes(), FILE_MODE).await,
        Err(e) => Err(e),
    };
    if let Err(e) = written {
        if placed.is_some() {
            if let Some(p) = mcp_path_of(stream) {
                let _ = sftp.remove_file(p).await;
            }
        }
        return Err(e);
    }
    Ok(placed)
}

/// 실패하면 까닭 한 줄 — 부른 쪽이 export 로 폴백한다(그때 `mcp` 의 토큰은 부른 쪽이 거둔다 — export 에는 싣지 않는다).
/// `Ok(Some)` 이면 Aynx 세션 도구가 원격에 섰다 — 낱말은 심 없는 autorun 장식이 쓴다. `Ok(None)` 이면 신호만(토큰은 부른 쪽이 거둔다).
pub(crate) async fn write(
    handle: &Handle,
    stream: &str,
    signal: Option<(&str, &str)>,
    agent: Option<&AgentKeys>,
    mcp: Option<&RemoteMcp>,
) -> Result<Option<McpWords>, String> {
    let target = path_of(stream).ok_or_else(|| "bad stream".to_string())?;
    // 값 모양은 네트워크 전에 한 번 본다(MCP 낱말은 원격 홈을 알아야 지어진다 — 쓰기 안에서 다시 본다).
    body(signal, agent, now_ms()).ok_or_else(|| "bad value".to_string())?;
    let work = async {
        let sftp = crate::sftp::open_sftp_on(handle).await?;
        let result = write_on(&sftp, stream, &target, signal, agent, mcp).await;
        if result.is_ok() {
            sweep(&sftp).await;
        }
        let _ = sftp.close().await;
        result
    };
    tokio::time::timeout(WRITE_BUDGET, work).await.unwrap_or_else(|_| {
        Err(tr!(
            ko: "{secs}초 안에 끝나지 않았습니다",
            en: "did not finish within {secs} seconds",
            secs = WRITE_BUDGET.as_secs()
        ))
    })
}

/// `agent_signal::revoke` 가 거뒀고 이 주인이 파일을 썼을 때만 부른다. 그 사이 같은 스트림에 새 세션이 섰으면 그 새 파일이라 둔다.
/// MCP 설정 파일도 함께 지운다(없으면 조용히 넘어간다).
pub(crate) async fn remove(handle: &Handle, stream: &str) {
    let (Some(target), Some(json)) = (path_of(stream), mcp_path_of(stream)) else { return };
    let work = async {
        if crate::agent_signal::is_live(stream) {
            return;
        }
        let Ok(sftp) = crate::sftp::open_sftp_on(handle).await else {
            return;
        };
        let _ = sftp.remove_file(target).await;
        let _ = sftp.remove_file(json).await;
        let _ = sftp.close().await;
    };
    let _ = tokio::time::timeout(REMOVE_BUDGET, work).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOK: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn body_carries_the_marker_and_two_keys_only() {
        let b = body(Some(("http://127.0.0.1:41234", TOK)), None, 1_759_900_000_000).unwrap();
        assert_eq!(
            b,
            format!(
                "# aynx-signal-env 1 generated=1759900000000\nAYNX_MCP_URL=http://127.0.0.1:41234\nAYNX_SIGNAL_TOKEN={TOK}\n"
            )
        );
        assert_eq!(generated_at(&b), Some(1_759_900_000_000));
        assert!(!b.contains("MCP_TOKEN="), "MCP 토큰은 없다");
    }

    #[test]
    fn body_refuses_values_that_could_break_the_reader() {
        for url in ["http://evil:1", "http://127.0.0.1:", "http://127.0.0.1:1\nX=1", "http://127.0.0.1:123456"] {
            assert!(body(Some((url, TOK)), None, 1).is_none(), "{url:?}");
        }
        for tok in ["", "zz", "ab\"cd", "ab\ncd", "ab cd"] {
            assert!(body(Some(("http://127.0.0.1:1", tok)), None, 1).is_none(), "{tok:?}");
        }
        for words in [vec![String::new()], vec!["a\nb".to_string()], vec!["a\u{1f}b".to_string()]] {
            let keys = AgentKeys {
                args: vec![("claude", words.clone())],
                no_daemon: false,
            };
            assert!(body(None, Some(&keys), 1).is_none(), "{words:?}");
        }
    }

    #[test]
    fn agent_keys_ride_with_or_without_the_signal() {
        let keys = AgentKeys {
            args: vec![
                ("claude", vec!["--model".into(), "a b".into()]),
                ("codex", Vec::new()),
            ],
            no_daemon: true,
        };
        assert_eq!(
            body(None, Some(&keys), 5).unwrap(),
            "# aynx-signal-env 1 generated=5\nAYNX_ARGS_CLAUDE=--model\u{1f}a b\nAYNX_NO_DAEMON=1\n"
        );
        let b = body(Some(("http://127.0.0.1:1", TOK)), Some(&keys), 5).unwrap();
        assert!(b.starts_with(&format!(
            "# aynx-signal-env 1 generated=5\nAYNX_MCP_URL=http://127.0.0.1:1\nAYNX_SIGNAL_TOKEN={TOK}\nAYNX_ARGS_CLAUDE="
        )));
        assert_eq!(generated_at(&b), Some(5));
        assert_eq!(body(None, Some(&AgentKeys::default()), 7).unwrap(), "# aynx-signal-env 1 generated=7\n");
    }

    #[test]
    fn path_stays_inside_the_folder() {
        assert_eq!(path_of("s-1").as_deref(), Some(".config/aynx/signal/s-1.env"));
        assert_eq!(path_of("..").as_deref(), Some(".config/aynx/signal/...env"), "점만이면 파일 이름이다");
        for bad in ["a/b", "", "a b", "../x"] {
            assert!(path_of(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn only_our_marker_has_a_generation() {
        assert_eq!(generated_at("# aynx-signal-env 1 generated=5\nX=1\n"), Some(5));
        for other in ["", "AYNX_MCP_URL=x\n", "# something else generated=5\n", "# aynx-signal-env 1\n"] {
            assert_eq!(generated_at(other), None, "{other:?}");
        }
    }

    #[test]
    fn sweep_takes_only_old_unlived_env_files() {
        let now = 10 * STALE_AFTER_SECS;
        let old = Some(u32::try_from(now - STALE_AFTER_SECS - 1).unwrap());
        let fresh = Some(u32::try_from(now - 60).unwrap());
        let none = |_: &str| false;
        assert!(sweep_candidate("s-1.env", old, now, none));
        assert!(sweep_candidate("s-1.env.tmp", old, now, none));
        assert!(!sweep_candidate("s-1.env", fresh, now, none), "새것");
        assert!(!sweep_candidate("s-1.env", None, now, none), "시각 모름");
        assert!(!sweep_candidate("s-1.env", old, now, |s| s == "s-1"), "살아 있는 세션의 파일");
        assert!(!sweep_candidate("notes.txt", old, now, none));
        assert!(!sweep_candidate("a b.env", old, now, none));
        // Aynx 세션 도구의 설정 파일도 같은 규칙 · 모양으로만 우리 것이라 본다.
        assert!(sweep_candidate("s-1.mcp.json", old, now, none));
        assert!(sweep_candidate("s-1.mcp.json.tmp", old, now, none));
        assert!(!sweep_candidate("s-1.mcp.json", fresh, now, none));
        assert!(ours_to_sweep("s-1.mcp.json", &mcp_json(41234, TOK), u64::MAX));
        assert!(!ours_to_sweep("s-1.mcp.json", "{\"other\":1}", u64::MAX));
        assert!(ours_to_sweep("s-1.env", "# aynx-signal-env 1 generated=1\n", 10 * STALE_AFTER_SECS * 1000));
        assert!(!ours_to_sweep("s-1.env", "{\"mcpServers\":{}}", u64::MAX), ".env 는 표식으로만");
    }

    const NAME: &str = crate::instance::mcp_name(crate::instance::DEV);

    /// 원격 AI 터미널의 낱말 — 로컬 AI 타일과 같은 모양(Claude `--mcp-config <0600 파일>` · Codex `-c` 두 개에 토큰 변수 **이름**). 토큰 값은 낱말에 없다.
    #[test]
    fn mcp_words_carry_paths_and_names_never_the_token() {
        let w = mcp_words("/home/ops/", "s-1", 41234, true, true).unwrap();
        assert_eq!(w.claude, vec!["--mcp-config".to_string(), "/home/ops/.config/aynx/signal/s-1.mcp.json".into()]);
        assert_eq!(
            w.codex,
            vec![
                "-c".to_string(),
                format!("mcp_servers.{NAME}.url='http://127.0.0.1:41234/mcp'"),
                "-c".into(),
                format!("mcp_servers.{NAME}.bearer_token_env_var='{}'", crate::tile_env::MCP_TOKEN_ENV),
            ]
        );
        assert_eq!(w.env_file, "/home/ops/.config/aynx/signal/s-1.env");
        assert_eq!(mcp_path_of("s-1").as_deref(), Some(".config/aynx/signal/s-1.mcp.json"));
        let only = mcp_words("/root", "s-1", 1, true, false).unwrap();
        assert!(only.codex.is_empty() && !only.claude.is_empty());
        for bad_home in ["relative", "", "/a\nb", "/it's", "/a\u{1f}b", "/50%"] {
            assert!(mcp_words(bad_home, "s-1", 1, true, true).is_none(), "{bad_home:?}");
        }
        assert!(mcp_words("/h", "a/b", 1, true, true).is_none());
        assert!(mcp_words("/h", "s-1", 0, true, true).is_none());
    }

    /// `.env` 의 MCP 키 — 낱말 키 둘(경로 · 이름뿐)과 Codex 가 읽을 토큰 한 줄. 토큰 줄은 Codex 낱말이 있을 때만이고, 신호 토큰과 따로다.
    #[test]
    fn body_with_mcp_adds_word_keys_and_one_token_line_for_codex() {
        let mcp_tok = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
        let w = mcp_words("/home/ops", "s-1", 41234, true, true).unwrap();
        let b = body_with(Some(("http://127.0.0.1:41234", TOK)), None, Some((&w, mcp_tok)), 9).unwrap();
        let lines: Vec<&str> = b.lines().collect();
        assert_eq!(lines[0], "# aynx-signal-env 1 generated=9");
        assert_eq!(lines[2], format!("AYNX_SIGNAL_TOKEN={TOK}"));
        assert_eq!(lines[3], "AYNX_MCP_ARGS_CLAUDE=--mcp-config\u{1f}/home/ops/.config/aynx/signal/s-1.mcp.json");
        assert!(lines[4].starts_with("AYNX_MCP_ARGS_CODEX=-c\u{1f}mcp_servers."));
        assert_eq!(lines[5], format!("{}={mcp_tok}", crate::tile_env::MCP_TOKEN_ENV));
        assert_eq!(lines.len(), 6);
        assert_eq!(b.matches(mcp_tok).count(), 1, "토큰은 한 줄에만");
        // Claude 만이면 토큰 줄이 없다(Claude 는 설정 파일에서 읽는다).
        let claude_only = mcp_words("/home/ops", "s-1", 41234, true, false).unwrap();
        let b = body_with(None, None, Some((&claude_only, mcp_tok)), 9).unwrap();
        assert!(!b.contains(mcp_tok) && !b.contains("AYNX_MCP_ARGS_CODEX"), "{b}");
        // 토큰 모양이 틀리면 파일 전체를 쓰지 않는다.
        for bad in ["", "xyz", "ab\ncd", "ab cd"] {
            assert!(body_with(None, None, Some((&w, bad)), 1).is_none(), "{bad:?}");
        }
        // MCP 가 없으면 예전 글자와 한 글자도 다르지 않다.
        assert_eq!(body_with(Some(("http://127.0.0.1:1", TOK)), None, None, 3), body(Some(("http://127.0.0.1:1", TOK)), None, 3));
    }

    /// Claude 설정 파일 — Aynx 서버 하나 · `-R` 원격 포트 · Bearer 머리글(이 파일이 0600 으로 원격에 가는 유일한 자리).
    #[test]
    fn mcp_json_is_one_aynx_server_with_the_bearer() {
        let v: serde_json::Value = serde_json::from_str(&mcp_json(41234, TOK)).unwrap();
        let servers = v["mcpServers"].as_object().unwrap();
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[NAME]["url"], "http://127.0.0.1:41234/mcp");
        assert_eq!(servers[NAME]["headers"]["Authorization"], format!("Bearer {TOK}"));
        assert_eq!(FILE_MODE, 0o600);
    }

    /// 쓰기 · 지우기 소스 — MCP 파일도 `replace_file`(만들 때부터 0600 · 원자 교체)로만 쓰고, `.env` 를 못 쓰면 지우며, 닫기의 지우기는 둘 다.
    /// 토큰은 로그 · 오류 문구에 나가지 않는다.
    #[test]
    fn mcp_file_is_written_0600_atomically_and_removed_with_the_env() {
        let src = &include_str!("remote_signal_file.rs").replace("\r\n", "\n");
        let body_of = |head: &str| {
            let at = src.find(head).unwrap_or_else(|| panic!("{head}"));
            &src[at..at + src[at..].find("\n}\n").unwrap()]
        };
        let place = body_of("async fn place_mcp(");
        assert!(place.contains("replace_file(sftp, &json_path, mcp_json(mcp.port, &mcp.token).as_bytes(), FILE_MODE)"));
        let write_on = body_of("async fn write_on(");
        assert!(write_on.find("place_mcp(").unwrap() < write_on.find("replace_file(sftp, target").unwrap(), "설정 파일이 먼저");
        assert!(write_on.contains("let _ = sftp.remove_file(p).await;"));
        let remove = body_of("pub(crate) async fn remove(");
        assert!(remove.contains("sftp.remove_file(target)") && remove.contains("sftp.remove_file(json)"));
        for line in src.lines().filter(|l| l.contains("eprintln!") || l.contains("log::line") || l.contains("tr!(")) {
            assert!(!line.contains("token"), "{line}");
        }
    }
}
