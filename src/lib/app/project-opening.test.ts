import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { PaneSpec, TabSpec } from "$lib/session/spec";
import type { OpenLocation } from "$lib/project-locations";
import type { Project } from "$lib/projects";
import { toast } from "$lib/toast.svelte.js";

const state = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return { tab: null as TabSpec | null, locations: [] as OpenLocation[], reveal: vi.fn(), newTab: vi.fn(), here: vi.fn(), gate: vi.fn(async (_alias: string) => true) };
});
const removal = vi.hoisted(() => ({ prepare: vi.fn(), ids: [] as string[], refresh: vi.fn() }));
vi.mock("$lib/app/tabs.svelte.js", () => ({ activeTab: () => state.tab, openInNewTab: state.newTab, openPaneHere: state.here,
  prepareTabClose: removal.prepare, residentWindowTabs: () => state.tab ? [state.tab] : [] }));
vi.mock("$lib/app/workspaces.svelte.js", () => ({ currentWorkspaceId: () => "A" }));
vi.mock("$lib/app/project-locations.svelte.js", () => ({ projectLocations: () => state.locations, revealProjectLocation: state.reveal,
  worktreeTabsOf: () => ({ close: removal.ids, mixed: 0 }) }));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => [], putProjectLocal: vi.fn(), dropProjectLocal: vi.fn() }));
vi.mock("$lib/app/panes.svelte.js", () => ({ defaultShellId: async () => "pwsh", knownAiClis: async () => [] }));
vi.mock("$lib/app/hosts.svelte.js", () => ({ lookupHost: () => null }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ loadWorktrees: removal.refresh, worktreesOf: () => undefined, listProjectWorktrees: vi.fn() }));
vi.mock("$lib/app/worktree-changes.svelte.js", () => ({ worktreeChangesOf: () => undefined, loadWorktreeChanges: vi.fn() }));
vi.mock("$lib/app/remote-home.svelte.js", () => ({ liveSessionFor: () => 7 }));
vi.mock("$lib/app/recent-worktrees.svelte.js", () => ({ recordProjectFolderOpen: vi.fn() }));
vi.mock("$lib/context", () => ({ worktreeSetupCount: async () => 0, setAgentHooksRemote: vi.fn() }));
vi.mock("$lib/clipboard", () => ({ writeClipboard: vi.fn() }));
vi.mock("$lib/app/prompts.svelte.js", () => ({ rememberTarget: vi.fn() }));
vi.mock("$lib/app/focus-return.svelte.js", () => ({ rememberFocusOrigin: vi.fn(), returnFocus: vi.fn() }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: vi.fn((key: string) => key) }));
vi.mock("$lib/toast.svelte.js", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("$lib/app/git-repo", () => ({ createProjectFolder: vi.fn(async () => ({ path: "~/created", branch: "main" })), GitIdentityError: class extends Error {}, initRepoAt: vi.fn(), repoStatusOf: vi.fn() }));
vi.mock("$lib/app/remote-agent-ask", () => ({ confirmRemoteAgentStart: state.gate }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: { disabledAgents: [] } }));

import { openProjectInNewWorktree, openProject, openProjectHere, openProjectWorktree, openProjectForm, setProjectField, setProjectFormKind, setProjectParent, submitProjectForm } from "./projects.svelte.js";
import { confirmRemoveWorktree, cancelRemoveWorktree, worktreeRemoveDialog, submitRemoveWorktree } from "./projects.svelte.js";
import { openBranchDelete, pickBranch, submitWorktreeBranch, worktreeBranchDialog, branchRemoving, worktreeRemoving } from "./worktree-branch.svelte.js";
import { showNotice } from "./notice";
afterAll(() => vi.unstubAllGlobals());
const project: Project = { id: "P", name: "api", host: null, path: "C:/api", shell: null, agent: null, setupScript: "", migration: null, tmux: false, worktreeDir: null };
const pane: PaneSpec = { id: "start", kind: "start" };
beforeEach(() => {
  vi.clearAllMocks();
  removal.ids = [];
  state.tab = { id: "tab", title: "plain", root: { type: "leaf", pane: { ...pane } } };
  state.locations = [];
});

