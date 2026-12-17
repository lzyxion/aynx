import type { SideChatEv } from "$lib/side-chat-api";
import type { ChatTileCli } from "$lib/session/spec";
import { agentNotifyMessage, shouldNotifyAgentStop } from "$lib/agent-notify";
import type { BannerKind } from "$lib/agent-banners";
import { chatTileResolvedBy, chatTileTurnNotifyKind } from "$lib/chat-tile/chat-tile-status";
import { t } from "$lib/i18n/i18n.svelte.js";
import { aiDisplayName } from "$lib/pane-icons";
import { settings } from "$lib/settings.svelte.js";
import { activeTabId, findPaneAnywhere, focusedPane, tabOfPane } from "$lib/app/tabs.svelte.js";
import { turnEndUnseen } from "$lib/app/window-watch.svelte.js";
import { clearAgentUnseen, markAgentUnseen } from "$lib/app/agent-unseen.svelte.js";
import { chatTileBannerSignal, pushAgentBanner } from "$lib/app/agent-banners.svelte.js";
import { APP, deviceTakesAgentAlerts, notifyOs, windowFocused } from "$lib/app/os-notify";
import { messengerBotLabel } from "$lib/app/messenger";
import { bridgeLabel, scopeOf, tileLabel } from "$lib/app/messenger-label";
import { agentAlertGroup } from "$lib/dock-alert-groups";
import { clearDeferredTileAlert, deferTileAlertForSummary } from "$lib/app/tile-summary-defer";

/**
 * 채팅 잎의 턴 끝 · 권한 물음 알림 — 터미널 AI 타일(`app/agent-notify.ts`)과 같은 표면 · 같은 설정이다. 터미널 알림 함수는 부르지 않는다 — 시험이 소스를 훑는다.
 * 메신저 알림은 여기서 보내지 않는다 — GUI Rust(`messenger/agent.rs`)가 세션 서버의 같은 사건(`chat-tile-note`)으로 보낸다. 다리 이름표만 여기서 알린다.
 * 일반 기록(`recordNotification`)에는 적지 않는다 — 배너 저장소가 지난 알림을 쥔다.
 */

const startedAt = new Map<string, number>();
/** 백그라운드 에이전트가 남아 알림을 미룬 턴의 시작 — 그 작업 끝의 알림(Claude 가 스스로 연 짧은 턴 · Codex `bgDone`)이 걸린 시간을 여기서 잰다 */
const deferredAt = new Map<string, number>();

function notifyChatTile(paneId: string, cli: ChatTileCli, kind: Exclude<BannerKind, "plan">, turnMs: number | null): void {
  const pane = findPaneAnywhere(paneId);
  if (!pane) return;
  const agent = aiDisplayName(cli);
  const label = tileLabel(pane);
  // 채팅 잎의 스트림 열쇠는 `chatId`
  const stream = pane.chat?.chatId;
  if (stream) messengerBotLabel(stream, bridgeLabel(pane, agent));

  const where = shouldNotifyAgentStop({
    enabled: kind === "permission" ? settings.notifyPermission : settings.notifyTurnEnd,
    windowFocused: windowFocused(),
    focusedTile: focusedPane()?.id === paneId,
    turnMs,
    focusedAfterMs: settings.notifyFocusedAfterSecs * 1000,
  });
  if (where === "none") return;
  const msg =
    kind === "failed"
      ? { toast: t("app.agent.failed.toast", { name: label, agent: agent ?? cli }), body: t("app.agent.failed.body", { agent: agent ?? cli }) }
      : agentNotifyMessage(kind, label, t, agent);
  const emit = () => {
    pushAgentBanner({
      paneId,
      kind,
      agent,
      logo: cli,
      label,
      text: msg.toast,
      short: msg.body,
      bornFocused: where === "focused",
      group: agentAlertGroup({ paneId, host: null, tileLabel: label, logo: cli, scope: scopeOf(pane) }),
    });
    if (where === "os" && !deviceTakesAgentAlerts()) void notifyOs(`${APP} · ${label}`, msg.body).catch(() => {});
  };
  if (
    kind !== "permission" &&
    stream &&
    deferTileAlertForSummary({ enabled: settings.notifySideChat, paneId, tileId: stream, tileKind: "chat", isLocal: !pane.chat?.host, fallback: emit })
  ) {
    return;
  }
  emit();
}

/** 사건 적용에서만 부른다 — 스냅숏으로 다시 맞춘 지난 일은 알리지 않는다 */
export function noteChatTileEvent(
  paneId: string,
  cli: ChatTileCli,
  ev: SideChatEv,
  p: { pendingBefore: number; pendingAfter: number; bgAgents?: number; bgDone?: "stop" | "failed" | null },
): void {
  // 알림보다 먼저 — 턴 끝의 새 알림이 곧바로 풀리지 않게
  chatTileBannerSignal(paneId, chatTileResolvedBy({ turnStarted: ev.t === "turnStarted", permissionsCleared: p.pendingBefore > 0 && p.pendingAfter === 0 }));
  if (ev.t === "turnStarted") {
    clearDeferredTileAlert(paneId);
    clearAgentUnseen([paneId]);
    startedAt.set(paneId, Date.now());
  }
  // 사람 글이 연 턴은 미룬 작업의 끝이 아니다
  if (ev.t === "userAccepted") deferredAt.delete(paneId);
  if (p.pendingAfter > p.pendingBefore) notifyChatTile(paneId, cli, "permission", null);
  // 턴 끝 · Codex 의 마지막 백그라운드 에이전트 끝(`chatTileBgDoneNotifyKind` — 턴이 서지 않는다)
  const kind = ev.t === "turnEnded" ? chatTileTurnNotifyKind(ev.outcome, p.bgAgents ?? 0) : (p.bgDone ?? null);
  if (ev.t === "turnEnded" && kind === null && ev.outcome === "ok" && (p.bgAgents ?? 0) > 0 && !deferredAt.has(paneId)) {
    // 처음 미룬 턴의 시작을 쥔다 — 작업 끝의 알림 턴이 또 미뤄져도
    const at = startedAt.get(paneId);
    if (at !== undefined) deferredAt.set(paneId, at);
  }
  if (kind) {
    // 터미널 AI 타일과 같은 판정 — 떠 있는 탭이어도 창을 보고 있지 않거나 자리 비움이면 "안 봄"
    const tab = tabOfPane(paneId);
    if (!tab || turnEndUnseen(tab.id === activeTabId())) markAgentUnseen(paneId);
    else clearAgentUnseen([paneId]);
    const at = deferredAt.get(paneId) ?? startedAt.get(paneId);
    deferredAt.delete(paneId);
    notifyChatTile(paneId, cli, kind, at === undefined ? null : Date.now() - at);
  }
  if (ev.t === "exited") {
    clearDeferredTileAlert(paneId);
    startedAt.delete(paneId);
    deferredAt.delete(paneId);
  }
}
