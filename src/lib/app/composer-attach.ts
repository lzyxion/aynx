/** 채팅 타일 · 대화방 · 조정자는 같은 메인 PC 첨부 폴더에 준비한다. 유효한 대상인지는 각 화면이 정한다. */
import { stageAgentFiles, stageFsPaths, stageLocalPaths } from "$lib/agent-attachments";
import { LOCAL_KEY } from "$lib/fs-backend";
import type { FsDrag } from "$lib/fs-drag";
import { sessionOfFsKey } from "$lib/fs-drop-route";
import { t } from "$lib/i18n/i18n.svelte.js";
import { baseName } from "$lib/pane/composer-attachments";
import { stageComposerAttachments, withinAttachSize } from "$lib/pane/composer-attachments.svelte.js";

export function createComposerAttachments(stillFor: (key: string) => (() => boolean) | null) {
  /** 돌려주는 값 = 넘긴 파일이 모두 칩으로 섰다 */
  async function attachFiles(key: string, files: readonly File[]): Promise<boolean> {
    const still = stillFor(key);
    if (!still) return false;
    const ok = withinAttachSize(files, (f) => f.name, (f) => f.size);
    if (ok.length === 0) return false;
    const staged = await stageComposerAttachments(
      key,
      ok.map((file) => ({ name: file.name, file })),
      () => stageAgentFiles("local", 0, ok, t),
      still,
    );
    return staged && ok.length === files.length;
  }

  /** 파일 타일 짐 — 로컬은 메인 PC 안 복사, SFTP 는 그 세션에서 받아 온다 */
  function attachFsDrag(key: string, drag: FsDrag): void {
    const still = stillFor(key);
    if (!still) return;
    const paths = withinAttachSize(drag.paths, baseName, () => null);
    if (paths.length === 0) return;
    const source = drag.backendKey === LOCAL_KEY ? null : sessionOfFsKey(drag.backendKey);
    if (drag.backendKey !== LOCAL_KEY && source === null) return;
    void stageComposerAttachments(
      key,
      paths.map((p) => ({ name: baseName(p) })),
      () => (source === null ? stageLocalPaths(paths, t) : stageFsPaths("download", source, paths, t)),
      still,
    );
  }

  return { attachFiles, attachFsDrag };
}
