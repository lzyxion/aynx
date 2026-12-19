// Tauri `chat_tile_*`(Rust `server/chat_tile_proxy.rs`)의 얇은 손잡이와 모양. 프로세스 · stdin 은 세션 서버에 살고 여기에는 토큰이 없다.
// 사건은 그 창이 건 구독 통로로만 온다 — 방송하지 않는다. 창 라벨은 Rust 가 웹뷰에서 채운다(여기서 싣지 않는다).

import { Channel, invoke } from "../ipc";
import {
  EV_TAGS,
  type GoalViewWire,
  type McpRowView,
  type PermissionEv,
  type RewindScope,
  type SideChatEv,
  type SideChatStatus,
  type SlashCommandView,
  type BgTaskWire,
  type TaskViewWire,
  type TierView,
  type TurnSpeedWire,
  type TurnUsageWire,
} from "$lib/side-chat-api";
import type { ChatTileCli, ChatTileHost } from "$lib/session/spec";
import type { SshGateCreds } from "$lib/session/ssh-gates";
import type { TranscriptPage } from "$lib/context";

/** 서버 `ID_PREFIX` 와 같은 값 */
export const CHAT_TILE_PREFIX = "ct-";
export type ChatTileSpeed = TurnSpeedWire;

/** 그 뒤 사건은 `seq` 다음부터 */
export interface ChatTileSnapshot {
  chat: string;
  cli: ChatTileCli;
  model: string;
  effort: string | null;
  cwd: string;
  /** 0 = 아직 안 띄움 */
  epoch: number;
  seq: number;
  status: SideChatStatus;
  conversationId: string | null;
  /** 첫 턴 전의 포크 원본 대화 id — 턴이 서면 `null` · 옛 서버는 칸이 없다 */
  forkFrom?: string | null;
  /** 판 66 — [여기서 분기]의 기준점(`forkFrom` 과 함께 지운다) · 옛 서버는 칸이 없다 */
  forkAt?: string | null;
  mcpServers: string[];
  liveTurn: SideChatEv[];
  pending: PermissionEv[];
  /** 서버가 다시 띄울 때 쓸 값(사람이 고른 것) — 옛 서버는 칸이 없다 */
  permMode?: string | null;
  /** 아직 한 번도 안 띄웠으면 `null` */
  cliMode?: ChatTileCliMode | null;
  /** Codex 만 — 서버가 다시 띄울 때 쓸 협업 모드(사람이 고른 것 · 없으면 `null`) · 옛 서버는 칸이 없다 */
  collabMode?: string | null;
  /** Codex 만 — 마지막으로 CLI 가 알린 협업 모드 · 고를 수 있는 값. 한 번도 안 알렸으면 `null` · 옛 서버는 칸이 없다 */
  cliCollab?: ChatTileCliMode | null;
  /** 셋 다 한 번도 알리지 않았으면 `null` · 옛 서버는 칸이 없다 */
  commands?: ChatTileCommands | null;
  context?: ChatTileContext | null;
  speed?: ChatTileSpeed | null;
  lastUsage?: TurnUsageWire | null;
  lastCompaction?: ChatTileCompaction | null;
  /** 한 번도 알리지 않았으면 `null` · 옛 서버는 칸이 없다 */
  rewind?: ChatTileRewindCaps | null;
  /** 대화 되감기가 끝날 때마다 +1 — 바뀌면 기록을 처음부터 다시 읽는다 */
  rewindGen?: number;
  /** 한 번도 알리지 않았으면 `null` · 옛 서버는 칸이 없다 */
  mcpStatus?: ChatTileMcpStatus | null;
  goal?: GoalViewWire | null;
  /** 사람이 고른 Codex 속도 등급(없으면 `null` = CLI 기본) */
  tier?: string | null;
  tiers?: ChatTileTiers | null;
  /** CLI 가 마지막으로 알린 모델 — 사람이 고른 것이 없을 때 속도 등급 표의 열쇠 · 옛 서버는 칸이 없다 */
  cliModel?: string | null;
  /** 모델을 고르지 않고 뜬 CLI 가 알린 실제 모델 · 강도 — 모르면(띄우기 전 · 고른 뒤 · 프로세스 끝) `null` · 옛 서버는 칸이 없다 */
  cliDefault?: { model: string; effort: string | null } | null;
  /** 서버가 이 대화의 처음 모델을 안다 — 모르면 대화 중 Default 를 `[default-unknown]` 으로 거절한다 · 옛 서버는 칸이 없다 */
  defaultKnown?: boolean;
  /** 이 프로세스가 알린 작업(Claude — 끝난 것은 합계까지) · 지금 백그라운드 목록 — 옛 서버 · Codex 는 칸이 없거나 빈 목록 */
  tasks?: TaskViewWire[];
  background?: BgTaskWire[];
  /** 턴 중 보내기를 받는다(판 46) — 옛 서버는 칸이 없다(그 서버에는 턴 중에 보내지 않는다) */
  steer?: boolean;
  /** 턴 중에 받아 둔 사람 글(보낸 순서) — 옛 서버는 칸이 없다 */
  queued?: ChatTileQueuedWire[];
  /** 판 57 — 원격 항목의 호스트 별칭 · 길이 살았나. `null` = 이 PC · 옛 서버는 칸이 없다. 판 58 — `detached` = 길이 끊겼고 원격 CLI 는 돈다 */
  remote?: { host: string; link: boolean; detached?: boolean } | null;
}

