//! 작업자 Claude 턴이 사용자 설정에서 받는 것 — 사용자 범위 권한 규칙과 사용자 범위 MCP 뿐(설계 docs/log/2026-12-13-orchestration-in-tile.md 5.7).
//!
//! - 읽기만 한다. 사용자 파일(`settings.json` · `.claude.json`)에 쓰는 길은 없다.
//! - 자리: `CLAUDE_CONFIG_DIR` 이 있으면 그 아래, 없으면 `~/.claude/settings.json` · `~/.claude.json`. 프로젝트 · worktree · local settings ·
//!   `.mcp.json` · `projects.*.mcpServers` 는 읽지 않는다 — 작업자가 고칠 수 있는 글이 자기 권한을 넓히지 못하게.
//! - 없음 · 깨짐 = 빈 목록(턴은 계속). 턴마다 다시 읽는다.
//! - 사용자 MCP 의 값(env · 헤더 · 명령 인자)은 로그 · `Debug` · 사건에 싣지 않는다 — 이름과 수만.

use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

/// 규칙 한 줄 · 목록 상한 — 넘는 것은 버린다.
const RULE_MAX: usize = 512;
const RULES_MAX: usize = 256;
const MCP_MAX: usize = 64;
const FILE_MAX: u64 = 8 * 1024 * 1024;

/// `CLAUDE_CONFIG_DIR`(비어 있지 않으면) 또는 `~/.claude`.
pub(crate) fn config_dir(env_dir: Option<&std::ffi::OsStr>, home: Option<&Path>) -> Option<PathBuf> {
    match env_dir.filter(|d| !d.is_empty()) {
        Some(d) => Some(PathBuf::from(d)),
        None => Some(home?.join(".claude")),
    }
}

/// `CLAUDE_CONFIG_DIR/.claude.json` 또는 `~/.claude.json`.
pub(crate) fn user_state_file(env_dir: Option<&std::ffi::OsStr>, home: Option<&Path>) -> Option<PathBuf> {
    match env_dir.filter(|d| !d.is_empty()) {
        Some(d) => Some(PathBuf::from(d).join(".claude.json")),
        None => Some(home?.join(".claude.json")),
    }
}

fn read_json(p: &Path) -> Option<Value> {
    use std::io::Read;
    let f = std::fs::File::open(p).ok()?;
    let mut buf = Vec::new();
    f.take(FILE_MAX + 1).read_to_end(&mut buf).ok()?;
    if buf.len() as u64 > FILE_MAX {
        return None;
    }
    let v: Value = serde_json::from_slice(&buf).ok()?;
    v.is_object().then_some(v)
}

/// 사용자 권한 규칙 — `permissions.allow` · `permissions.deny` 의 문자열만.
#[derive(Clone, Default, PartialEq, Eq)]
pub(crate) struct UserRules {
    pub allow: Vec<String>,
    pub deny: Vec<String>,
}

impl std::fmt::Debug for UserRules {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UserRules").field("allow", &self.allow.len()).field("deny", &self.deny.len()).finish()
    }
}

fn rules_of(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|r| !r.is_empty() && r.len() <= RULE_MAX && !r.chars().any(char::is_control))
        .take(RULES_MAX)
        .map(str::to_string)
        .collect()
}

/// `<config_dir>/settings.json` 의 `permissions.allow` · `deny`.
pub(crate) fn user_rules(config_dir: Option<&Path>) -> UserRules {
    let Some(v) = config_dir.and_then(|d| read_json(&d.join("settings.json"))) else {
        return UserRules::default();
    };
    let p = v.get("permissions");
    UserRules {
        allow: rules_of(p.and_then(|p| p.get("allow"))),
        deny: rules_of(p.and_then(|p| p.get("deny"))),
    }
}

fn mcp_name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}

/// 사용자 범위 MCP — 최상위 `mcpServers` 만(값은 객체). 프로젝트별 칸은 보지 않는다.
pub(crate) fn user_mcp_servers(state_file: Option<&Path>) -> Map<String, Value> {
    let Some(v) = state_file.and_then(read_json) else { return Map::new() };
    let Some(servers) = v.get("mcpServers").and_then(Value::as_object) else { return Map::new() };
    servers
        .iter()
        .filter(|(name, entry)| mcp_name_ok(name) && entry.is_object())
        .take(MCP_MAX)
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// 작업자 MCP 설정 파일에 더할 것 — 앞의 것이 이긴다: Aynx 이름(`reserved`) > 앨범이 고른 외부 MCP(`album`) > 사용자 범위(`user`).
/// 돌려주는 둘째는 이름이 겹쳐 뺀 사용자 · 앨범 서버 이름(기록용 — 값 없음).
pub(crate) fn merge_mcp(reserved: &[&str], album: Map<String, Value>, user: Map<String, Value>) -> (Map<String, Value>, Vec<String>) {
    let mut out = Map::new();
    let mut dropped = Vec::new();
    for (name, entry) in album.into_iter().chain(user) {
        if reserved.contains(&name.as_str()) || out.contains_key(&name) {
            dropped.push(name);
            continue;
        }
        out.insert(name, entry);
    }
    (out, dropped)
}

/// 이 프로세스의 실제 자리 — 시험은 [`user_rules`] · [`user_mcp_servers`] 에 경로를 직접 준다.
pub(crate) fn live_config_dir() -> Option<PathBuf> {
    config_dir(std::env::var_os("CLAUDE_CONFIG_DIR").as_deref(), dirs::home_dir().as_deref())
}

pub(crate) fn live_state_file() -> Option<PathBuf> {
    user_state_file(std::env::var_os("CLAUDE_CONFIG_DIR").as_deref(), dirs::home_dir().as_deref())
}
