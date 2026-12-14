// [앨범 버리기…] — 진행 칸 ⋯ 메뉴가 쓴다. 사람 Tauri 명령(`orchestration_stop` · `orchestration_cleanup` 의 `discard`)뿐이고 MCP 길은 없다.
// 돌고 있으면 먼저 멈추고(지금 중지와 같은 길), 지금의 정리 확인 창을 "통합되지 않았습니다" 묶음까지 그대로 띄워 확인받는다.
import { cleanupPreview, cleanupRun, runDetail, stopRun } from "$lib/orchestration/api";
import { cleanupAvailable, orchReasonText, type CleanupPreview, type RunDetail } from "$lib/orchestration/model";
import { t } from "$lib/i18n/i18n.svelte.js";
import { askConfirm } from "./confirm-dialog.svelte.js";
import { showNotice } from "./notice";
import { quietRunEnded } from "./orch-notice-quiet";

/** 멈춘 뒤 정리할 수 있게 될 때까지(작업자 프로세스가 끝나야 stopped) */
const STOP_WAIT_MS = 30_000;

/** 버리기 창의 기본 고름 — 고를 수 있는 작업 폴더 전부(통합 안 된 것도) · 서버 임시 ref 만(복구용 기록은 남김) */
export function discardDefaults(p: Pick<CleanupPreview, "worktrees" | "refs">): { worktrees: string[]; refs: string[] } {
  return {
    worktrees: p.worktrees.filter((w) => w.eligible).map((w) => w.path),
    refs: p.refs.filter((r) => r.eligible && r.defaultChecked).map((r) => r.name),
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
  busy = $state(false);
  #runId: string | null = null;

  /** 메뉴 → 멈춤 확인(돌면) → 정리 창 */
  async start(d: Pick<RunDetail, "runId" | "state" | "cleanable">): Promise<void> {
    if (this.busy || this.open) return;
    this.#runId = d.runId;
    if (!cleanupAvailable(d)) {
      const ok = await askConfirm(t("orch.discard.stop"), { title: t("orch.discard.title"), kind: "warning", okLabel: t("orch.discard.stopOk") });
      if (!ok) return;
      this.busy = true;
      quietRunEnded(d.runId);
      try {
        if (d.state !== "stopping") await stopRun(d.runId);
        if (!(await this.#waitCleanable(d.runId))) {
          showNotice(t("orch.discard.waitStop"));
          return;
        }
      } catch (e) {
        showNotice(orchReasonText(String(e), t));
        return;
      } finally {
        this.busy = false;
      }
    }
    this.open = true;
    this.clean = null;
    this.branches = true;
    try {
      const p = await cleanupPreview(d.runId);
      if (!this.open) return;
      this.clean = p;
      const def = discardDefaults(p);
      this.wt = def.worktrees;
      this.refs = def.refs;
    } catch (e) {
      this.open = false;
      showNotice(orchReasonText(String(e), t));
    }
  }

  async #waitCleanable(runId: string): Promise<boolean> {
    const until = Date.now() + STOP_WAIT_MS;
    while (Date.now() < until) {
      const now = await runDetail(runId).catch(() => null);
      if (now && cleanupAvailable(now)) return true;
      await new Promise<void>((r) => setTimeout(r, 500));
    }
    return false;
  }

  cancel(): void {
    this.open = false;
    this.clean = null;
  }

  /** 고른 것이 없어도 버린다 — 장부에 "버림" 이 서야 대화 줄 표식이 사라진다 */
  async confirm(onDone?: () => void): Promise<void> {
    const id = this.#runId;
    if (!id || this.busy) return;
    const wts = [...this.wt];
    const rs = [...this.refs];
    const br = this.branches;
    this.busy = true;
    try {
      const r = await cleanupRun(id, wts, rs, br, true);
      this.open = false;
      this.clean = null;
      showNotice(r.failed.length > 0 ? t("orch.discard.doneKept", { n: r.failed.length }) : t("orch.discard.done"));
      onDone?.();
    } catch (e) {
      showNotice(orchReasonText(String(e), t));
    } finally {
      this.busy = false;
    }
  }
}
