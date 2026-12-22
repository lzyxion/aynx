// 스웜 구성의 화면 타입 — [스웜 권한] · 멤버 칸이 쓴다. 구성은 서버가 짓는다(`/swarm` 은 같은 저장소 지난번 값 · 위험 칸은 잇지 않음).
import { LIMITS } from "./config";
import type { RunDetail, RunLimits } from "./model/types";
import { formatDuration, type Tr } from "./model/text";
import { attemptClosed, turnMayLive } from "./model/worker";

/** 허용 명령 칸은 없다 — 사용자 Allow 규칙과 앨범 기억 허용이 대신한다(서버 `allowedCommands` 는 보내지 않으면 비운다) */
export interface AlbumMemberInput { artist: string; grade: "read" | "edit" | "full" }
export interface AlbumAccept { require: { role: string; passes: number }[]; maxRework: number }
export type AlbumLimits = Record<"maxConcurrentWorkers" | "maxTotalWorkers" | "coordinationMinutes" | "turnMinutes" | "maxReviews", number>;
export const ALBUM_LIMITS = LIMITS as readonly { key: keyof AlbumLimits; default: number; max: number; label: (typeof LIMITS)[number]["label"] }[];

export function albumLimits(source: RunLimits): AlbumLimits {
  return Object.fromEntries(ALBUM_LIMITS.map((l) => [l.key, source[l.key] ?? l.default])) as AlbumLimits;
}

export function limitChanges(old: RunLimits, next: AlbumLimits) {
  const base = albumLimits(old);
  return {
    dirty: ALBUM_LIMITS.some(({ key }) => next[key] !== base[key]),
    wider: ALBUM_LIMITS.some(({ key }) => next[key] > base[key]),
    valid: ALBUM_LIMITS.every(({ key, max }) => Number.isInteger(next[key]) && next[key] >= 1 && next[key] <= max),
  };
}

// 남은 수는 0에서 멈춘다. 사용량 아래로 줄인 뒤에는 실제 시도 수도 함께 본다.
export function workerCounts(run: RunDetail) {
  const { limits: l, remaining: r } = run;
  const attempts = run.attempts ?? [];
  const workers = attempts.filter((a) => a.role !== "reviewer" && a.kind !== "judge");
  return {
    concurrent: Math.max(l.maxConcurrentWorkers - r.concurrentWorkers, workers.filter(turnMayLive).length),
    total: Math.max(l.maxTotalWorkers - r.totalWorkers, workers.length),
    reviews: Math.max((l.maxReviews ?? 0) - (r.reviews ?? 0), attempts.length - workers.length),
  };
}

export function limitUsage(run: RunDetail, now: number, tr: Tr): Record<keyof AlbumLimits, string> {
  const counts = workerCounts(run);
  const usage = (used: string | number, left: string | number) => tr("orch.limit.usage", { used, left });
  const time = (start: number, end: number) => usage(formatDuration(Math.max(0, now - start)), formatDuration(Math.max(0, end - now)));
  // 각 턴이 시작할 때 받은 시한 중 가장 먼저 닿는 턴을 보인다.
  const active = (run.attempts ?? []).flatMap((a) => a.turns ?? []).filter((turn) => turn.outcome === "running" && !turn.endedAt);
  const deadline = (turn: typeof active[number]) => turn.startedAt + (turn.args?.turnMinutes ?? run.limits.turnMinutes ?? 60) * 60_000;
  const first = active.sort((a, b) => deadline(a) - deadline(b))[0];
  return {
    maxConcurrentWorkers: usage(counts.concurrent, run.remaining.concurrentWorkers),
    maxTotalWorkers: usage(counts.total, run.remaining.totalWorkers),
    maxReviews: usage(counts.reviews, run.remaining.reviews ?? "—"),
    coordinationMinutes: time(run.createdAt, run.coordinationDeadlineAt),
    turnMinutes: first ? time(first.startedAt, deadline(first)) : tr("orch.limit.idle"),
  };
}

const limitLabels = {
  "coordination-time": "orch.limit.coord",
  "execution-time": "orch.limit.exec",
  maxConcurrentWorkers: "orch.config.limit.concurrent",
  maxTotalWorkers: "orch.config.limit.total",
  maxReviews: "orch.config.limit.reviews",
  maxTasks: "orch.limit.tasks",
  maxDeliveries: "orch.limit.deliveries",
  turnMinutes: "orch.limit.turn",
} as const;
type LimitHit = keyof typeof limitLabels;

export function limitLabel(key: string | null | undefined, tr: Tr): string | null {
  return key && Object.hasOwn(limitLabels, key) ? tr("orch.limit.hit", { name: tr(limitLabels[key as LimitHit]) }) : null;
}

export function editableLimit(kind: string, detail?: string | null): boolean {
  return kind === "turn-timeout" || (kind === "limit" && ["coordination-time", "maxConcurrentWorkers", "maxTotalWorkers", "maxReviews"].includes(detail ?? ""));
}

export function reachedLimits(run: RunDetail, now: number): LimitHit[] {
  if (run.state !== "running" && run.state !== "paused") return [];
  const hits: LimitHit[] = [];
  const r = run.remaining;
  if (run.pauseReason === "coordination-limit" || now >= run.coordinationDeadlineAt) hits.push("coordination-time");
  if (!r.totalWorkers) hits.push("maxTotalWorkers");
  if (r.reviews === 0) hits.push("maxReviews");
  if (r.tasks === 0) hits.push("maxTasks");
  if ((r.turns ?? r.deliveries) === 0) hits.push("maxDeliveries");
  const current = new Map(run.tasks.map((t) => [t.id, t.currentAttempt]));
  if (run.attempts?.some((a) => {
    if (attemptClosed(a) || current.get(a.taskId) !== a.id) return false;
    const last = a.turns?.at(-1);
    const minutes = run.limits.turnMinutes ?? 0;
    return last?.outcome === "timeout" && (last.args?.turnMinutes ?? minutes) >= minutes;
  })) hits.push("turnMinutes");
  return hits;
}
