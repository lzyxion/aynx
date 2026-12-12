// 채팅 타일의 작업(하위 에이전트 · 셸 — Claude · Codex · agy 가 같은 사건으로 낸다) — 사건 접기 · 도구 줄 · 백그라운드 칩 · 목록 줄의 순수 판정. 값 import 없음.
// 재료는 서버가 받기만 한 작업 id · 종류 · 설명 · 지금 하는 일 · 수치 · 에이전트 이름표(모델 · 강도)뿐이다(작업 지시 · 마지막 답 · 출력 파일은 오지 않는다).
// 걸린 시간은 서버가 처음 본 시각(`startedAt`)에서 화면 시계로 센다 — 진행 줄이 올 때만 바뀌면 멈춘 것처럼 보인다. 끝난 뒤에는 CLI 가 알린 값.

import type { BgTaskWire, TaskKind, TaskStatus, TaskViewWire } from "$lib/side-chat-api";

/** 기억하는 작업 수 — 서버 `TASKS_KEEP` 과 같다 */
export const TASKS_MAX = 64;
/** [중지] 를 누른 줄을 잠가 두는 상한 — 목록에서 빠지지 않으면 푼다 */
export const STOP_WAIT_MS = 15_000;

const KINDS: readonly TaskKind[] = ["agent", "shell", "other"];
const STATUSES: readonly TaskStatus[] = ["running", "completed", "failed", "stopped"];
/** 에이전트 이름표 — 없으면 칸째 없다 */
const LABELS = ["model", "effort"] as const;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** 꼴이 틀린 줄은 버린다 */
export function taskOf(v: unknown): TaskViewWire | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = str(o.id);
  if (id === "") return null;
  const kind = KINDS.includes(o.kind as TaskKind) ? (o.kind as TaskKind) : "other";
  const status = STATUSES.includes(o.status as TaskStatus) ? (o.status as TaskStatus) : "running";
  const started = num(o.startedAt);
  const t: TaskViewWire = {
    id,
    item: typeof o.item === "string" && o.item !== "" ? o.item : null,
    kind,
    background: o.background === true,
    status,
    description: str(o.description),
    activity: typeof o.activity === "string" && o.activity !== "" ? o.activity : null,
    tools: num(o.tools),
    tokens: num(o.tokens),
    ms: num(o.ms),
    ...(started !== null ? { startedAt: started } : {}),
  };
  for (const k of LABELS) {
    const s = o[k];
    if (typeof s === "string" && s !== "") t[k] = s;
  }
  return t;
}

export function bgOf(v: unknown): BgTaskWire[] {
  if (!Array.isArray(v)) return [];
  const out: BgTaskWire[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const id = str(o.id);
    if (id === "" || out.some((b) => b.id === id)) continue;
    const started = num(o.startedAt);
    out.push({
      id,
      kind: KINDS.includes(o.kind as TaskKind) ? (o.kind as TaskKind) : "other",
      description: str(o.description),
      ...(started !== null ? { startedAt: started } : {}),
    });
  }
  return out;
}

/** 스냅숏의 작업 목록 → id 표 */
export function tasksOf(v: unknown): Record<string, TaskViewWire> {
  const out: Record<string, TaskViewWire> = {};
  if (!Array.isArray(v)) return out;
  for (const x of v) {
    const t = taskOf(x);
    if (t) out[t.id] = t;
  }
  return out;
}

/** 사건 `task` — 같은 id 는 갈음하되 새 줄에 없는 이름표는 앞 값을 지킨다 · 넘치면 끝난 것부터 뺀다 */
export function upsertTask(tasks: Record<string, TaskViewWire>, t: TaskViewWire): Record<string, TaskViewWire> {
  const prev = tasks[t.id];
  const merged = { ...t };
  if (prev) for (const k of LABELS) if (merged[k] === undefined && prev[k] !== undefined) merged[k] = prev[k];
  const next = { ...tasks, [t.id]: merged };
  const ids = Object.keys(next);
  if (ids.length <= TASKS_MAX) return next;
  const drop = ids.find((id) => next[id].status !== "running") ?? ids[0];
  delete next[drop];
  return next;
}

/** 프로세스가 끝났다 — 도는 작업은 그와 함께 끝났다(끝난 합계는 남긴다) */
export function endedTasks(tasks: Record<string, TaskViewWire>): Record<string, TaskViewWire> {
  const out: Record<string, TaskViewWire> = {};
  for (const [id, t] of Object.entries(tasks)) if (t.status !== "running") out[id] = t;
  return out;
}

/** "작업 중" 으로 보는 백그라운드 작업 수 — 에이전트만(셸만 남은 것은 칩만 남는다 · CLI 의 `session_state_changed` 와 같다) */
export function bgAgentCount(background: readonly BgTaskWire[]): number {
  return background.filter((b) => b.kind === "agent").length;
}

