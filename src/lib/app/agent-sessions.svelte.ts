import { homeDir } from "@tauri-apps/api/path";
import { isRemote } from "$lib/ipc";
import { agentConversationLaunched, agentConversationLinks, agentSessionDelete, agentSessionLaunchSpec, agentSessionRename, agentSessionsList } from "$lib/context";
import {
  buildScopes,
  CONVERSATIONS_LIMIT_MAX,
  chatOpenBlockKey,
  chatOpenState,
  conversationForkForm,
  conversationLinkKey,
  conversationPick,
  conversationPaletteEntries,
  deleteBlock,
  flatConversations,
  forkCountOf,
  linkSurvivesCliStart,
  localProjects,
  openElsewhere,
  otherWindowStream,
  renameBlock,
  parseConversationLinks,
  registeredCwds,
  resumeAutorunFor,
  resumedConversationOf,
  scopeLabelForPath,
  scopeProjectForPath,
  type AgentConversation,
  type AgentLink,
  type ChatOpenState,
  type ConversationLinkRow,
  type ConversationList,
  type ConversationPaletteEntry,
} from "$lib/agent-sessions";
import { projects } from "$lib/app/project-list.svelte.js";
import { loadWorktrees, worktreesOf } from "$lib/app/worktrees.svelte.js";
import {
  activeTabId,
  focusTile,
  openInNewTab,
  openPaneBeside,
  openPaneInTab,
  replaceTile,
  tabOfPane,
  findPaneAnywhere,
  currentWorkspaceTabs,
  residentWindowTabs,
} from "$lib/app/tabs.svelte.js";
import { showNotice } from "$lib/app/notice";
import { toast } from "$lib/toast.svelte.js";
import { glowTile } from "$lib/app/tile-glow.svelte.js";
import { loadUsage, loadUsageSummary, scheduleLimitsRefresh, usageSummary } from "$lib/app/agent-usage.svelte.js";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { aiDisplayName } from "$lib/pane-icons";
import { t } from "$lib/i18n/i18n.svelte.js";
import { hasReason, stripReason } from "$lib/error-reason";
import { swarmDeleteInfo } from "$lib/orchestration/convo-albums";
import { runSummaries } from "$lib/app/orch-pulse.svelte.js";
import { settings } from "$lib/settings.svelte.js";
import { launchFormFor, type AiLaunchForm } from "$lib/ai-launch-pick";
import { conversationTarget, type ConversationTarget } from "$lib/project-start";
import { listPanes, newAiPane, newChatTilePane, type ChatTileHost, type ChatTileSpec, type PaneSpec } from "$lib/session";
import { noteFolderOpened } from "$lib/app/recent-worktrees.svelte.js";
import { focusAuxStream } from "$lib/app/workspace-status.svelte.js";
import { chatSpecWithConv, newChatTileId, paneStreamOf } from "$lib/chat-tile/spec";
import type { ChatTileMode } from "$lib/chat-tile/chat-tile-api";
import { openChatTileEntry } from "$lib/app/chat-tile-open";
import { chatTileErrorText } from "$lib/chat-tile/chat-tile-text";
import { isRemoteConversation } from "$lib/remote-conversations";
import { remoteRunLeft } from "$lib/app/remote-left-runs.svelte.js";

/**
 * 지난 대화의 저장소 — 목록 한 벌과 타일 ↔ 대화 연결. 연결 표는 이 창의 타일만 안다 — 다른 창은 세션 서버 장부(`agent_conversation_links`)가 말한다.
 * 연결의 수명 = 그 타일의 셸 세션: 사본을 `PaneSpec.agentLink` 에 적어 F5 · 재시작 · 이관을 건너고, 새 세션이 서면 버린다(새 셸은 새 대화다).
 * 띄우며 적은 연결은 autorun 을 쓰기 전에 서버에도 알린다([`announceLaunch`]) — `codex resume` 은 뜨자마자 기록에 한 줄을 붙이는데
 * 장부가 모르면 질문 없이 닫았을 때 2분 동안 "밖에서 열림" 이 된다.
 */

let list = $state<ConversationList | null>(null);
let loading = $state(false);
let failed = $state<string | null>(null);
let home = $state<string | null>(null);
let homeAsked = false;
/** [이전 대화 더 보기] — 누르면 `loading`(그 읽기만의 표시), 끝나면 `on` · 이 창이 사는 동안 목록을 큰 상한으로 읽는다 */
let expand = $state<"off" | "loading" | "on">("off");
/** 늦게 온 옛 답이 새 목록을 덮지 않게 */
let seq = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const REFRESH_DEBOUNCE_MS = 2000;

/** 못 읽었으면 `null`(옛 서버 — 예전 규칙) */
let convoLinks = $state.raw<Map<string, ConversationLinkRow> | null>(null);
let linksSeq = 0;
let linksTimer: ReturnType<typeof setTimeout> | null = null;
/** 타일 닫기는 창의 연결이 먼저 지고 서버의 놓기가 그 뒤라 그 사이를 넘긴다 */
const LINKS_DEBOUNCE_MS = 800;

/**
 * `pending` = 재개로 연 타일에 미리 적은 것 — 첫 세션 시작이 확정한다(그 뒤의 재시작은 지운다).
 * `launch` = 띄우며 적은 것 — 그 CLI 를 띄우는 셸 명령(OSC 133 `C`)이 지우지 않는다.
 */
const links = $state<Record<string, { agent: string; id: string; pending: boolean; launch: boolean; needsRecord?: boolean }>>({});

