import { isRemote, listen } from "$lib/ipc";
import { isHandoff } from "$lib/tear";
import {
  chatTileCancelHeld,
  chatTileChannel,
  chatTileCliSettings,
  chatTileClose,
  chatTileCompact,
  chatTileDecide,
  chatTileGoal,
  chatTileInterrupt,
  chatTileMcpStatus,
  chatTileReview,
  chatTileRewind,
  chatTileSend,
  chatTileSetEffort,
  chatTileSetCompactAt,
  chatTileSetCollabMode,
  chatTileSetModel,
  chatTileSetPermMode,
  chatTileSetTier,
  chatTileStopTask,
  chatTileSubscribe,
  chatTileTaskOutput,
  chatTileUnsubscribe,
  type ChatTileCliMode,
  type ChatTileCommands,
  type ChatTileCompaction,
  type ChatTileContext,
  type ChatTileDecision,
  type ChatTileEvent,
  type ChatTileMcpStatus,
  type ChatTileMode,
  type ChatTileRewindCaps,
  type ChatTileSnapshot,
  type ChatTileSpeed,
  type ChatTileTiers,
  type GoalAction,
  type ReviewTargetWire,
} from "$lib/chat-tile/chat-tile-api";
import { COMPACT_WAIT_MS, turnUsageOf } from "$lib/chat-tile/chat-tile-context";
import { speedOf } from "$lib/chat-tile/chat-tile-speed";
import { reviewTargetError, reviewWireOf } from "$lib/chat-tile/chat-tile-review";
import { claudeGoalSet, goalBudgetOk, goalObjectiveError, goalViewOf } from "$lib/chat-tile/chat-tile-goal";
import { MCP_SLOW_MS, MCP_WAIT_MS, mcpRowsInherit, mcpRowsOf, mcpStatusOf, type McpAsk } from "$lib/chat-tile/chat-tile-mcp";
import { collabModeOk, legacyCodexMode, legacyCodexView, permModeOk, planOf } from "$lib/chat-tile/chat-tile-mode";
import { bgAgentCount, bgOf, bgWorks, endedTasks, foldSteps, keepStopping, STOP_WAIT_MS, taskOf, tasksOf, upsertTask, type TaskStep } from "$lib/chat-tile/chat-tile-tasks";
import { cliAgentCall } from "$lib/tool-roles";
import { chatTileBgDoneNotifyKind } from "$lib/chat-tile/chat-tile-status";
import {
  rewindQuote,
  rewindScopes,
  scopeHasConversation,
  scopeHasFiles,
  type ChatTileRewindAsk,
  type ChatTileRewindEv,
  type ChatTileRewindTrace,
} from "$lib/chat-tile/chat-tile-rewind";
import { t } from "$lib/i18n/i18n.svelte.js";
import {
  seqStep,
  type GoalViewWire,
  type RewindScope,
  type SessionAllowView,
  type SideChatEv,
  type SideChatSnapshot,
  type BgTaskWire,
  type TaskNoteWire,
  type TaskViewWire,
  type TierView,
} from "$lib/side-chat-api";
import { addCompactTrace, measureCompactTrace, type CompactTrace } from "$lib/chat/compact-traces";
import { CliSettingsAsks, cliSettingsWanted } from "$lib/chat/cli-settings-ask";
import { addSent, clearEnded, emptyLive, foldLive, markSendFailed, pendingPermissions, seedLive, type LiveState } from "$lib/side-chat-live";
import { adoptQueued, delivered, enqueue, queuedOf, slashText, takeQueued, type ChatTileQueued } from "$lib/chat-tile/chat-tile-queue";
import { adoptedTurnEnd, type TurnEnd } from "$lib/chat/turn-end";
import { findPaneAnywhere, requestRemoteLayout, type RemoteLayoutResult } from "$lib/app/tabs.svelte.js";
import { noteChatConv } from "$lib/orchestration/api";
import type { AlbumSegment, ChatTileCli, ChatTileHost, ChatTileSpec } from "$lib/session";
import { chatTileModesOf, chatTileRemoteCli, mergeSeen, newChatTileId, sameSeen, seenSpecOf, tierNowOf, tierOffered, tierOptions, tiersOf, tierWordOk } from "$lib/chat-tile/spec";
import { connectChatTileEntry, openChatTileEntry } from "$lib/app/chat-tile-open";
import { cliSeenSeed, lastPermModeSeed, lastPickFor, refreshChatTileLast, rememberCliLists, rememberCliSeen } from "$lib/app/chat-tile-seen";
import { noteChatTileConversation, scheduleConversationRefresh, unlinkAgentSession } from "$lib/app/agent-sessions.svelte.js";
import { refreshWorktreeChangesAfterTurn } from "$lib/app/worktrees.svelte.js";
import { setChatTileBusy } from "$lib/app/chat-tile-busy";
import { dropChatTileStatus, setChatTileActivity } from "$lib/app/chat-tile-status.svelte.js";
import { noteChatTileEvent } from "$lib/app/chat-tile-notify";
import { refreshPaneGitAfterTurn } from "$lib/app/pane-git.svelte.js";
import { clearAgentUnseen } from "$lib/app/agent-unseen.svelte.js";
import { dropAgentBanner } from "$lib/app/agent-banners.svelte.js";
import { isImageName } from "$lib/pane/composer-attachments";
import {
  cliDefaultOf,
  localCommandOf,
  turnToolsOf,
  type ChatTileCliDefault,
  type ChatTileLocal,
  type ChatTilePartial,
  type ChatTilePlanDone,
  type ChatTileSessionTrace,
  type ChatTileTurnTools,
} from "$lib/chat-tile/chat-tile-view";

/**
 * 채팅 모양 AI 타일의 지금 상태 — 세션 서버 채팅 타일 표와 맞춘 이 창의 사본(docs/log/2026-11-27-chat-tile-contract.md).
 * stdin 에 닿는 것은 사람이 보낸 글 · 사람의 결정 · 사람의 제어뿐이다 — 이 모듈은 글을 짓지 않는다.
 * 서버 표에 없으면(`session-gone`) 명세의 `conv`(없으면 타일 폴더)로 다시 세운다 — 띄우지는 않는다(첫 보내기가 띄운다).
 * 원격 창은 메인 PC 의 명세 · 연결 표를 고치지 않는다. 오류는 서버 글 그대로(`[이유] …`) 둔다 — 문구는 화면이 고른다.
 * 탭 점 · 배너는 이 창이 받은 사건으로만 짓는다(`app/chat-tile-notify`) — 스냅숏으로 다시 맞춘 지난 일은 알리지 않는다.
 * 되감기는 사람이 연 카드에서만 — 미리 보기(`can:true`) 뒤 같은 기준점 · 범위 · 세대일 때만 실행을 보내고, 실행은 다시 보내지 않는다.
 * 검토 · 목표 · MCP 읽기 · 모델 메뉴의 설정 읽기도 사람이 누른 단추 · 연 메뉴에서만 한 번 — 목표를 스스로 다시 켜거나 검토 · 읽기를 되풀이하지 않는다.
 * 백그라운드 작업 [중지]도 사람이 누른 줄 하나에 한 번 — 다시 보내지 않고, 멈춤은 목록에서 빠지는 사건으로만 안다.
 * 셸 출력은 상세 카드가 그 셸을 보이는 동안만 묻는다(`readChatTileTaskOutput`) — 이 모듈은 스스로 되풀이하지 않는다.
 * 살아 있는 백그라운드 **에이전트**는 탭 점 · 닫기 물음에서 도는 턴과 같이 본다(셸만 남은 것은 칩만) — 보내기는 막지 않는다(`chatTileWorking` 밖).
 * 턴 중 보내기(판 46 서버만 — 스냅숏 `steer`)는 꼬리 밖 대기 글(`queued`)로 쥐고, 읽히면(`userAccepted`) 꼬리 끝 사람 말로 굳힌다(`chat-tile/chat-tile-queue`).
 * "일하는 중"(`chatTileWorking` — 닫기 물음 · 탭 점)과 "지금 보낼 수 있나"(`chatTileSendable`)는 따로 판정한다.
 */

export type { ChatTileRewindAsk, ChatTileRewindTrace } from "$lib/chat-tile/chat-tile-rewind";

export interface ChatTileTarget {
  paneId: string;
  chat: string;
  cli: ChatTileCli;
  model: string;
  effort: string;
  cwd: string;
  conv: string | null;
  forkFrom?: string | null;
  /** 명세의 `forkAt` — [여기서 분기]의 기준점. `forkFrom` 이 있을 때만 뜻이 있다 */
  forkAt?: string | null;
  /** 명세의 `history` — 화면이 위에 잇는 앞 대화(표시 전용 · 서버에 싣지 않는다) */
  history?: readonly string[] | null;
  /** 명세의 `albums` — 기록 속 프로듀서 구간(표시 전용 · 서버에 싣지 않는다) */
  albums?: readonly AlbumSegment[] | null;
  /** 명세의 `permMode` — 서버 표에서 잊혔을 때 다시 세우며 싣는다 */
  permMode: string | null;
  /** 명세의 `collabMode`(Codex 만) — `permMode` 와 같이 싣는다 */
  collabMode?: string | null;
  /** 명세의 `tier`(Codex 속도 등급) — 다시 세우며 싣는다 */
  tier?: string | null;
  /** 명세의 `seen` — 표시 전용(산 `cliDefault` 가 없을 때 칩이 보인다) · 서버에 싣지 않는다 */
  seen?: ChatTileCliDefault | null;
  /** 명세의 `host` — 원격 채팅 타일. 다시 세울 때 · 그 자리 새 채팅이 같은 호스트로 잇는다 */
  host?: ChatTileHost | null;
}

/** 화면이 대화에 남긴 고정 안내 — 메모리뿐 */
export interface ChatTileGoalNote {
  key: string;
  at: number;
}

/** 이 창이 본 검토 끝 표지 — 꼬리 알림 줄과 같은 낱말(`reviewed` · `review-stopped`) */
/** 이 창이 본 자동 턴(백그라운드 작업 끝 알림 턴)의 표시 줄 — 꼬리가 걷힌 뒤에도 그 턴 자리에 남긴다(메모리뿐) */
export interface ChatTileTaskTurnTrace {
  key: string;
  at: number;
  task: TaskNoteWire | null;
}

export interface ChatTileReviewTrace {
  key: string;
  at: number;
  code: "reviewed" | "review-stopped";
  label: string;
}

