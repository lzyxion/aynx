// 채팅 모양 AI 타일 명세(`PaneSpec.chat`)의 순수 층 — 배치 파일 · 창 이관 · 원격 거울로 나가므로 토큰 칸은 없다.

import type { ChatTileCli, ChatTileHost, ChatTileSpec, PaneSpec } from "$lib/session/spec";
import type { TierView } from "$lib/side-chat-api";
import { parseAdhocTarget } from "$lib/quick-connect";
import type { ChatTileTiers } from "./chat-tile-api";
import { collabModeOk, permModeOk } from "./chat-tile-mode";
import { parseAlbumSegments, parseConvChain, saveAlbumSegments } from "$lib/orchestration/producer-history";

const ID_RE = /^ct-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** `orch-tab` 의 `WORD_RE` 와 같은 꼴(서버 `word_ok` 근사) */
const WORD_RE = /^[A-Za-z0-9._:[\]-]{0,64}$/;
const CONV_RE = /^[A-Za-z0-9-]{8,80}$/;
const ANCHOR_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CWD_MAX = 4096;
/** CLI 가 알린 모델 · 강도 낱말(빈 값 없음) */
const CLI_WORD_RE = /^[A-Za-z0-9._:[\]-]{1,64}$/;

/** 복원 · 기억이 받는 CLI */
export const CHAT_TILE_CLIS: readonly ChatTileCli[] = ["claude", "codex", "agy"];

export function chatTileCliOk(v: unknown): v is ChatTileCli {
  return typeof v === "string" && (CHAT_TILE_CLIS as readonly string[]).includes(v);
}

export function chatTileConvOk(v: unknown): v is string {
  return typeof v === "string" && CONV_RE.test(v);
}

/** [여기서 분기]의 기준점 — 서버 `uuid_ok` 와 같은 꼴(Claude 사람 줄 `uuid` · Codex 턴 id) */
export function chatTileAnchorOk(v: unknown): v is string {
  return typeof v === "string" && ANCHOR_RE.test(v);
}

/** 원격 호스트에서 띄울 수 있는 CLI — 서버 `remote::cli_ok`(원격 에이전트 규칙)와 같은 둘. agy 는 원격에 서지 않는다 */
export function chatTileRemoteCli(v: unknown): v is "claude" | "codex" {
  return v === "claude" || v === "codex";
}

const HOST_ALIAS_MAX = 255;

/** 명세의 `host` — 꼴이 틀리면 `null` */
export function chatTileHostOf(raw: unknown): ChatTileHost | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const alias = typeof r.alias === "string" ? r.alias.trim() : "";
  if (alias === "" || alias.length > HOST_ALIAS_MAX || [...alias].some((c) => c.charCodeAt(0) < 0x20)) return null;
  if (r.adhoc === undefined) return { alias };
  const adhoc = parseAdhocTarget(r.adhoc);
  return adhoc ? { alias, adhoc } : null;
}

/** 머리줄 · 탭 이름의 호스트 글자 — 빠른 접속이면 별칭이 곧 화면 이름이다 */
export function chatTileHostName(spec: Pick<ChatTileSpec, "host"> | null | undefined): string | null {
  return spec?.host?.alias ?? null;
}

/** 모델을 고르지 않고 뜬 CLI 가 알린 실제 값(서버 `cliDefault`) — 강도는 모르면 null(Claude 는 설정 읽기 전까지 null) */
export interface ChatTileCliDefault {
  model: string;
  effort: string | null;
}

/** 스냅숏 · 사건의 칸 · 명세의 `seen` · 기억 — 낱말이 아닌 모델이면 칸째 버린다 */
export function cliDefaultOf(raw: unknown): ChatTileCliDefault | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.model !== "string" || !CLI_WORD_RE.test(r.model)) return null;
  return { model: r.model, effort: typeof r.effort === "string" && CLI_WORD_RE.test(r.effort) ? r.effort : null };
}

