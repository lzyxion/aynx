/**
 * 폰 알림을 눌러 온 곳을 연다 — 턴 · 권한 알림은 그 탭 · 타일을, 작업안 알림은 작업안 화면을. 고르기는 이 화면에서만 한다
 * (원격 로컬 — 메인 PC 화면은 움직이지 않는다). 거울이 늦게 오거나 가림막이 서 있으면 [WAIT_MS] 동안 기다렸다 연다.
 * 그 사이 타일이 닫혔으면 아무것도 하지 않는다(앱만 열린 것과 같다).
 */

import { findOpenTile, parseDeviceOpen, type DeviceOpen } from "$lib/device-open";
import { isRemote } from "$lib/app/window.svelte.js";
import { veilVisible } from "$lib/app/veil.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { closeMobileOverlay, openMobilePlans } from "$lib/app/mobile-sheets.svelte.js";
import { activeTabId, focusPane, pickTab, residentWindowTabs } from "$lib/app/tabs.svelte.js";

const EVENT = "aynx-device-open";
const WAIT_MS = 30_000;

let started = false;
let pending = $state<{ open: DeviceOpen; until: number } | null>(null);

function take(): void {
  const d = (globalThis as unknown as { __AYNX_DEVICE__?: { takeOpen?: () => unknown } }).__AYNX_DEVICE__;
  const open = parseDeviceOpen(typeof d?.takeOpen === "function" ? d.takeOpen() : null);
  if (open) pending = { open, until: Date.now() + WAIT_MS };
}

/** 열었거나 기다림이 끝났으면 참 */
function tryOpen(p: { open: DeviceOpen; until: number }): boolean {
  if (Date.now() > p.until) return true;
  if (veilVisible()) return false;
  if (p.open.plans) {
    if (!mobileLayout()) return true;
    openMobilePlans();
    return true;
  }
  const hit = findOpenTile(residentWindowTabs(), p.open);
  if (!hit) return false;
  if (mobileLayout()) closeMobileOverlay();
  if (hit.tabId !== activeTabId()) pickTab(hit.tabId);
  focusPane(hit.tabId, hit.paneId);
  return true;
}

/** 부팅이 끝난 뒤 한 번 — 원격 창만. 이음매가 없으면(브라우저) `takeOpen` 이 없어 아무 일도 없다 */
export function startDeviceOpen(): void {
  if (!isRemote || started) return;
  started = true;
  window.addEventListener(EVENT, take);
  take();
  $effect.root(() => {
    // 탭 · 가림막이 바뀔 때마다 다시 본다. 시한은 아래 시계가 지킨다
    $effect(() => {
      const p = pending;
      if (p === null) return;
      void residentWindowTabs();
      if (tryOpen(p)) pending = null;
    });
    $effect(() => {
      const p = pending;
      if (p === null) return;
      const timer = setTimeout(() => {
        if (pending === p) pending = null;
      }, Math.max(0, p.until - Date.now()));
      return () => clearTimeout(timer);
    });
  });
}
