import { describe, expect, it } from "vitest";
import { sparklineGeometry, speedOf, speedView } from "./chat-tile-speed";

const wire = { tokS: 54, tokens: 1250, genMs: 1300, ttftMs: 850, samples: [18, 46, 54], live: true, paused: false, exact: false };

describe("speedOf", () => {
  it("유한 양수만 받고 최근 16개 버킷을 u16 범위로 정제한다", () => {
    expect(speedOf(null)).toBeNull();
    expect(speedOf({ ...wire, tokS: Infinity })).toBeNull();
    expect(speedOf({ ...wire, tokens: -1 })).toBeNull();
    expect(speedOf({ ...wire, genMs: 0 })).toBeNull();
    expect(speedOf({ ...wire, samples: [...Array(24).fill(1), -1, 65536, NaN, "2"], ttftMs: -1 })).toEqual({
      ...wire,
      samples: [...Array(12).fill(1), 0, 65535],
      ttftMs: null,
    });
    expect(speedOf({ ...wire, live: false, paused: true, ttftMs: 0 })?.paused).toBe(false);
    expect(speedOf({ ...wire, ttftMs: 0 })?.ttftMs).toBe(0);
  });
});

describe("speedView", () => {
  it("추정 · 실측, 속도 색 구간, 세 시간 단위를 표시한다", () => {
    expect(speedView(null)).toBeNull();
    expect(speedView(wire)).toMatchObject({
      label: "~54 tok/s", short: "~54/s", tone: "normal", ttftLabel: "850ms", genLabel: "1.3s", tokensLabel: "~1.3k tok",
    });
    expect(speedView({ ...wire, tokS: 24, exact: true, genMs: 72_000, ttftMs: null })).toMatchObject({
      label: "24 tok/s", short: "24/s", tone: "slow", ttftLabel: null, genLabel: "1m 12s", tokensLabel: "1.3k tok",
    });
    expect(speedView({ ...wire, tokS: 25 })?.tone).toBe("normal");
    expect(speedView({ ...wire, tokS: 79 })?.tone).toBe("normal");
    expect(speedView({ ...wire, tokS: 80 })?.tone).toBe("fast");
  });
});

describe("sparklineGeometry", () => {
  it("빈 표본은 숨기고 한 점은 낮은 수평선으로 · 큰 속도는 위로 그린다", () => {
    expect(sparklineGeometry([], 32, 13)).toBeNull();
    expect(sparklineGeometry([18], 32, 13)).toEqual({
      line: "M 0.00 7.05 L 32.00 7.05",
      area: "M 0.00 7.05 L 32.00 7.05 L 32 13 H 0 Z",
    });
    expect(sparklineGeometry([18, 110], 32, 13)?.line).toBe("M 0.00 10.20 L 32.00 1.00");
  });
});
