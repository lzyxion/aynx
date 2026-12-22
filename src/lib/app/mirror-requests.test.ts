import { afterAll, beforeEach, expect, it, vi } from "vitest";
import type { PaneSpec, TabSpec } from "$lib/session";
import type { LayoutRequest } from "$lib/mirror/request";
import type { PaneView } from "$lib/mirror/snapshot";
import type { RemoteLayoutResult } from "$lib/app/tabs.svelte.js";

// 원격 창 닫기의 물음 — 일하는 타일은 원격 창이 묻고(쉬는 세션 타일은 묻지 않는다), 메인 PC 는 받은 닫기를 다시 묻지 않는다(화면에 확인 창이 뜨지 않는다).
const h = vi.hoisted(() => {
  const id = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(id, { raw: id }));
  return {
    tabs: [] as TabSpec[], remote: true, source: "home", view: null as PaneView | null, lent: false,
    sink: null as ((req: LayoutRequest) => Promise<RemoteLayoutResult>) | null,
  };
});
vi.mock("$lib/ipc", () => ({ Channel: class {}, invoke: vi.fn(async () => undefined), listen: vi.fn(async () => () => {}), get isRemote() { return h.remote; } }));
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn() }));
vi.mock("$lib/app/window.svelte.js", () => ({ get isMainWindow() { return !h.remote; }, get isRemote() { return h.remote; } }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/app/veil.svelte.js", () => ({ veilVisible: () => false }));
vi.mock("$lib/app/producer-chat.svelte.js", () => ({ rememberAlbumFirst: vi.fn(), fillProducer: vi.fn() }));
vi.mock("$lib/app/orch-pulse.svelte.js", () => ({ runSummaryOf: () => null }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/doc-dirty.svelte.js", () => ({ isDocDirty: vi.fn(() => false), setDocDirty: vi.fn() }));
vi.mock("$lib/app/db-tx", () => ({ hasOpenDbTx: () => false, confirmDbTxClose: vi.fn(async () => true) }));
vi.mock("$lib/app/query.svelte.js", () => ({ lendQueryAtMount: vi.fn(), noteQueryTabs: vi.fn(), queryLent: () => h.lent }));
vi.mock("$lib/app/unsaved-docs", () => ({ confirmUnsavedClose: vi.fn(async () => true) }));
vi.mock("$lib/app/tabs.svelte.js", async (importOriginal) => {
  const tabs = await importOriginal<typeof import("$lib/app/tabs.svelte.js")>();
  return {
    ...tabs,
    setRemoteLayoutSink: (f: typeof h.sink) => { h.sink = f; tabs.setRemoteLayoutSink(f); },
    docNameOf: (id: string) => id,
    replaceTile: vi.fn(tabs.replaceTile), selectTab: vi.fn(tabs.selectTab), focusPane: vi.fn(tabs.focusPane),
    closePaneNow: vi.fn(), closePaneIn: vi.fn(),
  };
});
vi.mock("$lib/app/mirror.svelte.js", () => ({
  closeOwnInstance: vi.fn(), isOwnInstance: () => false, mirrorSource: () => h.source,
  expectQueryTiles: vi.fn(() => []), dropTakeExpects: vi.fn(),
  mirrorViewOf: () => h.view,
  homeTabKey: (id: string) => `i:${id}`, homeTileKey: (id: string) => `i:${id}`,
}));
vi.mock("$lib/app/workspaces.svelte.js", () => ({
  currentWorkspaceId: () => "w",
  workspaceList: () => [{ id: "w", materialized: true }, { id: "w-hidden", materialized: true }, { id: "w-cold", materialized: false }],
  ensureWorkspaceKeys: (tab: TabSpec, id = "w") => {
    tab.workspaceId = id;
    tab.tabKey ??= tab.id;
    for (const pane of listPanes(tab.root)) pane.tileKey ??= pane.id;
  },
  noteWorkspaceLastTab: vi.fn(), switchWorkspace: vi.fn(),
}));
vi.mock("$lib/app/workspace-status.svelte.js", () => ({ focusAuxTile: vi.fn() }));
vi.mock("$lib/app/bell.svelte.js", () => ({ clearBellMarks: vi.fn(), hasBellMark: () => false }));
vi.mock("$lib/app/agent-unseen.svelte.js", () => ({ clearAgentUnseen: vi.fn() }));
vi.mock("$lib/app/console.svelte.js", () => ({ bumpBlocks: vi.fn() }));
vi.mock("$lib/app/usage-view.svelte.js", () => ({ leaveCoverView: () => false, coverViewOpen: () => false }));
vi.mock("$lib/pane/tab-slide.svelte.js", () => ({ clearTabSlide: vi.fn(), requestTabSlide: vi.fn() }));
vi.mock("$lib/pane/focus", () => ({ focusPaneBody: vi.fn() }));
vi.mock("$lib/layout-anim.svelte.js", () => ({ CLOSE_SLIDE_DELAY_MS: 120, noteTileClosing: vi.fn(), withLayoutAnim: vi.fn((change: () => void) => change()) }));
vi.mock("$lib/app/panes.svelte.js", () => ({ applyFileUiChange: vi.fn() }));
vi.mock("$lib/tear", () => ({ isHandoff: () => false }));
vi.mock("$lib/app/agent-sessions.svelte.js", () => ({
  noteChatTileConversation: vi.fn(), scheduleConversationRefresh: vi.fn(), unlinkAgentSession: vi.fn(),
  conversationList: () => null, resumeChatTile: vi.fn(), linkOpenedConversation: vi.fn(),
  conversationKeep: (s: { model: string | null }) => ({ model: s.model ?? "", effort: "", permMode: null }),
  confirmedAgentLinkOf: (id: string) => h.tabs.flatMap((tab) => listPanes(tab.root)).find((pane) => pane.id === id)?.agentLink ?? null,
}));
vi.mock("$lib/app/agent-status.svelte.js", () => ({ agentKindOf: (pane: PaneSpec) => pane.agentLink?.agent ?? null, agentTurnBusy: vi.fn(() => false) }));
vi.mock("$lib/context", () => ({ agentSessionLaunchSpec: vi.fn(), agentSessionRemoteResumeSpec: vi.fn() }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: { chatTile: true } }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ refreshWorktreeChangesAfterTurn: vi.fn() }));
vi.mock("$lib/app/chat-tile-notify", () => ({ noteChatTileEvent: vi.fn() }));
vi.mock("$lib/app/agent-banners.svelte.js", () => ({ dropAgentBanner: vi.fn() }));
vi.mock("$lib/app/pane-git.svelte.js", () => ({ refreshPaneGitAfterTurn: vi.fn() }));

import { leafOf, listPanes, newAiPane, newChatTilePane, newLocalPane, newSshPane, newTab } from "$lib/session";
import { invoke } from "$lib/ipc";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { activeTabId, applyMirrorTabs, closePaneIn, closePaneNow, focusPane, paneOf, replaceTile, residentWindowTabs, selectTab } from "$lib/app/tabs.svelte.js";
import { noteWorkspaceLastTab, switchWorkspace } from "$lib/app/workspaces.svelte.js";
import { withLayoutAnim } from "$lib/layout-anim.svelte.js";
import { isDocDirty } from "$lib/app/doc-dirty.svelte.js";
import { agentSessionLaunchSpec, agentSessionRemoteResumeSpec } from "$lib/context";
import { noteSession } from "$lib/app/sessions.svelte.js";
import { linkOpenedConversation, resumeChatTile } from "$lib/app/agent-sessions.svelte.js";
import { agentTurnBusy } from "$lib/app/agent-status.svelte.js";
import { showNotice } from "$lib/app/notice";
import { fillProducer } from "$lib/app/producer-chat.svelte.js";
import { focusPaneBody } from "$lib/pane/focus";
import { focusAuxTile } from "$lib/app/workspace-status.svelte.js";
import { chatTileBusy, setChatTileBusy } from "$lib/app/chat-tile-busy";
import { setTileWorkProbe } from "$lib/app/working-tiles";
import { applyLayoutRequest, startMirrorRequests, startRemoteLayoutRequests } from "./mirror-requests.svelte";
import { dropTakeExpects, expectQueryTiles } from "$lib/app/mirror.svelte.js";
import { lendQueryAtMount, noteQueryTabs } from "$lib/app/query.svelte.js";
import { chatTileLiveOf, observeChatTile, takeChatTileDraft } from "./chat-tile-live.svelte";
import { mirrorWaitingForChat, switchTile, terminalWaitingForChat, tileSwitchOf } from "./tile-switch.svelte.js";

const chatPane = (): PaneSpec => newChatTilePane({ chatId: `ct-${crypto.randomUUID()}`, cli: "claude", model: "", effort: "", cwd: "C:/w" });

function tabOf(...panes: PaneSpec[]): TabSpec {
  const tab = newTab();
  tab.workspaceId = "w";
  tab.root = panes.length === 1 ? leafOf(panes[0]) : { type: "split", dir: "row", ratio: 0.5, a: leafOf(panes[0]), b: leafOf(panes[1]) };
  h.tabs.push(tab);
  return tab;
}

const sent = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "mirror_request").map(([, a]) => (a as { request: LayoutRequest }).request);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.remote = true;
  applyMirrorTabs([], null, {}, false);
  h.tabs = residentWindowTabs();
  h.source = "home";
  h.view = null;
  h.lent = false;
  vi.clearAllMocks();
  setTileWorkProbe(chatTileBusy);
  startRemoteLayoutRequests();
});
afterAll(() => vi.unstubAllGlobals());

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

