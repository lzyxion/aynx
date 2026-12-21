/**
 * 지난 대화 줄의 앨범 — 앨범 하나에 줄 하나. 그 줄에 붙을 표식 · 보일 폴더 · 숨길 줄을 정하는 순수 규칙.
 * Codex · agy 프로듀서 대화의 기록 폴더는 서버 자리라, 보일 폴더는 Run 의 저장소로 바꾼다. 대화 제목은 서버 목록의 것(갈라 온 대화의 제목)이고,
 * 그것을 모를 때(대체 글)만 앨범 이름을 쓴다.
 * 작업자 · 검토자 대화는 Run 장부(고정 대화 id · 그 작업 자리)로만 가려 숨긴다.
 */
import { pathKey, type AgentConversation, type ConversationList } from "$lib/agent-sessions";
import { shownRunState } from "./model/run";
import type { RunSummary } from "./model/types";

export type AlbumMarkKind = "live" | "approval" | "paused" | "merge";

export interface AlbumMark {
  kind: AlbumMarkKind;
  /** 승인 대기 수 — 그 밖은 0 */
  n: number;
}

/** 표식이 붙는 줄 하나 — `mark` 가 `null` 이면 끝난 앨범(줄은 앨범 줄로 연다) */
export interface AlbumRow {
  runId: string;
  repo: string;
  mark: AlbumMark | null;
  /** 서버가 적은 프로듀서 대화인가(아니면 앨범 뒤 채팅 대화) */
  producer: boolean;
}

/** 열린 타일이 아는 앨범 대화 — 프로듀서 잎(`runId` · `conv`)과 채팅 타일(`conv` · 앨범 구간) */
export interface TileAlbumConvs {
  conv: string | null;
  /** 프로듀서 잎의 앨범 */
  runId: string | null;
  segments: readonly { runId: string; conv: string }[];
}

type Summary = Pick<RunSummary, "runId" | "name" | "state" | "repo" | "updatedAt" | "hold" | "worktreesLeft" | "previousState" | "producerConvs" | "chatConvs" | "merged" | "discarded" | "approvalsPending" | "workerConvs" | "workerDirs">;

export function albumMarkOf(r: Summary): AlbumMark | null {
  const state = shownRunState(r.state, r.previousState ?? null);
  const active = state === "running" || state === "paused" || state === "stopping";
  const n = r.approvalsPending ?? 0;
  if (active && n > 0) return { kind: "approval", n };
  if (active) return { kind: state !== "paused" && !r.hold ? "live" : "paused", n: 0 };
  // 병합했거나(앱이 한 병합) 버렸거나 정리가 끝나면(작업 폴더 0) 표식이 없다
  if (r.merged || r.discarded || (r.worktreesLeft ?? 0) === 0) return null;
  return { kind: state === "done" ? "merge" : "paused", n: 0 };
}

const lower = (s: string) => s.toLowerCase();

export interface AlbumConvos {
  list: ConversationList | null;
  /** 대화 id(소문자) → 앨범 줄 */
  rows: Map<string, AlbumRow>;
}

/**
 * 앨범마다 보일 대화 = 그 앨범을 지금 이어 가는 타일의 대화, 없으면 서버가 마지막에 적은 앨범 뒤 채팅 대화(`chatConvs`) · 프로듀서 대화.
 * 같은 앨범의 다른 대화(갈라지기 전 프로듀서 대화 · 지난 구간)는 숨긴다. 출발 대화는 이 목록에 없어 그대로 남는다.
 */
