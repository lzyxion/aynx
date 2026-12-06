// 페이지 자리 보내기(펌프)와 "페이지가 확실히 칠한 자리" — 화면 · 명령은 모르고 받은 손잡이(`PumpIo`)로만 움직인다.
//
// 구멍 규칙(어기면 바탕 화면이 비친다 — 놀이터 web-tile-c 에서 잰 새는 자리들):
// - 옮긴 뒤 `delay` ms 동안 페이지는 옛 자리 · 옛 크기의 어느 조합으로도 칠해져 있을 수 있다 → 구멍 = 그동안의 자리 전부의 교집합.
// - 옮기기 전에 구멍을 먼저 그 교집합(새 자리 포함)으로 줄이고 `preFrames` 프레임 기다린다(rAF 는 "화면에 나감" 신호가 아니라 여유다).
// - 한 번에 하나씩 보낸다 — 앞 것이 끝나야 다음 자리를 보낸다.

import { rectKey, type Rect } from "./hole";

export interface Timed extends Rect {
  t: number;
}

/** 바탕색 채우기 방식의 기다림(ms) — 놀이터 "64ms" */
export const GROW_DELAY_MS = 64;
export const PRE_FRAMES = 3;

export interface PaintedResult {
  rect: Rect | null;
  /** 0 번은 잘린 시점에 서 있던 자리 — 그 이동은 끝났다 */
  hist: Timed[];
  /** 이만큼 뒤에 다시 재면 구멍이 넓어진다(없으면 `null`) */
  wakeIn: number | null;
}

/**
 * 페이지가 확실히 칠한 자리 — `delay` 안의 자리들의 [max x, min x + min w](y · h 도 같다). `next` 는 곧 할 이동이다.
 */
export function paintedArea(hist: readonly Timed[], now: number, delay: number, next?: Rect | null): PaintedResult {
  if (hist.length === 0) return { rect: null, hist: [], wakeIn: null };
  const cut = now - delay;
  let i = hist.length - 1;
  while (i > 0 && (hist[i]?.t ?? 0) > cut) i--;
  const kept = i > 0 ? hist.slice(i) : [...hist];
  const second = kept[1];
  const wakeIn = second ? Math.max(0, second.t + delay - now) + 1 : null;
  const all: Rect[] = next ? [...kept, next] : kept;
  const min = (f: (r: Rect) => number) => Math.min(...all.map(f));
  const max = (f: (r: Rect) => number) => Math.max(...all.map(f));
  const x = max((r) => r.x);
  const y = max((r) => r.y);
  const r = min((r) => r.x) + min((r) => r.w);
  const b = min((r) => r.y) + min((r) => r.h);
  return { rect: r > x && b > y ? { x, y, w: r - x, h: b - y } : null, hist: kept, wakeIn };
}

export interface PumpIo {
  now(): number;
  frame(): Promise<void>;
  /** 실패하면 던진다 — 다음 요청이 다시 보낸다 */
  send(rect: Rect, zoom: number): Promise<void>;
  /** 구멍을 다시 그릴 때 */
  changed(): void;
  /** `ms` 뒤에 `changed` 를 한 번 */
  wake(ms: number): void;
}

export class BoundsPump {
  private hist: Timed[] = [];
  private basis: Rect | null = null;
  private target: { rect: Rect; zoom: number; key: string } | null = null;
  private sentKey = "";
  private zoom = 0;
  private moving = false;

  constructor(
    private readonly io: PumpIo,
    private readonly delay = GROW_DELAY_MS,
    private readonly preFrames = PRE_FRAMES,
  ) {}

  /** 페이지가 이 자리에 섰다(열기 · 다시 보이기) — 기록을 새로 시작한다 */
  placed(rect: Rect, zoom: number): void {
    this.hist = [{ ...rect, t: this.io.now() }];
    this.zoom = zoom;
    this.sentKey = rectKey(rect, zoom);
    this.basis = null;
  }

  /** 페이지가 없다(닫힘 · 숨김) — 다음 자리는 무조건 보낸다 */
  reset(): void {
    this.hist = [];
    this.basis = null;
    this.sentKey = "";
  }

  /** 같은 자리여도 한 번 더 보낸다(DPI 가 바뀌면 같은 논리 자리도 물리 자리가 달라진다) */
  force(): void {
    this.sentKey = "";
  }

  get busy(): boolean {
    return this.moving;
  }

  /** 확실히 칠한 자리(CSS px) — 이동 중이면 그 이동 앞뒤 모두에서 칠한 자리 */
  covered(): Rect | null {
    if (this.basis) return this.basis;
    const p = paintedArea(this.hist, this.io.now(), this.delay);
    this.hist = p.hist;
    if (p.wakeIn !== null) this.io.wake(p.wakeIn);
    return p.rect;
  }

  async request(rect: Rect, zoom: number): Promise<void> {
    this.target = { rect, zoom, key: rectKey(rect, zoom) };
    if (this.moving) return;
    this.moving = true;
    try {
      for (;;) {
        const t = this.target;
        if (t === null || t.key === this.sentKey) break;
        this.sentKey = t.key;
        // 배율이 바뀌면 옛 CSS 자리는 지금 화면의 자리가 아니다
        if (t.zoom !== this.zoom) this.hist = [];
        const p = paintedArea(this.hist, this.io.now(), this.delay, t.rect);
        this.hist = p.hist;
        this.basis = p.rect ?? { x: t.rect.x, y: t.rect.y, w: 0, h: 0 };
        this.io.changed();
        for (let i = 0; i < this.preFrames; i++) await this.io.frame();
        await this.io.send(t.rect, t.zoom);
        this.zoom = t.zoom;
        this.hist.push({ ...t.rect, t: this.io.now() });
        this.basis = null;
        this.io.changed();
      }
    } catch {
      this.basis = null;
      this.sentKey = "";
      this.io.changed();
    } finally {
      this.moving = false;
    }
  }
}
