import type { ChatTileSpec } from "$lib/session/spec";
import { listen } from "$lib/ipc";
import { CHAT_TILE_LAST_EVENT, chatTileLast } from "$lib/chat-tile/chat-tile-api";
import {
  mergeSeen,
  newChatTileId,
  parseChatTileLast,
  parseCliSeen,
  sameSeen,
  seenSpecOf,
  type ChatTileCliDefault,
  type ChatTileLastMap,
  type CliSeenMap,
} from "$lib/chat-tile/spec";
import { nextCliLists, parseCliLists, type CliLists } from "$lib/side-chat";

/**
 * 새 채팅 타일 · 모델을 고르지 않은 사이드 채팅이 띄우기 전에 보일 CLI 기본 — CLI 마다 마지막으로 확인한 값 하나. 기기별 표시 편의라 `localStorage` 에만 산다.
 * 쓰는 것은 메인 PC 창뿐이다(`app/chat-tile-live` · `app/side-chat-live` 가 원격 창에서는 부르지 않는다).
 * **기억은 면마다 따로다** — 사이드 채팅의 Claude 는 사용자 설정을 읽지 않고 떠서(`--setting-sources ""`) 기본 모델 · 강도가 채팅 타일과 다를 수 있다.
 */
const KEY = "aynx.chatTile.cliSeen";
const SIDE_KEY = "aynx.sideChat.cliSeen";
function read(key: string): CliSeenMap {
  try {
    return parseCliSeen(localStorage.getItem(key));
  } catch {
    return {};
  }
}

function remember(key: string, cli: ChatTileSpec["cli"], v: ChatTileCliDefault): void {
  const all = read(key);
  const next = mergeSeen(all[cli] ?? null, v);
  if (sameSeen(all[cli] ?? null, next)) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...all, [cli]: next }));
  } catch {
    /* 막힌 저장소 — Default 로 보일 뿐이다 */
  }
}

export function rememberCliSeen(cli: ChatTileSpec["cli"], v: ChatTileCliDefault): void {
  remember(KEY, cli, v);
}

export function rememberSideCliSeen(cli: ChatTileSpec["cli"], v: ChatTileCliDefault): void {
  remember(SIDE_KEY, cli, v);
}

/** 사이드 채팅의 칩 · Default 줄이 읽는다(모르면 null) */
export function sideCliSeenOf(cli: ChatTileSpec["cli"]): ChatTileCliDefault | null {
  return read(SIDE_KEY)[cli] ?? null;
}

/**
 * CLI 가 `ready` 로 마지막에 알린 모델 목록 · 강도 표(`CliLists`) — `ready` 가 없는(띄우기 전) 메뉴가 내장 표보다 먼저 쓴다.
 * 위 기억과 같은 규칙: 면마다 따로 · 쓰는 것은 메인 PC 창뿐 · 읽기는 지금 값(반응하지 않는다 — 그 면의 `ready` 가 오면 메뉴는 `ready` 를 따른다).
 */
const LISTS_KEY = "aynx.chatTile.cliLists";
const SIDE_LISTS_KEY = "aynx.sideChat.cliLists";
type CliListsReady = Parameters<typeof nextCliLists>[0];

function readLists(key: string): Record<string, CliLists> {
  try {
    return parseCliLists(localStorage.getItem(key));
  } catch {
    return {};
  }
}

function rememberLists(key: string, cli: string, ready: CliListsReady, defaultOk: boolean): void {
  const all = readLists(key);
  const next = nextCliLists(ready, all[cli] ?? null, defaultOk);
  if (!next || JSON.stringify(all[cli] ?? null) === JSON.stringify(next)) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...all, [cli]: next }));
  } catch {
    /* 막힌 저장소 — 띄우기 전 메뉴가 내장 표로 보일 뿐이다 */
  }
}

export function rememberCliLists(cli: ChatTileSpec["cli"], ready: CliListsReady, defaultOk: boolean): void {
  rememberLists(LISTS_KEY, cli, ready, defaultOk);
}

export function rememberSideCliLists(cli: string, ready: CliListsReady, defaultOk: boolean): void {
  rememberLists(SIDE_LISTS_KEY, cli, ready, defaultOk);
}

export function cliListsFor(cli: ChatTileSpec["cli"]): CliLists | null {
  return readLists(LISTS_KEY)[cli] ?? null;
}

export function sideCliListsFor(cli: string): CliLists | null {
  return readLists(SIDE_LISTS_KEY)[cli] ?? null;
}

/** `conv` 없는 새 명세에 펼친다 — 모르면 칸 없음 */
export function cliSeenSeed(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "seen"> {
  const v = read(KEY)[cli];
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

/** 새 채팅 타일(새 대화)의 명세 — 사본이 최신이어야 하니 `refreshChatTileLast` 뒤에 부른다. `cwd` `""` = 홈 · `host` = 원격 채팅 타일 */
export function newChatTileSpec(cli: ChatTileSpec["cli"], cwd: string, host?: ChatTileSpec["host"]): ChatTileSpec {
  return { chatId: newChatTileId(), cli, ...lastPickFor(cli), cwd, ...(host ? { host } : {}), ...cliSeenSeed(cli), ...lastPermModeSeed(cli) };
}
