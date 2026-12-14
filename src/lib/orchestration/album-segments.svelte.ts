// 앨범 뒤 채팅 타일 기록의 프로듀서 구간(`ChatTileSpec.albums`) — 그 구간만 프로듀서 채팅 꼴(깨움 알약 · Aynx 사람 말 · 앨범 표지)로
// 그린다. 표시만이다(기록 · 커서 · 되감기와 무관). 컴포넌트 초기화 중에 만든다(`$effect` 로 앨범 상세를 읽는다).
// 구간 판정: 시각 있는 줄은 시각 창(`from` 없으면 앨범 시작 ~ `until`), 시각 없는 줄(agy)은 프로듀서 대화에서 온 줄(`tag` 가 단 표지).
// 갈라 온 타일(agy)은 첫 턴 전까지 프로듀서 대화를 자기 대화로 읽는다 — 그래서 자기 대화 쪽도 `tag` 를 거친다.

import { untrack } from "svelte";
import type { TranscriptItem } from "$lib/context";
import type { McpWords, TranscriptNote } from "$lib/transcript";
import type { AlbumSegment } from "$lib/session/spec";
import { t } from "$lib/i18n/i18n.svelte.js";
import { runDetail } from "./api";
import type { RunDetail } from "./model";
import { agyMcpName, wakeMarks } from "./model/producer";
import { producerMcpWords, wakePillText } from "./producer-words";

// 표지는 줄 객체에 단다 — 본문이 기록을 `$state` 프록시로 쥐어 WeakSet 의 같은 객체 판정이 빗나간다(`ProducerChat` 과 같은 까닭)
const FROM_CONV: unique symbol = Symbol("album-conv");
type Tagged = TranscriptItem & { [FROM_CONV]?: string };

const MARK = "album-mark:";

export type UserMark = { pill: string } | { note: string } | { hide: true } | null;

export interface AlbumSegments {
  /** 대화 `conv` 의 기록 줄(자기 대화 · 앞 대화 모두) — 프로듀서 대화면 표지를 달고 agy `call_mcp_tool` 을 푼다 */
  tag(conv: string, items: readonly TranscriptItem[]): TranscriptItem[];
  readonly mcpWords: McpWords | undefined;
  userMark(items: readonly TranscriptItem[]): readonly UserMark[];
  readonly notes: TranscriptNote[];
  /** 표지 열쇠면 그릴 재료 · 아니면 `null` */
  mark(key: string): { end: boolean; detail: RunDetail } | null;
}

export function createAlbumSegments(albums: () => readonly AlbumSegment[]): AlbumSegments {
  /** `null` = 읽지 못함(지워진 앨범 등) */
  let details = $state<Record<string, RunDetail | null>>({});

  $effect(() => {
    const ids = [...new Set(albums().map((a) => a.runId))];
    let alive = true;
    for (const id of ids) {
      if (untrack(() => id in details)) continue;
      void runDetail(id).then(
        (d) => alive && (details = { ...details, [id]: d }),
        () => alive && (details = { ...details, [id]: null }),
      );
    }
    return () => {
      alive = false;
    };
  });

  function segOf(it: TranscriptItem): AlbumSegment | null {
    for (const a of albums()) {
      if (it.at !== null) {
        const from = a.from ?? details[a.runId]?.createdAt;
        if (from !== undefined && it.at >= from && it.at <= (a.until ?? Infinity)) return a;
      } else if ((it as Tagged)[FROM_CONV] === a.conv) return a;
    }
    return null;
  }

  const words = producerMcpWords({ detail: () => null, on: (it) => segOf(it) !== null });

  return {
    tag(conv, items) {
      if (!albums().some((a) => a.conv === conv)) return [...items];
      return items.map((it) => {
        const name = it.tool ? agyMcpName(it.tool) : null;
        const out: Tagged = name && it.tool ? { ...it, tool: { ...it.tool, name } } : { ...it };
        out[FROM_CONV] = conv;
        return out;
      });
    },
    get mcpWords() {
      return albums().length > 0 ? words : undefined;
    },
    userMark(items) {
      const out: UserMark[] = items.map(() => null);
      for (const a of albums()) {
        const idx = items.flatMap((it, i) => (it.role === "user" && it.wake?.runId === a.runId ? [i] : []));
        if (idx.length === 0) continue;
        const d = details[a.runId];
        // 상세를 읽기 전 · 못 읽으면 머리말만 — 서버 문장(영어 · seq · id)은 보이지 않는다
        if (!d) {
          for (const i of idx) out[i] = { pill: t("orch.producer.wake.title") };
          continue;
        }
        const recs = d.wakes ?? [];
        wakeMarks(idx.map((i) => items[i]), recs, a.chat).forEach((m, j) => {
          if (!m) return;
          out[idx[j]] =
            m.kind === "unrecorded" ? { note: t("orch.producer.wake.unrecorded") } : { pill: wakePillText(recs.find((r) => r.wakeId === m.record.wakeId) ?? {}, d) };
        });
      }
      return out;
    },
    get notes() {
      const out: TranscriptNote[] = [];
      for (const a of albums()) {
        const d = details[a.runId];
        if (!d) continue;
        const mine = (it: TranscriptItem) => segOf(it)?.runId === a.runId;
        out.push({ key: `${MARK}start:${a.runId}`, at: d.createdAt, slot: (xs) => { const i = xs.findIndex(mine); return i < 0 ? null : i - 1; } });
        if (d.endedAt) out.push({ key: `${MARK}end:${a.runId}`, at: d.endedAt, slot: (xs) => { const i = xs.findLastIndex(mine); return i < 0 ? null : i; } });
      }
      return out;
    },
    mark(key) {
      if (!key.startsWith(MARK)) return null;
      const [kind, ...rest] = key.slice(MARK.length).split(":");
      const d = details[rest.join(":")];
      return d ? { end: kind === "end", detail: d } : null;
    },
  };
}
