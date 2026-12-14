// 프로듀서 대화의 사람 말 — 프로듀서 채팅(`ProducerChat`)과 앨범 뒤 채팅 타일의 프로듀서 구간(`album-segments`)이 같이 쓴다.
// 서버가 모델에게 준 영어 고정 글(깨움 문장)은 쓰지 않는다 — 같은 재료(앨범 상세)로 따로 짓는다.

import { t, type Key } from "$lib/i18n/i18n.svelte.js";
import type { McpWords } from "$lib/transcript";
import type { TranscriptItem } from "$lib/context";
import { eulReul, isAynxServer, isCoordTool, isWakeWhat, updateTaskState, waitTracks, wakeChips, wakeChipTexts, type TrackLookup } from "./model/producer";

/** Aynx 도구의 사람 말 — 조율 도구와 세션 목록만. 그 밖은 `null`(원어 그대로) */
export function aynxToolWord(tool: string, input: string | null | undefined): string | null {
  if (tool === "update_task") {
    const s = updateTaskState(input);
    if (s) return t(`orch.producer.tool.update_task.${s}`);
  }
  if (isCoordTool(tool)) return t(`orch.producer.tool.${tool}` as Key);
  if (tool === "list_sessions") return t("app.sheet.aria");
  return null;
}

/** `TranscriptBody` 의 `mcpWords` — Aynx 서버 줄만 사람 말. `on` 을 주면 그 줄만 */
export function producerMcpWords(o: { detail: () => TrackLookup | null; on?: (item: TranscriptItem) => boolean }): McpWords {
  return {
    ...(o.on ? { on: o.on } : {}),
    server: (s) => (isAynxServer(s) ? "Aynx" : null),
    tool: (s, tool, input) => (isAynxServer(s) ? aynxToolWord(tool, input) : null),
    doing: (s, tool, input) => {
      if (!isAynxServer(s) || tool !== "wait_run") return null;
      const n = waitTracks(input, o.detail());
      return n.length === 1 ? t(`orch.producer.tool.waiting.track.${eulReul(n[0])}`, { n: n[0] }) : t("orch.producer.tool.waiting");
    },
  };
}

export function wakeWhatText(w: string): string {
  return isWakeWhat(w) ? t(`orch.producer.wake.what.${w}` as Key) : w;
}

export interface WakePillSource {
  items?: readonly { what: string; taskId?: string | null; attemptId?: string | null }[];
  more?: number;
  resync?: boolean;
  retry?: boolean;
}

/** 깨움 알약 글 — 재시도는 "다시 알림" 을 단다(원래 알약과 글이 같으면 중복처럼 보인다) */
export function wakePillText(w: WakePillSource, d: TrackLookup | null): string {
  const head = w.retry ? `${t("orch.producer.wake.title")} · ${t("orch.producer.wake.retry")}` : t("orch.producer.wake.title");
  if (w.resync) return `${head} · ${t("orch.producer.wake.resync")}`;
  const chips = wakeChipTexts(
    wakeChips((w.items ?? []).map((i) => ({ what: i.what, taskId: i.taskId ?? null, attemptId: i.attemptId ?? null })), d),
    wakeWhatText,
    (n) => t("orch.producer.wake.track", { n }),
  );
  if ((w.more ?? 0) > 0) chips.push(t("orch.producer.wake.more", { n: w.more ?? 0 }));
  return chips.length > 0 ? `${head} · ${chips.join(" · ")}` : head;
}