export interface ChatTileLive {
  cli: ChatTileCli;
  state: LiveState;
  epoch: number;
  seq: number;
  /** 아니면 사건을 모은다 */
  attached: boolean;
  sending: boolean;
  /** 서버 오류 글 그대로("[이유] …") */
  error: string | null;
  /** 서버 표에 없고 다시 세우지 못했다(open 실패) — 그 오류는 `error` 에 */
  gone: boolean;
  /** 풀 때 같은 값만 — 새 구독을 풀지 않게 */
  subGen: number | null;
  /** 기록을 읽을 대화 — `target.conv` ?? 턴이 끝난 뒤의 `conversationId` */
  historyConv: string | null;
  mcpServers: string[];
  /** 권한 요청의 도구 입력(`requestId` →) — 꼬리 항목(`LiveEntry`)에는 칸이 없다 */
  permInputs: Record<string, unknown>;
  /** 사람이 고른 모델(빈 값 = CLI 기본) — 칩 · 메뉴가 읽는다. CLI 가 알린 실효 이름(`state.model`)이 아니다 */
  pick: string;
  /** 끊긴 턴에서 본 글 — 기록(Codex 롤아웃)에 없는 부분 답을 기록 쪽에 다시 끼운다(`chat-tile/chat-tile-view.ts`) */
  partials: ChatTilePartial[];
  /** 사람이 보낸 `/` 명령의 턴(Claude `/context` · `/goal` 등) — 기록 읽기가 숨기는 말 · 출력을 타일이 떠 있는 동안 기록 쪽에 다시 끼운다 */
  locals: ChatTileLocal[];
  /** agy 만 — 끝난 턴의 도구 호출 id. 기록의 도구 줄에 되돌려 작업과 다시 잇는다(`withToolIds`) */
  toolIds: ChatTileTurnTools[];
  /** 마지막으로 CLI 가 알린 모드 · 고를 수 있는 값 — 한 번도 안 띄웠으면 null */
  cliMode: ChatTileCliMode | null;
  /** 서버가 다시 띄울 때 쓸 값(사람이 고른 것) — null = 사용자 CLI 설정 */
  permMode: string | null;
  /** 권한 요청의 늘 허용 요약(`requestId` →) — `permInputs` 와 같은 꼴 · 꼬리 항목에는 칸이 없다 */
  permSessions: Record<string, SessionAllowView>;
  /** 모드를 보내는 중 — 칩을 흐리게 */
  modeBusy: boolean;
  /** Codex 만 — 마지막으로 CLI 가 알린 협업 모드(default · plan) · 고를 수 있는 값. 권한 모드(`cliMode`)와 따로다 · 모르면 null */
  cliCollab: ChatTileCliMode | null;
  /** Codex 만 — 서버가 쓸 협업 모드(사람이 고른 것) · null = CLI 기본. Claude 는 늘 null */
  collabMode: string | null;
  /** 협업 모드를 보내는 중 */
  collabBusy: boolean;
  /** 이 창에서 보낸 결정(`requestId` →) — 답이 닿으면 계획 · 늘 허용 흔적을 짓고 지운다 */
  decided: Record<string, { decision: ChatTileDecision; message: string | null }>;
  /** 답한 Claude 계획 — 꼬리를 걷은 뒤에도 사람이 본 글 · 결과를 기록 쪽에 얹는다(`withPlans`). 화면 상태에만 — 명세 · 로그에 싣지 않는다 */
  plans: ChatTilePlanDone[];
  /** 이 창에서 누른 [이 대화에서 늘 허용] — 기록에는 남지 않아 타일이 떠 있는 동안만 보인다 */
  traces: ChatTileSessionTrace[];
  /** `/` 메뉴 재료 — 서버가 알린 것 ?? 이 창이 같은 (cli, cwd) 에서 마지막으로 본 것(메모리뿐) ?? null */
  commands: ChatTileCommands | null;
  context: ChatTileContext | null;
  speed: ChatTileSpeed | null;
  lastUsage: ReturnType<typeof turnUsageOf>;
  lastCompaction: ChatTileCompaction | null;
  /** 이 창이 본 압축 끝 줄 — 꼬리가 걷힌 뒤에도 타일이 떠 있는 동안 기록 쪽에 남긴다(메모리뿐 · 기록에서 짓지 않는다) */
  compactions: CompactTrace[];
  /** 압축 op 를 보낸 뒤 턴이 설 때까지 — `chatTileWorking` 이 본다 */
  compactBusy: boolean;
  rewindCaps: ChatTileRewindCaps | null;
  /** 줄지 않는다 — 바뀌면 화면이 기록을 처음부터 다시 읽는다 */
  rewindGen: number;
  /** 이 창에서 연 되감기 카드 — 하나뿐. 다른 창의 미리 보기 사건으로는 열리지 않는다 */
  rewindAsk: ChatTileRewindAsk | null;
  /** 이 창이 본 되감기 흔적 — 메모리뿐(늘 허용 흔적과 같다) */
  rewinds: ChatTileRewindTrace[];
  /** 입력 칸이 비었을 때만 화면이 넣는다(보내지 않는다) — `gen` 이 바뀔 때 한 번 */
  composerFill: { text: string; gen: number } | null;
  /** CLI 가 실은 MCP 서버 — 허용 칸만(`chat-tile-mcp`) · 한 번도 알리지 않았으면 null */
  mcpStatus: ChatTileMcpStatus | null;
  /** 사람이 연 MCP 읽기의 진행 — null = 묻지 않음 */
  mcpAsk: McpAsk | null;
  /** 그 읽기의 서버 거절 글 그대로 — 풍선이 보인다 */
  mcpError: string | null;
  /** Codex 목표 — 없으면 null */
  goal: GoalViewWire | null;
  /** 목표 op 를 보내는 중 — 띠 단추를 흐리게 */
  goalBusy: boolean;
  /** Claude `/goal <조건>` 을 보낸 뒤 남긴 안내(`chatTileNoticeText("goal-claude")`) */
  goalNotes: ChatTileGoalNote[];
  /** 사람이 고른 Codex 속도 등급 — null = CLI 기본 */
  tier: string | null;
  tiers: ChatTileTiers | null;
  /** review op 를 보낸 뒤 턴이 설 때까지 — `chatTileWorking` 이 본다 */
  reviewBusy: boolean;
  /** 이 창이 본 검토 끝 표지 — 꼬리가 걷힌 뒤에도 타일이 떠 있는 동안 기록 쪽에 남긴다(압축 줄과 같다) */
  reviews: ChatTileReviewTrace[];
  /** CLI 가 마지막으로 알린 모델 — 사람이 고른 것이 없을 때 속도 등급 표의 열쇠(스냅숏 `cliModel` · 사건 `ready`) */
  cliModel: string | null;
  /** 모델을 고르지 않고 뜬 CLI 가 알린 실제 값(스냅숏 · 사건 `cliDefault`) — 고르면 · 프로세스가 끝나면 null(그 뒤에는 명세의 `seen` 이 보인다) */
  cliDefault: ChatTileCliDefault | null;
  /** 서버가 이 대화의 처음 모델을 안다(스냅숏 · 사건 `cliDefault`) — 모르면 대화 중 Default 줄을 잠근다 */
  defaultKnown: boolean;
  /** 작업(id →) — 도구 줄의 진행 · 목록의 지금 하는 일 재료 */
  tasks: Record<string, TaskViewWire>;
  /** 에이전트 작업의 단계 기록(id →) — 이 창이 본 `activity` 변화만 · 메모리뿐 · 작업 표에서 빠지면 버린다 */
  steps: Record<string, TaskStep[]>;
  /** 지금 살아 있는 백그라운드 작업 — 서버가 받은 목록 그대로 */
  background: BgTaskWire[];
  /** [중지] 를 누른 작업(id → 누른 때) — 목록에서 빠지거나 시한이 지나면 푼다 */
  stopping: Record<string, number>;
  /** [중지] 의 서버 거절 글 그대로 — 목록 풍선이 보인다 */
  stopError: string | null;
  taskTurns: ChatTileTaskTurnTrace[];
  /** 서버가 턴 중 보내기를 받는다(스냅숏 `steer`) — 옛 서버면 거짓(턴 중에 보내지 않는다) */
  steer: boolean;
  /** 턴 중에 보내 아직 읽히지 않은 글(보낸 순서) — 대화 끝의 흐린 말풍선 */
  queued: ChatTileQueued[];
  /** 입력 칸에 되돌릴 글(빠진 대기 글 · 보내지 못한 턴 중 글) — 입력 칸이 받아 간다(`takeChatTileReturns`) */
  returns: string[];
  /** 원격 길이 끊겼다 — 원격 CLI 는 돈다(스냅숏 `remote.detached` · 알림 `remote-detached` · `remote-attached`) */
  remoteDown: boolean;
  /** 이 창이 [다시 연결] 을 보내는 중 */
  reconnecting: boolean;
}

const PARTIALS_MAX = 20;
const COMMANDS_CACHE_MAX = 16;
/** 되감기 op 가 받힌 뒤 사건을 기다리는 시간 — 서버의 응답 시한과 같다 */
const REWIND_WAIT_MS = 30_000;
/** 검토 op 뒤 턴이 서지 않아도 바쁨을 푼다 */
const REVIEW_WAIT_MS = 15_000;

/** 첫 보내기 전의 새 타일도 메뉴를 채우게 — 메모리뿐 · 저장하지 않는다 */
const commandsCache = new Map<string, ChatTileCommands>();

function cacheKey(cli: ChatTileCli, cwd: string): string {
  return `${cli}|${cwd.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}`;
}

function cachedCommands(cli: ChatTileCli, cwd: string): ChatTileCommands | null {
  return commandsCache.get(cacheKey(cli, cwd)) ?? null;
}

function cacheCommands(cli: ChatTileCli, cwd: string, c: ChatTileCommands): void {
  const k = cacheKey(cli, cwd);
  commandsCache.delete(k);
  commandsCache.set(k, c);
  while (commandsCache.size > COMMANDS_CACHE_MAX) commandsCache.delete(commandsCache.keys().next().value as string);
}

function commandsOf(v: { commands?: unknown; terminal?: unknown }): ChatTileCommands {
  const commands = Array.isArray(v.commands)
    ? v.commands.filter((c) => !!c && typeof c === "object" && typeof (c as { name?: unknown }).name === "string")
    : [];
  const terminal = Array.isArray(v.terminal) ? v.terminal.filter((n): n is string => typeof n === "string") : [];
  return { commands: commands as ChatTileCommands["commands"], terminal };
}

/** 보낸 말이 받혔는데 턴이 아직 서지 않았다(CLI 를 띄우는 중 · 첫 사건 전) */
export function awaitingTurn(s: LiveState): boolean {
  if (s.status === "running") return false;
  let user = -1;
  for (let i = s.entries.length - 1; i >= 0; i--) {
    const e = s.entries[i];
    if (e.kind === "user" && e.n >= s.endedAt) {
      if (!e.failed) user = i;
      break;
    }
  }
  if (user < 0) return false;
  return !s.entries.slice(user + 1).some((e) => e.kind === "outcome" || e.kind === "exited");
}

/** 보내기를 받은 순간부터 턴이 끝날 때까지 + 대기 카드 — 닫기 물음 · 탭 점이 본다(보낼 수 있는지는 `chatTileSendable`) */
export function chatTileWorking(l: ChatTileLive): boolean {
  return (
    l.sending ||
    l.state.status === "running" ||
    awaitingTurn(l.state) ||
    pendingPermissions(l.state).length > 0 ||
    l.compactBusy ||
    l.reviewBusy ||
    l.rewindAsk?.phase === "applying"
  );
}

/**
 * 일하는 중에 사람 글을 끼워 넣을 수 있다 — 판 46 서버의 도는 턴 · 카드 대기(압축 · 검토 턴은 서버가 쥔다).
 * 여전히 막는 짧은 바쁨: 앞 보내기의 답 전(`sending` — CLI 를 띄우는 중일 수 있다) · 보낸 뒤 턴이 서기 전(입력 칸의 "시작하는 중") ·
 * 압축 · 검토 op 뒤 턴이 서기 전(op 가 아직 서버에 닿지 않았을 수 있다) · 되감기 실행 중.
 */
export function chatTileSteerOpen(l: ChatTileLive): boolean {
  if (!l.steer || l.gone || l.sending || l.compactBusy || l.reviewBusy || l.rewindAsk?.phase === "applying") return false;
  return !(awaitingTurn(l.state) && pendingPermissions(l.state).length === 0);
}

/** 이 글을 지금 보낼 수 있다 — 쉬는 중은 지금 그대로 · 일하는 중은 끼워 넣기만. `/` 글은 턴 중 · 쥔 글이 있을 때 막는다(서버 판정과 같다) */
export function chatTileSendable(l: ChatTileLive | null, text: string): boolean {
  if (!l) return true;
  if (slashText(text) && l.queued.length > 0) return false;
  if (!chatTileWorking(l)) return true;
  return chatTileSteerOpen(l) && !slashText(text);
}

/** 끝나기 전 상태에서 — 이 턴의 보낸 말(사람 글 없이 선 턴은 null)과 그 턴에 흘러나온 에이전트 글 */
function partialOf(s: LiveState, at: number, start: number | null): ChatTilePartial | null {
  let u = -1;
  for (let i = s.entries.length - 1; i >= 0; i--) {
    const e = s.entries[i];
    if (e.kind === "user") {
      u = i;
      break;
    }
  }
  // 지난 턴의 말은 이 턴의 것이 아니다 — 다른 턴에 붙지 않게
  const user = u >= 0 && s.entries[u].n >= s.endedAt ? s.entries[u] : null;
  // 끼워 넣은 글이 읽혔으면 그 뒤 글만 — 기록 쪽도 마지막 사람 말 뒤에 끼운다(`withPartials`)
  const from = user ? user.n : s.endedAt;
  const texts = s.entries.flatMap((e) => (e.kind === "text" && e.n >= from && e.text.trim() !== "" ? [e.text] : []));
  if (texts.length === 0) return null;
  return { userText: user && user.kind === "user" ? user.text : null, texts, at, start };
}

/** 이 턴의 보낸 말의 `clientId` — 없으면 null */
function turnClientId(s: LiveState): string | null {
  for (let i = s.entries.length - 1; i >= 0; i--) {
    const e = s.entries[i];
    if (e.kind === "user") return e.n >= s.endedAt ? e.clientId : null;
  }
  return null;
}

const lives = $state<Record<string, ChatTileLive>>({});
/**
 * 완료 확인 공유(`app/agent-seen`)의 재료 — 사건으로 받은 턴 끝(· Codex 백그라운드 에이전트 끝 알림)과 스냅숏으로 안 턴 끝(`adoptedTurnEnd`)을 적는다.
 * 다음 `turnStarted` · 떠나기가 걷는다. 스냅숏 쪽은 재료만이다 — 이 창의 알림 · 표식은 사건(`noteChatTileEvent`)에서만 선다.
 */
const turnEnds = $state<Record<string, ChatTileTurnEnd>>({});
const targets = new Map<string, ChatTileTarget>();
const observers = new Map<string, number>();
const buffers = new Map<string, ChatTileEvent[]>();
/** 구독마다 새 자리 — 늦게 온 옛 Channel 사건 · 옛 구독 답을 거른다 */
const seats = new Map<string, symbol>();
/** 관찰마다 새 표 — 떠난 뒤 늦게 끝난 다시 세우기가 새 관찰에 섞이지 않게 */
const alive = new Map<string, symbol>();
const joining = new Map<string, Promise<void>>();
/** 붙는 도중에 빈틈 · 재연결을 들었다 — 끝나면 한 번 더 붙는다 */
const again = new Set<string>();
/** 닫은 뒤 늦게 끝난 open 이 서버 항목을 되살리지 않게 */
const closed = new Set<string>();
/** 압축마다 새 표 — 앞 압축의 늦은 풀기가 새 압축의 바쁨을 풀지 않게 */
const compactMarks = new Map<string, symbol>();
/** 되감기 요청마다 새 표 — 앞 요청의 늦은 답 · 시한이 새 카드를 건드리지 않게 */
const rewindMarks = new Map<string, symbol>();
const rewindTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** 받은 미리 보기의 세대 — 프로세스가 바뀌면 서버도 그 미리 보기를 버린다 */
const previewEpochs = new Map<string, number>();
/** `both` 실행에서 먼저 끝난 파일 쪽 답 */
const filesParts = new Map<string, ChatTileRewindEv>();
/** 검토 · MCP 읽기마다 새 표 — 앞 요청의 늦은 시한이 새 요청을 건드리지 않게 */
const reviewMarks = new Map<string, symbol>();
const mcpMarks = new Map<string, symbol>();
const mcpTimers = new Map<string, ReturnType<typeof setTimeout>[]>();
const settingsAsks = new CliSettingsAsks();
/** 보낸 때(`clientId` →) · 턴이 선 때(채팅 →) — 기록의 줄과 자리를 맞추는 이 PC 시계 */
const sentTimes = new Map<string, number>();
const turnStarts = new Map<string, number>();
const SENT_TIMES_MAX = 64;
/**
 * 모드 고르기마다 새 표(`perm|채팅` · `collab|채팅` →) — 앞 고르기의 늦은 답이 뒤 고르기 · 바쁨 표를 건드리지 않게.
 * 세대는 서버가 쥔 값을 알린 사건(`chosen`) · 스냅숏마다 +1 — 보낸 뒤 서버 값이 먼저 닿았으면 늦은 답으로 덮지 않는다.
 */
const modeMarks = new Map<string, symbol>();
const modeGens = new Map<string, number>();
let clientSeq = 0;
let rewindSeq = 0;
let reconnectWatch = false;

export function chatTileLiveOf(chat: string): ChatTileLive | null {
  return lives[chat] ?? null;
}

/** 완료 확인 공유의 재료 — 표식 · 배너는 잎 id 로 거둔다 */
export type ChatTileTurnEnd = TurnEnd & { paneId: string };

export function chatTileTurnEnd(chat: string): ChatTileTurnEnd | null {
  return turnEnds[chat] ?? null;
}

const REMOTE_DETACHED = "remote-detached";
const REMOTE_ATTACHED = "remote-attached";

/**
 * 끊긴 원격 항목의 [다시 연결] — 열기와 같은 SSH 관문. 붙으면 서버가 `remote-attached` 를 알리고 스냅숏도 같은 것을 말한다.
 * 실패는 던진다(관문 취소는 `[cancelled]`) — 화면이 알린다.
 */