/** 새 값이 같은 모델이고 강도를 모르면 기억한 강도를 지킨다(Claude 의 `system/init` 에는 강도가 없다) · 모델이 다르면 통째로 */
export function mergeSeen(prev: ChatTileCliDefault | null, next: ChatTileCliDefault): ChatTileCliDefault {
  if (prev && prev.model === next.model && next.effort === null) return { model: next.model, effort: prev.effort };
  return { model: next.model, effort: next.effort };
}

export function sameSeen(a: ChatTileCliDefault | null, b: ChatTileCliDefault | null): boolean {
  return a === null || b === null ? a === b : a.model === b.model && a.effort === b.effort;
}

/** 명세의 `seen` 꼴 — 키 순서 고정 · 모르는 강도는 칸째 뺀다 */
export function seenSpecOf(v: ChatTileCliDefault): NonNullable<ChatTileSpec["seen"]> {
  return v.effort ? { model: v.model, effort: v.effort } : { model: v.model };
}

export type CliSeenMap = Partial<Record<ChatTileSpec["cli"], ChatTileCliDefault>>;

/** CLI 별 기억(`localStorage`)을 읽는다 — 틀린 줄은 버린다 */
export function parseCliSeen(text: string | null): CliSeenMap {
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: CliSeenMap = {};
  for (const cli of CHAT_TILE_CLIS) {
    const v = cliDefaultOf(r[cli]);
    if (v) out[cli] = v;
  }
  return out;
}

/**
 * 새 타일이 물려받을 모드 — 칩 값 중 `plan` 만 뺀다(한 작업의 모드라 새 타일이 계획 모드로 서지 않게).
 * Codex 계획은 권한 모드가 아니다(협업 모드 — 기억하지 않는다). 서버 `last.rs` 의 `mode_ok` 와 같은 표.
 */
export function lastModeOk(cli: string, v: unknown): v is string {
  return v !== "plan" && permModeOk(cli, v);
}

/** 사람이 마지막으로 고른 값(서버 `chat_tile_last` 의 한 줄) — 모델 · 강도 `""` 는 Default(CLI 기본) */
export interface ChatTileLast {
  model: string;
  effort: string;
  permMode?: string;
  /** 자동 압축 기준 %(5..=95 · CLI 하나에 하나) — 없으면 Default */
  compactAt?: number;
}
export type ChatTileLastMap = Partial<Record<ChatTileSpec["cli"], ChatTileLast>>;

/** 서버 표 · 사건 `chat-tile-last` 의 몸 — 낱말이 틀린 줄은 버리고 `lastModeOk` 밖 모드 · 범위 밖 압축 기준은 칸만 버린다 */
export function parseChatTileLast(raw: unknown): ChatTileLastMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const ok = (v: unknown): v is string => typeof v === "string" && WORD_RE.test(v);
  const out: ChatTileLastMap = {};
  for (const cli of CHAT_TILE_CLIS) {
    const row = r[cli];
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const o = row as Record<string, unknown>;
    if (!ok(o.model) || !ok(o.effort)) continue;
    const at = o.compactAt;
    out[cli] = {
      model: o.model,
      effort: o.effort,
      ...(lastModeOk(cli, o.permMode) ? { permMode: o.permMode } : {}),
      ...(Number.isInteger(at) && (at as number) >= 5 && (at as number) <= 95 ? { compactAt: at as number } : {}),
    };
  }
  return out;
}

export function newChatTileId(): string {
  return `ct-${crypto.randomUUID().toLowerCase()}`;
}

export function chatTileIdOk(v: unknown): v is string {
  return typeof v === "string" && ID_RE.test(v);
}

