// 지난 대화 줄의 스웜 — 표식 넷 · 스웜 하나에 줄 하나 · 조정자 대화의 보일 폴더.
import { describe, expect, it } from "vitest";
import { conversationsInFolder } from "$lib/project-start";
import { flatConversations, type AgentConversation, type ConversationList } from "$lib/agent-sessions";
import { albumConvos, albumMarkOf, albumNameOfConv, linkedRunsOfConv, swarmDeleteInfo, type TileAlbumConvs } from "./convo-albums";
import type { RunSummary } from "./model/types";

const REPO = "C:/work/auth";
const SERVER = "C:/Users/me/AppData/Roaming/aynx-dev/producer/pc-1";
const P1 = "0199aaaa-1111-4222-8333-444444444444";
const P2 = "0199bbbb-1111-4222-8333-444444444444";
const Q = "0199cccc-1111-4222-8333-444444444444";
const ORIGIN = "0199dddd-1111-4222-8333-444444444444";

function run(extra: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: "r1", name: "스웜", state: "running", orphaned: false, gen: 1, createdAt: 1, updatedAt: 10, repo: REPO, latestSeq: 1,
    taskCount: 1, taskStates: {}, attemptCount: 1, coordinatorAttached: true, origin: { by: "ai", producer: "pc-1" },
    running: { write: 1, judge: 0 }, hold: null, adoptable: { restore: false, autoResume: false, why: "running" },
    coordinatorChat: "pc-1", producers: ["pc-1"], producerConvs: [P1], merged: false, approvalsPending: 0, worktreesLeft: 1, wake: null,
    ...extra,
  } as RunSummary;
}
function convo(id: string, cwd: string, agent = "codex", updatedAt = 5): AgentConversation {
  return { agent, id, cwd, branch: null, title: id.slice(4, 8), titleSource: "prompt", startedAt: null, updatedAt, model: null, forkedFrom: null, cwdExists: true } as AgentConversation;
}
function list(...rows: AgentConversation[]): ConversationList {
  return { groups: [{ cwd: REPO, exists: true, sessions: rows.filter((r) => r.cwd === REPO), more: false }], others: rows.filter((r) => r.cwd !== REPO), othersMore: false };
}

describe("표식 넷", () => {
  it("진행 중 · 승인 대기 n · 멈춤 · 병합 대기", () => {
    expect(albumMarkOf(run())).toEqual({ kind: "live", n: 0 });
    expect(albumMarkOf(run({ state: "stopping" }))).toEqual({ kind: "live", n: 0 });
    expect(albumMarkOf(run({ approvalsPending: 2 }))).toEqual({ kind: "approval", n: 2 });
    expect(albumMarkOf(run({ state: "paused", approvalsPending: 1 }))).toEqual({ kind: "approval", n: 1 });
    expect(albumMarkOf(run({ state: "paused" }))).toEqual({ kind: "paused", n: 0 });
    expect(albumMarkOf(run({ hold: { reason: "x" } as never }))).toEqual({ kind: "paused", n: 0 });
    expect(albumMarkOf(run({ state: "stopped", worktreesLeft: 2 }))).toEqual({ kind: "paused", n: 0 });
    expect(albumMarkOf(run({ state: "orphaned", orphaned: true, previousState: "running", worktreesLeft: 1 }))).toEqual({ kind: "paused", n: 0 });
    expect(albumMarkOf(run({ state: "done", worktreesLeft: 3 }))).toEqual({ kind: "merge", n: 0 });
    expect(albumMarkOf(run({ state: "orphaned", orphaned: true, previousState: "done", worktreesLeft: 1 }))).toEqual({ kind: "merge", n: 0 });
  });

  it("병합 · 정리가 끝나면 사라진다 · 끝난 스웜의 승인 수는 보지 않는다", () => {
    expect(albumMarkOf(run({ state: "done", merged: true, worktreesLeft: 3 }))).toBeNull();
    expect(albumMarkOf(run({ state: "done", worktreesLeft: 0 }))).toBeNull();
    expect(albumMarkOf(run({ state: "stopped", worktreesLeft: 0 }))).toBeNull();
    expect(albumMarkOf(run({ state: "done", approvalsPending: 3, worktreesLeft: 0 }))).toBeNull();
  });
  it("버린 스웜은 작업 폴더가 남아도 표식이 없다", () => {
    expect(albumMarkOf(run({ state: "stopped", discarded: true, worktreesLeft: 2 }))).toBeNull();
    expect(albumMarkOf(run({ state: "done", discarded: true, worktreesLeft: 1 }))).toBeNull();
    expect(albumMarkOf(run({ state: "done", discarded: false, worktreesLeft: 1 }))).toEqual({ kind: "merge", n: 0 });
  });
});

