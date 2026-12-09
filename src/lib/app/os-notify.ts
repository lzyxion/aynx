import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { APP_TITLE } from "$lib/app/instance";

/** OS 알림은 여기 한 자리로만 — 베끼면 권한 캐시가 두 벌이 되어 권한 대화상자가 두 번 뜬다 */

export const APP = APP_TITLE;

/** 프로미스를 캐시한다(동시에 끝난 명령마다 대화상자가 뜨지 않게) · 거절도 캐시한다 · 부팅에서 미리 묻지 않는다 */
let permission: Promise<boolean> | null = null;

function allowed(): Promise<boolean> {
  if (permission) return permission;
  let unanswered = false;
  const asking = (async () => {
    try {
      if (await isPermissionGranted()) return true;
      const hidden = typeof document !== "undefined" && document.hidden;
      const granted = (await requestPermission()) === "granted";
      unanswered = !granted && hidden && notifyPermissionState() === "default";
      return granted;
    } catch {
      return false;
    }
  })();
  permission = asking;
  // 가려진 페이지는 권한 창을 못 띄워 "아직 안 물음" 으로 돌아온다(Android 앱) — 거절로 기억하면 다시 읽을 때까지 알림이 죽는다
  void asking.then(() => {
    if (unanswered && permission === asking) permission = null;
  });
  return asking;
}

/** `hasFocus()` 만으로는 최소화를 못 가른다(최소화된 창도 포커스를 쥔 것으로 보고될 때가 있다) */
export function windowFocused(): boolean {
  if (typeof document === "undefined") return false;
  return document.hasFocus() && !document.hidden;
}

/** `sendNotification` 은 동기라 그 자리에서 던질 수 있다 — `try` 를 걷으면 호출부의 `.catch` 가 못 잡는다 */
export async function notifyOs(title: string, body: string): Promise<boolean> {
  if (!(await allowed())) return false;
  try {
    sendNotification({ title, body });
    return true;
  } catch {
    return false;
  }
}

/**
 * 기기 껍데기 앱이 턴 완료 · 권한 대기 · 작업안 승인 대기를 메인 PC 에서 직접 받는다(`remote/polyfill.js` 앱 껍데기 절의 `__AYNX_DEVICE__.alerts`).
 * 그 셋의 OS 알림만 건너뛴다. 앱 안 알림(토스트 · 배너)은 그대로 띄운다.
 */
export function deviceTakesAgentAlerts(): boolean {
  const d = (globalThis as unknown as { __AYNX_DEVICE__?: { alerts?: unknown } }).__AYNX_DEVICE__;
  return d?.alerts === true;
}

export function resetNotifyPermission(): void {
  permission = null;
}

export type NotifyPermission = "granted" | "default" | "denied" | "unsupported";

/** 묻지 않고 읽기만 한다 — 원격 창의 Android 앱은 폴리필의 `Notification` 대역이 같은 값으로 답한다 */
export function notifyPermissionState(): NotifyPermission {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") return "unsupported";
  const p = window.Notification.permission;
  return p === "granted" || p === "denied" ? p : "default";
}

/** 사람이 누른 자리에서만 부른다. 물은 결과로 캐시를 바꿔 둔다 — 안 그러면 앞서 캐시된 거절이 남아 허용해도 알림이 안 뜬다 */
export async function askNotifyPermission(): Promise<NotifyPermission> {
  if (notifyPermissionState() === "unsupported") return "unsupported";
  let granted = false;
  try {
    granted = (await requestPermission()) === "granted";
  } catch {
    granted = false;
  }
  const state = notifyPermissionState();
  // 답 없이 닫혔으면(아직 안 물음) 캐시를 비워 다음 알림이 다시 묻게 둔다
  permission = state === "default" && !granted ? null : Promise.resolve(granted);
  return state;
}
