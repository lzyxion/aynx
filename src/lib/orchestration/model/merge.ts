/** 스웜 병합의 보기 — 판정은 서버(`orchestration/album_merge.rs`)가 한다. */

import type { Key } from "$lib/i18n/keys";
import { keyOf, type Tr } from "./text";
import { eulReul } from "./producer";
import { shownRunState } from "./run";
import type { CleanupPreview, LogEntry, RunDetail } from "./types";

export interface MergePreview {
  runId: string;
  branch: string;
  target?: string | null;
  head?: string | null;
  state: "ready" | "blocked" | "merged";
  reason?: string | null;
  detail?: string | null;
  checked: boolean;
  mergeBase?: string | null;
  commits: number;
  files: number;
  additions: number;
  deletions: number;
  dirty: { count: number; paths: string[] };
  inProgress: boolean;
  current?: string | null;
  onTarget: boolean;
  conflicts: { count: number; paths: string[] };
  /** 스웜이 바꾼 에이전트 설정 파일(`.claude/` · `.codex/` · agy 폴더 넷 `.agents/` · `.agent/` · `_agents/` · `_agent/` · `.mcp.json` · `AGENTS.md` · `CLAUDE.md` · `GEMINI.md`) — 사람 병합은 막지 않고 경고만, 자동 병합은 멈춘다(`agent-config`) */
  agentConfigFiles?: string[];
  /** 아직 내보내지 않아 지금 통합 머리를 내보낼 셈으로 검사했다 — [병합]은 `mergeAlbum(…, exportFirst)` */
  exportFirst?: boolean;
}

export interface MergeResult {
  merged: boolean;
  already?: boolean;
  commit?: string;
  target?: string;
  reason?: string | null;
  detail?: string;
  unchanged?: boolean;
  preview?: MergePreview;
  /** 작업 폴더 정리를 켠 병합만. `kept` 는 지우지 못한 작업 폴더 수다. 자동으로 정리하는 Git ref 는 세지 않는다. */
  cleanup?: { removed: number; kept: number; error?: string };
}

/** 서버 낱말 전부(시험이 지킨다) */
export const MERGE_WHY_KEY: Record<string, Key> = {
  dirty: "orch.merge.why.dirty",
  "in-progress": "orch.merge.why.in-progress",
  "wrong-branch": "orch.merge.why.wrong-branch",
  conflict: "orch.merge.why.conflict",
  stale: "orch.merge.why.stale",
  "branch-moved": "orch.merge.why.branch-moved",
  "not-exported": "orch.merge.why.not-exported",
  "no-base-branch": "orch.merge.why.no-base-branch",
  "target-missing": "orch.merge.why.target-missing",
  unrelated: "orch.merge.why.unrelated",
  "git-unsupported": "orch.merge.why.git-unsupported",
  "repo-changed": "orch.merge.why.repo-changed",
  "merge-failed": "orch.merge.why.merge-failed",
  "merge-stale": "orch.merge.why.merge-stale",
  "merge-busy": "orch.merge.why.merge-busy",
  "run-state": "orch.merge.why.run-state",
  "on-hold": "orch.merge.why.on-hold",
  "no-verify-command": "orch.merge.why.no-verify-command",
  "no-accepted": "orch.merge.why.no-accepted",
  waived: "orch.merge.why.waived",
  "verify-not-passed": "orch.merge.why.verify-not-passed",
  "verify-overridden": "orch.merge.why.verify-overridden",
  "accept-rule-unmet": "orch.merge.why.accept-rule-unmet",
  "head-not-verified": "orch.merge.why.head-not-verified",
  "export-failed": "orch.merge.why.export-failed",
  "role-invalid": "orch.merge.why.role-invalid",
  "agent-config": "orch.merge.why.agent-config",
  "shared-worktree": "orch.merge.why.shared-worktree",
};

/** 분리 HEAD 는 세부가 비어 있다 */
export function mergeWhyText(reason: string, detail: string | null | undefined, tr: Tr): string {
  if (reason === "wrong-branch" && !detail) return tr("orch.merge.why.detached");
  const key = keyOf(MERGE_WHY_KEY, reason);
  return key ? tr(key, { detail: detail ?? "" }) : reason;
}

