// 트랙 가사의 원천 읽기 — 그 Attempt 고정 대화 파일의 끝 한 쪽. 진행 칸의 트랙 보기(`PaneTrack`)가 쓴다.
// 판이 이미 받는 신호에만 다시 읽는다(새 타이머 없음). `$effect` 를 두므로 컴포넌트 초기화 중에 부른다.
import { untrack } from "svelte";
import { t } from "$lib/i18n/i18n.svelte.js";
import type { TranscriptItem } from "$lib/context";
import { LYRIC_PAGE, mergeTail, orchReasonText, type AttemptView, type RunDetail, type WorkerActivity } from "../model";
import { workerTranscript } from "../api";

/** 게터라 그때그때의 값이다 · `items` 는 부르는 쪽의 상태(전용 탭은 시도 칸과 묶는다) · `a` 가 없으면 읽지 않는다 */
export interface LyricReaderHost {
  readonly a: AttemptView | null;
  readonly detail: RunDetail;
  readonly activity: Record<string, WorkerActivity>;
  readonly visible: boolean;
  items: TranscriptItem[];
}

export function createLyricReader(h: LyricReaderHost) {
  let alive = true;
  let older = $state(false);
  let readErr = $state<string | null>(null);
  let readFor = "";
  let readAt = 0;
  let reading = false;
  let readAgain = false;
  let readLater: ReturnType<typeof setTimeout> | null = null;

  async function readTail(): Promise<void> {
    const id = untrack(() => h.a?.id);
    const run = untrack(() => h.detail.runId);
    if (!id || !untrack(() => h.a?.conversationId)) return;
    if (reading) {
      readAgain = true;
      return;
    }
    reading = true;
    readAt = Date.now();
    try {
      const page = await workerTranscript(run, id, null, LYRIC_PAGE);
      if (!alive || untrack(() => h.a?.id) !== id) return;
      h.items = mergeTail(readFor === id ? untrack(() => h.items) : [], page.items ?? []);
      readFor = id;
      older = page.cursor !== null && page.cursor !== undefined;
      readErr = null;
    } catch (e) {
      if (alive && untrack(() => h.a?.id) === id) readErr = orchReasonText(String(e), t);
    } finally {
      reading = false;
      if (readAgain) {
        readAgain = false;
        schedule();
      }
    }
  }

  function schedule(): void {
    if (!alive || readLater !== null) return;
    const wait = Math.max(500, 1500 - (Date.now() - readAt));
    readLater = setTimeout(() => {
      readLater = null;
      void readTail();
    }, wait);
  }

  // 판을 다시 읽으면 `a` 는 새 객체다 — id 값이 바뀔 때만 다시 읽는다.
  const aid = $derived(h.a?.id ?? "");
  $effect(() => {
    void aid;
    untrack(() => {
      h.items = [];
      readFor = "";
      older = false;
      readErr = null;
      if (h.visible) void readTail();
    });
  });

  const signal = $derived.by(() => {
    const a = h.a;
    if (!a) return "";
    const turns = a.turns ?? [];
    const last = turns.length > 0 ? turns[turns.length - 1] : null;
    return [
      a.conversationId ?? "",
      turns.length,
      last?.outcome ?? "",
      last?.tools ?? 0,
      last?.lastTool ?? "",
      h.detail.transcripts?.[a.id]?.lastGrowthAt ?? 0,
      h.activity[a.id]?.lastGrowthAt ?? 0,
      (h.detail.reports ?? []).length,
    ].join("|");
  });
  let seenSignal = "";
  $effect(() => {
    const s = signal;
    if (!h.visible) return;
    untrack(() => {
      if (s === seenSignal) return;
      const first = seenSignal === "";
      seenSignal = s;
      // 첫 값은 위 효과가 이미 읽는다 — 바뀔 때만.
      if (!first) schedule();
    });
  });

  let wasVisible = untrack(() => h.visible);
  $effect(() => {
    const v = h.visible;
    untrack(() => {
      if (v && !wasVisible) void readTail();
      wasVisible = v;
    });
  });

  $effect(() => () => {
    alive = false;
    if (readLater !== null) clearTimeout(readLater);
    readLater = null;
  });

  return {
    get older() {
      return older;
    },
    get readErr() {
      return readErr;
    },
  };
}
