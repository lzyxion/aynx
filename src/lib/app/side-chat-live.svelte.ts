import { untrack } from "svelte";
import { listen } from "../ipc";
import {
  onSideChatEvent,
  seqStep,
  sideChatAttach,
  sideChatCliSettings,
  sideChatClose,
  sideChatCompact,
  sideChatDecide,
  sideChatForgetAllow,
  sideChatInterrupt,
  sideChatLink,
  sideChatList,
  sideChatMcpStatus,
  sideChatOpen,
  sideChatSend,
  sideChatSetEffort,
  sideChatSetModel,
  sideChatSetPermMode,
  sideChatSetTier,
  type Decision,
  type PermMode,
  type SideChatPermView,
  type SideChatAnyCli,
  type SideChatEvent,
  type SideChatLinkView,
  type SideChatSnapshot,
} from "$lib/side-chat-api";
import {
  addSent,
  clearEnded,
  emptyLive,
  foldLive,
  markSendFailed,
  setSentLink,
  pendingPermissions,
  seedLive,
  type LiveState,
} from "$lib/side-chat-live";
import { hasReason, stripReason } from "$lib/error-reason";
import { isImageName } from "$lib/pane/composer-attachments";
import { sideChatOpenMode } from "$lib/side-chat";
import { sideChatResolvedBy, sideChatTurnNotifyKind } from "$lib/side-chat-notify";
import { notifySideChat } from "$lib/app/side-chat-notify";
import { sideChatBannerSignal } from "$lib/app/agent-banners.svelte.js";
import { noteSideChatConversation, setSideChatTiles, sideChats } from "$lib/app/side-chats.svelte.js";
import { pushKnownLinks, sameLinkStreams, withTileLink, withoutTileLink, type SideChatTileLink } from "$lib/side-chat-link";
import { t } from "$lib/i18n/i18n.svelte.js";
import { emptyMeters, foldMeters, metersOf, sideModelNow, type SideMeters } from "$lib/chat/side-meters";
import { addCompactTrace, measureCompactTrace, type CompactTrace } from "$lib/chat/compact-traces";
import { CliSettingsAsks, cliSettingsWanted } from "$lib/chat/cli-settings-ask";
import { COMPACT_WAIT_MS } from "$lib/chat-tile/chat-tile-context";
import { MCP_SLOW_MS, MCP_WAIT_MS, type McpAsk } from "$lib/chat-tile/chat-tile-mcp";
import { chatTileErrorText } from "$lib/chat-tile/chat-tile-text";
import { tierOffered } from "$lib/chat-tile/spec";
import { rememberSideCliLists, rememberSideCliSeen } from "$lib/app/chat-tile-seen";
import { adoptedTurnEnd, type TurnEnd } from "$lib/chat/turn-end";

/**
 * 사이드 채팅의 지금 상태 — 채팅마다 세션 서버의 채팅 프로세스와 맞춘 사본(저장하지 않는다 · F5 = 다시 attach). 주 창만 쓴다.
 * - 구독을 먼저 걸고 attach 한다 — 거꾸로면 사이 사건을 잃는다. 스냅숏을 기다리는 동안 온 사건은 모았다가 뒤에 본다.
 * - 사건 broadcast 는 빠질 수 있다 — `seq` 빈틈이면 다시 attach 한다.
 * - CLI 를 바꾸면 서버가 새 항목을 세워 `seq` 가 0 부터다 — 옛 사본을 잇지 않는다.
 */

export interface SideChatTarget {
  id: string;
  cli: SideChatAnyCli;
  model: string;
  /** 빈 값 = CLI 기본 */
  effort: string;
  conversation: string | null;
  /** 갈라 올 원본 대화 — 그 CLI 의 대화가 서기 전까지만 `fork{from}` 으로 연다(`sideChatOpenMode`) */
  fork: string | null;
  /** 연결 순서대로 */
  links: string[];
}

export interface SideChatLive {
  cli: SideChatAnyCli;
  state: LiveState;
  epoch: number;
  seq: number;
  /** 거짓이면 사건을 모은다 */
  attached: boolean;
  sending: boolean;
  error: string | null;
  unseen: boolean;
  /** 기록 파일이 있다고 볼 수 있을 때만 선다 — 새 대화는 첫 턴이 끝날 때(아직 없는 파일을 읽어 오류를 띄우지 않게) */
  historyConv: string | null;
  /** 서버가 모르는 타일은 "닫힘" 보기로 채운다 */
  links: SideChatLinkView[];
  /** 맥락 · 압축 · MCP 상태 · 속도 등급 · CLI 기본 — 채팅 타일과 같은 칸(`chat/side-meters`) */
  meters: SideMeters;
  /** 이 창이 본 압축 끝 — 채팅 타일과 같은 흔적 줄(`chat/compact-traces` · 메모리뿐) */
  compactions: CompactTrace[];
}

