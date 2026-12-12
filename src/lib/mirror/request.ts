// 원격 창의 배치 바꾸기 요청 — 순수 모듈. 원격 창은 제 탭을 바꾸지 않는다: 요청은 GUI(`remote/mirror.rs` 의 `mirror_request`)를 거쳐
// 메인 PC 주 창에만 가고, 결과는 거울 방송으로 돌아온다(쓰기 주인은 늘 주 창 하나).
// 새로 여는 타일의 명세는 거울과 같은 허용 칸(`sanitizePane`)에 `cwd` · `autorun` · `injectMcpToken` 만 더한다 — 원격 창은 메인 PC 창과
// 같은 권한(B)이다. 세션 열쇠(`historyStreamId`) · 타일 열쇠 · id 는 싣지 않는다(메인 PC 가 새로 매긴다).

import { QUERY_SCRIPTS_MAX, clampFileZoom, isFileView, type ChatTileCli, type ChatTileSpec, type FileUiPatch, type FileView, type PaneNode, type PaneSpec, type QueryScript, type SplitDir, type TabSpec } from "$lib/session/spec";
import { chatTileCliOk, chatTileConvOk, chatTileIdOk, parseChatTileSpec } from "$lib/chat-tile/spec";
import { isSwitchRefusal, type SwitchRefusal } from "$lib/chat-tile/switch";
import type { PaneSide } from "$lib/session/tree-edit";
import type { FocusDir } from "$lib/layout";
import { sanitizePane, type MirrorNode } from "./snapshot";

/** GUI `LayoutRequest`(serde enum · 모르는 칸 거절)와 같은 목록(시험이 짝을 본다) */
export const LAYOUT_OPS = [
  "newTab",
  "openPane",
  "openBeside",
  "replaceTile",
  "replaceTree",
  "split",
  "tmuxTile",
  "closeTile",
  "closeTabs",
  "renameTab",
  "reorderTab",
  "moveTile",
  "promoteTile",
  "mergeTab",
  "swapTile",
  "expandTile",
  "openOrchTab",
  "fileUi",
  "replaceChat",
  "switchTile",
  "queryTabs",
] as const;

export type LayoutOp = (typeof LAYOUT_OPS)[number];

export interface OrchTabOptions {
  runId?: string;
  view?: "library" | "artists" | "album";
  newTab?: true;
  fromRepo?: string;
}

/** 원격 창 안에서는 대상 칸이 원격 id 이고, 보낼 때([`toWire`]) 메인 PC 열쇠(`k:<tileKey>` · `i:<id>`)가 된다 */
export type LayoutRequest =
  | { op: "newTab"; pane?: PaneSpec; root?: MirrorNode; title?: string; projectFolder?: string; projectId?: string; workspace?: string }
  | { op: "openPane"; tab?: string; near?: string; pane: PaneSpec; title?: string; projectId?: string }
  | { op: "openBeside"; tile: string; pane: PaneSpec; dir?: SplitDir; side?: PaneSide }
  | { op: "replaceTile"; tile: string; pane: PaneSpec; title?: string }
  | { op: "replaceTree"; tile: string; root: MirrorNode; loneName?: string }
  | { op: "split"; tile: string; dir?: SplitDir }
  | { op: "tmuxTile"; tile: string; name: string | null }
  | { op: "closeTile"; tile: string }
  | { op: "closeTabs"; tabs: string[] }
  | { op: "renameTab"; tab: string; name: string }
  | { op: "reorderTab"; tab: string; before: string | null }
  | { op: "moveTile"; tile: string; target: string; dir: SplitDir; side: PaneSide; stay?: true }
  | { op: "promoteTile"; tile: string; before: string | null }
  | { op: "mergeTab"; tab: string; target: string; dir: SplitDir; side: PaneSide }
  | { op: "swapTile"; tile: string; dir: FocusDir }
  | { op: "expandTile"; tile: string; dir: FocusDir }
  | ({ op: "openOrchTab"; workspace?: string } & OrchTabOptions)
  /** 없으면 원격 창의 보기 토글이 다음 거울 갱신에 되돌아간다 */
  | ({ op: "fileUi"; tile: string; view?: FileView } & FileUiPatch)
  | { op: "replaceChat"; tile: string; expectedChatId: string; chat: ChatTileSpec }
  /** 채팅 id 또는 터미널의 스트림 열쇠 · 스트림 열쇠가 없던 옛 타일은 빈 글자 */
  | { op: "switchTile"; tile: string; expectedCli: ChatTileCli; expectedConv: string; expectedStream: string }
  /** 가져온 쿼리 타일의 탭 · 글 — 메인 PC 가 되찾을 때 최신 글을 읽게. 메인 PC 는 빌려준 동안만 적는다 */
  | { op: "queryTabs"; tile: string; scripts: QueryScript[]; active: number };

