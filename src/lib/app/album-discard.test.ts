import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CleanupPreview, CleanupWorktreeRow } from "$lib/orchestration/model";
import { AlbumDiscard, cleanupProgress, discardDefaults } from "./album-discard.svelte.js";
import { leftoverCleanup } from "./leftover-cleanup.svelte.js";
import { askConfirm } from "./confirm-dialog.svelte.js";
import { showNotice } from "./notice";
import { refreshCoordinators } from "./orch-coordinators.svelte.js";
import { beginRemoval, worktreeRemoving } from "./worktree-branch.svelte.js";
import { loadWorktrees } from "./worktrees.svelte.js";
import type { Project } from "$lib/projects";

vi.hoisted(() => { vi.stubGlobal("$state", <T>(value: T) => value); });
const api = vi.hoisted(() => ({
  runDetail: vi.fn(),
  runSnapshot: vi.fn(),
  stopRun: vi.fn(),
  cleanupPreview: vi.fn(),
  cleanupRun: vi.fn().mockResolvedValue({ worktrees: [], refs: [], failed: [] }),
}));
vi.mock("$lib/orchestration/api", () => api);
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("./confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn() }));
vi.mock("./notice", () => ({ showNotice: vi.fn() }));
vi.mock("./orch-notice-quiet", () => ({ quietRunEnded: vi.fn() }));
vi.mock("./orch-coordinators.svelte.js", () => ({ refreshCoordinators: vi.fn() }));
vi.mock("./project-list.svelte.js", () => ({ projects: () => [{ host: null, path: "C:/repo" }] }));
vi.mock("./worktrees.svelte.js", () => ({ loadWorktrees: vi.fn() }));
vi.mock("./remote-home.svelte.js", () => ({ liveSessionFor: vi.fn() }));
vi.mock("./focus-return.svelte.js", () => ({ rememberFocusOrigin: vi.fn(), returnFocus: vi.fn() }));
vi.mock("$lib/toast.svelte.js", () => ({ toast: {} }));
beforeEach(() => { vi.clearAllMocks(); });

const row = (path: string, over: Partial<CleanupWorktreeRow> = {}): CleanupWorktreeRow => ({
  path, attemptId: "a", taskId: "t", taskTitle: path, taskState: "accepted", exists: true, inUse: false,
  integrated: true, eligible: true, defaultChecked: true, ...over,
});
const refs: CleanupPreview["refs"] = [
  { kind: "int", name: "refs/aynx/orch/r/int", oid: "1", eligible: false, blocker: "not-exported", defaultChecked: false },
  { kind: "candidate", name: "refs/aynx/orch/r/candidate/j", oid: "2", eligible: true, defaultChecked: true },
  { kind: "accepted", name: "refs/aynx/orch/r/accepted/t", oid: "3", eligible: true, defaultChecked: false },
];

describe("스웜 버리기", () => {
  const stopped = { runId: "a", state: "stopped" as const };
  const preview = { ...stopped, worktrees: [row("one")], refs, tempPending: [] };

  it("멈춤 대기와 버리기는 별개다. 폴더 선택 전이나 취소 뒤에는 지우지 않는다", async () => {
    const dialog = new AlbumDiscard();
    vi.mocked(askConfirm).mockResolvedValueOnce(true);
    let stoppedNow!: () => void;
    api.runDetail.mockReturnValueOnce(new Promise((resolve) => { stoppedNow = () => resolve(stopped); }));
    api.cleanupPreview.mockResolvedValueOnce(preview);
    const pending = dialog.start({ ...stopped, state: "running" });
    await Promise.resolve();
    expect(cleanupProgress("a")).toBe("stopping");
    expect(api.stopRun).toHaveBeenCalledOnce();
    await new AlbumDiscard().start(stopped);
    await dialog.confirm();
    expect(api.cleanupPreview).not.toHaveBeenCalled();
    stoppedNow();
    await pending;
    expect(dialog.open).toBe(true);
    dialog.cancel();
    await dialog.confirm();
    expect(api.cleanupRun).not.toHaveBeenCalled();
    expect(cleanupProgress("a")).toBeUndefined();
  });

  it("확인하면 바로 닫고 중복을 막는다. 실패해도 다른 스웜의 창은 그대로다", async () => {
    const dialog = new AlbumDiscard();
    api.cleanupPreview.mockResolvedValueOnce(preview).mockResolvedValueOnce({ ...preview, runId: "b" });
    let fail!: (reason: string) => void;
    api.cleanupRun.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const project = { path: "C:/repo", host: null } as Project;
    await dialog.start({ ...stopped, repo: project.path });
    const pending = dialog.confirm();
    expect(worktreeRemoving(project, row("one"))).toBe(true);
    expect(dialog.open).toBe(false);
    expect(cleanupProgress("a")).toBe("deleting");
    await dialog.confirm();
    await new AlbumDiscard().start(stopped);
    expect(api.cleanupPreview).toHaveBeenCalledOnce();
    expect(api.cleanupRun).toHaveBeenCalledExactlyOnceWith("a", ["one"], [], true, true);
    await dialog.start({ ...stopped, runId: "b" });
    fail("locked");
    await pending;
    expect(worktreeRemoving(project, row("one"))).toBe(false);
    expect(showNotice).toHaveBeenCalledOnce();
    expect(cleanupProgress("a")).toBeUndefined();
    expect(dialog.clean?.runId).toBe("b");
    dialog.cancel();
  });

  it("이미 삭제 중인 폴더를 고르면 버리지 않고 다시 시도하라고 알린다", async () => {
    const project = { path: "C:/repo", host: null } as Project;
    const finish = beginRemoval(project, "one", null);
    try {
      api.cleanupPreview.mockResolvedValueOnce(preview);
      const dialog = new AlbumDiscard();
      await dialog.start({ ...stopped, repo: project.path });
      await dialog.confirm();
      expect(api.cleanupRun).not.toHaveBeenCalled();
      expect(showNotice).toHaveBeenCalledWith("app.cleanupSkipped");
      expect(cleanupProgress("a")).toBeUndefined();
    } finally {
      finish();
    }
  });

  it("버린 뒤 목록을 읽는 동안 표시를 유지하고 읽기가 실패해도 푼다", async () => {
    let rejectRead!: (reason: Error) => void;
    vi.mocked(loadWorktrees).mockReturnValueOnce(new Promise<void>((_, reject) => { rejectRead = reject; }));
    api.cleanupPreview.mockResolvedValueOnce(preview);
    const dialog = new AlbumDiscard();
    await dialog.start({ ...stopped, repo: "C:/repo" });
    const pending = dialog.confirm();
    await Promise.resolve();
    expect(loadWorktrees).toHaveBeenCalledOnce();
    expect(cleanupProgress("a")).toBe("deleting");
    rejectRead(new Error("read failed"));
    await pending;
    expect(cleanupProgress("a")).toBeUndefined();
  });

  it("남은 폴더는 스웜마다 직접 확인하고 뒤늦은 응답은 다음 선택에 손대지 않는다", async ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const lc = leftoverCleanup;
    api.runSnapshot.mockResolvedValueOnce(["a", "b"].map((runId) => ({ ...stopped, runId, merged: true, worktreesLeft: 1 })));
    api.cleanupPreview.mockResolvedValueOnce(preview).mockResolvedValueOnce({ ...preview, runId: "b", worktrees: [row("two")] });
    let done!: () => void;
    api.cleanupRun.mockReturnValueOnce(new Promise((resolve) => { done = () => resolve({ worktrees: ["one"], refs: [], failed: [] }); }));
    await lc.open();
    const a = lc.current!;
    expect(lc.confirmLocked).toBe(true);
    vi.advanceTimersByTime(500);
    const pending = lc.confirm(a);
    expect(lc.current?.runId).toBe("b");
    expect(lc.wt).toEqual(["two"]);
    await lc.confirm(a);
    expect(api.cleanupRun).toHaveBeenCalledExactlyOnceWith("a", ["one"], [], false, false);
    expect(cleanupProgress("a")).toBe("deleting");
    vi.advanceTimersByTime(499);
    await lc.confirm(lc.current!);
    vi.advanceTimersByTime(1);
    expect(lc.confirmLocked).toBe(false);
    await lc.confirm(lc.current!, 2);
    expect(lc.current?.runId).toBe("b");
    expect(api.cleanupRun).toHaveBeenCalledOnce();
    await lc.confirm(lc.current!);
    expect(lc.current).toBeNull();
    expect(cleanupProgress("b")).toBeUndefined();
    expect(cleanupProgress("a")).toBe("deleting");
    done();
    await pending;
    expect(cleanupProgress("a")).toBeUndefined();
    expect(refreshCoordinators).toHaveBeenCalledTimes(2);
  });

  it("통합 여부와 관계없이 고를 수 있는 폴더만 고른다. 자동으로 정리할 ref 는 세지 않는다", () => {
    const worktrees = [
      row("integrated"), row("other", { integrated: false, defaultChecked: false }),
      row("locked", { eligible: false, inUse: true }), row("missing", { exists: false, eligible: false }),
    ];
    expect(discardDefaults({ worktrees, refs })).toEqual({ worktrees: ["integrated", "other"], refs: [] });
  });

  it("폴더가 없어도 버릴 수 있고 기존 ref 의 선택이나 차단 여부는 서버에 보내지 않는다", async () => {
    api.cleanupPreview.mockResolvedValueOnce({ runId: "r", state: "stopped", worktrees: [], refs, tempPending: [] });
    const dialog = new AlbumDiscard();
    await dialog.start({ runId: "r", state: "stopped" });
    expect(dialog.open).toBe(true);
    expect(dialog.clean?.refs).toEqual([]);
    expect(dialog.wt).toEqual([]);
    await dialog.confirm();
    expect(api.cleanupRun).toHaveBeenCalledWith("r", [], [], true, true);
    expect(dialog.open).toBe(false);
  });
});
