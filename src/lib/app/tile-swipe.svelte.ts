// 폰 배치의 타일 넘기기 — 본문(`PaneHost`)과 위 띠 알약(`MobileBar`)이 같은 몸짓을 쓴다. 고르기는 원격 로컬이다(`aimLayoutPane`).
// 타일 줄은 지금 워크스페이스의 탭들을 이어 붙인 것이다 — 탭의 끝 타일에서 더 밀면 옆 탭의 가까운 쪽 타일이다.
// 상자에는 `translate` 만 얹는다 — 크기를 바꾸지 않아 터미널이 다시 맞추지 않고, 탭 슬라이드의 `transform` 과 겹치지 않는다.
// 거리는 상자 폭의 % 로 적는다 — 원격의 UI 크기(루트 CSS zoom)에서는 화면 좌표와 CSS px 가 다르다.

import { activeTab, aimLayoutPane, currentWorkspaceTabs, paneOf } from "$lib/app/tabs.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { prefersReducedMotion } from "$lib/console/dashboard-motion";
import { listPanes } from "$lib/session";
import {
  ownsHorizontalTouch,
  SWIPE_EDGE,
  SWIPE_GAP,
  SWIPE_HOLD_MS,
  swipeAxis,
  swipeCommits,
  swipeNeighbor,
  swipeRatio,
  type SwipeDir,
} from "$lib/mobile/tile-swipe";

const SETTLE_MS = 220;
const SPEED_WINDOW_MS = 100;
/** 넘어갔다는 손끝 신호 — 없는 기기(iOS · 데스크톱)는 조용하다 */
const BUZZ_MS = 12;
/** 탭을 넘어온 뒤 위 띠의 번호를 강조해 두는 동안 */
const CROSS_MS = 500;

interface Press {
  x: number;
  y: number;
  at: number;
  target: EventTarget | null;
}

interface Drag {
  tabId: string;
  ids: string[];
  /** 타일 id → 탭 id */
  tabs: Map<string, string>;
  from: string;
  x0: number;
  dx: number;
  width: number;
  samples: { x: number; at: number }[];
}

let fromId = $state<string | null>(null);
let peekId = $state<string | null>(null);
let pastHalf = $state(false);
let crossing = $state(false);
let crossTimer: ReturnType<typeof setTimeout> | undefined;

let host: HTMLElement | null = null;
let press: Press | null = null;
let drag: Drag | null = null;
let settling: { anims: Animation[]; done: () => void } | null = null;

export function swipeFrom(): string | null {
  return fromId;
}

/** 밀려 들어오는 옆 타일 — `hostBoxes` 가 함께 그린다 */
export function swipePeek(): string | null {
  return peekId;
}

/** 위 띠가 이름을 보일 타일 — 절반을 넘으면 들어오는 쪽 */
export function swipeLabel(): string | null {
  return pastHalf ? peekId : null;
}

/** 다른 탭으로 넘어가는 중이거나 막 넘어왔다 */
export function swipeCrossing(): boolean {
  return crossing;
}

function boxOf(paneId: string | null): HTMLElement | null {
  if (!host || paneId === null) return null;
  return host.querySelector<HTMLElement>(`:scope > .pane-box[data-pane="${CSS.escape(paneId)}"]`);
}

function place(paneId: string | null, value: string): void {
  const box = boxOf(paneId);
  if (box) box.style.translate = value;
}

const fromAt = (ratio: number) => `${ratio * 100}%`;
const peekAt = (ratio: number, dir: SwipeDir) => `calc(${(ratio + dir) * 100}% + ${dir * SWIPE_GAP}px)`;

function clear(): void {
  place(fromId, "");
  place(peekId, "");
  fromId = null;
  peekId = null;
  pastHalf = false;
  clearTimeout(crossTimer);
  crossing = false;
  drag = null;
  press = null;
}

/** 밀던 것을 그 자리에서 걷는다 — 메인 PC 를 따라 보던 타일이 바뀌었거나 손가락이 늘었다 */
export function cancelTileSwipe(): void {
  const s = settling;
  settling = null;
  for (const a of s?.anims ?? []) a.cancel();
  clear();
}

function begin(p: Press, x: number, dir: SwipeDir, inBody: boolean): boolean {
  const tab = activeTab();
  if (!host || !tab || !mobileLayout()) return false;
  const tabs = new Map(currentWorkspaceTabs().flatMap((t) => listPanes(t.root).map((pane) => [pane.id, t.id] as const)));
  if (tabs.size < 2) return false;
  if (inBody && ownsHorizontalTouch(p.target, host, dir)) return false;
  clearTimeout(crossTimer);
  crossing = false;
  drag = { tabId: tab.id, ids: [...tabs.keys()], tabs, from: paneOf(tab), x0: x, dx: 0, width: host.getBoundingClientRect().width, samples: [] };
  fromId = drag.from;
  return true;
}

function follow(d: Drag, x: number): void {
  d.dx = x - d.x0;
  const now = performance.now();
  d.samples = [...d.samples.filter((s) => now - s.at <= SPEED_WINDOW_MS), { x, at: now }];
  const dir: SwipeDir = d.dx <= 0 ? 1 : -1;
  const next = swipeNeighbor(d.ids, d.from, dir);
  if (next !== peekId) {
    place(peekId, "");
    peekId = next;
  }
  const ratio = swipeRatio(d.dx, d.width, next !== null);
  pastHalf = next !== null && Math.abs(ratio) > 0.5;
  crossing = pastHalf && next !== null && d.tabs.get(next) !== d.tabId;
  place(d.from, fromAt(ratio));
  place(next, peekAt(ratio, dir));
}