/** GUI 도 같은 값을 본다(`remote/mirror.rs`) */
export const MAX_KEY = 256;
export const MAX_NAME = 200;
export const MAX_TABS = 64;
export const MAX_TREE_DEPTH = 16;
export const MAX_TREE_LEAVES = 16;

/** 주 창 · GUI 가 돌려주는 공통 거절 머리(`[mirror-<사유>]`) */
export const REFUSALS = ["no-home", "missing", "elsewhere", "cold", "unsaved", "dbtx", "start", "rate", "timeout", "invalid", "busy"] as const;
export type Refusal = (typeof REFUSALS)[number] | SwitchRefusal;

export function refusalOf(err: unknown): Refusal | null {
  const s = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  const m = /^\[mirror-([a-z-]+)\]/.exec(s);
  if (!m) return null;
  if (isSwitchRefusal(m[1])) return m[1];
  return (REFUSALS as readonly string[]).includes(m[1]) ? (m[1] as (typeof REFUSALS)[number]) : null;
}

/** 대상이 명시된 조작은 상주 탭 전체에서 찾는다. */
export function anyWorkspace(req: LayoutRequest): boolean {
  switch (req.op) {
    case "openPane": return req.tab !== undefined;
    case "openBeside":
    case "replaceTile":
    case "replaceTree":
    case "split":
    case "tmuxTile":
    case "closeTile":
    case "closeTabs":
    case "renameTab":
    case "reorderTab":
    case "moveTile":
    case "promoteTile":
    case "mergeTab":
    case "swapTile":
    case "expandTile":
    case "fileUi":
    case "replaceChat":
    case "switchTile":
    case "queryTabs": return true;
    case "newTab":
    case "openOrchTab": return false;
  }
}

export function isClosing(req: LayoutRequest): req is Extract<LayoutRequest, { op: "closeTile" | "closeTabs" }> {
  return req.op === "closeTile" || req.op === "closeTabs";
}

// ── 타일 명세 ──

export function requestPane(p: PaneSpec, sourceKey: (id: string) => string | null): PaneSpec {
  const out = sanitizePane(p);
  out.id = "";
  delete out.tileKey;
  delete out.historyStreamId;
  delete out.deferred;
  if (out.sourcePaneId !== undefined) {
    const key = sourceKey(out.sourcePaneId);
    if (key) out.sourcePaneId = key;
    else delete out.sourcePaneId;
  }
  // 브라우저 타일은 빈 것만 보낸다 — 원격 기기가 적은 주소로 메인 PC 의 페이지를 움직이는 길이 없다
  delete out.web;
  if (typeof p.cwd === "string" && p.cwd !== "") out.cwd = p.cwd;
  if (typeof p.autorun === "string" && p.autorun !== "") out.autorun = p.autorun;
  if (p.injectMcpToken === true) out.injectMcpToken = true;
  return out;
}

export function homePane(p: PaneSpec, id: string, sourceId: (key: string) => string | null): PaneSpec {
  const out = requestPane(p, () => null);
  out.id = id;
  if (out.kind === "web") out.web = { url: "" };
  if (typeof p.sourcePaneId === "string") {
    const home = sourceId(p.sourcePaneId);
    if (home) out.sourcePaneId = home;
  }
  return out;
}

// ── 원격 id → 메인 PC 열쇠 ──

export interface KeyLookup {
  tile(id: string): string | null;
  tab(id: string): string | null;
}

