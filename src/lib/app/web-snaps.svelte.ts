// 페이지 자리가 움직이는 동안(탭 슬라이드 · 타일 배치 애니메이션) 브라우저 타일 페이지 대신 그리는 사진 — 찍기(`web_tile_snap`) · 탭을 누른
// 순간의 미리 찍기 · 표 · 슬라이드 문 · 배치 애니메이션의 멈춤. 규칙은 `web/snaps.ts` · `web/layout-move.ts`, 거는 곳은 `WebView.svelte`
// (미리 찍기의 시작점은 `Tabs.svelte`, 멈춤의 시작점은 `layout-anim.svelte.ts` 의 `withLayoutAnim`).
// 사진은 이 창의 메모리(Blob URL)에만 있고 디스크 · AI · MCP · 원격 창으로 가지 않는다. 가림막이 오르면 모두 버린다(`dropWebSnaps`).

import { tick, untrack } from "svelte";
import { invoke, isRemote } from "$lib/ipc";
import { prefersReducedMotion } from "$lib/console/dashboard-motion";
import { veilVisible } from "$lib/app/veil.svelte.js";
import { onWebPageGone, webPagesFront, webThemeKey, type WebPage } from "$lib/app/web-tiles.svelte.js";
import { setWebLayoutPaused } from "$lib/app/web-holds.svelte.js";
import { layoutAnimating, setLayoutAnimHold } from "$lib/layout-anim.svelte.js";
import { tabSlide } from "$lib/pane/tab-slide.svelte.js";
import { heldInMove, movesBox, MovePause, type AnimFacts } from "$lib/web/layout-move";
import { SlideGates, SnapCache, SnapPrefetches, snapFits, snapKey, snapSize, type GateTimer, type SnapSize } from "$lib/web/snaps";

const timer: GateTimer = (fn, ms) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};
const cache = new SnapCache((url) => URL.revokeObjectURL(url));
const prefetches = new SnapPrefetches<string | null>();
const gates = new SlideGates(timer);
const prefetchers = new Set<() => void>();

/** 가림막이 오를 때마다 오른다 — 도는 찍기는 버리고, 걸린 사진은 타일이 걷는다 */
let epoch = $state(0);
let watching = false;

export function webSnapEpoch(): number {
  return epoch;
}

export function dropWebSnaps(): void {
  epoch++;
  prefetches.clear();
  cache.clear();
}

/** 슬롯(CSS px)의 사진 크기(물리 px) */
export function webSnapSize(rect: SnapSize): SnapSize {
  return snapSize(rect, devicePixelRatio);
}

function keyOf(page: WebPage, size: SnapSize): string {
  return snapKey(page.snapGen, size, webThemeKey());
}

export function cachedWebSnap(page: WebPage, size: SnapSize): string | null {
  return isRemote ? null : cache.get(page.id, keyOf(page, size));
}

/** 보이는 페이지를 찍어 표에 넣고 URL 을 돌려준다 — 실패 · 크기가 안 맞음 · 그사이 가림막 · 닫힘이면 `null`(타일은 바탕색으로) */
async function shoot(page: WebPage, size: SnapSize, key: string): Promise<string | null> {
  if (!watching) {
    watching = true;
    onWebPageGone((id) => {
      prefetches.forget(id);
      cache.forget(id);
    });
  }
  const at = epoch;
  let url: string | null = null;
  try {
    const bytes = await invoke<ArrayBuffer>("web_tile_snap", { id: page.id });
    if (epoch !== at || !page.opened) return null;
    url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
    const img = new Image();
    img.src = url;
    await img.decode();
    if (epoch !== at || !page.opened || !snapFits(size, img.naturalWidth, img.naturalHeight)) throw new Error("stale");
    cache.put(page.id, key, url);
    return url;
  } catch {
    if (url !== null) URL.revokeObjectURL(url);
    return null;
  }
}

/** 떠나는 페이지의 사진 — 같은 키로 방금 미리 찍었으면 그 찍기를 쓰고, 아니면 지금 찍는다 */
export function captureWebSnap(page: WebPage, size: SnapSize): Promise<string | null> {
  if (isRemote) return Promise.resolve(null);
  const key = keyOf(page, size);
  return prefetches.take(page.id, key, performance.now()) ?? shoot(page, size, key);
}

