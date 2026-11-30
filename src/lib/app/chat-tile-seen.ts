import type { ChatTileSpec } from "$lib/session/spec";
import { listen } from "$lib/ipc";
import { CHAT_TILE_LAST_EVENT, chatTileLast } from "$lib/chat-tile/chat-tile-api";
import {
  mergeSeen,
  parseChatTileLast,
  parseCliSeen,
  sameSeen,
  seenSpecOf,
  type ChatTileCliDefault,
  type ChatTileLastMap,
  type CliSeenMap,
} from "$lib/chat-tile/spec";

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

/**
 * 사람이 마지막으로 고른 모델 · 강도 · 권한 모드(CLI 별) — 세션 서버가 쥐고(`chat_tile_last` · 원격 창과 같은 표) 이 창은 사본만 든다.
 * 서버는 사람의 모델 · 강도 · 권한 모드 op 가 성공할 때만 적는다. 사본은 다시 읽기(잎 마운트 · 이 창의 고르기 · 새 타일 짓기)와 사건이 맞춘다.
 */
let last: ChatTileLastMap = {};
let listening = false;

function listenOnce(): void {
  if (listening) return;
  listening = true;
  void listen<unknown>(CHAT_TILE_LAST_EVENT, (ev) => {
    last = parseChatTileLast(ev.payload);
  }).catch(() => {
    listening = false;
  });
}

/** 실패(옛 서버 · 끊김)는 사본을 그대로 둔다 */
export async function refreshChatTileLast(): Promise<void> {
  listenOnce();
  try {
    last = parseChatTileLast(await chatTileLast());
  } catch {
    /* 사본 그대로 — 새 타일이 지난 값이나 CLI 기본으로 설 뿐이다 */
  }
}

/** 새 타일의 명세에 펼친다 — 기존 타일(그 자리 새 대화 · 복원 · 이관)에는 쓰지 않는다 */
export function lastPermModeSeed(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "permMode"> {
  const m = last[cli]?.permMode;
  return m ? { permMode: m } : {};
}

/** 새 타일의 `model` · `effort` — 모르면 CLI 기본(`""`) */
export function lastPickFor(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "model" | "effort"> {
  const v = last[cli];
  return v ? { model: v.model, effort: v.effort } : { model: "", effort: "" };
}
