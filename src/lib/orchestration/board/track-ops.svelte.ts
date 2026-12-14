// 트랙 · 승인 카드의 사람 동작 — 진행 칸(`player/AlbumPane`)과 칸 안 트랙 보기(`PaneTrack`)가 쓴다.
// 확인 상자는 연 순간의 묶음을 고정해 그것만 보낸다(리뷰 F3 · `confirm-pin`). `$effect` 는 두지 않는다 — 부르는 쪽이 `checkPins` 를 효과에서 부른다.
import { t } from "$lib/i18n/i18n.svelte.js";
import { showNotice } from "$lib/app/notice";
import { viewWorkerConversation } from "$lib/app/conversation-viewer.svelte.js";
import { openReportDiff, openWorktreeDiff } from "$lib/app/orchestration.svelte.js";
import {
  orchReasonText,
  reportDiffRange,
  type AttemptView,
  type ReportFilesView,
  type ReportView,
  type RunDetail,
  type TaskView,
  type WorkerApprovalDecision,
  type WorkerApprovalView,
} from "$lib/orchestration/model";
import {
  approveVerify,
  cancelIntegration,
  decideWorkerApproval,
  overrideVerify,
  removeRunWorktree,
  reportFiles,
  reviewTask,
  setTaskState,
  stopWorker,
} from "$lib/orchestration/api";
import { overridePinValid, pinOverride, pinVerify, verifyPinValid, type OverridePin, type VerifyPin } from "../confirm-pin";

/** 게터라 그때그때의 값이다 */
export interface TrackOpsHost {
  readonly detail: RunDetail | null;
  reload(): Promise<void>;
  setError(message: string | null): void;
  /** [검증 확인]은 그 트랙 화면에서 연다 */
  openTrack(taskId: string): void;
}

type FilesSlot = ReportFilesView | "loading" | { error: string };

