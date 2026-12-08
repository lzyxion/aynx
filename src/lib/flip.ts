/**
 * 한 줄(가로 · 세로) 안 FLIP 재배치 — 항목은 `data-flip-id` 로 찾는다.
 * Web Animations(`el.animate`)만 쓴다 — 인라인 style 을 건드리면 다시 그리기가 덮어써 움직임이 지워진다. 곡선 · 시간 값은 사용자가 고른 그대로다.
 */

export const FLIP_EASE = "cubic-bezier(.22,1,.36,1)";
export const FLIP_SLIDE_MS = 600;
export const FLIP_POP_MS = 480;

/** `x` = 가로 줄(왼쪽 끝을 잰다) · `y` = 세로 목록(위 끝을 잰다) */
export type FlipAxis = "x" | "y";

const ITEM = "[data-flip-id]";

function items(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(ITEM));
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function startOf(el: HTMLElement, axis: FlipAxis): number {
  const r = el.getBoundingClientRect();
  return axis === "x" ? r.left : r.top;
}

/** 순서가 바뀌기 직전에 잰다 — 움직이는 중이면 그 중간 자리 */
export function measureStarts(container: HTMLElement, axis: FlipAxis = "x"): Map<string, number> {
  const out = new Map<string, number>();
  for (const el of items(container)) {
    const id = el.dataset.flipId;
    if (id !== undefined) out.set(id, startOf(el, axis));
  }
  return out;
}

/** 바뀐 DOM 이 선 뒤(`tick()` 뒤) 부른다. `pop` 은 방금 놓인 항목(미끄러지지 않고 내려앉는다). `axis` 는 `measureStarts` 와 같아야 한다 */
export function playFlip(
  container: HTMLElement,
  before: Map<string, number>,
  pop: string | null = null,
  axis: FlipAxis = "x",
): void {
  const els = items(container);
  for (const el of els) for (const a of el.getAnimations()) a.cancel();
  if (reducedMotion()) return;
  const translate = axis === "x" ? "translateX" : "translateY";
  for (const el of els) {
    const id = el.dataset.flipId;
    if (id === undefined) continue;
    if (id === pop) {
      el.animate(
        [
          { transform: "scale(.8)", opacity: 0.15 },
          { transform: "scale(1.08)", opacity: 1, offset: 0.55 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: FLIP_POP_MS, easing: FLIP_EASE },
      );
      continue;
    }
    const old = before.get(id);
    if (old === undefined) continue;
    const d = old - startOf(el, axis);
    if (Math.abs(d) < 0.5) continue;
    el.animate([{ transform: `${translate}(${d}px)` }, { transform: `${translate}(0)` }], {
      duration: FLIP_SLIDE_MS,
      easing: FLIP_EASE,
    });
  }
}

/**
 * `rest` 는 끄는 항목을 뺀 나머지. `container` 는 항목들의 offsetParent(`position: relative`)여야 한다.
 * 레이아웃 좌표(offset*)로 잰다 — 화면 좌표는 FLIP 중인 transform 이 끼어 자리가 오락가락한다.
 */
export function insertIndexAt(container: HTMLElement, rest: readonly string[], client: number, axis: FlipAxis = "x"): number {
  const r = container.getBoundingClientRect();
  const origin = axis === "x" ? r.left - container.scrollLeft : r.top - container.scrollTop;
  for (let i = 0; i < rest.length; i++) {
    const el = container.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(rest[i])}"]`);
    if (!el) continue;
    const mid = axis === "x" ? el.offsetLeft + el.offsetWidth / 2 : el.offsetTop + el.offsetHeight / 2;
    if (client < origin + mid) return i;
  }
  return rest.length;
}
