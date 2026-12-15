import { describe, expect, it } from "vitest";
import {
  AI_BADGE_CELL_MIN,
  AI_LABEL_CELL_MIN,
  DEFAULT_ROW_WIDTH,
  NAME_CELL_MIN,
  gridColumn,
  launchLayout,
  rowTemplate,
} from "./dock-launch-layout";

const at = (row: number, col: number, span = 1) => ({ row, col, span });
const rowOf = (textCols: number, iconCols: number) => ({ textCols, iconCols });
/** 아이콘 칸 하나의 몫(52 + 간격 6) */
const SLOT = 58;
/** AI 알약 자리 폭이 `w` 인 줄 폭(아래 아이콘 둘) */
const forAi = (w: number) => w + 2 * SLOT;
/** 통합 AI 알약 안 `n` 개 세그먼트 각각이 `seg` 폭을 갖는 알약 폭(좌우 여백 8 + 세그먼트 사이 2×(n-1)) */
const pillFor = (n: number, seg: number) => seg * n + 8 + 2 * (n - 1);

describe("launchLayout", () => {
  it("AI 둘 · 위 아이콘 둘 · 아래 둘 — 1줄 셸 + 둘, 2줄 AI 통합 알약 + 둘", () => {
    const l = launchLayout(2, 2, 2);
    expect(l.ais).toEqual([at(2, 1), at(2, 1)]);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(2, 2), at(2, 3)]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(1, 2)]);
  });

  it("AI 하나 — 2줄 첫 열 통합 알약 하나", () => {
    const l = launchLayout(1, 2, 2);
    expect(l.ais).toEqual([at(2, 1)]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(1, 2)]);
  });

  it("AI 셋 · 폭을 모름 — 2줄 둘 · 3줄 하나(3줄도 2줄 꼴이라 아이콘 자리가 빈다)", () => {
    const l = launchLayout(3, 2, 2);
    expect(l.ais).toEqual([at(2, 1), at(2, 1), at(3, 1)]);
    expect(l.icons.at(-1)).toEqual(at(2, 3));
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(1, 2), rowOf(1, 2)]);
  });

  it("AI 0 — 2줄은 아래 아이콘만(알약 자리는 빈다)", () => {
    const l = launchLayout(0, 2, 2);
    expect(l.ais).toEqual([]);
    expect(l.icons.slice(2)).toEqual([at(2, 2), at(2, 3)]);
    expect(l.rows).toHaveLength(2);
  });

  it("위 아이콘이 빠지면 1줄 아이콘 열만 준다 — AI 알약 자리는 그대로", () => {
    const l = launchLayout(3, 2, 2, DEFAULT_ROW_WIDTH);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(2, 2), at(2, 3)]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(1, 2)]);
    for (const top of [0, 1, 3]) {
      const o = launchLayout(3, top, 2, DEFAULT_ROW_WIDTH);
      expect([o.ais, o.rows.slice(1), o.aiMode, o.aiLabels]).toEqual([l.ais, l.rows.slice(1), l.aiMode, l.aiLabels]);
    }
  });

  it("AI 넷 · 폭을 모름 — 줄마다 둘씩 2 · 3줄", () => {
    const l = launchLayout(4, 2, 2);
    expect(l.ais).toEqual([at(2, 1), at(2, 1), at(3, 1), at(3, 1)]);
    expect(l.rows).toHaveLength(3);
  });

  it("아이콘 0 · 음수 · 소수는 0 으로 친다", () => {
    expect(launchLayout(-1, 0, 0)).toEqual({
      shellLabel: true,
      ais: [],
      icons: [],
      stacked: false,
      rows: [rowOf(1, 0)],
      aiMode: "wrap",
      aiLabels: true,
    });
    expect(launchLayout(2.7, 2.9, 2.2)).toEqual(launchLayout(2, 2, 2));
  });

  it("아이콘은 줄마다 끝 열에 붙는다 — 줄끼리 오른쪽 끝이 맞는다", () => {
    for (const [ai, w] of [[0, undefined], [2, undefined], [3, undefined], [3, DEFAULT_ROW_WIDTH], [5, 1000], [3, 194]] as const) {
      const l = launchLayout(ai, 2, 2, w);
      for (const r of [1, 2]) {
        const cols = l.icons.filter((c) => c.row === r).map((c) => c.col);
        const shape = l.rows[r - 1];
        expect(cols).toEqual(Array.from({ length: shape.iconCols }, (_, j) => shape.textCols + 1 + j));
      }
    }
  });

  it("AI 셋 · 기본 독 폭 — 두 줄 · 2줄 통합 알약 하나에 셋 · AI 는 아이콘만 · 셸은 이름", () => {
    expect(DEFAULT_ROW_WIDTH).toBe(354);
    const l = launchLayout(3, 2, 2, DEFAULT_ROW_WIDTH);
    expect([l.aiMode, l.aiLabels, l.shellLabel]).toEqual(["row", false, true]);
    expect(l.ais).toEqual([at(2, 1), at(2, 1), at(2, 1)]);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(2, 2), at(2, 3)]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(1, 2)]);
  });

  it("AI 셋 · 넓은 독 — 통합 알약 안 모든 세그먼트가 이름 폭이면 이름을 보인다(경계 포함)", () => {
    const edge = forAi(pillFor(3, AI_LABEL_CELL_MIN));
    expect(launchLayout(3, 2, 2, edge).aiLabels).toBe(true);
    expect(launchLayout(3, 2, 2, edge - 1).aiLabels).toBe(false);
    expect(launchLayout(3, 2, 2, edge - 1).aiMode).toBe("row");
  });

  it("AI 셋 · 아주 좁은 독 — 세그먼트 하한 아래면 줄마다 둘씩 나눔(아이콘만)", () => {
    const edge = forAi(pillFor(3, AI_BADGE_CELL_MIN));
    expect(launchLayout(3, 2, 2, edge).aiMode).toBe("row");
    const l = launchLayout(3, 2, 2, edge - 1);
    const unknown = launchLayout(3, 2, 2);
    expect([l.ais, l.rows, l.aiMode, l.aiLabels]).toEqual([unknown.ais, unknown.rows, "wrap", false]);
  });

  it("AI 둘 이하 — 기본 독 폭에서는 이름을 보이고 세그먼트가 하한보다 좁으면 아이콘만(경계 포함)", () => {
    const pairEdge = forAi(pillFor(2, AI_LABEL_CELL_MIN));
    expect(launchLayout(2, 2, 2, pairEdge).aiLabels).toBe(true);
    expect(launchLayout(2, 2, 2, pairEdge - 1).aiLabels).toBe(false);
    expect(launchLayout(2, 2, 2, DEFAULT_ROW_WIDTH).aiLabels).toBe(true);
    const singleEdge = forAi(pillFor(1, AI_LABEL_CELL_MIN));
    expect(launchLayout(1, 2, 2, singleEdge).aiLabels).toBe(true);
    expect(launchLayout(1, 2, 2, singleEdge - 1).aiLabels).toBe(false);
  });

  it("AI 둘 이하 — AI 줄 배치는 폭과 관계없다(아이콘은 좁으면 쌓는다 · 이름은 세그먼트 폭을 따른다)", () => {
    for (const n of [0, 1, 2]) {
      const base = launchLayout(n, 2, 2);
      for (const w of [0, 60, 194, DEFAULT_ROW_WIDTH, 2000]) {
        const l = launchLayout(n, 2, 2, w);
        expect([l.ais, l.aiMode]).toEqual([base.ais, base.aiMode]);
        if (!l.stacked) expect([l.icons, l.rows]).toEqual([base.icons, base.rows]);
      }
    }
  });

  it("AI 넷 · 넓은 독 — 2줄 통합 알약 하나에 넷", () => {
    const l = launchLayout(4, 2, 2, 1000);
    expect([l.aiMode, l.rows]).toEqual(["row", [rowOf(1, 2), rowOf(1, 2)]]);
    expect(l.ais).toEqual([at(2, 1), at(2, 1), at(2, 1), at(2, 1)]);
    expect(l.icons.slice(2)).toEqual([at(2, 2), at(2, 3)]);
  });

  it("좁은 독 — 셸 칸이 아이콘 칸(52)보다 좁아지면 아이콘을 두 열로 쌓는다(경계 포함)", () => {
    const edge = 52 + 3 * SLOT;
    expect(launchLayout(3, 3, 2, edge).stacked).toBe(false);
    expect(launchLayout(3, 3, 2, edge - 1).stacked).toBe(true);
    // 위 아이콘 둘은 최소 독 폭(220 → 줄 194)에서도 쌓지 않는다
    expect(launchLayout(3, 2, 2, 194).stacked).toBe(false);
    expect(launchLayout(3, 3, 2).stacked).toBe(false);
  });

  it("최소 독 폭(220 → 줄 194) · 위 둘 · 아래 둘 · AI 셋 — 쌓지 않고 AI 만 2·3줄로 나눔", () => {
    const l = launchLayout(3, 2, 2, 194);
    expect([l.stacked, l.aiMode, l.aiLabels, l.shellLabel]).toEqual([false, "wrap", false, false]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(1, 2), rowOf(1, 2)]);
    expect(l.ais).toEqual([at(2, 1), at(2, 1), at(3, 1)]);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(2, 2), at(2, 3)]);
  });

  it("쌓은 배치 · AI 0 — 아이콘이 줄 수를 정한다", () => {
    const l = launchLayout(0, 3, 2, 194);
    expect(l.rows).toHaveLength(3);
    expect(l.icons.map((c) => c.row)).toEqual([1, 1, 2, 2, 3]);
  });

  it("셸 이름 — 셸 칸(줄 폭 − 위 아이콘 몫)이 하한 이상일 때만 · 폭을 모르면 보인다", () => {
    const edge = NAME_CELL_MIN + 2 * SLOT;
    expect(launchLayout(3, 2, 2, edge).shellLabel).toBe(true);
    expect(launchLayout(3, 2, 2, edge - 1).shellLabel).toBe(false);
    expect(launchLayout(3, 1, 2, edge - 1).shellLabel).toBe(true);
    expect(launchLayout(3, 2, 2).shellLabel).toBe(true);
  });
});

describe("gridColumn", () => {
  it("시작 / span n", () => {
    expect(gridColumn(at(1, 1, 2))).toBe("1 / span 2");
    expect(gridColumn(at(2, 4))).toBe("4 / span 1");
  });
});

describe("rowTemplate", () => {
  it("글자 칸 열 + 아이콘 열(없으면 글자 칸만)", () => {
    expect(rowTemplate(rowOf(1, 2))).toBe("repeat(1, minmax(0, 1fr)) repeat(2, 52px)");
    expect(rowTemplate(rowOf(1, 0))).toBe("repeat(1, minmax(0, 1fr))");
  });
});
