// tmux 세션 모달의 상태와 동작 — 그림은 `dialogs/TmuxDialog.svelte`. 머리줄 칩 · "+N" · ⋯ 메뉴가 모두 `openTmuxDialogFor` 로 온다.
import { showNotice } from "$lib/app/notice";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { forgetFocusOrigin, rememberFocusOrigin, returnFocus, returnFocusIfStill } from "$lib/app/focus-return.svelte.js";
import { hostFormOpen } from "$lib/app/hosts.svelte.js";
import { noteTmuxSession } from "$lib/app/panes.svelte.js";
import { promptsBlocking } from "$lib/app/prompts.svelte.js";
import { sessionOf } from "$lib/app/sessions.svelte.js";
import { findPaneAnywhere, focusTile, openTmuxTileIn } from "$lib/app/tabs.svelte.js";
import { killTmuxSession, otherAppTiles, switchTmuxSession, tmuxKillPrompt, type TmuxSessionInfo } from "$lib/tmux";
import { t } from "$lib/i18n/i18n.svelte.js";

const FOCUS_TMUX = "tmux";

let at = $state<{ tabId: string; paneId: string } | null>(null);

export function tmuxDialogVisible(): boolean {
  return at !== null && !promptsBlocking() && !hostFormOpen();
}

export function tmuxDialogPaneId(): string | null {
  return at?.paneId ?? null;
}

export function openTmuxDialogFor(tabId: string, paneId: string): void {
  // 타일을 옮기기 전에 적는다 — 돌아갈 자리는 방금까지 키보드를 쥐고 있던 타일이다.
  rememberFocusOrigin(FOCUS_TMUX);
  focusTile(tabId, paneId);
  if (sessionOf(paneId) === null) {
    forgetFocusOrigin(FOCUS_TMUX);
    showNotice(t("pane.tmux.no_session"));
    return;
  }
  at = { tabId, paneId };
}

export function closeTmuxDialog(): void {
  if (at === null) return;
  at = null;
  returnFocus(FOCUS_TMUX);
}

export function closeTmuxDialogIfSessionGone(): void {
  if (!tmuxDialogVisible() || (at !== null && sessionOf(at.paneId) !== null)) return;
  closeTmuxDialog();
}

/** 쓰기가 성공한 뒤에만 이름을 옮겨 적는다 — `PaneSpec.tmux` 가 다음 접속의 힌트다 */
export async function switchTmuxHere(name: string): Promise<void> {
  const paneId = at?.paneId ?? null;
  const id = paneId === null ? null : sessionOf(paneId);
  closeTmuxDialog();
  if (paneId === null || id === null) return;
  try {
    await switchTmuxSession(id, name, t);
  } catch (e) {
    showNotice(t("pane.tmux.switch.failed", { reason: e instanceof Error ? e.message : String(e) }));
    return;
  }
  noteTmuxSession(paneId, name);
}

/** `null` 이면 새 세션 — 새 타일이 포커스를 가진다 */
export function openTmuxInNewTile(name: string | null): void {
  const spot = at;
  if (spot === null) return;
  at = null;
  openTmuxTileIn(spot.tabId, spot.paneId, name);
  returnFocusIfStill(FOCUS_TMUX, spot.paneId);
}

/** 껐으면 `true` — 이 타일이 붙은 세션이면 타일의 셸도 끝나므로 모달도 닫는다 */
export async function killTmuxFromDialog(s: TmuxSessionInfo): Promise<boolean> {
  const paneId = at?.paneId ?? null;
  const id = paneId === null ? null : sessionOf(paneId);
  if (paneId === null || id === null) return false;
  const here = s.name === (findPaneAnywhere(paneId)?.tmux ?? null);
  const p = tmuxKillPrompt(s, here, t, otherAppTiles(s, here));
  const ok = await askConfirm(p.body, {
    title: p.title,
    kind: "warning",
    danger: true,
    okLabel: p.okLabel,
    points: p.points,
  });
  if (!ok) return false;
  try {
    await killTmuxSession(id, s.name);
  } catch (e) {
    showNotice(t("pane.tmux.kill.failed", { reason: e instanceof Error ? e.message : String(e) }));
    return false;
  }
  if (here && at?.paneId === paneId) closeTmuxDialog();
  return true;
}
