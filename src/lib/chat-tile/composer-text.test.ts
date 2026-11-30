import { describe, expect, it } from "vitest";
import { appendDraft, composerFillFor, composerFillOf, registerComposerFill, setComposerText, type ComposerField } from "./composer-text";

// 시험 환경에 DOM 이 없어(`environment: "node"`) 칸의 꼴만 흉내 낸다 — 사건 순서 · 값 · 커서를 본다
function fakeField(initial: string) {
  const log: string[] = [];
  const field: ComposerField & { sel: [number, number] | null; focused: boolean } = {
    value: initial,
    sel: null,
    focused: false,
    setSelectionRange(a, b) {
      log.push(`sel:${a}-${b}`);
      field.sel = [a, b];
    },
    dispatchEvent(ev) {
      log.push(`${ev.type}:${ev.bubbles}:${field.value}`);
      return true;
    },
    focus() {
      log.push("focus");
      field.focused = true;
    },
  };
  return { field, log };
}

describe("setComposerText", () => {
  it("값을 바꾸고 input 사건 하나 · 커서 끝 · 포커스", () => {
    const { field, log } = fakeField("/co");
    setComposerText(field, "/compact ");
    expect(field.value).toBe("/compact ");
    expect(log.filter((x) => x.startsWith("input:"))).toEqual(["input:true:/compact "]);
    expect(field.sel).toEqual([9, 9]);
    expect(field.focused).toBe(true);
    // 사건이 나갈 때 값은 이미 새 글이다 — `bind:value` 가 새 글을 읽는다
    expect(log[0]).toBe("input:true:/compact ");
  });

  it("focus: false — 값 · input 사건만(커서 · 포커스는 그대로)", () => {
    const { field, log } = fakeField("쓰던 글");
    setComposerText(field, "돌아온 글\n쓰던 글", { focus: false });
    expect([field.value, log, field.focused]).toEqual(["돌아온 글\n쓰던 글", ["input:true:돌아온 글\n쓰던 글"], false]);
  });

  it("빈 글도 같은 길", () => {
    const { field, log } = fakeField("/model");
    setComposerText(field, "");
    expect(field.value).toBe("");
    expect(log).toEqual(["input:true:", "sel:0-0", "focus"]);
  });
});

describe("appendDraft", () => {
  it("빈 칸(공백뿐 포함)이면 넣는 글 그대로", () => {
    expect(appendDraft("", "블록")).toBe("블록");
    expect(appendDraft("  \n", "블록")).toBe("블록");
  });

  it("쓰던 글 뒤에 줄을 바꿔 잇는다 · 이미 공백으로 끝나면 그대로 잇는다", () => {
    expect(appendDraft("왜 이래?", "블록")).toBe("왜 이래?\n블록");
    expect(appendDraft("왜 이래?\n", "블록")).toBe("왜 이래?\n블록");
    expect(appendDraft("봐 줘 ", "블록")).toBe("봐 줘 블록");
  });
});

describe("composerFill", () => {
  it("채우기는 보내지도 포커스를 옮기지도 않고 · focus 는 커서를 끝으로", () => {
    const { field, log } = fakeField("쓰던 글");
    const f = composerFillFor(field);
    f.fill("블록");
    expect([field.value, field.focused, field.sel]).toEqual(["쓰던 글\n블록", false, null]);
    f.focus();
    expect([field.sel, field.focused]).toEqual([[7, 7], true]);
    expect(log).toEqual(["input:true:쓰던 글\n블록", "sel:7-7", "focus"]);
  });

  it("같은 문이 적혀 있을 때만 푼다", () => {
    const a = composerFillFor(fakeField("").field);
    const b = composerFillFor(fakeField("").field);
    const offA = registerComposerFill("p1", a);
    registerComposerFill("p1", b);
    offA();
    expect(composerFillOf("p1")).toBe(b);
    expect(composerFillOf("p2")).toBeNull();
  });
});
