import { afterEach, describe, expect, it } from "vitest";
import { deviceApp, deviceBridge } from "./device-update";

const g = globalThis as unknown as { __AYNX_DEVICE__?: unknown };

afterEach(() => {
  delete g.__AYNX_DEVICE__;
});

describe("앱 버전 이음매", () => {
  it("이음매가 없으면 아무것도 없다", () => {
    expect(deviceBridge()).toBe(false);
    expect(deviceApp()).toBeUndefined();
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
});
