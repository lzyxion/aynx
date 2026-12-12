/**
 * 탭 전환 슬라이드의 셈 — DOM 을 읽지 않는 순수 함수(`tab-slide.svelte.ts` 가 잰 값을 넘긴다).
 */

export interface SlideEdges {
  left: number;
  right: number;
}

/**
 * 캔버스 폭 + 보이는 바깥 폭. `bleed` 는 `[data-slide-bleed]` 조상이 있을 때 캔버스와 그 상자의 가로 끝 —
 * 오림이 그 상자 끝까지 열리므로 먼 끝까지 민다(패널 뒤로 지나간 타일이 끝 자리에서 창 가장자리에 걸려 보이지 않게).
 */
export function slideDistanceOf(
  clientWidth: number,
  offsetLeft: number,
  bleed: { host: SlideEdges; edge: SlideEdges } | null,
): number {
  if (!bleed) return clientWidth + offsetLeft;
  const { host: h, edge: e } = bleed;
  return clientWidth + Math.ceil(Math.max(h.left - e.left, e.right - h.right, offsetLeft));
}

/**
 * 도는 `translateX(from) → translateX(to)` 의 지금 자리. `progress` 는 `getComputedTiming().progress` — 이징이 이미
 * 걸린 값이라 직선으로 섞으면 된다. 키프레임에 따로 이징을 달면 이 셈이 틀린다.
 * `null`(효과 밖)이면 transform 이 걸려 있지 않은 자리 0 이다.
 */
export function slideOffsetAt(from: number, to: number, progress: number | null | undefined): number {
  if (progress == null) return 0;
  return from + (to - from) * progress;
}
