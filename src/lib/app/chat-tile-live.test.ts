import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Channel, invoke } from "$lib/ipc";
import type { ChatTileEvent, ChatTileSnapshot } from "$lib/chat-tile/chat-tile-api";
import type { ChatTileSpec, PaneSpec } from "$lib/session/spec";
import type { LayoutRequest } from "$lib/mirror/request";
import type { RemoteLayoutResult } from "$lib/app/tabs.svelte.js";

// 실제 상태 모듈 · API 를 부른다 — 반응성 렌더링 대신 구독 수명 · 다시 세우기 · 명세 쓰기를 본다.
const state = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return { remote: false, handoff: new Set<string>(), panes: new Map<string, PaneSpec>(), last: {} as unknown };
});
vi.mock("$lib/ipc", async (orig) => {
  const real = await orig<typeof import("$lib/ipc")>();
  return { ...real, get isRemote() { return state.remote; } };
});
vi.mock("$lib/tear", () => ({ isHandoff: (id: string) => state.handoff.has(id) }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  findPaneAnywhere: (id: string) => state.panes.get(id) ?? null,
  requestRemoteLayout: vi.fn<(req: LayoutRequest) => Promise<RemoteLayoutResult>>(),
}));
vi.mock("$lib/app/agent-sessions.svelte.js", () => ({ noteChatTileConversation: vi.fn(), scheduleConversationRefresh: vi.fn(), unlinkAgentSession: vi.fn() }));
vi.mock("$lib/pane/focus", () => ({ focusPaneBody: vi.fn() }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ refreshWorktreeChangesAfterTurn: vi.fn() }));
vi.mock("$lib/app/chat-tile-notify", () => ({ noteChatTileEvent: vi.fn() }));
vi.mock("$lib/app/agent-banners.svelte.js", () => ({ dropAgentBanner: vi.fn() }));
// 다시 연결의 SSH 관문(볼트 · 물음 창)은 `chat-tile-open` 의 몫 — 여기서는 명령만 본다
vi.mock("$lib/app/chat-tile-open", async (orig) => {
  const real = await orig<typeof import("$lib/app/chat-tile-open")>();
  return { ...real, connectChatTileEntry: (chat: string) => invoke("chat_tile_connect", { chat }) };
});

import { noteChatTileConversation, scheduleConversationRefresh, unlinkAgentSession } from "$lib/app/agent-sessions.svelte.js";
import { requestRemoteLayout } from "$lib/app/tabs.svelte.js";
import { refreshWorktreeChangesAfterTurn } from "$lib/app/worktrees.svelte.js";
import { chatTileBusy } from "$lib/app/chat-tile-busy";
import { noteChatTileEvent } from "$lib/app/chat-tile-notify";
import { dropAgentBanner } from "$lib/app/agent-banners.svelte.js";
import { chatTileStatusOf } from "$lib/app/chat-tile-status.svelte.js";
import { codexControlsView } from "$lib/chat-tile/chat-tile-mode";
import { cliListsFor, refreshChatTileLast } from "$lib/app/chat-tile-seen";
import {
  askCliSettings,
  askMcpStatus,
  askRewind,
  chatTileModelNow,
  chatTileTierNow,
  chatTileTierOptions,
  goalChatTile,
  reviewChatTile,
  awaitingTurn,
  cancelRewind,
  changeRewindScope,
  confirmRewind,
  chatTileIdleAt,
  chatTileLiveOf,
  chatTileTurnEnd,
  chatTileWorking,
  compactChatTile,
  decideChatTile,
  newChatInPlace,
  observeChatTile,
  provideChatTileDraft,
  releaseChatTile,
  retuneChatTile,
  sendChatTile,
  setChatTileCollabMode,
  setChatTilePermMode,
  stopChatTileTask,
  swapChatTileConversation,
  switchChatTileCli,
  takeChatTileDraft,
  cancelChatTileHeld,
  reconnectChatTile,
  chatTileSendable,
  chatTileSteerOpen,
  lastSentClientId,
  takeChatTileReturns,
  type ChatTileTarget,
} from "./chat-tile-live.svelte.js";

const CONV = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
let n = 0;
function target(over: Partial<ChatTileTarget> = {}): ChatTileTarget {
  n += 1;
  return { paneId: `pane-${n}`, chat: `ct-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, cli: "claude", model: "", effort: "", cwd: "C:/src/proj", conv: null, permMode: null, ...over };
}

type Sub = { channel: Channel<unknown>; gen: number };
let subs: Sub[] = [];
let seq = 0;
let gone = false;
let snapExtra: Partial<ChatTileSnapshot> = {};
/** 다음 `chat_tile_cli_settings` · `chat_tile_set_model` 의 거절 글 — null = 성공 */
let refuse: { settings: string | null; model: string | null; stop?: string | null; send?: string | null; cancel?: string | null } = { settings: null, model: null };
/** 판 46 서버의 보내기 답 `delivery` — undefined = 옛 서버(칸 없음) */
let delivery: string | undefined;

function snap(chat: string): ChatTileSnapshot {
  return { chat, cli: "claude", model: "", effort: null, cwd: "C:/src/proj", epoch: 1, seq, status: "ready", conversationId: null, mcpServers: [], liveTurn: [], pending: [], ...snapExtra };
}

function server() {
  subs = []; seq = 0; gone = false; snapExtra = {}; refuse = { settings: null, model: null }; delivery = undefined;
  vi.mocked(invoke).mockImplementation(async (cmd, raw) => {
    const a = raw as { chat: string; channel: Channel<unknown>; subGen: number };
    switch (cmd) {
      case "chat_tile_subscribe": {
        if (gone) throw new Error("[session-gone] chat tile not found");
        const sub = { channel: a.channel, gen: subs.length + 1 };
        subs.push(sub);
        return { subGen: sub.gen, snapshot: snap(a.chat) };
      }
      case "chat_tile_open":
        gone = false;
        return snap(a.chat);
      case "chat_tile_connect":
        return snap(a.chat);
      case "chat_tile_last":
        return state.last;
      case "chat_tile_send":
        if (refuse.send) throw new Error(refuse.send);
        return delivery === undefined ? { epoch: 1 } : { epoch: 1, delivery };
      case "chat_tile_cancel_held":
        if (refuse.cancel) throw new Error(refuse.cancel);
        return true;
      case "chat_tile_rewind":
      case "chat_tile_review":
      case "chat_tile_goal_start":
      case "chat_tile_goal_stop":
        return { epoch: 1 };
      case "chat_tile_cli_settings":
        if (refuse.settings) throw new Error(refuse.settings);
        return true;
      case "chat_tile_set_model":
        if (refuse.model) throw new Error(refuse.model);
        return true;
      case "chat_tile_stop_task":
        if (refuse.stop) throw new Error(refuse.stop);
        return true;
      case "chat_tile_unsubscribe":
      case "chat_tile_close":
      case "chat_tile_set_effort":
      case "chat_tile_set_perm_mode":
      case "chat_tile_set_collab_mode":
      case "chat_tile_decide":
      case "chat_tile_compact":
      case "chat_tile_set_tier":
      case "chat_tile_mcp_status":
        return true;
      default:
        throw new Error(`unexpected invoke: ${cmd}`);
    }
  });
}

/** 서버의 마지막 고르기 표를 바꾸고 이 창의 사본을 맞춘다 */
async function setLast(table: unknown): Promise<void> {
  state.last = table;
  await refreshChatTileLast();
}

const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === cmd).map(([, a]) => a as Record<string, unknown>);

function emit(sub: Sub, chat: string, ev: ChatTileEvent["ev"], s = ++seq) {
  sub.channel.onmessage({ chat, epoch: 1, seq: s, ev, subs: [{ conn: 1, window: "main", subGen: sub.gen }] });
}

const releases: (() => void)[] = [];
function observe(tg: ChatTileTarget) {
  const r = observeChatTile(tg);
  releases.push(r);
  return r;
}

afterEach(() => {
  for (const r of releases.splice(0)) r();
  state.remote = false;
  state.handoff.clear();
  state.panes.clear();
  vi.mocked(invoke).mockReset();
  vi.mocked(requestRemoteLayout).mockReset();
  vi.mocked(noteChatTileConversation).mockClear();
  vi.mocked(unlinkAgentSession).mockClear();
  vi.mocked(scheduleConversationRefresh).mockClear();
  vi.mocked(refreshWorktreeChangesAfterTurn).mockClear();
  vi.mocked(noteChatTileEvent).mockClear();
  vi.mocked(dropAgentBanner).mockClear();
});
afterAll(() => vi.unstubAllGlobals());

describe("붙기 — 서버 표에 없으면 다시 세운다", () => {
  it("subscribe → [session-gone] → open(fresh{cwd}) → subscribe", async () => {
    server();
    gone = true;
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(vi.mocked(invoke).mock.calls.map(([c]) => c)).toEqual(["chat_tile_subscribe", "chat_tile_open", "chat_tile_subscribe"]);
    expect(calls("chat_tile_open")[0]).toEqual({ chat: tg.chat, cli: "claude", model: "", effort: null, mode: { kind: "fresh", cwd: "C:/src/proj" }, permMode: null, collabMode: null, tier: null });
    expect(calls("chat_tile_send")).toEqual([]);
  });

  it("서버 항목이 사라진 로컬 Codex 대화는 타일 폴더를 함께 보내 재개한다", async () => {
    server();
    gone = true;
    const tg = target({ cli: "codex", conv: CONV });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBeTypeOf("number"));
    expect(calls("chat_tile_open")[0].mode).toEqual({ kind: "resume", conv: CONV, cwd: tg.cwd });
  });

  it("conv 가 있으면 resume · 폴더가 비면 홈(null)", async () => {
    server();
    gone = true;
    const a = target({ conv: CONV });
    observe(a);
    await vi.waitFor(() => expect(chatTileLiveOf(a.chat)?.subGen).toBeTypeOf("number"));
    expect(calls("chat_tile_open")[0].mode).toEqual({ kind: "resume", conv: CONV });
    gone = true;
    const b = target({ cwd: "" });
    observe(b);
    await vi.waitFor(() => expect(chatTileLiveOf(b.chat)?.subGen).toBeTypeOf("number"));
    expect(calls("chat_tile_open")[1].mode).toEqual({ kind: "fresh", cwd: null });
  });

  it("open 이 실패하면 gone · 서버 글 그대로 error", async () => {
    server();
    gone = true;
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_open") throw new Error("[conversation-busy] conversation is open elsewhere");
      return base(cmd, a);
    });
    const tg = target({ conv: CONV });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.gone).toBe(true));
    expect(chatTileLiveOf(tg.chat)?.error).toBe("[conversation-busy] conversation is open elsewhere");
  });

  it("거절이 이어져도 open 을 되풀이하지 않는다 — 다시 여는 것은 사람의 보내기 · [다시 시도] 뿐", async () => {
    server();
    gone = true;
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_open") throw new Error("[conversation-in-side-chat] this conversation is held by a side chat");
      return base(cmd, a);
    });
    const tg = target({ conv: CONV });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.gone).toBe(true));
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    expect([calls("chat_tile_open").length, calls("chat_tile_subscribe").length]).toEqual([1, 1]);
    expect(sendChatTile(tg, "안녕")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    expect([calls("chat_tile_open").length, calls("chat_tile_send").length]).toEqual([2, 0]);
    expect(chatTileLiveOf(tg.chat)?.gone).toBe(true);
  });
});

describe("사건 — seq 빈틈 · 옛 통로", () => {
  it("빈틈이면 다시 구독하고 옛 subGen 을 푼다", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "textDelta", item: "a", text: "하나" });
    seq += 1; // 하나를 건너뛴다
    emit(subs[0], tg.chat, { t: "textDelta", item: "a", text: "셋" });
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(2));
    expect(calls("chat_tile_unsubscribe")).toEqual([{ chat: tg.chat, subGen: 1 }]);
    expect(chatTileLiveOf(tg.chat)?.seq).toBe(seq);
  });

  it("다시 구독한 뒤 옛 Channel 의 늦은 사건은 섞이지 않는다", async () => {
    server();
    const tg = target();
    const release = observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    release();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(2));
    emit(subs[0], tg.chat, { t: "textDelta", item: "x", text: "옛 통로" }, 1);
    expect(chatTileLiveOf(tg.chat)?.seq).toBe(0);
    emit(subs[1], tg.chat, { t: "textDelta", item: "x", text: "새 통로" }, 1);
    expect(chatTileLiveOf(tg.chat)?.state.entries).toEqual([expect.objectContaining({ kind: "text", text: "새 통로" })]);
  });

  it("권한 요청의 입력 · 바쁨 표 — 턴 중 · 카드 대기면 참", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileBusy(tg.paneId)).toBe(false);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(chatTileBusy(tg.paneId)).toBe(true);
    const input = { file_path: "C:/src/proj/a.ts", old_string: "a", new_string: "b" };
    emit(subs[0], tg.chat, { t: "permission", requestId: "r1", kind: "fileChange", title: "Edit", detail: "a.ts", toolName: "Edit", input });
    expect(chatTileLiveOf(tg.chat)?.permInputs).toEqual({ r1: input });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileBusy(tg.paneId)).toBe(true); // 카드가 아직 기다린다
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "r1", decision: "allow", by: "human" });
    expect(chatTileBusy(tg.paneId)).toBe(false);
  });
});

describe("완료 확인 공유의 재료 — 사건 · 스냅숏으로 안 턴 끝", () => {
  it("턴 끝 = 잎 · 세대 · 번호 · 다음 turnStarted · 떠나기가 걷는다 · 돌지 않는 스냅숏은 그 번호로 선다", async () => {
    server();
    seq = 7;
    const tg = target();
    const release = observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileTurnEnd(tg.chat)).toEqual({ paneId: tg.paneId, epoch: 1, seq: 7 });
    expect(noteChatTileEvent).not.toHaveBeenCalled();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileTurnEnd(tg.chat)).toEqual({ paneId: tg.paneId, epoch: 1, seq: 9 });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t2" });
    expect(chatTileTurnEnd(tg.chat)).toBeNull();
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t2", outcome: "interrupted", message: null });
    expect(chatTileTurnEnd(tg.chat)?.seq).toBe(11);
    release();
    expect(chatTileTurnEnd(tg.chat)).toBeNull();
  });

  it("돌고 있는 스냅숏 · 띄우기 전(세대 0)은 서지 않는다", async () => {
    server();
    snapExtra = { status: "running" };
    const a = target();
    observe(a);
    await vi.waitFor(() => expect(chatTileLiveOf(a.chat)?.subGen).toBe(1));
    expect(chatTileTurnEnd(a.chat)).toBeNull();
    snapExtra = { epoch: 0, status: "stopped" };
    const b = target();
    observe(b);
    await vi.waitFor(() => expect(chatTileLiveOf(b.chat)?.subGen).toBeTypeOf("number"));
    expect(chatTileTurnEnd(b.chat)).toBeNull();
  });
});

describe("대화 id — 턴이 선 뒤에만 · 메인 PC 창만", () => {
  it("ready 의 id 는 적지 않고 turnStarted 뒤에 적는다", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "ready", cli: "claude", version: "2.1", model: null, models: [], efforts: {}, conversationId: CONV });
    expect(noteChatTileConversation).not.toHaveBeenCalled();
    expect(chatTileLiveOf(tg.chat)?.historyConv).toBeNull();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(noteChatTileConversation).toHaveBeenCalledWith(tg.paneId, "claude", CONV);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileLiveOf(tg.chat)?.historyConv).toBe(CONV);
  });

  it("forkFrom 타일 — open(fork) · 턴 전/중에는 원본 historyConv · 첫 턴 시작에 noteConversation · 턴 끝/재연결에 새 대화로 옮긴다", async () => {
    const NEW = "2c5e28ba-2fa1-11d2-883f-0016d3cca427";
    server();
    gone = true;
    snapExtra = { status: "stopped", conversationId: null, forkFrom: CONV, cwd: "C:/wt-b" };
    const tg = target({ forkFrom: CONV, cwd: "C:/wt-b" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(calls("chat_tile_open")[0].mode).toEqual({ kind: "fork", from: CONV, cwd: "C:/wt-b" });
    expect(chatTileLiveOf(tg.chat)?.historyConv).toBe(CONV);
    expect(noteChatTileConversation).not.toHaveBeenCalled();

    emit(subs[0], tg.chat, { t: "ready", cli: "claude", version: "2.1", model: null, models: [], efforts: {}, conversationId: NEW });
    expect(chatTileLiveOf(tg.chat)?.historyConv).toBe(CONV);
    expect(noteChatTileConversation).not.toHaveBeenCalled();

    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(noteChatTileConversation).toHaveBeenCalledWith(tg.paneId, "claude", NEW);
    expect(chatTileLiveOf(tg.chat)?.historyConv).toBe(CONV);

    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileLiveOf(tg.chat)?.historyConv).toBe(NEW);

    // 다른 fork 타일이 첫 턴이 끝난 뒤 다시 붙으면 스냅숏(forkFrom: null, conversationId: NEW)만으로 승격한다
    vi.mocked(noteChatTileConversation).mockClear();
    snapExtra = { status: "stopped", conversationId: null, forkFrom: CONV, cwd: "C:/wt-b" };
    const tg2 = target({ forkFrom: CONV, cwd: "C:/wt-b" });
    observe(tg2);
    await vi.waitFor(() => expect(chatTileLiveOf(tg2.chat)?.subGen).toBe(2));
    expect(chatTileLiveOf(tg2.chat)?.historyConv).toBe(CONV);
    expect(noteChatTileConversation).not.toHaveBeenCalled();

    snapExtra = { status: "stopped", conversationId: NEW, forkFrom: null, liveTurn: [], cwd: "C:/wt-b" };
    seq += 1; // seq 빈틈으로 재구독(adopt) 유도
    emit(subs[1], tg2.chat, { t: "textDelta", item: "a", text: "missed" });
    await vi.waitFor(() => expect(chatTileLiveOf(tg2.chat)?.subGen).toBe(3));
    expect(chatTileLiveOf(tg2.chat)?.historyConv).toBe(NEW);
    expect(noteChatTileConversation).toHaveBeenCalledWith(tg2.paneId, "claude", NEW);
  });

  it("[여기서 분기] 타일 — 다시 세울 때 기준점(`at`)을 함께 싣는다", async () => {
    const AT = "aaaaaaa1-0000-4000-8000-000000000001";
    server();
    gone = true;
    snapExtra = { status: "stopped", conversationId: null, forkFrom: CONV, forkAt: AT, cwd: "C:/wt-b" };
    const tg = target({ forkFrom: CONV, forkAt: AT, cwd: "C:/wt-b" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(calls("chat_tile_open")[0].mode).toEqual({ kind: "fork", from: CONV, cwd: "C:/wt-b", at: AT });
  });

  it("원격 창은 연결 표 · 명세를 고치지 않는다", async () => {
    state.remote = true;
    server();
    const tg = target();
    const spec: ChatTileSpec = { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: tg.cwd };
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: spec });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "ready", cli: "claude", version: null, model: null, models: [], efforts: {}, conversationId: CONV });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(noteChatTileConversation).not.toHaveBeenCalled();
    expect(await retuneChatTile(tg, { model: "opus" })).toBe(true);
    expect(state.panes.get(tg.paneId)?.chat).toBe(spec);
    expect(spec.model).toBe("");
  });

  it("메인 PC 창의 모델 바꾸기는 명세를 새 객체로 갈음한다", async () => {
    server();
    const tg = target();
    const spec: ChatTileSpec = { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: tg.cwd };
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: spec });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await retuneChatTile(tg, { model: "opus", effort: "high" })).toBe(true);
    expect(calls("chat_tile_set_model")[0]).toEqual({ chat: tg.chat, epoch: 1, model: "opus" });
    expect(calls("chat_tile_set_effort")[0]).toEqual({ chat: tg.chat, epoch: 1, effort: "high" });
    const now = state.panes.get(tg.paneId)?.chat;
    expect(now).not.toBe(spec);
    expect(now).toEqual({ ...spec, model: "opus", effort: "high" });
  });

  it("모델 · 강도 고르기가 성공하면 사본을 다시 읽는다(적는 것은 서버) · 실패 · 속도 등급만은 읽지 않는다", async () => {
    server();
    const tg = target();
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: tg.cwd } });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await retuneChatTile(tg, { model: "opus" })).toBe(true);
    expect(calls("chat_tile_last")).toHaveLength(1);
    expect(await retuneChatTile(tg, { effort: "high" })).toBe(true);
    expect(calls("chat_tile_last")).toHaveLength(2);
    refuse.model = "[bad-model] no";
    expect(await retuneChatTile(tg, { model: "fable" })).toBe(false);
    refuse.model = null;
    expect(await retuneChatTile(tg, { tier: "" })).toBe(true);
    expect(calls("chat_tile_last")).toHaveLength(2);
  });
});

describe("보내기", () => {
  it("낙관 표시 뒤 지금 세대로 보낸다 · 빈 글은 보내지 않는다", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(sendChatTile(tg, "   ")).toBe(false);
    expect(sendChatTile(tg, "안녕")).toBe(true);
    expect(chatTileLiveOf(tg.chat)?.state.entries).toEqual([expect.objectContaining({ kind: "user", text: "안녕", accepted: false })]);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    const sent = calls("chat_tile_send")[0];
    expect(sent).toMatchObject({ chat: tg.chat, epoch: 1, text: "안녕" });
    expect(typeof sent.clientId).toBe("string");
  });

  it("보내기를 받은 순간부터 턴이 끝날 때까지 바쁨 — 띄우는 중 · 턴이 서기 전에도(닫기 물음 · 둘째 글 막기)", async () => {
    server();
    let release!: () => void;
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_send") await new Promise<void>((r) => (release = r)); // 서버가 CLI 를 띄우는 동안
      return base(cmd, a);
    });
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileBusy(tg.paneId)).toBe(false);
    expect(sendChatTile(tg, "첫 말")).toBe(true);
    expect(chatTileBusy(tg.paneId)).toBe(true);
    await vi.waitFor(() => expect(calls("chat_tile_send")).toHaveLength(1));
    release();
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    // 보내기는 끝났지만 턴은 아직 서지 않았다(Claude 는 몇 초)
    const l = chatTileLiveOf(tg.chat)!;
    expect(awaitingTurn(l.state)).toBe(true);
    expect(chatTileWorking(l)).toBe(true);
    expect(chatTileBusy(tg.paneId)).toBe(true);
    expect(sendChatTile(tg, "둘째 말")).toBe(false);
    emit(subs[0], tg.chat, { t: "userAccepted", clientId: null, text: "첫 말" });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(chatTileBusy(tg.paneId)).toBe(true);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileBusy(tg.paneId)).toBe(false);
    expect(awaitingTurn(chatTileLiveOf(tg.chat)!.state)).toBe(false);
  });

  it("보내기 실패 · 턴 전에 CLI 가 끝나면 바쁨이 풀린다", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_send") throw new Error("[start-timeout] slow");
      return base(cmd, a);
    });
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(sendChatTile(tg, "a")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    expect(chatTileBusy(tg.paneId)).toBe(false);

    vi.mocked(invoke).mockImplementation(base);
    expect(sendChatTile(tg, "b")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    expect(chatTileBusy(tg.paneId)).toBe(true);
    emit(subs[0], tg.chat, { t: "exited", code: 1, reason: "exit" });
    expect(chatTileBusy(tg.paneId)).toBe(false);
  });
});

it("짧은 턴도 마지막 입력·캐시 합계를 복구하고 누락된 다음 턴에는 이전 값을 지운다", async () => {
  server();
  const usage = { input: 5200, cached: 5100, output: 2 };
  snapExtra = { lastUsage: usage };
  const tg = target();
  observe(tg);
  await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.lastUsage).toEqual(usage));
  const next = { ...usage, input: 5300 };
  emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
  emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null, usage: next });
  expect(chatTileLiveOf(tg.chat)?.lastUsage).toEqual(next);
  emit(subs[0], tg.chat, { t: "turnStarted", turn: "t2" });
  emit(subs[0], tg.chat, { t: "turnEnded", turn: "t2", outcome: "ok", message: null });
  expect(chatTileLiveOf(tg.chat)?.lastUsage).toBeNull();
});

it("속도 스냅숏과 실시간 사건을 대화 꼬리와 별도로 반영한다", async () => {
  server();
  const speed = { tokS: 54, tokens: 27, genMs: 500, ttftMs: 800, samples: [54], live: true, paused: false, exact: false };
  snapExtra = { status: "running", speed };
  const tg = target();
  observe(tg);
  await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.speed).toEqual(speed));
  const entries = chatTileLiveOf(tg.chat)?.state.entries;
  emit(subs[0], tg.chat, { t: "turnSpeed", ...speed, paused: true });
  expect(chatTileLiveOf(tg.chat)?.speed?.paused).toBe(true);
  expect(chatTileLiveOf(tg.chat)?.state.entries).toBe(entries);
  emit(subs[0], tg.chat, { t: "exited", code: 0, reason: "exit" });
  expect(chatTileLiveOf(tg.chat)?.speed).toEqual({ ...speed, live: false });
  // 새 턴이 서도 첫 속도 사건까지 지난 값을 둔다 · 턴 끝 없이 서면 끝난 값으로
  emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
  expect(chatTileLiveOf(tg.chat)?.speed).toEqual({ ...speed, live: false });
  emit(subs[0], tg.chat, { t: "turnSpeed", ...speed, paused: true });
  emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
  expect(chatTileLiveOf(tg.chat)?.speed).toEqual({ ...speed, live: false });
  const next = { ...speed, tokS: 61, samples: [61] };
  emit(subs[0], tg.chat, { t: "turnSpeed", ...next });
  expect(chatTileLiveOf(tg.chat)?.speed).toEqual(next);
});

describe("모델 칩 · 끊긴 턴의 본 글", () => {
  it("칩은 고른 값(pick) — CLI 가 알린 실효 이름 · ready 의 모델로 바뀌지 않는다", async () => {
    server();
    snapExtra = { model: "haiku" };
    const tg = target({ model: "haiku" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileLiveOf(tg.chat)?.pick).toBe("haiku");
    emit(subs[0], tg.chat, { t: "ready", cli: "claude", version: "2.1.332", model: "claude-haiku-5-5", models: [], efforts: {}, conversationId: null });
    emit(subs[0], tg.chat, { t: "modelChanged", model: "claude-haiku-5-5" });
    expect(chatTileLiveOf(tg.chat)?.pick).toBe("haiku");
    expect(await retuneChatTile(tg, { model: "fable" })).toBe(true);
    expect(chatTileLiveOf(tg.chat)?.pick).toBe("fable");
  });

  it("끊긴 턴은 사람 말 · 흘러나온 글을 남긴다 — 끝난 턴 · 글 없는 끊김은 남기지 않는다", async () => {
    server();
    const tg = target({ cli: "codex" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    sendChatTile(tg, "1부터 2000까지");
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "textDelta", item: "m1", text: "1\n2\n" });
    emit(subs[0], tg.chat, { t: "textDelta", item: "m1", text: "3" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "interrupted", message: null });
    expect(chatTileLiveOf(tg.chat)?.partials).toMatchObject([{ userText: "1부터 2000까지", texts: ["1\n2\n3"] }]);
    sendChatTile(tg, "OK");
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t2" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t2", outcome: "interrupted", message: null });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t3" });
    emit(subs[0], tg.chat, { t: "text", item: "m3", text: "끝" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t3", outcome: "ok", message: null });
    expect(chatTileLiveOf(tg.chat)?.partials).toHaveLength(1);
  });
});

describe("띄우기 전 메뉴의 기억 — ready 가 알린 목록(계약 2026-12-02-cli-model-list-memory)", () => {
  const READY = { models: ["gpt-6.1-sol", "gpt-6-astra"], efforts: { "": ["low", "high"], "gpt-6.1-sol": ["low", "high"], "gpt-6-astra": ["minimal"] } };
  let store: Map<string, string>;
  function stubStorage() {
    store = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  }
  // `$state` 흉내는 남긴다 — localStorage 만 걷는다
  afterEach(() => vi.stubGlobal("localStorage", undefined));

  it("메인 PC 창 · 고르지 않은 새 대화 — 목록과 Default 강도까지", async () => {
    stubStorage();
    server();
    snapExtra = { cli: "codex" };
    const tg = target({ cli: "codex" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "ready", cli: "codex", version: null, model: "gpt-6.1-sol", ...READY, conversationId: null });
    expect(cliListsFor("codex")).toEqual(READY);
  });

  it("모델을 고른 타일의 ready 는 Default 강도(`\"\"`)를 믿지 않는다", async () => {
    stubStorage();
    server();
    snapExtra = { cli: "codex", model: "gpt-6-astra" };
    const tg = target({ cli: "codex", model: "gpt-6-astra" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "ready", cli: "codex", version: null, model: "gpt-6-astra", models: READY.models, efforts: { ...READY.efforts, "": ["minimal"] }, conversationId: null });
    expect(cliListsFor("codex")?.models).toEqual(READY.models);
    expect(Object.keys(cliListsFor("codex")?.efforts ?? {})).not.toContain("");
  });

  it("원격 창도 자기 브라우저 localStorage 에 목록을 기억한다", async () => {
    stubStorage();
    server();
    snapExtra = { cli: "codex" };
    state.remote = true;
    const tg = target({ cli: "codex" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "ready", cli: "codex", version: null, model: "gpt-6.1-sol", ...READY, conversationId: null });
    expect(cliListsFor("codex")).toEqual(READY);
  });
});