export function conversationList(): ConversationList | null {
  return list;
}

export function conversationsLoading(): boolean {
  return loading;
}

export function conversationsError(): string | null {
  return failed;
}

export function conversationsExpand(): "off" | "loading" | "on" {
  return expand;
}

export async function expandConversations(): Promise<void> {
  if (expand !== "off") return;
  expand = "loading";
  try {
    await loadConversations();
  } finally {
    expand = "on";
  }
}

export function conversationHome(): string | null {
  return home;
}

export function readyWorktrees(projectId: string) {
  const w = worktreesOf(projectId);
  return w?.state === "ok" ? w.list : null;
}

/** 이미 목록이 있으면 새 답이 올 때까지 그대로 둔다 — 비었다 차는 깜박임이 없게 */
export async function loadConversations(): Promise<void> {
  const mine = ++seq;
  loading = true;
  try {
    if (!homeAsked) {
      homeAsked = true;
      home = await homeDir().catch(() => null);
    }
    void loadConversationLinks();
    const locals = localProjects(projects());
    await Promise.all(locals.filter((p) => worktreesOf(p.id) === undefined).map((p) => loadWorktrees(p)));
    const r = await agentSessionsList(registeredCwds(projects(), readyWorktrees), expand === "off" ? undefined : CONVERSATIONS_LIMIT_MAX);
    if (mine === seq) {
      list = r;
      failed = null;
      // 토큰은 목록 뒤에 따로 — 첫 읽기는 파일 전체라 목록을 막지 않게(docs/log/2026-09-26-agent-usage.md)
      void loadUsage();
    }
  } catch (e) {
    if (mine === seq) failed = stripReason(String(e));
  } finally {
    if (mine === seq) loading = false;
  }
}

export async function loadConversationLinks(): Promise<void> {
  const mine = ++linksSeq;
  try {
    const v = await agentConversationLinks();
    if (mine === linksSeq) convoLinks = parseConversationLinks(v);
  } catch {
    if (mine === linksSeq) convoLinks = null;
  }
}

function scheduleLinksRefresh(): void {
  if (list === null) return;
  if (linksTimer !== null) clearTimeout(linksTimer);
  linksTimer = setTimeout(() => {
    linksTimer = null;
    void loadConversationLinks();
  }, LINKS_DEBOUNCE_MS);
}

/** 폴링하지 않는다 — 다른 창의 타일 닫기는 신호가 없어 다음 목록 읽기에 드러난다 */
export function noteConversationSignal(payload: { event?: unknown; stream?: unknown; session?: unknown; cli?: unknown }): void {
  if (list === null || typeof payload.stream !== "string") return;
  if (payload.event === "session-end") {
    scheduleLinksRefresh();
    return;
  }
  if (typeof payload.session !== "string" || payload.session === "" || typeof payload.cli !== "string") return;
  const row = convoLinks?.get(conversationLinkKey(payload.cli, payload.session));
  if (!row || !row.streams.includes(payload.stream)) scheduleLinksRefresh();
}

/** 이미 읽었어도 다시 읽는다 — "밖에서 열림" 이 낡으면 밖에서 도는 대화를 팔레트가 곧장 재개한다 */
export function ensureConversations(): void {
  if (!loading) void loadConversations();
}

export async function renameConversation(s: AgentConversation, name: string): Promise<void> {
  try {
    await agentSessionRename(s.agent, s.id, name);
  } catch (e) {
    throw new Error(stripReason(String(e)));
  }
  await loadConversations();
}

let deleting = $state.raw<ReadonlySet<string>>(new Set());

const convKey = (s: Pick<AgentConversation, "agent" | "id">) => `${s.agent}:${s.id.toLowerCase()}`;

export function conversationDeleting(s: Pick<AgentConversation, "agent" | "id">): boolean {
  return deleting.has(convKey(s));
}

export function conversationForkCount(s: Pick<AgentConversation, "agent" | "id">): number {
  return forkCountOf(flatConversations(list), s);
}

export function deleteBlockedReason(
  s: Pick<AgentConversation, "agent" | "id">,
  where: { open: boolean; elsewhere: boolean },
): string | null {
  if (conversationDeleting(s)) return t("board.convo.delete.deleting");
  const forks = conversationForkCount(s);
  switch (deleteBlock({ ...where, forks })) {
    case "open":
      return t(linkedTile(s.agent, s.id) ? "board.convo.delete.blocked.open" : "board.convo.delete.blocked.openOther");
    case "elsewhere":
      return t("board.convo.delete.blocked.elsewhere");
    case "forks":
      return t("board.convo.delete.blocked.forks", { n: forks });
    default:
      break;
  }
  const swarm = swarmDeleteInfo(s.id, runSummaries());
  switch (swarm.blocker) {
    case "active":
      return t("board.convo.delete.blocked.swarmActive");
    case "unsettled":
      return t("board.convo.delete.blocked.swarmUnsettled");
    case "worktrees":
      return t("board.convo.delete.blocked.swarmWorktrees");
    default:
      return null;
  }
}

export function renameBlockedReason(
  s: Pick<AgentConversation, "agent" | "id">,
  where: { open: boolean; elsewhere: boolean },
): string | null {
  switch (renameBlock({ remote: false, ...where })) {
    case "open":
      return t(linkedTile(s.agent, s.id) ? "board.convo.rename.blocked.open" : "board.convo.rename.blocked.openOther");
    case "elsewhere":
      return t("board.convo.rename.blocked.elsewhere");
    default:
      return null;
  }
}

