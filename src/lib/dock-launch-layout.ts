/**
 * 독 실행 단추의 자리 — 순수 함수. 줄마다 따로 잡는 격자다: 1줄 = 셸 + 위 아이콘, 2줄부터 = AI 칸 + 아래 아이콘.
 * 아이콘 칸 52px · 간격 6px · 바깥 여백은 `DockLaunch.svelte` 와 맞춘다(아래 `LAUNCH_CHROME_PX` 도).
 * 아이콘은 줄마다 오른쪽 끝에 붙어 줄끼리 오른쪽 끝이 맞는다. 셸 칸이 아이콘 칸보다 좁아지는 좁은 독은 아이콘을 두 열로 쌓는다(`stacked`).
 */
import { DOCK_SLOT_SPEC } from "$lib/dock";

/** 1부터 센다 — `row` 는 몇째 줄 격자 · `col` · `span` 은 그 줄 격자의 CSS `grid-column` 그대로 */
export interface LaunchCell {
  row: number;
  col: number;
  span: number;
}

/** `wrap` = AI 칸 한 줄에 둘 · `row` = AI 셋 이상을 한 줄에 같은 폭으로 */
export type LaunchAiMode = "wrap" | "row";

/** 한 줄 격자 — `textCols` 개의 `1fr` 열 뒤에 `iconCols` 개의 52px 열 */
export interface LaunchRow {
  textCols: number;
  iconCols: number;
}

export interface LaunchLayout {
  /** 셸은 늘 1줄 첫 열이다 · `false` 면 배지만(이름은 `title` · `aria-label`) */
  shellLabel: boolean;
  ais: LaunchCell[];
  /** 위 아이콘 다음 아래 아이콘 차례 — 보통은 1줄 · 2줄, `stacked` 면 차례대로 줄마다 둘씩 */
  icons: LaunchCell[];
  /** 셸 칸이 아이콘 칸보다 좁아 아이콘을 두 열로 쌓았다 — 셸 · AI 칸 자리는 줄 폭 − 두 열 */
  stacked: boolean;
  /** `rows[0]` = 1줄. 3줄부터는 아이콘 열이 비어도 2줄과 같은 꼴이다 — AI 칸 자리가 2줄과 같은 폭으로 남는다 */
  rows: LaunchRow[];
  aiMode: LaunchAiMode;
  /** `false` 면 AI 칸은 모두 배지만 — 칸마다 따로 정하지 않는다(줄끼리 모양이 섞이지 않게) */
  aiLabels: boolean;
}

const ICON_PX = 52;
const GAP_PX = 6;
const SLOT_PX = ICON_PX + GAP_PX;
/** 이름을 다 보이는 AI 칸 폭 — 왼 8 + 배지 36 + 간격 10 + 가장 긴 이름 "Claude Code"(13px · 500) ≈ 74 + 오른 12 */
export const AI_LABEL_CELL_MIN = 140;
/** 배지만 남긴 AI 칸 폭 하한 — 이보다 좁으면 한 줄에 두는 배치로 */
export const AI_BADGE_CELL_MIN = 40;
/** 이름을 줄여서라도 보이는 칸 폭 하한(셸 칸 · `wrap` 의 AI 칸) — 왼 8 + 배지 36 + 간격 10 + 오른 12 뒤에 네 글자쯤. 이보다 좁으면 배지만 */
export const NAME_CELL_MIN = 100;
/** 독 폭 − 줄 폭 = 독 테두리 2 + `.launch` 좌우 여백 24 */
export const LAUNCH_CHROME_PX = 26;
/** 쌓은 배치의 아이콘 열 수 */
const STACK_COLS = 2;
/** 재기 전에 쓰는 줄 폭 — 기본 독 폭의 것(열 때 줄이 튀지 않게) */
export const DEFAULT_ROW_WIDTH = DOCK_SLOT_SPEC.launcher.def - LAUNCH_CHROME_PX;

function count(n: number): number {
  return Math.max(0, Math.floor(n));
}

