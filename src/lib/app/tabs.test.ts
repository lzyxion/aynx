import { afterAll, beforeEach, expect, it, vi } from "vitest";
import type { TabSpec } from "$lib/session";

// 도메인 상태만 검사한다 — 화면·백엔드는 스텁, 트리 조작은 실제 구현을 쓴다.
vi.hoisted(() => { vi.stubGlobal("$state", <T>(value: T) => value); });
vi.mock("$lib/app/workspace-status.svelte.js", () => ({ focusAuxTile: vi.fn() }));
vi.mock("$lib/app/workspaces.svelte.js", () => ({
  bootWorkspaces: vi.fn(), currentWorkspaceId: () => "A",
  ensureWorkspaceKeys: (tab: TabSpec) => { tab.workspaceId = "A"; },
  flushWorkspaceSave: vi.fn(), scheduleWorkspaceSave: vi.fn(), switchWorkspace: vi.fn(),
}));
vi.mock("$lib/workspaces/runtime", () => ({ revealResidentPane: vi.fn() }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/bell.svelte.js", () => ({ clearBellMarks: vi.fn(), hasBellMark: () => false }));
vi.mock("$lib/app/agent-unseen.svelte.js", () => ({ clearAgentUnseen: vi.fn() }));
vi.mock("$lib/app/console.svelte.js", () => ({ bumpBlocks: vi.fn() }));
vi.mock("$lib/app/usage-view.svelte.js", () => ({ leaveCoverView: () => false, coverViewOpen: () => false }));
vi.mock("$lib/pane/tab-slide.svelte.js", () => ({ clearTabSlide: vi.fn(), requestTabSlide: vi.fn() }));
vi.mock("$lib/pane/focus", () => ({ focusPaneBody: vi.fn() }));
vi.mock("$lib/app/window.svelte.js", () => ({ isMainWindow: true, isRemote: false }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: {} }));
vi.mock("$lib/layout-anim.svelte.js", () => ({ CLOSE_SLIDE_DELAY_MS: 120, noteTileClosing: vi.fn(() => false), withLayoutAnim: vi.fn((mutate: () => unknown) => mutate()) }));
vi.mock("$lib/keybindings", () => ({ displayCombo: vi.fn(), effectiveCombo: vi.fn() }));
vi.mock("$lib/app/doc-dirty.svelte.js", () => ({ isDocDirty: () => false, setDocDirty: vi.fn() }));
vi.mock("$lib/app/unsaved-docs", () => ({ confirmUnsavedClose: vi.fn() }));
vi.mock("$lib/app/db-tx", () => ({ confirmDbTxClose: vi.fn(async () => true), dbTxPanes: () => [], hasOpenDbTx: () => false }));
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn() }));

import { leafOf, listPanes, newChatTilePane, newDocPane, newLocalPane, newQueryPane, newTab, splitPane, tabDisplayTitle } from "$lib/session";
import { takeDocSwap } from "$lib/doc-swap";
import { boxKeyOf, onTileSwap } from "$lib/pane/tile-swap";
import { noteTileClosing, withLayoutAnim } from "$lib/layout-anim.svelte.js";
import {
  activeTabId, closePaneIn, closeTabsAsked, prepareTabClose, detachPane, detachPaneLeavingStart, focusPane, isLoneStart, openInNewTab, openPaneBeside, openPaneInTab,
  movePane, noteStatus, openTab, paneOf, promotePane, residentWindowTabs, statusOf, syncPanes, toggleSync, toggleZoom,
  replaceTile, restoreNotice, revealPane, splitActive, unzoomFor,
} from "./tabs.svelte.js";
import { revealResidentPane } from "$lib/workspaces/runtime";
import { invoke } from "$lib/ipc";
import { refreshChatTileLast } from "$lib/app/chat-tile-seen";
import { chatTileBusy, setChatTileBusy } from "$lib/app/chat-tile-busy";
import { setTileWorkProbe } from "$lib/app/working-tiles";
import { tileWorking } from "$lib/tile-working";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";

afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  residentWindowTabs().splice(0);
  syncPanes.clear();
  vi.clearAllMocks();
});