export async function reconnectChatTile(tg: ChatTileTarget): Promise<void> {
  const l = lives[tg.chat];
  if (!l || !tg.host || l.reconnecting) return;
  l.reconnecting = true;
  try {
    const snap = await connectChatTileEntry(tg.chat, tg.host);
    const after = lives[tg.chat];
    if (after) after.remoteDown = snap.remote?.detached === true;
  } finally {
    const after = lives[tg.chat];
    if (after) after.reconnecting = false;
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function reasonIs(e: unknown, code: string): boolean {
  return errText(e).includes(`[${code}]`);
}

type ModeKind = "perm" | "collab";

function modeKey(kind: ModeKind, chat: string): string {
  return `${kind}|${chat}`;
}

function bumpMode(kind: ModeKind, chat: string): void {
  const k = modeKey(kind, chat);
  modeGens.set(k, (modeGens.get(k) ?? 0) + 1);
}

function modeGen(kind: ModeKind, chat: string): number {
  return modeGens.get(modeKey(kind, chat)) ?? 0;
}

/** 스냅숏 · 사건의 협업 칸 — 낱말이 아닌 고를 값은 버린다 */
function collabOf(raw: unknown): ChatTileCliMode | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.mode !== "string") return null;
  return { mode: r.mode, choices: Array.isArray(r.choices) ? r.choices.filter((c): c is string => typeof c === "string") : [] };
}

// ── 붙기 · 다시 맞추기 ──

/** 옛 Codex `plan` 은 여기서도 옮긴다 — 파싱을 거치지 않은 명세(창 이관 사본 등)가 넓은 권한으로 다시 세워지지 않게 */
function remember(tg: ChatTileTarget): ChatTileTarget {
  const cur = targets.get(tg.chat);
  const modes = chatTileModesOf(tg.cli, tg.permMode, tg.collabMode ?? null);
  const conv = tg.conv ?? cur?.conv ?? null;
  const forkFrom = conv !== null ? null : (tg.forkFrom ?? cur?.forkFrom ?? null);
  const forkAt = forkFrom === null ? null : (tg.forkAt ?? cur?.forkAt ?? null);
  const next = { ...tg, ...modes, conv, forkFrom, forkAt };
  targets.set(tg.chat, next);
  return next;
}

function openMode(tg: ChatTileTarget): ChatTileMode {
  // 보관된 Run 의 Codex 조정자 대화는 서버 장부에 저장소가 없어 타일 폴더가 필요하다.
  if (tg.conv) return { kind: "resume", conv: tg.conv, ...(tg.cli === "codex" && !tg.host && tg.cwd ? { cwd: tg.cwd } : {}) };
  if (tg.forkFrom) return { kind: "fork", from: tg.forkFrom, cwd: tg.cwd || null, ...(tg.forkAt ? { at: tg.forkAt } : {}) };
  return { kind: "fresh", cwd: tg.cwd || null };
}

function asSeed(s: ChatTileSnapshot): Omit<SideChatSnapshot, "cli"> {
  return {
    links: [],
    chat: s.chat,
    model: s.model,
    effort: s.effort,
    epoch: s.epoch,
    leaseEpoch: 0,
    seq: s.seq,
    status: s.status,
    conversationId: s.conversationId,
    cwd: s.cwd,
    mcpServers: s.mcpServers,
    liveTurn: s.liveTurn,
    pending: s.pending,
  };
}

/** `prev` 는 같은 CLI 의 사본만 — 다른 CLI 의 모드가 새 사본에 새지 않게(부르는 쪽이 거른다) */
function blank(tg: ChatTileTarget, prev: ChatTileLive | null): ChatTileLive {
  const modes = chatTileModesOf(tg.cli, tg.permMode, tg.collabMode ?? null);
  return {
    cli: tg.cli,
    state: prev?.state ?? { ...emptyLive("stopped", tg.model, tg.conv), effort: tg.effort || null },
    epoch: prev?.epoch ?? 0,
    seq: prev?.seq ?? 0,
    attached: false,
    sending: prev?.sending ?? false,
    error: null,
    gone: false,
    subGen: null,
    historyConv: prev?.historyConv ?? tg.conv ?? tg.forkFrom ?? null,
    mcpServers: prev?.mcpServers ?? [],
    permInputs: prev?.permInputs ?? {},
    pick: prev?.pick ?? tg.model,
    partials: prev?.partials ?? [],
    locals: prev?.locals ?? [],
    toolIds: prev?.toolIds ?? [],
    cliMode: prev?.cliMode ?? null,
    permMode: prev ? prev.permMode : modes.permMode,
    permSessions: prev?.permSessions ?? {},
    modeBusy: prev?.modeBusy ?? false,
    cliCollab: prev?.cliCollab ?? null,
    collabMode: prev ? prev.collabMode : modes.collabMode,
    collabBusy: prev?.collabBusy ?? false,
    decided: prev?.decided ?? {},
    plans: prev?.plans ?? [],
    traces: prev?.traces ?? [],
    commands: prev?.commands ?? cachedCommands(tg.cli, tg.cwd),
    context: prev?.context ?? null,
    speed: prev?.speed ?? null,
    lastUsage: prev?.lastUsage ?? null,
    lastCompaction: prev?.lastCompaction ?? null,
    compactions: prev?.compactions ?? [],
    compactBusy: prev?.compactBusy ?? false,
    rewindCaps: prev?.rewindCaps ?? null,
    rewindGen: prev?.rewindGen ?? 0,
    rewindAsk: prev?.rewindAsk ?? null,
    rewinds: prev?.rewinds ?? [],
    composerFill: prev?.composerFill ?? null,
    mcpStatus: prev?.mcpStatus ?? null,
    mcpAsk: prev?.mcpAsk ?? null,
    mcpError: prev?.mcpError ?? null,
    goal: prev?.goal ?? null,
    goalBusy: prev?.goalBusy ?? false,
    goalNotes: prev?.goalNotes ?? [],
    tier: prev ? prev.tier : tierWordOk(tg.tier) ? tg.tier : null,
    tiers: prev?.tiers ?? null,
    reviewBusy: prev?.reviewBusy ?? false,
    reviews: prev?.reviews ?? [],
    cliModel: prev?.cliModel ?? null,
    cliDefault: prev?.cliDefault ?? null,
    defaultKnown: prev?.defaultKnown ?? false,
    tasks: prev?.tasks ?? {},
    steps: prev?.steps ?? {},
    background: prev?.background ?? [],
    stopping: prev?.stopping ?? {},
    stopError: prev?.stopError ?? null,
    taskTurns: prev?.taskTurns ?? [],
    steer: prev?.steer ?? false,
    queued: prev?.queued ?? [],
    returns: prev?.returns ?? [],
    remoteDown: prev?.remoteDown ?? false,
    reconnecting: prev?.reconnecting ?? false,
  };
}

/** 탭 점 · 닫기 물음이 도는 턴과 같이 보는 백그라운드 에이전트 수 */
export function chatTileBgAgents(l: ChatTileLive): number {
  return bgAgentCount(l.background, cliAgentCall);
}

/** 꼬리에 남은 권한 항목의 것만 */
function keepInputs<T>(state: LiveState, inputs: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const e of state.entries) if (e.kind === "permission" && e.requestId in inputs) out[e.requestId] = inputs[e.requestId];
  return out;
}

/** 아직 답하지 않은 권한 항목의 것만 — 답한 카드에 셋째 단추가 남지 않게 */
function keepSessions(state: LiveState, sessions: Record<string, SessionAllowView>): Record<string, SessionAllowView> {
  const out: Record<string, SessionAllowView> = {};
  for (const e of state.entries) {
    if (e.kind === "permission" && e.resolved === null && e.requestId in sessions) out[e.requestId] = sessions[e.requestId];
  }
  return out;
}

/**
 * 다시 세울 때의 값(`targets`)과 메인 PC 창의 명세를 새 객체로 — `undefined` 칸은 그대로 둔다. 칩 밖 값(bypass 등)은 굳히지 않는다.
 * 바뀐 칸이 없으면 명세를 갈지 않는다(자동 저장을 흔들지 않게). 잎이 이미 다른 채팅으로 바뀌었으면 쓰지 않는다.
 */
function writeModes(chat: string, permMode: string | null | undefined, collabMode: string | null | undefined): void {
  const tg = targets.get(chat);
  if (!tg) return;
  const perm = permMode === undefined ? undefined : permMode !== null && permModeOk(tg.cli, permMode) ? permMode : null;
  const collab = collabMode === undefined ? undefined : tg.cli === "codex" && collabModeOk(collabMode) ? collabMode : null;
  const nextTg = { ...tg, ...(perm !== undefined ? { permMode: perm } : {}), ...(collab !== undefined ? { collabMode: collab } : {}) };
  if (nextTg.permMode !== tg.permMode || (nextTg.collabMode ?? null) !== (tg.collabMode ?? null)) targets.set(chat, nextTg);
  if (isRemote) return;
  const pane = findPaneAnywhere(tg.paneId);
  if (pane?.kind !== "chat" || !pane.chat || pane.chat.chatId !== chat) return;
  const permSame = perm === undefined || (pane.chat.permMode ?? null) === perm;
  const collabSame = collab === undefined || (pane.chat.collabMode ?? null) === collab;
  if (permSame && collabSame) return;
  const next = { ...pane.chat };
  if (perm === null) delete next.permMode;
  else if (perm !== undefined) next.permMode = perm;
  if (collab === null) delete next.collabMode;
  else if (collab !== undefined) next.collabMode = collab;
  pane.chat = next;
}

/**
 * 고르지 않은 동안 CLI 가 알린 값을 기억(`localStorage`)과 메인 PC 창의 타일 명세 `seen` 으로 적는다.
 * CLI 별 기억은 서버가 이 대화의 처음 모델이라고 한 값(`firstKnown`)만 — 이어 간 대화의 값은 그 대화의 마지막 모델이다.
 */
function noteSeen(chat: string, v: ChatTileCliDefault, firstKnown: boolean): void {
  const tg = targets.get(chat);
  if (!tg) return;
  if (firstKnown) rememberCliSeen(tg.cli, v);
  if (isRemote) return;
  const pane = findPaneAnywhere(tg.paneId);
  if (pane?.kind !== "chat" || !pane.chat || pane.chat.chatId !== chat) return;
  const old = cliDefaultOf(pane.chat.seen);
  const next = mergeSeen(old, v);
  if (sameSeen(old, next)) return;
  pane.chat = { ...pane.chat, seen: seenSpecOf(next) };
}

function markBusy(chat: string): void {
  const tg = targets.get(chat);
  if (!tg) return;
  const l = lives[chat];
  // 원격의 도는 턴 · 권한 대기는 닫아도 남는다(세션 서버의 남기기 판정과 같은 둘)
  const keeps = !!tg.host && !!l && (l.state.status === "running" || pendingPermissions(l.state).length > 0);
  setChatTileBusy(tg.paneId, !!l && (chatTileWorking(l) || chatTileBgAgents(l) > 0), keeps);
  if (l) setChatTileActivity(tg.paneId, tg.cli, { status: l.state.status, sending: l.sending, pending: pendingPermissions(l.state).length, bgAgents: chatTileBgAgents(l) });
}

function adopt(chat: string, snap: ChatTileSnapshot, subGen: number | null): void {
  const prev = lives[chat] ?? null;
  const same = prev !== null && prev.cli === snap.cli;
  const state = seedLive(asSeed(snap), same ? withoutRead(prev.state, snap.liveTurn) : null);
  const steer = snap.steer === true;
  const tg = targets.get(chat) ?? {
    paneId: "",
    chat,
    cli: snap.cli,
    model: snap.model,
    effort: snap.effort ?? "",
    cwd: snap.cwd,
    conv: null,
    forkFrom: null,
    permMode: null,
    tier: null,
  };
  const base = blank(tg, same ? prev : null);
  const conv = snap.conversationId;
  const forkPromoted =
    conv !== null &&
    snap.forkFrom === null &&
    ((tg.forkFrom ?? null) !== null || (base.historyConv !== null && base.historyConv !== conv));
  const inputs: Record<string, unknown> = { ...base.permInputs };
  const sessions: Record<string, SessionAllowView> = { ...base.permSessions };
  for (const ev of [...snap.liveTurn, ...snap.pending]) {
    if (ev.t !== "permission") continue;
    if (ev.input !== undefined) inputs[ev.requestId] = ev.input;
    if (ev.sessionAllow) sessions[ev.requestId] = ev.sessionAllow;
  }
  // 옛 서버(칸 없음)는 모드를 모른다 — 명세를 지우지 않는다. 협업 칸도 따로 같다(Claude 는 늘 null)
  const knowsMode = snap.permMode !== undefined;
  const knowsCollab = snap.cli === "codex" && snap.collabMode !== undefined;
  const modes = chatTileModesOf(snap.cli, knowsMode ? (snap.permMode ?? null) : base.permMode, knowsCollab ? (snap.collabMode ?? null) : base.collabMode);
  // 옛 `plan` 을 옮겼다 — 서버가 협업 칸을 몰라도 그 값을 명세에 쓴다
  const migrated = knowsMode && snap.permMode === "plan" && modes.permMode !== "plan";
  const endedNow = same && state.ended > prev.state.ended;
  if (knowsMode) bumpMode("perm", chat);
  if (knowsCollab || migrated) bumpMode("collab", chat);
  const tasks = tasksOf(snap.tasks);
  lives[chat] = {
    ...base,
    cli: snap.cli,
    state,
    epoch: snap.epoch,
    seq: snap.seq,
    attached: true,
    gone: false,
    subGen,
    // 갈라 온 타일은 첫 턴 전까지 원본 기록을 보이고, 턴이 끝난 뒤 새 대화 id 로 옮긴다
    historyConv:
      ((endedNow || (forkPromoted && snap.status !== "running")) && conv ? conv : null) ??
      base.historyConv ??
      snap.forkFrom ??
      (snap.status === "running" ? conv : null),
    mcpServers: snap.mcpServers ?? base.mcpServers,
    permInputs: keepInputs(state, inputs),
    permSessions: keepSessions(state, sessions),
    pick: snap.model,
    cliMode: snap.cliMode ?? null,
    permMode: knowsMode ? (migrated ? modes.permMode : (snap.permMode ?? null)) : base.permMode,
    // 옛 서버(칸 없음)는 협업을 알리지 않는다 — 이 창이 본 값을 둔다
    cliCollab: snap.cli !== "codex" ? null : snap.cliCollab === undefined ? base.cliCollab : collabOf(snap.cliCollab),
    collabMode: snap.cli !== "codex" ? null : modes.collabMode,
    commands: snap.commands ? commandsOf(snap.commands) : cachedCommands(snap.cli, tg.cwd),
    context: snap.context ?? null,
    speed: speedOf(snap.speed),
    lastUsage: turnUsageOf(snap.lastUsage),
    lastCompaction: snap.lastCompaction ?? null,
    compactBusy: base.compactBusy && snap.status !== "running",
    rewindCaps: snap.rewind === undefined ? base.rewindCaps : snap.rewind,
    rewindGen: Math.max(base.rewindGen, snap.rewindGen ?? 0),
    mcpStatus: mcpStatusOf(snap.mcpStatus ?? null),
    goal: goalViewOf(snap.goal ?? null),
    tiers: tiersOf(snap.tiers ?? null),
    // 옛 서버(칸 없음)는 등급을 모른다 — 명세의 값을 둔다
    tier: snap.tier === undefined ? base.tier : tierWordOk(snap.tier) ? snap.tier : null,
    reviewBusy: base.reviewBusy && snap.status !== "running",
    // 옛 서버(칸 없음)는 모른다 — 이 창이 본 값을 둔다
    cliModel: typeof snap.cliModel === "string" && snap.cliModel !== "" ? snap.cliModel : base.cliModel,
    cliDefault: snap.model === "" ? cliDefaultOf(snap.cliDefault ?? null) : null,
    defaultKnown: snap.defaultKnown === true,
    // 옛 서버(칸 없음)는 작업을 모른다 — 비운다(돌던 표시가 남지 않게)
    tasks,
    steps: foldSteps(base.steps, tasks, Date.now()),
    background: bgOf(snap.background),
    stopping: keepStopping(base.stopping, bgOf(snap.background), Date.now()),
    steer,
    // 옛 서버에는 대기 글이 없다
    queued: steer ? adoptQueued(base.queued, queuedOf(snap.queued), state) : [],
    remoteDown: snap.remote?.detached === true,
  };
  // 꼬리 사건(`buf`)보다 먼저 — 그 뒤의 turnStarted · turnEnded 가 덮는다
  const paneId = targets.get(chat)?.paneId;
  const end = adoptedTurnEnd(turnEnds[chat] ?? null, snap, paneId ? { paneId } : null, !same || state.ended > prev.state.ended);
  if (!end) delete turnEnds[chat];
  else if (end !== turnEnds[chat]) turnEnds[chat] = end;
  checkPreviewEpoch(chat);
  if (snap.status === "running") holdRewind(chat, "[turn-running]");
  if (snap.commands) cacheCommands(snap.cli, tg.cwd, commandsOf(snap.commands));
  if (knowsMode || knowsCollab) writeModes(chat, knowsMode ? modes.permMode : undefined, knowsCollab || migrated ? modes.collabMode : undefined);
  const seen = lives[chat].cliDefault;
  if (seen) noteSeen(chat, seen, snap.defaultKnown === true);
  if ((snap.status === "running" || forkPromoted) && conv) noteConversation(chat, conv);
  const buf = buffers.get(chat) ?? [];
  buffers.delete(chat);
  for (const e of buf) apply(chat, e);
  markBusy(chat);
}

