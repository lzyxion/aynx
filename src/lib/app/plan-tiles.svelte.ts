import { untrack } from "svelte";
import { freshPlanTiles, plansByPane } from "$lib/plan-tiles";
import type { Operation } from "$lib/operations";
import { listPanes, type PaneSpec } from "$lib/session";
import { pendingPlans, pendingPlansLoaded } from "$lib/app/pending-plans.svelte.js";
import { findPaneAnywhere, focusedPane, residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { setPlanWaitingPanes } from "$lib/app/plan-waiting.svelte.js";
import { planBannerDone, pushAgentBanner } from "$lib/app/agent-banners.svelte.js";
import { paneAi } from "$lib/app/titles.svelte.js";
import { windowFocused } from "$lib/app/os-notify";
import { scopeOf, tileLabel } from "$lib/app/messenger-label";
import { shouldNotifyAgentStop } from "$lib/agent-notify";
import { agentAlertGroup } from "$lib/dock-alert-groups";
import { aiDisplayName } from "$lib/pane-icons";
import { settings } from "$lib/settings.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";

/**
 * 타일이 낸 작업안 — 이 창의 타일(모든 워크스페이스)과 대기 목록을 짝지어 타일 안 승인 카드 · 탭 표식 · 알림 배너에 준다.
 * 배너는 권한 물음과 같은 규칙(`shouldNotifyAgentStop` · 설정 `notifyPermission`)이고 OS 알림 · 메신저는 내지 않는다 — 그것은 `app/pending-plans` 의 몫이다.
 */

let byPane = $state<ReadonlyMap<string, Operation[]>>(new Map());

const EMPTY: readonly Operation[] = [];

/** 그 타일이 낸 대기 — 오래된 것부터 */
export function tilePlans(paneId: string): readonly Operation[] {
  return byPane.get(paneId) ?? EMPTY;
}

let seen: ReadonlySet<string> = new Set();
let seeded = false;
let waitingBefore: ReadonlySet<string> = new Set();
let started = false;

function notifyPlanTile(pane: PaneSpec): void {
  const where = shouldNotifyAgentStop({
    enabled: settings.notifyPermission,
    windowFocused: windowFocused(),
    focusedTile: focusedPane()?.id === pane.id,
    turnMs: null,
    focusedAfterMs: 0,
  });
  if (where === "none") return;
  const logo = pane.kind === "chat" ? (pane.chat?.cli ?? null) : paneAi(pane);
  const label = tileLabel(pane);
  pushAgentBanner({
    paneId: pane.id,
    kind: "plan",
    agent: logo ? aiDisplayName(logo) : null,
    logo,
    label,
    text: t("app.agent.plan.toast", { name: label }),
    short: t("app.agent.plan.body"),
    group: agentAlertGroup({ paneId: pane.id, host: pane.kind === "ssh" ? pane.alias || null : null, tileLabel: label, logo, scope: scopeOf(pane) }),
  });
}

function sync(pending: readonly Operation[], panes: readonly PaneSpec[]): void {
  const map = plansByPane(pending, panes);
  byPane = map;
  const waiting = new Set(map.keys());
  setPlanWaitingPanes(waiting);
  const { fresh, seen: next } = freshPlanTiles(seen, pending, map);
  seen = next;
  // 첫 읽기는 시드만 — 부팅 때 이미 기다리던 것으로 배너를 쏟지 않는다(카드 · 탭 표식은 선다)
  if (seeded) {
    for (const paneId of new Set(fresh.map((f) => f.paneId))) {
      const pane = findPaneAnywhere(paneId);
      if (pane) notifyPlanTile(pane);
    }
  }
  seeded = true;
  for (const id of waitingBefore) if (!waiting.has(id)) planBannerDone(id);
  waitingBefore = waiting;
}

/** 창마다 한 번 — `startPendingPlans` 뒤에 건다 */
export function startPlanTiles(): void {
  if (started) return;
  started = true;
  $effect.root(() => {
    $effect(() => {
      if (!pendingPlansLoaded()) return;
      const pending = pendingPlans();
      const panes = residentWindowTabs().flatMap((tab) => listPanes(tab.root));
      // 알림 재료(포커스 · 설정 · 이름표)에는 걸지 않는다 — 대기 · 타일이 바뀔 때만
      untrack(() => sync(pending, panes));
    });
  });
}
