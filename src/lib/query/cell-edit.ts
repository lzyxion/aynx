/**
 * 데이터 탭의 셀 직접 수정 — 바뀐 칸 모음 · 편집할 수 있나 · 보낼 `UPDATE` 문장 · 서버 답 읽기(순수).
 *
 * - 칸 열쇠는 지금 쪽의 `[행, 열]` 번호다 — 쪽 · 정렬 · WHERE 를 바꾸기 전에 묻고(`DataTab`) 보내거나 버리므로 다른 쪽의 행을 가리킬 일이 없다.
 * - 값은 사람이 친 **글자** 그대로 보내고 형 변환은 엔진에 맡긴다(따옴표 친 리터럴 → 컬럼 형). NULL 은 메뉴로만(`null`).
 * - 행은 **기본 키로만** 짚는다 — WHERE 의 키 값은 그 행의 처음 값(키 칸을 고쳤어도). 한 행 = 한 문장이고, 정확히 한 행에 닿았는지 · 묶음의
 *   원자성은 서버가 본다(`db_edit_apply`).
 */
import type { Cell, DbColumn, DbDialect, DbQueryResult, DbScriptResult } from "./query-backend";
import { qualifiedName, quoteIdent, sqlKeyLiteral, sqlStringLiteral } from "./sql-quote";

export interface CellEdit {
  r: number;
  c: number;
  /** `null` = NULL 로 */
  value: string | null;
}

export type CellEdits = ReadonlyMap<string, CellEdit>;
export const NO_EDITS: CellEdits = new Map();
export const editKey = (r: number, c: number): string => `${r}:${c}`;

/** 편집 칸에 처음 놓는 글 — NULL 은 빈 칸 */
export function cellInputText(c: Cell): string {
  if (c === null || typeof c === "object") return "";
  if (typeof c === "boolean") return c ? "true" : "false";
  return String(c);
}

/** 같으면 바뀐 표시를 걷는다 */
export function sameValue(original: Cell, value: string | null): boolean {
  if (value === null) return original === null;
  if (original === null || typeof original === "object") return false;
  return cellInputText(original) === value;
}

export function withEdit(edits: CellEdits, r: number, c: number, original: Cell, value: string | null): CellEdits {
  const k = editKey(r, c);
  const next = new Map(edits);
  if (sameValue(original, value)) next.delete(k);
  else next.set(k, { r, c, value });
  return next;
}

export function withoutEdit(edits: CellEdits, r: number, c: number): CellEdits {
  const k = editKey(r, c);
  if (!edits.has(k)) return edits;
  const next = new Map(edits);
  next.delete(k);
  return next;
}

export function editCounts(edits: CellEdits): { cells: number; rows: number } {
  return { cells: edits.size, rows: new Set([...edits.values()].map((e) => e.r)).size };
}

// ── 편집할 수 있나 ─────────────────────────────────────────────────────────

/** 띠로 알리는 까닭 — `remote` · `outdated` · `readOnly` · `loading` 은 띠 없이 조용히 끈다 */
export type EditBlock = "remote" | "outdated" | "readOnly" | "loading" | "view" | "noKey" | "keyColumns";
export const BANDED_BLOCKS: readonly EditBlock[] = ["view", "noKey", "keyColumns"];

export function editBlock(o: {
  kind: string;
  remote: boolean;
  /** 서버가 `db_edit_apply` 를 아는가(판 51 — `db_open` 의 `rowEdit`) */
  rowEdit: boolean;
  writable: boolean;
  /** 기본 키 컬럼(순번 차례) — 아직 못 읽었으면 `null` */
  keys: readonly string[] | null;
  columns: readonly DbColumn[];
}): EditBlock | null {
  if (o.remote) return "remote";
  if (!o.rowEdit) return "outdated";
  if (!o.writable) return "readOnly";
  if (o.kind === "view" || o.kind === "matview") return "view";
  if (o.keys === null) return "loading";
  if (o.keys.length === 0) return "noKey";
  if (o.keys.some((k) => !o.columns.some((c) => c.name === k))) return "keyColumns";
  return null;
}

/** 키 컬럼의 결과 열 번호(키 순번 차례) — 결과에 없거나 이름이 겹치면 `null` */
export function keyIndexes(columns: readonly DbColumn[], keys: readonly string[]): number[] | null {
  const out: number[] = [];
  for (const k of keys) {
    const hits = columns.flatMap((c, i) => (c.name === k ? [i] : []));
    if (hits.length !== 1) return null;
    out.push(hits[0]);
  }
  return out.length > 0 ? out : null;
}

/** 서버가 자른 칸(`cutCells`) — `"r:c"` */
export function cutSet(result: Pick<DbQueryResult, "cutCells">): ReadonlySet<string> {
  return new Set((result.cutCells ?? []).map(([r, c]) => editKey(r, c)));
}

export interface EditGrid {
  dialect: DbDialect;
  columns: readonly DbColumn[];
  rows: readonly (readonly Cell[])[];
  keyIdx: readonly number[];
  cut: ReadonlySet<string>;
}

/** 그 행의 키 리터럴들 — 키 칸이 NULL · 바이트 · 잘린 글이면 `null`(그 행은 편집하지 않는다) */
export function rowKeyLiterals(g: EditGrid, r: number): string[] | null {
  const row = g.rows[r];
  if (!row) return null;
  const out: string[] = [];
  for (const i of g.keyIdx) {
    if (g.cut.has(editKey(r, i))) return null;
    const lit = sqlKeyLiteral(g.dialect, row[i] ?? null, g.columns[i]?.type ?? "");
    if (lit === null) return null;
    out.push(lit);
  }
  return out;
}

