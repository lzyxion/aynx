// 머리줄 포워딩 칩의 호버 카드 값 — 칩 클릭은 포트 포워딩 모달(`dialogs/ForwardDialog.svelte`)을 연다.
import type { ForwardInfo } from "$lib/forward";

export interface ForwardsCardView {
  forwards: ForwardInfo[];
  /** 뷰포트 좌표 */
  anchor: { left: number; top: number; width: number; height: number };
}
