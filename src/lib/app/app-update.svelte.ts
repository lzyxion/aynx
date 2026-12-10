/**
 * Aynx 폰 앱의 앱 안 업데이트 — 원격 창 쪽 상태. 알리기만 한다. 내려받기 · 설치는 사람이 [업데이트]를 누를 때만(사용자 결정 2026-12-10).
 * 판정은 `mobile/app-update`, 앱과의 이음매는 `browser/device-update` 다. 폰 앱이 아닌 곳에서는 아무것도 보이지 않는다.
 * 메인 PC 버전은 `getVersion()` 이다 — 원격 창에서는 폴리필이 관문 ws `hello` 의 메인 PC 버전을 돌려준다.
 */

import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t } from "$lib/i18n/i18n.svelte.js";
import { toast } from "$lib/toast.svelte.js";
import { isRemote } from "$lib/ipc";
import { veilVisible } from "$lib/app/veil.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { openMobileSettings } from "$lib/app/mobile-sheets.svelte.js";
import {
  cancelDeviceUpdate,
  DEVICE_UPDATE_EVENT,
  deviceApp,
  deviceBridge,
  deviceUpdateState,
  startDeviceUpdate,
} from "$lib/browser/device-update";
import {
  addShown,
  appRow,
  failText,
  RELEASES_URL,
  SHOWN_KEY,
  shouldToast,
  shownList,
  SKIP_KEY,
  updateView,
  type AppRow,
  type AppUpdateView,
  type DeviceAppSeen,
  type DeviceUpdateState,
} from "$lib/mobile/app-update";

let bridge = $state(false);
let app = $state<DeviceAppSeen>(undefined);
let pc = $state<string | null>(null);
let state = $state<DeviceUpdateState | null>(null);
let skipped = $state<string | null>(null);
let started = false;
/** 이 페이지에서 사람이 [업데이트]를 눌렀다 — 폰 배치가 아닐 때 실패를 토스트로 알릴지 */
let startedHere: string | null = null;

function readStore(store: () => Storage, key: string): string | null {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
}

function writeStore(store: () => Storage, key: string, value: string): void {
  try {
    store().setItem(key, value);
  } catch {
    /* 막힌 저장소 — 이 페이지 동안만 */
  }
}

export function appUpdateRow(): AppRow {
  return appRow({ bridge, app, pc });
}

export function appUpdateView(): AppUpdateView {
  return updateView(appUpdateRow(), state);
}

/** 원격 창만 · 부팅 뒤 한 번 */
export function startAppUpdate(): void {
  if (!isRemote || started) return;
  started = true;
  skipped = readStore(() => localStorage, SKIP_KEY);
  read();
  window.addEventListener(DEVICE_UPDATE_EVENT, read);
  void getVersion()
    .then((v) => {
      pc = v;
    })
    .catch(() => {});
  $effect.root(() => {
    // 가림막이 걷힌 뒤에 띄운다
    $effect(() => {
      const row = appUpdateRow();
      if (veilVisible() || (row.kind !== "available" && row.kind !== "manual")) return;
      const shown = shownList(readStore(() => sessionStorage, SHOWN_KEY));
      if (!shouldToast(row, skipped, shown)) return;
      writeStore(() => sessionStorage, SHOWN_KEY, addShown(shown.join(","), row.version));
      announce(row);
    });
  });
}

function read(): void {
  const before = state;
  bridge = deviceBridge();
  app = deviceApp();
  state = deviceUpdateState();
  if (startedHere !== null && !mobileLayout() && state?.phase === "failed" && before?.phase !== "failed" && state.version === startedHere) {
    startedHere = null;
    toast.error(t(failText(state.reason ?? "network")));
  }
}

function announce(row: Extract<AppRow, { kind: "available" | "manual" }>): void {
  const title = t("app.mobile.appUpdate.toast.title", { version: row.version });
  const sub = row.kind === "available" ? t("app.update.toast.available.sub", { current: row.current }) : undefined;
  toast.info(sub ? `${title} · ${sub}` : title, {
    ms: 15000,
    tag: "app-update",
    notice: { icon: "download", tone: "accent", title, sub },
    actions: [
      { label: t("app.mobile.appUpdate.update"), run: () => updateFromToast(), id: "app-update-go", primary: true },
      { label: t("app.update.toast.later"), run: () => {}, id: "app-update-later" },
    ],
  });
}

/** 폰 배치는 앱 업데이트 화면으로. 아니면(태블릿 등 넓은 배치 — 그 화면이 없다) 바로 받기 · 옛 앱은 릴리스 페이지 */
function updateFromToast(): void {
  if (mobileLayout()) {
    openMobileSettings("app-update");
    return;
  }
  const row = appUpdateRow();
  if (row.kind === "available") beginAppUpdate();
  else if (row.kind === "manual") openReleasePage();
}

/** 사람이 [업데이트] · [다시 시도]를 누른 그 자리에서만 부른다 */
export function beginAppUpdate(): void {
  const row = appUpdateRow();
  if (row.kind !== "available") return;
  startedHere = row.version;
  startDeviceUpdate(row.version);
}

export function cancelAppUpdate(): void {
  cancelDeviceUpdate();
}

export function skipAppVersion(version: string): void {
  skipped = version;
  writeStore(() => localStorage, SKIP_KEY, version);
}

export function openReleasePage(): void {
  void openUrl(RELEASES_URL).catch(() => {});
}
