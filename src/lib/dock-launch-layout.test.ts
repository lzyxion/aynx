import { describe, expect, it } from "vitest";
import { AI_BADGE_CELL_MIN, AI_LABEL_CELL_MIN, DEFAULT_TEXT_WIDTH, gridColumn, gridTemplate, launchLayout } from "./dock-launch-layout";

const at = (row: number, col: number, span = 1) => ({ row, col, span });

describe("launchLayout", () => {
  it("AI 둘 · 아이콘 넷 — 목업 E 그대로(셸 1줄 두 열 · AI 2줄 한 칸씩 · 아이콘 2×2)", () => {
    const l = launchLayout(2, 4);
    expect(l.shell).toEqual(at(1, 1, 2));
    expect(l.ais).toEqual([at(2, 1), at(2, 2)]);
    expect(l.icons).toEqual([at(1, 3), at(1, 4), at(2, 3), at(2, 4)]);
    expect(l.rows).toBe(2);
  });

  it("AI 하나 — 마지막 줄의 외톨이는 두 열을 쓴다", () => {
    const l = launchLayout(1, 4);
    expect(l.ais).toEqual([at(2, 1, 2)]);
    expect(l.rows).toBe(2);
  });

  it("AI 셋 · 폭을 모름 — 3줄의 외톨이가 두 열 · 아이콘은 두 줄에서 끝나고 3줄 아이콘 자리는 빈다", () => {
    const l = launchLayout(3, 4);
    expect(l.ais).toEqual([at(2, 1), at(2, 2), at(3, 1, 2)]);
    expect(l.icons.at(-1)).toEqual(at(2, 4));
    expect(l.rows).toBe(3);
  });

  it("AI 0 — 셸 한 줄 · 아이콘이 줄 수를 정한다(2줄 글자 칸은 빈다)", () => {
    const l = launchLayout(0, 4);
    expect(l.ais).toEqual([]);
    expect(l.rows).toBe(2);
  });

  it("잠자기 방지가 없는 OS(아이콘 셋) — 2줄 끝 자리가 빈다", () => {
    const l = launchLayout(2, 3);
    expect(l.icons).toEqual([at(1, 3), at(1, 4), at(2, 3)]);
    expect(l.rows).toBe(2);
  });

  it("AI 넷 — 짝이 맞으면 외톨이가 없다", () => {
    const l = launchLayout(4, 4);
    expect(l.ais.every((c) => c.span === 1)).toBe(true);
    expect(l.ais.at(-1)).toEqual(at(3, 2));
    expect(l.rows).toBe(3);
  });

  it("아이콘 0 · 음수 · 소수는 0 으로 친다", () => {
    expect(launchLayout(-1, 0)).toEqual({ shell: at(1, 1, 2), ais: [], icons: [], rows: 1, textCols: 2, aiMode: "wrap", aiLabels: true });
  });

  it("AI 셋 · 기본 독 폭 — 한 줄 · 같은 폭 · 이름 없이 배지만 · 두 줄", () => {
    const l = launchLayout(3, 4, DEFAULT_TEXT_WIDTH);
    expect(DEFAULT_TEXT_WIDTH).toBe(238);
    expect([l.aiMode, l.aiLabels, l.textCols]).toEqual(["row", false, 6]);
    expect(l.shell).toEqual(at(1, 1, 6));
    expect(l.ais).toEqual([at(2, 1, 2), at(2, 3, 2), at(2, 5, 2)]);
    expect(l.icons).toEqual([at(1, 7), at(1, 8), at(2, 7), at(2, 8)]);
    expect(l.rows).toBe(2);
  });

  it("AI 셋 · 넓은 독 — 모든 칸이 이름 폭이면 이름을 보인다(경계 포함)", () => {
    const edge = AI_LABEL_CELL_MIN * 3 + 12;
    expect(launchLayout(3, 4, edge).aiLabels).toBe(true);
    expect(launchLayout(3, 4, edge - 1).aiLabels).toBe(false);
    expect(launchLayout(3, 4, edge - 1).aiMode).toBe("row");
  });

  it("AI 셋 · 아주 좁은 독 — 배지도 안 들어가면 예전처럼 한 줄에 둘", () => {
    const edge = AI_BADGE_CELL_MIN * 3 + 12;
    expect(launchLayout(3, 4, edge).aiMode).toBe("row");
    const l = launchLayout(3, 4, edge - 1);
    expect(l).toEqual(launchLayout(3, 4));
    expect([l.aiMode, l.aiLabels, l.rows]).toEqual(["wrap", true, 3]);
  });

  it("AI 둘 이하 · 설치 칸 — 폭과 관계없이 예전 그대로", () => {
    for (const n of [0, 1, 2]) {
      for (const w of [0, 60, DEFAULT_TEXT_WIDTH, 2000]) expect(launchLayout(n, 4, w)).toEqual(launchLayout(n, 4));
    }
  });

  it("AI 넷 · 넓은 독 — 한 줄에 넷(글자 칸 자리 4열)", () => {
    const l = launchLayout(4, 4, 1000);
    expect([l.aiMode, l.textCols, l.rows]).toEqual(["row", 4, 2]);
    expect(l.ais.map((c) => c.col)).toEqual([1, 2, 3, 4]);
  });
});

describe("gridColumn", () => {
  it("시작 / span n", () => {
    expect(gridColumn(at(1, 1, 2))).toBe("1 / span 2");
    expect(gridColumn(at(2, 4))).toBe("4 / span 1");
  });
});

describe("gridTemplate", () => {
  it("글자 칸 자리 열 수 + 아이콘 두 열", () => {
    expect(gridTemplate(launchLayout(2, 4))).toBe("repeat(2, minmax(0, 1fr)) 52px 52px");
    expect(gridTemplate(launchLayout(3, 4, DEFAULT_TEXT_WIDTH))).toBe("repeat(6, minmax(0, 1fr)) 52px 52px");
  });
});
