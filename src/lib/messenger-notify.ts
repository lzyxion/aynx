/**
 * 메신저 알림을 보낼지 · 무엇을 적을지 정하는 순수 모듈 — 창 포커스 · 타일 가시성(OS 알림의 표)은 보지 않는다.
 * 전송 조건(`when` · 자리 비움)은 여기서 보지 않는다 — `messenger_send` 가 메인 PC 의 사실로 본다(Rust `presence.rs` · 폰 알림과 같은 판정).
 * 여기 글자는 평문이다 — 채널 서식과 남의 글자 걷기는 Rust `messenger.rs` 의 `Channel::render` 한 층이 맡는다.
 * 명령 줄은 `include_command` 를 켠 사람에게만 — 비밀이 든 인자가 메신저 서버로 갈 수 있다.
 * AI 타일의 턴 완료 · 실패 · 권한 대기 알림은 창이 보내지 않는다 — GUI Rust(`messenger/agent.rs`)가 폰 알림과 같은 자리에서 보낸다.
 */

import { blockOutcomeLabel, shortCommand, type Tr } from "$lib/finish-notify";

/** AI 타일의 턴 완료 · 실패 · 권한 대기는 없다 — GUI Rust `messenger/agent.rs` 가 판정하고 보낸다 */
export type MessengerKind =
  | "command-finish"
  | "osc"
  | "operation-result"
  | "operation-pending"
  | "orchestration";

/** 표시 · 낱말은 Rust `messenger.rs` 의 `Grade` 가 그린다 */
export type MessengerGrade = "action" | "done" | "failed";

/** 표는 Rust `orchestration/notice.rs` 의 `messenger_grade` 와 같아야 한다(창이 없으면 Rust 가 보낸다 — 세션 서버 · GUI 트레이) */
export function noticeGrade(kind: string): MessengerGrade | null {
  switch (kind) {
    case "verify-approval":
    case "verify-needs-human":
    case "worker-blocked":
    case "worker-needs-approval":
    case "auto-merge-stopped":
    case "repo-identity-changed":
    case "commit-rejected":
    case "limit":
    case "coordinator-exited":
      return "action";
    case "run-ended":
      return "done";
    case "verify-failed":
    case "spawn-failed":
    case "worker-exited":
    case "reviewer-exited":
      return "failed";
    default:
      return null;
  }
}

export function commandGrade(exit: number | null): MessengerGrade {
  return typeof exit === "number" && exit !== 0 ? "failed" : "done";
}

export function operationGrade(tone: "good" | "bad" | "plain"): MessengerGrade | null {
  return tone === "good" ? "done" : tone === "bad" ? "failed" : null;
}

