import { invoke, isRemote, listen } from "../ipc";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { activeTab, applyMirrorTabs, focusedPane, mirrorLocalChoice } from "$lib/app/tabs.svelte.js";
import { setMirrorRepaint, setMirrorWorkspaces } from "$lib/app/workspaces.svelte.js";
import { setMirroredAgents } from "$lib/app/titles.svelte.js";
import { mirrorAgentLink, seedChatTileLink } from "$lib/app/agent-sessions.svelte.js";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";
import { deserialize } from "$lib/tabs";
import { listPanes, newStartPane, type PaneSpec } from "$lib/session";
import { newTileKey, type WorkspaceLoad } from "$lib/workspaces/schema";
import {
  FALLBACK_WS, buildSnapshot, parseSnapshot, type MirrorNode, type MirrorSnapshot, type MirrorWorkspace, type PaneView,
} from "$lib/mirror/snapshot";
import { liveKeys, paneKeyOf, reduceMirror, type MirrorMemory, type MirrorSeed } from "$lib/mirror/reduce";
import { claimNewQueryTiles, queryTileKeys, TAKE_WINDOW_MS, type TakeExpect } from "$lib/mirror/take";
import { parseLastView, serializeLastView } from "$lib/mobile/prefs";
import { followHomeStartBoard } from "$lib/start-widgets.svelte.js";
import { followHomeFavorites } from "$lib/favorites.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { bootMark } from "$lib/app/boot-timing";

/**
 * 원격 창은 제 탭을 만들거나 저장하지 않는다 — 탭에 쓰는 길은 `applyMirrorTabs` 하나이고, 배치를 바꾸는 조작은 메인 PC 주 창에 요청으로 보낸다.
 * 어느 워크스페이스를 볼지는 원격 창 몫이고 메인 PC 화면은 움직이지 않는다. 저장된 배치는 읽기만 한다(쓰기 범위를 잡지 않는다).
 */

let memory: MirrorMemory | null = null;
let last: MirrorSnapshot | null = null;
const overrides = new Map<string, PaneSpec>();
/** 이 창이 가져온 쿼리 타일의 열쇠(`k:<tileKey>`) — 메인 PC 와 같은 pane 열쇠 · 같은 연결 */
const taken = new Set<string>();
let takeExpects: TakeExpect[] = [];
const placeholders = new SvelteSet<string>();
let placeholderKeys: Record<string, string> = {};
/** 받기 세대 — 늦게 돌아온 `mirror_get` · 파일 읽기가 그사이 온 이벤트를 덮지 않게 */
let generation = 0;
let started = false;
let fileNoticeShown = false;

/** 브라우저 저장소 — 메인 PC 에 가지 않는다 */
const LAST_VIEW_KEY = "aynx.remote.lastView";
let seed: MirrorSeed | null = null;
let lastViewWritten: string | null = null;

function readLastView(): MirrorSeed | null {
  try {
    return parseLastView(localStorage.getItem(LAST_VIEW_KEY));
  } catch {
    return null;
  }
}

function writeLastView(raw: string): void {
  if (raw === lastViewWritten) return;
  lastViewWritten = raw;
  try {
    localStorage.setItem(LAST_VIEW_KEY, raw);
  } catch {
    /* 막힌 저장소 — 이 페이지 동안만 */
  }
}

function trackLastView(): void {
  $effect.root(() => {
    $effect(() => {
      const tab = activeTab();
      if (!tab) return;
      const pane = focusedPane();
      const tabKey = homeTabKey(tab.id);
      const tile = pane ? homeTileKey(pane.id) : null;
      if (tabKey === null && tile === null) return;
      writeLastView(serializeLastView({ tab: tabKey, tile }));
    });
  });
}

let workspaceRows = $state<MirrorWorkspace[]>([]);

export function mirrorWorkspaces(): MirrorWorkspace[] {
  return workspaceRows;
}

const views = new SvelteMap<string, PaneView>();

export function mirrorViewOf(paneId: string): PaneView | null {
  return views.get(paneId) ?? null;
}

