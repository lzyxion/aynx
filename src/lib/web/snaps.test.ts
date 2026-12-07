import { describe, expect, it } from "vitest";
import {
  PREFETCH_TTL_MS,
  SlideGates,
  SnapCache,
  SnapPrefetches,
  snapFits,
  snapKey,
  snapSize,
  SNAP_GATE_MS,
  SNAP_KEEP,
} from "./snaps";

describe("snapSize · snapKey · snapFits", () => {
  it("rounds the slot to physical px", () => {
    expect(snapSize({ w: 662.4, h: 811 }, 2)).toEqual({ w: 1325, h: 1622 });
  });

  it("changes with generation, size and page background", () => {
    const white = "rgb(255, 255, 255)";
    const base = snapKey(3, { w: 100, h: 50 }, white);
    expect(snapKey(3, { w: 100, h: 50 }, white)).toBe(base);
    expect(snapKey(4, { w: 100, h: 50 }, white)).not.toBe(base);
    expect(snapKey(3, { w: 101, h: 50 }, white)).not.toBe(base);
    expect(snapKey(3, { w: 100, h: 50 }, "rgb(18, 18, 18)")).not.toBe(base);
    expect(snapKey(3, { w: 100, h: 50 }, null)).not.toBe(base);
  });

  it("allows edge rounding only", () => {
    expect(snapFits({ w: 100, h: 50 }, 102, 48)).toBe(true);
    expect(snapFits({ w: 100, h: 50 }, 103, 50)).toBe(false);
    expect(snapFits({ w: 100, h: 50 }, 100, 0)).toBe(false);
  });
});

describe("SnapCache", () => {
  function rig(keep?: number) {
    const revoked: string[] = [];
    return { cache: new SnapCache((u) => revoked.push(u), keep), revoked };
  }

  it("returns a photo only for the same key", () => {
    const { cache } = rig();
    cache.put("p1", "k1", "blob:1");
    expect(cache.get("p1", "k1")).toBe("blob:1");
    expect(cache.get("p1", "k2")).toBeNull();
    expect(cache.get("p2", "k1")).toBeNull();
  });

  it("keeps one photo per page and revokes the replaced one", () => {
    const { cache, revoked } = rig();
    cache.put("p1", "k1", "blob:1");
    cache.put("p1", "k2", "blob:2");
    expect(revoked).toEqual(["blob:1"]);
    expect(cache.size).toBe(1);
    cache.put("p1", "k2", "blob:2");
    expect(revoked).toEqual(["blob:1"]);
  });

  it(`evicts the least recently used past ${SNAP_KEEP}`, () => {
    const { cache, revoked } = rig(3);
    cache.put("a", "k", "blob:a");
    cache.put("b", "k", "blob:b");
    cache.put("c", "k", "blob:c");
    expect(cache.get("a", "k")).toBe("blob:a");
    cache.put("d", "k", "blob:d");
    expect(revoked).toEqual(["blob:b"]);
    expect(cache.get("b", "k")).toBeNull();
    expect(cache.size).toBe(3);
  });

  it("forget and clear revoke", () => {
    const { cache, revoked } = rig();
    cache.put("a", "k", "blob:a");
    cache.put("b", "k", "blob:b");
    cache.forget("a");
    cache.forget("missing");
    expect(revoked).toEqual(["blob:a"]);
    cache.clear();
    expect(revoked).toEqual(["blob:a", "blob:b"]);
    expect(cache.size).toBe(0);
  });
});

