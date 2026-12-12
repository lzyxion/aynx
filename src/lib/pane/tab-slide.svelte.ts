/**
 * 탭 전환 슬라이드 (docs/log/2026-09-29-tab-slide.md).
 *
 * 요청은 `tabs.pickTab` 이 `activeId` 를 바꾸기 직전에 적는다 — 같은 반응 플러시에서 보여야 떠나는 탭의 타일이
 * 한 프레임도 `display:none` 이 되지 않는다(그 터미널의 WebGL 이 떨어졌다 다시 붙는다).
 */

import { prefersReducedMotion } from "$lib/console/dashboard-motion";
import { slideDistanceOf, slideOffsetAt } from "./tab-slide-geometry";

export const TAB_SLIDE = {
  ms: 460,
  /** 도는 도중에 다시 바뀌면 이 길이로 지금 자리에서 새 목표로 간다 */
  rapidMs: 120,
  /**
   * cubic-bezier 로는 "중간 등속 + 끝에서만 감속" 이 안 나와 `linear()` 점열로 적는다 — 끝에서도 빠르기가 0 이 되지 않는다.
   * 점열은 비율이라 `ms` 를 바꾸면 같은 꼴로 늘고 준다.
   */
  easing:
    "linear(0, 0.019 2.2%, 0.076 4.4%, 0.65 20.7%, 0.727 23.5%, 0.806 28%, 0.874 35.3%, 0.926 46.2%, 0.962 60.7%, 0.985 78.9%, 1)",
} as const;

export interface TabSlide {
  seq: number;
  from: string;
  to: string;
  /** 1 = 오른쪽 탭으로(내용이 왼쪽으로 밀린다) · -1 = 왼쪽 탭으로 */
  dir: 1 | -1;
}

let current = $state<TabSlide | null>(null);
let counter = 0;

export function tabSlide(): TabSlide | null {
  return current;
}

/** `dir` 은 탭 바의 순서 비교다 — 감싸 도는 다음 탭(끝 → 처음)도 처음 탭은 왼쪽에 있으므로 오른쪽으로 민다 */
export function requestTabSlide(from: string | null, to: string, dir: 1 | -1): void {
  if (from === null || from === to || prefersReducedMotion()) {
    current = null;
    return;
  }
  current = { seq: ++counter, from, to, dir };
}

export function clearTabSlide(): void {
  current = null;
}

export function endTabSlide(seq: number): void {
  if (current?.seq === seq) current = null;
}

// ── 탭 전환 슬라이드의 움직임 ────────────────────────────────────────────
// 타일 상자는 탭마다 묶여 있지 않다(앱 전역 평면 목록 — 옮겨 담으면 재마운트다) — 그 탭의 상자 전부와 분할선 층에 같은 키프레임을 건다.
// 전환 길에서는 기하를 읽지 않는다 — 막 드러난 새 탭이라 읽는 그 자리에서 탭 전체의 배치 · 스타일 계산이 돈다(전환마다 ~24ms).

const BLEED = "[data-slide-bleed]";

interface Distance {
  host: HTMLElement;
  edge: HTMLElement | null;
  value: number;
}

function measureDistance(host: HTMLElement): Distance {
  const edge = host.closest<HTMLElement>(BLEED);
  const bleed = edge ? { host: host.getBoundingClientRect(), edge: edge.getBoundingClientRect() } : null;
  return { host, edge, value: slideDistanceOf(host.clientWidth, host.offsetLeft, bleed) };
}

export class TabSlideMotion {
  #host: () => HTMLDivElement | null;
  #distance: Distance | null = null;
  /** 탭마다 첫 층의 움직임과 두 끝 — 연타 때 "지금 자리" 를 계산 스타일 대신 진행률로 셈한다 */
  #tracks = new Map<string, { anim: Animation; from: number; to: number }>();

  slideAnims: Animation[] = [];
  slideSeq = -1;

  constructor(host: () => HTMLDivElement | null) {
    this.#host = host;
  }

