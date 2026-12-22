import { tick } from "svelte";
import {
  conversationList,
  ensureConversations,
  openConversation,
  openConversationInChat,
  readyWorktrees,
} from "$lib/app/agent-sessions.svelte.js";
import { viewConversation } from "$lib/app/conversation-viewer.svelte.js";
import { chatTileIdleAt, swapChatTileConversation } from "$lib/app/chat-tile-live.svelte.js";
import {
  ensureRemoteConversations,
  loadRemoteConversations,
  openRemoteConversation,
  remoteConversations,
} from "$lib/app/remote-conversations.svelte.js";
import { connectToRead, focusConnectingTile } from "$lib/app/remote-connect.svelte.js";
import { lookupHost } from "$lib/app/hosts.svelte.js";
import { rememberTarget } from "$lib/app/prompts.svelte.js";
import { isRemoteConversation, remoteProjectFor, remoteReadPane, sshScopeFolder } from "$lib/remote-conversations";
import { forgetFocusOrigin, rememberFocusOrigin, returnFocus } from "$lib/app/focus-return.svelte.js";
import { reportedCwd } from "$lib/app/pane-cwd.svelte.js";
import { localHomeDir } from "$lib/app/local-home.svelte.js";
import { chatTileFolder } from "$lib/pane-chips";
import { projects } from "$lib/app/project-list.svelte.js";
import { activeTab, paneOf, residentWindowTabs } from "$lib/app/tabs.svelte.js";
import type { AgentConversation } from "$lib/agent-sessions";
import {
  folderLists,
  pickerPlace,
  resolveFolderContext,
  scopeChips,
  type FolderContext,
  type FolderInput,
  type FolderLists,
} from "$lib/folder-conversations";
import { wslCwdToWindows } from "$lib/shell-integration";
import { findPane, listPanes, type PaneSpec, type TabSpec } from "$lib/session";
import { albumConvosOf, openAlbumRow } from "$lib/app/convo-albums.svelte.js";
import type { AlbumRow } from "$lib/orchestration/convo-albums";

/**
 * 이 폴더의 지난 대화 — 저장소 (docs/log/2026-09-27-folder-conversations.md).
 * 대화 본문은 여기 오지 않는다 — 목록의 제목까지만, 저장 · 로그 · MCP 어디에도 싣지 않는다.
 */

const FOCUS_KEY = "folder-conversations";

// ---------------------------------------------------------------------------
// 기준 폴더
// ---------------------------------------------------------------------------

/** SSH 등은 `null` — 원격 폴더의 대화는 이 PC 에 없다 */
function paneFolder(pane: PaneSpec): string | null {
  if (pane.kind === "local") {
    const reported = reportedCwd(pane.id)?.trim();
    if (reported) {
      const distro = pane.shell?.startsWith("wsl:") ? pane.shell.slice("wsl:".length) : null;
      if (distro && reported.startsWith("/")) return wslCwdToWindows(distro, reported);
      return reported;
    }
    return pane.cwd?.trim() || null;
  }
  if (pane.kind === "start" && pane.startProject && !pane.startProject.host) return pane.startProject.folder;
  // `""` = 홈 — 머리줄 폴더 칩과 같은 판정(탭 폴백 `resolveFolderContext` 은 등록된 프로젝트 안 폴더만 보니 홈이 끼어들지 않는다)
  if (pane.kind === "chat") {
    // 원격 채팅 타일의 폴더는 그 호스트의 것 — `remoteOf` 가 받는다
    if (pane.chat?.host) return null;
    const cwd = pane.chat?.cwd ?? "";
    return chatTileFolder(cwd, cwd.trim() ? null : localHomeDir());
  }
  return null;
}

/** 빠른 접속 타일은 별칭이 설정의 것이 아니라 뺀다 (docs/log/2026-09-27-remote-conversations.md) */
export interface RemotePickerContext {
  alias: string;
  folder: string | null;
  source: "tile" | "start" | "none";
}

