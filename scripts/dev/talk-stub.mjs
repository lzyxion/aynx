// 방 하나와 완료된 캐릭터 답 하나. 글을 넣기만 하는 검증에서는 send를 스텁하지 않는다.
export function talkAnswers(text = "") {
  const persona = { id: "p-one", name: "Assistant", cli: "claude", icon: "claude", roleTag: "", defaultAssistant: true };
  const sender = { ...persona, kind: "persona", personaId: persona.id };
  const summary = {
    room: {
      id: "room-a", title: "notes", kind: "direct", createdAt: 1, updatedAt: 2,
      members: [{ personaId: persona.id, chatId: "member-a", cli: persona.cli, model: null, effort: null }],
      linkedTiles: [], unreadCount: 0, lastPreview: "", autoDiscuss: { enabled: false, maxRounds: 1 },
    },
    round: { activeRound: 0, stopped: false }, queued: 0, memberStatuses: { [persona.id]: { status: "idle" } },
  };
  const messages = text ? [{ id: "m1", seq: 1, ts: 2, kind: "text", text, sender, mentions: [], dispatch: null, tileRef: null }] : [];
  return {
    side_chat_room_listen: null,
    side_chat_personas_list: [persona],
    side_chat_room_list: { rooms: [summary] },
    side_chat_room_get: { ...summary, messages },
  };
}