describe("SnapPrefetches", () => {
  function rig() {
    const pre = new SnapPrefetches<string>();
    let shots = 0;
    const shoot = () => Promise.resolve(`blob:${++shots}`);
    return { pre, shoot, shots: () => shots };
  }

  it("reuses a shot of the same key started within the TTL, and taking it uses it up", async () => {
    const { pre, shoot, shots } = rig();
    pre.start("p1", "k", 0, shoot);
    pre.start("p1", "k", 100, shoot);
    expect(shots()).toBe(1);
    await expect(pre.take("p1", "k", PREFETCH_TTL_MS - 1)).resolves.toBe("blob:1");
    expect(pre.take("p1", "k", PREFETCH_TTL_MS - 1)).toBeNull();
  });

  it("an in-flight shot is handed over as the same promise", () => {
    const pre = new SnapPrefetches<string>();
    const pending = new Promise<string>(() => {});
    pre.start("p1", "k", 0, () => pending);
    expect(pre.take("p1", "k", 50)).toBe(pending);
  });

  it("ignores another key or an expired shot", () => {
    const { pre, shoot } = rig();
    pre.start("p1", "k", 0, shoot);
    expect(pre.take("p1", "other", 10)).toBeNull();
    expect(pre.size).toBe(0);
    pre.start("p1", "k", 0, shoot);
    expect(pre.take("p1", "k", PREFETCH_TTL_MS)).toBeNull();
    expect(pre.take("p2", "k", 10)).toBeNull();
  });

  it("starts again once expired and drops expired shots of other pages", () => {
    const { pre, shoot, shots } = rig();
    pre.start("p1", "k", 0, shoot);
    pre.start("p2", "k", 10, shoot);
    pre.start("p1", "k", PREFETCH_TTL_MS, shoot);
    expect(shots()).toBe(3);
    expect(pre.size).toBe(2);
    pre.start("p1", "k", PREFETCH_TTL_MS + 20, shoot);
    expect(pre.size).toBe(1);
  });

  it("forget and clear", () => {
    const { pre, shoot } = rig();
    pre.start("a", "k", 0, shoot);
    pre.start("b", "k", 0, shoot);
    pre.forget("a");
    expect(pre.take("a", "k", 1)).toBeNull();
    pre.clear();
    expect(pre.size).toBe(0);
  });
});

describe("SlideGates", () => {
  /** 한도 시계는 손으로 당긴다 */
  function rig() {
    const timers: { fn: () => void; ms: number; live: boolean }[] = [];
    const gates = new SlideGates((fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    });
    const fireAll = () => {
      for (const t of timers) if (t.live) t.fn();
    };
    return { gates, timers, fireAll };
  }

  const settled = async (p: Promise<unknown>) => {
    let done = false;
    void p.then(() => (done = true));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    return done;
  };

  it("opens at once when no tile joined", async () => {
    const { gates } = rig();
    expect(await settled(gates.gate(1))).toBe(true);
  });

  it("waits for tiles that join after the gate in the same flush", async () => {
    const { gates } = rig();
    const g = gates.gate(1);
    let finish!: () => void;
    gates.join(1, () => new Promise<void>((r) => (finish = r)));
    expect(await settled(g)).toBe(false);
    finish();
    expect(await settled(g)).toBe(true);
  });

  it(`opens at the ${SNAP_GATE_MS}ms limit and tells late tiles`, async () => {
    const { gates, timers, fireAll } = rig();
    let late = false;
    gates.join(1, (l) => {
      void l.then(() => (late = true));
      return new Promise<void>(() => {});
    });
    const g = gates.gate(1);
    expect(timers[0]?.ms).toBe(SNAP_GATE_MS);
    expect(await settled(g)).toBe(false);
    fireAll();
    expect(await settled(g)).toBe(true);
    expect(late).toBe(true);
  });

  it("a failing tile does not hold the gate", async () => {
    const { gates } = rig();
    gates.join(1, () => Promise.reject(new Error("x")));
    expect(await settled(gates.gate(1))).toBe(true);
  });

  it("a newer slide makes the older one late", async () => {
    const { gates } = rig();
    let late = false;
    gates.join(1, (l) => {
      void l.then(() => (late = true));
      return new Promise<void>(() => {});
    });
    const old = gates.gate(1);
    gates.join(2, async () => {});
    expect(await settled(old)).toBe(true);
    expect(late).toBe(true);
    expect(await settled(gates.gate(2))).toBe(true);
  });
});
