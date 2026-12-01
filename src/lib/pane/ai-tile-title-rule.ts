// 터미널 AI 타일 머리줄 대화 제목의 순수 판정 — 반응 상태는 `ai-tile-title.svelte.ts`.

import type { AgentSignals } from "$lib/agent-status";

/** 넘길 수 있는 AI 타일 전부(`canFlipPane` — 로컬 · 별칭이 있는 SSH) */
export function aiTileTitleOn(o: { flippable: boolean; kind: string }): boolean {
  return o.flippable && (o.kind === "local" || o.kind === "ssh");
}

/** 턴이 도는 중 — 시작 신호가 마지막 멈춤보다 늦다 */
export function turnRunning(sig: AgentSignals | null): boolean {
  if (!sig || sig.signalRunningAt === null) return false;
  return sig.signalStopAt === null || sig.signalRunningAt > sig.signalStopAt;
}

/**
 * 제목을 못 얻었을 때 다시 읽기까지의 틈(차례대로 · 횟수가 곧 상한) — 새 대화는 시작 신호 때 기록에 첫 말이 아직 없을 수 있다.
 * 턴이 도는 동안에만 쓴다. 멈춤 신호에서 어차피 다시 읽는다.
 */
export const TITLE_RETRY_MS: readonly number[] = [2_000, 5_000];

/**
 * 제목을 읽을지 가르는 열쇠 — 연결(`agent` · 대화 id) · 타일 세션 번호(로컬은 고정값) · 턴이 도는 중인가 · 멈춤 시각.
 * 시작 시각을 열쇠로 쓰지 않는다 — `signalRunningAt` 은 `tool` · `tool-done` 신호마다 바뀐다.
 */
export interface TitleReadKeys {
  link: string | null;
  sessionId: number | null;
  running: boolean;
  stopAt: number | null;
}

/**
 * 로컬 · 원격 같은 판정 — 연결 · 세션이 (다시) 섰을 때 · 멈춤 신호가 바뀔 때 · 제목을 모르는 채 턴이 막 시작됐을 때만 읽는다
 * (원격은 조회마다 SSH exec, 로컬도 기록 파일을 훑는다). `prev` 는 앞서 본 열쇠(처음이면 `null`), `known` 은 지금 대화의 제목을 이미 쥐었나.
 */
export function titleRead(prev: TitleReadKeys | null, next: TitleReadKeys, known: boolean): boolean {
  if (next.link === null || next.sessionId === null) return false;
  if (prev === null || prev.link !== next.link || prev.sessionId !== next.sessionId) return true;
  // 신호를 잊는 쪽(→ null)은 새 사건이 아니다
  if (next.stopAt !== null && prev.stopAt !== next.stopAt) return true;
  return !prev.running && next.running && !known;
}
