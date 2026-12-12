// 폰 · 태블릿(`handheld`)의 입력 칸 띠 — 칸을 길게 누르면 브라우저 편집 띠 대신 앱 띠(`TextInputBar.svelte`)를 세운다.
// 모든 칸을 창의 캡처 단계 한 곳(`+page.svelte` 의 `inputBarContextMenu`)에서 받는다 — 칸마다 고치지 않는다. 데스크톱은 건드리지 않는다.
// 고르기 · 손잡이는 브라우저 것이다 — 여기서는 띠와 그 단추의 동작만 다룬다.
import { handheld } from "$lib/app/mobile.svelte.js";
import { readClipboard, writeClipboard } from "$lib/clipboard";
import { toast } from "$lib/toast.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";
import {
  codeFieldOf,
  inputBarActions,
  inputBarField,
  textTraits,
  type Box,
  type CodeField,
  type FieldKind,
  type InputBarAction,
} from "$lib/text-input-rules";

type TextField = HTMLInputElement | HTMLTextAreaElement;

interface Open {
  el: HTMLElement;
  kind: FieldKind;
  /** 띠가 선 뒤 고른 글이 있었다 — 그것이 사라지면 띠를 걷는다 */
  picked: boolean;
  /** 커서만일 때의 자리 — 커서가 옮겨 가면 띠를 걷는다 */
  caret: number | null;
  /** 고른 자리를 못 읽는 칸(`opaque`)에서 [모두 선택]을 눌렀다 */
  whole: boolean;
}

export interface InputBarView {
  actions: InputBarAction[];
  /** 고른 글(없으면 커서 · 칸)의 화면 자리 */
  sel: Box;
  /** 보이는 칸(화면 키보드를 뺀 자리) */
  view: Box;
}

let open: Open | null = null;
let shown = $state<InputBarView | null>(null);
let frame = 0;
let unlisten: (() => void) | null = null;

export function inputBar(): InputBarView | null {
  return shown;
}

function asText(el: HTMLElement): TextField | null {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
}

function rectOf(r: DOMRect | Box): Box {
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
}

function viewport(): Box {
  const vv = window.visualViewport;
  if (!vv) return { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
  return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height, left: vv.offsetLeft, right: vv.offsetLeft + vv.width };
}

/** 여러 줄 칸에서 글자 자리 `pos` 의 줄 위 · 아래(칸 안의 px, 스크롤 전) — 같은 모양의 숨은 거울 상자에 글을 부어 잰다 */
const MIRRORED = [
  "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
  "textTransform", "wordSpacing", "textIndent", "tabSize", "whiteSpace", "overflowWrap", "wordBreak",
] as const;

