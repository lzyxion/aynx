import { ensureComposerRoom, fillRoomComposer, talk, updateRoomLinks } from "./side-chat-rooms.svelte";
import { openRoomSurface } from "./side-chat-open";
import { personasList } from "./side-chat-personas.svelte";
import { ROOM_LINK_MAX, type RoomTile } from "$lib/side-chat-room";
import { stripReason } from "$lib/error-reason";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";
import { sessionStreamOf } from "$lib/session";
import { findPaneAnywhere } from "./tabs.svelte";
import { isMainWindow, isRemote } from "./window.svelte";
import { displayName } from "./titles.svelte";

export function sideChatWindow(): boolean {
  return isMainWindow || isRemote;
}

export function sideChatAskTitle(): string {
  return (talk.activeRoom ?? talk.rooms[0]?.room)?.title || t("app.talk.new");
}

export function sideChatAskBasis(clis: readonly { id: string }[]): boolean {
  return sideChatWindow() && !talk.outdated && (talk.rooms.length > 0 || personasList().length > 0 ||
    clis.some(c => c.id === "claude" || c.id === "codex" || c.id === "agy"));
}

// 연결 API는 목록 전체를 바꾼다. 연달아 묻는 경우 앞 요청이 반영된 목록에 덧붙인다.
let linking = Promise.resolve();
async function linkSsh(roomId: string, tile: RoomTile) {
  const room = talk.rooms.find(s => s.room.id === roomId)?.room;
  if (!room || room.linkedTiles.some(l => l.kind === tile.kind && l.tileId === tile.tileId)) return;
  if (room.linkedTiles.length >= ROOM_LINK_MAX) {
    showNotice(t("app.talk.limit"));
    return;
  }
  await updateRoomLinks(room.id, [...room.linkedTiles, tile]);
}

/** 공유와 터미널의 공통 입구. 글은 입력 칸에만 넣고 보내기는 사람이 누른다. */
export async function fillSideChat(text: string, sourcePaneId?: string): Promise<void> {
  if (!sideChatWindow()) throw new Error(t("app.chatDock.ask.mainOnly"));
  const pane = sourcePaneId ? findPaneAnywhere(sourcePaneId) : null;
  const ssh = pane?.kind === "ssh"
    ? { kind: "terminal" as const, tileId: sessionStreamOf(pane), name: displayName(pane).slice(0, 256) }
    : null;
  const room = await ensureComposerRoom();
  openRoomSurface();
  fillRoomComposer(room.id, text);
  // 로컬 타일은 연결 없이 읽는다. SSH 연결도 호스트의 읽기 권한을 바꾸지 않는다.
  if (ssh) {
    const next = linking.then(() => linkSsh(room.id, ssh));
    linking = next.catch(() => {});
    await next;
  }
}

export async function askSideChat(sourcePaneId: string, text: string): Promise<void> {
  try {
    await fillSideChat(text, sourcePaneId);
  } catch (e) {
    showNotice(stripReason(e instanceof Error ? e.message : String(e)));
  }
}