const wt = { path: "C:/wt/a", branch: "a", head: null, bare: false, detached: false, createdByApp: true };
const ssh = { ...project, host: "test", path: "/repo" };

it.each([project, ssh])("탭 닫기 취소는 삭제 없이 선택을 복원한다 ($path)", async (p) => {
  removal.ids = ["tab"];
  removal.prepare.mockResolvedValueOnce(null);
  confirmRemoveWorktree(p, wt);
  const before = worktreeRemoveDialog();
  await submitRemoveWorktree();
  expect(removal.prepare).toHaveBeenCalledWith(["tab"], !!p.host);
  expect(worktreeRemoveDialog()).toBe(before);
  expect(invoke).not.toHaveBeenCalled();
  expect(worktreeRemoving(p, wt)).toBe(false);
  cancelRemoveWorktree();
});

it.each([() => 0, null])("확인 중 로컬 탭이 모두 닫혀도 셸 종료를 500ms 기다린다 (close=%s)", async (close) => {
  vi.useFakeTimers();
  try {
    state.tab!.root = { type: "leaf", pane: { id: "shell", kind: "local", cwd: wt.path } };
    removal.ids = ["tab"];
    removal.prepare.mockResolvedValueOnce(close);
    vi.mocked(invoke).mockResolvedValueOnce({ removed: true });
    confirmRemoveWorktree(project, wt);
    const pending = submitRemoveWorktree();
    state.tab = null;
    await vi.advanceTimersByTimeAsync(499);
    expect(invoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("git_worktree_remove", expect.objectContaining({ path: wt.path }));
    await pending;
  } finally {
    vi.useRealTimers();
  }
});

it.each([project, ssh])("삭제 대기 중 창은 닫히고 로컬만 먼저 탭을 닫는다 ($path)", async (p) => {
  removal.ids = ["tab"];
  const close = vi.fn(() => 1);
  removal.prepare.mockResolvedValueOnce(close);
  let finish!: (value: unknown) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  confirmRemoveWorktree(p, wt);
  const pending = submitRemoveWorktree();
  expect(worktreeRemoveDialog()).toBeNull();
  await Promise.resolve();
  expect(close).toHaveBeenCalledTimes(p.host ? 0 : 1);
  expect(worktreeRemoving(p, wt)).toBe(true);
  expect(branchRemoving(p, "a")).toBe(true);
  confirmRemoveWorktree(p, wt);
  await submitRemoveWorktree();
  await openProjectWorktree(p, wt);
  expect(state.here).not.toHaveBeenCalled();
  expect(state.newTab).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledExactlyOnceWith(p.host ? "ssh_git_worktree_remove" : "git_worktree_remove",
    expect.objectContaining({ path: wt.path, deleteBranch: true }));
  let refreshed!: () => void;
  removal.refresh.mockReturnValueOnce(new Promise<void>((resolve) => { refreshed = resolve; }));
  finish({ removed: true });
  await Promise.resolve();
  expect(removal.refresh).toHaveBeenCalledWith(p);
  expect(worktreeRemoving(p, wt)).toBe(true);
  refreshed();
  await pending;
  expect(close).toHaveBeenCalledOnce();
  expect(worktreeRemoving(p, wt)).toBe(false);
  expect(toast.success).toHaveBeenCalledOnce();
  expect(removal.refresh).toHaveBeenCalledWith(p);
});

it.each([
  { ok: true, latestFirst: false },
  { ok: false, latestFirst: false },
  { ok: true, latestFirst: true },
])("삭제 표시는 최신 목록 읽기가 끝날 때 풀린다 (성공=$ok, 최신 응답 먼저=$latestFirst)", async ({ ok, latestFirst }) => {
  const { loadWorktrees, worktreesOf, worktreeReadState } =
    await vi.importActual<typeof import("./worktrees.svelte.js")>("./worktrees.svelte.js");
  vi.mocked(invoke).mockResolvedValueOnce([wt]);
  await loadWorktrees(project);
  const first = Promise.withResolvers<unknown>();
  const latest = Promise.withResolvers<unknown>();
  vi.mocked(invoke).mockResolvedValueOnce({ removed: true })
    .mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
  removal.refresh.mockImplementationOnce(loadWorktrees);
  confirmRemoveWorktree(project, wt);
  const pending = submitRemoveWorktree();
  await Promise.resolve();
  expect(removal.refresh).toHaveBeenCalledWith(project);
  const refresh = loadWorktrees(project);
  if (!latestFirst) {
    first.resolve([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(worktreesOf(project.id)).toMatchObject({ state: "ok", list: [{ path: wt.path }] });
    expect(worktreeRemoving(project, wt)).toBe(true);
  }
  if (ok) latest.resolve([]);
  else latest.reject(new Error("read failed"));
  await Promise.all([pending, refresh]);
  expect(worktreeReadState().inFlight.has(project.id)).toBe(false);
  expect(worktreeRemoving(project, wt)).toBe(false);
  if (latestFirst) {
    first.resolve([wt]);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(worktreesOf(project.id)).toEqual(ok ? { state: "ok", list: [] } : { state: "error", message: "read failed" });
});

it("원격 삭제 실패가 다른 삭제나 새 확인 창에 영향을 주지 않는다", async () => {
  removal.ids = ["tab"];
  const close = vi.fn();
  removal.prepare.mockResolvedValueOnce(close);
  let fail!: (error: Error) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })).mockResolvedValueOnce({ removed: true });
  confirmRemoveWorktree(ssh, wt);
  const pending = submitRemoveWorktree();
  await Promise.resolve();
  removal.ids = [];
  confirmRemoveWorktree(project, wt);
  await submitRemoveWorktree();
  expect(worktreeRemoving(ssh, wt)).toBe(true);
  expect(worktreeRemoving(project, wt)).toBe(false);
  confirmRemoveWorktree(project, wt);
  fail(new Error("locked"));
  await pending;
  expect(worktreeRemoveDialog()?.project).toBe(project);
  expect(close).not.toHaveBeenCalled();
  expect(showNotice).toHaveBeenCalledWith("locked");
  expect(worktreeRemoving(ssh, wt)).toBe(false);
  cancelRemoveWorktree();
});

it("삭제 중인 브랜치는 다시 고를 수 없고 다른 브랜치는 별개로 처리한다", async () => {
  let finish!: (value: string) => void;
  const choices = { deletable: ["a", "b"] };
  vi.mocked(invoke).mockResolvedValueOnce(choices).mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(choices).mockRejectedValueOnce(new Error("unmerged"));
  await openBranchDelete(project);
  const pending = submitWorktreeBranch();
  expect(worktreeBranchDialog()).toBeNull();
  expect(branchRemoving(project, "a")).toBe(true);
  await submitWorktreeBranch();
  await openBranchDelete(project);
  pickBranch("a");
  expect(worktreeBranchDialog()?.picked).toBe("b");
  await submitWorktreeBranch();
  expect(showNotice).toHaveBeenCalledWith("app.projects.worktrees.branch.deleteRefused");
  expect(branchRemoving(project, "b")).toBe(false);
  expect(branchRemoving(project, "a")).toBe(true);
  let failRead!: (reason: Error) => void;
  removal.refresh.mockReturnValueOnce(new Promise<void>((_, reject) => { failRead = reject; }));
  finish("a");
  await Promise.resolve();
  expect(removal.refresh).toHaveBeenCalledTimes(2);
  expect(branchRemoving(project, "a")).toBe(true);
  failRead(new Error("read failed"));
  await pending;
  expect(branchRemoving(project, "a")).toBe(false);
  expect(toast.success).toHaveBeenCalledOnce();
  expect(removal.refresh).toHaveBeenCalledTimes(2);
});
it("open here focuses an existing tab/pane without making a pane", async () => {
  const existing: OpenLocation = { workspaceId: "A", tabId: "existing", paneId: "existing-pane", host: null, folder: project.path };
  state.locations = [existing];
  await openProject(project);
  expect(state.reveal).toHaveBeenCalledExactlyOnceWith(existing);
  expect(state.newTab).not.toHaveBeenCalled();
  expect(state.here).not.toHaveBeenCalled();
});
it("lone plain start tab is reused with title, projectFolder and projectId", async () => {
  await openProject(project);
  expect(state.newTab).not.toHaveBeenCalled();
  expect(state.here).toHaveBeenCalledOnce();
  expect(state.tab).toMatchObject({ title: "api", pinnedTitle: "api", projectFolder: "C:/api", projectId: "P" });
});
it("a project start is kept and the worktree opens in a new tab", async () => {
  state.tab!.root = { type: "leaf", pane: { ...pane, startProject: { projectId: "P", folder: project.path } } };
  const worktree = { path: "C:/api-wt/feature", branch: "feature", head: null, bare: false, detached: false };
  await openProjectWorktree(project, worktree);
  expect(state.newTab).toHaveBeenCalledWith(expect.anything(), "api · feature", worktree.path, "P");
  expect(state.here).not.toHaveBeenCalled();
});
it("explicit open in this tab adds a tile even when the location is already open", async () => {
  state.locations = [{ workspaceId: "A", paneId: "existing", host: null, folder: project.path }];
  await openProjectHere(project);
  expect(state.here).toHaveBeenCalledOnce();
  expect(state.reveal).not.toHaveBeenCalled();
});

it.each([false, true])("create/register payload has no workspace membership (create=%s)", async (create) => {
  vi.mocked(invoke).mockImplementation(async (_cmd, args) => ({ ...(args as { project: object }).project, id: "new" }));
  openProjectForm(undefined, "dev");
  setProjectField("name", "new");
  setProjectField("path", "~/new");
  if (create) { setProjectFormKind("create"); setProjectParent("~/projects"); }
  await submitProjectForm();
  const payload = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "project_upsert")?.[1] as { project: object };
  expect(payload).toBeDefined();
  expect(payload.project).not.toHaveProperty("workspaceId");
  // 폼에 에이전트 칸이 없다 — 감지가 비면 claude 폴백
  expect(payload.project).toMatchObject({ agent: "claude" });
});
it.each([null, "dev"])("opening forwards explicit identity (host=%s)", async (host) => {
  state.tab!.root = { type: "leaf", pane: { ...pane, startProject: { projectId: "other", folder: "/other" } } };
  const p = { ...project, host };
  await openProject(p);
  expect(state.newTab).toHaveBeenCalledWith(expect.anything(), p.name, host ? undefined : p.path, p.id);
  await openProjectHere(p);
  expect(state.here).toHaveBeenCalledWith(expect.anything(), p.name, p.id);
});

