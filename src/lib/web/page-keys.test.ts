import { describe, expect, it } from "vitest";
import { resolveBindings } from "$lib/keybindings";
import { pageKeyAction, pageMayLose, webInterceptCombos } from "./page-keys";

describe("페이지에서 가로챌 조합", () => {
  const combos = webInterceptCombos(resolveBindings());

  it("기본 키맵 — 전역 단축키와 브라우저 타일 층", () => {
    for (const c of [
      "Ctrl+Shift+KeyP",
      "Ctrl+Comma",
      "Ctrl+Shift+KeyQ",
      "Ctrl+Tab",
      "Alt+ArrowLeft",
      "Alt+ArrowRight",
      "Alt+Shift+ArrowUp",
      "Ctrl+Alt+ArrowDown",
      "Alt+Digit1",
      "Alt+Backquote",
      "Ctrl+Shift+F4",
      "Ctrl+KeyL",
      "F12",
      "Alt+BracketLeft",
      "Alt+BracketRight",
      "Ctrl+KeyD",
      "Alt+Shift+KeyB",
      "Ctrl+KeyT",
      "Ctrl+KeyW",
      "Alt+Shift+BracketRight",
      "Alt+Shift+BracketLeft",
    ]) {
      expect(combos, c).toContain(c);
    }
  });

  it("페이지 편집 · 찾기 · 인쇄 · 확대 · 새로 고침은 앱이 묶어 두어도 넣지 않는다", () => {
    // `Ctrl+F` 는 전역 `find` 다 — 페이지에서는 페이지 찾기가 받는다
    expect(resolveBindings().global.get("Ctrl+KeyF")).toBe("find");
    for (const c of ["Ctrl+KeyF", "Ctrl+KeyC", "Ctrl+KeyV", "Ctrl+KeyZ", "Ctrl+KeyP", "Ctrl+Equal", "Ctrl+Digit0", "F5", "Ctrl+KeyR"]) {
      expect(combos, c).not.toContain(c);
    }
    const bound = webInterceptCombos(resolveBindings({ "new-tab": "Ctrl+KeyC", "split": "F5" }));
    expect(bound).not.toContain("Ctrl+KeyC");
    expect(bound).not.toContain("F5");
  });

  it("터미널 · 파일 타일 층은 넣지 않는다", () => {
    for (const c of ["Ctrl+Shift+KeyC", "Ctrl+ArrowUp", "Ctrl+Shift+KeyX", "F9", "F11", "Ctrl+Digit1", "Ctrl+KeyI"]) {
      expect(combos, c).not.toContain(c);
    }
  });

  it("Ctrl · Alt 없는 키는 F 키만 — 글자 · 화살표는 페이지 입력이다", () => {
    expect(pageMayLose("F12")).toBe(true);
    expect(pageMayLose("Shift+F7")).toBe(true);
    expect(pageMayLose("F24")).toBe(true);
    expect(pageMayLose("F25")).toBe(false);
    for (const c of ["KeyA", "Shift+KeyA", "ArrowUp", "Home", "Delete", "Tab", "Shift+Tab", "Escape", ""]) {
      expect(pageMayLose(c), c).toBe(false);
    }
    const bound = webInterceptCombos(resolveBindings({ "new-tab": "Home", "split": "Shift+KeyQ" }));
    expect(bound).not.toContain("Home");
    expect(bound).not.toContain("Shift+KeyQ");
  });

  it("오버라이드를 따르고 비운 키는 빠진다 · 정렬 · 중복 없음", () => {
    const b = resolveBindings({ "command-palette": "Ctrl+Alt+KeyK", "web-devtools": "Ctrl+Shift+F12" });
    const out = webInterceptCombos(b);
    expect(out).toContain("Ctrl+Alt+KeyK");
    expect(out).not.toContain("Ctrl+Shift+KeyP");
    expect(out).toContain("Ctrl+Shift+F12");
    expect(out).not.toContain("F12");
    expect(out).toEqual([...new Set(out)].sort());
  });
});

describe("넘어온 키 → 액션", () => {
  const b = resolveBindings();

  it("브라우저 타일 층 먼저, 그다음 전역", () => {
    expect(pageKeyAction("Ctrl+KeyL", b)).toEqual({ scope: "web", id: "web-address" });
    expect(pageKeyAction("F12", b)).toEqual({ scope: "web", id: "web-devtools" });
    expect(pageKeyAction("Alt+BracketLeft", b)).toEqual({ scope: "web", id: "web-back" });
    expect(pageKeyAction("Alt+BracketRight", b)).toEqual({ scope: "web", id: "web-forward" });
    expect(pageKeyAction("Ctrl+KeyD", b)).toEqual({ scope: "web", id: "web-bookmark" });
    expect(pageKeyAction("Alt+Shift+KeyB", b)).toEqual({ scope: "web", id: "web-bookmarks-bar" });
    expect(pageKeyAction("Alt+ArrowLeft", b)).toEqual({ scope: "global", id: "focus-left" });
    expect(pageKeyAction("Alt+ArrowRight", b)).toEqual({ scope: "global", id: "focus-right" });
    expect(pageKeyAction("Ctrl+Shift+KeyB", b)).toEqual({ scope: "global", id: "toggle-veil" });
    expect(pageKeyAction("Ctrl+Shift+KeyP", b)).toEqual({ scope: "global", id: "command-palette" });
    expect(pageKeyAction("Ctrl+KeyT", b)).toEqual({ scope: "web", id: "web-new-tab" });
    expect(pageKeyAction("Ctrl+KeyW", b)).toEqual({ scope: "web", id: "web-close-tab" });
    expect(pageKeyAction("Alt+Shift+BracketRight", b)).toEqual({ scope: "web", id: "web-next-tab" });
    expect(pageKeyAction("Alt+Shift+BracketLeft", b)).toEqual({ scope: "web", id: "web-prev-tab" });
    // 앱 탭과 갈린다
    expect(pageKeyAction("Ctrl+Shift+KeyT", b)).toEqual({ scope: "global", id: "new-tab" });
    expect(pageKeyAction("Ctrl+Shift+KeyW", b)).toEqual({ scope: "global", id: "close-tab" });
    const clash = resolveBindings({ "zoom-tile": "Ctrl+KeyL" });
    expect(pageKeyAction("Ctrl+KeyL", clash)).toEqual({ scope: "web", id: "web-address" });
  });

  it("집합 밖의 조합은 실행하지 않는다", () => {
    expect(pageKeyAction("Ctrl+KeyF", b)).toBeNull();
    expect(pageKeyAction("Ctrl+Shift+KeyC", b)).toBeNull();
    expect(pageKeyAction("Ctrl+Alt+KeyQ", b)).toBeNull();
  });
});
