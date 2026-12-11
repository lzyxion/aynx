import { listen } from "../ipc";
import { noteAutoRefusal, refreshPendingPlans } from "$lib/app/pending-plans.svelte.js";

/**
 * 자동 승인의 창 쪽 몫 — 판정은 세션 서버(`server/auto_approve.rs`)가 한다(docs/log/2026-09-10-auto-approval.md).
 * 창은 거부 사유를 받아 타일 안 검토 카드에 적기만 한다.
 */

let started = false;

/** 메인 창에서만 부른다 — 분리 창까지 들으면 거부 사유가 창 수만큼 적힌다. */
export function startAutoApprove(): void {
  if (started) return;
  started = true;
  void listen<{ operationId?: string; reason?: string }>("operation-auto-refused", (e) => {
    const { operationId, reason } = e.payload ?? {};
    if (operationId && reason) noteAutoRefusal(operationId, reason);
    void refreshPendingPlans();
  }).catch(() => {});
}
