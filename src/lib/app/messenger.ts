import { invoke } from "../ipc";
import {
  commandFinishEvent,
  commandGrade,
  messengerChannels,
  noticeGrade,
  operationGrade,
  oscEvent,
  shouldSendMessenger,
  type MessengerGrade,
  type MessengerKind,
  type MessengerMessage,
} from "$lib/messenger-notify";
import { t } from "$lib/i18n/i18n.svelte.js";
import { settings } from "$lib/settings.svelte.js";
import { APP_TITLE } from "$lib/app/instance";
import type { RunOutcome } from "$lib/operation-notify";
import { noticeText, type OrchNotice } from "$lib/orchestration/model";

/**
 * 보내기는 기다리지 않고 실패는 콘솔 한 줄이다 — 자리를 비운 사이 쌓인 실패 토스트는 돌아온 사람에게 잡음이다.
 * 전송 조건(`when` · 자리 비움)은 `messenger_send` 가 메인 PC 의 사실로 본다 — 원격 창이 보내도 메인 PC 기준이다.
 * 메인 PC 창이 하나라도 있으면 원격 창이 부른 것은 Rust 가 건너뛴다. 같은 타일을 쥔 메인 PC 창이 같은 사건을 이미 보낸다.
 * AI 타일의 턴 완료 · 실패 · 권한 대기는 여기서 보내지 않는다 — GUI Rust(`messenger/agent.rs`)가 창 없이 보낸다.
 */

/** `stream` 은 서버의 세션 op 와 같은 열쇠다 — 봇 몫(답장)이 그 타일로 간다. 웹훅은 보지 않는다 */
function post(label: string, event: string, second = "", grade: MessengerGrade | null = null, stream: string | null = null): void {
  const channels = messengerChannels(settings.messenger);
  if (channels.length === 0) return;
  const message: MessengerMessage = { app: APP_TITLE, label, event, second, grade };
  invoke("messenger_send", { message, channels, stream }).catch((e: unknown) => {
    console.warn("[messenger] 보내지 못했습니다:", e);
  });
}

function send(
  kind: MessengerKind,
  tileName: string,
  event: () => string,
  durationMs: number | null = null,
  grade: MessengerGrade | null = null,
  second: () => string = () => "",
  stream: string | null = null,
): void {
  if (!shouldSendMessenger(kind, settings.messenger, durationMs)) return;
  post(tileName, event(), second(), grade, stream);
}

/** 알림 판정과 무관하게 신호마다 부른다 — 마지막 값을 기억해 건너뛰면 서버가 다시 떠 표가 비었을 때 다시 알릴 길이 없다 */
export function messengerBotLabel(stream: string, label: string): void {
  if (!stream || !label.trim()) return;
  invoke("messenger_bot_label", { stream, label }).catch(() => {});
}

export function messengerCommandFinish(
  label: string,
  block: { commandLine: string; durationMs: number; exit: number | null },
  stream: string | null = null,
): void {
  send(
    "command-finish",
    label,
    () => commandFinishEvent({ ...block, includeCommand: settings.messenger.includeCommand }, t),
    block.durationMs,
    commandGrade(block.exit),
    undefined,
    stream,
  );
}

export function messengerProgramNotice(label: string, text: string, fromAgent: boolean, stream: string | null = null): void {
  // AI 타일의 프로그램 알림은 턴 끝 · 권한 물음과 같은 순간 두 통이 되므로 보내지 않는다.
  if (fromAgent) return;
  send("osc", label, () => oscEvent(text, t), null, null, undefined, stream);
}

/**
 * 글은 짓지 않고 id 만 넘긴다 — Rust 가 아직 사람을 기다리는지 다시 보고 짓는다(`operations/notify.rs` `pending_message`). 승인 단추 · 링크는 어느 채널에도 없다.
 */
export function messengerOperationPending(operationId: string): void {
  if (!shouldSendMessenger("operation-pending", settings.messenger)) return;
  const channels = messengerChannels(settings.messenger);
  if (channels.length === 0) return;
  setTimeout(() => {
    const message: MessengerMessage = { app: APP_TITLE, label: "", event: "", second: "" };
    invoke("messenger_send", { message, channels, operation: operationId }).catch((e: unknown) => {
      console.warn("[messenger] 승인 대기를 보내지 못했습니다:", e);
    });
  }, PENDING_GRACE_MS);
}

/** 서버의 자동 승인 훑기(2초 — `operations/auto.rs`)가 지나갈 만큼 — Rust `notify::PENDING_GRACE` 와 같은 값 */
export const PENDING_GRACE_MS = 5_000;

/** 앱 창이 없을 때는 같은 칸(`[messenger] operation_results`)을 보고 Rust 가 보낸다 */
export function messengerOperationResult(
  outcome: Pick<RunOutcome, "headline" | "auto" | "approveAll" | "result" | "details" | "duration" | "tone">,
): void {
  const name = outcome.headline.trim();
  const label = name ? t("app.messenger.plan", { name }) : t("app.messenger.plan.none");
  send(
    "operation-result",
    label,
    () => {
      const head = outcome.approveAll ? `${t("app.opnotify.all")} · ` : outcome.auto ? `${t("app.opnotify.auto")} · ` : "";
      return `${head}${outcome.result}`;
    },
    null,
    operationGrade(outcome.tone),
    () => [...outcome.details, ...(outcome.duration ? [outcome.duration] : [])].join(" · "),
  );
}

/** 창이 없을 때 일어난 사건은 세션 서버가 이미 보냈다(`server/ai.rs`) — 꺼내 보이기(`drain`)에서는 부르지 않는다 */
export function messengerOrchNotice(n: OrchNotice): void {
  const grade = noticeGrade(n.kind);
  if (grade === null) return;
  const name = n.runName?.trim() ?? "";
  const label = name ? t("app.messenger.album", { name }) : t("app.messenger.album.none");
  send(
    "orchestration",
    label,
    () => {
      const text = noticeText(n, t);
      const pre = `${t("orch.notice.prefix", { run: n.runName })} — `;
      return text.startsWith(pre) ? text.slice(pre.length) : text;
    },
    null,
    grade,
  );
}