function singleTab(): TabSpec {
  const tab = newTab();
  tab.root = leafOf(newLocalPane());
  return openTab(tab);
}

it("원격 삭제 뒤에는 확인받은 탭만 닫고 새 작업이나 새 타일이 생긴 탭은 남긴다", async () => {
  const [gone, unchanged, working, changed] = Array.from({ length: 4 }, singleTab);
  const close = await prepareTabClose([gone.id, unchanged.id, working.id, changed.id], true);
  expect(residentWindowTabs()).toHaveLength(4);
  await closeTabsAsked([gone.id]);
  const fresh = singleTab();
  changed.root = leafOf(newLocalPane());
  const busy = listPanes(working.root)[0].id;
  setChatTileBusy(busy, true);
  try {
    expect(close?.()).toBe(1);
    expect(residentWindowTabs().map((tab) => tab.id)).toEqual([working.id, changed.id, fresh.id]);
  } finally {
    setChatTileBusy(busy, false);
  }
});

function expectStart(tab: TabSpec, movedId: string) {
  const panes = listPanes(tab.root);
  expect(panes).toHaveLength(1);
  expect(panes[0].kind).toBe("start");
  expect(panes[0].id).not.toBe(movedId);
  expect(paneOf(tab)).toBe(panes[0].id);
  expect(syncPanes.get(tab.id)?.size).toBe(0);
  expect(isLoneStart(tab)).toBe(true);
  expect(residentWindowTabs()).toContain(tab);
}

it("채팅 타일 복제는 원본 모드가 아니라 그 CLI 의 마지막 모드(이 창의 사본)로 선다 · 모르면 칸 없음 · 모델은 원본 것", async () => {
  const chat = { chatId: "ct-0f8fad5b-d9cb-469f-a165-70867728950e", cli: "claude" as const, model: "fable", effort: "low", cwd: "C:/w", permMode: "plan" };
  const tab = newTab();
  tab.root = leafOf(newChatTilePane(chat));
  openTab(tab);
  splitActive("row");
  expect(listPanes(tab.root)[1].chat).not.toHaveProperty("permMode");
  vi.mocked(invoke).mockResolvedValueOnce({ claude: { model: "opus", effort: "high", permMode: "auto" } });
  await refreshChatTileLast();
  splitActive("row");
  const copy = listPanes(tab.root).find((p) => p.id === paneOf(tab))!;
  expect(copy.chat).toMatchObject({ permMode: "auto", model: "fable", effort: "low" });
  expect(copy.chat?.chatId).not.toBe(chat.chatId);
  expect(listPanes(tab.root)[0].chat?.permMode).toBe("plan");
});

it("바쁜 채팅 타일이 든 탭 묶음 닫기는 한 번 묻는다 — 취소면 아무것도 닫지 않고 · 한가하면 묻지 않는다", async () => {
  const chat = { chatId: "ct-1f8fad5b-d9cb-469f-a165-70867728950e", cli: "claude" as const, model: "", effort: "", cwd: "C:/w" };
  const plain = singleTab();
  const busyTab = newTab();
  busyTab.root = leafOf(newChatTilePane(chat));
  openTab(busyTab);
  const busyPane = listPanes(busyTab.root)[0].id;
  setChatTileBusy(busyPane, true);
  vi.mocked(askConfirm).mockResolvedValueOnce(false);
  expect(await closeTabsAsked([plain.id, busyTab.id])).toBe(false);
  expect(askConfirm).toHaveBeenCalledTimes(1);
  expect(residentWindowTabs().map((t) => t.id)).toEqual(expect.arrayContaining([plain.id, busyTab.id]));
  vi.mocked(askConfirm).mockResolvedValueOnce(true);
  expect(await closeTabsAsked([plain.id, busyTab.id])).toBe(true);
  expect(residentWindowTabs().some((t) => t.id === plain.id || t.id === busyTab.id)).toBe(false);
  setChatTileBusy(busyPane, false);
  const idle = newTab();
  idle.root = leafOf(newChatTilePane({ ...chat, chatId: "ct-2f8fad5b-d9cb-469f-a165-70867728950e" }));
  openTab(idle);
  vi.mocked(askConfirm).mockClear();
  expect(await closeTabsAsked([idle.id])).toBe(true);
  expect(askConfirm).not.toHaveBeenCalled();
});

