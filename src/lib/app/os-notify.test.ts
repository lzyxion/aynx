import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({
  isPermissionGranted: vi.fn(async () => false),
  requestPermission: vi.fn(async () => "denied" as string),
  sendNotification: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-notification", () => plugin);

import { askNotifyPermission, notifyOs, notifyPermissionState, resetNotifyPermission } from "./os-notify";

/** 폴리필의 `Notification` 대역과 같은 모양 — `permission` 은 정적 읽기, `requestPermission` 이 값을 바꾼다 */
function stubNotification(initial: string, answer: string) {
  const N = {
    permission: initial,
    requestPermission: vi.fn(async () => {
      N.permission = answer;
      return answer;
    }),
  };
  vi.stubGlobal("window", { Notification: N });
  plugin.requestPermission.mockImplementation(() => N.requestPermission());
  return N;
}

beforeEach(() => {
  resetNotifyPermission();
  plugin.isPermissionGranted.mockReset().mockResolvedValue(false);
  plugin.sendNotification.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("notifyPermissionState", () => {
  it("Notification 이 없으면 unsupported", () => {
    vi.stubGlobal("window", {});
    expect(notifyPermissionState()).toBe("unsupported");
  });
  it("값을 그대로 읽고 모르는 값은 default", () => {
    stubNotification("granted", "granted");
    expect(notifyPermissionState()).toBe("granted");
    stubNotification("denied", "denied");
    expect(notifyPermissionState()).toBe("denied");
    stubNotification("prompt", "denied");
    expect(notifyPermissionState()).toBe("default");
  });
});

describe("notifyOs", () => {
  it("가려진 채 물어 답을 못 받았으면 거절로 기억하지 않는다", async () => {
    const N = stubNotification("default", "default");
    vi.stubGlobal("document", { hidden: true });
    expect(await notifyOs("t", "b")).toBe(false);
    N.requestPermission.mockImplementation(async () => {
      N.permission = "granted";
      return "granted";
    });
    expect(await notifyOs("t", "b")).toBe(true);
  });
  it("보이는 채 답 없이 닫혔으면 다시 묻지 않는다", async () => {
    const N = stubNotification("default", "default");
    vi.stubGlobal("document", { hidden: false });
    expect(await notifyOs("t", "b")).toBe(false);
    expect(await notifyOs("t", "b")).toBe(false);
    expect(N.requestPermission).toHaveBeenCalledTimes(1);
  });
  it("가려진 채 받은 거절은 기억한다", async () => {
    const N = stubNotification("default", "denied");
    vi.stubGlobal("document", { hidden: true });
    expect(await notifyOs("t", "b")).toBe(false);
    expect(await notifyOs("t", "b")).toBe(false);
    expect(N.requestPermission).toHaveBeenCalledTimes(1);
  });
});

describe("askNotifyPermission", () => {
  it("허용하면 캐시된 거절을 덮어 다음 알림이 나간다", async () => {
    stubNotification("default", "granted");
    plugin.requestPermission.mockResolvedValueOnce("denied");
    expect(await notifyOs("t", "b")).toBe(false); // 거절이 캐시된다
    expect(await askNotifyPermission()).toBe("granted");
    expect(await notifyOs("t", "b")).toBe(true);
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1);
  });
  it("답 없이 닫히면 캐시를 비워 다음 알림이 다시 묻는다", async () => {
    const N = stubNotification("default", "default");
    expect(await askNotifyPermission()).toBe("default");
    N.requestPermission.mockImplementation(async () => {
      N.permission = "granted";
      return "granted";
    });
    expect(await notifyOs("t", "b")).toBe(true);
  });
  it("지원하지 않으면 묻지 않는다", async () => {
    vi.stubGlobal("window", {});
    plugin.requestPermission.mockClear();
    expect(await askNotifyPermission()).toBe("unsupported");
    expect(plugin.requestPermission).not.toHaveBeenCalled();
  });
});
