/** 늘 인용한다 — "인용이 필요한가" 를 판정하는 규칙(엔진마다 다른 예약어 표)을 두지 않는다 */
import type { DbDialect } from "./query-backend";

export function quoteIdent(name: string, dialect: DbDialect): string {
  if (dialect === "mysql") return "`" + name.replaceAll("`", "``") + "`";
  return '"' + name.replaceAll('"', '""') + '"';
}

export function qualifiedName(dialect: DbDialect, schema: string | null, table: string): string {
  const t = quoteIdent(table, dialect);
  if (!schema || (dialect === "sqlite" && schema === "main")) return t;
  return `${quoteIdent(schema, dialect)}.${t}`;
}

export const PEEK_LIMIT = 100;

export function selectStarSql(dialect: DbDialect, schema: string | null, table: string): string {
  return `SELECT * FROM ${qualifiedName(dialect, schema, table)} LIMIT ${PEEK_LIMIT};`;
}

/**
 * 문자열 리터럴 — 서버 설정과 상관없이 바이트 그대로 들어가는 꼴만 쓴다.
 * - 백슬래시가 없으면 `'…'`(안의 `'` 는 겹친다) — 세 엔진 모두 이스케이프 없이 읽는다.
 * - PG 에 백슬래시가 있으면 `E'…'`(백슬래시도 겹친다) — `standard_conforming_strings` 가 어느 쪽이든 같다.
 * - MySQL 에 백슬래시가 있으면 `_utf8mb4 X'…'` — `NO_BACKSLASH_ESCAPES` 가 켜졌든 아니든 같은 바이트이고, 서버 가드가 "설정에 따라
 *   문장 경계가 달라진다" 로 거절하지도 않는다.
 * - SQLite 는 백슬래시가 이스케이프가 아니다.
 */
export function sqlStringLiteral(dialect: DbDialect, s: string): string {
  const quoted = (body: string) => `'${body.replaceAll("'", "''")}'`;
  if (!s.includes("\\") || dialect === "sqlite") return quoted(s);
  if (dialect === "postgres") return `E${quoted(s.replaceAll("\\", "\\\\"))}`;
  let hex = "";
  for (const b of new TextEncoder().encode(s)) hex += b.toString(16).padStart(2, "0").toUpperCase();
  return `_utf8mb4 X'${hex}'`;
}

/** 정수 · 고정 소수 형 — 엔진의 형 이름 첫 낱말로(PG `int8` · MySQL `bigint unsigned` · SQLite 저장 종류 `integer`) */
const EXACT_NUMBER = /^(tinyint|smallint|mediumint|int|integer|bigint|int2|int4|int8|serial|smallserial|bigserial|serial2|serial4|serial8|decimal|numeric|oid)\b/i;
const EXACT_TEXT = /^-?\d+(\.\d+)?$/;

/**
 * 칸 값 하나를 WHERE 에 놓을 리터럴로 — `null` 이면 짚을 수 없다(NULL · 바이트).
 * 큰 정수 · 고정 소수는 글자로 오는데(JS 안전 범위 밖 · PG numeric) 따옴표를 치면 MySQL 이 정수 열과 글자를 double 로 견줘 자리를 잃는다 —
 * 그 형의 열이면 따옴표 없이 쓴다.
 */
export function sqlKeyLiteral(dialect: DbDialect, c: unknown, type: string): string | null {
  if (c === null || c === undefined || typeof c === "object") return null;
  if (typeof c === "boolean") return dialect === "postgres" ? (c ? "true" : "false") : c ? "1" : "0";
  if (typeof c === "number") return Number.isFinite(c) ? String(c) : null;
  if (typeof c !== "string") return null;
  if (EXACT_NUMBER.test(type.trim()) && EXACT_TEXT.test(c)) return c;
  return sqlStringLiteral(dialect, c);
}