const lives = $state<Record<string, SideChatLive>>({});
let shown = $state<string | null>(null);
/**
 * 완료 확인 공유(`app/agent-seen`)의 재료 — 사건으로 받은 턴 끝과 스냅숏으로 안 턴 끝(`adoptedTurnEnd` — 채팅 타일과 같은 규칙)을 적는다.
 * 다음 `turnStarted` · 닫기가 걷는다. 스냅숏 쪽은 재료만이다 — 이 창의 알림 · 안 본 표식은 사건에서만 선다.
 */
const turnEnds = $state<Record<string, TurnEnd>>({});

const targets = new Map<string, SideChatTarget>();
const subs = new Map<string, () => void>();
const joining = new Map<string, Promise<void>>();
const buffers = new Map<string, SideChatEvent[]>();
const resyncing = new Set<string>();
/** 실패한 붙기 — 같은 뜻으로는 다시 열지 않거나(`settled`) 간격을 둔다 */
const failedJoins = new Map<string, { key: string; at: number; settled: boolean }>();
const JOIN_RETRY_MS = 3000;
/** 저절로 풀리지 않는 거절 — 사람이 그 채팅을 떠났다 오거나 뜻을 바꿔야 다시 연다 */
const SETTLED_REASON = /\[(bad-[a-z-]+|wrong-chat-kind|conversation-in-chat-tile|conversation-not-found|conversation-folder-missing|cli-not-found|main-window-only|server-outdated|too-many-links)\]/;
let clientSeq = 0;
let reconnectWatch = false;
const settingsAsks = new CliSettingsAsks();

export function sideChatLiveOf(id: string): SideChatLive | null {
  return lives[id] ?? null;
}

export function sideChatDot(id: string): "permission" | "running" | "finished" | null {
  const l = lives[id];
  if (!l) return null;
  if (pendingPermissions(l.state).length > 0) return "permission";
  if (l.state.status === "running" || l.sending) return "running";
  return l.unseen ? "finished" : null;
}

export function shownSideChat(): string | null {
  return shown;
}

export function setShownSideChat(id: string | null): void {
  // 떠났다 돌아오면 다시 한 번 연다 — 막힌 까닭(채팅 타일 등)을 사람이 풀었을 수 있다
  if (shown !== null && shown !== id) failedJoins.delete(shown);
  shown = id;
  if (id && lives[id]?.unseen) lives[id].unseen = false;
}

export function sideChatTurnEnd(id: string): TurnEnd | null {
  return turnEnds[id] ?? null;
}

export function sideChatTurnEnds(): Readonly<Record<string, TurnEnd>> {
  return turnEnds;
}

export function seenSideChatElsewhere(id: string): void {
  if (lives[id]?.unseen) lives[id].unseen = false;
}

// ── 실패 문구 ──

/** 서버 오류 글은 영어뿐이라 이유 코드로 고른다 */
export function sideChatErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (hasReason(msg, "start-timeout")) return t("app.chatDock.err.startTimeout");
  if (hasReason(msg, "exited")) return t("app.chatDock.err.exited");
  if (hasReason(msg, "main-window-only")) return t("app.chatDock.err.mainOnly");
  if (hasReason(msg, "session-gone")) return t("app.chatDock.err.gone");
  if (hasReason(msg, "bad-effort")) return t("app.chatDock.err.badEffort");
  if (hasReason(msg, "bad-link")) return t("app.chatDock.err.badLink");
  if (hasReason(msg, "too-many-links")) return t("app.chatDock.err.tooManyLinks");
  if (hasReason(msg, "conversation-in-chat-tile")) return t("app.chatDock.err.inChatTile");
  if (hasReason(msg, "conversation-not-found")) return t("app.chatDock.err.forkNotFound");
  if (hasReason(msg, "conversation-folder-missing")) return t("app.chatDock.err.forkFolder");
  if (hasReason(msg, "cli-not-found")) return t("app.chatDock.err.cliNotFound");
  if (hasReason(msg, "server-outdated")) return stripReason(msg);
  if (hasReason(msg, "turn-held")) return t("app.chatDock.err.turnHeld");
  // 이유 코드는 `server::side_chat` 의 `images_in` · `files_in` 과 맞춘다
  if (hasReason(msg, "too-many-attachments") || hasReason(msg, "too-many-images")) return t("app.chatDock.err.tooMany");
  if (hasReason(msg, "file-too-big") || hasReason(msg, "image-too-big")) return t("app.chatDock.err.tooBig");
  const attachFails = ["file-outside", "file-missing", "file-not-file", "file-dest", "file-copy", "image-outside", "image-missing", "image-not-file", "image-type"] as const;
  if (attachFails.some((r) => hasReason(msg, r))) {
    return t("app.chatDock.err.attachment");
  }
  return stripReason(msg);
}

