import { listen } from "$lib/ipc";
import { clearComposerAttachments } from "$lib/pane/composer-attachments.svelte.js";
import { syncRoomsForSummaryDefer } from "./tile-summary-defer";
import { hasReason, stripReason } from "$lib/error-reason";
import { t } from "$lib/i18n/i18n.svelte.js";
import { mostUrgentDot, type Dot } from "$lib/chat/chat-presentation";
import { chatTileErrorText } from "$lib/chat-tile/chat-tile-text";
import { loadPersonas, subscribePersonas } from "./side-chat-personas.svelte";
import * as api from "$lib/side-chat-room";
import { listPersonas, seedPersonas, seedPersonaPayload } from "$lib/side-chat-personas";
import { sideChatDecide, type Decision, type PermMode } from "$lib/side-chat-api";
import type { RoomEvent, RoomSummary, RoomMessage, RoomTile } from "$lib/side-chat-room";

let rooms = $state.raw<RoomSummary[]>([]);
let activeRoomId = $state<string | null>(null);
let messages = $state.raw<RoomMessage[]>([]);
let hasEarlier = $state(false);
let loading = $state(false);
let error = $state<string | null>(null);
let outdated = $state(false);
let prefill = $state.raw<{ roomId: string; text: string; n: number } | null>(null);
let prefillSeq = 0;
// 전송 결과를 기다리는 사이 다른 방을 열었으면 원래 방을 다시 열 때만 글을 돌려준다.
const failedText = new Map<string, string>();
const running = (s: RoomSummary) => s.queued > 0 || Object.values(s.memberStatuses).some(m => m.status === "running" || m.status === "permission");

export const talk = {
  get rooms() { return rooms; },
  get activeRoomId() { return activeRoomId; },
  get activeRoom() { return talk.activeSummary?.room; },
  get activeSummary() { return rooms.find(s => s.room.id === activeRoomId); },
  get messages() { return messages; },
  get hasEarlier() { return hasEarlier && messages.length < 500; },
  get roundState() { return talk.activeSummary?.round; },
  get memberStatuses() { return talk.activeSummary?.memberStatuses ?? {}; },
  get running() { const summary = talk.activeSummary; return !!summary && running(summary); },
  get loading() { return loading; },
  get error() { return error; },
  get outdated() { return outdated; },
  get prefill() { return prefill; },
  get unread() { return rooms.reduce((n, s) => n + s.room.unreadCount, 0); },
  get permissions() {
    const active = talk.activeSummary;
    return active?.room.members.flatMap(member => {
      const status = active?.memberStatuses[member.personaId];
      const epoch = status?.epoch;
      if (epoch == null) return [];
      return (status?.pending ?? []).map(request => ({ member, epoch, request }));
    }) ?? [];
  },
};

// 마운트 전에 들어온 글도 한 번만 전달한다. 이전 글의 소비 확인이 새 글을 지우지 않도록 번호를 매긴다.
export function fillRoomComposer(roomId: string, text: string) {
  if (activeRoomId !== roomId) return;
  const previous = prefill?.roomId === roomId ? prefill.text + "\n\n" : "";
  prefill = { roomId, text: previous + text, n: ++prefillSeq };
}

export function consumeRoomPrefill(n: number) {
  if (prefill?.n === n) prefill = null;
}

function clearRoomDraft(id: string) {
  failedText.delete(id);
  clearComposerAttachments(id);
}

export function roomsHeadDot(): Dot {
  return mostUrgentDot(rooms.map(s => {
    if (Object.values(s.memberStatuses).some(m => m.status === "permission")) return "permission";
    return s.room.unreadCount ? "finished" : running(s) ? "running" : null;
  }));
}

export function sideChatErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (hasReason(msg, "start-timeout")) return t("app.chatDock.err.startTimeout");
  if (hasReason(msg, "exited")) return t("app.chatDock.err.exited");
  if (hasReason(msg, "main-window-only")) return t("app.chatDock.err.mainOnly");
  if (hasReason(msg, "session-gone")) return t("app.chatDock.err.gone");
  if (hasReason(msg, "bad-effort")) return t("app.chatDock.err.badEffort");
  if (hasReason(msg, "bad-link")) return t("app.chatDock.err.badLink");
  if (hasReason(msg, "too-many-links")) return t("app.chatDock.err.tooManyLinks");
  if (hasReason(msg, "cli-not-found")) return t("app.chatDock.err.cliNotFound");
  return stripReason(msg);
}

/** 방 멤버의 대기 카드에 찍힌 세대에만 답한다. */
export function decideMemberPermission(chatId: string, epoch: number, requestId: string, decision: Decision, remember: boolean) {
  return sideChatDecide(chatId, epoch, requestId, decision, null, remember && decision === "allow");
}

