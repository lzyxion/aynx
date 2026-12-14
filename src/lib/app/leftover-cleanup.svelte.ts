// 명령 팔레트 "남은 앨범 작업 폴더 정리…" · 병합한 앨범의 진행 칸 ⋯ — 서버의 자동 정리가 남긴 것(사람이 정리를 끈 병합 · 병합에 들지 않은 트랙 ·
// 버리기에서 고르지 않은 폴더 · 잠김)을 사람이 골라 지운다.
// 사람 Tauri 명령(`orchestration_cleanup_preview` · `orchestration_cleanup`)뿐이고 MCP 길은 없다. 앨범 하나씩 차례로 같은 정리 창을 띄운다.
import { cleanupPreview, cleanupRun, runSnapshot } from "$lib/orchestration/api";
import { keptBranchCount, orchReasonText } from "$lib/orchestration/model";
import { cleanupAlbumDefaults, cleanupAlbums, cleanupCandidates, type CleanupAlbum } from "$lib/orchestration/leftover-cleanup";
import { t } from "$lib/i18n/i18n.svelte.js";
import { showNotice } from "./notice";

class LeftoverCleanup {
  queue = $state<CleanupAlbum[]>([]);
  at = $state(0);
  wt = $state<string[]>([]);
  refs = $state<string[]>([]);
  branches = $state(false);
  busy = $state(false);
  loading = false;

  get current(): CleanupAlbum | null {
    return this.queue[this.at] ?? null;
  }

  #show(i: number): void {
    this.at = i;
    const a = this.queue[i];
    if (!a) return;
    const d = cleanupAlbumDefaults(a);
    this.wt = d.worktrees;
    this.refs = d.refs;
    this.branches = false;
  }

  /** 남은 것이 없으면 토스트만 · `runId` 를 주면 그 앨범만 */
  async open(runId?: string): Promise<void> {
    if (this.loading || this.queue.length > 0) return;
    this.loading = true;
    try {
      const runs = cleanupCandidates(await runSnapshot()).filter((r) => !runId || r.runId === runId);
      const rows = await Promise.all(runs.map(async (run) => {
        try { return { run, preview: await cleanupPreview(run.runId) }; } catch { return null; }
      }));
      const albums = cleanupAlbums(rows.filter((r) => r !== null));
      if (albums.length === 0) {
        showNotice(t("orch.leftover.none"));
        return;
      }
      this.queue = albums;
      this.#show(0);
    } catch (e) {
      showNotice(orchReasonText(String(e), t));
    } finally {
      this.loading = false;
    }
  }

  cancel(): void {
    this.queue = [];
  }

  /** 지우면 다음 앨범 · 실패하면 멈춘다 */
  async confirm(): Promise<void> {
    const a = this.current;
    if (!a || this.busy) return;
    this.busy = true;
    try {
      const r = await cleanupRun(a.runId, [...this.wt], [...this.refs], this.branches);
      const kept = keptBranchCount(r);
      const failed = (kept > 0 ? t("orch.cleanup.done.branchesKept", { n: kept }) : "") + (r.failed.length > 0 ? t("orch.cleanup.done.failed", { n: r.failed.length }) : "");
      showNotice(t("orch.cleanup.done", { wt: r.worktrees.length, refs: r.refs.length, failed }));
      if (this.at + 1 < this.queue.length) this.#show(this.at + 1);
      else this.queue = [];
    } catch (e) {
      showNotice(orchReasonText(String(e), t));
      this.queue = [];
    } finally {
      this.busy = false;
    }
  }
}

export const leftoverCleanup = new LeftoverCleanup();

export function openLeftoverCleanup(): Promise<void> {
  return leftoverCleanup.open();
}
