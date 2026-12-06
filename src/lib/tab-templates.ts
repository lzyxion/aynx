import { isSavedSplit, parseNode, saveNode, type SavedLeaf, type SavedNode } from "$lib/tabs";
import type { PaneKind, PaneNode } from "$lib/session";
import { freshAgentAutorun } from "$lib/agent-sessions";
import { lastModeOk } from "$lib/chat-tile/spec";
import { aiIconName, aiLineTakesMcpToken } from "$lib/pane-icons";
import type { ChatTileSpec } from "$lib/session/spec";
import { webHost } from "$lib/web/url";

/**
 * 탭 템플릿의 순수 층 — 열 때마다 새 세션으로 찍어 낸다.
 * 저장 트리는 탭 복원의 `SavedNode` 그대로이고 읽을 때도 같은 검증(`parseNode`)을 지난다 — 규칙이 두 벌이면 한쪽만 통과하는 값이 생긴다.
 * 상대 폴더(`.` · `./하위`)는 실제 시작 폴더와 겹치지 않는다 — `PaneSpec.cwd` 는 늘 절대 경로다.
 */

/** 파일 형식 버전 — 모르는 버전이면 읽지 않는다 */
export const TAB_TEMPLATE_VERSION = 1;
export const MAX_TEMPLATE_NAME = 60;
export const MAX_TEMPLATES = 100;

/** 복원해 봐야 뜻이 없는 한때의 자리 — 프로듀서 채팅은 앨범에 묶여 있다(채팅 잎은 대화를 걷고 싣는다 — `templateChat`) */
export const TEMPLATE_SKIP_KINDS: readonly PaneKind[] = ["start", "run", "producer"];

/** 템플릿 파일 속 채팅 잎의 `chatId` 자리 값 — `parseNode` 를 지나기 위한 꼴일 뿐이고, 열 때 `freshChatLeaves` 가 늘 새로 짓는다 */
export const TEMPLATE_CHAT_ID = "ct-00000000-0000-0000-0000-000000000000";

export interface TabTemplate {
  id: string;
  name: string;
  projectId?: string;
  root: SavedNode;
  /** ms */
  savedAt: number;
}

export interface TabTemplateFile {
  version: number;
  templates: TabTemplate[];
}

/** `remote` 는 원격 프로젝트의 호스트 별칭(로컬이면 `null`) */
export interface FolderBase {
  folder: string;
  remote: string | null;
}

// ── 폴더 ──

export function isRelativeFolder(p: string): boolean {
  return p === "." || p.startsWith("./");
}

function normFolder(p: string, local: boolean): string {
  let s = p.trim();
  if (local) s = s.replace(/\\/g, "/").toLowerCase();
  while (s.length > 1 && s.endsWith("/") && !/^[a-z]:\/$/.test(s)) s = s.slice(0, -1);
  return s;
}

/** 상대 부분의 구분자는 늘 `/` 로 적는다(풀 때 기준 폴더의 구분자로 돌린다) */
export function relativizeFolder(path: string, base: string, local: boolean): string | null {
  const p = normFolder(path, local);
  const b = normFolder(base, local);
  if (p === "" || b === "") return null;
  if (p === b) return ".";
  const prefix = b.endsWith("/") ? b : `${b}/`;
  if (!p.startsWith(prefix)) return null;
  const raw = (local ? path.trim().replace(/\\/g, "/") : path.trim()).slice(prefix.length);
  const rest = raw.replace(/\/+$/, "");
  return rest === "" ? "." : `./${rest}`;
}

export function resolveFolder(p: string, base: string): string {
  if (!isRelativeFolder(p)) return p;
  const b = base.trim();
  if (p === ".") return b;
  const sep = b.includes("\\") ? "\\" : "/";
  const rest = p.slice(2).split("/").filter((s) => s !== "").join(sep);
  if (rest === "") return b;
  return b.endsWith(sep) ? `${b}${rest}` : `${b}${sep}${rest}`;
}

