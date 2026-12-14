// 사이드 채팅의 프런트 얼굴 — 세션 서버 채팅 op 를 부르는 Tauri 명령(`server/side_chat_proxy.rs`)의 감싸개 · 사건 꼴(Rust `side_chat/event.rs` 의 거울) · 사건 통로.
//
// - 사람 창(메인 PC 주 창 · 원격 웹 창)만 부를 수 있다 — 창 이름은 Rust 가 채운다(여기서 싣지 않는다). 보조 · 떼어 낸 창은 `[main-window-only]`.
// - 사건은 전역 이벤트가 아니다: 그 채팅을 보는 창이 건 `Channel` 에만 간다(본문이 다른 창 · 원격의 `listen` 에 닿지 않게) — `listen` 으로는 못 받는다.
// - 사건은 빠질 수 있다(서버 broadcast `Lagged`) — `seqStep` 이 `gap` 이면 `sideChatAttach` 로 다시 받는다.

import { Channel, invoke } from "./ipc";
import type { TranscriptLink } from "$lib/context";
import type { ChatTileCompaction, ChatTileContext, ChatTileTiers } from "$lib/chat-tile/chat-tile-api";

/** 프로듀서 · 오케스트레이션 · 갈라 오기와 함께 쓴다 — 사이드 채팅 목록 · 열기의 CLI 는 `SideChatAnyCli` */
export type SideChatCli = "claude" | "codex";
/** 사이드 채팅만 — Antigravity 는 프로듀서 채팅 · 오케스트레이션 · 갈라 오기에 들지 않는다 */
export type SideChatAnyCli = SideChatCli | "agy";
/** `mcpTool` = 외부 MCP 서버의 도구 */
export type PermKind = "tool" | "command" | "fileChange" | "mcpTool";
export type Decision = "allow" | "deny";
/** `auto` · `remembered` = 사람이 그 채팅에 정한 모드(Auto) · 허용 목록으로 서버가 대신 허용했다 · `fixed` = agy 채팅의 Aynx 읽기 도구(모드 무관 · `permissionAuto` 에만) */
export type ResolvedBy = "human" | "cli" | "closed" | "auto" | "remembered" | "fixed";
/** Rust `side_chat::perm` 과 같은 값 */
export type PermMode = "manual" | "auto";
export type Outcome = "ok" | "interrupted" | "error";
/** `remote-lost` = 원격 채팅 타일의 실행이 끝 코드 없이 사라졌다 · `remote-cli-missing` = 원격 호스트에 CLI 가 없다 ·
 *  `mcp-renew` = 다시 붙은 원격 실행을 새 토큰으로 다시 띄우려고 서버가 껐다(곧 같은 대화가 다시 뜬다) ·
 *  `remote-observed` = 다시 붙지 못한 원격 턴을 읽기만 하다 끝냈거나 주인 없이 끝난 원격 실행을 다시 읽고 닫았다(다음 보내기가 같은 대화를 잇는다) */
export type ExitReason =
  | "closed"
  | "protocol"
  | "start-timeout"
  | "exit"
  | "crash"
  | "remote-lost"
  | "remote-cli-missing"
  | "mcp-renew"
  | "remote-observed";
export type SideChatStatus = "stopped" | "starting" | "ready" | "running";

export interface TurnSpeedWire {
  tokS: number;
  tokens: number;
  genMs: number;
  ttftMs?: number | null;
  samples: number[];
  live: boolean;
  paused: boolean;
  exact: boolean;
}
/** [이 대화에서 늘 허용] 이 실을 것의 요약 — 실을 값 자체는 서버 어댑터의 대기 장부에만 있다 */
export interface SessionAllowView {
  /** `mcp` 의 `detail` = `서버 · 도구` */
  kind: "mode" | "rules" | "dirs" | "command" | "mcp";
  detail: string;
}

