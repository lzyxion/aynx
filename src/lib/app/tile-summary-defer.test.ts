import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomEvent, RoomSummary } from "$lib/side-chat-room";
import {
  clearDeferredTileAlert,
  deferTileAlertForSummary,
  noteRoomEventForDeferredTiles,
  resetDeferredTileAlerts,
  SUMMARY_FALLBACK_MS,
  syncRoomsForSummaryDefer,
} from "./tile-summary-defer";

function roomSummary(id: string, autoSummarizeLocal = true): RoomSummary {
  return {
    room: {
      id,
      kind: "direct",
      title: id,
      members: [{ personaId: "p-1", chatId: `${id}-p-1`, cli: "claude", model: null, effort: null }],
      linkedTiles: [],
      autoDiscuss: { enabled: false, maxRounds: 6 },
      autoSummarizeLocal,
      createdAt: 0,
      updatedAt: 0,
      unreadCount: 0,
      lastPreview: "",
    },
    memberStatuses: {},
    round: { activeRound: 0, stopped: false },
    queued: 0,
  };
}

function eventOf(roomId: string, type: RoomEvent["type"], extra: Partial<RoomEvent> = {}): RoomEvent {
  return {
    type,
    roomId,
    windows: [],
    message: null,
    ...roomSummary(roomId),
    ...extra,
  };
}

afterEach(() => {
  resetDeferredTileAlerts();
  vi.useRealTimers();
});

describe("tile-summary-defer", () => {
  it("사이드 채팅 알림이 꺼져 있거나 요약 방이 없으면 미루지 않는다", () => {
    const fb = vi.fn();
    syncRoomsForSummaryDefer([roomSummary("rm-1", false)]);
    expect(deferTileAlertForSummary({ enabled: true, paneId: "p1", tileId: "ct-1", tileKind: "chat", isLocal: true, fallback: fb })).toBe(false);

    syncRoomsForSummaryDefer([roomSummary("rm-1", true)]);
    expect(deferTileAlertForSummary({ enabled: false, paneId: "p1", tileId: "ct-1", tileKind: "chat", isLocal: true, fallback: fb })).toBe(false);
    expect(fb).not.toHaveBeenCalled();
  });

  it("요약 방에서 페르소나 답이 오면 미룬 타일 알림은 취소되어 중복되지 않는다", () => {
    vi.useFakeTimers();
    const fb = vi.fn();
    syncRoomsForSummaryDefer([roomSummary("rm-1", true)]);
    expect(deferTileAlertForSummary({ enabled: true, paneId: "p1", tileId: "ct-1", tileKind: "chat", isLocal: true, fallback: fb })).toBe(true);

    noteRoomEventForDeferredTiles(
      eventOf("rm-1", "message", {
        message: {
          seq: 2,
          id: "msg-2",
          ts: 1,
          sender: { kind: "persona", personaId: "p-1", name: "비서", icon: "", roleTag: "" },
          kind: "text",
          text: "작업 요약",
          mentions: [],
          dispatch: null,
          tileRef: null,
        },
      }),
      true,
    );
    vi.advanceTimersByTime(SUMMARY_FALLBACK_MS + 1000);
    expect(fb).not.toHaveBeenCalled();
  });

  it("요약이 중단·삭제되고 방 알림이 안 떴으면 즉시 폴백 타일 알림을 띄운다", () => {
    vi.useFakeTimers();
    const fb = vi.fn();
    syncRoomsForSummaryDefer([roomSummary("rm-1", true)]);
    expect(deferTileAlertForSummary({ enabled: true, paneId: "p1", tileId: "ct-1", tileKind: "chat", isLocal: true, fallback: fb })).toBe(true);

    noteRoomEventForDeferredTiles(eventOf("rm-1", "round", { round: { activeRound: 0, stopped: true } }), false);
    expect(fb).toHaveBeenCalledTimes(1);
  });

  it("오류로 방 쪽 실패 알림이 이미 떴으면 중복 폴백을 띄우지 않는다", () => {
    vi.useFakeTimers();
    const fb = vi.fn();
    syncRoomsForSummaryDefer([roomSummary("rm-1", true)]);
    deferTileAlertForSummary({ enabled: true, paneId: "p1", tileId: "ct-1", tileKind: "chat", isLocal: true, fallback: fb });

    noteRoomEventForDeferredTiles(eventOf("rm-1", "error"), true);
    vi.advanceTimersByTime(SUMMARY_FALLBACK_MS + 1000);
    expect(fb).not.toHaveBeenCalled();
  });

  it("시간 안에 요약이 안 오면 타임아웃 폴백이 울리고, 새 턴이 시작되면 취소된다", () => {
    vi.useFakeTimers();
    const fb1 = vi.fn();
    const fb2 = vi.fn();
    syncRoomsForSummaryDefer([roomSummary("rm-1", true)]);

    deferTileAlertForSummary({ enabled: true, paneId: "p1", tileId: "ct-1", tileKind: "chat", isLocal: true, fallback: fb1 });
    deferTileAlertForSummary({ enabled: true, paneId: "p2", tileId: "ct-2", tileKind: "chat", isLocal: true, fallback: fb2 });
    clearDeferredTileAlert("p2");

    vi.advanceTimersByTime(SUMMARY_FALLBACK_MS);
    expect(fb1).toHaveBeenCalledTimes(1);
    expect(fb2).not.toHaveBeenCalled();
  });
});
