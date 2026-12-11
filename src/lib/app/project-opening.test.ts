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
vi.mock("$lib/app/tabs.svelte.js", () => ({ activeTab: () => state.tab, openInNewTab: state.newTab, openPaneHere: state.here }));
vi.mock("$lib/app/workspaces.svelte.js", () => ({ currentWorkspaceId: () => "A" }));
vi.mock("$lib/app/project-locations.svelte.js", () => ({ projectLocations: () => state.locations, revealProjectLocation: state.reveal }));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => [], putProjectLocal: vi.fn(), dropProjectLocal: vi.fn() }));
vi.mock("$lib/app/panes.svelte.js", () => ({ defaultShellId: async () => "pwsh", knownAiClis: async () => [] }));
vi.mock("$lib/app/hosts.svelte.js", () => ({ lookupHost: () => null }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ loadWorktrees: vi.fn(), worktreesOf: () => undefined, listProjectWorktrees: vi.fn() }));
vi.mock("$lib/app/remote-home.svelte.js", () => ({ liveSessionFor: () => null }));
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
afterAll(() => vi.unstubAllGlobals());
const project: Project = { id: "P", name: "api", host: null, path: "C:/api", shell: null, agent: null, setupScript: "", migration: null, tmux: false, worktreeDir: null };
const pane: PaneSpec = { id: "start", kind: "start" };
beforeEach(() => {
  vi.clearAllMocks();
  state.tab = { id: "tab", title: "plain", root: { type: "leaf", pane: { ...pane } } };
  state.locations = [];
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
