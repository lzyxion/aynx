// [스웜 버리기…] — 진행 칸 ⋯ 메뉴가 쓴다. 사람 Tauri 명령(`orchestration_stop` · `orchestration_cleanup` 의 `discard`)뿐이고 MCP 길은 없다.
// 돌고 있으면 먼저 멈추고(지금 중지와 같은 길), 지금의 정리 확인 창을 "통합되지 않았습니다" 묶음까지 그대로 띄워 확인받는다.
import { cleanupPreview, cleanupRun, runDetail, stopRun } from "$lib/orchestration/api";
import { settledPreview } from "$lib/orchestration/leftover-cleanup";
import { CLEANUP_BLOCKER_KEY, cleanupAvailable, discardNotice, orchReasonText, type CleanupPreview, type CleanupResult, type RunDetail } from "$lib/orchestration/model";
import { sameFolder } from "$lib/projects";
import { projects } from "./project-list.svelte.js";
import { beginRemoval, worktreeRemoving } from "./worktree-branch.svelte.js";
import { loadWorktrees } from "./worktrees.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";
import { askConfirm } from "./confirm-dialog.svelte.js";
import { showNotice } from "./notice";
import { quietRunEnded } from "./orch-notice-quiet";
import { refreshCoordinators } from "./orch-coordinators.svelte.js";
import { SvelteMap } from "svelte/reactivity";

// 같은 스웜을 여는 진행 칸들과 팔레트의 정리 창이 공유한다.
const progress = new SvelteMap<string, "asking" | "stopping" | "preview" | "deleting">();

export function cleanupProgress(id: string | null) {
  return id ? progress.get(id) : undefined;
}

interface CleanupSelection {
  id: string;
  repo?: string;
  preview: CleanupPreview;
  wt: string[];
  refs: string[];
  branches: boolean;
  discard: boolean;
}

export async function runCleanup(
  { id, repo, preview, wt, refs, branches, discard }: CleanupSelection,
  done: (r: CleanupResult) => void,
): Promise<void> {
  if (progress.has(id)) return;
  // 같은 폴더가 독에도 보인다. 스웜은 로컬 저장소만 쓴다.
  const project = repo ? projects().find((p) => !p.host && sameFolder(p.path, repo)) : null;
  const selected = preview.worktrees.filter((w) => wt.includes(w.path));
  if (project && selected.some((w) => worktreeRemoving(project, w))) {
    showNotice(t("app.cleanupSkipped"));
    return;
  }
  const release = project ? selected.map((w) => beginRemoval(project, w.path, w.branch ?? null)) : [];
  progress.set(id, "deleting");
  try {
    const r = await cleanupRun(id, wt, refs, branches, discard);
    done(r);
    // 일부만 실패한 결과도 남긴 까닭을 알린다.
    const failure = r.failed[0];
    if (failure) {
      const key = CLEANUP_BLOCKER_KEY[failure.reason];
      const why = key ? t(key) : orchReasonText(`[${failure.reason}]`, t);
      showNotice([failure.path ?? failure.ref, why].filter(Boolean).join(" · "));
    }
    void refreshCoordinators();
    if (project) await loadWorktrees(project);
  } catch (e) {
    showNotice(orchReasonText(String(e), t));
  } finally {
    for (const finish of release) finish();
    progress.delete(id);
  }
}

/** 멈춘 뒤 정리할 수 있게 될 때까지(작업자 프로세스가 끝나야 stopped) */
const STOP_WAIT_MS = 30_000;

/** 통합 안 된 작업 폴더도 기본으로 고른다. Git 복구 ref 는 버릴 때 서버가 브랜치 확인 뒤에 정리한다. */
export function discardDefaults(p: Pick<CleanupPreview, "worktrees" | "refs">): { worktrees: string[]; refs: string[] } {
  return {
    worktrees: p.worktrees.filter((w) => w.exists && w.eligible).map((w) => w.path),
    refs: [],
  };
}

/** 메뉴에 줄이 서는 앨범 — 이미 버렸거나 앱이 병합한 앨범은 없다(병합한 뒤의 정리는 [정리] · 설정 줄) */
export function canDiscard(s: { merged?: boolean; discarded?: boolean } | null): boolean {
  return !s?.discarded && !s?.merged;
}

export class AlbumDiscard {
  open = $state(false);
  clean = $state<CleanupPreview | null>(null);
  wt = $state<string[]>([]);
  refs = $state<string[]>([]);
  branches = $state(true);
  #request: { id: string; repo?: string } | null = null;

  /** 메뉴 → 멈춤 확인(돌면) → 정리 창 */
  async start(d: Pick<RunDetail, "runId" | "state" | "cleanable"> & { repo?: string }): Promise<void> {
    const id = d.runId;
    if (this.#request || progress.has(id)) return;
    const request = { id, repo: d.repo };
    this.#request = request;
    progress.set(id, "asking");
    try {
      if (!cleanupAvailable(d)) {
        const ok = await askConfirm(t("orch.discard.stop"), { title: t("orch.discard.title"), kind: "warning", okLabel: t("orch.discard.stopOk") });
        if (!ok || this.#request !== request) return;
        progress.set(id, "stopping");
        quietRunEnded(id);
        if (d.state !== "stopping") await stopRun(id);
        if (!(await this.#waitCleanable(request))) {
          if (this.#request === request) showNotice(t("orch.discard.waitStop"));
          return;
        }
      }
      if (this.#request !== request) return;
      progress.set(id, "preview");
      this.open = true;
      this.branches = true;
      const p = settledPreview(await cleanupPreview(id));
      if (this.#request !== request) return;
      this.clean = p;
      const def = discardDefaults(p);
      this.wt = def.worktrees;
      this.refs = def.refs;
    } catch (e) {
      if (this.#request === request) showNotice(orchReasonText(String(e), t));
    } finally {
      if (this.#request === request && !this.clean) this.cancel();
    }
  }

  async #waitCleanable(request: { id: string }): Promise<boolean> {
    const until = Date.now() + STOP_WAIT_MS;
    while (this.#request === request && Date.now() < until) {
      const now = await runDetail(request.id).catch(() => null);
      if (now && cleanupAvailable(now)) return true;
      await new Promise<void>((r) => setTimeout(r, 500));
    }
    return false;
  }

  cancel(): void {
    if (this.#request) progress.delete(this.#request.id);
    this.#request = null;
    this.open = false;
    this.clean = null;
  }

  /** 고른 폴더가 없어도 버림을 기록하고 복구 ref 를 정리한다. */
  async confirm(onDone?: () => void): Promise<void> {
    if (!this.#request || !this.open || !this.clean) return;
    const { id, repo } = this.#request;
    const preview = this.clean;
    const selection = { id, repo, preview, wt: [...this.wt], refs: [...this.refs], branches: this.branches, discard: true };
    this.cancel();
    await runCleanup(selection, (r) => {
      showNotice(discardNotice(r, t));
      onDone?.();
    });
  }
}
