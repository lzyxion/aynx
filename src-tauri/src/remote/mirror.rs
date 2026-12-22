//! 메인 PC 화면 배치 거울 — 원격 창은 메인 PC 주 창의 워크스페이스들을 그대로 그린다(어느 것을 볼지는 원격 창 몫 · 메인 PC 화면은 움직이지 않는다).
//!
//! 불변식:
//! - 쓰는 쪽은 메인 PC 주 창 하나(라벨 `main`) — 다른 창이 부르면 거절하고, 원격 분류도 메인 PC 전용(`deny::HOME_ONLY`)이다. 원격이 가짜 배치를
//!   다른 원격에 흘리지 못하게.
//! - 스냅숏은 프런트가 허용 칸만 걸러 만든다(`src/lib/mirror/snapshot.ts` — 1회용 실행 재료는 싣지 않는다). 여기서는 모양을 보지 않고 크기 상한만 지킨다.
//! - 주 창이 부서지면 스냅숏을 비우고 `null` 을 방송한다. 주 창 리로드는 비우지 않는다 — 새 페이지가 곧 다시 올린다(원격이 깜빡이지 않게).
//! - 방송은 원격 창(`remote-*`)만 겨눈다.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use tokio::sync::oneshot;

use super::windows::is_remote_label;
use crate::side_chat::event::{model_ok, tier_ok, uuid_ok, word_ok};

/// 몸은 스냅숏(없으면 `null`).
pub(crate) const MIRROR_EVENT: &str = "mirror-layout";

/// 직렬화 바이트. 넘으면 거절(원격은 옛 장을 그대로 본다).
pub(crate) const MAX_BYTES: usize = 2 * 1024 * 1024;

const PUBLISHER: &str = "main";

static LATEST: Mutex<Option<Value>> = Mutex::new(None);

fn latest() -> std::sync::MutexGuard<'static, Option<Value>> {
    LATEST.lock().unwrap_or_else(|e| e.into_inner())
}

/// 순수. 주 창만, 객체만, 상한 안에서.
pub(crate) fn admit(label: &str, snapshot: &Value, bytes: usize) -> Result<(), String> {
    if label != PUBLISHER {
        return Err(format!("[mirror-publisher] only the home main window publishes the layout (got {label})"));
    }
    if !snapshot.is_object() {
        return Err("[mirror-shape] snapshot must be an object".into());
    }
    if bytes > MAX_BYTES {
        return Err(format!("[mirror-too-large] {bytes} bytes > {MAX_BYTES}"));
    }
    Ok(())
}

fn broadcast(app: &AppHandle, body: &Value) {
    let _ = app.emit_filter(MIRROR_EVENT, body.clone(), |t| match t {
        EventTarget::Window { label } | EventTarget::Webview { label } | EventTarget::WebviewWindow { label } => {
            is_remote_label(label)
        }
        _ => false,
    });
}

/// 주 창 말고는 거절(원격은 `deny::HOME_ONLY`).
#[tauri::command]
pub async fn mirror_publish(app: AppHandle, window: tauri::Window, snapshot: Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(&snapshot).map(|v| v.len()).unwrap_or(usize::MAX);
    admit(window.label(), &snapshot, bytes)?;
    if latest().replace(snapshot.clone()).is_none() {
        super::tally::forget_all();
    }
    broadcast(&app, &snapshot);
    super::alerts::status_soon();
    Ok(())
}

/// 폰 알림 길의 상시 알림 수(`alerts::count_views`). 주 창이 없으면 `None` — 그때는 `tally.rs` 가 서버 표에서 센다.
pub(crate) fn counts() -> Option<super::alerts::Counts> {
    super::alerts::count_views(latest().as_ref())
}

/// 주 창이 거울을 올려 두었다.
pub(crate) fn has_snapshot() -> bool {
    latest().is_some()
}

/// 메인 PC 주 창이 없으면(트레이) `null` — 그때 원격은 `workspaces.json` 을 읽는다.
#[tauri::command]
pub async fn mirror_get() -> Option<Value> {
    latest().clone()
}

/// 주 창이 부서졌다 — 스냅숏을 비우고 원격에 `null` 을 알린다. 기다리던 배치 요청은 "주 창 없음" 으로 끝낸다.
pub(crate) fn main_window_gone(app: &AppHandle, label: &str) {
    if label != PUBLISHER {
        return;
    }
    inbox().take();
    pending().clear();
    if latest().take().is_some() {
        super::tally::forget_all();
        broadcast(app, &Value::Null);
        super::alerts::status_soon();
    }
}

// ── 원격의 배치 바꾸기 요청 ──
//
// 원격 창은 제 탭을 바꾸지 않는다 — [`mirror_request`] 로 요청하고, GUI 는 메인 PC 주 창에만 연 채널로 넘긴다(원격 창이 `listen_any` 로
// 엿들을 수 있는 이벤트를 쓰지 않는다). 쓰기 주인은 늘 주 창 하나다.
// - 종류는 [`LayoutRequest`] 로 고정(모르는 종류 · 칸은 거절 — 프런트 `src/lib/mirror/request.ts` 의 `LAYOUT_OPS` 와 짝).
// - 주 창이 없으면 `[mirror-no-home]` — 주 창을 몰래 띄우지 않는다.
// - 레이아웃 조작은 재확인 대상이 아니다(권한 B). 세션을 끝내는 닫기의 확인은 요청한 원격 쪽이 묻는다.

