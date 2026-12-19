//! 세션 서버의 방 장부. 잠금 순서는 방 → 채팅이다. 프로세스 준비 대기와 실제 전송은 방 잠금 밖에서 한다.
//! 방마다 한 턴씩 보내되, 사람이 `@all` 로 부른 멤버는 함께 보낸다. (채팅, 보드 순번)이 지금 예약과 다르면 늦은 종료 · 실패는 버린다.
use super::{hub, ipc::WireError, side_chat};
use crate::side_chat::{
    perm::{self, ChatPerm, PermMode},
    personas::{self, Persona},
    room::*,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, MutexGuard},
};

mod tiles;
pub(crate) use tiles::tile_tool;

pub(crate) const ROOM_EVENT: &str = "side-chat-room-event";

pub(super) fn is_perm_op(op: &str) -> bool {
    matches!(op, "side_chat_default_perm_get" | "side_chat_default_perm_set"
        | "side_chat_room_set_perm_mode" | "side_chat_room_forget_allow")
}

pub(crate) fn is_room_op(op: &str) -> bool {
    matches!(
        op,
        "side_chat_room_list"
            | "side_chat_room_get"
            | "side_chat_room_create"
            | "side_chat_room_update"
            | "side_chat_room_delete"
            | "side_chat_room_send"
            | "side_chat_room_stop"
            | "side_chat_room_new_talk"
            | "side_chat_room_mark_read"
    ) || tiles::is_tile_op(op) || is_perm_op(op)
}

#[derive(Default)]
struct Live {
    viewers: HashMap<String, u64>,
    round: Round,
    pending: VecDeque<(String, u64, WakeReason)>,
    active: Vec<(String, u64)>,
    /// 함께 답하는 멤버가 읽을 수 있는 마지막 보드 순번. 한 명씩 답할 때는 없다.
    sight: Option<u64>,
    summarizing: bool,
    human_seq: u64,
    failed: HashSet<String>,
    /// 잇달아 실패한 횟수 — [`MISS_MAX`] 번이면 그 캐릭터의 대화를 버린다.
    misses: HashMap<String, u32>,
}

/// 한두 번의 실패(한도 · 네트워크)로는 대화를 버리지 않는다.
const MISS_MAX: u32 = 3;

#[derive(Default)]
struct Table {
    rooms: HashMap<String, Live>,
    conns: HashSet<u64>,
}

static TABLE: LazyLock<Mutex<Table>> = LazyLock::new(Default::default);
fn table() -> MutexGuard<'static, Table> {
    TABLE.lock().unwrap_or_else(|e| e.into_inner())
}

pub(super) fn conn_opened(conn: u64) {
    table().conns.insert(conn);
}
pub(super) fn conn_gone(conn: u64) {
    let mut t = table();
    t.conns.remove(&conn);
    for live in t.rooms.values_mut() {
        live.viewers.retain(|_, c| *c != conn);
    }
}
pub(super) fn detach_window(window: &str) {
    for live in table().rooms.values_mut() {
        live.viewers.remove(window);
    }
}

// 실제 프로세스와 토큰은 이어지는 side_chat::close_all 이 함께 거둔다.
pub(super) fn close_all() {
    table().rooms.clear();
}

fn root() -> Result<PathBuf, String> {
    side_chat::sidechat_root().ok_or_else(crate::app_state::missing_dir)
}
fn now() -> i64 {
    crate::agent_signal::now_ms() as i64
}

fn names(room: &Room, people: &[Persona]) -> Vec<(String, String)> {
    room.members
        .iter()
        .map(|m| {
            let name = people
                .iter()
                .find(|p| p.id == m.persona_id)
                .map_or(&m.persona_id, |p| &p.name);
            (m.persona_id.clone(), name.clone())
        })
        .collect()
}

fn resolve_members(id: &str, ids: Vec<String>, previous: &[RoomMember], people: &[Persona]) -> Result<Vec<RoomMember>, String> {
    if !(1..=8).contains(&ids.len()) {
        return Err("expected 1 to 8 members".into());
    }
    let mut seen = HashSet::new();
    ids.into_iter()
        .map(|pid| {
            if !seen.insert(pid.clone()) {
                return Err("duplicate member".into());
            }
            if let Some(m) = previous.iter().find(|m| m.persona_id == pid) {
                return Ok(m.clone());
            }
            let p = people.iter().find(|p| p.id == pid).ok_or("unknown persona")?;
            Ok(RoomMember {
                chat_id: format!("{id}-{pid}"),
                persona_id: pid,
                cli: Some(p.cli.as_str().into()),
                model: Some(p.model.clone()),
                effort: Some(p.effort.clone()),
            })
        })
        .collect()
}

