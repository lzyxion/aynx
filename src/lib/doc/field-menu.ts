/**
 * 글 칸(`<textarea>` · `<input>`) 우클릭의 편집 메뉴 — 줄은 문서 편집 메뉴(`doc-menu.ts`)에서 찾기 · 저장을 뺀 것, 동작은 `runEditMenu`.
 * 고른 범위는 메뉴를 띄운 순간의 스냅숏이다 — 실행 때 그 범위를 되살려 거기에 쓴다.
 */
import { docMenuItems, pickDocRows } from "$lib/doc-menu";
import type { PaneMenuRow } from "$lib/pane/pane-menu";
import type { Tr } from "$lib/session";
import { runEditMenu, type MenuEditor } from "./context-actions";

type Field = HTMLTextAreaElement | HTMLInputElement;

/**
 * `execCommand` 로 쓴다 — 칸의 기본 실행 취소 기록에 남고 `input` 이벤트가 나서 `bind:value` 가 따라온다.
 * `value` 를 직접 바꾸면 둘 다 잃는다.
 */
export function fieldMenuEditor(el: Field, from: number, to: number): MenuEditor {
  return {
    format() {},
    openSearch() {},
    command(cmd) {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      if (cmd === "selectAll") el.select();
      else document.execCommand(cmd);
    },
    insertText(text) {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(from, to);
      if (text === "") document.execCommand("delete");
      else document.execCommand("insertText", false, text);
    },
  };
}

export function fieldEditMenu(el: Field, tr: Tr): { rows: PaneMenuRow[]; run: (key: string) => void } {
  const from = el.selectionStart ?? 0;
  const to = el.selectionEnd ?? from;
  const sel = el.value.slice(from, to);
  const writable = !el.readOnly && !el.disabled;
  // 글 칸은 실행 취소할 것이 있는지 알 길이 없다 — 늘 켜 둔다(없으면 아무 일도 없다)
  const all = docMenuItems(
    { mode: "edit", link: null, hasSelection: sel !== "", canFind: false, canEdit: false, markdown: false, canUndo: true, canRedo: true },
    tr,
  );
  const rows = pickDocRows(
    all,
    (key) => key !== "find" && key !== "save" && (writable || key === "copy" || key === "select-all"),
    true,
  );
  const ed = fieldMenuEditor(el, from, to);
  return { rows, run: (key) => runEditMenu(ed, key, sel, async () => false) };
}