function applyViews(snap: MirrorSnapshot, mem: MirrorMemory): void {
  const next = new Map<string, PaneView>();
  const walk = (n: MirrorNode): void => {
    if (n.type === "split") {
      walk(n.a);
      walk(n.b);
      return;
    }
    const view = snap.views?.[n.pane.id];
    const id = mem.paneIds.get(paneKeyOf(n.pane));
    if (view && id) next.set(id, view);
  };
  for (const tab of snap.tabs) walk(tab.root);
  for (const id of [...views.keys()]) if (!next.has(id)) views.delete(id);
  for (const [id, v] of next) if (JSON.stringify(views.get(id)) !== JSON.stringify(v)) views.set(id, v);
  const ais = new Map<string, string>();
  for (const [id, v] of next) if (v.ai) ais.set(id, v.ai);
  setMirroredAgents(ais);
}

export function mirrorPlaceholder(paneId: string): boolean {
  return placeholders.has(paneId);
}

function apply(snap: MirrorSnapshot): void {
  if (last === null) bootMark("mirror:first");
  last = snap;
  if (snap.startBoard) followHomeStartBoard(snap.startBoard);
  if (snap.favorites) followHomeFavorites(snap.favorites);
  const live = liveKeys(snap);
  for (const key of [...overrides.keys()]) if (!live.has(key)) overrides.delete(key);
  for (const key of [...taken]) if (!live.has(key)) taken.delete(key);
  if (takeExpects.length > 0) {
    const fresh = new Set([...queryTileKeys(snap)].filter((k) => !taken.has(k)));
    const c = claimNewQueryTiles(takeExpects, fresh, Date.now());
    takeExpects = c.rest;
    for (const k of c.claimed) taken.add(k);
  }
  const r = reduceMirror(snap, memory, memory ? mirrorLocalChoice() : null, overrides, memory ? null : seed, taken);
  memory = r.memory;
  seed = null;
  // 워크스페이스를 탭보다 먼저 — 탭 모듈이 활성 탭을 고를 때 그 소속으로 거른다
  setMirrorWorkspaces(snap.workspaces, r.workspaceId);
  if (JSON.stringify(workspaceRows) !== JSON.stringify(snap.workspaces)) workspaceRows = snap.workspaces;
  applyViews(snap, r.memory);
  placeholderKeys = r.placeholderKeys;
  placeholders.clear();
  for (const id of r.placeholders) placeholders.add(id);
  applyMirrorTabs(r.tabs, r.activeId, r.focus, !mobileLayout());
  // 타일 ↔ 대화 연결은 메인 PC 의 것으로 — 붙기 전 · 떼어 둔 동안의 신호를 원격은 못 받는다
  for (const tab of r.tabs) {
    for (const p of listPanes(tab.root)) {
      if (p.kind === "local" || p.kind === "ssh") mirrorAgentLink(p.id, p.agentLink);
      if (p.kind === "chat") seedChatTileLink(p);
    }
  }
}

async function fromFile(): Promise<MirrorSnapshot | null> {
  const loaded = await invoke<WorkspaceLoad>("workspaces_load");
  if (loaded.state !== "v2") return null;
  const file = loaded.file;
  const ws = file.workspaces.find((w) => w.id === file.activeWorkspaceId) ?? file.workspaces[0];
  if (!ws) return null;
  const saved = ws.tabs.filter((tab) => tab.placement.kind === "main");
  const restored = deserialize({ version: 1, activeIndex: 0, workspaces: saved });
  const active = restored.tabs.find((tab) => tab.tabKey !== undefined && tab.tabKey === ws.lastActive.tabKey) ?? restored.tabs[0];
  return buildSnapshot({
    source: "file",
    workspace: { id: ws.id, name: ws.name },
    tabs: restored.tabs,
    activeTabId: active?.id ?? null,
    focusOf: (tab) => listPanes(tab.root).find((p) => p.tileKey !== undefined && p.tileKey === ws.lastActive.tileKey)?.id ?? null,
  });
}

async function load(): Promise<void> {
  const gen = ++generation;
  let snap: MirrorSnapshot | null = null;
  try {
    snap = parseSnapshot(await invoke<unknown>("mirror_get"));
  } catch {
    snap = null;
  }
  let fromSaved = false;
  if (!snap) {
    try {
      snap = await fromFile();
      fromSaved = snap !== null;
    } catch {
      snap = null;
    }
  }
  if (gen !== generation || !snap) return;
  if (fromSaved && !fileNoticeShown) {
    fileNoticeShown = true;
    showNotice(t("app.mirror.fromFile"));
  }
  if (!fromSaved) fileNoticeShown = false;
  apply(snap);
}

