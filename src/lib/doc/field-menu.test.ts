import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/toast.svelte.js", () => ({ toast: { error: vi.fn() } }));
vi.mock("$lib/clipboard", () => ({ readClipboard: vi.fn(async () => "붙일 글"), writeClipboard: vi.fn(async () => true) }));

import { rowId, type PaneMenuRow } from "$lib/pane/pane-menu";
import { fieldEditMenu } from "./field-menu";

const tr = (key: string) => key;
const ids = (rows: PaneMenuRow[]) => rows.map((r) => String(rowId(r)).replace("tool:", ""));
const seps = (rows: PaneMenuRow[]) => rows.filter((r) => r.separator).map((r) => String(rowId(r)).replace("tool:", ""));

function field(value: string, from: number, to: number, extra: Partial<HTMLTextAreaElement> = {}) {
  return {
    value,
    selectionStart: from,
    selectionEnd: to,
    readOnly: false,
    disabled: false,
    isConnected: true,
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    ...extra,
  } as unknown as HTMLTextAreaElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fieldEditMenu — 줄", () => {
  it("고른 글이 있으면 실행 취소 · 다시 실행 → 잘라내기 · 복사 · 붙여넣기 · 모두 선택(찾기 · 저장 없음)", () => {
    const { rows } = fieldEditMenu(field("hello", 0, 5), tr);
    expect(ids(rows)).toEqual(["undo", "redo", "cut", "copy", "paste", "select-all"]);
    expect(seps(rows)).toEqual(["cut"]);
  });

  it("고른 글이 없으면 잘라내기 · 복사가 빠진다", () => {
    const { rows } = fieldEditMenu(field("hello", 2, 2), tr);
    expect(ids(rows)).toEqual(["undo", "redo", "paste", "select-all"]);
  });

  it("읽기 전용이면 복사 · 모두 선택만, 맨 위 구분선은 걷는다", () => {
    const { rows } = fieldEditMenu(field("hello", 0, 5, { readOnly: true }), tr);
    expect(ids(rows)).toEqual(["copy", "select-all"]);
    expect(seps(rows)).toEqual([]);
  });
});

describe("fieldEditMenu — 실행", () => {
  it("붙여넣기는 띄운 순간의 범위를 되살려 `insertText` 로 넣는다", async () => {
    const exec = vi.fn(() => true);
    vi.stubGlobal("document", { execCommand: exec });
    const el = field("hello world", 6, 11);
    const { run } = fieldEditMenu(el, tr);
    run("paste");
    await vi.waitFor(() => expect(exec).toHaveBeenCalled());
    expect(el.setSelectionRange).toHaveBeenCalledWith(6, 11);
    expect(exec).toHaveBeenCalledWith("insertText", false, "붙일 글");
  });

  it("잘라내기는 복사 뒤 `delete` · 모두 선택은 칸의 `select`", async () => {
    const exec = vi.fn(() => true);
    vi.stubGlobal("document", { execCommand: exec });
    const el = field("hello", 0, 5);
    const { run } = fieldEditMenu(el, tr);
    run("cut");
    await vi.waitFor(() => expect(exec).toHaveBeenCalledWith("delete"));
    run("select-all");
    expect(el.select).toHaveBeenCalled();
    run("undo");
    expect(exec).toHaveBeenCalledWith("undo");
  });
});
