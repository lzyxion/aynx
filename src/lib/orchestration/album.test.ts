// 오케스트레이션 탭 ② 스웜 판의 순수 층(`model/album.ts`) — 작업 글리프 · 현재 작업 · 사람 필요 사유 순서 · 참여 워커 ·
// 조정자 끝남 알림 문구(이미 멈춘 스웜) — 노트 2026-10-29-orchestration-player-tab 3-2 · 8절 단계 2.
import { describe, expect, it } from "vitest";
import { albumLimits, editableLimit, limitChanges, limitUsage, reachedLimits } from "./album-config";
import { translate } from "$lib/i18n/dict";
import type { Key } from "$lib/i18n/keys";
import {
  albumArtists,
  needsHuman,
  noticeText,
  nowPlaying,
  runUsage,
  usageBreakdown,
  trackGlyph,
  trackRows,
  type AttemptView,
  type IntegrationJobView,
  type RunDetail,
  type TaskView,
  type TurnView,
} from "./model";

const tr = (key: Key, params?: Record<string, string | number>) => translate("ko", key, params);
const NOW = 1_000_000;

it("스웜 사용량은 캐시를 한 번만 더하고 미측정 턴을 0으로 표시하지 않는다", () => {
  const empty = { turns: 0, measured: 0, counts: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const none = { coordinator: empty, worker: empty, reviewer: empty };
  expect(runUsage(undefined, tr)).toBeNull();
  expect(runUsage(none, tr)).toBeNull();
  const partial = { ...none, reviewer: { ...empty, turns: 1 } };
  expect(runUsage(partial, tr)?.label).toContain("—");
  const result = runUsage({
    ...partial, worker: { turns: 2, measured: 2, counts: { input: 100, output: 25, cacheRead: 40, cacheWrite: 6 } },
  }, tr);
  expect(result?.label).toContain("171");
  expect(result?.title).toContain("신규 입력 106 (일반 100 + 캐시 쓰기 6) · 캐시 읽기 40 · 출력 25");
  expect(result?.title).toContain("3턴 중 2턴");
  expect(result?.title).toContain("검토자 —");
});

it("같은 이름의 재시도와 검토자를 별도로 집계하고 MCP 응답이 큰 순서로 보여 준다", () => {
  const row = { turns: 2, measured: 1, counts: { input: 11, cacheRead: 5, cacheWrite: 1, output: 3 } };
  const unknown = { turns: 1, measured: 0, counts: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } };
  const detail = run([task("t")], [
    att("a", "t"), att("b", "t"), att("c", "t", { role: "reviewer" }), att("d", "t"),
  ]);
  expect(usageBreakdown(detail)).toEqual({ models: [], tools: [], summary: null });
  const { models, tools } = usageBreakdown({
    ...detail, modelUsage: { coordinator: row, worker: row, reviewer: unknown },
    attemptUsage: { a: row, b: unknown, c: { ...unknown, measured: 1 } },
    toolUsage: { wait_run: { calls: 3, errors: 1, bytes: 100 }, get_run: { calls: 1, errors: 0, bytes: 200 } },
  });
  expect(models.map((m) => [m.attempt?.id, m.total])).toEqual([[undefined, 20], ["a", 20], ["b", null], ["c", 0]]);
  expect(models.map((m) => m.newInput)).toEqual([12, 12, null, 0]);
  expect(tools.map(([name]) => name)).toEqual(["get_run", "wait_run"]);
});

it("스웜 전체는 역할 합계만 사용하고 워커별 값과 캐시 쓰기를 다시 더하지 않는다", () => {
  const coordinator = { turns: 2, measured: 2, counts: { input: 28, cacheRead: 300448, cacheWrite: 33572, output: 3553 } };
  const worker = { turns: 1, measured: 1, counts: { input: 10, cacheRead: 115761, cacheWrite: 30268, output: 1419 } };
  const reviewer = { turns: 1, measured: 1, counts: { input: 5151, cacheRead: 77647, cacheWrite: 0, output: 441 } };
  const detail = run([task("t")], [att("a", "t")], {
    modelUsage: { coordinator, worker, reviewer }, attemptUsage: { a: worker },
  });
  expect(usageBreakdown(detail).summary).toEqual({
    newInput: 69029, total: 568298,
    usage: { measured: 4, turns: 4, counts: { input: 5189, cacheRead: 493856, cacheWrite: 63840, output: 5413 } },
  });
});