it("new local worktree is added, opened in a new tab and announced", async () => {
  const path = "C:/api-wt/feature";
  vi.mocked(invoke).mockResolvedValue({ path, branch: "feature", branch_created: true });
  await openProjectInNewWorktree(project, "feature");
  expect(invoke).toHaveBeenCalledWith("git_worktree_add", { repo: project.path, name: "feature", dir: project.worktreeDir });
  expect(state.newTab).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "start", startProject: { projectId: project.id, folder: path } }),
    "api · feature",
    path,
    project.id,
  );
  expect(toast.success).toHaveBeenCalledWith("app.projects.worktree.created", expect.anything());
  expect(toast.info).not.toHaveBeenCalled();
});

it.each([
  ["claude", true, true],
  ["claude", false, false],
  [null, true, true],
] as const)("new remote worktree with agent %s asks once per host (answer %s → opens %s)", async (agent, answer, opens) => {
  if (agent) state.gate.mockResolvedValueOnce(answer);
  await openProjectInNewWorktree({ ...project, host: "dev", path: "/srv/api", agent }, "feature");
  if (agent) expect(state.gate).toHaveBeenCalledExactlyOnceWith("dev");
  else expect(state.gate).not.toHaveBeenCalled();
  expect(state.newTab).toHaveBeenCalledTimes(opens ? 1 : 0);
});
