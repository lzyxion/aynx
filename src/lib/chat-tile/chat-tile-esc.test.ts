import { describe, expect, it } from "vitest";
import { STOP_GAP_MS } from "$lib/pane/flip-convo";
import { chatTileEsc, chatTileEscInput, ESC_DOUBLE_MS, ESC_IME_GRACE_MS, type EscState } from "./chat-tile-esc";

const ESC = { key: "Escape", code: "Escape", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
const idle = (over: Partial<EscState> = {}): EscState => ({
  now: 10_000,
  composeEndAt: null,
  appLayer: false,
  open: false,
  stoppable: false,
  working: false,
  ...chatTileEscInput("", 0),
  armAt: null,
  stopAt: null,
  ...over,
});
const draft = chatTileEscInput(" 쓰던 글 ", 0);

describe("chatTileEsc — 턴 · 카드 대기", () => {
  it("답하는 중 · 카드 대기는 같은 stoppable 판정 — 글이나 첨부가 있어도 첫 Esc 에 정지한다", () => {
    for (const input of [chatTileEscInput("", 0), draft, chatTileEscInput("글과 첨부", 1)]) {
      const s = idle({ ...input, stoppable: true, working: true });
      expect(chatTileEsc(ESC, s)).toEqual({ action: "stop", armAt: null });
    }
  });

  it("연달아 눌러도 정지는 한 번 — ■ 와 같은 간격(STOP_GAP_MS)", () => {
    const s = idle({ ...draft, stoppable: true, working: true, stopAt: 10_000 });
    expect(chatTileEsc(ESC, { ...s, now: 10_000 + STOP_GAP_MS - 1 }).action).toBe("held");
    expect(chatTileEsc(ESC, { ...s, now: 10_000 + STOP_GAP_MS }).action).toBe("stop");
  });
});

describe("chatTileEsc — 쉬는 중", () => {
  it("글이 있으면 첨부 유무와 관계없이 첫 Esc 에 글만 지운다", () => {
    for (const input of [draft, chatTileEscInput("글과 첨부", 1)]) {
      expect(chatTileEsc(ESC, idle(input))).toEqual({ action: "clear", armAt: null });
    }
  });

  it("글을 지운 Esc 는 되감기의 첫 번째로 세지 않는다", () => {
    const cleared = chatTileEsc(ESC, idle({ ...draft, armAt: 9_900 }));
    expect(cleared).toEqual({ action: "clear", armAt: null });
    const first = chatTileEsc(ESC, idle({ now: 10_100, armAt: cleared.armAt }));
    expect(first).toEqual({ action: "arm", armAt: 10_100 });
    expect(chatTileEsc(ESC, idle({ now: 10_150, armAt: first.armAt }))).toEqual({ action: "rewind", armAt: null });
  });

  it.each(["", " \t\n"])("빈 칸이나 공백뿐이면 간격 안의 둘째 Esc 에 되감기를 연다 (%j)", (text) => {
    const s = idle(chatTileEscInput(text, 0));
    const first = chatTileEsc(ESC, s);
    expect(first).toEqual({ action: "arm", armAt: s.now });
    const now = s.now + ESC_DOUBLE_MS;
    expect(chatTileEsc(ESC, { ...s, now, armAt: first.armAt })).toEqual({ action: "rewind", armAt: null });
    expect(chatTileEsc(ESC, { ...s, now: now + 1, armAt: first.armAt })).toEqual({ action: "arm", armAt: now + 1 });
  });

  it("첨부만 있으면 무시하고 턴 중에는 정지한다", () => {
    const attached = idle({ ...chatTileEscInput("  ", 1), armAt: 9_900 });
    expect(chatTileEsc(ESC, attached)).toEqual({ action: "ignore", armAt: null });
    expect(chatTileEsc(ESC, { ...attached, working: true, stoppable: true }).action).toBe("stop");
  });
});

describe("chatTileEsc — IME 가 받은 Esc", () => {
  it.each([
    [{ ...ESC, isComposing: true }, null],
    [{ ...ESC, keyCode: 229 }, null],
    [{ ...ESC, key: "Process" }, null],
    [ESC, 10_000 - ESC_IME_GRACE_MS + 1],
  ] as const)("조합 중 · 끝 직후에는 흘리고 걸려 있던 셈도 지운다 (%j, %s)", (ev, composeEndAt) => {
    for (const state of [idle(), idle(draft), idle(chatTileEscInput("", 1)), idle({ ...draft, open: true }),
      idle({ ...draft, appLayer: true }), idle({ ...draft, stoppable: true, working: true }), idle({ ...draft, working: true })]) {
      for (const armAt of [null, 9_900]) {
        expect(chatTileEsc(ev, { ...state, composeEndAt, armAt })).toEqual({ action: "pass", armAt: null });
      }
    }
    expect(chatTileEsc({ ...ev, repeat: true }, idle({ ...draft, composeEndAt, armAt: 9_900 }))).toEqual({ action: "pass", armAt: null });
  });

  it("조합 끝 유예가 지나면 남은 글은 지우고 빈 칸은 첫 Esc 로 센다", () => {
    const s = idle({ composeEndAt: 10_000 - ESC_IME_GRACE_MS });
    expect(chatTileEsc(ESC, { ...s, ...draft })).toEqual({ action: "clear", armAt: null });
    expect(chatTileEsc(ESC, s)).toEqual({ action: "arm", armAt: s.now });
  });
});

describe("chatTileEsc — 두 번 누름을 끊는 사건", () => {
  const armed = idle({ ...draft, armAt: 9_900 });

  it("수식 키가 붙은 Esc · 다른 키는 흘린다", () => {
    for (const ev of [{ ...ESC, shiftKey: true }, { ...ESC, ctrlKey: true }, { ...ESC, altKey: true }, { ...ESC, metaKey: true }, { ...ESC, key: "a", code: "KeyA" }]) {
      expect(chatTileEsc(ev, armed)).toEqual({ action: "pass", armAt: null });
    }
  });

  it("전역 층 → 되풀이 → 열린 층 → 정지 → 그 밖의 일 순서로 받고 셈은 걷는다", () => {
    const open = { ...armed, open: true, stoppable: true, working: true };
    expect(chatTileEsc(ESC, { ...open, appLayer: true })).toEqual({ action: "pass", armAt: null });
    expect(chatTileEsc({ ...ESC, repeat: true }, open)).toEqual({ action: "held", armAt: null });
    expect(chatTileEsc(ESC, { ...armed, open: true })).toEqual({ action: "close", armAt: null });
    expect(chatTileEsc(ESC, open)).toEqual({ action: "close", armAt: null });
    expect(chatTileEsc(ESC, { ...open, open: false })).toEqual({ action: "stop", armAt: null });
    expect(chatTileEsc(ESC, { ...armed, working: true })).toEqual({ action: "held", armAt: null });
  });
});
