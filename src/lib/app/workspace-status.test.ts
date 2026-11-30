import { beforeEach, describe, expect, it, vi } from "vitest";

// 보조 창 보고 → 주 창 — 채팅 잎도 `tiles` 에 실려 세션 판 AI 카드 · [타일로 가기](chatId)가 같은 줄을 읽는다.
const state = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return {
    main: true,
    handlers: new Map<string, (event: { payload: unknown }) => void>(),
    emitted: [] as { target: string; event: string; payload: unknown }[],
  };
});
vi.mock("../ipc", () => ({
  isRemote: false,
  invoke: vi.fn(() => Promise.resolve()),
  emit: vi.fn(() => Promise.resolve()),
  emitTo: vi.fn((target: string, event: string, payload: unknown) => {
    state.emitted.push({ target, event, payload });
    return Promise.resolve();
  }),
  listen: vi.fn((event: string, handler: (event: { payload: unknown }) => void) => {
    state.handlers.set(event, handler);
    return Promise.resolve(() => {});
  }),
}));
vi.mock("$lib/context", () => ({ currentWindowLabel: () => "aux-1", tileCode: (label: string, paneId: string) => `${label}:${paneId}` }));
vi.mock("./workspaces.svelte.js", () => ({ workspaceList: () => [], workspaceMainWindow: () => state.main }));
vi.mock("$lib/workspaces/status", () => ({ rawWorkspaceDots: () => ({}) }));
vi.mock("$lib/workspaces/window-events", () => ({ requestWindow: vi.fn(() => Promise.resolve(null)) }));

import { invoke } from "../ipc";
import { requestWindow } from "$lib/workspaces/window-events";
import {
  auxAgentTiles,
  auxPaneWorkspaces,
  auxProjectLocations,
  auxWindowRows,
  focusAuxStream,
  focusAuxTile,
  listenWorkspaceStatus,
  publishWorkspaceStatus,
} from "./workspace-status.svelte.js";

const tile = { workspaceId: "w1", streamId: "s-1", tabId: "t1", paneId: "p1", status: null, connected: true };
const chat = {
  workspaceId: "w1", streamId: "ct-abc", tabId: "t1", paneId: "p2", status: null, connected: true,
  kind: "local" as const, alias: null, agent: { kind: "codex", status: "running" as const },
};

async function report(payload: unknown): Promise<void> {
  await listenWorkspaceStatus();
  state.handlers.get("workspace-status")!({ payload });
}

describe("workspace-status — 채팅 잎", () => {
  beforeEach(() => {
    state.main = true;
    state.emitted.length = 0;
    vi.mocked(invoke).mockClear();
    vi.mocked(requestWindow).mockClear();
  });

  it("tiles 의 채팅 잎 → focusAuxStream(chatId) 참 · focus_window 를 부른다", async () => {
    await report({ label: "aux-1", dots: {}, tiles: [tile, chat] });
    expect(focusAuxStream("ct-abc")).toBe(true);
    expect(invoke).toHaveBeenCalledWith("focus_window", { label: "aux-1" });
    await Promise.resolve();
    await Promise.resolve();
    expect(requestWindow).toHaveBeenCalledWith("aux-1", { kind: "focus", streamId: "ct-abc" });
  });

  it("세션 판 재료 — 줄 · AI 카드 · 워크스페이스 주인에 채팅 잎이 들고 끊김이 아니다", async () => {
    await report({ label: "aux-1", dots: {}, tiles: [tile, chat] });
    const rows = auxWindowRows().filter((r) => r.tabId === "aux-1:t1");
    expect(rows.map((r) => [r.streamId, r.connected, r.attention])).toEqual([["s-1", true, null], ["ct-abc", true, null]]);
    expect(auxAgentTiles().get("aux-1:p2")).toMatchObject({ ai: "codex", status: "running", signals: null });
    expect(auxPaneWorkspaces().get("aux-1:p2")).toBe("w1");
  });

  it("채팅 잎의 [타일로 가기] — focusAuxTile 이 chatId 를 streamId 로 보낸다", async () => {
    await report({ label: "aux-1", dots: {}, tiles: [tile, chat] });
    expect(focusAuxTile("aux-1:p2")).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(requestWindow).toHaveBeenCalledWith("aux-1", { kind: "focus", streamId: "ct-abc" });
  });

  it("위치가 없는 보고의 폴백 — 채팅 잎은 폴더가 없어 프로젝트에 걸리지 않는다", async () => {
    await report({ label: "aux-3", dots: {}, tiles: [chat] });
    const loc = auxProjectLocations().find((l) => l.paneId === "aux-3:p2");
    expect(loc?.folder).toBeNull();
    expect(loc?.host).toBeNull();
  });

  it("모르는 chatId → 거짓", async () => {
    await report({ label: "aux-2", dots: {}, tiles: [tile] });
    expect(focusAuxStream("ct-old")).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("보조 창의 보고 — 받은 tiles 그대로 싣는다", () => {
    state.main = false;
    publishWorkspaceStatus({}, [tile, chat], []);
    const sent = state.emitted.at(-1)!;
    expect(sent.event).toBe("workspace-status");
    const p = sent.payload as { tiles: { streamId: string }[]; chatStreams?: unknown };
    expect(p.tiles.map((t) => t.streamId)).toEqual(["s-1", "ct-abc"]);
    expect(p.chatStreams).toBeUndefined();
  });
});