/** 그 CLI 의 기록에서 영구히 지운다 — 연결된 종결 스웜 기록과 워커 대화도 함께 지우며, 줄은 다시 읽기가 끝날 때까지 제자리에서 흐리다(칸이 뛰지 않게) */
export async function deleteConversation(s: AgentConversation): Promise<void> {
  const key = convKey(s);
  if (deleting.has(key)) return;
  const agent = aiDisplayName(s.agent) ?? s.agent;
  const swarm = swarmDeleteInfo(s.id, runSummaries());
  const prompt =
    swarm.runs.length === 0
      ? t("board.convo.delete.confirm", { title: s.title, agent })
      : swarm.workerCount > 0
        ? t("board.convo.delete.confirmSwarmWorkers", { title: s.title, agent, workers: swarm.workerCount })
        : t("board.convo.delete.confirmSwarm", { title: s.title, agent });
  let go = false;
  try {
    go = await askConfirm(prompt, {
      title: t("board.convo.delete.title"),
      kind: "warning",
      okLabel: t("board.convo.delete.ok"),
      danger: true,
    });
  } catch {
    return; // 상자를 띄우지 못하면 지우지 않는다
  }
  if (!go) return;
  deleting = new Set([...deleting, key]);
  try {
    await agentSessionDelete(s.agent, s.id);
    toast.success(t("board.convo.delete.done", { title: s.title }));
    await loadConversations();
    if (usageSummary() !== null) void loadUsageSummary();
  } catch (e) {
    showNotice(t("board.convo.delete.failed", { e: stripReason(String(e)) }));
  } finally {
    const next = new Set(deleting);
    next.delete(key);
    deleting = next;
  }
}

export function scheduleConversationRefresh(): void {
  scheduleLimitsRefresh();
  if (list === null) return;
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void loadConversations();
  }, REFRESH_DEBOUNCE_MS);
}

// ---------------------------------------------------------------------------
// 타일 ↔ 대화
// ---------------------------------------------------------------------------

/** 같은 값이면 쓰지 않는다 — 배치 저장이 헛돌지 않게 */
function persistLink(paneId: string, l: AgentLink | null): void {
  const p = findPaneAnywhere(paneId);
  if (p?.kind === "chat") {
    const next = chatSpecWithConv(p.chat, l?.id ?? null, isRemote);
    if (next) p.chat = next;
    return;
  }
  if (!p || (p.kind !== "local" && p.kind !== "ssh")) return;
  if (l === null) {
    if (p.agentLink) delete p.agentLink;
    return;
  }
  if (p.agentLink && p.agentLink.agent === l.agent && p.agentLink.id === l.id) return;
  p.agentLink = { agent: l.agent, id: l.id };
}

function setLink(paneId: string, agent: string, id: string, pending: boolean, launch = false): void {
  const l = { agent, id: id.toLowerCase(), pending, launch };
  links[paneId] = l;
  persistLink(paneId, l);
  if (!pending) persistResumeAutorun(paneId, agent, id);
  scheduleLinksRefresh();
}

/**
 * 줄은 [`resumeAutorunFor`] 가 고정 낱말 · UUID 모양 id · 그 autorun 의 추가 인자로만 짓는다(AI 문자열 → PTY 길 없음 — 전문 4).
 * 원격 창(폰)은 메인 PC 의 명세를 고치지 않는다 · 이관된 타일은 저장되는 재시작 명세(`restart`)가 그 자리다.
 */
function persistResumeAutorun(paneId: string, agent: string, id: string): void {
  if (isRemote) return;
  const p = findPaneAnywhere(paneId);
  if (!p || p.kind !== "local") return;
  const holder = p.restart ?? p;
  const next = resumeAutorunFor(holder.autorun, agent, id);
  if (next !== null) holder.autorun = next;
}

function dropLink(paneId: string): void {
  // 원격 창에서는 연결의 주인이 메인 PC 거울이다 — 거울에는 "재개로 띄운 것" 표시가 없어 제 셸 사건으로 지우면 막 받은 연결이 사라진다
  if (isRemote) return;
  const had = paneId in links;
  delete links[paneId];
  persistLink(paneId, null);
  if (had) scheduleLinksRefresh();
}

/** 세션을 열기 전에 부른다 — 새 세션이 서면 [`agentSessionRestarted`] 가 버린다 */
export function seedAgentLink(pane: PaneSpec): void {
  if (pane.id in links || !pane.agentLink) return;
  links[pane.id] = { agent: pane.agentLink.agent, id: pane.agentLink.id.toLowerCase(), pending: false, launch: false, needsRecord: true };
  persistResumeAutorun(pane.id, pane.agentLink.agent, pane.agentLink.id);
}

/** 마운트 · 거울 반영 때 — 명세의 `conv` 로 연결 표만 세운다(저장하지 않는다 · 원격 창도) */
export function seedChatTileLink(pane: PaneSpec): void {
  if (pane.kind !== "chat") return;
  if (!pane.chat?.conv) {
    if (isRemote) delete links[pane.id];
    return;
  }
  const agent = pane.chat.cli;
  const id = pane.chat.conv.toLowerCase();
  const cur = links[pane.id];
  if (cur && cur.agent === agent && cur.id === id) return;
  links[pane.id] = { agent, id, pending: false, launch: false };
}

