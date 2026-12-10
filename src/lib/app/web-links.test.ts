import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tabs = vi.hoisted(() => ({
  openPaneBeside: vi.fn((_tab: string, _near: string, _pane: unknown) => true),
  openPaneHere: vi.fn((_pane: unknown) => {}),
  tabOfPane: vi.fn((id: string) => (id === "p1" ? { id: "t1" } : null)),
}));
vi.mock("$lib/app/tabs.svelte.js", () => tabs);
const prefs = vi.hoisted(() => ({ settings: { webLinkTarget: "tile" as "tile" | "external" } }));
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
import { openLocalPage, openWebLink, tileOfTarget } from "./web-links.svelte.js";

const opened = () => vi.mocked(openUrl).mock.calls.map((c) => c[0]);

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
