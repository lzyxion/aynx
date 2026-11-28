import type { ChatTileSpec } from "$lib/session/spec";
import { mergeSeen, parseCliSeen, sameSeen, seenSpecOf, type ChatTileCliDefault, type CliSeenMap } from "$lib/chat-tile/spec";

/**
 * 새 채팅 타일이 띄우기 전에 보일 CLI 기본 — CLI 마다 마지막으로 확인한 값 하나. 기기별 표시 편의라 `localStorage` 에만 산다.
 * 쓰는 것은 메인 PC 창뿐이다(`app/chat-tile-live` 가 원격 창에서는 부르지 않는다).
 */
const KEY = "aynx.chatTile.cliSeen";

function read(): CliSeenMap {
  try {
    return parseCliSeen(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

export function rememberCliSeen(cli: ChatTileSpec["cli"], v: ChatTileCliDefault): void {
  const all = read();
  const next = mergeSeen(all[cli] ?? null, v);
  if (sameSeen(all[cli] ?? null, next)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...all, [cli]: next }));
  } catch {
    /* 막힌 저장소 — 새 타일이 Default 로 보일 뿐이다 */
  }
}

/** `conv` 없는 새 명세에 펼친다 — 모르면 칸 없음 */
export function cliSeenSeed(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "seen"> {
  const v = read()[cli];
  return v ? { seen: seenSpecOf(v) } : {};
}