/** id · cli 가 틀리면 `null` — 복원은 그 잎을 시작 타일로 세운다 */
export function parseChatTileSpec(raw: unknown): ChatTileSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!chatTileIdOk(r.chatId)) return null;
  if (!chatTileCliOk(r.cli)) return null;
  const word = (v: unknown) => (typeof v === "string" && WORD_RE.test(v) ? v : "");
  const out: ChatTileSpec = {
    chatId: r.chatId,
    cli: r.cli,
    model: word(r.model),
    effort: word(r.effort),
    cwd: typeof r.cwd === "string" && r.cwd.length <= CWD_MAX ? r.cwd : "",
  };
  // 원격은 agy 가 서지 않는다 — 이 PC 로 조용히 옮기지 않고 잎을 버린다. 원격 포크는 서버가 아직 받지 않는다
  if (r.host !== undefined) {
    const host = chatTileHostOf(r.host);
    if (!host || !chatTileRemoteCli(r.cli)) return null;
    out.host = host;
  }
  if (chatTileConvOk(r.conv)) out.conv = r.conv;
  if (!out.conv && !out.host && chatTileConvOk(r.forkFrom)) out.forkFrom = r.forkFrom;
  // agy 포크(ACP `session/fork`)는 자를 자리가 없다 — 대화 끝에서만 분기한다
  if (out.forkFrom && r.cli !== "agy" && chatTileAnchorOk(r.forkAt)) out.forkAt = r.forkAt;
  const history = out.host ? null : parseConvChain(r.history);
  if (history) out.history = history;
  const albums = out.host ? null : parseAlbumSegments(r.albums);
  if (albums) out.albums = albums;
  // 틀린 모드는 칸만 버린다 — 잎은 사용자 CLI 설정으로 산다
  const modes = chatTileModesOf(r.cli, r.permMode, r.collabMode);
  if (modes.permMode !== null) out.permMode = modes.permMode;
  if (modes.collabMode !== null) out.collabMode = modes.collabMode;
  if (r.cli === "codex" && tierWordOk(r.tier)) out.tier = r.tier;
  const seen = cliDefaultOf(r.seen);
  if (seen) out.seen = seenSpecOf(seen);
  return out;
}

/**
 * 명세 · 서버 값의 권한 모드와 Codex 협업 모드(`default` · `plan`)를 함께 거른다 — 틀린 값은 null.
 * 옛 Codex 명세의 `permMode: "plan"` 은 `readOnly` + 협업 `plan` 으로 옮긴다 — 되살린 계획이 전보다 넓은 권한으로 돌지 않게.
 * 협업 모드는 Codex 만 — Claude 의 계획은 권한 모드 안에 있다.
 */
export function chatTileModesOf(cli: unknown, permMode: unknown, collabMode: unknown): { permMode: string | null; collabMode: string | null } {
  const codex = cli === "codex";
  const collab = codex && collabModeOk(collabMode) ? collabMode : null;
  if (codex && permMode === "plan") return { permMode: "readOnly", collabMode: collab ?? "plan" };
  return { permMode: typeof cli === "string" && permModeOk(cli, permMode) ? permMode : null, collabMode: collab };
}

/** 속도 등급 id 의 꼴(서버 `word_ok` · 32 바이트) — 이 모델이 고를 수 있는지는 `tierOffered` */
export function tierWordOk(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= 32 && WORD_RE.test(v);
}

const TIER_NAME_MAX = 40;
const TIER_DESC_MAX = 120;

/** 스냅숏 · 사건의 등급 표를 칸째 다시 짓는다 — 꼴이 틀린 줄은 버린다 */
export function tiersOf(raw: unknown): ChatTileTiers | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const byModel: Record<string, TierView[]> = {};
  const src = r.byModel && typeof r.byModel === "object" && !Array.isArray(r.byModel) ? (r.byModel as Record<string, unknown>) : {};
  for (const [model, list] of Object.entries(src)) {
    if (!Array.isArray(list)) continue;
    byModel[model] = list.flatMap((x): TierView[] => {
      if (!x || typeof x !== "object") return [];
      const t = x as Record<string, unknown>;
      if (!tierWordOk(t.id)) return [];
      const name = typeof t.name === "string" && t.name.trim() !== "" ? t.name.slice(0, TIER_NAME_MAX) : t.id;
      const description = typeof t.description === "string" ? t.description.slice(0, TIER_DESC_MAX) : "";
      return [{ id: t.id, name, description }];
    });
  }
  return { byModel, thread: tierWordOk(r.thread) ? r.thread : null };
}