fn title(s: String) -> Result<String, String> {
    if s.trim().is_empty() || s.chars().count() > 256 || s.chars().any(char::is_control) {
        return Err("invalid room title".into());
    }
    Ok(s.trim().to_string())
}

fn view(room: &Room, live: &Live) -> Value {
    let mut statuses = json!({});
    for m in &room.members {
        let mut status = side_chat::member_live_status(&m.chat_id);
        if live.failed.contains(&m.chat_id) {
            status["status"] = json!("error");
        }
        statuses[&m.persona_id] = status;
    }
    let (default, allow) = root().map(|path| (perm::load_default(&path), perm::load_room_allow(&path, &room.id))).unwrap_or_default();
    json!({"room":room, "memberStatuses":statuses, "round":live.round,"queued":live.pending.len(),
        "defaultPermMode":default, "effectivePermMode":room.perm_mode.unwrap_or(default), "permAllow":allow})
}

fn emit(room: &Room, live: &Live, kind: &str, message: Option<&RoomMessage>) {
    if live.viewers.is_empty() {
        return;
    }
    let mut event = view(room, live);
    event["windows"] = json!(live.viewers.keys().collect::<Vec<_>>());
    event["roomId"] = json!(room.id);
    event["type"] = json!(kind);
    event["message"] = json!(message);
    hub::emit(ROOM_EVENT, event);
}

pub(super) fn status_changed(id: &str) {
    let t = table();
    if let Some(live) = t.rooms.get(id) {
        if let Ok(rooms) = root().and_then(|path| load_rooms(&path)) {
            if let Some(room) = rooms.iter().find(|r| r.id == id) {
                emit(room, live, "status", None);
            }
        }
    }
}

pub(crate) fn read_board_for_mcp(id: &str, chat: &str, after: Option<u64>, limit: u64) -> Result<Value, String> {
    let t = table();
    let root = root()?;
    let room = load_rooms(&root)?.into_iter().find(|r| r.id == id).ok_or("not-in-room")?;
    let members: Vec<_> = names(&room, &personas::load_personas()?)
        .iter()
        .map(|(pid, name)| json!({"personaId":pid,"name":name}))
        .collect();
    let mut messages = board(&root, id)?;
    // 함께 답하는 동안 먼저 끝난 답을 가린다. 중간만 빼면 `afterSeq` 로 이어 읽을 때 그 글이 영영 빠지므로 뒤를 통째로 자른다.
    let sight = t.rooms.get(id).filter(|live| live.active.iter().any(|(c, _)| c == chat)).and_then(|live| live.sight);
    if let Some(last) = sight {
        messages.retain(|m| m.seq <= last);
    }
    Ok(json!({"roomId":id,"title":room.title,"members":members,"messages":page(current_talk(&messages),after,limit)}))
}

// 토큰은 프로세스와 함께 갈아 끼우므로 새 멤버를 준비한 직후에도 다시 맞춘다.
fn sync_links(room: &Room) {
    let streams: Vec<_> = room
        .linked_tiles
        .iter()
        .filter(|t| t.kind == LinkedTileKind::Terminal)
        .map(|t| t.tile_id.clone())
        .collect();
    for m in &room.members {
        crate::chat_token::set_links(&m.chat_id, streams.clone());
    }
}

enum Content {
    Human { text: String, images: Vec<String>, files: Vec<String> },
    Text(String),
    Dispatch(DispatchProposal),
    Summary(TileRef),
    NewTalk,
}

