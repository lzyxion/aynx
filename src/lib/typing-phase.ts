import type { TranscriptItem } from "$lib/context";
import { toolRole } from "$lib/tool-roles";

/** 턴이 도는 동안 맨 끝 "…하는 중" 줄의 상황 — 이미 화면에 온 신호로만 가른다(모델을 부르지 않는다) */
export type TypingPhase = "starting" | "thinking" | "writing" | "working" | "finding" | "agent" | "approval" | "compacting" | "retrying";

/** 채팅 타일만 아는 상황 — 보낸 글을 받을 CLI 가 뜨는 중 · 압축 알림 · CLI 다시 시도 알림 */
export type TypingHint = "starting" | "compacting" | "retrying" | null;

export interface TypingRow {
  item: TranscriptItem | null;
  running: boolean;
  streaming: boolean;
}

/** 승인 대기 → 채팅 타일이 아는 상황 → 마지막 답 줄(쓰는 글 · 도는 도구) → 그 밖은 생각하는 중 */
export function typingPhase(rows: readonly TypingRow[], o: { permission: boolean; hint: TypingHint }): TypingPhase {
  if (o.permission) return "approval";
  if (o.hint) return o.hint;
  const last = rows.findLast((r) => r.item !== null && r.item.role !== "user");
  if (!last?.item) return "thinking";
  if (last.item.tool) {
    if (!last.running) return "thinking";
    const role = toolRole(last.item.tool.name, last.item.tool.summary);
    return role === "agent" ? "agent" : role === "web" || role === "search" ? "finding" : "working";
  }
  return last.streaming ? "writing" : "thinking";
}
