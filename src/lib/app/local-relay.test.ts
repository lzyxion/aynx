import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 원격 창에서 누른 메인 PC 의 로컬 html — 맡을지(동기)와, 맡은 뒤 표를 못 받으면 문서 타일 길로 한 번만 물러서는지.
vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
});
const ipc = vi.hoisted(() => ({ isRemote: true, invoke: vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => ({ url: "https://pc.ts.net:8443/.aynx-relay/open?t=x", publicPort: 8443 })) }));
vi.mock("$lib/ipc", () => ipc);
const status = vi.hoisted(() => ({ relay: null as null | { listening: boolean } }));
vi.mock("$lib/app/remote-access.svelte.js", () => ({
  remoteStatus: () => (status.relay === null ? null : { relay: status.relay }),
  refreshRemoteStatus: vi.fn(async () => {}),
}));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("$lib/toast.svelte", () => ({ toast }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));

import { openLocalPageRemote, openLocalServer, relayTileOf, stopViewingLocalServer, viewLocalServer } from "./local-relay.svelte.js";

function fakeWindow() {
  const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
  const open = vi.fn((): typeof tab | null => tab);
  vi.stubGlobal("window", { open });
  return { tab, open };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const URL_ = "file:///C:/a/x.html";

describe("openLocalPageRemote", () => {
  beforeEach(() => {
    ipc.invoke.mockClear();
    toast.error.mockClear();
  });
  afterEach(() => {
    status.relay = null;
  });

  it("중계가 켜졌으면 맡고 새 탭에 표 주소를 싣는다 · 문서 타일은 서지 않는다", async () => {
    status.relay = { listening: true };
    const w = fakeWindow();
    const otherwise = vi.fn();
    expect(openLocalPageRemote(URL_, otherwise)).toBe(true);
    expect(w.open).toHaveBeenCalledTimes(1);
    await settle();
    expect(ipc.invoke).toHaveBeenCalledWith("remote_relay_ticket", { url: URL_ });
    expect(w.tab.location.replace).toHaveBeenCalledWith("https://pc.ts.net:8443/.aynx-relay/open?t=x");
    expect(otherwise).not.toHaveBeenCalled();
  });

  it("꺼진 줄 알면 맡지 않는다(부르는 쪽이 문서 타일로) · 창도 열지 않는다", () => {
    status.relay = { listening: false };
    const w = fakeWindow();
    const otherwise = vi.fn();
    expect(openLocalPageRemote(URL_, otherwise)).toBe(false);
    expect(w.open).not.toHaveBeenCalled();
    expect(otherwise).not.toHaveBeenCalled();
  });

  it("상태를 모르면 맡고, 꺼져 있었으면 창을 닫고 문서 타일 길로 조용히 한 번", async () => {
    const w = fakeWindow();
    ipc.invoke.mockRejectedValueOnce("[relay-off] 로컬 서버 보기가 꺼져 있습니다.");
    const otherwise = vi.fn();
    expect(openLocalPageRemote(URL_, otherwise)).toBe(true);
    await settle();
    expect(w.tab.close).toHaveBeenCalledTimes(1);
    expect(otherwise).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("다른 거절은 까닭을 알리고 문서 타일 길로 · 막힌 창도 문서 타일 길로", async () => {
    status.relay = { listening: true };
    fakeWindow();
    ipc.invoke.mockRejectedValueOnce("[relay-target] Aynx 가 쓰는 폴더의 파일은 열지 않습니다.");
    const otherwise = vi.fn();
    expect(openLocalPageRemote(URL_, otherwise)).toBe(true);
    await settle();
    expect(otherwise).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("Aynx 가 쓰는 폴더의 파일은 열지 않습니다.");

    const w = fakeWindow();
    w.open.mockReturnValueOnce(null);
    const again = vi.fn();
    expect(openLocalPageRemote(URL_, again)).toBe(true);
    await settle();
    expect(ipc.invoke).toHaveBeenCalledTimes(1);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("로컬 html 이 아니면 맡지 않는다(루프백 http 는 openWebLink 의 길)", () => {
    status.relay = { listening: true };
    const w = fakeWindow();
    expect(openLocalPageRemote("http://localhost:5173/", vi.fn())).toBe(false);
    expect(openLocalPageRemote("file://server/share/x.html", vi.fn())).toBe(false);
    expect(w.open).not.toHaveBeenCalled();
  });
});

describe("타일 안에서 보기 — 자리마다 장부", () => {
  const ticketAt = (port: number) => ({ url: `https://pc.ts.net:${port}/.aynx-relay/open?t=x`, publicPort: port });
  const tiles = ["t1", "t2", "t3", "t4"];
  const urls = ["http://localhost:5173/", "http://localhost:8080/", "file:///C:/site/index.html", "http://localhost:3000/"];

  beforeEach(() => {
    status.relay = { listening: true };
    ipc.invoke.mockReset();
  });
  afterEach(() => {
    for (const t of [...tiles, "t5"]) stopViewingLocalServer(t);
  });

  it("타일 넷이 서로 다른 자리에서 나란히 보고, 표 답의 주소를 틀에 쓴다", async () => {
    for (const [i, tile] of tiles.entries()) {
      ipc.invoke.mockResolvedValueOnce(ticketAt(8443 + i));
      const r = await viewLocalServer(tile, urls[i]!, () => true);
      expect(r).toEqual({ ok: true, src: `https://pc.ts.net:${8443 + i}/.aynx-relay/open?t=x` });
    }
    for (const [i, tile] of tiles.entries()) expect(relayTileOf(tile, urls[i]!)).toEqual({ kind: "viewing" });
  });

  it("같은 자리의 대상이 바뀌면 그 자리의 타일만 누르기 전으로", async () => {
    for (const [i, tile] of tiles.entries()) {
      ipc.invoke.mockResolvedValueOnce(ticketAt(8443 + i));
      await viewLocalServer(tile, urls[i]!, () => true);
    }
    // 다섯째 대상은 서버가 가장 오래된 자리(8443)를 갈아 끼웠다
    ipc.invoke.mockResolvedValueOnce({ ...ticketAt(8443), displaced: "localhost:5173" });
    await viewLocalServer("t5", "http://localhost:9000/", () => true);
    expect(relayTileOf("t1", urls[0]!)).toEqual({ kind: "idle" });
    expect(relayTileOf("t5", "http://localhost:9000/")).toEqual({ kind: "viewing" });
    for (const i of [1, 2, 3]) expect(relayTileOf(tiles[i]!, urls[i]!)).toEqual({ kind: "viewing" });
  });

  it("새 탭이 다른 자리에 열리면 틀은 그대로 · 보는 자리의 대상을 바꾸면 그 자리만 걷힌다", async () => {
    ipc.invoke.mockResolvedValueOnce(ticketAt(8443));
    await viewLocalServer("t1", urls[0]!, () => true);
    fakeWindow();
    ipc.invoke.mockResolvedValueOnce(ticketAt(8444));
    openLocalServer("http://localhost:8080/");
    await settle();
    expect(relayTileOf("t1", urls[0]!)).toEqual({ kind: "viewing" });
    ipc.invoke.mockResolvedValueOnce(ticketAt(8443));
    openLocalServer("http://localhost:3000/");
    await settle();
    expect(relayTileOf("t1", urls[0]!)).toEqual({ kind: "idle" });
  });
});
