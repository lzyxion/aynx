import { invoke } from "../ipc";
import { isRemote } from "$lib/app/window.svelte.js";
import { residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { tileNames } from "$lib/app/messenger-label";
import { buildAlertLabels } from "$lib/alert-labels";
import { paneToolsOf } from "$lib/pane/pane-tools.svelte.js";
import type { PaneSpec } from "$lib/session";

/** 메인 PC 의 창마다(주 창 · 보조 창) 자기가 쥔 탭의 이름표를 올린다 — 원격 창은 GUI 가 거절한다 */

export const ALERT_LABELS_DEBOUNCE_MS = 300;

let lastSent = "";
let pending: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * `$effect` 에서 부른다. 다시 돌 때 타이머를 지우지 않는다 — 신호가 쉬지 않고 바뀌어도 300ms 마다 한 번은 나간다.
 */
export function scheduleAlertLabelsPublish(): void {
  if (isRemote) return;
  const json = JSON.stringify(buildAlertLabels(residentWindowTabs(), tileNames, conversationTitleOf));
  pending = json === lastSent ? null : json;
  if (pending !== null) timer ??= setTimeout(flush, ALERT_LABELS_DEBOUNCE_MS);
}

function flush(): void {
  timer = null;
  const json = pending;
  pending = null;
  if (json === null || json === lastSent) return;
  lastSent = json;
  void invoke("alert_labels_publish", { labels: JSON.parse(json) }).catch((e: unknown) => {
    if (lastSent === json) lastSent = "";
    console.warn("[aynx] 폰 알림 이름표를 알리지 못했습니다:", e);
  });
}

/**
 * 머리줄 이름 자리에 선 대화 제목(`setPaneTools` 의 `name` — 터미널 AI 타일 `pane/ai-tile-title` · 채팅 타일 `ChatTileFace`).
 * `null` 이면 머리줄은 타일 이름(셸은 OSC 제목일 수 있다)으로 돌아가는데 그 갈래는 읽지 않는다. 마운트된 타일만 맡긴다.
 */
function conversationTitleOf(pane: PaneSpec): string | null {
  return paneToolsOf(pane.id)?.name?.() ?? null;
}
