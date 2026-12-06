// 페이지(브라우저 타일)가 키보드를 쥔 동안 앱이 받을 조합(순수) — Rust(`web_tile/keys.rs`)가 이 집합에 든 키만 페이지에서 빼앗아 넘긴다.
//
// - 전역 층 + `web` 층만. 터미널 · 파일 타일 층은 그 타일의 키라 넣지 않는다.
// - 페이지 편집 · 찾기 · 인쇄 · 확대 · 새로 고침 · 포커스 이동 키는 앱이 묶어 두었어도 페이지에 남긴다(`PAGE_OWNED`).
// - Ctrl · Alt 가 없는 키는 F 키만 넘긴다 — 글자 · 화살표 · Home … 은 페이지의 입력 · 스크롤이다.
// - 그 밖에 브라우저 기본 키와 겹치면 앱이 이긴다(개발자 도구 · 강력 새로 고침 · 뒤로/앞으로 · 다시 실행 …).

import type { ResolvedBindings } from "$lib/keybindings";

const PAGE_OWNED: ReadonlySet<string> = new Set([
  // 편집
  "Ctrl+KeyA",
  "Ctrl+KeyC",
  "Ctrl+KeyV",
  "Ctrl+KeyX",
  "Ctrl+KeyZ",
  "Ctrl+KeyY",
  "Ctrl+Shift+KeyV",
  "Ctrl+Insert",
  "Shift+Insert",
  "Shift+Delete",
  "Ctrl+Backspace",
  "Ctrl+Delete",
  // 찾기 · 인쇄
  "Ctrl+KeyF",
  "Ctrl+KeyG",
  "F3",
  "Shift+F3",
  "Ctrl+KeyP",
  // 확대
  "Ctrl+Equal",
  "Ctrl+Shift+Equal",
  "Ctrl+Minus",
  "Ctrl+Digit0",
  "Ctrl+NumpadAdd",
  "Ctrl+NumpadSubtract",
  "Ctrl+Numpad0",
  // 새로 고침
  "F5",
  "Ctrl+KeyR",
  "Ctrl+F5",
  "Shift+F5",
]);

const F_KEY = /^F([1-9]|1\d|2[0-4])$/;

/** 페이지에서 빼앗아도 되는 조합인가 — 앱이 묶었는지는 보지 않는다 */
export function pageMayLose(combo: string): boolean {
  if (PAGE_OWNED.has(combo)) return false;
  const parts = combo.split("+");
  const code = parts[parts.length - 1] ?? "";
  if (code === "") return false;
  const mods = parts.slice(0, -1);
  return mods.includes("Ctrl") || mods.includes("Alt") || F_KEY.test(code);
}

/** Rust 에 보낼 집합 — 정렬해 두어 같은 집합을 두 번 보내지 않는다 */
export function webInterceptCombos(b: Pick<ResolvedBindings, "global" | "web">): string[] {
  const out = new Set<string>();
  for (const combo of [...b.global.keys(), ...b.web.keys()]) if (pageMayLose(combo)) out.add(combo);
  return [...out].sort();
}

/** 넘어온 조합 → 실행할 액션. 타일 층(`web`)이 전역보다 먼저다 — 앱 쪽 도구줄에서 누를 때와 같다 */
export function pageKeyAction(
  combo: string,
  b: Pick<ResolvedBindings, "global" | "web">,
): { scope: "web" | "global"; id: string } | null {
  if (!pageMayLose(combo)) return null;
  const web = b.web.get(combo);
  if (web !== undefined) return { scope: "web", id: web };
  const global = b.global.get(combo);
  return global === undefined ? null : { scope: "global", id: global };
}
