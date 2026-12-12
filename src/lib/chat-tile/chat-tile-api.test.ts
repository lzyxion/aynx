import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "$lib/ipc";
import { EV_TAGS } from "$lib/side-chat-api";
import {
  chatTileChannel,
  chatTileCliSettings,
  chatTileStopTask,
  chatTileCancelHeld,
  chatTileClose,
  chatTileCompact,
  chatTileDecide,
  chatTileGoal,
  chatTileInterrupt,
  chatTileMcpStatus,
  chatTileReview,
  chatTileSetTier,
  chatTileOpen,
  chatTileGateError,
  chatTileTranscriptRemote,
  chatTileConnect,
  chatTileRewind,
  chatTileSend,
  chatTileSetCollabMode,
  chatTileSetEffort,
  chatTileSetModel,
  chatTileSeen,
  chatTileSetPermMode,
  chatTileUnsubscribe,
  isChatTileEvent,
  type ChatTileEvent,
} from "./chat-tile-api";

const CHAT = "ct-0f8fad5b-d9cb-469f-a165-70867728950e";

afterEach(() => vi.mocked(invoke).mockReset());

describe("isChatTileEvent — side-chat-api 의 EV_TAGS 로 거른다", () => {
  const ev = (t: string, chat = CHAT) => ({ chat, epoch: 1, seq: 2, ev: { t }, subs: [{ conn: 1, window: "main", subGen: 3 }] });

  it("표에 있는 꼬리표는 모두 받는다", () => {
    for (const t of EV_TAGS) expect(isChatTileEvent(ev(t), CHAT)).toBe(true);
  });

  it("모르는 꼬리표 · 다른 채팅 · 모양이 틀린 몸은 버린다", () => {
    expect(isChatTileEvent(ev("woken"), CHAT)).toBe(false);
    expect(isChatTileEvent(ev("textDelta", "ct-other"), CHAT)).toBe(false);
    expect(isChatTileEvent({ chat: CHAT, epoch: "1", seq: 2, ev: { t: "text" } }, CHAT)).toBe(false);
    expect(isChatTileEvent({ chat: CHAT, epoch: 1, seq: 2, ev: null }, CHAT)).toBe(false);
    expect(isChatTileEvent(null, CHAT)).toBe(false);
  });

  it("통로는 그 채팅의 아는 사건만 넘긴다", () => {
    const got: ChatTileEvent[] = [];
    const ch = chatTileChannel(CHAT, (e) => got.push(e));
    ch.onmessage(ev("textDelta"));
    ch.onmessage(ev("textDelta", "ct-other"));
    ch.onmessage(ev("bogus"));
    expect(got).toHaveLength(1);
  });
});

