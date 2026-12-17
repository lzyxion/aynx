/**
 * 자동 요약이 켜진 타일의 완료 알림을 잠시 미루고, 사이드 채팅 요약이 끝나면 생략(중복 방지),
 * 요약이 실패·중단·삭제되거나 시간 안에 오지 않으면 원래 타일 완료 알림을 폴백으로 띄운다.
 * 순수 TS 잎 모듈 — `.svelte.ts` 를 직접 import 하지 않아 Node 단위 테스트에서도 그대로 동작한다.
 */
import { summarizingRoomIds } from "$lib/side-chat-notify";
import type { LinkedTileKind, RoomEvent, RoomSummary } from "$lib/side-chat-room";

export const SUMMARY_FALLBACK_MS = 90_000;

interface Deferred {
  paneId: string;
  rooms: Set<string>;
  timer: ReturnType<typeof setTimeout>;
  fallback: () => void;
}

let cachedRooms: readonly RoomSummary[] = [];
const pending = new Map<string, Deferred>();

/** `side-chat-rooms.svelte.ts` 가 방 목록이 바뀔 때마다 최신 요약을 반영한다 */
export function syncRoomsForSummaryDefer(rooms: readonly RoomSummary[]): void {
  cachedRooms = rooms;
}

/**
 * 사이드 채팅 알림이 켜져 있고 이 타일을 자동 요약할 방이 있으면 `fallback` 을 예약하고 `true` 를 돌려준다.
 * 권한 요청은 부르는 쪽에서 넘기지 않는다(즉시 알림).
 */
export function deferTileAlertForSummary(input: {
  enabled: boolean;
  paneId: string;
  tileId: string;
  tileKind: LinkedTileKind;
  isLocal: boolean;
  fallback: () => void;
}): boolean {
  if (!input.enabled) return false;
  const rooms = summarizingRoomIds(cachedRooms, input.tileId, input.tileKind, input.isLocal);
  if (rooms.length === 0) return false;
  clearDeferredTileAlert(input.paneId);
  const entry: Deferred = {
    paneId: input.paneId,
    rooms: new Set(rooms),
    timer: setTimeout(() => {
      if (pending.get(input.paneId) !== entry) return;
      pending.delete(input.paneId);
      entry.fallback();
    }, SUMMARY_FALLBACK_MS),
    fallback: input.fallback,
  };
  pending.set(input.paneId, entry);
  return true;
}

/** 새 턴이 시작되거나 타일이 닫히면 지난 턴의 미룬 알림을 걷는다 */
export function clearDeferredTileAlert(paneId: string): void {
  const cur = pending.get(paneId);
  if (!cur) return;
  clearTimeout(cur.timer);
  pending.delete(paneId);
}

/**
 * 방 사건을 보고 미룬 타일 알림을 해소한다.
 * - 페르소나 답변 도착 → 요약 완료로 보고 미룬 타일 알림을 취소(사이드 채팅 알림 1건만).
 * - 오류 · 삭제 · 중지 → 그 방을 후보에서 빼고 남은 방이 없으면 폴백 실행(단 `notifiedByRoom` 이면 중복 없이 취소).
 */
export function noteRoomEventForDeferredTiles(event: RoomEvent, notifiedByRoom: boolean): void {
  if (pending.size === 0) return;
  const isReply = event.type === "message" && event.message?.sender.kind === "persona" && event.message.kind === "text";
  const isLost = event.type === "deleted" || event.type === "error" || (event.type === "round" && event.round.stopped);
  if (!isReply && !isLost) return;

  for (const [paneId, entry] of [...pending]) {
    if (!entry.rooms.has(event.roomId)) continue;
    if (isReply) {
      clearTimeout(entry.timer);
      pending.delete(paneId);
      continue;
    }
    entry.rooms.delete(event.roomId);
    if (entry.rooms.size === 0) {
      clearTimeout(entry.timer);
      pending.delete(paneId);
      if (!notifiedByRoom) entry.fallback();
    }
  }
}

/** 테스트 격리용 */
export function resetDeferredTileAlerts(): void {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
  cachedRooms = [];
}
