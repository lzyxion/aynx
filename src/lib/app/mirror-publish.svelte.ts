import { untrack } from "svelte";
import { invoke } from "../ipc";
import { isMainWindow } from "$lib/app/window.svelte.js";
import { activeTabId, paneOf, residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { currentWorkspace, workspaceList, type RuntimeWorkspace } from "$lib/app/workspaces.svelte.js";
import { confirmedAgentLinkOf } from "$lib/app/agent-sessions.svelte.js";
import { agentKindOf, agentStatusOf, agentTurnBusy } from "$lib/app/agent-status.svelte.js";
import { chatTileReplacementBusy } from "$lib/app/chat-tile-live.svelte.js";
import { localReportedFolder, reportedCwd } from "$lib/app/pane-cwd.svelte.js";
import { chatTileStatusOf } from "$lib/app/chat-tile-status.svelte.js";
import { localHomeDir } from "$lib/app/local-home.svelte.js";
import { mirrorWaitingForChat } from "$lib/app/tile-switch.svelte.js";
import { chatTileFolder, chipFolder } from "$lib/pane-chips";
import { knownProjectFolders, registeredPlace } from "$lib/app/project-locations.svelte.js";
import { restoreRecentOpens } from "$lib/app/recent-worktrees.svelte.js";
import { buildSnapshot, type MirrorWorkspace, type PaneView } from "$lib/mirror/snapshot";
import { startBoardSnapshot } from "$lib/start-widgets.svelte.js";
import { favorites } from "$lib/favorites.svelte.js";
import { listPanes, type PaneSpec, type TabSpec } from "$lib/session";

/** 주 창만 올린다(GUI 도 `main` 말고는 거절한다) · 워크스페이스가 서기 전에는 빈 화면을 원격에 비추지 않게 올리지 않는다 */

/** 디바운스(ms) — 분할선을 끄는 동안 비율이 초당 수십 번 바뀐다 */
export const MIRROR_PUBLISH_DEBOUNCE_MS = 100;

let lastSent = "";

export function scheduleMirrorPublish(): (() => void) | undefined {
  // 닫기에 실패하면 옛 채팅으로 되돌린다. 그사이 원격 창은 옛 스냅숏을 유지한다.
  if (!isMainWindow || mirrorWaitingForChat()) return;
  const workspace = currentWorkspace();
  if (!workspace) return;
  const tabs = residentWindowTabs();
  const active = activeTabId();
  const tabOfPane = new Map(tabs.flatMap((tab) => listPanes(tab.root).map((p) => [p.id, tab] as const)));
  // 워크트리 목록을 아직 안 읽었어도 최근 연 워크트리의 자리는 안다 — 다시 시작한 뒤에는 무언가를 열기 전까지 비어 있다
  untrack(restoreRecentOpens);
  const folders = knownProjectFolders();
  const snapshot = buildSnapshot({
    source: "home",
    workspace: { id: workspace.id, name: workspace.name },
    workspaces: workspaceList().map((w) => workspaceRow(w, w.id === workspace.id ? active : null, tabs)),
    tabs: tabs.filter((tab) => workspaceList().some((w) => w.id === tab.workspaceId && w.materialized)),
    activeTabId: activeTabId(),
    focusOf: (tab) => paneOf(tab),
    agentLinkOf: confirmedAgentLinkOf,
    viewOf: (pane) => {
      const view = mirrorPaneView(pane);
      const place = view && registeredPlace(pane, tabOfPane.get(pane.id), folders);
      return place ? { ...view, place } : view;
    },
    startBoard: startBoardSnapshot(),
    favorites: favorites(),
  });
  const json = JSON.stringify(snapshot);
  if (json === lastSent) return;
  const timer = setTimeout(() => {
    lastSent = json;
    void invoke("mirror_publish", { snapshot: JSON.parse(json) }).catch((e: unknown) => {
      lastSent = "";
      console.warn("[aynx] 화면 배치를 원격에 알리지 못했습니다:", e);
    });
  }, MIRROR_PUBLISH_DEBOUNCE_MS);
  return () => clearTimeout(timer);
}

function workspaceRow(w: RuntimeWorkspace, currentActive: string | null, tabs: readonly TabSpec[]): MirrorWorkspace {
  const row: MirrorWorkspace = { id: w.id, name: w.name, activeTabId: null };
  if (w.icon) row.icon = w.icon;
  if (w.color) row.color = w.color;
  if (!w.materialized) {
    row.cold = true;
    row.tabCount = w.savedTabs.filter((tab) => tab.placement.kind === "main").length;
    return row;
  }
  const own = tabs.filter((tab) => tab.workspaceId === w.id);
  row.activeTabId =
    currentActive ?? own.find((tab) => tab.tabKey !== undefined && tab.tabKey === w.lastActive.tabKey)?.id ?? own[0]?.id ?? null;
  return row;
}

/** 원격 창으로 나간다 — 두 모양 모두 AI 이름 · 상태 · 전환 가능 여부 · 폴더만 싣는다. */
export function mirrorPaneView(pane: PaneSpec): PaneView | null {
  if (pane.kind === "chat" && pane.chat) {
    const view: PaneView = { ai: pane.chat.cli };
    const agent = chatTileStatusOf(pane.id);
    if (agent) view.agent = agent;
    if (chatTileReplacementBusy(pane.chat.chatId, true)) view.switchBusy = true;
    const folder = chatTileFolder(pane.chat.cwd, pane.chat.cwd.trim() ? null : localHomeDir());
    if (folder) view.folder = folder;
    return view;
  }
  if (pane.kind !== "local" && pane.kind !== "ssh") return null;
  const ai = agentKindOf(pane);
  const view: PaneView = {};
  if (ai === "claude" || ai === "codex" || ai === "agy") view.ai = ai;
  const agent = agentStatusOf(pane);
  if (agent) view.agent = agent;
  if (pane.kind === "local" && agentTurnBusy(pane.id)) view.switchBusy = true;
  const folder = chipFolder({
    reported: pane.kind === "local" ? localReportedFolder(pane) : reportedCwd(pane.id),
    start: pane.cwd,
    tmux: pane.kind === "ssh" && !!pane.tmux,
  });
  if (folder) view.folder = folder;
  return view;
}