/** 서버가 그 채팅 잎의 대화 id 를 알렸을 때 — 원격 창은 연결의 주인이 아니다(메인 PC 거울이 `conv` 를 실어 온다) */
export function noteChatTileConversation(paneId: string, cli: string, conv: string): void {
  if (isRemote) return;
  const cur = links[paneId];
  if (cur && !cur.pending && cur.agent === cli && cur.id === conv.toLowerCase()) {
    persistLink(paneId, cur);
    return;
  }
  setLink(paneId, cli, conv, false);
}

/** 원격 창은 떼어 둔 동안 신호를 놓친다 — 연결의 주인은 신호를 놓치지 않는 메인 PC 다 */
export function mirrorAgentLink(paneId: string, link: AgentLink | undefined): void {
  const cur = links[paneId];
  if (!link || typeof link.agent !== "string" || typeof link.id !== "string" || link.id === "") {
    if (cur) delete links[paneId];
    return;
  }
  const id = link.id.toLowerCase();
  if (cur && !cur.pending && !cur.needsRecord && cur.agent === link.agent && cur.id === id) return;
  links[paneId] = { agent: link.agent, id, pending: false, launch: false };
}

export function linkAgentSession(paneId: string, agent: string, id: string, sessionOnly = false): void {
  if (isRemote) return; // 원격은 `mirrorAgentLink` 로 확정된 연결을 받는다.
  const cur = links[paneId];
  const same = cur?.agent === agent && cur.id === id.toLowerCase();
  if (same && !cur.pending && !cur.launch) {
    if (!sessionOnly && cur.needsRecord) delete cur.needsRecord;
    return;
  }
  setLink(paneId, agent, id, false);
  // Claude SessionStart 는 첫 글 · 기록 파일보다 먼저 온다. 이미 재개한 대화는 그 명세가 확인했다.
  if (sessionOnly && (!same || cur.needsRecord)) links[paneId].needsRecord = true;
}

/** 링 재생에서는 부르지 않는다 — 실시간 OSC 133 `C` 만 */
export function agentCliStarted(paneId: string): void {
  if (!linkSurvivesCliStart(links[paneId])) dropLink(paneId);
}

export function agentSessionRestarted(paneId: string): void {
  const l = links[paneId];
  if (!l) return;
  if (l.pending) l.pending = false;
  else dropLink(paneId);
}

export function unlinkAgentSession(paneId: string): void {
  dropLink(paneId);
}

export function agentLinkOf(paneId: string): AgentLink | null {
  const l = links[paneId];
  return l ? { agent: l.agent, id: l.id } : null;
}

export function confirmedAgentLinkOf(paneId: string): AgentLink | null {
  const link = links[paneId];
  return link && !link.pending && !link.needsRecord ? agentLinkOf(paneId) : null;
}

export function confirmRecordedConversation(paneId: string, conv: string): void {
  const link = links[paneId];
  if (link?.needsRecord && link.id === conv) delete link.needsRecord;
}

/** 타일이 마운트되기 전에 부른다 — 이관 타일은 산 세션에 다시 붙어 세션 시작 신호가 없으므로 확정된 연결로 적는다 */
export function adoptAgentLink(paneId: string, link: AgentLink): void {
  setLink(paneId, link.agent, link.id, false);
}

/** 첫 세션에만 온다 — 재연결 · 재시작한 세션은 autorun 을 다시 돌리지 않는다 */
export function linkResumedAutorun(paneId: string, autorun: string | null | undefined): Promise<void> {
  const r = resumedConversationOf(autorun);
  if (!r) return Promise.resolve();
  setLink(paneId, r.agent, r.id, false, true);
  return announceLaunch(paneId, r.agent, r.id);
}

/** 던지지 않는다 — 실패(옛 서버 · 산 신호 토큰 없음)면 그 타일은 예전 규칙 */
function announceLaunch(paneId: string, agent: string, id: string): Promise<void> {
  const p = findPaneAnywhere(paneId);
  if (!p) return Promise.resolve();
  return agentConversationLaunched(p.historyStreamId ?? p.id, agent, id).then(
    () => {},
    () => {},
  );
}

export function linkOpenedConversation(paneId: string, agent: string, id: string): void {
  setLink(paneId, agent, id, true, true);
}

export function agentSessionOf(paneId: string): string | null {
  return links[paneId]?.id ?? null;
}

export function linkedTile(agent: string, id: string): { tabId: string; paneId: string } | null {
  const want = id.toLowerCase();
  for (const tab of residentWindowTabs()) {
    for (const pane of listPanes(tab.root)) {
      const l = links[pane.id];
      if (l && l.agent === agent && l.id === want) return { tabId: tab.id, paneId: pane.id };
      // 채팅 잎은 마운트 전 · 그리지 않은 탭에서도 명세의 conv 로 열림이다
      if (pane.kind === "chat" && pane.chat?.cli === agent && pane.chat.conv?.toLowerCase() === want) {
        return { tabId: tab.id, paneId: pane.id };
      }
      // 앨범 뒤 채팅 타일은 첫 말 전에 갈라 올 대화(`forkFrom`)만 쥔다 — 그 줄을 누르면 타일이 하나 더 서지 않게
      if (pane.kind === "chat" && pane.chat?.cli === agent && !pane.chat.conv && (pane.chat.albums?.length ?? 0) > 0 && pane.chat.forkFrom?.toLowerCase() === want) {
        return { tabId: tab.id, paneId: pane.id };
      }
      // 프로듀서 잎도 그 대화를 쥐고 있다 — 지난 대화의 앨범 줄이 두 번 잇지 않게
      if (pane.kind === "producer" && (pane.producer?.cli || "claude") === agent && pane.producer?.conv?.toLowerCase() === want) {
        return { tabId: tab.id, paneId: pane.id };
      }
    }
  }
  return null;
}

