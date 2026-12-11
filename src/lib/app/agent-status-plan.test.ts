import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaneSpec, TabSpec } from "$lib/session/spec";

// 작업안 대기가 탭 점에 실리는지 — 감싸개 셸(손으로 띄운 CLI 가 라이브 에이전트로 안 잡힌 셸 타일)도 포함. 상태 모듈 둘레는 모형으로 갈아 끼운다
const state = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return { tabs: [] as TabSpec[], ai: new Map<string, string>(), chatPlan: new Set<string>() };
});
vi.mock("$lib/ipc", () => ({ isRemote: false, invoke: vi.fn(() => Promise.resolve([])), listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("$lib/app/titles.svelte.js", () => ({
  clearSignalAttested: () => {},
  displayName: (p: PaneSpec) => `이름:${p.id}`,
  markAgentEnded: () => {},
  markSignalAttested: () => {},
  paneAi: (p: PaneSpec) => state.ai.get(p.id) ?? null,
}));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  activeTabId: () => null,
  findPaneAnywhere: () => null,
  focusTile: () => {},
  residentWindowTabs: () => state.tabs,
  statusOf: () => null,
}));
vi.mock("$lib/app/agent-unseen.svelte.js", () => ({ clearAgentUnseen: () => {}, hasAgentUnseen: () => false, markAgentUnseen: () => {} }));
vi.mock("$lib/app/window-watch.svelte.js", () => ({ turnEndUnseen: () => false }));
vi.mock("$lib/app/chat-tile-status.svelte.js", () => ({
  chatTileStatusOf: (id: string) => (state.chatPlan.has(id) ? "permission" : null),
  chatTilePlanWaiting: (id: string) => state.chatPlan.has(id),
}));
vi.mock("$lib/app/agent-notify", () => ({ notifyAgent: () => {} }));
vi.mock("$lib/app/agent-banners.svelte.js", () => ({ agentBannerSignal: () => {}, dropAgentBanner: () => {} }));
vi.mock("$lib/app/agent-sessions.svelte.js", () => ({
  agentCliStarted: () => {},
  agentSessionRestarted: () => {},
  linkAgentSession: () => {},
  noteConversationSignal: () => {},
  scheduleConversationRefresh: () => {},
  unlinkAgentSession: () => {},
}));
vi.mock("$lib/app/hook-version-notice", () => ({ noteHookVersion: () => {} }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ refreshWorktreeChangesAfterTurn: () => {} }));
vi.mock("$lib/app/pane-git.svelte.js", () => ({ refreshPaneGitAfterTurn: () => {} }));

import { agentDotPane, agentPlanWaiting, agentSignal, agentStatusOf, isLiveAgentPane, tabAgents } from "./agent-status.svelte.js";
import { setPlanWaitingPanes } from "./plan-waiting.svelte.js";

const shell = (id: string): PaneSpec => ({ id, kind: "local" });
const tabOf = (id: string, ...panes: PaneSpec[]): TabSpec => ({
  id,
  title: id,
  root:
    panes.length === 1
      ? { type: "leaf", pane: panes[0] }
      : { type: "split", dir: "row", ratio: 0.5, a: { type: "leaf", pane: panes[0] }, b: { type: "leaf", pane: panes[1] } },
});

beforeEach(() => {
  state.tabs = [];
  state.ai = new Map();
  state.chatPlan = new Set();
  setPlanWaitingPanes(new Set());
});

describe("감싸개 셸의 작업안 대기 — 탭 점", () => {
  it("라이브 에이전트가 아닌 셸 타일도 작업안을 기다리면 권한 대기 점 · plan 표식 · 타일 이름으로 선다", () => {
    state.tabs = [tabOf("t1", shell("s1"))];
    expect(tabAgents()).toEqual({});
    setPlanWaitingPanes(new Set(["s1"]));
    const p = shell("s1");
    expect([isLiveAgentPane(p), agentDotPane(p), agentStatusOf(p), agentPlanWaiting(p)]).toEqual([false, true, "permission", true]);
    expect(tabAgents()).toEqual({ t1: [{ name: "이름:s1", state: "permission", subagents: 0, paneId: "s1", plan: true }] });
  });

  it("대기가 풀리면 다시 없다 · 기다리지 않는 옆 셸은 싣지 않는다", () => {
    state.tabs = [tabOf("t1", shell("s1"), shell("s2"))];
    setPlanWaitingPanes(new Set(["s1"]));
    expect(tabAgents().t1?.map((a) => a.paneId)).toEqual(["s1"]);
    setPlanWaitingPanes(new Set());
    expect(tabAgents()).toEqual({});
  });

  it("분류된 AI 타일은 CLI 이름 · 훅 권한 물음과 함께면 plan 표식 없음(권한이 먼저)", () => {
    state.ai.set("a1", "claude");
    state.tabs = [tabOf("t1", shell("a1"))];
    setPlanWaitingPanes(new Set(["a1"]));
    expect(tabAgents().t1?.[0]).toMatchObject({ name: "Claude Code", state: "permission", plan: true });
    const at = Date.now();
    expect(agentSignal({ stream: "a1", event: "waiting", detail: "permission", agentState: { seq: 1, cli: "claude", signalRunningAt: at - 10, signalPermissionAt: at } })).toBe(true);
    expect(agentPlanWaiting(shell("a1"))).toBe(false);
    expect(tabAgents().t1).toEqual([{ name: "Claude Code", state: "permission", subagents: 0, paneId: "a1" }]);
  });

  it("채팅 잎은 채팅 상태 모듈의 판정을 싣는다", () => {
    state.tabs = [tabOf("t1", { id: "c1", kind: "chat", chat: { chatId: "ct-1", cli: "codex", model: "", effort: "", cwd: "" } })];
    state.chatPlan.add("c1");
    expect(tabAgents().t1).toEqual([{ name: "Codex", state: "permission", subagents: 0, paneId: "c1", plan: true }]);
  });
});
