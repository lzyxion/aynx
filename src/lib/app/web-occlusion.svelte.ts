// 떠 있는 면이 브라우저 타일 페이지와 겹치는가 — DOM 을 읽어 `setWebFloatBack` 으로 알린다. 판정 규칙은 `web/occlusion.ts`.
//
// - 읽기는 rAF 한 번에 몰아서 한다. 관찰자 콜백은 관계있는 변화인지 보고 rAF 를 건다 — 레이아웃은 아래 먼저 감추기에서만 읽는다.
// - 페이지가 앞에 있는데 새 면이 페이지 자리와 겹치면 그 면을 `data-web-wait`(불투명도 0)로 감췄다가 페이지가 뒤로 간 뒤 보인다 — 첫 프레임이 페이지 밑에 깔리지 않게.
//   감추기는 관찰자 콜백에서 먼저 건다(`hideEarly`) — 변화가 그리기 단계 안(다른 rAF · 크기 관찰자)에서 나면 rAF 측정은 그 프레임이 그려진 뒤에야 돈다.
//   모달도 이것으로 순서를 맞춘다(구멍이 아니라 `webPageAreas` 로 본다). 새로 붙은 창 위 층이면 배경막째 감춘다.
//   "앞" 은 도는 앞뒤 명령까지 센다 — 말풍선이 막 걷혀 앞으로 가는 명령이 도는 사이 뜬 메뉴는 그 명령이 끝나면 페이지 밑에 깔린다.
//   등장 중인 창 위 층의 면은 변형을 뺀 자리(설 자리)까지 넣어 잰다 — 화면 밖에서 미끄러져 들어오는 토스트.
// - 페이지 자리를 누르면(`suppressWebFloats`) 그때 겹친 수동 면(말풍선 · 토스트 · 알림 띠 · 채팅 독)은 까닭에서 빠진다.
//   그 면이 사라지거나, 그 면을 누르거나, 새 수동 면이 겹쳐 뜨면 다시 센다.

import {
  FLOAT_ATTR,
  FLOAT_SELECTOR,
  isTransientRole,
  judgeFloats,
  overlapsAny,
  unionRect,
  type FloatProbe,
} from "$lib/web/occlusion";
import type { Rect } from "$lib/web/hole";
import { hasWebPages, onWebLayout, webHoles, webPageAreas, webPagesMayBeFront } from "$lib/app/web-tiles.svelte.js";
import { setWebFloatBack } from "$lib/app/web-holds.svelte.js";
import { isRemote } from "$lib/ipc";

const OVER_ATTR = "data-web-over";
const WAIT_ATTR = "data-web-wait";
/** 앞뒤 명령이 끝나지 않아도 이만큼 뒤에는 감춘 면을 보인다 */
const WAIT_MAX_MS = 200;
const WATCHED_ATTRS = ["role", FLOAT_ATTR, "class", "style", "hidden", "open", "inert"];

let observer: MutationObserver | null = null;
let raf = 0;
/** 지난번에 읽은 후보 — 조상의 속성 변화가 이 면을 움직였는지 보려고 */
let tracked: Element[] = [];
let counted = new Set<Element>();
/** 지난번에 크기가 있고 보이던 면 — 감추기는 새로 선 면에만(이미 보이던 면이 깜박이지 않게). 숨은 채 붙었다가 나중에 보이는 면은 새로 선 셈 */
let present = new Set<Element>();
const over = new Set<Element>();
const waiting = new Set<Element>();
/** 관찰자 콜백이 먼저 감춘 것 — 다음 측정이 앞뒤가 끝날 때까지 계속 감출지, 바로 보일지 정한다 */
const early = new Set<Element>();
/** 면 → 뺄 때의 세대(`data-float` 값) */
const suppressed = new Map<Element, string>();
/** 지난 측정 뒤 붙은 노드 중 떠 있는 면을 품은 것 */
const added = new Set<Element>();

function schedule(): void {
  if (raf === 0 && observer !== null) raf = requestAnimationFrame(measure);
}

function keyOf(el: Element): string {
  return el.getAttribute(FLOAT_ATTR) ?? el.getAttribute("role") ?? "";
}

/** 면이 놓인 창 위 층(`position: fixed`) — 타일 안 목록 · 확인 상자는 `null` */
function fixedRoot(el: Element): HTMLElement | null {
  if (!(el instanceof HTMLElement)) return null;
  let p: HTMLElement = el;
  for (let i = 0; i < 64; i++) {
    const next = p.offsetParent;
    if (!(next instanceof HTMLElement)) break;
    p = next;
  }
  return p !== document.body && p !== document.documentElement && getComputedStyle(p).position === "fixed" ? p : null;
}

function inFixedLayer(el: Element): boolean {
  return fixedRoot(el) !== null;
}

/** 감출 것 — 층이 함께 새로 붙었으면 층째(모달의 배경막), 아니면 면만(이미 떠 있던 독 안의 목록이 독째 깜박이지 않게) */
function hideTarget(el: Element): Element {
  const root = fixedRoot(el);
  if (root === null || root === el) return el;
  for (const n of added) if (n === root || n.contains(root)) return root;
  return el;
}