/** 입력 칸 아랫줄 칩 — 0 이면 없음 */
export function bgChip(background: readonly BgTaskWire[]): { n: number } | null {
  return background.length > 0 ? { n: background.length } : null;
}

/** `m:ss` · 한 시간부터 `h:mm:ss` */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** 도는 동안은 화면 시계 · 끝나면 CLI 가 알린 값(없으면 모름). 시계는 셀 때만 읽는다 — 끝난 줄이 1초 시계에 매이지 않게 */
export function taskElapsed(t: Pick<TaskViewWire, "status" | "ms" | "startedAt">, now: () => number): number | null {
  if (t.status !== "running") return t.ms;
  if (typeof t.startedAt === "number") return Math.max(0, now() - t.startedAt);
  return t.ms;
}

/** 에이전트 작업의 수치(도구 줄 · 목록 풍선 같은 규칙) — 토큰 수가 있으면 그것, 없으면 도구 수 */
export type TaskMeta = { kind: "tokens"; n: number } | { kind: "tools"; n: number };

function taskMeta(t: TaskViewWire | undefined): TaskMeta | null {
  if (t?.tokens) return { kind: "tokens", n: t.tokens };
  if (t?.tools) return { kind: "tools", n: t.tools };
  return null;
}

/** 도구 줄에 싣는 것 — 그 호출이 띄운 작업이 없으면 null */
export interface ToolTaskLine {
  running: boolean;
  status: TaskStatus;
  activity: string | null;
  meta: TaskMeta | null;
  elapsed: number | null;
  /** 에이전트 이름표 — 모델을 알 때만(지난 기록 줄 · 옛 서버에는 없다) */
  tag?: { model: string; effort: string | null };
}

/** 도구 호출 id → 그 호출이 띄운 작업(같은 호출에 여럿이면 표 차례로 뒤의 것) — 작업 표가 바뀔 때 한 번 짓는다(도구 줄마다 훑지 않게) */
export function tasksByItem(tasks: Record<string, TaskViewWire>): ReadonlyMap<string, TaskViewWire> {
  const out = new Map<string, TaskViewWire>();
  for (const t of Object.values(tasks)) if (t.item) out.set(t.item, t);
  return out;
}

/** 시계를 읽지 않는다 — 도구 묶기가 이것만 봐서 1초 시계에 기록 전체를 다시 묶지 않는다 */
export function toolTaskRunning(byItem: ReadonlyMap<string, TaskViewWire>, item: string | null | undefined): boolean {
  return !!item && byItem.get(item)?.status === "running";
}

export function toolTaskLine(byItem: ReadonlyMap<string, TaskViewWire>, item: string | null | undefined, now: () => number): ToolTaskLine | null {
  if (!item) return null;
  const t = byItem.get(item);
  if (!t) return null;
  return {
    running: t.status === "running",
    status: t.status,
    activity: t.status === "running" && t.kind === "agent" ? t.activity : null,
    meta: t.kind === "agent" ? taskMeta(t) : null,
    elapsed: taskElapsed(t, now),
    ...(t.kind === "agent" && t.model ? { tag: { model: t.model, effort: t.effort ?? null } } : {}),
  };
}

/** 목록 풍선 한 줄 — `meta` · `model` 은 에이전트만 */
export interface BgRow {
  id: string;
  kind: TaskKind;
  description: string;
  activity: string | null;
  meta: TaskMeta | null;
  /** 모델 원문 — 글은 화면이 짓는다 · 모르면(지난 기록 · 옛 서버) null */
  model: { name: string; effort: string | null } | null;
  elapsed: number | null;
  stopping: boolean;
}

export function bgRows(background: readonly BgTaskWire[], tasks: Record<string, TaskViewWire>, stopping: Record<string, number>, now: number): BgRow[] {
  return background.map((b) => {
    const t = tasks[b.id];
    const started = b.startedAt ?? t?.startedAt;
    const agent = b.kind === "agent";
    return {
      id: b.id,
      kind: b.kind,
      description: b.description || t?.description || "",
      activity: agent ? (t?.activity ?? null) : null,
      meta: agent ? taskMeta(t) : null,
      model: agent && t?.model ? { name: t.model, effort: t.effort ?? null } : null,
      elapsed: typeof started === "number" ? Math.max(0, now - started) : (t?.ms ?? null),
      stopping: b.id in stopping && now - stopping[b.id] < STOP_WAIT_MS,
    };
  });
}

/** 목록에서 빠진 id · 시한이 지난 것은 잠금을 푼다 */
export function keepStopping(stopping: Record<string, number>, background: readonly BgTaskWire[], now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, at] of Object.entries(stopping)) if (background.some((b) => b.id === id) && now - at < STOP_WAIT_MS) out[id] = at;
  return out;
}

/** 화면 시계를 돌릴지 — 도는 작업이 있는 동안만 */
export function tasksTicking(tasks: Record<string, TaskViewWire>, background: readonly BgTaskWire[]): boolean {
  return background.length > 0 || Object.values(tasks).some((t) => t.status === "running");
}
