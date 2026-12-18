/**
 * 하단 가운데 독의 고정(핀) — 앱 하나에 하나, localStorage 에 둔다(`settings.toml` 칸이 아니다). 다른 창의 값은 다시 띄울 때 따라온다.
 */

/** 켜져 있을 때만 `"1"` 이 적힌다 */
const STORAGE_KEY = "aynx:floating-dock-pinned";

function load(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let pinned = $state(load());

export function dockPinned(): boolean {
  return pinned;
}

/** 독 판의 높이(px) — 마지막으로 잰 값. 모달 · 가림막으로 숨은 동안은 0 으로 재지므로 덮어쓰지 않는다 */
let panelHeight = $state(0);

export function noteDockHeight(px: number): void {
  if (px > 0) panelHeight = px;
}

/** 고정한 독 때문에 타일 영역이 아래에서 비켜야 하는 판 높이(px). 숨은 동안에도 그대로 둔다 — 자리가 들락날락하면 터미널이 매번 다시 맞춰진다 */
export function dockReserve(): number {
  return pinned ? panelHeight : 0;
}

export function setDockPinned(on: boolean): void {
  pinned = on;
  try {
    if (typeof localStorage === "undefined") return;
    if (on) localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 쓰기 실패는 무시한다 — 이번 실행 동안의 메모리 값은 그대로 쓴다 */
  }
}
