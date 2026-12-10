import { describe, expect, it, vi } from "vitest";

// 링크 입구가 문 하나(`openWebLink`)로 오는지 — 길 고르기 자체는 `web-links.test.ts` · `web/links.test.ts`.
vi.hoisted(() => { vi.stubGlobal("$state", <T>(value: T) => value); });
const web = vi.hoisted(() => ({
  openWebLink: vi.fn((_url: string, _opts?: unknown) => true),
  // 진짜 판정(html · 원격 창)은 `web-links.test.ts` — 여기는 입구가 묻는지와 거절되면 문서 타일로 가는지만 본다
  openLocalPage: vi.fn((path: string, _near: string | null, _otherwise?: () => void) => /\.html?$/i.test(path)),
}));
vi.mock("$lib/app/web-links.svelte.js", () => ({ ...web, linkMenuTargetHere: () => null, tileOfTarget: () => null }));
const notice = vi.hoisted(() => ({ showNotice: vi.fn() }));
vi.mock("$lib/app/notice", () => notice);
vi.mock("$lib/app/sessions.svelte.js", () => ({ sessionOf: vi.fn() }));
const tabs = vi.hoisted(() => ({
  residentWindowTabs: vi.fn((): unknown[] => []),
  activeTab: vi.fn((): unknown => null),
  paneOf: vi.fn((_tab: unknown) => "p0"),
  openInNewTab: vi.fn((_pane: unknown) => {}),
  openPaneBeside: vi.fn(() => false),
  focusPane: vi.fn(),
  selectTab: vi.fn(),
  unzoomFor: vi.fn(),
}));
vi.mock("$lib/app/tabs.svelte.js", () => tabs);
const fs = vi.hoisted(() => {
  const backend = {
    online: true,
    canOpenExternal: true,
    stat: vi.fn(async (_p: string) => ({ kind: "file" })),
    home: async () => "C:\\Users\\me",
    openExternal: vi.fn(async (_p: string) => {}),
  };
  return { backend, localBackend: () => backend, remoteBackend: () => backend };
});
vi.mock("$lib/fs-backend", () => fs);
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: {} }));
vi.mock("$lib/app/mobile.svelte.js", () => ({ setStickyCtrl: vi.fn(), stickyCtrl: () => false }));

import { openForwardUrl } from "$lib/app/forwards.svelte.js";
import { createTermActions, type TermActionsHost } from "$lib/term/actions-controller";
import { openPathExternally, openPathFromChat, openPathFromTerminal } from "$lib/app/panes.svelte.js";

describe("웹 링크 입구", () => {
  it("포트 포워딩의 두 단추 — 고른 쪽 그대로 · 포워드를 건 타일 옆", () => {
    web.openWebLink.mockClear();
    openForwardUrl("http://127.0.0.1:3000/", "tile", "p1");
    openForwardUrl("http://127.0.0.1:3000/", "external", "p1");
    expect(web.openWebLink.mock.calls.map(([url, o]) => [url, (o as { to: string }).to, (o as { near: string }).near])).toEqual([
      ["http://127.0.0.1:3000/", "tile", "p1"],
      ["http://127.0.0.1:3000/", "external", "p1"],
    ]);
  });

  it("터미널 우클릭의 '링크 열기' — 설정 쪽 · 그 터미널 옆", () => {
    web.openWebLink.mockClear();
    const host = { t: {}, paneId: "p2", menuLink: "https://a.com/", showNote: vi.fn() } as unknown as TermActionsHost;
    createTermActions(host).openLink();
    expect(web.openWebLink).toHaveBeenCalledTimes(1);
    const [url, opts] = web.openWebLink.mock.calls[0];
    expect(url).toBe("https://a.com/");
    expect(opts).toMatchObject({ near: "p2" });
    expect((opts as { reverse?: boolean }).reverse).toBeUndefined();
  });
});

