import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaneSpec } from "$lib/session";

// `openConversationInChat` 의 두 번 누름 — 실제 저장 모듈에 탭 · 서버 API 만 모형으로 둔다.
const h = vi.hoisted(() => {
  const id = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(id, { raw: id }));
  return { remote: false, projects: [] as unknown[], settings: { chatTile: true, aiLaunchForm: "terminal" as "terminal" | "chat" }, tabs: [] as { id: string; root: { type: "leaf"; pane: PaneSpec } }[] };
});
vi.mock("$lib/ipc", async (orig) => ({ ...await orig<typeof import("$lib/ipc")>(), get isRemote() { return h.remote; } }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: vi.fn(async () => "C:/Users/u") }));
vi.mock("$lib/context", () => ({
  agentConversationLaunched: vi.fn(),
  agentConversationLinks: vi.fn(async () => []),
  agentSessionDelete: vi.fn(),
  agentSessionLaunchSpec: vi.fn(),
  agentSessionRename: vi.fn(),
  agentSessionsList: vi.fn(),
}));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => h.projects }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ loadWorktrees: vi.fn(), worktreesOf: () => [] }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  activeTabId: () => null,
  focusTile: vi.fn(),
  openInNewTab: vi.fn((pane: PaneSpec) => h.tabs.push({ id: `t${h.tabs.length + 1}`, root: { type: "leaf", pane } })),
  openPaneBeside: vi.fn(() => false),
  openPaneInTab: vi.fn(),
  replaceTile: vi.fn(() => false),
  tabOfPane: (paneId: string) => h.tabs.find((t) => t.root.pane.id === paneId) ?? null,
  findPaneAnywhere: () => null,
  currentWorkspaceTabs: () => h.tabs,
  residentWindowTabs: () => h.tabs,
}));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/pane/focus", () => ({ focusPaneBody: vi.fn() }));
vi.mock("$lib/toast.svelte.js", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("$lib/app/tile-glow.svelte.js", () => ({ glowTile: vi.fn() }));
vi.mock("$lib/app/agent-usage.svelte.js", () => ({ loadUsage: vi.fn(), loadUsageSummary: vi.fn(), scheduleLimitsRefresh: vi.fn(), usageSummary: () => null }));
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn(async () => false) }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: h.settings }));
vi.mock("$lib/project-start", () => ({ conversationTarget: () => ({ kind: "new" }) }));
vi.mock("$lib/app/recent-worktrees.svelte.js", () => ({ noteFolderOpened: vi.fn() }));
vi.mock("$lib/app/workspace-status.svelte.js", () => ({ focusAuxStream: vi.fn(() => false) }));
vi.mock("$lib/chat-tile/chat-tile-api", () => ({ chatTileOpen: vi.fn(), chatTileLast: vi.fn(async () => ({})), CHAT_TILE_LAST_EVENT: "chat-tile-last" }));
vi.mock("$lib/chat-tile/chat-tile-text", () => ({ chatTileErrorText: (e: unknown) => String(e) }));
vi.mock("$lib/remote-conversations", () => ({ isRemoteConversation: () => false }));

import { chatTileLast, chatTileOpen } from "$lib/chat-tile/chat-tile-api";
import { agentSessionLaunchSpec } from "$lib/context";
import { focusTile, openInNewTab, openPaneBeside } from "$lib/app/tabs.svelte.js";
import { conversationForkable, conversationLaunchForm, linkedTile, openChatTileBranch, openConversation, openConversationInChat, seedChatTileLink } from "./agent-sessions.svelte.js";
import type { AgentConversation } from "$lib/agent-sessions";

const CONV = "1B4E28BA-2FA1-11D2-883F-0016D3CCA427";
const convo = (over: Partial<AgentConversation> = {}): AgentConversation => ({
  agent: "claude", id: CONV, cwd: "C:/src/proj", branch: null, title: "t", titleSource: "prompt",
  startedAt: null, updatedAt: 0, model: null, forkedFrom: null, cwdExists: true, ...over,
});

