/**
 * Aynx 폰 앱의 앱 안 업데이트 — 순수 판정. 폰 앱 버전을 **접속한 메인 PC 의 버전**과 견주고, 폰 앱이 낮을 때만 알린다(사용자 결정 2026-12-10).
 * 알리기만 한다. 내려받기 · 설치는 사람이 [업데이트]를 누를 때만이고, 일은 앱(`android/` 의 `AppUpdater`)이 한다.
 * 다리 메시지의 모양은 `android/.../Bridge.kt` 머리말이 기준이다.
 */

import type { Key } from "$lib/i18n/keys";
import { compareVersions, isSkipped, megabytes, percent } from "$lib/updater";

/** 0.1.15 앱(스스로 업데이트하지 못함)이 가는 곳 */
export const RELEASES_URL = "https://github.com/lzyxion/aynx/releases/latest";

/** 이 기기의 `localStorage` — 건너뛴 판 */
export const SKIP_KEY = "aynx.remote.appUpdateSkipped";
/** 이 접속(앱의 WebView 탭)의 `sessionStorage` — 토스트를 이미 띄운 판. 관문이 다시 읽혀도 남는다 */
export const SHOWN_KEY = "aynx.remote.appUpdateToasted";

/** 앱이 받는 꼴과 같다(`AppUpdate.parse`) */
const PLAIN_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export interface DeviceApp {
  version: string;
  /** 이 빌드가 스스로 업데이트할 수 있다(릴리스 빌드만) */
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

export type UpdatePhase = "idle" | "downloading" | "installing" | "failed";
export type UpdateReason = "network" | "notfound" | "verify" | "install" | "canceled";

const PHASES: readonly UpdatePhase[] = ["idle", "downloading", "installing", "failed"];
const REASONS: readonly UpdateReason[] = ["network", "notfound", "verify", "install", "canceled"];

export interface DeviceUpdateState {
  phase: UpdatePhase;
  version: string | null;
  received: number;
  total: number | null;
  reason: UpdateReason | null;
}

/** 모양이 어긋나면 `null` */
export function parseUpdateState(v: unknown): DeviceUpdateState | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const phase = PHASES.find((p) => p === o.phase);
  if (!phase) return null;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
  return {
    phase,
    version: typeof o.version === "string" ? o.version : null,
    received: num(o.received) ?? 0,
    total: num(o.total),
    reason: REASONS.find((r) => r === o.reason) ?? null,
  };
}

export type AppRow =
  | { kind: "none" }
  /** 스스로 업데이트하지 않는 빌드(디버그) — 버전만 */
  | { kind: "plain"; current: string }
  | { kind: "latest"; current: string }
  | { kind: "available"; current: string; version: string }
  /** 0.1.15 앱 — 릴리스 페이지로 보낸다 */
  | { kind: "manual"; version: string };

/** 폰 앱이 아닌 곳(다리 없음)과 아직 모를 때는 `none` — 줄도 토스트도 없다 */
export function appRow(input: { bridge: boolean; app: DeviceAppSeen; pc: string | null }): AppRow {
  const { bridge, app, pc } = input;
  if (!bridge || app === undefined) return { kind: "none" };
  if (app === null) return pc ? { kind: "manual", version: pc } : { kind: "none" };
  if (!app.update) return { kind: "plain", current: app.version };
  if (pc === null) return { kind: "none" };
  if (PLAIN_VERSION.test(pc) && compareVersions(pc, app.version) > 0) return { kind: "available", current: app.version, version: pc };
  return { kind: "latest", current: app.version };
}

/** 판마다 이 접속에 한 번 · 건너뛴 판(과 그 아래)은 띄우지 않는다. 설정의 줄은 건너뛰어도 남는다 */
export function shouldToast(row: AppRow, skipped: string | null, shown: readonly string[]): boolean {
  if (row.kind !== "available" && row.kind !== "manual") return false;
  return !isSkipped(row.version, skipped) && !shown.includes(row.version);
}

export type AppUpdateView =
  | { kind: "none" }
  | { kind: "manual"; version: string }
  | { kind: "current"; current: string; latest: boolean }
  | { kind: "available"; current: string; version: string }
  | { kind: "downloading"; current: string; version: string; pct: number | null; received: string; total: string | null }
  | { kind: "installing"; current: string; version: string }
  | { kind: "failed"; current: string; version: string; reason: UpdateReason };

/** 앱이 알린 상태는 지금 권하는 판의 것일 때만 쓴다 */
export function updateView(row: AppRow, state: DeviceUpdateState | null): AppUpdateView {
  switch (row.kind) {
    case "none":
      return { kind: "none" };
    case "manual":
      return { kind: "manual", version: row.version };
    case "plain":
    case "latest":
      return { kind: "current", current: row.current, latest: row.kind === "latest" };
  }
  const { current, version } = row;
  if (!state || state.version !== version) return { kind: "available", current, version };
  switch (state.phase) {
    case "downloading":
      return {
        kind: "downloading",
        current,
        version,
        pct: percent(state.received, state.total),
        received: megabytes(state.received),
        total: state.total === null ? null : megabytes(state.total),
      };
    case "installing":
      return { kind: "installing", current, version };
    case "failed":
      return { kind: "failed", current, version, reason: state.reason ?? "network" };
    default:
      return { kind: "available", current, version };
  }
}

const FAIL_TEXT: Record<UpdateReason, Key> = {
  network: "app.mobile.appUpdate.fail.network",
  notfound: "app.mobile.appUpdate.fail.notfound",
  verify: "app.mobile.appUpdate.fail.verify",
  install: "app.mobile.appUpdate.fail.install",
  canceled: "app.mobile.appUpdate.fail.canceled",
};

export function failText(reason: UpdateReason): Key {
  return FAIL_TEXT[reason];
}

/** 쉼표로 이은 목록에 판 하나를 더한다(같은 판은 한 번) */
export function addShown(raw: string | null, version: string): string {
  const list = shownList(raw);
  return list.includes(version) ? list.join(",") : [...list, version].join(",");
}

export function shownList(raw: string | null): string[] {
  return (raw ?? "").split(",").filter((v) => PLAIN_VERSION.test(v));
}