describe("첨부 보내기", () => {
  it("그림은 images · 나머지는 files · 말풍선에 파일 이름", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const shot = { path: "C:/data/attachments/aa/shot.png", name: "shot.png" };
    const code = { path: "C:/data/attachments/bb/main.ts", name: "main.ts" };
    expect(sendChatTile(tg, "이거 봐 줘", [shot, code])).toBe(true);
    expect(chatTileLiveOf(tg.chat)?.state.entries).toEqual([expect.objectContaining({ kind: "user", files: ["shot.png", "main.ts"] })]);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    expect(calls("chat_tile_send")[0]).toMatchObject({ text: "이거 봐 줘", images: [shot.path], files: [code.path] });
  });

  it("빈 글 + 첨부는 보낸다 · 빈 글 + 첨부 없음은 거짓", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(sendChatTile(tg, "  ", [])).toBe(false);
    expect(sendChatTile(tg, "", [{ path: "C:/data/attachments/cc/notes.md", name: "notes.md" }])).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    expect(calls("chat_tile_send")[0]).toMatchObject({ text: "", images: [], files: ["C:/data/attachments/cc/notes.md"] });
  });
});

describe("탭 점 · 알림 재료", () => {
  it("사건 적용은 noteChatTileEvent 를 부르고(대기 카드 앞뒤) · 스냅숏 반영은 부르지 않는다", async () => {
    server();
    snapExtra = { status: "running", pending: [{ t: "permission", requestId: "r0", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }] };
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(noteChatTileEvent).not.toHaveBeenCalled();
    expect(chatTileStatusOf(tg.paneId)).toBe("permission");
    emit(subs[0], tg.chat, { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "pwd", toolName: "Bash" });
    expect(noteChatTileEvent).toHaveBeenLastCalledWith(tg.paneId, "claude", expect.objectContaining({ t: "permission", requestId: "r1" }), { pendingBefore: 1, pendingAfter: 2, bgAgents: 0, bgDone: null });
  });

  it("Codex — 마지막 백그라운드 에이전트가 끝나 빠지면 bgDone(턴이 서지 않는다)", async () => {
    server();
    const tg = target({ cli: "codex" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const a = { id: "s1", item: "call_1", kind: "agent", background: true, status: "running", description: "ping", activity: null, tools: null, tokens: null, ms: null } as const;
    emit(subs[0], tg.chat, { t: "task", task: a });
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "s1", kind: "agent", description: "ping" }] });
    expect(vi.mocked(noteChatTileEvent).mock.lastCall?.[3]).toMatchObject({ bgAgents: 1, bgDone: null });
    emit(subs[0], tg.chat, { t: "task", task: { ...a, status: "completed", ms: 900 } });
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [] });
    expect(vi.mocked(noteChatTileEvent).mock.lastCall?.[3]).toMatchObject({ bgAgents: 0, bgDone: "stop" });
  });

  it("턴 끝 — 지난 대화 · 사용 한도 · 워크트리 변경 수를 터미널 AI 타일처럼 다시 읽는다(턴 중에는 아니다)", async () => {
    server();
    const tg = target();
    const pane = { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: "C:/src/proj" } } as PaneSpec;
    state.panes.set(tg.paneId, pane);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(scheduleConversationRefresh).not.toHaveBeenCalled();
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(scheduleConversationRefresh).toHaveBeenCalledTimes(1);
    expect(refreshWorktreeChangesAfterTurn).toHaveBeenCalledWith(pane);
  });

  it("실행 점 · 걷기에서 dropChatTileStatus · 배너 걷기", async () => {
    server();
    const tg = target();
    const release = observeChatTile(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileStatusOf(tg.paneId)).toBeNull();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(chatTileStatusOf(tg.paneId)).toBe("running");
    release();
    expect(chatTileStatusOf(tg.paneId)).toBeNull();
    expect(dropAgentBanner).toHaveBeenCalledWith(tg.paneId);
  });
});