describe("로컬 html 경로 링크 입구", () => {
  const leaf = (pane: object) => ({ id: "t1", root: { type: "leaf", pane } });

  it("채팅의 경로 링크 — html 은 누른 타일 옆 브라우저 타일 · 그 밖은 문서 타일", async () => {
    web.openLocalPage.mockClear();
    tabs.openInNewTab.mockClear();
    expect(await openPathFromChat({ path: "C:\\a\\x.html" }, 3, "chat1")).toBe(true);
    expect(web.openLocalPage).toHaveBeenLastCalledWith("C:\\a\\x.html", "chat1", expect.any(Function));
    expect(tabs.openInNewTab).not.toHaveBeenCalled();

    expect(await openPathFromChat({ path: "C:\\a\\x.md" })).toBe(true);
    expect(web.openLocalPage).toHaveBeenLastCalledWith("C:\\a\\x.md", null, expect.any(Function));
    expect(tabs.openInNewTab).toHaveBeenCalledTimes(1);
    expect(tabs.openInNewTab.mock.calls[0][0]).toMatchObject({ kind: "doc", path: "C:\\a\\x.md" });
  });

  it("원격 창이 맡았다가 표를 못 받으면 넘긴 길로 문서 타일이 한 번 선다", async () => {
    let later: (() => void) | undefined;
    web.openLocalPage.mockImplementationOnce((_p: string, _n: string | null, otherwise?: () => void) => {
      later = otherwise;
      return true;
    });
    tabs.openInNewTab.mockClear();
    expect(await openPathFromChat({ path: "C:\\a\\x.html" })).toBe(true);
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
    later?.();
    expect(tabs.openInNewTab).toHaveBeenCalledTimes(1);
    expect(tabs.openInNewTab.mock.calls[0][0]).toMatchObject({ kind: "doc", path: "C:\\a\\x.html" });
  });

  it("채팅의 경로 링크 — 폴더는 묻기 전에 걸러진다", async () => {
    web.openLocalPage.mockClear();
    fs.backend.stat.mockResolvedValueOnce({ kind: "dir" });
    expect(await openPathFromChat({ path: "C:\\a.html" })).toBe(false);
    expect(web.openLocalPage).not.toHaveBeenCalled();
  });

  it("터미널의 경로 링크 — 로컬 세션만 묻고 원격 세션은 묻지 않는다", async () => {
    web.openLocalPage.mockClear();
    tabs.residentWindowTabs.mockReturnValue([leaf({ id: "p1", kind: "local" })]);
    await openPathFromTerminal("t1", "p1", { path: "C:\\x.html" });
    expect(web.openLocalPage).toHaveBeenCalledWith("C:\\x.html", "p1", expect.any(Function));

    web.openLocalPage.mockClear();
    tabs.residentWindowTabs.mockReturnValue([leaf({ id: "p2", kind: "ssh", alias: "box" })]);
    await openPathFromTerminal("t1", "p2", { path: "/srv/x.html" });
    expect(web.openLocalPage).not.toHaveBeenCalled();
    tabs.residentWindowTabs.mockReturnValue([]);
  });
});

describe("채팅 경로 링크의 [기본 앱으로 열기]", () => {
  it("있는 파일은 html 이어도 브라우저 타일이 아니라 바깥 앱으로 · 홈 기준 경로는 풀어서", async () => {
    fs.backend.openExternal.mockClear();
    web.openLocalPage.mockClear();
    await openPathExternally({ path: "C:\\a\\x.html" });
    expect(fs.backend.openExternal).toHaveBeenLastCalledWith("C:\\a\\x.html");
    expect(web.openLocalPage).not.toHaveBeenCalled();
    await openPathExternally({ home: "docs/r.pdf" });
    expect(fs.backend.openExternal.mock.lastCall?.[0]).toMatch(/^C:\\Users\\me[\\/]docs[\\/]r\.pdf$/);
  });

  it("폴더 · 없는 파일은 열지 않고 알린다 · 바깥 앱이 실패하면 그 사유를 알린다", async () => {
    fs.backend.openExternal.mockClear();
    notice.showNotice.mockClear();
    fs.backend.stat.mockResolvedValueOnce({ kind: "dir" });
    await openPathExternally({ path: "C:\\a" });
    fs.backend.stat.mockRejectedValueOnce(new Error("not found"));
    await openPathExternally({ path: "C:\\none.txt" });
    expect(fs.backend.openExternal).not.toHaveBeenCalled();
    expect(notice.showNotice.mock.calls.map((c) => c[0])).toEqual(["app.doc.open.folder", "app.doc.open.missing"]);

    fs.backend.openExternal.mockRejectedValueOnce(new Error("no app"));
    await openPathExternally({ path: "C:\\a\\x.xyz" });
    expect(notice.showNotice).toHaveBeenLastCalledWith("no app");
  });

  it("바깥 앱을 못 여는 창(원격 창)에서는 아무것도 하지 않는다", async () => {
    fs.backend.openExternal.mockClear();
    fs.backend.canOpenExternal = false;
    await openPathExternally({ path: "C:\\a\\x.pdf" });
    fs.backend.canOpenExternal = true;
    expect(fs.backend.openExternal).not.toHaveBeenCalled();
  });
});