fn append(
    root: &Path,
    rooms: &mut [Room],
    index: usize,
    sender: MessageSender,
    content: Content,
    people: &[Persona],
) -> Result<RoomMessage, String> {
    let room = &mut rooms[index];
    let mut messages = board(root, &room.id)?;
    let seq = messages
        .last()
        .map_or(0, |m| m.seq)
        .checked_add(1)
        .ok_or("room sequence exhausted")?;
    let (mut images, mut files) = (vec![], vec![]);
    let (kind, text, dispatch, tile_ref) = match content {
        Content::Human { text, images: pics, files: docs } => {
            (images, files) = (pics, docs);
            (MessageKind::Text, text, None, None)
        }
        Content::Text(text) => (MessageKind::Text, text, None, None),
        Content::Dispatch(d) => (MessageKind::DispatchCard, d.title.clone(), Some(d), None),
        Content::Summary(t) => (
            MessageKind::TileSummary,
            format!("{} · {}", t.tile_name, t.status),
            None,
            Some(t),
        ),
        Content::NewTalk => (MessageKind::Notice, NEW_TALK.into(), None, None),
    };
    let mut mentions = if matches!(kind, MessageKind::Text) {
        parse_mentions(&text, &names(room, people))
    } else {
        vec![]
    };
    if let MessageSender::Persona { persona_id, .. } = &sender {
        mentions.retain(|id| id != persona_id);
        room.unread_count = room.unread_count.saturating_add(1);
    }
    room.updated_at = now();
    room.last_preview = if matches!(kind, MessageKind::Notice) {
        std::mem::take(&mut room.last_preview)
    } else if text.trim().is_empty() {
        images.iter().chain(&files)
            .filter_map(|p| Path::new(p).file_name()?.to_str())
            .collect::<Vec<_>>().join(", ").chars().take(120).collect()
    } else {
        text.chars().take(120).collect()
    };
    let msg = RoomMessage {
        seq,
        id: format!("msg-{seq}"),
        ts: room.updated_at,
        sender,
        kind,
        text,
        images,
        files,
        mentions,
        dispatch,
        tile_ref,
    };
    messages.push(msg.clone());
    save_board(root, &room.id, &messages)?;
    if let Err(e) = save_rooms(root, rooms) {
        messages.pop();
        let _ = save_board(root, &rooms[index].id, &messages);
        return Err(e);
    }
    Ok(msg)
}

fn should_summarize_tile(room: &Room, tile_id: &str, kind: LinkedTileKind) -> Option<String> {
    // 명시적으로 끈 타일은 방 기본값이 켜져 있어도 깨우지 않는다.
    if let Some(tile) = room.linked_tiles.iter().find(|t| t.kind == kind && t.tile_id == tile_id) {
        return tile.auto_summarize.then(|| tile.name.clone());
    }
    if !room.auto_summarize_local {
        return None;
    }
    tiles::local_name(tile_id, kind)
}

fn pump(root: &Path, room: &Room, live: &mut Live) {
    if !live.active.is_empty() {
        return;
    }
    // 사람이 직접 부른 멤버는 최대 라운드를 넘겨도 답한다.
    if live.round.stopped {
        live.pending
            .retain(|(_, _, why)| matches!(why, WakeReason::User { .. } | WakeReason::TileDone { .. }));
    }
    while live.pending.front().is_some_and(|next| joins(live, next)) {
        let Some((pid, seq, reason)) = live.pending.pop_front() else { return };
        if let WakeReason::TileDone { tile_id, kind, .. } = &reason {
            if should_summarize_tile(room, tile_id, *kind).is_none() {
                continue;
            }
        }
        let Some(m) = room.members.iter().find(|m| m.persona_id == pid) else {
            continue;
        };
        let policy = perm::effective_room_perm(root, &room.id, room.perm_mode);
        if side_chat::ensure_room_member(m, &room.id, seq, reason.clone(), policy).is_err() {
            live.failed.insert(m.chat_id.clone());
            continue;
        }
        live.failed.remove(&m.chat_id);
        sync_links(room);
        live.summarizing = matches!(reason, WakeReason::TileDone { .. });
        if live.active.is_empty() {
            let together = matches!(reason, WakeReason::User { all: true, .. });
            live.sight = together.then(|| board(root, &room.id).ok()?.last().map(|m| m.seq)).flatten();
        }
        live.active.push((m.chat_id.clone(), seq));
        let (id, chat) = (room.id.clone(), m.chat_id.clone());
        std::thread::spawn(move || {
            let wake = room_turn_wake(&id, seq, reason);
            if side_chat::send_room_wake(&chat, &wake).is_err() {
                on_member_turn_ended(&id, &chat, seq, None);
            }
        });
    }
}

/// 아무도 답하고 있지 않거나, 지금 함께 답하는 `@all` 과 같은 글이면 바로 시작한다.
fn joins(live: &Live, (_, seq, why): &(String, u64, WakeReason)) -> bool {
    live.active.first().is_none_or(|(_, now)| {
        live.sight.is_some() && now == seq && matches!(why, WakeReason::User { all: true, .. })
    })
}