/** `AYNX_STREAM` = `historyStreamId ?? id` · 채팅 잎은 `chatId` */
function isThisWindowStream(stream: string): boolean {
  for (const tab of residentWindowTabs()) {
    for (const pane of listPanes(tab.root)) if (paneStreamOf(pane) === stream) return true;
  }
  return false;
}

export function conversationOpenOtherWindow(s: Pick<AgentConversation, "agent" | "id">): string | null {
  if (linkedTile(s.agent, s.id)) return null;
  return otherWindowStream(convoLinks?.get(conversationLinkKey(s.agent, s.id)), isThisWindowStream);
}

export function conversationOpen(s: Pick<AgentConversation, "agent" | "id">): boolean {
  return linkedTile(s.agent, s.id) !== null || conversationOpenOtherWindow(s) !== null;
}

export function goToOpenConversation(s: Pick<AgentConversation, "agent" | "id">): boolean {
  const at = linkedTile(s.agent, s.id);
  if (at) {
    focusTile(at.tabId, at.paneId);
    return true;
  }
  const stream = conversationOpenOtherWindow(s);
  if (stream === null) return false;
  if (!focusAuxStream(stream)) showNotice(t("board.convo.openOther.notice"));
  return true;
}

function releasedAtOf(agent: string, id: string): number | null {
  return convoLinks?.get(conversationLinkKey(agent, id))?.releasedAt ?? null;
}

export type ConversationPlace = "replace" | "beside" | "tab";

/**
 * 남의 탭에는 끼우지 않는다 — 끼우는 탭은 그 워크트리의 탭뿐이다(지금 탭에 자동 분할하면 타일이 많은 탭에서 너무 작아진다 · 사용자 결정).
 * 탭 제목에 대화 제목을 쓰지 않는다 — 탭 제목은 `workspaces.json` 에 저장되고 첫 프롬프트일 수 있는 제목은 화면에만 둔다.
 * `stillIdle` 은 `replace` 를 명세를 받은 뒤에 다시 본다 — 그 사이 일을 시작한 타일은 갈지 않고 옆에 연다.
 */
export async function openConversation(
  s: AgentConversation,
  mode: "resume" | "fork",
  at?: { tabId: string; paneId: string },
  how: ConversationPlace = "replace",
  into?: string,
  stillIdle?: () => boolean,
): Promise<void> {
  if (mode === "resume" && goToOpenConversation(s)) return;
  // 설정이 채팅이거나, CLI 에 포크 명령이 없는 agy
  if (mode === "fork" && forkFormOf(s) === "chat") {
    await openConversationForkInChat(s, into, at, how);
    return;
  }
  let spec;
  try {
    spec = await agentSessionLaunchSpec(s.agent, s.id, mode, into);
  } catch (e) {
    showNotice(stripReason(String(e)));
    return;
  }
  const pane = newAiPane(spec.command, spec.cwd);
  // 로컬 타일은 첫 훅 신호 전에도 "열림" 이 선다. 원격 요청이면 새 id 와 대화 연결은 메인 PC 에서 실행 줄을 따라 붙는다.
  if (mode === "resume" && !isRemote) links[pane.id] = { agent: s.agent, id: s.id.toLowerCase(), pending: true, launch: true };
  // 가져와 계속이면 원래 폴더가 아니라 새 타일이 서는 폴더
  placeOpened(pane, spec.cwd, at, how === "replace" && stillIdle && !stillIdle() ? "beside" : how);
}

function forkFormOf(s: AgentConversation): AiLaunchForm | null {
  return conversationForkForm(s.agent, { chatTile: settings.chatTile, remote: isRemoteConversation(s), pref: settings.aiLaunchForm });
}

/** 지난 대화의 [분기]를 그릴지 — 줄 · 시트 · 시작 화면이 같은 판정을 쓴다 */
export function conversationForkable(s: AgentConversation): boolean {
  return forkFormOf(s) !== null;
}

/** 줄 · 시트 · 팔레트가 쓰는 판정 */
export function conversationChatState(s: AgentConversation, now: number): ChatOpenState {
  return chatOpenState(s, {
    chatTile: settings.chatTile,
    remote: isRemoteConversation(s),
    open: conversationOpen(s),
    elsewhere: conversationOpenElsewhere(s, now),
  });
}

/**
 * 모양을 고르지 않고 열 때(Enter · 더블클릭)의 모양 — `[ai] launch_form`.
 * 채팅으로 못 여는 대화(열림 · 경로 없음 · 밖에서 열림)는 터미널 길로 — 타일로 가기 · 한 번 묻기를 그 길이 맡는다.
 */
export function conversationLaunchForm(s: AgentConversation, now: number): AiLaunchForm {
  return launchFormFor(conversationChatState(s, now) === "ok", settings.aiLaunchForm);
}

/** 대화(`conversationLinkKey`)마다 진행 중인 채팅으로 열기 */
const chatOpening = new Map<string, Promise<boolean>>();

/**
 * 같은 대화를 채팅 모양으로(fork 아님) — 서버에 먼저 세우고(띄우지 않음) 성공했을 때만 잎을 놓는다. 열려 있으면 그 타일로 간다.
 * 거절이면 알림만(타일 없음) · 장부를 다시 읽는다. 참 = 열었거나 갔다.
 * `swap` 은 `at` 채팅 잎의 명세를 갈아 끼운다(`app/chat-tile-live` — 순환 때문에 받아서 쓴다) · 로컬에서 거짓이면 `how` 자리.
 */
