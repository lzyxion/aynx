import { describe, expect, it } from "vitest";
import { STOP_GAP_MS, stopReady } from "./flip-convo";

describe("stopReady — 연타 방지", () => {
  it("처음은 보낸다", () => {
    expect(stopReady(null, 5)).toBe(true);
  });
  it("틈 안의 다시 누름은 버리고 틈이 지나면 보낸다", () => {
    expect(stopReady(1000, 1000 + STOP_GAP_MS - 1)).toBe(false);
    expect(stopReady(1000, 1000 + STOP_GAP_MS)).toBe(true);
  });
});
