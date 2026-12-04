import { describe, expect, it } from "vitest";
import {
  NO_EDITS,
  applyVerdict,
  cellEditable,
  cellInputText,
  cutSet,
  editBlock,
  editCounts,
  editKey,
  editScript,
  editStatements,
  keyIndexes,
  remapEdits,
  rowKeyLiterals,
  sameValue,
  withEdit,
  withSentValues,
  withoutEdit,
  type EditGrid,
} from "./cell-edit";
import type { DbColumn, DbQueryResult, DbScriptResult } from "./query-backend";

const cols: DbColumn[] = [
  { name: "id", type: "int8" },
  { name: "name", type: "text" },
  { name: "memo", type: "text" },
  { name: "blob", type: "bytea" },
];
const rows = [
  ["9007199254740993", "Kim", null, { $bytes: 2, hex: "abcd" }],
  [2, "Lee", "x", null],
  [null, "nokey", "y", null],
];
const g = (over: Partial<EditGrid> = {}): EditGrid => ({ dialect: "postgres", columns: cols, rows, keyIdx: [0], cut: new Set(), ...over });

describe("모은 변경", () => {
  it("편집 칸의 처음 글 — NULL 은 빈 칸, 참거짓은 true/false", () => {
    expect(cellInputText(null)).toBe("");
    expect(cellInputText(true)).toBe("true");
    expect(cellInputText(12.5)).toBe("12.5");
  });

  it("원래 값으로 돌아오면 바뀐 표시가 걷힌다", () => {
    let e = withEdit(NO_EDITS, 1, 1, "Lee", "Park");
    expect(e.get(editKey(1, 1))).toEqual({ r: 1, c: 1, value: "Park" });
    e = withEdit(e, 1, 1, "Lee", "Lee");
    expect(e.size).toBe(0);
    expect(sameValue(2, "2")).toBe(true);
  });

  it("빈 글은 빈 문자열이고 NULL 과 다르다", () => {
    expect(sameValue(null, "")).toBe(false);
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue("", null)).toBe(false);
    expect(withEdit(NO_EDITS, 0, 2, null, "").size).toBe(1);
  });

  it("개수 · 행 수 · 하나 되돌리기", () => {
    let e = withEdit(NO_EDITS, 0, 1, "Kim", "A");
    e = withEdit(e, 0, 2, null, null);
    expect(e.size).toBe(1); // NULL → NULL 은 바뀐 것이 아니다
    e = withEdit(e, 1, 2, "x", null);
    expect(editCounts(e)).toEqual({ cells: 2, rows: 2 });
    expect(editCounts(withoutEdit(e, 1, 2))).toEqual({ cells: 1, rows: 1 });
    expect(withoutEdit(e, 5, 5)).toBe(e);
  });
});

describe("편집할 수 있나", () => {
  const base = { kind: "table", remote: false, rowEdit: true, writable: true, keys: ["id"], columns: cols };
  it("원격 · 옛 서버 · 읽기 전용 · 뷰 · 키 모름 · 키 없음 · 키 컬럼 빠짐 차례", () => {
    expect(editBlock(base)).toBeNull();
    expect(editBlock({ ...base, remote: true })).toBe("remote");
    expect(editBlock({ ...base, rowEdit: false })).toBe("outdated");
    expect(editBlock({ ...base, writable: false })).toBe("readOnly");
    expect(editBlock({ ...base, kind: "view", keys: [] })).toBe("view");
    expect(editBlock({ ...base, kind: "matview" })).toBe("view");
    expect(editBlock({ ...base, keys: null })).toBe("loading");
    expect(editBlock({ ...base, keys: [] })).toBe("noKey");
    expect(editBlock({ ...base, keys: ["id", "tenant"] })).toBe("keyColumns");
  });

  it("키 열 번호 — 없거나 이름이 겹치면 null", () => {
    expect(keyIndexes(cols, ["name", "id"])).toEqual([1, 0]);
    expect(keyIndexes(cols, ["nope"])).toBeNull();
    expect(keyIndexes([...cols, { name: "id", type: "int8" }], ["id"])).toBeNull();
  });

  it("잘린 칸 · 바이트 칸 · 키가 NULL 인 행은 편집하지 않는다", () => {
    const cut = cutSet({ cutCells: [[1, 2]] });
    expect(cellEditable(g({ cut }), 1, 2)).toBe(false);
    expect(cellEditable(g({ cut }), 1, 1)).toBe(true);
    expect(cellEditable(g(), 0, 3)).toBe(false);
    expect(cellEditable(g(), 2, 1)).toBe(false);
    expect(cellEditable(g(), 9, 0)).toBe(false);
  });

  it("키 칸이 잘렸으면 그 행을 짚지 않는다", () => {
    expect(rowKeyLiterals(g({ cut: new Set([editKey(1, 0)]) }), 1)).toBeNull();
    expect(rowKeyLiterals(g(), 0)).toEqual(["9007199254740993"]);
  });
});