// ── 붙기 · 다시 맞추기 ──

/** 서버 표에 없거나 다른 CLI 로 서 있으면 지금 뜻으로 연다(띄우지 않는다) */
async function snapshotOf(tg: SideChatTarget): Promise<SideChatSnapshot> {
  try {
    const snap = await sideChatAttach(tg.id);
    if (snap.cli === tg.cli) return snap;
  } catch (e) {
    if (!hasReason(String(e), "session-gone")) throw e;
  }
  return await sideChatOpen({
    chat: tg.id,
    cli: tg.cli,
    model: tg.model,
    effort: tg.effort || null,
    mode: sideChatOpenMode(tg.conversation, tg.fork),
  });
}

function adopt(id: string, cli: SideChatAnyCli, snap: SideChatSnapshot, prev: SideChatLive | null): void {
  failedJoins.delete(id);
  const same = prev !== null && prev.cli === cli;
  const state = seedLive(snap, same ? prev.state : null);
  const conv = snap.conversationId;
  // 갈라 온 채팅은 첫 턴 전까지 원본 대화의 기록을 보인다
  const known = targets.get(id)?.conversation ?? targets.get(id)?.fork ?? null;
  lives[id] = {
    cli,
    state,
    epoch: snap.epoch,
    seq: snap.seq,
    attached: true,
    sending: same ? prev.sending : false,
    error: null,
    unseen: same ? prev.unseen : false,
    historyConv:
      (same ? prev.historyConv : null) ??
      known ??
      (snap.status === "running" || (same && state.ended > prev.state.ended) ? conv : null),
    links: snap.links ?? [],
    meters: metersOf(snap, same ? prev.meters : null),
    compactions: same ? prev.compactions : [],
  };
  // 꼬리 사건(`buf`)보다 먼저 — 그 뒤의 turnStarted · turnEnded 가 덮는다
  const end = adoptedTurnEnd(turnEnds[id] ?? null, snap, {}, !same || state.ended > prev.state.ended);
  if (!end) delete turnEnds[id];
  else if (end !== turnEnds[id]) turnEnds[id] = end;
  noteCliDefault(id);
  // 저장된 연결이 사람의 뜻이고 서버 표가 따른다 — 서버가 재시작 · TTL 로 잊었으면 다시 건다
  const want = targets.get(id)?.links ?? [];
  if (!sameLinkStreams(want.map((stream) => ({ stream })), snap.links ?? [])) void pushLinks(id);
  if (snap.status === "running" && conv) noteConversation(id, cli, conv);
  const buf = buffers.get(id) ?? [];
  buffers.delete(id);
  for (const e of buf) apply(id, e);
}

function joinKey(tg: SideChatTarget): string {
  return JSON.stringify([tg.cli, tg.model, tg.effort, tg.conversation, tg.fork]);
}

/**
 * 부르는 쪽 효과가 사본(`lives`)을 추적하지 않게 한다 — 추적하면 실패가 쓴 사본에 효과가 다시 돌아 open 이 끝없이 간다.
 */
export function joinSideChat(tg: SideChatTarget): Promise<void> {
  return untrack(() => joinUntracked(tg));
}

function joinUntracked(tg: SideChatTarget): Promise<void> {
  targets.set(tg.id, tg);
  // 다시 맞추는 중(그동안 `attached` 가 거짓)이면 그쪽이 붙인다 — 여기서 새로 세우면 그 사이 보낸 내 말이 지워진다
  if (lives[tg.id]?.attached || resyncing.has(tg.id)) return Promise.resolve();
  const running = joining.get(tg.id);
  if (running) return running;
  const failed = failedJoins.get(tg.id);
  if (failed && failed.key === joinKey(tg) && (failed.settled || Date.now() - failed.at < JOIN_RETRY_MS)) return Promise.resolve();
  watchReconnect();
  const p = (async () => {
    try {
      buffers.set(tg.id, buffers.get(tg.id) ?? []);
      if (!subs.has(tg.id)) subs.set(tg.id, await onSideChatEvent(tg.id, (e) => onEvent(tg.id, e)));
      const snap = await snapshotOf(tg);
      adopt(tg.id, tg.cli, snap, lives[tg.id] ?? null);
    } catch (e) {
      failedJoins.set(tg.id, { key: joinKey(tg), at: Date.now(), settled: SETTLED_REASON.test(String(e)) });
      const prev = lives[tg.id];
      lives[tg.id] = {
        cli: tg.cli,
        state: prev?.state ?? emptyLive("stopped", tg.model, tg.conversation),
        epoch: prev?.epoch ?? 0,
        seq: prev?.seq ?? 0,
        attached: false,
        sending: false,
        error: sideChatErrorText(e),
        unseen: false,
        historyConv: tg.conversation ?? tg.fork,
        links: prev?.links ?? [],
        meters: prev?.meters ?? emptyMeters(),
        compactions: prev?.compactions ?? [],
      };
    } finally {
      joining.delete(tg.id);
    }
  })();
  joining.set(tg.id, p);
  return p;
}

