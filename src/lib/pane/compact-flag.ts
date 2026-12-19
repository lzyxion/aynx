// 입력 상자 윗변 게이지의 자동 압축 기준 깃발 — 값 · 자리 계산(순수). 값 import 없음.

/** 게이지에 선 깃발(`ChatComposer` 의 `compactFlag`) — 앱은 압축하지 않고 부르는 쪽이 CLI 에 넘긴다 */
export interface ComposerCompactFlag {
  /** % · null = Default(게이지 오른쪽 끝) */
  at: number | null;
  /** 끌기 하한 */
  min: number;
  /** 지금 게이지 % — 기준 가까이면 마우스 없이도 보인다 */
  used: number | null;
  /** 말풍선 글 */
  tip: (at: number | null) => string;
  /** 없으면 끌 수 없다(폰) — 놓을 때 한 번 */
  oncommit?: (at: number | null) => void;
}

export const COMPACT_AT_STEP = 5; // %
export const COMPACT_AT_MAX = 90; // %
/** 이보다 오른쪽으로 끌면 Default — 90 과 다음 칸(95)의 가운데 */
export const COMPACT_AT_DEFAULT_FROM = 92.5; // %
/** 기준까지 이만큼 남으면 마우스 없이도 진하게 보인다 */
export const COMPACT_AT_NEAR = 10; // %p
/** Default 깃대와 새긴 글 사이 — 깃발(오른쪽 9px)이 글을 덮지 않는다 */
const DEFAULT_GAP = 12; // px

/** CLI 별 하한 · null = 깃발 없음(Antigravity 는 기준을 받지 않는다) */
export function compactAtMin(cli: string): number | null {
  return cli === "claude" ? 10 : cli === "codex" ? 30 : null;
}

/** 끄는 중의 % → 5% 칸 · [하한, 90] · 92.5 를 넘으면 Default(null) */
export function snapCompactAt(raw: number, min: number): number | null {
  if (Number.isNaN(raw) || raw > COMPACT_AT_DEFAULT_FROM) return null;
  const v = Math.round(raw / COMPACT_AT_STEP) * COMPACT_AT_STEP;
  return Math.min(COMPACT_AT_MAX, Math.max(min, v));
}

/** 팝오버 − / + — + 가 90 을 넘으면 Default · Default 에서 − 는 90 · − 는 하한에서 멈춘다 */
export function stepCompactAt(at: number | null, dir: -1 | 1, min: number): number | null {
  if (at === null) return dir < 0 ? COMPACT_AT_MAX : null;
  const next = Math.round(at / COMPACT_AT_STEP) * COMPACT_AT_STEP + dir * COMPACT_AT_STEP;
  if (next > COMPACT_AT_MAX) return null;
  return Math.max(min, next);
}

/** 기준이 있고 게이지가 기준 10%p 밑까지 왔다(넘었어도) */
export function compactAtNear(at: number | null, used: number | null): boolean {
  return at !== null && used !== null && used >= at - COMPACT_AT_NEAR;
}

/** 기준 자리의 토큰 수 — 모델 창을 모르면 null */
export function compactAtTokens(at: number, window: number | null): number | null {
  return window !== null && window > 0 ? Math.round((window * at) / 100) : null;
}

/** Default 깃대의 x — 게이지 끝(새긴 글 왼쪽)에서 조금 안쪽. 짧은 선이어도 92.5% 보다 오른쪽이다 */
export function defaultFlagX(endX: number, total: number): number {
  return endX - Math.min(DEFAULT_GAP, total * 0.05);
}

/**
 * 곧은 윗변 위 x → 게이지 길이(`total`)의 %. 게이지 끝(`endX`)에서 거꾸로 잰다 — 앞의 모서리 곡선 길이를 몰라도 된다.
 * x 는 [`startX`(곡선이 끝나는 곳), `endX`] 로 자른다.
 */
export function pctOfX(x: number, startX: number, endX: number, total: number): number {
  if (total <= 0) return 0;
  const cx = Math.min(endX, Math.max(startX, x));
  return ((total - (endX - cx)) / total) * 100;
}