// 채팅 · 신호 콜백은 방 잠금을 기다리지 않는다. 한 소비자가 완료 순서대로 장부를 갱신한다.
pub(super) fn queue_tile_completed(tile_id: String, kind: LinkedTileKind, status: &'static str) {
    type Completion = (String, LinkedTileKind, &'static str);
    static QUEUE: LazyLock<std::sync::mpsc::Sender<Completion>> = LazyLock::new(|| {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (id, kind, status) in rx {
                on_tile_completed(id, kind, status);
            }
        });
        tx
    });
    let _ = QUEUE.send((tile_id, kind, status));
}

pub(crate) fn on_tile_completed(tile_id: String, kind: LinkedTileKind, status: &'static str) {
    if !crate::tile_env::stream_ok(&tile_id) || !matches!(status, "done" | "failed") {
        return;
    }
    let Ok(root) = root() else { return };
    let mut t = table();
    let Ok(mut rooms) = load_rooms(&root) else { return };
    for i in 0..rooms.len() {
        let room = &mut rooms[i];
        let Some(tile_name) = should_summarize_tile(room, &tile_id, kind) else {
            continue;
        };
        let marker = TileRef {
            tile_id: tile_id.clone(),
            tile_kind: kind,
            tile_name,
            status: status.into(),
        };
        let live = t.rooms.entry(room.id.clone()).or_default();
        let old = room.clone();
        if live.viewers.is_empty() {
            room.unread_count = room.unread_count.saturating_add(1);
        }
        let Ok(msg) = append(&root, &mut rooms, i, MessageSender::System, Content::Summary(marker), &[]) else {
            rooms[i] = old;
            continue;
        };
        let room = &rooms[i];
        let reason = WakeReason::TileDone {
            tile_id: tile_id.clone(),
            kind,
            failed: status == "failed",
        };
        live.pending.push_back((room.members[0].persona_id.clone(), msg.seq, reason));
        pump(&root, room, live);
        emit(room, live, "message", Some(&msg));
    }
}

fn persona_sender(pid: &str, people: &[Persona]) -> MessageSender {
    let p = people.iter().find(|p| p.id == pid);
    MessageSender::Persona {
        persona_id: pid.to_owned(),
        name: p.map_or_else(|| pid.to_owned(), |p| p.name.clone()),
        role_tag: p.map(|p| p.role_tag.clone()).unwrap_or_default(),
        icon: p.map(|p| p.icon.clone()).unwrap_or_default(),
    }
}

fn keep_member_session(root: &Path, id: &str, chat: &str) {
    if let Some(s) = side_chat::member_session(chat) {
        if let Err(e) = keep_session(root, id, s) {
            super::log::line(format!("side chat {chat} — its conversation was not kept: {e}"));
        }
    }
}

pub(super) fn on_member_turn_ended(id: &str, chat: &str, seq: u64, text: Option<String>) {
    let mut t = table();
    let Some(live) = t.rooms.get_mut(id) else { return };
    let Some(turn) = live.active.iter().position(|(c, s)| c == chat && *s == seq) else { return };
    live.active.remove(turn);
    let Ok(root) = root() else {
        return;
    };
    let Ok(mut rooms) = load_rooms(&root) else {
        return;
    };
    let Some(index) = rooms.iter().position(|r| r.id == id) else {
        return;
    };
    let Some(member) = rooms[index].members.iter().find(|m| m.chat_id == chat) else {
        return;
    };
    let pid = member.persona_id.clone();
    keep_member_session(&root, id, chat);
    let people = personas::load_personas().unwrap_or_default();
    let sender = persona_sender(&pid, &people);
    let message = text.and_then(|text| append(&root, &mut rooms, index, sender, Content::Text(text), &people).ok());
    let room = &rooms[index];
    if let Some(msg) = &message {
        live.misses.remove(chat);
        // 새 사람 글 전에 시작한 턴은 보드에만 남기고 새 라운드를 소비하거나 이어 가지 않는다.
        if !live.summarizing && seq >= live.human_seq {
            let targets = live.round.completed(room, &pid, &msg.mentions);
            for (target, why) in targets {
                // 함께 답한 사람마다 다음 차례를 부르면 자동 대화가 여러 갈래로 갈라진다. 이름을 부른 쪽이 먼저다.
                if live.sight.is_some() {
                    if why == WakeReason::Discuss && live.pending.iter().any(|(_, _, w)| !matches!(w, WakeReason::TileDone { .. })) {
                        continue;
                    }
                    live.pending.retain(|(_, _, w)| *w != WakeReason::Discuss);
                }
                if !live.pending.iter().any(|(id, _, _)| *id == target) {
                    live.pending.push_back((target, msg.seq, why));
                }
            }
        }
    } else {
        live.failed.insert(chat.into());
        side_chat::close_room_member(chat);
        let misses = live.misses.entry(chat.into()).or_default();
        *misses += 1;
        if *misses >= MISS_MAX {
            live.misses.remove(chat);
            let _ = forget_session(&root, id, &pid);
        }
    }
    pump(&root, room, live);
    emit(
        room,
        live,
        if message.is_some() { "message" } else { "error" },
        message.as_ref(),
    );
}