/** 타일 하나가 제 페이지를 미리 찍는다 — 지금 그 자리에 보일 때만 부른다 */
export function prefetchWebSnap(page: WebPage, size: SnapSize): void {
  if (isRemote) return;
  const key = keyOf(page, size);
  prefetches.start(page.id, key, performance.now(), () => shoot(page, size, key));
}

/** 탭을 누른 순간 듣는다 — 크기를 아는 타일이 걸고, 돌려준 함수로 뗀다 */
export function onWebSnapPrefetch(fn: () => void): () => void {
  prefetchers.add(fn);
  return () => prefetchers.delete(fn);
}

/** 마우스로 다른 탭을 누른 순간 — 떠날 페이지를 클릭 전에 찍어 둔다. 키보드 전환은 이 길이 없다 */
export function prefetchWebSnaps(): void {
  if (isRemote || prefetchers.size === 0 || veilVisible() || prefersReducedMotion() || !webPagesFront()) return;
  for (const fn of prefetchers) fn();
}

/** 누른 것이 끌기가 됐다 — 미리 찍기를 잊는다(찍은 사진은 표에 남는다) */
export function forgetWebSnapPrefetch(): void {
  prefetches.clear();
}

/** 이 슬라이드(순번)에 타일 하나의 일을 건다 — `late` 가 풀리면 그만두고 바탕색으로 */
export function joinWebSlide(seq: number, work: (late: Promise<void>) => Promise<unknown>): void {
  if (!isRemote) gates.join(seq, work);
}

/** 슬라이드가 기다릴 문 — 원격 창은 페이지가 없다 */
export function webSlideGate(seq: number): Promise<void> | undefined {
  return isRemote ? undefined : gates.gate(seq);
}

// ── 타일 배치 애니메이션 ──

export interface WebMover {
  /** 이번 배치에 사진으로 움직일 수 있는 타일 상자 — 지금 그 자리에 보이는 페이지만 */
  box(): HTMLElement | null;
  /** 사진을 걸고 구멍을 닫는다(`shoot` 이 거짓이면 찍지 않고 바탕색) · `late` 가 풀리면 그만둔다 */
  move(shoot: boolean, late: Promise<void>): Promise<unknown>;
  /** 트랜지션이 끝났다 — 플래그가 꺼지기 전이라도 새 자리에 다시 선다(페이지는 아직 뒤라 구멍으로 보인다) */
  settle(): void;
}

interface Joined {
  mover: WebMover;
  box: HTMLElement;
  host: Element;
}

const movers = new Set<WebMover>();
const moveGates = new SlideGates(timer);
const paused = new MovePause<Animation>();
let moveSeq = 0;
let holding = false;

export function onWebLayoutMove(m: WebMover): () => void {
  if (!holding && !isRemote) {
    holding = true;
    setLayoutAnimHold({ hold: () => untrack(holdLayoutMove), cancel: releaseWebLayoutMove });
  }
  movers.add(m);
  return () => movers.delete(m);
}

/** 멈춘 배치를 곧바로 튼다 — 분할선을 잡음 · 탭 슬라이드. 도는 차례의 타일은 한도가 찬 것으로(바탕색) */
export function releaseWebLayoutMove(): void {
  releaseTurn();
  void setWebLayoutPaused(false);
}

function releaseTurn(): void {
  void moveGates.gate(++moveSeq);
  paused.release();
}

/**
 * 상자의 배치 애니메이션(위치 · 크기 트랜지션 · 등장 `in:`)이 다 끝나거나 `until`(`performance.now` 기준)이 지나면 풀린다 — 도는 것이
 * 없거나 이미 지났으면 `null`. 새 타일의 첫 열기가 기다린다.
 */
export function webBoxSettled(box: Element | null, until: number): Promise<void> | null {
  const host = box?.parentElement;
  const left = until - performance.now();
  if (!box || !host || left <= 0) return null;
  const anims = box
    .getAnimations()
    .filter((a) => (a.playState === "running" || a.playState === "paused") && heldInMove(facts(a, host)));
  if (anims.length === 0) return null;
  return Promise.race([
    Promise.allSettled(anims.map((a) => a.finished)).then(() => {}),
    new Promise<void>((r) => setTimeout(r, left)),
  ]);
}

