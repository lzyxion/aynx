// 오래 숨은 페이지를 재울지 — 재우기는 Rust `web_tile_suspend`(WebView2 TrySuspend), 시계는 `WebView.svelte`.

/** 숨은 지 이만큼 지나면 재운다 */
export const WEB_SLEEP_AFTER_MS = 5 * 60_000;

export interface SleepCheck {
  /** Rust 쪽에서 숨었다 — 가라앉기만 한 페이지는 아직 보이는 채라 재울 수 없다 */
  hidden: boolean;
  opened: boolean;
  crashed: boolean;
  playingAudio: boolean;
  loading: boolean;
}

/** 지금부터 셀 수 있는가 — 소리 · 읽기가 끝나면 그때부터 다시 센다 */
export function canSleep(c: SleepCheck): boolean {
  return c.hidden && c.opened && !c.crashed && !c.playingAudio && !c.loading;
}
