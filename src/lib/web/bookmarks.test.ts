import { describe, expect, it } from "vitest";
import {
  BOOKMARK_SUGGEST_MAX,
  MAX_WEB_BOOKMARKS,
  bookmarkAddress,
  bookmarkFrom,
  bookmarkName,
  hasBookmark,
  parseBookmarks,
  serializeBookmarks,
  suggestBookmarks,
  withBookmark,
  withBookmarkIcon,
  withoutBookmark,
  type WebBookmark,
} from "$lib/web/bookmarks";

const A: WebBookmark = { url: "https://svelte.dev/docs/svelte/overview", title: "Svelte 5 문서" };
const B: WebBookmark = { url: "https://github.com/example/repo", title: "GitHub · example/repo" };
const C: WebBookmark = { url: "http://localhost:3000/", title: "" };

describe("bookmarkFrom", () => {
  it("http · https 페이지만 받는다", () => {
    expect(bookmarkFrom("https://example.com", "  Example \n Site ")).toEqual({ url: "https://example.com/", title: "Example Site" });
    expect(bookmarkFrom("http://localhost:3000", "")).toEqual(C);
    for (const bad of ["about:blank", "file:///C:/x.html", "javascript:alert(1)", "example.com", "", "https://"]) {
      expect(bookmarkFrom(bad, "x")).toBeNull();
    }
  });

  it("제목은 상한에서 자른다", () => {
    expect(bookmarkFrom("https://example.com", "가".repeat(1000))!.title).toHaveLength(300);
  });
});

describe("withBookmark · withoutBookmark · hasBookmark", () => {
  it("뒤에 더하고 같은 주소는 한 번만", () => {
    const one = withBookmark([], A.url, A.title);
    expect(one).toEqual({ list: [A], result: "added" });
    const two = withBookmark(one.list, B.url, B.title);
    expect(two.list).toEqual([A, B]);
    const again = withBookmark(two.list, A.url, "다른 제목");
    expect(again.result).toBe("exists");
    expect(again.list).toBe(two.list);
  });

  it("브라우저가 고쳐 쓴 꼴로 맞춘다 — 끝 빗금 · 대문자 호스트", () => {
    const list = withBookmark([], "https://Example.com", "").list;
    expect(hasBookmark(list, "https://example.com/")).toBe(true);
    expect(hasBookmark(list, "https://example.com/#top")).toBe(false);
    expect(hasBookmark(list, "https://example.com/?q=1")).toBe(false);
    expect(hasBookmark(list, "nope")).toBe(false);
  });

  it("못 쓰는 주소 · 가득 참은 목록을 그대로 둔다", () => {
    const list = [A];
    expect(withBookmark(list, "about:blank", "")).toEqual({ list, result: "invalid" });
    const full = Array.from({ length: MAX_WEB_BOOKMARKS }, (_, i) => ({ url: `https://example.com/${i}`, title: "" }));
    const r = withBookmark(full, "https://example.com/new", "");
    expect(r.result).toBe("full");
    expect(r.list).toBe(full);
  });

  it("빼기 — 없으면 같은 배열", () => {
    const list = [A, B];
    expect(withoutBookmark(list, A.url)).toEqual([B]);
    expect(withoutBookmark(list, "https://nowhere.example/")).toBe(list);
    expect(withoutBookmark(list, "nope")).toBe(list);
  });
});

describe("bookmarkName · bookmarkAddress", () => {
  it("제목이 없으면 호스트", () => {
    expect(bookmarkName(A)).toBe("Svelte 5 문서");
    expect(bookmarkName(C)).toBe("localhost");
    expect(bookmarkName({ url: "https://www.example.com/a", title: "" })).toBe("example.com");
  });

  it("주소는 스킴 · www · 끝 빗금을 뗀다", () => {
    expect(bookmarkAddress(A)).toBe("svelte.dev/docs/svelte/overview");
    expect(bookmarkAddress(C)).toBe("localhost:3000");
    expect(bookmarkAddress({ url: "https://www.example.com/", title: "" })).toBe("example.com");
  });
});

