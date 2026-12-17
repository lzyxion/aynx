/** 조정자 채팅 id마다 첨부 목록을 공유한다. 마지막 잎을 닫으면 준비 중인 칩도 걷는다. */
import { albumEnded, producerSendClosed } from "$lib/orchestration/model/producer";
import { createProducerObservers } from "$lib/orchestration/producer-observers";
import { clearComposerAttachments } from "$lib/pane/composer-attachments.svelte.js";
import { createComposerAttachments } from "./composer-attach";
import { producerLiveOf } from "./producer-chat.svelte.js";

export const observeProducerComposer = createProducerObservers(() => {}, clearComposerAttachments);

function writable(chat: string): boolean {
  const live = producerLiveOf(chat);
  return !!live && !live.readOnly &&
    !producerSendClosed({ albumEnded: albumEnded(live.album), exitWhy: live.ended, gone: live.gone });
}

export const { attachFiles: attachProducerFiles, attachFsDrag: attachProducerFsDrag } = createComposerAttachments(
  chat => writable(chat) ? () => writable(chat) : null,
);
