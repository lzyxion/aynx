// 앱이 브라우저 타일 페이지 위에 그리는가(순수) — 떠 있는 면을 고르는 선택자와 판정. DOM 을 읽는 쪽은 `app/web-occlusion.svelte.ts`.
//
// - 메뉴 · 대화 상자 · 고르는 목록(역할)이 창 위 층(`position: fixed`)에 있으면 겹치지 않아도 페이지를 뒤로 보낸다 — 페이지 자리를 눌러도 그 면이 닫혀야 한다.
// - 그 밖(말풍선 · 토스트 · 알림 띠 · 역할이 타일 안에 있는 것)은 구멍과 겹칠 때만.

import type { Rect } from "./hole";

/** 사람이 다루는 면 — 바깥을 누르면 닫힌다 */
export const TRANSIENT_ROLES = ["menu", "dialog", "alertdialog", "listbox"] as const;
/** 보여 주기만 하는 면 */
export const PASSIVE_ROLES = ["tooltip"] as const;
export const FLOAT_ROLES: readonly string[] = [...TRANSIENT_ROLES, ...PASSIVE_ROLES];

/** 역할 없이 떠 있는 면의 표식 — 값은 세대(바뀌면 새로 뜬 것으로 본다) */
export const FLOAT_ATTR = "data-float";

export const FLOAT_SELECTOR = [...FLOAT_ROLES.map((r) => `[role="${r}"]`), `[${FLOAT_ATTR}]`].join(", ");

export function isTransientRole(role: string | null): boolean {
  return role !== null && (TRANSIENT_ROLES as readonly string[]).includes(role);
}

export function overlapsAny(r: Rect, holes: readonly Rect[]): boolean {
  if (r.w <= 0 || r.h <= 0) return false;
  return holes.some((h) => Math.min(r.x + r.w, h.x + h.w) > Math.max(r.x, h.x) && Math.min(r.y + r.h, h.y + h.h) > Math.max(r.y, h.y));
}

/** 두 사각형을 품는 가장 작은 사각형 — 한쪽이 비었으면 다른 쪽 */
export function unionRect(a: Rect, b: Rect): Rect {
  if (a.w <= 0 || a.h <= 0) return b;
  if (b.w <= 0 || b.h <= 0) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export interface FloatProbe {
  rect: Rect;
  /** 사람이 다루는 역할 + 창 위 층 */
  transient: boolean;
  /** `visibility` · `opacity` 로 숨지 않았다 */
  shown: boolean;
  /** 페이지 자리를 눌러 까닭에서 뺐다 */
  suppressed: boolean;
}

export interface FloatVerdict {
  back: boolean;
  /** 구멍과 겹친다 — 글래스 면을 거의 불투명하게 */
  over: boolean[];
  /** 이 면 때문에 뒤로 간다 */
  counts: boolean[];
}

export function judgeFloats(probes: readonly FloatProbe[], holes: readonly Rect[]): FloatVerdict {
  const over = probes.map((p) => p.shown && overlapsAny(p.rect, holes));
  const counts = probes.map((p, i) => p.shown && p.rect.w > 0 && p.rect.h > 0 && (p.transient || (over[i] === true && !p.suppressed)));
  return { back: counts.some(Boolean), over, counts };
}
