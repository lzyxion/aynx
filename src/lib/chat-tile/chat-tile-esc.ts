/**
 * 채팅 타일의 Esc 판정 — 한 번 = (열린 것 닫기 →) 정지, 쉬는 중 · 빈 입력 칸의 두 번 = 되감기 고르기.
 * Esc 는 권한 카드의 답이 아니다 — 카드가 기다리는 동안의 Esc 도 [중지](■)와 같은 정지일 뿐이다.
 * 닫기 · 정지 · 삼킨 Esc 는 두 번 누름의 첫 번째로 세지 않는다(연타로 정지 → 곧바로 되감기가 열리지 않게).
 */
import { isImeKey, type FlipKeyEvent } from "$lib/pane/ai-flip-keys";
import { stopReady } from "$lib/pane/flip-convo";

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
  /** [중지](■)가 서는 때 — 턴이 도는 중 · 카드 대기 */
  stoppable: boolean;
  /** 그 밖의 일하는 중(보내는 중 · 압축 · 되감기 실행 …) — 되감기를 열지 않는다 */
  working: boolean;
  /** 입력 칸에 글 · 첨부가 없다 */
  empty: boolean;
  /** 셈에 든 첫 Esc 의 때 */
  armAt: number | null;
  /** 마지막으로 정지를 보낸 때 */
  stopAt: number | null;
}

/**
 * `pass` = 손대지 않고 흘린다 · `close` = 가장 안쪽 것 하나 닫기 · `stop` = 정지 보내기 · `held` = 삼키기만(이미 보낸 정지 · 일하는 중 · 누르고 있는 키)
 * `arm` = 첫 번째로 세기 · `rewind` = 되감기 고르기 열기 · `ignore` = 아무 일 없음(글이 있다)
 */
export type EscAction = "pass" | "close" | "stop" | "held" | "arm" | "rewind" | "ignore";

export function chatTileEsc(ev: FlipKeyEvent & { repeat?: boolean }, s: EscState): { action: EscAction; armAt: number | null } {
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
  if (!s.empty) return none("ignore");
  if (s.armAt !== null && s.now - s.armAt <= ESC_DOUBLE_MS) return none("rewind");
  return { action: "arm", armAt: s.now };
}
