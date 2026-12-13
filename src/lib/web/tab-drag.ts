// 브라우저 타일 페이지 탭 끌기의 판정(순수). 끄는 탭의 정보는 `app/web-tab-drag.svelte.ts` 가 쥔다.
// 경고: 옮기기는 http · https 주소와 빈 탭만 — 로컬 html 을 다른 타일로 옮기면 사람이 로컬 html 을 연 적 없는 타일이 `file:` 을 연다(불변 15).

import type { TabSpec, WebSpec, WebTabSpec } from "$lib/session/spec";
import { MAX_WEB_TABS } from "./spec";
import { webHost, webUrlAllowed } from "./url";

/** 탭 줄 안 순서 바꾸기 · 다른 타일 · 앱 탭 줄로 옮기기가 모두 이 종류다 */
export const WEB_TAB_DRAG_TYPE = "application/x-aynx-web-tab";

/** 타일 끌기(`x-aynx-pane`) · 타일 하나짜리 앱 탭 끌기(`x-aynx-tab`)에 덧싣는 표식 — 페이지 탭을 모두 다른 브라우저 타일로 옮길 수 있다. 다른 창은 `dragover` 에서 이것만 본다 */
export const WEB_PANE_DRAG_TYPE = "application/x-aynx-web-pane";

/** 빈 탭 — 옮기면 새 자리에서도 빈 탭(빈 주소 · 빈 제목)이다 */
export function webTabBlank(url: string): boolean {
  return url === "" || url === "about:blank";
}

/** 다른 자리로 옮길 수 있는 탭인가 — 아니면 자기 탭 줄 안 순서 바꾸기만 */
export function webTabMovable(url: string, remote: boolean): boolean {
  return !remote && (webTabBlank(url) || (webUrlAllowed(url) && webHost(url) !== ""));
}

export interface WebTabDragInfo {
  /** 출처 브라우저 타일 */
  paneId: string;
  key: string;
  url: string;
  title: string;
  movable: boolean;
}

/** 탭 줄 위 — `reorder` 는 자기 타일, `accept` 는 다른 타일이 받는다 */
export function webStripDrop(
  drag: Pick<WebTabDragInfo, "paneId" | "movable"> | null,
  target: { paneId: string; count: number; locked?: boolean },
): "reorder" | "accept" | null {
  if (drag === null) return null;
  if (drag.paneId === target.paneId) return "reorder";
  if (!drag.movable || target.locked === true || target.count >= MAX_WEB_TABS) return null;
  return "accept";
}

/** 놓을 자리(`beforeKey` 앞 · `null` 이면 끝)를 `moveWebTab` 의 `to` 로 — 제자리면 `null` */
export function webReorderIndex(keys: readonly string[], fromKey: string, beforeKey: string | null): number | null {
  const from = keys.indexOf(fromKey);
  if (from < 0) return null;
  const at = beforeKey === null ? keys.length : keys.indexOf(beforeKey);
  if (at < 0) return null;
  const to = at > from ? at - 1 : at;
  return to === from ? null : to;
}

/** 타일째 합칠 때 옮길 페이지 탭과 그중 고를 자리 — 빈 탭은 버린다. 옮길 수 없는 탭이 하나라도 있거나 남는 탭이 없으면 `null` */
export function webPaneTabs(spec: WebSpec | undefined, remote: boolean): { tabs: WebTabSpec[]; at: number } | null {
  if (spec === undefined || remote) return null;
  const all = spec.tabs ?? [spec];
  const sel = spec.tabs ? (spec.at ?? 0) : 0;
  const tabs: WebTabSpec[] = [];
  let at = 0;
  for (const [i, p] of all.entries()) {
    if (p.url === "" || p.url === "about:blank") continue;
    if (!webTabMovable(p.url, remote)) return null;
    if (i <= sel) at = tabs.length;
    tabs.push(p.title ? { url: p.url, title: p.title } : { url: p.url });
  }
  return tabs.length > 0 ? { tabs, at } : null;
}

/** 끄는 브라우저 타일을 받는가 — `count` 가 `null` 이면 다른 창의 끌기라 탭 수를 모른다(하나로 본다) */
export function webPaneDrop(
  drag: { paneId: string | null; count: number | null } | null,
  target: { paneId: string; count: number; locked?: boolean },
): boolean {
  if (drag === null || drag.paneId === target.paneId || target.locked === true) return false;
  return target.count + (drag.count ?? 1) <= MAX_WEB_TABS;
}

/** 앱 탭째 합칠 수 있으면 그 탭의 하나뿐인 브라우저 타일 — 타일이 둘 이상 · 오케스트레이션 탭 · 합칠 수 없는 타일이면 `null` */
export function webSoleTilePane(tab: Pick<TabSpec, "root" | "orch"> | null | undefined, remote: boolean): string | null {
  if (!tab || tab.orch || tab.root.type !== "leaf" || tab.root.pane.kind !== "web") return null;
  return webPaneTabs(tab.root.pane.web, remote) === null ? null : tab.root.pane.id;
}

/** 받는 타일에 끼워 넣을 자리 */
export function webInsertIndex(keys: readonly string[], beforeKey: string | null): number {
  if (beforeKey === null) return keys.length;
  const at = keys.indexOf(beforeKey);
  return at < 0 ? keys.length : at;
}
