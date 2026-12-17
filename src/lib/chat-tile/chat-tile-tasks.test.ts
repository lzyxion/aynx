import { describe, expect, it } from "vitest";
import type { TaskViewWire } from "$lib/side-chat-api";
import { cliAgentCall } from "$lib/tool-roles";
import {
  bgAgentCount,
  bgChip,
  bgOf,
  bgRows,
  bgStack,
  endedTasks,
  foldSteps,
  formatElapsed,
  keepSteps,
  keepStopping,
  pushStep,
  STACK_MAX,
  STEPS_MAX,
  STOP_WAIT_MS,
  taskElapsed,
  taskOf,
  tasksOf,
  tasksTicking,
  TASKS_MAX,
  tasksByItem,
  toolTaskLine,
  toolTaskRunning,
  upsertTask,
} from "./chat-tile-tasks";

const agent = (over: Partial<TaskViewWire> = {}): TaskViewWire => ({
  id: "a1",
  item: "toolu_1",
  kind: "agent",
  background: true,
  status: "running",
  description: "채팅 타일 머리줄 칩",
  activity: null,
  tools: null,
  tokens: null,
  ms: null,
  startedAt: 1_000,
  ...over,
});

/** 화면이 부르는 모양 — 표는 한 번 짓고 시계는 함수로 */
const line = (tasks: Record<string, TaskViewWire>, item: string | null | undefined, now: number) => toolTaskLine(tasksByItem(tasks), item, () => now);

describe("사건 접기 — 작업 줄 · 목록", () => {
  it("taskOf — 꼴이 틀리면 버리고 모르는 낱말은 기본으로", () => {
    expect(taskOf(null)).toBeNull();
    expect(taskOf({ id: "" })).toBeNull();
    expect(taskOf({ id: "x", kind: "weird", status: "nope", item: "", tools: -1, startedAt: "3" })).toEqual({
      id: "x", item: null, kind: "other", background: false, status: "running", description: "", activity: null, tools: null, tokens: null, ms: null,
    });
    expect(taskOf(agent({ activity: "Running cargo test" }))).toEqual(agent({ activity: "Running cargo test" }));
  });

  it("upsertTask — 같은 id 는 갈음 · 넘치면 끝난 것부터", () => {
    let m = upsertTask({}, agent());
    m = upsertTask(m, agent({ activity: "Running x", tools: 3 }));
    expect(Object.keys(m)).toEqual(["a1"]);
    expect(m.a1.tools).toBe(3);
    let big: Record<string, TaskViewWire> = {};
    for (let i = 0; i < TASKS_MAX; i++) big = upsertTask(big, agent({ id: `t${i}`, status: i === 5 ? "completed" : "running" }));
    big = upsertTask(big, agent({ id: "new" }));
    expect(Object.keys(big)).toHaveLength(TASKS_MAX);
    expect(big.t5).toBeUndefined();
    expect(big.new).toBeDefined();
  });

  it("taskOf — 에이전트 이름표(모델 · 강도)는 문자열일 때만 · 없으면 칸째 없다 · 종류는 싣지 않는다", () => {
    const t = taskOf({ ...agent(), agentType: "general-purpose", model: "claude-haiku-5-5", effort: "high" })!;
    expect([t.model, t.effort]).toEqual(["claude-haiku-5-5", "high"]);
    expect("agentType" in t).toBe(false);
    const bad = taskOf({ ...agent(), model: 3, effort: null })!;
    expect(["model", "effort"].some((k) => k in bad)).toBe(false);
    expect(tasksOf([{ ...agent(), agentType: "research", model: "flash_lite" }]).a1).toMatchObject({ model: "flash_lite" });
  });

  it("taskOf · bgOf — 셸 명령은 문자열일 때만 · 없으면(옛 서버) 칸째 없다 · 뒤 사건에 없으면 앞 값을 지킨다", () => {
    const sh = { id: "s1", item: "x", kind: "shell", background: true, status: "running", description: "dev", activity: null, tools: null, tokens: null, ms: null };
    expect(taskOf({ ...sh, command: "npm run dev" })!.command).toBe("npm run dev");
    expect("command" in taskOf({ ...sh, command: "" })!).toBe(false);
    expect("command" in taskOf(sh)!).toBe(false);
    expect(bgOf([{ id: "s1", kind: "shell", description: "dev", command: "npm run dev" }])[0].command).toBe("npm run dev");
    expect("command" in bgOf([{ id: "s1", kind: "shell", description: "dev", command: 3 }])[0]).toBe(false);
    const m = upsertTask(upsertTask({}, taskOf({ ...sh, command: "npm run dev" })!), taskOf({ ...sh, status: "completed" })!);
    expect(m.s1.command).toBe("npm run dev");
  });

  it("upsertTask — 뒤 사건에 이름표가 없으면 앞 값을 지키고 · 있으면 갈음한다", () => {
    let m = upsertTask({}, agent({ effort: "high" }));
    m = upsertTask(m, agent({ model: "claude-haiku-5-5" }));
    expect(m.a1).toMatchObject({ effort: "high", model: "claude-haiku-5-5" });
    m = upsertTask(m, agent({ status: "completed", ms: 9 }));
    expect(m.a1).toMatchObject({ status: "completed", effort: "high", model: "claude-haiku-5-5" });
    m = upsertTask(m, agent({ model: "other" }));
    expect(m.a1.model).toBe("other");
  });

  it("endedTasks — 프로세스가 끝나면 도는 작업을 뺀다(합계는 남김)", () => {
    const m = tasksOf([agent(), agent({ id: "b", status: "completed", ms: 9 })]);
    expect(Object.keys(endedTasks(m))).toEqual(["b"]);
  });

  it("목록 통째로 바꾸기 · 칩은 1 이상일 때만 · 작업 중은 에이전트만", () => {
    const list = bgOf([{ id: "a1", kind: "agent", description: "d" }, { id: "s1", kind: "shell", description: "dev" }, { id: "s1", kind: "shell" }, { bad: 1 }]);
    expect(list.map((b) => b.id)).toEqual(["a1", "s1"]);
    expect(bgChip(list)).toEqual({ n: 2 });
    expect(bgChip([])).toBeNull();
    expect(bgAgentCount(list)).toBe(1);
    expect(bgAgentCount(bgOf([{ id: "s1", kind: "shell", description: "dev" }]))).toBe(0);
  });
});

