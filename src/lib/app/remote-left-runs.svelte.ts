import { agentSessionsRemoteLeft } from "$lib/context";
import type { AgentConversation } from "$lib/agent-sessions";
import { isRemoteConversation } from "$lib/remote-conversations";

/**
 * 원격에 남은 채팅 실행의 대화 — 채팅 타일을 닫아도 원격에서 이어 가는 턴(장부만 읽는다 · 원격에 묻지 않는다).
 * 지난 대화 목록은 이 대화를 "밖에서 열림"으로 막지 않고 "원격에서 실행 중"으로 보인다. 최근에 쓰인 것은 그 실행이다.
 */

/** 별칭(소문자) → `agent:id`(소문자) */
const left = $state<Record<string, string[]>>({});
const seqs: Record<string, number> = {};

const keyOf = (alias: string) => alias.trim().toLowerCase();
const convKey = (agent: string, id: string) => `${agent}:${id.toLowerCase()}`;

export async function refreshRemoteLeftRuns(alias: string): Promise<void> {
  const k = keyOf(alias);
  const mine = (seqs[k] = (seqs[k] ?? 0) + 1);
  try {
    const rows = await agentSessionsRemoteLeft(alias);
    if (seqs[k] === mine) left[k] = rows.map((r) => convKey(r.agent, r.id));
  } catch {
    // 장부를 못 읽으면 표지 없이 — 목록은 평소 판정대로
  }
}

export function remoteRunLeft(s: AgentConversation): boolean {
  if (!isRemoteConversation(s)) return false;
  return left[keyOf(s.host)]?.includes(convKey(s.agent, s.id)) ?? false;
}
