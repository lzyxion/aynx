// 원격 창의 "로컬 서버 열기" — 포트 · 주소를 적어 메인 PC 의 localhost 를 중계 새 탭으로 연다. 상자의 여닫기 · 이 기기의 최근 목록.
// 폰에서는 덮개 칸(`mobile-sheets` 의 `local-server`)을 빌린다 — 휴대폰 '뒤로' 가 그 칸을 걷으면 상자도 걷힌다.

import { isRemote } from "$lib/ipc";
import { rememberFocusOrigin, returnFocus } from "$lib/app/focus-return.svelte.js";
import { openLocalServer } from "$lib/app/local-relay.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { closeMobileOverlay, mobileOverlay, openMobileLocalServer } from "$lib/app/mobile-sheets.svelte.js";
import { parseRelayRecent, pushRelayRecent, serializeRelayRecent } from "$lib/web/relay-input";

const FOCUS_KEY = "local-server";
const RECENT_KEY = "aynx.remote.relayRecent";

let open = $state(false);
let onPhone = $state(false);
let recent = $state<string[]>(readRecent());

function readRecent(): string[] {
  try {
    return parseRelayRecent(localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

function writeRecent(list: readonly string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, serializeRelayRecent(list));
  } catch {
    /* 막힌 저장소 — 이 페이지 동안만 */
  }
}

export function localServerBoxVisible(): boolean {
  return open && (!onPhone || mobileOverlay() === "local-server");
}

export function localServerBoxOnPhone(): boolean {
  return onPhone;
}

export function openLocalServerBox(): void {
  if (!isRemote || localServerBoxVisible()) return;
  onPhone = mobileLayout();
  // 폰은 포커스를 돌려주지 않는다 — 터미널에 가면 화면 키보드가 튄다(닫히면 `MobileBar` 가 여는 단추로 돌린다)
  if (!onPhone) rememberFocusOrigin(FOCUS_KEY);
  open = true;
  if (onPhone) openMobileLocalServer();
}

export function closeLocalServerBox(): void {
  if (!open) return;
  open = false;
  if (onPhone) {
    if (mobileOverlay() === "local-server") closeMobileOverlay();
    return;
  }
  returnFocus(FOCUS_KEY);
}

export function toggleLocalServerBox(): void {
  if (localServerBoxVisible()) closeLocalServerBox();
  else openLocalServerBox();
}

/** 이 기기에서 중계로 열었던 주소 — 맨 앞이 최근 */
export function relayRecent(): readonly string[] {
  return recent;
}

/** 중계로 실제 열린 주소만 부른다 — 거절된 주소가 쌓이지 않게 */
export function rememberRelayRecent(url: string): void {
  recent = pushRelayRecent(recent, url);
  writeRecent(recent);
}

/**
 * 반드시 누른 그 자리(클릭 · keydown 처리기 안 · `await` 앞)에서 부른다 — 빈 창을 곧바로 연다(`openLocalServer`).
 * 실패는 `onerror` · 없으면 토스트.
 */
export function openRelayAddress(url: string, opts: { onerror?: (message: string) => void } = {}): void {
  openLocalServer(url, { onerror: opts.onerror, onopen: () => rememberRelayRecent(url) });
}

// 빈 브라우저 타일의 시작 화면 — 타일마다 마지막으로 연 글(이 창의 메모리에만 · 메인 PC 로 가지 않는다)
const startText = new Map<string, string>();

export function relayStartText(tile: string): string {
  return startText.get(tile) ?? "";
}

export function setRelayStartText(tile: string, text: string): void {
  startText.set(tile, text);
}

/** 상자에서 열고 닫는다 — 실패 문구는 토스트로 간다(상자는 이미 닫혔다) */
export function openFromLocalServerBox(url: string): void {
  openRelayAddress(url);
  closeLocalServerBox();
}