/**
 * 지난 사본에서 이 턴에 읽힌 사람 말 가운데 스냅숏 꼬리(`liveTurn`)가 글과 함께 다시 알릴 것을 뺀다 — 꼬리가 읽힌 자리에 다시 세운다
 * (끼워 넣은 글이 턴 머리에 남아 순서가 뒤집히지 않게).
 */
function withoutRead(s: LiveState, liveTurn: readonly SideChatEv[]): LiveState {
  const again = new Set(liveTurn.flatMap((e) => (e.t === "userAccepted" && e.clientId !== null && typeof e.text === "string" ? [e.clientId] : [])));
  if (again.size === 0) return s;
  const entries = s.entries.filter((e) => !(e.kind === "user" && e.accepted && e.n >= s.endedAt && e.clientId !== null && again.has(e.clientId)));
  return entries.length === s.entries.length ? s : { ...s, entries };
}

async function subscribe(chat: string): Promise<void> {
  const owner = Symbol();
  seats.set(chat, owner);
  buffers.set(chat, buffers.get(chat) ?? []);
  const r = await chatTileSubscribe(
    chat,
    chatTileChannel(chat, (e) => {
      if (seats.get(chat) === owner) onEvent(chat, e);
    }),
  );
  if (seats.get(chat) !== owner) {
    void chatTileUnsubscribe(chat, r.subGen).catch(() => false);
    return;
  }
  const old = lives[chat]?.subGen ?? null;
  adopt(chat, r.snapshot, r.subGen);
  if (old !== null && old !== r.subGen) void chatTileUnsubscribe(chat, old).catch(() => false);
}

/** 서버 표에 세우고 구독한다 — CLI 는 띄우지 않는다 */
async function openAndSubscribe(chat: string, token: symbol | undefined): Promise<void> {
  const tg = targets.get(chat);
  if (!tg) return;
  const snap = await openChatTileEntry({
    chat,
    cli: tg.cli,
    model: tg.model,
    effort: tg.effort || null,
    mode: openMode(tg),
    permMode: tg.permMode,
    collabMode: tg.cli === "codex" ? (tg.collabMode ?? null) : null,
    tier: tg.cli === "codex" && tierWordOk(tg.tier) ? tg.tier : null,
    host: tg.host ?? null,
  });
  if (alive.get(chat) !== token) {
    if (closed.has(chat)) void chatTileClose(chat).catch(() => false);
    return;
  }
  adopt(chat, snap, null);
  await subscribe(chat);
}

function markGone(chat: string, e: unknown): void {
  const tg = targets.get(chat);
  if (!tg) return;
  const prev = lives[chat] ?? null;
  const base = blank(tg, prev);
  lives[chat] = { ...base, attached: true, gone: true, error: errText(e), state: { ...base.state, status: "stopped" } };
  markBusy(chat);
}

async function attach(chat: string): Promise<void> {
  const token = alive.get(chat);
  try {
    await subscribe(chat);
    return;
  } catch (e) {
    if (!reasonIs(e, "session-gone")) throw e;
  }
  if (alive.get(chat) !== token) return;
  try {
    await openAndSubscribe(chat, token);
  } catch (e) {
    if (alive.get(chat) === token) markGone(chat, e);
  }
}

function runJoin(chat: string): Promise<void> {
  const running = joining.get(chat);
  if (running) return running;
  let p!: Promise<void>;
  p = (async () => {
    try {
      await attach(chat);
    } catch (e) {
      const tg = targets.get(chat);
      const l = lives[chat];
      if (l) {
        // 사건은 다시 받는다 — 다음 빈틈 · 보내기가 또 맞춘다
        l.attached = true;
        l.error = errText(e);
      } else if (tg) lives[chat] = { ...blank(tg, null), attached: true, error: errText(e) };
    } finally {
      if (joining.get(chat) === p) {
        joining.delete(chat);
        if (again.delete(chat)) void resync(chat);
      }
    }
  })();
  joining.set(chat, p);
  return p;
}

function join(tg: ChatTileTarget): Promise<void> {
  remember(tg);
  closed.delete(tg.chat);
  if (!alive.has(tg.chat)) alive.set(tg.chat, Symbol());
  watchReconnect();
  const l = lives[tg.chat];
  if (l?.attached && !l.gone && l.subGen !== null) return Promise.resolve();
  return runJoin(tg.chat);
}

/** `after` = 지금 붙는 중이면 그것이 끝난 뒤 한 번 더(빈틈 · 재연결 — 그 사이 놓친 사건이 있다) */
function resync(chat: string, after = false): Promise<void> {
  if (!targets.has(chat)) return Promise.resolve();
  const running = joining.get(chat);
  if (running) {
    if (after) again.add(chat);
    return running;
  }
  const l = lives[chat];
  if (l) l.attached = false;
  return runJoin(chat);
}

function noteConversation(chat: string, conv: string): void {
  const tg = targets.get(chat);
  if (!tg) return;
  if (tg.conv !== conv || tg.forkFrom) targets.set(chat, { ...tg, conv, forkFrom: null, forkAt: null });
  if (!isRemote) noteChatTileConversation(tg.paneId, tg.cli, conv);
  if (tg.forkFrom) noteAfterAlbumConv(tg.paneId, conv);
}

/** 앨범 뒤 채팅이 갈라 와 새 대화 id 가 섰다(agy) — Run 장부에 적어 지난 대화 목록이 한 줄로 묶게(사람 명령 · 같은 id 는 서버가 거른다) */
function noteAfterAlbumConv(paneId: string, conv: string): void {
  const seg = findPaneAnywhere(paneId)?.chat?.albums?.at(-1);
  if (!seg || seg.conv.toLowerCase() === conv.toLowerCase()) return;
  noteChatConv(seg.runId, conv).catch(() => {});
}

function onEvent(chat: string, e: ChatTileEvent): void {
  const l = lives[chat];
  if (!l || !l.attached) {
    buffers.get(chat)?.push(e);
    return;
  }
  apply(chat, e);
}