it("셸 타일 — 명령이 도는 중이면 묻고 · 쉬면 바로 닫는다 · 채팅 타일과 섞인 탭 묶음도 한 번만 묻는다", async () => {
  setTileWorkProbe((id) => {
    const pane = residentWindowTabs().flatMap((t) => listPanes(t.root)).find((p) => p.id === id);
    return !!pane && tileWorking({ kind: pane.kind, chatBusy: chatTileBusy(id), agentLive: false, agent: null, shell: statusOf(id) });
  });
  try {
    const tab = singleTab();
    const shell = listPanes(tab.root)[0];
    noteStatus(tab.id, shell.id, "running");
    vi.mocked(askConfirm).mockResolvedValueOnce(false);
    closePaneIn(tab.id, shell.id);
    await Promise.resolve();
    await Promise.resolve();
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(residentWindowTabs()).toContain(tab);
    noteStatus(tab.id, shell.id, "ok");
    vi.mocked(askConfirm).mockClear();
    closePaneIn(tab.id, shell.id);
    expect(askConfirm).not.toHaveBeenCalled();
    expect(residentWindowTabs()).not.toContain(tab);

    const mixed = singleTab();
    const busyShell = listPanes(mixed.root)[0];
    noteStatus(mixed.id, busyShell.id, "running");
    const chatTab = newTab();
    chatTab.root = leafOf(newChatTilePane({ chatId: "ct-3f8fad5b-d9cb-469f-a165-70867728950e", cli: "claude", model: "", effort: "", cwd: "C:/w" }));
    openTab(chatTab);
    const chatPane = listPanes(chatTab.root)[0].id;
    setChatTileBusy(chatPane, true);
    vi.mocked(askConfirm).mockResolvedValueOnce(false);
    expect(await closeTabsAsked([mixed.id, chatTab.id])).toBe(false);
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(vi.mocked(askConfirm).mock.calls[0][0]).toContain("pane.closeWorkingMany.body");
    expect(residentWindowTabs()).toEqual(expect.arrayContaining([mixed, chatTab]));
    setChatTileBusy(chatPane, false);
    noteStatus(mixed.id, busyShell.id, null);
  } finally {
    setTileWorkProbe(chatTileBusy);
  }
});

it.each(["detach", "handoff"])("마지막 타일 떼기는 시작 타일·포커스·동시 입력을 함께 정리한다 (%s)", (kind) => {
  const tab = singleTab();
  const pane = listPanes(tab.root)[0];
  toggleSync(tab.id);
  if (kind === "detach") expect(detachPane(pane.id)).toBe(pane);
  else detachPaneLeavingStart(tab, pane.id);
  expectStart(tab, pane.id);
  expect(withLayoutAnim).toHaveBeenCalled();
});

it.each([
  ["표식 없는 고정 제목", undefined, undefined, "주문 DB +1"],
  ["프로젝트 탭", undefined, "P", "Aynx"],
  ["사용자 이름", "배포", undefined, "배포"],
])("DB 타일을 맨 앞으로 옮긴 탭 제목 — %s", (_label, name, projectId, expected) => {
  const tr = (key: string) => key;
  const shell = newLocalPane("pwsh");
  const db = newQueryPane({ connId: "c1", name: "주문 DB" });
  openInNewTab(shell, "Aynx", undefined, projectId);
  const tab = residentWindowTabs()[0];
  if (name) tab.name = name;
  openPaneBeside(tab.id, shell.id, db, "row");
  if (!name && !projectId) expect(tabDisplayTitle(tab, tr)).toBe("PowerShell 7 +1");
  movePane(db.id, shell.id, "row", "before");
  expect(listPanes(tab.root)).toEqual([db, shell]);
  expect(tabDisplayTitle(tab, tr)).toBe(expected);
  // 앞 타일을 닫으면 바로 다음 타일을 따른다
  detachPane(db.id);
  if (!name && !projectId) expect(tabDisplayTitle(tab, tr)).toBe("PowerShell 7");
});

