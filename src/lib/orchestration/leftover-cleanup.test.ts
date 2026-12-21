import { describe, expect, it } from "vitest";
import type { CleanupPreview, CleanupWorktreeRow, RunSummary } from "./model";
import { cleanupAlbumDefaults, cleanupAlbums, cleanupCandidates, cleanupLine, settledAlbum, settledPreview } from "./leftover-cleanup";

const run = (over: Partial<RunSummary>): RunSummary =>
  ({ runId: "r1", name: "스웜", state: "done", repo: "C:/repo", worktreesLeft: 2, merged: true, ...over }) as RunSummary;

const wt = (path: string, eligible: boolean, defaultChecked: boolean): CleanupWorktreeRow => ({
  path, attemptId: "a", taskId: "t", taskTitle: path, taskState: "accepted", exists: true, inUse: false, integrated: defaultChecked, eligible, defaultChecked,
});

const preview = (worktrees: CleanupWorktreeRow[], refs: CleanupPreview["refs"] = []): CleanupPreview => ({
  runId: "r1", state: "done", worktrees, refs, tempPending: [],
});

describe("남은 스웜 작업 폴더 정리(명령 팔레트)", () => {
  it("병합한 끝난 스웜만 — 병합 안 한 스웜 · 도는 스웜은 넣지 않는다", () => {
    expect(settledAlbum(run({}))).toBe(true);
    expect(settledAlbum(run({ merged: false }))).toBe(false);
    expect(settledAlbum(run({ merged: undefined }))).toBe(false);
    expect(settledAlbum(run({ state: "running" }))).toBe(false);
    expect(settledAlbum(run({ state: "paused" }))).toBe(false);
    expect(settledAlbum(run({ state: "stopped" }))).toBe(true);
  });

  it("버린 스웜도 대상 · 병합도 버림도 아닌 스웜은 어떤 상태여도 절대 넣지 않는다", () => {
    expect(settledAlbum(run({ merged: false, discarded: true, state: "stopped" }))).toBe(true);
    expect(settledAlbum(run({ merged: false, discarded: true, state: "running" }))).toBe(false);
    for (const state of ["done", "stopped", "orphaned", "running", "paused", "stopping"] as const) {
      expect(settledAlbum(run({ state, merged: false, discarded: false }))).toBe(false);
      expect(settledAlbum(run({ state, merged: undefined, discarded: undefined }))).toBe(false);
    }
    const rows = [run({ runId: "m" }), run({ runId: "d", merged: false, discarded: true }), run({ runId: "u", merged: false }), run({ runId: "u2", merged: undefined, state: "stopped" })];
    expect(cleanupCandidates(rows).map((r) => r.runId)).toEqual(["m", "d"]);
  });

  it("버린 스웜은 통합 안 된 작업 폴더까지 고른다(버리기 창에서 사람이 본 묶음) · 병합한 스웜은 통합된 것만 기본으로", () => {
    const p = preview([wt("safe", true, true), wt("review", true, false), wt("blocked", false, false)]);
    const [d] = cleanupAlbums([{ run: run({ runId: "d", merged: false, discarded: true }), preview: p }]);
    expect(d.discarded).toBe(true);
    expect(cleanupAlbumDefaults(d).worktrees).toEqual(["safe", "review"]);
    expect(cleanupLine([d])).toEqual({ worktrees: 2, albums: 1 });
    const [m] = cleanupAlbums([{ run: run({ runId: "m" }), preview: p }]);
    expect(cleanupAlbumDefaults(m).worktrees).toEqual(["safe"]);
    expect(m.preview.worktrees.map((w) => w.path)).toEqual(["safe", "review", "blocked"]);
  });

  it("폴더가 남은 스웜만 미리보기를 읽는다", () => {
    const rows = [run({ runId: "a" }), run({ runId: "b", worktreesLeft: 0 }), run({ runId: "c", merged: false })];
    expect(cleanupCandidates(rows).map((r) => r.runId)).toEqual(["a"]);
  });

  it("통합 안 됨(기본 꺼짐) · 막힌 폴더는 남기고, 사라진 폴더와 자동으로 정리할 ref 는 고름에서 뺀다", () => {
    const gone = { ...wt("gone", false, false), exists: false, blocker: "missing" };
    const p = settledPreview(preview([wt("safe", true, true), wt("review", true, false), wt("blocked", false, false), gone], [
      { name: "refs/aynx/orch/x/int", kind: "int", oid: "1", eligible: true, defaultChecked: true },
      { name: "refs/aynx/orch/x/candidate/j", kind: "candidate", oid: "2", eligible: true, defaultChecked: true },
      { name: "refs/aynx/orch/x/accepted/t", kind: "accepted", oid: "3", eligible: false, defaultChecked: false, blocker: "worktree-left" },
    ]));
    expect(p.worktrees.map((w) => w.path)).toEqual(["safe", "review", "blocked"]);
    expect(p.refs).toEqual([]);
  });

  it("ref 만 남으면 정리 창을 열지 않고, 폴더가 있어도 ref 는 제출하거나 개수에 넣지 않는다", () => {
    const refs = [{ name: "refs/aynx/orch/x/int", kind: "int", oid: "1", eligible: true, defaultChecked: true }];
    const rows = cleanupAlbums([
      { run: run({ runId: "zero" }), preview: preview([], refs) },
      { run: run({ runId: "busy" }), preview: preview([wt("busy", false, false)], refs) },
      { run: run({ runId: "one" }), preview: preview([wt("one", true, true)], refs) },
    ]);
    expect(cleanupLine(rows)).toEqual({ worktrees: 1, albums: 1 });
    expect(cleanupAlbumDefaults(rows[0])).toEqual({ worktrees: ["one"], refs: [] });
  });

  it("부분 병합에서 빠진 작업(실기 10) — 병합한 중단 스웜의 통합 안 된 폴더만 남아도 창에 서고, 기본은 꺼짐(사람이 골라야 지운다)", () => {
    const gone = { ...wt("t1", false, false), exists: false, blocker: "missing", integrated: true };
    const [c] = cleanupAlbums([{ run: run({ runId: "c", state: "stopped", worktreesLeft: 1 }), preview: preview([gone, wt("t2", true, false)]) }]);
    expect(c.runId).toBe("c");
    expect(c.discarded).toBe(false);
    expect(c.preview.worktrees.map((w) => [w.path, w.eligible, w.defaultChecked])).toEqual([["t2", true, false]]);
    expect(cleanupAlbumDefaults(c)).toEqual({ worktrees: [], refs: [] });
    expect(cleanupLine([c])).toEqual({ worktrees: 1, albums: 1 });
    // 병합하지 않은 중단 스웜은 같은 폴더가 남아도 후보가 아니다
    expect(cleanupCandidates([run({ runId: "u", state: "stopped", merged: false, worktreesLeft: 1 })])).toEqual([]);
  });

  it("고를 것이 없는 스웜은 빼고, 없으면 null(토스트)", () => {
    const albums = cleanupAlbums([
      { run: run({ runId: "a" }), preview: preview([wt("a1", true, true), wt("a2", true, true)]) },
      { run: run({ runId: "b" }), preview: preview([wt("b1", true, false)]) },
      { run: run({ runId: "z" }), preview: preview([wt("z1", false, false)]) },
    ]);
    expect(albums.map((a) => a.runId)).toEqual(["a", "b"]);
    expect(cleanupLine(albums)).toEqual({ worktrees: 3, albums: 2 });
    expect(cleanupLine([])).toBeNull();
  });
});