/** 변형(`transform` · `translate`)을 뺀 자리 — `offset*` 는 변형을 보지 않는다. 창 위 층 안의 면에만 쓴다(스크롤을 빼지 않는다) */
function layoutRect(el: HTMLElement): Rect {
  let x = 0;
  let y = 0;
  let p: HTMLElement = el;
  for (let i = 0; i < 64; i++) {
    x += p.offsetLeft;
    y += p.offsetTop;
    const next = p.offsetParent;
    if (!(next instanceof HTMLElement)) break;
    x += next.clientLeft;
    y += next.clientTop;
    p = next;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

function shownStyle(el: Element): boolean {
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && Number(cs.opacity) > 0;
}

/** 끝없는 움직임(돌아가는 고리 등)은 따라가지 않는다 — 프레임마다 다시 재게 된다 */
function finiteRunning(a: Animation): boolean {
  return a.playState === "running" && Number.isFinite(Number(a.effect?.getComputedTiming().endTime ?? Infinity));
}

function probe(el: Element, holes: readonly Rect[], areas: readonly Rect[]): { p: FloatProbe; moving: boolean } {
  const b = el.getBoundingClientRect();
  let rect = { x: b.left, y: b.top, w: b.width, h: b.height };
  if (rect.w <= 0 || rect.h <= 0) return { p: { rect, transient: false, shown: false, suppressed: false }, moving: false };
  const transient = isTransientRole(el.getAttribute("role")) && inFixedLayer(el);
  const moving = el.getAnimations().some(finiteRunning);
  if (moving && el instanceof HTMLElement && inFixedLayer(el)) rect = unionRect(rect, layoutRect(el));
  const hit = overlapsAny(rect, holes) || overlapsAny(rect, areas);
  // 겹치지 않는 수동 면은 스타일을 읽지 않는다 · 감춘 면(`data-web-wait`)의 불투명도 0 은 우리 것이다 · 불투명도 0 에서 시작하는 등장도 보이는 셈
  const shown = waiting.has(el) || moving || !(transient || hit) ? true : shownStyle(el);
  const sup = suppressed.get(el);
  return { p: { rect, transient, shown, suppressed: sup !== undefined && sup === keyOf(el) }, moving };
}

/** 이 면이 페이지 밑에 깔리면 안 된다 — 메뉴 · 대화 상자는 아직 자리를 잡기 전일 수 있어 겹치지 않아도 */
function coversPage(p: FloatProbe, areas: readonly Rect[]): boolean {
  return p.shown && !p.suppressed && p.rect.w > 0 && p.rect.h > 0 && (p.transient || overlapsAny(p.rect, areas));
}

function measure(): void {
  raf = 0;
  if (observer === null) return;
  const holes = webHoles();
  const areas = webPageAreas();
  const els = [...document.querySelectorAll(FLOAT_SELECTOR)];
  let probes = els.map((el) => probe(el, holes, areas));
  let verdict = judgeFloats(
    probes.map((x) => x.p),
    holes,
  );
  // 새 수동 면이 겹쳐 떴다 — 뺀 면도 다시 센다
  const newPassive = els.some((el, i) => verdict.counts[i] && !probes[i]?.p.transient && !counted.has(el));
  if (newPassive && suppressed.size > 0) {
    suppressed.clear();
    probes = probes.map((x) => ({ ...x, p: { ...x.p, suppressed: false } }));
    verdict = judgeFloats(
      probes.map((x) => x.p),
      holes,
    );
  }
  // ── 여기부터 쓰기 ──
  for (const [el] of suppressed) {
    const i = els.indexOf(el);
    if (i < 0 || !verdict.over[i]) suppressed.delete(el);
  }
  const front = webPagesMayBeFront() && areas.length > 0;
  const toHide = new Set<Element>();
  const nextOver = new Set<Element>();
  els.forEach((el, i) => {
    const pr = probes[i]?.p;
    if (front && pr !== undefined && coversPage(pr, areas) && !present.has(el)) {
      const target = hideTarget(el);
      if (!waiting.has(target) || early.has(target)) toHide.add(target);
    }
    if (!verdict.over[i]) return;
    nextOver.add(el);
    if (!over.has(el)) el.setAttribute(OVER_ATTR, "");
  });
  for (const el of over) if (!nextOver.has(el)) el.removeAttribute(OVER_ATTR);
  over.clear();
  for (const el of nextOver) over.add(el);
  tracked = els;
  counted = new Set(els.filter((_, i) => verdict.counts[i]));
  present = new Set(
    els.filter((_, i) => {
      const pr = probes[i]?.p;
      return pr !== undefined && pr.shown && pr.rect.w > 0 && pr.rect.h > 0;
    }),
  );
  added.clear();
  const settled = setWebFloatBack(verdict.back);
  for (const el of early) if (!toHide.has(el)) unwait(el);
  early.clear();
  if (toHide.size > 0) holdUntilBack([...toHide], settled);
  if (probes.some((x) => x.moving)) schedule();
}

/** 페이지가 뒤로 갈 때까지 감춘다 */
function holdUntilBack(els: Element[], settled: Promise<void>): void {
  for (const el of els) {
    el.setAttribute(WAIT_ATTR, "");
    waiting.add(el);
  }
  let done = false;
  const reveal = () => {
    if (done) return;
    done = true;
    for (const el of els) unwait(el);
  };
  void settled.then(reveal, reveal);
  setTimeout(reveal, WAIT_MAX_MS);
}

function unwait(el: Element): void {
  el.removeAttribute(WAIT_ATTR);
  waiting.delete(el);
}

/** 관찰자 콜백에서 바로 감춘다(레이아웃을 읽는다 — 페이지가 앞일 수 있고 새 면이 있을 때만). 보일지는 다음 측정이 정한다 */
function hideEarly(incoming: readonly Element[]): void {
  if (incoming.length === 0 || !webPagesMayBeFront()) return;
  const areas = webPageAreas();
  if (areas.length === 0) return;
  const holes = webHoles();
  for (const el of new Set(incoming)) {
    if (!el.isConnected || present.has(el)) continue;
    if (!coversPage(probe(el, holes, areas).p, areas)) continue;
    const target = hideTarget(el);
    if (waiting.has(target)) continue;
    target.setAttribute(WAIT_ATTR, "");
    waiting.add(target);
    early.add(target);
  }
}

/**
 * 붙은 떠 있는 면은 끝까지 모은다(`added`) — 층째 감출지 볼 때 쓴다.
 * `incoming` 에는 새로 붙은 면 · 속성이 바뀐 아직 보이지 않던 면을 담는다(먼저 감추기 후보).
 */
function relevant(records: MutationRecord[], incoming: Element[]): boolean {
  const touches = (n: Node) => tracked.some((el) => n === el || n.contains(el));
  let hit = false;
  for (const r of records) {
    if (r.type === "attributes") {
      if (!(r.target instanceof Element)) continue;
      if (r.target.matches(FLOAT_SELECTOR)) {
        hit = true;
        if (!present.has(r.target)) incoming.push(r.target);
      } else if (!hit && touches(r.target)) hit = true;
      continue;
    }
    for (const n of r.addedNodes) {
      if (!(n instanceof Element)) continue;
      const self = n.matches(FLOAT_SELECTOR);
      const inner = n.querySelectorAll(FLOAT_SELECTOR);
      if (!self && inner.length === 0) continue;
      added.add(n);
      hit = true;
      if (self) incoming.push(n);
      for (const el of inner) incoming.push(el);
    }
    if (!hit) for (const n of r.removedNodes) if (touches(n)) hit = true;
  }
  return hit;
}

/** 페이지 자리를 눌렀다 — 지금 겹친 수동 면을 까닭에서 뺀다(메뉴 · 대화 상자는 제 바깥 누르기로 닫힌다) */
export function suppressWebFloats(): void {
  for (const el of over) {
    if (!el.isConnected || (isTransientRole(el.getAttribute("role")) && inFixedLayer(el))) continue;
    suppressed.set(el, keyOf(el));
  }
  schedule();
}

function onPointerDown(ev: PointerEvent): void {
  if (suppressed.size === 0 || !(ev.target instanceof Node)) return;
  for (const [el] of suppressed) {
    if (el.contains(ev.target)) {
      suppressed.delete(el);
      schedule();
    }
  }
}

function start(): void {
  if (observer !== null) return;
  observer = new MutationObserver((records) => {
    const incoming: Element[] = [];
    if (!relevant(records, incoming)) return;
    hideEarly(incoming);
    schedule();
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: WATCHED_ATTRS });
  window.addEventListener("resize", schedule);
  window.addEventListener("pointerdown", onPointerDown, true);
  schedule();
}

function stop(): void {
  if (observer === null) return;
  observer.disconnect();
  observer = null;
  window.removeEventListener("resize", schedule);
  window.removeEventListener("pointerdown", onPointerDown, true);
  if (raf !== 0) cancelAnimationFrame(raf);
  raf = 0;
  for (const el of over) el.removeAttribute(OVER_ATTR);
  for (const el of waiting) el.removeAttribute(WAIT_ATTR);
  over.clear();
  waiting.clear();
  early.clear();
  suppressed.clear();
  added.clear();
  counted = new Set();
  present = new Set();
  tracked = [];
  void setWebFloatBack(false);
}

/** `+page.svelte` 의 `$effect` 가 부른다 — 이 창에 페이지가 있는 동안만 본다 */
export function watchWebOcclusion(): () => void {
  if (isRemote || typeof MutationObserver === "undefined") return () => {};
  const update = () => {
    if (hasWebPages()) {
      start();
      schedule();
    } else stop();
  };
  const off = onWebLayout(update);
  update();
  return () => {
    off();
    stop();
  };
}