export function albumConvos(list: ConversationList | null, runs: readonly Summary[], tiles: readonly TileAlbumConvs[]): AlbumConvos {
  const rows = new Map<string, AlbumRow>();
  if (!list) return { list, rows };
  const byRun = new Map(runs.map((r) => [r.runId, r]));
  const current = new Map<string, string>();
  const known = new Map<string, Set<string>>();
  const note = (runId: string, conv: string) => {
    if (!byRun.has(runId)) return;
    const set = known.get(runId) ?? new Set<string>();
    set.add(lower(conv));
    known.set(runId, set);
  };
  for (const tile of tiles) {
    for (const seg of tile.segments) note(seg.runId, seg.conv);
    if (!tile.conv) continue;
    if (tile.runId) {
      current.set(tile.runId, lower(tile.conv));
      note(tile.runId, tile.conv);
    }
  }
  // 채팅 타일은 마지막 구간의 앨범을 잇는다 — 프로듀서 잎이 먼저다
  for (const tile of tiles) {
    const last = tile.segments.at(-1);
    if (tile.runId || !tile.conv || !last || !byRun.has(last.runId) || current.has(last.runId)) continue;
    current.set(last.runId, lower(tile.conv));
    note(last.runId, tile.conv);
  }
  for (const r of runs) for (const c of [...(r.producerConvs ?? []), ...(r.chatConvs ?? [])]) note(r.runId, c);

  const hidden = new Set<string>();
  const workerDirs = new Set<string>();
  for (const r of runs) {
    for (const c of r.workerConvs ?? []) hidden.add(lower(c));
    for (const d of r.workerDirs ?? []) workerDirs.add(pathKey(d));
  }
  const shownBy = new Map<string, Summary>();
  for (const [runId, convs] of known) {
    const r = byRun.get(runId)!;
    const shown = current.get(runId) ?? (r.chatConvs ?? []).map(lower).at(-1) ?? (r.producerConvs ?? []).map(lower).at(-1) ?? [...convs].at(-1)!;
    for (const c of convs) if (c !== shown) hidden.add(c);
    const prev = shownBy.get(shown);
    // 한 대화가 둘 이상의 앨범을 이으면 표식이 있는 것 · 최근 것
    if (!prev || rank(r) > rank(prev)) shownBy.set(shown, r);
  }
  for (const [conv, r] of shownBy) {
    hidden.delete(conv);
    rows.set(conv, { runId: r.runId, repo: r.repo, mark: albumMarkOf(r), producer: (r.producerConvs ?? []).some((c) => lower(c) === conv) });
  }

  const named = (s: AgentConversation): AgentConversation => {
    const row = rows.get(lower(s.id));
    const name = row ? byRun.get(row.runId)?.name?.trim() : "";
    return row && name && s.titleSource === "fallback" ? { ...s, title: name } : s;
  };
  const moved: AgentConversation[] = [];
  const keep = (s: AgentConversation): boolean => {
    const id = lower(s.id);
    if (hidden.has(id) || (s.cwd && workerDirs.has(pathKey(s.cwd)))) return false;
    const row = rows.get(id);
    if (!row || !row.repo || pathKey(s.cwd) === pathKey(row.repo)) return true;
    moved.push({ ...s, cwd: row.repo, cwdExists: true });
    return false;
  };
  const groups = list.groups.map((g) => ({ ...g, sessions: g.sessions.filter(keep).map(named) }));
  const others = [...list.others.filter(keep), ...moved].map(named);
  return { list: { ...list, groups, others }, rows };
}

function rank(r: Summary): number {
  return (albumMarkOf(r) ? 1e15 : 0) + r.updatedAt;
}

/** 앨범 대화(프로듀서 · 앨범 뒤 채팅)의 앨범 이름 — 서버 제목이 대체 글일 때 머리줄이 쓴다 */
export function albumNameOfConv(conv: string | null, runs: readonly Pick<RunSummary, "name" | "producerConvs" | "chatConvs">[]): string | null {
  if (!conv) return null;
  const want = lower(conv);
  const r = runs.find((x) => [...(x.producerConvs ?? []), ...(x.chatConvs ?? [])].some((c) => lower(c) === want));
  return r?.name?.trim() || null;
}

export type SwarmDeleteBlocker = "active" | "unsettled" | "worktrees";

export interface SwarmDeleteInfo {
  runs: Summary[];
  blocker: SwarmDeleteBlocker | null;
  /** 함께 삭제될 고유 워커 · 검토자 대화 수 */
  workerCount: number;
}

/** 이 대화 id 에 연결된 모든 스웜(`producerConvs` · `chatConvs`). */
export function linkedRunsOfConv(conv: string, runs: readonly Summary[]): Summary[] {
  const want = lower(conv);
  return runs.filter((r) => [...(r.producerConvs ?? []), ...(r.chatConvs ?? [])].some((c) => lower(c) === want));
}

/**
 * 지난 대화 삭제 시 연결된 스웜의 삭제 가능 여부와 함께 지워질 워커 대화 수.
 * 실제 삭제 직전 서버(`orchestration_delete_targets`)도 같은 조건을 다시 판정한다.
 */
export function swarmDeleteInfo(conv: string, runs: readonly Summary[]): SwarmDeleteInfo {
  const linked = linkedRunsOfConv(conv, runs);
  if (linked.length === 0) return { runs: [], blocker: null, workerCount: 0 };
  let blocker: SwarmDeleteBlocker | null = null;
  const workers = new Set<string>();
  const self = lower(conv);
  for (const r of linked) {
    const state = shownRunState(r.state, r.previousState ?? null);
    if (state === "running" || state === "paused" || state === "stopping") {
      blocker = "active";
    } else if (blocker !== "active" && !r.merged && !r.discarded) {
      blocker = "unsettled";
    } else if (blocker === null && (r.worktreesLeft ?? 0) > 0) {
      blocker = "worktrees";
    }
    for (const w of r.workerConvs ?? []) {
      const id = lower(w);
      if (id && id !== self) workers.add(id);
    }
  }
  return { runs: linked, blocker, workerCount: workers.size };
}
