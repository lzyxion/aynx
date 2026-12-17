import { agentNotifyMessage, shouldNotifyAgentStop, type AgentNotifyKind } from "$lib/agent-notify";
import { t } from "$lib/i18n/i18n.svelte.js";
import { aiDisplayName } from "$lib/pane-icons";
import { sessionStreamOf, type PaneSpec } from "$lib/session";
import { settings } from "$lib/settings.svelte.js";
import { focusedPane } from "$lib/app/tabs.svelte.js";
import { APP, deviceTakesAgentAlerts, notifyOs, windowFocused } from "$lib/app/os-notify";
import { pushAgentBanner } from "$lib/app/agent-banners.svelte.js";
import { messengerBotLabel } from "$lib/app/messenger";
import { bridgeLabel, scopeOf, tileLabel } from "$lib/app/messenger-label";
import { agentAlertGroup } from "$lib/dock-alert-groups";
import { deferTileAlertForSummary } from "$lib/app/tile-summary-defer";

/**
 * 에이전트 턴 끝 · 권한 물음을 띄운다 — 이벤트는 모든 창에 방송되지만 그 타일을 쥔 창만 여기까지 온다.
 * 메신저 알림은 여기서 보내지 않는다 — GUI Rust(`messenger/agent.rs`)가 같은 신호로 창 수와 상관없이 한 통 보낸다.
 * 창이 앞에 없어 OS 알림을 쏠 때도 배너 항목을 만든다 — 돌아왔을 때 남아 있게. 일반 기록(`recordNotification`)에는 적지 않는다.
 */

export function notifyAgent(pane: PaneSpec, kind: AgentNotifyKind, logo: string | null, turnMs: number | null = null): void {
  const agent = logo ? aiDisplayName(logo) : null;
  const name = tileLabel(pane);
  if (pane.kind === "local") messengerBotLabel(sessionStreamOf(pane), bridgeLabel(pane, agent));

  const where = shouldNotifyAgentStop({
    enabled: kind === "permission" ? settings.notifyPermission : settings.notifyTurnEnd,
    windowFocused: windowFocused(),
    focusedTile: focusedPane()?.id === pane.id,
    turnMs,
    focusedAfterMs: settings.notifyFocusedAfterSecs * 1000,
  });
  if (where === "none") return;

  const msg = agentNotifyMessage(kind, name, t, agent);
  const emit = () => {
    pushAgentBanner({
      paneId: pane.id,
      kind,
      agent,
      logo,
      label: name,
      text: msg.toast,
      short: msg.body,
      bornFocused: where === "focused",
      // 묶음은 알린 순간 정한다
      group: agentAlertGroup({
        paneId: pane.id,
        host: pane.kind === "ssh" ? pane.alias || null : null,
        tileLabel: name,
        logo,
        scope: scopeOf(pane),
      }),
    });
    if (where === "os" && !deviceTakesAgentAlerts()) void notifyOs(`${APP} · ${name}`, msg.body).catch(() => {});
  };
  if (
    kind !== "permission" &&
    (pane.kind === "local" || pane.kind === "ssh") &&
    deferTileAlertForSummary({
      enabled: settings.notifySideChat,
      paneId: pane.id,
      tileId: sessionStreamOf(pane),
      tileKind: "terminal",
      isLocal: pane.kind === "local",
      fallback: emit,
    })
  ) {
    return;
  }
  emit();
}
