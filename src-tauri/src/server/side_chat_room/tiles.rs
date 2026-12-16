//! 방 잠금 안에서 연결과 전송 결정을 확정한다. CLI 준비 · PTY 쓰기는 잠금을 놓은 뒤에만 한다.
use super::*;
use crate::server::{chat_tile, side_chat_dispatch};

pub(super) fn is_tile_op(op: &str) -> bool {
    matches!(
        op,
        "side_chat_room_link_tiles"
            | "side_chat_room_set_tile_summary"
            | "side_chat_room_set_tile_delegation"
            | "side_chat_room_dispatch_decide"
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    tile_id: String,
    kind: LinkedTileKind,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    room_id: String,
    tiles: Option<Vec<Link>>,
    tile_id: Option<String>,
    name: Option<String>,
    kind: Option<LinkedTileKind>,
    enabled: Option<bool>,
    proposal_id: Option<String>,
    decision: Option<String>,
    edited_prompt: Option<String>,
}

fn validate_link(id: &str, name: &str) -> Result<(), String> {
    if !crate::tile_env::stream_ok(id) || name.chars().count() > 256 || name.chars().any(char::is_control) {
        return Err("[bad-link]".into());
    }
    Ok(())
}

fn replace_links(room: &mut Room, links: Vec<Link>) -> Result<(), String> {
    let mut next = Vec::<RoomLinkedTile>::new();
    for Link { tile_id, kind, name } in links {
        let same = |t: &RoomLinkedTile| t.tile_id == tile_id && t.kind == kind;
        if next.iter().any(same) {
            continue;
        }
        if next.len() >= crate::chat_token::LINKS_MAX {
            return Err("[too-many-links]".into());
        }
        validate_link(&tile_id, &name)?;
        let old = room.linked_tiles.iter().find(|t| same(t));
        let remote = kind == LinkedTileKind::Terminal && hub::ai()
            .and_then(|plane| {
                let map = plane.ctx().lock().unwrap_or_else(|e| e.into_inner());
                map.get(&tile_id).map(|ctx| ctx.kind == "ssh")
            })
            .unwrap_or_else(|| old.is_some_and(|t| t.remote));
        next.push(RoomLinkedTile {
            remote,
            tile_id,
            kind,
            name,
            auto_summarize: old.is_none_or(|t| t.auto_summarize),
            auto_dispatch: old.is_some_and(|t| t.auto_dispatch),
        });
    }
    room.linked_tiles = next;
    Ok(())
}

pub(super) fn handle(op: &str, body: Value) -> Result<Value, String> {
    let b: Request = serde_json::from_value(body).map_err(|_| "bad tile request")?;
    let root = root()?;
    let mut t = table();
    let mut rooms = load_rooms(&root)?;
    let room = rooms.iter_mut().find(|r| r.id == b.room_id).ok_or("room not found")?;
    if op == "side_chat_room_dispatch_decide" {
        let id = b.proposal_id.as_deref().ok_or("[unknown-proposal]")?;
        let mut messages = board(&root, &room.id)?;
        let msg = messages
            .iter_mut()
            .find(|m| {
                m.dispatch
                    .as_ref()
                    .is_some_and(|p| p.id == id && matches!(p.status, DispatchStatus::Pending))
            })
            .ok_or("[unknown-proposal]")?;
        let proposal = msg.dispatch.as_mut().ok_or("[unknown-proposal]")?;
        match b.decision.as_deref() {
            Some("reject") => {
                proposal.status = DispatchStatus::Rejected;
                proposal.decided_at = Some(now());
            }
            Some("send") => {
                if let Some(prompt) = b.edited_prompt {
                    proposal.prompt = prompt;
                }
                side_chat_dispatch::validate_prompt(proposal.tile_kind, &proposal.prompt)?;
                reserve(proposal);
            }
            _ => return Err("invalid decision".into()),
        }
        let proposal = proposal.clone();
        let msg = msg.clone();
        save_board(&root, &room.id, &messages)?;
        if matches!(proposal.status, DispatchStatus::Rejected) {
            emit(room, t.rooms.entry(room.id.clone()).or_default(), "message", Some(&msg));
            return Ok(json!({"message": msg}));
        }
        drop(t);
        return execute(&root, room, proposal, false);
    }
    if op == "side_chat_room_link_tiles" {
        replace_links(room, b.tiles.ok_or("missing tiles")?)?;
    } else {
        set_flag(room, b, op)?;
    }
    room.updated_at = now();
    let room = room.clone();
    save_rooms(&root, &rooms)?;
    sync_links(&room);
    let live = t.rooms.entry(room.id.clone()).or_default();
    emit(&room, live, "updated", None);
    Ok(view(&room, live))
}

pub(super) fn local_name(id: &str, kind: LinkedTileKind) -> Option<String> {
    match kind {
        LinkedTileKind::Chat => chat_tile::assistant_summary(id).map(|s| s.name),
        LinkedTileKind::Terminal => {
            let plane = hub::ai()?;
            let map = plane.ctx().lock().unwrap_or_else(|e| e.into_inner());
            map.get(id).filter(|c| crate::context::is_local_window(c)).map(|c| terminal_name(id, c))
        }
    }
}

fn terminal_name(id: &str, ctx: &crate::context::SessionContext) -> String {
    let label = ctx.label.trim();
    if label.is_empty() { id.to_owned() } else { label.chars().filter(|c| !c.is_control()).take(256).collect() }
}

fn set_flag(room: &mut Room, b: Request, op: &str) -> Result<(), String> {
    let id = b.tile_id.ok_or("[not-linked]")?;
    let kind = b.kind.ok_or("[not-linked]")?;
    let enabled = b.enabled.ok_or("missing enabled")?;
    let tile = match room.linked_tiles.iter().position(|l| l.tile_id == id && l.kind == kind) {
        Some(i) => &mut room.linked_tiles[i],
        None => {
            let fallback = local_name(&id, kind).ok_or("[not-linked]")?;
            let name = b.name.unwrap_or(fallback);
            validate_link(&id, &name)?;
            if room.linked_tiles.len() >= crate::chat_token::LINKS_MAX {
                return Err("[too-many-links]".into());
            }
            let (tile, _) = effective_tile(room, &id, kind, name);
            let index = room.linked_tiles.len();
            room.linked_tiles.push(tile);
            &mut room.linked_tiles[index]
        }
    };
    match op {
        "side_chat_room_set_tile_summary" => tile.auto_summarize = enabled,
        "side_chat_room_set_tile_delegation" => tile.auto_dispatch = enabled,
        _ => return Err("unknown tile operation".into()),
    }
    Ok(())
}

// 로컬 기본값은 장부에 저장하지 않는다. 자동 전송은 같은 종류와 id 에 사람이 남긴 설정만 허용한다.
fn effective_tile(room: &Room, id: &str, kind: LinkedTileKind, name: String) -> (RoomLinkedTile, bool) {
    if let Some(tile) = room.linked_tiles.iter().find(|t| t.tile_id == id && t.kind == kind) {
        return (tile.clone(), true);
    }
    (RoomLinkedTile {
        tile_id: id.into(),
        remote: false,
        kind,
        name,
        auto_summarize: room.auto_summarize_local,
        auto_dispatch: false,
    }, false)
}

fn dispatch_target(room: &Room, id: &str) -> Result<RoomLinkedTile, String> {
    use LinkedTileKind::{Chat, Terminal};
    let mut links = room.linked_tiles.iter().filter(|t| t.tile_id == id);
    let linked = links.next();
    if links.next().is_some() {
        return Err("ambiguous-tile".into());
    }
    let (kind, name) = match (local_name(id, Chat), local_name(id, Terminal)) {
        (Some(_), Some(_)) => return Err("ambiguous-tile".into()),
        (Some(name), None) => (Chat, name),
        (None, Some(name)) => (Terminal, name),
        _ => return Err("not-the-linked-session: open local tile required".into()),
    };
    if linked.is_some_and(|t| t.kind != kind) {
        return Err("ambiguous-tile".into());
    }
    Ok(effective_tile(room, id, kind, name).0)
}

fn terminal_status(id: &str) -> &'static str {
    use crate::agent_state::Phase;
    match crate::agent_state::get(id) {
        Some(a) if a.last_event == Some("failed") => "error",
        Some(a) if a.state == Some(Phase::Permission) => "permission",
        Some(a) if a.state == Some(Phase::Running) => "running",
        _ => "idle",
    }
}

