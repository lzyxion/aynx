import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaneSpec } from "$lib/session/spec";
import type { Project, WorktreeListing } from "$lib/projects";

// 거울의 자리 — 메인 PC 가 고르는 쪽(`registeredPlace`)과 원격 창이 읽는 쪽(`paneProjectLocation` …)
const state = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return { reported: {} as Record<string, string>, listings: {} as Record<string, unknown>, projects: [] as unknown[] };
});
vi.mock("$lib/ipc", () => ({ isRemote: true, invoke: vi.fn(() => Promise.resolve()), listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("$lib/workspaces/window-events", () => ({ requestWindow: vi.fn() }));
vi.mock("$lib/app/tabs.svelte.js", () => ({ residentWindowTabs: () => [], paneFocusedAt: () => 0, revealPane: () => false }));
vi.mock("$lib/app/pane-cwd.svelte.js", () => ({
  localReportedFolder: (p: PaneSpec) => state.reported[p.id] ?? null,
  reportedCwd: (id: string) => state.reported[id] ?? null,
}));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => state.projects }));
vi.mock("$lib/app/remote-home.svelte.js", () => ({ remoteHomeOf: () => null }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ worktreesOf: (id: string) => state.listings[id] }));
vi.mock("$lib/app/recent-worktrees.svelte.js", () => ({ recentOpens: () => [] }));
vi.mock("$lib/app/workspace-status.svelte.js", () => ({ auxProjectLocations: () => [], focusAuxTile: () => false }));
vi.mock("$lib/app/workspaces.svelte.js", () => ({
  currentWorkspaceId: () => "w1",
  switchWorkspace: () => {},
  workspaceList: () => [],
  workspacePlacement: () => ({ kind: "main" }),
  workspaceMainWindow: () => true,
}));

import { knownProjectFolders, mirroredDockFolders, mirroredWorktreeName, paneProjectLocation, registeredPlace } from "./project-locations.svelte.js";
import { setMirrorViews } from "./mirror-views.svelte.js";

afterAll(() => vi.unstubAllGlobals());
const local = { id: "P", name: "api", host: null, path: "C:/work/api" } as Project;
const remote = { id: "R", name: "srv", host: "dev", path: "/srv/app" } as Project;
const ok = (...list: [string, string | null][]): WorktreeListing =>
  ({ state: "ok", list: list.map(([path, branch]) => ({ path, branch, head: null, bare: false, detached: branch === null })) }) as WorktreeListing;

beforeEach(() => {
  state.reported = {};
  state.listings = {};
  state.projects = [local, remote];
  setMirrorViews(new Map(), false);
});

describe("registeredPlace — 메인 PC", () => {
  it("cwd 원문이 아니라 등록된 워크트리 폴더와 브랜치를 싣는다", () => {
    state.listings.P = ok(["C:/work/api", "main"], ["C:/work/api-wt/login", "feat/login"]);
    const pane: PaneSpec = { id: "p1", kind: "local", cwd: "C:/work/api-wt/login/src/deep" };
    expect(registeredPlace(pane, undefined, knownProjectFolders())).toEqual({ projectId: "P", path: "C:/work/api-wt/login", branch: "feat/login" });
  });

  it("SSH 타일은 그 호스트의 프로젝트에만 선다", () => {
    state.reported.p1 = "/srv/app/lib";
    expect(registeredPlace({ id: "p1", kind: "ssh", alias: "Dev" }, undefined, knownProjectFolders())).toEqual({ projectId: "R", path: "/srv/app" });
    expect(registeredPlace({ id: "p1", kind: "ssh", alias: "other" }, undefined, knownProjectFolders())).toBeNull();
  });

  it("프로젝트 밖이면 싣지 않는다 · 아직 모르는 워크트리는 탭의 프로젝트 폴더로 본다", () => {
    const tab = { projectId: "P", projectFolder: "C:/work/api-wt/new" };
    expect(registeredPlace({ id: "p1", kind: "local", cwd: "D:/secret/notes" }, tab, knownProjectFolders())).toBeNull();
    expect(registeredPlace({ id: "p1", kind: "local", cwd: "C:/work/api-wt/new/src" }, tab, knownProjectFolders())).toEqual({ projectId: "P", path: tab.projectFolder });
  });
});

describe("원격 창 — 거울의 자리", () => {
  it("명세에 cwd 가 없어도 자리가 서고, 낡은 보고보다 앞선다", () => {
    setMirrorViews(new Map([["p1", { place: { projectId: "P", path: "C:/work/api-wt/login" } }], ["s1", { place: { projectId: "R", path: "/srv/app-wt/fix" } }]]), true);
    state.reported.p1 = "C:/work/api";
    expect(paneProjectLocation({ id: "p1", kind: "local" }, "C:/work/api")?.folder).toBe("C:/work/api-wt/login");
    expect(paneProjectLocation({ id: "s1", kind: "ssh", alias: "dev" })).toMatchObject({ host: "dev", folder: "/srv/app-wt/fix" });
    expect(knownProjectFolders()).toContainEqual({ projectId: "R", host: "dev", path: "/srv/app-wt/fix" });
  });

  it("메인 PC 가 자리를 모르는 터미널은 탭의 폴더로 넘겨짚지 않는다 — 저장된 배치에서는 물러선다", () => {
    const pane: PaneSpec = { id: "p1", kind: "local" };
    setMirrorViews(new Map(), true);
    expect(paneProjectLocation(pane, "C:/work/api")?.folder).toBeNull();
    setMirrorViews(new Map(), false);
    expect(paneProjectLocation(pane, "C:/work/api")?.folder).toBe("C:/work/api");
  });

  it("이름은 이 창의 목록 → 거울의 브랜치 → 폴더 이름", () => {
    setMirrorViews(new Map([["p1", { place: { projectId: "P", path: "C:/work/api-wt/login", branch: "old" } }], ["p2", { place: { projectId: "P", path: "C:/work/api-wt/pay" } }]]), true);
    expect(mirroredWorktreeName("p1")).toBe("old");
    expect(mirroredWorktreeName("p2")).toBe("pay");
    expect(mirroredWorktreeName("none")).toBeNull();
    state.listings.P = ok(["C:/work/api-wt/login", "feat/login"]);
    expect(mirroredWorktreeName("p1")).toBe("feat/login");
  });

  it("독 폴더 — 본 폴더는 main 으로, 지워진 프로젝트의 자리는 버린다", () => {
    setMirrorViews(new Map([["p1", { place: { projectId: "P", path: "C:\\work\\api", branch: "main" } }], ["p2", { place: { projectId: "gone", path: "/x" } }]]), true);
    expect(mirroredDockFolders()).toEqual([{ projectId: "P", host: null, path: "C:\\work\\api", worktree: "C:\\work\\api", label: "main", main: true }]);
  });
});
