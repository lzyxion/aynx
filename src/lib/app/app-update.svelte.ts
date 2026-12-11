/**
 * Aynx 폰 앱의 업데이트 알림 — 원격 창 쪽 상태. 알리기만 한다(사용자 결정 2026-12-10).
 * [업데이트]는 그 판의 APK 주소를 `openUrl` 로 연다 — 앱 안에서는 바깥 브라우저가 받고, 사람이 받기 완료 알림을 눌러 설치한다
 * (사용자 결정 2026-12-12 · 앱에 설치 권한을 두지 않는다 · docs/invariants.md 전문 13).
 * 판정은 `mobile/app-update`, 앱과의 이음매는 `browser/device-update` 다. 폰 앱이 아닌 곳에서는 아무것도 보이지 않는다.
 * 메인 PC 버전은 `getVersion()` 이다 — 원격 창에서는 폴리필이 관문 ws `hello` 의 메인 PC 버전을 돌려준다.
 */

import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t } from "$lib/i18n/i18n.svelte.js";
import { toast } from "$lib/toast.svelte.js";
import { isRemote } from "$lib/ipc";
import { veilVisible } from "$lib/app/veil.svelte.js";
import { DEVICE_UPDATE_EVENT, deviceApp, deviceBridge } from "$lib/browser/device-update";
import {
  addShown,
  apkUrl,
  appRow,
  SHOWN_KEY,
  shouldToast,
  shownList,
  SKIP_KEY,
  type AppRow,
  type DeviceAppSeen,
} from "$lib/mobile/app-update";

let bridge = $state(false);
let app = $state<DeviceAppSeen>(undefined);
let pc = $state<string | null>(null);
let skipped = $state<string | null>(null);
let started = false;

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
      if (veilVisible() || row.kind !== "available") return;
      const shown = shownList(readStore(() => sessionStorage, SHOWN_KEY));
      if (!shouldToast(row, skipped, shown)) return;
      writeStore(() => sessionStorage, SHOWN_KEY, addShown(shown.join(","), row.version));
      announce(row);
    });
  });
}

function read(): void {
  bridge = deviceBridge();
  app = deviceApp();
}

function announce(row: Extract<AppRow, { kind: "available" }>): void {
  const title = t("app.mobile.appUpdate.toast.title", { version: row.version });
  const sub = row.current === null ? undefined : t("app.update.toast.available.sub", { current: row.current });
  toast.info(sub ? `${title} · ${sub}` : title, {
    ms: 15000,
    tag: "app-update",
    notice: { icon: "download", tone: "accent", title, sub },
    actions: [
      { label: t("app.mobile.appUpdate.update"), run: () => openAppApk(), id: "app-update-go", primary: true },
      { label: t("app.update.toast.later"), run: () => {}, id: "app-update-later" },
    ],
  });
}

/** 사람이 [업데이트]를 누른 그 자리에서만 부른다(토스트 · 앱 업데이트 화면) */
export function openAppApk(): void {
  const row = appUpdateRow();
  const url = row.kind === "available" ? apkUrl(row.version) : null;
  if (url) void openUrl(url).catch(() => {});
}

export function skipAppVersion(version: string): void {
  skipped = version;
  writeStore(() => localStorage, SKIP_KEY, version);
}
