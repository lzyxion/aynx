import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 탭 t1 = 터미널 p1 · 브라우저 타일 w1 · w2(`withWebs` 가 켤 때만), 탭 t2(지금 탭) = 터미널 p9 · 브라우저 타일 w9
const layout = vi.hoisted(() => {
  const leaf = (id: string, kind: string) => ({ type: "leaf", pane: { id, kind } });
  const split = (a: unknown, b: unknown) => ({ type: "split", a, b });
  return {
    webs: false,
    t1: () => ({ id: "t1", root: layout.webs ? split(leaf("p1", "local"), split(leaf("w1", "web"), leaf("w2", "web"))) : leaf("p1", "local") }),
    t2: () => ({ id: "t2", root: split(leaf("p9", "local"), leaf("w9", "web")) }),
  };
});
const tabs = vi.hoisted(() => ({
  openPaneBeside: vi.fn((_tab: string, _near: string, _pane: unknown) => true),
  openPaneHere: vi.fn((_pane: unknown) => {}),
  tabOfPane: vi.fn((id: string) => (id === "p1" ? layout.t1() : id === "p9" ? layout.t2() : null)),
  residentWindowTabs: () => [layout.t1(), layout.t2()],
  activeTab: vi.fn(() => layout.t2()),
  focusTile: vi.fn((_tab: string, _pane: string) => {}),
}));
vi.mock("$lib/app/tabs.svelte.js", () => tabs);
const prefs = vi.hoisted(() => ({ settings: { webLinkTarget: "tile" as "tile" | "external", webReuseTile: true } }));
vi.mock("$lib/settings.svelte.js", () => prefs);
const relay = vi.hoisted(() => ({
  relayWanted: vi.fn((_url: string) => false),
  openLocalServer: vi.fn(),
  openLocalPageRemote: vi.fn((_url: string, _otherwise: () => void) => true),
}));
vi.mock("$lib/app/local-relay.svelte.js", () => relay);
const win = vi.hoisted(() => ({ remote: false }));
vi.mock("$lib/ipc", async (orig) => ({
  ...(await orig<typeof import("$lib/ipc")>()),
  get isRemote() {
    return win.remote;
  },
}));

import { openUrl } from "@tauri-apps/plugin-opener";
import { openBrowserPage, openLocalPage, openWebLink, tileOfTarget } from "./web-links.svelte.js";
import { noteWebTileUse, registerWebTile } from "./web-tabs.svelte.js";

const opened = () => vi.mocked(openUrl).mock.calls.map((c) => c[0]);

/** 가짜 브라우저 타일 — 페이지 탭 주소 목록 · 한도 */
function fakeWebTile(id: string, pages: string[], max = 24) {
  const tile = { pages, picked: -1 };
  const off = registerWebTile(id, {
    openPage: (url, background) => {
      if (tile.pages.length >= max) return false;
      tile.pages.push(url);
      if (!background) tile.picked = tile.pages.length - 1;
      return true;
    },
    showPage: (url) => {
      const i = tile.pages.indexOf(url);
      if (i < 0) return false;
      tile.picked = i;
      return true;
    },
    acceptTab: () => false,
    acceptTabs: () => false,
    closeTabByKey: () => {},
    isFull: () => tile.pages.length >= max,
    count: () => tile.pages.length,
  });
  return { tile, off };
}

