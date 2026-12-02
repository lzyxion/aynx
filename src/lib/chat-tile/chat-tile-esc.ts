/**
 * 열린 층이 먼저 Esc 를 받고, 턴 · 카드 대기 중에는 쓰던 글을 남기고 정지한다.
 * 쉬는 중에는 한 번에 글만 지우고, 빈 칸에서만 두 번 눌러 되감기를 연다.
 */
import { isImeKey, type ComposerKeyEvent } from "$lib/pane/composer-keys";
import { stopReady } from "$lib/pane/stop-gap";

/** 두 번 누름의 간격 */
export const ESC_DOUBLE_MS = 500;
/** 조합이 끝난 직후의 Esc 는 조합의 것으로 본다 */
export const ESC_IME_GRACE_MS = 100;

export interface EscState {
  now: number;
  /** 조합이 끝난 때 — 조합 중인지는 사건 자신(`isComposing` · 229)이 말한다 */
  composeEndAt: number | null;
  /** 앱 전역 Escape 사슬이 받을 층(덮개 판 · 팔레트 · 모달)이 떠 있다 — 그쪽에 넘긴다 */
  appLayer: boolean;
  /** 이 타일의 메뉴 · 풍선 · 고르기 목록 · 닫을 수 있는 카드 */
  open: boolean;
  /** 턴이 도는 중 · 카드 대기 */
  stoppable: boolean;
  /** 그 밖의 일하는 중(보내는 중 · 압축 · 되감기 실행 등)에는 Esc 를 삼킨다 */
  working: boolean;
  hasText: boolean;
  /** 입력 칸에 글 · 첨부가 없다 */
  empty: boolean;
  /** 빈 칸에서 되감기의 첫 Esc 를 누른 때 */
  armAt: number | null;
  /** 마지막으로 정지를 보낸 때 */
  stopAt: number | null;
}

export function chatTileEscInput(text: string, attachmentCount: number) {
  const hasText = text.trim() !== "";
  return { hasText, empty: !hasText && attachmentCount === 0 };
}

/**
 * `pass` = 흘리기 · `close` = 가장 안쪽 것 하나 닫기 · `clear` = 입력 글만 지우기 · `stop` = 정지 보내기 · `held` = 삼키기만
 * `arm` = 되감기의 첫 Esc 로 세기 · `rewind` = 되감기 고르기 열기 · `ignore` = 첨부만 있어 그대로 두기
 */
export type EscAction = "pass" | "close" | "clear" | "stop" | "held" | "arm" | "rewind" | "ignore";

export function chatTileEsc(ev: ComposerKeyEvent & { repeat?: boolean }, s: EscState): { action: EscAction; armAt: number | null } {
  const none = (action: EscAction) => ({ action, armAt: null });
  if (ev.key !== "Escape") return none("pass");
  if (ev.ctrlKey || ev.altKey || ev.shiftKey || ev.metaKey) return none("pass");
  if (isImeKey(ev) || (s.composeEndAt !== null && s.now - s.composeEndAt < ESC_IME_GRACE_MS)) return none("pass");
  if (s.appLayer) return none("pass");
  // 누르고 있는 Esc 의 되풀이는 닫기 · 세기를 이어 가지 않는다
  if (ev.repeat) return none("held");
  if (s.open) return none("close");
  if (s.stoppable) return none(stopReady(s.stopAt, s.now) ? "stop" : "held");
  if (s.working) return none("held");
  if (s.hasText) return none("clear");
  if (!s.empty) return none("ignore");
  if (s.armAt !== null && s.now - s.armAt <= ESC_DOUBLE_MS) return none("rewind");
  return { action: "arm", armAt: s.now };
}
