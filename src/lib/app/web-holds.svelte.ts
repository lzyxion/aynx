// 브라우저 타일 페이지를 뒤로 붙잡는 손잡이 — 끌기 · 움직임(`holdWebPages`)과 떠 있는 면(`setWebFloatBack`).
// 잎 모듈이다(분할선 · 워크스페이스 · 떼기가 부른다). 모아서 앞뒤를 정하는 것은 `app/web-layer.svelte.ts`.

import { webZSettled } from "$lib/app/web-tiles.svelte.js";
import { tabSlide } from "$lib/pane/tab-slide.svelte.js";
import { layoutAnimating } from "$lib/layout-anim.svelte.js";

const holds = new Map<number, string>();
let holdSeq = 0;
let holdCount = $state(0);
let floatBack = $state(false);
let layoutPaused = $state(false);
let listener: (() => void) | null = null;

/** `web-layer` 하나만 듣는다 — 효과를 거치면 한 틱 늦어 그 사이 프레임에 페이지가 앱을 덮는다 */
export function onWebHoldsChanged(fn: () => void): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}

/** 페이지를 뒤로 붙잡는다 — 돌려받은 함수로 놓는다(두 번 불러도 된다). `why` 는 디버거에서 읽는 이름 */
export function holdWebPages(why: string): () => void {
  const id = ++holdSeq;
  holds.set(id, why);
  holdCount = holds.size;
  listener?.();
  return () => {
    if (!holds.delete(id)) return;
    holdCount = holds.size;
    listener?.();
  };
}

/** 약속이 끝날 때까지 붙잡는다 */
export function holdWebPagesFor(why: string, done: Promise<unknown>): void {
  const release = holdWebPages(why);
  void done.then(release, release);
}

/** 페이지 자리가 움직이는 중 — 이 동안 `WebView` 는 프레임마다 자리를 따라간다 */
export function webMotion(): boolean {
  return holdCount > 0 || tabSlide() !== null || (layoutAnimating() && !layoutPaused);
}

/**
 * 배치 애니메이션이 첫 자리에 멈춰 사진을 기다리는 동안 — 아무것도 움직이지 않아 배치 플래그로는 뒤로 보내지 않는다. 끄면 곧바로 앞뒤를
 * 다시 걸고, 돌려준 약속은 그 앞뒤가 끝나면 풀린다.
 * 경고: 찍는 동안 페이지를 뒤로 보내면 UI 스레드 · 화면 합성이 바빠져 찍기가 문(120ms)을 넘겼다(12-06 실측).
 */
export function setWebLayoutPaused(on: boolean): Promise<void> {
  if (layoutPaused !== on) {
    layoutPaused = on;
    listener?.();
  }
  return webZSettled();
}

export function webFloatBack(): boolean {
  return floatBack;
}

/** 떠 있는 면이 페이지를 뒤로 보낸다 · 돌려준 약속은 그 앞뒤가 끝나면 풀린다 */
export function setWebFloatBack(on: boolean): Promise<void> {
  if (floatBack !== on) {
    floatBack = on;
    listener?.();
  }
  return webZSettled();
}