/** Rust `Ev` — 꼬리표 `t` · camelCase */
export type SideChatEv =
  | {
      t: "ready";
      /** `agy` 는 채팅 모양 AI 타일 · 사이드 채팅에서만 온다 — 프로듀서의 CLI 는 `SideChatCli` 그대로 */
      cli: SideChatAnyCli;
      version: string | null;
      model: string | null;
      models: string[];
      /** 열쇠 `""` = 지금 뜬 CLI 기본 모델 · 빈 목록 = 강도 없음 · 열쇠 없음 = 모름 */
      efforts: Record<string, string[]>;
      conversationId: string | null;
    }
  | { t: "turnStarted"; turn: string | null }
  /** `text` · `files` = 사람이 보낸 본문(연결 머리글 없이) · 그림 파일 이름 — 서버가 그 글을 모르면 칸이 없다 */
  | { t: "userAccepted"; clientId: string | null; text?: string; files?: string[] }
  | { t: "textDelta"; item: string | null; text: string }
  | { t: "text"; item: string | null; text: string }
  | { t: "toolStarted"; item: string; name: string; summary: string; input?: unknown }
  | { t: "toolOutput"; item: string; text: string }
  | { t: "toolFinished"; item: string; ok: boolean; output: string | null }
  /** `input` = 도구 입력 — 채팅 모양 AI 타일만 싣는다(16 KiB 를 넘으면 없다) */
  | {
      t: "permission";
      requestId: string;
      kind: PermKind;
      title: string;
      detail: string;
      toolName: string;
      input?: unknown;
      /** 채팅 모양 AI 타일만 — 늘 허용할 수 있을 때 */
      sessionAllow?: SessionAllowView;
    }
  | { t: "permissionResolved"; requestId: string; decision: Decision | null; by: ResolvedBy }
  /** 서버가 카드 없이 대신 허용한 요청 — 곧이어 `permissionResolved`(`fixed` 는 뒤따르지 않는다) */
  | { t: "permissionAuto"; requestId: string; kind: PermKind; title: string; toolName: string; by: ResolvedBy }
  /** `allow` = 종류 열쇠(`outsideRead` · `fileChange` · `command` · `mcp:<서버>`) */
  | { t: "permPolicy"; mode: PermMode; allow: string[] }
  | { t: "turnEnded"; turn: string | null; outcome: Outcome; message: string | null }
  | { t: "modelChanged"; model: string }
  /** `null` = CLI 기본 */
  | { t: "effortChanged"; effort: string | null }
  /** 화면 문구는 낱말로 고른다 — 새 낱말이 올 수 있다 */
  | { t: "notice"; code: string; detail: string | null }
  | { t: "mcpServers"; names: string[] }
  /** 채팅 타일만 — CLI 자신의 권한 모드. `chosen` = 서버가 다시 띄울 때 쓸 값(없으면 사용자 CLI 설정) */
  | { t: "cliMode"; mode: string; choices: string[]; chosen?: string | null }
  /** 채팅 타일 Codex 만 — CLI 의 협업 모드(default · plan). `chosen` 은 `cliMode` 와 같은 뜻(서버가 다시 띄울 때 쓸 값) */
  | { t: "cliCollab"; mode: string; choices: string[]; chosen?: string | null }
  /** 채팅 타일만 — `/` 메뉴 재료(스킬 경로는 오지 않는다) · `terminal` = CLI 가 터미널 전용이라 알린 이름 */
  | { t: "commands"; commands: SlashCommandView[]; terminal: string[] }
  /** 받기만 한 맥락 사용량 · `window` 모름 = null(사이드 채팅은 판 48 부터) */
  | { t: "contextUsage"; used: number; window: number | null; source: string }
  | ({ t: "turnSpeed" } & TurnSpeedWire)
  | { t: "compaction"; phase: "started" | "done"; trigger: string | null; preTokens: number | null; postTokens: number | null }
  /** 채팅 타일만 — 이 프로세스가 되감을 수 있는 범위 */
  | { t: "rewindCaps"; files: boolean; conversation: boolean }
  /** 채팅 타일만 — 사람이 부른 되감기의 답. `files` = cwd 기준 상대 경로(밖이면 절대) · `error` = CLI 글 한 줄 */
  | {
      t: "rewind";
      phase: "preview" | "done" | "failed";
      anchor: string;
      scope: RewindScope;
      can: boolean;
      files: string[];
      moreFiles: number;
      insertions: number | null;
      deletions: number | null;
      turns: number | null;
      skippedLinks: number | null;
      error: string | null;
    }
  /** CLI 가 실은 MCP 서버의 상태(받기만 · 허용 목록 칸뿐 · 사이드 채팅은 판 48 부터) */
  | { t: "mcpStatus"; servers: McpRowView[]; source: "init" | "startup" | "list" }
  /** 채팅 타일만 — Codex 스레드 목표 · `null` = 없음(지움) */
  | { t: "goal"; goal: GoalViewWire | null }
  /** 채팅 타일만 — Codex 검토 표지. `label` = CLI 가 지은 짧은 이름 */
  | { t: "review"; phase: "started" | "done" | "stopped"; label: string; text: string | null }
  /** Codex 모델마다 고를 수 있는 속도 등급 · 스레드의 지금 값(사이드 채팅은 판 48 부터) */
  | { t: "serviceTiers"; byModel: Record<string, TierView[]>; thread: string | null }
  /** 모델을 고르지 않고 뜬 CLI 가 알린 실제 모델 · 강도(모르면 null) · 서버가 이 대화의 처음 모델을 아는지(사이드 채팅은 늘 거짓) */
  | { t: "cliDefault"; model: string; effort: string | null; defaultKnown?: boolean }
  /** 채팅 타일만 — 하위 에이전트 · 셸 작업 하나의 지금 상태(턴 밖에서도 온다) */
  | { t: "task"; task: TaskViewWire }
  /** 채팅 타일만 — 지금 살아 있는 백그라운드 작업 전체(통째로 바꾼다) */
  | { t: "backgroundTasks"; tasks: BgTaskWire[] }
  /** 채팅 타일만(Claude) — CLI 가 사람 글 없이 연 턴(백그라운드 작업 끝 알림) · `turnStarted` 바로 뒤 · 모르면 빈 목록 */
  | { t: "taskTurn"; tasks: TaskNoteWire[] }
  /**
   * 채팅 타일만 — 턴 중에 받은 사람 글(`passed` = CLI 에 넘겼고 아직 읽지 않음 · `held` = 서버가 쥠). 같은 `clientId` 가 다시 오면 상태가 바뀐 것.
   * 끝은 `userAccepted`(읽힘) 또는 `userDropped`. `files` = 첨부 이름
   */
  | { t: "userQueued"; clientId: string; text: string; files: string[]; state: "passed" | "held" }
  /** 채팅 타일만 — 받아 둔 글이 읽히지 않고 빠졌다(`canceled` = 사람이 취소 · `exited` = CLI 끝 · `failed` = 넘기지 못함) */
  | { t: "userDropped"; clientId: string; reason: "canceled" | "exited" | "failed"; text: string; files: string[] }
  /** 서버 안에서만 — 창에는 `userQueued{held}` 로 바뀌어 온다(꼬리표 표를 Rust 와 맞추려고 둔다) */
  | { t: "userBounced"; clientId: string }
  | { t: "exited"; code: number | null; reason: ExitReason };