describe("invoke 인자 이름 — Rust 명령의 JS 이름 그대로", () => {
  it("open · send · decide · unsubscribe", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileOpen({ chat: CHAT, cli: "claude", model: "", mode: { kind: "fresh", cwd: null } });
    await chatTileSend(CHAT, 2, "안녕", "c-17");
    await chatTileDecide(CHAT, 2, "r1", "allow");
    await chatTileUnsubscribe(CHAT, 5);
    await chatTileInterrupt(CHAT, 2);
    await chatTileSetModel(CHAT, 2, "opus");
    await chatTileSetEffort(CHAT, 2, null);
    await chatTileClose(CHAT);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["chat_tile_open", { chat: CHAT, cli: "claude", model: "", effort: null, mode: { kind: "fresh", cwd: null }, permMode: null, collabMode: null, tier: null }],
      ["chat_tile_send", { chat: CHAT, epoch: 2, text: "안녕", clientId: "c-17", images: [], files: [], skills: [] }],
      ["chat_tile_decide", { chat: CHAT, epoch: 2, requestId: "r1", decision: "allow", message: null, answers: null }],
      ["chat_tile_unsubscribe", { chat: CHAT, subGen: 5 }],
      ["chat_tile_interrupt", { chat: CHAT, epoch: 2 }],
      ["chat_tile_set_model", { chat: CHAT, epoch: 2, model: "opus" }],
      ["chat_tile_set_effort", { chat: CHAT, epoch: 2, effort: null }],
      ["chat_tile_close", { chat: CHAT }],
    ]);
  });

  it("완료 확인 — 몸은 채팅 id · 세대 · 번호뿐", async () => {
    vi.mocked(invoke).mockResolvedValue({ sent: true });
    await chatTileSeen(CHAT, 4, 31);
    expect(vi.mocked(invoke).mock.calls).toEqual([["chat_tile_seen", { chat: CHAT, epoch: 4, seq: 31 }]]);
  });

  it("권한 모드 · 결정 넷 · open 의 permMode — 제안 · 규칙 · 목적지 칸은 없다", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileSetPermMode(CHAT, 3, "acceptEdits");
    await chatTileDecide(CHAT, 3, "r9", "allowSession");
    await chatTileDecide(CHAT, 3, "r8", "deny", "둘로 나눠 줘");
    await chatTileDecide(CHAT, 3, "r10", "answer", null, { "Which color?": "Red, Green" });
    await chatTileOpen({ chat: CHAT, cli: "codex", model: "", mode: { kind: "fresh", cwd: null }, permMode: "readOnly", collabMode: "plan" });
    await chatTileSetCollabMode(CHAT, 3, "plan");
    const calls = vi.mocked(invoke).mock.calls;
    expect(calls[0]).toEqual(["chat_tile_set_perm_mode", { chat: CHAT, epoch: 3, mode: "acceptEdits" }]);
    expect(calls[1]).toEqual(["chat_tile_decide", { chat: CHAT, epoch: 3, requestId: "r9", decision: "allowSession", message: null, answers: null }]);
    expect(calls[2][1]).toMatchObject({ decision: "deny", message: "둘로 나눠 줘", answers: null });
    expect(calls[3][1]).toMatchObject({ decision: "answer", message: null, answers: { "Which color?": "Red, Green" } });
    for (const [cmd, args] of calls.slice(1, 4)) {
      expect(cmd).toBe("chat_tile_decide");
      expect(Object.keys(args as object).sort()).toEqual(["answers", "chat", "decision", "epoch", "message", "requestId"]);
    }
    expect(calls[4][1]).toMatchObject({ permMode: "readOnly", collabMode: "plan" });
    // 협업 모드는 권한 모드와 다른 명령 — 같은 열쇠 셋
    expect(calls[5]).toEqual(["chat_tile_set_collab_mode", { chat: CHAT, epoch: 3, mode: "plan" }]);
  });

  it("검토 · 목표 · 속도 · MCP 상태 · 설정 읽기 — 명령 이름 · 열쇠(목표 시작 · 멈춤은 명령이 다르다)", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileReview(CHAT, 3, { type: "baseBranch", branch: "main" });
    await chatTileGoal(CHAT, 3, "set", "모든 시험이 지날 때까지", 500_000);
    await chatTileGoal(CHAT, 3, "resume");
    await chatTileGoal(CHAT, 3, "pause");
    await chatTileGoal(CHAT, 3, "clear");
    await chatTileSetTier(CHAT, 3, "priority");
    await chatTileSetTier(CHAT, 3, null);
    await chatTileMcpStatus(CHAT, 3);
    await chatTileCliSettings(CHAT, 3);
    await chatTileStopTask(CHAT, 3, "a1");
    await chatTileCancelHeld(CHAT, 3, "c5");
    await chatTileOpen({ chat: CHAT, cli: "codex", model: "", mode: { kind: "fresh", cwd: null }, tier: "priority" });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["chat_tile_review", { chat: CHAT, epoch: 3, target: { type: "baseBranch", branch: "main" } }],
      ["chat_tile_goal_start", { chat: CHAT, epoch: 3, action: "set", objective: "모든 시험이 지날 때까지", tokenBudget: 500_000 }],
      ["chat_tile_goal_start", { chat: CHAT, epoch: 3, action: "resume", objective: null, tokenBudget: null }],
      ["chat_tile_goal_stop", { chat: CHAT, epoch: 3, action: "pause" }],
      ["chat_tile_goal_stop", { chat: CHAT, epoch: 3, action: "clear" }],
      ["chat_tile_set_tier", { chat: CHAT, epoch: 3, tier: "priority" }],
      ["chat_tile_set_tier", { chat: CHAT, epoch: 3, tier: null }],
      ["chat_tile_mcp_status", { chat: CHAT, epoch: 3 }],
      ["chat_tile_cli_settings", { chat: CHAT, epoch: 3 }],
      ["chat_tile_stop_task", { chat: CHAT, epoch: 3, taskId: "a1" }],
      ["chat_tile_cancel_held", { chat: CHAT, epoch: 3, clientId: "c5" }],
      ["chat_tile_open", { chat: CHAT, cli: "codex", model: "", effort: null, mode: { kind: "fresh", cwd: null }, permMode: null, collabMode: null, tier: "priority" }],
    ]);
  });

  it("첨부 — 그림 · 파일 경로를 `images` · `files` 로", async () => {
    vi.mocked(invoke).mockResolvedValue({ epoch: 3 });
    await chatTileSend(CHAT, 3, "", "c-18", ["C:/a/attachments/x/shot.png"], ["C:/a/attachments/y/main.ts"]);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["chat_tile_send", { chat: CHAT, epoch: 3, text: "", clientId: "c-18", images: ["C:/a/attachments/x/shot.png"], files: ["C:/a/attachments/y/main.ts"], skills: [] }],
    ]);
  });

  it("압축 — `{chat, epoch, instructions}`(기본 null) · 보내기의 `skills` 는 이름만", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileCompact(CHAT, 4);
    await chatTileCompact(CHAT, 4, "인증 흐름 결정만 남겨 줘");
    await chatTileSend(CHAT, 4, "$docx 표 만들어 줘", "c-19", [], [], ["docx"]);
    const calls = vi.mocked(invoke).mock.calls;
    expect(calls[0]).toEqual(["chat_tile_compact", { chat: CHAT, epoch: 4, instructions: null }]);
    expect(calls[1]).toEqual(["chat_tile_compact", { chat: CHAT, epoch: 4, instructions: "인증 흐름 결정만 남겨 줘" }]);
    expect(calls[2]).toEqual(["chat_tile_send", { chat: CHAT, epoch: 4, text: "$docx 표 만들어 줘", clientId: "c-19", images: [], files: [], skills: ["docx"] }]);
    expect(Object.keys(calls[0][1] as object).sort()).toEqual(["chat", "epoch", "instructions"]);
  });

  it("되감기 — `{chat, epoch, anchor, scope, dryRun}` 뿐(파일 경로 · 글 · 마지막 본 줄은 싣지 않는다)", async () => {
    vi.mocked(invoke).mockResolvedValue({ epoch: 5 });
    const A = "30b5bc5c-33b6-47d1-802c-c06d0d28a93a";
    expect(await chatTileRewind(CHAT, 4, A, "both", true)).toEqual({ epoch: 5 });
    await chatTileRewind(CHAT, 5, A, "files", false);
    await chatTileRewind(CHAT, 5, A, "conversation", false);
    const calls = vi.mocked(invoke).mock.calls;
    expect(calls[0]).toEqual(["chat_tile_rewind", { chat: CHAT, epoch: 4, anchor: A, scope: "both", dryRun: true }]);
    expect(calls[1]).toEqual(["chat_tile_rewind", { chat: CHAT, epoch: 5, anchor: A, scope: "files", dryRun: false }]);
    expect(calls[2]).toEqual(["chat_tile_rewind", { chat: CHAT, epoch: 5, anchor: A, scope: "conversation", dryRun: false }]);
    for (const [, args] of calls) expect(Object.keys(args as object).sort()).toEqual(["anchor", "chat", "dryRun", "epoch", "scope"]);
  });

  it("되감기 사건 둘은 통로를 지난다", () => {
    const env = (ev: unknown) => ({ chat: CHAT, epoch: 1, seq: 2, ev });
    expect(isChatTileEvent(env({ t: "rewindCaps", files: true, conversation: true }), CHAT)).toBe(true);
    expect(isChatTileEvent(env({ t: "rewind", phase: "done", anchor: "a", scope: "conversation", can: true, files: [], moreFiles: 0, insertions: null, deletions: null, turns: 2, skippedLinks: null, error: null }), CHAT)).toBe(true);
  });

  it("창 라벨을 싣지 않는다 — Rust 가 웹뷰에서 채운다", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileOpen({ chat: CHAT, cli: "codex", model: "o3", effort: "high", mode: { kind: "resume", conv: "1b4e28ba-2fa1" } });
    for (const [, args] of vi.mocked(invoke).mock.calls) expect(args).not.toHaveProperty("window");
  });

  it("fork 열기 — `{ kind: 'fork', from, cwd }` 를 그대로 넘긴다", async () => {
    vi.mocked(invoke).mockResolvedValue({ chat: CHAT, cli: "claude", model: "", effort: null, cwd: "C:/wt-b", epoch: 0, seq: 0, status: "stopped", conversationId: null, forkFrom: "1b4e28ba-2fa1", mcpServers: [], liveTurn: [], pending: [] });
    await chatTileOpen({ chat: CHAT, cli: "claude", model: "", mode: { kind: "fork", from: "1b4e28ba-2fa1", cwd: "C:/wt-b" } });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("chat_tile_open", {
      chat: CHAT,
      cli: "claude",
      model: "",
      effort: null,
      mode: { kind: "fork", from: "1b4e28ba-2fa1", cwd: "C:/wt-b" },
      permMode: null,
      collabMode: null,
      tier: null,
    });
  });
});