function hiddenLayout() {
  const homePane = newLocalPane();
  const home = tabOf(homePane);
  const a = newLocalPane();
  const b = newLocalPane();
  const hidden = tabOf(a, b);
  hidden.workspaceId = "w-hidden";
  selectTab(home.id);
  vi.mocked(selectTab).mockClear();
  h.remote = false;
  const homeRoot = home.root;
  const expectSameHome = () => {
    expect(activeTabId()).toBe(home.id);
    expect(paneOf(home)).toBe(homePane.id);
    expect(home.root).toBe(homeRoot);
    expect(selectTab).not.toHaveBeenCalled();
    expect(switchWorkspace).not.toHaveBeenCalled();
    expect(withLayoutAnim).not.toHaveBeenCalled();
  };
  return { home, homePane, hidden, a, b, expectSameHome };
}

const apply = (req: LayoutRequest) => applyLayoutRequest(req, "phone");
const key = (target: { id: string }) => `i:${target.id}`;

it.each([
  { workspace: "w-hidden", closed: false },
  { workspace: "w-hidden", closed: true },
  { workspace: "w", closed: false },
  { workspace: "w", closed: true },
])("원격 스웜은 메인 PC 화면과 키보드 포커스를 유지한다 ($workspace, 닫힘 $closed)", async ({ workspace, closed }) => {
  const { startMirroredAlbum } = await import("./album-tile.svelte.js");
  const { hidden, expectSameHome } = hiddenLayout();
  const chat = chatPane();
  hidden.root = leafOf(chat);
  hidden.workspaceId = workspace;
  vi.mocked(invoke).mockResolvedValueOnce({ chat: "pc", runId: "run", repo: "repo", sent: false });
  const pending = startMirroredAlbum({ tile: chat.chat!.chatId, clientId: "id", text: "목표", mentions: [] });
  if (closed) h.tabs.splice(h.tabs.indexOf(hidden), 1);
  await pending;
  const placed = h.tabs.find((tab) => listPanes(tab.root).some((p) => p.producer?.chatId === "pc"))!;
  expect(placed.workspaceId).toBe(workspace);
  expect(placed === hidden).toBe(!closed);
  const [producer, progress] = listPanes(placed.root);
  expect(paneOf(placed)).toBe(producer.id);
  expect(progress.run?.runId).toBe("run");
  expectSameHome();
  expect(focusAuxTile).not.toHaveBeenCalled();
  expect(focusPaneBody).not.toHaveBeenCalled();
  expect(fillProducer).not.toHaveBeenCalled();
});