export async function joinLiveSideChats(known: (id: string) => SideChatTarget | null): Promise<void> {
  let rows: Awaited<ReturnType<typeof sideChatList>> = [];
  try {
    rows = await sideChatList();
  } catch {
    return;
  }
  for (const r of rows) {
    const tg = known(r.chat);
    if (tg) void joinSideChat(tg);
  }
}

async function resync(id: string): Promise<void> {
  const tg = targets.get(id);
  const cur = lives[id];
  if (!tg || resyncing.has(id)) return;
  resyncing.add(id);
  if (cur) cur.attached = false;
  buffers.set(id, buffers.get(id) ?? []);
  try {
    const snap = await snapshotOf(tg);
    adopt(id, tg.cli, snap, lives[id] ?? null);
  } catch (e) {
    const l = lives[id];
    if (l) {
      l.attached = true; // 사건은 다시 받는다 — 다음 빈틈 · 보내기가 또 맞춘다
      l.error = sideChatErrorText(e);
    }
  } finally {
    resyncing.delete(id);
  }
}

/** 턴이 한 번 선 대화만 이어 가기 대상이다(서버와 같은 규칙) */
function noteConversation(id: string, cli: SideChatAnyCli, conv: string): void {
  noteSideChatConversation(id, cli, conv);
  const tg = targets.get(id);
  if (tg && tg.cli === cli) targets.set(id, { ...tg, conversation: conv });
}

function onEvent(id: string, e: SideChatEvent): void {
  const l = lives[id];
  if (!l || !l.attached) {
    buffers.get(id)?.push(e);
    return;
  }
  apply(id, e);
}

function apply(id: string, e: SideChatEvent): void {
  const l = lives[id];
  if (!l) return;
  const step = seqStep(l.seq, e.seq);
  if (step === "drop") return;
  if (step === "gap") {
    void resync(id);
    return;
  }
  l.seq = e.seq;
  l.epoch = e.epoch;
  const ended = l.state.ended;
  const pending = pendingPermissions(l.state).length;
  l.state = foldLive(l.state, e.ev);
  l.meters = foldMeters(l.meters, e.ev, targets.get(id)?.model ?? l.state.model);
  if (e.ev.t === "compaction" && e.ev.phase === "done") l.compactions = addCompactTrace(l.compactions, e.ev.preTokens ?? null, e.ev.postTokens ?? null);
  if (e.ev.t === "contextUsage") l.compactions = measureCompactTrace(l.compactions, e.ev.used, e.ev.source);
  if (e.ev.t === "cliDefault") noteCliDefault(id);
  if (e.ev.t === "ready") noteReady(id);
  if (e.ev.t === "cliDefault" || e.ev.t === "exited") settingsAsks.done(id);
  if ((e.ev.t === "mcpStatus" && e.ev.source === "list") || (e.ev.t === "notice" && e.ev.code === "mcp-status-failed")) endMcpWait(id);
  const nowPending = pendingPermissions(l.state).length;
  // 알림보다 먼저 — 턴 끝의 새 알림이 곧바로 풀리지 않게
  sideChatBannerSignal(id, sideChatResolvedBy({ turnStarted: e.ev.t === "turnStarted", permissionsCleared: pending > 0 && nowPending === 0 }));
  if (nowPending > pending) notifySideChat(id, "permission", shown === id);
  if (e.ev.t === "turnStarted") delete turnEnds[id];
  if (e.ev.t === "turnEnded") {
    // 알림보다 먼저 — 알림과 같은 순간에 완료 확인의 재료가 선다(`app/agent-seen`)
    turnEnds[id] = { epoch: e.epoch, seq: e.seq };
    const kind = sideChatTurnNotifyKind(e.ev.outcome);
    if (kind) notifySideChat(id, kind, shown === id);
  }
  const conv = l.state.conversationId;
  const changed = e.ev.t === "notice" && e.ev.code === "conversation-changed" && l.state.status === "running";
  if ((e.ev.t === "turnStarted" || changed) && conv) {
    // 기록 열쇠는 아직 세우지 않는다 — 새 대화의 기록 파일은 첫 턴 중에 막 생긴다
    noteConversation(id, l.cli, conv);
  }
  if (l.state.ended !== ended) {
    if (conv) l.historyConv = conv;
    if (shown !== id) l.unseen = true;
  }
}

