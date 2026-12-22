/**
 * 같은 타일이 이어지는 갈아 끼우기(채팅 ⇄ 조정자 — `app/tabs` 의 `replaceTile` 에 `sameTile`) — 틀은 두고 본문만 넘긴다.
 * - 새 잎은 pane id 가 새것이라 그대로 두면 `PaneHost` 의 keyed each 가 상자를 새로 세운다. 그래서 상자 열쇠를 물려준다 — 상자 · 머리줄이
 *   같은 DOM 으로 남고, 곧이어 옆 칸이 열려도 폭이 지금 자리에서 줄어든다.
 * - 새 본문의 기록이 그려질 때까지는 옛 본문의 정지 사본이 덮는다(`SwapCovers` · 뜨는 것은 `tile-ghost` 의 `coverBody`).
 *   준비 신호는 새 본문이 `tileSwapReady` 로 보내고, 오지 않아도 `SWAP_LIMIT_MS` 뒤에는 걷는다.
 * 원격 창은 요청만 보내 여기를 거치지 않는다 — 거울로 온 새 id 는 새 상자로 선다.
 */

export const SWAP_FADE_MS = 180;
export const SWAP_LIMIT_MS = 1500;
/** 준비 신호 뒤 새 본문이 맨 아래로 앉아 한 번 그려질 틈. 프레임이 아니라 시계다 — 가려진 창에서는 프레임이 돌지 않는다 */
export const SWAP_SETTLE_MS = 34;

// ── 상자 열쇠 ──

const boxKeys = new Map<string, string>();

/** 물려받지 않았으면 pane id 그대로 — id 는 되쓰지 않아(`session/factory`) 물려준 열쇠와 겹치는 새 타일은 없다 */
export function boxKeyOf(paneId: string): string {
  return boxKeys.get(paneId) ?? paneId;
}

/**
 * 물려받은 열쇠의 순번으로 다시 세운다 — 새 id 의 순번대로면 keyed each 가 산 상자를 뒤로 옮기고, 옮긴 상자는 스크롤 · 트랜지션을 잃는다.
 */
export function inBoxOrder<T extends { pane: { id: string } }>(boxes: T[], order: (key: string) => number): T[] {
  if (!boxes.some((b) => boxKeys.has(b.pane.id))) return boxes;
  return [...boxes].sort((a, b) => order(boxKeyOf(a.pane.id)) - order(boxKeyOf(b.pane.id)));
}

// ── 알림 ──

type SwapListener = (from: string, to: string) => void;
const swapping = new Set<SwapListener>();
const readying = new Set<(paneId: string) => void>();

/** 트리를 바꾸기 직전에 부른다 — 듣는 쪽은 DOM 이 아직 옛 본문인 이 순간에 사본을 뜬다 */
export function noteTileSwap(from: string, to: string): void {
  boxKeys.set(to, boxKeyOf(from));
  boxKeys.delete(from);
  for (const fn of swapping) fn(from, to);
}

export function onTileSwap(fn: SwapListener): () => void {
  swapping.add(fn);
  return () => swapping.delete(fn);
}

/** 새 본문의 기록이 섰다 — 덮은 것이 없으면 아무 일도 없다 */
export function tileSwapReady(paneId: string): void {
  for (const fn of readying) fn(paneId);
}

export function onTileSwapReady(fn: (paneId: string) => void): () => void {
  readying.add(fn);
  return () => readying.delete(fn);
}

// ── 사본의 수명 ──

export interface SwapCover {
  /** 사본은 사라지고 새 본문이 떠오른다 — 치우는 것은 `remove` */
  reveal(ms: number): void;
  /** 어느 단계에서 불러도 새 본문이 온전히 보이게 되돌린다 */
  remove(): void;
}

interface Held {
  cover: SwapCover;
  phase: "held" | "settling" | "fading";
  stop: () => void;
}

/** 걷는 것은 애니메이션의 끝 이벤트가 아니라 시계다 — 이벤트가 오지 않아도 사본이 남지 않게 */
export class SwapCovers {
  readonly #at = new Map<string, Held>();
  readonly #fadeMs: () => number;

  /** `fadeMs` 가 0 이면(모션 줄임) 겹침 없이 바로 바꾼다 */
  constructor(fadeMs: () => number) {
    this.#fadeMs = fadeMs;
  }

  has(paneId: string): boolean {
    return this.#at.has(paneId);
  }

  hold(paneId: string, cover: SwapCover): void {
    this.drop(paneId);
    const held: Held = { cover, phase: "held", stop: () => {} };
    this.#at.set(paneId, held);
    this.#after(held, SWAP_LIMIT_MS, () => this.#fade(paneId, held));
  }

  ready(paneId: string): void {
    const held = this.#at.get(paneId);
    if (held?.phase !== "held") return;
    held.phase = "settling";
    this.#after(held, SWAP_SETTLE_MS, () => this.#fade(paneId, held));
  }

  drop(paneId: string): void {
    const held = this.#at.get(paneId);
    if (!held) return;
    this.#at.delete(paneId);
    held.stop();
    held.cover.remove();
  }

  /** 지금 보이는 타일만 남긴다 — 닫힌 타일 · 떠난 탭 · 최대화에 가려진 타일의 사본은 곧바로 걷는다 */
  keep(visible: ReadonlySet<string>): void {
    for (const id of [...this.#at.keys()]) if (!visible.has(id)) this.drop(id);
  }

  clear(): void {
    for (const id of [...this.#at.keys()]) this.drop(id);
  }

  #fade(paneId: string, held: Held): void {
    const ms = this.#fadeMs();
    if (ms <= 0) {
      this.drop(paneId);
      return;
    }
    held.phase = "fading";
    held.cover.reveal(ms);
    this.#after(held, ms, () => this.drop(paneId));
  }

  /** 앞 시계는 버린다 — 한 사본에 시계 하나 */
  #after(held: Held, ms: number, fn: () => void): void {
    held.stop();
    const id = setTimeout(fn, ms);
    held.stop = () => clearTimeout(id);
  }
}
