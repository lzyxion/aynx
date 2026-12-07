// 탭 슬라이드의 페이지 사진 — 표(`SnapCache`) · 미리 찍기(`SnapPrefetches`) · 슬라이드 문(`SlideGates`)의 순수 규칙. 찍기 · 그리기는 `app/web-snaps.svelte.ts` · `WebView.svelte`.
// 경고: 문은 늦어도 `SNAP_GATE_MS` 뒤에 열린다(`late`) — 그때까지 사진을 못 건 타일은 바탕색으로 간다. 키 입력 지연이 이 값만큼 는다.

/** 페이지마다 마지막 사진 하나 · 이만큼만 남긴다(밀려난 것은 URL 을 놓는다) */
export const SNAP_KEEP = 8;
/** 슬라이드가 사진을 기다리는 한도 */
export const SNAP_GATE_MS = 120;
/** 탭을 누른 순간 미리 찍은 사진을 쓰는 한도 — 경고: 그만큼 묵은 사진이 슬라이드 동안 보일 수 있다 */
export const PREFETCH_TTL_MS = 1000;
/** 찍은 그림과 슬롯의 물리 px 차이 — 가장자리 반올림만 봐준다 */
const SIZE_SLACK = 2;

export interface SnapSize {
  w: number;
  h: number;
}

/** 슬롯(CSS px)의 물리 px 크기 */
export function snapSize(rect: SnapSize, dpr: number): SnapSize {
  return { w: Math.round(rect.w * dpr), h: Math.round(rect.h * dpr) };
}

/**
 * 같은 키 = 같은 문서(이동 세대) · 같은 크기 · 같은 페이지 바탕색 — 하나라도 다르면 사진을 쓰지 않는다.
 * 앱 테마 · 페이지에 보낸 색 구성은 넣지 않는다 — 넣으면 테마를 바꿔도 모습이 그대로인 페이지까지 사진을 잃어 빈 바탕색만 미끄러져
 * 들어온다. 테마를 따라 모습이 바뀐 페이지는 바탕색(`bg` — 테마를 바꾼 뒤 다시 읽은 값)이 달라져 걸러진다: 앞 테마의 사진이 보였다가
 * 색이 뒤집히지 않게.
 */
export function snapKey(gen: number, size: SnapSize, bg: string | null): string {
  return `${gen} ${size.w}x${size.h} ${bg ?? "-"}`;
}

export function snapFits(want: SnapSize, natW: number, natH: number): boolean {
  return Math.abs(natW - want.w) <= SIZE_SLACK && Math.abs(natH - want.h) <= SIZE_SLACK;
}

/** 페이지 id → 마지막 사진(키 · URL). 오래 안 쓴 것부터 밀어낸다 */
export class SnapCache {
  #map = new Map<string, { key: string; url: string }>();
  #revoke: (url: string) => void;
  #keep: number;

  constructor(revoke: (url: string) => void, keep = SNAP_KEEP) {
    this.#revoke = revoke;
    this.#keep = keep;
  }

  get size(): number {
    return this.#map.size;
  }

  get(page: string, key: string): string | null {
    const e = this.#map.get(page);
    if (!e || e.key !== key) return null;
    this.#map.delete(page);
    this.#map.set(page, e);
    return e.url;
  }

  put(page: string, key: string, url: string): void {
    const old = this.#map.get(page);
    this.#map.delete(page);
    if (old && old.url !== url) this.#revoke(old.url);
    this.#map.set(page, { key, url });
    while (this.#map.size > this.#keep) {
      const [first, e] = this.#map.entries().next().value as [string, { key: string; url: string }];
      this.#map.delete(first);
      this.#revoke(e.url);
    }
  }

  forget(page: string): void {
    const e = this.#map.get(page);
    if (!e) return;
    this.#map.delete(page);
    this.#revoke(e.url);
  }

  clear(): void {
    for (const e of this.#map.values()) this.#revoke(e.url);
    this.#map.clear();
  }
}

/** 페이지마다 미리 찍기 하나 — 같은 키로 한도 안에 시작한 찍기만 쓰고(도는 중이면 그 약속), 쓰면 빠진다 */
export class SnapPrefetches<T> {
  #map = new Map<string, { key: string; at: number; shot: Promise<T> }>();
  #ttl: number;

  constructor(ttl = PREFETCH_TTL_MS) {
    this.#ttl = ttl;
  }

  get size(): number {
    return this.#map.size;
  }

  #fresh(page: string, key: string, now: number): Promise<T> | null {
    const e = this.#map.get(page);
    return e && e.key === key && now - e.at < this.#ttl ? e.shot : null;
  }

  /** 신선한 찍기가 이미 있으면 새로 찍지 않는다 */
  start(page: string, key: string, now: number, shoot: () => Promise<T>): void {
    for (const [id, e] of this.#map) if (now - e.at >= this.#ttl) this.#map.delete(id);
    if (this.#fresh(page, key, now)) return;
    this.#map.set(page, { key, at: now, shot: shoot() });
  }

  take(page: string, key: string, now: number): Promise<T> | null {
    const shot = this.#fresh(page, key, now);
    this.#map.delete(page);
    return shot;
  }

  forget(page: string): void {
    this.#map.delete(page);
  }

  clear(): void {
    this.#map.clear();
  }
}

export interface GateTimer {
  (fn: () => void, ms: number): () => void;
}

interface Turn {
  works: Promise<unknown>[];
  late: Promise<void>;
  fire: () => void;
}

/**
 * 슬라이드(순번)마다 낀 타일의 일을 모아, 다 끝나거나 한도가 차면 열리는 문. 타일(`join`)과 슬라이드(`gate`)는 같은 반응 플러시의 다른 효과에서
 * 오고 순서가 정해져 있지 않다 — 문은 한 마이크로태스크 뒤에 일을 센다. 새 순번이 오면 앞 순번은 한도가 찬 것으로 친다.
 */
export class SlideGates {
  #turns = new Map<number, Turn>();
  #timer: GateTimer;
  #ms: number;

  constructor(timer: GateTimer, ms = SNAP_GATE_MS) {
    this.#timer = timer;
    this.#ms = ms;
  }

  #turn(seq: number): Turn {
    const have = this.#turns.get(seq);
    if (have) return have;
    for (const [s, t] of this.#turns) if (s < seq) t.fire();
    let resolve!: () => void;
    const late = new Promise<void>((r) => (resolve = r));
    let stop = () => {};
    const turn: Turn = {
      works: [],
      late,
      fire: () => {
        stop();
        if (this.#turns.get(seq) === turn) this.#turns.delete(seq);
        resolve();
      },
    };
    this.#turns.set(seq, turn);
    stop = this.#timer(turn.fire, this.#ms);
    return turn;
  }

  /** 타일 하나의 일 — `late` 가 풀리면 그만두고 바탕색으로 간다 */
  join(seq: number, work: (late: Promise<void>) => Promise<unknown>): void {
    const turn = this.#turn(seq);
    turn.works.push(work(turn.late).catch(() => {}));
  }

  /** 낀 일이 다 끝나거나 한도가 차면 풀린다 — 낀 타일이 없으면 곧바로 */
  gate(seq: number): Promise<void> {
    const turn = this.#turn(seq);
    return Promise.resolve()
      .then(() => (turn.works.length === 0 ? undefined : Promise.race([Promise.all(turn.works), turn.late])))
      .then(() => turn.fire());
  }
}
