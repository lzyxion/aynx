// 터미널 AI 타일의 머리줄 대화 제목 — 규칙은 채팅 타일과 한 함수(`chatTileTitle`).
// 읽는 때는 로컬 · 원격 한 판정(`titleRead` — 연결 · 세션 · 멈춤 · 턴 시작). 로컬은 기록 한 항목만 읽어 제목만 쥐고, 원격(SSH)은 제목 명령 하나를 부른다.
// 컴포넌트 초기화 중에 불러야 한다(`$effect` · `$derived` 를 만든다).

import { untrack } from "svelte";
import { agentConversationTitleRemote, agentConversationTranscript } from "$lib/context";
import type { AgentLink } from "$lib/agent-sessions";
import { confirmRecordedConversation, conversationList } from "$lib/app/agent-sessions.svelte.js";
import { agentSignalsOf } from "$lib/app/agent-status.svelte.js";
import { chatTileTitle, listedTitleOf, type ChatTilePageTitle } from "$lib/chat-tile/chat-tile-view";
import { setPaneTools } from "$lib/pane/pane-tools.svelte.js";
import { titleRead, TITLE_RETRY_MS, turnRunning, type TitleReadKeys } from "$lib/pane/ai-tile-title-rule";

/** 로컬 연결의 세션 번호 칸 — 로컬 조회는 세션 번호를 쓰지 않는다 */
const LOCAL_SESSION = 0;

export function createAiTileTitle(o: {
  paneId: () => string;
  /** `aiTileTitleOn` */
  on: () => boolean;
  link: () => AgentLink | null;
  /** SSH 타일 — 원격 기록은 제목을 싣지 않아 제목 명령으로만 얻는다 */
  remote: () => boolean;
  /** 타일 세션 번호(원격 조회의 `id`) — `null` 이면 끊김 · 아직 안 붙음 */
  sessionId: () => number | null;
}): void {
  let page = $state<ChatTilePageTitle | null>(null);
  let seq = 0;

  async function latestLocal(link: AgentLink): Promise<string | undefined> {
    const s = ++seq;
    const conv = link.id;
    const p = await agentConversationTranscript(link.agent, conv, null, 1);
    // 늦게 온 옛 응답이 새 것을 덮지 않게 — 다른 대화의 것은 `chatTileTitle` 이 id 로 버린다
    if (s === seq) {
      page = { conv, title: p.title ?? null, empty: p.items.length === 0 };
      if (!page.empty) confirmRecordedConversation(o.paneId(), conv);
    }
    return p.title;
  }

  async function latestRemote(conv: string, read: () => Promise<string | null>): Promise<string | null> {
    const s = ++seq;
    const title = await read();
    if (s === seq) page = { conv, title, empty: false };
    return title;
  }

  // 글자 · 수 · 불리언 열쇠 — 신호 객체는 훅 신호마다 통째로 바뀐다. 시작 시각은 도구 신호마다 바뀌어 "도는 중인가" 만 본다
  const linkKey = $derived.by(() => {
    const l = o.link();
    return l ? `${l.agent}\u0000${l.id}` : null;
  });
  const running = $derived(turnRunning(agentSignalsOf(o.paneId())));
  const stopAt = $derived(agentSignalsOf(o.paneId())?.signalStopAt ?? null);

  /** 첫 말 전에는 턴이 도는 동안만 횟수가 묶인 다시 읽기 */
  function retrying(paneId: string, read: () => Promise<string | null | undefined>): () => void {
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = async (n: number): Promise<void> => {
      try {
        if (await read()) return;
      } catch {
        // 첫 말 전에는 기록 파일이 없다 — 오류가 아니라 아직 없음(원격의 끊김 · 실패도 머리줄은 그대로 둔다)
      }
      if (dead || n >= TITLE_RETRY_MS.length || !turnRunning(agentSignalsOf(paneId))) return;
      timer = setTimeout(() => void attempt(n + 1), TITLE_RETRY_MS[n]);
    };
    void attempt(0);
    return () => {
      dead = true;
      if (timer !== null) clearTimeout(timer);
    };
  }

  // 열쇠가 바뀐 까닭을 보고 읽을지 정한다(`titleRead`). 로컬은 세션 번호를 조회에 쓰지 않아 고정값이다
  let seen: TitleReadKeys | null = null;
  $effect(() => {
    if (!o.on()) {
      seen = null;
      return;
    }
    const remote = o.remote();
    const next: TitleReadKeys = { link: linkKey, sessionId: remote ? o.sessionId() : LOCAL_SESSION, running, stopAt };
    const prev = seen;
    seen = next;
    const l = untrack(o.link);
    if (!l || next.sessionId === null) return;
    const known = untrack(() => page !== null && page.conv === l.id && !!page.title);
    if (!titleRead(prev, next, known)) return;
    const paneId = untrack(o.paneId);
    if (remote) {
      const sid = next.sessionId;
      return retrying(paneId, () => latestRemote(l.id, () => agentConversationTitleRemote(sid, l.agent, l.id)));
    }
    // 한 항목이 가장 가벼운 조회다(Rust 가 1~200 으로 묶는다) — 항목은 버리고 제목만
    return retrying(paneId, () => latestLocal(l));
  });

  const title = $derived.by(() => {
    if (!o.on()) return null;
    const l = o.link();
    if (!l) return null;
    if (o.remote()) {
      // 원격 대화 목록 저장소는 읽지 않는다(서버를 백그라운드로 훑지 않는다) — 명령의 답만
      if (o.sessionId() === null) return null;
      return chatTileTitle({ conv: l.id, listed: null, page, entries: [] });
    }
    return chatTileTitle({ conv: l.id, listed: listedTitleOf(conversationList(), l.agent, l.id), page, entries: [] });
  });

  // 대상이 아니면 맡기지 않는다 — 머리줄은 타일 이름으로 돌아간다
  $effect(() => {
    if (!o.on()) return;
    return setPaneTools(o.paneId(), { name: () => title });
  });
}