describe("openWebLink — 열린 브라우저 타일의 페이지 탭으로", () => {
  const offs: (() => void)[] = [];
  const mount = (id: string, pages: string[], max?: number) => {
    const t = fakeWebTile(id, pages, max);
    offs.push(t.off);
    return t.tile;
  };
  beforeEach(() => {
    layout.webs = true;
    tabs.openPaneBeside.mockClear();
    tabs.openPaneHere.mockClear();
    tabs.focusTile.mockClear();
  });
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    layout.webs = false;
    prefs.settings.webReuseTile = true;
    prefs.settings.webLinkTarget = "tile";
  });

  it("MCP는 조작 중인 타일을 건너뛰고 다른 브라우저 타일을 쓴다", () => {
    const busy = mount("w1", ["about:blank"]);
    const free = mount("w2", ["about:blank"]);
    expect(openBrowserPage("p1", "ef", ["i:w1"])).toBe(true);
    expect(busy.pages).toHaveLength(1);
    expect(free.pages).toHaveLength(2);
  });

  it("MCP는 같은 탭에 새 페이지를 열고 보던 탭과 포커스를 유지한다", () => {
    const w = mount("w1", ["about:blank"]);
    expect(openBrowserPage("p1", "ab")).toBe(true);
    expect(w.pages).toHaveLength(2);
    expect(w.picked).toBe(-1);
    expect(tabs.focusTile).not.toHaveBeenCalled();
    layout.webs = false;
    expect(openBrowserPage("p1", "cd")).toBe(true);
    expect(tabs.openPaneBeside).toHaveBeenCalledWith("t1", "p1", expect.anything(), undefined, false);
    expect(openBrowserPage("missing", "ef")).toBe(false);
  });

  it("같은 탭의 가장 최근에 쓴 브라우저 타일에 새 페이지 탭 · 그 타일로 포커스 · 새 타일은 없다", () => {
    const w1 = mount("w1", ["https://x.com/"]);
    const w2 = mount("w2", []);
    noteWebTileUse("w2");
    noteWebTileUse("w1");
    expect(openWebLink("https://a.com/", { near: "p1" })).toBe(true);
    expect(w1.pages).toEqual(["https://x.com/", "https://a.com/"]);
    expect(w1.picked).toBe(1);
    expect(w2.pages).toEqual([]);
    expect(tabs.focusTile).toHaveBeenCalledWith("t1", "w1");
    expect(tabs.openPaneBeside).not.toHaveBeenCalled();
    expect(tabs.openPaneHere).not.toHaveBeenCalled();
  });

  it("같은 주소의 페이지 탭이 있으면 새로 열지 않고 그것을 고른다", () => {
    const w1 = mount("w1", ["https://a.com/", "https://b.com/"]);
    noteWebTileUse("w1");
    openWebLink("https://a.com/", { near: "p1" });
    expect(w1.pages).toHaveLength(2);
    expect(w1.picked).toBe(0);
    expect(tabs.focusTile).toHaveBeenCalledWith("t1", "w1");
  });

  it("near 가 없으면 지금 탭 기준 · reverse 로 타일에 갈 때도 따른다", () => {
    const w9 = mount("w9", []);
    prefs.settings.webLinkTarget = "external";
    openWebLink("https://a.com/", { reverse: true });
    expect(w9.pages).toEqual(["https://a.com/"]);
    expect(tabs.focusTile).toHaveBeenCalledWith("t2", "w9");
    expect(opened()).toEqual([]);
  });

  it("꽉 찼으면 · 스위치를 껐으면 · fresh 면 · 다른 탭에만 있으면 새 타일", () => {
    mount("w1", ["https://x.com/"], 1);
    openWebLink("https://a.com/", { near: "p1" });
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(1);
    for (const off of offs.splice(0)) off();

    const w1 = mount("w1", []);
    prefs.settings.webReuseTile = false;
    openWebLink("https://a.com/", { near: "p1" });
    prefs.settings.webReuseTile = true;
    openWebLink("https://a.com/", { to: "tile", fresh: true, near: "w1" });
    expect(w1.pages).toEqual([]);
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(2);
    expect(tabs.openPaneHere).toHaveBeenCalledTimes(1); // fresh 의 near(w1)는 이 가짜 배치의 tabOfPane 밖이다

    layout.webs = false;
    mount("w9", []);
    openWebLink("https://a.com/", { near: "p1" });
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(3);
    expect(tabs.focusTile).not.toHaveBeenCalled();
  });

  it("손잡이가 없는(마운트 전) 브라우저 타일은 받지 않는다 · 로컬 html 은 늘 새 타일", () => {
    openWebLink("https://a.com/", { near: "p1" });
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(1);
    const w1 = mount("w1", []);
    expect(openLocalPage("C:\\x.html", "p1")).toBe(true);
    expect(w1.pages).toEqual([]);
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(2);
  });
});

