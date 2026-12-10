// 폰 배치의 덮개 화면들 — 한 번에 하나만 선다.
// "지금 탭에" 는 메인 PC 의 지금 워크스페이스에서만 된다(`openPane`) — 아니면 시트가 "새 탭에"로 고정한다(`$lib/mobile/launch` 의 `sheetHereBlock`).
// 새 탭에 열 때는 원격 창을 대상 워크스페이스로 먼저 옮긴다 — 새 탭 요청이 원격 창의 워크스페이스를 싣는다.

import { currentWorkspaceId, switchWorkspace } from "$lib/app/workspaces.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";
import { settingsNav } from "$lib/settings.svelte.js";
import type { MobileBrowseKind } from "$lib/mobile/launch";
import { parentView, viewForSection, type MobileSettingsView } from "$lib/mobile/settings-route";

/** `local-server` · `share` 는 그리는 쪽이 이 띠가 아니라 `LocalServerBox` · `ShareSheet` 다 — 덮개 칸은 휴대폰 '뒤로' 로 닫히게 빌린다 */
export type MobileOverlay = "picker" | "sheet" | "browse" | "settings" | "alerts" | "plans" | "chat" | "local-server" | "share";
export type BrowseKind = MobileBrowseKind;
export type SheetPlace = "here" | "new";

let overlay = $state<MobileOverlay | null>(null);
let target = $state<string | null>(null);
let browseKind = $state<BrowseKind>("projects");
let place = $state<SheetPlace>("here");
let settingsView = $state<MobileSettingsView>("main");

export function mobileOverlay(): MobileOverlay | null {
  return overlay;
}

export function openMobilePicker(): void {
  overlay = "picker";
}

export function openMobileSheet(workspace?: string | null, start: SheetPlace = "here"): void {
  target = workspace ?? currentWorkspaceId();
  place = start;
  overlay = "sheet";
}

export function mobileSheetPlace(): SheetPlace {
  return place;
}

export function setMobileSheetPlace(next: SheetPlace): void {
  place = next;
}

export function openMobileBrowse(kind?: BrowseKind): void {
  if (kind) browseKind = kind;
  overlay = "browse";
}

export function backToMobileSheet(): void {
  overlay = "sheet";
}

/** 덮개를 열 때마다 이 화면부터 — 섹션을 가리켜 온 요청만 첫 화면이 아니다 */
export function openMobileSettings(view: MobileSettingsView = "main"): void {
  settingsView = view;
  overlay = "settings";
}

export function mobileSettingsView(): MobileSettingsView {
  return settingsView;
}

export function setMobileSettingsView(view: MobileSettingsView): void {
  settingsView = view;
}

/** 한 칸 위로 — 첫 화면이면 닫는다 */
export function mobileSettingsBack(): void {
  const up = parentView(settingsView);
  if (up === null) closeMobileOverlay();
  else settingsView = up;
}

/**
 * 폰 배치에서 메인 PC 설정 창을 여는 길을 모두 받는다(`app/dock` 의 `setSettingsOpener` — `boot` 가 건다). 맡았으면 `true`.
 * 섹션 요청(`settingsNav`)은 여기서 읽고 비운다 — 남기면 넓은 창으로 돌아간 뒤 설정 창을 열 때 그 섹션이 다시 펴진다.
 */
export function routeSettingsToPhone(): boolean {
  if (!mobileLayout()) return false;
  const want = settingsNav.want;
  settingsNav.want = null;
  settingsNav.anchor = null;
  const { view, homeOnly } = viewForSection(want);
  openMobileSettings(view);
  if (homeOnly) showNotice(t("app.mobile.settings.homeOnlyNotice"));
  return true;
}

export function openMobileAlerts(): void {
  overlay = "alerts";
}

export function openMobilePlans(): void {
  overlay = "plans";
}

export function openMobileChat(): void {
  overlay = "chat";
}

export function openMobileLocalServer(): void {
  overlay = "local-server";
}

export function openMobileShare(): void {
  overlay = "share";
}

export function closeMobileOverlay(): void {
  overlay = null;
}

export function mobileBrowseKind(): BrowseKind {
  return browseKind;
}

export function setMobileBrowseKind(kind: BrowseKind): void {
  browseKind = kind;
}

export function mobileSheetTarget(): string | null {
  return target ?? currentWorkspaceId();
}

export function openFromSheet(here: () => void | Promise<void>, fresh: () => void | Promise<void>): void {
  if (place !== "here") {
    openInTarget(fresh);
    return;
  }
  overlay = null;
  void Promise.resolve()
    .then(here)
    .catch((e) => console.warn("[aynx] 폰 지금 탭에 열기 실패:", e));
}

export function openInTarget(run: () => void | Promise<void>): void {
  const ws = mobileSheetTarget();
  overlay = null;
  if (ws && ws !== currentWorkspaceId()) switchWorkspace(ws);
  void Promise.resolve()
    .then(run)
    .catch((e) => console.warn("[aynx] 폰 새 탭 열기 실패:", e));
}