it("현재 탭의 다른 타일에서 원격 스웜을 시작해도 쓰던 타일이 선택되어 있다", async () => {
  const { startMirroredAlbum } = await import("./album-tile.svelte.js");
  h.remote = false;
  const chat = chatPane();
  const typing = newLocalPane();
  const tab = tabOf(chat, typing);
  selectTab(tab.id);
  focusPane(tab.id, typing.id);
  vi.mocked(invoke).mockResolvedValueOnce({ chat: "pc", runId: "run", repo: "repo", sent: true });
  await startMirroredAlbum({ tile: chat.chat!.chatId, clientId: "id", text: "목표", mentions: [] });
  expect(listPanes(tab.root).map((p) => p.kind)).toEqual(["producer", "run", "local"]);
  expect(paneOf(tab)).toBe(typing.id);
  expect(focusAuxTile).not.toHaveBeenCalled();
  expect(focusPaneBody).not.toHaveBeenCalled();
});

it("숨은 탭에서 방향 이동 · 크기 변경 · 분할 · tmux · 열기 · 교체는 대상 트리만 바꾼다", () => {
  const { hidden, a, b, expectSameHome } = hiddenLayout();
  expect(apply({ op: "swapTile", tile: key(a), dir: "right" })).toBeNull();
  expect(listPanes(hidden.root)).toEqual([b, a]);
  expect(apply({ op: "expandTile", tile: key(a), dir: "right" })).toBeNull();
  expect(hidden.root).toMatchObject({ ratio: 0.5125 });
  expect(apply({ op: "split", tile: key(a), dir: "col" })).toBeNull();
  expect(listPanes(hidden.root)).toHaveLength(3);
  expect(apply({ op: "tmuxTile", tile: key(b), name: "build" })).toBeNull();
  expect(listPanes(hidden.root).find((p) => p.id === paneOf(hidden))?.tmux).toBe("build");
  const pane = { ...newLocalPane(), cwd: "C:/example" };
  expect(apply({ op: "openPane", tab: key(hidden), near: key(a), pane })).toBeNull();
  expect(apply({ op: "openBeside", tile: key(b), pane, dir: "col", side: "before" })).toBeNull();
  expect(listPanes(hidden.root)).toHaveLength(6);
  expect(listPanes(hidden.root).find((p) => p.id === paneOf(hidden))?.cwd).toBe(pane.cwd);
  expect(apply({ op: "replaceTile", tile: key(b), pane })).toBeNull();
  expect(listPanes(hidden.root).some((p) => p.id === b.id)).toBe(false);
  expect(noteWorkspaceLastTab).toHaveBeenCalledWith("w-hidden", hidden.tabKey, expect.any(String));
  expectSameHome();
});

it("메인 PC 가 같은 워크스페이스를 보고 있으면 분할이 대상 탭을 고른다", () => {
  const { hidden: target, a } = hiddenLayout();
  target.workspaceId = "w";
  expect(apply({ op: "split", tile: key(a), dir: "row" })).toBeNull();
  expect(activeTabId()).toBe(target.id);
  expect(listPanes(target.root)).toHaveLength(3);
  expect(withLayoutAnim).toHaveBeenCalled();
});

it("지난 대화 재개용 터미널 명세는 메인 PC 의 숨은 채팅 타일을 제자리에서 교체한다", () => {
  const { hidden, b, expectSameHome } = hiddenLayout();
  const chat = chatPane();
  hidden.root = { type: "split", dir: "col", ratio: 0.65, a: leafOf(chat), b: leafOf(b) };
  const resume = newAiPane("claude --resume conversation", "C:/work");
  expect(apply({ op: "replaceTile", tile: key(chat), pane: resume })).toBeNull();
  const [next, preserved] = listPanes(hidden.root);
  expect(next).toMatchObject({ kind: "local", autorun: resume.autorun, cwd: resume.cwd });
  expect(next.historyStreamId).not.toBe(resume.historyStreamId);
  expect(preserved).toBe(b);
  expect(hidden.root).toMatchObject({ dir: "col", ratio: 0.65 });
  expectSameHome();
});

it("숨은 워크스페이스 안에서 탭 순서를 바꾸고 타일을 이동 · 승격 · 병합한다", () => {
  const { hidden, a, b, expectSameHome } = hiddenLayout();
  const c = newLocalPane();
  const other = tabOf(c);
  other.workspaceId = "w-hidden";
  const own = () => residentWindowTabs().filter((tab) => tab.workspaceId === "w-hidden");
  expect(apply({ op: "reorderTab", tab: key(other), before: key(hidden) })).toBeNull();
  expect(own()).toEqual([other, hidden]);
  expect(apply({ op: "moveTile", tile: key(a), target: key(c), dir: "row", side: "before" })).toBeNull();
  expect(listPanes(other.root)).toEqual([a, c]);
  expect(listPanes(hidden.root)).toEqual([b]);
  expect(apply({ op: "promoteTile", tile: key(a), before: key(other) })).toBeNull();
  const promoted = own()[0];
  expect(listPanes(promoted.root)).toEqual([a]);
  expect(noteWorkspaceLastTab).toHaveBeenLastCalledWith("w-hidden", promoted.tabKey, a.tileKey);
  expect(apply({ op: "mergeTab", tab: key(promoted), target: key(b), dir: "row", side: "after" })).toBeNull();
  expect(own()).toEqual([other, hidden]);
  expect(listPanes(hidden.root)).toEqual([b, a]);
  expectSameHome();
});

