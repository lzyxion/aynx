import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PaneSpec } from "$lib/session";

const state = vi.hoisted(() => ({
  settings: { notifyPermission: true, notifyTurnEnd: true, notifyFocusedAfterSecs: 0 },
  active: "tab-a" as string | null,
  panes: new Map<string, { pane: PaneSpec; tab: string }>(),
  focused: null as string | null,
  /** 창을 보고 있나 — 가림막 · 비포커스 · 숨은 페이지 · 자리 비움은 거짓 */
  watched: true,
  windowFocused: true,
  deviceAlerts: false,
}));

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key) }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: state.settings }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  activeTabId: () => state.active,
  findPaneAnywhere: (id: string) => state.panes.get(id)?.pane ?? null,
  focusedPane: () => (state.focused ? (state.panes.get(state.focused)?.pane ?? null) : null),
  tabOfPane: (id: string) => {
    const r = state.panes.get(id);
    return r ? { id: r.tab } : null;
  },
}));
vi.mock("$lib/app/window-watch.svelte.js", () => ({ turnEndUnseen: (shownTab: boolean) => !shownTab || !state.watched }));
vi.mock("$lib/app/agent-unseen.svelte.js", () => ({ markAgentUnseen: vi.fn(), clearAgentUnseen: vi.fn() }));
vi.mock("$lib/app/agent-banners.svelte.js", () => ({ pushAgentBanner: vi.fn(), chatTileBannerSignal: vi.fn() }));
vi.mock("$lib/app/os-notify", () => ({
  APP: "Aynx",
  notifyOs: vi.fn(async () => true),
  windowFocused: () => state.windowFocused,
  deviceTakesAgentAlerts: () => state.deviceAlerts,
}));
vi.mock("$lib/app/messenger-label", () => ({
  tileLabel: () => "proj",
  scopeOf: () => null,
  messengerLabel: () => "proj-m",
  bridgeLabel: (_p: unknown, agent: string | null) => `${agent} · proj`,
}));
vi.mock("$lib/app/messenger", () => ({ messengerAgent: vi.fn(), messengerBotLabel: vi.fn() }));

import { clearAgentUnseen, markAgentUnseen } from "$lib/app/agent-unseen.svelte.js";
import { chatTileBannerSignal, pushAgentBanner } from "$lib/app/agent-banners.svelte.js";
import { messengerAgent, messengerBotLabel } from "$lib/app/messenger";
import { notifyOs } from "$lib/app/os-notify";
import { noteChatTileEvent } from "./chat-tile-notify";

const PANE = "pane-chat";
function place(tab: string, conv?: string): void {
  const pane = { id: PANE, kind: "chat", chat: { chatId: "ct-x", cli: "claude", model: "", effort: "", cwd: "C:/src/proj", ...(conv ? { conv } : {}) } } as unknown as PaneSpec;
  state.panes.set(PANE, { pane, tab });
}
const NO = { pendingBefore: 0, pendingAfter: 0 };
const banners = () => vi.mocked(pushAgentBanner).mock.calls.map(([b]) => b);
const sent = () => vi.mocked(messengerAgent).mock.calls.map(([m]) => m);

afterEach(() => {
  // 표가 시험 사이에 남지 않게
  noteChatTileEvent(PANE, "claude", { t: "exited", code: 0, reason: "exit" } as never, NO);
  vi.useRealTimers();
  vi.mocked(messengerAgent).mockClear();
  vi.mocked(messengerBotLabel).mockClear();
  state.settings.notifyPermission = true;
  state.settings.notifyTurnEnd = true;
  state.active = "tab-a";
  state.panes.clear();
  state.focused = null;
  state.watched = true;
  state.windowFocused = true;
  state.deviceAlerts = false;
  vi.mocked(notifyOs).mockClear();
  vi.mocked(pushAgentBanner).mockClear();
  vi.mocked(chatTileBannerSignal).mockClear();
  vi.mocked(markAgentUnseen).mockClear();
  vi.mocked(clearAgentUnseen).mockClear();
});

describe("소스 — 메신저 길은 하나", () => {
  const src = readFileSync(fileURLToPath(new URL("./chat-tile-notify.ts", import.meta.url)), "utf8");
  /** 이름이 든 함수 몸 — 다음 최상위 `function` · `export` 앞까지 */
  const bodyOf = (name: string) => {
    const at = src.indexOf(`function ${name}(`);
    const rest = src.slice(at + 1);
    const end = rest.search(/\n(export |function |\/\*\*)/);
    return end < 0 ? rest : rest.slice(0, end);
  };
  it("메신저를 부르는 곳은 notifyChatTile 하나 · 터미널 알림 모듈은 부르지 않는다", () => {
    expect(src).not.toContain("$lib/app/agent-notify");
    expect(src).not.toContain("notifyAgent(");
    const calls = (s: string, f: string) => s.split(`${f}(`).length - 1;
    expect(calls(src, "messengerAgent")).toBe(1);
    expect(calls(src, "messengerBotLabel")).toBe(1);
    const body = bodyOf("notifyChatTile");
    expect(calls(body, "messengerAgent")).toBe(1);
    expect(calls(body, "messengerBotLabel")).toBe(1);
  });
});

