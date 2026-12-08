import { focusTile, tabOfPane } from "$lib/app/tabs.svelte.js";

/**
 * 원격 창의 `"closed"` 는 대개 폰 배치가 떼어 둔 시청자다(`mobile/policy` 의 `parkDelayMs`) — 그 타일로 먼저 옮기고 다시 붙을 때까지
 * `attempt` 를 되풀이한다. `attempt` 는 넣기를 시도하는 함수라 성공하면 바로 끝난다(두 번 넣지 않는다).
 */
export const VIEWER_RESUME_TIMEOUT_MS = 6000;
const POLL_MS = 200;

export async function retryUntilViewerBack<R>(
  tabId: string,
  paneId: string,
  attempt: () => R | "closed",
  timeoutMs: number = VIEWER_RESUME_TIMEOUT_MS,
): Promise<R | "closed"> {
  focusTile(tabOfPane(paneId)?.id ?? tabId, paneId);
  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const result = attempt();
    if (result !== "closed" || Date.now() - started >= timeoutMs) return result;
  }
}
