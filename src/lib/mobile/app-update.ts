/**
 * Aynx 폰 앱의 업데이트 알림 — 순수 판정. 폰 앱 버전을 **접속한 메인 PC 의 버전**과 견주고, 폰 앱이 낮을 때만 알린다(사용자 결정 2026-12-10).
 * 앱은 설치하지 않는다. [업데이트]는 그 판의 APK 주소를 바깥 브라우저로 열고, 사람이 받기 완료 알림을 눌러 Android 설치 창으로 깐다
 * (사용자 결정 2026-12-12 · 설치 권한이 있으면 Play 프로텍트가 앱을 유해로 막는다 · docs/invariants.md 전문 13).
 * 다리 메시지의 모양은 `android/.../Bridge.kt` 머리말이 기준이다.
 */

import { compareVersions, isSkipped } from "$lib/updater";

/** 이 기기의 `localStorage` — 건너뛴 판 */
export const SKIP_KEY = "aynx.remote.appUpdateSkipped";
/** 이 접속(앱의 WebView 탭)의 `sessionStorage` — 토스트를 이미 띄운 판. 관문이 다시 읽혀도 남는다 */
export const SHOWN_KEY = "aynx.remote.appUpdateToasted";

/** 릴리스 태그 꼴. 이 꼴이 아닌 메인 PC 버전(미리보기 등)은 권하지 않는다 */
const PLAIN_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** 그 판의 Release APK 주소. 이름은 `.github/workflows/release.yml` 이 올리는 것과 같다 */
export function apkUrl(version: string): string | null {
  return PLAIN_VERSION.test(version) ? `https://github.com/lzyxion/aynx/releases/download/v${version}/Aynx_${version}_android.apk` : null;
}

export interface DeviceApp {
  version: string;
  /** 릴리스 빌드라 Release APK 로 덮어 깔 수 있다(디버그는 패키지 이름이 달라 안 된다) */
  update: boolean;
}

/** `undefined` = 다리 없음 또는 아직 `state` 전 · `null` = `app` 을 보내지 않는 앱(0.1.15) */
export type DeviceAppSeen = DeviceApp | null | undefined;

export function parseDeviceApp(v: unknown): DeviceAppSeen {
  if (v === undefined) return undefined;
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.version !== "string" || o.version === "") return null;
  return { version: o.version, update: o.update === true };
}

export type AppRow =
  | { kind: "none" }
  /** 디버그 빌드 — 버전만 */
  | { kind: "plain"; current: string }
  | { kind: "latest"; current: string }
  /** `current` 가 `null` 이면 제 버전을 알리지 않는 0.1.15 앱이다(메인 PC 판은 늘 그보다 높다) */
  | { kind: "available"; current: string | null; version: string };

/** 폰 앱이 아닌 곳(다리 없음)과 아직 모를 때는 `none` — 줄도 토스트도 없다 */
export function appRow(input: { bridge: boolean; app: DeviceAppSeen; pc: string | null }): AppRow {
  const { bridge, app, pc } = input;
  if (!bridge || app === undefined) return { kind: "none" };
  if (app !== null && !app.update) return { kind: "plain", current: app.version };
  if (pc === null) return { kind: "none" };
  const plainPc = PLAIN_VERSION.test(pc);
  if (app === null) return plainPc ? { kind: "available", current: null, version: pc } : { kind: "none" };
  if (plainPc && compareVersions(pc, app.version) > 0) return { kind: "available", current: app.version, version: pc };
  return { kind: "latest", current: app.version };
}

/** 판마다 이 접속에 한 번 · 건너뛴 판(과 그 아래)은 띄우지 않는다. 설정의 줄은 건너뛰어도 남는다 */
export function shouldToast(row: AppRow, skipped: string | null, shown: readonly string[]): boolean {
  if (row.kind !== "available") return false;
  return !isSkipped(row.version, skipped) && !shown.includes(row.version);
}

/** 쉼표로 이은 목록에 판 하나를 더한다(같은 판은 한 번) */
export function addShown(raw: string | null, version: string): string {
  const list = shownList(raw);
  return list.includes(version) ? list.join(",") : [...list, version].join(",");
}

export function shownList(raw: string | null): string[] {
  return (raw ?? "").split(",").filter((v) => PLAIN_VERSION.test(v));
}
