import { describe, expect, it } from "vitest";
import { parseWebSpec, saveWebSpec } from "./spec";
import { WEB_TITLE_MAX } from "./url";

describe("브라우저 타일 명세 저장", () => {
  it("키 순서는 url → title", () => {
    expect(JSON.stringify(saveWebSpec({ title: "Example", url: "https://example.com/" }))).toBe(
      '{"url":"https://example.com/","title":"Example"}',
    );
  });

  it("못 쓸 주소는 빈 주소 · 빈 제목은 뺀다 · 긴 제목은 자른다", () => {
    expect(saveWebSpec({ url: "javascript:alert(1)", title: "x" })).toEqual({ url: "", title: "x" });
    expect(saveWebSpec({ url: "https://a.com/", title: "  " })).toEqual({ url: "https://a.com/" });
    expect(saveWebSpec({ url: "https://a.com/", title: "t".repeat(WEB_TITLE_MAX + 50) }).title).toHaveLength(WEB_TITLE_MAX);
  });
});

describe("브라우저 타일 명세 읽기", () => {
  it("모양이 틀리면 빈 주소의 새 타일", () => {
    expect(parseWebSpec(undefined)).toEqual({ url: "" });
    expect(parseWebSpec("https://a.com/")).toEqual({ url: "" });
    expect(parseWebSpec({ url: 3, title: 4 })).toEqual({ url: "" });
  });

  it("다듬어 읽고 · 열 수 없는 주소만 비운다", () => {
    expect(parseWebSpec({ url: " https://a.com/x ", title: " A " })).toEqual({ url: "https://a.com/x", title: "A" });
    expect(parseWebSpec({ url: "https://tauri.localhost/", title: "A" })).toEqual({ url: "", title: "A" });
    expect(parseWebSpec({ url: "about:blank" })).toEqual({ url: "about:blank" });
  });

  it("로컬 html 페이지는 저장 · 복원되고 그 밖의 file 은 비운다", () => {
    const url = "file:///C:/a%20b/x.html";
    expect(saveWebSpec({ url, title: "X" })).toEqual({ url, title: "X" });
    expect(parseWebSpec({ url })).toEqual({ url });
    expect(saveWebSpec({ url: "file:///C:/x.txt" })).toEqual({ url: "" });
    expect(parseWebSpec({ url: "file://server/share/x.html" })).toEqual({ url: "" });
  });
});