describe("suggestBookmarks", () => {
  const list = [B, A, C, { url: "https://example.com/svg-icons", title: "아이콘" }];

  it("빈 글이면 없다", () => {
    expect(suggestBookmarks(list, "")).toEqual([]);
    expect(suggestBookmarks(list, "   ")).toEqual([]);
  });

  it("앞에서 맞는 것이 먼저, 같은 등급은 목록 순서", () => {
    expect(suggestBookmarks(list, "sv").map((b) => b.url)).toEqual([A.url, "https://example.com/svg-icons"]);
    expect(suggestBookmarks(list, "GIT").map((b) => b.url)).toEqual([B.url]);
    expect(suggestBookmarks(list, "local").map((b) => b.url)).toEqual([C.url]);
  });

  it("스킴의 글자는 걸리지 않는다", () => {
    expect(suggestBookmarks(list, "http")).toEqual([]);
    expect(suggestBookmarks(list, "https://svelte").map((b) => b.url)).toEqual([A.url]);
  });

  it("줄 수 상한", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ url: `https://example.com/${i}`, title: "" }));
    expect(suggestBookmarks(many, "example")).toHaveLength(BOOKMARK_SUGGEST_MAX);
    expect(suggestBookmarks(many, "example", 3)).toHaveLength(3);
  });
});

describe("parseBookmarks · serializeBookmarks", () => {
  it("직렬화 → 파싱이 같은 목록을 돌려준다", () => {
    const list = [A, B, C];
    expect(parseBookmarks(serializeBookmarks(list))).toEqual(list);
  });

  it("성한 항목만 남기고 중복은 앞의 것이 이긴다", () => {
    const raw = JSON.stringify([
      A,
      null,
      { url: 7 },
      { url: "file:///x" },
      { url: "https://github.com/example/repo", title: 3, extra: "x" },
      { ...A, title: "뒤의 것" },
    ]);
    expect(parseBookmarks(raw)).toEqual([A, { url: B.url, title: "" }]);
  });

  it("빈 값 · 깨진 JSON · 배열이 아닌 것은 빈 목록", () => {
    for (const raw of [null, undefined, "", "{", '{"url":"https://example.com"}']) expect(parseBookmarks(raw)).toEqual([]);
  });

  it("상한에서 끊는다", () => {
    const raw = JSON.stringify(Array.from({ length: MAX_WEB_BOOKMARKS + 50 }, (_, i) => ({ url: `https://example.com/${i}`, title: "" })));
    expect(parseBookmarks(raw)).toHaveLength(MAX_WEB_BOOKMARKS);
  });
});

describe("아이콘", () => {
  const ICON = "data:image/png;base64,iVBORw0KGgo=";

  it("더할 때 쓸 수 있는 그림만 함께 든다", () => {
    expect(withBookmark([], A.url, A.title, ICON).list).toEqual([{ ...A, icon: ICON }]);
    for (const bad of [null, "", 7, "data:image/svg+xml;base64,PHN2Zz4=", "https://example.com/favicon.ico"]) {
      expect(withBookmark([], A.url, A.title, bad).list).toEqual([A]);
    }
  });

  it("이미 든 북마크의 아이콘을 고친다 — 바뀐 게 없으면 같은 배열", () => {
    const list = [A, B];
    const next = withBookmarkIcon(list, B.url, ICON);
    expect(next).toEqual([A, { ...B, icon: ICON }]);
    expect(withBookmarkIcon(next, B.url, ICON)).toBe(next);
    expect(withBookmarkIcon(list, "https://nowhere.example/", ICON)).toBe(list);
    expect(withBookmarkIcon(list, B.url, "data:text/html;base64,PGI+")).toBe(list);
  });

  it("직렬화에 실리고 다시 읽을 때 거른다", () => {
    const list = [{ ...A, icon: ICON }, B];
    expect(parseBookmarks(serializeBookmarks(list))).toEqual(list);
    expect(serializeBookmarks([B])).toBe(JSON.stringify([{ url: B.url, title: B.title }]));
    const raw = JSON.stringify([{ ...A, icon: "javascript:alert(1)" }]);
    expect(parseBookmarks(raw)).toEqual([A]);
  });
});