/// 새 타일 명세(쿼리 초안 포함)까지.
pub(crate) const REQUEST_MAX_BYTES: usize = 256 * 1024;
pub(crate) const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);
// 채팅 닫기만으로 서버가 CLI 종료를 최대 10초 기다린다. 전환은 세션 서버 IPC 응답도 기다린다.
const SWITCH_REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
/// 원격 창마다 이 시간에 [`RATE_MAX`] 개.
pub(crate) const RATE_WINDOW: Duration = Duration::from_secs(1);
pub(crate) const RATE_MAX: usize = 10;
/// 모든 원격 합.
pub(crate) const MAX_PENDING: usize = 32;
/// 프런트 `mirror/request.ts` 와 같은 값.
const MAX_KEY: usize = 256;
const MAX_NAME: usize = 200;
const MAX_TABS: usize = 64;
const MAX_PATH: usize = 4096;
const MAX_TREE_DEPTH: usize = 16;
const MAX_TREE_LEAVES: usize = 16;
/// 프런트 `session/spec.ts` 의 `FILE_ZOOM_MAX` 와 같은 값.
const FILE_ZOOM_MAX: u32 = 4;
/// 프런트 `session/spec.ts` 의 쿼리 탭 상한과 같은 값(글 길이는 JS `length` 처럼 UTF-16 단위로 잰다).
const QUERY_SCRIPTS_MAX: usize = 20;
const QUERY_SCRIPT_N_MAX: u32 = 9999;
const QUERY_SCRIPT_TITLE_MAX: usize = 60;
const QUERY_DRAFT_MAX: usize = 32 * 1024;
const QUERY_DATA_NAME_MAX: usize = 512;
const QUERY_DATA_WHERE_MAX: usize = 4096;
const QUERY_DATA_KINDS: &[&str] = &["table", "view", "matview", "foreign", "partition"];
const QUERY_LIST_KINDS: &[&str] = &["table", "view", "matview", "foreign", "function", "procedure", "sequence", "type"];
/// `queryTabs` 만의 몸 상한 — 초안 스무 개가 한도까지 차도(UTF-8 3바이트 글자) 들어가게. 다른 op 는 [`REQUEST_MAX_BYTES`].
pub(crate) const QUERY_TABS_MAX_BYTES: usize = 2 * 1024 * 1024 + 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SplitDir {
    Row,
    Col,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Side {
    Before,
    After,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum FocusDir {
    Left,
    Right,
    Up,
    Down,
}

type Pane = Map<String, Value>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum MirrorNode {
    Leaf { pane: Pane },
    Split {
        dir: SplitDir,
        ratio: f64,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        px: Option<f64>,
        a: Box<MirrorNode>,
        b: Box<MirrorNode>,
    },
}

fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// 프런트 `QueryScript`(`session/spec.ts`)와 같은 모양 — 쿼리 탭 · 데이터 탭 · 객체 목록 탭 중 하나.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct QueryScript {
    n: u32,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    sql: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    data: Option<QueryDataRef>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    list: Option<QueryListRef>,
}

/// 프런트 `QueryDataTab` — 저장되는 칸(`where` · `sort` · `pageSize`)까지 같다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct QueryDataRef {
    kind: String,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    schema: Option<String>,
    name: String,
    #[serde(default, rename = "where", deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    filter: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    sort: Option<QuerySort>,
    #[serde(default, rename = "pageSize", deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    page_size: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct QuerySort {
    col: String,
    dir: SortDir,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SortDir {
    Asc,
    Desc,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct QueryListRef {
    schema: String,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
}

fn utf16_le(s: &str, max: usize) -> bool {
    s.encode_utf16().count() <= max
}

fn db_name_ok(s: &str) -> bool {
    !s.is_empty() && utf16_le(s, QUERY_DATA_NAME_MAX)
}

impl QueryScript {
    fn ok(&self) -> bool {
        (1..=QUERY_SCRIPT_N_MAX).contains(&self.n)
            && !(self.data.is_some() && self.list.is_some())
            && self.title.as_deref().is_none_or(|t| utf16_le(t, QUERY_SCRIPT_TITLE_MAX))
            && self.sql.as_deref().is_none_or(|s| utf16_le(s, QUERY_DRAFT_MAX))
            && self.data.as_ref().is_none_or(|d| {
                QUERY_DATA_KINDS.contains(&d.kind.as_str())
                    && db_name_ok(&d.name)
                    && d.schema.as_deref().is_none_or(db_name_ok)
                    && d.filter.as_deref().is_none_or(|w| utf16_le(w, QUERY_DATA_WHERE_MAX))
                    && d.sort.as_ref().is_none_or(|s| db_name_ok(&s.col))
                    && d.page_size.is_none_or(|p| matches!(p, 500 | 1000))
            })
            && self.list.as_ref().is_none_or(|l| {
                db_name_ok(&l.schema) && l.kind.as_deref().is_none_or(|k| QUERY_LIST_KINDS.contains(&k))
            })
    }
}

/// 빈 목록 · 목록에 없는 `active` 는 받는다 — 프런트 `parseQueryTabs` 와 같은 폭이고 주 창의 `canonQueryTabs` 가 맞춘다.
fn query_tabs_ok(scripts: &[QueryScript]) -> bool {
    let mut seen = std::collections::HashSet::new();
    scripts.len() <= QUERY_SCRIPTS_MAX && scripts.iter().all(|s| s.ok() && seen.insert(s.n))
}

/// 프런트 `LayoutRequest` 와 같은 모양. 비어 있을 수 있는 칸은 없으면 싣지 않는다 — `before` · `name`(tmux) 의 `null` 은 뜻이 있어 그대로 싣는다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum LayoutRequest {
    NewTab {
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        pane: Option<Pane>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        root: Option<MirrorNode>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, rename = "projectFolder", skip_serializing_if = "Option::is_none")]
        project_folder: Option<String>,
        #[serde(default, rename = "projectId", skip_serializing_if = "Option::is_none")]
        project_id: Option<String>,
        /// 메인 PC 가 보는 것과 다르면 주 창은 넣기만 하고 화면을 옮기지 않는다.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        workspace: Option<String>,
    },
    OpenPane {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tab: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        near: Option<String>,
        pane: Pane,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, rename = "projectId", skip_serializing_if = "Option::is_none")]
        project_id: Option<String>,
    },
    OpenBeside {
        tile: String,
        pane: Pane,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        dir: Option<SplitDir>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        side: Option<Side>,
    },
    ReplaceTile {
        tile: String,
        pane: Pane,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
    },
    ReplaceTree {
        tile: String,
        root: MirrorNode,
        #[serde(default, rename = "loneName", deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        lone_name: Option<String>,
    },
    Split {
        tile: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        dir: Option<SplitDir>,
    },
    TmuxTile {
        tile: String,
        name: Option<String>,
    },
    CloseTile {
        tile: String,
    },
    CloseTabs {
        tabs: Vec<String>,
    },
    RenameTab {
        tab: String,
        name: String,
    },
    ReorderTab {
        tab: String,
        before: Option<String>,
    },
    MoveTile {
        tile: String,
        target: String,
        dir: SplitDir,
        side: Side,
        /// 보던 탭을 그대로 둔다 — `true` 만 뜻이 있다.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stay: Option<bool>,
    },
    PromoteTile {
        tile: String,
        before: Option<String>,
    },
    MergeTab {
        tab: String,
        target: String,
        dir: SplitDir,
        side: Side,
    },
    SwapTile {
        tile: String,
        dir: FocusDir,
    },
    ExpandTile {
        tile: String,
        dir: FocusDir,
    },
    /// 파일 타일의 보기 설정 — 화면을 옮기지 않는다.
    FileUi {
        tile: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        view: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        zoom: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        places: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        preview: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
    },
    /// 채팅 타일의 자리 · 포커스는 그대로. 그 사이 다른 대화로 바뀌었으면 거절한다.
    ReplaceChat {
        tile: String,
        #[serde(rename = "expectedChatId")]
        expected_chat_id: String,
        chat: Map<String, Value>,
    },
    /// 타일의 모양을 바꾸면서 같은 대화를 재개한다. 기대값은 메인 PC 가 현재 타일과 대조한다.
    SwitchTile {
        tile: String,
        #[serde(rename = "expectedCli")]
        expected_cli: String,
        #[serde(rename = "expectedConv")]
        expected_conv: String,
        #[serde(rename = "expectedStream")]
        expected_stream: String,
    },
    /// 쿼리 타일의 편집기 탭 · 초안 — 원격 창이 글을 치는 동안 약 0.8초마다 온다. 화면을 옮기지 않는다.
    QueryTabs {
        tile: String,
        scripts: Vec<QueryScript>,
        active: u32,
    },
}