describe("걸린 시간 · 도구 줄", () => {
  it("formatElapsed — m:ss · h:mm:ss", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(48_000)).toBe("0:48");
    expect(formatElapsed(760_400)).toBe("12:40");
    expect(formatElapsed(3_725_000)).toBe("1:02:05");
    expect(formatElapsed(-5)).toBe("0:00");
  });

  it("도는 동안은 화면 시계(서버 시각부터) · 끝나면 CLI 값", () => {
    expect(taskElapsed(agent(), () => 61_000)).toBe(60_000);
    expect(taskElapsed(agent({ status: "completed", ms: 1_265_000 }), () => 99_999_999)).toBe(1_265_000);
    expect(taskElapsed(agent({ startedAt: undefined, ms: 500 }), () => 9_000)).toBe(500);
  });

  it("toolTaskLine — 그 호출의 작업만 · 에이전트만 지금 하는 일 · 수치", () => {
    const m = tasksOf([agent({ activity: "Running cargo test", tools: 34 }), { id: "s", item: "toolu_2", kind: "shell", background: true, status: "running", description: "dev", activity: null, tools: null, ms: null, startedAt: 0 }]);
    expect(line(m, "toolu_9", 5)).toBeNull();
    expect(line(m, undefined, 5)).toBeNull();
    expect(line(m, "toolu_1", 11_000)).toEqual({ running: true, status: "running", activity: "Running cargo test", meta: { kind: "tools", n: 34 }, elapsed: 10_000 });
    expect(line(m, "toolu_2", 2_000)).toEqual({ running: true, status: "running", activity: null, meta: null, elapsed: 2_000 });
    const done = tasksOf([agent({ status: "stopped", activity: "Running x", tools: 2, ms: 7_000 })]);
    expect(line(done, "toolu_1", 1e9)).toEqual({ running: false, status: "stopped", activity: null, meta: { kind: "tools", n: 2 }, elapsed: 7_000 });
  });

  it("tasksByItem — 호출 id 로 찾고 · 같은 호출에 여럿이면 표 차례로 뒤의 것 · item 없는 작업은 빠진다", () => {
    const m = tasksOf([
      agent({ id: "a1", status: "completed", ms: 1 }),
      agent({ id: "a2", item: null }),
      agent({ id: "a3", activity: "second" }),
      agent({ id: "b1", item: "toolu_2", kind: "shell" }),
    ]);
    const by = tasksByItem(m);
    expect([...by.keys()].sort()).toEqual(["toolu_1", "toolu_2"]);
    expect(by.get("toolu_1")?.id).toBe("a3");
    expect(line(m, "toolu_1", 2_000)).toMatchObject({ running: true, activity: "second" });
    expect(tasksByItem({}).size).toBe(0);
  });

  it("시계는 도는 작업의 걸린 시간을 셀 때만 읽는다 · toolTaskRunning 은 시계가 없다", () => {
    const m = tasksByItem(tasksOf([agent(), agent({ id: "d", item: "toolu_d", status: "completed", ms: 5 }), agent({ id: "n", item: "toolu_n", startedAt: undefined })]));
    let reads = 0;
    const clock = () => (reads++, 9_000);
    expect(toolTaskLine(m, "toolu_none", clock)).toBeNull();
    expect(toolTaskLine(m, "toolu_d", clock)?.elapsed).toBe(5);
    expect(toolTaskLine(m, "toolu_n", clock)?.elapsed).toBeNull();
    expect(reads).toBe(0);
    expect(toolTaskLine(m, "toolu_1", clock)?.elapsed).toBe(8_000);
    expect(reads).toBe(1);
    expect([toolTaskRunning(m, "toolu_1"), toolTaskRunning(m, "toolu_d"), toolTaskRunning(m, "toolu_none"), toolTaskRunning(m, null)]).toEqual([true, false, false, false]);
  });

  it("toolTaskLine — 에이전트 이름표는 모델을 알 때만 · 셸에는 없다", () => {
    const tag = (t: Partial<TaskViewWire>) => line(tasksOf([agent(t)]), "toolu_1", 10_000)?.tag;
    expect(tag({})).toBeUndefined();
    expect(tag({ agentType: "Explore" })).toBeUndefined();
    expect(tag({ effort: "high" })).toBeUndefined();
    expect(tag({ model: "gpt-6.2-astra", effort: "high" })).toEqual({ model: "gpt-6.2-astra", effort: "high" });
    expect(tag({ status: "completed", agentType: "general-purpose", model: "claude-haiku-5-5", ms: 1 })).toEqual({ model: "claude-haiku-5-5", effort: null });
    expect(tag({ kind: "shell", agentType: "x", model: "y" })).toBeUndefined();
  });

  it("toolTaskLine — 수치는 목록 줄과 같은 규칙(토큰 우선 · 없으면 도구 수 · 셸은 없음 · 끝난 뒤에도)", () => {
    const meta = (t: Partial<TaskViewWire>) => line(tasksOf([agent(t)]), "toolu_1", 10_000)?.meta;
    expect(meta({ tokens: 31_800, tools: 3 })).toEqual({ kind: "tokens", n: 31_800 });
    expect(meta({ tokens: null, tools: 3 })).toEqual({ kind: "tools", n: 3 });
    expect(meta({ status: "completed", tokens: 36_400, tools: 4, ms: 269_000 })).toEqual({ kind: "tokens", n: 36_400 });
    expect(meta({ status: "failed", tokens: null, tools: 4, ms: 269_000 })).toEqual({ kind: "tools", n: 4 });
    expect(meta({ kind: "shell", tokens: 900, tools: 4 })).toBeNull();
  });
});

