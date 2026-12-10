/** 폰 설정 덮개의 화면 지도 — 부모 관계(뒤로 · Esc · 휴대폰 '뒤로' 가 한 칸씩 오른다)와 메인 PC 설정 섹션 → 폰 화면 대응 */

export type MobileSettingsView =
  | "main"
  | "keys"
  | "full"
  | "theme"
  | "terminal"
  | "term-theme"
  | "ai"
  | "mcp"
  | "notify"
  | "security"
  | "remote"
  | "app-update";

const PARENT: Record<Exclude<MobileSettingsView, "main">, MobileSettingsView> = {
  keys: "main",
  full: "main",
  theme: "full",
  terminal: "full",
  "term-theme": "terminal",
  ai: "full",
  mcp: "full",
  notify: "full",
  security: "full",
  remote: "full",
  "app-update": "main",
};

export function parentView(view: MobileSettingsView): MobileSettingsView | null {
  return view === "main" ? null : PARENT[view];
}

/** 첫 화면에서 몇 칸 들어왔나 — 휴대폰 '뒤로' 의 기록 칸 수가 이것이다 */
export function viewDepth(view: MobileSettingsView): number {
  let n = 0;
  for (let v = parentView(view); v !== null; v = parentView(v)) n++;
  return n;
}

/** 메인 PC 설정 섹션 id(`settings-index.ts`) → 폰 화면. 표에 없는 섹션은 폰 화면이 없다 */
const SECTION_VIEW: Readonly<Record<string, MobileSettingsView>> = {
  theme: "theme",
  terminal: "terminal",
  ai: "ai",
  mcp: "mcp",
  notifications: "notify",
  credentials: "security",
  remote: "remote",
};

/**
 * `section === null` 은 섹션 없이 설정을 연 것(단축키 · 독 단추)이라 첫 화면이다.
 * 폰 화면이 없는 섹션(`general` · `automation` · 단축키 · 스니펫 …)은 전체 설정을 열고 `homeOnly` 로 알린다.
 */
export function viewForSection(section: string | null): { view: MobileSettingsView; homeOnly: boolean } {
  if (section === null) return { view: "main", homeOnly: false };
  const view = SECTION_VIEW[section];
  return view ? { view, homeOnly: false } : { view: "full", homeOnly: true };
}