/** 그 모델이 알린 등급 — 모르면(목록 전 · 그 모델 칸 없음) 빈 목록 */
export function tierOptions(tiers: ChatTileTiers | null, model: string): TierView[] {
  const list = tiers?.byModel?.[model];
  return Array.isArray(list) ? list.filter((x) => !!x && tierWordOk(x.id)) : [];
}

/** 사람이 고른 등급이 그 모델의 목록에 있다 — 목록을 모르면 거짓(보내지 않는다) */
export function tierOffered(tiers: ChatTileTiers | null, model: string, tier: string): boolean {
  return tierOptions(tiers, model).some((x) => x.id === tier);
}

/**
 * 칩 표 · 속도 줄이 보일 지금 등급(채팅 타일) — 고른 등급은 그 모델의 목록을 몰라도 숨기지 않는다(이름은 다른 모델이 알린 것 · 없으면 id).
 * 숨기면 칩도 끌 길도 없이 등급이 산다.
 */
export function tierNowOf(cli: string, tier: string | null, tiers: ChatTileTiers | null, model: string): TierView | null {
  if (cli !== "codex" || !tier) return null;
  const own = tierOptions(tiers, model).find((o) => o.id === tier);
  if (own) return own;
  const any = Object.values(tiers?.byModel ?? {})
    .flat()
    .find((o) => o.id === tier);
  return { id: tier, name: any?.name ?? tier, description: "" };
}

/** 메뉴의 속도 줄 — 지금 모델의 목록 + 목록 밖의 고른 등급 */
export function tierRowsOf(cli: string, tier: string | null, tiers: ChatTileTiers | null, model: string): TierView[] {
  if (cli !== "codex") return [];
  const opts = tierOptions(tiers, model);
  const now = tierNowOf(cli, tier, tiers, model);
  return now && !opts.some((o) => o.id === now.id) ? [...opts, now] : opts;
}

/** 키 순서가 늘 같아야 한다(자동 저장의 문자열 비교) */
export function saveChatTileSpec(p: ChatTileSpec): ChatTileSpec {
  const out: ChatTileSpec = { chatId: p.chatId, cli: p.cli, model: p.model, effort: p.effort, cwd: p.cwd };
  const host = chatTileHostOf(p.host);
  if (host) out.host = host.adhoc ? { alias: host.alias, adhoc: host.adhoc } : { alias: host.alias };
  if (p.conv) out.conv = p.conv;
  if (!p.conv && p.forkFrom) out.forkFrom = p.forkFrom;
  if (out.forkFrom && p.cli !== "agy" && p.forkAt) out.forkAt = p.forkAt;
  if (p.history?.length) out.history = [...p.history];
  if (p.albums?.length) out.albums = saveAlbumSegments(p.albums);
  if (p.permMode) out.permMode = p.permMode;
  if (p.collabMode) out.collabMode = p.collabMode;
  if (p.tier) out.tier = p.tier;
  const seen = cliDefaultOf(p.seen);
  if (seen) out.seen = seenSpecOf(seen);
  return out;
}

/** 대화 장부의 스트림 이름 — 채팅 잎은 셸이 없어 `chatId` 가 그 자리다 */
export function paneStreamOf(pane: Pick<PaneSpec, "id" | "kind" | "chat" | "historyStreamId">): string | undefined {
  return pane.kind === "chat" ? pane.chat?.chatId : (pane.historyStreamId ?? pane.id);
}

/**
 * 연결이 선 대화를 명세의 `conv` 로 — 고칠 것이 없으면 `null`. 연결을 풀어도(`null`) 지우지 않는다(`conv` 는 다시 세울 때의 resume 열쇠).
 * 원격 창은 메인 PC 의 명세를 고치지 않는다.
 */
export function chatSpecWithConv(chat: ChatTileSpec | undefined, conv: string | null, remote: boolean): ChatTileSpec | null {
  if (!chat || conv === null || remote || (chat.conv === conv && !chat.forkFrom)) return null;
  const next: ChatTileSpec = { ...chat, conv };
  delete next.forkFrom;
  delete next.forkAt;
  return next;
}