it("DB 타일로 시작한 탭도 앞에 다른 타일이 오면 그 이름을 따른다", () => {
  const db = newQueryPane({ connId: "c1", name: "주문 DB" });
  const shell = newLocalPane("pwsh");
  openInNewTab(db);
  const tab = residentWindowTabs()[0];
  openPaneBeside(tab.id, db.id, shell, "row", true, "before");
  expect(tabDisplayTitle(tab, (key) => key)).toBe("PowerShell 7 +1");
  detachPane(db.id);
  expect(tabDisplayTitle(tab, (key) => key)).toBe("PowerShell 7");
});

it("빈 탭에 프로젝트를 열면 이름이 고정되고, 통째로 옮긴 원격 프로젝트 탭도 이름을 지킨다", () => {
  const tab = openTab(newTab());
  const pane = newLocalPane("pwsh");
  openPaneInTab(tab.id, pane, undefined, "Aynx", "P");
  expect(tabDisplayTitle(tab, (key) => key)).toBe("Aynx");
  singleTab();
  promotePane(pane.id, null);
  const moved = residentWindowTabs().at(-1)!;
  expect(moved.id).not.toBe(tab.id);
  expect(tabDisplayTitle(moved, (key) => key)).toBe("Aynx");
});

it("다른 탭 타일 옆으로 마지막 타일을 옮기면 원래 탭은 사라진다", () => {
  const from = singleTab();
  const pane = listPanes(from.root)[0];
  const target = singleTab();
  const targetPane = listPanes(target.root)[0];
  toggleSync(from.id);
  toggleSync(target.id);
  movePane(pane.id, targetPane.id, "row", "after");
  expect(residentWindowTabs()).toEqual([target]);
  expect(syncPanes.has(from.id)).toBe(false);
  expect(listPanes(target.root)).toEqual([targetPane, pane]);
  expect(paneOf(target)).toBe(pane.id);
  expect(syncPanes.get(target.id)?.has(pane.id)).toBe(true);
  expect(activeTabId()).toBe(target.id);
});

it.each(["before", "end"])("마지막 타일 승격은 원래 탭을 없애고 지정한 탭 순서와 제목 상속을 지킨다 (%s)", (position) => {
  const from = singleTab();
  const pane = listPanes(from.root)[0];
  from.name = "배포";
  const next = singleTab();
  toggleSync(from.id);
  promotePane(pane.id, position === "before" ? next.id : null);
  const ordered = residentWindowTabs();
  const promoted = ordered.find((tab) => tab.id !== from.id && tab.id !== next.id)!;
  expect(ordered).not.toContain(from);
  expect(syncPanes.has(from.id)).toBe(false);
  expect(ordered.map((tab) => tab.id)).toEqual(position === "before" ? [promoted.id, next.id] : [next.id, promoted.id]);
  expect(listPanes(promoted.root)).toEqual([pane]);
  expect(promoted.name).toBe(from.name);
  expect(promoted.title).toBe(from.title);
  expect(paneOf(promoted)).toBe(pane.id);
  expect(syncPanes.has(promoted.id)).toBe(false);
  expect(activeTabId()).toBe(promoted.id);
});

it("타일이 여럿인 탭에서 하나를 다른 탭으로 옮기면 원래 탭은 남는다", () => {
  const from = singleTab();
  const pane = listPanes(from.root)[0];
  const stay = newLocalPane();
  from.root = splitPane(from.root, pane.id, "row", stay);
  const target = singleTab();
  movePane(pane.id, listPanes(target.root)[0].id, "row", "after");
  expect(residentWindowTabs()).toEqual([from, target]);
  expect(listPanes(from.root)).toEqual([stay]);
});

