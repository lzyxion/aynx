/** side_chat/room.rs의 공개 보드와 server/side_chat_room.rs의 창별 스냅숏. */
import { Channel, invoke } from "$lib/ipc";
import { hasReason } from "$lib/error-reason";
import { sessionStreamOf } from "$lib/session/open";
import type { PaneSpec } from "$lib/session/spec";
import type { PermissionEv, PermMode } from "$lib/side-chat-api";
import type { PersonaProfile } from "$lib/side-chat-personas";

export type RoomKind = "direct" | "group";
export interface RoomMember {
  personaId: string;
  chatId: string;
  cli: string | null;
  model: string | null;
  effort: string | null;
}
export type LinkedTileKind = "terminal" | "chat";
export const ROOM_LINK_MAX = 8;
export interface RoomTile {
  tileId: string;
  kind: LinkedTileKind;
  name: string;
}
export interface RoomLinkedTile extends RoomTile {
  remote?: boolean;
  autoSummarize: boolean;
  autoDispatch: boolean;
}
export interface AutoDiscussConfig {
  enabled: boolean;
  maxRounds: number;
}
export interface Room {
  id: string;
  kind: RoomKind;
  title: string;
  members: RoomMember[];
  linkedTiles: RoomLinkedTile[];
  autoDiscuss: AutoDiscussConfig;
  autoSummarizeLocal?: boolean;
  permMode?: PermMode | null;
  createdAt: number;
  updatedAt: number;
  unreadCount: number;
  lastPreview: string;
}
export type MessageSender =
  | { kind: "user" }
  | { kind: "system" }
  | { kind: "persona"; personaId: string; name: string; icon: string; roleTag: string };
export type MessageKind = "text" | "dispatchCard" | "tileSummary" | "notice";
export type DispatchStatus = "pending" | "approved" | "autoSent" | "rejected" | "failed";
export interface DispatchProposal {
  id: string;
  tileId: string;
  tileKind: LinkedTileKind;
  tileName: string;
  title: string;
  prompt: string;
  reason: string | null;
  status: DispatchStatus;
  error: string | null;
  decidedAt: number | null;
}
export interface TileRef {
  tileId: string;
  tileKind: LinkedTileKind;
  tileName: string;
  status: string;
}
export interface RoomMessage {
  seq: number;
  id: string;
  ts: number;
  sender: MessageSender;
  kind: MessageKind;
  text: string;
  images?: string[];
  files?: string[];
  mentions: string[];
  dispatch: DispatchProposal | null;
  tileRef: TileRef | null;
}
export interface RoomRoundState {
  activeRound: number;
  stopped: boolean;
}
export interface MemberLiveStatus {
  status: "idle" | "running" | "permission" | "error";
  epoch?: number;
  pending?: PermissionEv[];
}
export interface RoomSummary {
  room: Room;
  defaultPermMode?: PermMode;
  effectivePermMode?: PermMode;
  permAllow?: string[];
  memberStatuses: Record<string, MemberLiveStatus>;
  round: RoomRoundState;
  queued: number;
}
export interface RoomDetail extends RoomSummary {
  messages: RoomMessage[];
}
export interface RoomEvent extends RoomSummary {
  windows: string[];
  roomId: string;
  type: "message" | "status" | "round" | "updated" | "read" | "deleted" | "error";
  message: RoomMessage | null;
}

export const listRooms = () => invoke<{ rooms: RoomSummary[] }>("side_chat_room_list");
export const getDefaultSideChatPerm = () => invoke<{ mode: PermMode }>("side_chat_default_perm_get");
export const setDefaultSideChatPerm = (mode: PermMode) => invoke<{ mode: PermMode }>("side_chat_default_perm_set", { mode });
export const setRoomPermMode = (roomId: string, mode: PermMode | null) =>
  invoke<RoomSummary>("side_chat_room_set_perm_mode", { roomId, mode });
export const forgetRoomPermAllow = (roomId: string, kind: string) =>
  invoke<RoomSummary>("side_chat_room_forget_allow", { roomId, kind });
export const getRoom = (roomId: string, afterSeq: number | null = null, limit = 100) =>
  invoke<RoomDetail>("side_chat_room_get", { roomId, afterSeq, limit });
export const createRoom = (personaIds: string[], title?: string, kind?: RoomKind, autoDiscuss?: AutoDiscussConfig) =>
  invoke<RoomSummary>("side_chat_room_create", { personaIds, title, kind, autoDiscuss });
export const updateRoom = (roomId: string, patch: { title?: string; personaIds?: string[]; autoDiscuss?: AutoDiscussConfig; autoSummarizeLocal?: boolean }) =>
  invoke<RoomSummary>("side_chat_room_update", { roomId, ...patch });
export const deleteRoom = (roomId: string) => invoke<boolean>("side_chat_room_delete", { roomId });
export const sendRoomMessage = (roomId: string, text: string, images: string[] = [], files: string[] = []) =>
  invoke<{ message: RoomMessage; round: RoomRoundState }>("side_chat_room_send", { roomId, text, images, files });
export const stopRoom = (roomId: string) => invoke<RoomSummary>("side_chat_room_stop", { roomId });
export const startNewTalk = (roomId: string) => invoke<RoomSummary>("side_chat_room_new_talk", { roomId });
export const markRoomRead = (roomId: string) => invoke<RoomSummary>("side_chat_room_mark_read", { roomId });
export const linkRoomTiles = (roomId: string, tiles: RoomTile[]) =>
  invoke<RoomSummary>("side_chat_room_link_tiles", { roomId, tiles: tiles.map(({ tileId, kind, name }) => ({ tileId, kind, name })) });