/** 바이트 · 잘린 글은 상세 카드로만 — 짚을 수 없는 행도 */
export function cellEditable(g: EditGrid, r: number, c: number): boolean {
  const v = g.rows[r]?.[c];
  if (v === undefined || (v !== null && typeof v === "object")) return false;
  if (g.cut.has(editKey(r, c))) return false;
  return rowKeyLiterals(g, r) !== null;
}

// ── 문장 ──────────────────────────────────────────────────────────────────

export interface EditStatement {
  /** 이 쪽의 행 번호 */
  r: number;
  sql: string;
}

/** 행마다 한 문장 — 행 · 열 차례. 짚을 수 없는 행은 건너뛴다(화면이 애초에 편집을 막는다) */
export function editStatements(g: EditGrid, schema: string | null, table: string, edits: CellEdits): EditStatement[] {
  const byRow = new Map<number, CellEdit[]>();
  for (const e of edits.values()) byRow.set(e.r, [...(byRow.get(e.r) ?? []), e]);
  const target = qualifiedName(g.dialect, schema, table);
  const out: EditStatement[] = [];
  for (const r of [...byRow.keys()].sort((a, b) => a - b)) {
    const keys = rowKeyLiterals(g, r);
    const cells = byRow.get(r)!.filter((e) => g.columns[e.c]).sort((a, b) => a.c - b.c);
    if (!keys || cells.length === 0) continue;
    const set = cells
      .map((e) => `${quoteIdent(g.columns[e.c].name, g.dialect)} = ${e.value === null ? "NULL" : sqlStringLiteral(g.dialect, e.value)}`)
      .join(", ");
    const where = g.keyIdx.map((i, k) => `${quoteIdent(g.columns[i].name, g.dialect)} = ${keys[k]}`).join(" AND ");
    out.push({ r, sql: `UPDATE ${target} SET ${set} WHERE ${where}` });
  }
  return out;
}

/** [SQL 보기] 의 글 — 문장마다 `;` 로 끝낸다 */
export function editScript(stmts: readonly EditStatement[]): string {
  return stmts.map((s) => `${s.sql};`).join("\n");
}

/**
 * 다시 읽은 뒤 모은 변경을 새 행에 옮긴다 — 행은 **키 값**으로 다시 찾는다(그 사이 순서가 바뀌었을 수 있다). 찾지 못한 행 · 새 결과에서
 * 고칠 수 없는 칸의 변경은 버린다.
 */
export function remapEdits(before: EditGrid, after: EditGrid, edits: CellEdits): CellEdits {
  if (edits.size === 0) return edits;
  const rowOf = new Map<string, number>();
  for (let r = 0; r < after.rows.length; r++) {
    const k = rowKeyLiterals(after, r);
    if (k) rowOf.set(k.join("\u0000"), r);
  }
  const colOf = (c: number) => after.columns.findIndex((x) => x.name === before.columns[c]?.name);
  let next: CellEdits = NO_EDITS;
  for (const e of edits.values()) {
    const k = rowKeyLiterals(before, e.r);
    const r = k ? rowOf.get(k.join("\u0000")) : undefined;
    const c = colOf(e.c);
    if (r === undefined || c < 0 || !cellEditable(after, r, c)) continue;
    next = withEdit(next, r, c, after.rows[r][c] ?? null, e.value);
  }
  return next;
}

/** 표(`ResultGrid`)가 편집에 쓰는 문 — 칸 번호는 받은 결과의 `[행, 열]` 이다(그래서 표가 행을 스스로 정렬 · 거르는 동안은 끈다) */
export interface GridEditHooks {
  edits: CellEdits;
  /** 수동 커밋에서 보냈고 아직 커밋 전인 칸 — 띠만 남는다 */
  sent: CellEdits;
  /** 마지막 [적용] 에서 문제였던 행 */
  failedRow: number | null;
  canEdit(r: number, c: number): boolean;
  nullable(c: number): boolean;
  onedit(r: number, c: number, value: string | null): void;
  onrevert(r: number, c: number): void;
}

/** 보낸 값을 그 행에 넣는다(수동 커밋 — 다시 읽지 않고 그리드에 남긴다). 새 결과 */
export function withSentValues(result: DbQueryResult, edits: CellEdits): DbQueryResult {
  const rows = result.rows.map((row) => row.slice());
  for (const e of edits.values()) if (rows[e.r] && e.c < rows[e.r].length) rows[e.r][e.c] = e.value;
  return { ...result, rows };
}

// ── 서버 답 ───────────────────────────────────────────────────────────────

export type ApplyVerdict =
  /** `committed` = 자동 커밋 · 아니면 열린 작업에 들었다(커밋 전) */
  | { kind: "done"; committed: boolean }
  /** 아무것도 바뀌지 않았다 — 모은 변경은 그대로. `row` = 문제였던 행(모르면 `null`). `workGone` = 앞서 보낸(커밋 전) 작업까지 되돌려졌다 */
  | { kind: "failed"; row: number | null; message: string; workGone: boolean }
  /** 반영됐는지 모른다 — 다시 읽어 확인해야 한다 */
  | { kind: "unknown"; message: string };

export function applyVerdict(r: DbScriptResult, stmts: readonly EditStatement[], fallback: string): ApplyVerdict {
  const row = r.failed ? (stmts[r.failed.index]?.r ?? null) : null;
  const message = r.failed?.message ?? r.message ?? fallback;
  switch (r.outcome) {
    case "committed":
      return { kind: "done", committed: true };
    case "work":
      return r.reason || r.failed ? { kind: "failed", row, message, workGone: false } : { kind: "done", committed: false };
    case "rolledBack":
    case "workUndone":
    case "refused":
    case "readOnly":
      return { kind: "failed", row, message, workGone: false };
    case "workEnded":
      return { kind: "failed", row, message, workGone: true };
    default:
      return { kind: "unknown", message };
  }
}