function task(id: string, state: TaskView["state"] = "active", extra: Partial<TaskView> = {}): TaskView {
  return { id, title: `T ${id}`, goal: "", dependsOn: [], version: 1, state, createdAt: 0, updatedAt: 0, ...extra };
}

function turn(n: number, outcome: string, startedAt = NOW - 60_000, extra: Partial<TurnView> = {}): TurnView {
  return { n, startedAt, outcome, endedAt: outcome === "running" ? null : startedAt + 1000, ...extra };
}

function att(id: string, taskId: string, extra: Partial<AttemptView> = {}): AttemptView {
  return { id, taskId, cli: "claude", gen: 1, state: "idle", startedAt: NOW - 120_000, kind: "write", roleName: "impl", turns: [], ...extra };
}

function run(tasks: TaskView[], attempts: AttemptView[], extra: Partial<RunDetail> = {}): RunDetail {
  return {
    runId: "r",
    name: "스웜",
    state: "running",
    gen: 1,
    createdAt: 0,
    updatedAt: 0,
    repo: "C:/w",
    worktreeDir: "",
    limits: {
      maxTasks: 10,
      maxCallsPerMinute: 30,
      maxWaiters: 2,
      coordinationMinutes: 120,
      executionGraceMinutes: 30,
      maxConcurrentWorkers: 3,
      maxTotalWorkers: 6,
      maxDeliveries: 10,
      turnMinutes: 30,
    },
    coordinationDeadlineAt: 0,
    executionDeadlineAt: 0,
    tasks,
    attempts,
    remaining: { tasks: 1, callsThisMinute: 1, concurrentWorkers: 1, totalWorkers: 1, coordinationSeconds: 0, executionSeconds: 0 },
    latestSeq: 1,
    coordinatorAttached: true,
    coordinatorChat: null,
    origin: { by: "human" },
    ...extra,
  };
}

const awaiting = (taskId: string): IntegrationJobView => ({ jobId: "j", taskId, phase: "awaiting-approval", startedAt: 0, candidate: "c", old: "o" });

it("한도 변경은 늘린 칸 하나도 넓힘이며 고정 한도는 보내지 않는다", () => {
  const { limits } = run([], []);
  const draft = albumLimits(limits);
  expect(Object.keys(draft)).toHaveLength(5);
  expect(draft).not.toHaveProperty("maxTasks");
  expect(limitChanges(limits, { ...draft, maxTotalWorkers: 1 })).toEqual({ dirty: true, wider: false, valid: true });
  expect(limitChanges(limits, { ...draft, maxTotalWorkers: 1, coordinationMinutes: 480 })).toEqual({ dirty: true, wider: true, valid: true });
  for (const coordinationMinutes of [0, 1.5, 481]) expect(limitChanges(limits, { ...draft, coordinationMinutes }).valid).toBe(false);
});

it("사용량 미만으로 줄여도 실제 수와 남은 시간을 보이고 고정 한도는 사유만 알린다", () => {
  const d = run([], [att("a", "t", { state: "running", turns: [turn(1, "running")] }), att("b", "b")]);
  d.limits.maxTotalWorkers = 1;
  d.remaining.totalWorkers = d.remaining.tasks = d.remaining.turns = d.remaining.reviews = 0;
  d.coordinationDeadlineAt = NOW + 90_000;
  const usage = limitUsage(d, NOW, tr);
  expect(usage.maxTotalWorkers).toBe("사용 2 · 남음 0");
  expect(usage.turnMinutes).toContain("29:00");
  expect(usage.coordinationMinutes).toContain("1:30");
  expect(reachedLimits(d, NOW)).toEqual(["maxTotalWorkers", "maxReviews", "maxTasks", "maxDeliveries"]);
  for (const [detail, name, editable] of [["maxTasks", "작업 수", false], ["maxDeliveries", "턴 수", false],
    ["coordination-time", "조율 시간", true], ["maxTotalWorkers", "총 워커", true], ["maxReviews", "판정", true]] as const) {
    expect(noticeText({ kind: "limit", runName: "s", detail }, tr)).toContain(name);
    expect(editableLimit("limit", detail)).toBe(editable);
  }
});

