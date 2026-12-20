// 앱 안 모든 웹 링크의 문 하나 — 터미널 · 트리거 · 문서 · 대화 기록 · 포트 포워딩 · 페이지의 새 창이 여기로 온다.
// 어디서 열지는 `web/links.ts` 가 정한다(설정 `[web] open_links` · 반대로 열기 · 원격 창). 브라우저 타일로 가는 링크는 링크를 누른
// 타일과 같은 탭에 열린 브라우저 타일이 있으면 그 페이지 탭으로(`[web] reuse_tile` · `fresh` 가 아닐 때), 없거나 꽉 찼으면 새 타일로 연다.
// 경고: `openWebLink` 는 http · https 밖의 주소를 맡지 않고 `false` 를 돌려준다 — 부르는 쪽이 하던 대로 연다(`mailto:` · 로컬 파일).
// 로컬 html 파일 경로 링크는 `openLocalPage` 가 맡는다(메인 PC 창은 웹 링크 설정과 상관없이 늘 브라우저 타일 · 원격 창은 중계 새 탭).
// 원격 창의 루프백 http(`localhost:5173`)는 "로컬 서버 보기" 중계로 연다 — 이 기기에서 그대로 열면 이 기기 자신을 가리킨다.

import { openUrl } from "@tauri-apps/plugin-opener";
import { isRemote } from "$lib/ipc";
import { settings } from "$lib/settings.svelte.js";
import { listPanes, newWebPane } from "$lib/session";
import { paneStreamOf } from "$lib/chat-tile/spec";
import { paneKeyOf } from "$lib/mirror/reduce";
import { residentWindowTabs, activeTab, focusTile, openPaneBeside, openPaneHere, tabOfPane } from "$lib/app/tabs.svelte.js";
import { reserveFirstPage, openLinkInWebTile, reuseCandidates } from "$lib/app/web-tabs.svelte.js";
import { linkMenuTarget, pickReuseTile, webLinkRoute, type WebLinkHow, type WebLinkTarget } from "$lib/web/links";
import { localPageUrlOf } from "$lib/web/url";
import { openLocalPageRemote, openLocalServer, relayWanted } from "$lib/app/local-relay.svelte.js";

export interface OpenWebLinkOpts extends WebLinkHow {
  /** 이 타일 옆에 — 없으면 지금 탭의 포커스 타일 옆(타일링 규칙) */
  near?: string | null;
  /** 외부 브라우저를 띄우지 못했다 */
  onerror?: (e: unknown) => void;
}

/** 돌려주는 값 = 이 문이 맡았는가 */
export function openWebLink(url: string, opts: OpenWebLinkOpts = {}): boolean {
  const route = webLinkRoute(url, opts, { setting: settings.webLinkTarget, remote: isRemote });
  if (route === null) return false;
  if (route === "tile") {
    if (!openInOpenTile(url, opts)) openTile(url, opts.near ?? null);
  } else if (relayWanted(url)) {
    // 중계 상태를 모르면 표를 먼저 청하고, 꺼져 있었으면 같은 창에서 원래 주소를 연다(지금까지의 동작)
    openLocalServer(url, { fallback: true, onerror: opts.onerror });
  } else {
    void openUrl(url).catch((e: unknown) => {
      console.error(`[aynx] 링크를 열지 못했습니다: ${url}`, e);
      opts.onerror?.(e);
    });
  }
  return true;
}

/**
 * 사람이 누른 로컬 경로 링크가 이 PC 의 html 파일이면 브라우저 타일로 연다. 돌려주는 값 = 맡았는가(아니면 부르는 쪽이 문서 타일로).
 * 원격 창은 주소 실은 브라우저 타일을 만들지 못한다(불변 15) — 대신 "로컬 서버 보기" 중계의 새 탭으로 연다. 표를 받지 못하면 나중에
 * `otherwise`(부르는 쪽의 문서 타일)를 부르므로, 그것을 넘기지 않은 원격 창의 부름은 맡지 않는다.
 */
export function openLocalPage(path: string, near: string | null, otherwise?: () => void): boolean {
  const url = localPageUrlOf(path);
  if (url === null) return false;
  if (isRemote) return otherwise !== undefined && openLocalPageRemote(url, otherwise);
  openTile(url, near);
  return true;
}

/** 로컬 html(`openLocalPage`)은 이 길로 오지 않는다 — 새 타일만 연다 */
function openInOpenTile(url: string, how: OpenWebLinkOpts): boolean {
  const near = how.near ?? null;
  const tab = (near === null ? null : tabOfPane(near)) ?? activeTab();
  if (tab === null) return false;
  const webs = listPanes(tab.root).filter((p) => p.kind === "web").map((p) => p.id);
  const id = pickReuseTile(how, settings.webReuseTile, reuseCandidates(webs));
  if (id === null || !openLinkInWebTile(id, url)) return false;
  // 새 타일을 열 때(`openPaneBeside`)와 같은 결과 — 최대화를 풀고 그 탭 · 그 타일로 포커스
  focusTile(tab.id, id);
  return true;
}

/** Rust 가 이 창의 빈 페이지를 확인한 뒤 이동한다. 탭 선택과 키보드는 그대로 둔다. */
export function openBrowserPage(stream: string, id: string, busy: readonly string[] = []): boolean {
  if (isRemote) return false;
  for (const tab of residentWindowTabs()) {
    const panes = listPanes(tab.root);
    const caller = panes.find((p) => paneStreamOf(p) === stream);
    if (!caller) continue;
    const webs = reuseCandidates(panes.filter((p) => p.kind === "web" && !busy.includes(paneKeyOf(p))).map((p) => p.id));
    for (const web of webs.sort((a, b) => b.used - a.used)) {
      if (openLinkInWebTile(web.id, "about:blank", id)) return true;
    }
    const pane = newWebPane("about:blank");
    reserveFirstPage(pane.id, id);
    return openPaneBeside(tab.id, caller.id, pane, undefined, false);
  }
  return false;
}

function openTile(url: string, near: string | null): void {
  const pane = newWebPane(url);
  const tab = near === null ? null : tabOfPane(near);
  if (tab !== null && near !== null && openPaneBeside(tab.id, near, pane)) return;
  openPaneHere(pane);
}

/** 링크 메뉴가 그릴 줄 — `null` 이면 "링크 열기" 한 줄(원격 창 · 웹 주소가 아님) */
export function linkMenuTargetHere(link: string | null): WebLinkTarget | null {
  return linkMenuTarget(link, { setting: settings.webLinkTarget, remote: isRemote });
}

/** 링크가 눌린 타일 — 타일 밖(사이드 채팅 · 대화 상자)이면 `null` */
export function tileOfTarget(el: EventTarget | null): string | null {
  if (!(el instanceof Element)) return null;
  return el.closest<HTMLElement>(".pane-box[data-pane]")?.dataset.pane ?? null;
}
