import type { AgentStatus } from "$lib/agent-status";
import type { PaneStatus } from "$lib/shell-integration";
import type { PaneSpec } from "$lib/session";

/** 닫으면 멈추는 일을 하는 타일인가 — 닫기 물음(`app/working-tiles`)의 규칙 */
export interface TileWorkInput {
  kind: PaneSpec["kind"];
  chatBusy: boolean;
  /** `isLiveAgentPane` — AI CLI 가 살아 있는 터미널 */
  agentLive: boolean;
  agent: AgentStatus | null;
  /** OSC 133 — `null` 은 셸 통합이 없어 모른다(쉬는 중으로 본다) */
  shell: PaneStatus | null;
}

export function tileWorking(i: TileWorkInput): boolean {
  if (i.kind === "chat") return i.chatBusy;
  if (i.kind !== "local" && i.kind !== "ssh") return false;
  // 셸에게 AI CLI 는 늘 "도는 명령"이다 — 셸 상태로 보면 쉬는 AI 타일도 묻는다
  if (i.agentLive) return i.agent === "running" || i.agent === "permission";
  return i.shell === "running";
}
