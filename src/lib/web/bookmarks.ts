// 브라우저 타일 북마크의 순수 규칙 — 주소 · 제목 · 아이콘을 담는다. 하단 독의 즐겨찾기(호스트 · 프로젝트 · DB — `favorites.ts`)와는 다른 목록이다.
// 순서는 더한 순서(새것이 뒤)이고 같은 주소는 한 번만 든다. 폴더 · 가져오기는 없다.

import { validIcon } from "$lib/web/favicon";
import { WEB_TITLE_MAX, webHost, webUrlAllowed } from "$lib/web/url";

/** 넘치면 더하지 않는다 — 오래된 것을 밀어내면 저장해 둔 페이지가 소리 없이 사라진다 */
export const MAX_WEB_BOOKMARKS = 200;
/** 주소 칸 아래 제안 줄 수 */
export const BOOKMARK_SUGGEST_MAX = 6;

export interface WebBookmark {
  url: string;
  /** 빈 글자일 수 있다 — 보일 때 [`bookmarkName`] 이 호스트로 메운다 */
  title: string;
  /** 페이지 아이콘(`data:image/png` — `favicon.ts` 가 만든 것만). 없으면 지구본으로 보인다 */
  icon?: string;
}

/** 같은 페이지 판정의 열쇠 — 브라우저가 고쳐 쓴 꼴(`href`)로 맞춘다. `#조각` · 쿼리가 다르면 다른 북마크다 */
function keyOf(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.href;
  } catch {
    return null;
  }
}

/** http · https 페이지만 — `about:blank` · 막힌 주소는 `null` */
export function bookmarkFrom(url: string, title: string, icon?: unknown): WebBookmark | null {
  const key = keyOf(url);
  if (key === null || !webUrlAllowed(key)) return null;
  const mark: WebBookmark = { url: key, title: title.replace(/\s+/g, " ").trim().slice(0, WEB_TITLE_MAX) };
  if (validIcon(icon)) mark.icon = icon;
  return mark;
}

export function hasBookmark(list: readonly WebBookmark[], url: string): boolean {
  const key = keyOf(url);
  return key !== null && list.some((b) => b.url === key);
}

export type AddBookmarkResult = "added" | "exists" | "full" | "invalid";

/** 바뀐 게 없으면 같은 배열을 그대로 돌려준다(호출부가 `===` 로 안다) */
export function withBookmark(
  list: readonly WebBookmark[],
  url: string,
  title: string,
  icon?: unknown,
): { list: readonly WebBookmark[]; result: AddBookmarkResult } {
  const mark = bookmarkFrom(url, title, icon);
  if (!mark) return { list, result: "invalid" };
  if (list.some((b) => b.url === mark.url)) return { list, result: "exists" };
  if (list.length >= MAX_WEB_BOOKMARKS) return { list, result: "full" };
  return { list: [...list, mark], result: "added" };
}

export function withoutBookmark(list: readonly WebBookmark[], url: string): readonly WebBookmark[] {
  const key = keyOf(url);
  if (key === null) return list;
  const next = list.filter((b) => b.url !== key);
  return next.length === list.length ? list : next;
}

/** 이미 든 북마크의 아이콘을 고친다 — 없는 북마크 · 같은 아이콘 · 쓸 수 없는 그림이면 같은 배열을 그대로 돌려준다 */
export function withBookmarkIcon(list: readonly WebBookmark[], url: string, icon: unknown): readonly WebBookmark[] {
  const key = keyOf(url);
  if (key === null || !validIcon(icon)) return list;
  const i = list.findIndex((b) => b.url === key);
  if (i < 0 || list[i]?.icon === icon) return list;
  return list.map((b, j) => (j === i ? { ...b, icon } : b));
}

export function bookmarkName(mark: WebBookmark): string {
  return mark.title || webHost(mark.url) || mark.url;
}

/** 스킴을 뗀 주소 — 제안 줄에 보이고, 찾을 때도 `https` 의 글자가 걸리지 않게 이것으로 찾는다 */
export function bookmarkAddress(mark: WebBookmark): string {
  return mark.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/**
 * 주소 칸에 친 글로 고른다 — 제목이나 주소에 든 것만, 앞에서 맞는 것이 먼저, 같은 등급은 목록 순서.
 * 빈 글이면 없다(빈 타일의 목록이 이미 전부를 보인다).
 */
export function suggestBookmarks(
  list: readonly WebBookmark[],
  query: string,
  max = BOOKMARK_SUGGEST_MAX,
): WebBookmark[] {
  const q = query.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "");
  if (q === "") return [];
  const head: WebBookmark[] = [];
  const rest: WebBookmark[] = [];
  for (const mark of list) {
    const title = mark.title.toLowerCase();
    const addr = bookmarkAddress(mark).toLowerCase();
    if (title.startsWith(q) || addr.startsWith(q)) head.push(mark);
    else if (title.includes(q) || addr.includes(q)) rest.push(mark);
  }
  return [...head, ...rest].slice(0, max);
}

/** 절대 throw 하지 않는다 — 모양이 어긋난 항목만 버린다 */
export function parseBookmarks(raw: string | null | undefined): WebBookmark[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  let out: readonly WebBookmark[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.url !== "string") continue;
    out = withBookmark(out, o.url, typeof o.title === "string" ? o.title : "", o.icon).list;
    if (out.length >= MAX_WEB_BOOKMARKS) break;
  }
  return [...out];
}

/** 같은 목록이면 같은 글자 — 다른 창이 쓴 값과 견줄 때 쓴다 */
export function serializeBookmarks(list: readonly WebBookmark[]): string {
  return JSON.stringify(list.map((b) => (b.icon ? { url: b.url, title: b.title, icon: b.icon } : { url: b.url, title: b.title })));
}
