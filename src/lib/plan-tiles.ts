/**
 * 작업안 ↔ 그것을 낸 타일 — 순수 모듈. 승인 카드는 낸 타일 안에만 서고, 타일을 못 찾으면(닫힌 타일 · 타일 없는 작업안) 작업안 독에서만 승인한다.
 * 열쇠는 서버가 실은 `origin` 그대로다 — 터미널 모양은 세션 스트림(`historyStreamId ?? id` — 서버 `Caller::Tile{stream}`),
 * 채팅 타일은 chatId(서버 `Caller::ChatTile{chat}`). 다른 모양끼리는 짝짓지 않는다.
 */

import { approvalRisk, headlineOf, verdictOf, type VerdictTone } from "$lib/review-card";
import { expiryLabel, type Operation, type PlanOrigin } from "$lib/operations";
import type { PaneSpec } from "$lib/session/spec";

export type PlanTilePane = Pick<PaneSpec, "id" | "kind" | "chat" | "historyStreamId">;

export function originKey(origin: PlanOrigin | null | undefined): string | null {
  if (!origin) return null;
  if (origin.kind === "tile") return origin.stream ? `tile:${origin.stream}` : null;
  if (origin.kind === "chatTile") return origin.chat ? `chat:${origin.chat}` : null;
  return null;
}

export function paneOriginKey(pane: PlanTilePane): string | null {
  if (pane.kind === "chat") return pane.chat?.chatId ? `chat:${pane.chat.chatId}` : null;
  if (pane.kind === "local" || pane.kind === "ssh") return `tile:${pane.historyStreamId ?? pane.id}`;
  return null;
}

/** 타일마다 그 타일이 낸 대기 — 대기 목록의 순서(오래된 것 = 먼저 만료될 것부터) 그대로. 짝이 없는 작업안은 빠진다 */
export function plansByPane(pending: readonly Operation[], panes: readonly PlanTilePane[]): Map<string, Operation[]> {
  const paneOf = new Map<string, string>();
  for (const p of panes) {
    const k = paneOriginKey(p);
    // 같은 열쇠가 둘이면 처음 것 — 거울 · 이관 중 잠깐 겹쳐도 카드는 한 곳에만
    if (k !== null && !paneOf.has(k)) paneOf.set(k, p.id);
  }
  const out = new Map<string, Operation[]>();
  for (const op of pending) {
    const k = originKey(op.origin);
    const id = k === null ? undefined : paneOf.get(k);
    if (id === undefined) continue;
    const list = out.get(id);
    if (list) list.push(op);
    else out.set(id, [op]);
  }
  return out;
}

export interface PlanStripModel {
  /** 띠가 말하는 작업안 — 맨 앞(먼저 만료될 것) */
  operationId: string;
  /** 알림과 같은 한 줄(`headlineOf`) — 명령 전문은 싣지 않는다 */
  headline: string;
  /** 앞의 둘까지 · 나머지 수는 `moreTargets` */
  targets: string[];
  moreTargets: number;
  /** `null` = 만료 없음 · `0` = 곧 */
  minutes: number | null;
  count: number;
  tone: VerdictTone;
}

const STRIP_TARGETS = 2;

/** `labelOf` 는 대상 이름표(`db:<id>` 는 부르는 쪽이 연결 이름으로) — 모르면 원래 글 */
export function planStripModel(ops: readonly Operation[], now: number, labelOf: (target: string) => string | undefined): PlanStripModel | null {
  const op = ops[0];
  if (!op) return null;
  const names = op.db ? [op.db.connName] : op.targets.map((x) => labelOf(x) ?? x);
  const left = expiryLabel(op.expiresAt, now);
  return {
    operationId: op.operationId,
    headline: headlineOf(op),
    targets: names.slice(0, STRIP_TARGETS),
    moreTargets: Math.max(0, names.length - STRIP_TARGETS),
    minutes: left === null ? null : left.minutes,
    count: ops.length,
    tone: verdictOf(op, approvalRisk(op)).tone,
  };
}

/**
 * 새로 알릴 것 — 처음 본 대기 id 중 타일에 짝이 선 것. `seen` 은 짝이 없던 것까지 담아야 한다(부팅 뒤 탭이 늦게 복원돼도 옛 대기를 새것으로 알리지 않게).
 * 돌려준 `seen` 은 지금 대기 id 로 다시 지어 자라지 않는다.
 */
export function freshPlanTiles(
  seen: ReadonlySet<string>,
  pending: readonly Operation[],
  byPane: ReadonlyMap<string, readonly Operation[]>,
): { fresh: { paneId: string; op: Operation }[]; seen: Set<string> } {
  const fresh: { paneId: string; op: Operation }[] = [];
  for (const [paneId, ops] of byPane) {
    for (const op of ops) if (!seen.has(op.operationId)) fresh.push({ paneId, op });
  }
  return { fresh, seen: new Set(pending.map((o) => o.operationId)) };
}

/**
 * 터미널 타일 카드를 저절로 열까 — 머리 작업안(`ops[0]`)이 지난번에 본 것과 다를 때 한 번. 목록이 다시 와도 머리가 같으면 열지 않는다.
 * 가림막 아래에서 온 머리도 본 것으로 친다 — 걷힌 뒤 그 작업안 때문에 다시 열지 않는다(칩 · 배지는 남는다).
 * 머리가 비어도 `last` 는 지우지 않는다 — 재조회 사이 잠깐 빈 목록이 같은 작업안을 다시 열지 않게.
 */
export function planAutoOpen(last: string | null, head: string | null, veiled: boolean): { open: boolean; last: string | null } {
  if (head === null || head === last) return { open: false, last };
  return { open: !veiled, last: head };
}

/**
 * 작업안 카드가 카드 키(`Ctrl+1` 승인 · `Ctrl+2` 거절)를 받나 — 지금 보이는(펼친) 카드만. 터치 배치는 키보드가 없어 없고,
 * 채팅 타일에 권한 · 질문 · 계획 카드가 기다리면 그쪽이 먼저다(`otherCard`). 포커스가 그 타일에 있는지는 리스너 자리(타일 · 면)가 가른다.
 */
export function planCardTakesKeys(s: { shown: boolean; veiled: boolean; touch: boolean; otherCard: boolean }): boolean {
  return s.shown && !s.veiled && !s.touch && !s.otherCard;
}
