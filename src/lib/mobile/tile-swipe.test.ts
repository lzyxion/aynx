import { describe, expect, it } from "vitest";
import { browserSwipeMove, browserSwipeThrough, hasScrollRoom, swipeAxis, swipeCommits, swipeNeighbor, swipeRatio } from "./tile-swipe";

describe("swipeAxis", () => {
  it("조금 움직인 동안은 정하지 않고 · 가로가 뚜렷할 때만 넘기기다", () => {
    expect(swipeAxis(5, 3)).toBeNull();
    expect(swipeAxis(-20, 4)).toBe("swipe");
    expect(swipeAxis(4, 20)).toBe("other");
    expect(swipeAxis(20, 18)).toBe("other");
  });
});

describe("원격 브라우저 타일의 한 손가락", () => {
  const phone = { mobile: true, scale: 1, fullscreen: false, expanded: false };
  it("폰 배치의 원래 크기에서만 가로 밀기를 내준다", () => {
    expect(browserSwipeThrough(phone)).toBe(true);
    expect(browserSwipeThrough({ ...phone, scale: 1.1 })).toBe(false);
    expect(browserSwipeThrough({ ...phone, mobile: false })).toBe(false);
  });

  it("전체 화면과 대체 확장 화면에서는 1배율이어도 페이지가 가로 밀기를 받는다", () => {
    expect(browserSwipeThrough({ ...phone, fullscreen: true })).toBe(false);
    expect(browserSwipeThrough({ ...phone, expanded: true })).toBe(false);
  });

  it("페이지 끌기 문턱(6px)을 넘어도 방향을 정하기 전이나 가로 밀기에는 스크롤이 없다", () => {
    expect(browserSwipeMove("pending", 7, 2)).toBeNull();
    expect(browserSwipeMove("pending", 8, 2)).toBe("swipe");
    expect(browserSwipeMove("pending", -20, 4)).toBe("swipe");
  });

  it("세로로 시작하면 가로로 꺾어도 세로 스크롤만 보낸다", () => {
    expect(browserSwipeMove("pending", -4, 10)).toEqual({ dx: 0, dy: 20 });
    expect(browserSwipeMove("vertical", 30, -7)).toEqual({ dx: 0, dy: -14 });
  });
});

describe("swipeNeighbor", () => {
  it("줄의 앞뒤 타일만 · 끝에서는 없다", () => {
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