/** `chatCwd` = `leaf.chat.cwd`(`""` 이 기본 폴더) */
type FolderField = "cwd" | "path" | "chatCwd";
const FOLDER_FIELDS: readonly FolderField[] = ["cwd", "path", "chatCwd"];

function folderAt(leaf: SavedLeaf, field: FolderField): string | undefined {
  return field === "chatCwd" ? leaf.chat?.cwd : leaf[field];
}

/** `undefined` 면 칸을 지운다. 잎을 그 자리에서 고친다 */
function setFolder(leaf: SavedLeaf, field: FolderField, value: string | undefined): void {
  if (field === "chatCwd") {
    if (leaf.chat) leaf.chat = { ...leaf.chat, cwd: value ?? "" };
  } else if (value === undefined) delete leaf[field];
  else leaf[field] = value;
}

/** 채팅 타일은 메인 PC 에서 돈다 — 원격 프로젝트 기준을 따르지 않는다 */
function followsBase(leaf: SavedLeaf, base: FolderBase): FolderField | null {
  if (base.remote === null) {
    if (leaf.kind === "local") return "cwd";
    if (leaf.kind === "localfs") return "path";
    if (leaf.kind === "chat") return "chatCwd";
    return null;
  }
  if (leaf.kind === "ssh" && !leaf.adhoc && leaf.alias === base.remote) return "cwd";
  return null;
}

// ── 살아 있는 트리 → 템플릿 트리 ──

/** 세션 고유 값을 지운다. 이관 재시작 명세(`restart`)를 이미 펼쳐 둔 `saveNode(…, true)` 의 값을 받는다 */
function cleanLeaf(raw: SavedLeaf, base: FolderBase | null): SavedLeaf {
  const leaf: SavedLeaf = { ...raw };
  delete leaf.tileKey;
  delete leaf.historyStreamId;
  delete leaf.agentLink;
  delete leaf.tmux;
  delete leaf.scrollback;
  if (leaf.kind === "local" && !leaf.cwd && !leaf.autorun && leaf.lastCwd) leaf.cwd = leaf.lastCwd;
  delete leaf.lastCwd;
  if (leaf.autorun) leaf.autorun = freshAgentAutorun(leaf.autorun);
  if (leaf.kind === "query" && leaf.query) {
    leaf.query = { connId: leaf.query.connId, ...(leaf.query.maxRows !== undefined ? { maxRows: leaf.query.maxRows } : {}) };
  }
  if (leaf.chat) leaf.chat = templateChat(leaf.chat);
  return base ? relativizeLeaf(leaf, base) : leaf;
}

/** 대화(`conv` · `seen`)와 한 작업의 모드(계획 · Codex 협업)는 걷는다 — 고른 CLI · 모델 · 강도 · 권한 · 속도만 남긴다 */
function templateChat(c: ChatTileSpec): ChatTileSpec {
  return {
    chatId: TEMPLATE_CHAT_ID,
    cli: c.cli,
    model: c.model,
    effort: c.effort,
    cwd: c.cwd,
    ...(lastModeOk(c.cli, c.permMode) ? { permMode: c.permMode } : {}),
    ...(c.tier ? { tier: c.tier } : {}),
  };
}

/** 그 자리에서 고친다 */
function relativizeLeaf(leaf: SavedLeaf, base: FolderBase): SavedLeaf {
  const field = followsBase(leaf, base);
  const value = field ? folderAt(leaf, field) : undefined;
  if (field && value && !isRelativeFolder(value)) {
    const rel = relativizeFolder(value, base.folder, base.remote === null);
    if (rel !== null) setFolder(leaf, field, rel);
  }
  return leaf;
}

function mapTree(node: SavedNode, fn: (leaf: SavedLeaf) => SavedLeaf | null): SavedNode | null {
  if (isSavedSplit(node)) {
    const a = mapTree(node.a, fn);
    const b = mapTree(node.b, fn);
    if (a === null) return b;
    if (b === null) return a;
    return { ...node, a, b };
  }
  return fn(node);
}