describe("스웜 하나에 줄 하나", () => {
  it("Codex 조정자 대화(서버 자리)는 저장소 폴더의 줄로 보이고 표식이 붙는다", () => {
    const out = albumConvos(list(convo(P1, SERVER), convo(ORIGIN, REPO, "codex", 3)), [run()], []);
    const here = conversationsInFolder(out.list, REPO);
    expect(here.map((s) => s.id)).toEqual([P1, ORIGIN]);
    expect(here[0]).toMatchObject({ cwd: REPO, cwdExists: true });
    expect(out.rows.get(P1)).toEqual({ runId: "r1", repo: REPO, mark: { kind: "live", n: 0 }, producer: true });
    expect(out.rows.has(ORIGIN)).toBe(false);
    expect(conversationsInFolder(out.list, SERVER)).toEqual([]);
  });

  it("스웜 대화의 제목 — 서버 목록의 제목(갈라 온 대화의 것) 그대로 · 대체 글이면 스웜 이름(12-14 실기 7)", () => {
    const kept = { ...convo(P1, SERVER), title: "안녕. 한 줄로만" };
    expect(flatConversations(albumConvos(list(kept), [run()], []).list!).map((s) => s.title)).toEqual(["안녕. 한 줄로만"]);
    const fb = { ...convo(P1, SERVER), title: "Codex · main", titleSource: "fallback" } as AgentConversation;
    const other = { ...convo(ORIGIN, REPO, "codex", 3), title: "Codex · dev", titleSource: "fallback" } as AgentConversation;
    const out = flatConversations(albumConvos(list(fb, other), [run({ name: "스웜 A" })], []).list!);
    expect(out.map((s) => [s.id, s.title])).toEqual([[P1, "스웜 A"], [ORIGIN, "Codex · dev"]]);
    expect(albumNameOfConv(P1.toUpperCase(), [run({ name: " 스웜 A " })])).toBe("스웜 A");
    expect(albumNameOfConv(Q, [run({ chatConvs: [Q] })])).toBe("스웜");
    expect(albumNameOfConv(ORIGIN, [run()])).toBeNull();
  });

  it("다시 연 조정자의 앞 대화는 숨기고 마지막 것만", () => {
    const out = albumConvos(list(convo(P1, SERVER), convo(P2, SERVER)), [run({ producerConvs: [P1, P2] })], []);
    expect(flatConversations(out.list).map((s) => s.id)).toEqual([P2]);
    expect([...out.rows.keys()]).toEqual([P2]);
  });

  it("스웜 뒤 채팅에서는 그 타일이 잇는 대화에 표식 · 조정자 대화는 숨긴다", () => {
    const tiles: TileAlbumConvs[] = [{ conv: Q, runId: null, segments: [{ runId: "r1", conv: P1 }] }];
    const out = albumConvos(list(convo(P1, SERVER), convo(Q, REPO, "codex", 9), convo(ORIGIN, REPO)), [run({ state: "done" })], tiles);
    expect(flatConversations(out.list).map((s) => s.id).sort()).toEqual([ORIGIN, Q].sort());
    expect(out.rows.get(Q)).toMatchObject({ runId: "r1", mark: { kind: "merge" }, producer: false });
  });

  it("스웜 뒤 agy 채팅 타일을 닫아도 서버가 적은 대화(chatConvs) 한 줄만 · 조정자 대화는 숨긴다", () => {
    const out = albumConvos(list(convo(P1, SERVER, "agy"), convo(Q, REPO, "agy", 9)), [run({ state: "done", chatConvs: [Q] })], []);
    expect(flatConversations(out.list).map((s) => s.id)).toEqual([Q]);
    expect(out.rows.get(Q)).toMatchObject({ runId: "r1", mark: { kind: "merge" }, producer: false });
  });

  it("열린 조정자 잎의 대화가 먼저다(서버가 아직 적지 않은 대화)", () => {
    const tiles: TileAlbumConvs[] = [{ conv: P2, runId: "r1", segments: [] }];
    const out = albumConvos(list(convo(P1, SERVER), convo(P2, SERVER)), [run({ producerConvs: [P1] })], tiles);
    expect([...out.rows.keys()]).toEqual([P2]);
    expect(flatConversations(out.list).map((s) => s.id)).toEqual([P2]);
  });

  it("두 스웜을 이은 채팅 타일 — 그 대화는 표식이 있는 스웜 하나 · 지난 스웜은 제 조정자 대화 줄", () => {
    const P3 = "0199eeee-1111-4222-8333-444444444444";
    const tiles: TileAlbumConvs[] = [{ conv: Q, runId: null, segments: [{ runId: "r1", conv: P1 }, { runId: "r2", conv: P3 }] }];
    const runs = [run({ state: "done", merged: true, worktreesLeft: 0 }), run({ runId: "r2", producerConvs: [P3] })];
    const out = albumConvos(list(convo(P1, SERVER), convo(P3, SERVER), convo(Q, REPO)), runs, tiles);
    expect(out.rows.get(Q)).toMatchObject({ runId: "r2", mark: { kind: "live" } });
    expect(out.rows.get(P1)).toMatchObject({ runId: "r1", mark: null });
    expect(flatConversations(out.list).map((s) => s.id).sort()).toEqual([P1, Q].sort());
  });

  it("목록에 없는 스웜 · 빈 목록 · 대화를 모르는 스웜은 아무것도 바꾸지 않는다", () => {
    const l = list(convo(ORIGIN, REPO));
    expect(albumConvos(null, [run()], []).list).toBeNull();
    const out = albumConvos(l, [run({ producerConvs: [] })], [{ conv: Q, runId: "없는 스웜", segments: [] }]);
    expect(flatConversations(out.list)).toEqual(flatConversations(l));
    expect(out.rows.size).toBe(0);
  });
});

