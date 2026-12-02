/**
 * 독 실행 단추의 격자 자리 — 순수 함수. 격자 열 `repeat(textCols, minmax(0,1fr)) 52px 52px` · 간격 6px · 바깥 여백은
 * `DockLaunch.svelte` 와 맞춘다(아래 `LAUNCH_CHROME_PX` 도).
 */
import { DOCK_SLOT_SPEC } from "$lib/dock";

/** 1부터 센다(CSS `grid-row` · `grid-column` 그대로) */
export interface LaunchCell {
  row: number;
  col: number;
  span: number;
}

/** `wrap` = AI 칸 한 줄에 둘(예전 그대로) · `row` = AI 셋 이상을 글자 칸 자리 한 줄에 같은 폭으로 */
export type LaunchAiMode = "wrap" | "row";

export interface LaunchLayout {
  shell: LaunchCell;
  ais: LaunchCell[];
  icons: LaunchCell[];
  rows: number;
  /** 아이콘 열 앞의 글자 칸 자리를 몇 열로 나눴나 — `row` 면 칸 수로 나뉘게 lcm(2, AI 수) */
  textCols: number;
  aiMode: LaunchAiMode;
  /** `false` 면 AI 칸은 배지만(이름은 `title` · `aria-label`) */
  aiLabels: boolean;
}

const GAP_PX = 6;
/** 이름을 다 보이는 AI 칸 폭 — 왼 8 + 배지 36 + 간격 10 + 가장 긴 이름 "Claude Code"(13px · 500) ≈ 74 + 오른 12 */
export const AI_LABEL_CELL_MIN = 140;
/** 배지만 남긴 AI 칸 폭 하한 — 이보다 좁으면 한 줄에 두는 예전 배치로 */
export const AI_BADGE_CELL_MIN = 40;
/** 독 폭 − 글자 칸 자리 폭 = 독 테두리 2 + `.launch` 좌우 여백 24 + 아이콘 열 52×2 + 간격 6×2 */
export const LAUNCH_CHROME_PX = 142;
/** 재기 전에 쓰는 글자 칸 자리 폭 — 기본 독 폭의 것(열 때 줄이 튀지 않게) */
export const DEFAULT_TEXT_WIDTH = DOCK_SLOT_SPEC.launcher.def - LAUNCH_CHROME_PX;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * `textWidth` = 열 1–2(글자 칸 자리) 전체 폭(px). 주지 않으면(재기 전 · 시험) 예전 배치다.
 * AI 가 셋 이상이고 배지가 한 줄에 들어가면 `row` — 이름은 모든 칸이 `AI_LABEL_CELL_MIN` 이상일 때만.
 */
export function launchLayout(aiCount: number, iconCount: number, textWidth?: number): LaunchLayout {
  const ai = Math.max(0, Math.floor(aiCount));
  const ic = Math.max(0, Math.floor(iconCount));
  const cell = textWidth === undefined || !Number.isFinite(textWidth) ? 0 : (textWidth - GAP_PX * (ai - 1)) / ai;
  const row = ai >= 3 && cell >= AI_BADGE_CELL_MIN;
  const textCols = row ? (2 * ai) / gcd(2, ai) : 2;
  const shell: LaunchCell = { row: 1, col: 1, span: textCols };
  const ais: LaunchCell[] = [];
  if (row) {
    const span = textCols / ai;
    for (let i = 0; i < ai; i++) ais.push({ row: 2, col: 1 + i * span, span });
  } else {
    for (let i = 0; i < ai; i++) {
      const lone = i % 2 === 0 && i === ai - 1;
      ais.push({ row: 2 + Math.floor(i / 2), col: 1 + (i % 2), span: lone ? 2 : 1 });
    }
  }
  const iconCol = textCols + 1;
  const icons: LaunchCell[] = [];
  for (let j = 0; j < ic; j++) icons.push({ row: 1 + Math.floor(j / 2), col: iconCol + (j % 2), span: 1 });
  const textRows = 1 + (row ? 1 : Math.ceil(ai / 2));
  const iconRows = Math.ceil(ic / 2);
  return {
    shell,
    ais,
    icons,
    rows: Math.max(textRows, iconRows),
    textCols,
    aiMode: row ? "row" : "wrap",
    aiLabels: !row || cell >= AI_LABEL_CELL_MIN,
  };
}

export function gridColumn(c: LaunchCell): string {
  return `${c.col} / span ${c.span}`;
}

/** `.launch` 의 `grid-template-columns` — CSS 기본값(`textCols` 2)과 같은 꼴 */
export function gridTemplate(l: LaunchLayout): string {
  return `repeat(${l.textCols}, minmax(0, 1fr)) 52px 52px`;
}