fn key_ok(k: &str) -> bool {
    !k.is_empty() && k.len() <= MAX_KEY && (k.starts_with("k:") || k.starts_with("i:"))
}

fn text_ok(s: &Option<String>, max: usize) -> bool {
    s.as_ref().is_none_or(|s| s.chars().count() <= max)
}

fn pane_ok(p: &Pane) -> bool {
    p.get("kind").and_then(Value::as_str).is_some_and(|k| !k.is_empty() && k.len() <= 32)
}

impl MirrorNode {
    fn check(&self, depth: usize, leaves: &mut usize) -> bool {
        if depth > MAX_TREE_DEPTH {
            return false;
        }
        match self {
            Self::Leaf { pane } => {
                *leaves += 1;
                // 프런트 `requestPane` 이 내보내는 칸과 같다. 창 쪽 id 와 실행 중 상태는 받지 않는다.
                *leaves <= MAX_TREE_LEAVES && pane_ok(pane) && pane.keys().all(|k| matches!(k.as_str(),
                    "id" | "kind" | "alias" | "adhoc" | "sourcePaneId" | "path" | "fileView" | "fileZoom" |
                    "filePlaces" | "filePreview" | "fileHidden" | "docMode" | "docOutline" | "docFiles" |
                    "docEditView" | "docSplit" | "docZoom" | "docPreview" | "shell" | "tmux" | "scrollback" |
                    "noTmux" | "forceTmux" | "startProject" | "branchGraph" | "diff" | "run" | "producer" |
                    "chat" | "agentLink" | "query" | "cwd" | "autorun" | "injectMcpToken"
                ))
            }
            Self::Split { ratio, px, a, b, .. } => {
                (0.05..=0.95).contains(ratio) && px.is_none_or(|p| p.is_finite() && p != 0.0)
                    && a.check(depth + 1, leaves) && b.check(depth + 1, leaves)
            }
        }
    }
}

fn chat_id_ok(id: &str) -> bool {
    id.strip_prefix("ct-").is_some_and(|uuid| uuid.len() == 36 && uuid_ok(uuid) && !uuid.bytes().any(|b| b.is_ascii_uppercase()))
}

