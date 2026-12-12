import { describe, expect, it } from "vitest";
import { DOC_TOOL_EDIT_EXTERNAL, DOC_TOOL_EXTERNAL, docExternalItems, docMenuItems, editorKeepsNativeMenu, pickDocRows, type DocMenuCtx } from "./doc-menu";
import { isGroup, rowId, type PaneMenuRow } from "$lib/pane/pane-menu";
import { UI_ICONS } from "$lib/ui-icons.generated";

const tr = (key: string) => key;
const read: DocMenuCtx = {
  mode: "read",
  link: null,
  hasSelection: false,
  canFind: true,
  canEdit: true,
  markdown: false,
  canUndo: false,
  canRedo: false,
};
const edit: DocMenuCtx = { ...read, mode: "edit", canFind: true, canEdit: false, markdown: true, canUndo: true };

const ids = (rows: PaneMenuRow[]) => rows.map((r) => String(rowId(r)).replace("tool:", ""));
const seps = (rows: PaneMenuRow[]) => rows.filter((r) => r.separator).map((r) => String(rowId(r)).replace("tool:", ""));

describe("docMenuItems — 읽기", () => {
  it("링크 → 클립보드 → 찾기 → 편집, 첫 줄에는 구분선이 없다", () => {
    const rows = docMenuItems({ ...read, link: "https://x", hasSelection: true }, tr);
    expect(ids(rows)).toEqual(["open-link", "copy-link", "copy", "select-all", "find", "edit"]);
    expect(seps(rows)).toEqual(["copy", "find", "edit"]);
    expect(rows[0].separator).toBeFalsy();
  });

  it("pickDocRows — 고른 줄을 빼고 나머지는 그대로, 링크 메뉴는 링크 줄만 · 맨 위 구분선은 걷는다", () => {
    const rows = docMenuItems({ ...read, link: "https://x", hasSelection: true }, tr);
    const dropped = pickDocRows(rows, (k) => k !== "copy" && k !== "select-all", true);
    expect(ids(dropped)).toEqual(["open-link", "copy-link", "find", "edit"]);
    const noLink = pickDocRows(docMenuItems({ ...read, hasSelection: true }, tr), (k) => k !== "copy" && k !== "select-all", true);
    expect(ids(noLink)).toEqual(["find", "edit"]);
    expect(noLink[0].separator).toBeFalsy();
    expect(ids(pickDocRows(rows, (k) => k === "open-link" || k === "copy-link", false))).toEqual(["open-link", "copy-link"]);
  });

  it("웹 링크는 반대쪽 한 줄이 더 서고, 폰의 링크 메뉴도 그 줄을 남긴다 — 문서 링크 · 원격 창(`linkTo` 없음)은 한 줄", () => {
    const rows = docMenuItems({ ...read, link: "https://x", linkTo: "tile" }, tr);
    expect(ids(rows).slice(0, 3)).toEqual(["open-link", "open-link-other", "copy-link"]);
    expect(rows[0]).toMatchObject({ icon: "globe" });
    expect(rows[1]).toMatchObject({ label: "pane.menu.open_link.external", icon: "external" });
    expect(ids(pickDocRows(rows, (k) => k === "open-link" || k === "open-link-other" || k === "copy-link", false))).toEqual([
      "open-link",
      "open-link-other",
      "copy-link",
    ]);
    expect(ids(docMenuItems({ ...read, link: "./other.md" }, tr)).slice(0, 2)).toEqual(["open-link", "copy-link"]);
    expect(docMenuItems({ ...read, link: "./other.md" }, tr)[0]).toMatchObject({ icon: "external" });
  });

  it("고른 글 · 링크가 없으면 모두 선택부터 — 편집할 수 없으면 편집이 없다", () => {
    const rows = docMenuItems({ ...read, canEdit: false }, tr);
    expect(ids(rows)).toEqual(["select-all", "find"]);
    expect(rows[0].separator).toBeFalsy();
  });
});

describe("docMenuItems — 새 문서…(타일 ⋯ 와 같은 줄)", () => {
  it("읽기 맨 끝에 선 하나 뒤 — 액션은 `tool:` 이 아닌 `new-doc` · 흐리면 까닭을 말한다", () => {
    const rows = docMenuItems({ ...read, newDoc: true }, tr);
    expect(ids(rows)).toEqual(["select-all", "find", "edit", "new-doc"]);
    const row = rows[rows.length - 1];
    expect(rowId(row)).toBe("new-doc");
    expect(row.separator).toBe(true);
    expect(isGroup(row) ? null : row.disabled).toBeFalsy();
    const off = docMenuItems({ ...read, newDoc: false }, tr).at(-1)!;
    expect(isGroup(off) ? null : [off.disabled, off.title]).toEqual([true, "files.doc.edit.block.offline"]);
    expect(UI_ICONS).toHaveProperty("plus");
  });

  it("`null` · 없음이면 줄이 없고 · 편집 모양에는 서지 않는다", () => {
    expect(ids(docMenuItems({ ...read, newDoc: null }, tr))).not.toContain("new-doc");
    expect(ids(docMenuItems(read, tr))).not.toContain("new-doc");
    expect(ids(docMenuItems({ ...edit, newDoc: true }, tr))).not.toContain("new-doc");
  });
});

