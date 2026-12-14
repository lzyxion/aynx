/**
 * 앨범 알림 · 진행 칸이 부르는 앱 쪽 길 — 알림이 앨범을 여는 길(`openOrchNotice`), 잎 명세 갱신, diff 열기, 앱 시작 알림.
 * Run 을 여는 길은 여기 없다 — 채팅 타일 `/album`(`album-tile.svelte.ts`) 하나다. 앨범을 보는 자리는 진행 칸 하나다([크게 보기] · 오케스트레이션 탭은 걷었다).
 * 불변식:
 * - **MCP 토큰은 여기 없다** — 프로듀서 채팅의 토큰은 세션 서버가 쥐고, 조정자 묶음도 서버가 세운다.
 * - Run 상태의 주인은 세션 서버다.
 */

import { listPanes, type ProducerSpec } from "$lib/session";
import { findPaneAnywhere, residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { setProducerConvHook } from "$lib/app/producer-chat.svelte.js";
import { projects } from "$lib/app/project-list.svelte.js";
import { isRemote, type Project } from "$lib/projects";
import { t } from "$lib/i18n/i18n.svelte.js";
import { showNotice } from "$lib/app/notice";
import { runDetail, runSnapshot } from "$lib/orchestration/api";
import { interruptedAlbums } from "$lib/orchestration/model/library";
import type { OrchNotice } from "$lib/orchestration/model/types";
import { projectAtRepoIn } from "$lib/orchestration/pane-track";
import { invoke, isRemote as isRemoteWindow } from "../ipc";
import { openDiff } from "$lib/app/diff-view.svelte.js";
import { openAlbum } from "./album-tile.svelte.js";

/** 로컬만 — 원격 저장소의 작업자는 범위 밖 */
export function localProjects(): Project[] {
  return projects().filter((p) => !isRemote(p));
}

/**
 * 칸이 프롭으로 받은 객체를 고치지 않고 id 로 찾아 고친다 — 프롭을 고치면 Svelte 개발 경고 `ownership_invalid_mutation`.
 * 객체는 통째로 새로 단다(분할 복제가 같은 객체를 나눠 들지 않게).
 */
export function noteRunBoard(paneId: string, run: { runId: string; name?: string } | null): void {
  if (isRemoteWindow) return;
  const pane = findPaneAnywhere(paneId);
  if (!pane || pane.kind !== "run") return;
  if (run === null) {
    if (pane.run) delete pane.run;
  } else if (pane.run?.runId !== run.runId || pane.run?.name !== run.name) {
    pane.run = run.name === undefined ? { runId: run.runId } : { runId: run.runId, name: run.name };
  }
}

// 늦게 도착한 알림 조회가 사람이 뒤에 누른 알림을 덮지 않게 한다.
let navigationSeq = 0;

/** 알림 — 작업자가 있으면 그 트랙 보기로 · 없으면 앨범 진행 칸으로 */
export async function openOrchNotice(notice: Pick<OrchNotice, "runId" | "attemptId">): Promise<void> {
  const seq = ++navigationSeq;
  if (notice.attemptId) {
    try {
      const detail = await runDetail(notice.runId);
      if (seq !== navigationSeq) return;
      const attempt = detail.attempts?.find((a) => a.id === notice.attemptId);
      if (attempt && detail.tasks.some((task) => task.id === attempt.taskId)) {
        openAlbum(notice.runId, { taskId: attempt.taskId, attemptId: attempt.id });
        return;
      }
    } catch {
      if (seq !== navigationSeq) return;
    }
  }
  openAlbum(notice.runId);
}

/** 잎이 받은 프롭을 고치지 않고 id 로 찾아 객체째 새로 단다([`noteRunBoard`] 와 같은 까닭) */
export function noteProducerSpec(paneId: string, patch: Partial<ProducerSpec>): void {
  const pane = findPaneAnywhere(paneId);
  if (!pane || pane.kind !== "producer" || !pane.producer) return;
  const next: ProducerSpec = { ...pane.producer, ...patch };
  if (JSON.stringify(next) !== JSON.stringify(pane.producer)) pane.producer = next;
}

// 서버 표를 잃었을 때 resume 의 열쇠라 잎에 적는다(저장된다) — 앨범 뒤 채팅이 그 대화를 잇는다
setProducerConvHook((chat, conv) => {
  const leaf = residentWindowTabs().flatMap((x) => listPanes(x.root)).find((p) => p.kind === "producer" && p.producer?.chatId === chat) ?? null;
  if (leaf) noteProducerSpec(leaf.id, { conv });
});

export async function openReportDiff(
  repo: string,
  at: { base: string; tip: string; branch?: string | null; worktree?: string | null },
): Promise<boolean> {
  const p = await projectAtRepo(repo);
  if (!p) {
    showNotice(t("orch.report.diff.noProject"));
    return false;
  }
  openDiff(p, {
    scope: "range",
    base: at.base,
    tip: at.tip,
    ...(at.branch ? { branch: at.branch } : {}),
    ...(at.worktree ? { worktreePath: at.worktree } : {}),
  });
  return true;
}

export async function openWorktreeDiff(repo: string, at: { worktree: string; branch?: string | null }): Promise<boolean> {
  const p = await projectAtRepo(repo);
  if (!p) {
    showNotice(t("orch.report.diff.noProject"));
    return false;
  }
  openDiff(p, { scope: "wip", worktreePath: at.worktree, ...(at.branch ? { branch: at.branch } : {}) });
  return true;
}

/** 경로 동일성은 Rust 의 OS 함수가 정한다 — 프런트는 OS 를 모른다(대소문자를 가리는 파일 시스템) */
export async function projectAtRepo(repo: string): Promise<Project | null> {
  return projectAtRepoIn(repo, localProjects(), (path, candidates) => invoke<number | null>("orchestration_same_dir_index", { path, candidates }));
}

/** 진행 칸 [변경 보기]가 켜지는 조건 — diff 를 여는 길(`openReportDiff` · `openWorktreeDiff`)과 같은 `projectAtRepo` */
export async function repoInProjectDock(repo: string): Promise<boolean> {
  return (await projectAtRepo(repo)) !== null;
}

// ---------------------------------------------------------------------------
// 앱 시작 — 돌던 중 멈춘 앨범 알림 한 번
// ---------------------------------------------------------------------------

let orphanChecked = false;

export async function noticeOrphanedRuns(): Promise<void> {
  if (orphanChecked) return;
  orphanChecked = true;
  try {
    const n = interruptedAlbums(await runSnapshot()).length;
    if (n > 0) showNotice(t("orch.orphan.notice", { n }));
  } catch {
    // 서버가 없거나 옛 판 — 알림 없음
  }
}

