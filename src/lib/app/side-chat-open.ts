import { chatDockOpen, chatDockSection, openChatDockAt } from "$lib/app/chat-dock.svelte.js";
import { isRemote } from "$lib/app/window.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { mobileOverlay, openMobileChat } from "$lib/app/mobile-sheets.svelte.js";
import { talk, openRoom } from "./side-chat-rooms.svelte";

export function shownRoomId(): string | null {
  const shown = isRemote && mobileLayout() ? mobileOverlay() === "chat" : chatDockOpen() && chatDockSection() === "chat";
  return shown ? talk.activeRoomId : null;
}

/** 방이 지워졌으면 `false` — 배너 저장소가 그 항목을 해결로 접는다 */
export function openRoomFromAlert(id: string): boolean {
  if (!talk.rooms.some(s => s.room.id === id)) return false;
  void openRoom(id);
  openRoomSurface();
  return true;
}

export function openRoomSurface(): void {
  if (isRemote && mobileLayout()) openMobileChat();
  else openChatDockAt("chat");
}
