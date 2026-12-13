import { describe, expect, it } from "vitest";
import type { PaneNode } from "$lib/session/spec";
import { webInsertIndex, webPaneDrop, webPaneTabs, webReorderIndex, webSoleTilePane, webStripDrop, webTabMovable } from "./tab-drag";
import { MAX_WEB_TABS } from "./spec";

describe("webTabMovable", () => {
  it("http · https 주소만 옮긴다", () => {
    expect(webTabMovable("https://a.com/", false)).toBe(true);
    expect(webTabMovable("http://localhost:5173/", false)).toBe(true);
  });

  it("빈 탭 · about:blank 도 옮긴다", () => {
    expect(webTabMovable("", false)).toBe(true);
    expect(webTabMovable("about:blank", false)).toBe(true);
  });

  it("로컬 html 은 옮기지 않는다", () => {
    expect(webTabMovable("file:///C:/a/b.html", false)).toBe(false);
  });

  it("원격 창에서는 옮기지 않는다(빈 탭도)", () => {
    expect(webTabMovable("https://a.com/", true)).toBe(false);
    expect(webTabMovable("", true)).toBe(false);
  });
});

describe("webStripDrop", () => {
  const drag = { paneId: "p1", movable: true };

  it("자기 타일 탭 줄은 순서 바꾸기 — 옮길 수 없는 탭 · 꽉 찬 타일이어도", () => {
    expect(webStripDrop(drag, { paneId: "p1", count: MAX_WEB_TABS })).toBe("reorder");
    expect(webStripDrop({ ...drag, movable: false }, { paneId: "p1", count: 2 })).toBe("reorder");
  });

  it("다른 타일은 받는다", () => {
    expect(webStripDrop(drag, { paneId: "p2", count: 1 })).toBe("accept");
    expect(webStripDrop(drag, { paneId: "p2", count: MAX_WEB_TABS - 1 })).toBe("accept");
  });

  it("꽉 찬 타일 · 옮길 수 없는 탭 · 잠긴 탭 · 끄는 탭 없음은 받지 않는다", () => {
    expect(webStripDrop(drag, { paneId: "p2", count: MAX_WEB_TABS })).toBeNull();
    expect(webStripDrop({ ...drag, movable: false }, { paneId: "p2", count: 1 })).toBeNull();
    expect(webStripDrop(drag, { paneId: "p2", count: 1, locked: true })).toBeNull();
    expect(webStripDrop(null, { paneId: "p2", count: 1 })).toBeNull();
  });
});

describe("webReorderIndex", () => {
  const keys = ["a", "b", "c", "d"];

  it("앞 · 뒤로 옮긴다", () => {
    expect(webReorderIndex(keys, "d", "b")).toBe(1);
    expect(webReorderIndex(keys, "a", "c")).toBe(1);
    expect(webReorderIndex(keys, "a", null)).toBe(3);
    expect(webReorderIndex(keys, "c", "a")).toBe(0);
  });

  it("제자리 · 모르는 열쇠는 null", () => {
    expect(webReorderIndex(keys, "b", "c")).toBeNull();
    expect(webReorderIndex(keys, "b", "b")).toBeNull();
    expect(webReorderIndex(keys, "d", null)).toBeNull();
    expect(webReorderIndex(keys, "x", "a")).toBeNull();
    expect(webReorderIndex(keys, "a", "x")).toBeNull();
  });
});

