// 사람이 연 모델 메뉴의 설정 읽기(Claude 의 실효 강도) — 채팅 타일 · 사이드 채팅이 같은 조건 · 같은 중복 억제로 부른다.
// 답은 사건 `cliDefault` 로만 오고(모르면 아무것도 오지 않는다), 부르는 쪽이 그 사건 · 끝 · 닫기에서 `done` 을 부른다.

import type { SideChatStatus } from "$lib/side-chat-api";

/** 서버의 시한과 같다 */
export const SETTINGS_WAIT_MS = 15_000;

/** Claude · 산 프로세스 · 고른 모델이 없을 때만 — 고른 모델이면 답을 쓰지 않는다 */
export function cliSettingsWanted(cli: string, pick: string, status: SideChatStatus): boolean {
  return cli === "claude" && pick === "" && status !== "stopped" && status !== "starting";
}

/** 채팅마다 보낸 때 — 답(`cliDefault`) · 끝 · 시한까지 다시 보내지 않는다. 실패 · 보내지 않음(`false`)은 곧바로 푼다 */
export class CliSettingsAsks {
  readonly #at = new Map<string, number>();

  async ask(chat: string, send: () => Promise<boolean>): Promise<boolean> {
    const at = this.#at.get(chat);
    if (at !== undefined && Date.now() - at < SETTINGS_WAIT_MS) return false;
    this.#at.set(chat, Date.now());
    try {
      const asked = await send();
      if (!asked) this.#at.delete(chat);
      return asked;
    } catch {
      this.#at.delete(chat);
      return false;
    }
  }

  done(chat: string): void {
    this.#at.delete(chat);
  }
}
