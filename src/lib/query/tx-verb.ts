/**
 * 사람이 친 트랜잭션 제어 문장을 앱의 트랜잭션 작업으로 바꿔 읽는다 — 서버 가드는 이 문장들을 계속 거절하므로 화면이 보내기 전에 가른다.
 * 원격 웹 창도 같은 화면 코드라 여기 하나로 충분하다.
 * - 수식어가 없는 것만 바꾼다(`BEGIN ISOLATION LEVEL …` · `START TRANSACTION READ ONLY` · SQLite `BEGIN IMMEDIATE` 는 앱 작업이
 *   지키지 못하는 뜻이라 `null` — 서버 가드가 거절한다). `SAVEPOINT` · `ROLLBACK TO` · `RELEASE` 도 `null` 이다.
 * - 낱말은 방언의 렉서(`statement-at`)로 가른 문장 하나 안에서 주석을 걷고 읽는다 — 대소문자 · 끝 `;` · 앞뒤 공백 · 주석을 견딘다.
 */
import { splitStatements } from "./statement-at";
import type { DbDialect } from "./query-backend";

export type TxVerb = "begin" | "commit" | "rollback";

function words(sql: string, dialect: DbDialect): string[] {
  let s = sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
  if (dialect === "mysql") s = s.replace(/#[^\n]*/g, " ");
  return s.trim().split(/\s+/).filter(Boolean).map((w) => w.toUpperCase());
}

function verbOf(sql: string, dialect: DbDialect): TxVerb | null {
  const w = words(sql, dialect);
  if (w.length === 0 || w.length > 2) return null;
  const [a, b] = w;
  const plain = b === undefined || b === "WORK" || b === "TRANSACTION";
  if (a === "START") return b === "TRANSACTION" ? "begin" : null;
  if (!plain) return null;
  if (a === "BEGIN") return "begin";
  if (a === "COMMIT" || (a === "END" && dialect !== "mysql")) return "commit";
  if (a === "ROLLBACK" || (a === "ABORT" && dialect === "postgres")) return "rollback";
  return null;
}

/** 글 전체가 트랜잭션 제어 문장 하나일 때만 그 뜻 */
export function txVerbOf(text: string, dialect: DbDialect): TxVerb | null {
  const all = splitStatements(text, dialect);
  if (all.length !== 1) return null;
  return verbOf(text.slice(all[0].start, all[0].end), dialect);
}

/**
 * 스크립트의 맨 앞 `BEGIN` 류와 맨 끝 `COMMIT` 류를 뗀 나머지 범위(`text` 안 `[from, to)`) — 둘 다 있을 때만. 스크립트는 이미 한
 * 트랜잭션이라 감싼 문장이 뜻을 더하지 않는다. 한쪽만 있으면 `null`(서버 가드가 거절한다).
 */
export function scriptTxWrap(text: string, dialect: DbDialect): { from: number; to: number } | null {
  const all = splitStatements(text, dialect);
  if (all.length < 2) return null;
  const first = all[0];
  const last = all[all.length - 1];
  if (verbOf(text.slice(first.start, first.end), dialect) !== "begin") return null;
  if (verbOf(text.slice(last.start, last.end), dialect) !== "commit") return null;
  return { from: first.close, to: last.start };
}