describe("권한 모드 · 늘 허용 · 질문 답", () => {
  function mainSpec(tg: ChatTileTarget, over: Partial<ChatTileSpec> = {}): ChatTileSpec {
    const spec: ChatTileSpec = { chatId: tg.chat, cli: tg.cli, model: "", effort: "", cwd: tg.cwd, ...over };
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: spec });
    return spec;
  }
  const specOf = (tg: ChatTileTarget) => state.panes.get(tg.paneId)?.chat;

  it("스냅숏 cliMode · permMode — 메인 PC 명세를 새 객체로 · 같으면 그대로", async () => {
    server();
    snapExtra = { permMode: "acceptEdits", cliMode: { mode: "acceptEdits", choices: ["default", "acceptEdits", "plan"] } };
    const tg = target();
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.cliMode).toEqual({ mode: "acceptEdits", choices: ["default", "acceptEdits", "plan"] });
    expect(l.permMode).toBe("acceptEdits");
    expect(specOf(tg)).not.toBe(spec);
    expect(specOf(tg)).toEqual({ ...spec, permMode: "acceptEdits" });
    const now = specOf(tg);
    emit(subs[0], tg.chat, { t: "cliMode", mode: "acceptEdits", choices: ["default", "acceptEdits", "plan"], chosen: "acceptEdits" });
    expect(specOf(tg)).toBe(now);
  });

  it("옛 서버 스냅숏(칸 없음)은 명세의 모드를 지우지 않는다 · 스냅숏 null 이면 지운다", async () => {
    server();
    const tg = target({ permMode: "plan" });
    const spec = mainSpec(tg, { permMode: "plan" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(specOf(tg)).toBe(spec);
    expect(chatTileLiveOf(tg.chat)?.permMode).toBe("plan");
    expect(chatTileLiveOf(tg.chat)?.cliMode).toBeNull();

    snapExtra = { permMode: null, cliMode: null };
    const tg2 = target({ permMode: "plan" });
    mainSpec(tg2, { permMode: "plan" });
    observe(tg2);
    await vi.waitFor(() => expect(chatTileLiveOf(tg2.chat)?.subGen).toBeTypeOf("number"));
    expect(specOf(tg2)).not.toHaveProperty("permMode");
  });

  it("사건 cliMode — chosen 이 있으면 명세 갈음 · 없으면 permMode 그대로 · 칩 밖 값은 명세에 쓰지 않는다", async () => {
    server();
    const tg = target();
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "cliMode", mode: "default", choices: ["default", "acceptEdits", "plan"] });
    expect(chatTileLiveOf(tg.chat)?.cliMode).toEqual({ mode: "default", choices: ["default", "acceptEdits", "plan"] });
    expect(chatTileLiveOf(tg.chat)?.permMode).toBeNull();
    expect(specOf(tg)).toBe(spec);
    emit(subs[0], tg.chat, { t: "cliMode", mode: "plan", choices: ["default", "acceptEdits", "plan"], chosen: "plan" });
    expect(chatTileLiveOf(tg.chat)?.permMode).toBe("plan");
    expect(specOf(tg)).toEqual({ ...spec, permMode: "plan" });
    expect(specOf(tg)).not.toBe(spec);
    emit(subs[0], tg.chat, { t: "cliMode", mode: "bypassPermissions", choices: ["default"], chosen: "bypassPermissions" });
    expect(specOf(tg)).not.toHaveProperty("permMode");
  });

  it("원격 창은 명세를 쓰지 않는다 — 사본만", async () => {
    state.remote = true;
    server();
    const CODEX = ["auto", "autoReview", "fullAccess", "readOnly"];
    snapExtra = { cli: "codex", permMode: "auto", cliMode: { mode: "auto", choices: CODEX } };
    const tg = target({ cli: "codex" });
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "cliMode", mode: "autoReview", choices: CODEX, chosen: "autoReview" });
    expect(await setChatTilePermMode(tg, "readOnly")).toBe(true);
    expect(await setChatTileCollabMode(tg, "plan")).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "readOnly", collabMode: "plan" });
    expect(specOf(tg)).toBe(spec);
    expect(spec).not.toHaveProperty("permMode");
    expect(spec).not.toHaveProperty("collabMode");
  });

  it("setChatTilePermMode — 거짓 답(표에만 적음)도 성공 · 명세 · 바쁨 표 · 칩 밖 값은 보내지 않는다", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    let busyDuring: boolean | undefined;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_set_perm_mode") {
        busyDuring = chatTileLiveOf((a as { chat: string }).chat)?.modeBusy;
        return false;
      }
      return base(cmd, a);
    });
    const tg = target();
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await setChatTilePermMode(tg, "acceptEdits")).toBe(true);
    expect(busyDuring).toBe(true);
    expect(calls("chat_tile_set_perm_mode")).toEqual([{ chat: tg.chat, epoch: 1, mode: "acceptEdits" }]);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "acceptEdits", modeBusy: false });
    expect(specOf(tg)).toEqual({ ...spec, permMode: "acceptEdits" });
    for (const bad of ["bypassPermissions", "dontAsk", "readOnly", ""]) expect(await setChatTilePermMode(tg, bad)).toBe(false);
    expect(calls("chat_tile_set_perm_mode")).toHaveLength(1);
  });

  it("setChatTilePermMode — [stale-chat] 이면 다시 붙은 뒤 한 번 더 · 다른 실패는 error", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    let first = true;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_set_perm_mode") {
        if (first) {
          first = false;
          throw new Error("[stale-chat] old epoch");
        }
        if ((a as { mode: string }).mode === "plan") throw new Error("[bad-mode] this permission mode cannot be chosen here");
        return true;
      }
      return base(cmd, a);
    });
    const tg = target();
    mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await setChatTilePermMode(tg, "acceptEdits")).toBe(true);
    expect(calls("chat_tile_set_perm_mode")).toHaveLength(2);
    expect(calls("chat_tile_subscribe")).toHaveLength(2);
    expect(await setChatTilePermMode(tg, "plan")).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "acceptEdits", modeBusy: false, error: "[bad-mode] this permission mode cannot be chosen here" });
    expect(specOf(tg)?.permMode).toBe("acceptEdits");
  });

  it("setChatTilePermMode — 성공하면 사본을 다시 읽는다(원격 창도 — 적는 것은 서버) · 실패는 읽지 않는다", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    let fail = false;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_set_perm_mode" && fail) throw new Error("[bad-mode] this permission mode cannot be chosen here");
      return base(cmd, a);
    });
    const tg = target();
    mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await setChatTilePermMode(tg, "auto")).toBe(true);
    expect(calls("chat_tile_last")).toHaveLength(1);
    fail = true;
    expect(await setChatTilePermMode(tg, "acceptEdits")).toBe(false);
    expect(calls("chat_tile_last")).toHaveLength(1);
    fail = false;
    state.remote = true;
    try {
      expect(await setChatTilePermMode(tg, "acceptEdits")).toBe(true);
    } finally {
      state.remote = false;
    }
    expect(calls("chat_tile_last")).toHaveLength(2);
  });

  it("permSessions — 권한 사건 · 스냅숏 대기에서 쌓고 답하면 지운다", async () => {
    server();
    snapExtra = {
      pending: [{ t: "permission", requestId: "r0", kind: "tool", title: "Edit", detail: "a", toolName: "Edit", sessionAllow: { kind: "mode", detail: "acceptEdits" } }],
    };
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileLiveOf(tg.chat)?.permSessions).toEqual({ r0: { kind: "mode", detail: "acceptEdits" } });
    emit(subs[0], tg.chat, { t: "permission", requestId: "r1", kind: "tool", title: "Bash", detail: "x", toolName: "Bash", sessionAllow: { kind: "rules", detail: "npm test:*" } });
    emit(subs[0], tg.chat, { t: "permission", requestId: "r2", kind: "tool", title: "Read", detail: "y", toolName: "Read" });
    expect(Object.keys(chatTileLiveOf(tg.chat)!.permSessions).sort()).toEqual(["r0", "r1"]);
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "r1", decision: "allow", by: "human" });
    expect(chatTileLiveOf(tg.chat)?.permSessions).toEqual({ r0: { kind: "mode", detail: "acceptEdits" } });
  });

  it("답이 닿으면 계획(본 글 · 결과 · 이 창의 고칠 점)과 이 창의 늘 허용 흔적을 남긴다 — 답 글은 담지 않는다", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const plan = (id: string, text: string) =>
      emit(subs[0], tg.chat, { t: "permission", requestId: id, kind: "tool", title: "ExitPlanMode", detail: text, toolName: "ExitPlanMode", input: { plan: text, planFilePath: "C:/u/.claude/plans/p.md" } });
    plan("p1", "# 첫 계획");
    await decideChatTile(tg.chat, "p1", "deny", { message: "c 대신 d" });
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "p1", decision: "deny", by: "human" });
    plan("p2", "# 고친 계획");
    await decideChatTile(tg.chat, "p2", "allow");
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "p2", decision: "allow", by: "human" });
    plan("p3", "# 다른 창이 답함");
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "p3", decision: "deny", by: "human" });
    plan("p4", "# 거둬짐");
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "p4", decision: null, by: "cli" });
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.plans.map((p) => [p.plan, p.file, p.outcome, p.feedback])).toEqual([
      ["# 첫 계획", "C:/u/.claude/plans/p.md", "kept", "c 대신 d"],
      ["# 고친 계획", "C:/u/.claude/plans/p.md", "approved", null],
      ["# 다른 창이 답함", "C:/u/.claude/plans/p.md", "kept", null],
      ["# 거둬짐", "C:/u/.claude/plans/p.md", "cancelled", null],
    ]);
    expect(l.plans.every((p) => typeof p.at === "number")).toBe(true);
    // 늘 허용 — 이 창에서 누른 것만 · 보통 허용 · 다른 창의 답은 흔적 없음
    const ask = (id: string) =>
      emit(subs[0], tg.chat, { t: "permission", requestId: id, kind: "tool", title: "Bash", detail: "x", toolName: "Bash", sessionAllow: { kind: "rules", detail: "Bash(npm test:*)" } });
    ask("s1");
    await decideChatTile(tg.chat, "s1", "allowSession");
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "s1", decision: "allow", by: "human" });
    ask("s2");
    await decideChatTile(tg.chat, "s2", "allow");
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "s2", decision: "allow", by: "human" });
    ask("s3");
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "s3", decision: "allow", by: "human" });
    ask("q1");
    await decideChatTile(tg.chat, "q1", "answer", { answers: { "Which?": "Red" } });
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "q1", decision: "allow", by: "human" });
    const after = chatTileLiveOf(tg.chat)!;
    expect(after.traces.map((x) => [x.requestId, x.allow])).toEqual([["s1", { kind: "rules", detail: "Bash(npm test:*)" }]]);
    expect(after.decided).toEqual({});
    expect(JSON.stringify(after.traces) + JSON.stringify(after.plans)).not.toContain("Red");
  });

  it("decideChatTile — 결정 낱말 · 글 · 답만 싣는다 · 다시 보내지 않는다", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    await decideChatTile(tg.chat, "r1", "allow");
    await decideChatTile(tg.chat, "r2", "allowSession");
    await decideChatTile(tg.chat, "r3", "deny", { message: "x" });
    await decideChatTile(tg.chat, "r4", "answer", { answers: { "Which color?": "Red" } });
    expect(calls("chat_tile_decide")).toEqual([
      { chat: tg.chat, epoch: 1, requestId: "r1", decision: "allow", message: null, answers: null },
      { chat: tg.chat, epoch: 1, requestId: "r2", decision: "allowSession", message: null, answers: null },
      { chat: tg.chat, epoch: 1, requestId: "r3", decision: "deny", message: "x", answers: null },
      { chat: tg.chat, epoch: 1, requestId: "r4", decision: "answer", message: null, answers: { "Which color?": "Red" } },
    ]);
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_decide") throw new Error("[no-session-allow] x");
      return base(cmd, a);
    });
    await decideChatTile(tg.chat, "r5", "allowSession");
    expect(calls("chat_tile_decide")).toHaveLength(5);
    expect(chatTileLiveOf(tg.chat)?.error).toBe("[no-session-allow] x");
  });

  it("다시 세우기(open)에 명세의 permMode · collabMode 를 싣는다 — Claude 는 협업 칸을 싣지 않는다", async () => {
    server();
    gone = true;
    const tg = target({ cli: "codex", permMode: "fullAccess", collabMode: "plan" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(calls("chat_tile_open")[0]).toMatchObject({ cli: "codex", permMode: "fullAccess", collabMode: "plan" });
    gone = true;
    const c = target({ permMode: "plan", collabMode: "plan" });
    observe(c);
    await vi.waitFor(() => expect(chatTileLiveOf(c.chat)?.subGen).toBeTypeOf("number"));
    expect(calls("chat_tile_open")[1]).toMatchObject({ cli: "claude", permMode: "plan", collabMode: null });
    expect(chatTileLiveOf(c.chat)?.collabMode).toBeNull();
  });

  it("옛 Codex permMode plan — 다시 세우기는 readOnly + 협업 plan 으로(넓은 권한으로 돌지 않는다)", async () => {
    server();
    gone = true;
    const tg = target({ cli: "codex", permMode: "plan" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(calls("chat_tile_open")[0]).toMatchObject({ cli: "codex", permMode: "readOnly", collabMode: "plan" });
  });

  it("옛 서버 스냅숏 · 사건의 Codex chosen plan 도 readOnly + 협업 plan 으로 명세에 쓴다", async () => {
    server();
    snapExtra = { cli: "codex", permMode: "plan" };
    const tg = target({ cli: "codex" });
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "readOnly", collabMode: "plan" });
    expect(specOf(tg)).toEqual({ ...spec, permMode: "readOnly", collabMode: "plan" });
    emit(subs[0], tg.chat, { t: "cliMode", mode: "auto", choices: [], chosen: "auto" });
    emit(subs[0], tg.chat, { t: "cliMode", mode: "readOnly", choices: [], chosen: "plan" });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "readOnly", collabMode: "plan" });
    expect(specOf(tg)).toMatchObject({ permMode: "readOnly", collabMode: "plan" });
  });

  it("스냅숏 · 사건 cliCollab — 권한 모드와 따로 · chosen 이 있으면 명세 갈음 · 틀린 값은 쓰지 않는다", async () => {
    server();
    snapExtra = { cli: "codex", permMode: "auto", collabMode: "plan", cliCollab: { mode: "plan", choices: ["default", "plan"] } };
    const tg = target({ cli: "codex" });
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "auto", collabMode: "plan", cliCollab: { mode: "plan", choices: ["default", "plan"] } });
    expect(specOf(tg)).toEqual({ ...spec, permMode: "auto", collabMode: "plan" });
    // 칸이 없으면 서버 값이 바뀌지 않았다
    emit(subs[0], tg.chat, { t: "cliCollab", mode: "default", choices: ["default", "plan"] });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ collabMode: "plan", cliCollab: { mode: "default" } });
    emit(subs[0], tg.chat, { t: "cliCollab", mode: "default", choices: ["default", "plan"], chosen: "default" });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "auto", collabMode: "default" });
    expect(specOf(tg)).toMatchObject({ permMode: "auto", collabMode: "default" });
    emit(subs[0], tg.chat, { t: "cliCollab", mode: "weird", choices: [], chosen: "weird" });
    expect(chatTileLiveOf(tg.chat)?.collabMode).toBeNull();
    expect(specOf(tg)).not.toHaveProperty("collabMode");
    expect(specOf(tg)?.permMode).toBe("auto");
  });

  it("Claude 사본은 협업 칸을 받지 않는다 — 스냅숏 · 사건 · 고르기 모두", async () => {
    server();
    snapExtra = { collabMode: "plan", cliCollab: { mode: "plan", choices: ["default", "plan"] } };
    const tg = target();
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "cliCollab", mode: "plan", choices: ["default", "plan"], chosen: "plan" });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ collabMode: null, cliCollab: null });
    expect(await setChatTileCollabMode(tg, "plan")).toBe(false);
    expect(calls("chat_tile_set_collab_mode")).toEqual([]);
    expect(specOf(tg)).toBe(spec);
  });

  it("setChatTileCollabMode — 권한 모드를 건드리지 않는다 · 틀린 값은 보내지 않는다 · 바쁨 표", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    let busyDuring: boolean | undefined;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_set_collab_mode") {
        busyDuring = chatTileLiveOf((a as { chat: string }).chat)?.collabBusy;
        return false;
      }
      return base(cmd, a);
    });
    snapExtra = { cli: "codex", permMode: "fullAccess" };
    const tg = target({ cli: "codex", permMode: "fullAccess" });
    const spec = mainSpec(tg, { permMode: "fullAccess" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await setChatTileCollabMode(tg, "plan")).toBe(true);
    expect(busyDuring).toBe(true);
    expect(calls("chat_tile_set_collab_mode")).toEqual([{ chat: tg.chat, epoch: 1, mode: "plan" }]);
    expect(calls("chat_tile_set_perm_mode")).toEqual([]);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "fullAccess", collabMode: "plan", collabBusy: false, modeBusy: false });
    expect(specOf(tg)).toEqual({ ...spec, collabMode: "plan" });
    for (const bad of ["Plan", "readOnly", "fullAccess", ""]) expect(await setChatTileCollabMode(tg, bad)).toBe(false);
    expect(calls("chat_tile_set_collab_mode")).toHaveLength(1);
  });

  it("늦은 답은 새 고르기 · 먼저 닿은 서버 값을 덮지 않는다", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    const waits: Array<{ mode: string; done: (v: boolean) => void }> = [];
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_set_collab_mode" || cmd === "chat_tile_set_perm_mode") {
        return new Promise<boolean>((done) => waits.push({ mode: (a as { mode: string }).mode, done }));
      }
      return base(cmd, a);
    });
    snapExtra = { cli: "codex" };
    const tg = target({ cli: "codex" });
    mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    // 앞 고르기(plan) · 뒤 고르기(default) — 앞의 답이 늦게 닿는다
    const first = setChatTileCollabMode(tg, "plan");
    const second = setChatTileCollabMode(tg, "default");
    await vi.waitFor(() => expect(waits).toHaveLength(2));
    waits[1].done(true);
    expect(await second).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ collabMode: "default", collabBusy: false });
    waits[0].done(true);
    expect(await first).toBe(true);
    expect(chatTileLiveOf(tg.chat)?.collabMode).toBe("default");
    expect(specOf(tg)?.collabMode).toBe("default");
    // 보낸 뒤 다른 창의 고르기(chosen)가 먼저 닿았다 — 이 창의 답으로 덮지 않는다
    const third = setChatTilePermMode(tg, "fullAccess");
    await vi.waitFor(() => expect(waits).toHaveLength(3));
    emit(subs[0], tg.chat, { t: "cliMode", mode: "readOnly", choices: [], chosen: "readOnly" });
    waits[2].done(true);
    expect(await third).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "readOnly", modeBusy: false });
    expect(specOf(tg)?.permMode).toBe("readOnly");
  });

  const viewOf = (chat: string) => {
    const l = chatTileLiveOf(chat)!;
    return codexControlsView(l.cliMode, l.permMode, l.cliCollab, l.collabMode);
  };

  it("옛 서버의 Codex cliMode 사건 — choices 의 plan 은 협업 칸으로 · 알린 값은 명세에 쓰지 않는다 · 고른 plan 만 읽기 전용", async () => {
    server();
    snapExtra = { cli: "codex" };
    const tg = target({ cli: "codex" });
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    // 사용자가 건 계획 — 샌드박스는 모른다
    emit(subs[0], tg.chat, { t: "cliMode", mode: "plan", choices: ["readOnly", "auto", "plan"] });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({
      cliMode: { mode: "custom", choices: ["readOnly", "auto"] },
      cliCollab: { mode: "plan", choices: [] },
      permMode: null,
      collabMode: null,
    });
    expect(specOf(tg)).toBe(spec);
    expect(viewOf(tg.chat)).toMatchObject({ plan: true, collab: { current: "plan", foreign: false, choices: [] } });
    // 옛 chosen plan = 읽기 전용 + 계획
    emit(subs[0], tg.chat, { t: "cliMode", mode: "plan", choices: ["readOnly", "auto", "plan"], chosen: "plan" });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ cliMode: { mode: "readOnly" }, permMode: "readOnly", collabMode: "plan" });
    expect(specOf(tg)).toEqual({ ...spec, permMode: "readOnly", collabMode: "plan" });
    // choices 에 plan 이 없어도 앞서 본 옛 꼴(빈 협업 choices)로 안다 — 다른 chosen 은 계획을 걷는다
    emit(subs[0], tg.chat, { t: "cliMode", mode: "auto", choices: ["readOnly", "auto"], chosen: "auto" });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ cliMode: { mode: "auto" }, cliCollab: { mode: "default", choices: [] }, permMode: "auto", collabMode: null });
    expect(specOf(tg)).toEqual({ ...spec, permMode: "auto" });
    expect(viewOf(tg.chat).plan).toBe(false);
  });

  it("옛 꼴 스냅숏 뒤 chosen 없는 plan 사건 — 앞서 옮긴 읽기 전용 + 계획이면 샌드박스를 안다 · 권한을 고르면 계획을 걷는다", async () => {
    server();
    snapExtra = {
      cli: "codex",
      permMode: "readOnly",
      collabMode: "plan",
      cliMode: { mode: "readOnly", choices: ["readOnly", "auto"] },
      cliCollab: { mode: "plan", choices: [] },
    };
    const tg = target({ cli: "codex" });
    const spec = mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(viewOf(tg.chat)).toMatchObject({ plan: true, collab: { foreign: false } });
    emit(subs[0], tg.chat, { t: "cliMode", mode: "plan", choices: ["readOnly", "auto", "plan"] });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ cliMode: { mode: "readOnly", choices: ["readOnly", "auto"] }, cliCollab: { mode: "plan", choices: [] } });
    expect(await setChatTilePermMode(tg, "auto")).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "auto", collabMode: null, cliCollab: { mode: "default", choices: [] } });
    expect(specOf(tg)).toEqual({ ...spec, permMode: "auto" });
  });

  it("고른 Plan 을 싣지 못하는 판 44 CLI — 칩은 Plan · Plan 줄은 고를 수 없고 Default 는 고를 수 있다", async () => {
    server();
    snapExtra = { cli: "codex", permMode: "fullAccess", collabMode: "plan", cliCollab: { mode: "plan", choices: ["default"] } };
    const tg = target({ cli: "codex" });
    mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(viewOf(tg.chat)).toMatchObject({ plan: true, full: true, collab: { current: "plan", foreign: false, choices: ["default"] } });
    expect(await setChatTileCollabMode(tg, "default")).toBe(true);
    expect(chatTileLiveOf(tg.chat)?.collabMode).toBe("default");
  });

  it("산 CLI 없는 성공(거짓 답) — 고른 축의 칩 값을 고친다(choices 그대로) · 참 답 · 실패 · 먼저 닿은 서버 값은 그대로", async () => {
    server();
    const base = vi.mocked(invoke).getMockImplementation()!;
    const CODEX = ["auto", "autoReview", "fullAccess", "readOnly"];
    let reply: boolean | Error = false;
    const waits: Array<(v: boolean) => void> = [];
    let hold = false;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_set_perm_mode" || cmd === "chat_tile_set_collab_mode") {
        if (hold) return new Promise<boolean>((done) => waits.push(done));
        if (reply instanceof Error) throw reply;
        return reply;
      }
      return base(cmd, a);
    });
    snapExtra = { cli: "codex", permMode: "auto", cliMode: { mode: "auto", choices: CODEX }, cliCollab: { mode: "default", choices: ["default", "plan"] } };
    const tg = target({ cli: "codex" });
    mainSpec(tg);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await setChatTilePermMode(tg, "readOnly")).toBe(true);
    expect(await setChatTileCollabMode(tg, "plan")).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ cliMode: { mode: "readOnly", choices: CODEX }, cliCollab: { mode: "plan", choices: ["default", "plan"] } });
    expect(viewOf(tg.chat)).toMatchObject({ plan: true, perm: { current: "readOnly" } });
    // 산 CLI 에 보냈다 — 칩은 CLI 가 알릴 때까지 그대로
    reply = true;
    expect(await setChatTilePermMode(tg, "fullAccess")).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "fullAccess", cliMode: { mode: "readOnly" } });
    // 실패 — 칩 · 고른 값 모두 그대로
    reply = new Error("[bad-mode] no");
    expect(await setChatTilePermMode(tg, "auto")).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "fullAccess", cliMode: { mode: "readOnly" } });
    // 보낸 뒤 서버 값(chosen)이 먼저 닿았다 — 늦은 거짓 답이 칩을 덮지 않는다
    hold = true;
    const late = setChatTilePermMode(tg, "autoReview");
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    emit(subs[0], tg.chat, { t: "cliMode", mode: "auto", choices: CODEX, chosen: "auto" });
    waits[0](false);
    expect(await late).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ permMode: "auto", cliMode: { mode: "auto" }, modeBusy: false });
  });
});

