import { describe, expect, it } from "vitest";
import { STOP_GAP_MS } from "$lib/pane/flip-convo";
import { ESC_IME_GRACE_MS } from "$lib/chat-tile/chat-tile-esc";
import { chatDockEsc, type DockEscState } from "./side-chat-esc";

const ESC = { key: "Escape", code: "Escape", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
const s = (over: Partial<DockEscState> = {}): DockEscState => ({
  now: 10_000,
  composeEndAt: null,
  listOpen: false,
  inner: false,
  running: false,
  appLayer: false,
  stopAt: null,
  pinned: false,
  ...over,
});

describe("chatDockEsc", () => {
  it("턴이 없으면 지금 그대로 — 고정 아님 = 독 닫기 · 고정 = 흘림", () => {
    expect(chatDockEsc(ESC, s())).toBe("close");
    expect(chatDockEsc(ESC, s({ pinned: true }))).toBe("pass");
  });

  it("턴이 돌면 정지 — 고정이어도 · 독은 닫지 않는다", () => {
    expect(chatDockEsc(ESC, s({ running: true }))).toBe("stop");
    expect(chatDockEsc(ESC, s({ running: true, pinned: true }))).toBe("stop");
  });

  it("목록 · 면의 메뉴가 먼저 — 턴이 돌아도", () => {
    expect(chatDockEsc(ESC, s({ listOpen: true, running: true }))).toBe("list");
    expect(chatDockEsc(ESC, s({ inner: true, running: true }))).toBe("inner");
    expect(chatDockEsc(ESC, s({ listOpen: true, inner: true }))).toBe("list");
  });

  it("방금 보낸 정지 · 누르고 있는 Esc 는 삼키기만 — 독이 닫히지 않는다", () => {
    expect(chatDockEsc(ESC, s({ running: true, stopAt: 10_000 - 10 }))).toBe("held");
    expect(chatDockEsc(ESC, s({ running: true, stopAt: 10_000 - STOP_GAP_MS }))).toBe("stop");
    expect(chatDockEsc({ ...ESC, repeat: true }, s({ running: true }))).toBe("held");
  });

  it("한글 조합 중 · 조합이 막 끝난 Esc 는 칸의 것", () => {
    expect(chatDockEsc({ ...ESC, isComposing: true }, s({ running: true }))).toBe("pass");
    expect(chatDockEsc({ ...ESC, keyCode: 229 }, s({ running: true }))).toBe("pass");
    expect(chatDockEsc(ESC, s({ running: true, composeEndAt: 10_000 - 10 }))).toBe("pass");
    expect(chatDockEsc(ESC, s({ running: true, composeEndAt: 10_000 - ESC_IME_GRACE_MS }))).toBe("stop");
  });

  it("앱 전역 층이 떠 있으면 정지하지 않는다", () => {
    expect(chatDockEsc(ESC, s({ running: true, appLayer: true }))).toBe("close");
    expect(chatDockEsc(ESC, s({ running: true, appLayer: true, pinned: true }))).toBe("pass");
  });

  it("Esc 가 아닌 키는 흘린다", () => {
    expect(chatDockEsc({ ...ESC, key: "Enter", code: "Enter" }, s({ running: true }))).toBe("pass");
  });
});
