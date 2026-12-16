//! 사이드 채팅의 권한 모드(Ask · Auto)와 허용 목록. 일반 채팅은 개별 저장하고 방은 멤버끼리 공유한다.
//!
//! - 허용 목록의 종류 열쇠는 **서버가 기다리는 요청에서 읽는다** — 프런트가 보낸 글자를 믿지 않는다.
//! - Auto 는 "서버가 승인 요청에 대신 답하기" 일 뿐이다 — 대신 답하는 것은 카드가 되는 네 종류뿐이고(대화형 도구 · 그 밖 서버 요청은
//!   어댑터가 먼저 거절한다), CLI 쪽 제한(Claude `--tools` · Codex `read-only` + `on-request`)은 그대로다.
//! - **바꾸는 길은 사람의 op 뿐**(Tauri 명령 → 세션 서버 · 원격 창은 `remote/deny.rs` 의 문). MCP · 채팅 토큰 · AI 글에는 길이 없다.
//! - 저장은 `<데이터 루트>/sidechat/.perm/` — **채팅 폴더(CLI 의 cwd) 밖**이어야 한다. 안이면 그 CLI 가 읽고, 파일 바꾸기를 허용한
//!   Codex 가 제 모드를 고칠 수 있다.
//! - 옛 채팅(`.perm/` 전의 기록)은 Ask여야 한다. [`init_dir`]에서 기존 채팅 폴더마다 `manual`을 한 번 써 둔다.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::event::PermKind;

/// `.` 이 든 이름이라 채팅 id 와 겹치지 않는다.
pub(crate) const DIR: &str = ".perm";
/// `_` 는 채팅 id 에 없는 글자 — 겹치지 않는다.
const LAST: &str = "_last.json";
const DEFAULT: &str = "_default.json";
pub(crate) const ALLOW_MAX: usize = 64;