/**
 * CLI 별 "마지막으로 확인한 모델" 기억(`app/chat-tile-seen` 의 사이드 채팅 칸 — 채팅 타일과 따로)을 채운다 — 이어 가거나 갈라 온 대화가 아닐 때만
 * (이어 간 대화의 값은 그 대화의 마지막 모델이다 · 사이드 채팅 서버는 처음 모델을 알리지 않는다 — `defaultKnown` 은 늘 거짓).
 */
function noteCliDefault(id: string): void {
  const v = lives[id]?.meters.cliDefault;
  const tg = targets.get(id);
  if (!v || !tg || tg.conversation !== null || tg.fork !== null) return;
  rememberSideCliSeen(tg.cli, v);
}

/** 띄우기 전 메뉴의 CLI 별 기억(사이드 채팅 칸) — Default 강도(`""`)는 고르지 않은 새 대화의 것만 */
function noteReady(id: string): void {
  const ready = lives[id]?.state.ready;
  const tg = targets.get(id);
  if (!ready || !tg) return;
  rememberSideCliLists(tg.cli, ready, tg.model === "" && tg.conversation === null && tg.fork === null);
}

function watchReconnect(): void {
  if (reconnectWatch || typeof window === "undefined") return;
  reconnectWatch = true;
  void listen("session-server-connected", () => {
    for (const id of Object.keys(lives)) void resync(id);
  }).catch(() => {});
}

// ── 조작 ──

async function withEpoch<T>(id: string, run: (epoch: number) => Promise<T>): Promise<T> {
  const l = lives[id];
  try {
    return await run(l?.epoch ?? 0);
  } catch (e) {
    const s = String(e);
    if (!hasReason(s, "stale-chat") && !hasReason(s, "session-gone")) throw e;
    await resync(id);
    return await run(lives[id]?.epoch ?? 0);
  }
}

/** 보냈으면 그 말의 `clientId`, 못 보냈으면 `null` */
export function sendSideChat(
  id: string,
  text: string,
  linkNames: Readonly<Record<string, string>> | null = null,
  images: readonly { path: string; name: string }[] = [],
): string | null {
  const l = lives[id];
  if (!l || l.sending || l.state.status === "running" || (text.trim() === "" && images.length === 0)) return null;
  const clientId = `c${Date.now().toString(36)}${(++clientSeq).toString(36)}`;
  l.state = addSent(l.state, text, clientId, images.map((im) => im.name));
  l.sending = true;
  l.error = null;
  void (async () => {
    try {
      // 그림 / 파일 판정(`isImageName`)은 서버와 같은 표다
      const pics = images.filter((im) => isImageName(im.path)).map((im) => im.path);
      const files = images.filter((im) => !isImageName(im.path)).map((im) => im.path);
      const r = await withEpoch(id, (epoch) => sideChatSend(id, epoch, text, clientId, linkNames, pics, files));
      const now = lives[id];
      if (now && r.epoch > now.epoch) now.epoch = r.epoch;
      if (now && r.link) now.state = setSentLink(now.state, clientId, r.link);
    } catch (e) {
      const now = lives[id];
      if (now) {
        now.state = markSendFailed(now.state, clientId);
        now.error = sideChatErrorText(e);
      }
    } finally {
      const now = lives[id];
      if (now) now.sending = false;
    }
  })();
  return clientId;
}

export async function interruptSideChat(id: string): Promise<void> {
  try {
    await withEpoch(id, (epoch) => sideChatInterrupt(id, epoch));
  } catch (e) {
    const l = lives[id];
    if (l) l.error = sideChatErrorText(e);
  }
}

/** 방 멤버는 일반 채팅 사건을 내지 않는다. 방의 pending 스냅숏에 찍힌 세대에만 답한다.
 * 서버가 방 멤버에게 허용한 일반 채팅 명령은 side_chat_decide 하나다. */
export function decideMemberPermission(chatId: string, epoch: number, requestId: string, decision: Decision, remember: boolean) {
  return sideChatDecide(chatId, epoch, requestId, decision, null, remember && decision === "allow");
}

