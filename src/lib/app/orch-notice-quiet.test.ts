import { describe, expect, it } from "vitest";
import { quietRunEnded, runEndedQuiet } from "./orch-notice-quiet";

describe("버리기 흐름의 끝 토스트 숨김", () => {
  it("그 앨범만 · 정한 시간 동안만", () => {
    quietRunEnded("run-a", 1000, 0);
    expect(runEndedQuiet("run-a", 500)).toBe(true);
    expect(runEndedQuiet("run-b", 500)).toBe(false);
    expect(runEndedQuiet("run-a", 1000)).toBe(false);
    expect(runEndedQuiet("run-a", 10)).toBe(false);
  });
});