function deferredOpen() {
  let resolve: ((v: unknown) => void) | null = null;
  let reject: ((e: unknown) => void) | null = null;
  let settled: { ok: true; value: unknown } | { ok: false; err: unknown } | null = null;
  vi.mocked(chatTileOpen).mockImplementation(
    () =>
      new Promise((ok, no) => {
        if (settled) {
          if (settled.ok) ok(settled.value);
          else no(settled.err);
          return;
        }
        resolve = ok;
        reject = no;
      }) as never,
  );
  return {
    resolve: (cwd = "C:/src/proj") => {
      if (resolve) resolve({ cwd });
      else settled = { ok: true, value: { cwd } };
    },
    reject: (e: unknown) => {
      if (reject) reject(e);
      else settled = { ok: false, err: e };
    },
  };
}

beforeEach(() => {
  h.tabs.length = 0;
  h.remote = false;
  h.projects = [];
  h.settings.chatTile = true;
  h.settings.aiLaunchForm = "terminal";
  vi.mocked(chatTileOpen).mockReset();
  vi.mocked(agentSessionLaunchSpec).mockReset();
  vi.mocked(chatTileLast).mockClear();
  vi.mocked(openInNewTab).mockClear();
  vi.mocked(openPaneBeside).mockClear();
  vi.mocked(focusTile).mockClear();
});
afterAll(() => vi.unstubAllGlobals());

it.each([true, false])("원격 갈아 끼우기(%s) — 거울 응답을 기다리고 새 타일이나 연결을 직접 만들지 않는다", async (applied) => {
  h.remote = true;
  const open = deferredOpen();
  const swap = vi.fn(async () => applied);
  const at = { tabId: "t-remote", paneId: "p-remote" };
  h.tabs.push({ id: at.tabId, root: { type: "leaf", pane: { id: at.paneId, kind: "chat" } } });
  const result = openConversationInChat(convo(), at, "beside", swap);
  open.resolve();
  expect(await result).toBe(applied);
  expect(swap).toHaveBeenCalledWith(at.paneId, expect.objectContaining({ conv: CONV.toLowerCase() }));
  expect(linkedTile("claude", CONV)).toBeNull();
  expect(openPaneBeside).not.toHaveBeenCalled();
  expect(openInNewTab).not.toHaveBeenCalled();
  expect(focusTile).not.toHaveBeenCalled();
});

it("원격에서 새 대화 거울을 받으면 같은 타일의 옛 연결을 걷는다", () => {
  h.remote = true;
  const pane: PaneSpec = { id: "p-fresh", kind: "chat", chat: {
    chatId: "ct-00000000-0000-4000-8000-000000000001", cli: "claude", model: "", effort: "", cwd: "C:/src", conv: CONV,
  } };
  h.tabs.push({ id: "t-fresh", root: { type: "leaf", pane } });
  seedChatTileLink(pane);
  expect(linkedTile("claude", CONV)).toEqual({ tabId: "t-fresh", paneId: "p-fresh" });
  pane.chat = { ...pane.chat!, chatId: "ct-00000000-0000-4000-8000-000000000002", conv: undefined };
  seedChatTileLink(pane);
  expect(linkedTile("claude", CONV)).toBeNull();
});

it("프로젝트 폴더의 대화는 프로젝트 표식과 이름으로 · 밖의 폴더는 제목 없이 새 탭을 연다", async () => {
  h.projects = [{ id: "P", name: "Aynx", host: null, path: "C:/src/proj" }];
  vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
  await openConversationInChat(convo());
  expect(openInNewTab).toHaveBeenLastCalledWith(expect.anything(), "Aynx", undefined, "P");
  vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "D:/else" } as never);
  await openConversationInChat(convo({ id: "2B4E28BA-2FA1-11D2-883F-0016D3CCA427", cwd: "D:/else" }));
  expect(openInNewTab).toHaveBeenLastCalledWith(expect.anything(), undefined, undefined, undefined);
});