  /**
   * 미는 거리를 캔버스 크기가 바뀔 때 미리 잰다 — 콜백 자리는 브라우저가 어차피 배치를 다시 맞추는 때라 읽어도 셈이 늘지 않는다.
   * 크기 없이 자리만 바뀌는 경우는 bleed 조상이 생기거나 걷힐 때뿐이고 그것은 `#slideDistance` 가 잡는다
   * (상태바가 왼쪽 ⇄ 오른쪽으로 옮겨도 폭이 같으면 셈이 좌우 대칭이라 값이 같다).
   */
  observe = (host: HTMLDivElement): (() => void) => {
    const ro = new ResizeObserver(() => {
      this.#distance = measureDistance(host);
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      if (this.#distance?.host === host) this.#distance = null;
    };
  };

  #slideDistance(host: HTMLDivElement | null): number {
    if (!host) return 0;
    const c = this.#distance;
    // `closest` 는 선택자 맞춤뿐이라 배치를 부르지 않는다 — 어긋날 때(설정을 바꾼 뒤 한 번 · 첫 관찰 전)만 그 자리에서 잰다
    if (c && c.host === host && c.edge === host.closest(BLEED)) return c.value;
    this.#distance = measureDistance(host);
    return this.#distance.value;
  }

  #offsetOf(tabId: string): number {
    const t = this.#tracks.get(tabId);
    return t ? slideOffsetAt(t.from, t.to, t.anim.effect?.getComputedTiming().progress) : 0;
  }

  tabLayers = (tabId: string): HTMLElement[] => {
    const host = this.#host();
    if (!host) return [];
    const sel = `:scope > [data-tab="${CSS.escape(tabId)}"]`;
    return [...host.querySelectorAll<HTMLElement>(sel)];
  };

  stopSlide = (): void => {
    for (const a of this.slideAnims) a.cancel();
    this.slideAnims = [];
    this.#tracks.clear();
    this.slideSeq = -1;
  };

  /** `gate` 가 오면 첫 자리에 세워 두었다가 풀릴 때 움직인다(브라우저 타일이 사진을 거는 동안 — `app/web-snaps.svelte.ts`) */
  startSlide = (s: TabSlide, gate?: Promise<void>): void => {
    const fromEls = this.tabLayers(s.from);
    const toEls = this.tabLayers(s.to);
    const inFlight = this.slideAnims.some((a) => a.playState === "running" || a.playState === "paused");
    // 끊기 전에 읽는다 — 그래야 진행률이 "지금 자리" 다
    const fromAt = inFlight ? this.#offsetOf(s.from) : 0;
    const distance = this.#slideDistance(this.#host());
    const toAt = inFlight && this.#tracks.has(s.to) ? this.#offsetOf(s.to) : s.dir * distance;
    for (const a of this.slideAnims) a.cancel();
    this.slideAnims = [];
    this.#tracks.clear();
    this.slideSeq = s.seq;
    if (distance <= 0) {
      endTabSlide(s.seq);
      return;
    }
    const opts: KeyframeAnimationOptions = {
      duration: inFlight ? TAB_SLIDE.rapidMs : TAB_SLIDE.ms,
      easing: TAB_SLIDE.easing,
      fill: "forwards",
    };
    const move = (tabId: string, els: HTMLElement[], a: number, b: number) => {
      for (const el of els) {
        const anim = el.animate([{ transform: `translateX(${a}px)` }, { transform: `translateX(${b}px)` }], opts);
        if (!this.#tracks.has(tabId)) this.#tracks.set(tabId, { anim, from: a, to: b });
        this.slideAnims.push(anim);
      }
    };
    move(s.from, fromEls, fromAt, -s.dir * distance);
    move(s.to, toEls, toAt, 0);
    const mine = this.slideAnims;
    if (gate) {
      for (const a of mine) a.pause();
      void gate.then(() => {
        if (this.slideAnims === mine) for (const a of mine) a.play();
      });
    }
    Promise.all(mine.map((a) => a.finished)).then(
      () => {
        if (this.slideAnims === mine) endTabSlide(s.seq);
      },
      () => {},
    );
  };
}
