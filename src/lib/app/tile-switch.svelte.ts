import { SvelteSet } from "svelte/reactivity";
import { flatConversations } from "$lib/agent-sessions";
import { chatTileClose } from "$lib/chat-tile/chat-tile-api";
import { chatTileErrorText } from "$lib/chat-tile/chat-tile-text";
import { chatTileCliOk, paneStreamOf } from "$lib/chat-tile/spec";
import { SWITCH_REFUSAL_KEYS, switchRefusal, tileSwitchState, type SwitchRefusal, type TileSwitchInput, type TileSwitchState } from "$lib/chat-tile/switch";
import { agentSessionLaunchSpec } from "$lib/context";
import { stripReason } from "$lib/error-reason";
import { t } from "$lib/i18n/i18n.svelte.js";
import { isRemote } from "$lib/ipc";
import type { LayoutRequest } from "$lib/mirror/request";
import { newAiPane, newChatTilePane, type PaneSpec } from "$lib/session";
import { settings } from "$lib/settings.svelte.js";
import { confirmedAgentLinkOf, conversationList, linkOpenedConversation, resumeChatTile } from "./agent-sessions.svelte.js";
import { agentKindOf, agentTurnBusy } from "./agent-status.svelte.js";
import { chatTileIdleAt, closeChatTileEntry } from "./chat-tile-live.svelte.js";
import { mirrorViewOf } from "./mirror.svelte.js";
import { showNotice } from "./notice";
import { findPaneAnywhere, replaceTile, requestRemoteLayout, tabOfPane } from "./tabs.svelte.js";

function switchInput(pane: PaneSpec): TileSwitchInput {
  const base = { kind: pane.kind, enabled: settings.chatTile };
  const view = isRemote ? mirrorViewOf(pane.id) : null;
  const mirroredBusy = view?.switchBusy === true || view?.agent === "running" || view?.agent === "permission";
  if (pane.kind === "chat") {
    return { ...base, cli: pane.chat?.cli ?? null, conv: pane.chat?.conv?.toLowerCase() ?? null, busy: mirroredBusy || !chatTileIdleAt(pane.id) };
  }
  const cli = agentKindOf(pane);
  const link = confirmedAgentLinkOf(pane.id);
  return { ...base, cli, conv: link && link.agent === cli ? link.id : null, busy: mirroredBusy || agentTurnBusy(pane.id) };
}

export function tileSwitchOf(pane: PaneSpec): TileSwitchState {
  return tileSwitchState(switchInput(pane));
}

const switching = new Set<string>();
const waitingForClose = new SvelteSet<string>();

export function terminalWaitingForChat(paneId: string): boolean {
  return waitingForClose.has(paneId);
}

export function mirrorWaitingForChat(): boolean {
  return waitingForClose.size > 0;
}

type SwitchTileRequest = Extract<LayoutRequest, { op: "switchTile" }>;
type SwitchFailure = { reason: SwitchRefusal; detail?: string };

/** 거울에 실리는 열쇠만 쓴다 — 옛 터미널의 pane id 는 창마다 다르다. */
function mirroredStreamOf(pane: PaneSpec): string {
  return (pane.kind === "chat" ? pane.chat?.chatId : pane.historyStreamId) ?? "";
}

/** 메인 PC 의 작업 결과를 돌려준다. 안내는 요청한 창이 맡는다. */
export async function applyTileSwitch(pane: PaneSpec, expected?: SwitchTileRequest): Promise<SwitchFailure | null> {
  if (switching.has(pane.id)) return { reason: "switch-busy" };
  switching.add(pane.id);
  try {
    return await runSwitch(pane, expected);
  } catch (e) {
    const detail = pane.kind === "chat" ? stripReason(String(e)) : chatTileErrorText(e);
    return { reason: "switch-failed", detail };
  } finally {
    switching.delete(pane.id);
  }
}

async function runSwitch(pane: PaneSpec, expected?: SwitchTileRequest): Promise<SwitchFailure | null> {
  const input = switchInput(pane);
  const { cli, conv } = input;
  const expectedStream = mirroredStreamOf(pane);
  if (expected && (expected.expectedCli !== cli || expected.expectedConv !== conv || expected.expectedStream !== expectedStream)) {
    return { reason: "switch-changed" };
  }
  const reason = switchRefusal(tileSwitchState(input), input);
  if (reason) return { reason };
  if (!conv || !chatTileCliOk(cli)) return { reason: "switch-unavailable" };
  if (isRemote) {
    await requestRemoteLayout({ op: "switchTile", tile: pane.id, expectedCli: cli, expectedConv: conv, expectedStream });
    return null;
  }
  const stream = paneStreamOf(pane);
  const tabId = tabOfPane(pane.id)?.id;
  if (!tabId) return { reason: "switch-changed" };
  // 명세를 기다리는 사이 대화 · CLI · 턴이 바뀌었으면 지금 잎을 지킨다.
  const replace = (next: PaneSpec): SwitchFailure | null => {
    const current = findPaneAnywhere(pane.id);
    if (current && current.kind === input.kind && paneStreamOf(current) === stream) {
      const now = switchInput(current);
      const blocked = switchRefusal(tileSwitchState(now), now);
      if (blocked) return { reason: blocked };
      if (now.cli === cli && now.conv === conv) {
        // 같은 타일 자리라 원격 창이 고른 포커스 · 최대화도 새 잎으로 이어진다.
        if (current.tileKey) next.tileKey = current.tileKey;
        if (replaceTile(tabId, pane.id, next, undefined, { keepZoom: true })) return null;
      }
    }
    return { reason: "switch-changed" };
  };
  if (pane.kind === "chat" && pane.chat) {
    const chat = pane.chat.chatId;
    const spec = await agentSessionLaunchSpec(cli, conv, "resume");
    const next = newAiPane(spec.command, spec.cwd);
    // close 와 셸 열기는 서버의 별도 작업이다. 닫기 결과까지 Terminal 마운트와 거울 발행을 보류한다.
    waitingForClose.add(next.id);
    try {
      const blocked = replace(next);
      if (blocked) return blocked;
      try {
        await closeChatTileEntry(chat);
      } catch {
        const at = tabOfPane(next.id);
        if (at) replaceTile(at.id, next.id, pane, undefined, { keepZoom: true });
        return { reason: "switch-close-failed" };
      }
      if (!findPaneAnywhere(next.id)) return { reason: "switch-changed" };
      linkOpenedConversation(next.id, cli, conv);
      return null;
    } finally {
      waitingForClose.delete(next.id);
    }
  }
  const row = flatConversations(conversationList()).find((r) => r.agent === cli && r.id.toLowerCase() === conv);
  const spec = await resumeChatTile(cli, conv, row?.model ?? null, stream);
  const blocked = replace(newChatTilePane(spec));
  if (blocked) await chatTileClose(spec.chatId).catch(() => false);
  return blocked;
}

export async function switchTile(pane: PaneSpec): Promise<void> {
  if (switching.has(pane.id)) return;
  const failure = await applyTileSwitch(pane);
  if (failure) showNotice(failure.detail || t(SWITCH_REFUSAL_KEYS[failure.reason]));
}
