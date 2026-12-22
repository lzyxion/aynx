// 타일 안 스웜 — 채팅 타일 `/swarm` 을 그 자리 조정자로 바꾸고 같은 탭 오른쪽에 진행 칸을 연다.
// 스웜을 여는 것은 사람 op `producer_tile_album` 하나다(이 모듈은 Run 을 짓지 않는다). 출발 채팅 타일은 서버가 이미 닫았으니
// 여기서는 `chat_tile_close` 를 다시 보내지 않고 잎 · 구독만 걷는다(`chatTileClosedByServer`). 실패면 타일 · 글은 그대로다.
import { tick } from "svelte";
import { artistList, artistsSeed } from "$lib/orchestration/api";
import { producerTileAlbum, type TileAlbumInput, type TileAlbumResult } from "$lib/orchestration/producer-api";
import { parseAlbumSlash, seedNames, tileAlbumFailure } from "$lib/orchestration/album-slash";
import { modeWord } from "$lib/orchestration/in-tile";
import { leafOf, listAiClis, newChatTilePane, newProducerPane, newRunPane, newTab, listPanes, type ChatTileSpec, type PaneSpec } from "$lib/session";
import { t } from "$lib/i18n/i18n.svelte.js";
import { invoke, isRemote } from "$lib/ipc";
import { veilVisible } from "./veil.svelte.js";
import { showNotice } from "./notice";
import { chatTileClosedByServer, closeChatTileEntry } from "./chat-tile-live.svelte.js";
import { fillProducer, rememberAlbumFirst } from "./producer-chat.svelte.js";
import {
  activeTab, addTabBehind, aimLayoutPane, findPaneAnywhere, focusedPane, focusTile,
  openInNewTab, openPaneBeside, replaceTile, residentWindowTabs, tabOfPane,
} from "./tabs.svelte.js";
import { currentWorkspaceId } from "./workspaces.svelte.js";
import { applyTileSwitch } from "./tile-switch.svelte.js";
import { SWITCH_REFUSAL_KEYS } from "$lib/chat-tile/switch";
import { ALBUM_SLASH, fillComposerWhenReady } from "./album-start.svelte.js";
import { forkChatTile, freshChatTile, resumeProducerChat, type ChatTileKeep } from "./agent-sessions.svelte.js";
import { producerCliOf, type ProducerCli } from "$lib/orchestration/config";
import { agentKindOf } from "./agent-status.svelte.js";
import { backPick } from "$lib/orchestration/orch-tab";
import { CHAIN_MAX, chainConvs } from "$lib/orchestration/producer-history";
import type { AlbumSegment } from "$lib/session/spec";
import { lastProducerOf } from "./producer-record";
import { runSummaryOf } from "./orch-pulse.svelte.js";

/** 같은 타일 · 같은 글의 다시 보내기는 같은 clientId — 서버가 첫 결과를 돌려준다(두 번 열지 않는다) */
const pendingIds = new Map<string, { text: string; clientId: string }>();
const starting = new Set<string>();

export function clientIdFor(chat: string, text: string, fresh: () => string = () => crypto.randomUUID()): string {
  const prev = pendingIds.get(chat);
  if (prev && prev.text === text) return prev.clientId;
  const clientId = fresh();
  pendingIds.set(chat, { text, clientId });
  return clientId;
}

export function albumStarting(chat: string): boolean {
  return starting.has(chat);
}

export interface AlbumTileSource {
  host?: ChatTileSpec["host"] | null;
  paneId: string;
  chat: string;
  cli: string;
  model: string;
  effort: string;
}

