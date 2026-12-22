import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PaneSpec, TabSpec } from "$lib/session";

// 누르기 → 타일 열기 → 끝(붙음 · 닫힘 · 실패)의 순서만 본다. 배치 · 세션 · 묻는 창은 모형이고 반응성은 없다.
const h = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  const effects: (() => void)[] = [];
  vi.stubGlobal("$effect", Object.assign((f: () => void) => void effects.push(f), { root: (f: () => void) => { f(); return () => {}; } }));
  return {
    effects,
    tabs: [] as TabSpec[],
    active: {} as Record<string, string>,
    sessions: {} as Record<string, number>,
    links: {} as Record<string, string>,
    prompting: false,
    remote: false,
  };
});
vi.mock("$lib/ipc", () => ({
  Channel: class {},
  listen: vi.fn(async () => () => {}),
  invoke: vi.fn(async (cmd: string, a: { stream: string }) => (cmd === "probe_session" ? { state: h.links[a.stream] ?? "none" } : undefined)),
}));
vi.mock("$lib/app/window.svelte.js", () => ({ get isRemote() { return h.remote; } }));
vi.mock("$lib/app/sessions.svelte.js", () => ({ sessionOf: (id: string) => h.sessions[id] ?? null }));
vi.mock("$lib/app/remote-home.svelte.js", () => ({
  liveSessionFor: () => h.tabs.flatMap((t) => listPanes(t.root)).map((p) => h.sessions[p.id]).find((s) => s !== undefined) ?? null,
}));
vi.mock("$lib/app/prompts.svelte.js", () => ({
  hostKeyPrompt: () => null, passphraseVisible: () => false, vaultUnlockVisible: () => false,
  passwordPrompt: () => (h.prompting ? { alias: "web" } : null), promptsBlocking: () => h.prompting,
}));
vi.mock("$lib/pane/focus", () => ({ focusPaneBody: vi.fn() }));
vi.mock("$lib/app/tabs.svelte.js", () => {
  const tabOfPane = (id: string) => h.tabs.find((t) => findPane(t.root, id)) ?? null;
  return {
    residentWindowTabs: () => h.tabs,
    tabOfPane,
    findPaneAnywhere: (id: string) => { const t = tabOfPane(id); return t ? findPane(t.root, id) : null; },
    paneOf: (t: TabSpec) => h.active[t.id] ?? findFirstPane(t.root).id,
    focusedPane: () => null,
    focusPane: vi.fn((tab: string, id: string) => { h.active[tab] = id; }),
    focusTile: vi.fn(),
    autoDirFor: () => "row",
    isLoneStart: (t: TabSpec) => t.root.type === "leaf" && t.root.pane.kind === "start",
    openPaneHere: vi.fn(),
    openPaneBeside: vi.fn((tabId: string, paneId: string, pane: PaneSpec) => {
      if (h.remote) return true;
      const t = h.tabs.find((x) => x.id === tabId)!;
      t.root = insertSubtree(t.root, paneId, "row", leafOf(pane), "after");
      return true;
    }),
    replaceTileWithTree: vi.fn((tabId: string, _id: string, node: TabSpec["root"]) => { h.tabs.find((x) => x.id === tabId)!.root = node; return true; }),
    replaceTile: vi.fn((tabId: string, id: string, pane: PaneSpec) => {
      const t = h.tabs.find((x) => x.id === tabId)!;
      t.root = replacePane(t.root, id, pane);
      h.active[tabId] = pane.id;
      return true;
    }),
  };
});

import { findFirstPane, findPane, insertSubtree, leafOf, listPanes, newLocalPane, newSshPane, newTab, replacePane, sessionStreamOf } from "$lib/session";
import { registerConnect } from "$lib/reconnect-registry";
import { CONNECT_QUIET_MS, CONNECT_QUIET_REMOTE_MS } from "$lib/remote-connect";
import { focusPane, focusTile, openPaneBeside, replaceTile, replaceTileWithTree } from "$lib/app/tabs.svelte.js";
import { connectingTo, connectPrompting, connectToRead } from "./remote-connect.svelte.js";

const ssh = () => newSshPane("web");
const hostTiles = () => h.tabs.flatMap((t) => listPanes(t.root)).filter((p) => p.kind === "ssh");
const setLink = (p: PaneSpec, state: string) => { h.links[sessionStreamOf(p)] = state; };

function tab(first: PaneSpec): { at: { tabId: string; paneId: string }; tab: TabSpec } {
  const t = newTab();
  t.root = leafOf(first);
  h.tabs.push(t);
  return { at: { tabId: t.id, paneId: first.id }, tab: t };
}
const startPane = (): PaneSpec => ({ id: "start-1", kind: "start", startProject: { projectId: "p", folder: "/srv", host: "web" } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(h, { tabs: [], active: {}, sessions: {}, links: {}, prompting: false, remote: false });
  h.effects.length = 0;
});
// 앞 시험의 연결을 닫힌 타일로 끝낸다 — 별칭마다 하나라 남으면 다음 누르기를 막는다
afterEach(async () => {
  h.tabs = [];
  h.prompting = false;
  await vi.advanceTimersByTimeAsync(CONNECT_QUIET_REMOTE_MS * 2);
  expect(connectingTo("web")).toBe(false);
  vi.useRealTimers();
});
afterAll(() => vi.unstubAllGlobals());