it("여럿인 탭에서도 떼는 길은 최대화와 포커스·포함 집합을 함께 정리한다", () => {
  const tab = singleTab();
  const pane = listPanes(tab.root)[0];
  const remaining = newLocalPane();
  tab.root = splitPane(tab.root, pane.id, "row", remaining);
  toggleSync(tab.id);
  focusPane(tab.id, pane.id);
  toggleZoom(tab.id, pane.id);
  detachPane(pane.id);
  expect(tab.zoomedPaneId).toBeNull();
  expect(listPanes(tab.root)).toEqual([remaining]);
  expect(paneOf(tab)).toBe(remaining.id);
  expect([...syncPanes.get(tab.id)!]).toEqual([remaining.id]);
});

it("포커스만 옮기는 열기(이미 있는 칸) — 다른 타일이 최대화 중이면 풀고, 최대화된 그 타일이면 그대로 둔다", () => {
  const tab = singleTab();
  const shell = listPanes(tab.root)[0];
  const doc = newLocalPane();
  tab.root = splitPane(tab.root, shell.id, "row", doc);
  toggleZoom(tab.id, shell.id);
  unzoomFor(tab, shell.id);
  expect(tab.zoomedPaneId).toBe(shell.id);
  unzoomFor(tab, doc.id);
  expect(tab.zoomedPaneId).toBeNull();
  unzoomFor(tab, doc.id); // 최대화가 없으면 아무 일도 없다
  expect(tab.zoomedPaneId).toBeNull();
});

it("최대화된 칸 갈아 끼우기 — 기본은 최대화를 풀고, `keepZoom` 이면 새 타일이 이어받는다(문서 타일의 파일 칸 바꾸기)", () => {
  const tab = singleTab();
  const shell = listPanes(tab.root)[0];
  const other = newLocalPane();
  tab.root = splitPane(tab.root, shell.id, "row", other);
  toggleZoom(tab.id, shell.id);
  const kept = newLocalPane();
  expect(replaceTile(tab.id, shell.id, kept, undefined, { keepZoom: true })).toBe(true);
  expect(tab.zoomedPaneId).toBe(kept.id);
  expect(paneOf(tab)).toBe(kept.id);
  const plain = newLocalPane();
  expect(replaceTile(tab.id, kept.id, plain)).toBe(true);
  expect(tab.zoomedPaneId).toBeNull();
  // 최대화가 다른 타일에 있으면 `keepZoom` 은 아무것도 옮기지 않는다
  toggleZoom(tab.id, other.id);
  expect(replaceTile(tab.id, plain.id, newLocalPane(), undefined, { keepZoom: true })).toBe(true);
  expect(tab.zoomedPaneId).toBe(other.id);
});

it("문서 → 문서 갈아 끼우기는 배치 애니메이션을 켜지 않고 새 id 로 갈아 끼운 문서 표시를 남긴다 · 다른 종류는 켠다", () => {
  const tab = singleTab();
  const shell = listPanes(tab.root)[0];
  const doc = newDocPane("C:/n/a.md");
  tab.root = splitPane(tab.root, shell.id, "row", doc);
  const next = newDocPane("C:/n/b.md");
  expect(replaceTile(tab.id, doc.id, next)).toBe(true);
  expect(withLayoutAnim).not.toHaveBeenCalled();
  expect(takeDocSwap(next.id)).toEqual({ paneId: next.id });
  expect(paneOf(tab)).toBe(next.id);
  // 문서 → 다른 종류 · 다른 종류 → 문서는 등장 애니메이션을 받는다(표시도 없다)
  const shell2 = newLocalPane();
  expect(replaceTile(tab.id, next.id, shell2)).toBe(true);
  expect(withLayoutAnim).toHaveBeenCalledTimes(1);
  const doc2 = newDocPane("C:/n/c.md");
  expect(replaceTile(tab.id, shell2.id, doc2)).toBe(true);
  expect(withLayoutAnim).toHaveBeenCalledTimes(2);
  expect(takeDocSwap(doc2.id)).toBeNull();
});

