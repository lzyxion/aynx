import { flatConversations } from "$lib/agent-sessions";
import { lastHookSignal } from "$lib/agent-status";
import { chatTileClose } from "$lib/chat-tile/chat-tile-api";
import { chatTileErrorText } from "$lib/chat-tile/chat-tile-text";
import { paneStreamOf } from "$lib/chat-tile/spec";
import { switchReasonKey, tileSwitchState, type TileSwitchInput, type TileSwitchState } from "$lib/chat-tile/switch";
import { agentSessionLaunchSpec } from "$lib/context";
import { stripReason } from "$lib/error-reason";
import { t } from "$lib/i18n/i18n.svelte.js";
import { isRemote } from "$lib/ipc";
import { newAiPane, newChatTilePane, type PaneSpec } from "$lib/session";
import { settings } from "$lib/settings.svelte.js";
import { confirmedAgentLinkOf, conversationList, linkOpenedConversation, resumeChatTile } from "./agent-sessions.svelte.js";
import { agentKindOf, agentSignalsOf } from "./agent-status.svelte.js";
import { chatTileIdleAt, closeChatTileEntry } from "./chat-tile-live.svelte.js";
import { showNotice } from "./notice";
import { findPaneAnywhere, replaceTile, tabOfPane } from "./tabs.svelte.js";

function switchInput(pane: PaneSpec): TileSwitchInput {
  const base = { kind: pane.kind, enabled: settings.chatTile, remote: isRemote };
  if (pane.kind === "chat") {
    return { ...base, cli: pane.chat?.cli ?? null, conv: pane.chat?.conv ?? null, busy: !chatTileIdleAt(pane.id) };
  }
  const cli = agentKindOf(pane);
  const link = confirmedAgentLinkOf(pane.id);
  const signals = agentSignalsOf(pane.id);
  // 상태 점의 표시 시효가 지나도 끝 신호를 못 받은 턴은 닫지 않는다.
  const phase = signals && lastHookSignal(signals);
  const busy = signals?.exitedAt === null && (phase === "running" || phase === "permission" || signals.subagents.length > 0);
  return { ...base, cli, conv: link && link.agent === cli ? link.id : null, busy };
}

export function tileSwitchOf(pane: PaneSpec): TileSwitchState {
  return tileSwitchState(switchInput(pane));
}

const switching = new Set<string>();
const waitingForClose = $state<Record<string, boolean>>({});

export function terminalWaitingForChat(paneId: string): boolean {
  return waitingForClose[paneId] === true;
}

export async function switchTile(pane: PaneSpec): Promise<void> {
  if (switching.has(pane.id)) return;
  const input = switchInput(pane);
  const reason = switchReasonKey(tileSwitchState(input), input);
  if (reason) return showNotice(t(reason));
  const { cli, conv } = input;
  if (!conv || (cli !== "claude" && cli !== "codex")) return;
  const stream = paneStreamOf(pane);
  const tabId = tabOfPane(pane.id)?.id;
  if (!tabId) return;
  // 명세를 기다리는 사이 대화 · CLI · 턴이 바뀌었으면 지금 잎을 지킨다.
  const replace = (next: PaneSpec): boolean => {
    const current = findPaneAnywhere(pane.id);
    if (current && current.kind === input.kind && paneStreamOf(current) === stream) {
      const now = switchInput(current);
      const blocked = switchReasonKey(tileSwitchState(now), now);
      if (blocked) {
        showNotice(t(blocked));
        return false;
      }
      if (now.cli === cli && now.conv === conv && replaceTile(tabId, pane.id, next, undefined, { keepZoom: true })) return true;
    }
    showNotice(t("pane.switch.changed"));
    return false;
  };
  switching.add(pane.id);
  try {
    if (pane.kind === "chat" && pane.chat) {
      const chat = pane.chat.chatId;
      const spec = await agentSessionLaunchSpec(cli, conv, "resume");
      const next = newAiPane(spec.command, spec.cwd);
      if (!replace(next)) return;
      // close 와 셸 열기는 서버의 별도 작업이다. 닫기 응답 전에는 새 Terminal 을 마운트하지 않는다.
      waitingForClose[next.id] = true;
      try {
        await closeChatTileEntry(chat);
        if (findPaneAnywhere(next.id)) linkOpenedConversation(next.id, cli, conv);
      } catch {
        const at = tabOfPane(next.id);
        if (at) replaceTile(at.id, next.id, pane, undefined, { keepZoom: true });
        showNotice(t("pane.switch.closeFailed"));
      } finally {
        delete waitingForClose[next.id];
      }
    } else {
      const row = flatConversations(conversationList()).find((r) => r.agent === cli && r.id.toLowerCase() === conv);
      const spec = await resumeChatTile(cli, conv, row?.model ?? null, stream);
      if (!replace(newChatTilePane(spec))) await chatTileClose(spec.chatId);
    }
  } catch (e) {
    showNotice(pane.kind === "chat" ? stripReason(String(e)) : chatTileErrorText(e));
  } finally {
    switching.delete(pane.id);
  }
}