it("동시 자리가 다 차도 사용량만 보이고 현재 열린 시도의 마지막 턴만 시한 경고를 낸다", () => {
  const a = att("a", "t", { turns: [turn(1, "timeout")] });
  const t = task("t", "active", { currentAttempt: "b" });
  const d = run([t], [a], { coordinationDeadlineAt: NOW + 60_000 });
  d.remaining.concurrentWorkers = 0;
  expect(limitUsage(d, NOW, tr).maxConcurrentWorkers).toBe("사용 3 · 남음 0");
  expect(reachedLimits(d, NOW)).toEqual([]);
  t.currentAttempt = "a";
  expect(reachedLimits(d, NOW)).toEqual(["turnMinutes"]);
  a.state = "stopped";
  expect(reachedLimits(d, NOW)).toEqual([]);
  a.state = "idle";
  a.turns = [turn(1, "timeout"), turn(2, "running")];
  expect(reachedLimits(d, NOW)).toEqual([]);
});

describe("작업 글리프", () => {
  it("쓰기형 턴이 돌면 이퀄라이저 · 판정형만 돌면 보라 · 쉬면 번호", () => {
    const d = run(
      [task("a"), task("b", "reported"), task("c", "todo")],
      [
        att("w1", "a", { state: "running", turns: [turn(1, "running")] }),
        att("w2", "b", { state: "reported", turns: [turn(1, "ok")] }),
        att("j1", "b", { cli: "codex", kind: "judge", role: "reviewer", roleName: "review", state: "running", turns: [turn(1, "running")] }),
      ],
    );
    expect(d.tasks.map((x) => trackGlyph(d, x))).toEqual(["playing", "reviewing", "number"]);
  });

  it("막힘 · 충돌(사람) · 검증 실패는 ⏸, 검증 확인 대기는 시계 — 사람 필요가 도는 것보다 먼저", () => {
    const d = run(
      [
        task("a"),
        task("b", "conflict", { conflict: { jobId: "j", old: "o", reportCommit: "r", mergeBase: "m", entries: [], more: 0, needsHuman: true, at: 0 } }),
        task("c", "reported"),
      ],
      [
        att("w1", "a", { blocked: { need: "curl", at: 0 } }),
        att("w2", "c", { state: "reported" }),
        att("j", "c", { kind: "judge", role: "reviewer", state: "running", turns: [turn(1, "running")] }),
      ],
      { jobs: [awaiting("c")], verify: { command: "npm test", commandSha: "s", timeoutMinutes: 5, autoRun: false } },
    );
    expect(d.tasks.map((x) => trackGlyph(d, x))).toEqual(["attention", "attention", "waiting"]);
  });

  it("orphaned 는 도는 것으로 보지 않는다(번호)", () => {
    const d = run([task("a")], [att("w1", "a", { state: "running", turns: [turn(1, "running")] })], { state: "orphaned" });
    expect(trackGlyph(d, d.tasks[0])).toBe("number");
  });
});

describe("작업 줄", () => {
  it("번호는 Task 순서 그대로 · 관문 단추 · 진행 단계 · 시간", () => {
    const d = run(
      [task("a"), task("b"), task("c", "accepted"), task("d", "reported")],
      [
        att("w1", "a", { state: "running", turns: [turn(2, "running", NOW - 15 * 60_000, { lastTool: "Edit", model: "sonnet" })] }),
        att("w2", "b", { blocked: { need: "net", at: 0 } }),
        att("w3", "c", { state: "reported", endedAt: NOW - 1000 }),
        att("w4", "d", { state: "reported" }),
      ],
      {
        accepted: [{ taskId: "c", attemptId: "w3", reportId: "r", commitOid: "abc", reviewer: "human", verification: null, acceptedAt: 0 }],
        jobs: [awaiting("d")],
        verify: { command: "npm test", commandSha: "s", timeoutMinutes: 5, autoRun: false },
      },
    );
    const rows = trackRows(d, NOW);
    expect(rows.map((r) => r.no)).toEqual([1, 2, 3, 4]);
    expect(rows.map((r) => r.gate)).toEqual([null, "permissions", null, "verify"]);
    expect(rows.map((r) => r.tone)).toEqual(["playing", "attention", "done", "waiting"]);
    expect(rows[0].statusKey).toBe("orch.track.status.playing");
    expect([rows[0].turnNo, rows[0].lastTool, rows[0].model]).toEqual([2, "Edit", "sonnet"]);
    // 턴 시한 30분의 절반 — 작업 칸(0.15 ~ 0.55)의 가운데
    expect(rows[0].progress).toBeCloseTo(0.35, 5);
    expect(rows[2].progress).toBe(1);
    expect(rows[1].blockedNeed).toBe("net");
    expect(rows[2].timeMs).toBe(120_000 - 1000);
    // 할 일(Attempt 없음)은 시간이 없다
    expect(trackRows(run([task("x", "todo")], []), NOW)[0].timeMs).toBeNull();
  });
});