/** 받아 둔 사람 글 — `files` = 첨부 이름 */
export interface ChatTileQueuedWire {
  clientId: string;
  text: string;
  files: string[];
  state: "passed" | "held";
}

/** 보내기의 길 — `turn` 새 턴 · `passed` 도는 턴에 넘김 · `held` 서버가 쥠(옛 서버는 칸이 없다) */
export type ChatTileDelivery = "turn" | "passed" | "held";

/** `stale` = CLI 를 다시 띄운 뒤 아직 알리지 않았다 */
export interface ChatTileMcpStatus {
  servers: McpRowView[];
  source: string;
  stale: boolean;
}

export interface ChatTileTiers {
  byModel: Record<string, TierView[]>;
  thread: string | null;
}

/** 서버 `ReviewTarget` 과 같은 넷 — 판정은 서버가 한 번 더 한다 */
export type ReviewTargetWire =
  | { type: "uncommittedChanges" }
  | { type: "baseBranch"; branch: string }
  | { type: "commit"; sha: string }
  | { type: "custom"; instructions: string };

export type GoalAction = "set" | "pause" | "resume" | "clear";

/** 이 프로세스가 채팅 모양에서 되감을 수 있는 범위 */
export interface ChatTileRewindCaps {
  files: boolean;
  conversation: boolean;
}

/** `/` 메뉴 재료 — 이름 · 설명뿐(스킬 경로는 서버 어댑터에만) */
export interface ChatTileCommands {
  commands: SlashCommandView[];
  terminal: string[];
}

export interface ChatTileContext {
  used: number;
  window: number | null;
  source: string;
}

export interface ChatTileCompaction {
  trigger: string | null;
  preTokens: number | null;
  postTokens: number | null;
}

/** 마지막으로 CLI 가 알린 권한 모드(또는 Codex 협업 모드 — `cliCollab`) · 칩이 고를 수 있는 값 */
export interface ChatTileCliMode {
  mode: string;
  choices: string[];
}

/** 제안 · 규칙 · 목적지 · 모드는 싣지 않는다 — 무엇을 실을지는 서버 어댑터가 제 대기 장부에서 고른다 */
export type ChatTileDecision = "allow" | "deny" | "allowSession" | "answer";

/** 창 라벨은 오지 않는다 */
export interface ChatTileRow {
  chat: string;
  cli: ChatTileCli;
  model: string;
  effort: string | null;
  epoch: number;
  status: SideChatStatus;
  conversationId: string | null;
  /** 첫 턴 전의 포크 원본 대화 id — 턴이 서면 `null` · 옛 서버는 칸이 없다 */
  forkFrom?: string | null;
  subs: number;
  detached: boolean;
  /** 판 57 — 원격 호스트에서 도는 항목 · 옛 서버는 칸이 없다 */
  remote?: boolean;
}

export interface ChatTileEvent {
  chat: string;
  epoch: number;
  seq: number;
  ev: SideChatEv;
}

/** `fresh.cwd: null` = 사용자 홈 · `fork.cwd: null` = 원래 대화 폴더 · `fork.at` = [여기서 분기]의 기준점(없으면 원본 끝까지) */
export type ChatTileMode =
  | { kind: "fresh"; cwd: string | null }
  /** `cwd` = 앨범 뒤 채팅(프로듀서 대화 resume)만 — 서버가 그 밖에는 읽지 않는다 */
  | { kind: "resume"; conv: string; handoffStream?: string; cwd?: string }
  | { kind: "fork"; from: string; cwd: string | null; at?: string };