describe("원격 채팅 타일 — 열기 몸 · 관문 거절 · 원격 기록", () => {
  const mode = { kind: "resume" as const, conv: "1b4e28ba-2fa1" };
  it("host · adhoc · ssh 를 싣는다 — 비밀은 그 시도의 ssh 칸에만", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileOpen({ chat: CHAT, cli: "claude", model: "", mode, host: { alias: "dev-01" } });
    const creds = { hostKeyDecision: "once" as const, password: "pw", passphrase: null, passphraseFor: null, declinedKeys: ["k1"] };
    await chatTileOpen({ chat: CHAT, cli: "codex", model: "", mode, host: { alias: "me@box", adhoc: { host: "box", user: "me" } } }, creds);
    const calls = vi.mocked(invoke).mock.calls;
    expect(calls[0]).toEqual(["chat_tile_open", { chat: CHAT, cli: "claude", model: "", effort: null, mode, permMode: null, collabMode: null, tier: null, host: "dev-01", adhoc: null, ssh: null }]);
    expect(calls[1][1]).toMatchObject({ host: "me@box", adhoc: { host: "box", user: "me" }, ssh: creds });
  });

  it("이 PC 채팅 타일의 몸은 그대로 — host 칸이 없다", async () => {
    vi.mocked(invoke).mockResolvedValue(true);
    await chatTileOpen({ chat: CHAT, cli: "claude", model: "", mode, host: null });
    const args = vi.mocked(invoke).mock.calls[0][1];
    for (const k of ["host", "adhoc", "ssh"]) expect(args).not.toHaveProperty(k);
  });

  it("관문 거절(ssh-open JSON 글)은 객체로 · 나머지 서버 글은 그대로", async () => {
    const gate = JSON.stringify({ kind: "host_key_unknown", fingerprint: "SHA256:x", key_type: "ed25519", host: "box", port: 22, no_store: false });
    expect(chatTileGateError(gate)).toMatchObject({ kind: "host_key_unknown" });
    expect(chatTileGateError("[remote-relay] could not install")).toBe("[remote-relay] could not install");
    expect(chatTileGateError("{not json")).toBe("{not json");
    expect(chatTileGateError(JSON.stringify({ kind: "other-thing" }))).toBe(JSON.stringify({ kind: "other-thing" }));
    vi.mocked(invoke).mockRejectedValue(gate);
    await expect(chatTileOpen({ chat: CHAT, cli: "claude", model: "", mode, host: { alias: "box" } })).rejects.toMatchObject({ kind: "host_key_unknown" });
    // 이 PC 열기는 글 그대로(관문이 없다)
    await expect(chatTileOpen({ chat: CHAT, cli: "claude", model: "", mode })).rejects.toBe(gate);
  });

  it("다시 연결 — 채팅 id · 관문 답(한 번의 시도)만 · 관문 거절은 객체로", async () => {
    vi.mocked(invoke).mockResolvedValue({});
    await chatTileConnect(CHAT);
    await chatTileConnect(CHAT, { hostKeyDecision: null, password: "pw", passphrase: null, passphraseFor: null, declinedKeys: [] });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["chat_tile_connect", { chat: CHAT, ssh: null }],
      ["chat_tile_connect", { chat: CHAT, ssh: { hostKeyDecision: null, password: "pw", passphrase: null, passphraseFor: null, declinedKeys: [] } }],
    ]);
    vi.mocked(invoke).mockRejectedValue(JSON.stringify({ kind: "password_required" }));
    await expect(chatTileConnect(CHAT)).rejects.toMatchObject({ kind: "password_required" });
    vi.mocked(invoke).mockRejectedValue("[remote-disconnected] down");
    await expect(chatTileConnect(CHAT)).rejects.toBe("[remote-disconnected] down");
  });

  it("원격 기록 — 채팅 id · 쪽 커서 · 개수만(대화 id · 경로를 싣지 않는다)", async () => {
    vi.mocked(invoke).mockResolvedValue(null);
    expect(await chatTileTranscriptRemote(CHAT, null, 40)).toBeNull();
    await chatTileTranscriptRemote(CHAT, 12);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["chat_tile_transcript_remote", { chat: CHAT, before: null, limit: 40 }],
      ["chat_tile_transcript_remote", { chat: CHAT, before: 12, limit: null }],
    ]);
  });
});
