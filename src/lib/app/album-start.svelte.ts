// 채팅 타일 입력 칸에 `/swarm ` 을 채우는 도구. 보내기는 사람이다 — Run 을 여는 길은 채팅 타일 `/swarm`(`album-tile.svelte.ts`) 하나뿐이다.
import { composerFillOf } from "$lib/chat-tile/composer-text";

export const ALBUM_SLASH = "/swarm ";

/** 입력 칸 문이 적힐 때까지(잎이 마운트되어야 선다) 몇 프레임 기다려 글을 채우고 포커스를 준다. 채웠으면 참 */
export async function fillComposerWhenReady(paneId: string, text: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    const fill = composerFillOf(paneId);
    if (fill) {
      if (fill.prepend && text === ALBUM_SLASH) fill.prepend(text);
      else fill.fill(text);
      fill.focus();
      return true;
    }
    await new Promise<void>((r) => setTimeout(r, 50));
  }
  return false;
}
