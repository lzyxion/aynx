//! 앱이 만든 원격 tmux 세션 장부 — `<데이터 루트>/tmux-sessions.json`. 프로젝트 시작 화면의 "실행 중인 세션"(폴더로 걸러 읽음 · 남은 원격 채팅 실행 줄을 곁들임)과
//! 원격 터미널 → 채팅 전환의 "앱이 만든 세션" 판정([`switch_facts`])이 이것을 읽는다.
//!
//! - 적는 곳은 세션 서버의 열기 하나다(`ssh/open.rs` — 새 이름을 골랐을 때 · 시작 폴더가 없으면 폴더 칸은 빈 값). 사람이 만든 세션은 오르지 않는다.
//! - 스트림 id 는 비밀이 아니다(원격 셸에 export 된다). **토큰은 여기 없다.**
//! - 서버 목록(`tmux ls`)을 읽을 때마다 맞춘다 — 그 호스트에서 사라진 이름은 지운다. 깨진 파일은 빈 장부로 시작한다(편의값이라 접속을 막지 않는다).

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::app_state::{load_at, save_at};
use crate::ssh::{parse_tmux_list, run_exec, safe_tmux_target, sh_quote, tmux_list_command, TmuxSessionInfo};

#[cfg(test)]
mod tests;

/// 호스트를 다시 찾지 않으면 맞출 기회가 없다 — 오래된 것부터 버린다.
const CAP: usize = 256;

const QUERY_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunEntry {
    pub alias: String,
    pub name: String,
    pub folder: String,
    /// `None` = 셸.
    #[serde(default)]
    pub agent: Option<String>,
    pub stream: String,
    /// 밀리초.
    pub created_at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct RunsFile {
    #[serde(default)]
    pub sessions: Vec<RunEntry>,
}

fn same_alias(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim())
}

/// 끝 `/` 만 무시한다 — 프로젝트 · 워크트리 경로는 앱이 같은 글자로 넘긴다.
pub(crate) fn same_folder(a: &str, b: &str) -> bool {
    let k = |s: &str| {
        let t = s.trim();
        let u = t.trim_end_matches('/');
        if u.is_empty() { t.to_string() } else { u.to_string() }
    };
    k(a) == k(b)
}

/// 같은 호스트 · 같은 이름은 하나만 — 새 것이 옛 것을 갈아 치운다(서버에서 끝난 뒤 같은 번호가 다시 쓰였다).
pub(crate) fn add(file: &mut RunsFile, entry: RunEntry) {
    file.sessions
        .retain(|e| !(same_alias(&e.alias, &entry.alias) && e.name == entry.name));
    file.sessions.push(entry);
    if file.sessions.len() > CAP {
        file.sessions.sort_by_key(|e| e.created_at);
        let over = file.sessions.len() - CAP;
        file.sessions.drain(..over);
    }
}

pub(crate) fn remove(file: &mut RunsFile, alias: &str, name: &str) -> bool {
    let before = file.sessions.len();
    file.sessions
        .retain(|e| !(same_alias(&e.alias, alias) && e.name == name));
    file.sessions.len() != before
}

/// `on_server` 는 그 호스트의 **전체** 목록이다 — 폴더를 가리지 않고 그 호스트의 사라진 이름을 지운다.
pub(crate) fn reconcile(file: &mut RunsFile, alias: &str, on_server: &[TmuxSessionInfo]) -> bool {
    let before = file.sessions.len();
    file.sessions.retain(|e| {
        !same_alias(&e.alias, alias) || on_server.iter().any(|s| s.name == e.name)
    });
    file.sessions.len() != before
}

/// 최신순.
pub(crate) fn rows_for(file: &RunsFile, alias: &str, folder: &str) -> Vec<RunEntry> {
    let mut out: Vec<RunEntry> = file
        .sessions
        .iter()
        .filter(|e| same_alias(&e.alias, alias) && same_folder(&e.folder, folder))
        .cloned()
        .collect();
    out.sort_by_key(|e| std::cmp::Reverse(e.created_at));
    out
}

pub(crate) fn find<'a>(file: &'a RunsFile, alias: &str, name: &str) -> Option<&'a RunEntry> {
    file.sessions
        .iter()
        .find(|e| same_alias(&e.alias, alias) && e.name == name)
}

// ---------------------------------------------------------------------------
// 파일
// ---------------------------------------------------------------------------

fn path() -> Option<PathBuf> {
    Some(crate::instance::data_root()?.join("tmux-sessions.json"))
}