/**
 * `rowWidth` = 줄 하나의 전체 폭(px). 주지 않으면(재기 전 · 시험) AI 칸은 `wrap` 이고 셸 · AI 칸은 이름을 보인다.
 * AI 칸 자리 = 줄 폭 − 아래 아이콘 몫. AI 가 셋 이상이고 배지가 그 자리 한 줄에 들어가면 `row` — 이름은 모든 칸이
 * `AI_LABEL_CELL_MIN` 이상일 때만, `wrap` 은 가장 좁은 칸이 `NAME_CELL_MIN` 이상일 때만. 셸 칸 = 줄 폭 − 위 아이콘 몫이라
 * 위 아이콘이 빠지면 그만큼 넓어진다.
 * 셸 칸이 아이콘 칸(52px)보다 좁아지면 `stacked` — 아이콘을 차례대로 두 열 · 줄마다 둘씩 쌓는다.
 */
export function launchLayout(aiCount: number, topIcons: number, bottomIcons: number, rowWidth?: number): LaunchLayout {
  const ai = count(aiCount);
  const top = count(topIcons);
  const bottom = count(bottomIcons);
  const known = rowWidth !== undefined && Number.isFinite(rowWidth);
  const stacked = known && rowWidth - top * SLOT_PX < ICON_PX;
  const topCols = stacked ? STACK_COLS : top;
  const lowCols = stacked ? STACK_COLS : bottom;
  const aiWidth = known ? rowWidth - lowCols * SLOT_PX : 0;
  const cell = known ? (aiWidth - GAP_PX * (ai - 1)) / ai : 0;
  /** `wrap` 의 가장 좁은 칸 — 둘이 선 줄의 칸(AI 하나면 외톨이 칸) */
  const pair = ai >= 2 ? (aiWidth - GAP_PX) / 2 : aiWidth;
  const row = ai >= 3 && cell >= AI_BADGE_CELL_MIN;
  const aiCols = row ? ai : 2;
  const ais: LaunchCell[] = [];
  for (let i = 0; i < ai; i++) {
    if (row) {
      ais.push({ row: 2, col: 1 + i, span: 1 });
    } else {
      const lone = i % 2 === 0 && i === ai - 1;
      ais.push({ row: 2 + Math.floor(i / 2), col: 1 + (i % 2), span: lone ? 2 : 1 });
    }
  }
  const icons: LaunchCell[] = [];
  let iconRows: number;
  if (stacked) {
    for (let j = 0; j < top + bottom; j++) {
      const r = 1 + Math.floor(j / STACK_COLS);
      icons.push({ row: r, col: (r === 1 ? 1 : aiCols) + 1 + (j % STACK_COLS), span: 1 });
    }
    iconRows = Math.ceil((top + bottom) / STACK_COLS);
  } else {
    for (let j = 0; j < top; j++) icons.push({ row: 1, col: 2 + j, span: 1 });
    for (let j = 0; j < bottom; j++) icons.push({ row: 2, col: aiCols + 1 + j, span: 1 });
    iconRows = bottom > 0 ? 2 : 1;
  }
  const lower = Math.max(row ? 1 : Math.ceil(ai / 2), iconRows - 1);
  const rows: LaunchRow[] = [{ textCols: 1, iconCols: topCols }];
  for (let r = 0; r < lower; r++) rows.push({ textCols: aiCols, iconCols: lowCols });
  return {
    shellLabel: !known || rowWidth - topCols * SLOT_PX >= NAME_CELL_MIN,
    ais,
    icons,
    stacked,
    rows,
    aiMode: row ? "row" : "wrap",
    aiLabels: !known || ai === 0 || (row ? cell >= AI_LABEL_CELL_MIN : pair >= NAME_CELL_MIN),
  };
}

export function gridColumn(c: LaunchCell): string {
  return `${c.col} / span ${c.span}`;
}

/** 그 줄의 `grid-template-columns` */
export function rowTemplate(r: LaunchRow): string {
  const text = `repeat(${r.textCols}, minmax(0, 1fr))`;
  return r.iconCols > 0 ? `${text} repeat(${r.iconCols}, ${ICON_PX}px)` : text;
}