describe("[채팅으로 열기] 두 번 누름", () => {
  it("열기가 끝나기 전의 두 번째 누름은 chat_tile_open 을 다시 부르지 않는다 · 잎 하나", async () => {
    const open = deferredOpen();
    const s = convo();
    const a = openConversationInChat(s);
    const b = openConversationInChat({ ...s, id: s.id.toLowerCase() });
    expect(b).toBe(a);
    open.resolve();
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(vi.mocked(chatTileOpen)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openInNewTab)).toHaveBeenCalledTimes(1);
  });

  it("끝난 뒤의 누름은 연 잎으로 간다(open 없음)", async () => {
    const open = deferredOpen();
    const s = convo();
    const a = openConversationInChat(s);
    open.resolve();
    await a;
    vi.mocked(focusTile).mockClear();
    expect(await openConversationInChat(s)).toBe(true);
    expect(vi.mocked(chatTileOpen)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(focusTile)).toHaveBeenCalledWith("t1", h.tabs[0].root.pane.id);
  });

  it("거절 뒤에는 다시 누르면 다시 연다", async () => {
    const open = deferredOpen();
    const s = convo();
    const a = openConversationInChat(s);
    open.reject(new Error("[conversation-busy] busy"));
    expect(await a).toBe(false);
    const again = deferredOpen();
    const b = openConversationInChat(s);
    again.resolve();
    expect(await b).toBe(true);
    expect(vi.mocked(chatTileOpen)).toHaveBeenCalledTimes(2);
  });

  it("지난 대화 다시 열기 — 모델 · 강도는 그 대화가 쓰던 값 · 권한은 싣지 않는다(CLI 설정) · 마지막 고른 값을 읽지 않는다", async () => {
    vi.mocked(chatTileLast).mockResolvedValue({ claude: { model: "haiku", effort: "low", permMode: "auto" }, codex: { model: "", effort: "", permMode: "readOnly" } });
    vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
    expect(await openConversationInChat(convo({ model: "claude-opus-5-5", effort: "xhigh" }))).toBe(true);
    expect(h.tabs[0].root.pane.chat).toMatchObject({ model: "claude-opus-5-5", effort: "xhigh" });
    expect(h.tabs[0].root.pane.chat).not.toHaveProperty("permMode");
    expect(h.tabs[0].root.pane.chat).not.toHaveProperty("seen");
    expect(vi.mocked(chatTileOpen).mock.calls[0][0]).toMatchObject({ model: "claude-opus-5-5", effort: "xhigh", permMode: null });
    expect(vi.mocked(chatTileLast)).not.toHaveBeenCalled();

    // 모르는 모델 · 강도(옛 서버 · 틀린 꼴)는 CLI 기본 — 갈아 끼우기는 받은 명세를 넘긴다
    const swap = vi.fn(async () => true);
    expect(
      await openConversationInChat(
        convo({ agent: "codex", id: "3c4e28ba-2fa1-11d2-883f-0016d3cca427", model: null, effort: "high" }),
        { tabId: "t9", paneId: "p9" },
        "replace",
        swap,
      ),
    ).toBe(true);
    expect(vi.mocked(chatTileOpen).mock.calls[1][0]).toMatchObject({ model: "", effort: null, permMode: null });
    expect(swap).toHaveBeenCalledWith("p9", expect.objectContaining({ cli: "codex", model: "", effort: "" }));
    expect((swap.mock.calls[0] as unknown[])[1]).not.toHaveProperty("permMode");
  });

  it("다른 대화는 따로 연다", async () => {
    vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
    const a = openConversationInChat(convo());
    const b = openConversationInChat(convo({ id: "2c4e28ba-2fa1-11d2-883f-0016d3cca427" }));
    expect(b).not.toBe(a);
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(vi.mocked(chatTileOpen)).toHaveBeenCalledTimes(2);
  });
});

