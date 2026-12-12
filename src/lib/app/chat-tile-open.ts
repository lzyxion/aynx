// 채팅 타일 서버 항목 세우기 — 원격(호스트에서 도는 채팅 타일)이면 SSH 관문(호스트 키 · 비밀번호 · 키 암호구)을 터미널 SSH 열기 ·
// 쿼리 타일의 SSH 경유와 같은 고리(`runSshGates`) · 같은 물음 창 · 같은 볼트 순서로 돈다. 새 물음 창은 없다.
// 비밀번호 · 암호구는 그 시도 한 번의 몸에만 실린다 — 여기 남기지 않는다(`session/ssh-gates`).

import { chatTileConnect, chatTileOpen, type ChatTileOpenArgs, type ChatTileSnapshot } from "$lib/chat-tile/chat-tile-api";
import type { ChatTileHost } from "$lib/session/spec";
import { withReason } from "$lib/error-reason";
import { t } from "$lib/i18n/i18n.svelte.js";
import { SessionOpenError, describeOpenError } from "$lib/session/errors";
import { runSshGates, type SshGateCreds } from "$lib/session/ssh-gates";
import { confirmHostKey, dropVaultSaves, ensureVaultUnlocked, flushVaultSaves, promptPassphrase, promptPassword } from "$lib/app/prompts.svelte.js";

/** 관문 실패는 사람 글(`[cancelled]` 표지 포함)로 바꿔 던진다 — 부르는 쪽은 서버 거절과 같은 글자 길(`chatTileErrorText`)로 그린다 */
export async function openChatTileEntry(a: ChatTileOpenArgs, signal?: AbortSignal): Promise<ChatTileSnapshot> {
  const host = a.host;
  if (!host) return chatTileOpen(a);
  return withGates(host, (ssh) => chatTileOpen(a, ssh), signal);
}

/** 끊긴 원격 항목의 [다시 연결] — 열기와 같은 관문 · 같은 글자 길 */
export function connectChatTileEntry(chat: string, host: ChatTileHost, signal?: AbortSignal): Promise<ChatTileSnapshot> {
  return withGates(host, (ssh) => chatTileConnect(chat, ssh), signal);
}

async function withGates(host: ChatTileHost, attempt: (ssh?: SshGateCreds) => Promise<ChatTileSnapshot>, signal?: AbortSignal): Promise<ChatTileSnapshot> {
  // 잠긴 볼트에서는 백엔드가 담아 둔 비밀번호 대신 묻는다 — 터미널 SSH 열기와 같은 관문
  await ensureVaultUnlocked();
  try {
    const snap = await runSshGates(
      host.alias,
      {
        confirm: (p) => confirmHostKey(p, signal),
        promptPassword: (p) => promptPassword(p, signal),
        promptPassphrase: (p) => promptPassphrase(p, signal),
      },
      attempt,
      // 관문이 아닌 거절(`[이유] …`)은 서버 글 그대로
      { passthrough: (e) => typeof e === "string" },
    );
    // "이 앱에 저장" 은 접속이 선 뒤에 담는다 — 틀린 값을 담지 않게
    void flushVaultSaves();
    return snap;
  } catch (e) {
    dropVaultSaves();
    if (!(e instanceof SessionOpenError)) throw e;
    const k = e.detail.kind;
    if (k === "cancelled" || k === "password_cancelled") throw withReason("cancelled", t("pane.chatTile.err.sshCancelled"));
    throw describeOpenError(e, t);
  }
}