/** 사람의 그 자리 권한 결정 — `remember` 의 종류는 서버가 기다리는 요청에서 읽는다 */
export async function decideSideChat(id: string, requestId: string, decision: Decision, remember = false): Promise<void> {
  try {
    await withEpoch(id, (epoch) => sideChatDecide(id, epoch, requestId, decision, null, remember && decision === "allow"));
  } catch (e) {
    if (hasReason(String(e), "unknown-request")) {
      void resync(id);
      return;
    }
    const l = lives[id];
    if (l) l.error = sideChatErrorText(e);
  }
}

function adoptPerm(id: string, v: SideChatPermView): void {
  const l = lives[id];
  if (l) l.state = { ...l.state, perm: { mode: v.mode === "auto" ? "auto" : "manual", allow: Array.isArray(v.allow) ? v.allow : [] } };
}

/** Auto 로 바꾸면 서버가 기다리는 카드도 허용으로 답한다 */
export async function setSideChatPermMode(id: string, mode: PermMode): Promise<void> {
  try {
    adoptPerm(id, await sideChatSetPermMode(id, mode));
  } catch (e) {
    const l = lives[id];
    if (l) l.error = sideChatErrorText(e);
  }
}

export async function forgetSideChatAllow(id: string, kind: string): Promise<void> {
  try {
    adoptPerm(id, await sideChatForgetAllow(id, kind));
  } catch (e) {
    const l = lives[id];
    if (l) l.error = sideChatErrorText(e);
  }
}

/** 빈 값(CLI 기본)은 대화 중 바꿀 수 없어 프로세스를 닫고 같은 대화로 다시 연다 */
export async function setSideChatModel(tg: SideChatTarget): Promise<void> {
  targets.set(tg.id, tg);
  const l = lives[tg.id];
  try {
    if (tg.model === "") {
      if (l && l.state.status !== "stopped") await sideChatClose(tg.id);
      await reopen(tg);
      return;
    }
    await withEpoch(tg.id, (epoch) => sideChatSetModel(tg.id, epoch, tg.model));
    const now = lives[tg.id];
    if (now) {
      now.state = { ...now.state, model: tg.model };
      now.meters = { ...now.meters, cliDefault: null };
    }
    // 새 모델이 고를 수 없는 속도 등급이면 CLI 기본으로 — 채팅 타일과 같다
    const m = lives[tg.id]?.meters;
    if (m?.tier && m.tiers && !tierOffered(m.tiers, tg.model, m.tier)) await setSideChatTier(tg.id, "");
  } catch (e) {
    const now = lives[tg.id];
    if (now) now.error = sideChatErrorText(e);
  }
}

export async function setSideChatEffort(tg: SideChatTarget): Promise<void> {
  targets.set(tg.id, tg);
  try {
    await withEpoch(tg.id, (epoch) => sideChatSetEffort(tg.id, epoch, tg.effort || null));
    const now = lives[tg.id];
    if (now) now.state = { ...now.state, effort: tg.effort || null };
  } catch (e) {
    const now = lives[tg.id];
    if (now) now.error = sideChatErrorText(e);
  }
}

/** 띄우지 않는다 — 다른 CLI 면 서버가 옛 프로세스를 닫고 새 항목을 세운다 */
async function reopen(tg: SideChatTarget): Promise<void> {
  const prev = lives[tg.id] ?? null;
  if (prev) prev.attached = false;
  buffers.set(tg.id, buffers.get(tg.id) ?? []);
  const snap = await sideChatOpen({
    chat: tg.id,
    cli: tg.cli,
    model: tg.model,
    effort: tg.effort || null,
    mode: sideChatOpenMode(tg.conversation, tg.fork),
  });
  // CLI 가 바뀌면 서버 항목이 새것이라 `seq` 가 0 부터다 — 옛 사본을 잇지 않는다
  const fresh = !prev || prev.cli !== tg.cli || snap.seq < prev.seq;
  if (fresh && prev) {
    delete lives[tg.id];
    delete turnEnds[tg.id];
    adopt(tg.id, tg.cli, snap, null);
    const now = lives[tg.id];
    if (now) now.historyConv = tg.conversation ?? tg.fork;
    return;
  }
  adopt(tg.id, tg.cli, snap, prev);
}

export async function switchSideChatCli(tg: SideChatTarget): Promise<void> {
  targets.set(tg.id, tg);
  try {
    await reopen(tg);
  } catch (e) {
    const l = lives[tg.id];
    if (l) l.error = sideChatErrorText(e);
  }
}

export async function restartSideChat(tg: SideChatTarget): Promise<void> {
  targets.set(tg.id, tg);
  try {
    await reopen(tg);
    const l = lives[tg.id];
    if (l) l.state = { ...l.state, entries: l.state.entries.filter((e) => e.kind !== "exited") };
  } catch (e) {
    const l = lives[tg.id];
    if (l) l.error = sideChatErrorText(e);
  }
}

