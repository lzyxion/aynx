import { describe, expect, it } from "vitest";
import { composerEnter, sentMatches, type ComposerKeyEvent } from "$lib/pane/composer-keys";

const ev = (key: string, code: string, mods: Partial<ComposerKeyEvent> = {}): ComposerKeyEvent => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});
describe("입력 칸 (composer)", () => {
  it("Enter = 보내기 · Shift+Enter = 줄바꿈 · IME 조합 중 Enter 는 아무것도", () => {
    expect(composerEnter(ev("Enter", "Enter"))).toBe("send");
    expect(composerEnter(ev("Enter", "Enter", { shiftKey: true }))).toBe("newline");
    expect(composerEnter(ev("Enter", "Enter", { isComposing: true }))).toBe("none");
    expect(composerEnter(ev("Process", "Enter", { keyCode: 229 }))).toBe("none");
    expect(composerEnter(ev("Enter", "Enter", { ctrlKey: true }))).toBe("none");
    expect(composerEnter(ev("a", "KeyA"))).toBe("none");
  });
  it("보낸 글 ↔ 기록의 사용자 말 — 공백을 고르고 앞부분으로 맞댄다", () => {
    expect(sentMatches("fix  the\nbuild ", "fix the build")).toBe(true);
    expect(sentMatches("x".repeat(300), "x".repeat(250))).toBe(true);
    // Claude 가 여러 줄 붙여넣기를 꼬리표로 감싸 적어도 같은 말이다
    expect(sentMatches("a\nb", '<pasted_content id="1f">\na\nb\n</pasted_content id="1f">')).toBe(true);
    expect(sentMatches("hello", "world")).toBe(false);
    expect(sentMatches("hello", null)).toBe(false);
    expect(sentMatches("hello", "")).toBe(false);
    expect(sentMatches("", "hello")).toBe(false);
    // (2026-10-24) 첨부 칩과 함께 보낸 글 — 기록 앞의 그림 자리표는 걷고 맞댄다 · 그림만 보낸 말은 글 없는 사람 말과 같다
    expect(sentMatches("이거 봐", "[Image #1] [Image #2] 이거 봐")).toBe(true);
    expect(sentMatches("", "[Image #1]")).toBe(true);
    expect(sentMatches("   ", null)).toBe(true);
  });
});
