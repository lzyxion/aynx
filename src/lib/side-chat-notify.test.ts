import { describe, expect, it } from "vitest";
import {
  bannerKindOfSideChat,
  shouldNotifySideChat,
  sideChatNotifyText,
  summarizingRoomIds,
} from "$lib/side-chat-notify";
import type { RoomSummary } from "$lib/side-chat-room";

describe("shouldNotifySideChat", () => {
  it("끄면 어떤 경우에도 알리지 않는다", () => {
    expect(shouldNotifySideChat({ enabled: false, windowFocused: false, chatShown: false })).toBe("none");
    expect(shouldNotifySideChat({ enabled: false, windowFocused: true, chatShown: false })).toBe("none");
  });

  it("창이 앞이고 그 채팅을 보고 있으면 알리지 않는다", () => {
    expect(shouldNotifySideChat({ enabled: true, windowFocused: true, chatShown: true })).toBe("none");
  });

  it("창이 앞이어도 그 채팅이 안 보이면 배너(AI 타일과 같은 표면)", () => {
    expect(shouldNotifySideChat({ enabled: true, windowFocused: true, chatShown: false })).toBe("banner");
  });

  it("창이 뒤면 채팅이 열려 있어도 OS 알림", () => {
    expect(shouldNotifySideChat({ enabled: true, windowFocused: false, chatShown: true })).toBe("os");
    expect(shouldNotifySideChat({ enabled: true, windowFocused: false, chatShown: false })).toBe("os");
  });
});

describe("sideChatNotifyText", () => {
  it("종류마다 제 문구에 채팅 제목만 싣는다", () => {
    const tr = (key: string, params?: Record<string, string | number>) => `${key}|${params?.title}`;
    expect(sideChatNotifyText("finished", "빌드 질문", tr)).toBe("app.chatDock.notify.finished|빌드 질문");
    expect(sideChatNotifyText("failed", "빌드 질문", tr)).toBe("app.chatDock.notify.failed|빌드 질문");
    expect(sideChatNotifyText("permission", "빌드 질문", tr)).toBe("app.chatDock.notify.permission|빌드 질문");
  });
});

describe("bannerKindOfSideChat", () => {
  it("끝남은 타일의 턴 끝(`stop`)과 같은 갈래 · 실패 · 권한은 그대로", () => {
    expect(bannerKindOfSideChat("finished")).toBe("stop");
    expect(bannerKindOfSideChat("failed")).toBe("failed");
    expect(bannerKindOfSideChat("permission")).toBe("permission");
  });
});

function summary(id: string, opts: { autoLocal?: boolean; linked?: { tileId: string; kind: "chat" | "terminal"; autoSummarize: boolean }[]; empty?: boolean }): RoomSummary {
  return {
    room: {
      id,
      kind: "direct",
      title: id,
      members: opts.empty ? [] : [{ personaId: "p-1", chatId: `${id}-p-1`, cli: "claude", model: null, effort: null }],
      linkedTiles: (opts.linked ?? []).map((t) => ({ ...t, name: t.tileId, autoDispatch: false })),
      autoDiscuss: { enabled: false, maxRounds: 6 },
      autoSummarizeLocal: opts.autoLocal ?? false,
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

describe("summarizingRoomIds", () => {
  it("로컬 기본 요약 켜짐 + 개별 끔 오버라이드 + SSH 명시 연결 규칙이 서버와 같다", () => {
    const rooms = [
      summary("r-default", { autoLocal: true }),
      summary("r-off", { autoLocal: true, linked: [{ tileId: "ct-1", kind: "chat", autoSummarize: false }] }),
      summary("r-on", { autoLocal: false, linked: [{ tileId: "ct-1", kind: "chat", autoSummarize: true }] }),
      summary("r-ssh", { autoLocal: false, linked: [{ tileId: "ssh-1", kind: "terminal", autoSummarize: true }] }),
      summary("r-empty", { autoLocal: true, empty: true }),
    ];
    expect(summarizingRoomIds(rooms, "ct-1", "chat", true)).toEqual(["r-default", "r-on"]);
    expect(summarizingRoomIds(rooms, "ct-other", "chat", true)).toEqual(["r-default", "r-off"]);
    expect(summarizingRoomIds(rooms, "ssh-1", "terminal", false)).toEqual(["r-ssh"]);
    expect(summarizingRoomIds(rooms, "ssh-unlinked", "terminal", false)).toEqual([]);
  });
});