export function openConversationInChat(
  s: AgentConversation,
  at?: { tabId: string; paneId: string },
  how: ConversationPlace = "replace",
  swap?: (paneId: string, spec: ChatTileSpec) => Promise<boolean>,
  /** 장부가 확인한 원격 남은 실행 — 최근에 쓰인 것은 그 실행이라 "다른 곳에서 열림"으로 막지 않는다 */
  leftRun = false,
): Promise<boolean> {
  return guardChatOpen(s, () => openInChat(s, at, how, swap, undefined, leftRun));
}

/**
 * 잎이 설 자리를 부르는 쪽이 정한다(시작 화면의 템플릿 첫 AI 칸) — 가드 · 서버에 먼저 세우기는 `openConversationInChat` 과 같다.
 * `place` 는 명세로 잎을 놓고 그 잎이 서기 직전에 `link(잎 id)` 를 부른다 · 거짓이면 평소 자리(`at` 갈음)에 채팅 타일 하나로.
 */
export function openConversationInChatVia(
  s: AgentConversation,
  place: (spec: ChatTileSpec, link: (paneId: string) => void) => Promise<boolean>,
  at?: { tabId: string; paneId: string },
): Promise<boolean> {
  return guardChatOpen(s, () => openInChat(s, at, "replace", undefined, place));
}

function guardChatOpen(s: AgentConversation, run: () => Promise<boolean>): Promise<boolean> {
  // 열기가 끝나기 전의 두 번째 누름은 같은 약속을 받는다 — 서버에 두 항목을 세우지 않게
  const key = conversationLinkKey(s.agent, s.id);
  const running = chatOpening.get(key);
  if (running) return running;
  const p = run().finally(() => chatOpening.delete(key));
  chatOpening.set(key, p);
  return p;
}

async function openInChat(
  s: AgentConversation,
  at: { tabId: string; paneId: string } | undefined,
  how: ConversationPlace,
  swap: ((paneId: string, spec: ChatTileSpec) => Promise<boolean>) | undefined,
  place: ((spec: ChatTileSpec, link: (paneId: string) => void) => Promise<boolean>) | undefined,
  leftRun = false,
): Promise<boolean> {
  if (goToOpenConversation(s)) return true;
  const st = conversationChatState(s, Date.now());
  if (st !== "ok" && !(leftRun && st === "elsewhere")) {
    const k = chatOpenBlockKey(st);
    if (k) showNotice(t(k));
    return false;
  }
  const cli = s.agent === "codex" ? "codex" : s.agent === "agy" ? "agy" : "claude";
  // 원격 대화는 그 호스트에 선 채팅 타일로(`conversationChatState` 가 agy 를 걸렀다)
  const host = isRemoteConversation(s) ? s.host : null;
  let spec: ChatTileSpec;
  try {
    spec = await resumeChatTile(cli, s.id, conversationKeep(s), undefined, host ? { alias: host } : undefined);
  } catch (e) {
    // 사람이 SSH 물음을 닫았으면 조용히
    if (!hasReason(String(e), "cancelled")) showNotice(chatTileErrorText(e));
    void loadConversationLinks();
    return false;
  }
  const conv = s.id.toLowerCase();
  const cwd = spec.cwd;
  // 옛 대화의 연결은 잎이 옛 항목을 닫으며 푼다(`releaseChatTile`) — 그 뒤 `seedChatTileLink` 가 명세의 새 `conv` 로 다시 세운다
  if (at && swap) {
    const swapped = await swap(at.paneId, spec);
    // 원격의 연결 · 입력 포커스는 거울을 받은 잎이 세운다. 거절된 항목은 swap 이 정리한다.
    if (swapped) {
      if (!isRemote) {
        links[at.paneId] = { agent: cli, id: conv, pending: false, launch: false };
        focusTile(at.tabId, at.paneId);
      }
      noteFolderOpened(host, cwd);
      return true;
    }
    if (isRemote) return false;
  }
  if (place) {
    // 잎이 마운트되기 전에도 "열림" — 놓지 못했으면 걷고 평소 자리로
    const linked: string[] = [];
    const link = (paneId: string) => {
      linked.push(paneId);
      links[paneId] = { agent: cli, id: conv, pending: false, launch: false };
    };
    if (await place(spec, link)) {
      noteFolderOpened(host, cwd);
      return true;
    }
    for (const id of linked) delete links[id];
  }
  const pane = newChatTilePane(spec);
  // 잎이 마운트되기 전에도 "열림"(`seedChatTileLink` 와 같은 값)
  links[pane.id] = { agent: cli, id: conv, pending: false, launch: false };
  placeOpened(pane, cwd, at, how, host);
  return true;
}

/**
 * 같은 대화를 새 대화(fork)로 채팅 타일에 연다(`into` = 다른 폴더에서) — 원본 대화와 다른 창 열림을 건드리지 않는다.
 */
export async function openConversationForkInChat(
  s: AgentConversation,
  into?: string,
  at?: { tabId: string; paneId: string },
  how: ConversationPlace = "replace",
): Promise<boolean> {
  if (isRemoteConversation(s) || !settings.chatTile || (s.agent !== "claude" && s.agent !== "codex" && s.agent !== "agy")) return false;
  let spec: ChatTileSpec;
  try {
    spec = await forkChatTile(s.agent, s.id, into ?? null, conversationKeep(s));
  } catch (e) {
    showNotice(chatTileErrorText(e));
    return false;
  }
  const pane = newChatTilePane(spec);
  placeOpened(pane, spec.cwd, at, how);
  return true;
}