describe("놓기", () => {
  it("이관 중이면 구독만 푼다 — 서버 close · 연결 풀기 없음", async () => {
    server();
    const tg = target();
    const release = observeChatTile(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    state.handoff.add(tg.paneId);
    release();
    releaseChatTile(tg, true);
    expect(calls("chat_tile_unsubscribe")).toEqual([{ chat: tg.chat, subGen: 1 }]);
    expect(calls("chat_tile_close")).toEqual([]);
    expect(unlinkAgentSession).not.toHaveBeenCalled();
    expect(chatTileLiveOf(tg.chat)).toBeNull();
  });

  it("원격 창의 닫기도 구독만 푼다", async () => {
    state.remote = true;
    server();
    const tg = target();
    const release = observeChatTile(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    releaseChatTile(tg, true);
    release();
    expect(calls("chat_tile_close")).toEqual([]);
    expect(calls("chat_tile_unsubscribe")).toEqual([{ chat: tg.chat, subGen: 1 }]);
  });

  it("메인 PC 창에서 사람이 닫으면 서버 close + 연결 풀기 + 사본 지우기", async () => {
    server();
    const tg = target();
    const release = observeChatTile(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect(chatTileBusy(tg.paneId)).toBe(true);
    releaseChatTile(tg, true);
    release();
    expect(calls("chat_tile_close")).toEqual([{ chat: tg.chat }]);
    expect(unlinkAgentSession).toHaveBeenCalledWith(tg.paneId);
    expect(chatTileLiveOf(tg.chat)).toBeNull();
    expect(chatTileBusy(tg.paneId)).toBe(false);
  });
});

describe("`/` 메뉴 재료 · 맥락 사용량 · 압축", () => {
  const COMMANDS = { commands: [{ name: "compact", description: "Free up context", hint: "<instructions>", kind: "builtin" as const, aliases: [] }], terminal: ["doctor"] };

  it("스냅숏의 셋을 받는다 · 처음엔 셋 다 null", async () => {
    server();
    const empty = target({ cwd: "C:/src/snap-empty" });
    observe(empty);
    await vi.waitFor(() => expect(chatTileLiveOf(empty.chat)?.subGen).toBe(1));
    expect(chatTileLiveOf(empty.chat)).toMatchObject({ commands: null, context: null, lastCompaction: null, compactBusy: false });
    snapExtra = {
      commands: COMMANDS,
      context: { used: 36149, window: 1000000, source: "turn" },
      lastCompaction: { trigger: "manual", preTokens: 36241, postTokens: 8335 },
    };
    const tg = target({ cwd: "C:/src/snap-full" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBeTypeOf("number"));
    expect(chatTileLiveOf(tg.chat)).toMatchObject({
      commands: COMMANDS,
      context: { used: 36149, window: 1000000, source: "turn" },
      lastCompaction: { trigger: "manual", preTokens: 36241, postTokens: 8335 },
    });
  });

  it("사건 셋 · 꼬리에는 압축 알림만", async () => {
    server();
    const tg = target({ cwd: "C:/src/events" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "commands", ...COMMANDS });
    emit(subs[0], tg.chat, { t: "contextUsage", used: 4800, window: null, source: "tokenUsage" });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    emit(subs[0], tg.chat, { t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null });
    expect(chatTileLiveOf(tg.chat)?.lastCompaction).toBeNull();
    emit(subs[0], tg.chat, { t: "compaction", phase: "done", trigger: "manual", preTokens: 36241, postTokens: 8335 });
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.commands).toEqual(COMMANDS);
    expect(l.context).toEqual({ used: 4800, window: null, source: "tokenUsage" });
    expect(l.lastCompaction).toEqual({ trigger: "manual", preTokens: 36241, postTokens: 8335 });
    expect(l.state.entries).toEqual([expect.objectContaining({ kind: "notice", code: "compacted", detail: "36241>8335" })]);
    // 다음 턴이 꼬리를 걷어도 압축 끝 줄은 타일이 떠 있는 동안 남는다
    expect(l.compactions).toEqual([expect.objectContaining({ detail: "36241>8335" })]);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    const m = chatTileLiveOf(tg.chat)!;
    expect(m.state.entries.some((e) => e.kind === "notice" && e.code === "compacted")).toBe(false);
    expect(m.compactions.map((c) => [c.detail, c.after])).toEqual([["36241>8335", null]]);
    emit(subs[0], tg.chat, { t: "contextUsage", used: 9100, window: null, source: "tokenUsage" });
    emit(subs[0], tg.chat, { t: "contextUsage", used: 12000, window: null, source: "tokenUsage" });
    expect(chatTileLiveOf(tg.chat)!.compactions.map((c) => c.after)).toEqual([9100]);
  });

  it("캐시 — 같은 cli + cwd 의 새 항목이 목록을 받고 · 다른 cwd · 다른 cli 는 아니다", async () => {
    server();
    const a = target({ cwd: "C:\\src\\cache\\" });
    observe(a);
    await vi.waitFor(() => expect(chatTileLiveOf(a.chat)?.subGen).toBe(1));
    emit(subs[0], a.chat, { t: "commands", ...COMMANDS });
    const b = target({ cwd: "c:/src/cache" });
    observe(b);
    await vi.waitFor(() => expect(chatTileLiveOf(b.chat)?.subGen).toBe(2));
    expect(chatTileLiveOf(b.chat)?.commands).toEqual(COMMANDS);
    const other = target({ cwd: "C:/src/cache-other" });
    observe(other);
    await vi.waitFor(() => expect(chatTileLiveOf(other.chat)?.subGen).toBe(3));
    expect(chatTileLiveOf(other.chat)?.commands).toBeNull();
    snapExtra = { cli: "codex" };
    const codex = target({ cli: "codex", cwd: "C:/src/cache" });
    observe(codex);
    await vi.waitFor(() => expect(chatTileLiveOf(codex.chat)?.subGen).toBe(4));
    expect(chatTileLiveOf(codex.chat)?.commands).toBeNull();
  });

  it("compactChatTile — 바쁨 → turnStarted 에 풂 · chatTileWorking 이 본다 · 빈 지침은 null", async () => {
    server();
    const tg = target({ cwd: "C:/src/compact" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await compactChatTile(tg, "  ")).toBe(true);
    expect(calls("chat_tile_compact")).toEqual([{ chat: tg.chat, epoch: 1, instructions: null }]);
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.compactBusy).toBe(true);
    expect(chatTileWorking(l)).toBe(true);
    expect(chatTileBusy(tg.paneId)).toBe(true);
    // 바쁜 동안은 다시 보내지 않는다
    expect(await compactChatTile(tg, "x")).toBe(false);
    expect(sendChatTile(tg, "안녕")).toBe(false);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    expect(chatTileLiveOf(tg.chat)?.compactBusy).toBe(false);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    expect(chatTileWorking(chatTileLiveOf(tg.chat)!)).toBe(false);
    expect(await compactChatTile(tg, "인증 흐름만")).toBe(true);
    expect(calls("chat_tile_compact")[1]).toEqual({ chat: tg.chat, epoch: 1, instructions: "인증 흐름만" });
  });

  it("턴이 서지 않으면 잠시 뒤 바쁨을 푼다", async () => {
    server();
    const tg = target({ cwd: "C:/src/compact-wait" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    vi.useFakeTimers();
    try {
      expect(await compactChatTile(tg)).toBe(true);
      expect(chatTileLiveOf(tg.chat)?.compactBusy).toBe(true);
      vi.advanceTimersByTime(10_000);
      expect(chatTileLiveOf(tg.chat)?.compactBusy).toBe(false);
      expect(chatTileBusy(tg.paneId)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("실패 → error · 바쁨 풂 · [stale-chat] 뒤 한 번 더", async () => {
    server();
    const tg = target({ cwd: "C:/src/compact-fail" });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_compact") throw new Error("[not-started] the CLI is not running — send a message first");
      return base(cmd, a);
    });
    expect(await compactChatTile(tg)).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ compactBusy: false, error: "[not-started] the CLI is not running — send a message first" });
    let stale = true;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_compact" && stale) {
        stale = false;
        throw new Error("[stale-chat] old epoch");
      }
      return base(cmd, a);
    });
    expect(await compactChatTile(tg)).toBe(true);
    expect(calls("chat_tile_compact").length).toBe(3);
    expect(chatTileLiveOf(tg.chat)?.error).toBeNull();
  });

  it("sendChatTile 의 skills — Codex 는 싣고 · Claude 는 [] · 경로 없음", async () => {
    server();
    snapExtra = { cli: "codex" };
    const codex = target({ cli: "codex", cwd: "C:/src/skills" });
    observe(codex);
    await vi.waitFor(() => expect(chatTileLiveOf(codex.chat)?.subGen).toBe(1));
    expect(sendChatTile(codex, "$docx 표", [], ["docx"])).toBe(true);
    await vi.waitFor(() => expect(calls("chat_tile_send")).toHaveLength(1));
    expect(calls("chat_tile_send")[0]).toMatchObject({ text: "$docx 표", skills: ["docx"] });
    snapExtra = {};
    const claude = target({ cwd: "C:/src/skills-claude" });
    observe(claude);
    await vi.waitFor(() => expect(chatTileLiveOf(claude.chat)?.subGen).toBe(2));
    expect(sendChatTile(claude, "/docs 표", [], ["docs"])).toBe(true);
    await vi.waitFor(() => expect(calls("chat_tile_send")).toHaveLength(2));
    expect(calls("chat_tile_send")[1]).toMatchObject({ text: "/docs 표", skills: [] });
  });

  it("newChatInPlace — 같은 잎(pane id) · 명세의 chat 만 새 chatId · 같은 cli/model/effort/cwd · 그 타일의 권한 · 협업 모드(전체 접근 · 계획도) · conv 없음 · 입력 칸 포커스 · 일하는 중이면 false", async () => {
    server();
    const tg = target({ cli: "codex", model: "gpt-5", effort: "high", cwd: "C:/src/new", conv: CONV, permMode: "fullAccess", collabMode: "plan" });
    snapExtra = { cli: "codex" };
    const pane: PaneSpec = {
      id: tg.paneId,
      kind: "chat",
      chat: { chatId: tg.chat, cli: "codex", model: "gpt-5", effort: "high", cwd: "C:/src/new", conv: CONV, permMode: "fullAccess", collabMode: "plan" },
    };
    state.panes.set(tg.paneId, pane);
    const before = pane.chat;
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    expect(await newChatInPlace(tg)).toBe(false);
    expect(pane.chat).toBe(before);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    expect(pane.chat).toBe(before);
    expect(await newChatInPlace(tg)).toBe(true);
    expect(state.panes.get(tg.paneId)).toBe(pane);
    expect(pane.id).toBe(tg.paneId);
    expect(pane.chat).toEqual({
      chatId: expect.stringMatching(/^ct-/),
      cli: "codex",
      model: "gpt-5",
      effort: "high",
      cwd: "C:/src/new",
      permMode: "fullAccess",
      collabMode: "plan",
    });
    const fresh = pane.chat!.chatId;
    expect(fresh).not.toBe(tg.chat);
    // 새 몸은 빈 글로 입력 칸에 포커스만
    expect(takeChatTileDraft(fresh)).toBe("");
    // 명세가 이미 다른 채팅이면(두 번 누름) 다시 바꾸지 않는다
    expect(await newChatInPlace(tg)).toBe(false);
    expect(pane.chat?.chatId).toBe(fresh);
    // 서버 닫기 · 새 항목 붙기는 잎이 chatId 를 따라 한다 — 상태 층은 부르지 않는다
    expect(calls("chat_tile_close")).toHaveLength(0);
    expect(calls("chat_tile_open")).toHaveLength(0);
    // 잎이 없으면(다른 창 · 닫힘) 아무것도 안 한다
    expect(await newChatInPlace(target())).toBe(false);
  });

  it("newChatInPlace — 모드 · 모델이 없는 타일은 마지막 값으로 채우지 않는다", async () => {
    server();
    await setLast({ claude: { model: "opus", effort: "high", permMode: "auto" } });
    const tg = target();
    const pane: PaneSpec = { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: tg.cwd } };
    state.panes.set(tg.paneId, pane);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await newChatInPlace(tg)).toBe(true);
    expect(pane.chat?.chatId).not.toBe(tg.chat);
    expect(pane.chat).not.toHaveProperty("permMode");
    expect(pane.chat).toMatchObject({ model: "", effort: "" });
  });

  it("switchChatTileCli — 같은 잎 · 다른 CLI 의 새 chatId · 폴더 + 새 CLI 의 마지막 모델 · 강도 · 모드 · 쓰던 글 한 번 · 같은 CLI · 일하는 중이면 false", async () => {
    server();
    await setLast({ claude: { model: "opus", effort: "high", permMode: "auto" }, codex: { model: "gpt-x", effort: "low", permMode: "readOnly" } });
    const tg = target({ cli: "codex", model: "gpt-5", effort: "high", cwd: "C:/src/new", conv: CONV, permMode: "plan", tier: "fast" });
    snapExtra = { cli: "codex" };
    const pane: PaneSpec = { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "codex", model: "gpt-5", effort: "high", cwd: "C:/src/new", conv: CONV, permMode: "plan", tier: "fast" } };
    state.panes.set(tg.paneId, pane);
    const before = pane.chat;
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await switchChatTileCli(tg, "codex", "x")).toBe(false);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    expect(await switchChatTileCli(tg, "claude", "x")).toBe(false);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    expect(pane.chat).toBe(before);
    expect(await switchChatTileCli(tg, "claude", "쓰던 글")).toBe(true);
    expect(state.panes.get(tg.paneId)).toBe(pane);
    expect(pane.chat).toEqual({ chatId: expect.stringMatching(/^ct-/), cli: "claude", model: "opus", effort: "high", cwd: "C:/src/new", permMode: "auto" });
    const fresh = pane.chat!.chatId;
    expect(fresh).not.toBe(tg.chat);
    expect(takeChatTileDraft(tg.chat)).toBeNull();
    expect(takeChatTileDraft(fresh)).toBe("쓰던 글");
    expect(takeChatTileDraft(fresh)).toBeNull();
    // 바꾸지 못하면(명세가 이미 다른 채팅) 글을 남기지 않는다
    expect(await switchChatTileCli(tg, "claude", "남지 않음")).toBe(false);
    expect(pane.chat?.chatId).toBe(fresh);
    expect(await switchChatTileCli(target(), "codex")).toBe(false);
  });

  it("swapChatTileConversation — 쉬는 잎만 · 받은 명세 그대로(옛 permMode · tier 없음) · 쓰던 글은 몸이 내놓은 것 · 턴 · 카드 · 백그라운드 에이전트이면 false(셸만은 쉼)", async () => {
    server();
    const tg = target({ cli: "codex", cwd: "C:/src/new", conv: CONV, permMode: "plan", tier: "fast" });
    snapExtra = { cli: "codex" };
    const pane: PaneSpec = { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "codex", model: "gpt-5", effort: "high", cwd: "C:/src/new", conv: CONV, permMode: "plan", tier: "fast" } };
    state.panes.set(tg.paneId, pane);
    const before = pane.chat;
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const stop = provideChatTileDraft(tg.chat, () => "쓰던 글");
    const next = { chatId: "ct-00000000-0000-4000-8000-0000000000ff", cli: "claude" as const, model: "", effort: "", cwd: "C:/src/other", conv: "2b4e28ba-2fa1-41d2-883f-000000000001" };
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    expect([chatTileIdleAt(tg.paneId), await swapChatTileConversation(tg.paneId, next)]).toEqual([false, false]);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    emit(subs[0], tg.chat, { t: "permission", requestId: "r1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" });
    expect(chatTileIdleAt(tg.paneId)).toBe(false);
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "r1", decision: "deny", by: "human" });
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "a1", kind: "agent", description: "d", startedAt: 1 }] });
    expect(chatTileIdleAt(tg.paneId)).toBe(false);
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "s1", kind: "shell", description: "dev", startedAt: 2 }] });
    expect(chatTileIdleAt(tg.paneId)).toBe(true);
    expect(pane.chat).toBe(before);
    expect(await swapChatTileConversation(tg.paneId, next)).toBe(true);
    expect(state.panes.get(tg.paneId)).toBe(pane);
    expect(pane.chat).toEqual(next);
    expect(takeChatTileDraft(next.chatId)).toBe("쓰던 글");
    // 서버 open 은 부르는 쪽이 먼저 했다 · 옛 항목 닫기는 잎이 한다
    expect([calls("chat_tile_open").length, calls("chat_tile_close").length]).toEqual([0, 0]);
    expect(await swapChatTileConversation(target().paneId, next)).toBe(false);
    stop();
  });

  it.each(["switch", "new", "swap"] as const)("원격 %s — 거울 요청을 보내고 이 창의 새 몸이 초안을 받는다", async (action) => {
    server();
    await setLast({ codex: { model: "gpt-5", effort: "high", permMode: "readOnly" } });
    state.remote = true;
    const tg = target({ permMode: "acceptEdits" });
    const old: ChatTileSpec = { chatId: tg.chat, cli: tg.cli, model: tg.model, effort: tg.effort, cwd: tg.cwd, permMode: "acceptEdits" };
    const pane: PaneSpec = { id: tg.paneId, kind: "chat", chat: old };
    state.panes.set(tg.paneId, pane);
    const stop = provideChatTileDraft(tg.chat, () => "지난 대화 초안");
    const next = { ...old, chatId: target().chat, conv: CONV, permMode: "auto" };
    const draft = action === "switch" ? "CLI 초안" : action === "swap" ? "지난 대화 초안" : "";
    vi.mocked(requestRemoteLayout).mockImplementationOnce(async (req) => {
      expect(req).toMatchObject({ op: "replaceChat", tile: tg.paneId, expectedChatId: tg.chat });
      if (req.op !== "replaceChat") throw new Error("replaceChat expected");
      expect(pane.chat).toBe(old);
      expect(req.chat.chatId).not.toBe(old.chatId);
      if (action === "switch") expect(req.chat).toMatchObject({ cli: "codex", model: "gpt-5", effort: "high", cwd: tg.cwd, permMode: "readOnly" });
      else expect(req.chat).toMatchObject({ cli: "claude", permMode: "acceptEdits", ...(action === "swap" ? { conv: CONV } : {}) });
      if (action !== "swap") expect(req.chat.conv).toBeUndefined();
      // 거울 방송이 요청의 응답보다 먼저 새 몸을 세울 수도 있다.
      expect(takeChatTileDraft(req.chat.chatId)).toBe(draft);
      expect(takeChatTileDraft(req.chat.chatId)).toBeNull();
      return true;
    });
    try {
      const result = action === "switch" ? switchChatTileCli(tg, "codex", draft) : action === "new" ? newChatInPlace(tg) : swapChatTileConversation(tg.paneId, next);
      expect(await result).toBe(true);
      expect(pane.chat).toBe(old);
      expect(requestRemoteLayout).toHaveBeenCalledTimes(1);
      expect(calls("chat_tile_close")).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it.each([false, null])("원격 갈아 끼우기 실패(%s) — 초안 정리 · 거절이 확인된 항목만 닫기", async (outcome) => {
    server();
    state.remote = true;
    const tg = target();
    const old: ChatTileSpec = { chatId: tg.chat, cli: tg.cli, model: "", effort: "", cwd: tg.cwd };
    const pane: PaneSpec = { id: tg.paneId, kind: "chat", chat: old };
    state.panes.set(tg.paneId, pane);
    const next = { ...old, chatId: target().chat, conv: CONV };
    vi.mocked(requestRemoteLayout).mockResolvedValueOnce(outcome);
    expect(await swapChatTileConversation(tg.paneId, next)).toBe(false);
    expect(pane.chat).toBe(old);
    expect(takeChatTileDraft(next.chatId)).toBeNull();
    expect(calls("chat_tile_close")).toEqual(outcome === false ? [{ chat: next.chatId }] : []);
  });

  it("swapChatTileConversation — 같은 CLI 면 그 타일의 모드를 잇고 · 없으면 받은 명세의 모드(마지막 모드)도 지운다", async () => {
    server();
    const tg = target({ permMode: "acceptEdits" });
    const pane: PaneSpec = { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: tg.cwd, permMode: "acceptEdits" } };
    state.panes.set(tg.paneId, pane);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const next = { chatId: "ct-00000000-0000-4000-8000-0000000000fe", cli: "claude" as const, model: "", effort: "", cwd: "C:/src/other", conv: CONV, permMode: "auto" };
    expect(await swapChatTileConversation(tg.paneId, next)).toBe(true);
    expect(pane.chat).toEqual({ ...next, permMode: "acceptEdits" });

    const bare = target();
    const pane2: PaneSpec = { id: bare.paneId, kind: "chat", chat: { chatId: bare.chat, cli: "claude", model: "", effort: "", cwd: bare.cwd } };
    state.panes.set(bare.paneId, pane2);
    observe(bare);
    await vi.waitFor(() => expect(chatTileLiveOf(bare.chat)?.subGen).toBe(2));
    const next2 = { ...next, chatId: "ct-00000000-0000-4000-8000-0000000000fd" };
    expect(await swapChatTileConversation(bare.paneId, next2)).toBe(true);
    expect(pane2.chat).not.toHaveProperty("permMode");
    expect(pane2.chat?.chatId).toBe(next2.chatId);

    // 다른 CLI 의 대화 — 그 CLI 의 마지막 모드(받은 명세의 값)
    const cx = target({ cli: "codex", permMode: "fullAccess", collabMode: "plan" });
    snapExtra = { cli: "codex" };
    const own = { permMode: "fullAccess", collabMode: "plan" };
    const pane3: PaneSpec = { id: cx.paneId, kind: "chat", chat: { chatId: cx.chat, cli: "codex", model: "", effort: "", cwd: cx.cwd, ...own } };
    state.panes.set(cx.paneId, pane3);
    observe(cx);
    await vi.waitFor(() => expect(chatTileLiveOf(cx.chat)?.subGen).toBe(3));
    const next3 = { ...next, chatId: "ct-00000000-0000-4000-8000-0000000000fc" };
    expect(await swapChatTileConversation(cx.paneId, next3)).toBe(true);
    expect(pane3.chat).toEqual(next3);

    // 같은 Codex — 그 타일의 권한(전체 접근도) · 협업 모드를 잇는다(받은 명세의 마지막 모드는 버린다)
    const cy = target({ cli: "codex", ...own });
    const pane4: PaneSpec = { id: cy.paneId, kind: "chat", chat: { chatId: cy.chat, cli: "codex", model: "", effort: "", cwd: cy.cwd, ...own } };
    state.panes.set(cy.paneId, pane4);
    observe(cy);
    await vi.waitFor(() => expect(chatTileLiveOf(cy.chat)?.subGen).toBe(4));
    const next4 = { ...next, cli: "codex" as const, chatId: "ct-00000000-0000-4000-8000-0000000000fb", permMode: "readOnly" };
    expect(await swapChatTileConversation(cy.paneId, next4)).toBe(true);
    expect(pane4.chat).toEqual({ ...next4, ...own });
  });
});