it("두 대상의 워크스페이스가 다르면 배치를 바꾸지 않는다", () => {
  const { home, homePane, hidden, a, expectSameHome } = hiddenLayout();
  const root = hidden.root;
  for (const req of [
    { op: "reorderTab", tab: key(hidden), before: key(home) },
    { op: "moveTile", tile: key(a), target: key(homePane), dir: "row", side: "after" },
    { op: "promoteTile", tile: key(a), before: key(home) },
    { op: "mergeTab", tab: key(hidden), target: key(homePane), dir: "row", side: "after" },
  ] satisfies LayoutRequest[]) expect(apply(req)).toBe("[mirror-elsewhere]");
  expect(hidden.root).toBe(root);
  expectSameHome();
});

it("메인 PC — 원격 창이 연 브라우저 타일은 늘 빈 주소로 서고 · 브라우저 타일 분할은 거절한다", () => {
  const { hidden, a, expectSameHome } = hiddenLayout();
  // 받는 문(`parseLayoutRequest`)을 지나지 않고 들어와도 주소는 따라오지 않는다
  const page = { id: "x", kind: "web", web: { url: "http://localhost:5173/", title: "Vite" } } satisfies PaneSpec;
  expect(apply({ op: "openPane", tab: key(hidden), near: key(a), pane: page })).toBeNull();
  expect(apply({ op: "replaceTree", tile: key(a), root: { type: "split", dir: "row", ratio: 0.5, a: leafOf(page), b: leafOf(newLocalPane()) } })).toBeNull();
  const webs = listPanes(hidden.root).filter((p) => p.kind === "web");
  expect(webs).toHaveLength(2);
  for (const w of webs) expect(w.web).toEqual({ url: "" });
  expect(apply({ op: "split", tile: key(webs[0]), dir: "row" })).toBe("[mirror-invalid]");
  expect(apply({ op: "tmuxTile", tile: key(webs[0]), name: null })).toBe("[mirror-invalid]");
  expectSameHome();
});

it("트리 교체와 새 탭은 모든 잎에 새 id · 스트림을 단다", () => {
  const { hidden, a, b, expectSameHome } = hiddenLayout();
  const shell = { ...newLocalPane(), path: "C:/test" };
  const root = { type: "split", dir: "col", ratio: 0.6, px: -30, a: leafOf(shell), b: leafOf(shell) } as const;
  const req = { op: "replaceTree", tile: key(a), root } as const;
  vi.mocked(isDocDirty).mockReturnValueOnce(true);
  expect(apply(req)).toBe("[mirror-unsaved]");
  expect(listPanes(hidden.root)).toEqual([a, b]);
  expect(apply(req)).toBeNull();
  expect(apply({ op: "newTab", root, workspace: "w-cold" })).toBe("[mirror-cold]");
  expect(apply({ op: "newTab", root, workspace: "unknown" })).toBe("[mirror-missing]");
  expect(apply({ op: "newTab", root, workspace: "w-hidden", title: "group", projectId: "p", projectFolder: " C:/project " })).toBeNull();
  const inserted = residentWindowTabs().at(-1)!;
  expect(inserted).toMatchObject({ workspaceId: "w-hidden", pinnedTitle: "group", projectId: "p", projectFolder: "C:/project" });
  expect(inserted.root).toMatchObject({ dir: "col", ratio: 0.6, px: -30 });
  const fresh = [...listPanes(hidden.root).filter((p) => p.id !== b.id), ...listPanes(inserted.root)];
  expect(new Set(fresh.map((p) => p.id)).size).toBe(4);
  expect(fresh.every((p) => p.id !== shell.id && p.historyStreamId && p.historyStreamId !== shell.historyStreamId)).toBe(true);
  expect(new Set(fresh.map((p) => p.historyStreamId)).size).toBe(4);
  expectSameHome();
});

it("프로젝트 표식 없이 온 새 탭 제목(템플릿 이름)은 사람 이름으로 적는다", () => {
  hiddenLayout();
  const root = { type: "split", dir: "col", ratio: 0.5, a: leafOf(newLocalPane()), b: leafOf(newLocalPane()) } as const;
  for (const req of [
    { op: "newTab", pane: newLocalPane(), title: "내 묶음" },
    { op: "newTab", root, title: "내 묶음" },
    { op: "newTab", pane: newLocalPane(), workspace: "w-hidden", title: "내 묶음" },
  ] satisfies LayoutRequest[]) {
    const before = residentWindowTabs().map((tab) => tab.id);
    expect(apply(req)).toBeNull();
    const made = residentWindowTabs().find((tab) => !before.includes(tab.id))!;
    expect(made.name).toBe("내 묶음");
    expect(made.pinnedTitle).toBeUndefined();
  }
});

function replaceChat(pane: PaneSpec): Extract<LayoutRequest, { op: "replaceChat" }> {
  return { op: "replaceChat", tile: `i:${pane.id}`, expectedChatId: pane.chat!.chatId, chat: chatPane().chat! };
}

it("메인 PC — 비활성 워크스페이스에서도 채팅 명세만 바꾸고 포커스 초안을 넣지 않는다", () => {
  const active = tabOf(newLocalPane());
  const pane = chatPane();
  const hidden = tabOf(pane);
  hidden.workspaceId = "w-hidden";
  const req = replaceChat(pane);
  expect(applyLayoutRequest(req, "phone")).toBeNull();
  expect(hidden.root).toEqual(leafOf(pane));
  expect(pane.chat).toEqual(req.chat);
  expect(active.workspaceId).toBe("w");
  expect(selectTab).not.toHaveBeenCalled();
  expect(focusPane).not.toHaveBeenCalled();
  expect(takeChatTileDraft(req.chat.chatId)).toBeNull();
  expect(applyLayoutRequest(req, "phone")).toBe("[mirror-missing]");
  expect(applyLayoutRequest({ ...req, tile: `i:${active.root.type === "leaf" ? active.root.pane.id : ""}` }, "phone")).toBe("[mirror-missing]");
  expect(applyLayoutRequest({ ...req, tile: "i:missing" }, "phone")).toBe("[mirror-missing]");
});

