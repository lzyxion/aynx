import { describe, expect, it } from "vitest";
import type { PaneNode, PaneSpec, TabSpec } from "$lib/session";
import { findOpenTile, parseDeviceOpen } from "./device-open";

const leaf = (pane: Record<string, unknown> & { id: string; kind: string }): PaneNode => ({ type: "leaf", pane: pane as unknown as PaneSpec });
const split = (a: PaneNode, b: PaneNode): PaneNode => ({ type: "split", dir: "row", ratio: 0.5, a, b }) as PaneNode;
const tab = (id: string, root: PaneNode) => ({ id, title: id, root }) as unknown as TabSpec;

describe("parseDeviceOpen — 이음매 너머의 값", () => {
  it("스트림 · 채팅 · 작업안 중 하나만 — 스트림이 먼저", () => {
    expect(parseDeviceOpen({ stream: "s1" })).toEqual({ stream: "s1", chat: null, plans: false });
    expect(parseDeviceOpen({ chat: "c1" })).toEqual({ stream: null, chat: "c1", plans: false });
    expect(parseDeviceOpen({ stream: "s1", chat: "c1", plans: true })).toEqual({ stream: "s1", chat: null, plans: false });
    expect(parseDeviceOpen({ plans: true })).toEqual({ stream: null, chat: null, plans: true });
  });

  it("빈 값 · 긴 값 · 글자가 아닌 값 · 아무것도 없으면 null", () => {
    expect(parseDeviceOpen(null)).toBeNull();
    expect(parseDeviceOpen("s1")).toBeNull();
    expect(parseDeviceOpen({})).toBeNull();
    expect(parseDeviceOpen({ stream: "" })).toBeNull();
    expect(parseDeviceOpen({ stream: 7 })).toBeNull();
    expect(parseDeviceOpen({ stream: "x".repeat(129) })).toBeNull();
    expect(parseDeviceOpen({ plans: "yes" })).toBeNull();
  });
});

describe("findOpenTile — 창마다 같은 이름으로 찾는다", () => {
  const tabs = [
    tab("t1", leaf({ id: "p1", kind: "local" })),
    tab("t2", split(leaf({ id: "p2", kind: "local", historyStreamId: "h-2" }), leaf({ id: "p3", kind: "chat", chat: { chatId: "ct-1" } }))),
  ];

  it("스트림 id = historyStreamId ?? id", () => {
    expect(findOpenTile(tabs, { stream: "p1", chat: null, plans: false })).toEqual({ tabId: "t1", paneId: "p1" });
    expect(findOpenTile(tabs, { stream: "h-2", chat: null, plans: false })).toEqual({ tabId: "t2", paneId: "p2" });
    expect(findOpenTile(tabs, { stream: "p2", chat: null, plans: false })).toBeNull();
  });

  it("채팅 id 는 채팅 타일에서만", () => {
    expect(findOpenTile(tabs, { stream: null, chat: "ct-1", plans: false })).toEqual({ tabId: "t2", paneId: "p3" });
    expect(findOpenTile(tabs, { stream: null, chat: "ct-x", plans: false })).toBeNull();
  });

  it("작업안은 타일이 없다", () => {
    expect(findOpenTile(tabs, { stream: null, chat: null, plans: true })).toBeNull();
  });
});
