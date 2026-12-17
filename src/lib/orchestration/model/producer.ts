/**
 * 프로듀서 채팅의 순수 층. 도구 줄은 채팅 타일과 같은 줄 묶기(`tool-fold.ts`)를 쓰고, 여기는 Aynx 도구의 사람 말만 짓는다.
 * 도구 입력은 agy 의 서버 · 도구 이름, `wait_run` 의 `attemptIds`, `update_task` 의 `state` 말고는 읽지 않는다.
 */

import type { ProducerAlbum, ProducerLife, ProducerQueueView, QueueState } from "../producer-api";
import type { RunAdoptable } from "./types";

/** 서버 `TILE_TOOLS` + 조정자 도구 — 사람 말 열쇠(`orch.producer.tool.*`)가 있는 것 */
export const COORD_TOOLS = [
  "adopt_run",
  "get_run",
  "create_task",
  "update_task",
  "wait_run",
  "spawn_worker",
  "stop_worker",
  "send_prompt",
  "read_worker",
  "post_board",
  "read_board",
  "get_diff",
  "complete_run",
] as const;
export type CoordTool = (typeof COORD_TOOLS)[number];

export function isCoordTool(base: string): base is CoordTool {
  return (COORD_TOOLS as readonly string[]).includes(base);
}

/** Aynx 세션 서버 이름 — `aynx-sessions` · `-dev` · agy 턴마다 붙는 `-<hex>` · Codex 코드 모드 별칭 `aynx_sessions_dev` */
export function isAynxServer(server: string): boolean {
  return /^aynx[-_]sessions(?:[-_]|$)/.test(server);
}

const MCP_WORD = /^[A-Za-z0-9_-]{1,80}$/;
const AGY_MCP_CALL = "call_mcp_tool";
/** agy 가 실시간으로 싣는 MCP 제목(1.5.30 실측) — 서버 이름이 없다 */
const AGY_LIVE_TITLE = /^MCP Tool ([A-Za-z0-9_-]+)$/;

/**
 * agy 는 MCP 호출을 `call_mcp_tool` 하나로 보낸다 — 인자(`ServerName` · `ToolName`)나 `서버.도구` 꼴 제목이 있으면 `mcp__서버__도구` 로 푼다.
 * 실시간 제목 `MCP Tool <도구>` 는 서버가 없어 Aynx 조율 도구일 때만 Aynx 로 본다(프로듀서 대화 표시 전용). 풀 수 없으면 `null`(이름 그대로 남는다).
 */
export function agyMcpName(tool: { name: string; summary: string; input: string | null }): string | null {
  if (tool.name !== AGY_MCP_CALL) return null;
  let server: unknown = null;
  let name: unknown = null;
  try {
    const v: unknown = tool.input ? JSON.parse(tool.input) : null;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      server = o.ServerName ?? o.server;
      name = o.ToolName ?? o.tool;
    }
  } catch {
    /* 입력이 JSON 이 아니다 — 제목을 본다 */
  }
  if (typeof server !== "string" || typeof name !== "string") {
    const title = tool.summary.trim();
    const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(title);
    const live = m ? null : AGY_LIVE_TITLE.exec(title);
    if (m) [, server, name] = m;
    else if (live && isCoordTool(live[1])) [server, name] = ["aynx-sessions", live[1]];
  }
  return typeof server === "string" && typeof name === "string" && MCP_WORD.test(server) && MCP_WORD.test(name) ? `mcp__${server}__${name}` : null;
}

const objOf = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** MCP 도구의 인자 — agy 기록은 `Arguments` · 실시간(서버가 푼 꼴)은 `arguments` 안. JSON 이 아니면 `null` */
function mcpArgs(input: string | null | undefined): Record<string, unknown> | null {
  if (!input) return null;
  try {
    const v = objOf(JSON.parse(input));
    return objOf(v?.Arguments) ?? objOf(v?.arguments) ?? v;
  } catch {
    return null;
  }
}

/** 기다리는 트랙을 찾는 재료 — 앨범 상세의 이 칸만 */
export interface TrackLookup {
  tasks: readonly { id: string; state?: string }[];
  attempts?: readonly { id: string; taskId: string }[] | null;
}

/**
 * `wait_run` 이 기다리는 트랙 번호(1부터) — `attemptIds` 칸만 읽는다. 그 칸이 없거나(입력이 비었거나 앨범 전체를 기다림)
 * 아무 시도도 찾지 못하면(방금 띄운 시도를 상세가 아직 모름) 진행 중 트랙 번호들이다
 */
export function waitTracks(input: string | null | undefined, d: TrackLookup | null): number[] {
  if (!d) return [];
  const ids = mcpArgs(input)?.attemptIds;
  const out: number[] = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const task = typeof id === "string" ? d.attempts?.find((a) => a.id === id)?.taskId : undefined;
    const i = task ? d.tasks.findIndex((x) => x.id === task) : -1;
    if (i >= 0 && !out.includes(i + 1)) out.push(i + 1);
  }
  return out.length > 0 ? out : d.tasks.flatMap((x, i) => (x.state === "active" ? [i + 1] : []));
}