/**
 * 이미 있는 대화를 여는 타일의 값 — 마지막 고른 값(`app/chat-tile-seen`)은 새 대화 타일만 쓴다.
 * 지난 대화 열기 · 목록의 분기 = `conversationKeep`(그 대화의 모델 · 강도 · 권한은 CLI 설정) · 앨범 뒤 채팅 · 답에서 분기 = 그 타일의 값.
 */
export interface ChatTileKeep {
  model: string;
  effort: string;
  permMode: string | null;
}

/** 지난 대화를 채팅 타일로 다시 열 때 — `permMode` 없음(CLI 설정) */
export function conversationKeep(s: Pick<AgentConversation, "model" | "effort">): ChatTileKeep {
  return { ...conversationPick(s), permMode: null };
}

/**
 * 모델 · 강도 · 권한 모드를 `chatTileOpen` 과 명세 양쪽에 싣는다.
 * 잎이 마운트할 때는 이미 표에 선 `chat` 에 `subscribe` 만 하므로, `chatTileOpen` 에 빠지면 서버 스냅숏(`permMode: null`)이 명세를 덮어쓴다.
 */
async function openChatTileWithMode(cli: ChatTileSpec["cli"], mode: ChatTileMode, keep: ChatTileKeep, host?: ChatTileHost): Promise<ChatTileSpec> {
  const chat = newChatTileId();
  const pick = { model: keep.model, effort: keep.effort };
  const snap = await openChatTileEntry({
    chat,
    cli,
    mode,
    model: pick.model,
    effort: pick.effort || null,
    permMode: keep.permMode,
    host: host ?? null,
  });
  return { chatId: chat, cli, ...pick, cwd: snap.cwd, ...(host ? { host } : {}), ...(keep.permMode ? { permMode: keep.permMode } : {}) };
}

export async function resumeChatTile(
  cli: ChatTileSpec["cli"],
  id: string,
  keep: ChatTileKeep,
  handoffStream?: string,
  host?: ChatTileHost,
): Promise<ChatTileSpec> {
  const mode = { kind: "resume" as const, conv: id, ...(handoffStream ? { handoffStream } : {}) };
  const base = await openChatTileWithMode(cli, mode, keep, host);
  return { ...base, conv: id.toLowerCase() };
}

/** 끝난 앨범의 프로듀서 대화를 같은 CLI 채팅 타일로 잇는다 — 기록 폴더가 프로듀서 임시 자리라 저장소 폴더(`cwd`)를 함께 준다 */
export async function resumeProducerChat(cli: "claude" | "codex", conv: string, cwd: string, keep: ChatTileKeep): Promise<ChatTileSpec> {
  const base = await openChatTileWithMode(cli, { kind: "resume", conv, ...(cwd ? { cwd } : {}) }, keep);
  return { ...base, conv: conv.toLowerCase() };
}

/** 앨범 뒤 채팅 — 프로듀서 대화 id 를 모를 때 같은 CLI 새 대화(저장소 폴더) */
export async function freshChatTile(cli: ChatTileSpec["cli"], cwd: string | null, keep: ChatTileKeep): Promise<ChatTileSpec> {
  return openChatTileWithMode(cli, { kind: "fresh", cwd }, keep);
}

/** 포크 채팅 타일 세우기 — 첫 턴 전까지는 `conv` 대신 `forkFrom`(답에서 분기면 `forkAt` 도)만 싣는다 */
export async function forkChatTile(
  cli: ChatTileSpec["cli"],
  fromId: string,
  cwd: string | null,
  keep: ChatTileKeep,
  at?: string,
): Promise<ChatTileSpec> {
  const base = await openChatTileWithMode(cli, { kind: "fork", from: fromId, cwd, ...(at ? { at } : {}) }, keep);
  return { ...base, forkFrom: fromId.toLowerCase(), ...(at ? { forkAt: at.toLowerCase() } : {}) };
}

/** 채팅 타일 답의 [여기서 분기] — 원본 타일 · 대화는 건드리지 않는다 */
export interface ChatTileBranch {
  cli: ChatTileSpec["cli"];
  conv: string;
  cwd: string;
  /** 그 답 턴의 사람 줄 기준점 — 없으면 원본 끝까지(agy 는 늘 없음) */
  at: string | null;
  /** 누른 타일 — 그 옆에 선다 */
  paneId: string;
  /** 폰은 타일 하나만 그려서 새 탭으로 */
  tab: boolean;
  /** 누른 타일의 모델 · 강도 · 권한 — 마지막 고른 값을 따르면 Ask 대화가 Auto 로 갈라질 수 있다 */
  keep: ChatTileKeep;
}

/**
 * 그 답까지 이어받은 새 채팅 타일을 지금 타일 옆(폰은 새 탭)에 연다. 실패는 알림 하나.
 * 같은 원본 대화가 열려 있어도 막지 않는다 — 포크는 원본에 쓰지 않는다.
 */
export async function openChatTileBranch(b: ChatTileBranch): Promise<boolean> {
  if (!settings.chatTile) return false;
  let spec: ChatTileSpec;
  try {
    spec = await forkChatTile(b.cli, b.conv, b.cwd || null, b.keep, b.at ?? undefined);
  } catch (e) {
    showNotice(chatTileErrorText(e));
    return false;
  }
  const pane = newChatTilePane(spec);
  // 자리는 명세를 받은 뒤에 — 그 사이 원본 타일이 닫혔으면 새 탭
  const tab = tabOfPane(b.paneId);
  placeOpened(pane, spec.cwd, tab ? { tabId: tab.id, paneId: b.paneId } : undefined, b.tab || !tab ? "tab" : "beside");
  return true;
}

