import { agentHooksTargets, type AgentHooksTarget } from "$lib/context";
import { remoteCapable } from "$lib/session";

/** 에이전트 훅 표(Rust `agent_hooks::TARGETS`) — 화면은 에이전트를 손으로 적지 않고 이 목록을 돌며 그린다 */

let targets = $state<AgentHooksTarget[]>([]);
let pending: Promise<void> | null = null;

export function hookTargets(): AgentHooksTarget[] {
  return targets;
}

/** 원격 훅 설치 · 제거 · 다시 설치 안내의 대상 — agy 훅은 로컬만이다 */
export function remoteHookTargets(): AgentHooksTarget[] {
  return targets.filter(remoteCapable);
}

/** 표는 빌드마다 고정이라 한 번만 읽는다 — 빈 목록이면 다음 부름에서 다시 */
export function loadHookTargets(): Promise<void> {
  if (targets.length > 0) return Promise.resolve();
  pending ??= agentHooksTargets().then((list) => {
    targets = list;
    pending = null;
  });
  return pending;
}
