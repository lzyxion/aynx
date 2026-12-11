import { describe, expect, it } from "vitest";
import { addShown, apkUrl, appRow, parseDeviceApp, shouldToast, shownList, type AppRow } from "./app-update";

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

  it("릴리스 태그 꼴이 아닌 메인 PC 버전은 권하지 않는다", () => {
    expect(appRow({ bridge: true, app: self, pc: "0.1.16-rc.1" }).kind).toBe("latest");
    expect(appRow({ bridge: true, app: self, pc: null })).toEqual({ kind: "none" });
  });

  it("디버그 빌드(update:false)는 버전만", () => {
    expect(appRow({ bridge: true, app: { version: "0.1.15", update: false }, pc: "0.1.16" })).toEqual({ kind: "plain", current: "0.1.15" });
  });

  it("app 을 보내지 않는 옛 앱도 같은 업데이트 — 제 버전만 모른다", () => {
    expect(appRow({ bridge: true, app: null, pc: "0.1.17" })).toEqual({ kind: "available", current: null, version: "0.1.17" });
    expect(appRow({ bridge: true, app: null, pc: "0.1.17-rc.1" })).toEqual({ kind: "none" });
    expect(appRow({ bridge: true, app: null, pc: null })).toEqual({ kind: "none" });
  });
});

describe("APK 주소", () => {
  it("릴리스가 올리는 이름", () => {
    expect(apkUrl("0.1.17")).toBe("https://github.com/lzyxion/aynx/releases/download/v0.1.17/Aynx_0.1.17_android.apk");
  });
  it("x.y.z 가 아니면 null", () => {
    for (const bad of ["", "0.1", "0.1.17-rc.1", "v0.1.17", "0.1.17/../../x", "https://evil.example/x.apk", " 0.1.17"]) expect(apkUrl(bad)).toBeNull();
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
});

describe("토스트", () => {
  const avail: AppRow = { kind: "available", current: "0.1.15", version: "0.1.16" };
  it("판마다 이 접속에 한 번", () => {
    expect(shouldToast(avail, null, [])).toBe(true);
    expect(shouldToast(avail, null, ["0.1.16"])).toBe(false);
    expect(shouldToast({ kind: "available", current: null, version: "0.1.16" }, null, [])).toBe(true);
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
