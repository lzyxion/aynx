import { describe, expect, it, vi } from "vitest";
import {
  openRelayTab,
  relayAuthority,
  relayKeyLabel,
  relayTarget,
  relayView,
  relayViewKey,
  type RelayOpenDeps,
  type RelayTab,
  type RelayTicket,
} from "$lib/web/relay";

describe("relayTarget — Rust `relay_rules::parse_target` 와 같은 규칙", () => {
  it("루프백 http 셋 · 포트 · 경로 · 조각 버림", () => {
    expect(relayTarget("http://localhost:5173/")).toEqual({ host: "localhost", port: 5173, path: "/" });
    expect(relayTarget("http://LOCALHOST:5173")).toEqual({ host: "localhost", port: 5173, path: "/" });
    expect(relayTarget("HTTP://127.0.0.1:8080/a/b?c=1#top")).toEqual({ host: "127.0.0.1", port: 8080, path: "/a/b?c=1" });
    expect(relayTarget("http://[::1]:3000?x")).toEqual({ host: "[::1]", port: 3000, path: "/?x" });
    expect(relayTarget("http://localhost")).toEqual({ host: "localhost", port: 80, path: "/" });
    expect(relayTarget("  http://localhost:5173/  ")?.port).toBe(5173);
    expect(relayAuthority(relayTarget("http://[::1]:3000/")!)).toBe("[::1]:3000");
    expect(relayTarget("http://localhost:5173/문서?q=가")?.path).toBe("/문서?q=가");
  });

  it("다른 스킴 · 다른 호스트 · 닮은 이름은 아님", () => {
    for (const url of [
      "https://localhost:5173/",
      "ws://localhost:5173/",
      "http://localhost.evil.com/",
      "http://evil.com/localhost",
      "http://127.0.0.2:5173/",
      "http://0x7f.1:5173/",
      "http://2130706433/",
      "http://0.0.0.0:5173/",
      "http://localhost.:5173/",
      "http://mypc.tail1234.ts.net:5173/",
      "localhost:5173",
      "//localhost:5173/",
    ]) {
      expect(relayTarget(url), url).toBeNull();
    }
  });

  it("userinfo · 모양 · 포트 · 경로가 어긋나면 아님", () => {
    for (const url of [
      "http://user@localhost:5173/",
      "http://localhost:5173@evil.com/",
      "http://localhost:/",
      "http://localhost:0/",
      "http://localhost:65536/",
      "http://localhost:51a/",
      "http://[::1/",
      "http://[::1]x/",
      "http://a:b:c/",
      "http://localhost:5173/a b",
      "http://localhost:5173/a\\b",
      "http://localhost:5173//evil.com",
      "http://localhost:5173/.aynx-relay/open?t=x",
      "http://localhost:5173/.AYNX-RELAY",
      "",
      `http://localhost/${"a".repeat(2100)}`,
    ]) {
      expect(relayTarget(url), url).toBeNull();
    }
  });
});

describe("relayView — 루프백 서버 또는 메인 PC 의 로컬 html", () => {
  it("서버는 relayTarget 그대로 · 로컬 html 은 파일 주소 · 그 밖은 없음", () => {
    expect(relayView("http://localhost:5173/a")).toEqual({ kind: "server", target: { host: "localhost", port: 5173, path: "/a" } });
    expect(relayView(" file:///C:/a%20b/x.html ")).toEqual({ kind: "page", url: "file:///C:/a%20b/x.html" });
    for (const url of ["file://server/share/x.html", "file:////server/share/x.html", "file:///C:/x.txt", "file:///x.html", "https://a.com/x.html", "C:\\x.html", ""]) {
      expect(relayView(url), url).toBeNull();
    }
    // 사람이 적는 칸의 판정(`relayTarget`)은 넓히지 않는다
    expect(relayTarget("file:///C:/x.html")).toBeNull();
  });

  it("장부 열쇠 · 보이는 글자 — 로컬 html 은 쿼리 · 조각을 떼고 파일 이름으로 보인다", () => {
    const page = relayView("file:///C:/docs/%ED%95%9C.html?a=1#top")!;
    expect(relayViewKey(page)).toBe("file:///C:/docs/%ED%95%9C.html");
    expect(relayKeyLabel(relayViewKey(page))).toBe("한.html");
    const server = relayView("http://[::1]:3000/x")!;
    expect(relayViewKey(server)).toBe("[::1]:3000");
    expect(relayKeyLabel("[::1]:3000")).toBe("[::1]:3000");
  });
});

describe("openRelayTab — 빈 창 → 표 → opener 끊기 → 이동", () => {
  function fakeTab() {
    const log: string[] = [];
    const tab: RelayTab = {
      opener: { app: true },
      location: { replace: (u: string) => log.push(`go ${u} opener=${tab.opener === null ? "null" : "set"}`) },
      close: () => log.push("close"),
    };
    return { tab, log };
  }

  it("창은 표를 기다리기 전에 연다 · 이동 전에 opener 를 끊는다", async () => {
    const { tab, log } = fakeTab();
    let resolve!: (v: RelayTicket) => void;
    const deps: RelayOpenDeps = {
      open: vi.fn(() => tab),
      ticket: vi.fn(() => new Promise<RelayTicket>((r) => (resolve = r))),
    };
    const pending = openRelayTab("http://localhost:5173/", deps);
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(deps.ticket).toHaveBeenCalledWith("http://localhost:5173/");
    expect(log).toEqual([]);
    resolve({ url: "https://pc.ts.net:8445/.aynx-relay/open?t=abc", publicPort: 8445 });
    expect(await pending).toEqual({ ok: true, via: "relay", slot: 8445 });
    expect(log).toEqual(["go https://pc.ts.net:8445/.aynx-relay/open?t=abc opener=null"]);
  });

  it("창이 막히면 표를 청하지 않는다", async () => {
    const deps: RelayOpenDeps = { open: () => null, ticket: vi.fn() };
    expect(await openRelayTab("http://localhost:5173/", deps)).toEqual({ ok: false, reason: "blocked" });
    expect(deps.ticket).not.toHaveBeenCalled();
  });

  it("표를 못 받으면 그 창을 닫고 오류를 돌려준다", async () => {
    const { tab, log } = fakeTab();
    const error = "[relay-app-port] 47821 포트는 Aynx 가 쓰고 있어 열 수 없습니다.";
    const r = await openRelayTab("http://localhost:47821/", { open: () => tab, ticket: () => Promise.reject(error) });
    expect(r).toEqual({ ok: false, reason: "failed", error });
    expect(log).toEqual(["close"]);
  });

  it("fallback — 중계가 꺼져 있었으면 같은 창에서 원래 주소(opener 끊고) · 다른 거절은 닫는다", async () => {
    const off = () => Promise.reject("[relay-off] 로컬 서버 보기가 꺼져 있습니다.");
    const a = fakeTab();
    expect(await openRelayTab("http://localhost:5173/", { open: () => a.tab, ticket: off }, { fallback: true })).toEqual({ ok: true, via: "direct" });
    expect(a.log).toEqual(["go http://localhost:5173/ opener=null"]);
    const b = fakeTab();
    expect((await openRelayTab("http://localhost:5173/", { open: () => b.tab, ticket: off })).ok).toBe(false);
    expect(b.log).toEqual(["close"]);
    const c = fakeTab();
    const target = () => Promise.reject("[relay-target] 열 수 없는 경로입니다.");
    expect((await openRelayTab("http://localhost:5173/", { open: () => c.tab, ticket: target }, { fallback: true })).ok).toBe(false);
    expect(c.log).toEqual(["close"]);
  });
});
