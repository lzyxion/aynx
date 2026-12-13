import { describe, expect, it } from "vitest";
import { MAX_WEB_TABS, parseWebSpec, saveWebSpec } from "./spec";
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

  it("탭 목록 — 키 순서 url → title → tabs → at · 맨 위는 tabs[at]", () => {
    const s = saveWebSpec({
      at: 1,
      tabs: [{ title: "A", url: "https://a.com/" }, { title: " B ", url: "javascript:x" }],
      url: "https://zzz.com/",
      title: "Z",
    });
    expect(JSON.stringify(s)).toBe('{"url":"","title":"B","tabs":[{"url":"https://a.com/","title":"A"},{"url":"","title":"B"}],"at":1}');
  });

  it("탭이 하나면 옛 모양 그대로 · at 0 도 적는다", () => {
    expect(saveWebSpec({ url: "https://a.com/", tabs: [{ url: "https://a.com/" }], at: 0 })).toEqual({ url: "https://a.com/" });
    expect(saveWebSpec({ url: "", tabs: [{ url: "" }, { url: "" }], at: 0 }).at).toBe(0);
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

  it("탭 목록 — 못 쓸 주소는 빈 탭으로 남기고 맨 위는 고른 탭으로 맞춘다", () => {
    const s = parseWebSpec({
      url: "https://stale.com/",
      tabs: [{ url: " https://a.com/ ", title: " A " }, { url: "javascript:x" }, 7],
      at: 1,
    });
    expect(JSON.stringify(s)).toBe('{"url":"","tabs":[{"url":"https://a.com/","title":"A"},{"url":""},{"url":""}],"at":1}');
  });

  it("탭이 하나 이하 · 배열이 아니면 버린다 · at 범위 밖은 0", () => {
    expect(parseWebSpec({ url: "https://a.com/", tabs: [{ url: "https://b.com/" }], at: 0 })).toEqual({ url: "https://a.com/" });
    expect(parseWebSpec({ url: "https://a.com/", tabs: "x", at: 0 })).toEqual({ url: "https://a.com/" });
    const s = parseWebSpec({ url: "", tabs: [{ url: "https://a.com/" }, { url: "https://b.com/" }], at: 5 });
    expect(s).toEqual({ url: "https://a.com/", tabs: [{ url: "https://a.com/" }, { url: "https://b.com/" }], at: 0 });
    expect(parseWebSpec({ url: "", tabs: [{ url: "" }, { url: "" }], at: 1.5 }).at).toBe(0);
  });

  it("상한을 넘으면 앞에서부터 · 고른 자리가 잘리면 0", () => {
    const tabs = Array.from({ length: MAX_WEB_TABS + 3 }, (_, i) => ({ url: `https://a${i}.com/` }));
    const s = parseWebSpec({ url: "", tabs, at: MAX_WEB_TABS + 1 });
    expect(s.tabs).toHaveLength(MAX_WEB_TABS);
    expect(s.at).toBe(0);
    expect(s.url).toBe("https://a0.com/");
    expect(parseWebSpec({ url: "", tabs, at: 3 }).url).toBe("https://a3.com/");
  });

  it("로컬 html 페이지는 저장 · 복원되고 그 밖의 file 은 비운다", () => {
    const url = "file:///C:/a%20b/x.html";
    expect(saveWebSpec({ url, title: "X" })).toEqual({ url, title: "X" });
    expect(parseWebSpec({ url })).toEqual({ url });
    expect(saveWebSpec({ url: "file:///C:/x.txt" })).toEqual({ url: "" });
    expect(parseWebSpec({ url: "file://server/share/x.html" })).toEqual({ url: "" });
  });
});
