/**
 * 사이드 채팅의 첨부 한 길 — 입력 칸의 [+] · 붙여넣기 · 놓기(`SideChatFace`)와 공유 받기(`app/share-inbox`)가 함께 부른다.
 * 열쇠는 `side:<채팅 id>`. 로컬 첨부 자리의 사본만 보낸다 — 서버가 그 자리 안의 실제 파일인지 다시 본다.
 */
import { stageAgentFiles, stageFsPaths, stageLocalPaths } from "$lib/agent-attachments";
import { LOCAL_KEY } from "$lib/fs-backend";
import type { FsDrag } from "$lib/fs-drag";
import { sessionOfFsKey } from "$lib/fs-drop-route";
import { t } from "$lib/i18n/i18n.svelte.js";
import { baseName } from "$lib/pane/composer-attachments";
import { stageComposerAttachments, withinAttachSize } from "$lib/pane/composer-attachments.svelte.js";

export function sideChatAttachKey(chatId: string): string {
  return `side:${chatId}`;
}

/** 돌려주는 값 = 넘긴 파일이 모두 칩으로 섰다 */
export async function attachSideChatFiles(chatId: string, files: readonly File[]): Promise<boolean> {
  const ok = withinAttachSize(files, (f) => f.name, (f) => f.size);
  if (ok.length === 0) return false;
  const staged = await stageComposerAttachments(
    sideChatAttachKey(chatId),
    ok.map((file) => ({ name: file.name, file })),
    () => stageAgentFiles("local", 0, ok, t),
  );
  return staged && ok.length === files.length;
}

/** 파일 타일 짐 — 로컬은 메인 PC 안 복사, SFTP 는 그 세션에서 받아 온다 */
export function attachSideChatFsDrag(chatId: string, drag: FsDrag): void {
  const paths = withinAttachSize(drag.paths, baseName, () => null);
  if (paths.length === 0) return;
  const source = drag.backendKey === LOCAL_KEY ? null : sessionOfFsKey(drag.backendKey);
  if (drag.backendKey !== LOCAL_KEY && source === null) return;
  void stageComposerAttachments(
    sideChatAttachKey(chatId),
    paths.map((p) => ({ name: baseName(p) })),
    () => (source === null ? stageLocalPaths(paths, t) : stageFsPaths("download", source, paths, t)),
  );
}