export type UpdateTaskState = "accepted" | "rejected" | "cancelled";

/** `update_task` 가 바꾸는 상태 — `state` 칸만 읽는다. 없거나 모르는 낱말이면 `null`(트랙 고침) */
export function updateTaskState(input: string | null | undefined): UpdateTaskState | null {
  const s = mcpArgs(input)?.state;
  return s === "accepted" || s === "rejected" || s === "cancelled" ? s : null;
}

/** 숫자 끝 글자의 받침 — 2 · 4 · 5 · 9 만 받침이 없다(이 · 사 · 오 · 구) */
export function eulReul(n: number): "eul" | "reul" {
  return [2, 4, 5, 9].includes(Math.abs(n) % 10) ? "reul" : "eul";
}

/** 서버 `open` 도 같은 판정으로 `readOnly` 를 세운다 — 둘을 맞춘다 */
export function goneReadOnly(album: Pick<ProducerAlbum, "state" | "adoptable"> | null | undefined): boolean {
  return !!album && album.state === "orphaned" && !album.adoptable.restore;
}

export interface QueueRow {
  clientId: string;
  state: QueueState;
  /** 글과 첨부 이름이 모두 없으면 `null` */
  text: string | null;
  cancellable: boolean;
}

export function queueRows(view: ProducerQueueView | null | undefined, texts: Readonly<Record<string, string>>): QueueRow[] {
  if (!view) return [];
  return view.items
    .filter((q) => q.state === "queued" || q.state === "failed")
    .map((q) => ({
      clientId: q.clientId,
      state: q.state,
      text: [texts[q.clientId]?.trim(), ...(q.files ?? [])].filter(Boolean).join(" · ") || null,
      cancellable: q.state === "queued",
    }));
}

export function queueSummary(rows: readonly QueueRow[], held: boolean): { count: number; held: boolean; failed: number } {
  return { count: rows.length, held: held && rows.length > 0, failed: rows.filter((r) => r.state === "failed").length };
}

/** 잎을 떠나도 앨범 채팅은 산다 */
export function leafGoneAction(s: { remote: boolean; handoff: boolean; stillHere: boolean }): "keep" | "leave" {
  return s.stillHere ? "keep" : "leave";
}

export function producerOpenMode(tg: {
  conv: string | null;
  adoptRun?: string;
}): { kind: "resume"; conv: string } | { kind: "adopt"; run: string } {
  if (tg.conv) return { kind: "resume", conv: tg.conv };
  if (tg.adoptRun) return { kind: "adopt", run: tg.adoptRun };
  throw new Error("[missing-producer-target]");
}

export type ProducerActivity = "starting" | "responding" | "permission" | "waiting" | "rest" | "idle" | "ended" | "readOnly";

/**
 * 앨범이 돌아도 도는 아티스트 · 판정 · 통합이 없으면 기다릴 것이 없다(`rest`).
 * `album.busy` 가 없으면(목록 요약을 읽기 전) 기다리는 중으로 본다.
 */
export function producerActivity(s: {
  readOnly: boolean;
  life: ProducerLife | null;
  gone: boolean;
  status: string | null;
  sending: boolean;
  pending: number;
  album: (Pick<ProducerAlbum, "state"> & { busy?: boolean }) | null;
}): ProducerActivity {
  if (s.readOnly) return "readOnly";
  if (s.gone || s.life === "ended" || s.life === "exiting") return "ended";
  if (s.pending > 0) return "permission";
  if (s.status === "running") return "responding";
  if (s.sending || s.status === "starting") return "starting";
  if (s.album && s.album.state === "running") return s.album.busy === false ? "rest" : "waiting";
  return "idle";
}

export function albumBusy(r: { running: { write: number; judge: number }; taskStates?: Partial<Record<string, number>> | null }): boolean {
  return r.running.write + r.running.judge > 0 || (r.taskStates?.integrating ?? 0) > 0;
}

export function adoptKeepsPause(album: Pick<ProducerAlbum, "adoptable"> | null | undefined): boolean {
  return !!album && album.adoptable.restore && !album.adoptable.autoResume;
}

/** 서버 이어받기 판정과 같은 함수의 답이다 — 끝난 앨범의 채팅은 "기록만" 이다(이어받을 앨범이 없다) */
export function albumEnded(album: { adoptable: Pick<RunAdoptable, "why"> } | null | undefined): boolean {
  return album?.adoptable?.why === "ended";
}

export function restartableWhy(why: string | null | undefined): boolean {
  return why !== "closed" && why !== "close-all";
}

/** 서버 거절은 그대로다 — 화면이 먼저 까닭을 말할 뿐이다 */
export function producerSendClosed(s: { albumEnded: boolean; exitWhy: string | null; gone: string | null }): "albumEnded" | "closed" | null {
  if (s.albumEnded || s.exitWhy === "album-ended" || s.gone === "album-ended") return "albumEnded";
  if ((s.gone !== null && !restartableWhy(s.gone)) || (s.exitWhy !== null && !restartableWhy(s.exitWhy))) return "closed";
  return null;
}

