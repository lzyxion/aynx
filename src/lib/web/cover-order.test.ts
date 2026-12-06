import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COVER_DRAW_MAX_MS, COVER_GRACE_MS, CoverOrder, reopenAddress, veilCover, type CoverPath } from "./cover-order";

/** 프레임 · 뒤로 보내기는 손으로 푼다 · 시계는 가짜 타이머 — 뒤로가 끝나면 앞이 아니다(실패면 앞 그대로) */
function rig(opts: { shown?: boolean; front?: boolean } = {}) {
  const log: string[] = [];
  let front = opts.front ?? true;
  const frames: (() => void)[] = [];
  let backResolve: (() => void) | null = null;
  let backReject: ((e: unknown) => void) | null = null;
  const order = new CoverOrder({
    shown: () => opts.shown ?? true,
    front: () => front,
    back: () =>
      new Promise<void>((resolve, reject) => {
        log.push("back");
        backResolve = resolve;
        backReject = reject;
      }),
    seal: (on) => log.push(on ? "seal" : "unseal"),
    frame: () =>
      new Promise<void>((r) => {
        log.push("frame");
        frames.push(r);
      }),
    closeShown: () => log.push("closeShown"),
    timer: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  });
  const drawn: CoverPath[] = [];
  const draw = (p: CoverPath) => {
    log.push(`draw:${p}`);
    drawn.push(p);
  };
  const flush = () => vi.advanceTimersByTimeAsync(0);
  return {
    log,
    order,
    draw,
    drawn,
    nextFrame: async () => {
      frames.shift()?.();
      await flush();
    },
    backDone: async () => {
      front = false;
      backResolve?.();
      await flush();
    },
    backFail: async () => {
      backReject?.(new Error("x"));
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

describe("가림막을 그리기 전 순서", () => {
  it("뒤로 + 구멍 닫기 → 두 프레임 → 뒤로 끝남 → 그리기", async () => {
    const r = rig();
    r.order.raise(r.draw);
    expect(r.log).toEqual(["seal", "back", "frame"]);
    await r.nextFrame();
    await r.nextFrame();
    expect(r.drawn).toEqual([]);
    await r.backDone();
    expect(r.log).toEqual(["seal", "back", "frame", "frame", "draw:back"]);
    // 한도가 지나도 다시 그리거나 닫지 않는다
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS * 2);
    expect(r.log).not.toContain("closeShown");
    expect(r.drawn).toEqual(["back"]);
  });

  it("뒤로가 먼저 끝나도 두 프레임은 기다린다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await r.backDone();
    await r.nextFrame();
    expect(r.drawn).toEqual([]);
    await r.nextFrame();
    expect(r.drawn).toEqual(["back"]);
  });

  it("이미 뒤에 있으면 뒤로를 걸지도 기다리지도 않고 두 프레임 뒤 그린다", async () => {
    const r = rig({ front: false });
    r.order.raise(r.draw);
    await r.nextFrame();
    await r.nextFrame();
    expect(r.log).toEqual(["seal", "frame", "frame", "draw:behind"]);
  });

  it("보이는 페이지가 없으면 기다리지 않고 그린다", async () => {
    const r = rig({ shown: false });
    r.order.raise(r.draw);
    expect(r.log).toEqual(["seal", "draw:none"]);
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS * 2);
    expect(r.log).toEqual(["seal", "draw:none"]);
  });

  it("한도 + 유예 안에 뒤로 가지 않으면 보이는 페이지만 닫고 그린다 · 늦게 온 끝남은 무시", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await r.nextFrame();
    await r.nextFrame();
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS);
    expect(r.drawn).toEqual([]);
    await vi.advanceTimersByTimeAsync(COVER_GRACE_MS - 1);
    expect(r.drawn).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.log.slice(-2)).toEqual(["closeShown", "draw:closed"]);
    await r.backDone();
    expect(r.drawn).toEqual(["closed"]);
  });

  it("이미 뒤면 프레임이 멈춰도 닫지 않고 한도에서 그린다", async () => {
    const r = rig({ front: false });
    r.order.raise(r.draw);
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS);
    expect(r.log).toEqual(["seal", "frame", "draw:late"]);
  });

  it("뒤로는 끝났고 프레임만 멈췄으면 닫지 않고 한도에서 그린다 · 늦게 온 프레임은 무시", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await r.backDone();
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS - 1);
    expect(r.drawn).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.log).toEqual(["seal", "back", "frame", "draw:late"]);
    await r.nextFrame();
    await r.nextFrame();
    expect(r.drawn).toEqual(["late"]);
  });

  it("프레임이 멈추고 뒤로도 끝나지 않았으면 한도 + 유예에서 닫고 그린다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS + COVER_GRACE_MS);
    expect(r.log).toEqual(["seal", "back", "frame", "closeShown", "draw:closed"]);
    await r.backDone();
    expect(r.drawn).toEqual(["closed"]);
  });

  it("한도 시계가 앞뒤 답보다 먼저 돌아도 유예 안에 답이 오면 닫지 않는다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS);
    expect(r.drawn).toEqual([]);
    await r.backDone();
    await vi.advanceTimersByTimeAsync(COVER_GRACE_MS);
    expect(r.log).toEqual(["seal", "back", "frame", "draw:late"]);
  });

  it("뒤로가 실패하면 닫고 그린다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await r.nextFrame();
    await r.nextFrame();
    await r.backFail();
    expect(r.log.slice(-2)).toEqual(["closeShown", "draw:closed"]);
  });
});