describe("docMenuItems — 편집", () => {
  it("실행 취소 → 클립보드 → 서식 ▸ → 찾기 · 바꾸기 → 저장", () => {
    const rows = docMenuItems({ ...edit, hasSelection: true }, tr);
    expect(ids(rows)).toEqual(["undo", "redo", "cut", "copy", "paste", "select-all", "format", "paragraph", "insert", "find", "save"]);
    expect(seps(rows)).toEqual(["cut", "format", "find", "save"]);
    expect(rows.find((r) => rowId(r) === "tool:redo")?.disabled).toBe(true);
  });

  it("마크다운이 아니면 서식이 없고, 고른 글이 없으면 잘라내기 · 복사가 없다", () => {
    const rows = docMenuItems({ ...edit, markdown: false }, tr);
    expect(ids(rows)).toEqual(["undo", "redo", "paste", "select-all", "find", "save"]);
    expect(seps(rows)).toEqual(["paste", "find", "save"]);
  });

  it("옆목록 셋 — 서식(글자) · 단락(줄) · 삽입", () => {
    const groups = docMenuItems(edit, tr).filter(isGroup);
    const of = (id: string) => groups.find((g) => g.flyout === id)?.children.map((c) => c.action.replace("tool:fmt:", ""));
    expect(of("format")).toEqual(["bold", "italic", "strike", "code"]);
    expect(of("paragraph")).toEqual(["h1", "h2", "h3", "bullet", "ordered", "task", "quote"]);
    expect(of("insert")).toEqual(["link", "codeblock"]);
  });

  it("모든 그림 이름이 생성 목록에 있다", () => {
    const all = [...docMenuItems({ ...read, link: "x", hasSelection: true }, tr), ...docMenuItems({ ...edit, hasSelection: true }, tr)];
    const icons = all.flatMap((r) => (isGroup(r) ? [r.icon, ...r.children.map((c) => c.icon)] : [r.icon]));
    for (const icon of icons) expect(UI_ICONS).toHaveProperty(icon ?? "");
  });
});

describe("docExternalItems — 타일 ⋯ 의 [경로 복사] 위 외부 열기 줄", () => {
  const none = { canOpenExternal: false, canEdit: false, offline: false };

  it("로컬 — 기본 앱으로 열기", () => {
    expect(docExternalItems({ ...none, canOpenExternal: true }, tr)).toEqual([
      { action: `tool:${DOC_TOOL_EXTERNAL}`, label: "files.menu.openexternal", icon: "external" },
    ]);
  });

  it("원격 — 외부 편집기로 편집 · 끊기면 흐리고 까닭을 말한다", () => {
    const [row] = docExternalItems({ ...none, canEdit: true }, tr);
    expect(row).toEqual({ action: `tool:${DOC_TOOL_EDIT_EXTERNAL}`, label: "files.menu.edit.external", icon: "external" });
    const [off] = docExternalItems({ ...none, canEdit: true, offline: true }, tr);
    expect([off.action, off.disabled, off.title]).toEqual([`tool:${DOC_TOOL_EDIT_EXTERNAL}`, true, "files.doc.edit.block.offline"]);
  });

  it("둘 다 없으면 줄이 없다 · 그림 이름이 생성 목록에 있다", () => {
    expect(docExternalItems(none, tr)).toEqual([]);
    expect(UI_ICONS).toHaveProperty("external");
  });
});

describe("editorKeepsNativeMenu — 편집기 우클릭에서 앱 메뉴가 비켜 서는 때", () => {
  it("폰 취급이면 포인터 종류와 상관없이 비켜 선다(Android 는 길게 누르기를 mouse 로 내기도 한다)", () => {
    expect(editorKeepsNativeMenu(true, "mouse")).toBe(true);
    expect(editorKeepsNativeMenu(true, undefined)).toBe(true);
  });
  it("데스크톱은 손가락일 때만 비켜 선다", () => {
    expect(editorKeepsNativeMenu(false, "touch")).toBe(true);
    expect(editorKeepsNativeMenu(false, "mouse")).toBe(false);
    expect(editorKeepsNativeMenu(false, "pen")).toBe(false);
    expect(editorKeepsNativeMenu(false, undefined)).toBe(false);
  });
});
