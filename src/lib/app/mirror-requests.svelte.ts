import { Channel, invoke, isRemote } from "../ipc";
import { isMainWindow } from "$lib/app/window.svelte.js";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";
import { isDocDirty } from "$lib/app/doc-dirty.svelte.js";
import { confirmDbTxClose, hasOpenDbTx } from "$lib/app/db-tx";
import { confirmDbEditsClose } from "$lib/app/db-edits";
import { lendQueryAtMount, noteQueryTabs, queryLent } from "$lib/app/query.svelte.js";
import { confirmUnsavedClose } from "$lib/app/unsaved-docs";
import { confirmWorkingClose } from "$lib/app/working-tiles";
import { chatTileReplacementBusy } from "$lib/app/chat-tile-live.svelte.js";
import {
  aimLayoutPane, closePaneNow, closeTab, currentWorkspaceTabs, docNameOf,
  mergeTab, movePane, moveTileAt, openInNewTab, openPaneBeside, openPaneHere, openPaneInTab, openTab, openTabInWorkspace, promotePane, renameTab, resizeTileAt,
  reorderTabs, replaceTile, replaceTileWithTree, residentWindowTabs, setRemoteLayoutSink, splitPaneAt, tabOfPane,
  type RemoteLayoutResult,
} from "$lib/app/tabs.svelte.js";
import {
  closeOwnInstance, dropTakeExpects, expectQueryTiles, homeTabKey, homeTileKey, isOwnInstance, mirrorSource,
} from "$lib/app/mirror.svelte.js";
import { currentWorkspaceId, workspaceList } from "$lib/app/workspaces.svelte.js";
import { applyFileUiChange } from "$lib/app/panes.svelte.js";
import { applyTileSwitch } from "$lib/app/tile-switch.svelte.js";
import { isSwitchRefusal, SWITCH_REFUSAL_KEYS } from "$lib/chat-tile/switch";
import {
  findPane, hasSession, leafOf, listPanes, newStartPane, newTab, nextHistoryStreamId, type PaneNode, type PaneSpec, type QueryScript, type TabSpec,
} from "$lib/session";
import {
  anyWorkspace, findTabByKey, findTileByKey, homePane, isClosing, parseLayoutRequest, refusalOf, toWire, type LayoutRequest, type Refusal,
} from "$lib/mirror/request";
import type { MirrorNode } from "$lib/mirror/snapshot";

/**
 * 원격 창: 일하는 타일(`app/working-tiles`)이 든 닫기 · 원격 창 자신의 저장 안 한 문서가 든 닫기는 보내기 전에 여기서 묻는다(행동한 사람이 확인한다).
 * 쉬는 세션 타일은 묻지 않고 보낸다 — 메인 PC 와 같은 규칙.
 * 메인 PC 주 창: 원격 창이 들을 수 있는 이벤트가 아니라 GUI 가 주 창에만 여는 채널(`mirror_request_inbox`)로 받는다.
 * 닫기는 확인 창 없이 적용하되 저장 안 한 문서 · 열린 DB 트랜잭션이면 거절한다.
 */

// ---------------------------------------------------------------------------
// 원격 창 — 보내기
// ---------------------------------------------------------------------------

function refuseText(r: Refusal): string {
  return t(isSwitchRefusal(r) ? SWITCH_REFUSAL_KEYS[r] : `app.mirror.refuse.${r}`);
}

