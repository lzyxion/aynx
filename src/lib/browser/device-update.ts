/**
 * Aynx 폰 앱의 앱 안 업데이트 이음매(`remote/polyfill.js` 의 앱 껍데기 절이 `__AYNX_DEVICE__.app` · `.update` 를 건다).
 * 프런트는 기기를 모른다 — 이음매가 없으면(브라우저로 연 원격 창 · 메인 PC 창) 모두 없음 · 아무 일 없음이다.
 * 앱에 넘기는 것은 버전 숫자뿐이다. 주소는 앱이 짓는다.
 */

import { parseDeviceApp, parseUpdateState, type DeviceAppSeen, type DeviceUpdateState } from "$lib/mobile/app-update";

/** `state` · `update` 가 올 때마다 — 내용은 없고 다시 읽으라는 뜻이다 */
export const DEVICE_UPDATE_EVENT = "aynx-device-update";

interface DeviceSeam {
  app?: unknown;
  update?: { start?: unknown; cancel?: unknown; state?: unknown };
}

function device(): DeviceSeam | null {
  const d = (globalThis as unknown as { __AYNX_DEVICE__?: DeviceSeam }).__AYNX_DEVICE__;
  return d && typeof d === "object" ? d : null;
}

/** 앱 다리가 있다(폰 앱 안이다) */
export function deviceBridge(): boolean {
  return device() !== null;
}

export function deviceApp(): DeviceAppSeen {
  const d = device();
  return d ? parseDeviceApp(d.app) : undefined;
}

export function deviceUpdateState(): DeviceUpdateState | null {
  return parseUpdateState(device()?.update?.state);
}

export function startDeviceUpdate(version: string): void {
  const start = device()?.update?.start;
  if (typeof start === "function") start(version);
}

export function cancelDeviceUpdate(): void {
  const cancel = device()?.update?.cancel;
  if (typeof cancel === "function") cancel();
}
