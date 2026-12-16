import { describe, expect, it } from "vitest";
import { mostUrgentDot } from "./chat-presentation";
describe("mostUrgentDot", () => {
  it("권한 > 새 답 > 답하는 중 > 없음", () => {
    expect(mostUrgentDot(["running", "finished", "permission"])).toBe("permission");
    expect(mostUrgentDot(["running", null, "finished"])).toBe("finished");
    expect(mostUrgentDot([null, "running"])).toBe("running");
    expect(mostUrgentDot([null])).toBe(null);
    expect(mostUrgentDot([])).toBe(null);
  });
});
