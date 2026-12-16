/**
 * 채팅 독의 Esc 판정 — (열린 것 닫기 →) 턴이 돌면 정지, 아니면 독 닫기(고정이면 흘린다). 채팅 타일(`chat-tile-esc`)과 같은 차례지만
 * 두 번 누름(되감기)은 없다. 방 메뉴와 편집 칸은 TalkSurface가 먼저 닫는다.
 */
import { isImeKey, type ComposerKeyEvent } from "$lib/pane/composer-keys";
import { stopReady } from "$lib/pane/stop-gap";
import { ESC_IME_GRACE_MS } from "$lib/chat-tile/chat-tile-esc";

export interface DockEscState {
  now: number;
  /** 조합이 끝난 때 — 조합 중인지는 사건 자신(`isComposing` · 229)이 말한다 */
  composeEndAt: number | null;
  /** 보이는 채팅의 턴이 돈다([■] 가 서는 때) */
  running: boolean;
  /** 앱 전역 Escape 사슬이 받을 층 — 그쪽이 먼저다 */
  appLayer: boolean;
  stopAt: number | null;
  pinned: boolean;
}

/** `pass` = 흘린다 · `stop` = 정지 · `held` = 삼키기만(이미 보낸 정지 · 누르고 있는 키) · `close` = 독 닫기 */
export type DockEscAction = "pass" | "stop" | "held" | "close";

export function chatDockEsc(ev: ComposerKeyEvent & { repeat?: boolean }, s: DockEscState): DockEscAction {
  if (ev.key !== "Escape") return "pass";
  if (isImeKey(ev) || (s.composeEndAt !== null && s.now - s.composeEndAt < ESC_IME_GRACE_MS)) return "pass";
  if (s.running && !s.appLayer) return ev.repeat || !stopReady(s.stopAt, s.now) ? "held" : "stop";
  return s.pinned ? "pass" : "close";
}
