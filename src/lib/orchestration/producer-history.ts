// 앞 대화 사슬 — 자기 대화 위에 앞 대화들(가까운 것부터)을 읽기 전용으로 잇는다. 타일 안 프로듀서 · 앨범 뒤 채팅 타일이 쓴다. 값 import 없음.
// 앞 대화를 이미 담은 대화(CLI 가 복사 — Claude 의 fork 등)면 그 단에서 멈춘다 — 앞 대화 끝 글이 아래 기록에 있으면 담은 것으로 본다.
// agy 의 갈라 오기는 담지 않는다 — 출발 대화 → 프로듀서 대화 → 돌아온 대화가 따로라 이 사슬이 없으면 화면에서 앞이 끊긴다.
// 커서: 자기 쪽은 그대로(바이트 자리 ≥ 0), 앞 대화 쪽은 음수 — 단 번호와 그 대화의 커서를 함께 싣는다(`encode`).

import type { TranscriptItem, TranscriptPage } from "$lib/context";
import type { AlbumSegment } from "$lib/session/spec";

export type PageFetch = (before: number | null) => Promise<TranscriptPage>;

/** 잇는 앞 대화 수 상한 — 커서 한 칸에 단 번호를 싣는 몫 */
export const CHAIN_MAX = 16;
/** 앞 대화 끝 쪽에서 맞춰 보는 글 수 */
const PROBE = 3;

const encode = (level: number, c: number | null): number => -(((c ?? -1) + 1) * CHAIN_MAX + level) - 1;
function decode(x: number): { level: number; before: number | null } {
  const n = -x - 1;
  const c = Math.floor(n / CHAIN_MAX) - 1;
  return { level: n % CHAIN_MAX, before: c < 0 ? null : c };
}

function textKey(it: TranscriptItem): string | null {
  if ((it.role !== "user" && it.role !== "assistant") || !it.text) return null;
  return `${it.role}\n${it.text}`;
}

/** 원본 끝 글(최대 셋) 가운데 하나라도 아래 기록에 있으면 원본을 담은 대화다 */
export function carriesSource(sourceTail: readonly TranscriptItem[], seen: ReadonlySet<string>): boolean {
  const keys = sourceTail.map(textKey).filter((k): k is string => k !== null).slice(-PROBE);
  return keys.some((k) => seen.has(k));
}

/** `source` 가 없으면 `primary` 그대로 */
export function chainHistory(primary: PageFetch, source: PageFetch | null): PageFetch {
  return chainHistories(primary, source ? [source] : []);
}

/** `sources` = 앞 대화들, 가까운 것부터. 비었으면 `primary` 그대로 */
export function chainHistories(primary: PageFetch, sources: readonly PageFetch[]): PageFetch {
  if (sources.length === 0) return primary;
  const srcs = sources.slice(0, CHAIN_MAX);
  const seen = new Set<string>();
  const note = (items: readonly TranscriptItem[]) => {
    for (const it of items) {
      const k = textKey(it);
      if (k) seen.add(k);
    }
  };
  // 앞 대화는 닫힌 대화라 끝 쪽은 한 번만 읽는다
  const tails: (Promise<TranscriptPage | null> | undefined)[] = [];
  const tailOf = (i: number) => (tails[i] ??= srcs[i](null).catch(() => null));

  /** `level` 단의 맨 앞에 닿았다 — 그 위 단들의 끝 쪽을 붙인다(담았거나 읽지 못하면 멈춤) */
  async function above(level: number, page: TranscriptPage): Promise<TranscriptPage> {
    let items = page.items;
    for (let i = level + 1; i < srcs.length; i++) {
      const s = await tailOf(i);
      if (!s || s.items.length === 0 || carriesSource(s.items, seen)) break;
      note(s.items);
      items = [...s.items, ...items];
      if (s.cursor !== null) return { ...page, items, cursor: encode(i, s.cursor) };
    }
    return { ...page, items, cursor: null };
  }

  return async (before) => {
    if (before !== null && before < 0) {
      const { level, before: b } = decode(before);
      const src = srcs[level];
      if (!src) return { items: [], cursor: null };
      const p = await src(b);
      note(p.items);
      if (p.cursor !== null) return { items: p.items, cursor: encode(level, p.cursor) };
      return above(level, { items: p.items, cursor: null });
    }
    const p = await primary(before);
    note(p.items);
    if (p.cursor !== null) return p;
    return above(-1, p);
  };
}

const CONV_RE = /^[A-Za-z0-9-]{8,80}$/;

/** 명세의 앞 대화 목록 — 틀린 칸은 버린다 · 비었으면 `null` */
export function parseConvChain(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out = chainConvs(raw.filter((c): c is string => typeof c === "string" && CONV_RE.test(c)), null);
  return out.length > 0 ? out : null;
}

/** 사슬에 실을 앞 대화 id — 자기 대화 · 빈 값 · 겹침을 뺀다(가까운 것부터) */
export function chainConvs(nearestFirst: readonly (string | null | undefined)[], own: string | null): string[] {
  const out: string[] = [];
  const keys = new Set<string>(own ? [own.toLowerCase()] : []);
  for (const c of nearestFirst) {
    const k = c?.toLowerCase();
    if (!c || !k || keys.has(k)) continue;
    keys.add(k);
    out.push(c);
  }
  return out.slice(0, CHAIN_MAX);
}

/** 서버 Run · 채팅 id 의 글자(`orch-tab` 의 `RUN_ID_RE` 와 같은 꼴) */
const SEG_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const msOk = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** 명세의 프로듀서 구간 목록 — 틀린 칸은 버린다 · 같은 앨범은 앞의 것만 · 비었으면 `null` */
export function parseAlbumSegments(raw: unknown): AlbumSegment[] | null {
  if (!Array.isArray(raw)) return null;
  const out: AlbumSegment[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const r = x as Record<string, unknown>;
    if (typeof r.runId !== "string" || !SEG_ID_RE.test(r.runId) || typeof r.chat !== "string" || !SEG_ID_RE.test(r.chat)) continue;
    if (typeof r.conv !== "string" || !CONV_RE.test(r.conv) || out.some((a) => a.runId === r.runId)) continue;
    const seg: AlbumSegment = { runId: r.runId, chat: r.chat, conv: r.conv };
    if (msOk(r.from)) seg.from = r.from;
    if (msOk(r.until)) seg.until = r.until;
    out.push(seg);
  }
  return out.length > 0 ? out.slice(-CHAIN_MAX) : null;
}

/** 저장 꼴 — 칸 차례를 고정한다 */
export function saveAlbumSegments(xs: readonly AlbumSegment[]): AlbumSegment[] {
  return xs.map((a) => ({ runId: a.runId, chat: a.chat, conv: a.conv, ...(a.from !== undefined ? { from: a.from } : {}), ...(a.until !== undefined ? { until: a.until } : {}) }));
}
