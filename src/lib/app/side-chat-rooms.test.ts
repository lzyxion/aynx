import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "$lib/ipc";
import type { RoomEvent, RoomSummary } from "$lib/side-chat-room";
import { roomNotifyKind } from "$lib/side-chat-notify";
import { askSideChat, fillSideChat, sideChatAskBasis, sideChatAskTitle } from "./side-chat-ask.svelte";
import { closeActiveRoom, consumeRoomPrefill, decideMemberPermission, openRoom, refreshRooms, roomsHeadDot, sendToRoom, talk } from "./side-chat-rooms.svelte";
import { composerAttachmentsOf, restoreComposerAttachments, stageComposerAttachments, takeComposerAttachments } from "$lib/pane/composer-attachments.svelte.js";

const ui = vi.hoisted(() => {
  const identity = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(identity, { raw: identity }));
  return { phone: false, dock: vi.fn(), sheet: vi.fn(), notice: vi.fn() };
});
vi.mock("$lib/app/window.svelte.js", () => ({ isRemote: true, isMainWindow: false }));
vi.mock("$lib/app/mobile.svelte.js", () => ({ mobileLayout: () => ui.phone }));
vi.mock("$lib/app/mobile-sheets.svelte.js", () => ({ openMobileChat: ui.sheet }));
vi.mock("$lib/app/chat-dock.svelte.js", () => ({ openChatDockAt: ui.dock }));
vi.mock("$lib/app/notice", () => ({ showNotice: ui.notice }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  findPaneAnywhere: (kind: string) => ({ id: "pane", kind, historyStreamId: "stream" }),
}));
vi.mock("$lib/app/titles.svelte.js", () => ({ displayName: () => "server" }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));

const rpc = vi.mocked(invoke);
function summary(id: string, updatedAt: number): RoomSummary {
  return {
    room: {
      id, title: id, updatedAt, createdAt: 0, kind: "direct", unreadCount: 0, lastPreview: "",
      members: [], linkedTiles: [], autoDiscuss: { enabled: false, maxRounds: 1 },
    },
    memberStatuses: {}, round: { activeRound: 0, stopped: false }, queued: 0,
  };
}
const old = summary("old", 10), recent = summary("recent", 20);
beforeEach(async () => {
  ui.phone = false;
  closeActiveRoom();
  rpc.mockReset().mockResolvedValueOnce({ rooms: [] });
  await refreshRooms();
  vi.clearAllMocks();
});
afterAll(() => vi.unstubAllGlobals());

describe("대화방 첨부", () => {
  it("글 없이도 두 종류의 경로를 보내고 응답의 첨부를 보드에 남긴다", async () => {
    rpc.mockResolvedValueOnce({ ...old, messages: [] });
    await openRoom("old");
    const images = ["C:/attachments/pic.png"], files = ["C:/attachments/note.txt"];
    const message = { id: "m1", seq: 1, sender: { kind: "user" }, text: "", images, files };
    rpc.mockResolvedValueOnce({ message, round: old.round });
    expect(await sendToRoom("old", "", images, files)).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith("side_chat_room_send", { roomId: "old", text: "", images, files });
    expect(talk.messages).toEqual([message]);
  });

  it("옛 서버의 거절 뒤에도 해당 방의 칩만 복원하고 글 전송은 유지한다", async () => {
    rpc.mockResolvedValueOnce({ ...old, messages: [] });
    await openRoom("old");
    await stageComposerAttachments("old", [{ name: "a.txt" }], async () => ["C:/attachments/a.txt"]);
    const taken = takeComposerAttachments("old");
    expect(composerAttachmentsOf("old")).toEqual([]);
    rpc.mockRejectedValueOnce("[server-outdated] restart");
    expect(await sendToRoom("old", "hello", [], [taken[0].path!])).toBe(false);
    expect(talk.outdated).toBe(false);
    expect(talk.messages).toEqual([]);
    restoreComposerAttachments("old", taken);
    expect(composerAttachmentsOf("recent")).toEqual([]);
    expect(composerAttachmentsOf("old")).toEqual(taken);
  });

  it("늦은 전송 실패는 원래 방을 다시 열 때 복원한다", async () => {
    rpc.mockResolvedValueOnce({ ...old, messages: [] });
    await openRoom("old");
    rpc.mockRejectedValueOnce("[image-missing] gone");
    const sent = sendToRoom("old", "사진 확인", ["C:/attachments/a.png"]);
    rpc.mockResolvedValueOnce({ ...recent, messages: [] });
    await openRoom("recent");
    expect(await sent).toBe(false);
    expect(talk.prefill).toBeNull();
    rpc.mockResolvedValueOnce({ ...old, messages: [] });
    await openRoom("old");
    expect(talk.prefill).toMatchObject({ roomId: "old", text: "사진 확인" });
  });
});

