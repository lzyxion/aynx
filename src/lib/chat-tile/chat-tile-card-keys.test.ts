import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CARD_HINT_DELAY_MS,
  cardHintController,
  cardKeyAction,
  cardKeyOf,
  chatTileCardKey,
  type CardKeyEvent,
  type CardKeyState,
  type CardKeyView,
} from "./chat-tile-card-keys";

const k = (code: string, over: Partial<CardKeyEvent> = {}): CardKeyEvent => ({ code, key: code, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...over });
const ok: CardKeyState = { blocked: false, busy: false };
const PERM: CardKeyView = { kind: "perm", session: false };
const PERM3: CardKeyView = { kind: "perm", session: true };
const PLAN: CardKeyView = { kind: "plan" };
const q = (over: Partial<Extract<CardKeyView, { kind: "question" }>> = {}): CardKeyView => ({ kind: "question", options: 2, empty: false, next: false, ready: false, ...over });

describe("cardKeyOf — 조합", () => {
  it("Ctrl+1…9 · 숫자패드도 같은 뜻 · 0 은 없다", () => {
    expect(cardKeyOf(k("Digit1"))).toEqual({ kind: "num", n: 1 });
    expect(cardKeyOf(k("Digit9"))).toEqual({ kind: "num", n: 9 });
    expect(cardKeyOf(k("Numpad3"))).toEqual({ kind: "num", n: 3 });
    expect(cardKeyOf(k("Digit0"))).toBeNull();
    expect(cardKeyOf(k("Numpad0"))).toBeNull();
  });

  it("Ctrl+Enter · 숫자패드 Enter", () => {
    expect(cardKeyOf(k("Enter"))).toEqual({ kind: "enter" });
    expect(cardKeyOf(k("NumpadEnter"))).toEqual({ kind: "enter" });
  });

  it("정확히 Ctrl 하나 — 맨 키 · Alt · Shift · Meta · AltGr(Ctrl+Alt)는 아니다", () => {
    expect(cardKeyOf(k("Digit1", { ctrlKey: false }))).toBeNull();
    expect(cardKeyOf(k("Digit1", { altKey: true }))).toBeNull();
    expect(cardKeyOf(k("Digit1", { shiftKey: true }))).toBeNull();
    expect(cardKeyOf(k("Digit1", { metaKey: true }))).toBeNull();
    expect(cardKeyOf(k("Enter", { shiftKey: true }))).toBeNull();
  });

  it("다른 키는 아니다", () => {
    expect(cardKeyOf(k("KeyA"))).toBeNull();
    expect(cardKeyOf(k("Escape"))).toBeNull();
  });
});

