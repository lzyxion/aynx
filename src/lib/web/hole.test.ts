import { describe, expect, it } from "vitest";
import { bandColour, HOLE_INSET, holesClipPath, innerRadius, inset, inter, observationMargins, rectKey, snapIn, toLogical } from "./hole";

describe("교집합 · 줄이기 · 픽셀 맞춤", () => {
  it("겹치는 몫만 · 닿기만 하거나 떨어지면 null", () => {
    expect(inter({ x: 0, y: 0, w: 100, h: 50 }, { x: 40, y: 10, w: 100, h: 100 })).toEqual({ x: 40, y: 10, w: 60, h: 40 });
    expect(inter({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBeNull();
    expect(inter({ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 50, w: 10, h: 10 })).toBeNull();
    expect(inter(null, { x: 0, y: 0, w: 10, h: 10 })).toBeNull();
  });

  it("사방으로 줄이고 · 줄일 몫이 없으면 null", () => {
    expect(inset({ x: 10, y: 20, w: 100, h: 50 }, 2)).toEqual({ x: 12, y: 22, w: 96, h: 46 });
    expect(inset({ x: 0, y: 0, w: 4, h: 100 }, 2)).toBeNull();
    expect(inset(null, 2)).toBeNull();
  });

  it("장치 픽셀 안쪽으로 반올림한다", () => {
    expect(snapIn({ x: 10.2, y: 0.1, w: 100.5, h: 50 }, 2)).toEqual({ x: 10.5, y: 0.5, w: 100, h: 49.5 });
    expect(snapIn({ x: 1.5, y: 2.5, w: 10, h: 10 }, 0)).toEqual({ x: 2, y: 3, w: 9, h: 9 });
    expect(snapIn({ x: 0.2, y: 0, w: 0.5, h: 10 }, 1)).toBeNull();
  });
});

describe("AI 관찰 화면의 여백", () => {
  const page = { x: 100, y: 100, w: 640, h: 400 };

  it.each([
    { x: 0, y: 98, w: 840, h: 404 },
    { x: 98, y: 0, w: 644, h: 600 },
  ])("인계 뒤 슬롯($w × $h)이 다 찰 때까지 여백만 타일 색을 유지한다", (slot) => {
    const observing = observationMargins(true, false, page, page);
    expect(observing).toBe(true);
    const covered = inter(slot, page);
    const restoring = observationMargins(false, observing, slot, covered);
    expect(restoring).toBe(true);
    expect(inset(covered, HOLE_INSET)).toEqual(inset(page, HOLE_INSET));
    expect(observationMargins(false, restoring, slot, slot)).toBe(false);
    expect(observationMargins(false, false, slot, covered)).toBe(false);
  });

  it("이동 중 겹친 자리가 없으면 구멍이 닫혀도 여백을 유지한다", () => {
    expect(observationMargins(false, true, page, null)).toBe(true);
    expect(observationMargins(false, true, null, null)).toBe(false);
  });
});

describe("논리 px · 같은 자리 열쇠", () => {
  it("배율을 곱하고 · 못 쓸 배율은 1", () => {
    expect(toLogical({ x: 8, y: 16, w: 80, h: 40 }, 1.25)).toEqual({ x: 10, y: 20, w: 100, h: 50 });
    expect(toLogical({ x: 8, y: 16, w: 80, h: 40 }, 0)).toEqual({ x: 8, y: 16, w: 80, h: 40 });
  });

  it("배율이 다르면 같은 CSS 자리도 다른 열쇠", () => {
    const r = { x: 1, y: 2, w: 3, h: 4 };
    expect(rectKey(r, 1)).toBe(rectKey({ ...r }, 1));
    expect(rectKey(r, 1)).not.toBe(rectKey(r, 1.25));
  });
});

describe("앱 바탕의 구멍 clip-path", () => {
  const OUTER = "M-1 -1H100000V100000H-1Z";

  it("구멍이 없으면 빈 글자", () => {
    expect(holesClipPath([])).toBe("");
  });

  it("각진 구멍 하나", () => {
    expect(holesClipPath([{ rect: { x: 10, y: 20, w: 100, h: 50 }, radius: 0 }])).toBe(
      `path(evenodd, "${OUTER}M10 20H110V70H10Z")`,
    );
  });

  it("아래 두 모서리만 둥글다", () => {
    expect(holesClipPath([{ rect: { x: 10, y: 20, w: 100, h: 50 }, radius: 8 }])).toBe(
      `path(evenodd, "${OUTER}M10 20H110V62A8 8 0 0 1 102 70H18A8 8 0 0 1 10 62Z")`,
    );
  });

  it("반지름은 반 폭 · 반 높이를 넘지 않고 · 소수는 둘째 자리까지", () => {
    expect(holesClipPath([{ rect: { x: 0, y: 0, w: 10, h: 100 }, radius: 20 }])).toBe(
      `path(evenodd, "${OUTER}M0 0H10V95A5 5 0 0 1 5 100H5A5 5 0 0 1 0 95Z")`,
    );
    expect(holesClipPath([{ rect: { x: 1 / 3, y: 0, w: 10, h: 10 }, radius: 0 }])).toContain("M0.33 0H10.33");
  });

  it("구멍 여럿은 고리를 잇는다", () => {
    const out = holesClipPath([
      { rect: { x: 0, y: 0, w: 10, h: 10 }, radius: 0 },
      { rect: { x: 20, y: 0, w: 10, h: 10 }, radius: 0 },
    ]);
    expect(out).toBe(`path(evenodd, "${OUTER}M0 0H10V10H0ZM20 0H30V10H20Z")`);
  });
});

describe("모서리 · 틈 색", () => {
  it("안쪽 반지름은 테두리를 빼고 0 아래로 가지 않는다", () => {
    expect(innerRadius(10, 1)).toBe(9);
    expect(innerRadius(1, 2)).toBe(0);
    expect(innerRadius(Number.NaN, 1)).toBe(0);
  });

  it("불투명한 rgb 만 띠 색으로", () => {
    expect(bandColour("rgb(1, 2, 3)")).toBe("rgb(1, 2, 3)");
    expect(bandColour(" rgba(10, 20, 30, 1) ")).toBe("rgb(10, 20, 30)");
    expect(bandColour("rgba(10, 20, 30, 0.5)")).toBeNull();
    expect(bandColour("rgba(0, 0, 0, 0)")).toBeNull();
    expect(bandColour("rgb(256, 0, 0)")).toBeNull();
    expect(bandColour("#ffffff")).toBeNull();
    expect(bandColour("")).toBeNull();
  });
});
