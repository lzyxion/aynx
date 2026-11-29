import { describe, expect, it } from "vitest";
import { STOP_GAP_MS } from "$lib/pane/flip-convo";
import { chatTileEsc, ESC_DOUBLE_MS, ESC_IME_GRACE_MS, type EscState } from "./chat-tile-esc";

const ESC = { key: "Escape", code: "Escape", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
const idle = (over: Partial<EscState> = {}): EscState => ({
  now: 10_000,
  composeEndAt: null,
  appLayer: false,
  open: false,
  stoppable: false,
  working: false,
  empty: true,
  armAt: null,
  stopAt: null,
  ...over,
});

describe("chatTileEsc — 표의 칸", () => {
  it("열린 것이 있으면 닫기만 — 답하는 중 · 카드 대기여도 정지보다 먼저", () => {
    expect(chatTileEsc(ESC, idle({ open: true }))).toEqual({ action: "close", armAt: null });
    expect(chatTileEsc(ESC, idle({ open: true, stoppable: true, working: true })).action).toBe("close");
  });

  it("답하는 중 · 카드 대기 = 정지 — 되감기는 열리지 않는다", () => {
    expect(chatTileEsc(ESC, idle({ stoppable: true, working: true }))).toEqual({ action: "stop", armAt: null });
    // 앞에 센 Esc 가 있어도 정지다
    expect(chatTileEsc(ESC, idle({ stoppable: true, working: true, armAt: 9_900 })).action).toBe("stop");
  });

  it("연달아 눌러도 정지는 한 번 — ■ 와 같은 간격(STOP_GAP_MS)", () => {
    const s = idle({ stoppable: true, working: true, stopAt: 10_000 });
    expect(chatTileEsc(ESC, { ...s, now: 10_000 + STOP_GAP_MS - 1 }).action).toBe("held");
    expect(chatTileEsc(ESC, { ...s, now: 10_000 + STOP_GAP_MS }).action).toBe("stop");
  });

  it("■ 가 서지 않는 일하는 중(보내는 중 · 압축 · 되감기 실행)은 삼키기만", () => {
    expect(chatTileEsc(ESC, idle({ working: true }))).toEqual({ action: "held", armAt: null });
    expect(chatTileEsc(ESC, idle({ working: true, armAt: 9_900 })).action).toBe("held");
  });

  it("쉬는 중 · 빈 칸 — 한 번은 세기만, 간격 안의 두 번째가 되감기", () => {
    const first = chatTileEsc(ESC, idle());
    expect(first).toEqual({ action: "arm", armAt: 10_000 });
    expect(chatTileEsc(ESC, idle({ now: 10_300, armAt: first.armAt }))).toEqual({ action: "rewind", armAt: null });
  });

  it("쉬는 중 · 글이 있으면 한 번도 두 번도 아무 일 없음", () => {
    expect(chatTileEsc(ESC, idle({ empty: false }))).toEqual({ action: "ignore", armAt: null });
    expect(chatTileEsc(ESC, idle({ empty: false, armAt: 9_900 })).action).toBe("ignore");
  });
});

describe("chatTileEsc — 간격 경계", () => {
  it("ESC_DOUBLE_MS 까지는 두 번, 넘으면 새 첫 번째", () => {
    expect(chatTileEsc(ESC, idle({ now: 10_000 + ESC_DOUBLE_MS, armAt: 10_000 })).action).toBe("rewind");
    expect(chatTileEsc(ESC, idle({ now: 10_000 + ESC_DOUBLE_MS + 1, armAt: 10_000 }))).toEqual({ action: "arm", armAt: 10_000 + ESC_DOUBLE_MS + 1 });
  });
});

describe("chatTileEsc — 닫거나 정지한 Esc 는 첫 번째로 세지 않는다", () => {
  it("닫기 · 정지 · 삼키기 · 무시는 센 것을 걷는다", () => {
    for (const s of [idle({ open: true }), idle({ stoppable: true }), idle({ stoppable: true, stopAt: 10_000 }), idle({ working: true }), idle({ empty: false })]) {
      expect(chatTileEsc(ESC, { ...s, armAt: 9_900 }).armAt).toBeNull();
    }
  });

  it("닫은 바로 뒤의 Esc 는 첫 번째일 뿐 — 되감기가 곧바로 열리지 않는다", () => {
    const closed = chatTileEsc(ESC, idle({ open: true }));
    expect(chatTileEsc(ESC, idle({ now: 10_100, armAt: closed.armAt })).action).toBe("arm");
  });

  it("정지 뒤 턴이 끝나 쉬는 중이 돼도 곧바로 되감기가 열리지 않는다", () => {
    const stopped = chatTileEsc(ESC, idle({ stoppable: true }));
    expect(chatTileEsc(ESC, idle({ now: 10_200, armAt: stopped.armAt, stopAt: 10_000 })).action).toBe("arm");
  });
});

describe("chatTileEsc — 세지 않는 Esc", () => {
  it("IME 조합 중(isComposing · 229 · Process)은 흘린다", () => {
    for (const ev of [{ ...ESC, isComposing: true }, { ...ESC, keyCode: 229 }, { ...ESC, key: "Process" }]) {
      expect(chatTileEsc(ev, idle({ armAt: 9_900 }))).toEqual({ action: "pass", armAt: null });
    }
    expect(chatTileEsc({ ...ESC, isComposing: true }, idle({ stoppable: true })).action).toBe("pass");
  });

  it("조합이 끝난 직후(ESC_IME_GRACE_MS 안)의 Esc 도 흘린다 — 지나면 센다", () => {
    expect(chatTileEsc(ESC, idle({ composeEndAt: 10_000 - ESC_IME_GRACE_MS + 1 })).action).toBe("pass");
    expect(chatTileEsc(ESC, idle({ composeEndAt: 10_000 - ESC_IME_GRACE_MS })).action).toBe("arm");
  });

  it("수식 키가 붙은 Esc · 다른 키는 흘리고 센 것을 걷는다", () => {
    expect(chatTileEsc({ ...ESC, shiftKey: true }, idle({ armAt: 9_900 }))).toEqual({ action: "pass", armAt: null });
    expect(chatTileEsc({ ...ESC, ctrlKey: true }, idle({ stoppable: true })).action).toBe("pass");
    expect(chatTileEsc({ ...ESC, key: "a", code: "KeyA" }, idle({ armAt: 9_900 }))).toEqual({ action: "pass", armAt: null });
  });

  it("앱 전역 층(덮개 판 · 팔레트)이 떠 있으면 그쪽에 넘긴다 — 정지 · 닫기보다 먼저", () => {
    expect(chatTileEsc(ESC, idle({ appLayer: true, stoppable: true, open: true })).action).toBe("pass");
  });

  it("누르고 있는 Esc 의 되풀이는 닫기 · 정지 · 세기 없이 삼킨다", () => {
    expect(chatTileEsc({ ...ESC, repeat: true }, idle({ armAt: 9_900 }))).toEqual({ action: "held", armAt: null });
    expect(chatTileEsc({ ...ESC, repeat: true }, idle({ open: true })).action).toBe("held");
    expect(chatTileEsc({ ...ESC, repeat: true }, idle({ stoppable: true })).action).toBe("held");
  });
});