export function toWire(req: LayoutRequest, keys: KeyLookup): LayoutRequest | null {
  const tile = (id: string) => keys.tile(id);
  const pane = (p: PaneSpec) => requestPane(p, tile);
  switch (req.op) {
    case "newTab": {
      const out: LayoutRequest = { op: "newTab" };
      if (!hasOnly(req, NEW_TAB_KEYS)) return null;
      if (req.pane !== undefined && req.root !== undefined) return null;
      if (req.pane) out.pane = pane(req.pane);
      if (req.root !== undefined) {
        const root = requestTree(req.root, pane);
        if (!root) return null;
        out.root = root;
      }
      if (req.title) out.title = req.title.slice(0, MAX_NAME);
      if (req.projectFolder) out.projectFolder = req.projectFolder;
      if (req.projectId) out.projectId = req.projectId;
      if (req.workspace) out.workspace = req.workspace.slice(0, MAX_KEY);
      return out.root ? parseLayoutRequest(out) : out;
    }
    case "openPane": {
      const out: LayoutRequest = { op: "openPane", pane: pane(req.pane) };
      if (req.tab !== undefined) {
        const k = keys.tab(req.tab);
        if (!k) return null;
        out.tab = k;
      }
      if (req.near !== undefined) {
        const k = tile(req.near);
        if (k) out.near = k;
      }
      if (req.title) out.title = req.title.slice(0, MAX_NAME);
      if (req.projectId) out.projectId = req.projectId;
      return out;
    }
    case "openBeside":
    case "replaceTile": {
      const k = tile(req.tile);
      if (!k) return null;
      return { ...req, tile: k, pane: pane(req.pane) } as LayoutRequest;
    }
    case "replaceTree": {
      const k = tile(req.tile);
      const root = requestTree(req.root, pane);
      return parseLayoutRequest({ ...req, tile: k, root });
    }
    case "replaceChat":
      return parseReplaceChat({ op: req.op, tile: tile(req.tile), expectedChatId: req.expectedChatId, chat: req.chat });
    case "switchTile":
      return parseSwitchTile({ ...req, tile: tile(req.tile) });
    case "queryTabs":
      return parseQueryTabs({ op: req.op, tile: tile(req.tile), scripts: req.scripts, active: req.active });
    case "split":
    case "tmuxTile":
    case "closeTile":
    case "swapTile":
    case "expandTile":
    case "fileUi": {
      const k = tile(req.tile);
      return k ? ({ ...req, tile: k } as LayoutRequest) : null;
    }
    case "closeTabs": {
      const ks = req.tabs.map((id) => keys.tab(id)).filter((k): k is string => k !== null);
      return ks.length > 0 ? { op: "closeTabs", tabs: ks.slice(0, MAX_TABS) } : null;
    }
    case "renameTab": {
      const k = keys.tab(req.tab);
      return k ? { op: "renameTab", tab: k, name: req.name.slice(0, MAX_NAME) } : null;
    }
    case "reorderTab": {
      const k = keys.tab(req.tab);
      const b = req.before === null ? null : keys.tab(req.before);
      if (!k || (req.before !== null && !b)) return null;
      return { op: "reorderTab", tab: k, before: b };
    }
    case "moveTile": {
      const k = tile(req.tile);
      const t = tile(req.target);
      return k && t ? { ...req, tile: k, target: t } : null;
    }
    case "promoteTile": {
      const k = tile(req.tile);
      const b = req.before === null ? null : keys.tab(req.before);
      if (!k || (req.before !== null && !b)) return null;
      return { op: "promoteTile", tile: k, before: b };
    }
    case "mergeTab": {
      const k = keys.tab(req.tab);
      const t = tile(req.target);
      return k && t ? { ...req, tab: k, target: t } : null;
    }
    case "openOrchTab":
      return parseLayoutRequest(req);
  }
}

// ── 받는 쪽(주 창) ──

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const key = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_KEY;
const optStr = (v: unknown, max = MAX_NAME): v is string | undefined =>
  v === undefined || (typeof v === "string" && v.length <= max);
const splitDir = (v: unknown): v is SplitDir => v === "row" || v === "col";
const side = (v: unknown): v is PaneSide => v === "before" || v === "after";
const focusDir = (v: unknown): v is FocusDir => v === "left" || v === "right" || v === "up" || v === "down";
/** 원격 창이 여는 브라우저 타일은 빈 것뿐이다 — `web` 칸이 없거나 `{}` · `{ url: "" }` 일 때만. 주소가 실린 것(루프백도)은 거절 */
const emptyWeb = (w: unknown): boolean =>
  w === undefined || (isObj(w) && hasOnly(w, ["url"]) && (w.url === undefined || w.url === ""));
