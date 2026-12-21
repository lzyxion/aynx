/** 적는 곳은 이 창의 `localStorage` 하나 — 보는 사람의 편의다(잃어도 순서만 달라진다). 실제로 연 워크트리만 줄이 된다 */
import { pathKey } from "$lib/agent-sessions";

export const RECENT_OPENS_KEY = "aynx:projects:recentOpens";
export const RECENT_OPENS_CAP = 30;

export interface RecentOpen {
  projectId: string;
  /** `null` 이면 프로젝트의 주 폴더 */
  worktree: string | null;
  label: string | null;
  at: number;
}

export type OpenKeyOf = (projectId: string, path: string) => string;

const plainKey: OpenKeyOf = (_id, path) => pathKey(path);

function sameOpen(a: RecentOpen, b: RecentOpen, keyOf: OpenKeyOf): boolean {
  if (a.projectId !== b.projectId) return false;
  if (a.worktree === null || b.worktree === null) return a.worktree === b.worktree;
  return keyOf(a.projectId, a.worktree) === keyOf(b.projectId, b.worktree);
}

function normalize(list: readonly RecentOpen[], keyOf: OpenKeyOf): RecentOpen[] {
  const out: RecentOpen[] = [];
  for (const e of [...list].sort((a, b) => b.at - a.at)) {
    if (out.some((o) => sameOpen(o, e, keyOf))) continue;
    out.push(e);
    if (out.length >= RECENT_OPENS_CAP) break;
  }
  return out;
}

export function parseRecentOpens(raw: string | null): RecentOpen[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: RecentOpen[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.projectId !== "string" || o.projectId === "") continue;
    if (typeof o.at !== "number" || !Number.isFinite(o.at)) continue;
    const worktree = typeof o.worktree === "string" && o.worktree.trim() !== "" ? o.worktree : null;
    const label = worktree !== null && typeof o.label === "string" && o.label.trim() !== "" ? o.label : null;
    out.push({ projectId: o.projectId, worktree, label, at: o.at });
  }
  return normalize(out, plainKey);
}

export function recordOpen(list: readonly RecentOpen[], entry: RecentOpen, keyOf: OpenKeyOf = plainKey): RecentOpen[] {
  return normalize([entry, ...list.filter((e) => !sameOpen(e, entry, keyOf))], keyOf);
}

export function forgetOpen(
  list: readonly RecentOpen[],
  projectId: string,
  worktree: string,
  keyOf: OpenKeyOf = plainKey,
): RecentOpen[] {
  const probe: RecentOpen = { projectId, worktree, label: null, at: 0 };
  return list.filter((e) => !sameOpen(e, probe, keyOf));
}

export function projectOpenedAt(list: readonly RecentOpen[], projectId: string): number | null {
  let best: number | null = null;
  for (const e of list) if (e.projectId === projectId && e.worktree === null && (best === null || e.at > best)) best = e.at;
  return best;
}
