// 앱 안 모든 웹 링크의 문 하나 — 터미널 · 트리거 · 문서 · 대화 기록 · 포트 포워딩 · 페이지의 새 창이 여기로 온다.
// 어디서 열지는 `web/links.ts` 가 정한다(설정 `[web] open_links` · 반대로 열기 · 원격 창).
// 경고: http · https 밖의 주소는 맡지 않고 `false` 를 돌려준다 — 부르는 쪽이 하던 대로 연다(`mailto:` · 로컬 파일).
// 원격 창의 루프백 http(`localhost:5173`)는 "로컬 서버 보기" 중계로 연다 — 이 기기에서 그대로 열면 이 기기 자신을 가리킨다.

import { openUrl } from "@tauri-apps/plugin-opener";
import { isRemote } from "$lib/ipc";
import { settings } from "$lib/settings.svelte.js";
import { newWebPane } from "$lib/session";
import { openPaneBeside, openPaneHere, tabOfPane } from "$lib/app/tabs.svelte.js";
import { linkMenuTarget, webLinkRoute, type WebLinkHow, type WebLinkTarget } from "$lib/web/links";
import { openLocalServer, relayWanted } from "$lib/app/local-relay.svelte.js";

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
  if (route === "tile") openTile(url, opts.near ?? null);
  else if (relayWanted(url)) {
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