it("메인 PC — 바쁜 턴 · 대기 글 · 지난 대화 교체 때 백그라운드 에이전트를 검사한다", async () => {
  const pane = chatPane();
  tabOf(pane);
  const old = pane.chat!;
  const req = replaceChat(pane);
  vi.mocked(invoke).mockResolvedValueOnce({ subGen: 1, snapshot: {
    chat: old.chatId, cli: old.cli, cwd: old.cwd, status: "ready", epoch: 1, seq: 0, liveTurn: [], pending: [],
  } });
  const leave = observeChatTile({ paneId: pane.id, chat: old.chatId, cli: old.cli, cwd: old.cwd, model: "", effort: "", conv: null, permMode: null });
  try {
    await vi.waitFor(() => expect(chatTileLiveOf(old.chatId)?.subGen).toBe(1));
    const live = chatTileLiveOf(old.chatId)!;
    live.sending = true;
    expect(applyLayoutRequest(req, "phone")).toBe("[mirror-busy]");
    live.sending = false;
    live.queued = [{ clientId: "q", text: "대기", files: [], state: "held" }];
    expect(applyLayoutRequest(req, "phone")).toBe("[mirror-busy]");
    live.queued = [];
    live.background = [{ id: "agent", kind: "agent", description: "작업", startedAt: 1 }];
    expect(applyLayoutRequest({ ...req, chat: { ...req.chat, conv: "conv-12345" } }, "phone")).toBe("[mirror-busy]");
    expect(pane.chat).toBe(old);
  } finally {
    leave();
  }
});

it("원격 창 — 적용 · 거절 · 주 창 없음 · 응답 유실을 구분한다", async () => {
  const pane = chatPane();
  const req = { ...replaceChat(pane), tile: pane.id };
  expect(await h.sink!(req)).toBe(true);
  expect(sent()).toEqual([{ ...req, tile: `i:${pane.id}` }]);
  vi.mocked(invoke).mockRejectedValueOnce("[mirror-busy]");
  expect(await h.sink!(req)).toBe(false);
  expect(showNotice).toHaveBeenLastCalledWith("app.mirror.refuse.busy");
  vi.mocked(invoke).mockRejectedValueOnce("[mirror-timeout]");
  expect(await h.sink!(req)).toBeNull();
  expect(showNotice).toHaveBeenLastCalledWith("app.mirror.refuse.timeout");
  vi.mocked(invoke).mockRejectedValueOnce("internal /private/file");
  expect(await h.sink!(req)).toBeNull();
  expect(showNotice).toHaveBeenLastCalledWith("app.mirror.refuse.other");
  vi.mocked(invoke).mockRejectedValueOnce("[mirror-invalid]");
  expect(await h.sink!(req)).toBe(false);
  expect(showNotice).toHaveBeenLastCalledWith("app.mirror.refuse.invalid");
  h.source = "file";
  expect(await h.sink!(req)).toBe(false);
  expect(showNotice).toHaveBeenLastCalledWith("app.mirror.refuse.no-home");
});

const conv = "conv-12345";

function switchRequest(pane: PaneSpec): Extract<LayoutRequest, { op: "switchTile" }> {
  return {
    op: "switchTile", tile: pane.tileKey ? `k:${pane.tileKey}` : `i:${pane.id}`,
    expectedCli: "claude", expectedConv: conv, expectedStream: pane.chat?.chatId ?? pane.historyStreamId ?? "",
  };
}

function switchableChat(): PaneSpec {
  const pane = chatPane();
  pane.chat!.conv = conv;
  pane.tileKey = "stable";
  return pane;
}

it("원격 창 — 늦게 붙은 터미널도 거울의 턴 · 권한 대기를 보고 중복 요청을 막는다", async () => {
  const pane = { ...newLocalPane(), agentLink: { agent: "claude", id: conv } };
  tabOf(pane);
  for (const view of [{ agent: "running" }, { agent: "permission" }, { switchBusy: true }] as const) {
    h.view = view;
    expect(tileSwitchOf(pane)).toBe("busy");
    await switchTile(pane);
  }
  expect(sent()).toEqual([]);
  expect(showNotice).toHaveBeenLastCalledWith("pane.switch.busy");
  h.view = null;
  expect(tileSwitchOf(pane)).toBe("ok");
  vi.mocked(invoke).mockRejectedValueOnce("[mirror-switch-close-failed]");
  await Promise.all([switchTile(pane), switchTile(pane)]);
  expect(sent()).toEqual([switchRequest(pane)]);
  expect(showNotice).toHaveBeenLastCalledWith("pane.switch.closeFailed");
  expect(agentSessionLaunchSpec).not.toHaveBeenCalled();
  expect(resumeChatTile).not.toHaveBeenCalled();
});

it("원격 창 — 채팅의 대화가 확인되면 기존 채팅 id 를 기대값으로 보낸다", async () => {
  const pane = chatPane();
  tabOf(pane);
  expect(tileSwitchOf(pane)).toBe("missing");
  await switchTile(pane);
  expect(showNotice).toHaveBeenLastCalledWith("pane.switch.missing");
  expect(sent()).toEqual([]);
  pane.chat!.conv = conv;
  await switchTile(pane);
  expect(sent()).toEqual([{ ...switchRequest(pane), tile: `i:${pane.id}` }]);
  expect(agentSessionLaunchSpec).not.toHaveBeenCalled();
});