/** 메인 PC 쪽 저장 안 한 문서 · 열린 트랜잭션은 메인 PC 가 거절한다 — 여기서는 이 창의 것만 묻는다 */
async function confirmClose(req: Extract<LayoutRequest, { op: "closeTile" | "closeTabs" }>): Promise<boolean> {
  const panes =
    req.op === "closeTile"
      ? [req.tile]
      : residentWindowTabs()
          .filter((tab) => req.tabs.includes(tab.id))
          .flatMap((tab) => listPanes(tab.root).map((p) => p.id));
  const dirty = panes.filter(isDocDirty);
  if (dirty.length > 0 && !(await confirmUnsavedClose(dirty, docNameOf))) return false;
  // 가져온 쿼리 타일의 모은 셀 변경 · 열린 트랜잭션은 이 창의 것이다 — 메인 PC 의 타일이 닫히면 이 창의 연결도 닫힌다
  if (!(await confirmDbEditsClose(panes, docNameOf))) return false;
  if (!(await confirmDbTxClose(panes, docNameOf))) return false;
  // 일하는 중은 이 창 자신의 구독으로 안다 — 채팅 잎의 사건 · 에이전트 신호(`agent-signal`) · 붙은 터미널의 OSC 133. 메인 PC 는 다시 묻지 않는다
  return confirmWorkingClose(panes, docNameOf);
}

/** 조용히 실패한다(토글마다 안내가 쌓이지 않게) — 메인 PC 가 못 받으면 다음 거울 갱신에 되돌아간다(알고 받은 한계 · docs/log/2026-11-04-file-ui-keep.md) */
async function sendFileUi(req: Extract<LayoutRequest, { op: "fileUi" }>): Promise<boolean> {
  if (mirrorSource() !== "home") return false;
  const wire = toWire(req, { tile: homeTileKey, tab: homeTabKey });
  if (!wire) return false;
  return invoke("mirror_request", { request: wire }).then(() => true, () => false);
}

/** 새로 여는 쿼리 타일 수 — 그만큼 거울에 새로 나타난 쿼리 타일을 이 창이 가져온다(`mirror/take`) */
function queryTilesOpened(req: LayoutRequest): number {
  const count = (n: MirrorNode): number => (n.type === "leaf" ? (n.pane.kind === "query" ? 1 : 0) : count(n.a) + count(n.b));
  switch (req.op) {
    case "newTab":
      return req.root ? count(req.root) : req.pane?.kind === "query" ? 1 : 0;
    case "openPane":
    case "openBeside":
    case "replaceTile":
      return req.pane.kind === "query" ? 1 : 0;
    case "replaceTree":
      return count(req.root);
    default:
      return 0;
  }
}

/** 가져온 쿼리 타일의 탭 · 글을 메인 PC 에도 적는다 — 조용히 실패한다(`sendFileUi` 와 같은 결) */
export function sendQueryTabs(paneId: string, scripts: QueryScript[], active: number): void {
  if (!isRemote || mirrorSource() !== "home") return;
  const wire = toWire({ op: "queryTabs", tile: paneId, scripts, active }, { tile: homeTileKey, tab: homeTabKey });
  if (wire) void invoke("mirror_request", { request: wire }).catch(() => {});
}

async function sendLayout(req: LayoutRequest): Promise<RemoteLayoutResult> {
  if (req.op === "fileUi") return sendFileUi(req);
  const queries = queryTilesOpened(req);
  const expects = queries > 0 ? expectQueryTiles(queries) : [];
  const r = await sendLayoutNow(req);
  if (r === false) dropTakeExpects(expects);
  return r;
}

async function sendLayoutNow(req: LayoutRequest): Promise<RemoteLayoutResult> {
  // 원격에서 따로 연 제 타일 — 메인 PC 에는 없는 타일이라 원격 혼자 닫는다.
  if (req.op === "closeTile" && isOwnInstance(req.tile)) {
    closeOwnInstance(req.tile);
    return true;
  }
  if (mirrorSource() !== "home") {
    showNotice(refuseText("no-home"));
    return false;
  }
  const wire = toWire(req, { tile: homeTileKey, tab: homeTabKey });
  if (!wire) {
    showNotice(refuseText("missing"));
    return false;
  }
  if (isClosing(req) && !(await confirmClose(req))) return false;
  try {
    await invoke("mirror_request", { request: wire });
    return true;
  } catch (e) {
    const r = refusalOf(e);
    showNotice(r ? refuseText(r) : t("app.mirror.refuse.other", { error: t("app.error.unknown") }));
    return r === null || r === "timeout" ? null : false;
  }
}

