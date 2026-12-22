// 모바일 위 띠 · 고르기 화면의 라벨 — 순수 모듈. 이름은 데스크톱 탭 바와 같은 출처(`app/titles` 의 `displayName`)를 받아 나누기만 한다.

import type { AgentStatus } from "$lib/agent-status";
import type { Key } from "$lib/i18n/keys";
import type { PaneView } from "$lib/mirror/snapshot";
import { projectTail } from "$lib/projects";

export interface TileParts {
  name: string;
  sub: string;
}

/** 덧말은 워크트리(브랜치 · 모르면 폴더 이름)가 폴더 꼬리보다 앞 — 좁으면 뒤부터 잘린다 */
export function tileParts(
  name: string,
  view: PaneView | null | undefined,
  worktree: string | null = view?.place ? (view.place.branch ?? projectTail(view.place.path)) : null,
): TileParts {
  const parts = name
    .trim()
    .split(" · ")
    .map((p) => p.trim())
    .filter((p) => p !== "");
  for (const word of [worktree?.trim(), view?.folder?.trim()]) if (word && !parts.includes(word)) parts.push(word);
  return { name: parts[0] ?? "", sub: parts.slice(1).join(" · ") };
}

export function tileLabel(name: string, view: PaneView | null | undefined, worktree?: string | null): string {
  const { name: head, sub } = tileParts(name, view, worktree);
  return sub ? `${head} · ${sub}` : head;
}

export function positionChip(tabIndex: number, tileIndex: number, tileCount: number): string {
  if (tabIndex < 1) return "";
  if (tileCount <= 1 || tileIndex < 1) return `${tabIndex}`;
  return `${tabIndex} · ${tileIndex}/${tileCount}`;
}

export const AGENT_LABEL: Record<AgentStatus, Key> = {
  running: "app.mobile.agent.running",
  permission: "app.mobile.agent.permission",
  finished: "app.mobile.agent.finished",
};

/** 급한 차례 — 권한 > 안 본 끝 > 도는 중 */
const URGENCY: readonly AgentStatus[] = ["permission", "finished", "running"];

/** 작을수록 급하다 — 상태가 없으면 맨 뒤 */
export function urgencyOf(s: AgentStatus | null | undefined): number {
  const i = s ? URGENCY.indexOf(s) : -1;
  return i < 0 ? URGENCY.length : i;
}

export function mostUrgentAgent(states: Iterable<AgentStatus | null | undefined>): AgentStatus | null {
  let best = URGENCY.length;
  for (const s of states) best = Math.min(best, urgencyOf(s));
  return URGENCY[best] ?? null;
}

/** 사람을 기다리는 상태 — 도는 중은 늘 켜져 있게 되므로 세지 않는다 */
export type WaitingAgent = Exclude<AgentStatus, "running">;

const waiting = (s: AgentStatus | null | undefined): WaitingAgent | null => (s === "permission" || s === "finished" ? s : null);

/** 이보다 많으면 점 대신 숫자(`2 · 1/6`) */
export const MAX_TILE_DOTS = 5;

export interface PillMarks {
  /** 이 탭의 타일마다 하나 — 타일이 하나이거나 너무 많으면 `null` */
  dots: { id: string; current: boolean; waiting: WaitingAgent | null }[] | null;
  /** 점 줄에 나타나지 않는 타일 가운데 가장 급한 것 */
  elsewhere: WaitingAgent | null;
}

/** 위 띠 알약의 위치 칩 — `ids` = 지금 탭의 타일 · `others` = 다른 탭의 타일 */
export function pillMarks(
  ids: readonly string[],
  currentId: string | null,
  others: readonly string[],
  agentOf: (paneId: string) => AgentStatus | null | undefined,
): PillMarks {
  const dotted = ids.length > 1 && ids.length <= MAX_TILE_DOTS;
  const hidden = dotted ? others : [...ids.filter((id) => id !== currentId), ...others];
  return {
    dots: dotted ? ids.map((id) => ({ id, current: id === currentId, waiting: id === currentId ? null : waiting(agentOf(id)) })) : null,
    elsewhere: waiting(mostUrgentAgent(hidden.map((id) => waiting(agentOf(id))))),
  };
}

export interface WorkspaceChip {
  id: string;
  name: string;
  tabs: number;
  cold: boolean;
  agent: AgentStatus | null;
  selected: boolean;
}

export function workspaceChips(
  rows: readonly { id: string; name: string; cold?: boolean; tabCount?: number }[],
  tabs: readonly { workspaceId?: string; paneIds: readonly string[] }[],
  agentOf: (paneId: string) => AgentStatus | null | undefined,
  browsing: string | null,
): WorkspaceChip[] {
  return rows.map((w) => {
    const own = w.cold ? [] : tabs.filter((tab) => tab.workspaceId === w.id);
    return {
      id: w.id,
      name: w.name,
      tabs: w.cold ? (w.tabCount ?? 0) : own.length,
      cold: !!w.cold,
      agent: mostUrgentAgent(own.flatMap((tab) => tab.paneIds.map(agentOf))),
      selected: w.id === browsing,
    };
  });
}