function remoteOf(tab: TabSpec | null, paneId: string | null): RemotePickerContext | null {
  const pane = tab && paneId ? findPane(tab.root, paneId) : null;
  if (!pane) return null;
  if (pane.kind === "ssh" && !pane.adhoc && pane.alias?.trim()) {
    return { alias: pane.alias.trim(), ...sshScopeFolder(reportedCwd(pane.id), pane.cwd) };
  }
  if (pane.kind === "start" && pane.startProject?.host) {
    return { alias: pane.startProject.host, folder: pane.startProject.folder, source: "start" };
  }
  const host = pane.kind === "chat" ? pane.chat?.host : undefined;
  if (host && !host.adhoc && host.alias.trim()) {
    // 채팅 타일의 폴더는 명세에 고정 — 셸이 알려 준 폴더와 같은 무게다
    return { alias: host.alias.trim(), ...sshScopeFolder(pane.chat?.cwd, null) };
  }
  return null;
}

export function pickerRemote(): RemotePickerContext | null {
  const tab = anchor ? (residentWindowTabs().find((x) => x.id === anchor?.tabId) ?? null) : null;
  return remoteOf(tab, anchor?.paneId ?? null);
}

function inputOf(tab: TabSpec | null, paneId: string | null): FolderInput {
  if (!tab) return { focused: null, tabFolders: [] };
  const pane = paneId ? findPane(tab.root, paneId) : null;
  const tabFolders = listPanes(tab.root)
    .filter((p) => p.id !== paneId)
    .map(paneFolder)
    .filter((f): f is string => f !== null);
  return { focused: pane ? paneFolder(pane) : null, tabFolders };
}

function contextFor(tabId: string | null, paneId: string | null): FolderContext {
  const tab = tabId ? (residentWindowTabs().find((t) => t.id === tabId) ?? null) : null;
  return resolveFolderContext(inputOf(tab, paneId), projects(), readyWorktrees);
}

// ---------------------------------------------------------------------------
// 고르는 목록
// ---------------------------------------------------------------------------

let anchor = $state<{ tabId: string; paneId: string } | null>(null);
let open = $state(false);
/** 고른 대화를 새 탭에 연다(폰) — 아니면 연 타일 옆에 분할 */
let inNewTab = false;

export function folderConversationsVisible(): boolean {
  return open;
}

export function folderConversationsAnchor(): { tabId: string; paneId: string } | null {
  return anchor;
}

export function pickerContext(): FolderContext {
  return contextFor(anchor?.tabId ?? null, anchor?.paneId ?? null);
}

/** 앨범 줄을 거친 목록 — 프로듀서 대화는 저장소 폴더로 · 앨범 하나에 줄 하나(`convo-albums`) */
export function pickerLists(): FolderLists {
  return folderLists(albumConvosOf(conversationList()).list, pickerContext());
}

/** 열 때마다 목록을 다시 읽는다 — "밖에서 열림" 이 낡지 않게 */
export function openFolderConversations(at?: { tabId: string; paneId: string }, opts: { newTab?: boolean } = {}): void {
  inNewTab = opts.newTab === true;
  const tab = activeTab();
  const target = at ?? (tab ? { tabId: tab.id, paneId: paneOf(tab) } : null);
  if (!open) rememberFocusOrigin(FOCUS_KEY);
  anchor = target;
  open = true;
  const remote = pickerRemote();
  if (remote) ensureRemoteConversations(remote.alias);
  else ensureConversations();
}

/** 원격은 1분 캐시를 건너뛴다 */
export function refreshPicker(): void {
  const remote = pickerRemote();
  if (remote) void loadRemoteConversations(remote.alias, true);
  else ensureConversations();
}

/** 사람이 누른 연결 — 목록을 연 타일 옆에 셸 타일을 연다(끊긴 채 기다리는 타일이 있으면 그것을 붙인다). 창은 열린 채 목록이 채워진다 */
export async function connectFromPicker(): Promise<void> {
  const remote = pickerRemote();
  if (!remote) return;
  const { alias, folder } = remote;
  const did = await connectToRead(alias, anchor, () => {
    const host = lookupHost(alias);
    if (host) rememberTarget(host);
    const project = folder === null ? null : remoteProjectFor(projects(), alias, folder, remoteConversations(alias).home);
    return remoteReadPane(alias, folder, project, host?.meta?.scrollback);
  });
  // 원격 창 — 보여 줘야 붙는 타일이라 창이 가리면 안 된다
  if (did === "reveal") leavePicker();
}