function apply(chat: string, e: ChatTileEvent): void {
  const l = lives[chat];
  if (!l) return;
  const step = seqStep(l.seq, e.seq);
  if (step === "drop") return;
  if (step === "gap") {
    void resync(chat, true);
    return;
  }
  l.seq = e.seq;
  l.epoch = e.epoch;
  checkPreviewEpoch(chat);
  const ev: SideChatEv = e.ev;
  // 길의 생사는 띠만 바꾼다 — 대화에 줄을 남기지 않는다(서버도 꼬리에 넣지 않는다)
  if (ev.t === "notice" && (ev.code === REMOTE_DETACHED || ev.code === REMOTE_ATTACHED)) {
    l.remoteDown = ev.code === REMOTE_DETACHED;
    markBusy(chat);
    return;
  }
  const ended = l.state.ended;
  const pendingBefore = pendingPermissions(l.state).length;
  const wasRunning = l.state.status === "running";
  if (ev.t === "turnEnded") {
    const now = Date.now();
    const start = turnStarts.get(chat) ?? null;
    turnStarts.delete(chat);
    const cid = turnClientId(l.state);
    const sent = cid !== null ? (sentTimes.get(cid) ?? null) : null;
    if (cid !== null) sentTimes.delete(cid);
    if (ev.outcome === "interrupted") {
      const p = partialOf(l.state, now, sent ?? start);
      if (p) l.partials = [...l.partials, p].slice(-PARTIALS_MAX);
    }
    const c = localCommandOf(l.state, sent ?? start ?? now);
    if (c) l.locals = [...l.locals, c].slice(-PARTIALS_MAX);
    const tools = l.cli === "agy" ? turnToolsOf(l.state) : null;
    if (tools) l.toolIds = [...l.toolIds, tools].slice(-PARTIALS_MAX);
  }
  if (ev.t === "userQueued") {
    const r = enqueue(l.state, l.queued, { clientId: ev.clientId, text: ev.text, files: Array.isArray(ev.files) ? ev.files : [], state: ev.state });
    l.state = r.state;
    l.queued = r.queued;
  }
  if (ev.t === "userDropped") {
    const { queued, taken } = takeQueued(l.queued, ev.clientId);
    l.queued = queued;
    // 사람이 취소한 글은 되돌리지 않는다 — 그 밖은 잃지 않게 입력 칸으로(모든 창 — 보낸 창을 리로드 뒤에는 모른다)
    const text = taken?.text ?? ev.text;
    if (ev.reason !== "canceled" && typeof text === "string" && text.trim() !== "") l.returns = [...l.returns, text];
  }
  let accepted: SideChatEv = ev;
  if (ev.t === "userAccepted") {
    // 대기 글이 읽혔다 — 꼬리 끝(읽힌 자리)에 사람 말로 굳힌다
    const { queued, taken } = takeQueued(l.queued, ev.clientId);
    l.queued = queued;
    if (taken && typeof ev.text !== "string") accepted = { ...ev, text: taken.text, files: [...taken.files] };
  }
  l.state = foldLive(l.state, accepted);
  if (ev.t === "task") {
    const task = taskOf(ev.task);
    if (task) {
      l.tasks = upsertTask(l.tasks, task);
      l.steps = foldSteps(l.steps, l.tasks, Date.now());
    }
  }
  const tg = targets.get(chat);
  let bgDone: "stop" | "failed" | null = null;
  if (ev.t === "backgroundTasks") {
    const before = l.background;
    l.background = bgOf(ev.tasks);
    l.stopping = keepStopping(l.stopping, l.background, Date.now());
    if (tg) bgDone = chatTileBgDoneNotifyKind({ cli: tg.cli, status: l.state.status, before, after: l.background, tasks: l.tasks, works: (b) => bgWorks(b, cliAgentCall) });
  }
  if (ev.t === "taskTurn") {
    const first = Array.isArray(ev.tasks) ? (ev.tasks[0] ?? null) : null;
    l.taskTurns = [...l.taskTurns, { key: `tt${++rewindSeq}`, at: Date.now(), task: first }].slice(-PARTIALS_MAX);
  }
  if (ev.t === "exited") {
    l.remoteDown = false;
    l.background = [];
    l.stopping = {};
    l.tasks = endedTasks(l.tasks);
    l.steps = foldSteps(l.steps, l.tasks, Date.now());
  }
  if (ev.t === "turnStarted") delete turnEnds[chat];
  // 알림보다 먼저 — 알림과 같은 순간에 완료 확인의 재료가 선다
  if (tg && (ev.t === "turnEnded" || bgDone)) turnEnds[chat] = { paneId: tg.paneId, epoch: e.epoch, seq: e.seq };
  if (tg) noteChatTileEvent(tg.paneId, tg.cli, ev, { pendingBefore, pendingAfter: pendingPermissions(l.state).length, bgAgents: chatTileBgAgents(l), bgDone });
  // 턴이 파일을 바꿨을 수 있다 — 터미널 AI 타일의 턴 끝(`app/agent-status`)과 같은 것들을 다시 읽는다
  if (tg && wasRunning && l.state.status !== "running") {
    scheduleConversationRefresh();
    const pane = findPaneAnywhere(tg.paneId);
    if (pane) refreshWorktreeChangesAfterTurn(pane);
    refreshPaneGitAfterTurn(tg.paneId);
  }
  if (ev.t === "permission" && ev.input !== undefined) l.permInputs = { ...l.permInputs, [ev.requestId]: ev.input };
  if (ev.t === "permission" && ev.sessionAllow) l.permSessions = { ...l.permSessions, [ev.requestId]: ev.sessionAllow };
  if (ev.t === "permissionResolved") noteDecision(l, ev);
  if (ev.t === "permissionResolved" && ev.requestId in l.permSessions) {
    const rest = { ...l.permSessions };
    delete rest[ev.requestId];
    l.permSessions = rest;
  }
  if (ev.t === "turnStarted") {
    turnStarts.set(chat, Date.now());
    l.permInputs = keepInputs(l.state, l.permInputs);
    l.permSessions = keepSessions(l.state, l.permSessions);
    l.compactBusy = false;
    l.reviewBusy = false;
    reviewMarks.delete(chat);
  }
  if (ev.t === "mcpStatus") {
    // 사건에는 허용 칸 밖이 없어야 한다 — 와도 여기서 버린다
    const source = ev.source === "init" || ev.source === "startup" ? ev.source : "list";
    l.mcpStatus = { servers: mcpRowsInherit(mcpRowsOf(ev.servers), l.mcpStatus?.servers ?? null), source, stale: false };
    if (ev.source === "list") {
      endMcpWait(chat);
      l.mcpAsk = null;
      l.mcpError = null;
    }
  }
  if (ev.t === "notice" && ev.code === "mcp-status-failed" && (l.mcpAsk === "asking" || l.mcpAsk === "slow")) {
    endMcpWait(chat);
    l.mcpAsk = "failed";
  }
  // 검토 턴이 서지 않았다 — 기다림을 곧바로 푼다
  if (ev.t === "notice" && ev.code === "review-failed" && l.reviewBusy) {
    reviewMarks.delete(chat);
    l.reviewBusy = false;
  }
  if (ev.t === "review" && ev.phase !== "started") {
    const code: ChatTileReviewTrace["code"] = ev.phase === "stopped" ? "review-stopped" : "reviewed";
    l.reviews = [...l.reviews, { key: `rv${++rewindSeq}`, at: Date.now(), code, label: ev.label }].slice(-PARTIALS_MAX);
  }
  if (ev.t === "ready" && typeof ev.model === "string" && ev.model !== "") l.cliModel = ev.model;
  // 띄우기 전 메뉴의 CLI 별 기억 — Default 강도(`""`)는 고르지 않은 새 대화의 것만
  if (ev.t === "ready" && tg && l.state.ready) rememberCliLists(tg.cli, l.state.ready, l.pick === "" && tg.conv === null);
  if (ev.t === "cliDefault") {
    l.cliDefault = l.pick === "" ? cliDefaultOf(ev) : null;
    if (typeof ev.defaultKnown === "boolean") l.defaultKnown = ev.defaultKnown;
    if (l.cliDefault) noteSeen(chat, l.cliDefault, ev.defaultKnown === true);
  }
  if (ev.t === "exited") l.cliDefault = null;
  if (ev.t === "cliDefault" || ev.t === "exited") settingsAsks.done(chat);
  if (ev.t === "goal") l.goal = goalViewOf(ev.goal);
  if (ev.t === "serviceTiers") l.tiers = tiersOf({ byModel: ev.byModel, thread: ev.thread });
  if (ev.t === "commands") {
    l.commands = commandsOf(ev);
    if (tg) cacheCommands(tg.cli, tg.cwd, l.commands);
  }
  if (ev.t === "contextUsage") {
    l.context = { used: ev.used, window: ev.window ?? null, source: ev.source };
    l.compactions = measureCompactTrace(l.compactions, ev.used, ev.source);
  }
  if (ev.t === "turnSpeed") l.speed = speedOf(ev);
  if (ev.t === "turnEnded") l.lastUsage = turnUsageOf(ev.usage);
  // 새 턴에도 지우지 않는다 — 새 턴의 첫 속도 사건까지 지난 값을 둬 계기의 속도 칸이 빠졌다 붙지 않게 한다(턴 끝 없이 끝난 값은 끝난 값으로)
  if ((ev.t === "exited" || ev.t === "turnEnded" || ev.t === "turnStarted") && l.speed?.live) l.speed = { ...l.speed, live: false, paused: false };
  if (ev.t === "compaction" && ev.phase === "done") {
    l.lastCompaction = { trigger: ev.trigger ?? null, preTokens: ev.preTokens ?? null, postTokens: ev.postTokens ?? null };
    l.compactions = addCompactTrace(l.compactions, ev.preTokens ?? null, ev.postTokens ?? null);
  }
  if (ev.t === "rewindCaps") l.rewindCaps = { files: ev.files, conversation: ev.conversation };
  if (ev.t === "rewind") noteRewind(chat, ev);
  if (ev.t === "turnStarted") holdRewind(chat, "[turn-running]");
  if (ev.t === "exited") holdRewind(chat, "[exited]");
  if (ev.t === "mcpServers") l.mcpServers = ev.names;
  if (ev.t === "cliMode") {
    const seen = { mode: ev.mode, choices: Array.isArray(ev.choices) ? ev.choices.filter((c) => typeof c === "string") : [] };
    // 칸이 없으면 서버가 쥔 값이 바뀌지 않았다(사람이 고른 적 없음)
    const has = "chosen" in ev;
    const chosen = has ? (ev.chosen ?? null) : null;
    if (l.cli === "codex" && legacyCodexMode(seen.choices, chosen, l.cliCollab)) {
      // 옛 서버 — 스냅숏(`legacy_codex_snapshot`)과 같은 두 축으로. 고른 값이 없으면 앞서 옮긴 읽기 전용 + 계획이 그 서버의 `plan` 이다
      const v = legacyCodexView(seen, has ? chosen === "plan" : l.permMode === "readOnly" && l.collabMode === "plan");
      l.cliMode = v.cliMode;
      l.cliCollab = v.cliCollab;
      if (has) {
        // 옛 `plan` = 읽기 전용 + 계획 · 그 밖은 계획이 아니다(그 서버에 협업 칸이 없다) — 알린 값은 명세에 쓰지 않는다
        const modes = chatTileModesOf("codex", chosen, null);
        bumpMode("perm", chat);
        bumpMode("collab", chat);
        l.permMode = modes.permMode;
        l.collabMode = modes.collabMode;
        writeModes(chat, l.permMode, l.collabMode);
      }
    } else {
      l.cliMode = seen;
      if (has) {
        bumpMode("perm", chat);
        l.permMode = chosen;
        writeModes(chat, chosen, undefined);
      }
    }
  }
  // 협업 모드는 Codex 만 — Claude 사본에는 받지 않는다(계획은 권한 모드 안에 있다)
  if (ev.t === "cliCollab" && l.cli === "codex") {
    l.cliCollab = collabOf(ev);
    if ("chosen" in ev) {
      bumpMode("collab", chat);
      const chosen = ev.chosen ?? null;
      l.collabMode = collabModeOk(chosen) ? chosen : null;
      writeModes(chat, undefined, l.collabMode);
    }
  }
  const conv = l.state.conversationId;
  const changed = ev.t === "notice" && ev.code === "conversation-changed" && l.state.status === "running";
  // 턴이 선 대화만 — 그 전의 id(Claude fresh 의 `ready`)는 CLI 기록에 아직 없다
  if ((ev.t === "turnStarted" || changed) && conv) noteConversation(chat, conv);
  if (l.state.ended !== ended && conv) l.historyConv = conv;
  markBusy(chat);
}

/** 답이 닿은 결정의 흔적 — 계획은 누가 답했든(본 글 · 결과), 늘 허용은 이 창에서 누른 것만(무엇을 허용했는지 안다) */
function noteDecision(l: ChatTileLive, ev: Extract<SideChatEv, { t: "permissionResolved" }>): void {
  const id = ev.requestId;
  const mine = l.decided[id] ?? null;
  if (mine) {
    const rest = { ...l.decided };
    delete rest[id];
    l.decided = rest;
  }
  const e = l.state.entries.find((x) => x.kind === "permission" && x.requestId === id);
  if (!e || e.kind !== "permission") return;
  const at = Date.now();
  const human = ev.by === "human";
  if (e.toolName === "ExitPlanMode") {
    const p = planOf(l.permInputs[id], e.detail);
    const outcome: ChatTilePlanDone["outcome"] = !human ? "cancelled" : ev.decision === "allow" ? "approved" : "kept";
    const feedback = outcome === "kept" && mine?.decision === "deny" ? mine.message : null;
    l.plans = [...l.plans, { at, plan: p.plan, file: p.path, outcome, feedback }].slice(-PARTIALS_MAX);
    return;
  }
  const allow = l.permSessions[id];
  if (human && ev.decision === "allow" && mine?.decision === "allowSession" && allow) {
    l.traces = [...l.traces, { requestId: id, at, allow: { kind: allow.kind, detail: allow.detail } }].slice(-PARTIALS_MAX);
  }
}

function watchReconnect(): void {
  if (reconnectWatch || typeof window === "undefined") return;
  reconnectWatch = true;
  void listen("session-server-connected", () => {
    for (const chat of Object.keys(lives)) void resync(chat, true);
  }).catch(() => {});
}

/** 마운트된 동안 건다(숨은 탭도 구독을 쥐어 TTL 이 돌지 않게). 같은 chat 의 마지막 관찰자만 떠난다 */
export function observeChatTile(tg: ChatTileTarget): () => void {
  observers.set(tg.chat, (observers.get(tg.chat) ?? 0) + 1);
  void join(tg);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (observers.get(tg.chat) ?? 1) - 1;
    if (n > 0) observers.set(tg.chat, n);
    else {
      observers.delete(tg.chat);
      leave(tg.chat);
    }
  };
}

/** 이 창의 사본만 걷는다 — 서버 항목은 산다(옮겨 간 창 · 리로드가 다시 구독한다) */
function leave(chat: string, unsubscribe = true): void {
  const l = lives[chat];
  const tg = targets.get(chat);
  seats.delete(chat);
  alive.delete(chat);
  targets.delete(chat);
  buffers.delete(chat);
  joining.delete(chat);
  again.delete(chat);
  endRewindWait(chat);
  previewEpochs.delete(chat);
  filesParts.delete(chat);
  reviewMarks.delete(chat);
  turnStarts.delete(chat);
  lastSent.delete(chat);
  endMcpWait(chat);
  settingsAsks.done(chat);
  for (const kind of ["perm", "collab"] as const) {
    modeMarks.delete(modeKey(kind, chat));
    modeGens.delete(modeKey(kind, chat));
  }
  delete lives[chat];
  delete turnEnds[chat];
  if (tg) {
    setChatTileBusy(tg.paneId, false);
    // 이관으로 떠나는 잎도 이 길 — 이 창의 표시만 지운다
    dropChatTileStatus(tg.paneId);
    clearAgentUnseen([tg.paneId]);
    dropAgentBanner(tg.paneId);
  }
  if (unsubscribe && l?.subGen != null) void chatTileUnsubscribe(chat, l.subGen).catch(() => false);
}

// ── 조작 ──

/** `stale-chat` · `session-gone` 이면 다시 붙은 뒤 한 번 더 — 서버는 그 둘을 글을 쓰기 전에 거절한다 */
async function withEpoch<T>(chat: string, run: (epoch: number) => Promise<T>): Promise<T> {
  try {
    return await run(lives[chat]?.epoch ?? 0);
  } catch (e) {
    if (!reasonIs(e, "stale-chat") && !reasonIs(e, "session-gone")) throw e;
    await resync(chat);
    const l = lives[chat];
    if (!l || l.gone) throw e;
    return await run(l.epoch);
  }
}

async function ready(chat: string): Promise<boolean> {
  const l = lives[chat];
  if (l?.attached && !l.gone && l.subGen !== null) return true;
  await runJoin(chat);
  const after = lives[chat];
  return !!after && !after.gone && after.subGen !== null;
}

/**
 * 사람 글 · 사람이 붙인 첨부(앱 첨부 자리의 사본 경로)만 · 낙관 표시 후 서버 — 실패면 말풍선에 실패 표시 · `error`. 참이면 입력 칸을 비운다.
 * 일하는 중이면 끼워 넣기(`steerSend`)로 — 보낼 수 있는지는 `chatTileSendable`. 그림 / 파일 판정(`isImageName`)은 서버와 같은 표다.
 */
export function sendChatTile(
  tg: ChatTileTarget,
  text: string,
  attachments: readonly { path: string; name: string }[] = [],
  skills: readonly string[] = [],
): boolean {
  const chat = tg.chat;
  // Claude 스킬은 슬래시 글이다 — 실으면 서버가 `[unsupported]` 로 거절한다
  const picked = tg.cli === "codex" ? [...skills] : [];
  const cur = lives[chat] ?? null;
  if ((text.trim() === "" && attachments.length === 0) || !chatTileSendable(cur, text)) return false;
  const images = attachments.filter((a) => isImageName(a.path)).map((a) => a.path);
  const files = attachments.filter((a) => !isImageName(a.path)).map((a) => a.path);
  const target = remember(tg);
  const clientId = `c${Date.now().toString(36)}${(++clientSeq).toString(36)}`;
  lastSent.set(chat, clientId);
  sentTimes.set(clientId, Date.now());
  while (sentTimes.size > SENT_TIMES_MAX) sentTimes.delete(sentTimes.keys().next().value as string);
  const names = attachments.map((a) => a.name);
  if (cur && chatTileWorking(cur)) {
    steerSend(chat, { text, clientId, images, files, skills: picked, names });
    return true;
  }
  if (!lives[chat]) lives[chat] = { ...blank(target, null), attached: true };
  const now = lives[chat];
  now.state = addSent(now.state, text, clientId, names);
  now.sending = true;
  now.error = null;
  markBusy(chat);
  void (async () => {
    try {
      if (!(await ready(chat))) throw new Error(lives[chat]?.error ?? "[session-gone] chat tile is not attached");
      const r = await withEpoch(chat, (epoch) => chatTileSend(chat, epoch, text, clientId, images, files, picked));
      const after = lives[chat];
      if (after && r.epoch > after.epoch) after.epoch = r.epoch;
      // 쥔 글이 있던 서버는 쉬는 중의 글도 쥔다 — 꼬리의 보낸 말을 대기로 옮긴다(사건이 먼저 닿았으면 이미 옮겼다)
      if (after && (r.delivery === "passed" || r.delivery === "held")) {
        const q = enqueue(after.state, after.queued, { clientId, text, files: names, state: r.delivery });
        after.state = q.state;
        after.queued = q.queued;
      }
      if (after && target.cli === "claude" && claudeGoalSet(text)) {
        after.goalNotes = [...after.goalNotes, { key: `gn${++rewindSeq}`, at: Date.now() }].slice(-PARTIALS_MAX);
      }
    } catch (e) {
      const after = lives[chat];
      if (after) {
        after.state = markSendFailed(after.state, clientId);
        after.error = errText(e);
      }
    } finally {
      const after = lives[chat];
      if (after) after.sending = false;
      markBusy(chat);
    }
  })();
  return true;
}

/**
 * 턴 중 보내기 — 꼬리에 넣지 않고 대기 글(`sending`)로 낙관 표시 · 바쁨 표(`sending`)를 세우지 않는다(이어서 또 보낼 수 있다).
 * 답의 길이 `turn`(그 사이 턴이 끝났다)이면 보통의 보낸 말로 꼬리에. 거절이면 말풍선을 걷고 글을 입력 칸에 되돌린다
 * (`[not-sent]` 는 사건 `userDropped{failed}` 가 이미 되돌렸다).
 */
