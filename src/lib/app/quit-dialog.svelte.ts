/**
 * 끝내기 모달. [모두 종료]는 두 번 묻지 않는다 — 판을 고르는 것이 곧 확인이다(사용자 결정).
 * 트레이 · 모두 종료의 두 명령은 메인 PC 전용이다(`remote/deny.rs` 의 `HOME_ONLY`).
 */

import { invoke } from "$lib/ipc";
import { winClose } from "$lib/app/window.svelte.js";
import { forgetFocusOrigin, rememberFocusOrigin, returnFocus } from "$lib/app/focus-return.svelte.js";

const FOCUS_QUIT = "quit-dialog";

let open = $state(false);

export function quitDialogOpen(): boolean {
  return open;
}

export function openQuitDialog(): void {
  if (open) return;
  rememberFocusOrigin(FOCUS_QUIT);
  open = true;
}

export function closeQuitDialog(): void {
  if (!open) return;
  open = false;
  returnFocus(FOCUS_QUIT);
}

/** 잠금 · 설정 판 — 다음 화면이 포커스를 가져가니 옛 자리로 돌려보내지 않는다(표에 남기면 그 화면이 닫힐 때 포커스를 못 돌려준다) */
export function leaveQuitDialog(): void {
  if (!open) return;
  open = false;
  forgetFocusOrigin(FOCUS_QUIT);
}

export function hideToTray(): void {
  open = false;
  void invoke("app_hide_to_tray").catch(() => {});
}

export function closeThisWindow(): void {
  open = false;
  winClose();
}

export function quitAll(): void {
  open = false;
  void invoke("app_end_all_sessions").catch(() => {});
}