/** 프로젝트 · 워크트리 폴더에서 연 대화의 새 탭은 프로젝트 탭이다 — 이름은 프로젝트로 연 탭과 같은 관례. 밖의 폴더면 `null`(첫 타일 이름) */
function projectTabFor(cwd: string): { title: string; projectId: string } | null {
  const rows = buildScopes(projects(), readyWorktrees, list, home).rows;
  const title = scopeLabelForPath(cwd, rows);
  const projectId = scopeProjectForPath(cwd, rows);
  return title && projectId ? { title, projectId } : null;
}

/** 터미널 · 채팅 모양이 같이 쓰는 자리 · 포커스 */
function placeOpened(
  pane: PaneSpec,
  cwd: string,
  at: { tabId: string; paneId: string } | undefined,
  how: ConversationPlace,
  host: string | null = null,
): void {
  const project = host ? null : projectTabFor(cwd);
  // 폰은 타일 하나만 그려서 옆에 끼우면 새 타일이 보이지 않는다
  if (how === "tab") {
    openInNewTab(pane, project?.title, undefined, project?.projectId);
    noteFolderOpened(host, cwd);
    const tab = tabOfPane(pane.id);
    if (tab) focusTile(tab.id, pane.id);
    return;
  }
  if (at && how === "beside" && openPaneBeside(at.tabId, at.paneId, pane)) {
    noteFolderOpened(host, cwd);
    const tab = tabOfPane(pane.id);
    if (tab) focusTile(tab.id, pane.id);
    glowTile(pane.id, "ok");
    return;
  }
  // 자리는 명세를 받은 뒤에 고른다 — 그 사이 탭이 닫히거나 바뀌었을 수 있다
  // 원격 폴더는 이 PC 의 탭 판정(시작 화면 · 워크트리 탭)에 맞추지 않는다 — 새 탭으로(원격 대화 터미널과 같다)
  const target: ConversationTarget = at && how === "replace"
    ? { kind: "replace", reason: "startScreen", tabId: at.tabId, paneId: at.paneId }
    : host ? { kind: "newTab" } : conversationTarget(currentWorkspaceTabs(), activeTabId(), cwd);
  placeConversationPane(pane, target, project);
  noteFolderOpened(host, cwd);
  const tab = tabOfPane(pane.id);
  if (tab) focusTile(tab.id, pane.id);
}

function placeConversationPane(pane: PaneSpec, target: ConversationTarget, project: { title: string; projectId: string } | null): void {
  if (target.kind === "tab") openPaneInTab(target.tabId, pane);
  // 빈 탭은 `openPaneInTab` 으로 — 갈아 끼우면서 프로젝트 표식과 이름을 함께 적는다
  else if (target.kind === "replace" && target.reason === "launcher") {
    openPaneInTab(target.tabId, pane, target.paneId, project?.title, project?.projectId);
  } else if (!(target.kind === "replace" && replaceTile(target.tabId, target.paneId, pane))) {
    openInNewTab(pane, project?.title, undefined, project?.projectId);
  }
}

// ---------------------------------------------------------------------------
// 팔레트
// ---------------------------------------------------------------------------

export function paletteConversations(): ConversationPaletteEntry[] {
  const rows = buildScopes(projects(), readyWorktrees, list, home).rows;
  return conversationPaletteEntries(list, rows, (agent, id) => conversationOpen({ agent, id }), Date.now(), releasedAtOf);
}

/**
 * 재개의 모양은 설정(`conversationLaunchForm`) · `other` 면 그 반대 모양.
 * 밖에서 열린 대화의 재개는 곧장 띄우지 않고 `elsewhere` 로 넘긴다 — 포크는 원본을 건드리지 않아 그대로 연다.
 * 기록 시트를 여기서 직접 부르지 않는다 — `conversation-viewer` 가 이 모듈을 읽어 순환이 된다.
 */
export function openConversationById(
  agent: string,
  id: string,
  fork: boolean,
  elsewhere: (agent: string, id: string) => void,
  other = false,
): void {
  const s = flatConversations(list).find((c) => c.agent === agent && c.id === id);
  if (!s) return;
  if (!fork && (conversationLaunchForm(s, Date.now()) === "chat") !== other) {
    void openConversationInChat(s);
    return;
  }
  if (!fork && conversationOpenElsewhere(s, Date.now())) {
    elsewhere(s.agent, s.id);
    return;
  }
  void openConversation(s, fork ? "fork" : "resume");
}

/** 원격에 남은 채팅 실행의 대화는 "밖에서" 열린 것이 아니다 — 최근에 쓰인 것이 그 실행이다(`conversationRunningRemote`) */
export function conversationOpenElsewhere(s: AgentConversation, now: number): boolean {
  if (remoteRunLeft(s)) return false;
  return openElsewhere(s, now, conversationOpen(s), releasedAtOf(s.agent, s.id));
}

/** 닫은 채팅 타일의 턴이 원격에서 이어 가는 대화 — 열면(채팅 · 터미널 모두) 그 실행에 다시 붙는다 */
export function conversationRunningRemote(s: AgentConversation): boolean {
  return !conversationOpen(s) && remoteRunLeft(s);
}
