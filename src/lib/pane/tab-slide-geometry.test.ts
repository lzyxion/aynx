import { describe, expect, it } from "vitest";
import { slideDistanceOf, slideOffsetAt } from "./tab-slide-geometry";

describe("slideDistanceOf", () => {
  it("bleed 조상이 없으면 캔버스 폭 + 왼쪽 거터", () => {
    expect(slideDistanceOf(1000, 8, null)).toBe(1008);
  });

  it("bleed 조상이 있으면 양쪽 바깥 폭 중 먼 쪽까지 민다", () => {
    // 왼쪽 상태바 패널 — 캔버스 왼쪽이 상자 왼쪽에서 60px
    const left = { host: { left: 60, right: 1192 }, edge: { left: 0, right: 1200 } };
    expect(slideDistanceOf(1132, 8, left)).toBe(1132 + 60);
    // 오른쪽으로 옮겨도 폭이 같으면 거리도 같다
    const right = { host: { left: 8, right: 1140 }, edge: { left: 0, right: 1200 } };
    expect(slideDistanceOf(1132, 8, right)).toBe(1132 + 60);
  });

  it("바깥 폭이 거터보다 작으면 거터(offsetLeft)를 쓴다 · 소수는 올린다", () => {
    const flush = { host: { left: 0.5, right: 999.5 }, edge: { left: 0, right: 1000 } };
    expect(slideDistanceOf(999, 8, flush)).toBe(999 + 8);
    const frac = { host: { left: 20.25, right: 980 }, edge: { left: 0, right: 1000 } };
    expect(slideDistanceOf(959, 8, frac)).toBe(959 + 21);
  });
});

describe("slideOffsetAt", () => {
  it("진행률로 두 끝 사이를 섞는다", () => {
    expect(slideOffsetAt(0, -1000, 0)).toBe(0);
    expect(slideOffsetAt(0, -1000, 0.25)).toBe(-250);
    expect(slideOffsetAt(1000, 0, 1)).toBe(0);
    expect(slideOffsetAt(-300, 500, 0.5)).toBe(100);
  });

  it("효과 밖(null · undefined)이면 0", () => {
    expect(slideOffsetAt(400, -400, null)).toBe(0);
    expect(slideOffsetAt(400, -400, undefined)).toBe(0);
  });
});
