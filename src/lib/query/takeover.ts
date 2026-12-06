// 쿼리 타일 가져오기 · 되찾기의 상태 전이 — 순수 모듈. 서버 이벤트 `db-state` 를 읽고, `moved`(주인 창이 바뀜)를 이 창이 할 일로 바꾼다.
// 내 것인지는 임대 회차로만 가른다 — 내가 방금 가져온 `moved` 는 내 임대와 같은 회차로 온다.

import type { DbErrorKind, DbTxView } from "./query-backend";

export type DbStateEvent =
  | { state: "tx"; tx: DbTxView | undefined }
  | { state: "disconnected" }
  /** `remote` = 새 주인이 원격 창 */
  | { state: "moved"; lease: number; window: string; remote: boolean }
  /** 연결을 쥐고 있던 원격 창이 사라져 연결이 남겨졌다 */
  | { state: "returned" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 다른 stream 의 것 · 모르는 상태 · 모양이 틀린 것은 `null` */
export function parseDbState(payload: unknown, stream: string): DbStateEvent | null {
  if (!isObj(payload) || payload.stream !== stream) return null;
  switch (payload.state) {
    case "tx":
      return { state: "tx", tx: isObj(payload.tx) ? (payload.tx as unknown as DbTxView) : undefined };
    case "disconnected":
      return { state: "disconnected" };
    case "moved": {
      const lease = payload.lease;
      if (typeof lease !== "number" || !Number.isFinite(lease)) return null;
      return { state: "moved", lease, window: typeof payload.window === "string" ? payload.window : "", remote: payload.remote === true };
    }
    case "returned":
      return { state: "returned" };
    default:
      return null;
  }
}

/**
 * `ignore` = 내 임대다 · `lend` = 메인 PC 가 원격 창에 빌려줬다(배너 + [되찾기]) · `yield` = 원격 창이 가져온 것을 잃었다(자리 표시로) ·
 * `reopen` = 메인 PC 의 다른 창이 붙었다(낡은 임대와 같은 [다시 열기] 배너).
 */
export type MoveAction = "ignore" | "lend" | "yield" | "reopen";

/** `lease` = 이 창이 지금 쥔 임대(연결이 없으면 `null`) */
export function moveAction(o: { remoteWindow: boolean; lease: number | null; move: { lease: number; remote: boolean } }): MoveAction {
  if (o.lease !== null && o.lease === o.move.lease) return "ignore";
  if (o.remoteWindow) return "yield";
  return o.move.remote ? "lend" : "reopen";
}

/** 여는 동안 온 `moved` — 연결이 선 뒤 내 임대보다 나중 회차만 남의 것이다(먼저 온 것은 내가 이긴 앞 주인의 것) */
export function pendingMoveWins(pending: { lease: number } | null, lease: number): boolean {
  return pending !== null && pending.lease > lease;
}

/**
 * 열기가 실패했을 때 — 쥔 쪽이 거절한 두 갈래만 빌려준 상태로 간다. `[db-lent]` = 메인 PC 창의 보통 열기가 원격 창의 연결에 막혔다
 * (빌려준 동안의 새로 고침 · 창 옮기기 — 알림 없이). `[takeover-busy]` = 되찾기 · 가져오기를 쥔 쪽이 거절했다(알림). 원격 창은 늘
 * 가져오기로 열어 `[db-lent]` 를 받을 일이 없다 — 와도 보통 오류다.
 */
export function openRefusal(
  kind: DbErrorKind,
  o: { remoteWindow: boolean; wasLent: boolean },
): { lend: true; busyNotice: boolean } | { lend: false; kind: DbErrorKind; busyNotice: boolean } {
  if (kind === "takeoverBusy") return o.wasLent || !o.remoteWindow ? { lend: true, busyNotice: true } : { lend: false, kind, busyNotice: true };
  if (kind === "lent") return o.remoteWindow ? { lend: false, kind: "error", busyNotice: false } : { lend: true, busyNotice: false };
  return { lend: false, kind, busyNotice: false };
}