function speedOf(d: Drag): number {
  const now = performance.now();
  const s = d.samples.filter((v) => now - v.at <= SPEED_WINDOW_MS);
  if (s.length < 2) return 0;
  const a = s[0];
  const b = s[s.length - 1];
  return b.at > a.at ? (b.x - a.x) / (b.at - a.at) : 0;
}

function release(d: Drag, commit: boolean): void {
  drag = null;
  const dir: SwipeDir = d.dx <= 0 ? 1 : -1;
  const to = peekId;
  pastHalf = commit;
  const cross = commit && to !== null && d.tabs.get(to) !== d.tabId;
  crossing = cross;
  if (commit) navigator.vibrate?.(BUZZ_MS);
  const finish = () => {
    settling = null;
    const tab = currentWorkspaceTabs().find((t) => listPanes(t.root).some((p) => p.id === to));
    const moved = commit && to !== null && tab !== undefined && activeTab()?.id === d.tabId;
    // 고르기와 걷기를 한 번에 — 사이에 그려지면 나간 타일이 한 프레임 되돌아온다
    if (moved) aimLayoutPane(tab, to);
    clear();
    if (moved && cross) {
      crossing = true;
      crossTimer = setTimeout(() => (crossing = false), CROSS_MS);
    }
  };
  if (prefersReducedMotion()) return finish();
  const end = commit ? -dir : 0;
  const anims: Animation[] = [];
  const move = (paneId: string | null, value: string) => {
    const box = boxOf(paneId);
    if (!box) return;
    const now = box.style.translate;
    box.style.translate = value;
    anims.push(box.animate([{ translate: now }, { translate: value }], { duration: SETTLE_MS, easing: "cubic-bezier(0.2, 0, 0, 1)" }));
  };
  move(d.from, fromAt(end));
  move(to, peekAt(end, dir));
  const mine = { anims, done: finish };
  settling = mine;
  Promise.all(anims.map((a) => a.finished)).then(
    () => {
      if (settling === mine) finish();
    },
    () => {},
  );
}

/** 넘어가는 도중에 다시 밀었다 — 하던 것을 끝내고 새로 시작한다 */
function settleNow(): void {
  const s = settling;
  if (!s) return;
  settling = null;
  for (const a of s.anims) a.cancel();
  s.done();
}

/** 타일이 먼저 받은 누르기(끌어 고르기 등)를 놓게 한다 — 브라우저가 스크롤을 가져갈 때와 같은 신호다 */
function releasePointers(target: EventTarget | null): () => void {
  let id = -1;
  const swallow = (ev: PointerEvent) => {
    if (ev.pointerType !== "touch") return;
    if (id === -1) {
      id = ev.pointerId;
      target?.dispatchEvent(new PointerEvent("pointercancel", { pointerId: id, pointerType: "touch", bubbles: true }));
    }
    ev.stopPropagation();
  };
  addEventListener("pointermove", swallow, true);
  return () => removeEventListener("pointermove", swallow, true);
}

export function registerSwipeHost(el: HTMLElement): () => void {
  host = el;
  const off = attachTileSwipe(el, true);
  return () => {
    off();
    cancelTileSwipe();
    if (host === el) host = null;
  };
}

/** `inBody` = 타일 본문 — 화면 가장자리와 손가락을 제가 쓰는 자리를 비킨다 */
export function attachTileSwipe(el: HTMLElement, inBody: boolean): () => void {
  let unswallow: (() => void) | null = null;
  const free = () => {
    unswallow?.();
    unswallow = null;
  };
  const onStart = (ev: TouchEvent) => {
    settleNow();
    press = null;
    if (ev.touches.length !== 1) {
      free();
      if (drag) cancelTileSwipe();
      return;
    }
    const p = ev.touches[0];
    if (inBody && (p.clientX < SWIPE_EDGE || p.clientX > window.innerWidth - SWIPE_EDGE)) return;
    press = { x: p.clientX, y: p.clientY, at: performance.now(), target: ev.target };
  };
  const onMove = (ev: TouchEvent) => {
    const t = ev.touches[0];
    if (drag) {
      if (ev.cancelable) ev.preventDefault();
      follow(drag, t.clientX);
      return;
    }
    const p = press;
    if (!p) return;
    // 터미널의 글 고르기 · 스크롤이 먼저 가져갔거나 브라우저가 이미 스크롤 중이다
    if (ev.defaultPrevented || !ev.cancelable || performance.now() - p.at > SWIPE_HOLD_MS) {
      press = null;
      return;
    }
    const axis = swipeAxis(t.clientX - p.x, t.clientY - p.y);
    if (axis === null) return;
    press = null;
    if (axis !== "swipe" || !begin(p, t.clientX, t.clientX < p.x ? 1 : -1, inBody)) return;
    ev.preventDefault();
    unswallow = releasePointers(p.target);
  };
  const onEnd = (ev: TouchEvent) => {
    press = null;
    free();
    if (!drag) return;
    const d = drag;
    release(d, ev.type === "touchend" && peekId !== null && swipeCommits(d.dx, d.width, speedOf(d)));
  };
  el.addEventListener("touchstart", onStart, { passive: true });
  el.addEventListener("touchmove", onMove, { passive: false });
  el.addEventListener("touchend", onEnd, { passive: true });
  el.addEventListener("touchcancel", onEnd, { passive: true });
  return () => {
    free();
    el.removeEventListener("touchstart", onStart);
    el.removeEventListener("touchmove", onMove);
    el.removeEventListener("touchend", onEnd);
    el.removeEventListener("touchcancel", onEnd);
  };
}