describe("되감기 — 묻기 · 미리 보기 · 실행 · 흔적", () => {
  const A = "30b5bc5c-33b6-47d1-802c-c06d0d28a93a";
  const OTHER = "a3bb189e-8bf9-4888-9912-ace4e6543002";
  type RewindEv = Extract<ChatTileEvent["ev"], { t: "rewind" }>;
  const rw = (phase: RewindEv["phase"], scope: RewindEv["scope"], over: Partial<RewindEv> = {}): RewindEv => ({
    t: "rewind",
    phase,
    anchor: A,
    scope,
    can: phase !== "failed",
    files: [],
    moreFiles: 0,
    insertions: null,
    deletions: null,
    turns: null,
    skippedLinks: null,
    error: null,
    ...over,
  });
  const req = (over: Partial<Parameters<typeof askRewind>[1]> = {}) => ({ anchor: A, text: "고쳐 줘\n둘째 줄", localTurns: 2, localFiles: null, ...over });
  const rewinds = () => calls("chat_tile_rewind");

  async function opened(over: Partial<ChatTileTarget> = {}, extra: Partial<ChatTileSnapshot> = {}) {
    server();
    snapExtra = extra;
    const tg = target(over);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    return tg;
  }

  it("스냅숏 rewind · rewindGen — 처음 null · 0 · 작은 값으로 줄지 않는다", async () => {
    const empty = await opened({ cwd: "C:/src/rw-empty" });
    expect(chatTileLiveOf(empty.chat)).toMatchObject({ rewindCaps: null, rewindGen: 0, rewindAsk: null, rewinds: [], composerFill: null });
    const tg = await opened({ cwd: "C:/src/rw-snap" }, { rewind: { files: true, conversation: true }, rewindGen: 3 });
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ rewindCaps: { files: true, conversation: true }, rewindGen: 3 });
    snapExtra = { rewind: { files: false, conversation: true }, rewindGen: 1 };
    // 빈틈 → 다시 붙기 — 스냅숏의 작은 gen 은 받지 않는다
    emit(subs[0], tg.chat, { t: "text", item: null, text: "x" }, seq + 5);
    await vi.waitFor(() => expect(subs.length).toBe(2));
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.rewindCaps).toEqual({ files: false, conversation: true }));
    expect(chatTileLiveOf(tg.chat)?.rewindGen).toBe(3);
    emit(subs[1], tg.chat, { t: "rewindCaps", files: true, conversation: false });
    expect(chatTileLiveOf(tg.chat)?.rewindCaps).toEqual({ files: true, conversation: false });
  });

  it("Claude 기본 both → 미리 보기 op(dryRun) · 카드 loading · 몸에는 다섯 칸뿐", async () => {
    const tg = await opened({ cwd: "C:/src/rw-ask" });
    expect(askRewind(tg, req())).toBe(true);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(1));
    expect(rewinds()[0]).toEqual({ chat: tg.chat, epoch: 1, anchor: A, scope: "both", dryRun: true });
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ anchor: A, scope: "both", quote: "고쳐 줘", text: "고쳐 줘\n둘째 줄", phase: "loading", preview: null, error: null });
    // 카드가 이미 있으면 또 묻지 않는다
    expect(askRewind(tg, req())).toBe(false);
    expect(chatTileWorking(chatTileLiveOf(tg.chat)!)).toBe(false);
  });

  it("범위 — 파일 캡 없으면 Claude 는 conversation · Codex 는 늘 conversation · 범위 없음 → false · 고른 범위가 없으면 기본", async () => {
    const a = await opened({ cwd: "C:/src/rw-scope-a" }, { rewind: { files: false, conversation: true } });
    expect(askRewind(a, req())).toBe(true);
    expect(chatTileLiveOf(a.chat)?.rewindAsk?.scope).toBe("conversation");
    const b = await opened({ cli: "codex", cwd: "C:/src/rw-scope-b" }, { cli: "codex" });
    expect(askRewind(b, req({ scope: "both" }))).toBe(true);
    expect(chatTileLiveOf(b.chat)?.rewindAsk?.scope).toBe("conversation");
    const c = await opened({ cwd: "C:/src/rw-scope-c" }, { rewind: { files: false, conversation: false } });
    expect(askRewind(c, req())).toBe(false);
    const d = await opened({ cwd: "C:/src/rw-scope-d" });
    expect(askRewind(d, req({ scope: "files" }))).toBe(true);
    expect(chatTileLiveOf(d.chat)?.rewindAsk?.scope).toBe("files");
    await vi.waitFor(() => expect(rewinds().map((x) => x.scope)).toEqual(["conversation", "conversation", "files"]));
  });

  it("일하는 중이면 묻지 않는다", async () => {
    const tg = await opened({ cwd: "C:/src/rw-busy" });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    expect(askRewind(tg, req())).toBe(false);
    expect(rewinds()).toEqual([]);
  });

  it("다른 창의 미리 보기 → 카드 없음 · 같은 기준점 · 범위 preview{can:true} → ready → 실행(dryRun:false) · applying 은 일하는 중", async () => {
    const tg = await opened({ cwd: "C:/src/rw-flow" });
    emit(subs[0], tg.chat, rw("preview", "both", { files: ["src/a.ts"] }));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toBeNull();
    expect(confirmRewind(tg)).toBe(false);
    askRewind(tg, req());
    await vi.waitFor(() => expect(rewinds()).toHaveLength(1));
    // 다른 기준점 · 다른 범위의 미리 보기는 버린다
    emit(subs[0], tg.chat, rw("preview", "both", { anchor: OTHER }));
    emit(subs[0], tg.chat, rw("preview", "files"));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk?.phase).toBe("loading");
    expect(confirmRewind(tg)).toBe(false);
    emit(subs[0], tg.chat, rw("preview", "both", { files: ["src/a.ts", "README.md"], insertions: 12, deletions: 3 }));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "ready", preview: { files: ["src/a.ts", "README.md"] }, error: null });
    expect(confirmRewind(tg)).toBe(true);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    expect(rewinds()[1]).toEqual({ chat: tg.chat, epoch: 1, anchor: A, scope: "both", dryRun: false });
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.rewindAsk?.phase).toBe("applying");
    expect(chatTileWorking(l)).toBe(true);
    expect(chatTileBusy(tg.paneId)).toBe(true);
    expect(sendChatTile(tg, "안녕")).toBe(false);
    // 실행 중에는 닫지 않고 · 두 번 보내지 않는다
    cancelRewind(tg.chat);
    expect(confirmRewind(tg)).toBe(false);
    expect(chatTileLiveOf(tg.chat)?.rewindAsk?.phase).toBe("applying");
    expect(rewinds()).toHaveLength(2);
  });

  it("can:false 면 실행 없음 · 미리 보기가 끝나기 전에도 없음", async () => {
    const tg = await opened({ cwd: "C:/src/rw-cannot" });
    askRewind(tg, req({ scope: "files" }));
    expect(confirmRewind(tg)).toBe(false);
    emit(subs[0], tg.chat, rw("preview", "files", { can: false, error: "No file checkpoint found for this message." }));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "ready", preview: { can: false }, error: null });
    expect(confirmRewind(tg)).toBe(false);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(1));
    expect(rewinds().every((x) => x.dryRun === true)).toBe(true);
  });

  it("범위를 바꾸면 미리 보기를 다시 — 옛 범위의 미리 보기로는 실행하지 않는다", async () => {
    const tg = await opened({ cwd: "C:/src/rw-change" });
    askRewind(tg, req());
    // loading 중에는 바꾸지 않는다(서버가 [rewind-running] 으로 거절한다)
    expect(changeRewindScope(tg, "files")).toBe(false);
    emit(subs[0], tg.chat, rw("preview", "both", { files: ["a"] }));
    expect(changeRewindScope(tg, "both")).toBe(false);
    expect(changeRewindScope(tg, "conversation")).toBe(true);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    expect(rewinds()[1]).toMatchObject({ scope: "conversation", dryRun: true });
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ scope: "conversation", phase: "loading", preview: null });
    expect(confirmRewind(tg)).toBe(false);
    // 늦게 온 옛 범위 답은 버린다
    emit(subs[0], tg.chat, rw("preview", "both", { files: ["a"] }));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk?.phase).toBe("loading");
    emit(subs[0], tg.chat, rw("preview", "conversation"));
    expect(confirmRewind(tg)).toBe(true);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(3));
    expect(rewinds()[2]).toMatchObject({ scope: "conversation", dryRun: false });
  });

  it("done{files} → 흔적 · rewindGen 그대로 · 입력 칸 넣기 없음 · 카드 닫힘", async () => {
    const tg = await opened({ cwd: "C:/src/rw-files" }, { context: { used: 10, window: 100, source: "turn" } });
    askRewind(tg, req({ scope: "files" }));
    emit(subs[0], tg.chat, rw("preview", "files", { files: ["a", "b"], moreFiles: 1 }));
    confirmRewind(tg);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    emit(subs[0], tg.chat, rw("done", "files", { skippedLinks: 0 }));
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.rewindAsk).toBeNull();
    expect(l.rewinds).toEqual([expect.objectContaining({ scope: "files", quote: "고쳐 줘", files: 3, skippedLinks: 0 })]);
    expect(l.rewindGen).toBe(0);
    expect(l.context).toEqual({ used: 10, window: 100, source: "turn" });
    expect(l.composerFill).toBeNull();
    expect(chatTileWorking(l)).toBe(false);
  });

  it("done{conversation} → rewindGen+1 · 맥락 · 마지막 압축 비움 · 물은 창만 입력 칸 넣기(보내지 않음)", async () => {
    const tg = await opened(
      { cli: "codex", cwd: "C:/src/rw-convo" },
      { cli: "codex", rewindGen: 2, context: { used: 10, window: 100, source: "turn" }, lastCompaction: { trigger: "manual", preTokens: 9, postTokens: 1 } },
    );
    askRewind(tg, req());
    emit(subs[0], tg.chat, rw("preview", "conversation", { turns: 4 }));
    confirmRewind(tg);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    emit(subs[0], tg.chat, rw("done", "conversation", { turns: 4 }));
    const l = chatTileLiveOf(tg.chat)!;
    expect(l).toMatchObject({ rewindGen: 3, context: null, lastCompaction: null, rewindAsk: null, composerFill: { text: "고쳐 줘\n둘째 줄", gen: 3 } });
    expect(l.rewinds).toEqual([expect.objectContaining({ scope: "conversation", quote: "고쳐 줘", turns: 4 })]);
    expect(calls("chat_tile_send")).toEqual([]);
    // 다른 창의 대화 되감기 — 흔적 · 다시 읽기만, 입력 칸은 건드리지 않는다
    const other = await opened({ cli: "codex", cwd: "C:/src/rw-other" }, { cli: "codex" });
    emit(subs[0], other.chat, rw("done", "conversation"));
    const o = chatTileLiveOf(other.chat)!;
    expect(o).toMatchObject({ rewindGen: 1, composerFill: null });
    expect(o.rewinds).toEqual([expect.objectContaining({ scope: "conversation", quote: "", files: null })]);
  });

  it("both — 파일 뒤 대화까지 끝나면 흔적 하나(both) · gen+1", async () => {
    const tg = await opened({ cwd: "C:/src/rw-both" });
    askRewind(tg, req());
    emit(subs[0], tg.chat, rw("preview", "both", { files: ["a"] }));
    confirmRewind(tg);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    emit(subs[0], tg.chat, rw("done", "files", { skippedLinks: 1 }));
    let l = chatTileLiveOf(tg.chat)!;
    expect(l.rewindAsk).toMatchObject({ phase: "applying", filesDone: true });
    expect(l.rewinds).toEqual([]);
    emit(subs[0], tg.chat, rw("done", "conversation"));
    l = chatTileLiveOf(tg.chat)!;
    expect(l.rewindAsk).toBeNull();
    expect(l.rewinds).toEqual([expect.objectContaining({ scope: "both", files: 1, skippedLinks: 1 })]);
    expect(l.rewindGen).toBe(1);
    expect(l.composerFill).toEqual({ text: "고쳐 줘\n둘째 줄", gen: 1 });
  });

  it("both — 파일만 되고 대화가 실패하면 반쪽 실패로 말한다 · 파일 흔적 · gen 그대로 · 다시 실행 없음", async () => {
    const tg = await opened({ cwd: "C:/src/rw-partial" });
    askRewind(tg, req());
    emit(subs[0], tg.chat, rw("preview", "both", { files: ["a", "b"] }));
    confirmRewind(tg);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    emit(subs[0], tg.chat, rw("done", "files", { skippedLinks: 0 }));
    emit(subs[0], tg.chat, rw("failed", "conversation", { error: "stale_target" }));
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.rewindAsk).toMatchObject({ phase: "ready", preview: null, filesDone: true, error: "stale_target" });
    expect(l.rewinds).toEqual([expect.objectContaining({ scope: "files", files: 2 })]);
    expect(l.rewindGen).toBe(0);
    expect(confirmRewind(tg)).toBe(false);
    expect(rewinds()).toHaveLength(2);
  });

  it("failed → error(CLI 글 · 없으면 [rewind-failed]) · 다른 기준점의 failed 는 버림", async () => {
    const tg = await opened({ cli: "codex", cwd: "C:/src/rw-failed" }, { cli: "codex" });
    askRewind(tg, req());
    emit(subs[0], tg.chat, rw("preview", "conversation"));
    confirmRewind(tg);
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    emit(subs[0], tg.chat, rw("failed", "conversation", { anchor: OTHER, error: "x" }));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk?.phase).toBe("applying");
    emit(subs[0], tg.chat, rw("failed", "conversation", { error: "thread/revert only supports paginated threads" }));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "ready", preview: null, error: "thread/revert only supports paginated threads" });
    cancelRewind(tg.chat);
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toBeNull();
    askRewind(tg, req());
    emit(subs[0], tg.chat, rw("failed", "conversation"));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk?.error).toBe("[rewind-failed]");
  });

  it("30초 안에 사건이 없으면 [rewind-timeout] — 실행 쪽은 미리 보기를 버린다(다시 보내지 않는다)", async () => {
    const tg = await opened({ cwd: "C:/src/rw-timeout" });
    vi.useFakeTimers();
    try {
      askRewind(tg, req({ scope: "files" }));
      await vi.waitFor(() => expect(rewinds()).toHaveLength(1));
      for (let i = 0; i < 20; i++) await Promise.resolve();
      vi.advanceTimersByTime(30_000);
      expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "ready", error: "[rewind-timeout]" });
      expect(changeRewindScope(tg, "files")).toBe(true);
      emit(subs[0], tg.chat, rw("preview", "files", { files: ["a"] }));
      expect(confirmRewind(tg)).toBe(true);
      await vi.waitFor(() => expect(rewinds()).toHaveLength(3));
      for (let i = 0; i < 20; i++) await Promise.resolve();
      vi.advanceTimersByTime(30_000);
      expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "ready", error: "[rewind-timeout]", preview: null });
      expect(confirmRewind(tg)).toBe(false);
      expect(chatTileWorking(chatTileLiveOf(tg.chat)!)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turnStarted · 스냅숏 running → [turn-running] · 카드는 열린 채 실행 없음", async () => {
    const tg = await opened({ cwd: "C:/src/rw-turn" });
    askRewind(tg, req({ scope: "files" }));
    emit(subs[0], tg.chat, rw("preview", "files", { files: ["a"] }));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "ready", preview: null, error: "[turn-running]" });
    expect(confirmRewind(tg)).toBe(false);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    cancelRewind(tg.chat);
    askRewind(tg, req({ scope: "files" }));
    snapExtra = { status: "running" };
    emit(subs[0], tg.chat, { t: "text", item: null, text: "x" }, seq + 5);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.rewindAsk?.error).toBe("[turn-running]"));
  });

  it("미리 보기 뒤 프로세스 세대가 바뀌면 그 미리 보기로 실행하지 않는다", async () => {
    const tg = await opened({ cwd: "C:/src/rw-epoch" });
    askRewind(tg, req({ scope: "files" }));
    emit(subs[0], tg.chat, rw("preview", "files", { files: ["a"] }));
    subs[0].channel.onmessage({ chat: tg.chat, epoch: 2, seq: ++seq, ev: { t: "ready", model: null, conversationId: null } as unknown as ChatTileEvent["ev"] });
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ preview: null, error: "[preview-first]" });
    expect(confirmRewind(tg)).toBe(false);
  });

  it("미리 보기 [stale-chat] → 다시 붙은 뒤 한 번 더 · 실행은 다시 보내지 않는다", async () => {
    const tg = await opened({ cwd: "C:/src/rw-stale" });
    const base = vi.mocked(invoke).getMockImplementation()!;
    let stale = 1;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_rewind" && stale > 0) {
        stale -= 1;
        throw new Error("[stale-chat] old epoch");
      }
      return base(cmd, a);
    });
    askRewind(tg, req({ scope: "files" }));
    await vi.waitFor(() => expect(rewinds()).toHaveLength(2));
    expect(rewinds().map((x) => x.dryRun)).toEqual([true, true]);
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ phase: "loading", error: null });
    emit(subs[subs.length - 1], tg.chat, rw("preview", "files", { files: ["a"] }));
    stale = 1;
    expect(confirmRewind(tg)).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.rewindAsk?.phase).toBe("ready"));
    expect(rewinds().map((x) => x.dryRun)).toEqual([true, true, false]);
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ preview: null, error: "[stale-chat] old epoch" });
  });

  it("미리 보기 op 실패 → error · ready · 실행 없음", async () => {
    const tg = await opened({ cwd: "C:/src/rw-opfail" });
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_rewind") throw new Error("[nothing-to-rewind] no turn has finished in this conversation yet");
      return base(cmd, a);
    });
    askRewind(tg, req({ scope: "files" }));
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.rewindAsk?.phase).toBe("ready"));
    expect(chatTileLiveOf(tg.chat)?.rewindAsk).toMatchObject({ preview: null, error: "[nothing-to-rewind] no turn has finished in this conversation yet" });
    expect(confirmRewind(tg)).toBe(false);
  });

  it("압축을 안 뒤 물으면 compacted", async () => {
    const tg = await opened({ cwd: "C:/src/rw-compacted" }, { lastCompaction: { trigger: "manual", preTokens: 9, postTokens: 1 } });
    askRewind(tg, req());
    expect(chatTileLiveOf(tg.chat)?.rewindAsk?.compacted).toBe(true);
  });
});