export type TaskKind = "agent" | "shell" | "other";
export type TaskStatus = "running" | "completed" | "failed" | "stopped";

/**
 * Rust `TaskView` — 작업 지시 · 마지막 답 · 출력은 오지 않는다(셸 출력은 상세 카드의 당김 `chatTileTaskOutput` 으로만). `item` = 본 대화의 도구 호출 id · `startedAt` = 서버가 처음 본 시각(ms).
 * `command` = 셸 작업만의 명령줄(한 줄 · 240 바이트 · 모르면 칸이 없다).
 * `tokens` = 에이전트 작업의 토큰 수(Claude · Codex 만 · 그 밖은 null)
 * `model` · `effort` = 에이전트 이름표(한 줄 · 64 바이트 · 모르면 칸이 없다) · 강도는 Codex 만. `agentType` 은 서버가 보내지만 화면은 쓰지 않는다(`taskOf` 가 버린다)
 */
export interface TaskViewWire {
  id: string;
  item: string | null;
  kind: TaskKind;
  background: boolean;
  status: TaskStatus;
  description: string;
  activity: string | null;
  tools: number | null;
  tokens: number | null;
  ms: number | null;
  startedAt?: number;
  agentType?: string;
  model?: string;
  effort?: string;
  command?: string;
}

export interface BgTaskWire {
  id: string;
  kind: TaskKind;
  description: string;
  command?: string;
  startedAt?: number;
}

export interface TaskNoteWire {
  kind: TaskKind;
  status: TaskStatus;
  description: string;
}

