import { describe, expect, it, vi } from "vitest";
import type { AgentStatus } from "$lib/agent-status";
import type { PaneSpec, TabSpec } from "$lib/session/spec";

// 채팅 잎이 터미널 AI 타일만 묻던 표시(독 점 · 프로젝트 위치 · 원격 거울)에 실리는지 — 상태 모듈은 모형으로 갈아 끼운다
const state = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return { tabs: [] as TabSpec[], chat: new Map<string, AgentStatus | null>(), home: "C:/Users/me" as string | null, kind: null as string | null, busy: false };
});
vi.mock("$lib/ipc", () => ({ isRemote: false, invoke: vi.fn(() => Promise.resolve()), listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("$lib/workspaces/window-events", () => ({ requestWindow: vi.fn(() => Promise.resolve(null)) }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  residentWindowTabs: () => state.tabs,
  activeTabId: () => null,
  paneOf: () => null,
  paneFocusedAt: () => 0,
  revealPane: () => false,
}));
vi.mock("$lib/app/chat-tile-status.svelte.js", () => ({ chatTileStatusOf: (id: string) => state.chat.get(id) ?? null, chatTilePlanWaiting: () => false }));
vi.mock("$lib/app/local-home.svelte.js", () => ({ localHomeDir: () => state.home }));
vi.mock("$lib/app/agent-status.svelte.js", () => ({
  agentKindOf: () => state.kind,
  agentDotPane: () => false,
  agentPlanWaiting: () => false,
  agentStatusOf: () => null,
  agentTurnBusy: () => state.busy,
  isLiveAgentPane: () => false,
}));
vi.mock("$lib/app/agent-sessions.svelte.js", () => ({ confirmedAgentLinkOf: () => null }));
vi.mock("$lib/app/chat-tile-live.svelte.js", () => ({ chatTileReplacementBusy: () => state.busy }));
vi.mock("$lib/app/tile-switch.svelte.js", () => ({ mirrorWaitingForChat: () => false }));
vi.mock("$lib/app/pane-cwd.svelte.js", () => ({ localReportedFolder: () => null, reportedCwd: () => null }));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => [], projectById: () => null }));
vi.mock("$lib/app/remote-home.svelte.js", () => ({ remoteHomeOf: () => null }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ worktreesOf: () => undefined }));
vi.mock("$lib/app/recent-worktrees.svelte.js", () => ({ recentOpens: () => [] }));
vi.mock("$lib/app/workspace-status.svelte.js", () => ({ auxProjectLocations: () => [], focusAuxTile: () => false }));
vi.mock("$lib/app/workspaces.svelte.js", () => ({
  currentWorkspace: () => null,
  currentWorkspaceId: () => "w1",
  switchWorkspace: () => {},
  workspaceList: () => [],
  workspacePlacement: () => ({ kind: "main" }),
  workspaceMainWindow: () => true,
}));
vi.mock("$lib/app/window.svelte.js", () => ({ isMainWindow: true }));
vi.mock("$lib/start-widgets.svelte.js", () => ({ startBoardSnapshot: () => null }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (k: string) => k }));

import { dockAgentPanes } from "./dock-dots.svelte.js";
import { paneProjectLocation } from "./project-locations.svelte.js";
import { mirrorPaneView } from "./mirror-publish.svelte.js";

const chatPane = (id: string, cwd: string, cli: "claude" | "codex" = "claude"): PaneSpec => ({
  id, kind: "chat", chat: { chatId: `ct-${id}`, cli, model: "", effort: "", cwd },
});
const tabOf = (pane: PaneSpec): TabSpec => ({ id: "t1", title: "t", root: { type: "leaf", pane } });

describe("dockAgentPanes — 채팅 잎", () => {
  it("상태 · 시작 폴더(명세) · 로컬로 싣는다 — 상태가 없어도 줄은 선다(점은 `projectDots` 가 거른다)", () => {
    state.tabs = [tabOf(chatPane("p1", "C:/src/api")), tabOf(chatPane("p2", "", "codex"))];
    state.chat = new Map([["p1", "running"]]);
    expect(dockAgentPanes()).toEqual([
      { id: "p1", name: "Claude Code", state: "running", host: null, start: "C:/src/api", current: null },
      { id: "p2", name: "Codex", state: null, host: null, start: null, current: null },
    ]);
  });
});

describe("paneProjectLocation — 채팅 잎", () => {
  it("타일 폴더로 로컬 위치를 낸다 · 홈(빈 값)이면 탭의 프로젝트 폴더로 물러선다", () => {
    expect(paneProjectLocation(chatPane("p1", "C:/src/api/wt/a"))).toEqual({ host: null, remoteHome: null, folder: "C:/src/api/wt/a" });
    expect(paneProjectLocation(chatPane("p2", ""), "C:/src/api")).toEqual({ host: null, remoteHome: null, folder: "C:/src/api" });
    expect(paneProjectLocation({ id: "p3", kind: "chat" })).toBeNull();
  });
});

describe("mirrorPaneView — 채팅 잎", () => {
  it("AI 이름 · 상태 · 폴더만 싣는다(chatId 등 명세의 다른 칸은 싣지 않는다)", () => {
    state.chat = new Map([["p1", "permission"]]);
    expect(mirrorPaneView(chatPane("p1", "C:/src/api"))).toEqual({ ai: "claude", agent: "permission", folder: "C:/src/api" });
    expect(mirrorPaneView(chatPane("p2", "", "codex"))).toEqual({ ai: "codex", folder: "C:/Users/me" });
    state.home = null;
    expect(mirrorPaneView(chatPane("p2", "", "codex"))).toEqual({ ai: "codex" });
  });
});

describe("mirrorPaneView — 터미널 AI 타일", () => {
  it("agy 도 claude · codex 처럼 AI 이름을 싣는다 · 모르는 CLI 는 싣지 않는다", () => {
    const local: PaneSpec = { id: "p9", kind: "local", autorun: "agy" };
    state.kind = "agy";
    expect(mirrorPaneView(local)).toEqual({ ai: "agy" });
    state.kind = "gemini";
    expect(mirrorPaneView(local)).toEqual({});
    state.kind = null;
  });

  it("상태 점이 없어도 열린 턴은 전환 금지로 싣는다", () => {
    state.busy = true;
    expect(mirrorPaneView({ id: "p9", kind: "local" })).toEqual({ switchBusy: true });
    state.busy = false;
  });
});