// 열쇠 값은 저장 파일에 글자 그대로 남는다 — 바꾸지 않는다.
/// Claude 의 채팅 폴더 밖 읽기(`PermKind::Tool`).
pub(crate) const OUTSIDE_READ: &str = "outsideRead";
pub(crate) const FILE_CHANGE: &str = "fileChange";
/// Codex 의 샌드박스 밖 명령.
pub(crate) const COMMAND: &str = "command";
pub(crate) const MCP_PREFIX: &str = "mcp:";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum PermMode {
    #[default]
    Manual,
    Auto,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ChatPerm {
    #[serde(default)]
    pub mode: PermMode,
    #[serde(default)]
    pub allow: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Last {
    #[serde(default)]
    mode: PermMode,
}

pub(crate) fn key_ok(k: &str) -> bool {
    match k.strip_prefix(MCP_PREFIX) {
        Some(n) => !n.is_empty() && n.len() <= 64 && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
        None => matches!(k, OUTSIDE_READ | FILE_CHANGE | COMMAND),
    }
}

/// MCP 는 실린 서버 이름(`servers`)에 맞는 가장 긴 머리로 가른다 — 서버 이름에 `__` 가 들 수 있다.
pub(crate) fn key_of(kind: PermKind, tool_name: &str, servers: &[String]) -> Option<String> {
    let k = match kind {
        PermKind::Tool => OUTSIDE_READ.to_string(),
        PermKind::FileChange => FILE_CHANGE.to_string(),
        PermKind::Command => COMMAND.to_string(),
        PermKind::McpTool => {
            let rest = tool_name.strip_prefix("mcp__")?;
            let known = servers
                .iter()
                .filter(|s| rest.strip_prefix(s.as_str()).is_some_and(|t| t.starts_with("__")))
                .max_by_key(|s| s.len())
                .cloned();
            let server = known.or_else(|| super::event::split_mcp_tool(tool_name, None).map(|(s, _)| s.to_string()))?;
            format!("{MCP_PREFIX}{server}")
        }
    };
    key_ok(&k).then_some(k)
}

pub(crate) fn answer_by(p: &ChatPerm, key: Option<&str>) -> Option<super::event::ResolvedBy> {
    use super::event::ResolvedBy;
    match p.mode {
        PermMode::Auto => Some(ResolvedBy::Auto),
        PermMode::Manual => key.filter(|k| p.allow.iter().any(|a| a == k)).map(|_| ResolvedBy::Remembered),
    }
}

pub(crate) fn remember(p: &mut ChatPerm, key: &str) -> bool {
    if !key_ok(key) || p.allow.iter().any(|a| a == key) || p.allow.len() >= ALLOW_MAX {
        return false;
    }
    p.allow.push(key.to_string());
    true
}

pub(crate) fn forget(p: &mut ChatPerm, key: &str) -> bool {
    let before = p.allow.len();
    p.allow.retain(|a| a != key);
    p.allow.len() != before
}

pub(crate) fn parse(text: &str) -> ChatPerm {
    let mut p: ChatPerm = serde_json::from_str(text).unwrap_or_default();
    let mut seen: Vec<String> = Vec::new();
    for k in std::mem::take(&mut p.allow) {
        if key_ok(&k) && !seen.contains(&k) && seen.len() < ALLOW_MAX {
            seen.push(k);
        }
    }
    p.allow = seen;
    p
}

fn chat_file(root: &Path, id: &str) -> Option<PathBuf> {
    (super::store::id_ok(id) && !super::store::reserved(id)).then(|| root.join(DIR).join(format!("{id}.json")))
}

/// 옛 마지막 모드는 명시한 기본값이 없을 때만 읽는다. 일반 채팅의 모드 변경은 둘 다 쓰지 않는다.
pub(crate) fn load_default(root: &Path) -> PermMode {
    let dir = root.join(DIR);
    crate::app_state::load_at(&dir.join(DEFAULT))
        .and_then(|v| match v {
            None => crate::app_state::load_at(&dir.join(LAST)),
            some => Ok(some),
        })
        .ok()
        .flatten()
        .and_then(|t| serde_json::from_str::<Last>(&t).ok())
        .map(|l| l.mode)
        .unwrap_or_default()
}

// 설정 또는 방 허용이 첫 쓰기여도 기존 채팅이 새 Auto 기본값을 물려받지 않게 한다.
fn init_dir(root: &Path) -> Result<(), String> {
    static INIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = INIT.lock().unwrap_or_else(|e| e.into_inner());
    if root.join(DIR).is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let manual = serde_json::to_string(&ChatPerm::default()).unwrap_or_default();
    let dir = std::fs::read_dir(root).map_err(|e| e.to_string())?;
    for e in dir.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !e.file_type().is_ok_and(|t| t.is_dir()) || !super::store::id_ok(&name) {
            continue;
        }
        if let Some(f) = chat_file(root, &name) {
            crate::app_state::save_at(&f, &manual)?;
        }
    }
    std::fs::create_dir_all(root.join(DIR)).map_err(|e| e.to_string())
}

/// 블로킹(파일) — 표 · 채팅 잠금 앞에서 부른다.
pub(crate) fn load_or_init(root: &Path, id: &str) -> ChatPerm {
    let Some(f) = chat_file(root, id) else { return ChatPerm::default() };
    if init_dir(root).is_err() {
        return ChatPerm::default();
    }
    match crate::app_state::load_at(&f) {
        Ok(Some(t)) => return parse(&t),
        Err(_) => return ChatPerm::default(),
        Ok(None) => {}
    }
    let p = ChatPerm { mode: load_default(root), allow: Vec::new() };
    let _ = save(root, id, &p);
    p
}

pub(crate) fn save(root: &Path, id: &str, p: &ChatPerm) -> Result<(), String> {
    let f = chat_file(root, id).ok_or_else(|| "invalid side chat id".to_string())?;
    let body = serde_json::to_string(p).map_err(|e| e.to_string())?;
    crate::app_state::save_at(&f, &body).map(|_| ())
}

pub(crate) fn save_default(root: &Path, mode: PermMode) -> Result<(), String> {
    init_dir(root)?;
    let body = serde_json::to_string(&Last { mode }).map_err(|e| e.to_string())?;
    crate::app_state::save_at(&root.join(DIR).join(DEFAULT), &body).map(|_| ())
}

fn room_file(root: &Path, id: &str) -> Option<PathBuf> {
    super::room::room_id_ok(id).then(|| root.join(DIR).join(format!("room-{id}.json")))
}

pub(crate) fn load_room_allow(root: &Path, room_id: &str) -> Vec<String> {
    room_file(root, room_id)
        .and_then(|path| crate::app_state::load_at(&path).ok().flatten())
        .map(|s| parse(&s).allow)
        .unwrap_or_default()
}

/// 방 장부의 잠금 안에서 읽기부터 저장까지 마친다. 모드는 rooms.json 에만 둔다.
fn change_room_allow(root: &Path, id: &str, key: &str, add: bool) -> Result<(Vec<String>, bool), String> {
    let path = room_file(root, id).ok_or("invalid room id")?;
    if !key_ok(key) {
        return Err("invalid permission kind".into());
    }
    let mut p = crate::app_state::load_at(&path)?.map(|s| parse(&s)).unwrap_or_default();
    let changed = if add { remember(&mut p, key) } else { forget(&mut p, key) };
    if changed {
        init_dir(root)?;
        crate::app_state::save_at(&path, &serde_json::json!({"allow":p.allow}).to_string())?;
    }
    Ok((p.allow, changed))
}

pub(crate) fn remember_room_allow(root: &Path, room_id: &str, key: &str) -> Result<(Vec<String>, bool), String> {
    change_room_allow(root, room_id, key, true)
}

pub(crate) fn forget_room_allow(root: &Path, room_id: &str, key: &str) -> Result<(Vec<String>, bool), String> {
    change_room_allow(root, room_id, key, false)
}

pub(crate) fn remove_room_perm(root: &Path, room_id: &str) {
    if let Some(path) = room_file(root, room_id) {
        let _ = std::fs::remove_file(path);
    }
}

pub(crate) fn effective_room_perm(root: &Path, room_id: &str, override_mode: Option<PermMode>) -> ChatPerm {
    ChatPerm {
        mode: override_mode.unwrap_or_else(|| load_default(root)),
        allow: load_room_allow(root, room_id),
    }
}

pub(crate) fn remove(root: &Path, id: &str) {
    if let Some(f) = chat_file(root, id) {
        let _ = std::fs::remove_file(f);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::side_chat::event::ResolvedBy;

    fn tmp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("aynx-perm-{tag}-{}", crate::token::generate_token().unwrap()));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn keys_come_from_the_request() {
        let servers = vec!["a".to_string(), "a__b".to_string(), "tavily".to_string()];
        assert_eq!(key_of(PermKind::Tool, "Read", &servers).as_deref(), Some(OUTSIDE_READ));
        assert_eq!(key_of(PermKind::FileChange, "fileChange", &servers).as_deref(), Some(FILE_CHANGE));
        assert_eq!(key_of(PermKind::Command, "commandExecution", &servers).as_deref(), Some(COMMAND));
        assert_eq!(key_of(PermKind::McpTool, "mcp__tavily__search", &servers).as_deref(), Some("mcp:tavily"));
        assert_eq!(key_of(PermKind::McpTool, "mcp__a__b__c", &servers).as_deref(), Some("mcp:a__b"));
        assert_eq!(key_of(PermKind::McpTool, "mcp__other__x", &servers).as_deref(), Some("mcp:other"));
        // Codex 의 도구 이름을 모르는 승인(`mcp__<서버>__`)
        assert_eq!(key_of(PermKind::McpTool, "mcp__tavily__", &servers).as_deref(), Some("mcp:tavily"));
        assert_eq!(key_of(PermKind::McpTool, "search", &servers), None);
        assert!(!key_ok("mcp:") && !key_ok("mcp:a b") && !key_ok("Read") && key_ok("mcp:x-1_y"));
    }

    #[test]
    fn answers_follow_mode_and_allow_list() {
        let mut p = ChatPerm::default();
        assert_eq!(answer_by(&p, Some(COMMAND)), None);
        assert!(remember(&mut p, COMMAND) && !remember(&mut p, COMMAND) && !remember(&mut p, "bogus"));
        assert_eq!(answer_by(&p, Some(COMMAND)), Some(ResolvedBy::Remembered));
        assert_eq!(answer_by(&p, Some(FILE_CHANGE)), None);
        assert_eq!(answer_by(&p, None), None);
        p.mode = PermMode::Auto;
        assert_eq!(answer_by(&p, Some(FILE_CHANGE)), Some(ResolvedBy::Auto));
        assert_eq!(answer_by(&p, None), Some(ResolvedBy::Auto));
        p.mode = PermMode::Manual;
        assert_eq!(p.allow, vec![COMMAND.to_string()]);
        assert!(forget(&mut p, COMMAND) && !forget(&mut p, COMMAND));
        assert_eq!(answer_by(&p, Some(COMMAND)), None);
    }

    #[test]
    fn room_policy_migrates_isolates_and_bounds_permissions() {
        let root = tmp("room");
        let dir = root.join(DIR);
        std::fs::create_dir(root.join("existing")).unwrap();
        assert_eq!(load_default(&root), PermMode::Manual);
        save_default(&root, PermMode::Auto).unwrap();
        assert_eq!(load_or_init(&root, "existing"), ChatPerm::default());
        assert_eq!(load_or_init(&root, "fresh").mode, PermMode::Auto);
        std::fs::write(dir.join(LAST), r#"{"mode":"manual"}"#).unwrap();
        let id = "rm-one";
        assert_eq!(effective_room_perm(&root, id, None).mode, PermMode::Auto);
        assert_eq!(effective_room_perm(&root, id, Some(PermMode::Manual)).mode, PermMode::Manual);
        assert!(remember_room_allow(&root, "rm-../other", COMMAND).is_err());
        assert!(remember_room_allow(&root, id, "mcp:../../escape").is_err());
        assert!(forget_room_allow(&root, id, "bad").is_err());
        assert!(remember_room_allow(&root, id, COMMAND).unwrap().1);
        assert!(!remember_room_allow(&root, id, COMMAND).unwrap().1);
        assert!(load_room_allow(&root, "rm-two").is_empty());
        let file = dir.join("room-rm-one.json");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), r#"{"allow":["command"]}"#);
        assert!(save(&root, "ROOM-RM-ONE", &ChatPerm::default()).is_err());
        remove(&root, "room-rm-one");
        assert_eq!(load_room_allow(&root, id), [COMMAND]);
        assert!(forget_room_allow(&root, id, COMMAND).unwrap().1);
        assert!(!forget_room_allow(&root, id, COMMAND).unwrap().1);
        let mut keys = vec!["bad".to_owned(), COMMAND.into(), COMMAND.into()];
        keys.extend((0..ALLOW_MAX).map(|i| format!("mcp:test{i}")));
        std::fs::write(&file, serde_json::json!({"allow":keys}).to_string()).unwrap();
        let (allow, changed) = remember_room_allow(&root, id, FILE_CHANGE).unwrap();
        assert!(!changed);
        assert_eq!(allow.len(), ALLOW_MAX);
        assert_eq!(&allow[..2], [COMMAND, "mcp:test0"]);
        remove_room_perm(&root, id);
        assert!(load_room_allow(&root, id).is_empty());
        assert_eq!(load_default(&root), PermMode::Auto);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn store_new_chat_takes_last_mode_old_chat_is_manual() {
        let root = tmp("store");
        std::fs::create_dir_all(root.join("oldchat")).unwrap();
        std::fs::create_dir_all(root.join(".run")).unwrap();
        assert_eq!(load_or_init(&root, "c1"), ChatPerm::default());
        assert!(root.join(DIR).join("oldchat.json").is_file(), "옛 채팅 씨앗");
        assert!(!root.join(DIR).join(".run.json").exists());
        std::fs::write(root.join(DIR).join(LAST), r#"{"mode":"auto"}"#).unwrap();
        assert_eq!(load_or_init(&root, "oldchat").mode, PermMode::Manual);
        let fresh = load_or_init(&root, "c2");
        assert_eq!(fresh.mode, PermMode::Auto);
        let mut p = fresh.clone();
        remember(&mut p, "mcp:tavily");
        p.mode = PermMode::Manual;
        save(&root, "c2", &p).unwrap();
        assert_eq!(load_or_init(&root, "c2"), p);
        std::fs::write(root.join(DIR).join("c3.json"), r#"{"mode":"auto","allow":["command","command","x",3]}"#).unwrap();
        assert_eq!(load_or_init(&root, "c3"), ChatPerm::default(), "모양이 틀린 칸이 있으면 기본(Manual)");
        std::fs::write(root.join(DIR).join("c4.json"), r#"{"mode":"auto","allow":["command","command","x"]}"#).unwrap();
        assert_eq!(load_or_init(&root, "c4"), ChatPerm { mode: PermMode::Auto, allow: vec![COMMAND.into()] });
        std::fs::write(root.join(DIR).join("c5.json"), r#"{}"#).unwrap();
        assert_eq!(load_or_init(&root, "c5"), ChatPerm::default(), "칸 없음 = Manual");
        remove(&root, "c2");
        assert!(!root.join(DIR).join("c2.json").exists());
        assert_eq!(load_or_init(&root, "../x"), ChatPerm::default());
        std::fs::remove_dir_all(root).unwrap();
    }
}