describe("목록 풍선 줄 · 멈추는 중", () => {
  it("bgRows — 종류 · 설명 · 셸 명령 · 지금 하는 일(에이전트) · 걸린 시간 · 멈추는 중", () => {
    const bg = bgOf([{ id: "a1", kind: "agent", description: "머리줄 칩", startedAt: 1_000 }, { id: "s1", kind: "shell", description: "하네스", startedAt: 5_000 }]);
    const tasks = tasksOf([agent({ activity: "Running cargo test" }), { id: "s1", item: "x", kind: "shell", background: true, status: "running", description: "하네스", command: "node h.mjs", activity: "무시", tools: null, ms: null }]);
    const rows = bgRows(bg, tasks, { s1: 9_000 }, 13_000);
    expect(rows).toEqual([
      { id: "a1", kind: "agent", description: "머리줄 칩", command: null, activity: "Running cargo test", tokens: null, model: null, elapsed: 12_000, stopping: false },
      { id: "s1", kind: "shell", description: "하네스", command: "node h.mjs", activity: null, tokens: null, model: null, elapsed: 8_000, stopping: true },
    ]);
    expect(bgRows(bg, tasks, { s1: 0 }, STOP_WAIT_MS + 1)[1].stopping).toBe(false);
  });

  it("bgRows — 에이전트 먼저 · 무리 안은 받은 차례 · 명령은 목록 줄 것이 먼저 · 없으면 null", () => {
    const bg = bgOf([
      { id: "s1", kind: "shell", description: "a", command: "cargo test" },
      { id: "a1", kind: "agent", description: "b" },
      { id: "o1", kind: "other", description: "c" },
      { id: "a2", kind: "agent", description: "d" },
    ]);
    const rows = bgRows(bg, tasksOf([{ id: "s1", kind: "shell", command: "old" }]), {}, 0);
    expect(rows.map((r) => r.id)).toEqual(["a1", "a2", "s1", "o1"]);
    expect(rows.map((r) => r.command)).toEqual([null, null, "cargo test", null]);
  });

  it("bgStack — 무리 둘 · 4개까지는 다 · 넘으면 3개 + 나머지 수", () => {
    const r = (id: string, kind: "agent" | "shell" | "other") => ({ id, kind });
    expect(bgStack([r("a", "agent"), r("s", "shell"), r("o", "other")])).toEqual({
      agents: { shown: [r("a", "agent")], more: 0, total: 1 },
      shells: { shown: [r("s", "shell"), r("o", "other")], more: 0, total: 2 },
    });
    const four = ["1", "2", "3", "4"].map((id) => r(id, "agent"));
    expect(bgStack(four).agents).toEqual({ shown: four, more: 0, total: STACK_MAX });
    const six = ["1", "2", "3", "4", "5", "6"].map((id) => r(id, "shell"));
    expect(bgStack(six).shells).toEqual({ shown: six.slice(0, 3), more: 3, total: 6 });
    expect(bgStack(six).agents).toEqual({ shown: [], more: 0, total: 0 });
  });

  it("taskOf — 토큰 수(꼴이 틀리면 null)", () => {
    expect(taskOf(agent({ tokens: 29_400 }))).toMatchObject({ tokens: 29_400 });
    expect(taskOf({ ...agent(), tokens: "29400" })!.tokens).toBeNull();
    expect(taskOf({ id: "old", kind: "agent" })!.tokens).toBeNull();
  });

  it("bgRows — 수치는 토큰 수뿐 · 도구 수로 메우지 않는다", () => {
    const bg = bgOf([{ id: "a1", kind: "agent", description: "d" }]);
    const row = (t: Partial<TaskViewWire>) => bgRows(bg, tasksOf([agent(t)]), {}, 10_000)[0].tokens;
    expect(row({ tokens: 29_400, tools: 12 })).toBe(29_400);
    expect(row({ tokens: null, tools: 3 })).toBeNull();
    expect(row({ tokens: 0 })).toBeNull();
    expect(row({})).toBeNull();
  });

  it("bgRows — AI CLI 를 부른 셸은 에이전트 줄(그 CLI · -m 모델 · 설명) · 명령은 남긴다 · 에이전트 무리 앞으로", () => {
    const run = "cd C:/w; codex exec -m gpt-6.3-astra -C C:/w - < c.md > r.log 2>&1";
    const bg = bgOf([{ id: "s0", kind: "shell", description: "dev" }, { id: "s1", kind: "shell", description: "관문 압축 구현", command: run }]);
    const rows = bgRows(bg, {}, {}, 10_000, cliAgentCall);
    expect(rows.map((r) => [r.id, r.kind, r.cli ?? null])).toEqual([["s1", "agent", "codex"], ["s0", "shell", null]]);
    expect(rows[0]).toMatchObject({ description: "관문 압축 구현", command: run, model: { name: "gpt-6.3-astra", effort: null }, tokens: null, activity: null });
    expect(bgRows(bg, {}, {}, 10_000)[1].kind).toBe("shell");
  });

  it("bgAgentCount — 에이전트와 AI CLI 를 부른 셸만 센다(판정을 받을 때) · 다른 셸은 세지 않는다", () => {
    const bg = bgOf([{ id: "a", kind: "agent", description: "x" }, { id: "s", kind: "shell", description: "dev", command: "npm run dev" }, { id: "c", kind: "shell", description: "c", command: "codex exec -" }]);
    expect(bgAgentCount(bg, cliAgentCall)).toBe(2);
    expect(bgAgentCount(bg)).toBe(1);
  });

  it("bgRows — 셸 줄에는 수치가 없다", () => {
    const sh = { id: "s1", item: "x", kind: "shell", background: true, status: "running", description: "dev", activity: null, tools: 4, tokens: 900, ms: null };
    const r = bgRows(bgOf([{ id: "s1", kind: "shell", description: "dev" }]), tasksOf([sh]), {}, 600_000)[0];
    expect(r.tokens).toBeNull();
  });

  it("bgRows — 모델은 에이전트 줄에 원문 그대로 · 강도는 있을 때만 · 모르면 null · 셸에는 없다", () => {
    const bg = bgOf([{ id: "a1", kind: "agent", description: "d" }]);
    const model = (t: Partial<TaskViewWire>) => bgRows(bg, tasksOf([agent(t)]), {}, 10_000)[0].model;
    expect(model({ model: "claude-opus-5-5", effort: "high" })).toEqual({ name: "claude-opus-5-5", effort: "high" });
    expect(model({ model: "gpt-6.2-astra" })).toEqual({ name: "gpt-6.2-astra", effort: null });
    expect(model({ effort: "high" })).toBeNull();
    expect(model({})).toBeNull();
    expect(bgRows(bg, {}, {}, 10_000)[0].model).toBeNull();
    const sh = { id: "s1", item: "x", kind: "shell", background: true, status: "running", description: "dev", activity: null, tools: null, ms: null, model: "y", effort: "high" };
    expect(bgRows(bgOf([{ id: "s1", kind: "shell", description: "dev" }]), tasksOf([sh]), {}, 600_000)[0].model).toBeNull();
  });

  it("keepStopping — 목록에서 빠지면 · 시한이 지나면 푼다", () => {
    const bg = bgOf([{ id: "a1", kind: "agent", description: "d" }]);
    expect(keepStopping({ a1: 100, gone: 100 }, bg, 200)).toEqual({ a1: 100 });
    expect(keepStopping({ a1: 100 }, bg, 100 + STOP_WAIT_MS)).toEqual({});
  });

  it("pushStep — 에이전트의 지금 하는 일이 바뀔 때만 · 걸린 시간 · 상한", () => {
    const a = agent({ activity: "Reading a.ts", startedAt: 1_000 });
    const s1 = pushStep(undefined, a, 4_000);
    expect(s1).toEqual([{ ms: 3_000, text: "Reading a.ts" }]);
    expect(pushStep(s1!, a, 9_000)).toBeNull();
    expect(pushStep(s1!, agent({ activity: null }), 9_000)).toBeNull();
    expect(pushStep(undefined, { ...a, kind: "shell" }, 9_000)).toBeNull();
    expect(pushStep(s1!, { ...a, activity: "Reading b.ts", startedAt: undefined }, 9_000)).toEqual([...s1!, { ms: null, text: "Reading b.ts" }]);
    let many: ReturnType<typeof pushStep> = [];
    for (let i = 0; i < STEPS_MAX + 5; i++) many = pushStep(many!, agent({ activity: `s${i}` }), 2_000 + i)!;
    expect(many).toHaveLength(STEPS_MAX);
    expect(many![STEPS_MAX - 1].text).toBe(`s${STEPS_MAX + 4}`);
  });

  it("keepSteps — 작업 표에서 빠진 작업의 기록은 버린다", () => {
    const steps = { a1: [{ ms: 0, text: "x" }], gone: [{ ms: 0, text: "y" }] };
    expect(keepSteps(steps, tasksOf([agent()]))).toEqual({ a1: steps.a1 });
  });

  it("foldSteps — 빠진 작업은 버리고 바뀐 에이전트만 쌓는다 · 그대로면 같은 표", () => {
    const tasks = tasksOf([agent({ activity: "Reading a.ts" }), agent({ id: "a2", activity: null })]);
    const s1 = foldSteps({ gone: [{ ms: 0, text: "y" }] }, tasks, 3_000);
    expect(s1).toEqual({ a1: [{ ms: 2_000, text: "Reading a.ts" }] });
    expect(foldSteps(s1, tasks, 9_000)).toBe(s1);
    const s2 = foldSteps(s1, upsertTask(tasks, agent({ activity: "Reading b.ts" })), 9_000);
    expect(s2.a1.map((x) => x.text)).toEqual(["Reading a.ts", "Reading b.ts"]);
  });

  it("tasksTicking — 목록이 있거나 도는 작업이 있을 때만", () => {
    expect(tasksTicking({}, [])).toBe(false);
    expect(tasksTicking(tasksOf([agent({ status: "completed" })]), [])).toBe(false);
    expect(tasksTicking(tasksOf([agent()]), [])).toBe(true);
    expect(tasksTicking({}, bgOf([{ id: "s", kind: "shell", description: "" }]))).toBe(true);
  });
});