describe("webPaneTabs", () => {
  it("탭 하나짜리 · 여럿 — 순서와 고른 탭을 지킨다", () => {
    expect(webPaneTabs({ url: "https://a.com/", title: "A" }, false)).toEqual({ tabs: [{ url: "https://a.com/", title: "A" }], at: 0 });
    const tabs = [{ url: "https://a.com/" }, { url: "https://b.com/", title: "B" }, { url: "http://c.com/" }];
    expect(webPaneTabs({ ...tabs[1]!, tabs, at: 1 }, false)).toEqual({ tabs, at: 1 });
  });

  it("빈 탭은 버리고 고른 자리를 맞춘다", () => {
    const tabs = [{ url: "" }, { url: "https://a.com/" }, { url: "about:blank" }, { url: "https://b.com/" }];
    expect(webPaneTabs({ ...tabs[3]!, tabs, at: 3 }, false)).toEqual({ tabs: [tabs[1], tabs[3]], at: 1 });
    // 고른 탭이 빈 탭이면 그 앞의 탭 · 앞이 없으면 첫 탭
    expect(webPaneTabs({ ...tabs[2]!, tabs, at: 2 }, false)?.at).toBe(0);
    expect(webPaneTabs({ ...tabs[0]!, tabs, at: 0 }, false)?.at).toBe(0);
  });

  it("로컬 html 이 하나라도 있으면 · 빈 탭뿐이면 · 원격 창이면 null", () => {
    const tabs = [{ url: "https://a.com/" }, { url: "file:///C:/a/b.html" }];
    expect(webPaneTabs({ ...tabs[0]!, tabs, at: 0 }, false)).toBeNull();
    expect(webPaneTabs({ url: "file:///C:/a/b.html" }, false)).toBeNull();
    expect(webPaneTabs({ url: "" }, false)).toBeNull();
    expect(webPaneTabs({ url: "https://a.com/" }, true)).toBeNull();
    expect(webPaneTabs(undefined, false)).toBeNull();
  });
});

describe("webPaneDrop", () => {
  it("다른 타일 · 자리가 남으면 받는다", () => {
    expect(webPaneDrop({ paneId: "p1", count: 3 }, { paneId: "p2", count: MAX_WEB_TABS - 3 })).toBe(true);
    expect(webPaneDrop({ paneId: null, count: null }, { paneId: "p2", count: MAX_WEB_TABS - 1 })).toBe(true);
  });

  it("자기 타일 · 넘침 · 잠긴 탭 · 끄는 것 없음은 받지 않는다", () => {
    expect(webPaneDrop({ paneId: "p1", count: 1 }, { paneId: "p1", count: 1 })).toBe(false);
    expect(webPaneDrop({ paneId: "p1", count: 3 }, { paneId: "p2", count: MAX_WEB_TABS - 2 })).toBe(false);
    expect(webPaneDrop({ paneId: null, count: null }, { paneId: "p2", count: MAX_WEB_TABS })).toBe(false);
    expect(webPaneDrop({ paneId: "p1", count: 1 }, { paneId: "p2", count: 1, locked: true })).toBe(false);
    expect(webPaneDrop(null, { paneId: "p2", count: 1 })).toBe(false);
  });
});

describe("webInsertIndex", () => {
  it("앞 열쇠의 자리 · 없으면 끝", () => {
    expect(webInsertIndex(["a", "b"], "a")).toBe(0);
    expect(webInsertIndex(["a", "b"], "b")).toBe(1);
    expect(webInsertIndex(["a", "b"], null)).toBe(2);
    expect(webInsertIndex(["a", "b"], "x")).toBe(2);
  });
});

describe("webSoleTilePane", () => {
  const web = (id: string, url: string): PaneNode => ({ type: "leaf", pane: { id, kind: "web", web: { url } } });
  const term: PaneNode = { type: "leaf", pane: { id: "t1", kind: "local" } };

  it("타일 하나짜리 브라우저 타일 앱 탭이면 그 타일", () => {
    expect(webSoleTilePane({ root: web("w1", "https://a.com/") }, false)).toBe("w1");
  });

  it("타일이 둘 이상 · 브라우저 타일이 아님 · 오케스트레이션 탭 · 원격 창이면 null", () => {
    expect(webSoleTilePane({ root: { type: "split", dir: "row", ratio: 0.5, a: web("w1", "https://a.com/"), b: term } }, false)).toBeNull();
    expect(webSoleTilePane({ root: term }, false)).toBeNull();
    expect(webSoleTilePane({ root: web("w1", "https://a.com/"), orch: {} }, false)).toBeNull();
    expect(webSoleTilePane({ root: web("w1", "https://a.com/") }, true)).toBeNull();
    expect(webSoleTilePane(undefined, false)).toBeNull();
  });

  it("합칠 수 없는 타일(로컬 html · 빈 탭뿐)이면 null", () => {
    expect(webSoleTilePane({ root: web("w1", "file:///C:/a/b.html") }, false)).toBeNull();
    expect(webSoleTilePane({ root: web("w1", "") }, false)).toBeNull();
  });
});
