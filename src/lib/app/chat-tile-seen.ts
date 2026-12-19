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
import { nextCliLists, parseCliLists, type CliLists } from "$lib/chat/model-choices";

const KEY = "aynx.chatTile.cliSeen";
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

/**
 * CLI 가 `ready` 로 마지막에 알린 모델 목록 · 강도 표(`CliLists`) — `ready` 가 없는(띄우기 전) 메뉴가 내장 표보다 먼저 쓴다.
 * 위 기억과 같은 규칙: 쓰는 것은 메인 PC 창뿐 · 읽기는 지금 값(반응하지 않는다 — 그 면의 `ready` 가 오면 메뉴는 `ready` 를 따른다).
 */
const LISTS_KEY = "aynx.chatTile.cliLists";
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

export function cliListsFor(cli: ChatTileSpec["cli"]): CliLists | null {
  return readLists(LISTS_KEY)[cli] ?? null;
}

/** `conv` 없는 새 명세에 펼친다 — 모르면 칸 없음 */
export function cliSeenSeed(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "seen"> {
  const v = read(KEY)[cli];
  return v ? { seen: seenSpecOf(v) } : {};
}

/**
 * 사람이 마지막으로 고른 모델 · 강도 · 권한 모드(CLI 별) — 세션 서버가 쥐고(`chat_tile_last` · 원격 창과 같은 표) 이 창은 사본만 든다.
 * 서버는 사람의 모델 · 강도 · 권한 모드 op 가 성공할 때만 적는다. 사본은 다시 읽기(잎 마운트 · 이 창의 고르기 · 새 타일 짓기)와 사건이 맞춘다.
 * 새 대화로 서는 타일만 쓴다(새 채팅 타일 · 템플릿 · 분할 복제 · CLI 바꾸기). 이미 있는 대화를 여는 타일은 쓰지 않는다 —
 * 지난 대화 재개 · 목록의 분기는 그 대화의 모델 · 강도와 CLI 설정 권한, 답에서 분기 · 스웜 뒤 채팅은 그 타일의 값(`ChatTileKeep`).
 */
let last: ChatTileLastMap = {};
let listening = false;
/** 이 모듈은 반응 상태가 아니다 — 지금 값을 그리는 화면(자동 압축 깃발)은 여기에 걸어 다시 읽는다 */
const watchers = new Set<() => void>();

function setLast(next: ChatTileLastMap): void {
  last = next;
  for (const fn of watchers) fn();
}

export function watchChatTileLast(fn: () => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

function listenOnce(): void {
  if (listening) return;
  listening = true;
  void listen<unknown>(CHAT_TILE_LAST_EVENT, (ev) => {
    setLast(parseChatTileLast(ev.payload));
  }).catch(() => {
    listening = false;
  });
}

/** 실패(옛 서버 · 끊김)는 사본을 그대로 둔다 */
export async function refreshChatTileLast(): Promise<void> {
  listenOnce();
  try {
    setLast(parseChatTileLast(await chatTileLast()));
  } catch {
    /* 사본 그대로 — 새 타일이 지난 값이나 CLI 기본으로 설 뿐이다 */
  }
}

/** CLI 하나에 하나 — 그 CLI 의 모든 채팅 타일이 같은 값을 그린다 · null = Default */
export function lastCompactAt(cli: ChatTileSpec["cli"]): number | null {
  return last[cli]?.compactAt ?? null;
}

/** 새 대화로 서는 타일의 명세에 펼친다 — 복원 · 이관 · 이미 있는 대화를 여는 타일에는 쓰지 않는다 */
export function lastPermModeSeed(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "permMode"> {
  const m = last[cli]?.permMode;
  return m ? { permMode: m } : {};
}

/** 새 대화로 서는 타일의 `model` · `effort` — 모르면 CLI 기본(`""`) */
export function lastPickFor(cli: ChatTileSpec["cli"]): Pick<ChatTileSpec, "model" | "effort"> {
  const v = last[cli];
  return v ? { model: v.model, effort: v.effort } : { model: "", effort: "" };
}

/** 새 채팅 타일(새 대화)의 명세 — 사본이 최신이어야 하니 `refreshChatTileLast` 뒤에 부른다. `cwd` `""` = 홈 · `host` = 원격 채팅 타일 */
export function newChatTileSpec(cli: ChatTileSpec["cli"], cwd: string, host?: ChatTileSpec["host"]): ChatTileSpec {
  return { chatId: newChatTileId(), cli, ...lastPickFor(cli), cwd, ...(host ? { host } : {}), ...cliSeenSeed(cli), ...lastPermModeSeed(cli) };
}