/**
 * 앨범 시작 직후 CLI 가 대화 파일을 아직 쓰지 않았을 수 있다 — Claude 는 대화 id 를 미리 받아 뜨므로 첫 턴 전에도 이 읽기가 돈다.
 * 턴이 끝난 뒤 · 닫힌 채팅의 실패는 그대로 보인다.
 */
export function historyNotYet(s: { status: string; ended: number } | null | undefined): boolean {
  return !!s && s.status !== "stopped" && s.ended === 0;
}

// ── 앱이 깨움 ──

/** 접기의 알림 항목 낱말(`detail` = wakeId) */
export const WAKE_NOTE = "app-woken";

export interface WakeChip {
  no: string;
  what: string;
}

function shortId(id: string): string {
  const hex = id.split("-")[1] ?? id;
  return hex.slice(0, 8);
}

/** 서버 문장은 쓰지 않는다 — 그것은 모델에게 간 영어 고정 글이고 화면은 같은 재료로 따로 짓는다 */
export function wakeChips(
  items: readonly { what: string; taskId: string | null; attemptId: string | null }[],
  d: { tasks: readonly { id: string }[]; attempts?: readonly { id: string; taskId: string }[] | null } | null,
): WakeChip[] {
  return items.map((it) => {
    const task = it.taskId ?? d?.attempts?.find((a) => a.id === it.attemptId)?.taskId ?? null;
    const idx = task && d ? d.tasks.findIndex((x) => x.id === task) : -1;
    const no = idx >= 0 ? `#${idx + 1}` : task ? shortId(task) : it.attemptId ? shortId(it.attemptId) : "";
    return { no, what: it.what };
  });
}

/** 알약 글 조각 — `#n` 은 트랙 번호 말로 · 짧은 id(상세를 못 읽음)는 싣지 않는다 */
export function wakeChipTexts(chips: readonly WakeChip[], what: (w: string) => string, track: (n: number) => string): string[] {
  return chips.map((c) => {
    const n = /^#(\d+)$/.exec(c.no);
    return n ? `${track(Number(n[1]))} ${what(c.what)}` : what(c.what);
  });
}

export type WakeMark = { kind: "wake"; record: { wakeId: string; fromSeq: number; toSeq: number } } | { kind: "unrecorded" } | null;

/** 예약은 쓰기 직전이다 */
const WAKE_AT_SLACK = 5_000;

/**
 * 예약 기록 한 줄은 한 번만 쓴다 — 사람이 깨움 문장을 그대로 쳐도 그 기록은 앞의 진짜 깨움이 가져가 "앱 기록 없음" 이 된다.
 * 표시용일 뿐이다 — 권한 · 커서 · 셈과 무관하다.
 */
export function wakeMarks(
  items: readonly { role: string; at: number | null; wake?: { sha: string } | null }[],
  records: readonly { wakeId: string; chat: string; sha: string; fromSeq: number; toSeq: number; at: number }[],
  chat: string,
): WakeMark[] {
  const used = new Set<number>();
  return items.map((it) => {
    if (it.role !== "user" || !it.wake) return null;
    const i = records.findIndex(
      (r, k) => !used.has(k) && r.chat === chat && r.sha === it.wake?.sha && (it.at === null || it.at >= r.at - WAKE_AT_SLACK),
    );
    if (i < 0) return { kind: "unrecorded" };
    used.add(i);
    const r = records[i];
    return { kind: "wake", record: { wakeId: r.wakeId, fromSeq: r.fromSeq, toSeq: r.toSeq } };
  });
}

export function wakeBanner(
  w: { off: string | null; segment: number; cap: number; total: number; max: number } | null | undefined,
  state: string | null | undefined,
): { why: string; segment: number; cap: number; total: number; max: number } | null {
  if (!w || w.off === null || state !== "running") return null;
  return { why: w.off, segment: w.segment, cap: w.cap, total: w.total, max: w.max };
}

/** 서버 `orchestration::wake::WakeKind` 의 낱말 */
export const WAKE_WHATS = [
  "reported-success",
  "reported-failure",
  "blocked",
  "idle-no-report",
  "spawn-failed",
  "turn-timeout",
  "review-pass",
  "review-changes",
  "review-ended",
  "integrated",
  "conflict",
  "verify-failed",
  "person-accepted",
  "person-rejected",
  "person-updated-task",
  "person-reopened-task",
  "person-overrode-verify",
  "person-resumed",
  "person-released-hold",
  "person-reconciled",
  "album-changed",
  "board-mention",
  "worker-awaiting-approval",
] as const;
export type WakeWhat = (typeof WAKE_WHATS)[number];

export function isWakeWhat(w: string): w is WakeWhat {
  return (WAKE_WHATS as readonly string[]).includes(w);
}
