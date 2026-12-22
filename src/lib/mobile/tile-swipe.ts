// 폰 배치에서 좌우로 밀어 옆 타일로 넘기는 판정 — 탭의 끝에서는 옆 탭으로 이어진다. 움직임과 상태는 `app/tile-swipe.svelte.ts` 가 쥔다.

/** Chrome 은 첫 `touchmove` 를 막지 않으면 제 스크롤을 시작한다 — 이만큼 움직인 첫 사건에서 곧바로 정한다 */
export const SWIPE_SLOP = 8;
/** 휴대폰의 '뒤로' 몸짓 자리(px) */
export const SWIPE_EDGE = 24;
/** 이보다 오래 누르고 있다가 움직이면 글 고르기다 */
export const SWIPE_HOLD_MS = 450;
export const SWIPE_GAP = 10;

const COMMIT_RATIO = 0.3;
const FLICK_SPEED = 0.4;
const FLICK_MIN = 24;
const RUBBER = 0.22;

/** 1 = 다음 타일(왼쪽으로 민다) · -1 = 이전 타일 */
export type SwipeDir = 1 | -1;

export function swipeAxis(dx: number, dy: number): "swipe" | "other" | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < SWIPE_SLOP && ay < SWIPE_SLOP) return null;
  return ax > ay * 1.2 ? "swipe" : "other";
}

/** 폰에서는 첫 입력으로 조작권을 잡은 뒤에도 가로로 타일을 넘긴다. 넓은 화면은 두 손가락으로 확대한 뒤 옮긴다. */
export function browserSwipeThrough({ mobile, scale, fullscreen, expanded }: {
  mobile: boolean; scale: number; fullscreen: boolean; expanded: boolean;
}): boolean {
  return mobile && scale === 1 && !fullscreen && !expanded;
}

/** 세로로 정한 뒤에는 손을 뗄 때까지 페이지에 세로 스크롤만 보낸다. */
export function browserSwipeMove(axis: "pending" | "vertical", dx: number, dy: number) {
  if (axis === "pending") {
    const direction = swipeAxis(dx, dy);
    if (direction !== "other") return direction;
  }
  return { dx: 0, dy: dy * 2 };
}

/** `ids` 는 탭 순서대로 이어 붙인 타일 줄이다 */
export function swipeNeighbor(ids: readonly string[], from: string, dir: SwipeDir): string | null {
  const i = ids.indexOf(from);
  return i < 0 ? null : (ids[i + dir] ?? null);
}

/** 화면 폭에 대한 비율(-1 ~ 1) — 옆 타일이 없으면 조금만 당겨진다 */
export function swipeRatio(dx: number, width: number, hasNeighbor: boolean): number {
  if (width <= 0) return 0;
  return Math.max(-1, Math.min(1, (hasNeighbor ? dx : dx * RUBBER) / width));
}

/** `speed` 는 떼기 직전의 px/ms(오른쪽이 양수) — 되돌리는 쪽으로 튕기면 많이 밀었어도 넘기지 않는다 */
export function swipeCommits(dx: number, width: number, speed: number): boolean {
  const along = speed * Math.sign(dx);
  if (along <= -FLICK_SPEED) return false;
  if (along >= FLICK_SPEED && Math.abs(dx) >= FLICK_MIN) return true;
  return Math.abs(dx) > width * COMMIT_RATIO;
}

export interface ScrollRoom {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

/** 이 방향으로 더 볼 내용이 있나 — 배율 화면은 끝에서도 소수점만큼 남아 1px 는 끝으로 친다 */
export function hasScrollRoom(el: ScrollRoom, dir: SwipeDir): boolean {
  return dir === 1 ? el.scrollLeft < el.scrollWidth - el.clientWidth - 1 : el.scrollLeft > 1;
}

const OWN_TOUCH =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="listbox"], [role="slider"]';

/** 닿은 자리가 손가락을 제가 쓰나 — 입력 칸 · 떠 있는 메뉴 · `touch-action: none`(한 손가락 가로 밀기는 `data-swipe-through` 로 내준다) · 가로로 더 볼 것이 남은 상자 */
export function ownsHorizontalTouch(target: EventTarget | null, root: Element, dir: SwipeDir): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.matches(OWN_TOUCH)) return true;
    const style = getComputedStyle(el);
    if (style.touchAction === "none" && !el.hasAttribute("data-swipe-through")) return true;
    if ((style.overflowX === "auto" || style.overflowX === "scroll") && hasScrollRoom(el, dir)) return true;
  }
  return false;
}
