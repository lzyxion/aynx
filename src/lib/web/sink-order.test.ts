import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SINK_SETTLE_MS, sinkThenHide, type SinkIo } from "./sink-order";

/** 가라앉히기 · 프레임은 손으로 푼다 · 지연은 가짜 타이머 */
function rig(opts: { sinkFails?: boolean; wake?: boolean } = {}) {
  const log: string[] = [];
  const frames: (() => void)[] = [];
  let sinkDone: (() => void) | null = null;
  let wakers: (() => void)[] = [];
  let keep = false;
  const io: SinkIo = {
    closeHole: () => log.push("closeHole"),
    sink: () =>
      new Promise<void>((resolve, reject) => {
        log.push("sink");
        sinkDone = opts.sinkFails ? () => reject(new Error("x")) : resolve;
      }),
    frame: () =>
      new Promise<void>((r) => {
        log.push("frame");
        frames.push(r);
      }),
    wait: (ms) =>
      new Promise<void>((r) => {
        log.push(`wait:${ms}`);
        setTimeout(r, ms);
      }),
    hide: async () => {
      log.push("hide");
    },
    keep: () => keep,
    wake: opts.wake ? () => new Promise<void>((r) => wakers.push(r)) : undefined,
  };
  const flush = () => vi.advanceTimersByTimeAsync(0);
  return {
    log,
    io,
    setKeep: (v: boolean) => {
      keep = v;
    },
    sinkDone: async () => {
      sinkDone?.();
      await flush();
    },
    nextFrame: async () => {
      frames.shift()?.();
      await flush();
    },
    wake: async () => {
      const waiting = wakers;
      wakers = [];
      for (const f of waiting) f();
      await flush();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("페이지 하나 숨기기 순서", () => {
  it("구멍 닫기 + 가라앉히기 → 두 프레임 → 지연 → 숨김", async () => {
    const r = rig();
    const done = sinkThenHide(r.io);
    expect(r.log).toEqual(["closeHole", "sink"]);
    await r.sinkDone();
    await r.nextFrame();
    await r.nextFrame();
    expect(r.log).toEqual(["closeHole", "sink", "frame", "frame", `wait:${SINK_SETTLE_MS}`]);
    await vi.advanceTimersByTimeAsync(SINK_SETTLE_MS - 1);
    expect(r.log).not.toContain("hide");
    await vi.advanceTimersByTimeAsync(1);
    expect(r.log.at(-1)).toBe("hide");
    await expect(done).resolves.toBe(true);
  });

  it("가라앉히기가 끝나기 전에는 프레임도 세지 않는다", async () => {
    const r = rig();
    void sinkThenHide(r.io);
    await vi.advanceTimersByTimeAsync(SINK_SETTLE_MS * 4);
    expect(r.log).toEqual(["closeHole", "sink"]);
  });

  it("가라앉히기가 실패해도 같은 순서로 숨긴다", async () => {
    const r = rig({ sinkFails: true });
    const done = sinkThenHide(r.io);
    await r.sinkDone();
    await r.nextFrame();
    await r.nextFrame();
    await vi.advanceTimersByTimeAsync(SINK_SETTLE_MS);
    expect(r.log.at(-1)).toBe("hide");
    await expect(done).resolves.toBe(true);
  });

  it("기다리는 동안 다시 보여야 하면 깨워서 숨기지 않는다", async () => {
    const r = rig({ wake: true });
    const done = sinkThenHide(r.io);
    await r.sinkDone();
    await r.nextFrame();
    r.setKeep(true);
    await r.wake();
    await expect(done).resolves.toBe(false);
    expect(r.log).not.toContain("hide");
  });

  it("깨웠는데 다시 보일 일이 아니면 남은 기다림을 마저 기다린다", async () => {
    const r = rig({ wake: true });
    const done = sinkThenHide(r.io);
    await r.sinkDone();
    await r.wake();
    await r.nextFrame();
    await r.nextFrame();
    await vi.advanceTimersByTimeAsync(SINK_SETTLE_MS - 1);
    expect(r.log).not.toContain("hide");
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toBe(true);
  });

  it("깨움은 여러 번 온다 — 처음엔 보일 일이 아니어도 다음 깨움에 보여야 하면 곧바로 그만둔다", async () => {
    const r = rig({ wake: true });
    const done = sinkThenHide(r.io);
    await r.sinkDone();
    await r.wake();
    await r.nextFrame();
    await r.nextFrame();
    r.setKeep(true);
    await r.wake();
    await expect(done).resolves.toBe(false);
    expect(r.log).not.toContain("hide");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("가라앉힌 때 이미 다시 보여야 하면 프레임 · 지연을 기다리지 않는다", async () => {
    const r = rig({ wake: true });
    const done = sinkThenHide(r.io);
    r.setKeep(true);
    await r.sinkDone();
    await expect(done).resolves.toBe(false);
    expect(r.log).not.toContain("hide");
  });

  it("기다림이 끝났을 때 다시 보여야 하면 숨기지 않는다", async () => {
    const r = rig();
    const done = sinkThenHide(r.io);
    await r.sinkDone();
    await r.nextFrame();
    await r.nextFrame();
    r.setKeep(true);
    await vi.advanceTimersByTimeAsync(SINK_SETTLE_MS);
    await expect(done).resolves.toBe(false);
    expect(r.log).not.toContain("hide");
  });
});
