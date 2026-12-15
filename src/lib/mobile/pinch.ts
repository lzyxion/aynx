// 두 손가락으로 글자 크기를 바꾸는 몸짓(터미널 · 문서). 이미지의 확대 · 축소는 자리까지 따라가야 해서 `image/view-math` 가 따로 쥔다.

/** 두 손가락으로 훑기만 할 때 크기가 바뀌지 않게 — 거리가 이만큼(px) 달라진 뒤부터 잰다 */
export const PINCH_SLOP = 14;

interface Spot {
  clientX: number;
  clientY: number;
}

export class PinchRatio {
  #from: number;
  #moving = false;

  constructor(a: Spot, b: Spot) {
    this.#from = PinchRatio.#gap(a, b);
  }

  static #gap(a: Spot, b: Spot): number {
    return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  }

  /** 처음 거리에 대한 배율 — 문턱 전이면 `null`. 문턱을 넘은 자리에서 다시 재므로 튀지 않는다 */
  at(a: Spot, b: Spot): number | null {
    const gap = PinchRatio.#gap(a, b);
    if (!this.#moving) {
      if (Math.abs(gap - this.#from) < PINCH_SLOP) return null;
      this.#moving = true;
      this.#from = gap;
    }
    return gap / this.#from;
  }
}

/** `start` 는 두 손가락이 닿을 때 한 번 — 배율을 받을 함수, 또는 이 자리에서 하지 않으면 `null` */
export function attachPinch(el: HTMLElement, start: (target: EventTarget | null) => ((ratio: number) => void) | null): () => void {
  let ratio: PinchRatio | null = null;
  let apply: ((ratio: number) => void) | null = null;
  const stop = () => {
    ratio = null;
    apply = null;
  };
  const onStart = (ev: TouchEvent) => {
    stop();
    const [a, b] = ev.touches;
    if (ev.touches.length !== 2 || !el.contains(a.target as Node) || !el.contains(b.target as Node)) return;
    apply = start(ev.target);
    if (apply) ratio = new PinchRatio(a, b);
  };
  const onMove = (ev: TouchEvent) => {
    if (!ratio || !apply || ev.touches.length !== 2) return;
    // 막지 않으면 브라우저가 화면 전체를 확대한다
    if (ev.cancelable) ev.preventDefault();
    const r = ratio.at(ev.touches[0], ev.touches[1]);
    if (r !== null) apply(r);
  };
  el.addEventListener("touchstart", onStart, { passive: true });
  el.addEventListener("touchmove", onMove, { passive: false });
  el.addEventListener("touchend", stop, { passive: true });
  el.addEventListener("touchcancel", stop, { passive: true });
  return () => {
    stop();
    el.removeEventListener("touchstart", onStart);
    el.removeEventListener("touchmove", onMove);
    el.removeEventListener("touchend", stop);
    el.removeEventListener("touchcancel", stop);
  };
}
