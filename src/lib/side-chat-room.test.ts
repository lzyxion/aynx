import { describe, expect, it, vi } from "vitest";
import { invoke } from "$lib/ipc";
import { blankPersona } from "./side-chat-personas";
import * as api from "./side-chat-room";
import type { RoomMessage, RoomSummary } from "./side-chat-room";

const person = { ...blankPersona(), id: "p-one", name: "Ann Lee", roleTag: "Reviewer" };
function summary(id: string, updatedAt: number): RoomSummary {
  return {
    room: {
      id, title: id, updatedAt, createdAt: 0, kind: "direct", unreadCount: 0, lastPreview: "",
      members: [{ personaId: "p-one", chatId: id + "-p-one", cli: null, effort: null, model: null }],
      linkedTiles: [], autoDiscuss: { enabled: false, maxRounds: 6 },
    },
    memberStatuses: {}, round: { activeRound: 0, stopped: false }, queued: 0,
  };
}

describe("room list", () => {
  it("sorts newest first with stable ties and leaves its input intact", () => {
    const a = summary("a", 0), b = summary("b", 3), c = summary("c", 3);
    const rooms = [a, b, c];
    expect(api.sortRooms(rooms)).toEqual([b, c, a]);
    expect(rooms).toEqual([a, b, c]);
  });
  it("finds titles, previews, tiles, current names and roles even with missing profiles", () => {
    const a = summary("Design", 0), b = summary("work", 1);
    b.room.members[0].personaId = "deleted";
    a.room.lastPreview = "검토해 주세요";
    a.room.linkedTiles = [{ kind: "chat", tileId: "ct-one", name: "Frontend", autoDispatch: false, autoSummarize: true }];
    for (const q of [" DESIGN ", "검토", "frontend", "ann lee", "review"]) expect(api.filterRooms([a,b], q, [person])).toEqual([a]);
    expect(api.filterRooms([a,b], "  ", [])).toEqual([a,b]);
    expect(api.filterRooms([a,b], "lost", [])).toEqual([]);
  });
  it("detects the protocol reason even through a wrapped exception", () => {
    expect(api.roomServerOutdated(new Error("rpc: [server-outdated] restart"))).toBe(true);
    expect(api.roomServerOutdated("server-outdated")).toBe(false);
  });
});

describe("room mentions", () => {
  it("finds partial multiword and Korean names at the selection, ignoring the suffix", () => {
    expect(api.mentionQueryAtCursor("(@Ann L) ok", 7)).toEqual({ start: 1, query: "Ann L" });
    expect(api.mentionQueryAtCursor("안녕 @영", 5)).toEqual({ start: 3, query: "영" });
    expect(api.mentionQueryAtCursor("@", 1)).toEqual({ start: 0, query: "" });
    expect(api.mentionQueryAtCursor("@", 0)).toBeNull();
  });
  it.each(["a@b", "글@a", "a-@b", "_@x", "a", "@a\nx"])("excludes non-mentions %s", text => {
    expect(api.mentionQueryAtCursor(text, text.length)).toBeNull();
  });
  it("replaces only the query and ensures one space before the next word", () => {
    expect(api.applyMention("hi @an ok", 6, "Ann Lee")).toEqual({ text: "hi @Ann Lee ok", cursor: 12 });
    expect(api.applyMention("hi", 2, "영")).toEqual({ text: "hi @영 ", cursor: 6 });
    expect(api.applyMention("", 0, "all")).toEqual({ text: "@all ", cursor: 5 });
  });
  it("preserves a previous mention or sentence when selecting another speaker", () => {
    expect(api.applyMention("@Ann Lee ", 9, "Sam")).toEqual({ text: "@Ann Lee @Sam ", cursor: 14 });
    expect(api.applyMention("@Ann go", 7, "Sam").text).toBe("@Ann go @Sam ");
  });
  it("mirrors Rust longest name, @all and word boundaries without interpreting regex or HTML", () => {
    const text = "x@Ann @Anna @ANN LEE, @리뷰어 @all @Ann <b> @A.+ @Ann-1";
    const parts = api.highlightMentions(text, ["Ann", "Ann Lee", "리뷰어", "A.+", ""]);
    expect(parts.map(p => p.text).join("")).toBe(text);
    expect(parts.filter(p => p.mention).map(p => p.text)).toEqual(["@ANN LEE", "@리뷰어", "@all", "@Ann", "@A.+"]);
    expect(api.highlightMentions("", [])).toEqual([]);
  });
});

