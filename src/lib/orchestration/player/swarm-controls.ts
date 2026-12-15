// 진행 중에는 수락한 작업 수만 표시한다. 중단된 스웜은 병합 창에서 내보내기까지 할 수 있다.
import { acceptedForMerge, mergeRow, mergeWhyText, shortCommit, type RunDetail, type Tr } from "../model";

export function mergeControl(d: RunDetail, tr: Tr) {
  if (d.state === "orphaned") return null;
  if (d.state !== "stopped" && d.state !== "done") {
    const n = d.tasks.filter((task) => task.state === "accepted").length;
    return { label: tr("orch.bar.progress", { n, max: d.tasks.length }), enabled: false, hint: tr("orch.bar.progressHint"), state: "progress" };
  }
  const row = mergeRow(d);
  if (row.kind === "merged") {
    const label = tr(row.auto ? "orch.bar.done.mergedAuto" : "orch.bar.done.merged", { branch: row.target });
    const hint = row.commit ? tr("orch.bar.done.mergedSub", { oid: shortCommit(row.commit) }) : tr("orch.merge.done.note");
    return { label, hint, enabled: false, state: row.kind };
  }
  const label = tr("orch.bar.merge", { branch: d.integration?.baseBranch ?? "main" });
  if (d.state === "stopped") {
    const enabled = acceptedForMerge(d).n > 0;
    return { label, enabled, hint: enabled ? null : tr("orch.bar.stopped.nothing"), state: "stopped" };
  }
  if (row.kind === "hidden") {
    const empty = !d.integration || d.integration.expectedHead === d.integration.baseCommit;
    return { label, enabled: false, hint: tr(empty ? "orch.bar.done.nothing" : "orch.bar.done.notExported"), state: empty ? "nothing" : "not-exported" };
  }
  // 자동 병합 중단 사유는 직접 병합이 가능한 경우에도 알린다.
  const hint = row.stop
    ? tr("orch.merge.stopped", { why: mergeWhyText(row.stop.reason, row.stop.detail, tr) })
    : row.kind === "no-target" ? tr("orch.merge.noTarget") : row.stale ? tr("orch.integration.exported.stale") : null;
  return { label, enabled: row.canMerge, hint, state: row.kind };
}
