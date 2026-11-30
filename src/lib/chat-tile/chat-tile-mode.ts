// 채팅 모양 AI 타일의 권한 모드 칩 · 계획의 순수 층 — CLI 자신의 모드(TUI 의 Shift+Tab)다. 사이드 채팅의 앱 Manual/Auto 가 아니다.
// 값 import 를 두지 않는다(`check:cycles`). 칩이 내는 값에 Claude bypass · 묻지 않기는 없다 — CLI 가 알리면 읽기 전용 표지일 뿐.
// Codex 는 두 축이다 — 작업 모드(Default/Plan · `collabMode`)와 실행 권한(`permMode`). Plan 은 권한이 아니다.
// Codex Full Access(`--yolo`)는 사람이 타일에서 고르는 값으로만 있다(사용자 승인) — AI 가 바꾸는 길은 없다.

import type { ChatTileCliMode } from "./chat-tile-api";

/** 명세 · open 에 실을 수 있는 값 — 미지원 모델의 Claude `auto` 는 CLI 가 오류 없이 `default` 로 뜨고 서버가 그 알림을 따라간다 */
export const CLAUDE_MODES: readonly string[] = ["default", "acceptEdits", "plan", "auto"];
/** Codex 실행 권한 — 메뉴 순서 그대로(Ask for approval · Approve for me · Full Access · Read Only) */
export const CODEX_MODES: readonly string[] = ["auto", "autoReview", "fullAccess", "readOnly"];
/** Codex 작업 모드 */
export const COLLAB_MODES: readonly string[] = ["default", "plan"];

/** CLI 가 아직 알리지 않았을 때의 메뉴 — Claude `auto` 는 서버가 알린 `choices` 에 있거나 명세가 이미 쥔 값일 때만 */
const CLAUDE_FALLBACK: readonly string[] = ["default", "acceptEdits", "plan"];

function modesOf(cli: string): readonly string[] {
  return cli === "claude" ? CLAUDE_MODES : cli === "codex" ? CODEX_MODES : [];
}

export function permModeOk(cli: string, v: unknown): v is string {
  return typeof v === "string" && modesOf(cli).includes(v);
}

export function collabModeOk(v: unknown): v is string {
  return typeof v === "string" && COLLAB_MODES.includes(v);
}

/** 칩 낱말 — 번역하지 않는다(CLI 자신의 이름). 모르는 낱말은 그대로 */
export const CLI_MODE_WORD: Readonly<Record<string, string>> = {
  default: "Manual",
  acceptEdits: "Accept edits",
  plan: "Plan",
  auto: "Auto",
  bypassPermissions: "Bypass",
  dontAsk: "Don't ask",
  readOnly: "Read only",
  custom: "Custom",
};

export function cliModeWord(mode: string): string {
  return Object.hasOwn(CLI_MODE_WORD, mode) ? CLI_MODE_WORD[mode] : mode;
}

export interface ChatModeView {
  /** 칩이 보일 값 — CLI 가 알린 것 ?? 사람이 고른 것 ?? null(아직 모름) */
  current: string | null;
  /** current 가 choices 밖(사용자 설정의 bypass · 묻지 않기 · Codex custom) */
  foreign: boolean;
  /** 메뉴 줄 — cliMode.choices, 없으면 CLI 별 기본(Claude 앞 셋 · Codex 넷) + 명세의 값 */
  choices: string[];
}

export function chatModeView(cli: "claude" | "codex", cliMode: ChatTileCliMode | null, permMode: string | null): ChatModeView {
  const allowed = modesOf(cli);
  // 서버가 알린 목록이어도 칩이 내는 값 밖은 메뉴에 두지 않는다
  const choices = cliMode
    ? cliMode.choices.filter((m) => allowed.includes(m))
    : [...(cli === "claude" ? CLAUDE_FALLBACK : CODEX_MODES)];
  // 띄우기 전 명세의 값(새 타일이 물려받은 Claude `auto` 등)은 경고 표지가 아니다
  if (!cliMode && permMode !== null && permModeOk(cli, permMode) && !choices.includes(permMode)) choices.push(permMode);
  const current = cliMode?.mode ?? permMode ?? null;
  return { current, foreign: current !== null && !choices.includes(current), choices };
}

