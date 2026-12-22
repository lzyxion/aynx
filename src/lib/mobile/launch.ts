// 폰의 "새 탭에 열기" 시트 · 둘러보기 화면의 재료 — 순수 모듈. 목록은 데스크톱 독(`DockLaunch`)과 같은 출처를 부르는 쪽이 넘긴다.

import type { AgentStatus } from "$lib/agent-status";
import { worktreeDotKey, type DockFolder, type ProjectDots } from "$lib/dock-dots";
import { mostUrgentAgent, urgencyOf } from "$lib/mobile/labels";
import { projectTail } from "$lib/projects";
import { chatTileCli, launchFormFor, type AiLaunchForm } from "$lib/ai-launch-pick";

export type MobileBrowseKind = "projects" | "hosts" | "db";

/** 데스크톱 런처 독(`LAUNCHER_SEGMENTS`)과 같은 순서 */
export const MOBILE_BROWSE_KINDS: readonly MobileBrowseKind[] = ["projects", "hosts", "db"];

export type LaunchItem =
  | { kind: "shell"; key: string; shellId: string | null; name: string }
  | { kind: "ai"; key: string; id: string; command: string; name: string }
  | { kind: "localfs"; key: "localfs"; name: string }
  | { kind: "web"; key: "web"; name: string };

export interface LaunchInput {
  /** 감지가 비면 `null` — 셸을 정하지 않고 연다 */
  shellId: string | null;
  shellName: string;
  ai: readonly { id: string; command: string; name: string }[];
  filesName: string;
  webName: string;
}

export function launchItems(input: LaunchInput): LaunchItem[] {
  const out: LaunchItem[] = [{ kind: "shell", key: "shell", shellId: input.shellId, name: input.shellName }];
  const seen = new Set<string>();
  for (const a of input.ai) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push({ kind: "ai", key: `ai:${a.id}`, id: a.id, command: a.command, name: a.name });
  }
  out.push({ kind: "localfs", key: "localfs", name: input.filesName });
  // 원격 창은 빈 브라우저 타일만 연다(`mirror/request.ts` 의 `paneShape`) — 주소는 열린 뒤 타일에서 넣는다
  out.push({ kind: "web", key: "web", name: input.webName });
  return out;
}

export function sheetAiForm(id: string, chatOn: boolean, pref: AiLaunchForm): AiLaunchForm {
  return launchFormFor(chatOn && chatTileCli(id), pref);
}

export const RECENT_ROWS = 3;

export interface LeafLike {
  kind: string;
  alias?: string;
  adhoc?: unknown;
}

/** 소문자 · 빠른 접속 타일은 뺀다 */
export function openAliases(leaves: Iterable<LeafLike>): Set<string> {
  const out = new Set<string>();
  for (const p of leaves) {
    if (p.kind !== "ssh" || p.adhoc) continue;
    const a = p.alias?.trim().toLowerCase();
    if (a) out.add(a);
  }
  return out;
}

export interface RecentHostRow {
  name: string;
  connected: boolean;
  at: number | null;
}

/** `recent` 는 이미 늦은 순으로 고른 호스트(`recentHosts`) */
export function recentHostRows(
  recent: readonly { name: string }[],
  lastOk: (alias: string) => number | null,
  open: ReadonlySet<string>,
  limit = RECENT_ROWS,
): RecentHostRow[] {
  return recent.slice(0, limit).map((h) => ({ name: h.name, connected: open.has(h.name.toLowerCase()), at: lastOk(h.name) }));
}

export function recentProjectIds(
  opens: readonly { projectId: string; at: number }[],
  known: ReadonlySet<string>,
  limit = RECENT_ROWS,
): { id: string; at: number }[] {
  const out: { id: string; at: number }[] = [];
  const seen = new Set<string>();
  for (const o of [...opens].sort((a, b) => b.at - a.at)) {
    if (seen.has(o.projectId) || !known.has(o.projectId)) continue;
    seen.add(o.projectId);
    out.push({ id: o.projectId, at: o.at });
    if (out.length >= limit) break;
  }
  return out;
}

export interface WorktreeMark {
  /** 브랜치(워크트리는 모르면 폴더 이름) — 브랜치를 모르는 본 폴더는 `null` */
  name: string | null;
  tail: string;
  open: boolean;
  agent: AgentStatus | null;
}

/** 한 프로젝트에서 열려 있거나 AI 가 있는 워크트리 — 판정은 데스크톱 독의 것(`projectDots` · `projectMarkers`)을 받아 폴더마다 모으기만 한다 */
export function worktreeMarks(
  projectId: string,
  folders: readonly DockFolder[],
  dots: Pick<ProjectDots, "worktree" | "main">,
  isOpen: (path: string) => boolean,
  keyOf: (path: string) => string,
): WorktreeMark[] {
  const by = new Map<string, WorktreeMark>();
  for (const f of folders) {
    if (f.projectId !== projectId) continue;
    const key = keyOf(f.path);
    const cur = by.get(key) ?? { name: null, tail: projectTail(f.path), open: isOpen(f.path), agent: null };
    const dot = f.worktree === null ? dots.main[projectId] : dots.worktree[worktreeDotKey(projectId, f.worktree)];
    cur.agent = mostUrgentAgent([cur.agent, dot?.state]);
    if (!f.main || (f.worktree !== null && f.label !== projectTail(f.path))) cur.name ??= f.label;
    by.set(key, cur);
  }
  return [...by.values()].filter((m) => m.open || m.agent !== null);
}

/** 접힌 줄의 부제 — 가장 급한 워크트리 하나와 나머지 수. 브랜치를 모르는 본 폴더 하나뿐이면 `null`(원래 부제를 쓴다) */
export function worktreeSummary(marks: readonly WorktreeMark[]): { name: string; more: number } | null {
  const top = [...marks].sort((a, b) => urgencyOf(a.agent) - urgencyOf(b.agent))[0];
  if (!top || (top.name === null && marks.length === 1)) return null;
  return { name: top.name ?? top.tail, more: marks.length - 1 };
}

/** 원격 창이 지금 보는 워크스페이스에 열린 탭이 있으면 그 탭을 겨눌 수 있다. */
export function sheetHereBlock(at: {
  target: string | null;
  current: string | null;
  hasTab: boolean;
}): "none" | null {
  if (!at.hasTab || at.current === null || (at.target !== null && at.target !== at.current)) return "none";
  return null;
}
