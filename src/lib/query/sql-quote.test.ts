import { describe, expect, it } from "vitest";
import { qualifiedName, quoteIdent, selectStarSql, sqlKeyLiteral, sqlStringLiteral } from "./sql-quote";

describe("식별자 인용 — 사투리별", () => {
  it("PG · SQLite 는 큰따옴표(안의 \" 는 겹친다), MySQL 은 백틱(안의 ` 는 겹친다)", () => {
    expect(quoteIdent("users", "postgres")).toBe('"users"');
    expect(quoteIdent('we"ird', "sqlite")).toBe('"we""ird"');
    expect(quoteIdent("order", "mysql")).toBe("`order`");
    expect(quoteIdent("a`b", "mysql")).toBe("`a``b`");
    expect(quoteIdent("사용자 목록", "postgres")).toBe('"사용자 목록"');
  });

  it("스키마.표 — SQLite 의 main 은 생략, 붙인 DB 는 앞에", () => {
    expect(qualifiedName("sqlite", "main", "t")).toBe('"t"');
    expect(qualifiedName("sqlite", "aux", "t")).toBe('"aux"."t"');
    expect(qualifiedName("postgres", "public", "t")).toBe('"public"."t"');
    expect(qualifiedName("mysql", null, "t")).toBe("`t`");
  });

  it("SELECT * … LIMIT 100;", () => {
    expect(selectStarSql("sqlite", "main", "items")).toBe('SELECT * FROM "items" LIMIT 100;');
    expect(selectStarSql("mysql", "shop", "orders")).toBe("SELECT * FROM `shop`.`orders` LIMIT 100;");
  });
});

/** 백슬래시 하나 — 이스케이프가 겹겹이라 이름으로 쓴다 */
const BS = "\\";

describe("문자열 리터럴 — 서버 설정과 상관없이 바이트 그대로", () => {
  it("백슬래시가 없으면 세 엔진 모두 '…' 에 ' 만 겹친다", () => {
    expect(sqlStringLiteral("postgres", "it's")).toBe("'it''s'");
    expect(sqlStringLiteral("mysql", "한글 😀")).toBe("'한글 😀'");
    expect(sqlStringLiteral("sqlite", "")).toBe("''");
  });

  it("PG 는 E'…' 에 백슬래시도 겹친다", () => {
    expect(sqlStringLiteral("postgres", `a${BS}b'c`)).toBe(`E'a${BS}${BS}b''c'`);
  });

  it("MySQL 은 백슬래시가 있으면 _utf8mb4 X'…'(UTF-8 바이트 · 대문자 16진)", () => {
    expect(sqlStringLiteral("mysql", `a${BS}b`)).toBe("_utf8mb4 X'615C62'");
    expect(sqlStringLiteral("mysql", `${BS}한`)).toBe("_utf8mb4 X'5CED959C'");
    expect(sqlStringLiteral("mysql", `${BS}😀`)).toBe("_utf8mb4 X'5CF09F9880'");
  });

  it("SQLite 의 백슬래시는 글자 그대로", () => {
    expect(sqlStringLiteral("sqlite", `a${BS}b'`)).toBe(`'a${BS}b'''`);
  });
});

describe("키 리터럴 — WHERE 에 놓는 값", () => {
  it("짚을 수 없는 값은 null(NULL · 바이트)", () => {
    expect(sqlKeyLiteral("postgres", null, "int4")).toBeNull();
    expect(sqlKeyLiteral("postgres", { $bytes: 2, hex: "abcd" }, "bytea")).toBeNull();
    expect(sqlKeyLiteral("postgres", Number.NaN, "float8")).toBeNull();
  });

  it("수 · 참거짓", () => {
    expect(sqlKeyLiteral("postgres", 42, "int4")).toBe("42");
    expect(sqlKeyLiteral("postgres", true, "bool")).toBe("true");
    expect(sqlKeyLiteral("mysql", false, "tinyint(1)")).toBe("0");
  });

  it("큰 정수 · 고정 소수는 글자로 와도 따옴표 없이(자리를 잃지 않게)", () => {
    expect(sqlKeyLiteral("mysql", "9007199254740993", "bigint unsigned")).toBe("9007199254740993");
    expect(sqlKeyLiteral("postgres", "-12345678901234567890", "numeric")).toBe("-12345678901234567890");
    expect(sqlKeyLiteral("postgres", "12.50", "numeric(10,2)")).toBe("12.50");
    expect(sqlKeyLiteral("sqlite", "9007199254740993", "integer")).toBe("9007199254740993");
  });

  it("수 형이 아니거나 수 꼴이 아니면 문자열 리터럴", () => {
    expect(sqlKeyLiteral("postgres", "007", "text")).toBe("'007'");
    expect(sqlKeyLiteral("mysql", "1e3", "bigint")).toBe("'1e3'");
    expect(sqlKeyLiteral("postgres", `a${BS}b`, "varchar")).toBe(`E'a${BS}${BS}b'`);
  });
});
