/**
 * 사이드 채팅의 끝남 · 권한 물음을 알리는 규칙 — 순수 모듈(`[ai] notify_side_chat`). 띄우는 쪽은 `app/side-chat-notify.ts`.
 *
 * AI 타일 알림과 스위치도 표도 따로다 — 짧은 질문이 잦아 타일 알림만 원하는 사람에게 함께 울리면 안 된다.
 * 알림 글에는 채팅 제목과 고정 문구만 싣는다(대화 본문 없음 · 메신저로 보내지 않는다).
 */

import type { BannerKind } from "$lib/agent-banners";
import type { Key } from "$lib/i18n/keys";
import type { LinkedTileKind, RoomEvent, RoomSummary } from "$lib/side-chat-room";

export type SideChatNotifyKind = "finished" | "failed" | "permission";

/** `"os"` = OS 알림 + 배너 */
export type SideChatNotify = "none" | "banner" | "os";

export function bannerKindOfSideChat(kind: SideChatNotifyKind): BannerKind {
  return kind === "finished" ? "stop" : kind;
}

/** 방의 실시간 사건만 본다. 권한 대기 중에는 다른 멤버의 답이 권한 배너를 밀어내지 않는다. */
export function roomNotifyKind(event: RoomEvent, before?: RoomSummary): SideChatNotifyKind | null {
  if (event.type === "deleted" || event.type === "read" || event.round.stopped) return null;
  const waiting = Object.entries(event.memberStatuses).filter(([, m]) => m.status === "permission");
  if (waiting.length) {
    return waiting.some(([id]) => before?.memberStatuses[id]?.status !== "permission") ? "permission" : null;
  }
  if (event.type === "error") return "failed";
  return event.type === "message" && event.message?.sender.kind === "persona" && event.message.kind === "text" ? "finished" : null;
}

export function shouldNotifySideChat(input: { enabled: boolean; windowFocused: boolean; chatShown: boolean }): SideChatNotify {
  if (!input.enabled) return "none";
  if (!input.windowFocused) return "os";
  return input.chatShown ? "none" : "banner";
}

const TEXT = {
  finished: "app.chatDock.notify.finished",
  failed: "app.chatDock.notify.failed",
  permission: "app.chatDock.notify.permission",
} as const satisfies Record<SideChatNotifyKind, Key>;

export function sideChatNotifyText(
  kind: SideChatNotifyKind,
  title: string,
  tr: (key: Key, params?: Record<string, string | number>) => string,
): string {
  return tr(TEXT[kind], { title });
}

/** 서버 `side_chat_room::should_summarize_tile` 와 같은 판정 — 이 타일이 끝날 때 요약을 돌릴 방 id 목록 */
export function summarizingRoomIds(
  rooms: readonly RoomSummary[],
  tileId: string,
  tileKind: LinkedTileKind,
  isLocal: boolean,
): string[] {
  const ids: string[] = [];
  for (const { room } of rooms) {
    if (room.members.length === 0) continue;
    const saved = room.linkedTiles.find((t) => t.kind === tileKind && t.tileId === tileId);
    const active = saved ? saved.autoSummarize : isLocal && !!room.autoSummarizeLocal;
    if (active) ids.push(room.id);
  }
  return ids;
}
