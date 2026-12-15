/**
 * 독 실행 단추의 자리 — 순수 함수. 줄마다 따로 잡는 격자다:
 * 1줄 = 셸 + 로컬 파일 · 브라우저, 2줄부터 = AI 통합 알약 + 지난 대화 · 잠자기 방지.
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

/** `row` = AI 전부를 2줄의 통합 알약 하나에 · `wrap` = 아주 좁은 독에서 줄마다 최대 둘씩 통합 알약으로 나눔 */
export type LaunchAiMode = "wrap" | "row";

/** 한 줄 격자 — `textCols` 개의 `1fr` 열 뒤에 `iconCols` 개의 52px 열 */
export interface LaunchRow {
  textCols: number;
  iconCols: number;
}

export interface LaunchLayout {
  /** 셸은 늘 1줄 첫 열이다 · `false` 면 아이콘만(이름은 `title` · `aria-label`) */
  shellLabel: boolean;
  /** 각 AI 항목이 들어가는 줄(`row` — 2부터). 같은 줄의 항목은 하나의 통합 알약에 나란히 선다 */
  ais: LaunchCell[];
  /** 위 아이콘 다음 아래 아이콘 차례 — 보통은 1줄 · 2줄, `stacked` 면 차례대로 줄마다 둘씩 */
  icons: LaunchCell[];
  /** 셸 칸이 아이콘 칸보다 좁아 아이콘을 두 열로 쌓았다 — 셸 · AI 알약 자리는 줄 폭 − 두 열 */
  stacked: boolean;
  /** `rows[0]` = 1줄. 3줄부터는 아이콘 열이 비어도 2줄과 같은 꼴이다 — AI 알약 자리가 2줄과 같은 폭으로 남는다 */
  rows: LaunchRow[];
  aiMode: LaunchAiMode;
  /** `false` 면 AI 칸은 모두 아이콘만 — 칸마다 따로 정하지 않는다(줄끼리 모양이 섞이지 않게) */
  aiLabels: boolean;
}

const ICON_PX = 52;
const GAP_PX = 6;
const SLOT_PX = ICON_PX + GAP_PX;
/** 통합 AI 알약의 좌우 안쪽 여백(4px × 2) · 세그먼트 사이 간격(2px) */
const PILL_PAD_PX = 8;
const PILL_GAP_PX = 2;
/** 이름을 보이는 AI 세그먼트 폭 하한 — 아이콘 20 + 간격 6 + 좌우 패딩 14 + 이름 */
export const AI_LABEL_CELL_MIN = 110;
/** 아이콘만 남긴 AI 세그먼트 폭 하한 — 이보다 좁으면 줄마다 둘씩 나누는 배치로 */
export const AI_BADGE_CELL_MIN = 40;
/** 이름을 줄여서라도 보이는 셸 칸 폭 하한 — 아이콘 20 + 간격 10 + 좌우 패딩 28 + 네 글자쯤. 이보다 좁으면 아이콘만 */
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

function segWidth(pillWidth: number, n: number): number {
  if (n <= 0) return 0;
  return (pillWidth - PILL_PAD_PX - PILL_GAP_PX * (n - 1)) / n;
}

/**
 * `rowWidth` = 줄 하나의 전체 폭(px). 주지 않으면(재기 전 · 시험) AI 가 둘 이하이면 한 줄, 셋 이상이면 `wrap` 이고 이름은 보인다.
 * AI 알약 자리 = 줄 폭 − 아래 아이콘 몫. AI 셋 이상도 세그먼트가 `AI_BADGE_CELL_MIN` 이상이면 한 통합 알약(`row`)에 모은다.
 * 이름은 그 배치에서 가장 좁은 AI 세그먼트가 `AI_LABEL_CELL_MIN` 이상일 때만 보인다.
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
  const singleRow = ai <= 2 || (known && segWidth(aiWidth, ai) >= AI_BADGE_CELL_MIN);
  const aiMode: LaunchAiMode = ai >= 3 && singleRow ? "row" : "wrap";
  const maxPerRow = singleRow ? ai : Math.min(2, ai);
  const ais: LaunchCell[] = [];
  for (let i = 0; i < ai; i++) {
    if (singleRow) {
      ais.push({ row: 2, col: 1, span: 1 });
    } else {
      ais.push({ row: 2 + Math.floor(i / 2), col: 1, span: 1 });
    }
  }
  const icons: LaunchCell[] = [];
  let iconRows: number;
  if (stacked) {
    for (let j = 0; j < top + bottom; j++) {
      const r = 1 + Math.floor(j / STACK_COLS);
      icons.push({ row: r, col: 2 + (j % STACK_COLS), span: 1 });
    }
    iconRows = Math.ceil((top + bottom) / STACK_COLS);
  } else {
    for (let j = 0; j < top; j++) icons.push({ row: 1, col: 2 + j, span: 1 });
    for (let j = 0; j < bottom; j++) icons.push({ row: 2, col: 2 + j, span: 1 });
    iconRows = bottom > 0 ? 2 : 1;
  }
  const aiRows = ai === 0 ? 0 : singleRow ? 1 : Math.ceil(ai / 2);
  const lower = Math.max(aiRows, iconRows - 1);
  const rows: LaunchRow[] = [{ textCols: 1, iconCols: topCols }];
  for (let r = 0; r < lower; r++) rows.push({ textCols: 1, iconCols: lowCols });
  return {
    shellLabel: !known || rowWidth - topCols * SLOT_PX >= NAME_CELL_MIN,
    ais,
    icons,
    stacked,
    rows,
    aiMode,
    aiLabels: !known || ai === 0 || segWidth(aiWidth, maxPerRow) >= AI_LABEL_CELL_MIN,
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
