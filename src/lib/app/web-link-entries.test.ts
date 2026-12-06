import { describe, expect, it, vi } from "vitest";

// 링크 입구가 문 하나(`openWebLink`)로 오는지 — 길 고르기 자체는 `web-links.test.ts` · `web/links.test.ts`.
vi.hoisted(() => { vi.stubGlobal("$state", <T>(value: T) => value); });
const web = vi.hoisted(() => ({ openWebLink: vi.fn((_url: string, _opts?: unknown) => true) }));
vi.mock("$lib/app/web-links.svelte.js", () => ({ ...web, linkMenuTargetHere: () => null, tileOfTarget: () => null }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/app/sessions.svelte.js", () => ({ sessionOf: vi.fn() }));
vi.mock("$lib/app/tabs.svelte.js", () => ({ residentWindowTabs: () => [] }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: {} }));
vi.mock("$lib/app/mobile.svelte.js", () => ({ setStickyCtrl: vi.fn(), stickyCtrl: () => false }));

import { openForwardUrl } from "$lib/app/forwards.svelte.js";
import { createTermActions, type TermActionsHost } from "$lib/term/actions-controller";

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
