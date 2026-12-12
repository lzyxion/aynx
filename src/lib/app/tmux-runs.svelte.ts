// 프로젝트 시작 화면의 "실행 중인 세션" — 장부 읽기(`ssh_tmux_runs` · 남은 원격 채팅 실행 포함) · 이 앱이 쥔 스트림 찾기 · 열린 타일로 가기 · 끝난 세션에서 시작 화면으로 되돌아가기.
import { invoke } from "$lib/ipc";
import { findPaneByStream, listPanes, newProjectStartPane, sessionStreamOf, type PaneSpec } from "$lib/session";
import { focusTile, replaceTile, residentWindowTabs, tabOfPane } from "$lib/app/tabs.svelte.js";
import { workspaceStreamSaved } from "$lib/app/workspaces.svelte.js";
import { auxStreamHeld, focusAuxStream } from "$lib/app/workspace-status.svelte.js";
import { projectById } from "$lib/app/project-list.svelte.js";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";
import { NO_RUNS, projectBackOf, type RunBack, type TmuxRunsReply } from "$lib/tmux-runs";

/** 새 접속을 열지 않는다 — `sessionId` 가 그 호스트의 산 타일이면 서버 목록으로 확인하고, 없으면 장부만(확인 전). 실패는 빈 칸 */
export async function fetchTmuxRuns(alias: string, folder: string, sessionId: number | null): Promise<TmuxRunsReply> {
  try {
    const r = await invoke<TmuxRunsReply>("ssh_tmux_runs", { alias, folder, sessionId });
    return r && Array.isArray(r.rows) ? r : NO_RUNS;
  } catch {
    return NO_RUNS;
  }
}

/** 타일이 tmux 의 `[exited]` 를 읽었다 — 접속이 함께 닫혀 서버 목록으로 맞출 수 없으니 장부에서 바로 뺀다. 실패는 다음 목록 확인에 맡긴다 */
export async function forgetEndedTmux(alias: string, name: string): Promise<void> {
  try {
    await invoke("ssh_tmux_ended", { alias, name });
  } catch {
    // 장부는 다음 `tmux ls` 확인 · [열기] 의 `[tmux-gone]` 에서도 정리된다.
  }
}

/** 이 창의 타일 · 다른 창의 보고 · 저장된 워크스페이스 배치 중 하나라도 그 스트림을 들고 있나 */
export function streamHeldByTile(stream: string): boolean {
  for (const tab of residentWindowTabs()) {
    if (listPanes(tab.root).some((p) => sessionStreamOf(p) === stream)) return true;
  }
  return auxStreamHeld(stream) || workspaceStreamSaved(stream);
}

/** 이 창이면 그 타일로, 아니면 그 창을 앞으로(주 창에서만 된다). 못 찾으면 `false` */
export function focusRunTile(streams: readonly string[]): boolean {
  for (const stream of streams) {
    for (const tab of residentWindowTabs()) {
      const pane = findPaneByStream(tab.root, stream);
      if (pane) {
        focusTile(tab.id, pane.id);
        return true;
      }
    }
  }
  return streams.some((stream) => focusAuxStream(stream));
}

/** 이 창에 그 채팅 타일이 있으면 그 타일로. 못 찾으면 `false` */
export function focusChatTile(chatId: string): boolean {
  for (const tab of residentWindowTabs()) {
    const pane = listPanes(tab.root).find((p) => p.kind === "chat" && p.chat?.chatId === chatId);
    if (pane) {
      focusTile(tab.id, pane.id);
      return true;
    }
  }
  return false;
}

/** 그 타일 자리를 프로젝트 시작 화면으로 되돌린다(같은 탭 · 같은 칸). 되돌리지 못하면 `false` */
export function backToProjectStart(paneId: string, back: RunBack): boolean {
  const tab = tabOfPane(paneId);
  if (!tab) return false;
  const start = newProjectStartPane(back.projectId, back.folder, back.host);
  if (!replaceTile(tab.id, paneId, start)) return false;
  focusTile(tab.id, start.id);
  return true;
}

/** 붙으려던 세션이 이미 끝났다 — 그 타일을 원래 시작 화면으로 되돌리고 알린다(장부는 서버가 이미 지웠다). 되돌리지 못하면 `false` */
export function tmuxRunGone(paneId: string, back: RunBack, name: string): boolean {
  if (!backToProjectStart(paneId, back)) return false;
  showNotice(t("app.projectStart.runs.gone", { name }));
  return true;
}

/** tmux 세션이 끝난 타일의 [시작 화면] 자리 — 프로젝트 탭의 그 프로젝트 원격 타일만(`projectBackOf`) */
export function tmuxEndedBack(pane: PaneSpec): RunBack | null {
  const projectId = tabOfPane(pane.id)?.projectId;
  const project = projectId ? projectById(projectId) : undefined;
  return projectBackOf(pane, project ?? null);
}