/// 읽고-고치고-쓰는 한 벌을 한 번에 하나만.
static FILE_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn load_file(path: &Path) -> RunsFile {
    match load_at(path) {
        Ok(Some(raw)) => serde_json::from_str(&raw).unwrap_or_else(|e| {
            eprintln!("[aynx] tmux-sessions.json 을 읽지 못해 빈 장부로 봅니다: {e}");
            RunsFile::default()
        }),
        Ok(None) => RunsFile::default(),
        Err(e) => {
            eprintln!("[aynx] {e}");
            RunsFile::default()
        }
    }
}

fn write_file(path: &Path, file: &RunsFile) {
    match serde_json::to_string_pretty(file) {
        Ok(json) => {
            if let Err(e) = save_at(path, &json) {
                eprintln!("[aynx] tmux-sessions.json 을 쓰지 못했습니다: {e}");
            }
        }
        Err(e) => eprintln!("[aynx] tmux-sessions.json 을 만들지 못했습니다: {e}"),
    }
}

/// 디스크를 만진다 — 블로킹 풀에서 부른다.
fn edit<T>(f: impl FnOnce(&mut RunsFile) -> (bool, T)) -> Option<T> {
    let p = path()?;
    let _guard = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut file = load_file(&p);
    let (changed, out) = f(&mut file);
    if changed {
        write_file(&p, &file);
    }
    Some(out)
}

fn read() -> RunsFile {
    let Some(p) = path() else {
        return RunsFile::default();
    };
    let _guard = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load_file(&p)
}

/// 열기를 붙잡지 않는다 — 블로킹 풀에 던지고 잊는다.
pub(crate) fn note_created(entry: RunEntry) {
    tokio::task::spawn_blocking(move || {
        edit(|f| {
            add(f, entry);
            (true, ())
        });
    });
}

pub(crate) async fn forget(alias: String, name: String) {
    let _ = tokio::task::spawn_blocking(move || edit(|f| (remove(f, &alias, &name), ()))).await;
}

pub(crate) async fn lookup(alias: String, name: String) -> Option<RunEntry> {
    tokio::task::spawn_blocking(move || find(&read(), &alias, &name).cloned())
        .await
        .ok()
        .flatten()
}

// ---------------------------------------------------------------------------
// 열기의 문 — 붙기만
// ---------------------------------------------------------------------------

/// `=` 접두는 정확 일치다(`tmux_kill_command` 와 같다) — `api` 를 물었는데 `api-old` 가 답하면 안 된다.
pub(crate) fn has_session_command(name: &str) -> String {
    debug_assert!(safe_tmux_target(name).is_some(), "tmux 세션 이름이 잠금 규칙을 어겼습니다: {name}");
    format!("tmux has-session -t {}", sh_quote(&format!("={name}")))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Exists {
    Yes,
    /// 세션 · tmux 서버 · tmux 가 없다.
    No,
    /// 물어보지 못했다(시한 · exec 거절).
    Unknown,
}

pub(crate) fn exists_of(exit_code: Option<i64>,timed_out: bool, error: bool) -> Exists {
    if timed_out || error {
        return Exists::Unknown;
    }
    match exit_code {
        Some(0) => Exists::Yes,
        // 1 = 그 세션 · tmux 서버가 없다 · 127 = tmux 가 없다
        Some(1) | Some(127) => Exists::No,
        _ => Exists::Unknown,
    }
}

pub(crate) async fn session_exists(handle: crate::ssh::SessionHandle, name: &str) -> Exists {
    let out = run_exec(
        handle,
        has_session_command(name),
        QUERY_TIMEOUT,
        Arc::new(AtomicBool::new(false)),
    )
    .await;
    exists_of(out.exit_code, out.timed_out, out.error.is_some())
}

// ---------------------------------------------------------------------------
// 시작 화면의 목록 — 서버 op `tmux_runs`
// ---------------------------------------------------------------------------

/// 화면에 보이는 칩과 같은 낱말 — `unchecked` 는 접속이 없어 장부만 보고 낸 줄이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RunState {
    Idle,
    App,
    Attached,
    Unchecked,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunRow {
    pub name: String,
    pub folder: String,
    pub agent: Option<String>,
    pub stream: String,
    pub created_at: u64,
    pub state: RunState,
    /// 칩에 보이는 수 — 앱 밖 클라이언트.
    pub clients: u32,
    /// 끄기 확인 글(`tmuxKillPrompt`)의 재료 — 확인 전이면 0.
    pub attached: u32,
    pub windows: u32,
    /// 이 세션에 붙은 이 앱 타일들의 스트림 — 화면이 그 타일로 간다.
    pub app_streams: Vec<String>,
    /// 기록된 스트림을 쥔 세션이 세션 코어에 없다 — 이어받을 수 있다.
    pub stream_free: bool,
}

/// `on_server` 가 `None` 이면 확인 전 · `app` 은 (tmux 이름, 그 타일의 스트림).
pub(crate) fn build_rows(
    rows: Vec<RunEntry>,
    on_server: Option<&[TmuxSessionInfo]>,
    app: &[(String, String)],
    held: impl Fn(&str) -> bool,
) -> Vec<RunRow> {
    rows.into_iter()
        .filter_map(|e| {
            let app_streams: Vec<String> = app
                .iter()
                .filter(|(name, _)| *name == e.name)
                .map(|(_, s)| s.clone())
                .collect();
            let (state, clients, attached, windows) = match on_server {
                // 다른 창의 타일이 붙어 있으면 확인 없이도 살아 있다
                None if !app_streams.is_empty() => (RunState::App, 0, 0, 0),
                None => (RunState::Unchecked, 0, 0, 0),
                Some(list) => {
                    let info = list.iter().find(|s| s.name == e.name)?;
                    let outside = info.attached.saturating_sub(app_streams.len() as u32);
                    let state = if !app_streams.is_empty() {
                        RunState::App
                    } else if info.attached > 0 {
                        RunState::Attached
                    } else {
                        RunState::Idle
                    };
                    (state, outside, info.attached, info.windows)
                }
            };
            let stream_free = !held(&e.stream);
            Some(RunRow {
                name: e.name,
                folder: e.folder,
                agent: e.agent,
                stream: e.stream,
                created_at: e.created_at,
                state,
                clients,
                attached,
                windows,
                app_streams,
                stream_free,
            })
        })
        .collect()
}

/// 그 호스트의 산 타일 세션 중 tmux 에 붙은 것 — (세션 번호, tmux 이름). 줄 = (번호, 별칭, 타일이고 닫히지 않았나, tmux 이름).
pub(crate) fn tmux_tiles_of<'a>(
    alias: &str,
    sessions: impl IntoIterator<Item = (u32, &'a str, bool, Option<&'a str>)>,
) -> Vec<(u32, String)> {
    sessions
        .into_iter()
        .filter(|(_, a, live, _)| *live && same_alias(a, alias))
        .filter_map(|(id, _, _, tmux)| tmux.map(|t| (id, t.to_string())))
        .collect()
}