export function templateFromTree(root: PaneNode, base: FolderBase | null): { root: SavedNode | null; skipped: number } {
  let skipped = 0;
  const out = mapTree(saveNode(root, true), (leaf) => {
    if (TEMPLATE_SKIP_KINDS.includes(leaf.kind) || (leaf.kind === "chat" && !leaf.chat)) {
      skipped += 1;
      return null;
    }
    return cleanLeaf(leaf, base);
  });
  return { root: out, skipped };
}

export function hasRelativeFolders(root: SavedNode): boolean {
  return templateLeaves(root).some((l) =>
    FOLDER_FIELDS.some((f) => {
      const v = folderAt(l, f);
      return v !== undefined && isRelativeFolder(v);
    }),
  );
}

/** 기준이 없으면 상대 폴더 칸을 지운다 — 그 타일은 기본 폴더에서 연다 */
export function resolveTemplate(root: SavedNode, base: FolderBase | null): SavedNode {
  return (
    mapTree(root, (raw) => {
      const leaf: SavedLeaf = { ...raw };
      for (const field of FOLDER_FIELDS) {
        const value = folderAt(leaf, field);
        if (value === undefined || !isRelativeFolder(value)) continue;
        // 채팅 잎은 원격 폴더 아래로 풀지 않는다(메인 PC 에서 돈다)
        const usable = base && (field !== "chatCwd" || base.remote === null);
        setFolder(leaf, field, usable ? resolveFolder(value, base.folder) : undefined);
      }
      return leaf;
    }) ?? root
  );
}

/**
 * 열 때마다 부른다 — 템플릿에서 선 채팅 타일은 늘 새 항목 · 새 대화다(한 대화는 한 곳). 파일의 `chatId` 는 자리 값이라 믿지 않는다.
 * `seed` 는 템플릿에 없는 칸만 채운다 — 띄우기 전에 보일 CLI 기본(`seen`) · 저장 때 걷힌 권한 모드 자리의 마지막 고르기.
 */
export function freshChatLeaves(
  root: SavedNode,
  newId: () => string,
  seed: (cli: ChatTileSpec["cli"]) => Pick<ChatTileSpec, "seen" | "permMode"> = () => ({}),
): SavedNode {
  return (
    mapTree(root, (leaf) => {
      if (leaf.kind !== "chat" || !leaf.chat) return leaf;
      const chat: ChatTileSpec = { ...seed(leaf.chat.cli), ...leaf.chat, chatId: newId() };
      delete chat.conv;
      delete chat.collabMode;
      return { ...leaf, chat };
    }) ?? root
  );
}

/** `from` 이 `null` 인데 상대 폴더가 있으면 그 칸이 지워진다 — 부르는 쪽이 그때는 옮기지 않는다(`hasRelativeFolders`) */
export function rebaseTemplate(root: SavedNode, from: FolderBase | null, to: FolderBase | null): SavedNode {
  const resolved = resolveTemplate(root, from);
  if (!to) return resolved;
  return mapTree(resolved, (leaf) => relativizeLeaf({ ...leaf }, to)) ?? resolved;
}

/** 사라진 대상을 가리키는 잎은 시작 타일로 — 탭 전체를 실패시키지 않는다 */
export function replaceMissing(
  root: SavedNode,
  missing: (leaf: SavedLeaf) => string | null,
): { root: SavedNode; missing: string[] } {
  const names: string[] = [];
  const out =
    mapTree(root, (leaf) => {
      const name = missing(leaf);
      if (name === null) return leaf;
      if (!names.includes(name)) names.push(name);
      return { kind: "start" };
    }) ?? root;
  return { root: out, missing: names };
}

// ── 첫 AI 칸 ──

/** 템플릿의 AI 칸은 모양을 가리지 않는다 — 시작 화면에서 무엇으로 여느냐가 그 칸의 모양을 정한다 */
export type AiForm = "terminal" | "chat";

