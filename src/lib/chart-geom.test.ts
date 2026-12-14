import { describe, expect, it } from "vitest";
import { arcPath, brokenLine, donutArcs, gridSteps } from "$lib/chart-geom";

describe("눈금", () => {
  it("두셋 · 1 · 2 · 2.5 · 5 단위", () => {
    expect(gridSteps(2_890_000)).toEqual([1_000_000, 2_000_000]);
    expect(gridSteps(1_150_000)).toEqual([500_000, 1_000_000]);
    expect(gridSteps(9_450_000)).toEqual([2_500_000, 5_000_000, 7_500_000]);
    expect(gridSteps(0)).toEqual([]);
    for (const top of [3, 47, 1234, 99_999, 5_000_001]) {
      const g = gridSteps(top);
      expect(g.length).toBeGreaterThanOrEqual(1);
      expect(g.length).toBeLessThanOrEqual(3);
      expect(g.at(-1)!).toBeLessThanOrEqual(top);
    }
  });
});

describe("도넛", () => {
  it("조각 사이 틈 · 작은 조각도 보인다 · 0 은 뺀다 · 하나면 고리 전체", () => {
    const arcs = donutArcs([
      { key: "a", share: 0.8 },
      { key: "b", share: 0.195 },
      { key: "c", share: 0.005 },
      { key: "d", share: 0 },
    ]);
    expect(arcs.map((a) => a.key)).toEqual(["a", "b", "c"]);
    expect(arcs[0]).toEqual({ key: "a", len: 78.8, offset: 0 });
    expect(arcs[1].offset).toBe(80);
    expect(arcs[2].len).toBe(0.6);
    expect(donutArcs([{ key: "a", share: 1 }])).toEqual([{ key: "a", len: 100, offset: 0 }]);
  });

  it("호 — 12시에서 시계 방향 · 반 넘으면 큰 호 · 고리 전체는 반원 둘", () => {
    expect(arcPath({ offset: 0, len: 25 }, 1)).toBe("M0,-1A1,1 0 0 1 1,0");
    expect(arcPath({ offset: 25, len: 60 }, 1)).toMatch(/^M1,0A1,1 0 1 1 /);
    expect(arcPath({ offset: 0, len: 100 }, 1)).toBe("M0,-1A1,1 0 1 1 0,1A1,1 0 1 1 0,-1");
  });
});

describe("끊기는 선", () => {
  it("null 에서 끊고 · 점 하나짜리 조각은 버리고 · 면은 바닥까지", () => {
    const pts = [
      { x: 0, y: 10 },
      { x: 1, y: 20 },
      { x: 2, y: null },
      { x: 3, y: 5 },
      { x: 4, y: null },
      { x: 5, y: 1 },
      { x: 6, y: 2 },
    ];
    const r = brokenLine(pts, 30);
    expect(r.line).toBe("M0,10L1,20M5,1L6,2");
    expect(r.area).toBe("M0,10L1,20L1,30L0,30ZM5,1L6,2L6,30L5,30Z");
    expect(brokenLine([], 10)).toEqual({ line: "", area: "" });
  });
});
