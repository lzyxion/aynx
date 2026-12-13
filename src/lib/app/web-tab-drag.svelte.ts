// 끌고 있는 브라우저 타일 페이지 탭 — `dragover` 에서는 `dataTransfer` 값을 못 읽어 출처 · 주소를 여기 둔다(창마다 따로인 모듈 상태).
// 브라우저 타일째(또는 그 타일 하나뿐인 앱 탭째) 끌어 다른 브라우저 타일 머리줄에 놓으면 페이지 탭을 모두 그 타일로 옮기고 끌던 타일을 닫는다(아래 "타일째 합치기").
// 옮기기는 새 자리에서 주소를 다시 읽고 원래 탭을 닫는다([옆 타일로 빼기]와 같다) — WebView2 페이지를 옮기지 않는다.
// 경고: 놓을 자리가 받은 뒤 끌던 탭이 목록에서 빠지면 `dragend` 가 오지 않는다 — 창의 `drop` · `dragend` 뒤에도 지운다.

import { isRemote } from "$lib/ipc";
import { draggingPane, draggingTab, newWebPane, PANE_DRAG_TYPE, TAB_DRAG_TYPE, type PaneSide, type SplitDir } from "$lib/session";
import { closePaneNow, findPaneAnywhere, openInNewTab, openPaneBeside, reorderTabs, residentWindowTabs, tabOfPane } from "$lib/app/tabs.svelte.js";
import { webTileHandle } from "$lib/app/web-tabs.svelte.js";
import { isOrchTab } from "$lib/orchestration/orch-tab";
import { TEAR_DRAG_TYPE } from "$lib/tear";
import { WEB_PANE_DRAG_TYPE, webPaneDrop, webPaneTabs, webSoleTilePane, type WebTabDragInfo } from "$lib/web/tab-drag";

let cur: WebTabDragInfo | null = null;
let unwatch: (() => void) | null = null;

export function webTabDrag(): WebTabDragInfo | null {
  return cur;
}

/** 원격 창은 옮기지 않는다 — 주소 실은 브라우저 타일을 만들지 못한다(불변 15) */
export function beginWebTabDrag(d: WebTabDragInfo): void {
  endWebTabDrag();
  cur = isRemote ? { ...d, movable: false } : d;
  const mine = cur;
  // 놓기 처리기들이 모두 돈 뒤에 — 창의 capture 에서 바로 지우면 탭 줄 · 캔버스가 끄는 탭을 잃는다
  const later = (): void => {
    setTimeout(() => {
      if (cur === mine) endWebTabDrag();
    }, 0);
  };
  window.addEventListener("drop", later, true);
  window.addEventListener("dragend", later, true);
  unwatch = () => {
    window.removeEventListener("drop", later, true);
    window.removeEventListener("dragend", later, true);
  };
}

export function endWebTabDrag(): void {
  unwatch?.();
  unwatch = null;
  cur = null;
}

function movable(): WebTabDragInfo | null {
  const d = cur;
  return d !== null && d.movable && !isRemote ? d : null;
}

function closeSource(d: WebTabDragInfo): void {
  webTileHandle(d.paneId)?.closeTabByKey(d.key);
  endWebTabDrag();
}

/** 다른 브라우저 타일의 `at` 자리로 — 받는 타일이 꽉 찼으면 false */
export function moveWebTabInto(paneId: string, at: number): boolean {
  const d = movable();
  if (d === null || d.paneId === paneId) return false;
  const to = webTileHandle(paneId);
  if (to === null || to.isFull() || !to.acceptTab(d.url, d.title, at)) return false;
  closeSource(d);
  return true;
}

/** 타일 가장자리 — 그 자리를 나눠 새 브라우저 타일로 */
export function moveWebTabBeside(tabId: string, paneId: string, dir: SplitDir, side: PaneSide): boolean {
  const d = movable();
  if (d === null || !openPaneBeside(tabId, paneId, newWebPane(d.url, d.title), dir, true, side)) return false;
  closeSource(d);
  return true;
}

