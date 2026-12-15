/** 진행 칸의 워커 목록. 이름이 같아도 동시에 열린 시도는 각각 선택할 수 있어야 한다. */
import type { ArtistProfile } from "../artist-form";
import { approvalShownText, pendingApprovals } from "../in-tile";
import { toolLine } from "../pane-track";
import { boardMentionCandidates } from "./board";
import { trackNoOf } from "./lyrics";
import { isReviewer, validAccepted } from "./review";
import type { StatusIcon } from "./status-icon";
import { clipText, type Tr } from "./text";
import type { AttemptView, RunDetail, WorkerActivity, WorkerApprovalView } from "./types";
import { ATTEMPT_STATE_KEY, attemptClosed } from "./worker";

export interface RosterWorker {
  attempt: AttemptView;
  taskNo: number;
  name: string;
  profile?: ArtistProfile;
  token?: string;
  icon: StatusIcon;
  approval?: WorkerApprovalView;
  accepted: boolean;
}

function workerIcon(a: AttemptView, waiting: boolean, accepted: boolean, orphaned: boolean): StatusIcon {
  if (accepted || a.state === "reported") return "done";
  if (orphaned || attemptClosed(a)) return "stopped";
  if (waiting) return "paused";
  if (a.state === "running" || a.state === "working") return isReviewer(a) || a.kind === "judge" ? "reviewing" : "playing";
  return "idle";
}

export function swarmRoster(detail: RunDetail, profiles: readonly ArtistProfile[] = []): RosterWorker[] {
  const pending = pendingApprovals(detail);
  const waiting = new Set([...(detail.awaitingApproval ?? []), ...pending.map((a) => a.attemptId)]);
  const live = detail.state === "running" || detail.state === "paused";
  const mentions = live ? boardMentionCandidates(detail, profiles) : [];
  const rank = (a: AttemptView) => waiting.has(a.id) ? 0 : attemptClosed(a) ? 3 : a.state === "idle" ? 2 : 1;
  const attempts = new Map(detail.attempts?.map((a) => [a.id, a]));
  const ordered = [...attempts.values()].sort((a, b) => rank(a) - rank(b) || b.startedAt - a.startedAt);
  const roles = new Set<string>();
  const workers: RosterWorker[] = [];
  for (const a of ordered) {
    const taskNo = trackNoOf(detail, a);
    if (!taskNo) continue;
    // 재시도 전의 기록은 작업 상세에서 본다. 임시 역할 id 는 시도마다 새로 생긴다.
    const role = a.adhoc ? `adhoc:${a.roleName || a.id}` : a.roleId || a.roleName || a.id;
    if (attemptClosed(a) && roles.has(role)) continue;
    roles.add(role);
    const profile = !a.adhoc && a.roleId ? profiles.find((p) => p.id === a.roleId) : undefined;
    const name = a.roleName?.trim() || detail.roles?.find((r) => r.id === a.roleId)?.name
      || detail.album?.members.find((m) => m.artist === a.roleId)?.name || profile?.name || "";
    const accepted = validAccepted(detail, a.taskId)?.attemptId === a.id;
    workers.push({
      attempt: a, taskNo, name, profile, accepted,
      icon: workerIcon(a, waiting.has(a.id), accepted, detail.state === "orphaned"),
      approval: pending.find((ask) => ask.attemptId === a.id),
      token: mentions.find((m) => m.attemptId === a.id)?.token,
    });
  }
  return workers;
}

export function rosterActivity(worker: RosterWorker, activity: WorkerActivity | undefined, tr: Tr): string {
  const { attempt: a, icon, approval } = worker;
  if (icon === "paused") {
    if (!approval) return tr("orch.player.side.approval");
    const what = clipText(approvalShownText(approval.tool, approval.shown) || approval.tool, 80).short;
    return tr("orch.inTile.track.doing.ask", { what });
  }
  if (icon === "playing" || icon === "reviewing") {
    const state = tr(icon === "playing" ? "orch.inTile.now.working" : "orch.track.status.reviewing");
    const turns = a.turns ?? [];
    const last = turns[turns.length - 1];
    const recent = activity?.recent;
    // 이어진 턴의 첫 도구가 오기 전에는 지난 턴의 활동을 되풀이하지 않는다.
    const stale = recent?.lastAt != null && last && recent.lastAt < last.startedAt;
    const tool = stale || !recent ? undefined : recent.tools[recent.tools.length - 1];
    const name = tool?.name || last?.lastTool?.trim();
    return name ? tr("orch.roster.activity", { state, what: toolLine(name, tool?.summary, a.worktree, tr) }) : state;
  }
  if (worker.accepted) return tr("orch.inTile.now.accepted");
  if (icon === "stopped" && !attemptClosed(a)) return tr("orch.attempt.state.unknown");
  if (a.state === "idle") return a.blocked ? tr("orch.track.status.blocked") : tr("orch.roster.idle");
  return tr(ATTEMPT_STATE_KEY[a.state]);
}