describe("작업자 · 검토자 대화는 숨긴다", () => {
  const W = "0199eeee-1111-4222-8333-444444444444";
  const R = "0199ffff-1111-4222-8333-444444444444";
  const WT = "C:/work/auth-wt/orch-d561e4bd-598f3b72";
  it("장부의 고정 대화 id · 대화 id 를 모르면 그 작업 자리 cwd", () => {
    const out = albumConvos(list(convo(P1, SERVER), convo(W, WT, "claude"), convo(R, "C:/elsewhere", "claude"), convo(ORIGIN, REPO)), [run({ workerConvs: [W.toUpperCase()], workerDirs: [WT] })], []);
    const ids = flatConversations(out.list!).map((s) => s.id);
    expect(ids).toContain(ORIGIN);
    expect(ids).toContain(R);
    expect(ids).not.toContain(W);
    const byDir = albumConvos(list(convo(W, `${WT}\\`.replaceAll("/", "\\"), "claude")), [run({ workerDirs: [WT] })], []);
    expect(flatConversations(byDir.list!)).toEqual([]);
  });
  it("제목은 보지 않는다 — 장부에 없는 대화는 [Aynx · worker …] 제목이어도 남는다", () => {
    const titled = { ...convo(W, "C:/other", "claude"), title: "[Aynx · worker att-1 · Task task-1]" };
    const out = albumConvos(list(titled), [run()], []);
    expect(flatConversations(out.list!).map((s) => s.id)).toEqual([W]);
  });
});

describe("대화 삭제 시 연결된 스웜 판정", () => {
  const W1 = "0199eeee-1111-4222-8333-444444444444";
  const W2 = "0199ffff-1111-4222-8333-444444444444";

  it("연결된 스웜이 없으면 차단 없음 · 워커 수 0", () => {
    expect(linkedRunsOfConv(ORIGIN, [run()])).toEqual([]);
    expect(swarmDeleteInfo(ORIGIN, [run()])).toEqual({ runs: [], blocker: null, workerCount: 0 });
  });

  it("진행 중 · 미정리 · 남은 작업 폴더 순서로 차단한다", () => {
    expect(swarmDeleteInfo(P1, [run({ state: "running" })]).blocker).toBe("active");
    expect(swarmDeleteInfo(P1, [run({ state: "paused" })]).blocker).toBe("active");
    expect(swarmDeleteInfo(P1, [run({ state: "done", merged: false, discarded: false, worktreesLeft: 0 })]).blocker).toBe("unsettled");
    expect(swarmDeleteInfo(P1, [run({ state: "stopped", merged: false, discarded: false, worktreesLeft: 0 })]).blocker).toBe("unsettled");
    expect(swarmDeleteInfo(P1, [run({ state: "done", merged: true, worktreesLeft: 1 })]).blocker).toBe("worktrees");
    expect(swarmDeleteInfo(P1, [run({ state: "stopped", discarded: true, worktreesLeft: 2 })]).blocker).toBe("worktrees");
  });

  it("병합 · 버림이 끝나고 작업 폴더가 없으면 삭제 허용 · 고유 워커 수를 센다", () => {
    const merged = run({ runId: "r1", state: "done", merged: true, worktreesLeft: 0, chatConvs: [Q], workerConvs: [W1, W1.toUpperCase()] });
    const discarded = run({ runId: "r2", state: "stopped", discarded: true, worktreesLeft: 0, chatConvs: [Q], workerConvs: [W1, W2] });
    const info = swarmDeleteInfo(Q.toUpperCase(), [merged, discarded]);
    expect(info.blocker).toBeNull();
    expect(info.runs.map((r) => r.runId)).toEqual(["r1", "r2"]);
    expect(info.workerCount).toBe(2);
  });

  it("두 스웜 중 하나라도 진행 중이면 차단 우선순위가 높다", () => {
    const settled = run({ runId: "r1", state: "done", merged: true, worktreesLeft: 0, chatConvs: [Q] });
    const live = run({ runId: "r2", state: "running", chatConvs: [Q] });
    expect(swarmDeleteInfo(Q, [settled, live]).blocker).toBe("active");
  });
});
