/** 시작 화면(launcher)의 순수 규칙 — 판 좌표 규칙은 `start-widgets.ts` (docs/log/2026-09-25-launcher.md) */

export const LAUNCHER_COLUMN_LIMIT = 5;

export function shellColumn<S extends { id: string }>(
  shells: readonly S[],
  defaultId: string | null,
  limit = LAUNCHER_COLUMN_LIMIT,
): { shells: S[] } {
  const def = shells.find((s) => s.id === defaultId);
  const ordered = def ? [def, ...shells.filter((s) => s !== def)] : [...shells];
  return { shells: ordered.slice(0, Math.max(0, limit)) };
}

// ── 타자 → 팔레트 ──

export interface TypedKey {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
}

/**
 * 팔레트를 여는 타자면 미리 찍을 글자, 아니면 `null`. 스페이스는 고른 줄을 누르는 키라 아니다.
 * IME 조합 시작이면 `""` — 여기서는 열지 않는다. 조합 중에 포커스를 옮기면 조합이 취소되므로 팔레트는 `compositionstart` 에서 연다
 * (docs/log/2026-09-25-launcher.md).
 */
export function launcherSeed(ev: TypedKey): string | null {
  if (ev.ctrlKey || ev.altKey || ev.metaKey) return null;
  if (ev.isComposing || ev.key === "Process") return "";
  if (ev.key.length !== 1 || ev.key === " ") return null;
  return ev.key;
}

// ── 팔레트의 자리 ──

/** 팔레트 덮개의 안쪽 여백(`--space-4`)과 같은 값 */
export const PALETTE_EDGE = 16;

/** `theme.css` 의 `--palette-w` 와 같은 값 */
export const PALETTE_W = 560;

/** 덮개 없이 떠 있을 때의 `max-height: 70vh` 와 같은 비율 */
export const PALETTE_MAX_VH = 0.7;

export const PALETTE_MIN_ROOM = 280;

export interface CanvasRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 창이 아니라 타일 캔버스 높이의 비율이다 — 시작 화면의 숨은 입력칸(IME 후보 창의 자리)도 같은 높이에 선다 */
export const PALETTE_CANVAS_TOP_RATIO = 0.12;

export function placeDefaultPalette(
  canvas: CanvasRect,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number; width: number; maxHeight: number } {
  const width = Math.min(PALETTE_W, Math.max(0, viewportWidth - 2 * PALETTE_EDGE));
  const wantLeft = canvas.left + canvas.width / 2 - width / 2;
  const left = Math.max(PALETTE_EDGE, Math.min(wantLeft, viewportWidth - PALETTE_EDGE - width));
  const minRoom = Math.min(PALETTE_MIN_ROOM, Math.max(0, viewportHeight - 2 * PALETTE_EDGE));
  const wantTop = canvas.top + canvas.height * PALETTE_CANVAS_TOP_RATIO;
  const top = Math.max(PALETTE_EDGE, Math.min(wantTop, viewportHeight - PALETTE_EDGE - minRoom));
  const maxHeight = Math.max(0, Math.min(viewportHeight * PALETTE_MAX_VH, viewportHeight - PALETTE_EDGE - top));
  return { left, top, width, maxHeight };
}
