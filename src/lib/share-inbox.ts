/**
 * 공유 받기의 판정 — 순수 모듈. 상태 · 넣기는 `app/share-inbox.svelte.ts`, 화면은 `ShareSheet.svelte`.
 * 넣을 곳은 입력 칸이 있는 곳뿐이다(채팅 타일 · 터미널 AI 타일 · 셸 타일 · 사이드 채팅) — 넣기만 하고 보내지 않는다.
 */

import type { DeviceShare, DeviceShareFile } from "$lib/browser/device-share";

/** 채팅 모양 AI 타일 · 터미널 AI 타일 · 셸 타일(AI 아님) */
export type ShareForm = "chat" | "agent" | "shell";

export interface ShareTile {
  paneId: string;
  tabId: string;
  form: ShareForm;
}

export type ShareRow = { kind: "tile"; tile: ShareTile; current: boolean } | { kind: "sideChat" };

/** 셸 타일은 파일을 받지 못하고(첨부 칸이 없다) 글이 없으면 넣을 것이 없다 */
function accepts(tile: ShareTile, hasText: boolean, hasFiles: boolean): boolean {
  return tile.form !== "shell" || (hasText && !hasFiles);
}

/** 차례 — 지금 보는 타일(후보일 때) · 사이드 채팅 · 이 창의 다른 후보 타일(받은 차례 그대로) */
export function shareRows(o: {
  tiles: readonly ShareTile[];
  focusedId: string | null;
  hasText: boolean;
  hasFiles: boolean;
}): ShareRow[] {
  const ok = o.tiles.filter((t) => accepts(t, o.hasText, o.hasFiles));
  const current = ok.find((t) => t.paneId === o.focusedId) ?? null;
  const rows: ShareRow[] = [];
  if (current) rows.push({ kind: "tile", tile: current, current: true });
  // 방은 글만 받는다. 글과 파일이 함께 왔을 때 파일을 조용히 버리지 않는다.
  if (o.hasText && !o.hasFiles) rows.push({ kind: "sideChat" });
  for (const t of ok) if (t !== current) rows.push({ kind: "tile", tile: t, current: false });
  return rows;
}

export function shareEmpty(s: Pick<DeviceShare, "text" | "files">): boolean {
  return (s.text === null || s.text.trim() === "") && s.files.length === 0;
}

export type ShareStep = "ignore" | "show" | "discard";

/**
 * peek 한 값으로 할 일 — 이미 띄운 · 끝낸 `sid` 는 다시 띄우지 않는다. 넣는 중에는 새 공유를 받지 않는다(끝나면 다시 peek 한다).
 * 빈 공유는 화면 없이 버린다.
 */
export function shareStep(o: {
  got: Pick<DeviceShare, "sid" | "text" | "files"> | null;
  shownSid: number | null;
  handled: ReadonlySet<number>;
  busy: boolean;
}): ShareStep {
  const { got } = o;
  if (!got || o.handled.has(got.sid) || got.sid === o.shownSid || o.busy) return "ignore";
  return shareEmpty(got) ? "discard" : "show";
}

/** 미리 보기 — 서너 줄을 넘거나 길면 말줄임 + 글자 수 */
export const SHARE_PREVIEW_LINES = 4;
const PREVIEW_CHARS = 600;
const LONG_CHARS = 240;

export function sharePreview(text: string): { text: string; chars: number; long: boolean } {
  const chars = [...text].length;
  const lines = text.split(/\r\n?|\n/).length;
  const long = lines > SHARE_PREVIEW_LINES || chars > LONG_CHARS;
  return { text: chars > PREVIEW_CHARS ? [...text].slice(0, PREVIEW_CHARS).join("") : text, chars, long };
}

/** 채팅 타일 입력 칸 첨부의 상한 — 넣기 전에 본다. 넘으면 아무것도 붙이지 않는다 */
export type ShareAttachProblem = { kind: "tooMany"; max: number } | { kind: "tooBig"; name: string } | null;

export function shareAttachProblem(
  files: readonly Pick<DeviceShareFile, "name" | "size">[],
  existing: number,
  max: number,
  maxBytes: number,
): ShareAttachProblem {
  if (files.length === 0) return null;
  if (existing + files.length > max) return { kind: "tooMany", max };
  const big = files.find((f) => f.size > maxBytes);
  return big ? { kind: "tooBig", name: big.name } : null;
}

export function shareFileIsImage(f: Pick<DeviceShareFile, "mime" | "name">): boolean {
  return f.mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(f.name);
}