function lineAt(ta: HTMLTextAreaElement, pos: number): { top: number; bottom: number } {
  const cs = getComputedStyle(ta);
  const div = document.createElement("div");
  for (const p of MIRRORED) div.style[p] = cs[p];
  Object.assign(div.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", height: "auto", overflow: "hidden" });
  div.textContent = ta.value.slice(0, pos);
  const mark = document.createElement("span");
  mark.textContent = "​";
  div.appendChild(mark);
  document.body.appendChild(div);
  const top = mark.offsetTop;
  const bottom = top + mark.offsetHeight;
  div.remove();
  return { top, bottom };
}

/** 지금 고른 것 — 고른 글이 있는가 · 커서 자리 · 화면 자리 */
function readSelection(o: Open): { picked: boolean; caret: number | null; rect: Box } {
  const whole = rectOf(o.el.getBoundingClientRect());
  const ta = asText(o.el);
  if (ta) {
    if (textTraits(ta).opaque) return { picked: o.whole, caret: null, rect: whole };
    const from = ta.selectionStart ?? 0;
    const to = ta.selectionEnd ?? from;
    const picked = from !== to;
    if (!(ta instanceof HTMLTextAreaElement)) return { picked, caret: picked ? null : from, rect: whole };
    // 원격의 UI 크기는 루트 CSS zoom 이다 — 거울 상자의 px 를 화면 px 로 바꾼다
    const zoom = ta.offsetHeight > 0 ? (whole.bottom - whole.top) / ta.offsetHeight : 1;
    const a = lineAt(ta, from);
    const b = picked ? lineAt(ta, to) : a;
    const top = Math.max(whole.top, whole.top + (a.top - ta.scrollTop) * zoom);
    const bottom = Math.min(whole.bottom, whole.top + (b.bottom - ta.scrollTop) * zoom);
    return { picked, caret: picked ? null : from, rect: { ...whole, top: Math.min(top, bottom), bottom } };
  }
  const code = o.kind === "code" ? codeFieldOf(o.el) : null;
  if (code) {
    const s = code.selection();
    return { picked: s.from !== s.to, caret: s.from === s.to ? s.from : null, rect: code.rect() ?? whole };
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return { picked: false, caret: null, rect: whole };
  const r = sel.getRangeAt(0).getBoundingClientRect();
  return { picked: !sel.isCollapsed, caret: null, rect: r.width === 0 && r.height === 0 ? whole : rectOf(r) };
}

function readOnlyOf(o: Open, code: CodeField | null): boolean {
  if (o.kind === "code") return code?.readOnly() ?? true;
  if (o.kind === "editable") return false;
  return textTraits(o.el).readOnly;
}

function place(): void {
  frame = 0;
  const o = open;
  if (!o) return;
  if (!o.el.isConnected) return close();
  const s = readSelection(o);
  // 고른 글이 사라졌거나(잘라내기 · 다른 데 누름) 커서가 옮겨 갔다(글을 침) — 띠의 일은 끝났다
  if ((o.picked && !s.picked) || (!s.picked && o.caret !== null && s.caret !== null && s.caret !== o.caret)) return close();
  o.picked = s.picked;
  if (!s.picked) o.caret = s.caret;
  const code = o.kind === "code" ? codeFieldOf(o.el) : null;
  const actions = inputBarActions({ picked: s.picked, readOnly: readOnlyOf(o, code), secret: textTraits(o.el).secret });
  shown = { actions, sel: s.rect, view: viewport() };
}

function later(): void {
  if (frame === 0) frame = requestAnimationFrame(place);
}

export function closeInputBar(): void {
  close();
}

function close(): void {
  if (frame !== 0) cancelAnimationFrame(frame);
  frame = 0;
  unlisten?.();
  unlisten = null;
  open = null;
  shown = null;
}

function listen(el: HTMLElement): () => void {
  const onDown = (ev: PointerEvent) => {
    if (!(ev.target instanceof Element && ev.target.closest("[data-input-bar]"))) close();
  };
  const vv = window.visualViewport;
  document.addEventListener("selectionchange", later, true);
  document.addEventListener("scroll", later, { capture: true, passive: true });
  document.addEventListener("pointerdown", onDown, true);
  vv?.addEventListener("resize", later);
  vv?.addEventListener("scroll", later);
  el.addEventListener("focusout", close);
  el.addEventListener("input", close);
  return () => {
    document.removeEventListener("selectionchange", later, true);
    document.removeEventListener("scroll", later, { capture: true });
    document.removeEventListener("pointerdown", onDown, true);
    vv?.removeEventListener("resize", later);
    vv?.removeEventListener("scroll", later);
    el.removeEventListener("focusout", close);
    el.removeEventListener("input", close);
  };
}

/**
 * 창의 캡처 단계 `contextmenu` — 폰에서 입력 칸이면 브라우저 편집 띠를 막고 앱 띠를 세운다. 앱의 다른 처리기(타일 메뉴 · 본문 메뉴)에는
 * 넘기지 않는다. 손잡이를 끌다 놓을 때 포커스 요소(입력 칸)로 다시 오는 `contextmenu` 도 여기서 함께 막힌다.
 * 고른 글이 이 칸 밖(채팅 본문 등)에 있으면 건드리지 않는다 — 그 손잡이의 `contextmenu` 는 `text-select-bar` 의 몫이다.
 */
export function inputBarContextMenu(ev: MouseEvent): void {
  if (ev.defaultPrevented || !handheld()) return;
  const hit = inputBarField(ev.target instanceof Element ? ev.target : null);
  if (!hit || !(hit.el instanceof HTMLElement)) return;
  const el = hit.el;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.rangeCount > 0 && !sel.getRangeAt(0).intersectsNode(el)) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (open?.el !== el) {
    close();
    open = { el, kind: hit.kind, picked: false, caret: null, whole: false };
    unlisten = listen(el);
  }
  if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
  // 다시 길게 누르면 그 자리부터 — 앞 판정(고른 글 · 커서 자리 · 모두 선택)을 잊는다
  open.picked = false;
  open.caret = null;
  open.whole = false;
  place();
}

function copyOut(text: string): Promise<boolean> {
  return writeClipboard(text).then((ok) => {
    if (ok) toast.info(t("pane.term.clipboard.copied"));
    else toast.error(t("pane.term.clipboard.write_failed"));
    return ok;
  });
}

/** 칸 안에 글을 넣는다 — `execCommand` 라야 칸의 되돌리기 기록에 남고 `input` 이 난다(`bind:value` 가 따라온다) */
function insertInto(o: Open, text: string, userEvent: "input.paste" | "delete.cut"): void {
  const code = o.kind === "code" ? codeFieldOf(o.el) : null;
  if (code) return code.replace(text, userEvent);
  if (!o.el.contains(document.activeElement)) o.el.focus({ preventScroll: true });
  const done = text === "" ? document.execCommand("delete") : document.execCommand("insertText", false, text);
  const ta = asText(o.el);
  if (done || !ta || ta.selectionStart === null) return;
  // `execCommand` 가 막힌 브라우저 — 값만 바꾸고 `input` 을 손으로 낸다(되돌리기 기록에는 없다)
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd ?? ta.selectionStart, "end");
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

function pickedText(o: Open): string {
  const ta = asText(o.el);
  if (ta) {
    if (textTraits(ta).opaque) return o.whole ? ta.value : "";
    return ta.value.slice(ta.selectionStart ?? 0, ta.selectionEnd ?? 0);
  }
  const code = o.kind === "code" ? codeFieldOf(o.el) : null;
  if (code) return code.selectedText();
  return window.getSelection()?.toString() ?? "";
}

/** 고른 글을 접는다(끝으로) — [복사] 뒤 */
function collapse(o: Open): void {
  const ta = asText(o.el);
  if (ta) {
    if (ta.selectionEnd !== null) ta.setSelectionRange(ta.selectionEnd, ta.selectionEnd);
    return;
  }
  const code = o.kind === "code" ? codeFieldOf(o.el) : null;
  if (code) {
    const s = code.selection();
    return code.select(s.to, s.to);
  }
  window.getSelection()?.collapseToEnd();
}

export function runInputBar(action: InputBarAction): void {
  const o = open;
  if (!o) return;
  if (action === "select-all") {
    const ta = asText(o.el);
    const code = o.kind === "code" ? codeFieldOf(o.el) : null;
    if (ta) ta.select();
    else if (code) code.selectAll();
    else document.execCommand("selectAll");
    o.whole = true;
    later();
    return;
  }
  const text = pickedText(o);
  // 붙여넣기 · 잘라내기는 글을 바꾸고 복사는 선택을 접는다 — 띠를 먼저 걷는다
  close();
  if (action === "copy") {
    if (text !== "" && !textTraits(o.el).secret) void copyOut(text);
    collapse(o);
  } else if (action === "cut") {
    if (text === "" || textTraits(o.el).secret) return;
    // 클립보드 쓰기는 누른 손에 붙어 바로 불러야 한다 — 지우기는 쓴 뒤에
    void copyOut(text).then((ok) => {
      if (ok) insertInto(o, "", "delete.cut");
    });
  } else {
    void readClipboard().then((clip) => {
      if (clip === null) toast.error(t("pane.term.clipboard.read_failed"));
      else if (clip !== "" && o.el.isConnected) insertInto(o, clip, "input.paste");
    });
  }
}