it("같은 타일이 이어지는 바꾸기(sameTile)는 배치 애니메이션 없이 상자 열쇠를 물려주고 최대화 · 포커스를 잇는다", () => {
  const tab = singleTab();
  const chat = listPanes(tab.root)[0];
  tab.root = splitPane(tab.root, chat.id, "row", newLocalPane());
  toggleZoom(tab.id, chat.id);
  vi.mocked(withLayoutAnim).mockClear();
  const seen: [string, string, boolean][] = [];
  // 사본은 옛 본문이 아직 있을 때 떠야 한다 — 트리를 바꾸기 전에 불린다
  const off = onTileSwap((from, to) => seen.push([from, to, listPanes(tab.root).some((p) => p.id === from)]));
  const next = newLocalPane();
  expect(replaceTile(tab.id, chat.id, next, undefined, { keepZoom: true, sameTile: true })).toBe(true);
  off();
  expect(seen).toEqual([[chat.id, next.id, true]]);
  expect(boxKeyOf(next.id)).toBe(chat.id);
  expect(withLayoutAnim).not.toHaveBeenCalled();
  expect(tab.zoomedPaneId).toBe(next.id);
  expect(paneOf(tab)).toBe(next.id);
  // 다른 바꾸기는 새 상자로 떠오른다
  const plain = newLocalPane();
  expect(replaceTile(tab.id, next.id, plain)).toBe(true);
  expect(boxKeyOf(plain.id)).toBe(plain.id);
  expect(withLayoutAnim).toHaveBeenCalledTimes(1);
});

it("이미 있는 타일로 가기(revealPane) — 다른 타일로 가면 최대화를 풀고, 최대화된 그 타일 자신이면 유지한다", () => {
  const tab = singleTab();
  const shell = listPanes(tab.root)[0];
  const doc = newLocalPane();
  tab.root = splitPane(tab.root, shell.id, "row", doc);
  // 워크스페이스 전환·탭 찾기는 `workspaces/runtime` 의 몫이다 — 여기서는 넘겨받은 `select` 만 그대로 부른다.
  const select = (_tabs: readonly TabSpec[], id: string, cb: { select: (t: TabSpec, id: string) => void }) => { cb.select(tab, id); return true; };
  vi.mocked(revealResidentPane).mockImplementationOnce(select).mockImplementationOnce(select);
  toggleZoom(tab.id, shell.id);
  revealPane(shell.id);
  expect(tab.zoomedPaneId).toBe(shell.id);
  expect(paneOf(tab)).toBe(shell.id);
  revealPane(doc.id);
  expect(tab.zoomedPaneId).toBeNull();
  expect(paneOf(tab)).toBe(doc.id);
});

it("닫힘 유령은 사람이 타일 하나를 닫을 때만 — 떼어 내기 · 이관 · 마지막 타일(탭 닫기)에는 없다", () => {
  const tab = singleTab();
  const pane = listPanes(tab.root)[0];
  const other = newLocalPane();
  tab.root = splitPane(tab.root, pane.id, "row", other);
  closePaneIn(tab.id, other.id);
  expect(noteTileClosing).toHaveBeenCalledExactlyOnceWith(other.id);
  vi.mocked(noteTileClosing).mockClear();
  const third = newLocalPane();
  tab.root = splitPane(tab.root, pane.id, "row", third);
  detachPane(third.id);
  const fourth = newLocalPane();
  tab.root = splitPane(tab.root, pane.id, "row", fourth);
  detachPaneLeavingStart(tab, fourth.id);
  closePaneIn(tab.id, pane.id); // 마지막 타일 — 탭 닫기로 간다
  expect(noteTileClosing).not.toHaveBeenCalled();
});

it("차례 닫기 — 유령이 섰을 때만 옆 타일의 미끄러짐을 늦춘다", () => {
  const tab = singleTab();
  const pane = listPanes(tab.root)[0];
  const a = newLocalPane();
  tab.root = splitPane(tab.root, pane.id, "row", a);
  vi.mocked(noteTileClosing).mockReturnValueOnce(true);
  closePaneIn(tab.id, a.id);
  expect(vi.mocked(withLayoutAnim).mock.calls.at(-1)?.[1]).toBe(120);
  const b = newLocalPane();
  tab.root = splitPane(tab.root, pane.id, "row", b);
  closePaneIn(tab.id, b.id); // 유령 없음(연타 · 움직임 줄이기 등) — 곧바로
  expect(vi.mocked(withLayoutAnim).mock.calls.at(-1)?.[1]).toBe(0);
});

