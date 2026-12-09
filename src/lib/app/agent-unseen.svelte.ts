/**
 * 에이전트 "완료 · 아직 안 봄" 표식 — 그 탭을 보는 순간 `app/tabs` 의 `clearSeenStatus` 가, 타일을 누르면 `PaneHost` 가,
 * 이 창 · 다른 창에서 본 확인 방송(돌아온 뒤의 입력 · 폰에서 봄)을 받으면 `app/agent-seen` 이 거둔다.
 * 잎 모듈이다 — `app/tabs` 가 거두고 `app/agent-status` 가 붙이는데 agent-status 가 tabs 를 부르므로 어느 한쪽에 두면 순환이 선다.
 */

const unseen = $state<Record<string, boolean>>({});

export function markAgentUnseen(paneId: string): void {
  unseen[paneId] = true;
}

export function hasAgentUnseen(paneId: string): boolean {
  return unseen[paneId] === true;
}

export function clearAgentUnseen(paneIds: Iterable<string>): void {
  for (const id of paneIds) if (id in unseen) delete unseen[id];
}
