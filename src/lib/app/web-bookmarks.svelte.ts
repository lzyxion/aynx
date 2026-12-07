import {
  hasBookmark,
  moveBookmark,
  parseBookmarks,
  parseBookmarksBar,
  renameBookmark,
  serializeBookmarks,
  serializeBookmarksBar,
  withBookmark,
  withBookmarkIcon,
  withoutBookmark,
  type AddBookmarkResult,
  type WebBookmark,
} from "$lib/web/bookmarks";

/**
 * 브라우저 타일 북마크 · 북마크 바 표시 여부 상태와 localStorage 저장 — 이 컴퓨터의 화면 편의값이라 설정 파일에 두지 않는다(하단 독 즐겨찾기와 같은 자리).
 * 주소 · 아이콘은 AI · MCP · 메신저 · 원격 창으로 나가지 않는다(docs/invariants.md 전문 15) — 거울 스냅숏에 싣지 않는다.
 * 창이 여럿이면 `storage` 사건으로 맞춘다 — 한 창에서 더하거나 바를 켜고 끈 것이 다른 창에도 바로 반영되어야 한다.
 */

const STORAGE_KEY = "aynx:web-bookmarks";
const BAR_STORAGE_KEY = "aynx:web-bookmarks-bar";

function load(): WebBookmark[] {
  try {
    if (typeof localStorage === "undefined") return [];
    return parseBookmarks(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

function persist(next: readonly WebBookmark[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, serializeBookmarks(next));
  } catch {
    /* 쓰기 실패는 무시한다 — 이번 실행 동안의 메모리 값은 그대로 쓴다 */
  }
}

function loadBar(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return parseBookmarksBar(localStorage.getItem(BAR_STORAGE_KEY));
  } catch {
    return false;
  }
}

function persistBar(shown: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(BAR_STORAGE_KEY, serializeBookmarksBar(shown));
  } catch {
    /* 쓰기 실패는 무시한다 — 이번 실행 동안의 메모리 값은 그대로 쓴다 */
  }
}

let list = $state<WebBookmark[]>(load());
let barShown = $state<boolean>(loadBar());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => {
    if (ev.key === BAR_STORAGE_KEY) {
      barShown = parseBookmarksBar(ev.newValue);
      return;
    }
    if (ev.key !== STORAGE_KEY) return;
    const next = parseBookmarks(ev.newValue);
    if (serializeBookmarks(next) !== serializeBookmarks(list)) list = next;
  });
}

export function webBookmarksBarShown(): boolean {
  return barShown;
}

export function setWebBookmarksBarShown(shown: boolean): void {
  if (barShown === shown) return;
  barShown = shown;
  persistBar(shown);
}

export function toggleWebBookmarksBar(): void {
  setWebBookmarksBarShown(!barShown);
}

export function webBookmarks(): readonly WebBookmark[] {
  return list;
}

export function isWebBookmarked(url: string): boolean {
  return hasBookmark(list, url);
}

export function addWebBookmark(url: string, title: string, icon?: string | null): AddBookmarkResult {
  const r = withBookmark(list, url, title, icon);
  if (r.result === "added") {
    list = [...r.list];
    persist(list);
  }
  return r.result;
}

/** 북마크한 페이지의 아이콘이 왔다 · 바뀌었다 */
export function setWebBookmarkIcon(url: string, icon: string): void {
  const next = withBookmarkIcon(list, url, icon);
  if (next === list) return;
  list = [...next];
  persist(list);
}

export function removeWebBookmark(url: string): void {
  const next = withoutBookmark(list, url);
  if (next === list) return;
  list = [...next];
  persist(list);
}

export function renameWebBookmark(url: string, title: string): void {
  const next = renameBookmark(list, url, title);
  if (next === list) return;
  list = [...next];
  persist(list);
}

export function moveWebBookmark(fromUrl: string, beforeUrl: string | null): void {
  const next = moveBookmark(list, fromUrl, beforeUrl);
  if (next === list) return;
  list = [...next];
  persist(list);
}
