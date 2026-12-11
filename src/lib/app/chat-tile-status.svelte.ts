import type { AgentStatus } from "$lib/agent-status";
import type { AgentTime } from "$lib/agent-board";
import type { SideChatStatus } from "$lib/side-chat-api";
import type { ChatTileCli } from "$lib/session/spec";
import { chatTileClock, chatTileDot, chatTileTime, type ChatTileClock } from "$lib/chat-tile/chat-tile-status";
import { hasAgentUnseen } from "$lib/app/agent-unseen.svelte.js";
import { planWaiting } from "$lib/app/plan-waiting.svelte.js";

/**
 * 채팅 잎의 탭 점 재료 — 잎(`paneId`)마다 이 창이 본 상태. 잎 모듈이다: 값 import 는 agent-unseen · plan-waiting · chat-tile-status 뿐
 * (`app/agent-status` 가 읽고 `app/chat-tile-live` 가 적는다 — 어느 한쪽에 두면 순환이 선다).
 * 안 봄 표식은 터미널 AI 타일과 같은 표(`agent-unseen`)라 탭을 보는 순간의 지우기를 그대로 받는다.
 */

interface Row {
  cli: ChatTileCli;
  status: SideChatStatus;
  sending: boolean;
  pending: number;
  /** 살아 있는 백그라운드 에이전트 수 */
  bgAgents: number;
  clock: ChatTileClock;
}

const rows = $state<Record<string, Row>>({});

export function setChatTileActivity(
  paneId: string,
  cli: ChatTileCli,
  a: { status: SideChatStatus; sending: boolean; pending: number; bgAgents?: number },
): void {
  const cur = rows[paneId];
  const bgAgents = a.bgAgents ?? 0;
  if (cur && cur.cli === cli && cur.status === a.status && cur.sending === a.sending && cur.pending === a.pending && cur.bgAgents === bgAgents) return;
  const phase = chatTileDot({ status: a.status, sending: a.sending, pending: a.pending, bgAgents, unseen: false });
  const clock = chatTileClock(cur?.clock ?? null, phase, Date.now());
  rows[paneId] = { cli, status: a.status, sending: a.sending, pending: a.pending, bgAgents, clock };
}

export function dropChatTileStatus(paneId: string): void {
  if (paneId in rows) delete rows[paneId];
}

/** 작업안 승인 대기는 권한 대기와 같은 점(`app/plan-waiting`) */
export function chatTileStatusOf(paneId: string): AgentStatus | null {
  if (planWaiting(paneId)) return "permission";
  const r = rows[paneId];
  return r ? chatTileDot({ status: r.status, sending: r.sending, pending: r.pending, bgAgents: r.bgAgents, unseen: hasAgentUnseen(paneId) }) : null;
}

/** 작업안만 기다리나 — 문구만 가른다(`app/agent-status` 의 `agentPlanWaiting` 과 같은 규칙 · 권한 물음이 먼저) */
export function chatTilePlanWaiting(paneId: string): boolean {
  if (!planWaiting(paneId)) return false;
  const r = rows[paneId];
  return !r || chatTileDot({ status: r.status, sending: r.sending, pending: r.pending, bgAgents: r.bgAgents, unseen: hasAgentUnseen(paneId) }) !== "permission";
}

/** 세션 판 AI 카드의 시각 */
export function chatTileTimeOf(paneId: string): AgentTime {
  return chatTileTime(chatTileStatusOf(paneId), rows[paneId]?.clock ?? null);
}

/** CLI 프로세스가 떠 있나(띄우는 중 포함) — 머리줄 자원 칩이 표본을 당길지 */
export function chatTileCliUp(paneId: string): boolean {
  const r = rows[paneId];
  return !!r && r.status !== "stopped";
}

export function chatTileCliOf(paneId: string): ChatTileCli | null {
  return rows[paneId]?.cli ?? null;
}
