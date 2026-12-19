// 채팅 타일 답의 [여기서 분기] 순수 층 — 단추 판정 · 첫 말 전 분기 타일의 기록 자르기. 값 import 없음.
// 기준점은 기록 읽기가 낸 사람 줄 `anchor` 그대로다(짓지 않는다). 자를 자리는 서버가 기록에서 다시 고른다:
// Claude 는 기준점 뒤 첫 기준점 있는 사람 줄의 앞 · Codex 는 그 턴까지(`lastTurnId`) · agy 는 자르지 못해 끝 답에서만.

import type { TranscriptItem } from "$lib/context";
import type { ChatTileCli } from "$lib/session/spec";
import type { AgentTurnEnd } from "$lib/transcript";

export interface BranchCtx {
  cli: ChatTileCli;
  /** 원격 채팅 타일 — 서버가 아직 갈라 오지 못한다 */
  remote: boolean;
  /** 이 타일의 대화 id — 첫 말 전의 포크 타일(원본 기록을 보이는 중)은 모른다 */
  conv: string | null;
}

/** 그 답의 [여기서 분기] — 숨기면 `null`. `at` 이 `null` 이면 원본 끝까지(끝 턴이고 기준점을 모를 때) */
export function branchOfTurn(turn: AgentTurnEnd, ctx: BranchCtx): { at: string | null } | null {
  if (ctx.remote || !ctx.conv) return null;
  // agy 는 대화 끝에서만 갈라 온다(ACP `session/fork` 에 자를 자리가 없다) — 끝 답에만 · 기준점 없이
  if (ctx.cli === "agy") return turn.next === null ? { at: null } : null;
  const own = turn.opener?.anchor ?? null;
  if (turn.next === null) return { at: own };
  // 다음 사람 줄에 기준점이 없으면 서버가 자를 자리(다음 기준점)와 화면의 턴이 어긋난다
  return own && turn.next.anchor ? { at: own } : null;
}

/**
 * 첫 말 전의 분기 타일은 원본 기록을 읽는다 — 서버가 자를 자리 뒤를 걷는다(기준점 뒤 첫 기준점 있는 사람 줄부터).
 * 기준점이 이 줄들에 없으면 `null`(더 옛 쪽을 읽어야 한다).
 */
export function itemsThroughBranch(items: readonly TranscriptItem[], at: string): TranscriptItem[] | null {
  const want = at.toLowerCase();
  const i = items.findIndex((it) => it.role === "user" && it.anchor?.toLowerCase() === want);
  if (i < 0) return null;
  const j = items.findIndex((it, k) => k > i && it.role === "user" && !!it.anchor);
  return j < 0 ? [...items] : items.slice(0, j);
}