/** 메신저 다리의 타일 이름표 — 서버 대체 이름(`messenger_bridge/logic.rs` 의 `fallback_label`)과 같은 꼴이어야 한다 */
export function bridgeLabelText(agent: string | null, scope: string | null, folder: string | null): string {
  const range = scope?.trim()
    ? scope.split(" · ").join(" / ")
    : (folder ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop()?.trim() || null;
  return [agent?.trim() || null, range].filter((x): x is string => !!x).join(" · ");
}

/** `settings.toml` 의 `[messenger] when` 값 — 글자 그대로 남는다, 바꾸지 않는다 */
export type MessengerWhen = "away" | "always";

export const MESSENGER_WHENS = {
  away: "settings.messenger.when.away",
  always: "settings.messenger.when.always",
} as const;

/** 판정은 Rust 가 한다 — `presence.rs` 의 `WHEN_ALWAYS` 밖은 이 값처럼 읽는다 */
export const DEFAULT_MESSENGER_WHEN: MessengerWhen = "away";
export const DEFAULT_MESSENGER_COMMAND_MIN_SECS = 300;
/** Rust `presence.rs` 의 `DEFAULT_AWAY_AFTER_MIN` 과 같은 값 */
export const DEFAULT_MESSENGER_AWAY_AFTER_MIN = 5;
/** Rust `settings/normalize.rs` 의 `MAX_IDLE_LOCK_MIN` 과 같은 값 */
export const MESSENGER_AWAY_MAX_MIN = 240;

export interface MessengerRules {
  when: MessengerWhen;
  agentStop: boolean;
  agentPermission: boolean;
  /** `0` = 긴 명령은 보내지 않는다 */
  commandMinSecs: number;
  osc: boolean;
  operationResults: boolean;
  operationPending: boolean;
  includeSummary: boolean;
  includeCommand: boolean;
  includeConversation: boolean;
  /** `0` = 입력 시계는 보지 않는다 (가림막만) */
  awayAfterMin: number;
  /** Aynx Android 앱 알림(`[messenger] phone_app`) — 보낼지는 Rust `remote/alerts.rs` 가 본다 */
  phoneApp: boolean;
  discord: boolean;
  slack: boolean;
  telegram: boolean;
}

/** `settings.toml` 의 `[messenger]` 칸 — Rust `MessengerPrefs` 와 1:1 */
export interface MessengerPrefsRaw {
  when?: string | null;
  agent_stop?: boolean | null;
  agent_permission?: boolean | null;
  command_min_secs?: number | null;
  osc?: boolean | null;
  operation_results?: boolean | null;
  operation_pending?: boolean | null;
  include_summary?: boolean | null;
  include_command?: boolean | null;
  include_conversation?: boolean | null;
  away_after_min?: number | null;
  phone_app?: boolean | null;
  discord?: boolean | null;
  slack?: boolean | null;
  telegram?: boolean | null;
}

export function resolveMessengerRules(raw: MessengerPrefsRaw | undefined): MessengerRules {
  const r = raw ?? {};
  return {
    when: r.when === "always" || r.when === "away" ? r.when : DEFAULT_MESSENGER_WHEN,
    agentStop: r.agent_stop ?? true,
    agentPermission: r.agent_permission ?? true,
    commandMinSecs: r.command_min_secs ?? DEFAULT_MESSENGER_COMMAND_MIN_SECS,
    osc: r.osc ?? true,
    operationResults: r.operation_results ?? true,
    operationPending: r.operation_pending ?? true,
    includeSummary: r.include_summary ?? true,
    includeCommand: r.include_command ?? false,
    // Rust `messenger_include_conversation` 과 같은 기본값
    includeConversation: r.include_conversation ?? true,
    awayAfterMin: r.away_after_min ?? DEFAULT_MESSENGER_AWAY_AFTER_MIN,
    phoneApp: r.phone_app ?? true,
    discord: r.discord ?? true,
    slack: r.slack ?? true,
    telegram: r.telegram ?? true,
  };
}

/** Rust `messenger::Channel` 의 소문자 이름 · `[messenger] <채널>` 칸 이름과 같다 */
export type MessengerChannel = "discord" | "slack" | "telegram";

export const MESSENGER_CHANNELS: readonly MessengerChannel[] = ["discord", "slack", "telegram"];

/** 등록 여부는 Rust 가 본다 — 프런트는 등록 상태를 들고 다니지 않는다 */
export function messengerChannels(rules: Pick<MessengerRules, MessengerChannel>): MessengerChannel[] {
  return MESSENGER_CHANNELS.filter((c) => rules[c]);
}

/**
 * 채널 · 종류 스위치와 걸린 시간만 — 전송 조건은 `messenger_send` 가 본다.
 * `durationMs` 를 모르면 `null` — 긴 명령은 보내지 않는다.
 */
export function shouldSendMessenger(kind: MessengerKind, rules: MessengerRules, durationMs: number | null = null): boolean {
  if (messengerChannels(rules).length === 0) return false;
  switch (kind) {
    case "orchestration":
      break;
    case "osc":
      if (!rules.osc) return false;
      break;
    case "operation-result":
      if (!rules.operationResults) return false;
      break;
    case "operation-pending":
      if (!rules.operationPending) return false;
      break;
    case "command-finish": {
      const min = rules.commandMinSecs;
      const ms = durationMs;
      if (!Number.isFinite(min) || min <= 0) return false;
      if (typeof ms !== "number" || !Number.isFinite(ms) || ms < min * 1000) return false;
      break;
    }
  }
  return true;
}

// ── 문구 ──

/** `messenger_send` 의 `message` — 전부 평문이다(서식은 Rust 의 채널이 입힌다) */
export interface MessengerMessage {
  app: string;
  label: string;
  event: string;
  second: string;
  grade?: MessengerGrade | null;
}

export interface CommandFinishEventInput {
  commandLine: string;
  durationMs: number;
  exit: number | null;
  /** 거짓이면 명령 줄은 한 글자도 싣지 않는다 */
  includeCommand: boolean;
}

export function commandFinishEvent(input: CommandFinishEventInput, tr: Tr): string {
  const { toast } = blockOutcomeLabel({ durationMs: input.durationMs, exit: input.exit }, tr);
  const command = input.includeCommand ? shortCommand(input.commandLine) : "";
  if (command === "") return tr("app.messenger.command", { outcome: toast });
  return tr("pane.block.notify", { command, outcome: toast });
}

export function oscEvent(text: string, tr: Tr): string {
  return tr("app.messenger.osc", { text });
}