fn chat_conv_ok(s: &str) -> bool {
    (8..=80).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// `chat-tile/spec.ts` 의 명세와 같은 칸. 거울 요청에서는 틀린 값과 모르는 칸을 거절한다.
fn chat_ok(chat: &Map<String, Value>, expected: &str) -> bool {
    let field = |k: &str| chat.get(k).and_then(Value::as_str);
    let Some(cli @ ("claude" | "codex" | "agy")) = field("cli") else { return false };
    field("chatId").is_some_and(|id| id != expected && chat_id_ok(id))
        && field("model").is_some_and(model_ok)
        && field("effort").is_some_and(model_ok)
        && field("cwd").is_some_and(|s| s.encode_utf16().count() <= MAX_PATH)
        && !(chat.contains_key("conv") && chat.contains_key("forkFrom"))
        && chat.iter().all(|(k, v)| match k.as_str() {
            "chatId" | "cli" | "model" | "effort" | "cwd" => true,
            "conv" => v.as_str().is_some_and(chat_conv_ok),
            "forkFrom" => v.as_str().is_some_and(chat_conv_ok),
            // agy 포크(ACP `session/fork`)는 자를 자리가 없다
            "forkAt" => cli != "agy" && chat.contains_key("forkFrom") && v.as_str().is_some_and(uuid_ok),
            "permMode" => match cli {
                "codex" => matches!(v.as_str(), Some("auto" | "autoReview" | "fullAccess" | "readOnly" | "plan")),
                _ => matches!(v.as_str(), Some("default" | "acceptEdits" | "plan" | "auto")),
            },
            "collabMode" => cli == "codex" && matches!(v.as_str(), Some("default" | "plan")),
            "tier" => cli == "codex" && v.as_str().is_some_and(tier_ok),
            "seen" => v.as_object().is_some_and(|seen| {
                seen.get("model").and_then(Value::as_str).is_some_and(word_ok)
                    && seen.iter().all(|(k, v)| (k == "model" || k == "effort") && v.as_str().is_some_and(word_ok))
            }),
            _ => false,
        })
}

impl LayoutRequest {
    fn check(&self) -> bool {
        use LayoutRequest::*;
        match self {
            NewTab { pane, root, title, project_folder, project_id, workspace } => {
                (pane.is_none() || root.is_none())
                    && pane.as_ref().is_none_or(pane_ok)
                    && root.as_ref().is_none_or(|r| r.check(1, &mut 0))
                    && text_ok(title, MAX_NAME)
                    && text_ok(project_folder, MAX_PATH)
                    && text_ok(project_id, MAX_KEY)
                    && workspace.as_deref().is_none_or(|w| !w.is_empty() && w.len() <= MAX_KEY)
            }
            OpenPane { tab, near, pane, title, project_id } => {
                tab.as_deref().is_none_or(key_ok)
                    && near.as_deref().is_none_or(key_ok)
                    && pane_ok(pane)
                    && text_ok(title, MAX_NAME)
                    && text_ok(project_id, MAX_KEY)
            }
            OpenBeside { tile, pane, .. } => key_ok(tile) && pane_ok(pane),
            ReplaceTile { tile, pane, title } => key_ok(tile) && pane_ok(pane) && text_ok(title, MAX_NAME),
            ReplaceTree { tile, root, lone_name } => {
                key_ok(tile) && tile.len() > 2 && root.check(1, &mut 0) && text_ok(lone_name, MAX_NAME)
            }
            Split { tile, .. } | CloseTile { tile } | SwapTile { tile, .. } | ExpandTile { tile, .. } => key_ok(tile),
            TmuxTile { tile, name } => key_ok(tile) && text_ok(name, MAX_NAME),
            CloseTabs { tabs } => !tabs.is_empty() && tabs.len() <= MAX_TABS && tabs.iter().all(|t| key_ok(t)),
            RenameTab { tab, name } => key_ok(tab) && name.chars().count() <= MAX_NAME,
            ReorderTab { tab, before } => key_ok(tab) && before.as_deref().is_none_or(key_ok),
            PromoteTile { tile, before } => key_ok(tile) && before.as_deref().is_none_or(key_ok),
            MoveTile { tile, target, stay, .. } => key_ok(tile) && key_ok(target) && stay.is_none_or(|s| s),
            MergeTab { tab, target, .. } => key_ok(tab) && key_ok(target),
            FileUi { tile, view, zoom, places, preview, hidden } => {
                key_ok(tile)
                    && view.as_deref().is_none_or(|v| matches!(v, "icons" | "compact" | "details"))
                    && zoom.is_none_or(|z| z <= FILE_ZOOM_MAX)
                    && (view.is_some() || zoom.is_some() || places.is_some() || preview.is_some() || hidden.is_some())
            }
            ReplaceChat { tile, expected_chat_id, chat } => {
                key_ok(tile) && tile.len() > 2 && chat_id_ok(expected_chat_id) && chat_ok(chat, expected_chat_id)
            }
            SwitchTile { tile, expected_cli, expected_conv, expected_stream } => {
                key_ok(tile) && tile.len() > 2 && matches!(expected_cli.as_str(), "claude" | "codex" | "agy")
                    && chat_conv_ok(expected_conv) && expected_stream.len() <= MAX_KEY
            }
            QueryTabs { tile, scripts, .. } => key_ok(tile) && tile.len() > 2 && query_tabs_ok(scripts),
        }
    }
}

/// 몸 상한 — `queryTabs` 만 초안이 실려 넓다.
fn max_bytes_of(request: &Value) -> usize {
    if request.get("op").and_then(Value::as_str) == Some("queryTabs") {
        QUERY_TABS_MAX_BYTES
    } else {
        REQUEST_MAX_BYTES
    }
}

/// 순수. 원격 창만 · 상한 안 · 허용 목록의 모양.
pub(crate) fn parse_request(label: &str, request: &Value, bytes: usize) -> Result<LayoutRequest, String> {
    if !is_remote_label(label) {
        return Err(format!("[mirror-requester] only remote windows send layout requests (got {label})"));
    }
    let max = max_bytes_of(request);
    if bytes > max {
        return Err(format!("[mirror-invalid] {bytes} bytes > {max}"));
    }
    let req: LayoutRequest =
        serde_json::from_value(request.clone()).map_err(|e| format!("[mirror-invalid] {e}"))?;
    if !req.check() {
        return Err("[mirror-invalid] bad field".into());
    }
    Ok(req)
}

#[derive(Default)]
pub(crate) struct Rate {
    hits: HashMap<String, VecDeque<Instant>>,
}

impl Rate {
    pub(crate) fn admit(&mut self, label: &str, now: Instant) -> bool {
        // 원격 창은 세대마다 새 라벨이라 오래된 줄은 가끔 걷는다.
        if self.hits.len() > 64 {
            self.hits.retain(|_, q| q.back().is_some_and(|t| now.duration_since(*t) < RATE_WINDOW));
        }
        let q = self.hits.entry(label.to_string()).or_default();
        while q.front().is_some_and(|t| now.duration_since(*t) >= RATE_WINDOW) {
            q.pop_front();
        }
        if q.len() >= RATE_MAX {
            return false;
        }
        q.push_back(now);
        true
    }
}

/// 주 창의 예외 본문(경로 등)은 원격에 싣지 않는다. 원격 창이 이유 코드로 번역한다.
pub(crate) fn respond_error(e: &str) -> String {
    let code = e.strip_prefix("[mirror-").and_then(|s| s.split_once(']')).map(|(code, _)| code);
    match code {
        Some(code) if !code.is_empty() && code.len() <= 40 && code.bytes().all(|c| c.is_ascii_lowercase() || c == b'-') => format!("[mirror-{code}]"),
        _ => "[mirror-invalid]".into(),
    }
}

/// 스웜은 배치 거절 외에 타일 시작 사유도 쓴다. 인자는 요청자가 보낸 멘션 이름만 되돌려 준다.
fn album_error(e: &str, mentions: &Value) -> String {
    let Some((code, detail)) = e.strip_prefix('[').and_then(|s| s.split_once(']')) else {
        return "[album-failed]".into();
    };
    match code {
        "mirror-locked" | "mirror-no-home" | "mirror-missing" | "mirror-invalid" | "mirror-timeout"
        | "remote-not-supported" | "cli-not-supported" | "tile-busy" | "tile-moving" | "plan-mode" | "read-only-mode"
        | "no-usable-artist" | "no-cli-installed" | "not-a-repo" | "conversation-in-use" | "unavailable" | "too-many-runs"
        | "conversation-folder-missing" | "conversation-not-found" | "bad-args"
        | "agy-agent-not-applied" | "agy-producer-unsupported" | "agy-untested-version" | "agy-fork-unsupported" | "branch-pending" => format!("[{code}]"),
        "session-gone" => "[mirror-missing]".into(),
        "unknown-artist" | "ambiguous-artist" => {
            let name = detail.trim();
            if name.chars().count() <= 64 && !name.chars().any(char::is_control) && mentions.as_array().is_some_and(|a| a.iter().any(|m| m == name)) {
                format!("[{code}] {name}")
            } else {
                "[album-failed]".into()
            }
        }
        _ => "[album-failed]".into(),
    }
}

pub(crate) fn device_id_of(label: &str) -> Option<&str> {
    let rest = label.strip_prefix(super::windows::REMOTE_PREFIX)?;
    rest.rsplit_once('-').map(|(id, _)| id).filter(|id| !id.is_empty())
}

type Waiters = HashMap<u64, oneshot::Sender<(Option<String>, Option<Value>)>>;

static INBOX: Mutex<Option<Channel<Value>>> = Mutex::new(None);
static PENDING: LazyLock<Mutex<Waiters>> = LazyLock::new(Default::default);
static RATE: LazyLock<Mutex<Rate>> = LazyLock::new(Default::default);
static NEXT_ID: AtomicU64 = AtomicU64::new(0);

fn inbox() -> std::sync::MutexGuard<'static, Option<Channel<Value>>> {
    INBOX.lock().unwrap_or_else(|e| e.into_inner())
}

fn pending() -> std::sync::MutexGuard<'static, Waiters> {
    PENDING.lock().unwrap_or_else(|e| e.into_inner())
}

fn device_name(app: &AppHandle, label: &str) -> String {
    let Some(id) = device_id_of(label) else { return String::new() };
    app.try_state::<super::Gateway>().map(|g| g.auth.lock().device_name(id)).unwrap_or_default()
}