export interface ChatTileOpenArgs {
  chat: string;
  cli: ChatTileCli;
  model: string;
  effort?: string | null;
  mode: ChatTileMode;
  /** 서버가 받을 수 없는 값은 조용히 버린다(복원을 막지 않는다) */
  permMode?: string | null;
  /** Codex 협업 모드(default · plan) — 권한 모드와 따로 · 받을 수 없는 값은 서버가 버린다 */
  collabMode?: string | null;
  /** Codex 속도 등급 — 옛 서버는 칸을 버린다 */
  tier?: string | null;
  /** 원격 채팅 타일(판 57) — 판이 낮으면 Rust 프록시가 `[server-outdated]` 로 거절한다(이 PC 에 띄우지 않는다) */
  host?: ChatTileHost | null;
}

/** SSH 관문의 사람 답이 필요한 실패 — 서버가 `ssh-open` 의 JSON 글을 그대로 올린다. 터미널 SSH 열기의 거절과 같은 꼴로 되돌린다 */
const GATE_KINDS = new Set(["host_key_unknown", "host_key_changed", "unknown", "changed", "passphrase_required", "password_required", "auth", "other"]);

export function chatTileGateError(e: unknown): unknown {
  if (typeof e !== "string" || !e.startsWith("{")) return e;
  try {
    const v: unknown = JSON.parse(e);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const tag = typeof o.kind === "string" ? o.kind : typeof o.status === "string" ? o.status : "";
      if (GATE_KINDS.has(tag)) return v;
    }
  } catch {
    // 관문 글이 아니다
  }
  return e;
}

/**
 * 서버 표에 세우기만 한다 — 첫 보내기가 띄운다. 원격이면 서버가 길을 빌리고 중계를 깐다 — 관문 답은 `ssh`(한 번의 시도에만 ·
 * 부르는 쪽이 `runSshGates` 로 돈다). 관문 거절은 객체로, 나머지는 서버 글 그대로 던진다.
 */
function gateBody(ssh?: SshGateCreds): Record<string, unknown> | null {
  return ssh
    ? {
        hostKeyDecision: ssh.hostKeyDecision,
        password: ssh.password,
        passphrase: ssh.passphrase,
        passphraseFor: ssh.passphraseFor,
        declinedKeys: ssh.declinedKeys,
      }
    : null;
}

export function chatTileOpen(a: ChatTileOpenArgs, ssh?: SshGateCreds): Promise<ChatTileSnapshot> {
  const remote = a.host ? { host: a.host.alias, adhoc: a.host.adhoc ?? null, ssh: gateBody(ssh) } : {};
  const opened = invoke<ChatTileSnapshot>("chat_tile_open", {
    chat: a.chat,
    cli: a.cli,
    model: a.model,
    effort: a.effort ?? null,
    mode: a.mode,
    permMode: a.permMode ?? null,
    collabMode: a.collabMode ?? null,
    tier: a.tier ?? null,
    ...remote,
  });
  return a.host ? opened.catch((e: unknown) => Promise.reject(chatTileGateError(e))) : opened;
}

/** 끊긴 원격 항목의 [다시 연결](판 58) — 관문 답은 열기와 같은 칸 · 관문 거절은 객체로, 나머지는 서버 글 그대로 던진다 */
export function chatTileConnect(chat: string, ssh?: SshGateCreds): Promise<ChatTileSnapshot> {
  return invoke<ChatTileSnapshot>("chat_tile_connect", { chat, ssh: gateBody(ssh) }).catch((e: unknown) => Promise.reject(chatTileGateError(e)));
}

/** 원격 항목의 기록 한 쪽 — 서버가 쥔 대화만 읽는다(대화 id · 경로를 싣지 않는다). 대화가 아직 없으면 `null` */
export function chatTileTranscriptRemote(chat: string, before: number | null, limit?: number): Promise<TranscriptPage | null> {
  return invoke("chat_tile_transcript_remote", { chat, before, limit: limit ?? null });
}

/** 사람이 보낸 글 · 사람이 붙인 앱 첨부 자리의 경로만 — `clientId` = 중복 제거 열쇠 · `skills` = 사람이 고른 Codex 스킬 이름(경로는 싣지 않는다) */
export function chatTileSend(
  chat: string,
  epoch: number,
  text: string,
  clientId: string,
  images: readonly string[] = [],
  files: readonly string[] = [],
  skills: readonly string[] = [],
): Promise<{ epoch: number; delivery?: ChatTileDelivery }> {
  return invoke("chat_tile_send", { chat, epoch, text, clientId, images, files, skills: [...skills] });
}

/** 서버가 쥔 글(`held`)만 거둔다 — 넘긴 글은 `[already-passed]` · 답은 사건 `userDropped{canceled}` 로도 온다 */
export function chatTileCancelHeld(chat: string, epoch: number, clientId: string): Promise<boolean> {
  return invoke("chat_tile_cancel_held", { chat, epoch, clientId });
}

