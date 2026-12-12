// 원격 AI 터미널이 다시 붙은 뒤의 알림 하나(전문 11) — 끊기면 서버가 그 타일 토큰을 거두므로 끊기기 전에 떠 있던 CLI 는
// Aynx 세션 도구를 잃는다. 앱은 PTY 에 쓰지 않으니 다시 띄우라고 알리기만 한다.

export type RemoteToolsAgent = "claude" | "codex";

/** 끊기는 순간에 잰다 — 원격 타일에 살아 있던 claude · codex 만(agy 는 원격에 없다). */
export function liveRemoteAgent(paneKind: string, live: boolean, agent: string | null): RemoteToolsAgent | null {
  if (paneKind !== "ssh" || !live) return null;
  return agent === "claude" || agent === "codex" ? agent : null;
}

/** 타일에서 마지막으로 본 원격 CLI — 사라진 때(`goneAt`)를 함께 적는다 */
export interface RemoteAgentSeen {
  agent: RemoteToolsAgent;
  goneAt: number | null;
}

/** 끊김 처리가 이만큼 늦게 와도 그 CLI 를 끊긴 때의 것으로 본다 */
export const DROP_GRACE_MS = 3000;

export function trackRemoteAgent(prev: RemoteAgentSeen | null, now: RemoteToolsAgent | null, at: number): RemoteAgentSeen | null {
  if (now) return { agent: now, goneAt: null };
  if (prev && prev.goneAt === null) return { ...prev, goneAt: at };
  return prev;
}

/**
 * 끊긴 순간의 CLI. 서버가 스트림을 닫으며 에이전트 항목부터 지워, 끊김 처리 때는 판정이 이미 비어 있는 일이 흔하다(실기 12-12) —
 * 그래서 방금 사라진 CLI 도 받는다. 아직 사라짐을 못 본 기록(`goneAt` 없음)도 같은 까닭으로 받는다.
 */
export function agentAtDrop(now: RemoteToolsAgent | null, seen: RemoteAgentSeen | null, at: number): RemoteToolsAgent | null {
  if (now) return now;
  if (seen && (seen.goneAt === null || at - seen.goneAt <= DROP_GRACE_MS)) return seen.agent;
  return null;
}

/**
 * 다시 붙은 열기가 세션 도구를 실었을 때만 — 싣지 않은 타일(설정 끔 · 파일 실패)에는 켜질 것이 없다.
 * 다시 띄우면 켜지는 것은 심이 있는 호스트(에이전트 활성화)뿐이다 — 아니면 잃었다고만 알리고 스위치를 가리킨다.
 */
export function remoteToolsNotice(
  was: RemoteToolsAgent | null,
  sessionTools: boolean | undefined,
  onRestart: boolean | undefined,
  host: string,
  tr: (key: "pane.notice.remote_tools" | "pane.notice.remote_tools_lost", vars: { host: string; agent: string }) => string,
): string | null {
  if (!was || sessionTools !== true) return null;
  return tr(onRestart === true ? "pane.notice.remote_tools" : "pane.notice.remote_tools_lost", { host, agent: was });
}
