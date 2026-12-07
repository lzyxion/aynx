// 브라우저 타일 페이지의 `prefers-color-scheme` 판정(순수) — 설정 `[web] page_theme` 과 앱 테마로 Rust `web_tile_theme` 에 보낼 값을 정한다.

/** 키는 `[web] page_theme` 에 저장되므로 바꾸지 않는다 */
export const PAGE_THEMES = ["app", "system", "light", "dark"] as const;

export type PageTheme = (typeof PAGE_THEMES)[number];

export const DEFAULT_PAGE_THEME: PageTheme = "app";

/** Rust `web_tile::Theme` 의 값 — `system` 은 OS 설정을 따른다 */
export type WebScheme = "dark" | "light" | "system";

export function isPageTheme(v: unknown): v is PageTheme {
  return typeof v === "string" && (PAGE_THEMES as readonly string[]).includes(v);
}

/** 모르는 설정 값은 기본(앱 테마)으로 */
export function pageScheme(setting: unknown, appTheme: "dark" | "light"): WebScheme {
  const pick = isPageTheme(setting) ? setting : DEFAULT_PAGE_THEME;
  return pick === "app" ? appTheme : pick;
}