/** 이벤트를 먼저 걸고 지금 배치를 받는다 */
export async function bootMirror(): Promise<void> {
  if (!isRemote || started) return;
  started = true;
  seed = readLastView();
  trackLastView();
  setMirrorWorkspaces([{ id: FALLBACK_WS, name: "" }], FALLBACK_WS);
  setMirrorRepaint(() => {
    if (last) apply(last);
  });
  await listen<unknown>("mirror-layout", (ev) => {
    if (ev.payload === null) {
      void load();
      return;
    }
    const snap = parseSnapshot(ev.payload);
    if (!snap) return;
    generation++;
    fileNoticeShown = false;
    apply(snap);
  }).catch(() => {});
  bootMark("mirror:listen");
  await load();
}

function findLeaf(snap: MirrorSnapshot, key: string): PaneSpec | null {
  const walk = (n: MirrorNode): PaneSpec | null =>
    n.type === "leaf" ? (paneKeyOf(n.pane) === key ? n.pane : null) : (walk(n.a) ?? walk(n.b));
  for (const tab of snap.tabs) {
    const hit = walk(tab.root);
    if (hit) return hit;
  }
  return null;
}

/** 같은 pane 열쇠 · 같은 `tileKey` 그대로 보통 타일로 세운다 — 서버가 같은 연결을 이 창에 넘긴다(쿼리 타일의 [가져오기]) */
export function takeOverTile(paneId: string): void {
  const key = placeholderKeys[paneId];
  if (!key?.startsWith("k:") || !last) return;
  taken.add(key);
  apply(last);
}

/** 가져온 것을 잃었다(거절 · 다른 창이 가져감) — 자리 표시로 돌아간다 */
export function giveBackTile(paneId: string): void {
  const key = homeTileKey(paneId);
  if (!key || !taken.delete(key) || !last) return;
  apply(last);
}

/**
 * 원격 창이 쿼리 타일을 여는 요청을 보내기 **전**에 건다 — 거울 방송이 요청의 답보다 먼저 올 수 있다. 요청이 거절되면 `dropTakeExpects` 로 걷는다.
 */
export function expectQueryTiles(count: number): TakeExpect[] {
  const known = queryTileKeys(last);
  const until = Date.now() + TAKE_WINDOW_MS;
  const mine = Array.from({ length: count }, () => ({ until, known }));
  takeExpects = [...takeExpects, ...mine];
  return mine;
}

export function dropTakeExpects(mine: readonly TakeExpect[]): void {
  takeExpects = takeExpects.filter((e) => !mine.includes(e));
}

/** 서버의 DB 연결 · 트랜잭션은 `tileKey` 가 열쇠라 새 `tileKey` 를 단다 — 메인 PC 의 것과 섞이지 않게(모르는 종류의 자리 표시) */
export function openOwnInstance(paneId: string): void {
  const key = placeholderKeys[paneId];
  if (!key || !last) return;
  const src = findLeaf(last, key);
  if (!src) return;
  const fresh = newStartPane();
  const own: PaneSpec = JSON.parse(JSON.stringify(src)) as PaneSpec;
  own.id = `r${fresh.id}`;
  own.tileKey = newTileKey();
  delete own.sourcePaneId;
  overrides.set(key, own);
  apply(last);
}

export function isOwnInstance(paneId: string): boolean {
  for (const own of overrides.values()) if (own.id === paneId) return true;
  return false;
}

export function closeOwnInstance(paneId: string): void {
  for (const [key, own] of overrides) if (own.id === paneId) overrides.delete(key);
  if (last) apply(last);
}

export function homeTileKey(paneId: string): string | null {
  if (!memory) return null;
  for (const [key, id] of memory.paneIds) if (id === paneId) return key;
  return null;
}

export function homeTabKey(tabId: string): string | null {
  if (!memory) return null;
  for (const [key, id] of memory.tabIds) if (id === tabId) return key;
  return null;
}

export function mirrorSource(): "home" | "file" | null {
  return last?.source ?? null;
}
