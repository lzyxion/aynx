// 브라우저 타일 명세의 저장 · 읽기(순수) — 배치 파일 · 탭 템플릿이 같은 두 함수를 쓴다.

import type { WebSpec, WebTabSpec } from "$lib/session/spec";
import { WEB_TITLE_MAX, localPageUrl, webUrlAllowed } from "./url";

/** `./tabs` 가 이 파일을 부르므로 상한은 여기 둔다(순환 금지) */
export const MAX_WEB_TABS = 24;

/** 다시 켜도 그 페이지로 — 사람이 연 로컬 페이지도 남긴다 */
const keepable = (url: string): boolean => webUrlAllowed(url) || localPageUrl(url);

/** 키 순서 고정(`url` → `title`) — 자동 저장이 문자열로 비교한다 */
function page(url: string, title: string): WebTabSpec {
  return title !== "" ? { url, title } : { url };
}

function readPage(raw: unknown): WebTabSpec {
  if (typeof raw !== "object" || raw === null) return { url: "" };
  const o = raw as Record<string, unknown>;
  const url = typeof o.url === "string" && keepable(o.url.trim()) ? o.url.trim() : "";
  const title = typeof o.title === "string" ? o.title.trim().slice(0, WEB_TITLE_MAX) : "";
  return page(url, title);
}

const savePage = (w: WebTabSpec): WebTabSpec =>
  page(keepable(w.url) ? w.url : "", w.title?.trim().slice(0, WEB_TITLE_MAX) ?? "");

/** 탭 목록을 붙인다 — 맨 위 `url` · `title` 은 `tabs[at]` 으로 맞춘다. 탭이 하나 이하면 옛 모양 그대로 */
function withTabs(top: WebTabSpec, tabs: WebTabSpec[] | null, at: number): WebSpec {
  if (!tabs || tabs.length <= 1) return top;
  const kept = tabs.slice(0, MAX_WEB_TABS);
  const i = Number.isInteger(at) && at >= 0 && at < kept.length ? at : 0;
  return { ...kept[i]!, tabs: kept, at: i };
}

/** 키 순서 고정(`url` → `title` → `tabs` → `at`) — 자동 저장이 문자열로 비교한다 */
export function saveWebSpec(w: WebSpec): WebSpec {
  return withTabs(savePage(w), Array.isArray(w.tabs) ? w.tabs.map(savePage) : null, w.at ?? 0);
}

/** 못 쓸 주소는 빈 주소(새 페이지)로 — 잎이나 탭을 버리면 파일 전체 · 다른 탭 자리가 어긋난다 */
export function parseWebSpec(raw: unknown): WebSpec {
  const top = readPage(raw);
  if (typeof raw !== "object" || raw === null) return top;
  const o = raw as Record<string, unknown>;
  return withTabs(top, Array.isArray(o.tabs) ? o.tabs.map(readPage) : null, typeof o.at === "number" ? o.at : 0);
}
