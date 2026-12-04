import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaneSpec } from "$lib/session";

// `openConversationInChat` 의 두 번 누름 — 실제 저장 모듈에 탭 · 서버 API 만 모형으로 둔다.
const h = vi.hoisted(() => {
  const id = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(id, { raw: id }));
  return { remote: false, tabs: [] as { id: string; root: { type: "leaf"; pane: PaneSpec } }[] };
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
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => [] }));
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
vi.mock("$lib/toast.svelte.js", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("$lib/app/tile-glow.svelte.js", () => ({ glowTile: vi.fn() }));
vi.mock("$lib/app/agent-usage.svelte.js", () => ({ loadUsage: vi.fn(), loadUsageSummary: vi.fn(), scheduleLimitsRefresh: vi.fn(), usageSummary: () => null }));
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn(async () => false) }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: { chatTile: true } }));
vi.mock("$lib/project-start", () => ({ conversationTarget: () => ({ kind: "new" }), shouldShowStartScreen: () => false }));
vi.mock("$lib/app/recent-worktrees.svelte.js", () => ({ noteFolderOpened: vi.fn() }));
vi.mock("$lib/app/workspace-status.svelte.js", () => ({ focusAuxStream: vi.fn(() => false) }));
vi.mock("$lib/app/side-chats.svelte.js", () => ({ sideChatConvMarkOf: () => null }));
vi.mock("$lib/chat-tile/chat-tile-api", () => ({ chatTileOpen: vi.fn(), chatTileLast: vi.fn(async () => ({})), CHAT_TILE_LAST_EVENT: "chat-tile-last" }));
vi.mock("$lib/chat-tile/chat-tile-text", () => ({ chatTileErrorText: (e: unknown) => String(e) }));
vi.mock("$lib/remote-conversations", () => ({ isRemoteConversation: () => false }));

import { chatTileLast, chatTileOpen } from "$lib/chat-tile/chat-tile-api";
import { focusTile, openInNewTab, openPaneBeside } from "$lib/app/tabs.svelte.js";
import { linkedTile, openConversationInChat, seedChatTileLink } from "./agent-sessions.svelte.js";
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
  vi.mocked(chatTileOpen).mockReset();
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

  it("새 잎의 명세와 서버 open 모두 서버에서 새로 읽은 그 CLI 의 마지막 모델 · 강도 · 권한 모드를 싣는다 · 갈아 끼우기는 받은 명세를 넘긴다", async () => {
    // 서버의 마지막 고르기 — 열기마다 먼저 읽고 chatTileOpen 과 명세 양쪽에 싣는다
    vi.mocked(chatTileLast).mockResolvedValue({ claude: { model: "opus", effort: "high", permMode: "auto" }, codex: { model: "", effort: "", permMode: "readOnly" } });
    vi.mocked(chatTileOpen).mockResolvedValue({ cwd: "C:/src/proj" } as never);
    expect(await openConversationInChat(convo({ model: "claude-sonnet-4-5" }))).toBe(true);
    expect(h.tabs[0].root.pane.chat).toMatchObject({ model: "opus", effort: "high", permMode: "auto" });
    expect(h.tabs[0].root.pane.chat).not.toHaveProperty("seen");
    expect(vi.mocked(chatTileOpen).mock.calls[0][0]).toMatchObject({ model: "opus", effort: "high", permMode: "auto" });
    expect(vi.mocked(chatTileLast)).toHaveBeenCalled();

    // 모델이 Default("")인 CLI 는 목록의 마지막 모델을 표시용 seen 으로 남긴다
    const swap = vi.fn(async () => true);
    expect(
      await openConversationInChat(
        convo({ agent: "codex", id: "3c4e28ba-2fa1-11d2-883f-0016d3cca427", model: "gpt-5.4" }),
        { tabId: "t9", paneId: "p9" },
        "replace",
        swap,
      ),
    ).toBe(true);
    expect(vi.mocked(chatTileOpen).mock.calls[1][0]).toMatchObject({ model: "", effort: null, permMode: "readOnly" });
    expect(swap).toHaveBeenCalledWith("p9", expect.objectContaining({ cli: "codex", model: "", effort: "", permMode: "readOnly", seen: { model: "gpt-5.4" } }));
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
