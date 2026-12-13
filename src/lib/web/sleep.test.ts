import { describe, expect, it } from "vitest";
import { canSleep, WEB_SLEEP_AFTER_MS, type SleepCheck } from "./sleep";

const quiet: SleepCheck = { hidden: true, opened: true, crashed: false, playingAudio: false, loading: false };

describe("canSleep", () => {
  it("숨은 채 조용히 열린 페이지만 센다", () => {
    expect(canSleep(quiet)).toBe(true);
  });

  it("보이거나 · 열리지 않았거나 · 죽은 페이지는 세지 않는다", () => {
    expect(canSleep({ ...quiet, hidden: false })).toBe(false);
    expect(canSleep({ ...quiet, opened: false })).toBe(false);
    expect(canSleep({ ...quiet, crashed: true })).toBe(false);
  });

  it("소리를 내거나 읽는 중이면 세지 않는다", () => {
    expect(canSleep({ ...quiet, playingAudio: true })).toBe(false);
    expect(canSleep({ ...quiet, loading: true })).toBe(false);
  });

  it("5분", () => {
    expect(WEB_SLEEP_AFTER_MS).toBe(300_000);
  });
});
