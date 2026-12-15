import { describe, expect, it } from "vitest";
import { hasScrollRoom, swipeAxis, swipeCommits, swipeNeighbor, swipeRatio } from "./tile-swipe";

describe("swipeAxis", () => {
  it("조금 움직인 동안은 정하지 않고 · 가로가 뚜렷할 때만 넘기기다", () => {
    expect(swipeAxis(5, 3)).toBeNull();
    expect(swipeAxis(-20, 4)).toBe("swipe");
    expect(swipeAxis(4, 20)).toBe("other");
    expect(swipeAxis(20, 18)).toBe("other");
  });
});

describe("swipeNeighbor", () => {
  it("같은 탭의 앞뒤 타일만 · 끝에서는 없다", () => {
    const ids = ["a", "b", "c"];
    expect(swipeNeighbor(ids, "b", 1)).toBe("c");
    expect(swipeNeighbor(ids, "b", -1)).toBe("a");
    expect(swipeNeighbor(ids, "c", 1)).toBeNull();
    expect(swipeNeighbor(ids, "a", -1)).toBeNull();
    expect(swipeNeighbor(ids, "없음", 1)).toBeNull();
  });
});

describe("swipeRatio", () => {
  it("손가락을 그대로 따르고 · 옆이 없으면 조금만 · 한 화면을 넘지 않는다", () => {
    expect(swipeRatio(-100, 400, true)).toBe(-0.25);
    expect(swipeRatio(100, 400, false)).toBeCloseTo(0.055);
    expect(swipeRatio(-900, 400, true)).toBe(-1);
    expect(swipeRatio(10, 0, true)).toBe(0);
  });
});

describe("swipeCommits", () => {
  it("충분히 밀었거나 빠르게 튕기면 넘기고 · 되돌리는 쪽으로 튕기면 그대로", () => {
    expect(swipeCommits(-130, 400, 0)).toBe(true);
    expect(swipeCommits(-60, 400, 0)).toBe(false);
    expect(swipeCommits(-60, 400, -0.8)).toBe(true);
    expect(swipeCommits(-10, 400, -0.8)).toBe(false);
    expect(swipeCommits(-200, 400, 0.8)).toBe(false);
  });
});

describe("hasScrollRoom", () => {
  it("그 방향으로 남은 것이 있을 때만", () => {
    const at = (scrollLeft: number) => ({ scrollLeft, scrollWidth: 800, clientWidth: 400 });
    expect(hasScrollRoom(at(0), 1)).toBe(true);
    expect(hasScrollRoom(at(0), -1)).toBe(false);
    expect(hasScrollRoom(at(399.4), 1)).toBe(false);
    expect(hasScrollRoom(at(399.4), -1)).toBe(true);
    expect(hasScrollRoom({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 }, 1)).toBe(false);
  });
});