export function roomError(e: unknown) {
  if (api.roomServerOutdated(e)) outdated = true;
  const message = e instanceof Error ? e.message : String(e);
  if (message.includes("[invalid-prompt]")) error = t("app.talk.invalid");
  else if (message.includes("[unknown-proposal]")) error = t("app.talk.stale");
  else error = sideChatErrorText(message);
}
export function clearRoomError() { error = null; }

let selection = 0;
let revision = 0;
let listening: Promise<void> | undefined;
let watching = false;
let opening: RoomEvent[] | null = null;

function setRooms(next: RoomSummary[]) {
  rooms = next;
  syncRoomsForSummaryDefer(next);
}

function adopt({ room, memberStatuses, round, queued, defaultPermMode, effectivePermMode, permAllow }: RoomSummary) {
  revision++;
  const summary = { room, memberStatuses, round, queued, defaultPermMode, effectivePermMode, permAllow };
  setRooms(api.sortRooms([summary, ...rooms.filter(s => s.room.id !== room.id)]));
}

function forget(id: string) {
  revision++;
  clearRoomDraft(id);
  if (activeRoomId === id) closeActiveRoom();
  setRooms(rooms.filter(s => s.room.id !== id));
}

function fold(event: RoomEvent) {
  notify?.(event, rooms.find(s => s.room.id === event.roomId));
  if (event.type === "deleted") return forget(event.roomId);
  adopt(event);
  if (event.roomId !== activeRoomId) return;
  if (event.message) messages = api.mergeMessages(messages, [event.message]);
}

let notify: ((event: RoomEvent, before?: RoomSummary) => void) | undefined;

function receive(event: RoomEvent) {
  if (opening && event.roomId === activeRoomId) opening.push(event);
  else fold(event);
}

// listen은 창마다 하나다. get을 한 방만 사건을 받으므로 목록을 다시 열 때 다른 창의 새 방도 읽는다.
export async function bootRooms(onEvent?: typeof notify) {
  if (onEvent) notify = onEvent;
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
    if (start !== revision) return true;
    revision++;
    for (const { room } of rooms) {
      if (!list.rooms.some(s => s.room.id === room.id)) clearRoomDraft(room.id);
    }
    setRooms(api.sortRooms(list.rooms));
    if (outdated) error = null;
    outdated = false;
    if (activeRoomId && !talk.activeRoom) closeActiveRoom();
    return true;
  } catch (e) {
    roomError(e);
    return false;
  }
}

export async function openRoom(id: string) {
  const ticket = ++selection;
  const events: RoomEvent[] = [];
  opening = events;
  if (activeRoomId !== id) {
    prefill = null;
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
    const retry = failedText.get(id);
    if (retry) {
      failedText.delete(id);
      fillRoomComposer(id, retry);
    }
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
  prefill = null;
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

/** 목록 조회 실패를 빈 목록으로 오인하지 않는다. 다른 창에서 만든 방도 먼저 확인한다. */
async function selectComposerRoom() {
  const ticket = selection;
  if (!talk.activeRoom && !(await refreshRooms())) return;
  if (ticket !== selection) return;
  let id = activeRoomId ?? rooms[0]?.room.id;
  if (!id) {
    let profiles = await listPersonas();
    if (!profiles.length) {
      profiles = await seedPersonas(seedPersonaPayload(t));
      void loadPersonas();
    }
    const persona = profiles.find(p => p.defaultAssistant) ?? profiles[0];
    if (!persona) throw new Error(t("app.talk.emptyProfiles"));
    if (ticket !== selection) return;
    const summary = await api.createRoom([persona.id]);
    adopt(summary);
    if (ticket !== selection) return;
    id = summary.room.id;
  }
  if (activeRoomId !== id || loading) await openRoom(id);
  return activeRoomId === id && !loading ? talk.activeRoom : undefined;
}

// 첫 방을 만드는 동안 들어온 질문과 공유는 같은 방을 기다린다.
let selecting: ReturnType<typeof selectComposerRoom> | undefined;
export async function ensureComposerRoom() {
  selecting ??= selectComposerRoom().finally(() => { selecting = undefined; });
  const room = await selecting;
  if (!room || activeRoomId !== room.id) throw new Error(error ?? t("app.talk.openFailed"));
  return room;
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

export const startNewTalk = (id: string) => change(id, api.startNewTalk(id));

export async function removeRoom(id: string) {
  try {
    await api.deleteRoom(id);
    forget(id);
  } catch (e) { roomError(e); }
}

export async function sendToRoom(id: string, text: string, images: string[] = [], files: string[] = []) {
  try {
    const { message } = await api.sendRoomMessage(id, text, images, files);
    if (activeRoomId === id) messages = api.mergeMessages(messages, [message]);
    return true;
  } catch (e) {
    if (activeRoomId !== id) {
      if (text && rooms.some(s => s.room.id === id)) failedText.set(id, text);
    } else if (images.length || files.length) {
      // 판 62~64에서도 글만 보내기는 계속 쓸 수 있다.
      error = api.roomServerOutdated(e) ? sideChatErrorText(e) : chatTileErrorText(e);
    } else roomError(e);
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
