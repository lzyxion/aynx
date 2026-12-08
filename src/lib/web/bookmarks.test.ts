import { describe, expect, it } from "vitest";
import {
  BOOKMARK_SUGGEST_MAX,
  BOOKMARK_TOOL_PREFIX,
  MAX_WEB_BOOKMARKS,
  bookmarkAddress,
  bookmarkDragSlots,
  bookmarkDropBefore,
  bookmarkFrom,
  bookmarkName,
  bookmarkOpenBeside,
  bookmarkToolAction,
  bookmarkUrlFromTool,
  fitBookmarkBar,
  hasBookmark,
  moveBookmark,
  parseBookmarks,
  parseBookmarksBar,
  renameBookmark,
  serializeBookmarks,
  serializeBookmarksBar,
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

describe("북마크 바 저장 · 도구 열쇠 · 맞춤", () => {
  it("표시 여부 파싱·직렬화 — 기본 꺼짐", () => {
    for (const raw of [null, undefined, "", "0", "true", "yes"]) expect(parseBookmarksBar(raw)).toBe(false);
    expect(parseBookmarksBar("1")).toBe(true);
    expect(serializeBookmarksBar(true)).toBe("1");
    expect(serializeBookmarksBar(false)).toBe("0");
  });

  it("도구 열쇠 왕복 — http · https 만 풀고 잘못된 주소는 거른다", () => {
    expect(bookmarkToolAction("https://example.com/a")).toBe(`tool:${BOOKMARK_TOOL_PREFIX}https://example.com/a`);
    expect(bookmarkUrlFromTool(`${BOOKMARK_TOOL_PREFIX}https://Example.com`)).toBe("https://example.com/");
    expect(bookmarkUrlFromTool(`${BOOKMARK_TOOL_PREFIX}about:blank`)).toBeNull();
    expect(bookmarkUrlFromTool(`${BOOKMARK_TOOL_PREFIX}file:///C:/x`)).toBeNull();
    expect(bookmarkUrlFromTool("reload")).toBeNull();
  });

  it("fitBookmarkBar — 빈 목록 · 정확히 맞춤 · 넘침(더 보기 자리 남김) · 아주 좁은 칸", () => {
    expect(fitBookmarkBar([], 200, 2, 24)).toBe(0);
    expect(fitBookmarkBar([60, 60], 0, 2, 24)).toBe(0);
    expect(fitBookmarkBar([60, 60], -10, 2, 24)).toBe(0);
    // 정확히 맞춤 + 0.5px 여유
    expect(fitBookmarkBar([60, 60, 60], 184, 2, 24)).toBe(3);
    expect(fitBookmarkBar([60, 60, 60], 183.6, 2, 24)).toBe(3);
    // 넘치면 더 보기 단추(24) + 앞 gap(2) = 26px 확보
    expect(fitBookmarkBar([60, 60, 60], 150, 2, 24)).toBe(2);
    expect(fitBookmarkBar([60, 60, 60], 86, 2, 24)).toBe(1);
    expect(fitBookmarkBar([60, 60, 60], 85, 2, 24)).toBe(0);
    expect(fitBookmarkBar([60], 40, 2, 24)).toBe(0);
  });
});

describe("북마크 이름 바꾸기 · 순서 바꾸기 · 옆 타일 판정", () => {
  it("renameBookmark — 공백 정리 · 빈 이름 허용 · 바뀐 게 없으면 같은 참조", () => {
    const list = [A, B];
    const renamed = renameBookmark(list, "HTTPS://GitHub.com/example/repo", "  My   Repo \n ");
    expect(renamed).toEqual([A, { ...B, title: "My Repo" }]);
    expect(renameBookmark(renamed, B.url, "My Repo")).toBe(renamed);
    expect(renameBookmark(renamed, "https://missing.example/", "x")).toBe(renamed);
    expect(renameBookmark(renamed, "file:///C:/a", "x")).toBe(renamed);
    expect(renameBookmark(list, A.url, "   ")).toEqual([{ ...A, title: "" }, B]);
  });

  it("moveBookmark — 앞·끝 이동 · 제자리는 같은 참조 · 없는 주소는 무시", () => {
    const list = [A, B, C];
    expect(moveBookmark(list, C.url, A.url)).toEqual([C, A, B]);
    expect(moveBookmark(list, A.url, null)).toEqual([B, C, A]);
    expect(moveBookmark(list, A.url, C.url)).toEqual([B, A, C]);
    expect(moveBookmark(list, A.url, B.url)).toBe(list);
    expect(moveBookmark(list, C.url, null)).toBe(list);
    expect(moveBookmark(list, A.url, A.url)).toBe(list);
    expect(moveBookmark(list, A.url, "https://missing.example/")).toBe(list);
    expect(moveBookmark(list, "https://missing.example/", A.url)).toBe(list);
  });

  it("bookmarkDragSlots — 보이는 것 중 끄는 항목을 뺀 나머지 · 맨 뒤 = 첫 넘침 항목 앞", () => {
    const D = "https://d.example/";
    const order = [A.url, B.url, C.url, D];
    expect(bookmarkDragSlots(order, B.url, 4)).toEqual({ rest: [A.url, C.url, D], end: null });
    expect(bookmarkDragSlots(order, B.url, 3)).toEqual({ rest: [A.url, C.url], end: D });
    expect(bookmarkDragSlots(order, C.url, 3)).toEqual({ rest: [A.url, B.url], end: D });
    expect(bookmarkDragSlots(order, A.url, 0)).toEqual({ rest: [], end: B.url });
    expect(bookmarkDragSlots([A.url], A.url, 1)).toEqual({ rest: [], end: null });
  });

  it("bookmarkDropBefore + moveBookmark — 미리보기 순서", () => {
    const list = [A, B, C];
    const urls = (l: readonly WebBookmark[]) => l.map((b) => b.url);
    const slots = bookmarkDragSlots(urls(list), C.url, 3);
    expect(bookmarkDropBefore(slots, 0)).toBe(A.url);
    expect(urls(moveBookmark(list, C.url, bookmarkDropBefore(slots, 0)))).toEqual([C.url, A.url, B.url]);
    expect(bookmarkDropBefore(slots, 1)).toBe(B.url);
    expect(bookmarkDropBefore(slots, 2)).toBeNull();
    expect(moveBookmark(list, C.url, bookmarkDropBefore(slots, 2))).toBe(list);
    // 북마크 바에 둘만 보이면 맨 뒤 = 넘친 C 앞 — 넘침 항목 뒤로 숨지 않는다
    const bar = bookmarkDragSlots(urls(list), A.url, 2);
    expect(bookmarkDropBefore(bar, 5)).toBe(C.url);
    expect(urls(moveBookmark(list, A.url, bookmarkDropBefore(bar, 5)))).toEqual([B.url, A.url, C.url]);
  });

  it("bookmarkOpenBeside — 중간 클릭 또는 Ctrl/Meta 클릭", () => {
    expect(bookmarkOpenBeside({ button: 1 })).toBe(true);
    expect(bookmarkOpenBeside({ button: 0, ctrlKey: true })).toBe(true);
    expect(bookmarkOpenBeside({ button: 0, metaKey: true })).toBe(true);
    expect(bookmarkOpenBeside({ button: 0 })).toBe(false);
    expect(bookmarkOpenBeside({ button: 2 })).toBe(false);
  });
});
