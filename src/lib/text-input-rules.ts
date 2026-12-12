// 폰 · 태블릿 입력 칸 띠(`text-input-bar.svelte.ts`)의 판정(순수) — 어느 요소가 띠를 받는 칸인가 · 어떤 단추가 서는가 · 띠의 자리.
// 그리고 CodeMirror 편집기가 제 손잡이를 거는 표(`registerCodeField`) — 편집기는 늦게 받는 청크라 띠가 직접 부르지 않는다.
import { TOUCH_BAR_H } from "$lib/term/touch-select";

export type InputBarAction = "cut" | "copy" | "paste" | "select-all";

/** `text` = input · textarea, `code` = CodeMirror(`.cm-content`), `editable` = 그 밖의 contenteditable */
export type FieldKind = "text" | "code" | "editable";

interface FieldLike {
  tagName: string;
  type?: unknown;
  readOnly?: unknown;
  disabled?: unknown;
  isContentEditable?: boolean;
  closest(selector: string): unknown;
}

function asField(v: unknown): FieldLike | null {
  const el = v as Partial<FieldLike> | null;
  if (!el || typeof el.closest !== "function" || typeof el.tagName !== "string") return null;
  return el as FieldLike;
}

/** 띠를 받는 `<input>` — 날짜 · 색 · 체크박스 같은 것은 고를 글이 없다 */
const TEXT_TYPES: ReadonlySet<string> = new Set(["text", "search", "url", "tel", "email", "password", "number"]);
/** `selectionStart` 가 `null` 인 꼴 — 어디가 골라졌는지 모른다 */
const OPAQUE_TYPES: ReadonlySet<string> = new Set(["email", "number"]);

function typeOf(el: FieldLike): string {
  return typeof el.type === "string" && el.type !== "" ? el.type.toLowerCase() : "text";
}

/**
 * 이 `contextmenu` 의 과녁이 띠를 받는 칸인가 — 칸 요소와 꼴. 터미널의 숨은 입력 칸(`.xterm` — 터미널은 제 띠가 있다)과
 * IME 포커스 주인(`data-ime-proxy` — 보이지 않는 칸)은 뺀다.
 */
export function inputBarField<T>(target: T): { el: T; kind: FieldKind } | null {
  const el = asField(target);
  if (!el || el.closest(".xterm, [data-ime-proxy]")) return null;
  if (el.tagName === "INPUT") return TEXT_TYPES.has(typeOf(el)) ? { el: target, kind: "text" } : null;
  if (el.tagName === "TEXTAREA") return { el: target, kind: "text" };
  const code = el.closest(".cm-content");
  if (code) return { el: code as T, kind: "code" };
  if (el.isContentEditable !== true) return null;
  const host = el.closest('[contenteditable]:not([contenteditable="false"])');
  return host ? { el: host as T, kind: "editable" } : null;
}

export interface TextTraits {
  /** 비밀번호 — 복사 · 잘라내기를 내지 않는다 */
  secret: boolean;
  /** `readonly` · `disabled` — 잘라내기 · 붙여넣기를 내지 않는다 */
  readOnly: boolean;
  /** 고른 자리를 읽을 수 없다(`email` · `number`) — [모두 선택] 한 뒤에만 고른 것을 안다 */
  opaque: boolean;
}

export function textTraits(target: unknown): TextTraits {
  const el = asField(target);
  if (!el) return { secret: false, readOnly: true, opaque: false };
  const type = el.tagName === "INPUT" ? typeOf(el) : "";
  return { secret: type === "password", readOnly: el.readOnly === true || el.disabled === true, opaque: OPAQUE_TYPES.has(type) };
}

/** 고른 글이 있으면 [잘라내기] [복사] [붙여넣기] [모두 선택], 커서만이면 [붙여넣기] [모두 선택] */
export function inputBarActions(f: { picked: boolean; readOnly: boolean; secret: boolean }): InputBarAction[] {
  const out: InputBarAction[] = [];
  if (f.picked && !f.secret) {
    if (!f.readOnly) out.push("cut");
    out.push("copy");
  }
  if (!f.readOnly) out.push("paste");
  out.push("select-all");
  return out;
}

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const GAP = 8;
/** 브라우저의 선택 손잡이가 글 아래로 내려오는 높이 — 아래에 서는 띠가 이만큼 비킨다(`text-select-bar` 와 같은 값) */
const HANDLE_DROP = 28;

/**
 * 띠의 왼쪽 위(화면 px) — 고른 글 위, 자리가 없으면 아래(손잡이를 비켜), 둘 다 없으면 보이는 칸 맨 위.
 * `view` 는 보이는 칸(visualViewport — 화면 키보드를 뺀 자리)이다. 가로는 고른 글 가운데에 맞추고 칸 안으로 당긴다.
 */
export function placeInputBar(sel: Box, view: Box, bar: { w: number; h?: number }): { left: number; top: number } {
  const h = bar.h ?? TOUCH_BAR_H;
  const above = sel.top - h - GAP;
  const below = sel.bottom + HANDLE_DROP + GAP;
  const top = above >= view.top + GAP ? above : below + h <= view.bottom - GAP ? below : view.top + GAP;
  const mid = (Math.max(sel.left, view.left) + Math.min(sel.right, view.right)) / 2;
  const left = Math.max(view.left + GAP, Math.min(mid - bar.w / 2, view.right - bar.w - GAP));
  return { left, top: Math.min(Math.max(top, view.top + GAP), Math.max(view.top + GAP, view.bottom - h - GAP)) };
}

// ── CodeMirror 손잡이 ──

/** `doc-editor-cm.ts` 의 `createEditor` 가 편집기마다 건다 — 위치는 문서 안의 글자 자리, 좌표는 화면 px */
export interface CodeField {
  /** `EditorState.readOnly`(읽기 전용 편집기 · 얼린 편집기) */
  readOnly(): boolean;
  selection(): { from: number; to: number };
  selectedText(): string;
  /** 고른 글(없으면 커서)의 화면 자리 — 보이지 않으면 `null` */
  rect(): Box | null;
  /** 고른 글을 바꾼다 — 되돌리기 기록에 남는다 */
  replace(text: string, userEvent: "input.paste" | "delete.cut"): void;
  select(from: number, to: number): void;
  selectAll(): void;
}

const codeFields = new WeakMap<object, CodeField>();

export function registerCodeField(contentDom: object, field: CodeField): void {
  codeFields.set(contentDom, field);
}

export function codeFieldOf(contentDom: object): CodeField | null {
  return codeFields.get(contentDom) ?? null;
}
