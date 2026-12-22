import { describe, expect, it } from "vitest";
import { dataSelectSql } from "./data-tab";
import { columnsKey, scrollStart, type KeptScroll } from "./grid-scroll";

const cols = columnsKey([{ name: "id" }, { name: "name" }]);
const base = { schema: "public", name: "users" };
const sql = (d: Partial<Parameters<typeof dataSelectSql>[1]> = {}, page = 0, size = 100) =>
  dataSelectSql("postgres", { ...base, ...d }, page, size, true, ["id"]);
const kept: KeptScroll = { columns: cols, page: sql(), left: 320, top: 900 };

describe("scrollStart", () => {
  it("기억이 없으면 맨 앞", () => {
    expect(scrollStart(undefined, cols, sql())).toEqual({ left: 0, top: 0 });
  });

  it("새로 고침(같은 조회)은 가로 · 세로를 잇는다", () => {
    expect(scrollStart(kept, cols, sql())).toEqual({ left: 320, top: 900 });
  });

  it("정렬 · WHERE · 쪽 · 쪽 크기가 바뀌면 가로만 잇는다", () => {
    for (const page of [sql({ sort: { col: "name", dir: "asc" } }), sql({ where: "id > 3" }), sql({}, 1), sql({}, 0, 500)]) {
      expect(scrollStart(kept, cols, page)).toEqual({ left: 320, top: 0 });
    }
  });

  it("열 이름이나 순서가 다르면 조회가 같아도 맨 앞", () => {
    for (const other of [[{ name: "name" }, { name: "id" }], [{ name: "id" }], [{ name: "id" }, { name: "name" }, { name: "age" }], []]) {
      expect(scrollStart(kept, columnsKey(other), sql())).toEqual({ left: 0, top: 0 });
    }
  });

  it("심볼 열쇠는 같은 표 안에서만 세로를 잇는다", () => {
    const mine = Symbol();
    const k = { ...kept, page: mine };
    expect(scrollStart(k, cols, mine)).toEqual({ left: 320, top: 900 });
    expect(scrollStart(k, cols, Symbol())).toEqual({ left: 320, top: 0 });
  });
});

describe("columnsKey", () => {
  it("이름 속 구분 글자로 겹치지 않는다", () => {
    expect(columnsKey([{ name: "a,b" }])).not.toBe(columnsKey([{ name: "a" }, { name: "b" }]));
    expect(columnsKey([{ name: 'a","b' }])).not.toBe(columnsKey([{ name: "a" }, { name: "b" }]));
  });
});