describe("메신저 — 터미널 타일과 같은 분업", () => {
  it("턴 끝 · 권한 · 실패 → messengerAgent(스트림 = 채팅 id · 대화 = 명세 conv) · 봇 이름표", () => {
    place("tab-b", "conv-1");
    noteChatTileEvent(PANE, "claude", { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, { pendingBefore: 0, pendingAfter: 1 });
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, NO);
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t2", outcome: "error", message: "boom" }, NO);
    const conversation = { agent: "claude", id: "conv-1" };
    expect(sent()).toEqual([
      expect.objectContaining({ paneId: PANE, stream: "ct-x", label: "proj-m", kind: "permission", turnMs: null, tools: null, files: null, conversation }),
      expect.objectContaining({ stream: "ct-x", kind: "stop", conversation }),
      expect.objectContaining({ stream: "ct-x", kind: "failed", conversation }),
    ]);
    expect(messengerBotLabel).toHaveBeenCalledWith("ct-x", expect.stringContaining("proj"));
  });

  it("사건 열쇠(epoch:seq)를 그대로 싣는다 · 없으면 null", () => {
    place("tab-b");
    noteChatTileEvent(PANE, "claude", { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, { pendingBefore: 0, pendingAfter: 1, eventKey: "3:7" });
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, { ...NO, eventKey: "3:9" });
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t2", outcome: "ok", message: null }, NO);
    expect(sent().map((m) => [m.kind, m.eventKey])).toEqual([
      ["permission", "3:7"],
      ["stop", "3:9"],
      ["stop", null],
    ]);
  });

  it("대화가 아직 없으면 conversation null · 표면 설정을 꺼도 메신저는 제 규칙으로 간다 · 끊은 턴은 없음", () => {
    place("tab-b");
    state.settings.notifyTurnEnd = false;
    noteChatTileEvent(PANE, "codex", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, NO);
    noteChatTileEvent(PANE, "codex", { t: "turnEnded", turn: "t2", outcome: "interrupted", message: null }, NO);
    expect(banners()).toEqual([]);
    expect(sent()).toEqual([expect.objectContaining({ kind: "stop", conversation: null })]);
  });
});

describe("걸린 시간 — deferredAt", () => {
  const at = (ms: number) => vi.setSystemTime(new Date(ms));
  const ok = (turn: string) => ({ t: "turnEnded", turn, outcome: "ok", message: null }) as const;

  it("백그라운드 에이전트가 남아 미룬 턴 → Claude 알림 턴의 끝은 처음 턴의 시작부터 잰다", () => {
    vi.useFakeTimers();
    place("tab-b");
    at(0);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t1" }, NO);
    at(10_000);
    noteChatTileEvent(PANE, "claude", ok("t1"), { ...NO, bgAgents: 1 });
    expect(sent()).toEqual([]);
    // 알림 턴이 또 미뤄져도 처음 시각을 쥔다
    at(200_000);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t2" }, NO);
    at(201_000);
    noteChatTileEvent(PANE, "claude", ok("t2"), { ...NO, bgAgents: 1 });
    at(300_000);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t3" }, NO);
    at(302_000);
    noteChatTileEvent(PANE, "claude", ok("t3"), { ...NO, bgAgents: 0 });
    expect(sent()).toEqual([expect.objectContaining({ kind: "stop", turnMs: 302_000 })]);
    expect(banners()).toEqual([expect.objectContaining({ kind: "stop" })]);
    // 알린 뒤 지웠다 — 다음 턴은 제 시작부터
    at(400_000);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t4" }, NO);
    at(405_000);
    noteChatTileEvent(PANE, "claude", ok("t4"), NO);
    expect(sent()[1]).toMatchObject({ turnMs: 5_000 });
  });

  it("Codex bgDone 도 미룬 턴의 시작부터", () => {
    vi.useFakeTimers();
    place("tab-b");
    at(0);
    noteChatTileEvent(PANE, "codex", { t: "turnStarted", turn: "t1" }, NO);
    at(5_000);
    noteChatTileEvent(PANE, "codex", ok("t1"), { ...NO, bgAgents: 1 });
    at(90_000);
    noteChatTileEvent(PANE, "codex", { t: "backgroundTasks", tasks: [] }, { ...NO, bgAgents: 0, bgDone: "failed" });
    expect(sent()).toEqual([expect.objectContaining({ kind: "failed", turnMs: 90_000 })]);
  });

  it("사람 글(userAccepted) · exited 는 미룬 시각을 지운다", () => {
    vi.useFakeTimers();
    place("tab-b");
    at(0);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t1" }, NO);
    noteChatTileEvent(PANE, "claude", ok("t1"), { ...NO, bgAgents: 1 });
    at(100_000);
    noteChatTileEvent(PANE, "claude", { t: "userAccepted", clientId: "c1" }, NO);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t2" }, NO);
    at(103_000);
    noteChatTileEvent(PANE, "claude", ok("t2"), NO);
    expect(sent()[0]).toMatchObject({ turnMs: 3_000 });

    at(200_000);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t3" }, NO);
    noteChatTileEvent(PANE, "claude", ok("t3"), { ...NO, bgAgents: 1 });
    noteChatTileEvent(PANE, "claude", { t: "exited", code: 0, reason: "exit" } as never, NO);
    at(260_000);
    // 다시 뜬 CLI 의 첫 턴 — 시작이 없으니 걸린 시간을 모른다
    noteChatTileEvent(PANE, "claude", ok("t4"), NO);
    expect(sent()[1]).toMatchObject({ turnMs: null });
  });

  it("끊은 턴은 미루지 않는다", () => {
    vi.useFakeTimers();
    place("tab-b");
    at(0);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t1" }, NO);
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "interrupted", message: null }, { ...NO, bgAgents: 1 });
    at(50_000);
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t2" }, NO);
    at(52_000);
    noteChatTileEvent(PANE, "claude", ok("t2"), NO);
    expect(sent()).toEqual([expect.objectContaining({ turnMs: 2_000 })]);
  });
});

