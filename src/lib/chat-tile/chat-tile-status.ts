// 채팅 모양 AI 타일의 탭 점 · 배너 규칙 — 순수 모듈. 띄우는 쪽은 `app/chat-tile-notify.ts` · 상태 표는 `app/chat-tile-status.svelte.ts`.
// 재료는 이미 오는 사건 · 스냅숏뿐이다 — `agent_state` 표는 쓰지 않는다(그 표는 터미널 타일의 다리 대상 목록이다).

import type { AgentStatus } from "$lib/agent-status";
import type { AgentTime } from "$lib/agent-board";
import type { BannerKind } from "$lib/agent-banners";
import type { BgTaskWire, Outcome, SideChatStatus, TaskViewWire } from "$lib/side-chat-api";
import type { ChatTileCli } from "$lib/session/spec";

/** 권한 > 실행 > (안 봄이면) 끝남 — 살아 있는 백그라운드 에이전트는 도는 턴과 같다(셸만 남은 것은 아니다) */
export function chatTileDot(x: { status: SideChatStatus; sending: boolean; pending: number; bgAgents?: number; unseen: boolean }): AgentStatus | null {
  if (x.pending > 0) return "permission";
  if (x.status === "running" || x.status === "starting" || x.sending || (x.bgAgents ?? 0) > 0) return "running";
  return x.unseen ? "finished" : null;
}

/**
 * 세션 판 AI 카드의 시각 — 사건 · 스냅숏에 시각이 없어 이 창이 점이 바뀌는 것을 본 순간만 기억한다(`phase` 는 안 봄을 뺀 점).
 * 도는 중에 처음 봤으면 턴 시작을 모른다(`turnAt` 없음 → `active`) · 쉬는 중에 처음 봤으면 시각이 없다.
 */
export interface ChatTileClock {
  phase: AgentStatus | null;
  at: number | null;
  turnAt: number | null;
}

export function chatTileClock(prev: ChatTileClock | null, phase: AgentStatus | null, now: number): ChatTileClock {
  if (prev === null) return { phase, at: phase === "running" ? now : null, turnAt: null };
  if (prev.phase === phase) return prev;
  return { phase, at: now, turnAt: phase === null ? null : prev.phase === null ? now : prev.turnAt };
}

export function chatTileTime(status: AgentStatus | null, clock: ChatTileClock | null): AgentTime {
  if (clock === null || clock.at === null) return null;
  if (status === "permission") return { kind: "asked", at: clock.at };
  if (status === "running") return clock.turnAt !== null ? { kind: "turn", at: clock.turnAt } : { kind: "active", at: clock.at };
  return { kind: "ended", at: clock.at };
}

/**
 * 끊은 턴(interrupted)은 사람이 한 일이라 알리지 않는다. 백그라운드 에이전트가 남은 채 끝난 턴도 알리지 않는다 — 탭은 아직 "작업 중" 이고,
 * 그 작업이 끝나면 Claude 는 CLI 가 여는 알림 턴의 끝이, Codex 는 [`chatTileBgDoneNotifyKind`] 가 알린다.
 */
export function chatTileTurnNotifyKind(outcome: Outcome, bgAgents = 0): "stop" | "failed" | null {
  if (outcome === "ok") return bgAgents > 0 ? null : "stop";
  return outcome === "error" ? "failed" : null;
}

/**
 * Codex 는 작업이 끝나도 스스로 턴을 열지 않는다(실측) — 본 턴 끝에 미룬 알림을 마지막 백그라운드 에이전트가 목록에서 빠질 때 낸다.
 * 턴이 돌고 있으면 그 턴 끝이 알리고, 빠진 에이전트가 모두 사람이 멈춘 것이면 알리지 않는다.
 */
export function chatTileBgDoneNotifyKind(x: {
  cli: ChatTileCli;
  status: SideChatStatus;
  before: readonly BgTaskWire[];
  after: readonly BgTaskWire[];
  tasks: Record<string, TaskViewWire>;
  /** "작업 중" 으로 세는 작업(`bgWorks`) — 없으면 에이전트만 */
  works?: (b: BgTaskWire) => boolean;
}): "stop" | "failed" | null {
  const works = x.works ?? ((b: BgTaskWire) => b.kind === "agent");
  const agents = (l: readonly BgTaskWire[]) => l.filter(works);
  if (x.cli !== "codex" || x.status === "running" || agents(x.before).length === 0 || agents(x.after).length > 0) return null;
  const ended = agents(x.before).map((b) => x.tasks[b.id]?.status ?? "completed");
  if (ended.includes("failed")) return "failed";
  return ended.includes("completed") ? "stop" : null;
}

/** 배너 풀기 — 턴이 서면 셋 다 · 대기 카드가 0 이 되면 권한 */
export function chatTileResolvedBy(ev: { turnStarted: boolean; permissionsCleared: boolean }): readonly BannerKind[] {
  if (ev.turnStarted) return ["stop", "failed", "permission"];
  return ev.permissionsCleared ? ["permission"] : [];
}