/** 원격 요청도 메인 PC에서만 배치한다. 기다리다 출발 탭이 닫히면 시작할 때의 워크스페이스에 연다. */
function placeAlbum(
  src: AlbumTileSource, res: TileAlbumResult, goal: string, clientId: string,
  { workspaceId, mirrored }: { workspaceId: string | undefined; mirrored: boolean },
): void {
  const cli = producerCliOf(src.cli);
  const target = { chat: res.chat, cli, model: src.model, effort: src.effort, studio: res.repo, conv: null, adoptRun: res.runId } as const;
  rememberAlbumFirst({ ...target }, clientId, goal, res.sent);
  let tab = tabOfPane(src.paneId);
  const active = mirrored ? activeTab() : null;
  // replaceTile은 새 잎을 선택한다. 메인 PC에서 쓰던 옆 타일이 있다면 선택을 유지한다.
  const focused = active && active.id === tab?.id ? focusedPane() : null;
  const current = findPaneAnywhere(src.paneId);
  const old = current?.chat?.chatId === src.chat ? current : null;
  const permMode = old?.kind === "chat" ? old.chat?.permMode : undefined;
  // 출발 대화 — 서버 스냅숏(`forkFrom`)이 오면 잎이 다시 맞춘다(`ProducerLeaf`)
  const fromConv = old?.kind === "chat" ? old.chat?.conv : undefined;
  const earlier = old?.kind === "chat" ? chainConvs(old.chat?.history ?? [], fromConv ?? null) : [];
  const albums = old?.kind === "chat" ? (old.chat?.albums ?? []) : [];
  const leaf = newProducerPane({ chatId: res.chat, cli, model: src.model, effort: src.effort, studio: res.repo, opened: true, runId: res.runId,
    ...(permMode ? { permMode } : {}), ...(fromConv ? { forkFrom: { agent: cli, conv: fromConv } } : {}), ...(earlier.length > 0 ? { history: earlier } : {}),
    ...(albums.length > 0 ? { albums: [...albums] } : {}) });
  const freshKey = leaf.tileKey;
  if (old?.tileKey) leaf.tileKey = old.tileKey;
  if (!tab || !old || !replaceTile(tab.id, src.paneId, leaf, undefined, { keepZoom: true, sameTile: true })) {
    // 서버가 시작하는 사이 출발 자리가 사라졌어도 새 대화를 덮거나 조정자를 잃지 않는다.
    leaf.tileKey = freshKey;
    const workspace = tab?.workspaceId ?? workspaceId;
    // 같은 워크스페이스에서 openInNewTab은 새 탭을 선택한다. 원격 요청이면 뒤에만 추가한다.
    tab = null;
    if (!mirrored || (workspace && workspace !== currentWorkspaceId())) {
      openInNewTab(leaf, undefined, undefined, undefined, workspace);
      tab = tabOfPane(leaf.id);
    }
    if (mirrored && !tab) {
      // 기다리다 워크스페이스까지 삭제된 경우도 현재 탭을 가리지 않는다.
      addTabBehind({ ...newTab(), root: leafOf(leaf) }, null);
      tab = tabOfPane(leaf.id);
    }
    if (!tab) {
      showNotice(t("orch.inTile.placeFailed"));
      return;
    }
  }
  // 진행 칸은 활성화하지 않는다. aimLayoutPane도 현재 워크스페이스의 다른 탭을 선택하므로 그 경우는 건너뛴다.
  openPaneBeside(tab.id, leaf.id, newRunPane(res.runId), "row", false);
  if (!mirrored) focusTile(tab.id, leaf.id);
  else if (tab.workspaceId !== currentWorkspaceId() || active?.id === tab.id) {
    aimLayoutPane(tab, focused && focused.id !== src.paneId ? focused.id : leaf.id);
  }
}

/** 재확인 거절에는 이유 코드가 없다. 모달의 취소와 polyfill.js의 429 문구 전체가 맞을 때만 허용한다. */
function reauthNotice(error: unknown): string | null {
  if (typeof error !== "string") return null;
  const cancelled = t("app.remoteReauth.cancelled");
  if (error === cancelled) return cancelled;
  const seconds = error.match(/\d+/)?.[0];
  if (!seconds) return null;
  const limited = t("orch.inTile.fail.reauthLimited", { s: seconds });
  return error === limited ? limited : null;
}

/**
 * 입력 칸 `/swarm <목표> [@워커…]` 보내기. 돌려주는 글 = 입력 칸 아래 안내(실패 · 빈 목표) · `null` = 열었다(그 자리가 바뀐다).
 * 워커가 0명이면 먼저 기본 둘을 화면 언어 이름으로 만든다.
 */