it("자기 자신 위에 놓으면 시작 타일을 만들지 않고 그대로 둔다", () => {
  const tab = singleTab();
  const pane = listPanes(tab.root)[0];
  movePane(pane.id, pane.id, "row", "before");
  expect(listPanes(tab.root)).toEqual([pane]);
  expect(withLayoutAnim).not.toHaveBeenCalled();
});

it("stay — 옮긴 타일은 받는 탭의 포커스가 되지만 보던 탭은 그대로다", () => {
  const target = singleTab();
  const targetPane = listPanes(target.root)[0];
  const viewed = singleTab();
  const pane = listPanes(viewed.root)[0];
  const rest = newLocalPane();
  viewed.root = splitPane(viewed.root, pane.id, "row", rest);
  movePane(pane.id, targetPane.id, "row", "after", { stay: true });
  expect(activeTabId()).toBe(viewed.id);
  expect(listPanes(viewed.root)).toEqual([rest]);
  expect(listPanes(target.root)).toEqual([targetPane, pane]);
  expect(paneOf(target)).toBe(pane.id);
});

it("stay — 보던 탭이 아닌 탭의 마지막 타일을 빼 오면 그 탭만 사라지고 보던 탭은 그대로다", () => {
  const from = singleTab();
  const pane = listPanes(from.root)[0];
  const viewed = singleTab();
  movePane(pane.id, listPanes(viewed.root)[0].id, "row", "before", { stay: true });
  expect(residentWindowTabs()).toEqual([viewed]);
  expect(activeTabId()).toBe(viewed.id);
  const other = singleTab();
  const third = singleTab();
  movePane(listPanes(third.root)[0].id, listPanes(other.root)[0].id, "col", "after", { stay: true });
  expect(residentWindowTabs()).toEqual([viewed, other]);
  // 보던 탭이 사라지는 이동이었으므로 그때만 받는 탭으로 간다
  expect(activeTabId()).toBe(other.id);
});

it("다른 워크스페이스의 마지막 탭에서 마지막 타일을 빼면 탭은 시작 타일로 남는다", () => {
  const away = singleTab();
  away.workspaceId = "B";
  const pane = listPanes(away.root)[0];
  const here = singleTab();
  movePane(pane.id, listPanes(here.root)[0].id, "row", "after", { stay: true });
  expect(residentWindowTabs()).toEqual([away, here]);
  expect(listPanes(away.root)[0].kind).toBe("start");
  expect(listPanes(here.root)).toContainEqual(pane);
  expect(activeTabId()).toBe(here.id);

  const away2 = singleTab();
  away2.workspaceId = "C";
  const pane2 = listPanes(away2.root)[0];
  promotePane(pane2.id, null);
  expect(residentWindowTabs()).toContain(away2);
  expect(listPanes(away2.root)[0].kind).toBe("start");
  expect(listPanes(residentWindowTabs().at(-1)!.root)).toEqual([pane2]);
  expect(residentWindowTabs().at(-1)!.workspaceId).toBe("A");
});

it("옮긴 뒤에도 같은 워크스페이스에 탭이 있으면 마지막 타일의 탭은 예전처럼 사라진다(받는 탭이 다른 워크스페이스여도)", () => {
  const from = singleTab();
  from.workspaceId = "B";
  const sibling = singleTab();
  sibling.workspaceId = "B";
  const here = singleTab();
  movePane(listPanes(from.root)[0].id, listPanes(here.root)[0].id, "row", "after", { stay: true });
  expect(residentWindowTabs()).toEqual([sibling, here]);
});

it("복원 안내 — 연결 대기 타일(붙기 시도 뒤에도 남은 것)이 없으면 탭 수만, 있으면 자동/수동 (세션 코어 ②-2)", () => {
  expect(restoreNotice(2, 0, false)).toBe("tabs");
  expect(restoreNotice(2, 0, true)).toBe("tabs");
  expect(restoreNotice(2, 1, true)).toBe("auto");
  expect(restoreNotice(2, 1, false)).toBe("manual");
  expect(restoreNotice(0, 0, false)).toBeNull();
});
