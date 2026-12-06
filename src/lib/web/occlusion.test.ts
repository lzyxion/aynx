import { describe, expect, it } from "vitest";
import { FLOAT_SELECTOR, isTransientRole, judgeFloats, overlapsAny, unionRect, type FloatProbe } from "./occlusion";

const HOLE = { x: 100, y: 100, w: 400, h: 300 };
const inside = { x: 120, y: 120, w: 50, h: 50 };
const away = { x: 600, y: 10, w: 50, h: 50 };
const p = (rect = inside, o: Partial<FloatProbe> = {}): FloatProbe => ({ rect, transient: false, shown: true, suppressed: false, ...o });

describe("겹침", () => {
  it("넓이가 있어야 겹친다 · 닿기만 하면 아니다", () => {
    expect(overlapsAny(inside, [HOLE])).toBe(true);
    expect(overlapsAny(away, [HOLE])).toBe(false);
    expect(overlapsAny({ x: 500, y: 100, w: 10, h: 10 }, [HOLE])).toBe(false);
    expect(overlapsAny({ x: 120, y: 120, w: 0, h: 50 }, [HOLE])).toBe(false);
    expect(overlapsAny(inside, [])).toBe(false);
  });
});

describe("미끄러져 들어오는 면의 자리", () => {
  it("지금 자리와 설 자리를 함께 품는다 · 빈 쪽은 버린다", () => {
    // 화면 밖에서 들어오는 토스트 — 지금 자리는 페이지와 겹치지 않아도 설 자리는 겹친다
    const now = { x: 700, y: 120, w: 100, h: 40 };
    const end = { x: 380, y: 120, w: 100, h: 40 };
    expect(unionRect(now, end)).toEqual({ x: 380, y: 120, w: 420, h: 40 });
    expect(overlapsAny(now, [HOLE])).toBe(false);
    expect(overlapsAny(unionRect(now, end), [HOLE])).toBe(true);
    expect(unionRect({ x: 0, y: 0, w: 0, h: 0 }, end)).toEqual(end);
    expect(unionRect(end, { x: 5, y: 5, w: 10, h: 0 })).toEqual(end);
  });
});

describe("떠 있는 면 판정", () => {
  it("수동 면은 구멍과 겹칠 때만 뒤로 보낸다", () => {
    expect(judgeFloats([p(away)], [HOLE]).back).toBe(false);
    expect(judgeFloats([p(inside)], [HOLE])).toEqual({ back: true, over: [true], counts: [true] });
  });

  it("창 위 층의 메뉴 · 대화 상자는 겹치지 않아도 뒤로 보낸다", () => {
    expect(judgeFloats([p(away, { transient: true })], [HOLE])).toEqual({ back: true, over: [false], counts: [true] });
    expect(judgeFloats([p(away, { transient: true })], []).back).toBe(true);
  });

  it("숨은 면 · 크기 없는 면은 세지 않는다", () => {
    expect(judgeFloats([p(inside, { shown: false })], [HOLE])).toEqual({ back: false, over: [false], counts: [false] });
    expect(judgeFloats([p({ x: 0, y: 0, w: 0, h: 0 }, { transient: true })], [HOLE]).back).toBe(false);
  });

  it("페이지 자리를 눌러 뺀 수동 면은 겹쳐도 세지 않는다 · 메뉴는 빼지 못한다", () => {
    expect(judgeFloats([p(inside, { suppressed: true })], [HOLE])).toEqual({ back: false, over: [true], counts: [false] });
    expect(judgeFloats([p(inside, { suppressed: true, transient: true })], [HOLE]).back).toBe(true);
  });
});

describe("선택자 · 역할", () => {
  it("역할과 data-float 를 고른다", () => {
    for (const s of ['[role="menu"]', '[role="dialog"]', '[role="alertdialog"]', '[role="listbox"]', '[role="tooltip"]', "[data-float]"]) {
      expect(FLOAT_SELECTOR).toContain(s);
    }
  });

  it("말풍선은 사람이 다루는 면이 아니다", () => {
    expect(isTransientRole("menu")).toBe(true);
    expect(isTransientRole("listbox")).toBe(true);
    expect(isTransientRole("tooltip")).toBe(false);
    expect(isTransientRole(null)).toBe(false);
  });
});