it("links shell streams and local chat IDs, focused first, excluding remote and missing chats", () => {
  const chat = { cli: "codex", chatId: "ct-x", model: "", effort: "", cwd: "" } as const;
  const result = api.linkableRoomTiles([
    { kind: "local", id: "a", historyStreamId: "persisted" },
    { kind: "ssh", id: "b", alias: "web" },
    { kind: "chat", id: "c", chat },
    { kind: "chat", id: "d", chat: { ...chat, host: { alias: "web" } } },
    { kind: "chat", id: "e" }, { kind: "web", id: "f" }, { kind: "producer", id: "g" },
  ], "c");
  expect(result.map(t => [t.kind, t.tileId, t.focused, t.remote])).toEqual([
    ["chat", "ct-x", true, false], ["terminal", "persisted", false, false], ["terminal", "b", false, true],
  ]);
});

it("merges out of order card updates once and retains the 500-message board limit", () => {
  const msg = (seq: number): RoomMessage => ({
    seq, id: String(seq), ts: 0, text: "", sender: { kind: "system" }, mentions: [], kind: "text", dispatch: null, tileRef: null,
  });
  const pending: RoomMessage = { ...msg(2), kind: "dispatchCard", dispatch: {
    id: "dp", tileId: "t", tileName: "tile", tileKind: "chat", title: "", prompt: "", reason: null, status: "pending", decidedAt: null, error: null,
  } };
  const done: RoomMessage = { ...pending, dispatch: { ...pending.dispatch!, status: "approved" } };
  expect(api.mergeMessages([pending, msg(3)], [done, msg(1), pending])).toEqual([msg(1), done, msg(3)]);
  expect(api.mergeMessages([], Array.from({ length: 501 }, (_, i) => msg(i)))[0].seq).toBe(1);
});

it("keeps the v64 permission commands independent of tile dispatch and sends null to inherit", async () => {
  vi.mocked(invoke).mockClear();
  const roomId = "rm-test";
  await api.getDefaultSideChatPerm();
  await api.setDefaultSideChatPerm("manual");
  await api.setRoomPermMode(roomId, "auto");
  await api.setRoomPermMode(roomId, "manual");
  await api.setRoomPermMode(roomId, null);
  await api.forgetRoomPermAllow(roomId, "mcp:docs");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["side_chat_default_perm_get"],
    ["side_chat_default_perm_set", { mode: "manual" }],
    ["side_chat_room_set_perm_mode", { roomId, mode: "auto" }],
    ["side_chat_room_set_perm_mode", { roomId, mode: "manual" }],
    ["side_chat_room_set_perm_mode", { roomId, mode: null }],
    ["side_chat_room_forget_allow", { roomId, kind: "mcp:docs" }],
  ]);
});

it("uses the v63 command names and camelCase arguments, keeping permission flags out of replacement links", async () => {
  vi.mocked(invoke).mockClear();
  const tile = { tileId: "t", name: "Tile", kind: "terminal" as const, autoDispatch: true };
  const autoDiscuss = { enabled: true, maxRounds: 2 };
  const roomId = "rm-a";
  const handler = vi.fn();
  await api.listenRoomEvents(handler);
  await api.listRooms();
  await api.getRoom(roomId, 8, 30);
  await api.createRoom(["p-one"], "a", "direct");
  await api.updateRoom(roomId, { autoDiscuss, autoSummarizeLocal: false });
  await api.sendRoomMessage(roomId, "hi");
  await api.linkRoomTiles(roomId, [tile]);
  await api.setRoomTileSummary(roomId, "t", "chat", true, "Chat");
  await api.setRoomTileDelegation(roomId, "t", "terminal", false, "Shell");
  await api.decideRoomDispatch(roomId, "dp", "send", "edit");
  await api.stopRoom(roomId);
  await api.startNewTalk(roomId);
  await api.markRoomRead(roomId);
  await api.deleteRoom(roomId);
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["side_chat_room_listen", { channel: expect.objectContaining({ onmessage: handler }) }],
    ["side_chat_room_list"],
    ["side_chat_room_get", { roomId, afterSeq: 8, limit: 30 }],
    ["side_chat_room_create", { personaIds: ["p-one"], title: "a", kind: "direct", autoDiscuss: undefined }],
    ["side_chat_room_update", { roomId, autoDiscuss, autoSummarizeLocal: false }],
    ["side_chat_room_send", { roomId, text: "hi", images: [], files: [] }],
    ["side_chat_room_link_tiles", { roomId, tiles: [{ tileId: "t", name: "Tile", kind: "terminal" }] }],
    ["side_chat_room_set_tile_summary", { roomId, tileId: "t", kind: "chat", enabled: true, name: "Chat" }],
    ["side_chat_room_set_tile_delegation", { roomId, tileId: "t", kind: "terminal", enabled: false, name: "Shell" }],
    ["side_chat_room_dispatch_decide", { roomId, proposalId: "dp", decision: "send", editedPrompt: "edit" }],
    ["side_chat_room_stop", { roomId }], ["side_chat_room_new_talk", { roomId }], ["side_chat_room_mark_read", { roomId }], ["side_chat_room_delete", { roomId }],
  ]);
});