/** `withLayoutAnim` 의 `mutate` 바로 뒤 — 앞 여부는 앞뒤 효과가 돌기 전인 지금 본다 */
function holdLayoutMove(): Promise<void> | undefined {
  if (isRemote || movers.size === 0 || prefersReducedMotion() || tabSlide() !== null) return undefined;
  const shoot = !veilVisible() && webPagesFront();
  // 앞 차례를 놓기 전에 멈춤을 건다 — 사이에 플래그만 보고 페이지를 뒤로 보내지 않게
  void setWebLayoutPaused(true);
  releaseTurn();
  return startMove(++moveSeq, shoot);
}

function facts(a: Animation, host: Element): AnimFacts {
  const target = a.effect instanceof KeyframeEffect ? a.effect.target : null;
  const transition = a instanceof CSSTransition;
  return {
    kind: transition ? "transition" : a instanceof CSSAnimation ? "css-animation" : "script",
    property: transition ? a.transitionProperty : null,
    box: target?.parentElement === host,
    divider: target?.classList.contains("divider") === true,
  };
}

function boxMoves(box: HTMLElement, host: Element): Animation[] {
  return box.getAnimations().filter((a) => movesBox(facts(a, host)));
}

/**
 * DOM 이 새 배치로 바뀐 뒤 첫 페인트 전 — 트랜지션을 만들어(`getAnimations`) 첫 자리에 멈추고, 타일이 사진을 걸면(문) 페이지를 뒤로
 * 보낸 뒤 튼다. 멈춘 동안 페이지는 앞이라 사진(앱 층)을 덮고, 뒤로 가면 사진이 보인다.
 * 돌려준 약속은 튼 때 풀린다(플래그 시계가 기다린다). 트랜지션의 끝은 따로 기다린다(`settleWhenStill`).
 */
async function startMove(seq: number, shoot: boolean): Promise<void> {
  try {
    await moveTurn(seq, shoot);
  } finally {
    if (seq === moveSeq) void setWebLayoutPaused(false);
  }
}

async function moveTurn(seq: number, shoot: boolean): Promise<void> {
  await tick();
  if (seq !== moveSeq) return;
  const joined: Joined[] = [];
  const hosts = new Set<Element>();
  for (const mover of movers) {
    const box = mover.box();
    const host = box?.parentElement;
    if (!box || !host || boxMoves(box, host).length === 0) continue;
    joined.push({ mover, box, host });
    hosts.add(host);
  }
  if (joined.length === 0) return;
  for (const host of hosts) paused.hold(host.getAnimations({ subtree: true }).filter((a) => heldInMove(facts(a, host))));
  const works: Promise<unknown>[] = [];
  for (const j of joined) {
    moveGates.join(seq, (late) => {
      const work = j.mover.move(shoot, late);
      works.push(work);
      return work;
    });
  }
  await moveGates.gate(seq);
  if (seq !== moveSeq) return;
  // 경고: 뒤로 간 것(`webZSettled`)을 기다린 뒤에 튼다 — 먼저 틀면 앞에 남은 페이지가 움직이는 상자를 덮는다. 한도가 찬 차례도 같다
  await setWebLayoutPaused(false);
  if (seq !== moveSeq) return;
  void settleWhenStill(seq, joined, paused.release(), works);
}

/**
 * 튼 트랜지션이 다 끝나면(취소는 거부로 온다) 그 차례 타일이 다시 선다 — 차례가 바뀌었거나 플래그가 꺼졌으면 플래그 길에 맡긴다.
 * 타일의 일(`move`)도 기다린다 — 한도로 먼저 튼 차례에서 사진 걸기가 다시 서기보다 늦으면 페이지를 도로 숨긴다.
 */
async function settleWhenStill(seq: number, joined: Joined[], played: Animation[], works: Promise<unknown>[]): Promise<void> {
  const ends = new Set(played);
  for (const j of joined) for (const a of boxMoves(j.box, j.host)) ends.add(a);
  await Promise.allSettled([...[...ends].map((a) => a.finished), ...works]);
  if (seq !== moveSeq || !layoutAnimating()) return;
  for (const j of joined) j.mover.settle();
}
