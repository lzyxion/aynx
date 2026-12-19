// 살아 있는 브라우저 타일의 손잡이 표 — 페이지의 새 창을 같은 타일의 새 페이지 탭으로 보내고(`web-keys`),
// 타일 밖 웹 링크를 열린 브라우저 타일의 페이지 탭으로 보낸다(`web-links`).
// 경고: 로컬 html 은 이 길로 열지 못한다(`webUrlAllowed` 만) — 페이지가 로컬 파일을 여는 길이 된다(불변 15).

import { isRemote } from "$lib/ipc";
import { webUrlAllowed } from "$lib/web/url";
import type { ReuseCandidate } from "$lib/web/links";
import type { WebTabSpec } from "$lib/session/spec";

export interface WebTileHandle {
  /** 새 페이지 탭으로 연다 — 꽉 찼으면 false */
  openPage(url: string, backgroundId?: string): boolean;
  /** 같은 주소(`sameWebPage`)의 페이지 탭을 고른다 — 없으면 false */
  showPage(url: string): boolean;
  /** 끌어 온 페이지 탭을 `at` 자리에 넣고 고른다 — 꽉 찼으면 false */
  acceptTab(url: string, title: string, at: number): boolean;
  /** 합쳐 온 브라우저 타일의 페이지 탭을 `at` 자리부터 넣고 그중 `pick` 번째를 고른다 — 다 들어가지 않으면 하나도 넣지 않고 false */
  acceptTabs(pages: readonly WebTabSpec[], at: number, pick: number): boolean;
  closeTabByKey(key: string): void;
  isFull(): boolean;
  count(): number;
}

/** 페이지 탭 · 브라우저 타일 끌기가 타일끼리 탭을 넘길 때(`app/web-tab-drag.svelte.ts`) */
export function webTileHandle(paneId: string): WebTileHandle | null {
  return handles.get(paneId) ?? null;
}

const handles = new Map<string, WebTileHandle>();

/** 푸는 함수는 같은 손잡이가 아직 걸려 있을 때만 지운다(다시 마운트된 타일의 것을 지우지 않게) */
export function registerWebTile(paneId: string, h: WebTileHandle): () => void {
  handles.set(paneId, h);
  return () => {
    if (handles.get(paneId) === h) {
      handles.delete(paneId);
      usedAt.delete(paneId);
    }
  };
}

export function openInWebTile(paneId: string, url: string): boolean {
  if (isRemote || !webUrlAllowed(url)) return false;
  return handles.get(paneId)?.openPage(url) ?? false;
}

// ── 링크를 열린 브라우저 타일에 — 어느 타일인지는 `web/links.ts` 의 `pickReuseTile` ──

let useSeq = 0;
const usedAt = new Map<string, number>();

/** 브라우저 타일을 썼다(포커스 타일이 됨 · 페이지 탭이 열림) — 시각이 아니라 단조 증가 값이다(같은 밀리초에 둘이 겹치지 않게) */
export function noteWebTileUse(paneId: string): void {
  usedAt.set(paneId, ++useSeq);
}

/** 손잡이가 걸린(마운트된) 것만 — 나머지는 링크를 받을 수 없다 */
export function reuseCandidates(paneIds: readonly string[]): ReuseCandidate[] {
  return paneIds.filter((id) => handles.has(id)).map((id) => ({ id, used: usedAt.get(id) ?? 0 }));
}

/** 사람은 같은 주소의 탭을 고른다. MCP 는 주소가 같아도 새 탭을 열고 보던 탭을 유지한다. */
export function openLinkInWebTile(paneId: string, url: string, backgroundId?: string): boolean {
  if (isRemote || !webUrlAllowed(url)) return false;
  const h = handles.get(paneId);
  if (!h) return false;
  if (backgroundId) return h.openPage(url, backgroundId);
  return h.showPage(url) || h.openPage(url);
}

// 첫 페이지 id 는 명세나 거울에 싣지 않는다.
const reserved = new Map<string, string>();

export function reserveFirstPage(pane: string, id: string): void {
  reserved.set(pane, id);
  setTimeout(() => {
    if (reserved.get(pane) === id) reserved.delete(pane);
  }, 10000);
}

export function takeFirstPage(pane: string): string | undefined {
  const id = reserved.get(pane);
  reserved.delete(pane);
  return id;
}