const paneShape = (v: unknown): v is PaneSpec =>
  isObj(v) && typeof v.kind === "string" && v.kind.length > 0 && byteLength(v.kind) <= 32 &&
  (v.kind === "web" ? emptyWeb(v.web) : v.web === undefined);
const optBool = (v: unknown): boolean => v === undefined || typeof v === "boolean";
const FILE_UI_KEYS = new Set(["op", "tile", "view", "zoom", "places", "preview", "hidden"]);
const REPLACE_CHAT_KEYS = new Set(["op", "tile", "expectedChatId", "chat"]);
const SWITCH_TILE_KEYS = new Set(["op", "tile", "expectedCli", "expectedConv", "expectedStream"]);
const CHAT_KEYS = new Set(["chatId", "cli", "model", "effort", "cwd", "host", "conv", "permMode", "collabMode", "tier", "seen"]);
const byteLength = (s: string): number => new TextEncoder().encode(s).length;
const tileKey = (v: unknown): v is string => key(v) && v.length > 2 && (v.startsWith("k:") || v.startsWith("i:")) && byteLength(v) <= MAX_KEY;
const hasOnly = (v: object, fields: readonly string[]): boolean => Object.keys(v).every((k) => fields.includes(k));
const NEW_TAB_KEYS = ["op", "pane", "root", "title", "projectFolder", "projectId", "workspace"];
const REQUEST_PANE_KEYS = [
  "id", "kind", "alias", "adhoc", "sourcePaneId", "path", "fileView", "fileZoom", "filePlaces", "filePreview", "fileHidden",
  "docMode", "docOutline", "docFiles", "docEditView", "docSplit", "docZoom", "docPreview", "shell", "tmux", "scrollback",
  "noTmux", "forceTmux", "startProject", "branchGraph", "diff", "run", "producer", "chat", "agentLink", "query", "cwd", "autorun", "injectMcpToken",
];

/** 보내는 쪽은 로컬 잎의 1회용 상태를 걷고, 받는 쪽은 허용 목록 밖의 칸을 거절한다. */
function requestTree(v: unknown, prepare?: (pane: PaneSpec) => PaneSpec): MirrorNode | null {
  let leaves = 0;
  const visit = (node: unknown, depth: number): MirrorNode | null => {
    if (depth > MAX_TREE_DEPTH || !isObj(node)) return null;
    if (node.type === "leaf") {
      if (++leaves > MAX_TREE_LEAVES || !hasOnly(node, ["type", "pane"]) || !paneShape(node.pane)) return null;
      const pane = prepare ? prepare(node.pane) : node.pane;
      return hasOnly(pane, REQUEST_PANE_KEYS) ? { type: "leaf", pane } : null;
    }
    const { dir, ratio, px } = node;
    if (node.type !== "split" || !hasOnly(node, ["type", "dir", "ratio", "px", "a", "b"]) || !splitDir(dir) ||
      typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 0.05 || ratio > 0.95 ||
      (px !== undefined && (typeof px !== "number" || !Number.isFinite(px) || px === 0))) return null;
    const a = visit(node.a, depth + 1);
    if (!a) return null;
    const b = visit(node.b, depth + 1);
    return b ? { type: "split", dir, ratio, ...(px !== undefined ? { px } : {}), a, b } : null;
  };
  return visit(v, 1);
}

