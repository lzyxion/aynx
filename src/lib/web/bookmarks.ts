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

function normTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().slice(0, WEB_TITLE_MAX);
}

/** http · https 페이지만 — `about:blank` · 막힌 주소는 `null` */
export function bookmarkFrom(url: string, title: string, icon?: unknown): WebBookmark | null {
  const key = keyOf(url);
  if (key === null || !webUrlAllowed(key)) return null;
  const mark: WebBookmark = { url: key, title: normTitle(title) };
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

/** 북마크 이름만 바꾼다(빈 이름 허용 — 보일 때 호스트로 메운다). 바뀌지 않았으면 같은 배열을 그대로 돌려준다 */
export function renameBookmark(list: readonly WebBookmark[], url: string, title: string): readonly WebBookmark[] {
  const key = keyOf(url);
  if (key === null) return list;
  const i = list.findIndex((b) => b.url === key);
  if (i < 0) return list;
  const nextTitle = normTitle(title);
  if (list[i]?.title === nextTitle) return list;
  return list.map((b, j) => (j === i ? { ...b, title: nextTitle } : b));
}

/** 북마크 순서를 옮긴다(`beforeUrl` 앞 · `null` 이면 맨 뒤). 바뀐 게 없으면 같은 배열을 그대로 돌려준다 */
export function moveBookmark(
  list: readonly WebBookmark[],
  fromUrl: string,
  beforeUrl: string | null,
): readonly WebBookmark[] {
  const fromKey = keyOf(fromUrl);
  if (fromKey === null) return list;
  const fromIdx = list.findIndex((b) => b.url === fromKey);
  if (fromIdx < 0) return list;
  const item = list[fromIdx]!;
  if (beforeUrl === null) {
    if (fromIdx === list.length - 1) return list;
    return [...list.slice(0, fromIdx), ...list.slice(fromIdx + 1), item];
  }
  const beforeKey = keyOf(beforeUrl);
  if (beforeKey === null || beforeKey === fromKey) return list;
  if (!list.some((b) => b.url === beforeKey)) return list;
  const without = [...list.slice(0, fromIdx), ...list.slice(fromIdx + 1)];
  const insertAt = without.findIndex((b) => b.url === beforeKey);
  if (insertAt < 0 || insertAt === fromIdx) return list;
  without.splice(insertAt, 0, item);
  return without;
}

/**
 * 끄는 동안 놓일 자리를 고르는 대상 — `order` 는 지금 그린 순서, 앞 `visible` 개만 보인다(북마크 바의 넘침).
 * `rest` = 보이는 것 중 끄는 항목을 뺀 나머지 · `end` = 보이는 것 맨 뒤에 놓을 때의 `beforeUrl`(첫 넘침 항목 · 없으면 `null`).
 */
export function bookmarkDragSlots(
  order: readonly string[],
  dragUrl: string,
  visible: number,
): { rest: string[]; end: string | null } {
  const shown = order.slice(0, Math.max(0, visible));
  return {
    rest: shown.filter((u) => u !== dragUrl),
    end: order.slice(shown.length).find((u) => u !== dragUrl) ?? null,
  };
}

/** `rest` 의 `at` 번째 앞에 끼울 때 `moveBookmark` 에 줄 `beforeUrl` */
export function bookmarkDropBefore(slots: { rest: readonly string[]; end: string | null }, at: number): string | null {
  return at >= 0 && at < slots.rest.length ? slots.rest[at]! : slots.end;
}

/** 중간 클릭(휠) · Ctrl/Meta+클릭은 현재 타일을 덮지 않고 옆 브라우저 타일로 연다 */
export function bookmarkOpenBeside(ev: { button?: number; ctrlKey?: boolean; metaKey?: boolean }): boolean {
  return ev.button === 1 || ev.ctrlKey === true || ev.metaKey === true;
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

/** 북마크 바 표시 여부 — 기본은 꺼짐(`false`), 저장 값 `"1"` 일 때만 켠다 */
export function parseBookmarksBar(raw: string | null | undefined): boolean {
  return raw === "1";
}

export function serializeBookmarksBar(shown: boolean): string {
  return shown ? "1" : "0";
}

/** 타일 ⋯ 메뉴의 `북마크 ▸` 항목 열쇠 접두사 */
export const BOOKMARK_TOOL_PREFIX = "bookmark:";

export function bookmarkToolAction(url: string): `tool:${string}` {
  return `tool:${BOOKMARK_TOOL_PREFIX}${url}`;
}

export function bookmarkUrlFromTool(key: string): string | null {
  if (!key.startsWith(BOOKMARK_TOOL_PREFIX)) return null;
  const mark = bookmarkFrom(key.slice(BOOKMARK_TOOL_PREFIX.length), "");
  return mark ? mark.url : null;
}

/**
 * 북마크 바에 몇 개까지 세울지 계산한다 — 다 들어가면 전부를 돌려주고, 넘치면 `더 보기` 단추 자리를 빼고 들어가는 수만 남긴다.
 * 0.5px 여유는 서브픽셀 반올림 오차로 마지막 칩이 괜히 밀리는 일을 막는다.
 */
export function fitBookmarkBar(
  widths: readonly number[],
  available: number,
  gap: number,
  moreWidth: number,
): number {
  if (widths.length === 0 || available <= 0) return 0;
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * (widths.length - 1);
  if (total <= available + 0.5) return widths.length;
  let used = 0;
  let count = 0;
  for (let i = 0; i < widths.length; i++) {
    const nextUsed = used + (i > 0 ? gap : 0) + widths[i];
    if (nextUsed + gap + moreWidth > available + 0.5) break;
    used = nextUsed;
    count = i + 1;
  }
  return count;
}