function steerSend(
  chat: string,
  m: { text: string; clientId: string; images: string[]; files: string[]; skills: string[]; names: string[] },
): void {
  const l = lives[chat];
  if (!l) return;
  l.queued = [...l.queued, { clientId: m.clientId, text: m.text, files: m.names, state: "sending" }];
  l.error = null;
  void (async () => {
    try {
      const r = await withEpoch(chat, (epoch) => chatTileSend(chat, epoch, m.text, m.clientId, m.images, m.files, m.skills));
      const after = lives[chat];
      if (!after) return;
      if (r.epoch > after.epoch) after.epoch = r.epoch;
      const d = delivered(after.state, after.queued, m.clientId, r.delivery);
      after.state = d.toEntry ? addSent(d.state, d.toEntry.text, d.toEntry.clientId, d.toEntry.files) : d.state;
      after.queued = d.queued;
    } catch (e) {
      const after = lives[chat];
      if (!after) return;
      const { queued, taken } = takeQueued(after.queued, m.clientId);
      after.queued = queued;
      if (taken && taken.text.trim() !== "") after.returns = [...after.returns, taken.text];
      after.error = errText(e);
    } finally {
      markBusy(chat);
    }
  })();
}

/** 이 창에서 마지막으로 보낸 글의 `clientId` — 화면이 막 보낸 그림의 미리 보기를 그 글에 단다 */
const lastSent = new Map<string, string>();
export function lastSentClientId(chat: string): string | null {
  return lastSent.get(chat) ?? null;
}

/** 입력 칸이 되돌릴 글을 한 번 받아 간다(받은 순서 — 먼저 보낸 글이 위) */
export function takeChatTileReturns(chat: string): string[] {
  const l = lives[chat];
  if (!l || l.returns.length === 0) return [];
  const out = l.returns;
  l.returns = [];
  return out;
}

/**
 * 사람이 누른 대기 글 [취소] — 서버가 쥔 글만 · 누른 그 한 번. 말풍선은 사건 `userDropped{canceled}` 로 걷힌다.
 * `[already-passed]`(그 사이 넘어감)는 조용히 단추만 걷는다 — 상태는 곧 `userQueued{passed}` 로 맞는다. 모르는 글이면 다시 맞춘다.
 */
export async function cancelChatTileHeld(chat: string, clientId: string): Promise<boolean> {
  const l = lives[chat];
  const q = l?.queued.find((x) => x.clientId === clientId);
  if (!l || !q || q.state !== "held" || q.canceling || q.noCancel) return false;
  const patch = (p: Partial<ChatTileQueued>) => {
    const after = lives[chat];
    if (after) after.queued = after.queued.map((x) => (x.clientId === clientId ? { ...x, ...p } : x));
  };
  patch({ canceling: true });
  try {
    await withEpoch(chat, (epoch) => chatTileCancelHeld(chat, epoch, clientId));
    return true;
  } catch (e) {
    patch({ canceling: false, ...(reasonIs(e, "already-passed") ? { noCancel: true } : {}) });
    if (reasonIs(e, "unknown-message")) void resync(chat);
    else if (!reasonIs(e, "already-passed")) {
      const after = lives[chat];
      if (after) after.error = errText(e);
    }
    return false;
  }
}

/**
 * 사람이 부른 맥락 압축 — 띄우지 않는다. 바쁨은 턴이 서면(`turnStarted`) 풀고, 오지 않으면 잠시 뒤 푼다. 일하는 중이면 보내지 않고 거짓.
 * 빈 지침은 없음으로 보낸다.
 */
export async function compactChatTile(tg: ChatTileTarget, instructions?: string | null): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  const l = lives[chat];
  if (!l || chatTileWorking(l)) return false;
  const instr = instructions && instructions.trim() !== "" ? instructions : null;
  const mark = Symbol();
  compactMarks.set(chat, mark);
  l.compactBusy = true;
  l.error = null;
  markBusy(chat);
  const release = () => {
    if (compactMarks.get(chat) !== mark) return;
    compactMarks.delete(chat);
    const after = lives[chat];
    if (after?.compactBusy) {
      after.compactBusy = false;
      markBusy(chat);
    }
  };
  const timer = setTimeout(release, COMPACT_WAIT_MS);
  try {
    await withEpoch(chat, (epoch) => chatTileCompact(chat, epoch, instr));
    return true;
  } catch (e) {
    clearTimeout(timer);
    const after = lives[chat];
    if (after) after.error = errText(e);
    release();
    return false;
  }
}

// ── 되감기 ──

function endRewindWait(chat: string): void {
  const timer = rewindTimers.get(chat);
  if (timer !== undefined) clearTimeout(timer);
  rewindTimers.delete(chat);
  rewindMarks.delete(chat);
}

function setAsk(chat: string, patch: Partial<ChatTileRewindAsk> | null): void {
  const l = lives[chat];
  if (!l) return;
  if (patch === null) {
    endRewindWait(chat);
    filesParts.delete(chat);
    l.rewindAsk = null;
  } else if (l.rewindAsk) l.rewindAsk = { ...l.rewindAsk, ...patch };
  markBusy(chat);
}

function pushRewindTrace(l: ChatTileLive, t: Omit<ChatTileRewindTrace, "key" | "at">): void {
  l.rewinds = [...l.rewinds, { ...t, key: `rw${++rewindSeq}`, at: Date.now() }].slice(-PARTIALS_MAX);
}

/** 미리 보기가 실은 파일 수 — 모르면 null */
function previewFiles(ask: ChatTileRewindAsk | null): number | null {
  const p = ask?.preview;
  return p ? p.files.length + p.moreFiles : null;
}

/** 카드를 열어 둔 채 실행을 막는다 — 미리 보기는 버린다(사람이 다시 확인한다) */
function holdRewind(chat: string, reason: string): void {
  const ask = lives[chat]?.rewindAsk;
  if (!ask) return;
  endRewindWait(chat);
  setAsk(chat, { phase: "ready", preview: null, error: reason });
}

/** 다른 세대의 미리 보기로는 실행하지 않는다 — 서버도 그것을 버린다 */
function checkPreviewEpoch(chat: string): void {
  const l = lives[chat];
  const at = previewEpochs.get(chat);
  if (!l || at === undefined || l.epoch === at) return;
  previewEpochs.delete(chat);
  const ask = l.rewindAsk;
  if (ask?.phase === "ready" && ask.preview) setAsk(chat, { preview: null, error: "[preview-first]" });
}

function armRewindWait(chat: string, mark: symbol, phase: "loading" | "applying"): void {
  const prev = rewindTimers.get(chat);
  if (prev !== undefined) clearTimeout(prev);
  rewindTimers.set(
    chat,
    setTimeout(() => {
      const l = lives[chat];
      const ask = l?.rewindAsk;
      if (!l || !ask || rewindMarks.get(chat) !== mark || ask.phase !== phase) return;
      rewindTimers.delete(chat);
      rewindMarks.delete(chat);
      if (ask.filesDone) pushRewindTrace(l, { scope: "files", quote: ask.quote, files: previewFiles(ask), turns: null, skippedLinks: filesParts.get(chat)?.skippedLinks ?? null });
      filesParts.delete(chat);
      // 실행이 어디까지 됐는지 모른다 — 같은 미리 보기로 다시 보내지 않게 버린다
      setAsk(chat, { phase: "ready", error: "[rewind-timeout]", ...(phase === "applying" ? { preview: null } : {}) });
    }, REWIND_WAIT_MS),
  );
}

/** 사건 `rewind` — 미리 보기는 물은 창의 카드만 · 끝은 모든 창에 흔적 · 대화가 바뀌었으면 기록을 다시 읽게 */
function noteRewind(chat: string, ev: ChatTileRewindEv): void {
  const l = lives[chat];
  if (!l) return;
  const ask = l.rewindAsk;
  const mine = ask !== null && ask.anchor === ev.anchor && (ask.scope === ev.scope || ask.scope === "both");
  if (ev.phase === "preview") {
    if (!ask || ask.phase !== "loading" || ask.anchor !== ev.anchor || ask.scope !== ev.scope) return;
    endRewindWait(chat);
    previewEpochs.set(chat, l.epoch);
    // `can:false` 의 CLI 글은 카드 본문(`rewindCardLines`)이 말한다
    setAsk(chat, { phase: "ready", preview: ev, error: null });
    return;
  }
  if (ev.phase === "failed") {
    if (!mine || !ask) return;
    if (ask.filesDone) {
      pushRewindTrace(l, { scope: "files", quote: ask.quote, files: previewFiles(ask), turns: null, skippedLinks: filesParts.get(chat)?.skippedLinks ?? null });
    }
    endRewindWait(chat);
    filesParts.delete(chat);
    setAsk(chat, { phase: "ready", preview: null, error: ev.error ?? "[rewind-failed]" });
    return;
  }
  // `both` 는 파일이 먼저 — 대화 쪽 답을 더 기다린다
  if (mine && ask && ask.scope === "both" && ev.scope === "files" && !ask.filesDone) {
    filesParts.set(chat, ev);
    setAsk(chat, { filesDone: true });
    const mark = rewindMarks.get(chat);
    if (mark) armRewindWait(chat, mark, "applying");
    return;
  }
  const scope: RewindScope = mine && ask?.scope === "both" && ev.scope === "conversation" && ask.filesDone ? "both" : ev.scope;
  pushRewindTrace(l, {
    scope,
    quote: mine && ask ? ask.quote : "",
    files: mine && scopeHasFiles(scope) ? previewFiles(ask) : null,
    turns: ev.turns ?? (mine ? (ask?.preview?.turns ?? null) : null),
    skippedLinks: ev.skippedLinks ?? (mine ? (filesParts.get(chat)?.skippedLinks ?? null) : null),
  });
  if (scopeHasConversation(ev.scope)) {
    l.rewindGen += 1;
    l.context = null;
    l.lastCompaction = null;
    if (mine && ask && ask.text.trim() !== "") l.composerFill = { text: ask.text, gen: l.rewindGen };
  }
  if (mine) setAsk(chat, null);
}

/** 보낸 op 가 받히면 사건을 기다린다 — 실행은 세대가 바뀌어도 다시 보내지 않는다(서버가 `[preview-first]` 로 막는다) */
function requestRewind(chat: string, dryRun: boolean): void {
  const ask = lives[chat]?.rewindAsk;
  if (!ask) return;
  const { anchor, scope } = ask;
  const phase = dryRun ? "loading" : "applying";
  endRewindWait(chat);
  const mark = Symbol();
  rewindMarks.set(chat, mark);
  if (dryRun) previewEpochs.delete(chat);
  const still = () => rewindMarks.get(chat) === mark && lives[chat]?.rewindAsk?.phase === phase;
  void (async () => {
    try {
      let r: { epoch: number };
      if (dryRun) {
        if (!(await ready(chat))) throw new Error(lives[chat]?.error ?? "[session-gone] chat tile is not attached");
        r = await withEpoch(chat, (epoch) => chatTileRewind(chat, epoch, anchor, scope, true));
      } else {
        r = await chatTileRewind(chat, lives[chat]?.epoch ?? 0, anchor, scope, false);
      }
      const after = lives[chat];
      if (after && typeof r?.epoch === "number" && r.epoch > after.epoch) after.epoch = r.epoch;
      if (still()) armRewindWait(chat, mark, phase);
    } catch (e) {
      if (!still()) return;
      const cur = lives[chat]?.rewindAsk ?? null;
      const stale = reasonIs(e, "stale-chat") || reasonIs(e, "session-gone");
      endRewindWait(chat);
      setAsk(chat, { phase: "ready", error: errText(e), ...(dryRun || stale || reasonIs(e, "preview-first") ? { preview: null } : { preview: cur?.preview ?? null }) });
      if (!dryRun && stale) void resync(chat);
    }
  })();
}

/**
 * 사람이 누른 되감기 — 카드를 열고 미리 보기를 묻는다. 일하는 중 · 카드가 이미 있음 · 범위 없음이면 거짓.
 * `scope` 를 주지 않으면 그 CLI 의 기본(Claude `both` · 파일 캡이 없으면 `conversation` · Codex `conversation`).
 */
export function askRewind(
  tg: ChatTileTarget,
  req: { anchor: string; text: string | null; localTurns: number | null; localFiles: string[] | null; scope?: RewindScope },
): boolean {
  const chat = tg.chat;
  remember(tg);
  const l = lives[chat];
  if (!l || l.rewindAsk || chatTileWorking(l) || req.anchor === "") return false;
  const scopes = rewindScopes(l.cli, l.rewindCaps);
  const scope = req.scope !== undefined && scopes.includes(req.scope) ? req.scope : scopes[0];
  if (scope === undefined) return false;
  l.rewindAsk = {
    anchor: req.anchor,
    scope,
    // 그림만 보낸 메시지 — 빈 인용은 흔적이 "다른 창" 으로 읽는다
    quote: rewindQuote(req.text) || t("pane.chatTile.rewind.imageOnly"),
    text: req.text ?? "",
    localTurns: req.localTurns,
    localFiles: req.localFiles,
    phase: "loading",
    preview: null,
    error: null,
    filesDone: false,
    compacted: l.lastCompaction !== null,
  };
  filesParts.delete(chat);
  requestRewind(chat, true);
  markBusy(chat);
  return true;
}

/** 카드의 범위 고르기 — 미리 보기를 다시 묻는다(실행은 미리 본 범위에만 된다). 같은 범위면 미리 보기가 없을 때만 다시 묻는다 */
export function changeRewindScope(tg: ChatTileTarget, scope: RewindScope): boolean {
  const chat = tg.chat;
  const l = lives[chat];
  const ask = l?.rewindAsk;
  if (!l || !ask || ask.phase !== "ready" || chatTileWorking(l)) return false;
  if (!rewindScopes(l.cli, l.rewindCaps).includes(scope)) return false;
  if (scope === ask.scope && ask.preview) return false;
  filesParts.delete(chat);
  setAsk(chat, { scope, phase: "loading", preview: null, error: null, filesDone: false });
  requestRewind(chat, true);
  return true;
}

/** 카드의 [실행] — 같은 기준점 · 범위 · 세대의 `can:true` 미리 보기가 있을 때만 */
export function confirmRewind(tg: ChatTileTarget): boolean {
  const chat = tg.chat;
  const l = lives[chat];
  const ask = l?.rewindAsk;
  const p = ask?.preview;
  if (!l || !ask || ask.phase !== "ready" || !p || p.phase !== "preview" || !p.can) return false;
  if (p.anchor !== ask.anchor || p.scope !== ask.scope || previewEpochs.get(chat) !== l.epoch || chatTileWorking(l)) return false;
  filesParts.delete(chat);
  setAsk(chat, { phase: "applying", error: null, filesDone: false });
  requestRewind(chat, false);
  return true;
}

