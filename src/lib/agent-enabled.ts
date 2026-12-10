// 에이전트 사용/끔 — 설정 `[ai] disabled_agents`(끈 id 목록). 끈 에이전트는 새로 띄우거나 고르는 자리에서만 빠진다 —
// 설치된 훅 · 대화 기록 · 이미 열린 타일 등은 그대로라 다시 켜면 원래대로 돌아온다.

/** 설정 파일에 글자 그대로 남는 id */
export const KNOWN_AGENTS: readonly string[] = ["claude", "codex", "agy"];

/** 사용량 · 한도를 내는 에이전트 */
export const USAGE_AGENTS: readonly string[] = ["claude", "codex", "agy"];

export function agentEnabled(id: string, disabled: readonly string[] | null | undefined): boolean {
  return !(disabled ?? []).includes(id);
}

export function withoutDisabled<T>(
  list: readonly T[],
  idOf: (item: T) => string,
  disabled: readonly string[] | null | undefined,
): T[] {
  return list.filter((item) => agentEnabled(idOf(item), disabled));
}

export function allAgentsDisabled(disabled: readonly string[] | null | undefined, ids: readonly string[] = KNOWN_AGENTS): boolean {
  return ids.every((id) => !agentEnabled(id, disabled));
}

/** 모르는 id 는 뒤에 남긴다 — 새 버전의 에이전트를 끈 파일을 옛 버전이 저장해도 값이 살아 있게. */
export function toggleDisabled(disabled: readonly string[] | null | undefined, id: string, on: boolean): string[] {
  const set = new Set(disabled ?? []);
  if (on) set.delete(id);
  else set.add(id);
  const rank = (x: string) => {
    const i = KNOWN_AGENTS.indexOf(x);
    return i < 0 ? KNOWN_AGENTS.length : i;
  };
  return [...set].map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map((e) => e.x);
}

/** 설정 › AI 에이전트의 줄 목록 — 여러 출처(훅 대상 · 추가 인자 대상 · 감지된 CLI)를 앞선 출처의 이름으로 하나씩, 알려진 순서 먼저 */
export function mergeAgents(sources: readonly (readonly { id: string; display: string }[])[]): { id: string; display: string }[] {
  const seen = new Map<string, string>();
  for (const list of sources) for (const x of list) if (!seen.has(x.id)) seen.set(x.id, x.display);
  const rank = (id: string) => {
    const i = KNOWN_AGENTS.indexOf(id);
    return i < 0 ? KNOWN_AGENTS.length : i;
  };
  return [...seen].map(([id, display]) => ({ id, display })).sort((a, b) => rank(a.id) - rank(b.id));
}
