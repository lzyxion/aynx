import { listen } from "$lib/ipc";
import { stripReason } from "$lib/error-reason";
import { t } from "$lib/i18n/i18n.svelte.js";
import { mostUrgentDot, type Dot } from "$lib/chat/chat-presentation";
import { subscribePersonas } from "./side-chat-personas.svelte";
import * as api from "$lib/side-chat-room";
import type { PermMode } from "$lib/side-chat-api";
import type { RoomEvent, RoomSummary, RoomMessage, RoomTile } from "$lib/side-chat-room";

let rooms = $state.raw<RoomSummary[]>([]);
let activeRoomId = $state<string | null>(null);
let messages = $state.raw<RoomMessage[]>([]);
let hasEarlier = $state(false);
let loading = $state(false);
let error = $state<string | null>(null);
let outdated = $state(false);
let legacy = $state(false);
const active = $derived(rooms.find(s => s.room.id === activeRoomId));
const running = (s: RoomSummary) => s.queued > 0 || Object.values(s.memberStatuses).some(m => m.status === "running" || m.status === "permission");

export const talk = {
  get rooms() { return rooms; },
  get activeRoomId() { return activeRoomId; },
  get activeRoom() { return active?.room; },
  get activeSummary() { return active; },
  get messages() { return messages; },
  get hasEarlier() { return hasEarlier && messages.length < 500; },
  get roundState() { return active?.round; },
  get memberStatuses() { return active?.memberStatuses ?? {}; },
  get running() { return !!active && running(active); },
  get loading() { return loading; },
  get error() { return error; },
  get outdated() { return outdated; },
  get legacy() { return legacy || outdated; },
  get unread() { return rooms.reduce((n, s) => n + s.room.unreadCount, 0); },
  get permissions() {
    return active?.room.members.flatMap(member => {
      const status = active?.memberStatuses[member.personaId];
      const epoch = status?.epoch;
      if (epoch == null) return [];
      return (status?.pending ?? []).map(request => ({ member, epoch, request }));
    }) ?? [];
  },
};

export function showLegacyChat(on: boolean) {
  legacy = on;
}
export function roomsHeadDot(): Dot {
  return mostUrgentDot(rooms.map(s => {
    if (Object.values(s.memberStatuses).some(m => m.status === "permission")) return "permission";
    return s.room.unreadCount ? "finished" : running(s) ? "running" : null;
  }));
}

export function roomError(e: unknown) {
  if (api.roomServerOutdated(e)) outdated = true;
  const message = e instanceof Error ? e.message : String(e);
  if (message.includes("[invalid-prompt]")) error = t("app.talk.invalid");
  else if (message.includes("[unknown-proposal]")) error = t("app.talk.stale");
  else error = stripReason(message);
}
export function clearRoomError() { error = null; }

let selection = 0;
let revision = 0;
let listening: Promise<void> | undefined;
let watching = false;
let opening: RoomEvent[] | null = null;

function adopt({ room, memberStatuses, round, queued, defaultPermMode, effectivePermMode, permAllow }: RoomSummary) {
  revision++;
  const summary = { room, memberStatuses, round, queued, defaultPermMode, effectivePermMode, permAllow };
  rooms = api.sortRooms([summary, ...rooms.filter(s => s.room.id !== room.id)]);
}

function forget(id: string) {
  revision++;
  if (activeRoomId === id) closeActiveRoom();
  rooms = rooms.filter(s => s.room.id !== id);
}

function fold(event: RoomEvent) {
  if (event.type === "deleted") return forget(event.roomId);
  adopt(event);
  if (event.roomId !== activeRoomId) return;
  if (event.message) messages = api.mergeMessages(messages, [event.message]);
}

function receive(event: RoomEvent) {
  if (opening && event.roomId === activeRoomId) opening.push(event);
  else fold(event);
}

// listen은 창마다 하나다. get을 한 방만 사건을 받으므로 목록을 다시 열 때 다른 창의 새 방도 읽는다.
export async function bootRooms() {
  const ticket = selection;
  if (!watching) {
    watching = true;
    subscribePersonas();
    void listen("session-server-connected", () => void bootRooms()).catch(roomError);
  }
  try {
    listening ??= api.listenRoomEvents(receive).catch(e => { listening = undefined; throw e; });
    await listening;
    await refreshRooms();
    if (ticket === selection && activeRoomId && !loading) await openRoom(activeRoomId);
  } catch (e) {
    roomError(e);
  }
}

export async function refreshRooms() {
  const start = revision;
  try {
    const list = await api.listRooms();
    if (start !== revision) return;
    revision++;
    rooms = api.sortRooms(list.rooms);
    if (outdated) error = null;
    outdated = false;
    if (activeRoomId && !active) closeActiveRoom();
  } catch (e) { roomError(e); }
}

