/**
 * 채팅 모양 AI 타일의 첨부 한 길 — 입력 칸의 [+] · 붙여넣기(`ChatTileFace`)와 타일 위 놓기(`app/transfer`)가 함께 부른다.
 * 열쇠는 타일 id(대화 면 첨부와 같은 규칙). 사본을 두는 사이 타일이 닫히거나 같은 자리에 새 채팅이 서면 늦게 끝난 칩을 걷는다.
 */
import { stageAgentFiles, stageFsPaths, stageLocalPaths } from "$lib/agent-attachments";
import { chatTileLiveOf } from "$lib/app/chat-tile-live.svelte.js";
import { showNotice } from "$lib/app/notice";
import { findPaneAnywhere } from "$lib/app/tabs.svelte.js";
import { LOCAL_KEY } from "$lib/fs-backend";
import type { FsDrag } from "$lib/fs-drag";
import { sessionOfFsKey } from "$lib/fs-drop-route";
import { t } from "$lib/i18n/i18n.svelte.js";
import { baseName, SIDE_CHAT_ATTACH_MAX_BYTES } from "$lib/pane/composer-attachments";
import { stageComposerAttachments } from "$lib/pane/composer-attachments.svelte.js";

function chatOf(paneId: string): string | null {
  const pane = findPaneAnywhere(paneId);
  return pane?.kind === "chat" ? (pane.chat?.chatId ?? null) : null;
}

function stillFor(paneId: string): (() => boolean) | null {
  const chat = chatOf(paneId);
  if (chat === null) return null;
  return () => chatOf(paneId) === chat && chatTileLiveOf(chat)?.gone !== true;
}

/** 10 MB — 서버 판정과 같다. 크기를 모르는 것(파일 타일 짐)은 서버가 본다 */
function withinSize<T>(items: readonly T[], name: (x: T) => string, size: (x: T) => number | null): T[] {
  const out: T[] = [];
  for (const x of items) {
    if ((size(x) ?? 0) > SIDE_CHAT_ATTACH_MAX_BYTES) showNotice(t("pane.flip.composer.fileTooBig", { name: name(x) }));
    else out.push(x);
  }
  return out;
}

export function attachChatTileFiles(paneId: string, files: readonly File[]): void {
  const still = stillFor(paneId);
  if (!still) return;
  const ok = withinSize(files, (f) => f.name, (f) => f.size);
  if (ok.length === 0) return;
  void stageComposerAttachments(
    paneId,
    ok.map((file) => ({ name: file.name, file })),
    () => stageAgentFiles("local", 0, ok, t),
    still,
  );
}

/** 파일 타일 짐 — 로컬은 메인 PC 안 복사, SFTP 는 그 세션에서 받아 온다 */
export function attachChatTileFsDrag(paneId: string, drag: FsDrag): void {
  const still = stillFor(paneId);
  if (!still) return;
  const paths = withinSize(drag.paths, baseName, () => null);
  if (paths.length === 0) return;
  const source = drag.backendKey === LOCAL_KEY ? null : sessionOfFsKey(drag.backendKey);
  if (drag.backendKey !== LOCAL_KEY && source === null) return;
  void stageComposerAttachments(
    paneId,
    paths.map((p) => ({ name: baseName(p) })),
    () => (source === null ? stageLocalPaths(paths, t) : stageFsPaths("download", source, paths, t)),
    still,
  );
}