/** 연결 중인 타일이 비밀번호 등을 묻는다 — 창을 닫고 그 타일로 포커스를 보낸다 */
export function yieldPickerToTile(alias: string): void {
  if (!open) return;
  leavePicker();
  focusConnectingTile(alias);
}

/** 닫되 포커스를 돌려주지 않는다 — 갈 곳은 부르는 쪽이 정한다 */
function leavePicker(): void {
  open = false;
  forgetFocusOrigin(FOCUS_KEY);
}

export function closeFolderConversations(): void {
  if (!open) return;
  open = false;
  returnFocus(FOCUS_KEY);
}

export function toggleFolderConversations(): void {
  if (open) closeFolderConversations();
  else openFolderConversations();
}

/** 닫으며 포커스를 돌려주지 않는다 — 갈 곳을 이 동작이 정한다. `into` 는 로컬만 */
export function openFromPicker(s: AgentConversation, mode: "resume" | "fork" | "chat", into?: string): void {
  const at = anchor;
  open = false;
  forgetFocusOrigin(FOCUS_KEY);
  openPicked(s, mode, at, inNewTab, into);
}

/** 앨범 줄 — 쉬는 채팅 타일이어도 갈아 끼우지 않고 옆에 선다(진행 칸이 함께 선다) */
export function openAlbumFromPicker(s: AgentConversation, row: AlbumRow): void {
  const at = anchor;
  open = false;
  forgetFocusOrigin(FOCUS_KEY);
  const tabbed = placeOf("resume", at, inNewTab, false) === "tab";
  void openAlbumRow(s, row, tabbed || !at ? { how: "tab" } : { how: "beside", at });
}

/** 목록 바닥 줄의 Enter 이름 — 지금 누르면 그 자리에 서는가 */
export function pickerResumesInPlace(mode: "resume" | "chat"): boolean {
  return placeOf(mode, anchor, inNewTab, false) === "inPlace";
}

/**
 * 자리는 누른 때에 정한다(`pickerPlace`) — 쉬는 채팅 타일에서 고른 재개는 그 자리(채팅 = 대화 갈아 끼우기 · 터미널 = 타일 바꾸기), 아니면 옆 · 폰은 새 탭.
 * 기록 보기 시트도 목록에서 왔으면 이 길을 탄다(`ConversationView.open`).
 */
function placeOf(mode: "resume" | "fork" | "chat", at: { tabId: string; paneId: string } | null, newTab: boolean, remoteConv: boolean) {
  const tab = at ? (residentWindowTabs().find((x) => x.id === at.tabId) ?? null) : null;
  const pane = tab && at ? findPane(tab.root, at.paneId) : null;
  const anchorChat = pane?.kind === "chat";
  return pickerPlace({ mode, newTab, remoteConv, anchorChat, idle: anchorChat && at !== null && chatTileIdleAt(at.paneId) });
}

function openPicked(
  s: AgentConversation,
  mode: "resume" | "fork" | "chat",
  at: { tabId: string; paneId: string } | null,
  newTab: boolean,
  into?: string,
): void {
  const place = placeOf(mode, at, newTab, isRemoteConversation(s));
  const where = at ?? undefined;
  if (place === "inPlace" && at) {
    if (mode === "chat") void openConversationInChat(s, at, "beside", swapChatTileConversation);
    else void openConversation(s, "resume", at, "replace", undefined, () => chatTileIdleAt(at.paneId));
    return;
  }
  const how = place === "tab" ? "tab" : "beside";
  if (mode === "chat") void openConversationInChat(s, where, how);
  else if (isRemoteConversation(s)) void openRemoteConversation(s, mode, where, how);
  else void openConversation(s, mode, where, how, into);
}

export function viewFromPicker(s: AgentConversation): void {
  const at = anchor;
  const newTab = inNewTab;
  closeFolderConversations();
  const how = newTab ? "tab" : "beside";
  void tick().then(() => viewConversation(s, at ?? undefined, how, (c, mode) => openPicked(c, mode, at, newTab)));
}