export function createTrackOps(h: TrackOpsHost) {
  let busy = $state(false);
  let verifyAsk = $state<VerifyPin | null>(null);
  let overrideAsk = $state<OverridePin | null>(null);
  /** 고정 OID 라 한 번 읽으면 그대로 */
  let files = $state<Record<string, FilesSlot>>({});
  let filesOpen = $state<Set<string>>(new Set());
  let deciding = $state<Record<string, true>>({});

  async function act(fn: () => Promise<unknown>): Promise<void> {
    if (busy) return;
    busy = true;
    h.setError(null);
    try {
      await fn();
      await h.reload();
    } catch (e) {
      h.setError(orchReasonText(String(e), t));
    } finally {
      busy = false;
    }
  }

  /** 판이 바뀌어 고정 묶음이 낡으면 확인 상자를 닫는다 */
  function checkPins(d: RunDetail | null): void {
    const va = verifyAsk;
    const oa = overrideAsk;
    if (va && !verifyPinValid(va, d)) verifyAsk = null;
    if (oa && !overridePinValid(oa, d, d?.tasks.find((x) => x.id === oa.taskId) ?? null)) overrideAsk = null;
  }

  function setTask(task: TaskView, state: "cancelled" | "todo"): void {
    const id = h.detail?.runId;
    if (id) void act(() => setTaskState(id, task.id, task.version, state));
  }

  /** 버전은 지금 읽은 판의 것 — 그사이 바뀌면 서버가 `conflict` */
  function review(task: TaskView, decision: "accept" | "reject"): void {
    const id = h.detail?.runId;
    if (id) void act(() => reviewTask(id, task.id, task.version, decision));
  }

  function cancelTaskIntegration(task: TaskView): void {
    const id = h.detail?.runId;
    if (id) void act(() => cancelIntegration(id, task.id));
  }

  /** 줄 머리의 단추에서 오면 그 트랙을 연다 — 확인 상자가 트랙 화면에 있다 */
  function askVerify(taskId: string): void {
    if (!h.detail) return;
    verifyAsk = pinVerify(h.detail, taskId);
    h.openTrack(taskId);
  }

  function cancelVerify(): void {
    verifyAsk = null;
  }

  function runVerify(pin: VerifyPin): void {
    // 고정 묶음만 보낸다 — 지금 판으로 다시 계산하지 않는다(리뷰 F3).
    const p = pin;
    verifyAsk = null;
    if (!verifyPinValid(p, h.detail)) return;
    void act(() => approveVerify(p.runId, { jobId: p.jobId, candidate: p.candidate, commandSha: p.commandSha, old: p.old }));
  }

  function askOverride(task: TaskView): void {
    if (h.detail) overrideAsk = pinOverride(h.detail, task);
  }

  function cancelOverride(): void {
    overrideAsk = null;
  }

  function confirmOverride(pin: OverridePin, task: TaskView): void {
    const p = pin;
    overrideAsk = null;
    if (!overridePinValid(p, h.detail, task)) return;
    void act(() => overrideVerify(p.runId, p.jobId, p.verifyId, p.candidate));
  }

  function loadFiles(runId: string, taskId: string, reportId: string): void {
    files = { ...files, [reportId]: "loading" };
    reportFiles(runId, taskId, reportId)
      .then((v) => (files = { ...files, [reportId]: v }))
      .catch((e) => (files = { ...files, [reportId]: { error: orchReasonText(String(e), t) } }));
  }

  function toggleFiles(task: TaskView, r: ReportView): void {
    const d = h.detail;
    if (!d) return;
    const next = new Set(filesOpen);
    if (next.has(r.reportId)) {
      next.delete(r.reportId);
      filesOpen = next;
      return;
    }
    next.add(r.reportId);
    filesOpen = next;
    const have = files[r.reportId];
    if (have && have !== "loading" && !("error" in have)) return;
    loadFiles(d.runId, task.id, r.reportId);
  }

  function ensureFiles(taskId: string, reportId: string): void {
    const d = h.detail;
    if (!d) return;
    const have = files[reportId];
    if (have && (have === "loading" || !("error" in have))) return;
    loadFiles(d.runId, taskId, reportId);
  }

  function viewDiff(r: ReportView): void {
    const d = h.detail;
    const range = reportDiffRange(r);
    if (!d || !range) return;
    const a = (d.attempts ?? []).find((x) => x.id === r.attemptId);
    void openReportDiff(d.repo, { ...range, branch: a?.branch ?? null, worktree: a?.worktree ?? null });
  }

  function viewWipDiff(a: AttemptView): void {
    const d = h.detail;
    if (d && a.worktree) void openWorktreeDiff(d.repo, { worktree: a.worktree, branch: a.branch ?? null });
  }

  function viewTranscript(a: AttemptView): void {
    const d = h.detail;
    if (!d || !a.conversationId) return;
    viewWorkerConversation(
      {
        agent: a.cli,
        id: a.conversationId,
        cwd: a.worktree ?? "",
        branch: a.branch ?? null,
        title: d.tasks.find((x) => x.id === a.taskId)?.title ?? a.taskId,
        titleSource: "custom",
        startedAt: a.startedAt,
        updatedAt: d.transcripts?.[a.id]?.lastGrowthAt ?? a.startedAt,
        model: null,
        forkedFrom: null,
        cwdExists: true,
      },
      { runId: d.runId, attemptId: a.id },
    );
  }

  function stopAttempt(a: AttemptView): void {
    const id = h.detail?.runId;
    if (id) void act(() => stopWorker(id, a.id));
  }

  function removeWorktree(a: AttemptView): void {
    const id = h.detail?.runId;
    const path = a.worktree;
    if (!id || !path) return;
    void act(async () => {
      await removeRunWorktree(id, path, true);
      showNotice(t("orch.worker.wtRemove.done"));
    });
  }

  /** 승인 카드 — 사람 Tauri op 하나(`orchestration_worker_approval_decide`) */
  function decideAsk(a: WorkerApprovalView, decision: WorkerApprovalDecision): void {
    const id = h.detail?.runId;
    if (!id || deciding[a.id]) return;
    deciding[a.id] = true;
    void act(() => decideWorkerApproval(id, a.id, decision)).finally(() => delete deciding[a.id]);
  }

  return {
    get busy() {
      return busy;
    },
    get verifyAsk() {
      return verifyAsk;
    },
    get overrideAsk() {
      return overrideAsk;
    },
    get files() {
      return files;
    },
    get filesOpen() {
      return filesOpen;
    },
    get deciding() {
      return deciding;
    },
    act,
    checkPins,
    setTask,
    review,
    cancelTaskIntegration,
    askVerify,
    cancelVerify,
    runVerify,
    askOverride,
    cancelOverride,
    confirmOverride,
    toggleFiles,
    ensureFiles,
    viewDiff,
    viewWipDiff,
    viewTranscript,
    stopAttempt,
    removeWorktree,
    decideAsk,
  };
}

export type TrackOps = ReturnType<typeof createTrackOps>;