/// 원격 허용 — 됐으면 `Ok`, 아니면 `[mirror-<사유>] …`(사유 글자는 프런트가 읽는다).
#[tauri::command]
pub async fn mirror_request(app: AppHandle, window: tauri::Window, request: Value) -> Result<(), String> {
    let label = window.label().to_string();
    let bytes = serde_json::to_vec(&request).map(|v| v.len()).unwrap_or(usize::MAX);
    let req = parse_request(&label, &request, bytes)?;
    let timeout = if matches!(req, LayoutRequest::SwitchTile { .. }) { SWITCH_REQUEST_TIMEOUT } else { REQUEST_TIMEOUT };
    let strict = matches!(req, LayoutRequest::ReplaceChat { .. } | LayoutRequest::SwitchTile { .. });
    let body = serde_json::json!({
        "device": device_name(&app, &label),
        "request": serde_json::to_value(&req).map_err(|e| format!("[mirror-invalid] {e}"))?,
    });
    let (error, _) = ask_home(&app, &label, body, timeout, strict).await?;
    error.map_or(Ok(()), |e| Err(respond_error(&e)))
}

/// 일반 mirror_request(ALLOW)의 request 안에서는 이 봉투를 만들 수 없다.
pub(crate) async fn request_album(window: &tauri::Window, input: Value, timeout: Duration) -> Result<Value, String> {
    let mentions = input["mentions"].clone();
    let body = serde_json::json!({ "album": input });
    let (error, result) = ask_home(window.app_handle(), window.label(), body, timeout + REQUEST_TIMEOUT, true).await?;
    if let Some(e) = error {
        return Err(album_error(&e, &mentions));
    }
    result.ok_or_else(|| "[mirror-invalid] missing album result".into())
}

async fn ask_home(app: &AppHandle, label: &str, mut body: Value, timeout: Duration, strict: bool) -> Result<(Option<String>, Option<Value>), String> {
    if !RATE.lock().unwrap_or_else(|e| e.into_inner()).admit(label, Instant::now()) {
        return Err("[mirror-rate] too many layout requests".into());
    }
    if app.get_webview_window(PUBLISHER).is_none() {
        return Err("[mirror-no-home] the home main window is closed".into());
    }
    let Some(channel) = inbox().clone() else {
        return Err("[mirror-no-home] the home main window is not listening".into());
    };
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, rx) = oneshot::channel();
    {
        let mut p = pending();
        if p.len() >= MAX_PENDING {
            return Err("[mirror-busy] too many pending layout requests".into());
        }
        p.insert(id, tx);
    }
    body["id"] = Value::from(id);
    if channel.send(body).is_err() {
        pending().remove(&id);
        return Err("[mirror-no-home] the home main window is not listening".into());
    }
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(reply)) => Ok(reply),
        Ok(Err(_)) if strict => {
            Err("[mirror-timeout] the home main window went away before answering".into())
        }
        Ok(Err(_)) => Err("[mirror-no-home] the home main window went away".into()),
        Err(_) => {
            pending().remove(&id);
            Err("[mirror-timeout] the home main window did not answer".into())
        }
    }
}

/// 메인 PC 전용 — 페이지를 다시 읽으면 새 채널로 갈아 끼운다.
#[tauri::command]
pub async fn mirror_request_inbox(window: tauri::Window, channel: Channel<Value>) -> Result<(), String> {
    if window.label() != PUBLISHER {
        return Err(format!("[mirror-publisher] only the home main window takes layout requests (got {})", window.label()));
    }
    *inbox() = Some(channel);
    Ok(())
}

