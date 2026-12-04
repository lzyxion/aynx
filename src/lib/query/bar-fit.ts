/**
 * 쿼리 타일 실행 줄의 접기 — 폭에 다 안 들어가면 덜 중요한 글자 · 칸부터 뺀다. [실행] 은 글자째 늘 남는다.
 * 폭은 넉넉한 어림(글자 수 × 글자 폭)이다 — 모자라도 상태 칩만 줄어든다(`min-width: 0` · 말줄임).
 */

export interface RunLineIn {
  /** px — 0 이하면 아직 못 쟀다(다 보인다) */
  width: number;
  /** 자동 | 수동 스위치 — 작업이 열려 있으면 `null`(숨김) */
  mode: { long: [string, string]; short: [string, string] } | null;
  tx: { begin: string; commit: string; rollback: string; working: boolean } | null;
  /** 작업이 열렸을 때의 칩 글자 */
  chip: string | null;
  ask: boolean;
  elapsed: string | null;
  script: string | null;
  run: string;
}

/** `false` 면 그 글자 · 칸을 뺀다 */
export interface RunLineFit {
  modeLong: boolean;
  /** 지금 누를 수 없는 작업 단추 */
  idleTx: boolean;
  /** 칩 글자(점은 남는다) */
  chipLabel: boolean;
  txLabels: boolean;
  scriptLabel: boolean;
}

type Step = keyof RunLineFit;

const FULL: RunLineFit = {
  modeLong: true,
  idleTx: true,
  chipLabel: true,
  txLabels: true,
  scriptLabel: true,
};

/** 빼는 순서 — 앞이 먼저 */
export const DROP_ORDER: readonly Step[] = ["modeLong", "idleTx", "chipLabel", "txLabels", "scriptLabel"];

/** 11px UI 글꼴의 글자 폭 어림(px) — Pretendard 실측보다 조금 넉넉하게 */
export function textPx(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const wide =
      (c >= 0x1100 && c <= 0x11ff) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xff00 && c <= 0xffef);
    w += wide ? 11 : ch === " " ? 3 : 6.5;
  }
  return Math.ceil(w);
}

export function txLive(working: boolean, which: "begin" | "commit" | "rollback"): boolean {
  return which === "begin" ? !working : working;
}

// 줄의 치수 — `RunBar.svelte` 의 CSS 와 맞춘다(고치면 같이 고친다)
const PAD = 20; // .runline 좌우 padding 10
const GAP = 6; // .runline gap
const SLACK = 8;
const SEG = 2 + 4 + 2 * 16; // .seg — 테두리 · 안쪽 2 · 칸마다 padding 8
const BTN = 2 + 16; // .tb — 테두리 · padding 8
const ICON = 12; // .tb 의 그림
const ICON_BTN = 2 + 10 + 13; // .tb.icon(AI 에 묻기) — 테두리 · padding 5 · 그림 13
const CHIP = 2 + 16 + 7; // .txstat — 테두리 · padding 8 · 점 7
const CHIP_GAP = 5; // .txstat 의 점 · 글자 사이

export function runLineWidth(b: RunLineIn, f: RunLineFit): number {
  const items: number[] = [];
  if (b.chip !== null) items.push(CHIP + (f.chipLabel ? CHIP_GAP + textPx(b.chip) : 0));
  if (b.mode) {
    const [x, y] = f.modeLong ? b.mode.long : b.mode.short;
    items.push(SEG + textPx(x) + textPx(y));
  }
  if (b.tx) {
    for (const which of ["begin", "commit", "rollback"] as const) {
      if (!f.idleTx && !txLive(b.tx.working, which)) continue;
      items.push(BTN + (f.txLabels ? textPx(b.tx[which]) : ICON));
    }
  }
  items.push(0); // .sp
  if (b.ask) items.push(ICON_BTN);
  if (b.elapsed) items.push(b.elapsed.length * 7);
  if (b.script) items.push(BTN + (f.scriptLabel ? textPx(b.script) : ICON));
  items.push(BTN + ICON + 4 + textPx(b.run));
  return PAD + items.reduce((s, w) => s + w, 0) + GAP * (items.length - 1);
}

export function fitRunLine(b: RunLineIn): RunLineFit {
  const f: RunLineFit = { ...FULL };
  if (b.width <= 0) return f;
  for (const step of DROP_ORDER) {
    if (runLineWidth(b, f) + SLACK <= b.width) break;
    f[step] = false;
  }
  return f;
}