/** 서버에 보내지 않는다 — 미리 보기는 아무것도 바꾸지 않았다. 실행 중에는 닫지 않는다(결과를 카드가 받는다) */
export function cancelRewind(chat: string): void {
  const ask = lives[chat]?.rewindAsk;
  if (!ask || ask.phase === "applying") return;
  setAsk(chat, null);
}

/** 이 타일 자신의 권한 · 협업 모드 — 그 자리 새 대화 · 같은 CLI 갈아 끼우기가 잇는다(전체 접근 · 계획도 그 타일의 값이라 잇는다) */
function ownModes(cli: ChatTileSpec["cli"], permMode: unknown, collabMode: unknown): Pick<ChatTileSpec, "permMode" | "collabMode"> {
  const m = chatTileModesOf(cli, permMode, collabMode);
  return { ...(m.permMode !== null ? { permMode: m.permMode } : {}), ...(m.collabMode !== null ? { collabMode: m.collabMode } : {}) };
}

/**
 * 이 자리에 새 채팅 — 같은 cli · model · effort · tier · 권한 · 협업 모드 · cwd 의 새 대화로 바꾼다(대화는 물려주지 않는다).
 * 모드는 이 타일의 것 그대로다(없으면 없음 — 마지막 모드로 채우지 않는다). 일하는 중이면 거짓.
 */
export async function newChatInPlace(tg: ChatTileTarget): Promise<boolean> {
  const cur = targets.get(tg.chat) ?? tg;
  const tier = cur.cli === "codex" && tierWordOk(cur.tier) ? { tier: cur.tier } : {};
  const modes = ownModes(cur.cli, cur.permMode, cur.collabMode ?? null);
  return (await replaceInPlace(tg, newChatTileId(), { cli: cur.cli, model: cur.model, effort: cur.effort, ...tier, ...modes }, "")) === true;
}

/**
 * 다른 CLI 의 새 대화로 바꾼다 — 대화 기록은 CLI 마다 따로라 이어받지 않는다(하던 대화는 지난 대화 목록에 남는다).
 * 폴더만 물려준다 — 모델 · 강도 · 권한 모드 · 속도 등급은 CLI 마다 뜻이 다르다(모델 · 강도 · 권한 모드는 새 CLI 의 마지막 값). `draft` 는 새 몸의 입력 칸이 한 번 받는다(`takeChatTileDraft`).
 */
export async function switchChatTileCli(tg: ChatTileTarget, cli: ChatTileCli, draft = ""): Promise<boolean> {
  const cur = targets.get(tg.chat) ?? tg;
  if (cli === cur.cli) return false;
  // 원격 채팅 타일은 같은 호스트에 서야 한다 — agy 는 원격에 서지 않는다
  if (cur.host && !chatTileRemoteCli(cli)) return false;
  return (await replaceInPlace(tg, newChatTileId(), { cli, ...lastPickFor(cli), ...lastPermModeSeed(cli) }, draft)) === true;
}

/** 바꾼 뒤 새 몸이 마운트하며 한 번 받는다 — null 이면 바꾼 자리가 아니다(포커스를 가져가지 않는다) */
export function takeChatTileDraft(chat: string): string | null {
  const d = drafts.get(chat);
  if (d === undefined) return null;
  drafts.delete(chat);
  return d;
}

const drafts = new Map<string, string>();
/** 몸(채팅 id →)이 내놓는 입력 칸의 지금 글 — 몸 밖에서 연 갈아 끼우기(지난 대화 목록)가 쓰던 글을 옮긴다 */
const draftSources = new Map<string, () => string>();

/** 몸이 마운트된 동안 건다 — 돌려준 함수가 푼다 */
export function provideChatTileDraft(chat: string, get: () => string): () => void {
  draftSources.set(chat, get);
  return () => {
    if (draftSources.get(chat) === get) draftSources.delete(chat);
  };
}

/**
 * 지난 대화를 이 자리에 열어도 된다 — 도는 턴 · 대기 카드 · 살아 있는 백그라운드 에이전트가 없다(셸만 남은 것은 쉼 — `markBusy` 와 같은 기준).
 * 대기 글도 없다 — 갈아 끼우면 옛 CLI 가 닫혀 그 글이 빠지는데 되돌릴 입력 칸(옛 몸)이 사라진다.
 */
export function chatTileIdleAt(paneId: string): boolean {
  const pane = findPaneAnywhere(paneId);
  if (pane?.kind !== "chat" || !pane.chat) return false;
  return !chatTileReplacementBusy(pane.chat.chatId, true);
}

export function chatTileReplacementBusy(chat: string, resuming: boolean): boolean {
  const l = lives[chat];
  return !!l && (chatTileWorking(l) || l.queued.length > 0 || (resuming && chatTileBgAgents(l) > 0));
}

/**
 * 서버에 이미 세운 지난 대화의 항목(`next.chatId`)으로 이 잎을 갈아 끼운다 — CLI 바꾸기와 같은 길이고 쓰던 글은 새 몸이 받는다.
 * 같은 CLI 면 권한 · 협업 모드는 이 타일의 것을 잇는다 — 다른 CLI 면 `next` 의 값(새 CLI 의 마지막 권한 모드 — CLI 바꾸기와 같다).
 * 로컬에서 거짓이면 부르는 쪽이 옆에 연다. 원격에서 거절이 확인되면 미리 세운 서버 항목을 닫는다.
 */
export async function swapChatTileConversation(paneId: string, next: ChatTileSpec): Promise<boolean> {
  const pane = findPaneAnywhere(paneId);
  let result: RemoteLayoutResult = false;
  if (pane?.kind === "chat" && pane.chat && chatTileIdleAt(paneId)) {
    const chat = pane.chat.chatId;
    const spec = { ...next };
    if (pane.chat.cli === next.cli) {
      delete spec.permMode;
      delete spec.collabMode;
      Object.assign(spec, ownModes(spec.cli, pane.chat.permMode, pane.chat.collabMode));
    }
    result = await putInPlace(paneId, chat, spec, draftSources.get(chat)?.() ?? "");
  }
  // 답을 잃었으면 주 창이 이미 붙었을 수 있다. 구독이 없다면 서버의 떼어 둔 항목 회수에 맡긴다.
  if (isRemote && result === false) await chatTileClose(next.chatId).catch(() => false);
  return result === true;
}

/**
 * 잎(pane id)은 그대로 두고 명세의 `chat` 만 새 채팅으로 바꾼다 — 타일 틀 · 머리줄은 다시 서지 않아 등장 애니메이션이 돌지 않는다.
 * 옛 항목 닫기 · 새 항목 붙기는 잎이 `chatId` 를 따라 한다(`ChatTileLeaf`).
 */
function replaceInPlace(
  tg: ChatTileTarget,
  chatId: string,
  spec: Pick<ChatTileSpec, "cli" | "model" | "effort" | "tier" | "permMode" | "collabMode">,
  draft: string,
): Promise<RemoteLayoutResult> {
  const cur = targets.get(tg.chat) ?? tg;
  // 원격 채팅 타일의 새 대화도 같은 호스트 · 같은 원격 폴더에 선다
  const host = cur.host ? { host: cur.host } : {};
  return putInPlace(tg.paneId, tg.chat, { chatId, ...spec, cwd: cur.cwd, ...host, ...cliSeenSeed(spec.cli) }, draft);
}

async function putInPlace(paneId: string, chat: string, next: ChatTileSpec, draft: string): Promise<RemoteLayoutResult> {
  // 대기 글이 남은 틈(턴 끝 · 다음 턴 전)도 — `chatTileIdleAt` 과 같은 까닭
  if (chatTileReplacementBusy(chat, next.conv !== undefined)) return false;
  const pane = findPaneAnywhere(paneId);
  if (pane?.kind !== "chat" || pane.chat?.chatId !== chat) return false;
  drafts.set(next.chatId, draft);
  if (isRemote) {
    const applied = await requestRemoteLayout({ op: "replaceChat", tile: paneId, expectedChatId: chat, chat: next });
    if (applied !== true) drafts.delete(next.chatId);
    return applied;
  }
  pane.chat = next;
  return true;
}

/** [중지] 를 누른 줄의 시한 — 목록에서 빠지지 않으면 잠금을 푼다 */
const stopTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 사람이 누른 백그라운드 작업 [중지] 하나 — 지금 목록에 있는 줄만 · 누른 줄은 확인(목록에서 빠짐)까지 "멈추는 중" 으로 잠근다.
 * 이미 잠긴 줄이면 다시 보내지 않는다. 거절은 풍선의 오류 줄에 두고 잠금을 푼다.
 */
export async function stopChatTileTask(chat: string, taskId: string): Promise<boolean> {
  const l = lives[chat];
  if (!l || !l.background.some((b) => b.id === taskId) || taskId in keepStopping(l.stopping, l.background, Date.now())) return false;
  l.stopping = { ...l.stopping, [taskId]: Date.now() };
  l.stopError = null;
  const key = `${chat}\n${taskId}`;
  const old = stopTimers.get(key);
  if (old !== undefined) clearTimeout(old);
  stopTimers.set(
    key,
    setTimeout(() => {
      stopTimers.delete(key);
      const after = lives[chat];
      if (after) after.stopping = keepStopping(after.stopping, after.background, Date.now());
    }, STOP_WAIT_MS + 50),
  );
  try {
    await withEpoch(chat, (epoch) => chatTileStopTask(chat, epoch, taskId));
    return true;
  } catch (e) {
    const after = lives[chat];
    if (after) {
      const rest = { ...after.stopping };
      delete rest[taskId];
      after.stopping = rest;
      after.stopError = errText(e);
    }
    return false;
  }
}

/** 상세 카드가 보이는 셸의 출력 꼬리 한 번 — 되풀이는 카드가 정한다 · 거절은 서버 글 그대로 던진다(문구는 화면이) */
export function readChatTileTaskOutput(chat: string, taskId: string): Promise<{ text: string; more: boolean }> {
  return withEpoch(chat, (epoch) => chatTileTaskOutput(chat, epoch, taskId));
}

export function dismissChatTileStopError(chat: string): void {
  const l = lives[chat];
  if (l) l.stopError = null;
}

export async function interruptChatTile(chat: string): Promise<void> {
  try {
    await withEpoch(chat, (epoch) => chatTileInterrupt(chat, epoch));
  } catch (e) {
    const l = lives[chat];
    if (l) l.error = errText(e);
  }
}

/**
 * 사람의 그 자리 결정 — 다른 창이 먼저 답했거나 세대가 바뀌었으면 다시 맞추기만 한다(다시 보내지 않는다).
 * 늘 허용은 결정 낱말만 보낸다 — 무엇을 실을지는 서버 어댑터가 고른다. `answers` 는 사람이 고르거나 친 답만.
 */
export async function decideChatTile(
  chat: string,
  requestId: string,
  decision: ChatTileDecision,
  extra?: { message?: string | null; answers?: Readonly<Record<string, string>> },
): Promise<void> {
  const l0 = lives[chat];
  // 답 글(질문 답)은 담지 않는다 — 고칠 점 · 결정 낱말만
  if (l0) l0.decided = { ...l0.decided, [requestId]: { decision, message: extra?.message ?? null } };
  try {
    await chatTileDecide(chat, lives[chat]?.epoch ?? 0, requestId, decision, extra?.message ?? null, extra?.answers ?? null);
  } catch (e) {
    const l = lives[chat];
    if (l && requestId in l.decided) {
      const rest = { ...l.decided };
      delete rest[requestId];
      l.decided = rest;
    }
    if (reasonIs(e, "unknown-request") || reasonIs(e, "stale-chat") || reasonIs(e, "session-gone")) {
      void resync(chat);
      return;
    }
    if (l) l.error = errText(e);
  }
}

/** 지금 모델 — 사람이 고른 것 · 없으면 CLI 가 알린 실효 이름(속도 등급 표의 열쇠 — 어댑터의 판정과 같은 순서) */
export function chatTileModelNow(l: ChatTileLive): string {
  return l.pick || l.cliModel || l.state.model || "";
}

/** 지금 모델이 알린 속도 등급 — 메뉴의 속도 줄 재료 */
export function chatTileTierOptions(l: ChatTileLive): TierView[] {
  return l.cli === "codex" ? tierOptions(l.tiers, chatTileModelNow(l)) : [];
}

/** 칩 표 · 속도 줄이 보일 지금 등급 — `tierNowOf` */
export function chatTileTierNow(l: ChatTileLive): TierView | null {
  return tierNowOf(l.cli, l.tier, l.tiers, chatTileModelNow(l));
}

/** 명세의 `tier` 를 새 객체로 — 빈 값은 칸째 뺀다 */
function withTier<T extends { tier?: string }>(spec: T, tier: string | null): T {
  const next = { ...spec };
  if (tier) next.tier = tier;
  else delete next.tier;
  return next;
}

/**
 * 성공하면 메인 PC 창의 명세를 새 객체로 갈음한다(원격 창은 사본만). `tier: ""` = CLI 기본.
 * 등급은 지금 모델의 목록에 있는 id 만 보낸다 · 모델을 바꿔 그 모델에 없는 등급이면 CLI 기본으로 되돌린다.
 */