it("메인 PC — 일반 배치 요청에 넣은 album은 거절하고 재확인한 별도 요청에만 결과를 돌려준다", async () => {
  h.remote = false;
  const startMirroredAlbum = vi.fn(async () => ({ runId: "run" }));
  vi.doMock("$lib/app/album-tile.svelte.js", () => ({ startMirroredAlbum }));
  try {
    await startMirrorRequests();
    const { channel } = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "mirror_request_inbox")![1] as {
      channel: { onmessage: (msg: unknown) => void };
    };
    const album = { tile: "ct", clientId: "id", text: "목표", mentions: [], locale: "ko" };
    channel.onmessage({ id: 1, request: { op: "album", album } });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("mirror_respond", { id: 1, error: expect.stringContaining("mirror-invalid") }));
    expect(startMirroredAlbum).not.toHaveBeenCalled();
    channel.onmessage({ id: 2, album });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("mirror_respond", { id: 2, error: null, album: { runId: "run" } }));
    expect(startMirroredAlbum).toHaveBeenCalledWith(album);
  } finally {
    vi.doUnmock("$lib/app/album-tile.svelte.js");
  }
});

it("메인 PC — 숨은 워크스페이스의 채팅 종료를 기다리고 새 스트림 · 최대화를 이어 준다", async () => {
  h.remote = false;
  const active = tabOf(newLocalPane());
  const oldRoot = active.root;
  const pane = switchableChat();
  const hidden = tabOf(pane);
  hidden.workspaceId = "w-hidden";
  hidden.zoomedPaneId = pane.id;
  await startMirrorRequests();
  const { channel } = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "mirror_request_inbox")![1] as {
    channel: { onmessage: (msg: unknown) => void };
  };
  vi.mocked(agentSessionLaunchSpec).mockResolvedValueOnce({ command: "claude --resume conv-12345", cwd: "C:/w" });
  let finishClose!: (ok: boolean) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<boolean>((resolve) => { finishClose = resolve; }));

  channel.onmessage({ id: 1, device: "phone", request: switchRequest(pane) });
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_tile_close", { chat: pane.chat!.chatId }));
  const next = listPanes(hidden.root)[0];
  expect(next).toMatchObject({ kind: "local", tileKey: pane.tileKey, historyStreamId: expect.any(String) });
  expect(terminalWaitingForChat(next.id)).toBe(true);
  expect(mirrorWaitingForChat()).toBe(true);
  expect(invoke).not.toHaveBeenCalledWith("mirror_respond", expect.anything());
  finishClose(true);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("mirror_respond", { id: 1, error: null }));
  expect(terminalWaitingForChat(next.id)).toBe(false);
  expect(mirrorWaitingForChat()).toBe(false);
  expect(linkOpenedConversation).toHaveBeenCalledWith(next.id, "claude", conv);
  expect(hidden.zoomedPaneId).toBe(next.id);
  expect(active.root).toBe(oldRoot);
  expect(selectTab).not.toHaveBeenCalled();
  expect(focusPane).not.toHaveBeenCalled();
  expect(showNotice).not.toHaveBeenCalled();
  expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-changed]");
});

it("메인 PC — 채팅 종료 실패는 같은 자리로 복구하고 원격 창에만 이유를 돌려준다", async () => {
  h.remote = false;
  const pane = switchableChat();
  const tab = tabOf(pane);
  tab.zoomedPaneId = pane.id;
  vi.mocked(agentSessionLaunchSpec).mockRejectedValueOnce("could not read conversation");
  expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-failed]");
  vi.mocked(agentSessionLaunchSpec).mockResolvedValueOnce({ command: "claude --resume conv-12345", cwd: "C:/w" });
  vi.mocked(invoke).mockRejectedValueOnce("[close-timeout]");
  expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-close-failed]");
  expect(tab.root).toEqual(leafOf(pane));
  expect(tab.zoomedPaneId).toBe(pane.id);
  expect(mirrorWaitingForChat()).toBe(false);
  expect(showNotice).not.toHaveBeenCalled();
});

it("메인 PC — 터미널의 대화 · 스트림 · 턴을 대조하고 채팅 항목을 등록한 뒤 교체한다", async () => {
  h.remote = false;
  const pane = { ...newLocalPane(), tileKey: "term", agentLink: { agent: "claude", id: conv } };
  const tab = tabOf(pane);
  tab.zoomedPaneId = pane.id;
  const req = switchRequest(pane);
  expect(applyLayoutRequest({ ...req, tile: "i:gone" }, "phone")).toBe("[mirror-missing]");
  expect(await applyLayoutRequest({ ...req, expectedStream: "stale" }, "phone")).toBe("[mirror-switch-changed]");
  expect(await applyLayoutRequest({ ...req, expectedConv: "conv-67890" }, "phone")).toBe("[mirror-switch-changed]");
  vi.mocked(agentTurnBusy).mockReturnValueOnce(true);
  expect(await applyLayoutRequest(req, "phone")).toBe("[mirror-switch-busy]");
  expect(resumeChatTile).not.toHaveBeenCalled();

  const next = switchableChat().chat!;
  vi.mocked(resumeChatTile).mockResolvedValueOnce(next);
  vi.mocked(agentTurnBusy).mockReturnValueOnce(false).mockReturnValueOnce(true);
  expect(await applyLayoutRequest(req, "phone")).toBe("[mirror-switch-busy]");
  expect(invoke).toHaveBeenCalledWith("chat_tile_close", { chat: next.chatId });
  expect(replaceTile).not.toHaveBeenCalled();
  vi.mocked(resumeChatTile).mockResolvedValueOnce(next);
  const pending = applyLayoutRequest(req, "phone");
  expect(await applyLayoutRequest(req, "second phone")).toBe("[mirror-switch-busy]");
  expect(await pending).toBeNull();
  // 목록에 없는 대화 — 모델 · 강도는 CLI 기본 · 권한은 CLI 설정
  expect(resumeChatTile).toHaveBeenLastCalledWith("claude", conv, { model: "", effort: "", permMode: null }, pane.historyStreamId);
  const chat = listPanes(tab.root)[0];
  expect(chat).toMatchObject({ kind: "chat", tileKey: pane.tileKey, chat: next });
  expect(tab.zoomedPaneId).toBe(chat.id);
  expect(showNotice).not.toHaveBeenCalled();
});

