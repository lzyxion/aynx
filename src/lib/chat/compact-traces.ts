// 끝난 압축의 흔적 줄 — 채팅 타일 · 사이드 채팅이 함께 쓰는 순수 층. 꼬리의 "압축했습니다" 알림 줄은 다음 턴이 걷으니, 이 창이 본 압축 끝을
// 메모리에만 적어 두었다가 대화의 그 자리(`TranscriptBody` 의 `notes` — 시각 순)에 다시 그린다. 기록에서 짓지 않는다.

import { compactNoticeDetail, type LiveEntry } from "$lib/side-chat-live";

export interface CompactTrace {
  key: string;
  at: number;
  /** 꼬리 알림 줄과 같은 꼴(`compactNoticeDetail`) */
  detail: string;
}

/** 채팅 하나에 남기는 흔적 수 */
export const COMPACT_TRACES_MAX = 20;

let seq = 0;

/** 압축 끝(`compaction{phase:"done"}`) 하나를 덧붙인다 — 오래된 것부터 상한 밖으로 밀린다 */
export function addCompactTrace(list: readonly CompactTrace[], preTokens: number | null, postTokens: number | null, at = Date.now()): CompactTrace[] {
  return [...list, { key: `cp${++seq}`, at, detail: compactNoticeDetail(preTokens, postTokens) }].slice(-COMPACT_TRACES_MAX);
}

/** 꼬리에 압축 끝 알림이 있는 동안은 그 수만큼 최근 흔적을 그리지 않는다(같은 줄을 두 번 보이지 않게) */
export function shownCompactTraces(list: readonly CompactTrace[], entries: readonly LiveEntry[]): { key: string; at: number }[] {
  const inTail = entries.filter((e) => e.kind === "notice" && e.code === "compacted").length;
  return list.slice(0, Math.max(0, list.length - inTail)).map((x) => ({ key: x.key, at: x.at }));
}
