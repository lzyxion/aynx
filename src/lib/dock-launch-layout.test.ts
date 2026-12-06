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
/** AI 칸 자리 폭이 `w` 인 줄 폭(아래 아이콘 둘) */
const forAi = (w: number) => w + 2 * SLOT;

describe("launchLayout", () => {
  it("AI 둘 · 위 아이콘 셋 · 아래 둘 — 1줄 셸 + 셋, 2줄 AI 둘 + 둘", () => {
    const l = launchLayout(2, 3, 2);
    expect(l.ais).toEqual([at(2, 1), at(2, 2)]);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(1, 4), at(2, 3), at(2, 4)]);
    expect(l.rows).toEqual([rowOf(1, 3), rowOf(2, 2)]);
  });

  it("AI 하나 — 외톨이는 두 열을 쓴다", () => {
    const l = launchLayout(1, 3, 2);
    expect(l.ais).toEqual([at(2, 1, 2)]);
    expect(l.rows).toHaveLength(2);
  });

  it("AI 셋 · 폭을 모름 — 3줄의 외톨이가 두 열 · 3줄도 2줄 꼴이라 아이콘 자리가 빈다", () => {
    const l = launchLayout(3, 3, 2);
    expect(l.ais).toEqual([at(2, 1), at(2, 2), at(3, 1, 2)]);
    expect(l.icons.at(-1)).toEqual(at(2, 4));
    expect(l.rows).toEqual([rowOf(1, 3), rowOf(2, 2), rowOf(2, 2)]);
  });

  it("AI 0 — 2줄은 아래 아이콘만(글자 칸 자리는 빈다)", () => {
    const l = launchLayout(0, 3, 2);
    expect(l.ais).toEqual([]);
    expect(l.icons.slice(3)).toEqual([at(2, 3), at(2, 4)]);
    expect(l.rows).toHaveLength(2);
  });

  it("위 아이콘이 빠지면(원격 창 · 잠자기 방지 없는 OS) 1줄 아이콘 열만 준다 — AI 칸 자리는 그대로", () => {
    const l = launchLayout(3, 2, 2, DEFAULT_ROW_WIDTH);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(2, 4), at(2, 5)]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(3, 2)]);
    for (const top of [0, 1, 3]) {
      const o = launchLayout(3, top, 2, DEFAULT_ROW_WIDTH);
      expect([o.ais, o.rows.slice(1), o.aiMode, o.aiLabels]).toEqual([l.ais, l.rows.slice(1), l.aiMode, l.aiLabels]);
    }
  });

  it("AI 넷 — 짝이 맞으면 외톨이가 없다", () => {
    const l = launchLayout(4, 3, 2);
    expect(l.ais.every((c) => c.span === 1)).toBe(true);
    expect(l.ais.at(-1)).toEqual(at(3, 2));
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
    expect(launchLayout(2.7, 3.9, 2.2)).toEqual(launchLayout(2, 3, 2));
  });

  it("아이콘은 줄마다 끝 열에 붙는다 — 줄끼리 오른쪽 끝이 맞는다", () => {
    for (const [ai, w] of [[0, undefined], [2, undefined], [3, undefined], [3, DEFAULT_ROW_WIDTH], [5, 1000], [3, 194]] as const) {
      const l = launchLayout(ai, 3, 2, w);
      for (const r of [1, 2]) {
        const cols = l.icons.filter((c) => c.row === r).map((c) => c.col);
        const shape = l.rows[r - 1];
        expect(cols).toEqual(Array.from({ length: shape.iconCols }, (_, j) => shape.textCols + 1 + j));
      }
    }
  });

  it("AI 셋 · 기본 독 폭 — 두 줄 · 2줄 한 줄에 같은 폭 · AI 는 배지만 · 셸은 이름", () => {
    expect(DEFAULT_ROW_WIDTH).toBe(354);
    const l = launchLayout(3, 3, 2, DEFAULT_ROW_WIDTH);
    expect([l.aiMode, l.aiLabels, l.shellLabel]).toEqual(["row", false, true]);
    expect(l.ais).toEqual([at(2, 1), at(2, 2), at(2, 3)]);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(1, 4), at(2, 4), at(2, 5)]);
    expect(l.rows).toEqual([rowOf(1, 3), rowOf(3, 2)]);
  });

  it("AI 셋 · 넓은 독 — AI 칸 자리(줄 폭 − 아래 아이콘)의 모든 칸이 이름 폭이면 이름을 보인다(경계 포함)", () => {
    const edge = forAi(AI_LABEL_CELL_MIN * 3 + 12);
    expect(launchLayout(3, 3, 2, edge).aiLabels).toBe(true);
    expect(launchLayout(3, 3, 2, edge - 1).aiLabels).toBe(false);
    expect(launchLayout(3, 3, 2, edge - 1).aiMode).toBe("row");
  });

  it("AI 셋 · 아주 좁은 독 — 배지도 안 들어가면 한 줄에 둘(둘 칸이 좁으니 배지만)", () => {
    const edge = forAi(AI_BADGE_CELL_MIN * 3 + 12);
    expect(launchLayout(3, 3, 2, edge).aiMode).toBe("row");
    const l = launchLayout(3, 3, 2, edge - 1);
    const unknown = launchLayout(3, 3, 2);
    expect([l.ais, l.rows, l.aiMode, l.aiLabels]).toEqual([unknown.ais, unknown.rows, "wrap", false]);
  });

  it("한 줄에 둘(wrap) — 둘 칸이 하한보다 좁으면 외톨이 칸까지 모든 AI 칸이 배지만(경계 포함)", () => {
    const pairEdge = forAi(NAME_CELL_MIN * 2 + 6);
    expect(launchLayout(2, 3, 2, pairEdge).aiLabels).toBe(true);
    expect(launchLayout(2, 3, 2, pairEdge - 1).aiLabels).toBe(false);
    expect(launchLayout(2, 3, 2, DEFAULT_ROW_WIDTH).aiLabels).toBe(true);
    // AI 하나(외톨이 칸뿐) · 설치 칸은 그 칸 폭으로 — 좁은 독이라 쌓은 배치다
    expect(launchLayout(1, 3, 2, forAi(NAME_CELL_MIN)).aiLabels).toBe(true);
    expect(launchLayout(1, 3, 2, forAi(NAME_CELL_MIN) - 1).aiLabels).toBe(false);
  });

  it("AI 둘 이하 · 설치 칸 — AI 자리는 폭과 관계없다(아이콘은 좁으면 쌓는다 · 이름은 칸 폭을 따른다)", () => {
    for (const n of [0, 1, 2]) {
      const base = launchLayout(n, 3, 2);
      for (const w of [0, 60, 194, DEFAULT_ROW_WIDTH, 2000]) {
        const l = launchLayout(n, 3, 2, w);
        expect([l.ais, l.aiMode]).toEqual([base.ais, base.aiMode]);
        if (!l.stacked) expect([l.icons, l.rows]).toEqual([base.icons, base.rows]);
      }
    }
  });

  it("AI 넷 · 넓은 독 — 2줄 한 줄에 넷", () => {
    const l = launchLayout(4, 3, 2, 1000);
    expect([l.aiMode, l.rows]).toEqual(["row", [rowOf(1, 3), rowOf(4, 2)]]);
    expect(l.ais.map((c) => c.col)).toEqual([1, 2, 3, 4]);
    expect(l.icons.slice(3)).toEqual([at(2, 5), at(2, 6)]);
  });

  it("좁은 독 — 셸 칸이 아이콘 칸(52)보다 좁아지면 아이콘을 두 열로 쌓는다(경계 포함)", () => {
    const edge = 52 + 3 * SLOT;
    expect(launchLayout(3, 3, 2, edge).stacked).toBe(false);
    expect(launchLayout(3, 3, 2, edge - 1).stacked).toBe(true);
    // 원격 창(위 아이콘 둘)은 최소 독 폭(220 → 줄 194)에서도 쌓지 않는다
    expect(launchLayout(3, 2, 2, 194).stacked).toBe(false);
    expect(launchLayout(3, 3, 2).stacked).toBe(false);
  });

  it("최소 독 폭(220 → 줄 194) · AI 셋 — 아이콘 2×3 · 셸 · AI 칸 자리 = 줄 − 두 열 · 세 줄", () => {
    const l = launchLayout(3, 3, 2, 194);
    expect([l.stacked, l.aiMode, l.aiLabels, l.shellLabel]).toEqual([true, "wrap", false, false]);
    expect(l.rows).toEqual([rowOf(1, 2), rowOf(2, 2), rowOf(2, 2)]);
    expect(l.ais).toEqual([at(2, 1), at(2, 2), at(3, 1, 2)]);
    expect(l.icons).toEqual([at(1, 2), at(1, 3), at(2, 3), at(2, 4), at(3, 3)]);
  });

  it("쌓은 배치 · AI 0 — 아이콘이 줄 수를 정한다", () => {
    const l = launchLayout(0, 3, 2, 194);
    expect(l.rows).toHaveLength(3);
    expect(l.icons.map((c) => c.row)).toEqual([1, 1, 2, 2, 3]);
  });

  it("셸 이름 — 셸 칸(줄 폭 − 위 아이콘 몫)이 하한 이상일 때만 · 폭을 모르면 보인다", () => {
    const edge = NAME_CELL_MIN + 3 * SLOT;
    expect(launchLayout(3, 3, 2, edge).shellLabel).toBe(true);
    expect(launchLayout(3, 3, 2, edge - 1).shellLabel).toBe(false);
    expect(launchLayout(3, 2, 2, edge - 1).shellLabel).toBe(true);
    expect(launchLayout(3, 3, 2).shellLabel).toBe(true);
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
    expect(rowTemplate(rowOf(1, 3))).toBe("repeat(1, minmax(0, 1fr)) repeat(3, 52px)");
    expect(rowTemplate(rowOf(3, 2))).toBe("repeat(3, minmax(0, 1fr)) repeat(2, 52px)");
    expect(rowTemplate(rowOf(1, 0))).toBe("repeat(1, minmax(0, 1fr))");
  });
});