/// 메인 PC 전용 — `error` 가 없으면 적용됨. 모르는 id(이미 시간 초과)는 조용히 버린다.
#[tauri::command]
pub async fn mirror_respond(window: tauri::Window, id: u64, error: Option<String>, album: Option<Value>) -> Result<(), String> {
    if window.label() != PUBLISHER {
        return Err(format!("[mirror-publisher] only the home main window answers layout requests (got {})", window.label()));
    }
    if let Some(tx) = pending().remove(&id) {
        let _ = tx.send((error, album));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_main_window_publishes() {
        let s = json!({ "v": 1, "tabs": [] });
        assert!(admit("main", &s, 10).is_ok());
        for other in ["tear-3", "aux-1", "remote-abc-1", ""] {
            let e = admit(other, &s, 10).unwrap_err();
            assert!(e.starts_with("[mirror-publisher]"), "{other}: {e}");
        }
    }

    #[test]
    fn shape_and_size_are_bounded() {
        assert!(admit("main", &json!([1, 2]), 5).unwrap_err().starts_with("[mirror-shape]"));
        assert!(admit("main", &Value::Null, 4).unwrap_err().starts_with("[mirror-shape]"));
        let s = json!({});
        assert!(admit("main", &s, MAX_BYTES).is_ok());
        assert!(admit("main", &s, MAX_BYTES + 1).unwrap_err().starts_with("[mirror-too-large]"));
    }

    const R: &str = "remote-ab12-3";

    fn parse(v: Value) -> Result<LayoutRequest, String> {
        let n = serde_json::to_vec(&v).unwrap().len();
        parse_request(R, &v, n)
    }

    #[test]
    fn ordinary_layout_requests_cannot_start_an_album() {
        assert!(parse(json!({ "op": "album", "tile": "k:a" })).is_err());
        assert!(parse(json!({ "op": "newTab", "album": { "tile": "k:a" } })).is_err());
    }

    /// 프런트 `LAYOUT_OPS` 를 소스로 읽어 두 목록이 짝인지 본다.
    fn front_ops() -> Vec<String> {
        let ts = include_str!("../../../src/lib/mirror/request.ts");
        let start = ts.find("export const LAYOUT_OPS = [").expect("LAYOUT_OPS") + "export const LAYOUT_OPS = [".len();
        let end = start + ts[start..].find("] as const").expect("LAYOUT_OPS 끝");
        ts[start..end].split(',').map(|s| s.trim().trim_matches('"').to_string()).filter(|s| !s.is_empty()).collect()
    }

    fn replace_chat() -> Value {
        json!({
            "op": "replaceChat", "tile": "k:a", "expectedChatId": "ct-00000000-0000-4000-8000-000000000001",
            "chat": { "chatId": "ct-00000000-0000-4000-8000-000000000002", "cli": "codex", "cwd": "C:/작업", "model": "", "effort": "high",
                "conv": "conv-12345", "permMode": "readOnly", "collabMode": "plan", "tier": "fast", "seen": { "model": "gpt-5" } },
        })
    }

    fn leaf() -> Value {
        json!({ "type": "leaf", "pane": { "id": "", "kind": "local" } })
    }

    fn split(a: Value, b: Value) -> Value {
        json!({ "type": "split", "dir": "row", "ratio": 0.5, "px": -24.0, "a": a, "b": b })
    }

    #[test]
    fn every_front_op_parses_and_round_trips() {
        let samples = [
            json!({ "op": "newTab" }),
            json!({ "op": "newTab", "pane": { "id": "", "kind": "local", "cwd": "C:/w" }, "title": "t", "projectFolder": "C:/p", "projectId": "p1" }),
            json!({ "op": "newTab", "workspace": "ws-2" }),
            json!({ "op": "newTab", "workspace": "ws-2", "root": split(leaf(), leaf()) }),
            json!({ "op": "openPane", "tab": "k:tab1", "near": "i:pane-2", "pane": { "id": "", "kind": "sftp" } }),
            json!({ "op": "openBeside", "tile": "k:a", "pane": { "id": "", "kind": "local" }, "dir": "row", "side": "before" }),
            json!({ "op": "replaceTile", "tile": "k:a", "pane": { "id": "", "kind": "local" }, "title": "x" }),
            json!({ "op": "replaceTree", "tile": "k:a", "root": split(leaf(), leaf()), "loneName": "group" }),
            json!({ "op": "split", "tile": "k:a", "dir": "col" }),
            json!({ "op": "tmuxTile", "tile": "k:a", "name": null }),
            json!({ "op": "closeTile", "tile": "k:a" }),
            json!({ "op": "closeTabs", "tabs": ["k:t1", "i:tab-3"] }),
            json!({ "op": "renameTab", "tab": "k:t1", "name": "빌드" }),
            json!({ "op": "reorderTab", "tab": "k:t1", "before": null }),
            json!({ "op": "moveTile", "tile": "k:a", "target": "k:b", "dir": "row", "side": "after" }),
            json!({ "op": "moveTile", "tile": "k:a", "target": "k:b", "dir": "row", "side": "after", "stay": true }),
            json!({ "op": "promoteTile", "tile": "k:a", "before": "k:t2" }),
            json!({ "op": "mergeTab", "tab": "k:t1", "target": "k:b", "dir": "col", "side": "before" }),
            json!({ "op": "swapTile", "tile": "k:a", "dir": "left" }),
            json!({ "op": "expandTile", "tile": "k:a", "dir": "down" }),
            json!({ "op": "fileUi", "tile": "k:a", "view": "icons", "zoom": 3, "places": false, "preview": true, "hidden": true }),
            json!({ "op": "fileUi", "tile": "k:a", "hidden": false }),
            replace_chat(),
            json!({
                "op": "replaceChat", "tile": "k:a", "expectedChatId": "ct-00000000-0000-4000-8000-000000000001",
                "chat": { "chatId": "ct-00000000-0000-4000-8000-000000000003", "cli": "claude", "cwd": "C:/작업", "model": "", "effort": "",
                    "forkFrom": "conv-12345" },
            }),
            json!({
                "op": "replaceChat", "tile": "k:a", "expectedChatId": "ct-00000000-0000-4000-8000-000000000001",
                "chat": { "chatId": "ct-00000000-0000-4000-8000-000000000003", "cli": "claude", "cwd": "C:/작업", "model": "", "effort": "",
                    "forkFrom": "conv-12345", "forkAt": "aaaaaaa1-0000-4000-8000-000000000001" },
            }),
            switch_tile(),
            json!({ "op": "switchTile", "tile": "i:pane-2", "expectedCli": "agy", "expectedConv": "conv-12345", "expectedStream": "" }),
            query_tabs(),
            json!({ "op": "queryTabs", "tile": "i:pane-2", "scripts": [{ "n": 1 }], "active": 1 }),
            json!({ "op": "queryTabs", "tile": "k:q", "scripts": [], "active": 2 }),
        ];
        let mut seen: Vec<String> = Vec::new();
        for s in &samples {
            let req = parse(s.clone()).unwrap_or_else(|e| panic!("{s}: {e}"));
            assert_eq!(serde_json::to_value(&req).unwrap(), *s, "{s}");
            seen.push(s["op"].as_str().unwrap().to_string());
        }
        seen.dedup();
        let mut front = front_ops();
        seen.sort();
        front.sort();
        assert_eq!(seen, front, "프런트 LAYOUT_OPS 와 GUI LayoutRequest 가 어긋났다");
    }

    #[test]
    fn unknown_ops_fields_and_shapes_are_refused() {
        for bad in [
            json!({ "op": "runCommand", "tile": "k:a" }),
            json!({ "op": "closeTile" }),
            json!({ "op": "closeTile", "tile": "k:a", "extra": 1 }),
            json!({ "op": "closeTile", "tile": "pane-3" }),
            json!({ "op": "closeTile", "tile": "" }),
            json!({ "op": "closeTabs", "tabs": [] }),
            json!({ "op": "split", "tile": "k:a", "dir": "diag" }),
            json!({ "op": "openPane", "pane": [] }),
            json!({ "op": "openPane", "pane": { "id": "" } }),
            json!({ "op": "renameTab", "tab": "k:t", "name": "x".repeat(201) }),
            json!({ "op": "newTab", "workspace": "" }),
            json!({ "op": "newTab", "pane": { "kind": "local" }, "root": leaf() }),
            json!({ "op": "newTab", "pane": null, "root": leaf() }),
            json!({ "op": "newTab", "root": null }),
            json!({ "op": "replaceTree", "tile": "k:a", "root": leaf(), "extra": true }),
            // 걷은 오케스트레이션 탭 요청 — 모르는 op 로 거절한다
            json!({ "op": "openOrchTab", "runId": "run-1" }),
            json!({ "op": "newTab", "workspace": "w".repeat(257) }),
            json!({ "op": "moveTile", "tile": "k:a", "target": "k:b", "dir": "row", "side": "after", "stay": false }),
            json!({ "op": "fileUi", "tile": "k:a" }),
            json!({ "op": "fileUi", "tile": "pane-3", "hidden": true }),
            json!({ "op": "fileUi", "tile": "k:a", "view": "tree" }),
            json!({ "op": "fileUi", "tile": "k:a", "zoom": 5 }),
            json!({ "op": "fileUi", "tile": "k:a", "zoom": -1 }),
            json!({ "op": "fileUi", "tile": "k:a", "zoom": 1.5 }),
            json!({ "op": "fileUi", "tile": "k:a", "hidden": "yes" }),
            json!({ "op": "fileUi", "tile": "k:a", "hidden": true, "autorun": "rm" }),
            json!({ "op": "switchTile", "tile": "k:a" }),
            json!({ "op": "switchTile", "tile": "k:", "expectedCli": "codex", "expectedConv": "conv-12345", "expectedStream": "s-1" }),
            json!({ "op": "switchTile", "tile": "pane-3", "expectedCli": "codex", "expectedConv": "conv-12345", "expectedStream": "s-1" }),
            json!({ "tile": "k:a" }),
            json!("closeTile"),
        ] {
            let e = parse(bad.clone()).unwrap_err();
            assert!(e.starts_with("[mirror-invalid]"), "{bad}: {e}");
        }
        let many: Vec<String> = (0..65).map(|i| format!("k:{i}")).collect();
        assert!(parse(json!({ "op": "closeTabs", "tabs": many })).is_err());
        assert!(parse(json!({ "op": "closeTile", "tile": format!("k:{}", "a".repeat(300)) })).is_err());

        for (path, value) in [
            ("dir", json!("diag")), ("ratio", json!(0.04)), ("ratio", json!(0.96)),
            ("px", json!(0)), ("px", Value::Null), ("extra", json!(true)),
            ("a", json!({ "type": "leaf", "pane": { "kind": "local", "extra": true } })),
            ("a", json!({ "type": "leaf", "pane": { "kind": "" } })),
            ("a", json!({ "type": "leaf", "pane": { "kind": "local" }, "extra": true })),
        ] {
            let mut root = split(leaf(), leaf());
            root[path] = value;
            assert!(parse(json!({ "op": "replaceTree", "tile": "k:a", "root": root })).is_err(), "{root}");
        }

        for (path, value) in [
            ("/tile", json!("pane-3")),
            ("/tile", json!("k:")),
            ("/expectedChatId", json!("not-a-chat")),
            ("/expectedChatId", json!("ct-00000000-0000-4000-8000-00000000000A")),
            ("/chat", json!([])),
            ("/chat/chatId", json!("ct-00000000-0000-4000-8000-000000000001")),
            ("/chat/cli", json!("other")),
            ("/chat/cwd", json!("😀".repeat(MAX_PATH / 2 + 1))),
            ("/chat/model", json!("x".repeat(65))),
            ("/chat/effort", json!("two words")),
            ("/chat/conv", json!("bad id")),
            ("/chat/permMode", json!("bypassPermissions")),
            ("/chat/seen", json!({ "model": "gpt-5", "token": "no" })),
        ] {
            let mut bad = replace_chat();
            *bad.pointer_mut(path).unwrap() = value;
            assert!(parse(bad).unwrap_err().starts_with("[mirror-invalid]"), "{path}");
        }
        let mut bad = replace_chat();
        bad["chat"]["token"] = json!("no");
        assert!(parse(bad).unwrap_err().starts_with("[mirror-invalid]"));
        let mut bad_fork = replace_chat();
        bad_fork["chat"].as_object_mut().unwrap().remove("conv");
        bad_fork["chat"]["forkFrom"] = json!("bad id");
        assert!(parse(bad_fork).unwrap_err().starts_with("[mirror-invalid]"));
        let mut both_fork = replace_chat();
        both_fork["chat"]["forkFrom"] = json!("conv-12345");
        assert!(parse(both_fork).unwrap_err().starts_with("[mirror-invalid]"));
        let mut agy_fork = replace_chat();
        agy_fork["chat"]["cli"] = json!("agy");
        agy_fork["chat"].as_object_mut().unwrap().remove("conv");
        agy_fork["chat"].as_object_mut().unwrap().remove("collabMode");
        agy_fork["chat"].as_object_mut().unwrap().remove("tier");
        agy_fork["chat"]["permMode"] = json!("auto");
        agy_fork["chat"]["forkFrom"] = json!("conv-12345");
        assert!(parse(agy_fork.clone()).is_ok(), "agy 는 대화 끝에서 분기한다");
        agy_fork["chat"]["forkAt"] = json!("aaaaaaa1-0000-4000-8000-000000000001");
        assert!(parse(agy_fork).unwrap_err().starts_with("[mirror-invalid]"));
        // 분기 기준점은 포크 원본과 함께 · uuid 꼴만
        let mut lone_at = replace_chat();
        lone_at["chat"]["forkAt"] = json!("aaaaaaa1-0000-4000-8000-000000000001");
        assert!(parse(lone_at).unwrap_err().starts_with("[mirror-invalid]"));
        let mut bad_at = replace_chat();
        bad_at["chat"].as_object_mut().unwrap().remove("conv");
        bad_at["chat"]["forkFrom"] = json!("conv-12345");
        bad_at["chat"]["forkAt"] = json!("../x");
        assert!(parse(bad_at).unwrap_err().starts_with("[mirror-invalid]"));

        for (field, value) in [
            ("expectedCli", json!("other")),
            ("expectedConv", json!("bad id")),
            ("expectedStream", json!("한".repeat(86))),
            ("expectedStream", Value::Null),
            ("autorun", json!("claude")),
        ] {
            let mut bad = switch_tile();
            bad[field] = value;
            let error = parse(bad.clone()).unwrap_err();
            assert!(error.starts_with("[mirror-invalid]"), "{bad}: {error}");
        }
    }

    #[test]
    fn tree_depth_and_leaf_count_are_bounded() {
        fn balanced(n: usize) -> Value {
            if n == 1 { return leaf(); }
            split(balanced(n / 2), balanced(n - n / 2))
        }
        let deep = (1..MAX_TREE_DEPTH).fold(leaf(), |a, _| split(a, leaf()));
        for root in [&deep, &balanced(MAX_TREE_LEAVES)] {
            assert!(parse(json!({ "op": "newTab", "root": root })).is_ok());
        }
        for root in [split(deep, leaf()), balanced(MAX_TREE_LEAVES + 1)] {
            assert!(parse(json!({ "op": "newTab", "root": root })).is_err());
            assert!(parse(json!({ "op": "replaceTree", "tile": "k:a", "root": root })).is_err());
        }
    }

    fn switch_tile() -> Value {
        json!({ "op": "switchTile", "tile": "k:a", "expectedCli": "codex", "expectedConv": "conv-12345", "expectedStream": "s-1" })
    }

    fn query_tabs() -> Value {
        json!({
            "op": "queryTabs", "tile": "k:q1", "active": 3,
            "scripts": [
                { "n": 1, "title": "주문", "sql": "SELECT 1" },
                { "n": 3, "data": { "kind": "table", "schema": "public", "name": "orders" } },
                { "n": 4, "data": { "kind": "view", "name": "v", "where": "id > 1", "sort": { "col": "id", "dir": "desc" }, "pageSize": 500 } },
                { "n": 7, "list": { "schema": "public", "kind": "function" } },
                { "n": 9, "list": { "schema": "main" } },
            ],
        })
    }

    /// 쿼리 탭 동기화 — 프런트 `session/spec.ts` 상한(탭 수 · 번호 · 제목 · 초안 · 이름 · 종류)과 같은 값으로 거절한다. 몸 상한은 이 op 만 넓다.
    #[test]
    fn query_tabs_are_bounded_like_the_front() {
        let sql_max = "가".repeat(QUERY_DRAFT_MAX);
        let mut full = query_tabs();
        full["scripts"] = json!((1..=QUERY_SCRIPTS_MAX as u32).map(|n| json!({ "n": n, "sql": sql_max })).collect::<Vec<_>>());
        full["active"] = json!(QUERY_SCRIPTS_MAX);
        let n = serde_json::to_vec(&full).unwrap().len();
        assert!(n > REQUEST_MAX_BYTES && n <= QUERY_TABS_MAX_BYTES, "{n}");
        assert!(parse(full).is_ok(), "초안 스무 개가 한도까지 차도 들어간다");
        let close = json!({ "op": "closeTile", "tile": "k:a" });
        assert!(parse_request(R, &close, REQUEST_MAX_BYTES + 1).is_err(), "다른 op 의 상한은 그대로");
        assert!(parse_request(R, &query_tabs(), QUERY_TABS_MAX_BYTES + 1).unwrap_err().starts_with("[mirror-invalid]"));

        let too_many: Vec<Value> = (1..=QUERY_SCRIPTS_MAX as u32 + 1).map(|n| json!({ "n": n })).collect();
        for (path, value) in [
            ("/tile", json!("q1")),
            ("/tile", json!("k:")),
            ("/active", json!(-1)),
            ("/active", json!(1.5)),
            ("/active", Value::Null),
            ("/scripts", json!(too_many)),
            ("/scripts/0/n", json!(0)),
            ("/scripts/0/n", json!(QUERY_SCRIPT_N_MAX + 1)),
            ("/scripts/0/n", json!(1.5)),
            ("/scripts/1/n", json!(1)),
            ("/scripts/0/title", json!("가".repeat(QUERY_SCRIPT_TITLE_MAX + 1))),
            ("/scripts/0/title", Value::Null),
            ("/scripts/0/sql", json!("a".repeat(QUERY_DRAFT_MAX + 1))),
            ("/scripts/0/sql", json!(1)),
            ("/scripts/1/data/kind", json!("index")),
            ("/scripts/1/data/name", json!("")),
            ("/scripts/1/data/name", json!("n".repeat(QUERY_DATA_NAME_MAX + 1))),
            ("/scripts/1/data/schema", json!("")),
            ("/scripts/1/data/rows", json!(1)),
            ("/scripts/2/data/where", json!("w".repeat(QUERY_DATA_WHERE_MAX + 1))),
            ("/scripts/2/data/sort/dir", json!("up")),
            ("/scripts/2/data/sort/col", json!("")),
            ("/scripts/2/data/sort/extra", json!(1)),
            ("/scripts/2/data/pageSize", json!(100)),
            ("/scripts/3/list/kind", json!("index")),
            ("/scripts/3/list/schema", json!("")),
            ("/scripts/3/list", json!({ "kind": "table" })),
            ("/scripts/0/autorun", json!("rm")),
            ("/scripts/1/list", json!({ "schema": "public" })),
            ("/extra", json!(true)),
        ] {
            let mut bad = query_tabs();
            match bad.pointer_mut(path) {
                Some(slot) => *slot = value,
                None => {
                    let (parent, key) = path.rsplit_once('/').unwrap();
                    bad.pointer_mut(if parent.is_empty() { "" } else { parent }).unwrap()[key] = value;
                }
            }
            let e = parse(bad.clone()).unwrap_err();
            assert!(e.starts_with("[mirror-invalid]"), "{path}: {bad}: {e}");
        }
        // 제목 · 초안은 UTF-16 단위로 잰다(JS `length` 와 같게) — 한도 그대로는 받는다.
        let mut edge = query_tabs();
        edge["scripts"][0]["title"] = json!("가".repeat(QUERY_SCRIPT_TITLE_MAX));
        assert!(parse(edge.clone()).is_ok());
        edge["scripts"][0]["title"] = json!("😀".repeat(QUERY_SCRIPT_TITLE_MAX / 2 + 1));
        assert!(parse(edge).is_err());
    }

    /// 원격 창이 글을 치는 동안의 `queryTabs`(약 0.8초마다)는 창마다의 빈도 한도에 걸리지 않는다.
    #[test]
    fn query_tabs_while_typing_stay_under_the_rate() {
        let mut r = Rate::default();
        let t0 = Instant::now();
        for i in 0..200u64 {
            assert!(r.admit("remote-a-1", t0 + Duration::from_millis(800 * i)), "{i}");
        }
        // 같은 1초에 다른 요청이 몇 개 섞여도 남는다.
        let t = t0 + Duration::from_millis(800 * 200);
        assert!(r.admit("remote-a-1", t));
        for _ in 0..(RATE_MAX - 2) {
            assert!(r.admit("remote-a-1", t));
        }
    }

    #[test]
    fn only_remote_windows_request_and_size_is_bounded() {
        let v = json!({ "op": "closeTile", "tile": "k:a" });
        for home in ["main", "aux-1", "tear-2"] {
            assert!(parse_request(home, &v, 10).unwrap_err().starts_with("[mirror-requester]"), "{home}");
        }
        assert!(parse_request(R, &v, REQUEST_MAX_BYTES).is_ok());
        assert!(parse_request(R, &v, REQUEST_MAX_BYTES + 1).unwrap_err().starts_with("[mirror-invalid]"));
    }

    #[test]
    fn rate_is_per_window_and_slides() {
        let mut r = Rate::default();
        let t0 = Instant::now();
        for _ in 0..RATE_MAX {
            assert!(r.admit("remote-a-1", t0));
        }
        assert!(!r.admit("remote-a-1", t0), "넘치면 거절");
        assert!(r.admit("remote-b-1", t0), "다른 창은 따로");
        assert!(r.admit("remote-a-1", t0 + RATE_WINDOW), "창이 지나면 다시");
    }

    #[test]
    fn answers_and_labels() {
        assert_eq!(respond_error("[mirror-unsaved]"), "[mirror-unsaved]");
        assert_eq!(respond_error("[mirror-switch-close-failed]"), "[mirror-switch-close-failed]");
        assert_eq!(respond_error("boom"), "[mirror-invalid]");
        assert_eq!(respond_error("[mirror-unsaved] /private/file"), "[mirror-unsaved]");
        assert_eq!(respond_error("[mirror-missing /private/file]"), "[mirror-invalid]");
        assert_eq!(device_id_of("remote-ab12cd-7"), Some("ab12cd"));
        assert_eq!(device_id_of("main"), None);
        assert_eq!(device_id_of("remote--7"), None);
    }

    #[test]
    fn album_refusals_only_echo_known_reasons_and_requested_names() {
        let mentions = json!(["구현"]);
        for code in [
            "mirror-locked", "mirror-timeout", "plan-mode", "not-a-repo", "tile-busy",
            "conversation-folder-missing", "conversation-not-found", "bad-args",
        ] {
            assert_eq!(album_error(&format!("[{code}] /private/file"), &mentions), format!("[{code}]"));
        }
        assert_eq!(album_error("[unknown-artist] 구현", &mentions), "[unknown-artist] 구현");
        for e in ["private", "[other] private", "[unknown-artist] private", "[ambiguous-artist] 구현\nprivate"] {
            assert_eq!(album_error(e, &mentions), "[album-failed]");
        }
    }
}