/** [옆 타일로 빼기]의 빈 탭 — 링크 문(`openWebLink`)은 빈 주소를 맡지 않는다 */
export function openBlankWebTileBeside(paneId: string): boolean {
  const tab = tabOfPane(paneId);
  return !isRemote && tab !== null && openPaneBeside(tab.id, paneId, newWebPane());
}

/** 앱 탭 줄 — `beforeId` 앞(null 이면 맨 뒤)의 새 앱 탭에 브라우저 타일 하나로 */
export function moveWebTabToNewTab(beforeId: string | null): boolean {
  const d = movable();
  if (d === null) return false;
  const pane = newWebPane(d.url, d.title);
  openInNewTab(pane);
  const tab = tabOfPane(pane.id);
  if (tab === null) return false;
  if (beforeId !== null) reorderTabs(tab.id, beforeId);
  closeSource(d);
  return true;
}

// ── 타일째 합치기 ── 경고: 로컬 html 탭이 하나라도 있는 타일은 합치지 않는다(`webPaneTabs` — 불변 15).

/** 이 창의 브라우저 타일이 옮길 페이지 탭 */
export function webPaneTabsOf(paneId: string): ReturnType<typeof webPaneTabs> {
  const pane = findPaneAnywhere(paneId);
  return pane?.kind === "web" ? webPaneTabs(pane.web, isRemote) : null;
}

/** 이 창의 앱 탭이 타일 하나짜리 브라우저 타일이면 그 타일 — 앱 탭째 끌어도 그 타일을 끈 것과 같다 */
export function webSoleTileOfTab(tabId: string | null): string | null {
  return tabId === null ? null : webSoleTilePane(residentWindowTabs().find((t) => t.id === tabId), isRemote);
}

/** 끄는 타일 · 앱 탭을 `paneId` 가 받는가 — 다른 창에서 온 것은 출처 창이 실은 표식(`WEB_PANE_DRAG_TYPE`)만 본다 */
export function webPaneDragOn(types: readonly string[] | undefined, paneId: string): boolean {
  const tabDrag = types?.includes(TAB_DRAG_TYPE) === true;
  if (isRemote || !types || (!tabDrag && !types.includes(PANE_DRAG_TYPE))) return false;
  const to = webTileHandle(paneId);
  if (to === null) return false;
  const here = tabDrag ? draggingTab() : draggingPane();
  const src = tabDrag ? webSoleTileOfTab(here) : here;
  const move = src === null ? null : webPaneTabsOf(src);
  const foreign = here === null && types.includes(WEB_PANE_DRAG_TYPE) && types.includes(TEAR_DRAG_TYPE);
  const drag = move !== null ? { paneId: src, count: move.tabs.length } : foreign ? { paneId: null, count: null } : null;
  return webPaneDrop(drag, { paneId, count: to.count(), locked: isOrchTab(tabOfPane(paneId)) });
}

/** 출처 타일의 페이지 탭을 모두 `targetPaneId` 의 `at` 자리로 옮기고 출처 타일을 닫는다 — 다 들어가지 않으면 아무것도 하지 않고 false */
export function mergeWebTileInto(sourcePaneId: string, targetPaneId: string, at: number): boolean {
  if (sourcePaneId === targetPaneId) return false;
  const move = webPaneTabsOf(sourcePaneId);
  const tab = tabOfPane(sourcePaneId);
  const to = webTileHandle(targetPaneId);
  if (move === null || tab === null || to === null || isOrchTab(tabOfPane(targetPaneId))) return false;
  if (!to.acceptTabs(move.tabs, at, move.at)) return false;
  closePaneNow(tab.id, sourcePaneId);
  return true;
}

let paneDrop: { ev: Event; paneId: string; at: number } | null = null;

/** 탭 줄은 놓을 자리만 정하고 실행은 캔버스(`pane/drop-controller`)가 한다 — 다른 창의 타일을 들이는 길이 거기 있다 */
export function noteWebPaneDrop(ev: Event, paneId: string, at: number): void {
  paneDrop = { ev, paneId, at };
}

/** 같은 `drop` 의 것만 */
export function takeWebPaneDrop(ev: Event): { paneId: string; at: number } | null {
  const d = paneDrop;
  paneDrop = null;
  return d !== null && d.ev === ev ? { paneId: d.paneId, at: d.at } : null;
}