function parseReplaceChat(r: Record<string, unknown>): Extract<LayoutRequest, { op: "replaceChat" }> | null {
  if (!tileKey(r.tile) || !chatTileIdOk(r.expectedChatId)) return null;
  if (Object.keys(r).some((k) => !REPLACE_CHAT_KEYS.has(k)) || !isObj(r.chat) || Object.keys(r.chat).some((k) => !CHAT_KEYS.has(k))) return null;
  const chat = parseChatTileSpec(r.chat);
  if (!chat || chat.chatId === r.expectedChatId) return null;
  // 복원과 달리 잘못된 값을 기본값으로 조용히 바꾸지 않는다. 옛 Codex 계획 표기만 두 축으로 옮긴다.
  for (const k of ["model", "effort", "cwd", "conv", "permMode", "collabMode", "tier"] as const) {
    if (chat.cli === "codex" && r.chat.permMode === "plan" && (k === "permMode" || (k === "collabMode" && r.chat[k] === undefined))) continue;
    if (r.chat[k] !== chat[k]) return null;
  }
  // 원격 채팅 타일의 호스트도 고친 값이 아니라 받은 그대로여야 한다
  if (r.chat.host !== undefined && JSON.stringify(r.chat.host) !== JSON.stringify(chat.host)) return null;
  const seen = r.chat.seen;
  if (seen !== undefined && (!isObj(seen) || !chat.seen || seen.model !== chat.seen.model || seen.effort !== chat.seen.effort ||
    Object.keys(seen).some((k) => k !== "model" && k !== "effort"))) return null;
  return { op: "replaceChat", tile: r.tile, expectedChatId: r.expectedChatId, chat };
}

function parseSwitchTile(r: Record<string, unknown>): Extract<LayoutRequest, { op: "switchTile" }> | null {
  const { tile, expectedCli, expectedConv, expectedStream } = r;
  if (!tileKey(tile) || !chatTileCliOk(expectedCli) || !chatTileConvOk(expectedConv)) return null;
  if (typeof expectedStream !== "string" || byteLength(expectedStream) > MAX_KEY || Object.keys(r).some((k) => !SWITCH_TILE_KEYS.has(k))) return null;
  return { op: "switchTile", tile, expectedCli, expectedConv, expectedStream };
}

/** 탭 하나하나의 칸은 받는 쪽 `noteQueryTabs`(`canonQueryTabs`)가 다시 거른다 — 여기서는 모양 · 개수만 */
function parseQueryTabs(r: Record<string, unknown>): Extract<LayoutRequest, { op: "queryTabs" }> | null {
  const { tile, scripts, active } = r;
  if (!tileKey(tile) || !hasOnly(r, ["op", "tile", "scripts", "active"])) return null;
  if (!Array.isArray(scripts) || scripts.length > QUERY_SCRIPTS_MAX || !scripts.every(isObj)) return null;
  if (typeof active !== "number" || !Number.isInteger(active)) return null;
  return { op: "queryTabs", tile, scripts: scripts as unknown as QueryScript[], active };
}

