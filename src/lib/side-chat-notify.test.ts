import { describe, expect, it } from "vitest";
import {
  bannerKindOfSideChat,
  shouldNotifySideChat,
  sideChatNotifyText,
} from "$lib/side-chat-notify";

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