export const setRoomTileSummary = (roomId: string, tileId: string, kind: LinkedTileKind, enabled: boolean, name?: string) =>
  invoke<RoomSummary>("side_chat_room_set_tile_summary", { roomId, tileId, kind, enabled, name });
export const setRoomTileDelegation = (roomId: string, tileId: string, kind: LinkedTileKind, enabled: boolean, name?: string) =>
  invoke<RoomSummary>("side_chat_room_set_tile_delegation", { roomId, tileId, kind, enabled, name });
export const decideRoomDispatch = (roomId: string, proposalId: string, decision: "send" | "reject", editedPrompt?: string) =>
  invoke<{ message: RoomMessage }>("side_chat_room_dispatch_decide", { roomId, proposalId, decision, editedPrompt });

export function listenRoomEvents(handler: (event: RoomEvent) => void): Promise<void> {
  const channel = new Channel<RoomEvent>();
  channel.onmessage = handler;
  return invoke("side_chat_room_listen", { channel });
}

/** [새 대화 시작]의 구분선 — 글은 side_chat/room.rs 의 `NEW_TALK` 과 같다 */
export const isNewTalk = (m: RoomMessage) => m.kind === "notice" && m.text === "new-talk";

export function roomServerOutdated(error: unknown): boolean {
  return hasReason(String(error), "server-outdated");
}

export function sortRooms(rooms: readonly RoomSummary[]): RoomSummary[] {
  return [...rooms].sort((a, b) => b.room.updatedAt - a.room.updatedAt);
}

export function filterRooms(rooms: readonly RoomSummary[], query: string, personas: readonly PersonaProfile[]) {
  const q = query.trim().toLowerCase();
  const profiles = new Map(personas.map(p => [p.id, p]));
  return rooms.filter(({ room }) => {
    const fields = [room.title, room.lastPreview, ...room.linkedTiles.map(tile => tile.name)];
    for (const m of room.members) {
      const p = profiles.get(m.personaId);
      if (p) fields.push(p.name, p.roleTag);
    }
    return fields.some(s => s.toLowerCase().includes(q));
  });
}

// Rust parse_mentions와 같은 경계. 공백을 포함한 이름도 한 번에 완성한다.
const wordEnd = /[\p{L}\p{N}_-]$/u;
export function mentionQueryAtCursor(text: string, cursor: number) {
  if (cursor < 0 || cursor > text.length) return null;
  const start = text.lastIndexOf("@", cursor - 1);
  if (start < 0 || start >= cursor || wordEnd.test(text.slice(0, start))) return null;
  const query = text.slice(start + 1, cursor);
  return /[\r\n]/.test(query) || query.length > 80 ? null : { start, query };
}

export function applyMention(text: string, cursor: number, personaName: string) {
  const hit = mentionQueryAtCursor(text, cursor);
  // 무대에서 다른 사람을 누른 경우 이미 쓴 멘션이나 그 뒤의 문장은 남긴다.
  const start = hit && personaName.toLowerCase().startsWith(hit.query.toLowerCase()) ? hit.start : cursor;
  const before = text.slice(0, start);
  const prefix = before + (wordEnd.test(before) ? " @" : "@") + personaName + " ";
  return { text: prefix + text.slice(cursor).replace(/^ /, ""), cursor: prefix.length };
}

export function highlightMentions(text: string, memberNames: readonly string[]) {
  const names = [...memberNames.filter(Boolean), "all"].sort((a, b) => b.length - a.length);
  const parts: { text: string; mention: boolean }[] = [];
  let end = 0;
  for (const match of text.matchAll(/@/g)) {
    const start = match.index;
    if (start < end || wordEnd.test(text.slice(0, start))) continue;
    const name = names.find(n => {
      const after = start + 1 + n.length;
      return text.slice(start + 1, after).toLowerCase() === n.toLowerCase() && !/^[\p{L}\p{N}_-]/u.test(text.slice(after));
    });
    if (!name) continue;
    if (start > end) parts.push({ text: text.slice(end, start), mention: false });
    end = start + 1 + name.length;
    parts.push({ text: text.slice(start, end), mention: true });
  }
  if (end < text.length) parts.push({ text: text.slice(end), mention: false });
  return parts;
}

export function linkableRoomTiles(panes: readonly PaneSpec[], focusedPaneId: string | null) {
  const result: (RoomTile & { paneId: string; focused: boolean; remote: boolean })[] = [];
  for (const pane of panes) {
    const chat = pane.kind === "chat";
    if (!chat && pane.kind !== "local" && pane.kind !== "ssh") continue;
    if (chat && pane.chat?.host) continue;
    const tileId = chat ? pane.chat?.chatId : sessionStreamOf(pane);
    if (!tileId) continue;
    const kind = chat ? "chat" : "terminal";
    result.push({ tileId, kind, remote: pane.kind === "ssh", name: pane.alias || pane.shell || tileId, paneId: pane.id, focused: pane.id === focusedPaneId });
  }
  return result.sort((a, b) => Number(b.focused) - Number(a.focused));
}

/** 전송 결정은 원래 seq로 다시 온다. 응답과 사건이 겹쳐도 카드가 중복되거나 대기로 돌아가지 않는다. */
export function mergeMessages(messages: readonly RoomMessage[], incoming: readonly RoomMessage[]) {
  const bySeq = new Map(messages.map(m => [m.seq, m]));
  for (const m of incoming) {
    const old = bySeq.get(m.seq)?.dispatch;
    if (old && old.status !== "pending" && m.dispatch?.status === "pending") continue;
    bySeq.set(m.seq, m);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-500);
}
