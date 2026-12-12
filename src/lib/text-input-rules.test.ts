import { describe, expect, it } from "vitest";
import { codeFieldOf, inputBarActions, inputBarField, placeInputBar, registerCodeField, textTraits, type CodeField } from "./text-input-rules";

/** `closest` 는 선택자 조각마다 답을 준다 — 진짜 DOM 의 쉼표 선택자처럼 하나라도 맞으면 그 조상 */
function el(tagName: string, extra: Record<string, unknown> = {}, ancestors: Record<string, unknown> = {}) {
  const self = {
    tagName,
    ...extra,
    closest(selector: string): unknown {
      for (const part of selector.split(",").map((s) => s.trim())) {
        if (part in ancestors) return ancestors[part];
      }
      return null;
    },
  };
  return self;
}

describe("inputBarField — 띠를 받는 칸", () => {
  it("글 꼴의 input · textarea 는 그 요소", () => {
    for (const type of ["text", "search", "url", "tel", "email", "password", "number", "", undefined]) {
      const input = el("INPUT", { type });
      expect(inputBarField(input)).toEqual({ el: input, kind: "text" });
    }
    const ta = el("TEXTAREA");
    expect(inputBarField(ta)).toEqual({ el: ta, kind: "text" });
  });

  it("고를 글이 없는 input 은 아니다", () => {
    for (const type of ["checkbox", "radio", "range", "color", "file", "date", "button", "submit"]) {
      expect(inputBarField(el("INPUT", { type }))).toBeNull();
    }
  });

  it("터미널의 숨은 칸 · IME 포커스 주인은 뺀다", () => {
    expect(inputBarField(el("TEXTAREA", {}, { ".xterm": {} }))).toBeNull();
    expect(inputBarField(el("INPUT", { type: "text" }, { "[data-ime-proxy]": {} }))).toBeNull();
  });

  it("CodeMirror 안은 `.cm-content` 가 칸 — 읽기 전용 편집기(contenteditable 아님)도", () => {
    const content = { tagName: "DIV" };
    expect(inputBarField(el("SPAN", { isContentEditable: true }, { ".cm-content": content }))).toEqual({ el: content, kind: "code" });
    expect(inputBarField(el("SPAN", { isContentEditable: false }, { ".cm-content": content }))).toEqual({ el: content, kind: "code" });
  });

  it("그 밖의 contenteditable 은 편집 뿌리 · 편집 아닌 글은 아니다", () => {
    const host = { tagName: "DIV" };
    expect(inputBarField(el("P", { isContentEditable: true }, { '[contenteditable]:not([contenteditable="false"])': host }))).toEqual({
      el: host,
      kind: "editable",
    });
    expect(inputBarField(el("P", { isContentEditable: false }))).toBeNull();
    expect(inputBarField(null)).toBeNull();
    expect(inputBarField({})).toBeNull();
  });
});

describe("textTraits — 칸의 성질", () => {
  it("비밀번호 · 읽기 전용 · 고른 자리를 못 읽는 꼴", () => {
    expect(textTraits(el("INPUT", { type: "password" }))).toEqual({ secret: true, readOnly: false, opaque: false });
    expect(textTraits(el("INPUT", { type: "text", readOnly: true }))).toEqual({ secret: false, readOnly: true, opaque: false });
    expect(textTraits(el("TEXTAREA", { disabled: true }))).toEqual({ secret: false, readOnly: true, opaque: false });
    expect(textTraits(el("INPUT", { type: "number" })).opaque).toBe(true);
    expect(textTraits(el("INPUT", { type: "email" })).opaque).toBe(true);
    expect(textTraits(el("INPUT", { type: "text" })).opaque).toBe(false);
  });
});

describe("inputBarActions — 띠의 단추", () => {
  it("고른 글이 있으면 넷, 커서만이면 붙여넣기 · 모두 선택", () => {
    expect(inputBarActions({ picked: true, readOnly: false, secret: false })).toEqual(["cut", "copy", "paste", "select-all"]);
    expect(inputBarActions({ picked: false, readOnly: false, secret: false })).toEqual(["paste", "select-all"]);
  });

  it("읽기 전용은 잘라내기 · 붙여넣기가 없다", () => {
    expect(inputBarActions({ picked: true, readOnly: true, secret: false })).toEqual(["copy", "select-all"]);
    expect(inputBarActions({ picked: false, readOnly: true, secret: false })).toEqual(["select-all"]);
  });

  it("비밀번호는 복사 · 잘라내기가 없다", () => {
    expect(inputBarActions({ picked: true, readOnly: false, secret: true })).toEqual(["paste", "select-all"]);
  });
});

describe("placeInputBar — 띠의 자리", () => {
  const view = { top: 0, bottom: 600, left: 0, right: 360 };

  it("고른 글 위가 먼저", () => {
    expect(placeInputBar({ top: 300, bottom: 320, left: 100, right: 200 }, view, { w: 200 })).toEqual({ left: 50, top: 252 });
  });

  it("위에 자리가 없으면 손잡이를 비켜 아래", () => {
    expect(placeInputBar({ top: 20, bottom: 40, left: 0, right: 360 }, view, { w: 200 }).top).toBe(40 + 28 + 8);
  });

  it("위 · 아래 모두 없으면 보이는 칸 맨 위 · 화면 키보드 위로 줄어든 칸을 따른다", () => {
    expect(placeInputBar({ top: 10, bottom: 590, left: 0, right: 360 }, view, { w: 200 }).top).toBe(8);
    const shrunk = { top: 100, bottom: 400, left: 0, right: 360 };
    expect(placeInputBar({ top: 120, bottom: 380, left: 0, right: 360 }, shrunk, { w: 200 }).top).toBe(108);
  });

  it("가로는 칸 안으로 당긴다", () => {
    expect(placeInputBar({ top: 300, bottom: 320, left: 340, right: 360 }, view, { w: 200 }).left).toBe(360 - 200 - 8);
    expect(placeInputBar({ top: 300, bottom: 320, left: 0, right: 10 }, view, { w: 200 }).left).toBe(8);
  });
});

describe("registerCodeField", () => {
  it("편집기 DOM 으로 손잡이를 찾는다", () => {
    const dom = {};
    const field = { readOnly: () => false } as unknown as CodeField;
    expect(codeFieldOf(dom)).toBeNull();
    registerCodeField(dom, field);
    expect(codeFieldOf(dom)).toBe(field);
  });
});