export async function albumFromChatTile(src: AlbumTileSource, text: string): Promise<string | null> {
  if (src.host) return t("orch.inTile.fail.remote-not-supported");
  if (starting.has(src.chat)) return null;
  starting.add(src.chat);
  try {
    const workspaceId = isRemote ? undefined : tabOfPane(src.paneId)?.workspaceId;
    let artists = await artistList().catch(() => null);
    if (artists !== null && artists.length === 0) {
      try {
        artists = await artistsSeed(seedNames(t));
      } catch (e) {
        if (!String(e).includes("[already-has-artists]")) {
          const f = tileAlbumFailure(e);
          if (f.code === "server-outdated") return t("orch.producer.err.outdated");
          if (isRemote && f.key === "orch.inTile.fail.unknown") return t("orch.inTile.fail.remote");
          return t(f.key, { name: f.detail, detail: f.detail });
        }
        artists = await artistList().catch(() => []);
      }
    }
    const { goal, mentions } = parseAlbumSlash(text, (artists ?? []).map((a) => a.name));
    if (goal === "") return t("orch.inTile.fail.emptyGoal");
    const clientId = clientIdFor(src.chat, text);
    let res: TileAlbumResult;
    try {
      res = await producerTileAlbum({ tile: src.chat, clientId, text: goal, mentions });
    } catch (e) {
      const f = tileAlbumFailure(e);
      if (f.code === "server-outdated") return t("orch.producer.err.outdated");
      if (isRemote) {
        switch (f.code) {
          case null: return reauthNotice(e) ?? t("orch.inTile.fail.remote");
          case "album-failed": return t("orch.inTile.fail.start");
          case "conversation-folder-missing": return t("pane.chatTile.err.folderMissing");
          case "conversation-not-found": return t("pane.chatTile.err.convNotFound");
          case "bad-args": return t("orch.reason.invalid-argument");
          case "mirror-locked": return t("orch.inTile.fail.locked");
          case "mirror-no-home": return t("orch.inTile.fail.home");
          case "mirror-missing": return t("app.mirror.refuse.missing");
          case "mirror-timeout": return t("orch.inTile.fail.timeout");
          case "mirror-rate": return t("app.mirror.refuse.rate");
          case "mirror-busy": return t("app.mirror.refuse.busy");
        }
        if (f.key === "orch.inTile.fail.unknown") return t("orch.inTile.fail.remote");
      }
      return t(f.key, { name: f.detail, detail: f.detail });
    }
    pendingIds.delete(src.chat);
    if (!isRemote) {
      chatTileClosedByServer(src.chat);
      placeAlbum(src, res, goal, clientId, { workspaceId, mirrored: false });
    }
    // 입력 칸 채우기는 DOM 포커스도 옮긴다. 목표는 보낸 창에서만 복구한다.
    if (!res.sent) {
      fillProducer(res.chat, goal);
      showNotice(t("orch.new.notSent"));
    }
    if (res.fullNotCarried) showNotice(t("orch.inTile.fullNotCarried", { mode: modeWord(producerCliOf(src.cli), res.mode) }));
    return null;
  } finally {
    starting.delete(src.chat);
  }
}

/** REAUTH를 마친 GUI 전용 요청. 원격 창의 언어를 포함한 원래 입력을 그대로 넘긴다. */
export async function startMirroredAlbum(input: TileAlbumInput): Promise<TileAlbumResult> {
  if (isRemote) throw new Error("[mirror-no-home]");
  if (veilVisible()) throw new Error("[mirror-locked]");
  const pane = residentWindowTabs().flatMap((tab) => listPanes(tab.root))
    .find((p) => p.kind === "chat" && p.chat?.chatId === input.tile);
  const chat = pane?.chat;
  if (!pane || !chat) throw new Error("[mirror-missing]");
  if (chat.host) throw new Error("[remote-not-supported]");
  if (starting.has(input.tile)) throw new Error("[tile-busy]");
  starting.add(input.tile);
  try {
    const src = { paneId: pane.id, chat: chat.chatId, cli: chat.cli, model: chat.model, effort: chat.effort };
    const workspaceId = tabOfPane(pane.id)?.workspaceId;
    const result = await invoke<TileAlbumResult>("producer_tile_album", { input, mirrored: true });
    chatTileClosedByServer(input.tile);
    placeAlbum(src, result, input.text, input.clientId, { workspaceId, mirrored: true });
    // 원격 창은 이미 시간 초과로 기다림을 끝냈을 수 있다. 주 창에는 포커스를 옮기지 않고 알림만 띄운다.
    if (!result.sent) showNotice(t("orch.new.notSent"));
    return result;
  } finally {
    starting.delete(input.tile);
  }
}

