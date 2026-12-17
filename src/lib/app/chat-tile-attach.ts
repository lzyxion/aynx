/**
 * 채팅 모양 AI 타일의 첨부 한 길 — 입력 칸의 [+] · 붙여넣기(`ChatTileFace`) · 타일 위 놓기(`app/transfer`) · 공유 받기(`app/share-inbox`)가 함께 부른다.
 * 열쇠는 타일 id. 사본을 두는 사이 타일이 닫히거나 같은 자리에 새 채팅이 서면 늦게 끝난 칩을 걷는다.
 */
import { createComposerAttachments } from "./composer-attach";
import { chatTileLiveOf } from "$lib/app/chat-tile-live.svelte.js";
import { findPaneAnywhere } from "$lib/app/tabs.svelte.js";

function chatOf(paneId: string): string | null {
  const pane = findPaneAnywhere(paneId);
  return pane?.kind === "chat" ? (pane.chat?.chatId ?? null) : null;
}

function stillFor(paneId: string): (() => boolean) | null {
  const chat = chatOf(paneId);
  if (chat === null) return null;
  return () => chatOf(paneId) === chat && chatTileLiveOf(chat)?.gone !== true;
}

export const { attachFiles: attachChatTileFiles, attachFsDrag: attachChatTileFsDrag } = createComposerAttachments(stillFor);
