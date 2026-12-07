import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_THEME, isPageTheme, pageScheme } from "./page-theme";

describe("pageScheme", () => {
  it("기본(앱 테마)은 앱 테마를 그대로 보낸다", () => {
    expect(DEFAULT_PAGE_THEME).toBe("app");
    expect(pageScheme("app", "dark")).toBe("dark");
    expect(pageScheme("app", "light")).toBe("light");
    expect(pageScheme(undefined, "light")).toBe("light");
  });

  it("시스템 · 고정 값은 앱 테마와 상관없다", () => {
    for (const app of ["dark", "light"] as const) {
      expect(pageScheme("system", app)).toBe("system");
      expect(pageScheme("light", app)).toBe("light");
      expect(pageScheme("dark", app)).toBe("dark");
    }
  });

  it("모르는 값은 앱 테마를 따른다", () => {
    expect(pageScheme("sepia", "dark")).toBe("dark");
    expect(pageScheme("toString", "light")).toBe("light");
    expect(pageScheme(3, "dark")).toBe("dark");
    expect(isPageTheme("Dark")).toBe(false);
    expect(isPageTheme("system")).toBe(true);
  });
});