it("시작 화면 하나뿐인 탭 — 시작 화면을 남기고 옆에 열고, 붙으면 끝난다", async () => {
  const { at, tab: t } = tab(startPane());
  await connectToRead("web", at, ssh);
  expect(replaceTileWithTree).toHaveBeenCalledOnce();
  expect(openPaneBeside).not.toHaveBeenCalled();
  expect(listPanes(t.root).map((p) => p.kind)).toEqual(["start", "ssh"]);
  expect(findPane(t.root, "start-1")).not.toBeNull();
  expect(connectingTo("WEB ")).toBe(true);
  h.sessions[hostTiles()[0].id] = 7;
  expect(connectingTo("web")).toBe(false);
});

it("다른 타일이 있는 탭 — 옆에 열되 포커스를 옮기지 않는다", async () => {
  const { at } = tab(newLocalPane());
  await connectToRead("web", at, ssh);
  expect(openPaneBeside).toHaveBeenCalledWith(at.tabId, at.paneId, expect.objectContaining({ kind: "ssh" }), undefined, false);
});

it("두 번 눌러도 하나만 열린다 — 답을 기다리는 사이에도, 연결 중에도", async () => {
  const { at } = tab(startPane());
  await Promise.all([connectToRead("web", at, ssh), connectToRead("web", at, ssh)]);
  setLink(hostTiles()[0], "opening");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(connectingTo("web")).toBe(true);
  await connectToRead("web", at, ssh);
  expect(hostTiles()).toHaveLength(1);
});

it("실패하면 다시 누를 수 있고, 죽은 타일 자리를 갈아 끼우되 포커스는 그대로다", async () => {
  const { at } = tab(startPane());
  await connectToRead("web", at, ssh);
  const first = hostTiles()[0];
  setLink(first, "opening");
  await vi.advanceTimersByTimeAsync(5_000);
  setLink(first, "none");
  await vi.advanceTimersByTimeAsync(CONNECT_QUIET_MS + 1_500);
  expect(connectingTo("web")).toBe(false);
  await connectToRead("web", at, ssh);
  expect(replaceTile).toHaveBeenCalledOnce();
  expect(hostTiles()).toHaveLength(1);
  expect(hostTiles()[0].id).not.toBe(first.id);
  expect(focusPane).toHaveBeenCalledWith(at.tabId, "start-1");
});

it("한 번 붙었던 타일은 갈아 끼우지 않는다 — 화면 이력이 있다", async () => {
  const { at } = tab(startPane());
  await connectToRead("web", at, ssh);
  const id = hostTiles()[0].id;
  h.sessions[id] = 3;
  for (const f of [...h.effects]) f();
  await vi.advanceTimersByTimeAsync(1_000);
  delete h.sessions[id];
  await connectToRead("web", at, ssh);
  expect(replaceTile).not.toHaveBeenCalled();
  expect(hostTiles()).toHaveLength(2);
});

it("타일을 닫으면 곧 다시 누를 수 있다", async () => {
  const { at, tab: t } = tab(startPane());
  await connectToRead("web", at, ssh);
  setLink(hostTiles()[0], "opening");
  t.root = leafOf(startPane());
  await vi.advanceTimersByTimeAsync(800);
  expect(connectingTo("web")).toBe(false);
});

it("비밀번호를 묻는 동안은 실패로 세지 않는다", async () => {
  const { at } = tab(startPane());
  await connectToRead("web", at, ssh);
  h.prompting = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(connectingTo("web")).toBe(true);
  expect(connectPrompting("web")).toBe(true);
  expect(connectPrompting("db")).toBe(false);
});

it("연결 대기 타일은 새로 열지 않고 그것을 붙인다 — 실패해 대기로 돌아오면 다시 누를 수 있다", async () => {
  const pane = { ...ssh(), deferred: true };
  const { at } = tab(pane);
  const connect = vi.fn(() => void delete (pane as PaneSpec).deferred);
  const off = registerConnect(pane.id, connect);
  expect(await connectToRead("web", at, ssh)).toBe("reconnect");
  expect(connect).toHaveBeenCalledOnce();
  expect(hostTiles()).toHaveLength(1);
  setLink(pane, "opening");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(connectingTo("web")).toBe(true);
  pane.deferred = true;
  await vi.advanceTimersByTimeAsync(800);
  expect(connectingTo("web")).toBe(false);
  off();
});

it("원격 창 — 요청만 보내고, 메인 PC 에 선 타일은 다음 누르기에 보여 준다", async () => {
  h.remote = true;
  const { at, tab: t } = tab(newLocalPane());
  await connectToRead("web", at, ssh);
  expect(hostTiles()).toHaveLength(0);
  const mirrored = ssh();
  setLink(mirrored, "attached");
  t.root = insertSubtree(t.root, at.paneId, "row", leafOf(mirrored), "after");
  await vi.advanceTimersByTimeAsync(CONNECT_QUIET_REMOTE_MS + 1_500);
  expect(connectingTo("web")).toBe(false);
  expect(await connectToRead("web", at, ssh)).toBe("reveal");
  expect(focusTile).toHaveBeenCalledWith(at.tabId, mirrored.id);
  expect(openPaneBeside).toHaveBeenCalledOnce();
});
