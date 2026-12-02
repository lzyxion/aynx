/**
 * 채팅 독의 Esc 판정 — (열린 것 닫기 →) 턴이 돌면 정지, 아니면 독 닫기(고정이면 흘린다). 채팅 타일(`chat-tile-esc`)과 같은 차례지만
 * 두 번 누름(되감기)은 없다. 칸 · 찾기 띠 · 메뉴처럼 제 Esc 를 받아 끊는 것은 여기까지 오지 않는다 — 여기의 `inner` 는 포커스가 밖에 있는 동안 떠 있는 것.
 */
import { isImeKey, type ComposerKeyEvent } from "$lib/pane/composer-keys";
import { stopReady } from "$lib/pane/stop-gap";
import { ESC_IME_GRACE_MS } from "$lib/chat-tile/chat-tile-esc";

export interface DockEscState {
  now: number;
  /** 조합이 끝난 때 — 조합 중인지는 사건 자신(`isComposing` · 229)이 말한다 */
  composeEndAt: number | null;
  /** 채팅 목록(이름 바꾸기 칸 포함) */
  listOpen: boolean;
  /** 대화 면의 메뉴 · 풍선 · 찾기 띠 */
  inner: boolean;
  /** 보이는 채팅의 턴이 돈다([■] 가 서는 때) */
  running: boolean;
  /** 앱 전역 Escape 사슬이 받을 층 — 그쪽이 먼저다 */
  appLayer: boolean;
  stopAt: number | null;
  pinned: boolean;
}

/** `pass` = 흘린다 · `list` · `inner` = 그것만 닫기 · `stop` = 정지 · `held` = 삼키기만(이미 보낸 정지 · 누르고 있는 키) · `close` = 독 닫기 */
export type DockEscAction = "pass" | "list" | "inner" | "stop" | "held" | "close";

export function chatDockEsc(ev: ComposerKeyEvent & { repeat?: boolean }, s: DockEscState): DockEscAction {
  if (ev.key !== "Escape") return "pass";
  if (isImeKey(ev) || (s.composeEndAt !== null && s.now - s.composeEndAt < ESC_IME_GRACE_MS)) return "pass";
  if (s.listOpen) return "list";
  if (s.inner) return "inner";
  if (s.running && !s.appLayer) return ev.repeat || !stopReady(s.stopAt, s.now) ? "held" : "stop";
  return s.pinned ? "pass" : "close";
}
