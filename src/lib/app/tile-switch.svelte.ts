import { SvelteSet } from "svelte/reactivity";
import { flatConversations } from "$lib/agent-sessions";
import { chatTileClose } from "$lib/chat-tile/chat-tile-api";
import { chatTileErrorText } from "$lib/chat-tile/chat-tile-text";
import { chatTileCliOk, chatTileRemoteCli, paneStreamOf } from "$lib/chat-tile/spec";
import {
  SWITCH_REFUSAL_KEYS,
  switchRefusal,
  tileSwitchState,
  tmuxSwitchPlan,
  tmuxSwitchPrompt,
  type SwitchRefusal,
  type TileSwitchInput,
  type TileSwitchState,
} from "$lib/chat-tile/switch";
import { agentSessionLaunchSpec, agentSessionRemoteResumeSpec } from "$lib/context";
import { hasReason, stripReason } from "$lib/error-reason";
import { t } from "$lib/i18n/i18n.svelte.js";
import { isRemote } from "$lib/ipc";
import type { LayoutRequest } from "$lib/mirror/request";
import { remoteConversationPane, remoteProjectFor } from "$lib/remote-conversations";
import { newAdhocSshPane, newAiPane, newChatTilePane, type PaneSpec } from "$lib/session";
import type { ChatTileHost, ChatTileSpec } from "$lib/session/spec";
import { settings } from "$lib/settings.svelte.js";
import { killTmuxSession, tmuxSwitchFacts } from "$lib/tmux";
import { confirmedAgentLinkOf, conversationKeep, conversationList, linkOpenedConversation, resumeChatTile } from "./agent-sessions.svelte.js";
import { agentKindOf, agentTurnBusy } from "./agent-status.svelte.js";
import { chatTileIdleAt, closeChatTileEntry } from "./chat-tile-live.svelte.js";
import { askConfirm } from "./confirm-dialog.svelte.js";
import { lookupHost } from "./hosts/list.svelte.js";
import { mirrorViewOf } from "./mirror.svelte.js";
import { showNotice } from "./notice";
import { projects } from "./project-list.svelte.js";
import { confirmRemoteAgentStart } from "./remote-agent-ask";
import { remoteConversations } from "./remote-conversations.svelte.js";
import { remoteHomeOf } from "./remote-home.svelte.js";
import { sessionOf } from "./sessions.svelte.js";
import { findPaneAnywhere, replaceTile, requestRemoteLayout, tabOfPane } from "./tabs.svelte.js";
import { forgetEndedTmux } from "./tmux-runs.svelte.js";