describe("문장", () => {
  it("행마다 UPDATE 하나 · 기본 키로만 · 큰 정수는 따옴표 없이", () => {
    let e = withEdit(NO_EDITS, 1, 2, "x", "it's");
    e = withEdit(e, 0, 2, null, "a\\b");
    e = withEdit(e, 0, 1, "Kim", null);
    const s = editStatements(g(), "public", "t", e);
    expect(s).toEqual([
      { r: 0, sql: `UPDATE "public"."t" SET "name" = NULL, "memo" = E'a\\\\b' WHERE "id" = 9007199254740993` },
      { r: 1, sql: `UPDATE "public"."t" SET "memo" = 'it''s' WHERE "id" = 2` },
    ]);
    expect(editScript(s)).toBe(`${s[0].sql};\n${s[1].sql};`);
  });

  it("MySQL 은 백틱 · 백슬래시는 16진 · 겹친 키는 AND", () => {
    const my = g({ dialect: "mysql", keyIdx: [0, 1] });
    const s = editStatements(my, "shop", "t", withEdit(NO_EDITS, 1, 2, "x", "c:\\dir"));
    expect(s[0].sql).toBe("UPDATE `shop`.`t` SET `memo` = _utf8mb4 X'633A5C646972' WHERE `id` = 2 AND `name` = 'Lee'");
  });

  it("키 칸을 고쳐도 WHERE 는 처음 값", () => {
    const s = editStatements(g(), null, "t", withEdit(NO_EDITS, 1, 0, 2, "20"));
    expect(s[0].sql).toBe(`UPDATE "t" SET "id" = '20' WHERE "id" = 2`);
  });

  it("짚을 수 없는 행은 건너뛴다", () => {
    expect(editStatements(g(), null, "t", withEdit(NO_EDITS, 2, 1, "nokey", "z"))).toEqual([]);
  });

  it("보낸 값을 행에 넣는다(수동 커밋) — 원래 결과는 그대로", () => {
    const res: DbQueryResult = { columns: cols, rows: rows.map((r) => r.slice()), truncated: false, elapsedMs: 1 } as DbQueryResult;
    const next = withSentValues(res, withEdit(NO_EDITS, 1, 1, "Lee", "Park"));
    expect(next.rows[1][1]).toBe("Park");
    expect(res.rows[1][1]).toBe("Lee");
  });
});

describe("다시 읽은 뒤 옮기기", () => {
  it("키 값으로 행을 다시 찾고, 못 찾으면 버린다", () => {
    const e = withEdit(withEdit(NO_EDITS, 1, 1, "Lee", "Park"), 0, 2, null, "m");
    const after = g({ rows: [[2, "Lee", "x", null], [7, "New", null, null]] });
    const moved = remapEdits(g(), after, e);
    expect([...moved.values()]).toEqual([{ r: 0, c: 1, value: "Park" }]);
  });

  it("새 값이 이미 그 값이면 바뀐 것이 아니다", () => {
    const after = g({ rows: [[2, "Park", "x", null]] });
    expect(remapEdits(g(), after, withEdit(NO_EDITS, 1, 1, "Lee", "Park")).size).toBe(0);
  });
});

describe("서버 답 읽기", () => {
  const stmts = [
    { r: 3, sql: "UPDATE a" },
    { r: 7, sql: "UPDATE b" },
  ];
  const res = (o: Partial<DbScriptResult>): DbScriptResult => ({ outcome: "committed", total: 2, results: [], elapsedMs: 1, ...o });

  it("자동 커밋 성공 · 수동 커밋(열린 작업 안)", () => {
    expect(applyVerdict(res({}), stmts, "x")).toEqual({ kind: "done", committed: true });
    expect(applyVerdict(res({ outcome: "work" }), stmts, "x")).toEqual({ kind: "done", committed: false });
  });

  it("정확히 한 행이 아니면 묶음 전체를 되돌렸다 — 문제였던 행을 짚는다", () => {
    const failed = { index: 1, start: 1, end: 2, message: "rowCount" };
    expect(applyVerdict(res({ outcome: "rolledBack", reason: "rowCount", failed }), stmts, "x")).toEqual({
      kind: "failed",
      row: 7,
      message: "rowCount",
      workGone: false,
    });
    // 수동 커밋에서 앞 작업이 있으면 savepoint 로 이번 묶음만 — 작업은 남는다
    expect(applyVerdict(res({ outcome: "work", reason: "rowCount", failed }), stmts, "x")).toMatchObject({ kind: "failed", row: 7, workGone: false });
  });

  it("작업까지 끝났으면 workGone · 모르면 unknown", () => {
    expect(applyVerdict(res({ outcome: "workEnded", message: "gone" }), stmts, "x")).toEqual({ kind: "failed", row: null, message: "gone", workGone: true });
    expect(applyVerdict(res({ outcome: "unknown" }), stmts, "fallback")).toEqual({ kind: "unknown", message: "fallback" });
  });
});
