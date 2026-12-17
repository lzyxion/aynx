import { bannerKindOfSideChat, shouldNotifySideChat, sideChatNotifyText, roomNotifyKind } from "$lib/side-chat-notify";
import { t } from "$lib/i18n/i18n.svelte.js";
import { settings } from "$lib/settings.svelte.js";
import { pushAgentBanner, roomBannerSignal } from "$lib/app/agent-banners.svelte.js";
import { APP, notifyOs, windowFocused } from "$lib/app/os-notify";
import { shownRoomId } from "./side-chat-open";
import { noteRoomEventForDeferredTiles } from "./tile-summary-defer";
import type { RoomEvent, RoomSummary } from "$lib/side-chat-room";

/**
 * 사이드 채팅 알림 — 방 사건 수신에서만 부른다: 스냅숏으로 다시 맞춘 지난 일은 알리지 않는다.
 * 일반 기록(`recordNotification`)에는 적지 않는다 — 배너 저장소가 지난 알림을 쥐어 두 번 적히지 않게.
 */

export function notifyRoom(event: RoomEvent, before?: RoomSummary): void {
  const id = event.roomId;
  if (event.type === "deleted") {
    noteRoomEventForDeferredTiles(event, false);
    return;
  }
  if (event.type === "read" || event.message?.sender.kind === "user") roomBannerSignal(id, ["stop", "failed"]);
  if (!Object.values(event.memberStatuses).some(m => m.status === "permission")) roomBannerSignal(id, ["permission"]);
  const kind = roomNotifyKind(event, before);
  if (!kind) {
    noteRoomEventForDeferredTiles(event, false);
    return;
  }
  const chatShown = shownRoomId() === id;
  const where = shouldNotifySideChat({ enabled: settings.notifySideChat, windowFocused: windowFocused(), chatShown });
  if (where === "none") {
    noteRoomEventForDeferredTiles(event, false);
    return;
  }

  const title = event.room.title;
  const text = sideChatNotifyText(kind, title, t);
  const bannerKind = bannerKindOfSideChat(kind);
  pushAgentBanner({
    roomId: id,
    kind: bannerKind,
    agent: null,
    logo: null,
    label: title,
    text,
    short: t(
      bannerKind === "permission"
        ? "app.agent.banner.permission"
        : bannerKind === "failed"
          ? "app.agent.banner.failed"
          : "app.agent.banner.chat.stop",
    ),
    group: { key: `room:${id}`, label: title },
  });
  if (where === "os") void notifyOs(APP, text).catch(() => {});
  noteRoomEventForDeferredTiles(event, true);
}