/** 로컬 Claude · Codex AI 터미널 타일 — [스웜으로 맡기기]가 보이는 조건(전환 자체의 판정은 `tile-switch`) */
export function canHandAlbum(pane: PaneSpec): boolean {
  if (isRemote || pane.kind !== "local") return false;
  const cli = agentKindOf(pane);
  if (cli !== "claude" && cli !== "codex") return false;
  return tabOfPane(pane.id) !== null;
}

/** 채팅 모양으로 바꾼 뒤 입력 칸에 `/swarm ` 을 채우고 멈춘다 — 보내기는 사람 */
export async function handAlbum(pane: PaneSpec): Promise<void> {
  const tab = tabOfPane(pane.id);
  const key = pane.tileKey ?? null;
  const before = new Set(tab ? listPanes(tab.root).map((p) => p.id) : []);
  const failure = await applyTileSwitch(pane);
  if (failure) {
    showNotice(failure.detail || t(SWITCH_REFUSAL_KEYS[failure.reason]));
    return;
  }
  const at = tab ? residentWindowTabs().find((x) => x.id === tab.id) : null;
  const next = at ? listPanes(at.root).find((p) => p.kind === "chat" && !before.has(p.id) && (key === null || p.tileKey === key)) : null;
  if (!next) return;
  // 얼굴이 서야 입력 칸 문이 적힌다 — 몇 프레임 기다린다
  await fillComposerWhenReady(next.id, ALBUM_SLASH);
}

/**
 * 명령 팔레트 [스웜 시작 (/swarm)] — 포커스된 로컬 채팅 타일에 `/swarm ` 을 채워 워커 칩 바를 연다.
 * 원격 창은 현재 탭의 기존 채팅만 쓴다. 메인 PC 창은 AI 터미널 전환과 새 채팅 열기도 한다.
 */
export async function startSwarmFromPalette(): Promise<void> {
  const focused = focusedPane();
  if (focused?.kind === "chat" && !focused.chat?.host) {
    await fillComposerWhenReady(focused.id, ALBUM_SLASH);
    return;
  }
  if (focused && canHandAlbum(focused)) {
    await handAlbum(focused);
    return;
  }
  const tab = activeTab();
  const siblingChat = tab ? listPanes(tab.root).find((p) => p.kind === "chat" && !p.chat?.host) : null;
  if (tab && siblingChat) {
    focusTile(tab.id, siblingChat.id);
    await fillComposerWhenReady(siblingChat.id, ALBUM_SLASH);
    return;
  }
  if (isRemote) return;
  const clis = await listAiClis().catch(() => []);
  const pick = (["claude", "codex", "agy"] as const).find((id) => clis.some((c) => c.id === id && c.installed)) ?? "claude";
  const folder = tab?.projectFolder?.trim() || null;
  try {
    const spec = await freshChatTile(pick as ChatTileSpec["cli"], folder, { model: "", effort: "", permMode: null });
    const pane = newChatTilePane(spec);
    openInNewTab(pane, undefined, folder ?? undefined);
    await fillComposerWhenReady(pane.id, ALBUM_SLASH);
  } catch (e) {
    showNotice(String(e));
  }
}