fn list(room: &Room) -> Value {
    use LinkedTileKind::{Chat, Terminal};
    let mut tiles = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |tile: &RoomLinkedTile, linked: bool, scope: &str, status: &str, readable: bool| {
        tiles.push(json!({
            "tileId":tile.tile_id, "kind":tile.kind, "name":tile.name, "scope":scope, "linked":linked,
            "status":status, "readable":readable, "autoSummarize":tile.auto_summarize, "autoDispatch":tile.auto_dispatch
        }));
    };
    for chat in chat_tile::assistant_local_tiles() {
        let (tile, linked) = effective_tile(room, &chat.id, Chat, chat.name);
        add(&tile, linked, "local", &chat.status, true);
        seen.insert((Chat, chat.id));
    }
    if let Some(plane) = hub::ai() {
        // 거울 잠금 안에서는 이름과 id 만 복사한다.
        let mut terminals: Vec<_> = plane.ctx().lock().unwrap_or_else(|e| e.into_inner()).iter()
            .filter(|(_, c)| crate::context::is_local_window(c))
            .map(|(id, c)| (id.clone(), terminal_name(id, c)))
            .collect();
        terminals.sort();
        for (id, name) in terminals {
            let (tile, linked) = effective_tile(room, &id, Terminal, name);
            add(&tile, linked, "local", terminal_status(&id), true);
            seen.insert((Terminal, id));
        }
    }
    let delegation = crate::delegation::Delegation::load_default();
    for tile in &room.linked_tiles {
        if seen.contains(&(tile.kind, tile.tile_id.clone())) {
            continue;
        }
        match tile.kind {
            Chat => add(tile, true, "local", "unavailable", false),
            Terminal => {
                let v = side_chat::link_view(&tile.tile_id, &delegation);
                let status = if v["closed"] == true { "closed" } else { terminal_status(&tile.tile_id) };
                let scope = if v["kind"] == "ssh" || (v["closed"] == true && tile.remote) { "remote" } else { "local" };
                add(tile, true, scope, status, v["readable"] == true);
            }
        }
    }
    json!({"roomId":room.id, "autoSummarizeLocal":room.auto_summarize_local, "tiles":tiles})
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Proposal {
    tile_id: String,
    title: String,
    prompt: String,
    reason: Option<String>,
}

const UNAVAILABLE: &str = "room-unavailable";

pub(crate) fn tile_tool(chat: &str, room_id: &str, tool: &str, args: Value) -> Result<Value, String> {
    let mut t = table();
    let root = root().map_err(|_| UNAVAILABLE)?;
    let mut rooms = load_rooms(&root).map_err(|_| UNAVAILABLE)?;
    let i = rooms.iter().position(|r| r.id == room_id).ok_or("not-in-room")?;
    let room = &rooms[i];
    let member = room.members.iter().find(|m| m.chat_id == chat).ok_or("not-in-room")?;
    if crate::chat_token::room_of(chat).as_deref() != Some(room_id) {
        return Err("not-in-room".into());
    }
    match tool {
        "list_linked_tiles" => {
            drop(t);
            return Ok(list(room));
        }
        "read_chat_tile_summary" => {
            let id = args["tileId"].as_str().ok_or("missing tileId")?;
            drop(t);
            let s = chat_tile::assistant_summary(id).ok_or("linked-tile-closed: local chat tile unavailable")?;
            return Ok(json!({"tileId":s.id,"cli":s.cli,"status":s.status,"lastTurnText":s.last_turn_text}));
        }
        "propose_tile_dispatch" => {}
        _ => return Err("unknown tool".into()),
    }
    let input: Proposal = serde_json::from_value(args).map_err(|_| "invalid proposal")?;
    let tile = dispatch_target(room, &input.tile_id)?;
    if input.title.trim().is_empty()
        || input.title.chars().count() > 120
        || input.title.chars().any(char::is_control)
        || input.reason.as_ref().is_some_and(|r| r.chars().count() > 500)
    {
        return Err("invalid title or reason".into());
    }
    side_chat_dispatch::validate_prompt(tile.kind, &input.prompt)?;
    let mut proposal = DispatchProposal {
        id: format!("dp-{}", crate::orchestration::spawn::new_uuid().ok_or(UNAVAILABLE)?),
        tile_id: tile.tile_id,
        tile_kind: tile.kind,
        tile_name: tile.name,
        title: input.title,
        prompt: input.prompt,
        reason: input.reason,
        status: DispatchStatus::Pending,
        error: None,
        decided_at: None,
    };
    if tile.auto_dispatch {
        reserve(&mut proposal);
    }
    let sender = persona_sender(&member.persona_id, &personas::load_personas().unwrap_or_default());
    let msg = append(&root, &mut rooms, i, sender, Content::Dispatch(proposal.clone()), &[]).map_err(|_| UNAVAILABLE)?;
    if !tile.auto_dispatch {
        emit(&rooms[i], t.rooms.entry(room_id.into()).or_default(), "message", Some(&msg));
        return Ok(json!({"proposalId":proposal.id, "status":"pending", "autoSent":false}));
    }
    drop(t);
    execute(&root, &rooms[i], proposal, true)
}

// 쓰기 전에 대기 상태를 디스크에서도 걷는다. 전송 중 서버가 죽어도 같은 카드를 다시 실행할 수 없다.
fn reserve(p: &mut DispatchProposal) {
    p.status = DispatchStatus::Failed;
    p.error = Some("[dispatch-unconfirmed]".into());
    p.decided_at = Some(now());
}

fn execute(root: &Path, room: &Room, mut p: DispatchProposal, auto: bool) -> Result<Value, String> {
    // 실행 시점의 로컬 여부 · 유휴 상태 · stop 신호는 각 전송 함수가 다시 확인한다.
    let sent = match p.tile_kind {
        LinkedTileKind::Chat => chat_tile::assistant_send(&p.tile_id, &p.prompt),
        LinkedTileKind::Terminal => side_chat_dispatch::dispatch_ai_terminal(&p.tile_id, &p.prompt),
    };
    p.error = sent.err();
    p.status = if p.error.is_some() {
        DispatchStatus::Failed
    } else if auto {
        DispatchStatus::AutoSent
    } else {
        DispatchStatus::Approved
    };
    p.decided_at = Some(now());
    let mut t = table();
    let rooms = load_rooms(root).map_err(|_| UNAVAILABLE)?;
    let room = rooms.iter().find(|r| r.id == room.id).ok_or(UNAVAILABLE)?;
    let mut messages = board(root, &room.id).map_err(|_| UNAVAILABLE)?;
    let msg = messages
        .iter_mut()
        .find(|m| m.dispatch.as_ref().is_some_and(|d| d.id == p.id))
        .ok_or(UNAVAILABLE)?;
    msg.dispatch = Some(p.clone());
    let msg = msg.clone();
    save_board(root, &room.id, &messages).map_err(|_| UNAVAILABLE)?;
    emit(room, t.rooms.entry(room.id.clone()).or_default(), "message", Some(&msg));
    if auto {
        let mut v = json!({"proposalId":p.id,"status":p.status,"autoSent":true});
        if let Some(e) = p.error {
            v["error"] = json!(e);
        }
        Ok(v)
    } else {
        Ok(json!({"message":msg}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_are_bounded_and_flags_are_keyed_by_kind_and_id() {
        let mut room: Room = serde_json::from_value(json!({
            "id":"rm-links","kind":"direct","title":"test","members":[{"chatId":"a","personaId":"p"}],
            "createdAt":0,"updatedAt":0,"unreadCount":0,"lastPreview":""
        }))
        .unwrap();
        let link = |kind, id: &str| Link {
            tile_id: id.into(),
            kind,
            name: id.into(),
        };
        use LinkedTileKind::{Chat, Terminal};
        replace_links(&mut room, vec![link(Chat, "shared")]).unwrap();
        room.linked_tiles[0].auto_summarize = false;
        room.linked_tiles[0].auto_dispatch = true;
        replace_links(
            &mut room,
            vec![link(Terminal, "shared"), link(Chat, "shared"), link(Chat, "shared")],
        )
        .unwrap();
        assert!(!room.auto_summarize_local);
        assert_eq!(room.linked_tiles.len(), 2);
        assert!(room.linked_tiles[0].auto_summarize && !room.linked_tiles[0].auto_dispatch);
        assert!(!room.linked_tiles[1].auto_summarize && room.linked_tiles[1].auto_dispatch);
        assert_eq!(dispatch_target(&room, "shared").err().as_deref(), Some("ambiguous-tile"));
        assert!(replace_links(&mut room, vec![link(Chat, "bad] wake")]).is_err());
        assert!(replace_links(&mut room, (0..9).map(|i| link(Terminal, &i.to_string())).collect()).is_err());
        assert_eq!(room.linked_tiles.len(), 2);
        replace_links(&mut room, (0..8).map(|i| link(Terminal, &i.to_string())).collect()).unwrap();
        assert_eq!(room.linked_tiles.len(), 8);
    }
}
