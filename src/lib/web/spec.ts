// 브라우저 타일 명세의 저장 · 읽기(순수) — 배치 파일 · 탭 템플릿이 같은 두 함수를 쓴다.

import type { WebSpec } from "$lib/session/spec";
import { WEB_TITLE_MAX, localPageUrl, webUrlAllowed } from "./url";

/** 다시 켜도 그 페이지로 — 사람이 연 로컬 페이지도 남긴다 */
const keepable = (url: string): boolean => webUrlAllowed(url) || localPageUrl(url);

/** 키 순서 고정(`url` → `title`) — 자동 저장이 문자열로 비교한다 */
export function saveWebSpec(w: WebSpec): WebSpec {
  const url = keepable(w.url) ? w.url : "";
  const title = w.title?.trim().slice(0, WEB_TITLE_MAX) ?? "";
  return title !== "" ? { url, title } : { url };
}

/** 못 쓸 주소는 빈 주소(새 타일)로 — 잎을 버리면 파일 전체가 날아간다 */
export function parseWebSpec(raw: unknown): WebSpec {
  if (typeof raw !== "object" || raw === null) return { url: "" };
  const o = raw as Record<string, unknown>;
  const url = typeof o.url === "string" && keepable(o.url.trim()) ? o.url.trim() : "";
  const title = typeof o.title === "string" ? o.title.trim().slice(0, WEB_TITLE_MAX) : "";
  return title !== "" ? { url, title } : { url };
}
