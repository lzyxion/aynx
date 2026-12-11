/**
 * 작업안 승인을 기다리는 타일(`paneId`) — 탭 표식 · 세션 판 · 독 점이 이 타일을 권한 대기와 같은 상태로 본다.
 * 잎 모듈이다(값 import 없음): `app/agent-status` · `app/chat-tile-status` 가 읽고 `app/plan-tiles` 가 적는다 — 어느 한쪽에 두면 순환이 선다.
 */

let waiting = $state<ReadonlySet<string>>(new Set());

export function setPlanWaitingPanes(ids: ReadonlySet<string>): void {
  if (ids.size === waiting.size && [...ids].every((id) => waiting.has(id))) return;
  waiting = ids;
}

export function planWaiting(paneId: string): boolean {
  return waiting.has(paneId);
}
