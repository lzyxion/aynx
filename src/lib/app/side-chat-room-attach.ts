/** 화면과 공유 시트가 같은 방 id로 첨부한다. 준비 중 방이 바뀌면 새 방에 넣지 않는다. */
import { createComposerAttachments } from "./composer-attach";
import { talk } from "./side-chat-rooms.svelte";

export const { attachFiles: attachRoomFiles, attachFsDrag: attachRoomFsDrag } = createComposerAttachments(
  id => talk.activeRoomId === id ? () => talk.activeRoomId === id : null,
);
