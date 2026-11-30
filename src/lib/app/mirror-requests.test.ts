import { beforeEach, expect, it, vi } from "vitest";
import type { TabSpec } from "$lib/session";
import type { LayoutRequest } from "$lib/mirror/request";

// 원격 창 닫기의 물음 — 일하는 타일은 원격 창이 묻고(쉬는 세션 타일은 묻지 않는다), 메인 PC 는 받은 닫기를 다시 묻지 않는다(화면에 확인 창이 뜨지 않는다).
const h = vi.hoisted(() => ({ tabs: [] as TabSpec[], sink: null as ((req: LayoutRequest) => void) | null }));
vi.mock("$lib/ipc", () => ({ Channel: class {}, invoke: vi.fn(async () => undefined), isRemote: true }));
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn() }));
vi.mock("$lib/app/window.svelte.js", () => ({ isMainWindow: false }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/doc-dirty.svelte.js", () => ({ isDocDirty: () => false }));
vi.mock("$lib/app/db-tx", () => ({ hasOpenDbTx: () => false }));
vi.mock("$lib/app/unsaved-docs", () => ({ confirmUnsavedClose: vi.fn(async () => true) }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  residentWindowTabs: () => h.tabs, currentWorkspaceTabs: () => h.tabs, docNameOf: (id: string) => id,
  setRemoteLayoutSink: (f: ((req: LayoutRequest) => void) | null) => { h.sink = f; },
  closePaneNow: vi.fn(), closePaneIn: vi.fn(), closeTab: vi.fn(),
}));
vi.mock("$lib/app/mirror.svelte.js", () => ({
  closeOwnInstance: vi.fn(), isOwnInstance: () => false, mirrorSource: () => "home",
  homeTabKey: (id: string) => `i:${id}`, homeTileKey: (id: string) => `i:${id}`,
}));
vi.mock("$lib/app/workspaces.svelte.js", () => ({ currentWorkspaceId: () => "w", workspaceList: () => [] }));
vi.mock("$lib/app/orchestration.svelte.js", () => ({ openOrchTabForRemote: vi.fn() }));
vi.mock("$lib/app/panes.svelte.js", () => ({ applyFileUiChange: vi.fn() }));

import { leafOf, newChatTilePane, newLocalPane, newTab, type PaneSpec } from "$lib/session";
import { invoke } from "$lib/ipc";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { closePaneIn, closePaneNow } from "$lib/app/tabs.svelte.js";
import { chatTileBusy, setChatTileBusy } from "$lib/app/chat-tile-busy";
import { setTileWorkProbe } from "$lib/app/working-tiles";
import { applyLayoutRequest, startRemoteLayoutRequests } from "./mirror-requests.svelte";

const chatPane = (): PaneSpec => newChatTilePane({ chatId: `ct-${crypto.randomUUID()}`, cli: "claude", model: "", effort: "", cwd: "C:/w" });

function tabOf(...panes: PaneSpec[]): TabSpec {
  const tab = newTab();
  tab.root = panes.length === 1 ? leafOf(panes[0]) : { type: "split", dir: "row", ratio: 0.5, a: leafOf(panes[0]), b: leafOf(panes[1]) };
  h.tabs.push(tab);
  return tab;
}

const sent = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "mirror_request").map(([, a]) => (a as { request: LayoutRequest }).request);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.tabs.splice(0);
  vi.clearAllMocks();
  setTileWorkProbe(chatTileBusy);
  startRemoteLayoutRequests();
});

it("원격 창 — 바쁜 채팅 타일 닫기는 보내기 전에 묻고 · 취소면 보내지 않는다", async () => {
  const p = chatPane();
  tabOf(p);
  setChatTileBusy(p.id, true);
  vi.mocked(askConfirm).mockResolvedValueOnce(false);
  h.sink!({ op: "closeTile", tile: p.id });
  await settle();
  expect(askConfirm).toHaveBeenCalledTimes(1);
  expect(sent()).toEqual([]);
  vi.mocked(askConfirm).mockResolvedValueOnce(true);
  h.sink!({ op: "closeTile", tile: p.id });
  await settle();
  expect(sent()).toEqual([{ op: "closeTile", tile: `i:${p.id}` }]);
  setChatTileBusy(p.id, false);
});

it("원격 창 — 한가한 채팅 타일은 묻지 않고 보낸다", async () => {
  const p = chatPane();
  tabOf(p);
  h.sink!({ op: "closeTile", tile: p.id });
  await settle();
  expect(askConfirm).not.toHaveBeenCalled();
  expect(sent()).toHaveLength(1);
});

it("원격 창 — 쉬는 세션 타일 · 탭은 묻지 않고 보낸다", async () => {
  const shell = newLocalPane();
  const tab = tabOf(shell);
  h.sink!({ op: "closeTile", tile: shell.id });
  h.sink!({ op: "closeTabs", tabs: [tab.id] });
  await settle();
  expect(askConfirm).not.toHaveBeenCalled();
  expect(sent()).toEqual([{ op: "closeTile", tile: `i:${shell.id}` }, { op: "closeTabs", tabs: [`i:${tab.id}`] }]);
});

it("원격 창 — 일하는 세션 타일은 묻고 · 취소면 보내지 않는다", async () => {
  const shell = newLocalPane();
  tabOf(shell);
  setTileWorkProbe((id) => id === shell.id);
  vi.mocked(askConfirm).mockResolvedValueOnce(false);
  h.sink!({ op: "closeTile", tile: shell.id });
  await settle();
  expect(vi.mocked(askConfirm).mock.calls.map(([body]) => body)).toEqual([`pane.closeWorking.body\n\n· ${shell.id}`]);
  expect(sent()).toEqual([]);
});

it("원격 창 — 탭 묶음에 일하는 셸 · 바쁜 채팅 타일이 함께여도 한 번만 묻는다", async () => {
  const p = chatPane();
  const shell = newLocalPane();
  const tab = tabOf(shell, p);
  setChatTileBusy(p.id, true);
  setTileWorkProbe((id) => id === shell.id || chatTileBusy(id));
  vi.mocked(askConfirm).mockResolvedValueOnce(true);
  h.sink!({ op: "closeTabs", tabs: [tab.id] });
  await settle();
  expect(vi.mocked(askConfirm).mock.calls.map(([body]) => body)).toEqual([`pane.closeWorkingMany.body\n\n· ${shell.id}\n· ${p.id}`]);
  expect(sent()).toEqual([{ op: "closeTabs", tabs: [`i:${tab.id}`] }]);
  setChatTileBusy(p.id, false);
});

it("메인 PC — 원격이 보낸 바쁜 채팅 타일 닫기는 다시 묻지 않고 닫는다", () => {
  const p = chatPane();
  const tab = tabOf(p);
  setChatTileBusy(p.id, true);
  expect(applyLayoutRequest({ op: "closeTile", tile: `i:${p.id}` }, "phone")).toBeNull();
  expect(closePaneNow).toHaveBeenCalledWith(tab.id, p.id);
  expect(closePaneIn).not.toHaveBeenCalled();
  expect(askConfirm).not.toHaveBeenCalled();
  setChatTileBusy(p.id, false);
});
