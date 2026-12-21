import { describe, expect, it, vi } from "vitest";
import type { CleanupPreview, CleanupWorktreeRow } from "$lib/orchestration/model";
import { AlbumDiscard, discardDefaults } from "./album-discard.svelte.js";

vi.hoisted(() => { vi.stubGlobal("$state", <T>(value: T) => value); });
const api = vi.hoisted(() => ({
  cleanupPreview: vi.fn(),
  cleanupRun: vi.fn().mockResolvedValue({ worktrees: [], refs: [], failed: [] }),
}));
vi.mock("$lib/orchestration/api", () => api);
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("./confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn() }));
vi.mock("./notice", () => ({ showNotice: vi.fn() }));
vi.mock("./orch-notice-quiet", () => ({ quietRunEnded: vi.fn() }));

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