/** 서버 장부와 같은 길이 */
export function shortCommit(oid: string): string {
  return oid.slice(0, 7);
}

export type MergeRow =
  | { kind: "hidden" }
  | { kind: "merged"; target: string; commit: string | null; auto: boolean }
  | { kind: "ready" | "stale" | "no-target" | "waiting"; branch: string; canMerge: boolean; stale: boolean; stop: { reason: string; detail?: string | null } | null };

export function mergeRow(run: Pick<RunDetail, "integration" | "merge" | "mergedOutside">): MergeRow {
  const i = run.integration;
  if (!i) return { kind: "hidden" };
  const done = run.merge?.merged;
  // 앱이 한 병합은 그 머리가 지금 내보낸 머리일 때만 뜻이 있다(그 뒤 다시 내보냈으면 새 결과가 남았다).
  if (done && done.head === i.exportedHead) return { kind: "merged", target: done.target, commit: done.commit, auto: done.by === "server" };
  if (run.mergedOutside && i.baseBranch) return { kind: "merged", target: i.baseBranch, commit: null, auto: false };
  const stop = run.merge?.stopped ?? null;
  if (!i.exportedHead && !stop) return { kind: "hidden" };
  const stale = !!i.exportedHead && i.exportedHead !== i.expectedHead;
  const canMerge = !!i.exportedHead && !stale && !!i.baseBranch;
  const kind = stop ? "waiting" : !i.baseBranch ? "no-target" : stale ? "stale" : "ready";
  return { kind, branch: i.exportBranch, canMerge, stale, stop };
}

export type MergedRow = Extract<MergeRow, { kind: "merged" }>;

/** 끝난 스웜(완료 · 중단)이 병합됐으면 그 병합 — 진행 칸 머리에 끝 상태 대신 "main에 병합함"을 표시한다 */
export function mergedEnd(run: Pick<RunDetail, "state" | "previousState" | "integration" | "merge" | "mergedOutside">): MergedRow | null {
  const state = shownRunState(run.state, run.previousState);
  if (state !== "done" && state !== "stopped") return null;
  const m = mergeRow(run);
  return m.kind === "merged" ? m : null;
}

export interface MergeCheckRow {
  id: "clean" | "progress" | "branch" | "conflict" | "blocked" | "agent-config";
  ok: boolean;
  /** 막지 않는 경고 줄 */
  warn?: boolean;
  text: string;
  fix?: string;
}

const pathList = (paths: readonly string[], count: number): string => (count > paths.length ? `${paths.join(", ")} …` : paths.join(", "));

export function mergeCheckRows(p: MergePreview, tr: Tr): MergeCheckRow[] {
  const rows: MergeCheckRow[] = [];
  const target = p.target ?? "";
  if (p.reason) rows.push({ id: "blocked", ok: false, text: mergeWhyText(p.reason, p.detail, tr) });
  if (!p.checked) return rows;
  rows.push(
    p.dirty.count === 0
      ? { id: "clean", ok: true, text: tr("orch.merge.check.clean.ok") }
      : { id: "clean", ok: false, text: tr("orch.merge.check.clean.bad", { n: p.dirty.count }), fix: tr("orch.merge.check.clean.fix", { paths: pathList(p.dirty.paths, p.dirty.count) }) },
  );
  if (p.inProgress) rows.push({ id: "progress", ok: false, text: tr("orch.merge.check.progress.bad"), fix: tr("orch.merge.check.progress.fix") });
  rows.push(
    p.onTarget
      ? { id: "branch", ok: true, text: tr("orch.merge.check.branch", { branch: target }) }
      : {
          id: "branch",
          ok: false,
          text: p.current ? tr("orch.merge.check.branch", { branch: p.current }) : tr("orch.merge.check.branch.detached"),
          fix: tr("orch.merge.check.branch.fix", { branch: target }),
        },
  );
  // 지원 밖 저장소는 충돌 검사(`merge-tree`)를 돌리지 않았다 — "충돌 없음" 을 말하지 않는다.
  if (p.reason !== "git-unsupported" && p.reason !== "merge-failed" && p.reason !== "unrelated") {
    rows.push(
      p.conflicts.count === 0
        ? { id: "conflict", ok: true, text: tr("orch.merge.check.conflict.ok") }
        : {
            id: "conflict",
            ok: false,
            text: tr("orch.merge.check.conflict.bad", { n: p.conflicts.count }),
            fix: tr("orch.merge.check.conflict.fix", { paths: pathList(p.conflicts.paths, p.conflicts.count), branch: target }),
          },
    );
  }
  // 막지 않는다 — 병합하면 이 저장소에서 여는 AI 타일이 읽는 파일이라 사람이 보고 누르게 한 줄로 알린다
  const config = p.agentConfigFiles ?? [];
  if (config.length > 0) rows.push({ id: "agent-config", ok: true, warn: true, text: tr("orch.merge.check.agentConfig", { n: config.length }), fix: config.join(", ") });
  return rows;
}