/**
 * 첫 AI 칸에 씌울 조각. `cwd` 를 주지 않으면 그 칸의 폴더 그대로(상대 폴더면 상대 그대로 — 모양이 바뀌어도 칸을 옮긴다).
 * 터미널 조각의 `shell` 은 채팅 칸을 터미널로 바꿀 때만 쓴다 — 터미널 칸은 저장된 셸 그대로.
 */
export type FirstAiPatch =
  | { form: "terminal"; autorun: string; cwd?: string; shell?: string }
  | { form: "chat"; chat: Omit<ChatTileSpec, "cwd"> & { cwd?: string } };

function isAiLeaf(leaf: SavedLeaf): boolean {
  return leafChip(leaf) === "ai";
}

export function aiLeafForm(leaf: SavedLeaf): AiForm {
  return leaf.kind === "chat" ? "chat" : "terminal";
}

/** 화면 순서로 첫 AI 칸 — 모양 무관 */
export function firstAiLeaf(root: SavedNode): SavedLeaf | null {
  return templateLeaves(root).find(isAiLeaf) ?? null;
}

/** 채팅 타일은 메인 PC 에서 돈다 — SSH 칸은 채팅으로 바꾸지 않는다 */
export function aiLeafTakes(leaf: SavedLeaf, form: AiForm): boolean {
  return form === "terminal" || leaf.kind !== "ssh";
}

/** 모양도 CLI 도 같으면 바꾸지 않고 저장된 그대로 연다(추가 인자 · 모델 · 권한이 산다) */
export function sameAiLeaf(leaf: SavedLeaf, form: AiForm, cli: string): boolean {
  if (aiLeafForm(leaf) !== form) return false;
  const saved = leaf.kind === "chat" ? leaf.chat?.cli : leaf.autorun;
  const a = saved ? aiIconName(saved) : null;
  return a !== null && a === aiIconName(cli);
}

function leafFolder(leaf: SavedLeaf): string | undefined {
  const v = leaf.kind === "chat" ? leaf.chat?.cwd : leaf.cwd;
  return v ? v : undefined;
}

/**
 * 첫 AI 칸만 바꾼다(모양까지). 칸이 그 모양을 못 받으면(`aiLeafTakes`) 트리 그대로 — 부르는 쪽이 먼저 본다.
 * 모양을 바꾸면 다른 모양에 딸린 칸은 버린다 — 터미널 → 채팅은 셸 · 실행 줄 · 스크롤 줄 수, 채팅 → 터미널은 모델 · 강도 · 권한 · 속도.
 * 로컬 터미널이면 MCP 토큰 표식도 켠다 — AI 타일이다(`newAiPane` 과 같은 규칙 · agy 는 끈다).
 */
export function withFirstAi(root: SavedNode, patch: FirstAiPatch): SavedNode {
  let done = false;
  return (
    mapTree(root, (leaf) => {
      if (done || !isAiLeaf(leaf)) return leaf;
      done = true;
      if (!aiLeafTakes(leaf, patch.form)) return leaf;
      if (patch.form === "chat") {
        const { cwd, ...rest } = patch.chat;
        return { kind: "chat", chat: { ...rest, cwd: cwd ?? leafFolder(leaf) ?? "" } };
      }
      if (leaf.kind === "chat") {
        const cwd = patch.cwd ?? leafFolder(leaf);
        const mcp = aiLineTakesMcpToken(patch.autorun) ? { injectMcpToken: true } : {};
        return { kind: "local", ...(patch.shell ? { shell: patch.shell } : {}), autorun: patch.autorun, ...(cwd ? { cwd } : {}), ...mcp };
      }
      const out: SavedLeaf = { ...leaf, autorun: patch.autorun };
      if (patch.cwd !== undefined) out.cwd = patch.cwd;
      if (out.kind === "local") {
        if (aiLineTakesMcpToken(patch.autorun)) out.injectMcpToken = true;
        else delete out.injectMcpToken;
      }
      return out;
    }) ?? root
  );
}

