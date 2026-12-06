import { describe, expect, it } from "vitest";
import type { Rect } from "./hole";
import { BoundsPump, paintedArea, type PumpIo } from "./pump";

const A: Rect = { x: 0, y: 0, w: 100, h: 100 };
const B: Rect = { x: 10, y: 0, w: 100, h: 100 };

describe("페이지가 확실히 칠한 자리", () => {
  it("기록이 없으면 null", () => {
    expect(paintedArea([], 0, 64)).toEqual({ rect: null, hist: [], wakeIn: null });
  });

  it("기다림 안의 자리들은 교집합 · 다시 잴 때를 알린다", () => {
    const p = paintedArea([{ ...A, t: 0 }, { ...B, t: 100 }], 120, 64);
    expect(p.rect).toEqual({ x: 10, y: 0, w: 90, h: 100 });
    expect(p.hist).toHaveLength(2);
    expect(p.wakeIn).toBe(45);
  });

  it("기다림이 지나면 앞 기록을 버리고 마지막 자리만", () => {
    const p = paintedArea([{ ...A, t: 0 }, { ...B, t: 100 }], 200, 64);
    expect(p.rect).toEqual(B);
    expect(p.hist).toEqual([{ ...B, t: 100 }]);
    expect(p.wakeIn).toBeNull();
  });

  it("크기가 바뀌면 작은 쪽 · 곧 할 이동도 넣는다", () => {
    expect(paintedArea([{ ...A, t: 0 }, { x: 0, y: 0, w: 80, h: 120, t: 50 }], 60, 64).rect).toEqual({ x: 0, y: 0, w: 80, h: 100 });
    expect(paintedArea([{ ...A, t: 0 }], 1000, 64, B).rect).toEqual({ x: 10, y: 0, w: 90, h: 100 });
    expect(paintedArea([{ ...A, t: 0 }], 1000, 64, { x: 500, y: 0, w: 10, h: 10 }).rect).toBeNull();
  });
});

function fakeIo() {
  const io = {
    t: 0,
    sends: [] as { rect: Rect; zoom: number }[],
    fail: 0,
    changed: 0,
    wakes: [] as number[],
    duringSend: [] as (Rect | null)[],
    pump: null as BoundsPump | null,
  };
  const port: PumpIo = {
    now: () => io.t,
    frame: () => Promise.resolve(),
    send: async (rect, zoom) => {
      io.duringSend.push(io.pump?.covered() ?? null);
      if (io.fail > 0) {
        io.fail -= 1;
        throw new Error("x");
      }
      io.sends.push({ rect, zoom });
    },
    changed: () => {
      io.changed += 1;
    },
    wake: (ms) => {
      io.wakes.push(ms);
    },
  };
  const pump = new BoundsPump(port, 64, 2);
  io.pump = pump;
  return { io, pump };
}

describe("자리 보내기 펌프", () => {
  it("선 자리와 같으면 보내지 않고 · force 뒤에는 보낸다", async () => {
    const { io, pump } = fakeIo();
    pump.placed(A, 1);
    await pump.request(A, 1);
    expect(io.sends).toEqual([]);
    pump.force();
    await pump.request(A, 1);
    expect(io.sends).toEqual([{ rect: A, zoom: 1 }]);
  });

  it("옮기는 동안 구멍은 옛 자리와 새 자리의 교집합 · 끝나면 다시 잰다", async () => {
    const { io, pump } = fakeIo();
    pump.placed(A, 1);
    io.t = 10;
    await pump.request(B, 1);
    expect(io.sends).toEqual([{ rect: B, zoom: 1 }]);
    expect(io.duringSend).toEqual([{ x: 10, y: 0, w: 90, h: 100 }]);
    expect(pump.busy).toBe(false);
    expect(pump.covered()).toEqual({ x: 10, y: 0, w: 90, h: 100 });
    expect(io.wakes.at(-1)).toBe(65);
    io.t = 200;
    expect(pump.covered()).toEqual(B);
  });

  it("한 번에 하나씩 · 기다리는 동안 들어온 것은 마지막 것만", async () => {
    const { io, pump } = fakeIo();
    pump.placed(A, 1);
    const C: Rect = { x: 30, y: 0, w: 100, h: 100 };
    const first = pump.request(B, 1);
    expect(pump.busy).toBe(true);
    void pump.request({ x: 20, y: 0, w: 100, h: 100 }, 1);
    void pump.request(C, 1);
    await first;
    expect(io.sends.map((s) => s.rect)).toEqual([B, C]);
  });

  it("배율이 바뀌면 옛 기록을 버린다", async () => {
    const { io, pump } = fakeIo();
    pump.placed(A, 1);
    await pump.request(B, 1.25);
    expect(io.duringSend).toEqual([{ x: 10, y: 0, w: 0, h: 0 }]);
    expect(pump.covered()).toEqual(B);
  });

  it("보내기에 실패하면 같은 자리도 다음에 다시 보낸다", async () => {
    const { io, pump } = fakeIo();
    pump.placed(A, 1);
    io.fail = 1;
    await pump.request(B, 1);
    expect(io.sends).toEqual([]);
    expect(pump.covered()).toEqual(A);
    await pump.request(B, 1);
    expect(io.sends).toEqual([{ rect: B, zoom: 1 }]);
  });

  it("reset 뒤에는 칠한 자리가 없고 같은 자리도 보낸다", async () => {
    const { io, pump } = fakeIo();
    pump.placed(A, 1);
    pump.reset();
    expect(pump.covered()).toBeNull();
    await pump.request(A, 1);
    expect(io.sends).toEqual([{ rect: A, zoom: 1 }]);
  });
});