/// `names` = 이 앱 타일 하나마다 그 타일이 붙은 tmux 이름 하나([`app_tiles`]).
pub(crate) fn count_app_tiles(list: &mut [TmuxSessionInfo], names: &[String]) {
    for s in list.iter_mut() {
        s.app_tiles = names.iter().filter(|n| **n == s.name).count() as u32;
    }
}

/// 그 호스트에 붙은 이 앱 타일들의 (tmux 이름, 스트림) — 다른 창의 타일도 든다. 시작 화면 목록과 타일 머리줄 tmux 메뉴의 끄기 확인이 함께 쓴다.
pub(crate) fn app_tiles(alias: &str) -> Vec<(String, String)> {
    // 잠금 순서(코어 → 표)를 지키려고 표에서 (id, 이름)만 꺼내 놓고 코어를 본다.
    let attached = {
        let m = crate::ssh::table().0.lock().unwrap();
        tmux_tiles_of(
            alias,
            m.iter().map(|(id, s)| {
                (*id, s.alias.as_str(), s.shell.is_some() && !s.handle.is_closed(), s.tmux.as_deref())
            }),
        )
    };
    let core = crate::session_core::core();
    attached
        .into_iter()
        .filter_map(|(id, name)| core.stream_of(crate::session_core::Kind::Ssh, id).map(|s| (name, s)))
        .collect()
}

