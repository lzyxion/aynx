import type { AgentStatus } from "$lib/agent-status";

/**
 * 기기 껍데기 앱의 상시 알림에 붙는 AI 타일 수(`remote/polyfill.js` 의 앱 껍데기 절이 `__AYNX_DEVICE__.activity` 를 건다).
 * 숫자만 넘긴다 — 타일 이름 · 대화 글은 이음매를 건너지 않는다(잠금 화면에 보이는 알림이다).
 */

export type ActivityPhase = "running" | "permission" | null;

export interface DeviceActivity {
  running: number;
  waiting: number;
}

/** 타일의 상태 점을 그대로 따른다(터미널 모양 AI 타일 · 채팅 타일) — 수가 탭의 점과 어긋나지 않게. `finished` 는 끝난 턴이다 */
export function activityPhase(status: AgentStatus | null): ActivityPhase {
  return status === "running" || status === "permission" ? status : null;
}

export function countActivity(phases: Iterable<ActivityPhase>): DeviceActivity {
  let running = 0;
  let waiting = 0;
  for (const p of phases) {
    if (p === "running") running++;
    else if (p === "permission") waiting++;
  }
  return { running, waiting };
}

/** 이음매가 없으면(브라우저로 연 원격 창 · 메인 PC 창) `null` */
export function deviceActivitySeam(): ((running: number, waiting: number) => void) | null {
  const d = (globalThis as unknown as { __AYNX_DEVICE__?: { activity?: unknown } }).__AYNX_DEVICE__;
  const fn = d?.activity;
  return typeof fn === "function" ? (fn as (running: number, waiting: number) => void) : null;
}
