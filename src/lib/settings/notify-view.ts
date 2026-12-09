/**
 * 설정 › 알림 첫 화면의 요약 글자 — 순수 판정.
 */

import type { Key } from "$lib/i18n/keys";
import type { MessengerWhen } from "$lib/messenger-notify";

/** 스위치는 켬, 숫자 칸은 0 보다 크면 켜진 것으로 센다 */
export function countOn(values: readonly (boolean | number)[]): number {
  return values.filter((v) => (typeof v === "number" ? Number.isFinite(v) && v > 0 : v)).length;
}

/** 설정 색인이 하위 화면 안 줄로 갈 때 먼저 열 하위 화면 — 표에 없으면 첫 화면이다 */
export type NotifyView = "summary" | "app" | "rules";

const APP_ANCHORS: ReadonlySet<string> = new Set([
  "ai-notify-turn-end",
  "ai-notify-permission",
  "ai-notify-focused-after",
  "ai-notify-side-chat",
  "notify-after",
  "osc-notify",
  "notify-review",
  "notify-run-results",
]);

const RULE_ANCHORS: ReadonlySet<string> = new Set([
  "messenger-when",
  "messenger-away-after",
  "messenger-agent-stop",
  "messenger-agent-permission",
  "messenger-command-min",
  "messenger-include-command",
  "messenger-include-conversation",
  "messenger-osc",
  "messenger-operation-results",
  "messenger-operation-pending",
  "messenger-include-summary",
]);

export function notifyViewFor(anchor: string): NotifyView {
  if (APP_ANCHORS.has(anchor)) return "app";
  if (RULE_ANCHORS.has(anchor)) return "rules";
  return "summary";
}

export type RulePart = { key: Key; n?: number };

/** 규칙 칩의 글 조각 — `항상` · `자리 비움 시 · 5분` · `자리 비움 시 · 가림막`(`away_after_min = 0`) */
export function ruleChipParts(when: MessengerWhen, awayAfterMin: number): RulePart[] {
  if (when === "always") return [{ key: "settings.messenger.when.always" }];
  const tail: RulePart =
    Number.isFinite(awayAfterMin) && awayAfterMin > 0
      ? { key: "settings.messenger.rules.minutes", n: awayAfterMin }
      : { key: "settings.messenger.rules.veil" };
  return [{ key: "settings.messenger.when.away" }, tail];
}