describe("검토 · 목표 · 속도 · MCP 상태", () => {
  const TIERS = { byModel: { "gpt-6.2-sol": [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }], "gpt-mini": [] }, thread: "default" };
  const GOAL = { objective: "모든 시험이 지날 때까지", status: "active", tokensUsed: 81230, tokenBudget: 500000, secondsUsed: 312, auto: false };

  async function opened(over: Partial<ChatTileTarget> = {}, extra: Partial<ChatTileSnapshot> = {}) {
    server();
    snapExtra = extra;
    const tg = target(over);
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    return tg;
  }
  const codex = (over: Partial<ChatTileTarget> = {}, extra: Partial<ChatTileSnapshot> = {}) => opened({ cli: "codex", ...over }, { cli: "codex", ...extra });

  it("스냅숏 넷 — 처음엔 null · 칸째 다시 짓는다(허용 칸 밖은 버린다)", async () => {
    const empty = await codex();
    expect(chatTileLiveOf(empty.chat)).toMatchObject({ mcpStatus: null, goal: null, tiers: null, tier: null, reviewBusy: false, mcpAsk: null });
    const tg = await codex(
      {},
      {
        mcpStatus: {
          source: "init",
          stale: true,
          servers: [{ name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true, picked: false, url: "https://SECRET" } as never],
        },
        goal: { ...GOAL, threadId: "T" } as never,
        tier: "priority",
        tiers: TIERS,
      },
    );
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.mcpStatus).toEqual({ source: "init", stale: true, servers: [{ name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true }] });
    expect(l.goal).toEqual(GOAL);
    expect(l.tier).toBe("priority");
    expect(l.tiers).toEqual(TIERS);
    expect(chatTileTierOptions(l)).toEqual([]);
    l.pick = "gpt-6.2-sol";
    expect(chatTileTierOptions(l).map((x) => x.id)).toEqual(["priority"]);
  });

  it("다시 붙은 뒤 — CLI 기본 모델의 등급도 스냅숏 cliModel 로 그대로 · 턴이 지나도 · 사건 ready 도 열쇠", async () => {
    const tg = await codex({ cwd: "C:/src/tier-reload" }, { model: "", tier: "priority", tiers: TIERS, cliModel: "gpt-6.2-sol" });
    const l = chatTileLiveOf(tg.chat)!;
    expect([l.pick, chatTileModelNow(l), chatTileTierOptions(l).map((x) => x.id), chatTileTierNow(l)]).toEqual(["", "gpt-6.2-sol", ["priority"], TIERS.byModel["gpt-6.2-sol"][0]]);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileTierNow(chatTileLiveOf(tg.chat)!)?.id).toBe("priority");
    emit(subs[0], tg.chat, { t: "ready", cli: "codex", version: "0.172.0", model: "gpt-mini", models: [], efforts: {}, conversationId: null });
    expect(chatTileModelNow(chatTileLiveOf(tg.chat)!)).toBe("gpt-mini");
  });

  it("CLI 기본 — 스냅숏 · 사건으로 받고 고르거나 프로세스가 끝나면 잊는다 · 고른 모델이 있으면 받지 않는다", async () => {
    const tg = await codex({ cwd: "C:/src/cli-default" }, { model: "", cliDefault: { model: "gpt-6.2-astra", effort: "high" } });
    expect(chatTileLiveOf(tg.chat)!.cliDefault).toEqual({ model: "gpt-6.2-astra", effort: "high" });
    emit(subs[0], tg.chat, { t: "exited", code: 0, reason: "exit" });
    expect(chatTileLiveOf(tg.chat)!.cliDefault).toBeNull();
    emit(subs[0], tg.chat, { t: "cliDefault", model: "gpt-6.2-astra", effort: null });
    expect(chatTileLiveOf(tg.chat)!.cliDefault).toEqual({ model: "gpt-6.2-astra", effort: null });
    expect(await retuneChatTile(tg, { model: "gpt-6.1-terra" })).toBe(true);
    expect(chatTileLiveOf(tg.chat)!.cliDefault).toBeNull();
    emit(subs[0], tg.chat, { t: "cliDefault", model: "gpt-6.1-terra", effort: "high" });
    expect(chatTileLiveOf(tg.chat)!.cliDefault, "고른 뒤 CLI 가 알린 것은 기본이 아니다").toBeNull();
    // 옛 서버(칸 없음) · 고른 모델로 연 스냅숏 · 틀린 꼴
    const old = await codex({ cwd: "C:/src/cli-default-old" }, { model: "" });
    expect(chatTileLiveOf(old.chat)!.cliDefault).toBeNull();
    const picked = await codex({ cwd: "C:/src/cli-default-picked" }, { model: "gpt-6.1-terra", cliDefault: { model: "gpt-6.2-astra", effort: "high" } });
    expect(chatTileLiveOf(picked.chat)!.cliDefault).toBeNull();
    const bad = await codex({ cwd: "C:/src/cli-default-bad" }, { model: "", cliDefault: { model: "a b", effort: "high" } });
    expect(chatTileLiveOf(bad.chat)!.cliDefault).toBeNull();
  });

  it("모델 메뉴의 설정 읽기 — Claude · 산 프로세스 · 고른 모델 없음에서만 · 답(cliDefault) 전에는 다시 보내지 않는다 · 실패는 오류 글 없이", async () => {
    const tg = await opened({ cwd: "C:/src/settings" });
    expect(await askCliSettings(tg)).toBe(true);
    expect(await askCliSettings(tg)).toBe(false);
    expect(calls("chat_tile_cli_settings")).toEqual([{ chat: tg.chat, epoch: 1 }]);
    emit(subs[0], tg.chat, { t: "cliDefault", model: "claude-fable-5-2", effort: "high" });
    expect(chatTileLiveOf(tg.chat)!.cliDefault).toEqual({ model: "claude-fable-5-2", effort: "high" });
    expect(await askCliSettings(tg), "답 뒤에는 다시").toBe(true);
    expect(calls("chat_tile_cli_settings")).toHaveLength(2);
    emit(subs[0], tg.chat, { t: "exited", code: 0, reason: "exit" });
    expect(chatTileLiveOf(tg.chat)!.cliDefault).toBeNull();
    expect(await askCliSettings(tg), "프로세스가 없다").toBe(false);
    expect(calls("chat_tile_cli_settings")).toHaveLength(2);

    const failing = await opened({ cwd: "C:/src/settings-fail" });
    refuse.settings = "[not-ready] the CLI settings were not read";
    expect(await askCliSettings(failing)).toBe(false);
    expect(chatTileLiveOf(failing.chat)).toMatchObject({ error: null, cliDefault: null });
    refuse.settings = null;
    expect(await askCliSettings(failing), "실패한 읽기는 떠 있는 것으로 치지 않는다").toBe(true);

    for (const [over, extra] of [
      [{ cli: "codex", cwd: "C:/src/settings-codex" }, { cli: "codex" }],
      [{ model: "opus", cwd: "C:/src/settings-picked" }, { model: "opus" }],
      [{ cwd: "C:/src/settings-stopped" }, { status: "stopped" }],
    ] as [Partial<ChatTileTarget>, Partial<ChatTileSnapshot>][]) {
      const other = await opened(over, extra);
      expect(await askCliSettings(other), JSON.stringify(extra)).toBe(false);
      expect(calls("chat_tile_cli_settings").filter((c) => c.chat === other.chat)).toEqual([]);
    }
  });

  it("모델 Default 되돌리기 — 빈 값을 보낸다 · 서버가 받으면 칩은 Default · 답보다 먼저 온 확인도 받는다 · 거절이면 고른 모델 그대로", async () => {
    const tg = await opened({ cwd: "C:/src/model-default" });
    expect(await retuneChatTile(tg, { model: "opus" })).toBe(true);
    expect(await retuneChatTile(tg, { model: "" })).toBe(true);
    expect(calls("chat_tile_set_model").map((c) => c.model)).toEqual(["opus", ""]);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ pick: "", cliDefault: null, error: null });
    expect(await retuneChatTile(tg, { model: "opus" })).toBe(true);
    const back = retuneChatTile(tg, { model: "" });
    emit(subs[0], tg.chat, { t: "cliDefault", model: "claude-fable-5-2", effort: null, defaultKnown: true });
    expect(await back).toBe(true);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ pick: "", cliDefault: { model: "claude-fable-5-2", effort: null }, defaultKnown: true });
    expect(await retuneChatTile(tg, { model: "opus" })).toBe(true);
    refuse.model = "[default-unknown] the model this conversation started with is unknown";
    expect(await retuneChatTile(tg, { model: "" })).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ pick: "opus", error: "[default-unknown] the model this conversation started with is unknown" });
  });

  it("처음 모델을 아는지 — 스냅숏 · 사건 cliDefault 로 받고 프로세스가 끝나도 남는다 · 옛 서버(칸 없음)는 모름", async () => {
    const known = await codex({ cwd: "C:/src/default-known" }, { model: "gpt-6.1-terra", defaultKnown: true });
    expect(chatTileLiveOf(known.chat)!.defaultKnown).toBe(true);
    emit(subs[0], known.chat, { t: "exited", code: 0, reason: "exit" });
    expect(chatTileLiveOf(known.chat)!.defaultKnown).toBe(true);
    const old = await codex({ cwd: "C:/src/default-old" }, { model: "" });
    expect(chatTileLiveOf(old.chat)!.defaultKnown).toBe(false);
    emit(subs.at(-1)!, old.chat, { t: "cliDefault", model: "gpt-6.2-astra", effort: "high" });
    expect(chatTileLiveOf(old.chat)!.defaultKnown, "칸 없는 사건은 그대로").toBe(false);
    emit(subs.at(-1)!, old.chat, { t: "cliDefault", model: "gpt-6.2-astra", effort: "high", defaultKnown: true });
    expect(chatTileLiveOf(old.chat)!.defaultKnown).toBe(true);
  });

  it("고른 등급은 목록을 몰라도 숨기지 않는다 — 이름은 다른 모델이 알린 것 · 없으면 id · 고른 것이 없거나 Claude 면 null", async () => {
    const unknown = await codex({ cwd: "C:/src/tier-unknown" }, { model: "", tier: "priority" });
    const l = chatTileLiveOf(unknown.chat)!;
    expect([chatTileTierOptions(l), chatTileTierNow(l)]).toEqual([[], { id: "priority", name: "priority", description: "" }]);
    const named = await codex({ cwd: "C:/src/tier-named" }, { model: "", tier: "priority", tiers: TIERS });
    expect(chatTileTierNow(chatTileLiveOf(named.chat)!)).toEqual({ id: "priority", name: "Fast", description: "" });
    const none = await codex({ cwd: "C:/src/tier-none" }, { tiers: TIERS, cliModel: "gpt-6.2-sol" });
    expect(chatTileTierNow(chatTileLiveOf(none.chat)!)).toBeNull();
    const claude = await opened({ cwd: "C:/src/tier-claude" });
    expect(chatTileTierNow(chatTileLiveOf(claude.chat)!)).toBeNull();
  });

  it("알림 — mcp-status-failed 는 묻는 중을 곧바로 실패로 · review-failed 는 검토 바쁨을 곧바로 푼다", async () => {
    const tg = await codex({ cwd: "C:/src/notice-clear" });
    expect(await askMcpStatus(tg)).toBe(true);
    emit(subs[0], tg.chat, { t: "notice", code: "mcp-status-failed", detail: null });
    expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBe("failed");
    expect(await askMcpStatus(tg)).toBe(true);
    expect(await reviewChatTile(tg, { type: "uncommittedChanges" })).toBe(true);
    expect(chatTileLiveOf(tg.chat)?.reviewBusy).toBe(true);
    emit(subs[0], tg.chat, { t: "notice", code: "review-failed", detail: "no thread" });
    const l = chatTileLiveOf(tg.chat)!;
    expect([l.reviewBusy, chatTileWorking(l)]).toEqual([false, false]);
  });

  it("검토 끝 표지 — 이 창이 본 것만 흔적으로 남는다(마침 · 중지)", async () => {
    const tg = await codex({ cwd: "C:/src/review-trace" });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "B" });
    emit(subs[0], tg.chat, { t: "review", phase: "started", label: "current changes", text: null });
    expect(chatTileLiveOf(tg.chat)?.reviews).toEqual([]);
    emit(subs[0], tg.chat, { t: "review", phase: "stopped", label: "current changes", text: null });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "B", outcome: "interrupted", message: null });
    emit(subs[0], tg.chat, { t: "review", phase: "done", label: "main", text: null });
    expect(chatTileLiveOf(tg.chat)?.reviews.map((r) => [r.code, r.label])).toEqual([
      ["review-stopped", "current changes"],
      ["reviewed", "main"],
    ]);
  });

  it("끊긴 턴의 부분 답 — 이 턴의 보낸 말만 싣는다 · 사람 말 없이 선 턴은 null · 끊긴 때 · 선 때", async () => {
    const tg = await codex({ cwd: "C:/src/partials" });
    expect(sendChatTile(tg, "다음 일")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "text", item: "m1", text: "하던 글" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "interrupted", message: null });
    // 목표가 연 턴 — 사람 말이 없다(앞 턴의 말을 붙이지 않는다)
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t2" });
    emit(subs[0], tg.chat, { t: "text", item: "m2", text: "자동 턴 글" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t2", outcome: "interrupted", message: null });
    const ps = chatTileLiveOf(tg.chat)!.partials;
    expect(ps.map((p) => [p.userText, p.texts])).toEqual([
      ["다음 일", ["하던 글"]],
      [null, ["자동 턴 글"]],
    ]);
    for (const p of ps) {
      expect(typeof p.at).toBe("number");
      expect(typeof p.start).toBe("number");
      expect(p.start!).toBeLessThanOrEqual(p.at);
    }
  });

  it("agy 턴 끝 — 이 턴의 도구 호출 id 를 쌓는다 · Claude 는 쌓지 않는다", async () => {
    const tg = await opened({ cli: "agy", cwd: "C:/src/tool-ids" }, { cli: "agy" });
    for (const [text, call] of [["하위 에이전트로 ping", "call_1"], ["한 번 더", "call_2"]]) {
      expect(sendChatTile(tg, text)).toBe(true);
      await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
      emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
      emit(subs[0], tg.chat, { t: "toolStarted", item: call, name: "invoke_subagent", summary: "Ping", input: null });
      emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    }
    expect(chatTileLiveOf(tg.chat)!.toolIds).toEqual([
      { userText: "하위 에이전트로 ping", tools: [{ name: "invoke_subagent", item: "call_1" }] },
      { userText: "한 번 더", tools: [{ name: "invoke_subagent", item: "call_2" }] },
    ]);
    const claude = await opened({ cwd: "C:/src/tool-ids-claude" });
    expect(sendChatTile(claude, "일")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(claude.chat)?.sending).toBe(false));
    emit(subs[0], claude.chat, { t: "turnStarted", turn: null });
    emit(subs[0], claude.chat, { t: "toolStarted", item: "toolu_1", name: "Agent", summary: "x", input: null });
    emit(subs[0], claude.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    expect(chatTileLiveOf(claude.chat)!.toolIds).toEqual([]);
  });

  it("`/` 명령의 턴 — 보낸 때 · 출력이 남는다(도구가 낀 턴도) · 보통 말은 남기지 않는다", async () => {
    const tg = await opened({ cwd: "C:/src/locals" });
    const before = Date.now();
    expect(sendChatTile(tg, "/code-review low")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    emit(subs[0], tg.chat, { t: "toolStarted", item: "x", name: "Task", summary: "review", input: null });
    emit(subs[0], tg.chat, { t: "text", item: null, text: "(none)" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    expect(sendChatTile(tg, "안녕")).toBe(true);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    const ls = chatTileLiveOf(tg.chat)!.locals;
    expect(ls.map((x) => [x.userText, x.texts])).toEqual([["/code-review low", ["(none)"]]]);
    expect(ls[0].at).toBeGreaterThanOrEqual(before);
  });

  it("사건 넷 — mcpStatus 는 aynx · picked 를 물려받고 칸 밖은 버린다 · goal · serviceTiers 는 갈음 · review 는 꼬리 알림", async () => {
    const tg = await codex({}, { mcpStatus: { source: "init", stale: false, servers: [{ name: "aynx-sessions", state: "connecting", auth: null, tools: null, scope: "app", aynx: true }, { name: "github", state: "connecting", auth: null, tools: null, scope: "config", picked: true }] } });
    emit(subs[0], tg.chat, {
      t: "mcpStatus",
      source: "startup",
      servers: [
        { name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app" },
        { name: "github", state: "failed", auth: "oauth", tools: null, scope: "config", error: "SECRET-err", config: { headers: { Authorization: "SECRET-h" } } } as never,
      ],
    });
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.mcpStatus?.servers).toEqual([
      { name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true },
      { name: "github", state: "failed", auth: "oauth", tools: null, scope: "config", picked: true },
    ]);
    expect(JSON.stringify(l.mcpStatus)).not.toContain("SECRET");
    expect(l.mcpStatus?.stale).toBe(false);
    emit(subs[0], tg.chat, { t: "goal", goal: GOAL });
    expect(chatTileLiveOf(tg.chat)?.goal).toEqual(GOAL);
    emit(subs[0], tg.chat, { t: "goal", goal: null });
    expect(chatTileLiveOf(tg.chat)?.goal).toBeNull();
    emit(subs[0], tg.chat, { t: "serviceTiers", byModel: TIERS.byModel, thread: "default" });
    expect(chatTileLiveOf(tg.chat)?.tiers).toEqual(TIERS);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "B" });
    emit(subs[0], tg.chat, { t: "review", phase: "started", label: "current changes", text: null });
    expect(chatTileLiveOf(tg.chat)?.state.entries.at(-1)).toMatchObject({ kind: "notice", code: "reviewing", detail: "current changes" });
  });

  it("검토 — reviewBusy → turnStarted 에 풂 · 꼴 밖 열쇠는 싣지 않는다 · Claude · 틀린 대상 · 일하는 중은 보내지 않는다", async () => {
    const tg = await codex();
    const loose = { type: "baseBranch", branch: "main", extra: "x" } as never;
    expect(await reviewChatTile(tg, loose)).toBe(true);
    expect(calls("chat_tile_review")).toEqual([{ chat: tg.chat, epoch: 1, target: { type: "baseBranch", branch: "main" } }]);
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.reviewBusy).toBe(true);
    expect(chatTileWorking(l)).toBe(true);
    expect(await reviewChatTile(tg, { type: "uncommittedChanges" })).toBe(false);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "B" });
    expect(chatTileLiveOf(tg.chat)?.reviewBusy).toBe(false);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "A", outcome: "ok", message: null });
    expect(await reviewChatTile(tg, { type: "baseBranch", branch: "-x" })).toBe(false);
    expect(await reviewChatTile(tg, { type: "commit", sha: "zz" })).toBe(false);
    expect(calls("chat_tile_review")).toHaveLength(1);

    const claude = await opened({ cwd: "C:/src/review-claude" });
    expect(await reviewChatTile(claude, { type: "uncommittedChanges" })).toBe(false);
    expect(calls("chat_tile_review").filter((a) => a.chat === claude.chat)).toEqual([]);
  });

  it("검토 실패 → error · 바쁨 풂 · 다시 보내지 않는다 · 턴이 서지 않으면 15초 뒤 푼다", async () => {
    const tg = await codex();
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_review") throw new Error("[bad-review-target] the review target is not valid");
      return base(cmd, a);
    });
    expect(await reviewChatTile(tg, { type: "uncommittedChanges" })).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ reviewBusy: false, error: "[bad-review-target] the review target is not valid" });
    expect(calls("chat_tile_review")).toHaveLength(1);
    vi.mocked(invoke).mockImplementation(base);
    vi.useFakeTimers();
    try {
      expect(await reviewChatTile(tg, { type: "uncommittedChanges" })).toBe(true);
      expect(chatTileLiveOf(tg.chat)?.reviewBusy).toBe(true);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(chatTileLiveOf(tg.chat)?.reviewBusy).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("일하는 중 판정 — 목표가 active 인 것만으로는 아니다", async () => {
    const tg = await codex({}, { goal: GOAL });
    expect(chatTileWorking(chatTileLiveOf(tg.chat)!)).toBe(false);
  });

  it("목표 — set · resume 은 시작 명령 · pause · clear 는 멈춤 명령 · 한도는 다섯 값만 · 글 · Claude 는 보내지 않는다", async () => {
    const tg = await codex();
    expect(await goalChatTile(tg, "set", "모든 시험이 지날 때까지 ", 500_000)).toBe(true);
    for (const bad of [123, 499_999, 3_000_000, undefined]) expect(await goalChatTile(tg, "set", "x", bad)).toBe(false);
    expect(await goalChatTile(tg, "set", "   ", 500_000)).toBe(false);
    expect(await goalChatTile(tg, "set", "가".repeat(4001), 500_000)).toBe(false);
    expect(calls("chat_tile_goal_start")).toEqual([{ chat: tg.chat, epoch: 1, action: "set", objective: "모든 시험이 지날 때까지", tokenBudget: 500_000 }]);
    expect(await goalChatTile(tg, "pause")).toBe(true);
    expect(await goalChatTile(tg, "resume")).toBe(true);
    expect(await goalChatTile(tg, "clear")).toBe(true);
    expect(calls("chat_tile_goal_stop")).toEqual([
      { chat: tg.chat, epoch: 1, action: "pause" },
      { chat: tg.chat, epoch: 1, action: "clear" },
    ]);
    expect(calls("chat_tile_goal_start")[1]).toEqual({ chat: tg.chat, epoch: 1, action: "resume", objective: null, tokenBudget: null });
    expect(await goalChatTile(tg, "bogus" as never)).toBe(false);

    const claude = await opened({ cwd: "C:/src/goal-claude" });
    expect(await goalChatTile(claude, "set", "x", 500_000)).toBe(false);
    expect(await goalChatTile(claude, "pause")).toBe(false);
    const mine = (cmd: string) => calls(cmd).filter((a) => a.chat === claude.chat).length;
    expect([mine("chat_tile_goal_start"), mine("chat_tile_goal_stop")]).toEqual([0, 0]);
  });

  it("목표 — 턴 중에는 멈춤 · 지우기만 · 원격 재확인 거절은 error 로 두고 다시 보내지 않는다", async () => {
    const tg = await codex();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "B" });
    expect(await goalChatTile(tg, "set", "x", 100_000)).toBe(false);
    expect(await goalChatTile(tg, "resume")).toBe(false);
    expect(await goalChatTile(tg, "pause")).toBe(true);
    expect(await goalChatTile(tg, "clear")).toBe(true);
    expect([calls("chat_tile_goal_start").length, calls("chat_tile_goal_stop").length]).toEqual([0, 2]);
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "B", outcome: "ok", message: null });
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_goal_start") throw new Error("마스터 암호를 다시 확인해야 합니다 — 다시 시도하세요");
      return base(cmd, a);
    });
    expect(await goalChatTile(tg, "set", "x", 100_000)).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ error: "마스터 암호를 다시 확인해야 합니다 — 다시 시도하세요", goalBusy: false });
    expect(calls("chat_tile_goal_start")).toHaveLength(1);
  });

  it("Claude `/goal <조건>` 을 보내면 안내 한 줄 — `/goal` · `/goal clear` · Codex 는 없음 · 보내기는 막지 않는다", async () => {
    const tg = await opened({ cwd: "C:/src/goal-note" });
    const sendAndEnd = async (text: string) => {
      expect(sendChatTile(tg, text)).toBe(true);
      await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.sending).toBe(false));
      emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
      emit(subs[0], tg.chat, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    };
    await sendAndEnd("/goal 시험이 다 지날 때까지");
    expect(calls("chat_tile_send").map((a) => a.text)).toEqual(["/goal 시험이 다 지날 때까지"]);
    expect(chatTileLiveOf(tg.chat)?.goalNotes).toHaveLength(1);
    await sendAndEnd("/goal");
    await sendAndEnd("/goal clear");
    expect(chatTileLiveOf(tg.chat)?.goalNotes).toHaveLength(1);
    expect(calls("chat_tile_send")).toHaveLength(3);
  });

  it("MCP 읽기 — 한 번만 묻는다 · 답(list) 이 오면 풂 · 거짓 → lastTurn · 거절 → mcpError", async () => {
    const tg = await codex();
    const p = askMcpStatus(tg);
    expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBe("asking");
    expect(await askMcpStatus(tg)).toBe(false);
    expect(await p).toBe(true);
    expect(calls("chat_tile_mcp_status")).toEqual([{ chat: tg.chat, epoch: 1 }]);
    emit(subs[0], tg.chat, { t: "mcpStatus", source: "startup", servers: [] });
    expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBe("asking");
    emit(subs[0], tg.chat, { t: "mcpStatus", source: "list", servers: [{ name: "a", state: "connected", auth: "bearer", tools: 2, scope: "config" }] });
    expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBeNull();

    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => (cmd === "chat_tile_mcp_status" ? false : base(cmd, a)));
    expect(await askMcpStatus(tg)).toBe(false);
    expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBe("lastTurn");
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_mcp_status") throw new Error("[mcp-status-busy] the MCP status was asked a moment ago");
      return base(cmd, a);
    });
    expect(await askMcpStatus(tg)).toBe(false);
    expect(chatTileLiveOf(tg.chat)).toMatchObject({ mcpAsk: null, mcpError: "[mcp-status-busy] the MCP status was asked a moment ago", error: null });
    expect(calls("chat_tile_mcp_status")).toHaveLength(3);
  });

  it("MCP 읽기 — 5초 넘으면 slow · 15초 넘으면 timeout · 다시 묻지 않는다", async () => {
    const tg = await codex();
    vi.useFakeTimers();
    try {
      expect(await askMcpStatus(tg)).toBe(true);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBe("slow");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBe("timeout");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls("chat_tile_mcp_status")).toHaveLength(1);
      emit(subs[0], tg.chat, { t: "mcpStatus", source: "list", servers: [] });
      expect(chatTileLiveOf(tg.chat)?.mcpAsk).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("속도 — 그 모델 목록의 id 만 · 명세에 남김 · \"\" = CLI 기본(칸 지움) · Claude 값은 거절", async () => {
    const tg = await codex({ model: "gpt-6.2-sol" }, { model: "gpt-6.2-sol", tiers: TIERS });
    const spec: ChatTileSpec = { chatId: tg.chat, cli: "codex", model: "gpt-6.2-sol", effort: "", cwd: tg.cwd };
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: spec });
    expect(await retuneChatTile(tg, { tier: "flex" })).toBe(false);
    expect(calls("chat_tile_set_tier")).toEqual([]);
    expect(await retuneChatTile(tg, { tier: "priority" })).toBe(true);
    expect(calls("chat_tile_set_tier")).toEqual([{ chat: tg.chat, epoch: 1, tier: "priority" }]);
    expect(chatTileLiveOf(tg.chat)?.tier).toBe("priority");
    expect(state.panes.get(tg.paneId)?.chat).toEqual({ ...spec, tier: "priority" });
    expect(await retuneChatTile(tg, { tier: "" })).toBe(true);
    expect(calls("chat_tile_set_tier")[1]).toEqual({ chat: tg.chat, epoch: 1, tier: null });
    expect(state.panes.get(tg.paneId)?.chat).not.toHaveProperty("tier");

    const claude = await opened({ cwd: "C:/src/tier-claude" });
    expect(await retuneChatTile(claude, { tier: "priority" })).toBe(false);
    expect(calls("chat_tile_set_tier").filter((a) => a.chat === claude.chat)).toEqual([]);
  });

  it("속도 — 모델을 바꿔 그 모델에 없는 등급이면 CLI 기본으로 되돌린다", async () => {
    const tg = await codex({ model: "gpt-6.2-sol", tier: "priority" }, { model: "gpt-6.2-sol", tiers: TIERS, tier: "priority" });
    const spec: ChatTileSpec = { chatId: tg.chat, cli: "codex", model: "gpt-6.2-sol", effort: "", cwd: tg.cwd, tier: "priority" };
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: spec });
    expect(await retuneChatTile(tg, { model: "gpt-mini" })).toBe(true);
    expect(calls("chat_tile_set_tier")).toEqual([{ chat: tg.chat, epoch: 1, tier: null }]);
    expect(chatTileLiveOf(tg.chat)?.tier).toBeNull();
    expect(state.panes.get(tg.paneId)?.chat).toEqual({ chatId: tg.chat, cli: "codex", model: "gpt-mini", effort: "", cwd: tg.cwd });
  });

  it("속도 — 원격 창은 산 값만 바꾸고 명세를 쓰지 않는다", async () => {
    state.remote = true;
    const tg = await codex({ model: "gpt-6.2-sol" }, { model: "gpt-6.2-sol", tiers: TIERS });
    const spec: ChatTileSpec = { chatId: tg.chat, cli: "codex", model: "gpt-6.2-sol", effort: "", cwd: tg.cwd };
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: spec });
    expect(await retuneChatTile(tg, { tier: "priority" })).toBe(true);
    expect(calls("chat_tile_set_tier")).toEqual([{ chat: tg.chat, epoch: 1, tier: "priority" }]);
    expect(chatTileLiveOf(tg.chat)?.tier).toBe("priority");
    expect(state.panes.get(tg.paneId)?.chat).toBe(spec);
    expect(spec).not.toHaveProperty("tier");
  });

  it("다시 세울 때 명세의 tier 를 싣는다(Codex 만) · 새 채팅도 물려받는다", async () => {
    server();
    gone = true;
    const tg = target({ cli: "codex", tier: "priority" });
    observe(tg);
    await vi.waitFor(() => expect(calls("chat_tile_open")).toHaveLength(1));
    expect(calls("chat_tile_open")[0]).toMatchObject({ cli: "codex", tier: "priority" });
    gone = true;
    const claude = target({ tier: "priority" });
    observe(claude);
    await vi.waitFor(() => expect(calls("chat_tile_open")).toHaveLength(2));
    expect(calls("chat_tile_open")[1]).toMatchObject({ cli: "claude", tier: null });

    const cur = await codex({ tier: "priority", cwd: "C:/src/new-in-place" });
    state.panes.set(cur.paneId, { id: cur.paneId, kind: "chat", chat: { chatId: cur.chat, cli: "codex", model: "", effort: "", cwd: cur.cwd, tier: "priority" } });
    expect(await newChatInPlace(cur)).toBe(true);
    const fresh = state.panes.get(cur.paneId)!;
    expect(fresh.chat).toMatchObject({ cli: "codex", tier: "priority" });
    expect(fresh.chat?.chatId).not.toBe(cur.chat);
  });
});