/** MCP 상태 한 줄 — 이 칸 밖(값 · URL · 머리글 · 명령 · 오류 글)은 서버가 싣지 않고 프런트도 남기지 않는다. `aynx` · `picked` 는 스냅숏에만 */
export interface McpRowView {
  name: string;
  state: "connected" | "connecting" | "needsAuth" | "failed" | "disabled" | "cancelled" | "unknown";
  auth: "oauth" | "bearer" | "notLoggedIn" | "none" | null;
  tools: number | null;
  scope: string;
  aynx?: boolean;
  picked?: boolean;
}

/** `auto` = 이 프로세스에서 Aynx 가 정하지 않은 목표(터미널 모양 · 모델 · 다른 창) */
export interface GoalViewWire {
  objective: string;
  status: string;
  tokensUsed: number;
  tokenBudget: number | null;
  secondsUsed: number;
  auto: boolean;
}

export interface TierView {
  id: string;
  name: string;
  description: string;
}

/** 채팅 타일 되감기 범위 — `both` 는 Claude 만 */
export type RewindScope = "files" | "conversation" | "both";

export interface SlashCommandView {
  name: string;
  description: string;
  hint: string;
  kind: "builtin" | "skill" | "command";
  aliases: string[];
}

export type PermissionEv = Extract<SideChatEv, { t: "permission" }>;

export interface SideChatEvent {
  windows: string[];
  chat: string;
  epoch: number;
  seq: number;
  ev: SideChatEv;
}

/** 토큰 · 값은 없다 — 채팅 MCP 토큰은 프런트로 오지 않는다 */
export interface SideChatLinkView {
  stream: string;
  code: string | null;
  label: string | null;
  kind: string | null;
  readable: boolean;
  closed: boolean;
}

/** 그 뒤 사건은 `seq` 다음부터 */
export interface SideChatSnapshot {
  /** 서버가 재시작 · TTL 로 잊었으면 독이 저장된 묶음을 다시 건다 */
  links: SideChatLinkView[];
  chat: string;
  cli: SideChatAnyCli;
  model: string;
  effort: string | null;
  /** 프로세스 세대(0 = 아직 안 띄움) — 보내기 · 끊기 · 결정에 싣는다(옛 것이면 `[stale-chat]`) */
  epoch: number;
  leaseEpoch: number;
  seq: number;
  status: SideChatStatus;
  conversationId: string | null;
  /** 이름표로만 쓴다 · 옛 서버는 칸 없음 */
  cwd?: string | null;
  forkFrom?: string | null;
  mcpServers?: string[];
  /** 옛 서버는 칸 없음 = Manual · 빈 목록 */
  permMode?: PermMode;
  permAllow?: string[];
  /** 지금 턴의 사건(지난 턴은 기록 파일) */
  liveTurn: SideChatEv[];
  pending: PermissionEv[];
  /** 판 48 — 채팅 타일 스냅숏과 같은 이름 · 같은 꼴. 옛 서버는 칸이 없다(= 모름) */
  context?: ChatTileContext | null;
  speed?: TurnSpeedWire | null;
  lastCompaction?: ChatTileCompaction | null;
  mcpStatus?: unknown;
  tier?: string | null;
  tiers?: ChatTileTiers | null;
  cliModel?: string | null;
  cliDefault?: { model: string; effort: string | null } | null;
  defaultKnown?: boolean;
}

export interface SideChatRow {
  chat: string;
  cli: SideChatAnyCli;
  model: string;
  effort: string | null;
  epoch: number;
  status: SideChatStatus;
  conversationId: string | null;
  /** 남의 창 라벨은 오지 않는다 */
  viewers: number;
  detached: boolean;
}

/** `fork` 의 폴더는 서버가 대화 색인에서 정한다. `resume` 의 `project` = 갈라 온 채팅 자신의 대화 */
export type SideChatMode =
  | { kind: "fresh" }
  | { kind: "resume"; conv: string; project?: boolean }
  | { kind: "fork"; from: string };

/** `agy` 의 `fork` · `resume{project}` 는 서버가 거절한다 — 갈라 오기는 `SideChatCli` 만 */
export interface SideChatOpenArgs {
  chat: string;
  cli: SideChatAnyCli;
  model: string;
  effort?: string | null;
  mode: SideChatMode;
}