// ── 압축 · 속도 등급 · MCP 상태 — 채팅 타일의 같은 op 와 같은 규칙 · 거절 문구도 같다(`chatTileErrorText`) ──

const compactMarks = new Map<string, symbol>();

/** 띄우지 않는다. 턴이 서면 바쁨을 풀고, 오지 않으면 잠시 뒤 푼다. 빈 지침은 없음으로 보낸다 */
export async function compactSideChat(id: string, instructions?: string | null): Promise<boolean> {
  const l = lives[id];
  if (!l || l.state.status === "running" || l.sending || l.meters.compactBusy) return false;
  const instr = instructions && instructions.trim() !== "" ? instructions : null;
  const mark = Symbol();
  compactMarks.set(id, mark);
  l.meters = { ...l.meters, compactBusy: true };
  l.error = null;
  const release = () => {
    if (compactMarks.get(id) !== mark) return;
    compactMarks.delete(id);
    const after = lives[id];
    if (after?.meters.compactBusy) after.meters = { ...after.meters, compactBusy: false };
  };
  const timer = setTimeout(release, COMPACT_WAIT_MS);
  try {
    await withEpoch(id, (epoch) => sideChatCompact(id, epoch, instr));
    return true;
  } catch (e) {
    clearTimeout(timer);
    const after = lives[id];
    if (after) after.error = chatTileErrorText(e);
    release();
    return false;
  }
}

/** 등급 표의 열쇠 — 고른 모델 · 없으면 CLI 가 알린 실효 이름 */
export function sideChatTierModel(id: string): string {
  const l = lives[id];
  return l ? sideModelNow(l.meters, targets.get(id)?.model ?? "", l.state.model) : "";
}

/** `""` = CLI 기본 — 등급은 지금 모델의 목록에 있는 id 만 보낸다 */
export async function setSideChatTier(id: string, tier: string): Promise<boolean> {
  const l = lives[id];
  if (!l || l.cli !== "codex") return false;
  const value = tier === "" ? null : tier;
  if (value !== null && !tierOffered(l.meters.tiers, sideChatTierModel(id), value)) return false;
  try {
    await withEpoch(id, (epoch) => sideChatSetTier(id, epoch, value));
    const now = lives[id];
    if (now) now.meters = { ...now.meters, tier: value };
    return true;
  } catch (e) {
    const now = lives[id];
    if (now) now.error = chatTileErrorText(e);
    return false;
  }
}

const mcpMarks = new Map<string, symbol>();
const mcpTimers = new Map<string, ReturnType<typeof setTimeout>[]>();

function endMcpWait(id: string): void {
  for (const x of mcpTimers.get(id) ?? []) clearTimeout(x);
  mcpTimers.delete(id);
  mcpMarks.delete(id);
}

function setMcpAsk(id: string, ask: McpAsk | null, error: string | null = null): void {
  const l = lives[id];
  if (l) l.meters = { ...l.meters, mcpAsk: ask, mcpError: error };
}

/**
 * 사람이 연 MCP 상태 보기의 읽기 한 번 — 묻는 중이면 보내지 않는다. 답은 사건 `mcpStatus{list}` 로 온다.
 * 거짓 답(프로세스 없음 · 옛 서버)은 받은 것만 보인다(`lastTurn`). 시한을 넘으면 멈출 뿐 다시 묻지 않는다.
 */
export async function askSideChatMcpStatus(id: string): Promise<boolean> {
  const l = lives[id];
  if (!l || l.meters.mcpAsk === "asking" || l.meters.mcpAsk === "slow") return false;
  endMcpWait(id);
  const mark = Symbol();
  mcpMarks.set(id, mark);
  setMcpAsk(id, "asking");
  const still = () => mcpMarks.get(id) === mark;
  const phase = (to: McpAsk, done: boolean) => () => {
    if (!still()) return;
    if (done) endMcpWait(id);
    setMcpAsk(id, to);
  };
  mcpTimers.set(id, [setTimeout(phase("slow", false), MCP_SLOW_MS), setTimeout(phase("timeout", true), MCP_WAIT_MS)]);
  try {
    const asked = await withEpoch(id, (epoch) => sideChatMcpStatus(id, epoch));
    if (!asked) phase("lastTurn", true)();
    return asked;
  } catch (e) {
    if (still()) {
      endMcpWait(id);
      setMcpAsk(id, null, chatTileErrorText(e));
    }
    return false;
  }
}

