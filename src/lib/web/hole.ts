// 브라우저 타일의 구멍 기하(순수) — 앱 바탕에 뚫는 자리 · 페이지에 보낼 자리. 좌표는 모두 창 클라이언트 기준이다.
// CSS px 는 화면 계산(구멍 · `clip-path`), 논리 px(= CSS px × UI 배율)는 Rust 로 보내는 값이다.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 구멍이 페이지 칸보다 사방으로 작은 폭(CSS px) — 가장자리의 반 픽셀이 바탕을 비추지 않게 */
export const HOLE_INSET = 2;

export function inter(a: Rect | null, b: Rect | null): Rect | null {
  if (!a || !b) return null;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
}

export function inset(a: Rect | null, d: number): Rect | null {
  return a && a.w > 2 * d && a.h > 2 * d ? { x: a.x + d, y: a.y + d, w: a.w - 2 * d, h: a.h - 2 * d } : null;
}

/**
 * 가장자리를 장치 픽셀에 맞춰 안쪽으로 반올림한다 — 소수 가장자리는 두 겹(바탕 · 띠)이 모두 흐리게 칠해 어두운 솔기가 남는다.
 */
export function snapIn(a: Rect | null, dpr: number): Rect | null {
  if (!a) return null;
  const k = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  const x = Math.ceil(a.x * k) / k;
  const y = Math.ceil(a.y * k) / k;
  const r = Math.floor((a.x + a.w) * k) / k;
  const b = Math.floor((a.y + a.h) * k) / k;
  return r > x && b > y ? { x, y, w: r - x, h: b - y } : null;
}

/** 관찰이 끝나도 페이지 창이 커진 슬롯을 다 칠할 때까지는 여백을 타일 색으로 유지한다. */
export function observationMargins(observing: boolean, previous: boolean, slot: Rect | null, covered: Rect | null): boolean {
  if (observing) return true;
  if (!previous || !slot) return false;
  return !covered || covered.w < slot.w || covered.h < slot.h;
}

/** CSS px → Rust 의 논리 px */
export function toLogical(r: Rect, zoom: number): Rect {
  const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  return { x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z };
}

/** 같은 자리를 다시 보내지 않게 — 배율이 바뀌면 같은 CSS 자리도 다른 값이다 */
export function rectKey(r: Rect, zoom: number): string {
  return [r.x, r.y, r.w, r.h, zoom].map((v) => v.toFixed(2)).join(",");
}

export interface Hole {
  rect: Rect;
  /** 아래 두 모서리 반지름(CSS px) — 페이지 칸은 머리줄 아래라 위는 늘 각이다 */
  radius: number;
}

const num = (v: number) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};

/** 모서리 반지름은 구멍의 반 폭 · 반 높이를 넘지 않는다 */
function holeRing(h: Hole): string {
  const { x, y, w, h: ht } = h.rect;
  const r = Math.max(0, Math.min(h.radius, w / 2, ht / 2));
  if (r === 0) return `M${num(x)} ${num(y)}H${num(x + w)}V${num(y + ht)}H${num(x)}Z`;
  return (
    `M${num(x)} ${num(y)}H${num(x + w)}V${num(y + ht - r)}` +
    `A${num(r)} ${num(r)} 0 0 1 ${num(x + w - r)} ${num(y + ht)}` +
    `H${num(x + r)}A${num(r)} ${num(r)} 0 0 1 ${num(x)} ${num(y + ht - r)}Z`
  );
}

/** 바깥 테두리 — 창보다 넉넉히 크다(좌표 상한 Rust `COORD_MAX` 안) */
const OUTER = "M-1 -1H100000V100000H-1Z";

/** 앱 바탕 층의 `clip-path` — 구멍이 없으면 빈 글자(속성째 걷는다). 구멍끼리는 겹치지 않는다(타일이 겹치지 않는다) */
export function holesClipPath(holes: readonly Hole[]): string {
  if (holes.length === 0) return "";
  return `path(evenodd, "${OUTER}${holes.map(holeRing).join("")}")`;
}

/** 페이지 칸 아래 모서리 반지름 — 타일 상자의 바깥 반지름에서 테두리 두께를 뺀다 */
export function innerRadius(outer: number, border: number): number {
  const v = (Number.isFinite(outer) ? outer : 0) - (Number.isFinite(border) ? border : 0);
  return Math.max(0, v);
}

/** 틈(구멍 둘레)을 칠할 페이지 바탕 — 불투명한 `rgb()` 만. 반투명이면 틈이 바탕 화면을 비추므로 `null`(부르는 쪽이 앱 바탕으로) */
export function bandColour(raw: string): string | null {
  const m = /^rgba?\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})(?:,\s*([\d.]+))?\s*\)$/.exec(raw.trim());
  if (!m) return null;
  if ([m[1], m[2], m[3]].some((v) => Number(v) > 255)) return null;
  if (m[4] !== undefined && !(Number(m[4]) >= 1)) return null;
  return `rgb(${m[1]}, ${m[2]}, ${m[3]})`;
}
