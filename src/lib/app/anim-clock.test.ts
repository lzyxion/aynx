import { describe, expect, it } from "vitest";
import { alignStepAnimation } from "./anim-clock";

function anim(iterations: number, easing: string | undefined, startTime: number | null = 1234) {
  return {
    startTime,
    effect: {
      getComputedTiming: () => ({ iterations }),
      getKeyframes: () => [{ easing }, { easing: "linear" }],
    },
  };
}

describe("alignStepAnimation", () => {
  it("계단식 무한 애니메이션은 시작 시각을 0 에 둔다", () => {
    const a = anim(Infinity, "steps(36)");
    expect(alignStepAnimation(a)).toBe(true);
    expect(a.startTime).toBe(0);
  });

  it("매끄러운 애니메이션 · 횟수가 정해진 애니메이션은 건드리지 않는다", () => {
    const smooth = anim(Infinity, "linear");
    const once = anim(1, "steps(10)");
    expect(alignStepAnimation(smooth)).toBe(false);
    expect(alignStepAnimation(once)).toBe(false);
    expect(smooth.startTime).toBe(1234);
    expect(once.startTime).toBe(1234);
  });

  it("이미 맞춘 것 · 효과가 없는 것은 그대로 둔다", () => {
    expect(alignStepAnimation(anim(Infinity, "steps(24)", 0))).toBe(false);
    expect(alignStepAnimation({ startTime: 5, effect: null })).toBe(false);
  });
});
