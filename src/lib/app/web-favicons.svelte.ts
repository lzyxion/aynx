import { SvelteMap } from "svelte/reactivity";
import { headIconStep, type ShownIcon } from "$lib/web/favicon";

/**
 * 브라우저 타일의 아이콘(머리줄 · 탭 — `PaneIcon`)으로 보일 페이지 아이콘. 이 창의 메모리에만 있다 — 명세 · 거울 스냅숏에 싣지 않아
 * 원격 창 · AI · MCP 로 나가지 않는다(docs/invariants.md 전문 15). 원격 창에는 페이지가 없어 늘 비어 있다.
 */

/** 같은 사이트의 새 문서가 제 아이콘을 알릴 때까지 앞의 것을 두는 시간 — 넘으면 아이콘 없는 페이지로 본다 */
const HOLD_MS = 1500;

const shown = new SvelteMap<string, ShownIcon>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function cancel(paneId: string): void {
  const timer = timers.get(paneId);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(paneId);
}

export function paneFavicon(paneId: string): string | null {
  return shown.get(paneId)?.icon ?? null;
}

/** 타일의 페이지가 지금 알린 출처 · 아이콘 — 없으면 `null` */
export function showPaneFavicon(paneId: string, origin: string | null, icon: string | null): void {
  const step = headIconStep(shown.get(paneId) ?? null, origin, icon);
  if (step === "hold") {
    if (!timers.has(paneId)) timers.set(paneId, setTimeout(() => dropPaneFavicon(paneId), HOLD_MS));
    return;
  }
  cancel(paneId);
  if (step === "set" && origin !== null && icon !== null) {
    if (shown.get(paneId)?.icon !== icon || shown.get(paneId)?.origin !== origin) shown.set(paneId, { origin, icon });
  } else {
    shown.delete(paneId);
  }
}

export function dropPaneFavicon(paneId: string): void {
  cancel(paneId);
  shown.delete(paneId);
}
