import { describe, expect, it } from "vitest";
import {
  addShown,
  appRow,
  failText,
  parseDeviceApp,
  parseUpdateState,
  shouldToast,
  shownList,
  updateView,
  type AppRow,
  type DeviceUpdateState,
} from "./app-update";

const self = { version: "0.1.15", update: true };

describe("앱 버전 줄", () => {
  it("다리가 없거나 아직 state 전이면 아무것도 없다", () => {
    expect(appRow({ bridge: false, app: self, pc: "0.1.16" })).toEqual({ kind: "none" });
    expect(appRow({ bridge: true, app: undefined, pc: "0.1.16" })).toEqual({ kind: "none" });
  });

  it("메인 PC 가 높을 때만 업데이트 있음 · 같거나 낮으면 최신", () => {
    expect(appRow({ bridge: true, app: self, pc: "0.1.16" })).toEqual({ kind: "available", current: "0.1.15", version: "0.1.16" });
    expect(appRow({ bridge: true, app: self, pc: "0.1.15" })).toEqual({ kind: "latest", current: "0.1.15" });
    expect(appRow({ bridge: true, app: self, pc: "0.1.14" })).toEqual({ kind: "latest", current: "0.1.15" });
    expect(appRow({ bridge: true, app: { version: "0.1.9", update: true }, pc: "0.1.10" }).kind).toBe("available");
  });

  it("앱이 받지 않는 꼴의 메인 PC 버전은 권하지 않는다", () => {
    expect(appRow({ bridge: true, app: self, pc: "0.1.16-rc.1" }).kind).toBe("latest");
    expect(appRow({ bridge: true, app: self, pc: null })).toEqual({ kind: "none" });
  });

  it("디버그 빌드(update:false)는 버전만", () => {
    expect(appRow({ bridge: true, app: { version: "0.1.15", update: false }, pc: "0.1.16" })).toEqual({ kind: "plain", current: "0.1.15" });
  });

  it("app 을 보내지 않는 옛 앱은 손으로 받기", () => {
    expect(appRow({ bridge: true, app: null, pc: "0.1.16" })).toEqual({ kind: "manual", version: "0.1.16" });
    expect(appRow({ bridge: true, app: null, pc: null })).toEqual({ kind: "none" });
  });
});

describe("다리 값 읽기", () => {
  it("app", () => {
    expect(parseDeviceApp(undefined)).toBeUndefined();
    expect(parseDeviceApp(null)).toBeNull();
    expect(parseDeviceApp({ version: "0.1.16", update: true })).toEqual({ version: "0.1.16", update: true });
    expect(parseDeviceApp({ version: "0.1.16", update: "yes" })).toEqual({ version: "0.1.16", update: false });
    expect(parseDeviceApp({ version: 16 })).toBeNull();
  });

  it("update 상태 — 모르는 단계는 버리고 모르는 이유는 null", () => {
    expect(parseUpdateState(null)).toBeNull();
    expect(parseUpdateState({ phase: "nope" })).toBeNull();
    expect(parseUpdateState({ phase: "downloading", version: "0.1.16", received: 10, total: 20, reason: null })).toEqual({
      phase: "downloading",
      version: "0.1.16",
      received: 10,
      total: 20,
      reason: null,
    });
    expect(parseUpdateState({ phase: "failed", version: "0.1.16", received: -1, total: "x", reason: "boom" })).toEqual({
      phase: "failed",
      version: "0.1.16",
      received: 0,
      total: null,
      reason: null,
    });
  });
});

describe("토스트", () => {
  const avail: AppRow = { kind: "available", current: "0.1.15", version: "0.1.16" };
  it("판마다 이 접속에 한 번", () => {
    expect(shouldToast(avail, null, [])).toBe(true);
    expect(shouldToast(avail, null, ["0.1.16"])).toBe(false);
    expect(shouldToast({ kind: "manual", version: "0.1.16" }, null, [])).toBe(true);
  });
  it("건너뛴 판과 그 아래는 띄우지 않고 더 새 판은 다시", () => {
    expect(shouldToast(avail, "0.1.16", [])).toBe(false);
    expect(shouldToast(avail, "0.1.17", [])).toBe(false);
    expect(shouldToast(avail, "0.1.15", [])).toBe(true);
  });
  it("최신 · 버전만 · 없음은 띄우지 않는다", () => {
    expect(shouldToast({ kind: "latest", current: "0.1.16" }, null, [])).toBe(false);
    expect(shouldToast({ kind: "plain", current: "0.1.16" }, null, [])).toBe(false);
    expect(shouldToast({ kind: "none" }, null, [])).toBe(false);
  });
  it("띄운 판 목록", () => {
    expect(addShown(null, "0.1.16")).toBe("0.1.16");
    expect(addShown("0.1.16", "0.1.16")).toBe("0.1.16");
    expect(addShown("0.1.16", "0.1.17")).toBe("0.1.16,0.1.17");
    expect(shownList("0.1.16,junk,,0.1.17")).toEqual(["0.1.16", "0.1.17"]);
  });
});

describe("앱 업데이트 화면", () => {
  const avail: AppRow = { kind: "available", current: "0.1.15", version: "0.1.16" };
  const st = (s: Partial<DeviceUpdateState>): DeviceUpdateState => ({
    phase: "idle",
    version: "0.1.16",
    received: 0,
    total: null,
    reason: null,
    ...s,
  });

  it("상태가 없거나 다른 판의 것이면 업데이트 있음", () => {
    expect(updateView(avail, null)).toEqual({ kind: "available", current: "0.1.15", version: "0.1.16" });
    expect(updateView(avail, st({ phase: "failed", version: "0.1.14", reason: "network" })).kind).toBe("available");
    expect(updateView(avail, st({ phase: "idle" })).kind).toBe("available");
  });

  it("내려받는 중 — 몫과 MB", () => {
    expect(updateView(avail, st({ phase: "downloading", received: 12_400_000, total: 31_000_000 }))).toEqual({
      kind: "downloading",
      current: "0.1.15",
      version: "0.1.16",
      pct: 40,
      received: "12.4",
      total: "31.0",
    });
    const unknown = updateView(avail, st({ phase: "downloading", received: 1_000_000 }));
    expect(unknown).toMatchObject({ pct: null, total: null, received: "1.0" });
  });

  it("설치하는 중 · 실패", () => {
    expect(updateView(avail, st({ phase: "installing" })).kind).toBe("installing");
    expect(updateView(avail, st({ phase: "failed", reason: "verify" }))).toMatchObject({ kind: "failed", reason: "verify" });
    expect(updateView(avail, st({ phase: "failed" }))).toMatchObject({ kind: "failed", reason: "network" });
  });

  it("다른 줄 모양", () => {
    expect(updateView({ kind: "manual", version: "0.1.16" }, null)).toEqual({ kind: "manual", version: "0.1.16" });
    expect(updateView({ kind: "latest", current: "0.1.16" }, null)).toEqual({ kind: "current", current: "0.1.16", latest: true });
    expect(updateView({ kind: "plain", current: "0.1.16" }, null)).toEqual({ kind: "current", current: "0.1.16", latest: false });
    expect(updateView({ kind: "none" }, null)).toEqual({ kind: "none" });
  });

  it("실패 이유마다 문구가 있다", () => {
    for (const r of ["network", "notfound", "verify", "install", "canceled"] as const) expect(failText(r)).toMatch(/^app\.mobile\.appUpdate\.fail\./);
  });
});