function switchInput(pane: PaneSpec): TileSwitchInput {
  const base = { kind: pane.kind, enabled: settings.chatTile };
  const view = isRemote ? mirrorViewOf(pane.id) : null;
  const mirroredBusy = view?.switchBusy === true || view?.agent === "running" || view?.agent === "permission";
  if (pane.kind === "chat") {
    return { ...base, cli: pane.chat?.cli ?? null, conv: pane.chat?.conv?.toLowerCase() ?? null, busy: mirroredBusy || !chatTileIdleAt(pane.id), remote: !!pane.chat?.host };
  }
  const cli = agentKindOf(pane);
  const link = confirmedAgentLinkOf(pane.id);
  return { ...base, cli, conv: link && link.agent === cli ? link.id : null, busy: mirroredBusy || agentTurnBusy(pane.id), remote: pane.kind === "ssh" };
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

/** 원격 채팅 타일 → SSH AI 타일 — 원격 대화 터미널 열기와 같은 모양(호스트 · 프로젝트의 tmux 설정을 따른다) */
function remoteTerminalPane(host: ChatTileHost, spec: { cwd: string; command: string }): PaneSpec {
  if (host.adhoc) {
    const pane = newAdhocSshPane(host.adhoc);
    pane.cwd = spec.cwd;
    pane.autorun = spec.command;
    return pane;
  }
  const project = remoteProjectFor(projects(), host.alias, spec.cwd, remoteHomeOf(host.alias));
  return remoteConversationPane(host.alias, spec, project, lookupHost(host.alias)?.meta?.scrollback);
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
  // 기다리는 사이 대화 · CLI · 턴이 바뀌었으면 지금 잎을 지킨다.
  const still = (): SwitchFailure | null => {
    const current = findPaneAnywhere(pane.id);
    if (current && current.kind === input.kind && paneStreamOf(current) === stream) {
      const now = switchInput(current);
      const blocked = switchRefusal(tileSwitchState(now), now);
      if (blocked) return { reason: blocked };
      if (now.cli === cli && now.conv === conv) return null;
    }
    return { reason: "switch-changed" };
  };
  // `recheck = false` 는 앱이 TUI 를 이미 끝낸 뒤다 — 그 끝남 신호가 연결을 풀어 다시 보면 늘 막힌다.
  const replace = (next: PaneSpec, recheck = true): SwitchFailure | null => {
    const blocked = recheck ? still() : null;
    if (blocked) return blocked;
    const current = findPaneAnywhere(pane.id);
    if (!current || current.kind !== input.kind || paneStreamOf(current) !== stream) return { reason: "switch-changed" };
    // 같은 타일 자리라 원격 창이 고른 포커스 · 최대화도 새 잎으로 이어진다.
    if (current.tileKey) next.tileKey = current.tileKey;
    return replaceTile(tabId, pane.id, next, undefined, { keepZoom: true }) ? null : { reason: "switch-changed" };
  };
  if (pane.kind === "chat" && pane.chat) {
    const chat = pane.chat.chatId;
    const host = pane.chat.host;
    let next: PaneSpec;
    if (host) {
      if (!chatTileRemoteCli(cli)) return { reason: "switch-unavailable" };
      // 원격 창의 요청은 메인 PC 에 묻는 창을 띄우지 않는다 — 묻지 않으면 그 호스트 설정을 바꾸지 않을 뿐이다.
      if (!expected && !(await confirmRemoteAgentStart(host.alias))) return null;
      next = remoteTerminalPane(host, await agentSessionRemoteResumeSpec(cli, conv, pane.chat.cwd));
    } else {
      const spec = await agentSessionLaunchSpec(cli, conv, "resume");
      next = newAiPane(spec.command, spec.cwd);
    }
    // close 와 셸 열기는 서버의 별도 작업이다. 닫기 결과(원격이면 중계 kill · 장부 정리)까지 Terminal 마운트와 거울 발행을 보류한다.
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
  if (pane.kind === "ssh") return await sshToChat(pane, cli, conv, still, replace, expected !== undefined);
  const row = flatConversations(conversationList()).find((r) => r.agent === cli && r.id.toLowerCase() === conv);
  const spec = await resumeChatTile(cli, conv, conversationKeep({ model: row?.model ?? null, effort: row?.effort }), stream);
  const blocked = replace(newChatTilePane(spec));
  if (blocked) await chatTileClose(spec.chatId).catch(() => false);
  return blocked;
}

/** 읽어 둔 원격 지난 대화 줄 — 없으면 모델 · 강도는 CLI 기본 */
function remoteRowOf(alias: string, cli: string, conv: string) {
  return remoteConversations(alias).rows?.find((r) => r.agent === cli && r.id.toLowerCase() === conv) ?? null;
}

/**
 * 원격 SSH AI 타일 → 같은 호스트의 원격 채팅 타일. TUI 는 PTY 에 키를 보내 끝내지 않는다(전문 4):
 * plain 은 타일을 갈면 채널이 닫혀 SIGHUP 으로 끝나고, tmux 는 그 세션을 `ssh_tmux_kill`(고정 조립) 로 끝낸 뒤 간다.
 */
async function sshToChat(
  pane: PaneSpec,
  cli: string,
  conv: string,
  still: () => SwitchFailure | null,
  replace: (next: PaneSpec, recheck?: boolean) => SwitchFailure | null,
  fromRemoteWindow: boolean,
): Promise<SwitchFailure | null> {
  if (!chatTileRemoteCli(cli) || !pane.alias) return { reason: "switch-unavailable" };
  const host: ChatTileHost = pane.adhoc ? { alias: pane.alias, adhoc: pane.adhoc } : { alias: pane.alias };
  const name = pane.tmux ?? null;
  let end = false;
  if (name !== null) {
    const sid = sessionOf(pane.id);
    const facts = sid === null ? null : await tmuxSwitchFacts(sid, name);
    const plan = tmuxSwitchPlan(facts);
    if (plan === "switch-tmux-check" || plan === "switch-tmux-name") return { reason: plan };
    if (plan === "ask" && facts) {
      if (fromRemoteWindow) return { reason: "switch-tmux-home" };
      const p = tmuxSwitchPrompt(name, facts, t);
      const ok = await askConfirm(p.body, { title: p.title, kind: "warning", danger: true, okLabel: p.okLabel, points: p.points });
      if (!ok) return null;
    }
    end = plan !== "gone";
  }
  let spec: ChatTileSpec;
  try {
    spec = await resumeChatTile(cli, conv, conversationKeep(remoteRowOf(host.alias, cli, conv) ?? { model: null }), undefined, host);
  } catch (e) {
    // 사람이 SSH 물음을 닫았으면 조용히 — 아직 아무것도 끝내지 않았다
    if (hasReason(String(e), "cancelled")) return null;
    throw e;
  }
  const drop = () => chatTileClose(spec.chatId).catch(() => false);
  if (end && name !== null) {
    const blocked = still();
    const sid = sessionOf(pane.id);
    if (blocked || sid === null) {
      await drop();
      return blocked ?? { reason: "switch-tmux-check" };
    }
    try {
      await killTmuxSession(sid, name);
    } catch (e) {
      await drop();
      return { reason: "switch-failed", detail: t("pane.tmux.kill.failed", { reason: stripReason(e instanceof Error ? e.message : String(e)) }) };
    }
    void forgetEndedTmux(pane.alias, name);
  }
  const blocked = replace(newChatTilePane(spec), !end);
  if (blocked) await drop();
  return blocked;
}

export async function switchTile(pane: PaneSpec): Promise<void> {
  if (switching.has(pane.id)) return;
  const failure = await applyTileSwitch(pane);
  if (failure) showNotice(failure.detail || t(SWITCH_REFUSAL_KEYS[failure.reason]));
}