/**
 * 끝난 스웜의 조정자 대화 — 이 기기가 아는 것. 대화 id 를 모르면 `null`.
 * `cwd` 는 저장소 — 잎에 적힌 값, 없으면 Run 요약의 저장소. 조정자 대화의 기록 폴더는 서버 임시 자리라(서버가 다시 뜨면 없다) 서버가 이 값을 쓴다.
 */
export function producerConvOf(
  pane: PaneSpec,
  now = Date.now(),
): { cli: ProducerCli; conv: string; cwd: string; keep: ChatTileKeep; history: string[]; albums: AlbumSegment[] } | null {
  const p = pane.producer;
  if (!p) return null;
  const cli = producerCliOf(p.cli);
  const conv = p.conv ?? (p.runId ? lastProducerOf(p.runId)?.conv : undefined);
  const sum = runSummaryOf(p.runId);
  const cwd = p.studio || sum?.repo || "";
  if (!conv) return null;
  // 돌아온 타일이 그 구간을 조정자 꼴로 그린다 — 시각 있는 기록은 스웜 시작 ~ 지금(돌아간 뒤의 새 턴은 일반 채팅 꼴)
  const seg: AlbumSegment[] = p.runId ? [{ runId: p.runId, chat: p.chatId, conv, ...(sum ? { from: sum.createdAt } : {}), until: now }] : [];
  const albums = [...(p.albums ?? []).filter((a) => a.runId !== p.runId), ...seg].slice(-CHAIN_MAX);
  // 돌아온 타일이 화면에 잇는 사슬 — 조정자 대화 · 출발 대화 · 그 앞(agy 는 갈라 온 대화가 앞 기록을 담지 않는다)
  return { cli, conv, cwd, keep: backPick(p, cli), history: chainConvs([conv, p.forkFrom?.conv, ...(p.history ?? [])], null), albums };
}

/** 스웜 뒤 채팅으로 바꾸기의 결과 — `busy` 는 서버가 아직 조정자 대화를 쥔다(프로세스가 턴을 마치는 중 · 부르는 쪽이 다시) */
export type AfterAlbum = "done" | "busy" | "gone" | "failed";

/**
 * 스웜이 끝난 자리를 같은 자리 채팅 타일로 — 사람이 누르지 않는다(`ProducerLeaf` 가 끝남을 보고 부른다). 프로세스는 다음 말에 뜬다.
 * Claude · Codex 는 조정자 대화를 resume · agy 는 저장소 폴더로 `session/fork`(조정자 대화는 서버가 지운 앱 자리 · 앱 에이전트로 섰다).
 * 대화 id 를 모르면(첫 턴 전에 끝남) 같은 CLI 새 대화로 연다.
 */
export async function continueAsChat(paneId: string): Promise<AfterAlbum> {
  if (isRemote) return "gone";
  const pane = findPaneAnywhere(paneId);
  const tab = tabOfPane(paneId);
  const p = pane?.producer;
  if (!pane || !tab || !p) return "gone";
  const src = producerConvOf(pane);
  try {
    let opened;
    if (!src) {
      const cli = producerCliOf(p.cli);
      opened = await freshChatTile(cli, p.studio || runSummaryOf(p.runId)?.repo || null, backPick(p, cli));
    } else {
      opened = src.cli === "agy" ? await forkChatTile("agy", src.conv, src.cwd || null, src.keep) : await resumeProducerChat(src.cli, src.conv, src.cwd, src.keep);
    }
    const history = src?.history ?? [];
    const albums = src?.albums ?? (p.albums ?? []);
    const spec = { ...opened, ...(history.length > 0 ? { history } : {}), ...(albums.length > 0 ? { albums } : {}) };
    const next = newChatTilePane(spec);
    const now = findPaneAnywhere(paneId);
    if (now?.tileKey) next.tileKey = now.tileKey;
    if (!now?.producer || !replaceTile(tab.id, paneId, next, undefined, { keepZoom: true, sameTile: true })) {
      void closeChatTileEntry(opened.chatId);
      return "gone";
    }
    return "done";
  } catch (e) {
    const f = tileAlbumFailure(e);
    if (f.code === "conversation-in-use") return "busy";
    showNotice(t("orch.inTile.afterAlbum.failed", { detail: f.detail }));
    return "failed";
  }
}