/// 새 접속을 열지 않는다 — `session` 이 그 호스트의 살아 있는 타일일 때만 서버에 묻는다(프런트 `liveSessionFor`).
/// `chats` 는 그 폴더에 남은 원격 채팅 실행(채팅 타일 장부만 — 원격에 묻지 않는다).
pub(crate) async fn runs(alias: String, folder: String, session: Option<u32>) -> Value {
    let (a, f) = (alias.clone(), folder.clone());
    let (rows, chats) = tokio::task::spawn_blocking(move || (rows_for(&read(), &a, &f), crate::server::chat_tile::remote_runs(&a, &f)))
        .await
        .unwrap_or_default();
    if rows.is_empty() {
        return json!({ "checked": false, "rows": [], "chats": chats });
    }
    let handle = session.and_then(|id| {
        let m = crate::ssh::table().0.lock().unwrap();
        m.get(&id)
            .filter(|s| s.shell.is_some() && same_alias(&s.alias, &alias))
            .map(|s| Arc::clone(&s.handle))
    });
    let on_server: Option<Vec<TmuxSessionInfo>> = match handle {
        None => None,
        Some(h) => {
            let out = run_exec(h, tmux_list_command(), QUERY_TIMEOUT, Arc::new(AtomicBool::new(false))).await;
            match (out.error.is_some() || out.timed_out, out.exit_code) {
                (false, Some(0)) => Some(parse_tmux_list(&out.stdout)),
                // tmux 서버가 없다 — 세션도 없다
                (false, Some(1)) => Some(Vec::new()),
                _ => None,
            }
        }
    };
    let rows = match &on_server {
        Some(list) => {
            let (a, l) = (alias.clone(), list.clone());
            let _ = tokio::task::spawn_blocking(move || edit(|f| (reconcile(f, &a, &l), ()))).await;
            let names: Vec<&str> = list.iter().map(|s| s.name.as_str()).collect();
            rows.into_iter().filter(|r| names.contains(&r.name.as_str())).collect()
        }
        None => rows,
    };
    let app = app_tiles(&alias);
    let core = crate::session_core::core();
    let out = build_rows(rows, on_server.as_deref(), &app, |s| core.holds_stream(s));
    drop(core);
    json!({ "checked": on_server.is_some(), "rows": out, "chats": chats })
}

// ---------------------------------------------------------------------------
// 원격 터미널 → 채팅 전환 — 서버 op `tmux_switch_facts`
// ---------------------------------------------------------------------------

/// 전환이 그 tmux 세션을 묻지 않고 끝내도 되는지의 재료다. 판정은 프런트 `tmuxSwitchPlan` 하나이고 여기서는 사실만 모은다.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SwitchFacts {
    /// 서버 목록을 읽었다 — 거짓이면 나머지 칸은 뜻이 없다.
    pub checked: bool,
    pub found: bool,
    /// 앱 장부에 있다(앱이 만든 세션).
    pub owned: bool,
    /// `tmux_kill_command` 가 받는 이름.
    pub killable: bool,
    pub attached: u32,
    pub windows: u32,
    /// 이 세션에 붙은 이 앱 타일 수(다른 창 포함).
    pub app_tiles: u32,
}

/// `on_server` 가 `None` 이면 확인 전 · `app_names` 는 이 앱 타일마다 그 타일이 붙은 tmux 이름 하나([`app_tiles`]).
pub(crate) fn switch_facts_of(
    name: &str,
    on_server: Option<&[TmuxSessionInfo]>,
    owned: bool,
    app_names: &[String],
) -> SwitchFacts {
    let killable = crate::ssh::killable_tmux_name(name).is_some();
    let Some(list) = on_server else {
        return SwitchFacts { checked: false, found: false, owned: false, killable, attached: 0, windows: 0, app_tiles: 0 };
    };
    let info = list.iter().find(|s| s.name == name);
    SwitchFacts {
        checked: true,
        found: info.is_some(),
        owned,
        killable,
        attached: info.map_or(0, |s| s.attached),
        windows: info.map_or(0, |s| s.windows),
        app_tiles: app_names.iter().filter(|n| *n == name).count() as u32,
    }
}

/// 새 접속을 열지 않는다 — `session` 이 산 타일 세션일 때만 그 전송로로 `tmux ls` 하나를 묻는다. 장부는 읽기만 한다.
pub(crate) async fn switch_facts(session: u32, name: String) -> Value {
    let unchecked = || serde_json::to_value(switch_facts_of(&name, None, false, &[])).unwrap_or(Value::Null);
    if safe_tmux_target(&name).is_none() {
        return unchecked();
    }
    let tile = {
        let m = crate::ssh::table().0.lock().unwrap();
        m.get(&session)
            .filter(|s| s.shell.is_some() && !s.handle.is_closed())
            .map(|s| (s.alias.clone(), Arc::clone(&s.handle)))
    };
    let Some((alias, handle)) = tile else {
        return unchecked();
    };
    let out = run_exec(handle, tmux_list_command(), QUERY_TIMEOUT, Arc::new(AtomicBool::new(false))).await;
    let on_server = match (out.error.is_some() || out.timed_out, out.exit_code) {
        (false, Some(0)) => Some(parse_tmux_list(&out.stdout)),
        // tmux 서버가 없다 — 세션도 없다
        (false, Some(1)) => Some(Vec::new()),
        _ => None,
    };
    let owned = on_server.is_some() && lookup(alias.clone(), name.clone()).await.is_some();
    let app_names: Vec<String> = app_tiles(&alias).into_iter().map(|(n, _)| n).collect();
    serde_json::to_value(switch_facts_of(&name, on_server.as_deref(), owned, &app_names)).unwrap_or(Value::Null)
}