// ── 원격 터미널 ⇄ 채팅(S6) — PTY 에 키를 보내지 않는다: plain 은 타일 갈기(채널 닫힘) · tmux 는 `ssh_tmux_kill` 하나 ──

type TmuxFacts = { checked: boolean; found: boolean; owned: boolean; killable: boolean; attached: number; windows: number; appTiles: number };
const appMade: TmuxFacts = { checked: true, found: true, owned: true, killable: true, attached: 1, windows: 1, appTiles: 1 };

function sshAiPane(tmux?: string): PaneSpec {
  const pane: PaneSpec = { ...newSshPane("ops"), tileKey: "remote", agentLink: { agent: "claude", id: conv } };
  if (tmux) pane.tmux = tmux;
  return pane;
}

/** 명령마다 답 — 부른 순서를 남긴다 */
function answerInvoke(facts: TmuxFacts | null, onKill?: () => void): string[] {
  const order: string[] = [];
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    order.push(cmd);
    if (cmd === "ssh_tmux_switch_facts") return facts;
    if (cmd === "ssh_tmux_kill") onKill?.();
    return undefined;
  });
  return order;
}

const restoreInvoke = () => vi.mocked(invoke).mockImplementation(async () => undefined);
const remoteChat = () => ({ ...switchableChat().chat!, host: { alias: "ops" }, cwd: "/srv/api" });

it("메인 PC — tmux 없는 원격 SSH AI 타일은 원격 채팅 타일을 세운 뒤 타일만 간다(tmux 를 부르지 않는다)", async () => {
  h.remote = false;
  const pane = sshAiPane();
  const tab = tabOf(pane);
  const order = answerInvoke(null);
  try {
    expect(tileSwitchOf(pane)).toBe("ok");
    const next = remoteChat();
    vi.mocked(resumeChatTile).mockResolvedValueOnce(next);
    expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBeNull();
    expect(resumeChatTile).toHaveBeenLastCalledWith("claude", conv, { model: "", effort: "", permMode: null }, undefined, { alias: "ops" });
    expect(order.filter((c) => c.startsWith("ssh_tmux"))).toEqual([]);
    expect(listPanes(tab.root)[0]).toMatchObject({ kind: "chat", tileKey: "remote", chat: next });
  } finally {
    restoreInvoke();
  }
});

it("메인 PC — 앱이 만든 tmux 세션에 이 타일 하나 · 창 하나면 묻지 않고 끝낸 뒤 간다", async () => {
  h.remote = false;
  const pane = sshAiPane("aynx-1");
  const tab = tabOf(pane);
  noteSession(pane.id, 7);
  // 끝남 신호가 연결을 풀어도 앱이 끝낸 뒤라 그대로 간다
  const order = answerInvoke(appMade, () => { delete pane.agentLink; });
  try {
    const next = remoteChat();
    vi.mocked(resumeChatTile).mockResolvedValueOnce(next);
    await switchTile(pane);
    expect(askConfirm).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("ssh_tmux_switch_facts", { sessionId: 7, name: "aynx-1" });
    expect(invoke).toHaveBeenCalledWith("ssh_tmux_kill", { id: 7, name: "aynx-1" });
    expect(invoke).toHaveBeenCalledWith("ssh_tmux_ended", { alias: "ops", name: "aynx-1" });
    expect(order.indexOf("ssh_tmux_switch_facts")).toBeLessThan(order.indexOf("ssh_tmux_kill"));
    expect(listPanes(tab.root)[0]).toMatchObject({ kind: "chat", chat: next });
    expect(showNotice).not.toHaveBeenCalled();
    expect(order).not.toContain("write_session");
  } finally {
    noteSession(pane.id, null);
    restoreInvoke();
  }
});

it("메인 PC — 다른 클라이언트 · 창이 더 있으면 묻고, 취소면 아무것도 바꾸지 않는다", async () => {
  h.remote = false;
  const pane = sshAiPane("work");
  const tab = tabOf(pane);
  noteSession(pane.id, 7);
  answerInvoke({ ...appMade, owned: false, attached: 2, windows: 3 });
  try {
    vi.mocked(askConfirm).mockResolvedValueOnce(false);
    await switchTile(pane);
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(resumeChatTile).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("ssh_tmux_kill", expect.anything());
    expect(tab.root).toEqual(leafOf(pane));

    const next = remoteChat();
    vi.mocked(resumeChatTile).mockResolvedValueOnce(next);
    vi.mocked(askConfirm).mockResolvedValueOnce(true);
    await switchTile(pane);
    expect(invoke).toHaveBeenCalledWith("ssh_tmux_kill", { id: 7, name: "work" });
    expect(listPanes(tab.root)[0]).toMatchObject({ kind: "chat", chat: next });
  } finally {
    noteSession(pane.id, null);
    restoreInvoke();
  }
});

