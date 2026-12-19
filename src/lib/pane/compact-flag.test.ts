import { describe, expect, it } from "vitest";
import { compactAtMin, compactAtNear, compactAtTokens, defaultFlagX, pctOfX, snapCompactAt, stepCompactAt } from "./compact-flag";

describe("자동 압축 깃발 — 값", () => {
  it("CLI 별 하한 · Antigravity 는 없다", () => {
    expect([compactAtMin("claude"), compactAtMin("codex"), compactAtMin("agy")]).toEqual([10, 30, null]);
  });

  it("끄는 중 — 5% 칸 · 하한 · 90 · 92.5 넘으면 Default", () => {
    expect(snapCompactAt(53, 10)).toBe(55);
    expect(snapCompactAt(52.4, 10)).toBe(50);
    expect(snapCompactAt(2, 10)).toBe(10);
    expect(snapCompactAt(12, 30)).toBe(30);
    expect(snapCompactAt(92.5, 10)).toBe(90);
    expect(snapCompactAt(92.6, 10)).toBeNull();
    expect(snapCompactAt(100, 30)).toBeNull();
    expect(snapCompactAt(Number.NaN, 10)).toBeNull();
  });

  it("− / + — 90 넘으면 Default · Default 에서 − 는 90 · 하한에서 멈춘다", () => {
    expect(stepCompactAt(55, 1, 10)).toBe(60);
    expect(stepCompactAt(55, -1, 10)).toBe(50);
    expect(stepCompactAt(90, 1, 10)).toBeNull();
    expect(stepCompactAt(null, 1, 10)).toBeNull();
    expect(stepCompactAt(null, -1, 30)).toBe(90);
    expect(stepCompactAt(30, -1, 30)).toBe(30);
    expect(stepCompactAt(10, -1, 10)).toBe(10);
    // 서버 범위(5..=95)의 끝 값도 칸으로 다룬다
    expect(stepCompactAt(95, -1, 10)).toBe(90);
    expect(stepCompactAt(95, 1, 10)).toBeNull();
  });

  it("가까움 — 기준 10%p 밑부터 · 넘어도 · 기준 · 게이지 모르면 아님", () => {
    expect(compactAtNear(70, 59)).toBe(false);
    expect(compactAtNear(70, 60)).toBe(true);
    expect(compactAtNear(70, 85)).toBe(true);
    expect(compactAtNear(null, 99)).toBe(false);
    expect(compactAtNear(70, null)).toBe(false);
  });

  it("기준 자리 토큰 수 — 모델 창 모름은 null", () => {
    expect(compactAtTokens(55, 1_000_000)).toBe(550_000);
    expect(compactAtTokens(55, null)).toBeNull();
    expect(compactAtTokens(55, 0)).toBeNull();
  });
});

describe("자동 압축 깃발 — 자리", () => {
  it("곧은 윗변 x → % · 끝에서 거꾸로 잼 · 곡선 · 글 쪽은 자른다", () => {
    // 곡선 30 + 곧은 변 270(20..290)
    expect(pctOfX(290, 20, 290, 300)).toBe(100);
    expect(pctOfX(140, 20, 290, 300)).toBe(50);
    expect(pctOfX(0, 20, 290, 300)).toBe(10);
    expect(pctOfX(400, 20, 290, 300)).toBe(100);
    expect(pctOfX(100, 20, 290, 0)).toBe(0);
  });

  it("Default 깃대는 게이지 끝 안쪽 · 짧은 선에서도 92.5% 보다 오른쪽", () => {
    expect(defaultFlagX(290, 300)).toBe(278);
    for (const total of [60, 120, 300, 900]) {
      expect(pctOfX(defaultFlagX(500, total), 500 - total, 500, total)).toBeGreaterThan(92.5);
    }
  });
});