describe("터미널 질문과 공유의 대화방 입력", () => {
  it("최근 방을 골라 SSH 스트림만 추가하고 권한과 전송 설정은 보내지 않는다", async () => {
    const previous = { tileId: "ct", kind: "chat", name: "tile", autoDispatch: true, autoSummarize: false };
    const detail = { ...recent, room: { ...recent.room, linkedTiles: [previous] }, messages: [] };
    rpc.mockResolvedValueOnce({ rooms: [old, recent] }).mockResolvedValueOnce(detail).mockResolvedValueOnce(detail);
    await askSideChat("ssh", "question");
    expect(ui.dock).toHaveBeenCalledWith("chat");
    expect(talk.prefill).toMatchObject({ roomId: "recent", text: "question" });
    expect(rpc.mock.calls.map(([cmd]) => cmd)).toEqual(["side_chat_room_list", "side_chat_room_get", "side_chat_room_link_tiles"]);
    expect(rpc).toHaveBeenLastCalledWith("side_chat_room_link_tiles", { roomId: "recent", tiles: [
      { tileId: "ct", kind: "chat", name: "tile" }, { tileId: "stream", kind: "terminal", name: "server" },
    ] });
  });

  it("선택한 방이 우선이다. 로컬·이미 연결한 SSH·공유는 추가 명령 없이 한 번만 채운다", async () => {
    ui.phone = true;
    rpc.mockResolvedValueOnce({ rooms: [old, recent] });
    await refreshRooms();
    expect(sideChatAskTitle()).toBe("recent");
    expect(sideChatAskBasis([])).toBe(true);
    rpc.mockResolvedValueOnce({ ...old, messages: [], room: { ...old.room, linkedTiles: [{ tileId: "stream", kind: "terminal" }] } });
    await openRoom("old");
    expect(sideChatAskTitle()).toBe("old");
    rpc.mockClear();
    await askSideChat("local", "one");
    const first = talk.prefill!.n;
    await askSideChat("ssh", "two");
    consumeRoomPrefill(first);
    expect(talk.prefill?.text).toBe("one\n\ntwo");
    consumeRoomPrefill(talk.prefill!.n);
    await fillSideChat("shared");
    expect(talk.prefill).toMatchObject({ roomId: "old", text: "shared" });
    expect(ui.sheet).toHaveBeenCalledTimes(3);
    expect(rpc).not.toHaveBeenCalled();
    closeActiveRoom();
    expect(talk.prefill).toBeNull();
  });

  it("동시에 같은 SSH 타일에서 물어도 한 번만 연결한다", async () => {
    rpc.mockResolvedValueOnce({ ...old, messages: [] }).mockResolvedValueOnce({
      ...old, room: { ...old.room, linkedTiles: [{ kind: "terminal", tileId: "stream", name: "server" }] },
    });
    await openRoom("old");
    await Promise.all([askSideChat("ssh", "one"), askSideChat("ssh", "two")]);
    expect(rpc.mock.calls.map(([cmd]) => cmd)).toEqual(["side_chat_room_get", "side_chat_room_link_tiles"]);
    expect(talk.prefill?.text).toBe("one\n\ntwo");
  });

  it("8개가 차면 연결을 바꾸지 않고 안내와 초안을 남긴다", async () => {
    const linkedTiles = Array.from({ length: 8 }, (_, i) => ({ kind: "chat", tileId: String(i) }));
    rpc.mockResolvedValueOnce({ ...old, room: { ...old.room, linkedTiles }, messages: [] });
    await openRoom("old");
    await askSideChat("ssh", "text");
    expect(ui.notice).toHaveBeenCalledWith("app.talk.limit");
    expect(talk.prefill?.text).toBe("text");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("방이 없으면 기본 캐릭터로 한 번만 만든다", async () => {
    expect(sideChatAskBasis([{ id: "agy" }])).toBe(true);
    rpc.mockResolvedValueOnce({ rooms: [] }).mockResolvedValueOnce([{ id: "other" }, { id: "chosen", defaultAssistant: true }])
      .mockResolvedValueOnce(recent).mockResolvedValueOnce({ ...recent, messages: [] });
    await Promise.all([fillSideChat("A"), fillSideChat("B")]);
    expect(rpc).toHaveBeenCalledWith("side_chat_room_create", expect.objectContaining({ personaIds: ["chosen"] }));
    expect(rpc).toHaveBeenCalledTimes(4);
    expect(talk.prefill?.text).toBe("A\n\nB");
  });

  it("조회 실패는 빈 목록이 아니다", async () => {
    rpc.mockRejectedValueOnce(new Error("offline"));
    await expect(fillSideChat("draft")).rejects.toThrow("offline");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(talk.prefill).toBeNull();
  });

  it("첫 사용에는 기본 캐릭터를 준비하고 방을 열기만 한다", async () => {
    const profiles = [{ id: "assistant", defaultAssistant: true }];
    rpc.mockResolvedValueOnce({ rooms: [] }).mockResolvedValueOnce([])
      .mockResolvedValueOnce(profiles).mockResolvedValueOnce(profiles)
      .mockResolvedValueOnce(recent).mockResolvedValueOnce({ ...recent, messages: [] });
    await fillSideChat("first");
    expect(rpc).toHaveBeenCalledWith("side_chat_personas_seed", expect.anything());
    expect(rpc).toHaveBeenCalledWith("side_chat_room_create", expect.objectContaining({ personaIds: ["assistant"] }));
    expect(talk.prefill?.text).toBe("first");
    expect(rpc.mock.calls.map(([cmd]) => cmd)).not.toContain("side_chat_room_send");
  });
});

describe("방 상태와 알림", () => {
  it("캐릭터가 새로 쓴 답만 완료로 알린다", () => {
    const event: RoomEvent = { ...old, roomId: "old", windows: [], type: "message", message: {
      seq: 1, id: "m", ts: 1, kind: "text", text: "answer", mentions: [], dispatch: null, tileRef: null,
      sender: { kind: "persona", personaId: "p", name: "Assistant", icon: "", roleTag: "" },
    } };
    expect(roomNotifyKind(event)).toBe("finished");
    expect(roomNotifyKind({ ...event, type: "read" })).toBeNull();
    expect(roomNotifyKind({ ...event, round: { ...event.round, stopped: true } })).toBeNull();
    expect(roomNotifyKind({ ...event, message: { ...event.message!, sender: { kind: "user" } } })).toBeNull();
  });

  it("권한 요청이 새 답보다 우선이고 같은 대기 상태를 다시 알리지 않는다", async () => {
    const pending: RoomEvent = { ...old, roomId: "old", windows: [], type: "status", message: null,
      memberStatuses: { p: { status: "permission" } } };
    rpc.mockResolvedValueOnce({ rooms: [pending, { ...recent, room: { ...recent.room, unreadCount: 1 } }] });
    await refreshRooms();
    expect(roomsHeadDot()).toBe("permission");
    expect(roomNotifyKind(pending, old)).toBe("permission");
    expect(roomNotifyKind(pending, pending)).toBeNull();
    expect(roomNotifyKind({ ...pending, type: "error", memberStatuses: {} })).toBe("failed");
  });

  it("방 권한 답은 카드의 세대와 요청에 한정하며 거절은 기억하지 않는다", async () => {
    await decideMemberPermission("member", 4, "req", "deny", true);
    expect(rpc).toHaveBeenCalledWith("side_chat_decide", {
      chat: "member", epoch: 4, requestId: "req", decision: "deny", message: null, remember: false,
    });
  });
});
