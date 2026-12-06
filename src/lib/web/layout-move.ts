// 타일 배치 애니메이션을 브라우저 타일 사진이 걸릴 때까지 첫 자리에 멈춰 두는 규칙 — 무엇을 멈추고 무엇을 다시 트는가. 거는 곳은 `app/web-snaps.svelte.ts`.
// 경고: 놓을 때 아직 멈춰 있는 것만 다시 튼다 — 그사이 취소된(`idle`) 트랜지션에 `play()` 를 부르면 처음부터 다시 돈다.

/** `PaneHost` 의 `.host.anim` 트랜지션이 움직이는 속성 */
const MOVE_PROPS = new Set(["left", "top", "width", "height"]);

export interface AnimFacts {
  /** `transition` = CSS 트랜지션 · `css-animation` = `@keyframes` · `script` = `element.animate`(Svelte `in:` 도 이것) */
  kind: "transition" | "css-animation" | "script";
  /** 트랜지션의 속성 */
  property: string | null;
  /** 대상이 캔버스의 직계 자식(타일 상자)이다 */
  box: boolean;
  /** 대상이 분할선이다 */
  divider: boolean;
}

/** 타일 상자의 자리 · 크기 트랜지션 — 이것이 있는 브라우저 타일만 사진으로 움직인다 */
export function movesBox(a: AnimFacts): boolean {
  return a.kind === "transition" && a.property !== null && MOVE_PROPS.has(a.property);
}

/** 배치와 함께 멈출 것 — 상자 · 분할선의 자리 · 크기 트랜지션과 새 타일의 등장(스크립트 애니메이션). 닫히는 타일의 유령은 멈추지 않는다 */
export function heldInMove(a: AnimFacts): boolean {
  if (movesBox(a)) return a.box || a.divider;
  return a.kind === "script" && a.box;
}

export interface Pausable {
  readonly playState: string;
  pause(): void;
  play(): void;
}

/**
 * 배치 플래그(`layout-anim.svelte.ts`)를 끄는 시계 — 멈춘 동안은 세지 않고 풀린 뒤부터 센다.
 * 경고: 늦게 풀린 앞 차례는 지금 차례의 시계를 건드리지 않는다 — 다시 걸면 플래그가 먼저 꺼져 지금 트랜지션이 순간이동한다.
 */
export class LayoutClock {
  #turn = 0;
  #stop: (() => void) | null = null;
  readonly #timer: (fn: () => void, ms: number) => () => void;
  readonly #off: () => void;

  constructor(timer: (fn: () => void, ms: number) => () => void, off: () => void) {
    this.#timer = timer;
    this.#off = off;
  }

  #arm(ms: number): void {
    this.#stop?.();
    this.#stop = this.#timer(() => {
      this.#stop = null;
      this.#off();
    }, ms);
  }

  /** 새 차례 — 지금부터 `ms` 뒤에 끈다 */
  begin(ms: number): number {
    this.#arm(ms);
    return ++this.#turn;
  }

  /** 이 차례를 `held` 가 풀릴 때까지 멈춘다 — 풀린 뒤부터 `ms` 를 센다 */
  hold(turn: number, ms: number, held: Promise<unknown>): void {
    if (turn !== this.#turn) return;
    this.#stop?.();
    this.#stop = null;
    const rearm = () => {
      if (turn === this.#turn) this.#arm(ms);
    };
    void held.then(rearm, rearm);
  }

  /** 꺼진 것으로 친다 — 도는 멈춤이 풀려도 다시 걸지 않는다 */
  cancel(): void {
    this.#turn++;
    this.#stop?.();
    this.#stop = null;
  }
}

/** 한 차례에 멈춘 애니메이션 */
export class MovePause<T extends Pausable = Pausable> {
  #held: T[] = [];

  get size(): number {
    return this.#held.length;
  }

  hold(anims: Iterable<T>): void {
    for (const a of anims) {
      if (a.playState !== "running") continue;
      a.pause();
      this.#held.push(a);
    }
  }

  /** 다시 튼 것을 돌려준다 — 그 끝(`finished`)에 타일이 새 자리에 다시 선다 */
  release(): T[] {
    const held = this.#held;
    this.#held = [];
    const played: T[] = [];
    for (const a of held) {
      if (a.playState !== "paused") continue;
      a.play();
      played.push(a);
    }
    return played;
  }
}