/// 방 잠금 아래서만 호출한다. 저장한 정책을 모든 멤버에 적용한 뒤 대기 카드까지 반영한 화면을 보낸다.
fn sync_perm(room: &Room, live: &Live, policy: ChatPerm) {
    side_chat::sync_room_members_perm(&room.id, &policy);
    emit(room, live, "updated", None);
}

/// 사람이 허용한 대기 카드에서 서버가 읽은 종류만 받는다.
pub(super) fn perm_changed(room_id: &str, key: &str) -> Result<(), String> {
    let path = root()?;
    let t = table();
    let live = t.rooms.get(room_id).ok_or("room not found")?;
    let rooms = load_rooms(&path)?;
    let room = rooms.iter().find(|r| r.id == room_id).ok_or("room not found")?;
    let (allow, _) = perm::remember_room_allow(&path, room_id, key)?;
    let mode = room.perm_mode.unwrap_or_else(|| perm::load_default(&path));
    sync_perm(room, live, ChatPerm { mode, allow });
    Ok(())
}

fn default_perm_changed(path: &Path, t: &Table, rooms: &[Room], mode: PermMode) -> Result<(), String> {
    perm::save_default(path, mode)?;
    for room in rooms {
        let Some(live) = t.rooms.get(&room.id) else { continue };
        if room.perm_mode.is_none() {
            side_chat::sync_room_members_perm(&room.id, &perm::effective_room_perm(path, &room.id, Some(mode)));
        }
        // 개별 설정 방도 '기본값' 단추의 표시가 바뀐다.
        emit(room, live, "updated", None);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    room_id: Option<String>,
    window: Option<String>,
    kind: Option<String>,
    mode: Option<PermMode>,
    persona_ids: Option<Vec<String>>,
    title: Option<String>,
    auto_discuss: Option<AutoDiscussConfig>,
    auto_summarize_local: Option<bool>,
    text: Option<String>,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    files: Vec<String>,
    after_seq: Option<u64>,
    limit: Option<u64>,
}

pub(crate) fn handle(op: &str, body: Value, conn: u64) -> Result<Value, WireError> {
    if tiles::is_tile_op(op) {
        return tiles::handle(op, body).map_err(|e| WireError::new(side_chat::SIDE_CHAT, e));
    }
    let mut req: Request = serde_json::from_value(body).map_err(|_| WireError::new(super::ipc::frame::code::BAD_BODY, "bad room request"))?;
    // 파일 확인은 방 잠금 밖에서 한다. 보드와 read_room에는 실제 경로만 남긴다.
    if op == "side_chat_room_send" {
        side_chat::check_attachment_count(&req.images, &req.files)?;
        req.images = side_chat::chat_images(&req.images, false)?.into_iter().map(|im| im.path).collect();
        req.files = side_chat::files_checked(&req.files)?.iter().map(|f| f.path().to_owned()).collect();
    }
    run(op, req, conn).map_err(|e| WireError::new(side_chat::SIDE_CHAT, e))
}

fn run(op: &str, b: Request, conn: u64) -> Result<Value, String> {
    let root = root()?;
    let mut t = table();
    if op == "side_chat_default_perm_get" {
        return Ok(json!({"mode":perm::load_default(&root)}));
    }
    let mut rooms = load_rooms(&root)?;
    if op == "side_chat_default_perm_set" {
        let mode = b.mode.ok_or("missing permission mode")?;
        default_perm_changed(&root, &t, &rooms, mode)?;
        return Ok(json!({"mode":mode}));
    }
    if op == "side_chat_room_list" {
        let rows: Vec<_> = rooms
            .iter()
            .map(|r| view(r, t.rooms.entry(r.id.clone()).or_default()))
            .collect();
        return Ok(json!({"rooms":rows}));
    }
    if op == "side_chat_room_create" {
        let id = format!("rm-{}", crate::orchestration::spawn::new_uuid().ok_or("no randomness")?);
        let people = personas::load_personas()?;
        let members = resolve_members(&id, b.persona_ids.ok_or("missing members")?, &[], &people)?;
        let kind = match b.kind.as_deref() {
            Some("direct") => RoomKind::Direct,
            Some("group") => RoomKind::Group,
            Some(_) => return Err("invalid room kind".into()),
            None if members.len() == 1 => RoomKind::Direct,
            None => RoomKind::Group,
        };
        if kind == RoomKind::Direct && members.len() != 1 {
            return Err("direct room requires one member".into());
        }
        let ts = now();
        let mut room = Room {
            id: id.clone(),
            kind,
            title: String::new(),
            members,
            linked_tiles: vec![],
            auto_summarize_local: false,
            perm_mode: None,
            auto_discuss: b.auto_discuss.unwrap_or_default(),
            created_at: ts,
            updated_at: ts,
            unread_count: 0,
            last_preview: String::new(),
        };
        if kind == RoomKind::Direct {
            room.auto_discuss.enabled = false;
        }
        room.title = match b.title {
            Some(s) => title(s)?,
            None => names(&room, &people)
                .into_iter()
                .map(|(_, n)| n)
                .collect::<Vec<_>>()
                .join(", "),
        };
        save_board(&root, &id, &[])?;
        rooms.push(room.clone());
        if let Err(e) = save_rooms(&root, &rooms) {
            let _ = remove_room(&root, &id);
            return Err(e);
        }
        return Ok(view(&room, t.rooms.entry(id).or_default()));
    }
    let id = b.room_id.filter(|s| room_id_ok(s)).ok_or("invalid room id")?;
    let index = rooms.iter().position(|r| r.id == id).ok_or("room not found")?;
    let mut room = rooms[index].clone();
    let connected = t.conns.contains(&conn);
    let live = t.rooms.entry(id.clone()).or_default();
    match op {
        "side_chat_room_set_perm_mode" => {
            room.perm_mode = b.mode;
            room.updated_at = now();
            rooms[index] = room.clone();
            save_rooms(&root, &rooms)?;
            sync_perm(&room, live, perm::effective_room_perm(&root, &id, room.perm_mode));
        }
        "side_chat_room_forget_allow" => {
            let (allow, _) = perm::forget_room_allow(&root, &id, &b.kind.ok_or("missing permission kind")?)?;
            let mode = room.perm_mode.unwrap_or_else(|| perm::load_default(&root));
            sync_perm(&room, live, ChatPerm { mode, allow });
        }
        "side_chat_room_get" => {
            let window = b.window.ok_or("missing window")?;
            let messages = board(&root, &id)?;
            if connected {
                live.viewers.insert(window, conn);
            }
            let mut result = view(&room, live);
            result["messages"] = json!(page(&messages, b.after_seq, b.limit.unwrap_or(50)));
            return Ok(result);
        }
        "side_chat_room_send" => {
            let text = b.text.unwrap_or_default();
            if text.len() > 256 * 1024 || (text.trim().is_empty() && b.images.is_empty() && b.files.is_empty()) {
                return Err("invalid room message".into());
            }
            let people = personas::load_personas()?;
            let all = calls_all(&text, &names(&room, &people));
            let content = Content::Human { text, images: b.images, files: b.files };
            let msg = append(&root, &mut rooms, index, MessageSender::User, content, &people)?;
            room = rooms[index].clone();
            live.round.human_send();
            live.human_seq = msg.seq;
            // 새 토론은 이전 자동 깨움을 대체한다. 아직 답하지 않은 사람의 지목은 멤버마다 한 번씩 남긴다.
            live.pending
                .retain(|(_, _, why)| matches!(why, WakeReason::User { .. } | WakeReason::TileDone { .. }));
            let targets = if msg.mentions.is_empty() {
                std::slice::from_ref(&room.members[0].persona_id)
            } else {
                &msg.mentions
            };
            for pid in targets {
                live.pending
                    .retain(|(prev, _, why)| prev != pid || matches!(why, WakeReason::TileDone { .. }));
                let reason = WakeReason::User { images: msg.images.clone(), files: msg.files.clone(), all };
                live.pending.push_back((pid.clone(), msg.seq, reason));
            }
            pump(&root, &room, live);
            emit(&room, live, "message", Some(&msg));
            return Ok(json!({"message":msg,"round":live.round}));
        }
        "side_chat_room_stop" => {
            live.round.stopped = true;
            live.pending.clear();
            live.active.clear();
            for m in &room.members {
                keep_member_session(&root, &id, &m.chat_id);
                side_chat::interrupt_room_member(&m.chat_id);
            }
            emit(&room, live, "round", None);
        }
        "side_chat_room_new_talk" => {
            // 구분선 뒤에 아직 말이 없으면 이미 새 대화다.
            if board(&root, &id)?.last().is_none_or(is_new_talk) {
                return Ok(view(&room, live));
            }
            let msg = append(&root, &mut rooms, index, MessageSender::System, Content::NewTalk, &[])?;
            room = rooms[index].clone();
            live.round = Round::default();
            live.human_seq = msg.seq;
            live.pending.clear();
            live.active.clear();
            live.failed.clear();
            live.misses.clear();
            // 다음 깨움이 멤버를 새 CLI 대화로 띄운다. 옛 토큰으로 늦게 온 전송 제안도 여기서 막힌다.
            for m in &room.members {
                side_chat::close_room_member(&m.chat_id);
                crate::chat_token::forget(&m.chat_id);
                forget_session(&root, &id, &m.persona_id)?;
            }
            emit(&room, live, "message", Some(&msg));
        }
        "side_chat_room_delete" => {
            live.round.stopped = true;
            live.pending.clear();
            live.active.clear();
            for m in &room.members {
                side_chat::close_room_member(&m.chat_id);
                crate::chat_token::forget(&m.chat_id);
            }
            rooms.remove(index);
            save_rooms(&root, &rooms)?;
            if let Err(e) = remove_room(&root, &id) {
                rooms.insert(index, room);
                save_rooms(&root, &rooms)?;
                return Err(e);
            }
            perm::remove_room_perm(&root, &id);
            emit(&room, live, "deleted", None);
            t.rooms.remove(&id);
            return Ok(json!(true));
        }
        "side_chat_room_update" => {
            let people = personas::load_personas()?;
            if let Some(s) = b.title {
                room.title = title(s)?;
            }
            if let Some(ids) = b.persona_ids {
                room.members = resolve_members(&id, ids, &room.members, &people)?;
                if room.members.len() > 1 {
                    room.kind = RoomKind::Group;
                }
            }
            if let Some(enabled) = b.auto_summarize_local {
                room.auto_summarize_local = enabled;
            }
            if let Some(config) = b.auto_discuss {
                room.auto_discuss = config;
            }
            if room.kind == RoomKind::Direct {
                room.auto_discuss.enabled = false;
            }
            room.updated_at = now();
            let old = std::mem::replace(&mut rooms[index], room.clone());
            save_rooms(&root, &rooms)?;
            for m in &old.members {
                if room.members.iter().any(|new| new.chat_id == m.chat_id) {
                    continue;
                }
                side_chat::close_room_member(&m.chat_id);
                crate::chat_token::forget(&m.chat_id);
                let _ = forget_session(&root, &id, &m.persona_id);
                live.failed.remove(&m.chat_id);
                live.misses.remove(&m.chat_id);
                live.pending.retain(|(pid, _, _)| pid != &m.persona_id);
                live.active.retain(|(c, _)| c != &m.chat_id);
            }
            sync_links(&room);
            if !room.auto_discuss.enabled {
                live.pending.retain(|(_, _, why)| *why != WakeReason::Discuss);
            }
            if live.round.active_round >= room.auto_discuss.max_rounds {
                live.round.stopped = true;
            }
            pump(&root, &room, live);
            emit(&room, live, "updated", None);
        }
        "side_chat_room_mark_read" => {
            room.unread_count = 0;
            rooms[index] = room.clone();
            save_rooms(&root, &rooms)?;
            emit(&room, live, "read", None);
        }
        _ => return Err("unknown room operation".into()),
    }
    Ok(view(&room, live))
}