/** GUI 가 이미 걸렀지만 주 창이 한 번 더 거른다 */
export function parseLayoutRequest(v: unknown): LayoutRequest | null {
  if (!isObj(v) || typeof v.op !== "string") return null;
  const r = v as Record<string, unknown>;
  switch (v.op as LayoutOp) {
    case "newTab":
      if (!hasOnly(r, NEW_TAB_KEYS)) return null;
      if (r.root !== undefined && (r.pane !== undefined || !requestTree(r.root))) return null;
      if ((r.pane !== undefined && !paneShape(r.pane)) || !optStr(r.title) || !optStr(r.projectFolder, 4096) || !optStr(r.projectId, MAX_KEY)) return null;
      if (r.workspace !== undefined && (!key(r.workspace) || byteLength(r.workspace) > MAX_KEY)) return null;
      return v as LayoutRequest;
    case "openPane":
      if (!paneShape(r.pane) || (r.tab !== undefined && !key(r.tab)) || (r.near !== undefined && !key(r.near))) return null;
      if (!optStr(r.title) || !optStr(r.projectId, MAX_KEY)) return null;
      return v as LayoutRequest;
    case "openBeside":
      if (!key(r.tile) || !paneShape(r.pane) || (r.dir !== undefined && !splitDir(r.dir)) || (r.side !== undefined && !side(r.side))) return null;
      return v as LayoutRequest;
    case "replaceTile":
      if (!key(r.tile) || !paneShape(r.pane) || !optStr(r.title)) return null;
      return v as LayoutRequest;
    case "replaceTree":
      return hasOnly(r, ["op", "tile", "root", "loneName"]) && tileKey(r.tile) && requestTree(r.root) && optStr(r.loneName) ? v as LayoutRequest : null;
    case "split":
      if (!key(r.tile) || (r.dir !== undefined && !splitDir(r.dir))) return null;
      return v as LayoutRequest;
    case "tmuxTile":
      if (!key(r.tile) || !(r.name === null || (typeof r.name === "string" && r.name.length <= MAX_NAME))) return null;
      return v as LayoutRequest;
    case "closeTile":
      return key(r.tile) ? (v as LayoutRequest) : null;
    case "closeTabs":
      if (!Array.isArray(r.tabs) || r.tabs.length === 0 || r.tabs.length > MAX_TABS || !r.tabs.every(key)) return null;
      return v as LayoutRequest;
    case "renameTab":
      return key(r.tab) && typeof r.name === "string" && r.name.length <= MAX_NAME ? (v as LayoutRequest) : null;
    case "reorderTab":
      return key(r.tab) && (r.before === null || key(r.before)) ? (v as LayoutRequest) : null;
    case "moveTile":
      if (r.stay !== undefined && r.stay !== true) return null;
      return key(r.tile) && key(r.target) && splitDir(r.dir) && side(r.side) ? (v as LayoutRequest) : null;
    case "promoteTile":
      return key(r.tile) && (r.before === null || key(r.before)) ? (v as LayoutRequest) : null;
    case "mergeTab":
      return key(r.tab) && key(r.target) && splitDir(r.dir) && side(r.side) ? (v as LayoutRequest) : null;
    case "swapTile":
    case "expandTile":
      return key(r.tile) && focusDir(r.dir) ? (v as LayoutRequest) : null;
    case "openOrchTab":
      if (!hasOnly(r, ["op", "runId", "workspace", "view", "newTab", "fromRepo"])) return null;
      for (const f of [r.runId, r.workspace]) if (f !== undefined && (!key(f) || byteLength(f) > MAX_KEY)) return null;
      if (r.newTab !== undefined && r.newTab !== true) return null;
      if (r.view !== undefined && r.view !== "album" && r.view !== "artists" && r.view !== "library") return null;
      if (r.view !== undefined && (r.view === "album") !== (r.runId !== undefined)) return null;
      if (r.fromRepo !== undefined && (r.view !== "album" || typeof r.fromRepo !== "string" || byteLength(r.fromRepo) > MAX_KEY)) return null;
      return v as LayoutRequest;
    case "fileUi":
      if (!key(r.tile) || Object.keys(r).some((k) => !FILE_UI_KEYS.has(k))) return null;
      if ((r.view !== undefined && !isFileView(r.view)) || (r.zoom !== undefined && clampFileZoom(r.zoom) === null)) return null;
      if (!optBool(r.places) || !optBool(r.preview) || !optBool(r.hidden)) return null;
      if ([r.view, r.zoom, r.places, r.preview, r.hidden].every((f) => f === undefined)) return null;
      return v as LayoutRequest;
    case "replaceChat":
      return parseReplaceChat(r);
    case "switchTile":
      return parseSwitchTile(r);
    case "queryTabs":
      return parseQueryTabs(r);
    default:
      return null;
  }
}

function leavesOf(node: PaneNode, out: PaneSpec[] = []): PaneSpec[] {
  if (node.type === "leaf") out.push(node.pane);
  else {
    leavesOf(node.a, out);
    leavesOf(node.b, out);
  }
  return out;
}

export function findTileByKey(tabs: readonly TabSpec[], k: string): { tabId: string; paneId: string } | null {
  const byKey = k.startsWith("k:") ? k.slice(2) : null;
  const byId = k.startsWith("i:") ? k.slice(2) : null;
  if (!byKey && !byId) return null;
  for (const tab of tabs) {
    for (const p of leavesOf(tab.root)) {
      if ((byKey !== null && p.tileKey === byKey) || (byId !== null && p.id === byId)) return { tabId: tab.id, paneId: p.id };
    }
  }
  return null;
}

export function findTabByKey(tabs: readonly TabSpec[], k: string): string | null {
  if (k.startsWith("k:")) return tabs.find((t) => t.tabKey === k.slice(2))?.id ?? null;
  if (k.startsWith("i:")) return tabs.find((t) => t.id === k.slice(2))?.id ?? null;
  return null;
}