it("메인 PC — 원격 창의 요청은 메인 PC 에 묻는 창을 띄우지 않고 거절한다 · 확인하지 못한 세션도 거절한다", async () => {
  h.remote = false;
  const pane = sshAiPane("work");
  tabOf(pane);
  noteSession(pane.id, 7);
  answerInvoke({ ...appMade, attached: 2 });
  try {
    expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-tmux-home]");
    answerInvoke({ ...appMade, checked: false });
    expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-tmux-check]");
    answerInvoke({ ...appMade, killable: false });
    expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-tmux-name]");
    noteSession(pane.id, null);
    expect(await applyLayoutRequest(switchRequest(pane), "phone")).toBe("[mirror-switch-tmux-check]");
    expect(askConfirm).not.toHaveBeenCalled();
    expect(resumeChatTile).not.toHaveBeenCalled();
  } finally {
    noteSession(pane.id, null);
    restoreInvoke();
  }
});

it("메인 PC — tmux 끄기가 실패하면 세운 채팅 항목을 닫고 타일은 그대로 둔다", async () => {
  h.remote = false;
  const pane = sshAiPane("aynx-1");
  const tab = tabOf(pane);
  noteSession(pane.id, 7);
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    if (cmd === "ssh_tmux_switch_facts") return appMade;
    if (cmd === "ssh_tmux_kill") throw new Error("no server running");
    return undefined;
  });
  try {
    const next = remoteChat();
    vi.mocked(resumeChatTile).mockResolvedValueOnce(next);
    await switchTile(pane);
    expect(invoke).toHaveBeenCalledWith("chat_tile_close", { chat: next.chatId });
    expect(tab.root).toEqual(leafOf(pane));
    expect(showNotice).toHaveBeenLastCalledWith("pane.tmux.kill.failed");
  } finally {
    noteSession(pane.id, null);
    restoreInvoke();
  }
});

it("메인 PC — 원격 채팅 타일은 원격 실행을 닫은 뒤 같은 호스트 · 폴더의 SSH AI 타일로 이어 간다", async () => {
  h.remote = false;
  const pane = switchableChat();
  pane.chat = { ...pane.chat!, host: { alias: "ops" }, cwd: "/srv/api" };
  const tab = tabOf(pane);
  expect(tileSwitchOf(pane)).toBe("ok");
  vi.mocked(agentSessionRemoteResumeSpec).mockResolvedValueOnce({ command: `claude --resume ${conv}`, cwd: "/srv/api" });
  let finishClose!: (ok: boolean) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<boolean>((resolve) => { finishClose = resolve; }));
  const pending = applyLayoutRequest(switchRequest(pane), "phone");
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_tile_close", { chat: pane.chat!.chatId }));
  expect(agentSessionRemoteResumeSpec).toHaveBeenCalledWith("claude", conv, "/srv/api");
  expect(agentSessionLaunchSpec).not.toHaveBeenCalled();
  const next = listPanes(tab.root)[0];
  expect(next).toMatchObject({ kind: "ssh", alias: "ops", cwd: "/srv/api", autorun: `claude --resume ${conv}`, tileKey: pane.tileKey });
  expect(next.tmux).toBeUndefined();
  expect(terminalWaitingForChat(next.id)).toBe(true);
  finishClose(true);
  expect(await pending).toBeNull();
  expect(terminalWaitingForChat(next.id)).toBe(false);
  expect(linkOpenedConversation).toHaveBeenCalledWith(next.id, "claude", conv);
});

it("원격 SSH 타일의 agy 는 전환 대상이 아니다", () => {
  const ssh = { ...sshAiPane(), agentLink: { agent: "agy", id: conv } };
  tabOf(ssh);
  expect(tileSwitchOf(ssh)).toBe("hidden");
});

it("원격 창 — 쿼리 타일을 여는 요청은 보내기 전에 가져올 자리를 걸고 · 거절이면 걷는다", async () => {
  const host = chatPane();
  tabOf(host);
  const query: PaneSpec = { id: "", kind: "query", query: { connId: "c1" } };
  expect(await h.sink!({ op: "openBeside", tile: host.id, pane: query })).toBe(true);
  expect(expectQueryTiles).toHaveBeenCalledWith(1);
  expect(dropTakeExpects).not.toHaveBeenCalled();
  vi.mocked(invoke).mockRejectedValueOnce("[mirror-missing]");
  expect(await h.sink!({ op: "openBeside", tile: host.id, pane: query })).toBe(false);
  expect(dropTakeExpects).toHaveBeenCalledTimes(1);
  vi.mocked(expectQueryTiles).mockClear();
  await h.sink!({ op: "split", tile: host.id });
  expect(expectQueryTiles).not.toHaveBeenCalled();
});

it("메인 PC — 원격 창이 연 쿼리 타일은 열지 않고 빌려준 상태로 선다", () => {
  h.remote = false;
  const host = chatPane();
  tabOf(host);
  expect(apply({ op: "openBeside", tile: `i:${host.id}`, pane: { id: "", kind: "query", query: { connId: "c1" } } })).toBeNull();
  const opened = residentWindowTabs().flatMap((t) => listPanes(t.root)).find((p) => p.kind === "query");
  expect(opened).toBeDefined();
  expect(lendQueryAtMount).toHaveBeenCalledWith(opened!.id);
});

it("메인 PC — 원격 창의 탭 · 글은 빌려준 동안만 적는다", () => {
  h.remote = false;
  const q: PaneSpec = { id: "q-1", kind: "query", query: { connId: "c1" } };
  tabOf(q);
  const req: Extract<LayoutRequest, { op: "queryTabs" }> = { op: "queryTabs", tile: "i:q-1", scripts: [{ n: 1, sql: "select 1" }], active: 1 };
  expect(apply(req)).toBeNull();
  expect(noteQueryTabs).not.toHaveBeenCalled();
  h.lent = true;
  expect(apply(req)).toBeNull();
  expect(noteQueryTabs).toHaveBeenCalledWith("q-1", req.scripts, 1);
  expect(apply({ ...req, tile: "i:none" })).toBe("[mirror-missing]");
});