describe("숨김은 그린 뒤", () => {
  it("열리면 뒤로만 · 그린 뒤에 숨긴다 · 걷히면 둘 다 푼다", () => {
    expect(veilCover(true, false)).toEqual({ back: true, hide: false });
    expect(veilCover(true, true)).toEqual({ back: true, hide: true });
    expect(veilCover(false, false)).toEqual({ back: false, hide: false });
    // 걷는 순간 그림 값이 아직 남아 있어도 숨기지 않는다
    expect(veilCover(false, true)).toEqual({ back: false, hide: false });
  });
});

describe("걷기", () => {
  it("그리기 전에 걷으면 그리지도 닫지도 않고 구멍을 되돌린다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await r.nextFrame();
    r.order.lower();
    expect(r.log.at(-1)).toBe("unseal");
    await r.nextFrame();
    await r.backDone();
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS * 2);
    expect(r.drawn).toEqual([]);
    expect(r.log).not.toContain("closeShown");
  });

  it("그린 뒤 걷으면 구멍만 되돌린다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await r.nextFrame();
    await r.nextFrame();
    await r.backDone();
    r.order.lower();
    expect(r.log.slice(-2)).toEqual(["draw:back", "unseal"]);
  });

  it("걷었다 다시 세우면 앞 순서의 한도는 새 순서를 건드리지 않는다", async () => {
    const r = rig();
    r.order.raise(r.draw);
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS - 10);
    r.order.lower();
    r.order.raise(r.draw);
    await vi.advanceTimersByTimeAsync(20);
    expect(r.drawn).toEqual([]);
    await vi.advanceTimersByTimeAsync(COVER_DRAW_MAX_MS + COVER_GRACE_MS);
    expect(r.drawn).toEqual(["closed"]);
    expect(r.log.filter((x) => x === "closeShown")).toHaveLength(1);
  });

  it("닫힌 페이지는 타일 명세의 주소로 다시 연다", () => {
    expect(reopenAddress("https://a.example/", "https://b.example/x")).toBe("https://a.example/");
    expect(reopenAddress(undefined, "https://b.example/x")).toBe("https://b.example/x");
    expect(reopenAddress("", "https://b.example/x")).toBe("https://b.example/x");
  });
});
