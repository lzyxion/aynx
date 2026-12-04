import { describe, expect, it } from "vitest";
import { scriptTxWrap, txVerbOf } from "./tx-verb";

describe("txVerbOf — 트랜잭션 제어 문장 하나", () => {
  it("수식어 없는 BEGIN · START TRANSACTION → 시작", () => {
    for (const s of ["BEGIN", "begin;", "  Begin Work ; ", "BEGIN TRANSACTION", "START TRANSACTION;", "start   transaction"]) {
      expect(txVerbOf(s, "postgres"), s).toBe("begin");
    }
    expect(txVerbOf("BEGIN", "sqlite")).toBe("begin");
    expect(txVerbOf("START TRANSACTION", "mysql")).toBe("begin");
  });

  it("COMMIT · COMMIT WORK · END(PG · SQLite) → 커밋", () => {
    expect(txVerbOf("commit;", "mysql")).toBe("commit");
    expect(txVerbOf("COMMIT WORK", "postgres")).toBe("commit");
    expect(txVerbOf("end;", "postgres")).toBe("commit");
    expect(txVerbOf("END TRANSACTION", "sqlite")).toBe("commit");
    expect(txVerbOf("END", "mysql")).toBeNull();
  });

  it("ROLLBACK · ROLLBACK WORK · ABORT(PG) → 되돌리기", () => {
    expect(txVerbOf("rollback", "sqlite")).toBe("rollback");
    expect(txVerbOf("ROLLBACK WORK;", "mysql")).toBe("rollback");
    expect(txVerbOf("abort", "postgres")).toBe("rollback");
    expect(txVerbOf("abort", "mysql")).toBeNull();
  });

  it("주석 · 대소문자 · 끝 세미콜론을 견딘다", () => {
    expect(txVerbOf("-- 열기\nbegin; -- 끝", "postgres")).toBe("begin");
    expect(txVerbOf("/* a */ COMMIT /* b */ ;", "sqlite")).toBe("commit");
    expect(txVerbOf("# 주석\nrollback;", "mysql")).toBe("rollback");
    expect(txVerbOf("BEGIN /* x */ WORK", "postgres")).toBe("begin");
  });

  it("수식어가 붙은 것 · 세이브포인트 · 다른 문장 · 여러 문장은 아니다", () => {
    for (const s of [
      "BEGIN ISOLATION LEVEL SERIALIZABLE",
      "START TRANSACTION READ ONLY",
      "BEGIN IMMEDIATE",
      "COMMIT AND CHAIN",
      "ROLLBACK TO sp1",
      "ROLLBACK TO SAVEPOINT sp1",
      "SAVEPOINT sp1",
      "RELEASE sp1",
      "SELECT 1",
      "BEGIN; COMMIT",
      "",
      "-- 주석만",
    ]) {
      expect(txVerbOf(s, "postgres"), s).toBeNull();
    }
  });
});

describe("scriptTxWrap — 스크립트를 감싼 BEGIN · COMMIT", () => {
  it("앞 BEGIN 류 · 끝 COMMIT 류가 둘 다 있으면 그 사이 범위", () => {
    const s = "begin;\nUPDATE t SET a = 1;\nDELETE FROM u;\ncommit;";
    const w = scriptTxWrap(s, "postgres")!;
    expect(s.slice(w.from, w.to)).toBe("\nUPDATE t SET a = 1;\nDELETE FROM u;\n");
    const m = "START TRANSACTION; INSERT INTO t VALUES (1); COMMIT WORK";
    const wm = scriptTxWrap(m, "mysql")!;
    expect(m.slice(wm.from, wm.to).trim()).toBe("INSERT INTO t VALUES (1);");
  });

  it("BEGIN; COMMIT; 뿐이면 빈 범위", () => {
    const s = "BEGIN; COMMIT;";
    const w = scriptTxWrap(s, "sqlite")!;
    expect(s.slice(w.from, w.to).trim()).toBe("");
  });

  it("한쪽만 있거나 끝이 ROLLBACK 이거나 문장이 하나면 떼지 않는다", () => {
    expect(scriptTxWrap("BEGIN; UPDATE t SET a = 1;", "postgres")).toBeNull();
    expect(scriptTxWrap("UPDATE t SET a = 1; COMMIT;", "postgres")).toBeNull();
    expect(scriptTxWrap("BEGIN; UPDATE t SET a = 1; ROLLBACK;", "postgres")).toBeNull();
    expect(scriptTxWrap("BEGIN ISOLATION LEVEL SERIALIZABLE; UPDATE t SET a = 1; COMMIT;", "postgres")).toBeNull();
    expect(scriptTxWrap("BEGIN", "postgres")).toBeNull();
  });
});