/** 사람이 부른 맥락 압축 — 띄우지 않는다(프로세스 없으면 `[not-started]`) · Codex 는 지침을 받지 않는다 */
export function chatTileCompact(chat: string, epoch: number, instructions?: string | null): Promise<boolean> {
  return invoke("chat_tile_compact", { chat, epoch, instructions: instructions ?? null });
}

/**
 * 사람이 부른 되감기 — `dryRun` 이면 미리 보기(프로세스가 없으면 그 대화를 resume 으로 띄울 수 있다) · 아니면 실행(띄우지 않는다).
 * 실행은 같은 세대 · 기준점 · 범위의 `can:true` 미리 보기 뒤에만 받힌다(`[preview-first]`). 답은 사건 `rewind` 로 온다.
 */
export function chatTileRewind(chat: string, epoch: number, anchor: string, scope: RewindScope, dryRun: boolean): Promise<{ epoch: number }> {
  return invoke("chat_tile_rewind", { chat, epoch, anchor, scope, dryRun });
}

/** 사람이 고른 검토(Codex · 같은 대화 안) — 프로세스가 없으면 그 대화로 띄운다 · 결과는 사건으로 온다 */
export function chatTileReview(chat: string, epoch: number, target: ReviewTargetWire): Promise<{ epoch: number }> {
  return invoke("chat_tile_review", { chat, epoch, target });
}

/**
 * 사람이 정한 목표(Codex). 일을 시작하는 `set` · `resume` 과 멈추는 `pause` · `clear` 는 명령이 다르다 —
 * 원격 창 관문이 앞의 둘만 마스터 암호로 다시 확인한다(`remote/deny.rs`).
 */
export function chatTileGoal(chat: string, epoch: number, action: GoalAction, objective?: string | null, tokenBudget?: number | null): Promise<{ epoch: number }> {
  if (action === "set" || action === "resume") {
    return invoke("chat_tile_goal_start", { chat, epoch, action, objective: objective ?? null, tokenBudget: tokenBudget ?? null });
  }
  return invoke("chat_tile_goal_stop", { chat, epoch, action });
}

/** `null` = CLI 기본 · 참 = 산 프로세스에 닿음 · 거짓 = 다음 띄우기가 쓴다 */
export function chatTileSetTier(chat: string, epoch: number, tier: string | null): Promise<boolean> {
  return invoke("chat_tile_set_tier", { chat, epoch, tier });
}

/** 사람이 연 MCP 상태 보기의 읽기 한 번 — 참 = CLI 에 물었다(답은 사건) · 거짓 = 물을 길이 없다(받은 것만) */
export function chatTileMcpStatus(chat: string, epoch: number): Promise<boolean> {
  return invoke("chat_tile_mcp_status", { chat, epoch });
}

/** 사람이 연 모델 메뉴의 설정 읽기 한 번(Claude) — 참 = CLI 에 물었다(답은 사건 `cliDefault` · 모르면 사건 없음) · 거짓 = 물을 것이 없다 */
export function chatTileCliSettings(chat: string, epoch: number): Promise<boolean> {
  return invoke("chat_tile_cli_settings", { chat, epoch });
}

/** 사람이 누른 백그라운드 작업 [중지] — 답은 "보냈다" 뿐 · 멈춤은 사건(목록에서 빠짐)으로 온다 · 목록 밖이면 `[no-such-task]` */
export function chatTileStopTask(chat: string, epoch: number, taskId: string): Promise<boolean> {
  return invoke("chat_tile_stop_task", { chat, epoch, taskId });
}

/**
 * 사람이 연 셸 작업 상세 카드의 출력 꼬리 한 번(카드가 열린 동안 당긴다) — `text` = 끝 16 KiB 안쪽(줄 경계 · 이스케이프 걷음) · `more` = 앞이 잘렸다.
 * 거절: 목록에 없거나 셸이 아님 `[no-such-task]` · 출처를 아직 모름 `[no-output]` · CLI 가 알리지 않음 `[unsupported]` · 옛 서버 `[server-outdated]`
 */
export function chatTileTaskOutput(chat: string, epoch: number, taskId: string): Promise<{ text: string; more: boolean }> {
  return invoke("chat_tile_task_output", { chat, epoch, taskId });
}

export function chatTileInterrupt(chat: string, epoch: number): Promise<boolean> {
  return invoke("chat_tile_interrupt", { chat, epoch });
}

/** 산 프로세스에 보냈나(없으면 다음 띄우기에 쓴다) */
export function chatTileSetModel(chat: string, epoch: number, model: string): Promise<boolean> {
  return invoke("chat_tile_set_model", { chat, epoch, model });
}