describe("작업 — 하위 에이전트 · 백그라운드 목록 · 자동 턴 · [중지]", () => {
  const agent = { id: "a1", item: "toolu_1", kind: "agent" as const, background: true, status: "running" as const, description: "머리줄 칩", activity: null, tools: null, tokens: null, ms: null, startedAt: 1 };

  it("사건 접기 — 작업 줄 · 목록 통째로 · 자동 턴 흔적 · 프로세스 끝은 비움", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    emit(subs[0], tg.chat, { t: "task", task: agent });
    emit(subs[0], tg.chat, { t: "task", task: { ...agent, activity: "Running cargo test", tools: 3 } });
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "a1", kind: "agent", description: "머리줄 칩", startedAt: 1 }, { id: "s1", kind: "shell", description: "dev", startedAt: 2 }] });
    const l = chatTileLiveOf(tg.chat)!;
    expect(l.tasks.a1).toMatchObject({ activity: "Running cargo test", tools: 3 });
    expect(l.background.map((b) => b.id)).toEqual(["a1", "s1"]);
    // 턴이 없어도 에이전트가 살아 있으면 탭 점 · 닫기 물음은 "작업 중" — 보내기는 막지 않는다
    expect(chatTileBusy(tg.paneId)).toBe(true);
    expect(chatTileStatusOf(tg.paneId)).toBe("running");
    expect(chatTileWorking(l)).toBe(false);
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "s1", kind: "shell", description: "dev", startedAt: 2 }] });
    expect(chatTileBusy(tg.paneId)).toBe(false);
    expect(chatTileStatusOf(tg.paneId)).toBeNull();
    // 알림 턴 — 표시 줄 흔적 · 말풍선 없음
    emit(subs[0], tg.chat, { t: "turnStarted", turn: null });
    emit(subs[0], tg.chat, { t: "taskTurn", tasks: [{ kind: "agent", status: "completed", description: "머리줄 칩" }] });
    const after = chatTileLiveOf(tg.chat)!;
    expect(after.taskTurns).toEqual([expect.objectContaining({ task: { kind: "agent", status: "completed", description: "머리줄 칩" } })]);
    expect(after.state.entries.some((e) => e.kind === "user")).toBe(false);
    emit(subs[0], tg.chat, { t: "exited", code: 0, reason: "exit" });
    expect(chatTileLiveOf(tg.chat)!.background).toEqual([]);
    expect(chatTileLiveOf(tg.chat)!.tasks).toEqual({});
  });

  it("스냅숏의 작업 · 목록을 받는다(다시 붙는 창) · 옛 서버는 빈 것", async () => {
    server();
    snapExtra = { tasks: [agent], background: [{ id: "a1", kind: "agent", description: "머리줄 칩", startedAt: 1 }] };
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(chatTileLiveOf(tg.chat)!.background).toHaveLength(1);
    expect(chatTileLiveOf(tg.chat)!.tasks.a1.item).toBe("toolu_1");
    expect(chatTileStatusOf(tg.paneId)).toBe("running");
  });

  it("[중지] — 목록의 줄만 · 한 번 · 누른 줄은 빠질 때까지 잠금 · 거절은 풀고 글", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect(await stopChatTileTask(tg.chat, "a1")).toBe(false);
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "a1", kind: "agent", description: "d", startedAt: 1 }, { id: "s1", kind: "shell", description: "dev", startedAt: 2 }] });
    expect(await stopChatTileTask(tg.chat, "a1")).toBe(true);
    expect(calls("chat_tile_stop_task")).toEqual([{ chat: tg.chat, epoch: 1, taskId: "a1" }]);
    expect(Object.keys(chatTileLiveOf(tg.chat)!.stopping)).toEqual(["a1"]);
    expect(await stopChatTileTask(tg.chat, "a1")).toBe(false);
    expect(calls("chat_tile_stop_task")).toHaveLength(1);
    emit(subs[0], tg.chat, { t: "backgroundTasks", tasks: [{ id: "s1", kind: "shell", description: "dev", startedAt: 2 }] });
    expect(chatTileLiveOf(tg.chat)!.stopping).toEqual({});
    refuse.stop = "[no-such-task] that background task is not running";
    expect(await stopChatTileTask(tg.chat, "s1")).toBe(false);
    expect(chatTileLiveOf(tg.chat)!.stopping).toEqual({});
    expect(chatTileLiveOf(tg.chat)!.stopError).toContain("[no-such-task]");
  });
});