/** 사람이 연 모델 메뉴의 설정 읽기 한 번 — 채팅 타일 `askCliSettings` 와 같은 조건 · 중복 억제. 답은 사건 `cliDefault` 로 칩 막대 · 메뉴 강도 머리를 채운다 */
export async function askSideChatCliSettings(id: string): Promise<boolean> {
  const l = lives[id];
  if (!l || !cliSettingsWanted(l.cli, targets.get(id)?.model ?? l.state.model, l.state.status)) return false;
  return settingsAsks.ask(id, () => withEpoch(id, (epoch) => sideChatCliSettings(id, epoch)));
}

// ── 연결 칩 ──

/** 채팅마다 차례로 건다 — 빨리 여러 번 고쳐도 서버가 마지막 뜻으로 끝나게 */
const linkPushes = new Map<string, Promise<void>>();

function pushLinks(id: string): Promise<void> {
  const p = (linkPushes.get(id) ?? Promise.resolve()).then(() => sendLinks(id));
  linkPushes.set(id, p);
  void p.finally(() => {
    if (linkPushes.get(id) === p) linkPushes.delete(id);
  });
  return p;
}

function closedView(stream: string): SideChatLinkView {
  return { stream, code: null, label: null, kind: null, readable: false, closed: true };
}

/** 서버 표에 없음은 조용히 — 다시 붙을 때 건다 */
function linkFailed(id: string, e: unknown): void {
  const l = lives[id];
  const msg = String(e);
  if (!l || hasReason(msg, "session-gone")) return;
  l.error = hasReason(msg, "server-outdated") ? t("app.chatDock.err.linksOutdated") : sideChatErrorText(e);
}

/** 모르는 타일(`[bad-link]`)은 저장에 둔 채 보기만 "닫힘" — 사람이 × 로 뺀다 */
async function sendLinks(id: string): Promise<void> {
  if (!lives[id]?.attached) return;
  const want = [...(targets.get(id)?.links ?? [])];
  let views: SideChatLinkView[];
  try {
    views = await pushKnownLinks(
      want,
      async (streams) => (await sideChatLink(id, streams)).links,
      (e) => hasReason(String(e), "bad-link"),
    );
  } catch (e) {
    linkFailed(id, e);
    return;
  }
  const l = lives[id];
  if (!l) return;
  const known = new Map(views.map((v) => [v.stream, v]));
  l.links = want.map((s) => known.get(s) ?? closedView(s));
}

/** 서버 표에 아직 없으면(붙기 전) 붙을 때 [`adopt`] 가 건다 */
export async function setSideChatLinks(id: string, tiles: readonly SideChatTileLink[]): Promise<void> {
  setSideChatTiles(id, tiles);
  const tg = targets.get(id);
  if (tg) targets.set(id, { ...tg, links: tiles.map((x) => x.stream) });
  if (!lives[id]?.attached) return;
  await pushLinks(id);
}

function storedLinks(id: string): SideChatTileLink[] {
  return sideChats().find((c) => c.id === id)?.tiles ?? [];
}

/** 찼으면 더하지 않고 `false` — 부르는 쪽이 안내한다 */
export async function addSideChatLink(id: string, tile: SideChatTileLink): Promise<boolean> {
  const next = withTileLink(storedLinks(id), tile);
  if (next.full) return false;
  await setSideChatLinks(id, next.links);
  return true;
}

export async function removeSideChatLink(id: string, stream: string): Promise<void> {
  await setSideChatLinks(id, withoutTileLink(storedLinks(id), stream));
}

/** 번호가 있어 같은 글을 두 번 채워도 다시 선다 */
const fills = $state<Record<string, { text: string; n: number }>>({});
let fillSeq = 0;

export function fillSideChatComposer(id: string, text: string): void {
  fills[id] = { text, n: ++fillSeq };
}

export function sideChatFillOf(id: string): { text: string; n: number } | null {
  return fills[id] ?? null;
}

/** 그 번호일 때만 걷는다 — 그 사이 새로 온 것은 둔다 */
export function takeSideChatFill(id: string, n: number): void {
  if (fills[id]?.n === n) delete fills[id];
}

export function clearEndedSideChat(id: string): void {
  const l = lives[id];
  if (l) l.state = clearEnded(l.state);
}

export function dismissSideChatError(id: string): void {
  const l = lives[id];
  if (l) l.error = null;
}

/** 폴더 지우기는 부르는 쪽(`app/side-chats` 의 `deleteSideChat`) */
export async function closeSideChatLive(id: string): Promise<void> {
  subs.get(id)?.();
  subs.delete(id);
  endMcpWait(id);
  settingsAsks.done(id);
  compactMarks.delete(id);
  targets.delete(id);
  buffers.delete(id);
  failedJoins.delete(id);
  delete lives[id];
  delete turnEnds[id];
  await sideChatClose(id).catch(() => false);
}
