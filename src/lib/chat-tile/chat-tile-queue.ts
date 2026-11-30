// 채팅 타일의 대기 글 — 턴 중에 보낸 사람 글이 읽히기(`userAccepted`) 전까지 꼬리(`LiveState.entries`) 밖에서 쥔다.
// 꼬리에 두지 않는 까닭: 읽힌 글은 읽힌 자리(도구 줄 사이)에 서야 한다 — 읽히는 순간 꼬리 끝에 사람 말 항목으로 넣는다(`foldLive` 의 다른 창 글과 같은 길).
// 순수 층 — 서버 사건 · 스냅숏 · 보내기 답을 접기만 한다. 글을 짓지 않는다.

import type { LiveState } from "$lib/side-chat-live";
import type { ChatTileDelivery } from "$lib/chat-tile/chat-tile-api";

/** `sending` = 이 창이 보냈고 답 · 사건을 아직 못 받았다 */
export type QueuedState = "sending" | "passed" | "held";

export interface ChatTileQueued {
  clientId: string;
  text: string;
  /** 첨부 이름 */
  files: readonly string[];
  state: QueuedState;
  /** [취소] 를 보냈다 — 답 · 사건을 기다린다 */
  canceling?: boolean;
  /** `[already-passed]` 로 거절됐다 — 다시 쥘 때까지 [취소] 를 걷는다 */
  noCancel?: boolean;
}

/** 서버 `slash_text` 와 같은 판정 — 턴 중(· 쥔 글이 있을 때)에는 명령을 끼워 넣지 않는다 */
export function slashText(text: string): boolean {
  return text.trimStart().startsWith("/");
}

function strings(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];
}

/** 스냅숏 `queued` — 꼴이 틀린 줄은 버린다 */
export function queuedOf(raw: unknown): ChatTileQueued[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): ChatTileQueued[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    if (typeof o.clientId !== "string" || typeof o.text !== "string" || (o.state !== "passed" && o.state !== "held")) return [];
    return [{ clientId: o.clientId, text: o.text, files: strings(o.files), state: o.state }];
  });
}

/**
 * 다시 붙을 때 — 스냅숏이 기준이다. 이 창이 보내고 답을 못 받은 글(`sending`)은 스냅숏에 없어도 남긴다(답 · 사건이 곧 맞춘다).
 * 이미 읽힌 글(꼬리의 사람 말)은 남기지 않는다.
 */
export function adoptQueued(prev: readonly ChatTileQueued[], snap: readonly ChatTileQueued[], s: LiveState): ChatTileQueued[] {
  const have = new Set(snap.map((q) => q.clientId));
  const read = new Set(s.entries.flatMap((e) => (e.kind === "user" && e.clientId ? [e.clientId] : [])));
  const mine = prev.filter((q) => q.state === "sending" && !have.has(q.clientId) && !read.has(q.clientId));
  const old = new Map(prev.map((q) => [q.clientId, q] as const));
  return [
    ...snap.map((q) => {
      const p = old.get(q.clientId);
      return p?.canceling && q.state === "held" ? { ...q, canceling: true } : q;
    }),
    ...mine,
  ];
}

/**
 * `userQueued` · 보내기 답(`passed` · `held`) — 그 글을 대기로. 이미 읽힌 글이면 그대로. 꼬리에 아직 읽히지 않은 보낸 말로 있으면(쉬는 중에 보냈는데
 * 서버가 쥠) 꼬리에서 빼 대기로 옮긴다. 다시 쥐면(`held`) [취소] 를 다시 보인다.
 */
export function enqueue(
  s: LiveState,
  q: readonly ChatTileQueued[],
  m: { clientId: string; text: string; files: readonly string[]; state: "passed" | "held" },
): { state: LiveState; queued: ChatTileQueued[] } {
  const i = s.entries.findIndex((e) => e.kind === "user" && e.clientId === m.clientId);
  if (i >= 0) {
    const e = s.entries[i];
    if (e.kind !== "user" || e.accepted || e.failed) return { state: s, queued: [...q] };
    const entries = s.entries.filter((_, k) => k !== i);
    return { state: { ...s, entries }, queued: [...q, { clientId: m.clientId, text: e.text, files: e.files ?? m.files, state: m.state }] };
  }
  const k = q.findIndex((x) => x.clientId === m.clientId);
  if (k < 0) return { state: s, queued: [...q, { clientId: m.clientId, text: m.text, files: m.files, state: m.state }] };
  const cur = q[k];
  const next: ChatTileQueued = { ...cur, state: m.state, canceling: m.state === "held" ? cur.canceling : false, noCancel: m.state === "held" && cur.state !== "held" ? false : cur.noCancel };
  return { state: s, queued: q.map((x, j) => (j === k ? next : x)) };
}

/** 보내기 답의 길 — 아직 `sending` 인 글만 고친다(사건이 먼저 닿았으면 그것이 맞다) */
export function delivered(
  s: LiveState,
  q: readonly ChatTileQueued[],
  clientId: string,
  delivery: ChatTileDelivery | undefined,
): { state: LiveState; queued: ChatTileQueued[]; toEntry: ChatTileQueued | null } {
  const cur = q.find((x) => x.clientId === clientId);
  if (!cur || cur.state !== "sending") return { state: s, queued: [...q], toEntry: null };
  if (delivery === "passed" || delivery === "held") return { ...enqueue(s, q, { ...cur, state: delivery }), toEntry: null };
  // 새 턴(그 사이 턴이 끝났다) — 보통의 보낸 말로 꼬리에(부르는 쪽이 `addSent`)
  return { state: s, queued: q.filter((x) => x.clientId !== clientId), toEntry: cur };
}

/** 대기에서 뺀다 — 뺀 글(없으면 null) */
export function takeQueued(q: readonly ChatTileQueued[], clientId: string | null): { queued: ChatTileQueued[]; taken: ChatTileQueued | null } {
  if (clientId === null) return { queued: [...q], taken: null };
  const taken = q.find((x) => x.clientId === clientId) ?? null;
  return { queued: taken ? q.filter((x) => x !== taken) : [...q], taken };
}

/** [취소] 를 보일 글 — 서버가 쥔 글만(넘긴 글은 CLI 가 가졌다) */
export function cancellable(q: ChatTileQueued): boolean {
  return q.state === "held" && !q.noCancel;
}