describe("턴 중 끼워 넣기 — 판 46 서버(스냅숏 steer)", () => {
  async function steering(over: Partial<ChatTileSnapshot> = {}) {
    server();
    snapExtra = { steer: true, queued: [], ...over };
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    return tg;
  }
  const L = (tg: ChatTileTarget) => chatTileLiveOf(tg.chat)!;
  const kinds = (tg: ChatTileTarget) => L(tg).state.entries.map((e) => (e.kind === "user" ? `user:${e.text}` : e.kind === "tool" ? `tool:${e.item}` : e.kind));

  it("옛 서버(steer 없음) — 턴 중 · 카드 대기 중 보내지 않는다 · 대기 글 없음", async () => {
    server();
    snapExtra = { queued: [{ clientId: "x", text: "옛", files: [], state: "held" }] };
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    expect([L(tg).steer, L(tg).queued]).toEqual([false, []]);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect([chatTileSteerOpen(L(tg)), chatTileSendable(L(tg), "이것도")]).toEqual([false, false]);
    expect(sendChatTile(tg, "이것도")).toBe(false);
    expect(calls("chat_tile_send")).toEqual([]);
  });

  it("턴 중 보내기 — 꼬리에 넣지 않고 대기(sending → passed) · 바쁨 표를 세우지 않는다 · 이어서 또 보낸다", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "toolStarted", item: "b1", name: "Bash", summary: "ping" });
    delivery = "passed";
    expect(sendChatTile(tg, "b.txt 말고 m1.txt")).toBe(true);
    const cid = lastSentClientId(tg.chat)!;
    expect(L(tg).queued).toEqual([{ clientId: cid, text: "b.txt 말고 m1.txt", files: [], state: "sending" }]);
    expect([L(tg).sending, kinds(tg)]).toEqual([false, ["tool:b1"]]);
    expect(sendChatTile(tg, "그리고 이것도")).toBe(true);
    await vi.waitFor(() => expect(L(tg).queued.map((q) => q.state)).toEqual(["passed", "passed"]));
    expect(calls("chat_tile_send").map((a) => a.text)).toEqual(["b.txt 말고 m1.txt", "그리고 이것도"]);
  });

  it("읽힘(userAccepted) — 대기에서 빠지고 읽힌 자리(도구 줄 사이)에 보통 말풍선 · 순서", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "toolStarted", item: "b1", name: "Bash", summary: "ping" });
    delivery = "passed";
    sendChatTile(tg, "하나");
    const c1 = lastSentClientId(tg.chat)!;
    sendChatTile(tg, "둘");
    const c2 = lastSentClientId(tg.chat)!;
    emit(subs[0], tg.chat, { t: "userQueued", clientId: c1, text: "하나", files: [], state: "passed" });
    emit(subs[0], tg.chat, { t: "toolFinished", item: "b1", ok: true, output: "ok" });
    emit(subs[0], tg.chat, { t: "userAccepted", clientId: c1, text: "하나", files: [] });
    emit(subs[0], tg.chat, { t: "toolStarted", item: "r1", name: "Read", summary: "a.txt" });
    expect(kinds(tg)).toEqual(["tool:b1", "user:하나", "tool:r1"]);
    expect(L(tg).state.entries[1]).toMatchObject({ kind: "user", accepted: true, clientId: c1 });
    expect(L(tg).queued.map((q) => q.clientId)).toEqual([c2]);
    emit(subs[0], tg.chat, { t: "userAccepted", clientId: c2, text: "둘", files: [] });
    expect(kinds(tg)).toEqual(["tool:b1", "user:하나", "tool:r1", "user:둘"]);
    expect(L(tg).queued).toEqual([]);
  });

  it("다른 창이 보낸 글 — 사건으로 대기 · 같은 clientId 는 상태만 바뀐다(passed → held → passed)", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "r1", text: "폰에서", files: ["a.png"], state: "passed" });
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "r1", text: "폰에서", files: ["a.png"], state: "held" });
    expect(L(tg).queued).toEqual([{ clientId: "r1", text: "폰에서", files: ["a.png"], state: "held", canceling: undefined, noCancel: false }]);
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "r1", text: "폰에서", files: ["a.png"], state: "passed" });
    expect(L(tg).queued.map((q) => [q.clientId, q.state])).toEqual([["r1", "passed"]]);
  });

  it("빠짐 — canceled 는 걷기만 · exited · failed 는 입력 칸으로(받은 순서) · 한 번만 받아 간다", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    for (const [id, st] of [["a", "held"], ["b", "passed"], ["c", "held"]] as const) emit(subs[0], tg.chat, { t: "userQueued", clientId: id, text: `글 ${id}`, files: [], state: st });
    emit(subs[0], tg.chat, { t: "userDropped", clientId: "a", reason: "canceled", text: "글 a", files: [] });
    expect([L(tg).queued.map((q) => q.clientId), L(tg).returns]).toEqual([["b", "c"], []]);
    emit(subs[0], tg.chat, { t: "exited", code: 0, reason: "exit" });
    emit(subs[0], tg.chat, { t: "userDropped", clientId: "b", reason: "exited", text: "글 b", files: [] });
    emit(subs[0], tg.chat, { t: "userDropped", clientId: "c", reason: "failed", text: "글 c", files: [] });
    expect(L(tg).queued).toEqual([]);
    expect(takeChatTileReturns(tg.chat)).toEqual(["글 b", "글 c"]);
    expect(takeChatTileReturns(tg.chat)).toEqual([]);
  });

  it("스냅숏 queued — 리로드 · 늦게 붙은 창도 같은 그림 · 답 못 받은 이 창의 글은 남긴다 · 읽힌 글은 남기지 않는다", async () => {
    const tg = await steering({ status: "running", queued: [{ clientId: "s1", text: "압축 뒤", files: [], state: "held" }] });
    expect(L(tg).queued).toEqual([{ clientId: "s1", text: "압축 뒤", files: [], state: "held" }]);
    let release!: () => void;
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, a) => {
      if (cmd === "chat_tile_send") await new Promise<void>((r) => (release = r));
      return base(cmd, a);
    });
    expect(sendChatTile(tg, "답 전")).toBe(true);
    const mine = lastSentClientId(tg.chat)!;
    // 빈틈 → 다시 붙기(스냅숏에는 아직 없다)
    seq += 1;
    emit(subs[0], tg.chat, { t: "textDelta", item: "a", text: "x" });
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(2));
    expect(L(tg).queued.map((q) => [q.clientId, q.state])).toEqual([["s1", "held"], [mine, "sending"]]);
    release();
    await vi.waitFor(() => expect(calls("chat_tile_send")).toHaveLength(1));
  });

  it("다시 붙을 때 꼬리가 다시 알리는 읽힌 글은 읽힌 자리에 선다(턴 머리로 뒤집히지 않는다)", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "userAccepted", clientId: "c1", text: "처음", files: [] });
    emit(subs[0], tg.chat, { t: "toolStarted", item: "b1", name: "Bash", summary: "" });
    emit(subs[0], tg.chat, { t: "userAccepted", clientId: "c3", text: "끼움", files: [] });
    snapExtra = {
      steer: true,
      status: "running",
      liveTurn: [
        { t: "turnStarted", turn: "t1" },
        { t: "userAccepted", clientId: "c1", text: "처음", files: [] },
        { t: "toolStarted", item: "b1", name: "Bash", summary: "" },
        { t: "userAccepted", clientId: "c3", text: "끼움", files: [] },
      ],
    };
    seq += 1;
    emit(subs[0], tg.chat, { t: "textDelta", item: "a", text: "x" });
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(2));
    expect(kinds(tg)).toEqual(["user:처음", "tool:b1", "user:끼움"]);
  });

  it("답의 길 held · turn — held 는 대기 그대로 · turn(그 사이 턴이 끝남)은 보통의 보낸 말로 꼬리에", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    delivery = "held";
    sendChatTile(tg, "쥔 글");
    await vi.waitFor(() => expect(L(tg).queued.map((q) => q.state)).toEqual(["held"]));
    delivery = "turn";
    sendChatTile(tg, "새 턴으로");
    const cid = lastSentClientId(tg.chat)!;
    await vi.waitFor(() => expect(L(tg).queued).toHaveLength(1));
    expect(L(tg).state.entries.at(-1)).toMatchObject({ kind: "user", text: "새 턴으로", clientId: cid, accepted: false });
  });

  it("쉬는 중 보낸 글을 서버가 쥐면(쥔 글이 남은 틈) 꼬리에서 대기로 옮긴다", async () => {
    const tg = await steering();
    delivery = "held";
    expect(sendChatTile(tg, "틈에 보냄")).toBe(true);
    await vi.waitFor(() => expect(L(tg).sending).toBe(false));
    expect([kinds(tg), L(tg).queued.map((q) => [q.text, q.state])]).toEqual([[], [["틈에 보냄", "held"]]]);
  });

  it("거절 — 대기 말풍선을 걷고 글을 입력 칸으로 · error", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    refuse.send = "[bad-text] a message with this clientId is already waiting";
    sendChatTile(tg, "돌려줘");
    await vi.waitFor(() => expect(L(tg).error).toContain("[bad-text]"));
    expect([L(tg).queued, takeChatTileReturns(tg.chat)]).toEqual([[], ["돌려줘"]]);
  });

  it("보낼 수 있나 — 턴 · 카드 대기 · 압축/검토 턴은 참 · 짧은 바쁨 · 되감기 실행 · `/` 글은 거짓", async () => {
    const tg = await steering();
    const l = () => L(tg);
    expect(chatTileSendable(l(), "/compact")).toBe(true); // 쉬는 중 — 지금 그대로
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    expect([chatTileSendable(l(), "글"), chatTileSendable(l(), "/compact"), chatTileSendable(l(), "  /goal x")]).toEqual([true, false, false]);
    emit(subs[0], tg.chat, { t: "permission", requestId: "p1", kind: "tool", title: "Edit", detail: "", toolName: "Edit" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(chatTileSendable(l(), "카드 대기 중")).toBe(true);
    emit(subs[0], tg.chat, { t: "permissionResolved", requestId: "p1", decision: "allow", by: "human" });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t2" });
    l().sending = true;
    expect(chatTileSendable(l(), "앞 보내기 답 전")).toBe(false);
    l().sending = false;
    l().compactBusy = true;
    expect(chatTileSendable(l(), "압축 op 뒤 턴 전")).toBe(false);
    l().compactBusy = false;
    l().rewindAsk = { anchor: "a", scope: "conversation", quote: "", text: "", localTurns: null, localFiles: null, phase: "applying", preview: null, error: null, filesDone: false, compacted: false };
    expect(chatTileSendable(l(), "되감는 중")).toBe(false);
    l().rewindAsk = null;
    emit(subs[0], tg.chat, { t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null });
    expect(chatTileSendable(l(), "압축 중")).toBe(true);
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "h", text: "쥔", files: [], state: "held" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t2", outcome: "ok", message: null });
    expect([chatTileSendable(l(), "/compact"), chatTileSendable(l(), "글")]).toEqual([false, true]);
  });

  it("보낸 뒤 턴이 서기 전(시작하는 중)은 막는다 — 카드가 뜨면 끼운다", async () => {
    const tg = await steering();
    expect(sendChatTile(tg, "첫 말")).toBe(true);
    await vi.waitFor(() => expect(L(tg).sending).toBe(false));
    expect([awaitingTurn(L(tg).state), chatTileSteerOpen(L(tg)), sendChatTile(tg, "둘째")]).toEqual([true, false, false]);
    emit(subs[0], tg.chat, { t: "permission", requestId: "p1", kind: "tool", title: "Edit", detail: "", toolName: "Edit" });
    expect(chatTileSteerOpen(L(tg))).toBe(true);
  });

  it("[취소] — 쥔 글만 · 누른 한 번 · already-passed 는 단추만 걷고 오류 없음 · 다시 쥐면 단추가 돌아온다", async () => {
    const tg = await steering();
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "p", text: "넘긴", files: [], state: "passed" });
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "h", text: "쥔", files: [], state: "held" });
    expect(await cancelChatTileHeld(tg.chat, "p")).toBe(false);
    expect(await cancelChatTileHeld(tg.chat, "h")).toBe(true);
    expect(calls("chat_tile_cancel_held")).toEqual([{ chat: tg.chat, epoch: 1, clientId: "h" }]);
    expect(L(tg).queued.find((q) => q.clientId === "h")?.canceling).toBe(true);
    expect(await cancelChatTileHeld(tg.chat, "h")).toBe(false);
    emit(subs[0], tg.chat, { t: "userDropped", clientId: "h", reason: "canceled", text: "쥔", files: [] });
    expect([L(tg).queued.map((q) => q.clientId), L(tg).returns]).toEqual([["p"], []]);

    emit(subs[0], tg.chat, { t: "userQueued", clientId: "h2", text: "또", files: [], state: "held" });
    refuse.cancel = "[already-passed] the message was already passed to the CLI";
    expect(await cancelChatTileHeld(tg.chat, "h2")).toBe(false);
    expect([L(tg).queued.find((q) => q.clientId === "h2")?.noCancel, L(tg).error]).toEqual([true, null]);
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "h2", text: "또", files: [], state: "passed" });
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "h2", text: "또", files: [], state: "held" });
    expect(L(tg).queued.find((q) => q.clientId === "h2")?.noCancel).toBe(false);
  });

  it("대기 글이 남은 틈에는 이 자리 갈아 끼우기를 하지 않는다", async () => {
    const tg = await steering();
    state.panes.set(tg.paneId, { id: tg.paneId, kind: "chat", chat: { chatId: tg.chat, cli: "claude", model: "", effort: "", cwd: tg.cwd } });
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t1" });
    emit(subs[0], tg.chat, { t: "userQueued", clientId: "q", text: "남음", files: [], state: "passed" });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t1", outcome: "interrupted", message: null });
    expect([chatTileWorking(L(tg)), chatTileIdleAt(tg.paneId), await newChatInPlace(tg)]).toEqual([false, false, false]);
    emit(subs[0], tg.chat, { t: "turnStarted", turn: "t2" });
    emit(subs[0], tg.chat, { t: "userAccepted", clientId: "q", text: "남음", files: [] });
    emit(subs[0], tg.chat, { t: "turnEnded", turn: "t2", outcome: "ok", message: null });
    expect(chatTileIdleAt(tg.paneId)).toBe(true);
  });
});

describe("원격 끊김 — 띠 · 다시 연결", () => {
  it("스냅숏 detached · 길 알림은 띠만 바꾸고 대화에 줄을 남기지 않는다 · [다시 연결] 은 chat_tile_connect · 끝나면 띠를 걷는다", async () => {
    server();
    snapExtra = { status: "running", remote: { host: "box", link: false, detached: true } };
    const tg = target({ host: { alias: "box" } });
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    const live = () => chatTileLiveOf(tg.chat)!;
    expect(live().remoteDown).toBe(true);
    emit(subs[0], tg.chat, { t: "notice", code: "remote-attached", detail: null });
    expect(live().remoteDown).toBe(false);
    emit(subs[0], tg.chat, { t: "notice", code: "remote-detached", detail: null });
    expect(live().remoteDown).toBe(true);
    expect(live().state.entries).toEqual([]);

    snapExtra = { status: "running", remote: { host: "box", link: true, detached: false } };
    await reconnectChatTile(tg);
    expect(calls("chat_tile_connect")).toEqual([{ chat: tg.chat }]);
    expect(live().remoteDown).toBe(false);
    expect(live().reconnecting).toBe(false);

    emit(subs[0], tg.chat, { t: "notice", code: "remote-detached", detail: null });
    emit(subs[0], tg.chat, { t: "exited", code: 7, reason: "crash" });
    expect(live().remoteDown).toBe(false);
  });

  it("이 PC 타일이면 다시 연결을 보내지 않는다", async () => {
    server();
    const tg = target();
    observe(tg);
    await vi.waitFor(() => expect(chatTileLiveOf(tg.chat)?.subGen).toBe(1));
    await reconnectChatTile(tg);
    expect(calls("chat_tile_connect")).toEqual([]);
  });
});
