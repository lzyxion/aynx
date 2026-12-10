import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelDeviceUpdate, deviceApp, deviceBridge, deviceUpdateState, startDeviceUpdate } from "./device-update";

const g = globalThis as unknown as { __AYNX_DEVICE__?: unknown };

afterEach(() => {
  delete g.__AYNX_DEVICE__;
});

describe("앱 업데이트 이음매", () => {
  it("이음매가 없으면 아무것도 없고 부르기는 조용히 지나간다", () => {
    expect(deviceBridge()).toBe(false);
    expect(deviceApp()).toBeUndefined();
    expect(deviceUpdateState()).toBeNull();
    expect(() => startDeviceUpdate("0.1.16")).not.toThrow();
    expect(() => cancelDeviceUpdate()).not.toThrow();
  });

  it("옛 앱(app 없음) · state 전 · 새 앱", () => {
    const d: { app?: unknown } = {};
    g.__AYNX_DEVICE__ = d;
    expect(deviceBridge()).toBe(true);
    expect(deviceApp()).toBeUndefined();
    d.app = null;
    expect(deviceApp()).toBeNull();
    d.app = { version: "0.1.16", update: true };
    expect(deviceApp()).toEqual({ version: "0.1.16", update: true });
  });

  it("버전 숫자만 넘긴다", () => {
    const start = vi.fn();
    const cancel = vi.fn();
    g.__AYNX_DEVICE__ = { update: { start, cancel, state: { phase: "installing", version: "0.1.16", received: 5, total: 5, reason: null } } };
    startDeviceUpdate("0.1.16");
    cancelDeviceUpdate();
    expect(start).toHaveBeenCalledWith("0.1.16");
    expect(cancel).toHaveBeenCalledOnce();
    expect(deviceUpdateState()?.phase).toBe("installing");
  });
});