/** Codex 칩 낱말 — 번역하지 않는다(Codex 자신의 이름). 모르는 낱말은 그대로 */
export const CODEX_PERM_WORD: Readonly<Record<string, string>> = {
  auto: "Ask for approval",
  autoReview: "Approve for me",
  fullAccess: "Full Access",
  readOnly: "Read Only",
  custom: "Custom",
};
export const COLLAB_WORD: Readonly<Record<string, string>> = { default: "Default", plan: "Plan" };

export function codexPermWord(mode: string): string {
  return Object.hasOwn(CODEX_PERM_WORD, mode) ? CODEX_PERM_WORD[mode] : mode;
}

export function collabWord(mode: string): string {
  return Object.hasOwn(COLLAB_WORD, mode) ? COLLAB_WORD[mode] : mode;
}

export interface CodexControlsView {
  /** 실행 권한 — `chatModeView` 와 같은 규칙(알린 것 ?? 고른 것 ?? null) */
  perm: ChatModeView;
  /** 작업 모드 — choices 는 COLLAB_MODES 안에서 CLI 가 알린 것(없으면 둘 다) · foreign 은 COLLAB_MODES 밖 낱말만 */
  collab: ChatModeView;
  /** 칩이 Plan 을 보이는가(고를 수 없는 Plan 도) — 아니면 권한 이름 */
  plan: boolean;
  /** Full Access — Plan 이어도 칩에 표지 */
  full: boolean;
}

export function codexControlsView(
  cliMode: ChatTileCliMode | null,
  permMode: string | null,
  cliCollab: ChatTileCliMode | null,
  collabMode: string | null,
): CodexControlsView {
  const perm = chatModeView("codex", cliMode, permMode);
  const choices = cliCollab ? cliCollab.choices.filter((m) => COLLAB_MODES.includes(m)) : [...COLLAB_MODES];
  const current = cliCollab?.mode ?? collabMode ?? null;
  // 아는 낱말은 고를 수 없어도 표지가 아니다 — 메뉴가 켜진 흐린 줄로 보인다(고른 Plan 을 못 싣는 CLI · 옛 서버의 계획도 칩은 Plan)
  const collab = { current, foreign: current !== null && !COLLAB_MODES.includes(current), choices };
  return { perm, collab, plan: current === "plan", full: perm.current === "fullAccess" && !perm.foreign };
}

/**
 * 판 44 미만 서버의 Codex 사건인가 — 그 서버는 계획을 권한 모드 `plan` 으로 알리고(choices · chosen), 옛 꼴로 고친 스냅숏
 * (`chat_tile_proxy.rs` 의 `legacy_codex_snapshot`)은 `cliCollab.choices` 가 비어 있다. 판 44 서버는 늘 `default` 를 싣는다.
 */
export function legacyCodexMode(choices: readonly string[], chosen: unknown, priorCollab: ChatTileCliMode | null): boolean {
  return choices.includes("plan") || chosen === "plan" || (priorCollab !== null && priorCollab.choices.length === 0);
}

/**
 * 옛 서버의 Codex `cliMode` 를 두 축으로 — 스냅숏을 고치는 `legacy_codex_snapshot` 과 같은 규칙. 알린 계획은 협업 `plan` 이고 그 샌드박스는
 * Aynx 가 건 계획(`chosenPlan`)일 때만 읽기 전용으로 안다(사용자가 건 계획은 `custom`). 옛 서버에서는 협업을 고를 수 없어 choices 는 빈다.
 */
export function legacyCodexView(seen: ChatTileCliMode, chosenPlan: boolean): { cliMode: ChatTileCliMode; cliCollab: ChatTileCliMode } {
  const plan = seen.mode === "plan";
  return {
    cliMode: { mode: plan ? (chosenPlan ? "readOnly" : "custom") : seen.mode, choices: seen.choices.filter((m) => m !== "plan") },
    cliCollab: { mode: plan ? "plan" : "default", choices: [] },
  };
}

/** Codex 계획 글 덩어리 — 항목 id 끝이 `#plan` */
export function isPlanItem(item: string | null): boolean {
  return typeof item === "string" && item.endsWith("#plan");
}

/** 계획 카드 본문 — `input.plan` ?? `detail` · 파일 경로 `input.planFilePath` */
export function planOf(input: unknown, detail: string): { plan: string; path: string | null } {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  const plan = typeof o?.plan === "string" ? o.plan : detail;
  const path = typeof o?.planFilePath === "string" && o.planFilePath.trim() !== "" ? o.planFilePath : null;
  return { plan, path };
}