describe("cardKeyAction — 카드 종류별 표", () => {
  it("권한 — 1 허용 · 2 거절 · 3 은 늘 허용 단추가 있을 때만", () => {
    expect(cardKeyAction({ kind: "num", n: 1 }, PERM)).toEqual({ act: "allow" });
    expect(cardKeyAction({ kind: "num", n: 2 }, PERM)).toEqual({ act: "deny" });
    expect(cardKeyAction({ kind: "num", n: 3 }, PERM)).toBeNull();
    expect(cardKeyAction({ kind: "num", n: 3 }, PERM3)).toEqual({ act: "allowSession" });
    expect(cardKeyAction({ kind: "num", n: 4 }, PERM3)).toBeNull();
    expect(cardKeyAction({ kind: "enter" }, PERM3)).toBeNull();
  });

  it("계획 — 1 승인 · 2 계속 계획 · Enter 는 아니다", () => {
    expect(cardKeyAction({ kind: "num", n: 1 }, PLAN)).toEqual({ act: "approve" });
    expect(cardKeyAction({ kind: "num", n: 2 }, PLAN)).toEqual({ act: "keep" });
    expect(cardKeyAction({ kind: "num", n: 3 }, PLAN)).toBeNull();
    expect(cardKeyAction({ kind: "enter" }, PLAN)).toBeNull();
  });

  it("질문 — 번호 = 그 선택지 · 선택지 수보다 큰 번호는 아니다", () => {
    expect(cardKeyAction({ kind: "num", n: 1 }, q())).toEqual({ act: "pick", index: 0 });
    expect(cardKeyAction({ kind: "num", n: 2 }, q())).toEqual({ act: "pick", index: 1 });
    expect(cardKeyAction({ kind: "num", n: 3 }, q())).toBeNull();
    expect(cardKeyAction({ kind: "num", n: 9 }, q({ options: 12 }))).toEqual({ act: "pick", index: 8 });
    expect(cardKeyAction({ kind: "num", n: 1 }, q({ options: 0 }))).toBeNull();
  });

  it("질문 — Enter 는 [다음](답과 무관) · 마지막이면 다 찼을 때만 [답하기] · 덜 찼으면 삼키기만", () => {
    expect(cardKeyAction({ kind: "enter" }, q({ next: true }))).toEqual({ act: "next" });
    expect(cardKeyAction({ kind: "enter" }, q({ next: true, ready: true }))).toEqual({ act: "next" });
    expect(cardKeyAction({ kind: "enter" }, q({ ready: true }))).toEqual({ act: "answer" });
    expect(cardKeyAction({ kind: "enter" }, q())).toBe("held");
  });

  it("질문이 없는 카드(터미널 안내)는 키를 받지 않는다", () => {
    expect(cardKeyAction({ kind: "num", n: 1 }, q({ empty: true, options: 0 }))).toBeNull();
    expect(cardKeyAction({ kind: "enter" }, q({ empty: true, options: 0 }))).toBeNull();
  });

  it("단추 줄(사이드 채팅) — 번호 = 단추 순서 · 단추 수보다 큰 번호 · Enter 는 아니다", () => {
    const ROW: CardKeyView = { kind: "row", count: 3 };
    expect(cardKeyAction({ kind: "num", n: 1 }, ROW)).toEqual({ act: "pick", index: 0 });
    expect(cardKeyAction({ kind: "num", n: 2 }, ROW)).toEqual({ act: "pick", index: 1 });
    expect(cardKeyAction({ kind: "num", n: 3 }, ROW)).toEqual({ act: "pick", index: 2 });
    expect(cardKeyAction({ kind: "num", n: 4 }, ROW)).toBeNull();
    expect(cardKeyAction({ kind: "enter" }, ROW)).toBeNull();
  });
});

describe("chatTileCardKey — 문", () => {
  it("받은 키 = run · 받지 않은 키 = pass", () => {
    expect(chatTileCardKey(k("Digit1"), PERM, ok)).toEqual({ action: "run", run: { act: "allow" } });
    expect(chatTileCardKey(k("Numpad2"), PERM, ok)).toEqual({ action: "run", run: { act: "deny" } });
    expect(chatTileCardKey(k("Digit3"), PERM, ok)).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Digit1", { ctrlKey: false }), PERM, ok)).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Digit5"), q(), ok)).toEqual({ action: "pass" });
  });

  it("누르고 있는 키의 되풀이 · 보내는 중은 삼키기만", () => {
    expect(chatTileCardKey(k("Digit1", { repeat: true }), PERM, ok)).toEqual({ action: "held" });
    expect(chatTileCardKey(k("Digit1"), PERM, { blocked: false, busy: true })).toEqual({ action: "held" });
    expect(chatTileCardKey(k("Enter"), q(), ok)).toEqual({ action: "held" });
  });

  it("되풀이여도 이 카드의 키가 아니면 흘린다", () => {
    expect(chatTileCardKey(k("Digit3", { repeat: true }), PERM, ok)).toEqual({ action: "pass" });
  });

  it("앱 전역 층 · 이 타일의 메뉴가 떠 있으면 흘린다", () => {
    expect(chatTileCardKey(k("Digit1"), PERM, { blocked: true, busy: false })).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Digit1", { repeat: true }), PERM, { blocked: true, busy: false })).toEqual({ action: "pass" });
  });

  it("IME 조합 중의 키는 흘린다 — isComposing · Process · 229", () => {
    expect(chatTileCardKey(k("Digit1", { isComposing: true }), PERM, ok)).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Digit1", { key: "Process" }), PERM, ok)).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Enter", { keyCode: 229 }), q({ ready: true }), ok)).toEqual({ action: "pass" });
  });

  it("질문 — 고르기 · 다음 · 답하기", () => {
    expect(chatTileCardKey(k("Digit2"), q(), ok)).toEqual({ action: "run", run: { act: "pick", index: 1 } });
    expect(chatTileCardKey(k("NumpadEnter"), q({ next: true }), ok)).toEqual({ action: "run", run: { act: "next" } });
    expect(chatTileCardKey(k("Enter"), q({ ready: true }), ok)).toEqual({ action: "run", run: { act: "answer" } });
  });

  it("단추 줄 — 같은 문(조합 중 · 막힘 · 보내는 중)을 지난다", () => {
    const ROW: CardKeyView = { kind: "row", count: 3 };
    expect(chatTileCardKey(k("Digit3"), ROW, ok)).toEqual({ action: "run", run: { act: "pick", index: 2 } });
    expect(chatTileCardKey(k("Digit1", { isComposing: true }), ROW, ok)).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Digit1"), ROW, { blocked: true, busy: false })).toEqual({ action: "pass" });
    expect(chatTileCardKey(k("Digit1"), ROW, { blocked: false, busy: true })).toEqual({ action: "held" });
  });
});