describe("noteChatTileEvent", () => {
  it("권한 카드가 늘면 permission 배너(paneId)", () => {
    place("tab-b");
    noteChatTileEvent(PANE, "claude", { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, { pendingBefore: 0, pendingAfter: 1 });
    expect(banners()).toEqual([expect.objectContaining({ paneId: PANE, kind: "permission", logo: "claude", label: "proj" })]);
  });

  it("활성이 아닌 탭에서 turnEnded ok → 안 봄 + stop 배너", () => {
    place("tab-b");
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t1" }, NO);
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, NO);
    expect(markAgentUnseen).toHaveBeenCalledWith(PANE);
    expect(banners()).toEqual([expect.objectContaining({ paneId: PANE, kind: "stop" })]);
  });

  it("떠 있는 탭 + 창을 보고 있으면 안 봄을 지운다 · 창을 보고 있지 않으면 떠 있는 탭이어도 안 봄", () => {
    place("tab-a");
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, NO);
    expect(markAgentUnseen).not.toHaveBeenCalled();
    expect(clearAgentUnseen).toHaveBeenCalledWith([PANE]);
    state.watched = false;
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t2", outcome: "ok", message: null }, NO);
    expect(markAgentUnseen).toHaveBeenCalledWith(PANE);
  });

  it("interrupted → 배너 · 안 봄 없음 · error → failed 배너", () => {
    place("tab-b");
    noteChatTileEvent(PANE, "codex", { t: "turnEnded", turn: "t1", outcome: "interrupted", message: null }, NO);
    expect(banners()).toEqual([]);
    expect(markAgentUnseen).not.toHaveBeenCalled();
    noteChatTileEvent(PANE, "codex", { t: "turnEnded", turn: "t2", outcome: "error", message: "boom" }, NO);
    expect(banners()).toEqual([expect.objectContaining({ kind: "failed", logo: "codex", text: expect.stringContaining("app.agent.failed.toast") })]);
  });

  it("turnStarted → 셋 풀기 + 안 봄 지움 · 대기 카드가 0 이 되면 권한 풀기", () => {
    place("tab-b");
    noteChatTileEvent(PANE, "claude", { t: "turnStarted", turn: "t1" }, NO);
    expect(chatTileBannerSignal).toHaveBeenLastCalledWith(PANE, ["stop", "failed", "permission"]);
    expect(clearAgentUnseen).toHaveBeenCalledWith([PANE]);
    noteChatTileEvent(PANE, "claude", { t: "permissionResolved", requestId: "r1", decision: "allow", by: "human" }, { pendingBefore: 1, pendingAfter: 0 });
    expect(chatTileBannerSignal).toHaveBeenLastCalledWith(PANE, ["permission"]);
  });

  it("설정 끔 → 배너 없음 (안 봄은 그대로 선다)", () => {
    place("tab-b");
    state.settings.notifyPermission = false;
    state.settings.notifyTurnEnd = false;
    noteChatTileEvent(PANE, "claude", { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, { pendingBefore: 0, pendingAfter: 1 });
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, NO);
    expect(banners()).toEqual([]);
    expect(markAgentUnseen).toHaveBeenCalledWith(PANE);
  });

  it("창이 앞에 없으면 OS 알림 · 기기가 직접 받으면 OS 알림만 건너뛰고 배너는 그대로", () => {
    place("tab-b");
    state.windowFocused = false;
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t1", outcome: "ok", message: null }, NO);
    expect(notifyOs).toHaveBeenCalledTimes(1);
    state.deviceAlerts = true;
    noteChatTileEvent(PANE, "claude", { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, { pendingBefore: 0, pendingAfter: 1 });
    noteChatTileEvent(PANE, "claude", { t: "turnEnded", turn: "t2", outcome: "error", message: "boom" }, NO);
    expect(notifyOs).toHaveBeenCalledTimes(1);
    expect(banners().map((b) => b.kind)).toEqual(["stop", "permission", "failed"]);
  });

  it("잎이 이 창에 없으면 배너 없음", () => {
    noteChatTileEvent(PANE, "claude", { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, { pendingBefore: 0, pendingAfter: 1 });
    expect(banners()).toEqual([]);
  });
});
