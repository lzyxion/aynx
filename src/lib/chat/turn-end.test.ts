import { describe, expect, it } from "vitest";
import { adoptedTurnEnd, type TurnEnd } from "./turn-end";

const ready = (epoch: number, seq: number) => ({ epoch, seq, status: "ready" });
type PaneEnd = TurnEnd & { paneId: string };

describe("adoptedTurnEnd — 스냅숏으로 안 턴 끝(채팅 타일 — 잎 id 를 싣는다)", () => {
  it("처음 붙은 창 — 돌지 않으면 스냅숏 세대 · 번호로 선다", () => {
    expect(adoptedTurnEnd(null, ready(2, 40), { paneId: "p1" }, true)).toEqual({ paneId: "p1", epoch: 2, seq: 40 });
    expect(adoptedTurnEnd(null, { epoch: 2, seq: 40, status: "stopped" }, { paneId: "p1" }, true)).toEqual({ paneId: "p1", epoch: 2, seq: 40 });
  });

  it("돌고 있거나 · 띄우기 전(세대 0)이거나 · 과녁이 없으면 걷는다", () => {
    const prev: PaneEnd = { paneId: "p1", epoch: 2, seq: 30 };
    expect(adoptedTurnEnd(prev, { epoch: 2, seq: 40, status: "running" }, { paneId: "p1" }, false)).toBeNull();
    expect(adoptedTurnEnd(null, ready(0, 3), { paneId: "p1" }, true)).toBeNull();
    expect(adoptedTurnEnd<{ paneId: string }>(prev, ready(2, 40), null, false)).toBeNull();
  });

  it("같은 세대 · 같은 잎에 새 끝이 없으면 사건으로 받은 번호를 그대로 둔다(같은 객체)", () => {
    const prev: PaneEnd = { paneId: "p1", epoch: 2, seq: 30 };
    expect(adoptedTurnEnd(prev, ready(2, 40), { paneId: "p1" }, false)).toBe(prev);
  });

  it("새 끝이 있었거나 · 세대가 바뀌었거나 · 잎이 바뀌었으면 스냅숏 것으로 바꾼다", () => {
    const prev: PaneEnd = { paneId: "p1", epoch: 2, seq: 30 };
    expect(adoptedTurnEnd(prev, ready(2, 40), { paneId: "p1" }, true)).toEqual({ paneId: "p1", epoch: 2, seq: 40 });
    expect(adoptedTurnEnd(prev, ready(3, 41), { paneId: "p1" }, false)).toEqual({ paneId: "p1", epoch: 3, seq: 41 });
    expect(adoptedTurnEnd(prev, ready(2, 40), { paneId: "p2" }, false)).toEqual({ paneId: "p2", epoch: 2, seq: 40 });
  });
});

describe("adoptedTurnEnd — 사이드 채팅(실을 칸 없음)", () => {
  it("같은 규칙 — 돌지 않으면 서고 · 돌거나 세대 0 이면 걷고 · 같은 세대 새 끝 없음은 그대로", () => {
    expect(adoptedTurnEnd(null, ready(1, 7), {}, true)).toEqual({ epoch: 1, seq: 7 });
    expect(adoptedTurnEnd(null, { epoch: 1, seq: 7, status: "running" }, {}, true)).toBeNull();
    expect(adoptedTurnEnd(null, ready(0, 2), {}, true)).toBeNull();
    const prev: TurnEnd = { epoch: 1, seq: 5 };
    expect(adoptedTurnEnd(prev, ready(1, 9), {}, false)).toBe(prev);
    expect(adoptedTurnEnd(prev, ready(1, 9), {}, true)).toEqual({ epoch: 1, seq: 9 });
  });
});