export async function openRoom(id: string) {
  const ticket = ++selection;
  const events: RoomEvent[] = [];
  opening = events;
  if (activeRoomId !== id) {
    messages = [];
    hasEarlier = false;
  }
  activeRoomId = id;
  loading = true;
  error = null;
  try {
    const detail = await api.getRoom(id);
    if (ticket !== selection) return;
    adopt(detail);
    messages = detail.messages;
    hasEarlier = (messages[0]?.seq ?? 0) > 1;
  } catch (e) {
    if (ticket === selection) {
      closeActiveRoom();
      roomError(e);
    }
  } finally {
    if (ticket === selection) {
      opening = null;
      loading = false;
      for (const event of events) fold(event);
    }
  }
}

/** get은 afterSeq부터 정방향으로 최대 100개, 8MiB까지다. 큰 글 때문에 잘린 쪽도 빈틈 없이 잇는다. */
export async function loadEarlier() {
  const id = activeRoomId;
  const ticket = selection;
  const first = messages[0]?.seq;
  if (!id || !first || !hasEarlier) return;
  let after = Math.max(0, first - 101);
  const page: RoomMessage[] = [];
  try {
    while (after < first - 1) {
      const result = await api.getRoom(id, after, first - 1 - after);
      if (ticket !== selection) return;
      const batch = result.messages.filter(m => m.seq > after && m.seq < first);
      if (!batch.length) break;
      page.push(...batch);
      after = batch[batch.length - 1].seq;
    }
    messages = api.mergeMessages(page, messages);
    hasEarlier = page.length === 100 && messages[0].seq > 1;
  } catch (e) { roomError(e); }
}

export function closeActiveRoom() {
  selection++;
  opening = null;
  activeRoomId = null;
  loading = false;
  hasEarlier = false;
  messages = [];
}

export async function createNewRoom(personaIds: string[], title?: string) {
  try {
    const summary = await api.createRoom(personaIds, title?.trim() || undefined);
    adopt(summary);
    await openRoom(summary.room.id);
  } catch (e) { roomError(e); }
}

async function change(id: string, request: Promise<RoomSummary>) {
  const previous = rooms.find(s => s.room.id === id);
  try {
    const result = await request;
    // 같은 창에도 사건이 온다. 그 뒤에 도착한 옛 응답으로 새 상태를 덮지 않는다.
    if (rooms.find(s => s.room.id === id) === previous) adopt(result);
  } catch (e) { roomError(e); }
}

export const renameRoom = (id: string, title: string) => change(id, api.updateRoom(id, { title }));
export const setRoomMembers = (id: string, personaIds: string[]) => change(id, api.updateRoom(id, { personaIds }));
export const setRoomAutoDiscuss = (id: string, autoDiscuss: api.AutoDiscussConfig) => change(id, api.updateRoom(id, { autoDiscuss }));
export const updateRoomLinks = (id: string, tiles: api.RoomTile[]) => change(id, api.linkRoomTiles(id, tiles));
export const updateRoomPermMode = (id: string, mode: PermMode | null) => change(id, api.setRoomPermMode(id, mode));
export const forgetRoomAllow = (id: string, kind: string) => change(id, api.forgetRoomPermAllow(id, kind));
export const toggleLocalAutoSummary = (roomId: string, enabled: boolean) =>
  change(roomId, api.updateRoom(roomId, { autoSummarizeLocal: enabled }));
export const toggleTileSummary = (id: string, tile: RoomTile, enabled: boolean) =>
  change(id, api.setRoomTileSummary(id, tile.tileId, tile.kind, enabled, tile.name));
export const toggleTileDelegation = (id: string, tile: RoomTile, enabled: boolean) =>
  change(id, api.setRoomTileDelegation(id, tile.tileId, tile.kind, enabled, tile.name));

export function stopActiveRoom() {
  if (activeRoomId) return change(activeRoomId, api.stopRoom(activeRoomId));
}

export async function removeRoom(id: string) {
  try {
    await api.deleteRoom(id);
    forget(id);
  } catch (e) { roomError(e); }
}

export async function sendToRoom(id: string, text: string) {
  try {
    const { message } = await api.sendRoomMessage(id, text);
    if (activeRoomId === id) messages = api.mergeMessages(messages, [message]);
    return true;
  } catch (e) {
    roomError(e);
    return false;
  }
}

export async function decideDispatch(id: string, proposalId: string, decision: "send" | "reject", editedPrompt?: string) {
  try {
    const { message } = await api.decideRoomDispatch(id, proposalId, decision, editedPrompt);
    if (activeRoomId === id) messages = api.mergeMessages(messages, [message]);
  } catch (e) { roomError(e); }
}

export const readRoom = (id: string) => change(id, api.markRoomRead(id));
