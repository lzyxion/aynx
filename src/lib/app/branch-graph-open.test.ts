import { beforeEach, expect, it, vi } from "vitest";
import type { PaneSpec, TabSpec } from "$lib/session";
import type { Project, WorktreeListing } from "$lib/projects";

const state = vi.hoisted(() => ({
  projects: [] as Project[],
  tab: null as TabSpec | null,
  cache: {} as Record<string, WorktreeListing>,
  onDisk: {} as Record<string, WorktreeListing>,
  here: vi.fn(),
  notice: vi.fn(),
}));
vi.mock("../ipc", () => ({ invoke: vi.fn() }));
vi.mock("$lib/app/notice", () => ({ showNotice: state.notice }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/git-repo", () => ({ repoStatusOf: vi.fn() }));
vi.mock("$lib/app/remote-home.svelte.js", () => ({ livePaneFor: () => null, liveSessionFor: () => null, remoteHomeOf: () => null }));
vi.mock("$lib/app/project-list.svelte.js", () => ({
  projects: () => state.projects,
  projectById: (id: string) => state.projects.find((p) => p.id === id),
}));
vi.mock("$lib/app/worktrees.svelte.js", () => ({
  worktreesOf: (id: string) => state.cache[id],
  loadWorktrees: vi.fn(async (p: Project) => {
    await Promise.resolve();
    state.cache[p.id] = state.onDisk[p.id] ?? { state: "ok", list: [] };
  }),
}));
vi.mock("$lib/app/pane-cwd.svelte.js", () => ({ localReportedFolder: () => null, reportedCwd: () => null }));
vi.mock("$lib/app/local-home.svelte.js", () => ({ localHomeDir: () => "C:/Users/me" }));
vi.mock("$lib/app/panes.svelte.js", () => ({ openDoc: vi.fn() }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  activeTab: () => state.tab,
  focusTile: vi.fn(),
  focusedPane: () => (state.tab?.root.type === "leaf" ? state.tab.root.pane : null),
  openPaneHere: (pane: PaneSpec) => {
    state.here(pane);
    if (state.tab) state.tab.root = { type: "split", dir: "row", ratio: 0.5, a: state.tab.root, b: { type: "leaf", pane } } as TabSpec["root"];
  },
  tabOfPane: () => state.tab,
  residentWindowTabs: () => (state.tab ? [state.tab] : []),
}));

import { loadWorktrees } from "$lib/app/worktrees.svelte.js";
import { openBranchGraphHere, openBranchGraphOfPane } from "./branch-graph.svelte.js";

const project = (id: string, path: string, host: string | null = null): Project => ({
  id, name: id, host, path, shell: null, agent: null, setupScript: "", migration: null, tmux: false, worktreeDir: null,
});
const worktreePath = "C:/work/ptpt-wt/fix-1204";
const listing: WorktreeListing = {
  state: "ok",
  list: [
    { path: "C:/work/ptpt", branch: "main", head: null, bare: false, detached: false },
    { path: worktreePath, branch: "fix-1204", head: null, bare: false, detached: false },
  ],
};
const tile = (cwd: string): PaneSpec => ({ id: "t", kind: "local", cwd });
const opened = () => state.here.mock.calls.map(([p]) => (p as PaneSpec).branchGraph);

beforeEach(() => {
  vi.clearAllMocks();
  state.projects = [project("ptpt", "C:/work/ptpt"), project("remote", "/srv/app", "dev")];
  state.cache = {};
  state.onDisk = { ptpt: listing };
  state.tab = { id: "tab", title: "t", root: { type: "leaf", pane: tile(worktreePath) } };
});

it("주 폴더 밖 워크트리의 타일은 목록을 읽은 뒤 그 프로젝트의 브랜치 타일을 연다", async () => {
  openBranchGraphOfPane("t", null);
  await vi.waitFor(() => expect(state.here).toHaveBeenCalledOnce());
  expect(opened()[0]).toMatchObject({ projectId: "ptpt" });
  expect(state.notice).not.toHaveBeenCalled();
  // 같은 호스트(로컬)의 프로젝트만 다시 읽는다
  expect(vi.mocked(loadWorktrees).mock.calls.map(([p]) => p.id)).toEqual(["ptpt"]);
});

it("단축키 길은 다시 읽은 목록으로 워크트리의 브랜치를 고른다", async () => {
  openBranchGraphHere();
  await vi.waitFor(() => expect(state.here).toHaveBeenCalledOnce());
  expect(opened()[0]).toMatchObject({ projectId: "ptpt", branch: "fix-1204" });
});

it("다시 읽어도 못 찾으면 안내만 띄운다", async () => {
  state.onDisk = {};
  openBranchGraphOfPane("t", null);
  await vi.waitFor(() => expect(state.notice).toHaveBeenCalledWith("app.branches.open.noProject"));
  expect(loadWorktrees).toHaveBeenCalledOnce();
  expect(state.here).not.toHaveBeenCalled();
});

it("바로 찾으면 목록을 읽지 않는다", () => {
  state.cache = { ptpt: listing };
  openBranchGraphOfPane("t", null);
  expect(state.here).toHaveBeenCalledOnce();
  expect(loadWorktrees).not.toHaveBeenCalled();
});

it("읽는 동안 또 눌러도 타일은 하나 · 안내는 없다", async () => {
  openBranchGraphOfPane("t", null);
  openBranchGraphOfPane("t", null);
  await vi.waitFor(() => expect(state.here).toHaveBeenCalledOnce());
  await new Promise((r) => setTimeout(r, 0));
  expect(state.here).toHaveBeenCalledOnce();
  expect(loadWorktrees).toHaveBeenCalledOnce();
  expect(state.notice).not.toHaveBeenCalled();
});

it("기다리는 사이 타일이 닫혔으면 아무것도 열지 않는다", async () => {
  openBranchGraphOfPane("t", null);
  state.tab = null;
  await new Promise((r) => setTimeout(r, 0));
  expect(state.here).not.toHaveBeenCalled();
  expect(state.notice).not.toHaveBeenCalled();
});