describe("openWebLink — 앱 안 웹 링크의 문", () => {
  beforeEach(() => {
    vi.mocked(openUrl).mockClear();
    tabs.openPaneBeside.mockClear();
    tabs.openPaneHere.mockClear();
  });
  afterEach(() => {
    prefs.settings.webLinkTarget = "tile";
  });

  it("기본(브라우저 타일) — 누른 타일 옆에 새 브라우저 타일", () => {
    expect(openWebLink("https://a.com/x", { near: "p1" })).toBe(true);
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(1);
    const [tab, near, pane] = tabs.openPaneBeside.mock.calls[0];
    expect([tab, near]).toEqual(["t1", "p1"]);
    expect(pane).toMatchObject({ kind: "web", web: { url: "https://a.com/x" } });
    expect(opened()).toEqual([]);
  });

  it("옆에 둘 타일이 없으면 지금 탭에(타일링 규칙)", () => {
    openWebLink("https://a.com/", {});
    openWebLink("https://b.com/", { near: "gone" });
    expect(tabs.openPaneHere).toHaveBeenCalledTimes(2);
    expect(tabs.openPaneBeside).not.toHaveBeenCalled();
  });

  it("설정이 외부 브라우저면 OS 로 · reverse 는 타일로", () => {
    prefs.settings.webLinkTarget = "external";
    openWebLink("https://a.com/", { near: "p1" });
    expect(opened()).toEqual(["https://a.com/"]);
    openWebLink("https://b.com/", { near: "p1", reverse: true });
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(1);
  });

  it("http · https 밖은 맡지 않는다(부르는 쪽이 하던 대로)", () => {
    expect(openWebLink("mailto:a@b.c")).toBe(false);
    expect(openWebLink("file:///C:/x.md")).toBe(false);
    expect(opened()).toEqual([]);
    expect(tabs.openPaneHere).not.toHaveBeenCalled();
  });

  it("외부 브라우저를 띄우지 못하면 `onerror`", async () => {
    vi.mocked(openUrl).mockRejectedValueOnce(new Error("no"));
    const onerror = vi.fn();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    openWebLink("https://a.com/", { to: "external", onerror });
    await vi.waitFor(() => expect(onerror).toHaveBeenCalledTimes(1));
    quiet.mockRestore();
  });

  it("원격 창의 루프백 http(중계가 맡는 주소)는 중계로 · 상태를 모르면 꺼졌을 때 원래 주소로", () => {
    prefs.settings.webLinkTarget = "external";
    relay.relayWanted.mockImplementation((url: string) => url.startsWith("http://localhost"));
    relay.openLocalServer.mockClear();
    const onerror = vi.fn();
    expect(openWebLink("http://localhost:5173/", { onerror })).toBe(true);
    expect(relay.openLocalServer).toHaveBeenCalledWith("http://localhost:5173/", { fallback: true, onerror });
    openWebLink("https://a.com/");
    expect(relay.openLocalServer).toHaveBeenCalledTimes(1);
    expect(opened()).toEqual(["https://a.com/"]);
    relay.relayWanted.mockImplementation(() => false);
  });

  it("openLocalPage — html 경로는 누른 타일 옆 브라우저 타일 · 그 밖은 맡지 않는다(문서 타일로)", () => {
    prefs.settings.webLinkTarget = "external";
    expect(openLocalPage("C:\\a b\\x.html", "p1")).toBe(true);
    const [tab, near, pane] = tabs.openPaneBeside.mock.calls[0];
    expect([tab, near]).toEqual(["t1", "p1"]);
    expect(pane).toMatchObject({ kind: "web", web: { url: "file:///C:/a%20b/x.html" } });
    expect(openLocalPage("D:/x.HTM", null)).toBe(true);
    expect(tabs.openPaneHere).toHaveBeenCalledTimes(1);
    for (const p of ["C:\\a\\x.md", "\\\\server\\share\\x.html", "/home/me/x.html"]) expect(openLocalPage(p, "p1")).toBe(false);
    expect(tabs.openPaneBeside).toHaveBeenCalledTimes(1);
    expect(opened()).toEqual([]);
  });

  it("openLocalPage — 원격 창은 브라우저 타일을 만들지 않고 중계 문에 넘긴다(물러설 길이 없으면 맡지 않는다)", () => {
    win.remote = true;
    try {
      relay.openLocalPageRemote.mockClear();
      expect(openLocalPage("C:\\x.html", "p1")).toBe(false);
      expect(relay.openLocalPageRemote).not.toHaveBeenCalled();
      const otherwise = vi.fn();
      expect(openLocalPage("C:\\a b\\x.html", "p1", otherwise)).toBe(true);
      expect(relay.openLocalPageRemote).toHaveBeenCalledWith("file:///C:/a%20b/x.html", otherwise);
      relay.openLocalPageRemote.mockReturnValueOnce(false);
      expect(openLocalPage("C:\\x.html", "p1", otherwise)).toBe(false);
      expect(openLocalPage("C:\\x.md", "p1", otherwise)).toBe(false);
      expect(relay.openLocalPageRemote).toHaveBeenCalledTimes(2);
      expect(otherwise).not.toHaveBeenCalled();
      expect(tabs.openPaneBeside).not.toHaveBeenCalled();
      expect(tabs.openPaneHere).not.toHaveBeenCalled();
    } finally {
      win.remote = false;
    }
  });

  it("tileOfTarget — 링크를 품은 타일 상자의 id", () => {
    // node 환경이라 DOM 이 없다 — `closest` 만 흉내 낸다.
    class FakeElement {
      constructor(private readonly pane: string | null) {}
      closest(sel: string) {
        expect(sel).toBe(".pane-box[data-pane]");
        return this.pane === null ? null : { dataset: { pane: this.pane } };
      }
    }
    vi.stubGlobal("Element", FakeElement);
    expect(tileOfTarget(new FakeElement("p7") as unknown as Element)).toBe("p7");
    expect(tileOfTarget(new FakeElement(null) as unknown as Element)).toBeNull();
    expect(tileOfTarget({} as EventTarget)).toBeNull();
    expect(tileOfTarget(null)).toBeNull();
  });
});
