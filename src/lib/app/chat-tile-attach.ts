/**
 * 채팅 모양 AI 타일의 첨부 한 길 — 입력 칸의 [+] · 붙여넣기(`ChatTileFace`) · 타일 위 놓기(`app/transfer`) · 공유 받기(`app/share-inbox`)가 함께 부른다.
 * 열쇠는 타일 id. 사본을 두는 사이 타일이 닫히거나 같은 자리에 새 채팅이 서면 늦게 끝난 칩을 걷는다.
 */
import { stageAgentFiles, stageFsPaths, stageLocalPaths } from "$lib/agent-attachments";
import { chatTileLiveOf } from "$lib/app/chat-tile-live.svelte.js";
import { findPaneAnywhere } from "$lib/app/tabs.svelte.js";
import { LOCAL_KEY } from "$lib/fs-backend";
import type { FsDrag } from "$lib/fs-drag";
import { sessionOfFsKey } from "$lib/fs-drop-route";
import { t } from "$lib/i18n/i18n.svelte.js";
import { baseName } from "$lib/pane/composer-attachments";
import { stageComposerAttachments, withinAttachSize } from "$lib/pane/composer-attachments.svelte.js";

function chatOf(paneId: string): string | null {
  const pane = findPaneAnywhere(paneId);
  return pane?.kind === "chat" ? (pane.chat?.chatId ?? null) : null;
}

function stillFor(paneId: string): (() => boolean) | null {
  const chat = chatOf(paneId);
  if (chat === null) return null;
  return () => chatOf(paneId) === chat && chatTileLiveOf(chat)?.gone !== true;
}

/** 돌려주는 값 = 넘긴 파일이 모두 칩으로 섰다 */
export async function attachChatTileFiles(paneId: string, files: readonly File[]): Promise<boolean> {
  const still = stillFor(paneId);
  if (!still) return false;
  const ok = withinAttachSize(files, (f) => f.name, (f) => f.size);
  if (ok.length === 0) return false;
  const staged = await stageComposerAttachments(
    paneId,
    ok.map((file) => ({ name: file.name, file })),
    () => stageAgentFiles("local", 0, ok, t),
    still,
  );
  return staged && ok.length === files.length;
}

/** 파일 타일 짐 — 로컬은 메인 PC 안 복사, SFTP 는 그 세션에서 받아 온다 */
export function attachChatTileFsDrag(paneId: string, drag: FsDrag): void {
  const still = stillFor(paneId);
  if (!still) return;
  const paths = withinAttachSize(drag.paths, baseName, () => null);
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
