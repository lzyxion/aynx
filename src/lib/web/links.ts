// 앱 안 웹 링크를 어디서 열지 — 순수 판정. 여는 일은 `app/web-links.svelte.ts` 의 `openWebLink` 하나가 한다.

import { webUrlAllowed } from "$lib/web/url";

export type WebLinkTarget = "tile" | "external";

export interface WebLinkHow {
  /** 설정의 반대쪽(Ctrl+Shift+클릭 · 우클릭 메뉴의 둘째 줄) */
  reverse?: boolean;
  /** 설정 · `reverse` 를 보지 않고 이쪽(포워딩의 두 단추 · 페이지의 새 창) */
  to?: WebLinkTarget;
}

/** 본문 링크(`MarkdownBlocks`)를 누른 사정 */
export interface LinkHow {
  /** Shift 를 함께 눌렀다 */
  reverse: boolean;
  /** 눌린 요소 — 그 타일 옆에 연다 */
  from: EventTarget | null;
}

/** http · https 만 이 문이 맡는다 — 그 밖의 스킴은 부르는 쪽이 하던 대로 */
export function isHttpLink(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
  } catch {
    return false;
  }
}

/**
 * `null` = 맡지 않는 주소. 원격 창은 늘 그 기기의 브라우저다 — 메인 PC 에 타일을 여는 요청은 만들지 않는다.
 * 타일이 열 수 없는 주소(앱 호스트 · 너무 긴 주소)는 외부 브라우저로 돌린다.
 */
export function webLinkRoute(
  url: string,
  how: WebLinkHow,
  env: { setting: WebLinkTarget; remote: boolean },
): WebLinkTarget | null {
  if (!isHttpLink(url)) return null;
  if (env.remote) return "external";
  const to = how.to ?? (how.reverse === true ? other(env.setting) : env.setting);
  return to === "tile" && !webUrlAllowed(url) ? "external" : to;
}

export function other(t: WebLinkTarget): WebLinkTarget {
  return t === "tile" ? "external" : "tile";
}

/** 링크 메뉴의 줄 모양 — `null` 이면(원격 창 · 웹 주소가 아님) 지금처럼 "링크 열기" 한 줄뿐이다 */
export function linkMenuTarget(link: string | null, env: { setting: WebLinkTarget; remote: boolean }): WebLinkTarget | null {
  return link !== null && !env.remote && isHttpLink(link) ? env.setting : null;
}

export function linkIcon(to: WebLinkTarget | null): string {
  return to === "tile" ? "globe" : "external";
}