describe("Codex 모양 — 같은 사건 · 다른 재료", () => {
  const SUB = "01a00000-0000-7000-8000-0000000000e2";
  const EXEC = "exec-00000000-0000-4000-8000-0000000000b1";

  it("에이전트 — 작업 id = 하위 스레드 · 설명 = 이름 마디뿐 · 진행은 띄움 줄(call_…) 에", () => {
    const spawned = taskOf({ id: SUB, item: "call_fake1", kind: "agent", background: false, status: "running", description: "ping", activity: null, tools: null, ms: null, startedAt: 1_000 });
    let tasks = upsertTask({}, spawned!);
    tasks = upsertTask(tasks, { ...spawned!, activity: "ping -n 6 127.0.0.1", tools: 1 });
    expect(line(tasks, "call_fake1", 6_000)).toEqual({ running: true, status: "running", activity: "ping -n 6 127.0.0.1", meta: { kind: "tools", n: 1 }, elapsed: 5_000 });
    tasks = upsertTask(tasks, { ...spawned!, status: "completed", activity: "ping -n 6 127.0.0.1", tools: 1, ms: 16_847 });
    expect(line(tasks, "call_fake1", 60_000)).toEqual({ running: false, status: "completed", activity: null, meta: { kind: "tools", n: 1 }, elapsed: 16_847 });
    const rows = bgRows([{ id: SUB, kind: "agent", description: "ping", startedAt: 1_000 }], { [SUB]: { ...spawned!, activity: "fileChange" } }, {}, 4_000);
    expect(rows[0]).toMatchObject({ id: SUB, kind: "agent", description: "ping", activity: "fileChange", elapsed: 3_000 });
  });

  it("셸 — 작업 id = 도구 줄 id(exec-…) · 설명 = 명령 글 · 지금 하는 일 · 도구 수 없음", () => {
    const sh = taskOf({ id: EXEC, item: EXEC, kind: "shell", background: true, status: "running", description: "ping -n 60 127.0.0.1", activity: null, tools: null, ms: null, startedAt: 2_000 })!;
    const tasks = upsertTask({}, sh);
    expect(line(tasks, EXEC, 5_000)).toEqual({ running: true, status: "running", activity: null, meta: null, elapsed: 3_000 });
    expect(bgRows(bgOf([{ id: EXEC, kind: "shell", description: "ping -n 60 127.0.0.1", startedAt: 2_000 }]), tasks, {}, 5_000)[0]).toMatchObject({
      description: "ping -n 60 127.0.0.1",
      activity: null,
    });
    // 하위 에이전트가 남긴 터미널은 본 대화 도구 줄이 없다(item null) — 목록에만
    const orphan = upsertTask({}, { ...sh, id: "exec-sub", item: null });
    expect(line(orphan, "exec-sub", 5_000)).toBeNull();
    expect(bgAgentCount(bgOf([{ id: EXEC, kind: "shell", description: "x" }]))).toBe(0);
  });
});