describe("현재 작업", () => {
  it("도는 쓰기형 중 마지막으로 시작한 턴 · 없으면 판정형 · 없으면 null", () => {
    const d = run(
      [task("a"), task("b")],
      [
        att("w1", "a", { state: "running", turns: [turn(1, "running", NOW - 100)] }),
        att("w2", "b", { state: "running", turns: [turn(3, "running", NOW - 10, { lastTool: "Bash" })] }),
      ],
    );
    const p = nowPlaying(d);
    expect([p?.attempt.id, p?.no, p?.kind, p?.tool]).toEqual(["w2", 2, "write", "Bash"]);
    const j = run([task("a")], [att("j", "a", { kind: "judge", role: "reviewer", state: "running", turns: [turn(1, "running")] })]);
    expect(nowPlaying(j)?.kind).toBe("judge");
    expect(nowPlaying(run([task("a")], [att("w", "a")]))).toBeNull();
  });
});

describe("사람 필요", () => {
  it("스웜 단위(보류 → 조정자 없음) 먼저, 그다음 작업 순서", () => {
    const d = run(
      [task("a"), task("b"), task("c", "reported")],
      [att("w1", "b", { blocked: { need: "x", at: 0 } }), att("w2", "c", { state: "reported" })],
      {
        state: "paused",
        coordinatorAttached: false,
        jobs: [awaiting("c")],
        verify: { command: "t", commandSha: "s", timeoutMinutes: 5, autoRun: false },
      },
    );
    expect(needsHuman(d)).toEqual([
      { kind: "no-producer", taskId: null },
      { kind: "blocked", taskId: "b" },
      { kind: "verify", taskId: "c" },
    ]);
    const held = { ...d, hold: { reason: "persist-failed" as const, at: 0 } };
    expect(needsHuman(held)[0]).toEqual({ kind: "hold", taskId: null });
    expect(needsHuman(held).some((n) => n.kind === "no-producer")).toBe(false);
  });

  it("끝난 스웜은 없음 · orphaned 는 기록만 하나", () => {
    expect(needsHuman(run([task("a")], [att("w", "a", { blocked: { need: "x", at: 0 } })], { state: "done" }))).toEqual([]);
    expect(needsHuman(run([task("a")], [], { state: "orphaned" }))).toEqual([{ kind: "orphaned", taskId: null }]);
  });
});

describe("참여 워커", () => {
  it("Attempt 의 CLI 마다 역할(등장 순서 · 겹침 없음), 없으면 라인업", () => {
    const d = run(
      [task("a")],
      [
        att("1", "a", { cli: "claude", roleName: "impl" }),
        att("2", "a", { cli: "codex", roleName: "fixer" }),
        att("3", "a", { cli: "codex", kind: "judge", role: "reviewer", roleName: "review" }),
        att("4", "a", { cli: "claude", roleName: "impl" }),
      ],
    );
    expect(albumArtists(d)).toEqual([
      { cli: "claude", roles: ["impl"] },
      { cli: "codex", roles: ["fixer", "review"] },
    ]);
    const lineup = run([], [], { roles: [{ id: "i", name: "impl", kind: "write", cli: "codex", usable: true }] });
    expect(albumArtists(lineup)).toEqual([{ cli: "codex", roles: ["impl"] }]);
  });
});

describe("조정자 끝남 알림", () => {
  it("이미 멈춘 스웜이면 '이미 멈춰 있었다' 문구", () => {
    const base = { kind: "coordinator-exited", runName: "스웜", taskTitle: null, attemptId: null };
    expect(noticeText(base, tr)).toContain("멈췄습니다");
    const paused = noticeText({ ...base, detail: "already-paused" }, tr);
    expect(paused).toContain("이미 멈춰");
    expect(paused).not.toContain("멈췄습니다");
  });
});

