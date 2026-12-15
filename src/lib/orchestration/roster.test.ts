import { describe, expect, it } from "vitest";
import { rosterActivity, swarmRoster, type AttemptView, type RunDetail, type Tr } from "./model";

function worker(id: string, extra: Partial<AttemptView> = {}): AttemptView {
  return { id, roleId: id, taskId: "a", cli: "codex", kind: "write", gen: 1, startedAt: 1, state: "idle", ...extra };
}

function run(attempts: AttemptView[], extra: Partial<RunDetail> = {}): RunDetail {
  return {
    runId: "run", name: "스웜", state: "running", gen: 1, createdAt: 0, updatedAt: 0, repo: "", worktreeDir: "",
    limits: { maxTasks: 10, maxCallsPerMinute: 30, maxWaiters: 2, coordinationMinutes: 15, executionGraceMinutes: 5,
      maxConcurrentWorkers: 6, maxTotalWorkers: 20, maxDeliveries: 10 },
    remaining: { tasks: 1, callsThisMinute: 1, concurrentWorkers: 1, totalWorkers: 1, coordinationSeconds: 0, executionSeconds: 0 },
    executionDeadlineAt: 0, coordinationDeadlineAt: 0, coordinatorChat: null, coordinatorAttached: true, origin: { by: "human" },
    latestSeq: 1, attempts,
    tasks: ["a", "b"].map((id) => ({
      id, title: id, goal: "", state: "active", dependsOn: [], version: 1, createdAt: 0, updatedAt: 0,
    })),
    ...extra,
  };
}

const tr: Tr = (key, args) => args?.what ? `${key} · ${args.what}` : key;

describe("스웜 워커 목록", () => {
  it("같은 역할의 열린 시도는 함께 두고 옛 시도는 걷는다. 끝난 역할은 가장 최근 시도만 남는다", () => {
    const attempts = [
      worker("old", { state: "stopped", roleId: "api" }),
      worker("one", { roleId: "api", roleName: "API" }),
      worker("two", { roleId: "api", roleName: "API", taskId: "b", state: "running", workspace: "shared" }),
      worker("first", { roleId: "qa", state: "reported" }),
      worker("last", { roleId: "qa", state: "reported", startedAt: 2 }),
    ];
    const rows = swarmRoster(run([...attempts, attempts[1]]));
    expect(rows.map((r) => [r.attempt.id, r.token, r.icon])).toEqual([
      ["two", "#2", "playing"], ["one", "#1", "idle"], ["last", undefined, "done"],
    ]);
    expect(rows[0].attempt.workspace).toBe("shared");
    expect(attempts[0].id).toBe("old");
  });

  it("승인을 기다리는 임시 워커를 맨 앞에 놓고 가장 오래된 대기 요청을 표시한다", () => {
    const ask = {
      attemptId: "temp", at: 2, id: "x", turn: 1, requestId: "x", tool: "Bash", shown: "npm test",
      state: "pending" as const, canRemember: false,
    };
    const rows = swarmRoster(run([
      worker("live", { state: "running" }),
      worker("temp", { state: "running", adhoc: true, roleName: "테스트" }),
    ], { workerApprovals: [{ ...ask, id: "new", at: 3 }, { ...ask, id: "old", at: 1, state: "allowed" }, ask] }));
    expect(rows[0]).toMatchObject({ name: "테스트", icon: "paused", token: "테스트", approval: ask });
    expect(rosterActivity(rows[0], undefined, tr)).toBe("orch.inTile.track.doing.ask · npm test");
  });

  it("검토자는 역할 이름으로 표시하되 멘션을 넣지 않는다. 끊긴 스웜은 마지막 실행 기록을 현재 상태로 쓰지 않는다", () => {
    const d = run([worker("judge", { state: "running", kind: "judge" }), worker("idle")], {
      roles: [{ id: "judge", name: "검토", kind: "judge", cli: "codex", usable: true }],
    });
    expect(swarmRoster(d)[0]).toMatchObject({ name: "검토", icon: "reviewing", token: undefined });
    d.state = "orphaned";
    expect(swarmRoster(d).every((r) => !r.token && r.icon === "stopped")).toBe(true);
    expect(swarmRoster(run([]))).toEqual([]);
  });

  it("현재 턴의 도구만 표시하고 작업 폴더 아래는 상대 경로를 쓴다", () => {
    const [row] = swarmRoster(run([worker("a", {
      state: "running", worktree: "C:/repo", turns: [{ n: 2, outcome: "running", startedAt: 3, lastTool: "Read" }],
    })]));
    const recent = { tools: [{ name: "Edit", summary: "C:/repo/board.ts", pending: true }], lastAt: 4 };
    expect(rosterActivity(row, { status: "ok", recent }, tr)).toBe("orch.roster.activity · orch.bar.tool.files · board.ts");
    expect(rosterActivity(row, { status: "ok", recent: { ...recent, lastAt: 1 } }, tr)).toBe("orch.roster.activity · orch.inTile.track.tool.read");
  });
});