describe("지난 대화의 [분기] — 여는 길", () => {
  const AGY = "4d4e28ba-2fa1-11d2-883f-0016d3cca427";

  it("agy 는 CLI 포크 명령 없이 채팅 타일로 갈라 온다(대화 끝에서 · 기준점 없음)", async () => {
    vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
    expect(conversationForkable(convo({ agent: "agy", id: AGY }))).toBe(true);
    await openConversation(convo({ agent: "agy", id: AGY, model: "gemini-4-neon-high" }), "fork");
    expect(agentSessionLaunchSpec).not.toHaveBeenCalled();
    expect(vi.mocked(chatTileOpen).mock.calls[0][0]).toMatchObject({ cli: "agy", mode: { kind: "fork", from: AGY, cwd: null } });
    expect(vi.mocked(chatTileOpen).mock.calls[0][0].mode).not.toHaveProperty("at");
    // 목록의 분기도 원본 대화의 값 · 권한은 CLI 설정
    expect(vi.mocked(chatTileOpen).mock.calls[0][0]).toMatchObject({ model: "gemini-4-neon-high", effort: null, permMode: null });
    expect(h.tabs[0].root.pane.chat).toMatchObject({ cli: "agy", forkFrom: AGY });
    expect(h.tabs[0].root.pane.chat).not.toHaveProperty("forkAt");
  });

  it("답 줄의 [여기서 분기]는 누른 타일의 모델 · 강도 · 권한을 잇는다 — 마지막 고른 값(Auto)을 따르지 않는다", async () => {
    vi.mocked(chatTileLast).mockResolvedValue({ claude: { model: "haiku", effort: "low", permMode: "auto" } });
    vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
    const at = "5e4e28ba-2fa1-11d2-883f-0016d3cca427";
    const keep = { model: "opus", effort: "high", permMode: null };
    expect(await openChatTileBranch({ cli: "claude", conv: CONV, cwd: "C:/src/proj", at, paneId: "p1", tab: false, keep })).toBe(true);
    expect(vi.mocked(chatTileOpen).mock.calls[0][0]).toMatchObject({ cli: "claude", model: "opus", effort: "high", permMode: null, mode: { kind: "fork", from: CONV, at } });
    expect(vi.mocked(chatTileLast)).not.toHaveBeenCalled();
  });

  it("채팅 설정이 꺼지면 agy 의 [분기]는 없다 · 설정이 터미널이면 Claude · Codex 는 포크 명령", async () => {
    h.settings.chatTile = false;
    expect(conversationForkable(convo({ agent: "agy", id: AGY }))).toBe(false);
    expect(conversationForkable(convo())).toBe(true);
    h.settings.chatTile = true;
    vi.mocked(agentSessionLaunchSpec).mockResolvedValue({ command: "claude --resume x --fork-session", cwd: "C:/src/proj" } as never);
    await openConversation(convo(), "fork");
    expect(agentSessionLaunchSpec).toHaveBeenCalledWith("claude", CONV, "fork", undefined);
    expect(chatTileOpen).not.toHaveBeenCalled();
  });

  it("설정이 채팅이면 [분기] · 여기로 가져오기가 채팅 타일로 — 채팅 모양을 끄면 터미널", async () => {
    h.settings.aiLaunchForm = "chat";
    vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
    await openConversation(convo(), "fork");
    await openConversation(convo(), "fork", undefined, "beside", "C:/src/other");
    expect(vi.mocked(chatTileOpen).mock.calls.map((c) => c[0].mode)).toEqual([
      { kind: "fork", from: CONV, cwd: null },
      { kind: "fork", from: CONV, cwd: "C:/src/other" },
    ]);
    expect(agentSessionLaunchSpec).not.toHaveBeenCalled();
    h.settings.chatTile = false;
    vi.mocked(agentSessionLaunchSpec).mockResolvedValue({ command: "claude --resume x --fork-session", cwd: "C:/src/proj" } as never);
    await openConversation(convo(), "fork");
    expect(agentSessionLaunchSpec).toHaveBeenCalledTimes(1);
  });
});

describe("모양을 고르지 않은 열기 — 설정의 모양", () => {
  it("채팅으로 열 수 있을 때만 채팅 — 폴더가 없거나 채팅 모양이 꺼지면 터미널", () => {
    expect(conversationLaunchForm(convo(), Date.now())).toBe("terminal");
    h.settings.aiLaunchForm = "chat";
    expect(conversationLaunchForm(convo(), Date.now())).toBe("chat");
    expect(conversationLaunchForm(convo({ cwdExists: false }), Date.now())).toBe("terminal");
    h.settings.chatTile = false;
    expect(conversationLaunchForm(convo(), Date.now())).toBe("terminal");
  });
});