/** 띄우지 않는다(첫 보내기 때 서버가 띄운다). */
export function sideChatOpen(a: SideChatOpenArgs): Promise<SideChatSnapshot> {
  return invoke("side_chat_open", { chat: a.chat, cli: a.cli, model: a.model, effort: a.effort ?? null, mode: a.mode });
}

/**
 * 사람이 보낸 글. `images` · `files` 는 앱 첨부 자리의 사본만 — 서버가 다시 보고 한도 밖이면 `[image-*]` · `[file-*]` · `[too-many-*]`.
 * `link` = 서버가 붙인 연결 머리글(세션 id 는 없다) · `linkNames` 는 머리글을 붙일 때만 그 이름으로 짓는다.
 */
export function sideChatSend(
  chat: string,
  epoch: number,
  text: string,
  clientId?: string | null,
  linkNames?: Readonly<Record<string, string>> | null,
  images: readonly string[] = [],
  files: readonly string[] = [],
): Promise<{ epoch: number; link?: TranscriptLink | null }> {
  return invoke("side_chat_send", { chat, epoch, text, clientId: clientId ?? null, linkNames: linkNames ?? null, images, files });
}

/** 완료 확인 공유 — 판 31 미만 서버면 보내지 않고 `{sent: false}` */
export function sideChatSeen(chat: string, epoch: number, seq: number): Promise<{ sent: boolean }> {
  return invoke("side_chat_seen", { chat, epoch, seq });
}

export function sideChatInterrupt(chat: string, epoch: number): Promise<boolean> {
  return invoke("side_chat_interrupt", { chat, epoch });
}

/** 산 프로세스에 보냈나(없으면 다음 띄우기에 쓴다) */
export function sideChatSetModel(chat: string, epoch: number, model: string): Promise<boolean> {
  return invoke("side_chat_set_model", { chat, epoch, model });
}

/** 다시 띄우지 않는다 */
export function sideChatSetEffort(chat: string, epoch: number, effort: string | null): Promise<boolean> {
  return invoke("side_chat_set_effort", { chat, epoch, effort });
}

/**
 * 사람의 권한 결정. `remember` 의 종류는 서버가 기다리는 요청에서 읽는다 — 여기서 보내지 않는다.
 * 기다리는 요청이 아니면 `[unknown-request]` · 판 36 이하 서버에 `remember` 면 `[server-outdated]`.
 */
export function sideChatDecide(
  chat: string,
  epoch: number,
  requestId: string,
  decision: Decision,
  message?: string | null,
  remember = false,
): Promise<boolean> {
  return invoke("side_chat_decide", { chat, epoch, requestId, decision, message: message ?? null, remember });
}

export interface SideChatPermView {
  mode: PermMode;
  allow: string[];
}

/** Auto 면 서버가 기다리는 카드도 허용으로 답한다. 옛 서버면 `[server-outdated]` */
export function sideChatSetPermMode(chat: string, mode: PermMode): Promise<SideChatPermView> {
  return invoke("side_chat_set_perm_mode", { chat, mode });
}

export function sideChatForgetAllow(chat: string, kind: string): Promise<SideChatPermView> {
  return invoke("side_chat_forget_allow", { chat, kind });
}

/** 사람이 부른 맥락 압축 — 띄우지 않는다. 지침은 Claude 만(Codex 면 `[bad-instructions]`) */
export function sideChatCompact(chat: string, epoch: number, instructions: string | null): Promise<boolean> {
  return invoke("side_chat_compact", { chat, epoch, instructions });
}

/** Codex 속도 등급 — `null` = CLI 기본. 도는 어댑터에 반영했으면 참, 다음 띄우기 값으로만 기억했으면 거짓(서버 메모리뿐) */
export function sideChatSetTier(chat: string, epoch: number, tier: string | null): Promise<boolean> {
  return invoke("side_chat_set_tier", { chat, epoch, tier });
}

/** MCP 상태 읽기 — 답은 사건 `mcpStatus{list}`. 프로세스가 없거나 옛 서버면 오류 없이 거짓 */
export function sideChatMcpStatus(chat: string, epoch: number): Promise<boolean> {
  return invoke("side_chat_mcp_status", { chat, epoch });
}

/** 모델 메뉴의 설정 읽기(Claude) — 답은 사건 `cliDefault`(실효 모델 · 강도). 프로세스가 없거나 Codex · 옛 서버면 오류 없이 거짓 */
export function sideChatCliSettings(chat: string, epoch: number): Promise<boolean> {
  return invoke("side_chat_cli_settings", { chat, epoch });
}

