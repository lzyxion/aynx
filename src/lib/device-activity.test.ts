import { afterEach, describe, expect, it, vi } from "vitest";
import { activityPhase, countActivity, deviceActivitySeam } from "$lib/device-activity";

describe("activityPhase · countActivity", () => {
  it("finished 와 null 은 세지 않는다", () => {
    expect(activityPhase("running")).toBe("running");
    expect(activityPhase("permission")).toBe("permission");
    expect(activityPhase("finished")).toBeNull();
    expect(activityPhase(null)).toBeNull();
  });

  it("실행 중 · 권한 대기를 센다", () => {
    expect(countActivity([])).toEqual({ running: 0, waiting: 0 });
    expect(countActivity(["running", null, "permission", "running"])).toEqual({ running: 2, waiting: 1 });
  });
});

describe("deviceActivitySeam", () => {
  const g = globalThis as unknown as { __AYNX_DEVICE__?: unknown };
  afterEach(() => {
    delete g.__AYNX_DEVICE__;
  });

  it("이음매가 없거나 함수가 아니면 null", () => {
    expect(deviceActivitySeam()).toBeNull();
    g.__AYNX_DEVICE__ = { saveBlob: () => {} };
    expect(deviceActivitySeam()).toBeNull();
    g.__AYNX_DEVICE__ = { activity: "no" };
    expect(deviceActivitySeam()).toBeNull();
  });

  it("있으면 그 함수", () => {
    const activity = vi.fn();
    g.__AYNX_DEVICE__ = { activity };
    deviceActivitySeam()?.(2, 1);
    expect(activity).toHaveBeenCalledWith(2, 1);
  });
});