export function mergeTracks(run: Pick<RunDetail, "tasks" | "accepted" | "jobs">, tr: Tr): { id: string; title: string; status: string }[] {
  const valid = (run.accepted ?? []).filter((a) => !a.revokedAt && !!a.integrationCommit);
  return valid.map((a) => {
    const job = (run.jobs ?? []).find((j) => j.jobId === a.jobId);
    const parts: string[] = [tr("orch.merge.track.accepted")];
    if (job?.override) parts.push(tr("orch.merge.track.overridden"));
    else if (job?.verify?.outcome === "pass") parts.push(tr("orch.merge.track.verified"));
    if ((a.waived?.length ?? 0) > 0) parts.push(tr("orch.merge.track.waived"));
    else if ((a.judgments?.length ?? 0) > 0 || a.reviewId) parts.push(tr("orch.merge.track.reviewed"));
    return { id: a.taskId, title: run.tasks.find((t) => t.id === a.taskId)?.title ?? a.taskId, status: parts.join(" · ") };
  });
}

/** 중단된 스웜의 병합 재료 — 수락돼 통합된 작업만 들어간다. `left` = 빠지는 작업의 표 번호(1부터). 통합이 없으면 들어갈 것도 없다 */
export function acceptedForMerge(run: Pick<RunDetail, "tasks" | "accepted" | "integration">): { n: number; left: number[] } {
  const ids = new Set(run.integration ? (run.accepted ?? []).filter((a) => !a.revokedAt && !!a.integrationCommit).map((a) => a.taskId) : []);
  const left = run.tasks.flatMap((task, i) => (ids.has(task.id) ? [] : [i + 1]));
  return { n: run.tasks.length - left.length, left };
}

/** 중단된 스웜 병합 창의 첫 줄 — 빠지는 작업은 셋까지 번호로, 넘으면 "작업 3 외 2개". 조사는 마지막 번호의 받침으로 */
export function partialMergeText(p: { n: number; left: readonly number[] }, tr: Tr): string {
  if (p.left.length === 0) return tr("orch.merge.partial", { n: p.n });
  const track = (no: number) => tr("orch.merge.partial.track", { no });
  const many = p.left.length > 3;
  const left = many ? tr("orch.merge.partial.more", { first: track(p.left[0]), n: p.left.length - 1 }) : p.left.map(track).join(", ");
  const josa = many ? "reul" : eulReul(p.left[p.left.length - 1]);
  return tr(`orch.merge.partial.left.${josa}`, { n: p.n, left });
}

/** 대상 브랜치가 문장에 들어가 대상 칸은 따로 그리지 않는다 */
export function mergeTimelineWhat(e: Pick<LogEntry, "action" | "target">, tr: Tr): string | null {
  if (e.action === "integration_merged") return tr("orch.merge.timeline.to", { branch: e.target ?? "" });
  if (e.action === "integration_auto_merged") return tr("orch.action.integration_auto_merged");
  return null;
}

/** 병합 확인 창의 정리 줄 — 서버 `cleanup_after_merge` 의 대상과 같다(통합된 작업 폴더 · 그 작업 브랜치). 잠겨 못 지운 것은 답의 `kept` */
export function mergeCleanupCounts(c: Pick<CleanupPreview, "worktrees">): { wt: number; br: number } {
  const rows = c.worktrees.filter((w) => w.integrated && w.exists);
  return { wt: rows.length, br: rows.filter((w) => !!w.branch && w.branchDeletes !== false).length };
}