// ── 읽기 · 미리보기 ──

/** 화면에서 읽는 순서(왼쪽 · 위 먼저) */
export function templateLeaves(root: SavedNode): SavedLeaf[] {
  if (isSavedSplit(root)) return [...templateLeaves(root.a), ...templateLeaves(root.b)];
  return [root];
}

/** 화면의 낱말은 `app.tabTemplates.chip.<이것>` */
export type TemplateChip = "ai" | "ssh" | "shell" | "db" | "files" | "doc" | "image" | "web" | "git" | "empty";

export function leafChip(leaf: SavedLeaf): TemplateChip {
  switch (leaf.kind) {
    case "local":
      return leaf.autorun ? "ai" : "shell";
    case "ssh":
      return leaf.autorun ? "ai" : "ssh";
    case "chat":
      return "ai";
    case "query":
      return "db";
    case "localfs":
    case "sftp":
      return "files";
    case "doc":
      return "doc";
    case "image":
      return "image";
    case "web":
      return "web";
    case "branches":
    case "diff":
      return "git";
    default:
      return "empty";
  }
}

const CHIP_ORDER: readonly TemplateChip[] = ["ai", "ssh", "shell", "db", "files", "doc", "image", "web", "git", "empty"];

export function chipCounts(root: SavedNode): { chip: TemplateChip; n: number }[] {
  const counts = new Map<TemplateChip, number>();
  for (const leaf of templateLeaves(root)) {
    const c = leafChip(leaf);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return CHIP_ORDER.filter((c) => counts.has(c)).map((chip) => ({ chip, n: counts.get(chip) ?? 0 }));
}

/** 0~1 비율의 사각형 */
export interface TemplateCell {
  x: number;
  y: number;
  w: number;
  h: number;
  chip: TemplateChip;
  leaf: SavedLeaf;
}

/** `row` 는 좌우, `col` 은 위아래. `px` 고정 몫은 그림에 넣지 않는다 */
export function templateCells(root: SavedNode): TemplateCell[] {
  const out: TemplateCell[] = [];
  const walk = (n: SavedNode, x: number, y: number, w: number, h: number) => {
    if (!isSavedSplit(n)) {
      out.push({ x, y, w, h, chip: leafChip(n), leaf: n });
      return;
    }
    const r = Math.min(0.95, Math.max(0.05, n.ratio));
    if (n.dir === "row") {
      walk(n.a, x, y, w * r, h);
      walk(n.b, x + w * r, y, w * (1 - r), h);
    } else {
      walk(n.a, x, y, w, h * r);
      walk(n.b, x, y + h * r, w, h * (1 - r));
    }
  };
  walk(root, 0, 0, 1, 1);
  return out;
}

function tailOf(p: string): string {
  const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function folderLabel(p: string | undefined): string | undefined {
  if (!p) return undefined;
  return p === "." ? "." : isRelativeFolder(p) ? p.slice(2) : tailOf(p);
}

export function leafTarget(leaf: SavedLeaf): { host?: string; connId?: string; agent?: string; folder?: string; file?: string; site?: string } {
  const folder = folderLabel(leaf.cwd);
  const agent = leaf.autorun ? leaf.autorun.trim().split(/\s+/)[0] : undefined;
  switch (leaf.kind) {
    case "local":
      return { ...(agent ? { agent } : {}), ...(folder ? { folder } : {}) };
    case "chat": {
      const chatFolder = folderLabel(leaf.chat?.cwd);
      return { ...(leaf.chat ? { agent: leaf.chat.cli } : {}), ...(chatFolder ? { folder: chatFolder } : {}) };
    }
    case "ssh":
      return { host: leaf.adhoc ? (leaf.alias ?? leaf.adhoc.host) : (leaf.alias ?? ""), ...(agent ? { agent } : {}), ...(folder ? { folder } : {}) };
    case "query":
      return leaf.query ? { connId: leaf.query.connId } : {};
    case "sftp":
      return { host: leaf.alias ?? "", ...(leaf.path ? { folder: tailOf(leaf.path) } : {}) };
    case "localfs":
      return leaf.path ? { folder: leaf.path === "." ? "." : isRelativeFolder(leaf.path) ? leaf.path.slice(2) : tailOf(leaf.path) } : {};
    case "doc":
    case "image":
      return { ...(leaf.alias ? { host: leaf.alias } : {}), ...(leaf.path ? { file: tailOf(leaf.path) } : {}) };
    case "web": {
      const site = webHost(leaf.web?.url ?? "");
      return site ? { site } : {};
    }
    default:
      return {};
  }
}

// ── 목록 규칙 ──

export function cleanTemplateName(raw: string): string {
  const name = raw.split(/\s+/u).filter((w) => w !== "").join(" ");
  return [...name].slice(0, MAX_TEMPLATE_NAME).join("");
}

export function findByName(list: readonly TabTemplate[], name: string, exceptId?: string): TabTemplate | undefined {
  const key = cleanTemplateName(name).toLowerCase();
  if (key === "") return undefined;
  return list.find((x) => x.id !== exceptId && x.name.toLowerCase() === key);
}

export function withTemplate(list: readonly TabTemplate[], tpl: TabTemplate): TabTemplate[] {
  return [tpl, ...list.filter((x) => x.id !== tpl.id)].slice(0, MAX_TEMPLATES);
}

export function withoutTemplate(list: readonly TabTemplate[], id: string): TabTemplate[] {
  return list.filter((x) => x.id !== id);
}

export function templatesForProject(list: readonly TabTemplate[], projectId: string): TabTemplate[] {
  return list.filter((x) => x.projectId === projectId);
}

/** 프로젝트를 지우면 그 프로젝트 템플릿도 함께 지운다(사용자 결정) */
export function withoutProjectTemplates(list: readonly TabTemplate[], projectId: string): TabTemplate[] {
  return list.filter((x) => x.projectId !== projectId);
}

export function newTemplateId(): string {
  const rnd = Math.floor(Math.random() * 0x100000000)
    .toString(36)
    .padStart(7, "0");
  return `t-${Date.now().toString(36)}-${rnd}`;
}

// ── 파일 ──

/** 모양을 못 읽으면(깨진 JSON · 모르는 버전) `null` — 부르는 쪽이 그 파일을 덮어쓰지 않게(앞선 판이 남긴 새 형식을 지우지 않는다) */
export function parseTemplates(json: string | null | undefined): TabTemplate[] | null {
  if (json === null || json === undefined || json.trim() === "") return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.version !== TAB_TEMPLATE_VERSION || !Array.isArray(o.templates)) return null;
  const out: TabTemplate[] = [];
  for (const t of o.templates) {
    if (!t || typeof t !== "object") continue;
    const e = t as Record<string, unknown>;
    const id = typeof e.id === "string" ? e.id.trim() : "";
    const name = typeof e.name === "string" ? cleanTemplateName(e.name) : "";
    const root = parseNode(e.root);
    if (id === "" || name === "" || !root || out.some((x) => x.id === id)) continue;
    const projectId = typeof e.projectId === "string" ? e.projectId.trim() : "";
    const savedAt = typeof e.savedAt === "number" && Number.isFinite(e.savedAt) ? e.savedAt : 0;
    out.push({ id, name, ...(projectId ? { projectId } : {}), root, savedAt });
    if (out.length >= MAX_TEMPLATES) break;
  }
  return out;
}

/** 키 순서가 늘 같아야 한다 — 같은 목록 = 같은 글자라 무변경 쓰기를 건너뛴다 */
export function serializeTemplates(list: readonly TabTemplate[]): TabTemplateFile {
  return {
    version: TAB_TEMPLATE_VERSION,
    templates: list.map((x) => ({
      id: x.id,
      name: x.name,
      ...(x.projectId ? { projectId: x.projectId } : {}),
      root: x.root,
      savedAt: x.savedAt,
    })),
  };
}