export async function retuneChatTile(tg: ChatTileTarget, p: { model?: string; effort?: string; tier?: string }): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  const l0 = lives[chat];
  let tier: string | null | undefined = p.tier === undefined ? undefined : p.tier === "" ? null : p.tier;
  if (tier !== undefined && tg.cli !== "codex") {
    // Claude 는 속도 등급이 없다 — 값은 거절 · CLI 기본은 보낼 것이 없다
    if (tier !== null) return false;
    tier = undefined;
  }
  if (tier !== undefined) {
    const model = p.model !== undefined ? p.model : l0 ? chatTileModelNow(l0) : "";
    if (tier !== null && !tierOffered(l0?.tiers ?? null, model, tier)) return false;
  } else if (p.model !== undefined && p.model !== "" && l0?.tier && l0.tiers && !tierOffered(l0.tiers, p.model, l0.tier)) {
    tier = null;
  }
  try {
    if (p.model !== undefined) {
      const model = p.model;
      // Default 의 확인(사건 `cliDefault`)은 답보다 먼저 올 수 있다 — 고른 값을 먼저 비워 둔다(거절이면 되돌린다)
      const was = lives[chat]?.pick;
      if (model === "" && lives[chat]) {
        lives[chat].pick = "";
        lives[chat].cliDefault = null;
      }
      try {
        await withEpoch(chat, (epoch) => chatTileSetModel(chat, epoch, model));
      } catch (e) {
        if (model === "" && lives[chat] && was !== undefined) lives[chat].pick = was;
        throw e;
      }
      const l = lives[chat];
      if (l) {
        l.state = { ...l.state, model };
        l.pick = model;
        if (model !== "") l.cliDefault = null;
      }
    }
    if (p.effort !== undefined) {
      const effort = p.effort;
      await withEpoch(chat, (epoch) => chatTileSetEffort(chat, epoch, effort || null));
      const l = lives[chat];
      if (l) l.state = { ...l.state, effort: effort || null };
    }
    if (tier !== undefined) {
      const value = tier;
      await withEpoch(chat, (epoch) => chatTileSetTier(chat, epoch, value));
      const l = lives[chat];
      if (l) l.tier = value;
    }
    const patch = { ...(p.model !== undefined ? { model: p.model } : {}), ...(p.effort !== undefined ? { effort: p.effort } : {}) };
    const now = targets.get(chat);
    if (now) targets.set(chat, { ...now, ...patch, ...(tier !== undefined ? { tier } : {}) });
    // 원격 창은 명세를 쓰지 않는다 — 등급도 산 값만 바꾼다
    if (!isRemote) {
      const pane = findPaneAnywhere(tg.paneId);
      if (pane?.kind === "chat" && pane.chat) {
        const next = { ...pane.chat, ...patch };
        pane.chat = tier !== undefined ? withTier(next, tier) : next;
      }
    }
    // 새 타일이 물려받는 한 쌍은 서버가 모델 · 강도 op 에서 적었다(속도 등급은 없다) — 이 창의 사본만 맞춘다
    if (p.model !== undefined || p.effort !== undefined) void refreshChatTileLast();
    return true;
  } catch (e) {
    const l = lives[chat];
    if (l) l.error = errText(e);
    return false;
  }
}

/**
 * 자동 압축 기준 — CLI 하나에 하나라 명세 · 산 값에는 없다(서버 `chat_tile_last` 가 쥐고 사건이 사본을 맞춘다). 앱은 압축하지 않고 CLI 에 넘기기만 한다.
 * `pct` = 5..=95 · null = Default. 실패면 `error` 에 적고 거짓.
 */
export async function setChatTileCompactAt(tg: ChatTileTarget, pct: number | null): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  if (tg.cli === "agy") return false;
  try {
    await withEpoch(chat, (epoch) => chatTileSetCompactAt(chat, epoch, pct));
    // 화면은 답이 올 때까지 놓은 자리를 그린다 — 사본이 맞은 뒤에 돌아간다
    await refreshChatTileLast();
    return true;
  } catch (e) {
    const l = lives[chat];
    if (l) l.error = errText(e);
    return false;
  }
}

// ── 검토 · 목표 · MCP 상태 · 설정 읽기 ──

/**
 * 사람이 고른 검토(Codex) — 일하는 중이거나 대상이 틀리면 보내지 않고 거짓. 바쁨은 턴이 서면 풀고, 오지 않으면 잠시 뒤 푼다.
 * 프로세스가 없으면 서버가 그 대화로 띄운다(사람이 일을 시작하는 op). 실패해도 다시 보내지 않는다.
 */
export async function reviewChatTile(tg: ChatTileTarget, target: ReviewTargetWire): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  const l = lives[chat];
  if (tg.cli !== "codex" || !l || chatTileWorking(l) || reviewTargetError(target) !== null) return false;
  const wire = reviewWireOf(target);
  const mark = Symbol();
  reviewMarks.set(chat, mark);
  l.reviewBusy = true;
  l.error = null;
  markBusy(chat);
  const release = () => {
    if (reviewMarks.get(chat) !== mark) return;
    reviewMarks.delete(chat);
    const after = lives[chat];
    if (after?.reviewBusy) {
      after.reviewBusy = false;
      markBusy(chat);
    }
  };
  const timer = setTimeout(release, REVIEW_WAIT_MS);
  try {
    if (!(await ready(chat))) throw new Error(lives[chat]?.error ?? "[session-gone] chat tile is not attached");
    const r = await withEpoch(chat, (epoch) => chatTileReview(chat, epoch, wire));
    const after = lives[chat];
    if (after && typeof r?.epoch === "number" && r.epoch > after.epoch) after.epoch = r.epoch;
    return true;
  } catch (e) {
    clearTimeout(timer);
    const after = lives[chat];
    if (after) after.error = errText(e);
    release();
    return false;
  }
}

/**
 * 사람이 누른 목표 단추(Codex). `set` 은 목표 글(4000자 안) · 한도(`GOAL_BUDGETS` 다섯 값 중 하나)가 맞을 때만 ·
 * `set` · `resume` 은 일하는 중이면 보내지 않는다(일을 시작한다). `pause` · `clear` 는 턴 중에도 보낸다.
 * 원격 창에서 `set` · `resume` 은 관문이 마스터 암호를 다시 묻는다 — 거절 글은 `error` 로 두고 다시 보내지 않는다.
 */
export async function goalChatTile(tg: ChatTileTarget, action: GoalAction, objective?: string, tokenBudget?: number): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  const l = lives[chat];
  if (tg.cli !== "codex" || !l || l.goalBusy) return false;
  let text: string | null = null;
  let budget: number | null = null;
  if (action === "set") {
    if (objective === undefined || goalObjectiveError(objective) !== null || !goalBudgetOk(tokenBudget)) return false;
    text = objective.trim();
    budget = tokenBudget;
  } else if (action !== "pause" && action !== "resume" && action !== "clear") return false;
  if ((action === "set" || action === "resume") && chatTileWorking(l)) return false;
  l.goalBusy = true;
  l.error = null;
  try {
    if (!(await ready(chat))) throw new Error(lives[chat]?.error ?? "[session-gone] chat tile is not attached");
    const r = await withEpoch(chat, (epoch) => chatTileGoal(chat, epoch, action, text, budget));
    const after = lives[chat];
    if (after && typeof r?.epoch === "number" && r.epoch > after.epoch) after.epoch = r.epoch;
    return true;
  } catch (e) {
    const after = lives[chat];
    if (after) after.error = errText(e);
    return false;
  } finally {
    const after = lives[chat];
    if (after) after.goalBusy = false;
    markBusy(chat);
  }
}

function endMcpWait(chat: string): void {
  for (const t of mcpTimers.get(chat) ?? []) clearTimeout(t);
  mcpTimers.delete(chat);
  mcpMarks.delete(chat);
}

/**
 * 사람이 연 MCP 상태 보기의 읽기 한 번 — 묻는 중이면 거짓(겹쳐 묻지 않는다). 답은 사건 `mcpStatus{list}` 로 온다.
 * 거짓 답(물을 길 없음 · 프로세스 없음)은 받은 것만 보인다(`lastTurn`). 시한을 넘으면 멈출 뿐 다시 묻지 않는다.
 */
export async function askMcpStatus(tg: ChatTileTarget): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  const l = lives[chat];
  if (!l || l.mcpAsk === "asking" || l.mcpAsk === "slow") return false;
  endMcpWait(chat);
  const mark = Symbol();
  mcpMarks.set(chat, mark);
  l.mcpAsk = "asking";
  l.mcpError = null;
  const still = () => mcpMarks.get(chat) === mark;
  const phase = (to: McpAsk, done: boolean) => () => {
    const after = lives[chat];
    if (!still() || !after) return;
    if (done) endMcpWait(chat);
    after.mcpAsk = to;
  };
  mcpTimers.set(chat, [setTimeout(phase("slow", false), MCP_SLOW_MS), setTimeout(phase("timeout", true), MCP_WAIT_MS)]);
  try {
    const asked = await withEpoch(chat, (epoch) => chatTileMcpStatus(chat, epoch));
    if (!asked) phase("lastTurn", true)();
    return asked;
  } catch (e) {
    const after = lives[chat];
    if (still() && after) {
      endMcpWait(chat);
      after.mcpAsk = null;
      after.mcpError = errText(e);
    }
    return false;
  }
}

/**
 * 사람이 연 모델 메뉴의 설정 읽기 한 번 — Claude · 산 프로세스 · 고른 모델이 없을 때만(고른 모델이면 답을 쓰지 않는다) · 묻는 중이면 보내지 않는다.
 * 답은 사건 `cliDefault` 로 칩의 강도 낱말 · 메뉴의 강도 머리를 채운다. 실패 · 모름은 지금 모양 그대로 — 오류 글을 띄우지 않는다.
 */
export async function askCliSettings(tg: ChatTileTarget): Promise<boolean> {
  const chat = tg.chat;
  const l = lives[chat];
  if (!l || l.gone || !cliSettingsWanted(tg.cli, l.pick, l.state.status)) return false;
  return settingsAsks.ask(chat, () => withEpoch(chat, (epoch) => chatTileCliSettings(chat, epoch)));
}

/**
 * 모드 하나를 보낸다 — 성공(산 CLI 에 보냄 · 표에만 적음 둘 다)이면 참. 뒤 고르기가 시작됐거나 보낸 뒤 서버 값(`chosen` 사건 ·
 * 스냅숏)이 먼저 닿았으면 이 답으로 사본 · 명세를 덮지 않는다(참은 그대로 — 보내기는 받혔다). 바쁨 표는 마지막 고르기만 푼다.
 */
async function sendMode(tg: ChatTileTarget, kind: ModeKind, mode: string, send: (chat: string, epoch: number) => Promise<boolean>): Promise<boolean> {
  const chat = tg.chat;
  remember(tg);
  const key = modeKey(kind, chat);
  const mark = Symbol();
  modeMarks.set(key, mark);
  const busy = (v: boolean) => {
    const l = lives[chat];
    if (!l) return;
    if (kind === "perm") l.modeBusy = v;
    else l.collabBusy = v;
  };
  busy(true);
  let gen = modeGen(kind, chat);
  try {
    // 세대는 시도마다 잰다 — `stale-chat` 의 다시 붙기 스냅숏은 이 보내기보다 앞선 서버 값이다
    const live = await withEpoch(chat, (epoch) => {
      gen = modeGen(kind, chat);
      return send(chat, epoch);
    });
    // 새 타일이 물려받는 권한 모드는 서버가 이 op 에서 적었다(협업 모드는 적지 않는다) — 이 창의 사본만 맞춘다
    if (kind === "perm") void refreshChatTileLast();
    if (modeMarks.get(key) !== mark || modeGen(kind, chat) !== gen) return true;
    const after = lives[chat];
    // 산 CLI 가 없었다(표에만 적음) — 알릴 CLI 가 없으니 지난 프로세스가 알린 값이 새 값을 가리지 않게 그 축만 고친다(choices 는 그대로)
    const seen = !live && after ? (kind === "perm" ? after.cliMode : after.cliCollab) : null;
    if (kind === "perm") {
      // 옛 서버(협업 choices 빈 목록)의 Codex 권한은 옛 `plan` 을 갈음한다 — 계획을 남기면 다시 열기가 그 짝을 옮기지 못한다
      const legacy = !!after && after.cli === "codex" && after.cliCollab?.choices.length === 0;
      if (after) {
        after.permMode = mode;
        if (seen) after.cliMode = { mode, choices: seen.choices };
        if (legacy) {
          bumpMode("collab", chat);
          after.collabMode = null;
          after.cliCollab = { mode: "default", choices: [] };
        }
      }
      writeModes(chat, mode, legacy ? null : undefined);
    } else {
      if (after) {
        after.collabMode = mode;
        if (seen) after.cliCollab = { mode, choices: seen.choices };
      }
      writeModes(chat, undefined, mode);
    }
    return true;
  } catch (e) {
    const after = lives[chat];
    if (after && modeMarks.get(key) === mark) after.error = errText(e);
    return false;
  } finally {
    if (modeMarks.get(key) === mark) {
      modeMarks.delete(key);
      busy(false);
    }
  }
}

/**
 * CLI 자신의 권한 모드 — 칩 밖 값은 보내지 않는다. Codex 협업 모드(계획)는 따로다(`setChatTileCollabMode`).
 * 칩 글자는 CLI 가 알린 `cliMode` 가 맞춘다 — 여기서는 다시 띄울 때의 값(`permMode`)만 고친다.
 */
export function setChatTilePermMode(tg: ChatTileTarget, mode: string): Promise<boolean> {
  if (!permModeOk(tg.cli, mode)) return Promise.resolve(false);
  return sendMode(tg, "perm", mode, (chat, epoch) => chatTileSetPermMode(chat, epoch, mode));
}

/**
 * Codex 협업 모드(default · plan) — 권한 모드를 바꾸지 않는다. Claude · 틀린 값은 보내지 않는다.
 * 칩 글자는 CLI 가 알린 `cliCollab` 이 맞춘다 — 여기서는 서버가 쓸 값(`collabMode`)만 고친다.
 */
export function setChatTileCollabMode(tg: ChatTileTarget, mode: string): Promise<boolean> {
  if (tg.cli !== "codex" || !collabModeOk(mode)) return Promise.resolve(false);
  return sendMode(tg, "collab", mode, (chat, epoch) => chatTileSetCollabMode(chat, epoch, mode));
}

/** 터미널 전환은 이 응답까지 기다린다. 옛 잎이 내려갈 때 닫기를 두 번 보내지 않는다. */
export function closeChatTileEntry(chat: string): Promise<boolean> {
  closed.add(chat);
  return chatTileClose(chat);
}

/** 서버가 이미 닫았다(`/swarm` 이 그 자리를 조정자로 바꿨다) — 잎이 내려갈 때 `chat_tile_close` 를 다시 보내지 않는다 */
export function chatTileClosedByServer(chat: string): void {
  closed.add(chat);
}

/** 사람이 타일을 닫았다 — 서버 close + 연결 표 풀기 + 사본 지우기. 원격 창 · 이관 중이면 구독만 푼다(관찰자가 남았으면 그대로) */
export function releaseChatTile(tg: ChatTileTarget, closing: boolean): void {
  const chat = tg.chat;
  if (!closing || isRemote || isHandoff(tg.paneId)) {
    if (!observers.has(chat)) leave(chat);
    return;
  }
  if (!closed.has(chat)) void closeChatTileEntry(chat).catch(() => false);
  leave(chat, false);
  setChatTileBusy(tg.paneId, false);
  unlinkAgentSession(tg.paneId);
}

/** 기록의 최신 쪽을 받았을 때 */
export function clearEndedChatTile(chat: string): void {
  const l = lives[chat];
  if (l) l.state = clearEnded(l.state);
}

export function dismissChatTileError(chat: string): void {
  const l = lives[chat];
  if (l) l.error = null;
}