export function sideChatClose(chat: string): Promise<boolean> {
  return invoke("side_chat_close", { chat });
}

/** 서버 표에 없으면 `[session-gone]`. */
export function sideChatAttach(chat: string): Promise<SideChatSnapshot> {
  return invoke("side_chat_attach", { chat });
}

/**
 * 묶음을 통째로 놓는다(최대 8 — 넘으면 `[too-many-links]`). 모르는 스트림이 하나라도 섞이면 `[bad-link]` 이고 아무것도 안 바뀐다.
 * 옛 서버에 둘 이상을 걸면 `[server-outdated]`. 읽기 판정은 MCP 호출 · 타일마다 서버가 한다.
 */
export function sideChatLink(chat: string, streams: readonly string[]): Promise<{ links: SideChatLinkView[]; changed: boolean }> {
  return invoke("side_chat_link", { chat, epoch: null, streams: [...streams] });
}

export function sideChatList(): Promise<SideChatRow[]> {
  return invoke("side_chat_list");
}

// ── 사건 통로 ──

/** Rust `side_chat/event.rs` 의 `Ev` 갈래와 같은 목록(`side-chat-api.test.ts` 가 대조한다). */
export const EV_TAGS: ReadonlySet<string> = new Set([
  "ready", "turnStarted", "userAccepted", "textDelta", "text", "toolStarted", "toolOutput", "toolFinished",
  "permission", "permissionResolved", "turnEnded", "modelChanged", "effortChanged", "notice", "mcpServers", "exited",
  "permissionAuto", "permPolicy", "cliMode", "commands", "contextUsage", "turnSpeed", "compaction", "rewindCaps", "rewind",
  "mcpStatus", "goal", "review", "serviceTiers", "cliDefault", "task", "backgroundTasks", "taskTurn", "cliCollab",
  "userQueued", "userDropped", "userBounced",
]);

/** 모르는 꼬리표는 버린다 — 새 사건은 Rust 와 함께 이 표에 넣는다. */
export function isSideChatEvent(x: unknown): x is SideChatEvent {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  const ev = o.ev as Record<string, unknown> | null | undefined;
  return (
    typeof o.chat === "string" &&
    typeof o.epoch === "number" &&
    typeof o.seq === "number" &&
    typeof ev === "object" &&
    ev !== null &&
    typeof ev.t === "string" &&
    EV_TAGS.has(ev.t)
  );
}

/** `last` = 그 채팅에서 마지막으로 반영한 `seq`(스냅숏의 `seq` 에서 시작). */
export function seqStep(last: number, seq: number): "apply" | "drop" | "gap" {
  if (seq <= last) return "drop";
  return seq === last + 1 ? "apply" : "gap";
}

type Handler = (e: SideChatEvent) => void;

/** 통로는 창(페이지)마다 하나 — 첫 구독이 건다. */
const handlers = new Map<string, Set<Handler>>();
let opened: Promise<void> | null = null;

export function dispatchSideChatEvent(msg: unknown): void {
  if (!isSideChatEvent(msg)) return;
  const set = handlers.get(msg.chat);
  if (!set) return;
  for (const h of [...set]) h(msg);
}

function ensureChannel(): Promise<void> {
  if (!opened) {
    const channel = new Channel<unknown>();
    channel.onmessage = dispatchSideChatEvent;
    opened = invoke<void>("side_chat_subscribe", { channel }).catch((e: unknown) => {
      opened = null; // 다음 구독이 다시 건다.
      throw e;
    });
  }
  return opened;
}

/** 순서: 구독을 먼저 걸고 그다음 스냅숏을 받은 뒤 `seqStep` 으로 겹친 것을 버린다. */
export async function onSideChatEvent(chat: string, handler: Handler): Promise<() => void> {
  let set = handlers.get(chat);
  if (!set) handlers.set(chat, (set = new Set()));
  set.add(handler);
  const off = () => {
    const s = handlers.get(chat);
    if (!s) return;
    s.delete(handler);
    if (s.size === 0) handlers.delete(chat);
  };
  try {
    await ensureChannel();
  } catch (e) {
    off();
    throw e;
  }
  return off;
}