export function startRemoteLayoutRequests(): void {
  if (!isRemote) return;
  setRemoteLayoutSink(sendLayout);
}

// ---------------------------------------------------------------------------
// 메인 PC 주 창 — 받아 적용하기
// ---------------------------------------------------------------------------

const fail = (r: Refusal): string => `[mirror-${r}]`;

function tabById(id: string): TabSpec | null {
  return residentWindowTabs().find((tab) => tab.id === id) ?? null;
}

/**
 * 거절 글자 `[mirror-<사유>]` 는 원격이 사람 말로 바꾼다. 대상 조작은 상주 탭 전체에서 찾고 두 대상은 같은 워크스페이스 안에서만 잇는다.
 */
export function applyLayoutRequest(req: LayoutRequest, device: string): string | null | Promise<string | null> {
  const tabs = currentWorkspaceTabs();
  const everywhere = residentWindowTabs();
  const scope = anyWorkspace(req) ? everywhere : tabs;
  const tile = (key: string) => findTileByKey(scope, key);
  const tab = (key: string) => findTabByKey(scope, key);
  const sameWorkspace = (a: string, b: string): boolean => tabById(a)?.workspaceId === tabById(b)?.workspaceId;
  const fresh = (p: PaneSpec): PaneSpec => {
    const pane = homePane(p, newStartPane().id, (key) => tile(key)?.paneId ?? null);
    // 터미널은 이 창이 새 스트림 열쇠를 단다 — 없으면 스트림이 메인 PC 의 pane id 가 되어 원격(다른 id)이 시청할 열쇠를 모른다.
    if (hasSession(pane.kind)) pane.historyStreamId = nextHistoryStreamId();
    if (pane.kind === "query") lendQueryAtMount(pane.id);
    return pane;
  };
  const freshTree = (node: PaneNode): PaneNode => node.type === "leaf"
    ? leafOf(fresh(node.pane))
    : { ...node, a: freshTree(node.a), b: freshTree(node.b) };
  switch (req.op) {
    case "newTab": {
      const workspace = req.workspace;
      const hidden = workspace !== undefined && workspace !== currentWorkspaceId();
      // 프로젝트 표식 없이 온 제목은 탭 템플릿 이름이다 — 고정 제목으로 적으면 화면이 보지 않는다
      const named = !!req.title && !req.projectId && !req.projectFolder?.trim();
      if (req.pane && !hidden) {
        const pane = fresh(req.pane);
        openInNewTab(pane, named ? undefined : req.title, req.projectFolder, req.projectId);
        const opened = named ? tabOfPane(pane.id) : null;
        if (opened) opened.name = req.title;
        return null;
      }
      const t0 = newTab();
      if (named) t0.name = req.title;
      else if (req.title) t0.title = req.title;
      const root = req.root ? freshTree(req.root) : req.pane ? leafOf(fresh(req.pane)) : null;
      if (root) {
        t0.root = root;
        if (req.title && !named) t0.pinnedTitle = req.title;
        if (req.projectId) t0.projectId = req.projectId;
        if (req.projectFolder?.trim()) t0.projectFolder = req.projectFolder.trim();
      }
      if (hidden) {
        if (openTabInWorkspace(workspace, t0)) return null;
        return workspaceList().some((w) => w.id === workspace) ? fail("cold") : fail("missing");
      }
      openTab(t0);
      return null;
    }
    case "openPane": {
      if (req.tab === undefined) {
        openPaneHere(fresh(req.pane), req.title, req.projectId);
        return null;
      }
      const id = tab(req.tab);
      if (!id) return fail("missing");
      const near = req.near !== undefined ? tile(req.near) : null;
      openPaneInTab(id, fresh(req.pane), near?.tabId === id ? near.paneId : undefined, req.title, req.projectId);
      return null;
    }
    case "openBeside": {
      const at = tile(req.tile);
      if (!at) return fail("missing");
      return openPaneBeside(at.tabId, at.paneId, fresh(req.pane), req.dir, true, req.side) ? null : fail("missing");
    }
    case "replaceTile": {
      const at = tile(req.tile);
      if (!at) return fail("missing");
      return replaceTile(at.tabId, at.paneId, fresh(req.pane), req.title) ? null : fail("unsaved");
    }
    case "replaceTree": {
      const at = tile(req.tile);
      if (!at) return fail("missing");
      return replaceTileWithTree(at.tabId, at.paneId, freshTree(req.root), req.loneName) ? null : fail("unsaved");
    }
    case "replaceChat": {
      const at = tile(req.tile);
      const spec = at ? tabById(at.tabId) : null;
      const pane = at && spec ? findPane(spec.root, at.paneId) : null;
      if (pane?.kind !== "chat" || pane.chat?.chatId !== req.expectedChatId) return fail("missing");
      if (chatTileReplacementBusy(req.expectedChatId, req.chat.conv !== undefined)) return fail("busy");
      if (everywhere.some((t) => listPanes(t.root).some((p) => p.chat?.chatId === req.chat.chatId))) return fail("busy");
      // 숨은 워크스페이스도 잎이 마운트돼 있다. 옛 항목 닫기는 잎에 맡기고 이 창의 입력 칸은 겨누지 않는다.
      pane.chat = req.chat;
      return null;
    }
    case "switchTile": {
      const at = tile(req.tile);
      const spec = at ? tabById(at.tabId) : null;
      const pane = at && spec ? findPane(spec.root, at.paneId) : null;
      if (!pane) return fail("missing");
      return applyTileSwitch(pane, req).then((failure) => failure ? fail(failure.reason) : null);
    }
    case "split":
    case "tmuxTile": {
      const at = tile(req.tile);
      const spec = at ? tabById(at.tabId) : null;
      const src = at && spec ? findPane(spec.root, at.paneId) : null;
      if (!at || !spec || !src) return fail("missing");
      if (src.kind === "start") return fail("start");
      // 분할은 같은 종류를 복제한다 — 브라우저 타일은 주소가 따라가므로 막는다(원격 창은 빈 브라우저 타일만 연다 · `mirror/request.ts` 의 `paneShape`)
      if (src.kind === "web") return fail("invalid");
      aimLayoutPane(spec, at.paneId);
      if (req.op === "tmuxTile") {
        const name = req.name;
        splitPaneAt(spec, at.paneId, undefined, (fresh) => {
          if (name !== null) fresh.tmux = name;
        });
      } else splitPaneAt(spec, at.paneId, req.dir);
      return null;
    }
    case "closeTile": {
      const at = tile(req.tile);
      if (!at) return fail("missing");
      if (isDocDirty(at.paneId)) return fail("unsaved");
      if (hasOpenDbTx(at.paneId)) return fail("dbtx");
      // 일하는 타일은 원격 창이 물었다 — `closePaneIn` 은 메인 PC 화면에 확인 창을 띄운다
      closePaneNow(at.tabId, at.paneId);
      showNotice(t("app.mirror.closedTile", { device: device || t("app.mirror.someDevice") }));
      return null;
    }
    case "closeTabs": {
      const ids = req.tabs.map(tab).filter((id): id is string => id !== null);
      if (ids.length === 0) return fail("missing");
      const panes = ids.flatMap((id) => {
        const spec = tabById(id);
        return spec ? listPanes(spec.root).map((p) => p.id) : [];
      });
      if (panes.some(isDocDirty)) return fail("unsaved");
      if (panes.some(hasOpenDbTx)) return fail("dbtx");
      for (const id of ids) closeTab(id);
      showNotice(t("app.mirror.closedTabs", { device: device || t("app.mirror.someDevice"), count: ids.length }));
      return null;
    }
    case "renameTab": {
      const id = tab(req.tab);
      if (!id) return fail("missing");
      renameTab(id, req.name);
      return null;
    }
    case "reorderTab": {
      const id = tab(req.tab);
      const before = req.before === null ? null : tab(req.before);
      if (!id || (req.before !== null && !before)) return fail("missing");
      if (before && !sameWorkspace(id, before)) return fail("elsewhere");
      reorderTabs(id, before);
      return null;
    }
    case "moveTile": {
      const from = tile(req.tile);
      const to = tile(req.target);
      if (!from || !to) return fail("missing");
      if (!sameWorkspace(from.tabId, to.tabId)) return fail("elsewhere");
      movePane(from.paneId, to.paneId, req.dir, req.side, { stay: req.stay === true });
      return null;
    }
    case "promoteTile": {
      const from = tile(req.tile);
      const before = req.before === null ? null : tab(req.before);
      if (!from || (req.before !== null && !before)) return fail("missing");
      if (before && !sameWorkspace(from.tabId, before)) return fail("elsewhere");
      promotePane(from.paneId, before, tabById(from.tabId)?.workspaceId);
      return null;
    }
    case "mergeTab": {
      const id = tab(req.tab);
      const to = tile(req.target);
      if (!id || !to) return fail("missing");
      if (!sameWorkspace(id, to.tabId)) return fail("elsewhere");
      mergeTab(id, to.paneId, req.dir, req.side);
      return null;
    }
    case "swapTile":
    case "expandTile": {
      const at = tile(req.tile);
      const spec = at ? tabById(at.tabId) : null;
      if (!at || !spec) return fail("missing");
      aimLayoutPane(spec, at.paneId);
      if (req.op === "swapTile") moveTileAt(spec, at.paneId, req.dir);
      else resizeTileAt(spec, at.paneId, req.dir);
      return null;
    }
    case "fileUi": {
      const at = tile(req.tile);
      if (!at) return fail("missing");
      // 적기만 한다 — 마지막 값(`app/file-ui-last`)은 기기별이라 원격의 고름이 이 창의 새 타일을 바꾸지 않는다
      const { op: _op, tile: _tile, ...change } = req;
      return applyFileUiChange(at.paneId, change) ? null : fail("missing");
    }
    case "queryTabs": {
      const at = tile(req.tile);
      if (!at) return fail("missing");
      // 이 창이 쥔 타일이면 적지 않는다 — 낡은 원격 창의 글이 지금 쓰는 글을 덮지 않게
      if (queryLent(at.paneId)) noteQueryTabs(at.paneId, req.scripts, req.active);
      return null;
    }
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function handle(msg: unknown): Promise<void> {
  if (!isObj(msg) || typeof msg.id !== "number") return;
  // GUI가 producer_tile_album 재확인 뒤에만 붙이는 바깥 칸이다. ALLOW인 msg.request로는 시작할 수 없다.
  if (isObj(msg.album)) {
    const input = msg.album;
    let album;
    let error = null;
    try {
      const { startMirroredAlbum } = await import("./album-tile.svelte.js");
      if (typeof input.tile !== "string" || typeof input.text !== "string" || typeof input.clientId !== "string"
        || !Array.isArray(input.mentions) || !input.mentions.every((m) => typeof m === "string")) throw new Error("[mirror-invalid]");
      album = await startMirroredAlbum({ ...input, tile: input.tile, text: input.text, clientId: input.clientId, mentions: input.mentions });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await invoke("mirror_respond", { id: msg.id, error, album }).catch(() => {});
    return;
  }
  const device = typeof msg.device === "string" ? msg.device : "";
  const req = parseLayoutRequest(msg.request);
  let error: string | null;
  try {
    error = req ? await applyLayoutRequest(req, device) : fail("invalid");
  } catch (e) {
    console.warn("[aynx] 원격 배치 요청을 적용하지 못했습니다:", e);
    error = fail("invalid");
  }
  await invoke("mirror_respond", { id: msg.id, error }).catch(() => {});
}

export async function startMirrorRequests(): Promise<void> {
  if (!isMainWindow) return;
  const channel = new Channel<unknown>();
  channel.onmessage = (msg) => void handle(msg);
  await invoke("mirror_request_inbox", { channel }).catch((e: unknown) => {
    console.warn("[aynx] 원격 배치 요청 채널을 열지 못했습니다:", e);
  });
}