describe("cardHintController — Ctrl 을 누르는 동안만 번호", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const seen: boolean[] = [];
    const c = cardHintController((on) => seen.push(on));
    return { c, seen };
  };
  const ctrl = (over: Partial<CardKeyEvent> = {}) => ({ code: "ControlLeft", key: "Control", ...over });

  it("0.15초 눌러야 뜨고 떼면 바로 사라진다 · 오른쪽 Ctrl 도 같다", () => {
    const { c, seen } = make();
    c.keydown(ctrl(), true);
    vi.advanceTimersByTime(CARD_HINT_DELAY_MS - 1);
    expect(c.phase).toBe("pending");
    vi.advanceTimersByTime(1);
    expect(c.phase).toBe("shown");
    c.keyup(ctrl());
    expect(c.phase).toBe("idle");
    c.keydown(ctrl({ code: "ControlRight" }), true);
    vi.advanceTimersByTime(CARD_HINT_DELAY_MS);
    c.keyup(ctrl({ code: "ControlRight" }));
    expect(seen).toEqual([true, false, true, false]);
  });

  it("0.15초 전에 떼면 뜨지 않는다", () => {
    const { c, seen } = make();
    c.keydown(ctrl(), true);
    vi.advanceTimersByTime(100);
    c.keyup(ctrl());
    vi.advanceTimersByTime(500);
    expect(seen).toEqual([]);
  });

  it("뜨기 전에 다른 키가 오면 그 누름에서는 띄우지 않는다(Ctrl+C 를 길게 눌러도)", () => {
    const { c, seen } = make();
    c.keydown(ctrl(), true);
    c.keydown({ code: "KeyC", key: "c" }, true);
    vi.advanceTimersByTime(1000);
    c.keydown(ctrl({ repeat: true }), true);
    vi.advanceTimersByTime(1000);
    expect(c.phase).toBe("skip");
    c.keyup(ctrl());
    expect(c.phase).toBe("idle");
    expect(seen).toEqual([]);
  });

  it("뜬 뒤의 숫자 키 · 되풀이는 상태를 바꾸지 않는다", () => {
    const { c, seen } = make();
    c.keydown(ctrl(), true);
    vi.advanceTimersByTime(CARD_HINT_DELAY_MS);
    c.keydown({ code: "Digit2", key: "2" }, true);
    c.keydown(ctrl({ repeat: true }), true);
    expect(c.phase).toBe("shown");
    expect(seen).toEqual([true]);
  });

  it("blur · 포커스 나감(reset) — 뜬 것도 기다리던 것도 끈다", () => {
    const { c, seen } = make();
    c.keydown(ctrl(), true);
    vi.advanceTimersByTime(CARD_HINT_DELAY_MS);
    c.reset();
    expect(c.phase).toBe("idle");
    c.keydown(ctrl(), true);
    c.reset();
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([true, false]);
  });

  it("포커스가 오기 전부터 누르던 Ctrl(되풀이) · 조합 중 · 대기 카드 없음은 띄우지 않는다", () => {
    const { c, seen } = make();
    c.keydown(ctrl({ repeat: true }), true);
    c.keydown(ctrl({ isComposing: true }), true);
    c.keydown(ctrl({ key: "Process", keyCode: 229 }), true);
    c.keydown(ctrl(), false);
    vi.advanceTimersByTime(1000);
    expect(c.phase).toBe("idle");
    expect(seen).toEqual([]);
  });
});