/** `null` = CLI 기본 */
export function chatTileSetEffort(chat: string, epoch: number, effort: string | null): Promise<boolean> {
  return invoke("chat_tile_set_effort", { chat, epoch, effort });
}

/** 자동 압축 기준(CLI 하나에 하나 · 서버가 `chat_tile_last` 에 적는다) — `pct` 5..=95 · null = Default. agy 는 `[unsupported]` */
export function chatTileSetCompactAt(chat: string, epoch: number, pct: number | null): Promise<boolean> {
  return invoke("chat_tile_set_compact_at", { chat, epoch, pct });
}

/** 사람의 그 자리 결정 — 기다리는 요청이 아니면 `[unknown-request]` · `answers` = 질문 글 → 사람이 고르거나 친 답 */
export function chatTileDecide(
  chat: string,
  epoch: number,
  requestId: string,
  decision: ChatTileDecision,
  message?: string | null,
  answers?: Readonly<Record<string, string>> | null,
): Promise<boolean> {
  return invoke("chat_tile_decide", { chat, epoch, requestId, decision, message: message ?? null, answers: answers ?? null });
}

/** CLI 자신의 권한 모드 — 참 = 산 CLI 에 보냈다 · 거짓 = 표에만 적었다(다음 띄우기가 쓴다) */
export function chatTileSetPermMode(chat: string, epoch: number, mode: string): Promise<boolean> {
  return invoke("chat_tile_set_perm_mode", { chat, epoch, mode });
}

/** Codex 협업 모드(default · plan) — 권한 모드와 따로다. 참 = 산 CLI 에 보냈다 · 거짓 = 표에만 적었다(다음 띄우기 · 턴이 쓴다) */
export function chatTileSetCollabMode(chat: string, epoch: number, mode: string): Promise<boolean> {
  return invoke("chat_tile_set_collab_mode", { chat, epoch, mode });
}

export function chatTileClose(chat: string): Promise<boolean> {
  return invoke("chat_tile_close", { chat });
}

/** 서버 표에 없으면 `[session-gone]` */
export function chatTileAttach(chat: string): Promise<ChatTileSnapshot> {
  return invoke("chat_tile_attach", { chat });
}

export function chatTileList(): Promise<ChatTileRow[]> {
  return invoke("chat_tile_list");
}

/** 새 타일이 물려받는 사람의 마지막 고르기(CLI 별) — 읽기만 · 거르기는 `parseChatTileLast` */
export function chatTileLast(): Promise<unknown> {
  return invoke("chat_tile_last");
}

/** 다른 창의 고르기 — 몸은 `chatTileLast` 의 표와 같다 */
export const CHAT_TILE_LAST_EVENT = "chat-tile-last";

/** 완료 확인 공유 — 서버는 방송만 한다(`chat-tile-seen{chat, epoch, seq}`). 판 47 미만 서버면 보내지 않고 `{sent: false}` */
export function chatTileSeen(chat: string, epoch: number, seq: number): Promise<{ sent: boolean }> {
  return invoke("chat_tile_seen", { chat, epoch, seq });
}

export const CHAT_TILE_SEEN_EVENT = "chat-tile-seen";

/** 이 창의 통로 하나 — 다시 부르면 서버 · GUI 모두 갈음 */
export function chatTileSubscribe(chat: string, channel: Channel<unknown>): Promise<{ subGen: number; snapshot: ChatTileSnapshot }> {
  return invoke("chat_tile_subscribe", { chat, channel });
}

/** 같은 `subGen` 만 — 늦은 정리가 새 구독을 지우지 않는다 */
export function chatTileUnsubscribe(chat: string, subGen: number): Promise<boolean> {
  return invoke("chat_tile_unsubscribe", { chat, subGen });
}

/** 꼬리표는 `side-chat-api` 의 `EV_TAGS` 그대로 — 셋째 목록을 두지 않는다 */
export function isChatTileEvent(x: unknown, chat: string): x is ChatTileEvent {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  const ev = o.ev as Record<string, unknown> | null | undefined;
  return (
    o.chat === chat &&
    typeof o.epoch === "number" &&
    typeof o.seq === "number" &&
    typeof ev === "object" &&
    ev !== null &&
    typeof ev.t === "string" &&
    EV_TAGS.has(ev.t)
  );
}

export function chatTileChannel(chat: string, handler: (e: ChatTileEvent) => void): Channel<unknown> {
  const ch = new Channel<unknown>();
  ch.onmessage = (msg) => {
    if (isChatTileEvent(msg, chat)) handler(msg);
  };
  return ch;
}