/** 진행 칸 — 이 스웜의 run 잎(같은 탭 먼저) */
export function albumPaneOf(runId: string, tabId?: string): { tabId: string; paneId: string } | null {
  const tabs = residentWindowTabs();
  const order = tabId ? [...tabs.filter((x) => x.id === tabId), ...tabs.filter((x) => x.id !== tabId)] : tabs;
  for (const tab of order) {
    const p = listPanes(tab.root).find((x) => x.kind === "run" && x.run?.runId === runId);
    if (p) return { tabId: tab.id, paneId: p.id };
  }
  return null;
}

/** 조정자 머리줄의 진행 단추 — 있으면 그 칸으로 · 없으면 오른쪽에 다시 연다 */
export function openAlbumPane(producerPaneId: string, runId: string, focus = true): string | null {
  const tab = tabOfPane(producerPaneId);
  if (!tab) return null;
  const found = albumPaneOf(runId, tab.id);
  if (found) {
    if (focus) focusTile(found.tabId, found.paneId);
    return found.paneId;
  }
  const pane = newRunPane(runId);
  if (!openPaneBeside(tab.id, producerPaneId, pane, "row", focus)) return null;
  return pane.id;
}

/** 알림에서 고른 작업이나 승인 대기 목록을 진행 칸이 한 번 읽고 지운다. */
export const paneViewAsks = $state<Record<string, "approval" | { taskId: string; attemptId?: string }>>({});

/**
 * 스웜을 연다 — 진행 칸이 있으면 그리로, 그 스웜의 조정자 타일이 있으면 그 옆에 칸을 열고, 없으면 새 탭에 칸 하나.
 * 작업을 주면 칸이 그 작업 보기로 들어간다(원격 창이 새로 연 칸은 id 를 몰라 스웜까지만).
 */
export function openAlbum(runId: string, track?: { taskId: string; attemptId?: string }): void {
  const id = runId.trim();
  if (!id) return;
  let at = albumPaneOf(id);
  if (!at) {
    const leaf = residentWindowTabs().flatMap((tab) => listPanes(tab.root).map((p) => ({ tab, p })))
      .find(({ p }) => p.kind === "producer" && p.producer?.runId === id);
    let paneId: string | null = null;
    if (leaf) paneId = openAlbumPane(leaf.p.id, id, false);
    else {
      const pane = newRunPane(id);
      openInNewTab(pane);
      paneId = pane.id;
    }
    // 원격 창은 요청만 보냈다 — 칸은 거울로 온다
    const tab = paneId ? tabOfPane(paneId) : null;
    if (tab && paneId) at = { tabId: tab.id, paneId };
  }
  if (!at) return;
  if (track) paneViewAsks[at.paneId] = { taskId: track.taskId, ...(track.attemptId ? { attemptId: track.attemptId } : {}) };
  focusTile(at.tabId, at.paneId);
}

/** 알림 `worker-needs-approval` — 그 스웜의 진행 칸으로 가서 첫 승인 카드에 포커스. 단추가 아니라 카드 자체에 둔다 —
 *  첫 단추는 [한 번 허용]이라 Enter 한 번이 허용이 된다 */
export async function openApprovalNotice(runId: string): Promise<void> {
  openAlbum(runId);
  const pane = albumPaneOf(runId);
  if (pane) {
    paneViewAsks[pane.paneId] = "approval";
    await tick();
  }
  for (let i = 0; i < 40; i++) {
    const found = albumPaneOf(runId);
    const scope = found ? `[data-pane="${CSS.escape(found.paneId)}"] ` : "";
    const card = document.querySelector<HTMLElement>(`${scope}[data-run-board][data-run-id="${CSS.escape(runId)}"] [data-worker-approval]`);
    if (card && card.offsetParent !== null) {
      card.scrollIntoView({ block: "nearest" });
      card.focus({ preventScroll: true });
      return;
    }
    await new Promise<void>((r) => setTimeout(r, 75));
  }
}
