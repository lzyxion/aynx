import type { TranscriptItem, TranscriptLink, TranscriptPicture, TranscriptTool } from "$lib/context";

/**
 * 기록 보기의 순수 층 — 도구 한 줄 · 따라가기 겹침 · 지금 턴 꼬리 · 키 판정.
 * 에이전트 말은 구조만 읽고 HTML 을 만들지 않는다 — `{@html}` 이 없어 본문의 `<script>` · `<img onerror>` 는 글자 그대로 보인다(파서는 `$lib/markdown`).
 */

// 예전 이름으로도 부를 수 있게 다시 내보낸다
export { parseInline, parseMarkdown } from "$lib/markdown";
export type { MdBlock, MdInline } from "$lib/markdown";

/** 이름이 없으면 `null`(= 호출을 못 만난 결과) */
export function toolHeadline(tool: TranscriptTool): { name: string | null; summary: string } {
  return { name: tool.name.trim() === "" ? null : mcpToolLabel(tool.name), summary: tool.summary };
}

/** `mcp__<서버>__<도구>` 를 첫 `__` 에서 가른다 — 꼴이 아니면 `null` */
export function mcpToolParts(name: string): { server: string; tool: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? { server: m[1], tool: m[2] } : null;
}

export function mcpToolLabel(name: string): string {
  const p = mcpToolParts(name);
  return p ? `${p.server} · ${p.tool}` : name;
}

/** 거절됨(권한에서 막혀 돌지 않았다)이 실패보다 앞선다 */
export function toolFlag(tool: TranscriptTool): "denied" | "error" | null {
  if (tool.denied) return "denied";
  return tool.error ? "error" : null;
}

/** 사람 말 위의 연결 칩들(타일마다 하나 · 연결 순서). 세션 id 는 없다 — Rust 가 싣지 않는다 */
export function linkChips(
  link: TranscriptLink | null | undefined,
): { key: "board.viewer.link" | "board.viewer.link.bare" | "board.viewer.unlinked"; label: string }[] {
  if (!link) return [];
  if (link.unlinked) return [{ key: "board.viewer.unlinked", label: "" }];
  const labels = Array.isArray(link.labels) ? link.labels : [];
  return labels.map((raw) => {
    const label = typeof raw === "string" ? raw.trim() : "";
    return label === "" ? { key: "board.viewer.link.bare" as const, label: "" } : { key: "board.viewer.link" as const, label };
  });
}

/** 항목은 그대로 — 화면이 붙인 열쇠도 따라간다 */
export function prependItems<T>(older: readonly T[], current: readonly T[]): T[] {
  return [...older, ...current];
}

/** 따라가기의 겹침 열쇠 — 도구의 결과 · 오류 표시는 보지 않는다(같은 호출이 처음엔 결과 없이, 다음엔 결과와 함께 온다) */
export function sameTranscriptItem(a: TranscriptItem, b: TranscriptItem): boolean {
  if (a.role !== b.role || a.at !== b.at || a.text !== b.text || a.images !== b.images) return false;
  if (a.tool === null || b.tool === null) return a.tool === b.tool;
  return a.tool.name === b.tool.name && a.tool.summary === b.tool.summary && a.tool.input === b.tool.input;
}

/** 쪽 경계의 고아 결과(호출이 쪽 밖) 몇 개를 건너뛴다 */
const MERGE_SKIP_MAX = 3;

/**
 * 지금 쥔 목록의 꼬리가 새 최신 쪽의 앞부분과 겹치는 자리 — 결과 = `current[0..at)` + `latest[skip..]`. 겹침이 없으면 `null`(최신 쪽으로 갈아 끼운다).
 * Rust 의 쪽은 바이트 커서로 끝에서 자르므로 항목에 고유 id 가 없다 — 내용으로 맞춘다.
 */
export function mergeLatestPage(
  current: readonly TranscriptItem[],
  latest: readonly TranscriptItem[],
): { at: number; skip: number } | null {
  if (current.length === 0) return { at: 0, skip: 0 };
  if (latest.length === 0) return null;
  for (let skip = 0; skip < Math.min(MERGE_SKIP_MAX + 1, latest.length); skip++) {
    // 가장 앞의 일치부터 = 가장 긴 겹침 — 뒤에서부터 찾으면 같은 글이 되풀이될 때 짧은 가짜 겹침에 걸려 항목이 겹쳐 선다
    for (let at = 0; at < current.length; at++) {
      if (!sameTranscriptItem(current[at], latest[skip])) continue;
      const tail = current.length - at;
      if (tail > latest.length - skip) continue;
      let ok = true;
      for (let i = 1; i < tail; i++) {
        if (!sameTranscriptItem(current[at + i], latest[skip + i])) {
          ok = false;
          break;
        }
      }
      if (ok) return { at, skip };
    }
  }
  return null;
}

/** 기록 사이에 끼우는 표지(기록에는 없는 줄) */
export interface TranscriptNote {
  key: string;
  /** ms — 이보다 늦지 않은 마지막 기록 줄 뒤에 선다 */
  at: number;
  /** 사람 말풍선 판에 담는다 */
  user?: boolean;
  /** 시각 있는 기록 줄이 하나도 없을 때(agy)의 자리 — 이 번째 줄 뒤 · -1 = 맨 위 · `null` = 받은 쪽에 자리가 없다(그리지 않는다) */
  slot?: (items: readonly TranscriptItem[]) => number | null;
}

/** MCP 줄의 사람 말(프로듀서 채팅의 Aynx 도구) — `null` 이면 서버 · 도구 이름 그대로. `doing` 은 도는 줄의 글 · `on` 이 거짓인 줄은 원어 그대로 */
export interface McpWords {
  server(server: string): string | null;
  tool(server: string, tool: string, input: string | null): string | null;
  doing?(server: string, tool: string, input: string | null): string | null;
  on?(item: TranscriptItem): boolean;
}

/**
 * 앞쪽이 더 있는데 아직 받지 않았으면(`more`) 그 앞쪽에 설 표지를 뺀다 — 두면 받은 쪽 맨 위에 쌓인다. 앞쪽을 받으면 제자리에 선다.
 * 시각 없는 기록(agy)은 `slot` 으로만 자리를 알 수 있다.
 */
export function notesInReach(items: readonly TranscriptItem[], notes: readonly TranscriptNote[], more: boolean): readonly TranscriptNote[] {
  if (!more || items.length === 0 || notes.length === 0) return notes;
  const from = items.find((x) => x.at !== null)?.at ?? null;
  if (from !== null) return notes.filter((n) => n.at >= from);
  return notes.filter((n) => (n.slot?.(items) ?? -1) >= 0);
}

/** 표지 자리 — `after` = 그 줄 열쇠 뒤 · `head` = 맨 위 · `tail` = 마지막 줄 뒤 */
export function placeNotes(
  shown: readonly { k: number; item: TranscriptItem }[],
  notes: readonly TranscriptNote[],
): { after: Map<number, string[]>; head: string[]; tail: string[] } {
  const after = new Map<number, string[]>();
  const head: string[] = [];
  const tail: string[] = [];
  if (notes.length === 0) return { after, head, tail };
  const last = shown.length > 0 ? shown[shown.length - 1].k : null;
  const timed = shown.some((x) => x.item.at !== null);
  let plain: TranscriptItem[] | null = null;
  for (const n of [...notes].sort((a, b) => a.at - b.at)) {
    let k: number | null = null;
    if (!timed && n.slot && shown.length > 0) {
      const i = n.slot((plain ??= shown.map((x) => x.item)));
      if (i === null) continue;
      k = i < 0 ? null : shown[Math.min(i, shown.length - 1)].k;
    } else {
      for (const x of shown) {
        const a = x.item.at;
        if (a === null) continue;
        if (a <= n.at) k = x.k;
        else break;
      }
    }
    if (k === null) (shown.length === 0 ? tail : head).push(n.key);
    else if (k === last) tail.push(n.key);
    else after.set(k, [...(after.get(k) ?? []), n.key]);
  }
  return { after, head, tail };
}

/** 끝의 도구 줄 묶음만 본다 — 뒤에 말이 이어졌으면 그 앞의 도구는 끝난 것으로 친다(결과 없이 끊긴 호출이 영영 돌지 않게) */
export function runningToolIndexes(items: readonly TranscriptItem[]): number[] {
  const out: number[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.role !== "tool" || it.tool === null) break;
    if (it.tool.output === null) out.push(i);
  }
  return out.reverse();
}

/** 작업(채팅 타일의 하위 에이전트 · 셸)이 실린 도구 줄 — 글은 부르는 쪽이 고른다(`TranscriptBody` 의 `toolTask`) */
export interface ToolTaskView {
  running: boolean;
  done: boolean;
  activity: string | null;
  stats: string | null;
  flag: { text: string; tone: "stopped" | "failed" } | null;
  /** 하위 에이전트의 모델 글(`title` = 원래 값). 모르면 `null` */
  model: { text: string; title: string } | null;
}

/** 기록 뒤에 붙는 지금 턴의 줄 — `item` 이 없으면 부르는 쪽의 카드(`liveCard(key)`) */
export interface LiveRow {
  key: string;
  item: TranscriptItem | null;
  spinning?: boolean;
  /** 보내고 아직 받지 않은 사람 말 */
  dim?: boolean;
  note?: string | null;
  /** 닫히지 않은 울타리는 다이어그램으로 그리지 않는다(`splitOpenFence`) */
  streaming?: boolean;
  /** 기록에 들기 전의 첨부 이름 */
  files?: readonly string[];
  /** 기록의 `upic` 과 같은 모양 */
  sentPics?: readonly { name: string; url: string }[];
  /** 채팅 타일 — 턴 중에 보내 아직 읽히지 않은 사람 말(흐린 말풍선 · 설명 글 없음). 값은 대기 상태 */
  waiting?: string;
  /** 대기 말풍선 아래의 [취소] — 서버가 쥔 글만 */
  cancel?: { label: string; aria: string; busy: boolean; touch: boolean; run: () => void } | null;
}

/**
 * 꼬리에 새 내용이 왔는가 — 새 줄이 섰거나 같은 마지막 줄의 글이 늘었을 때만.
 * 줄이 빠지는 것(답한 카드 · 턴이 끝나 기록으로 넘어간 줄)은 새 내용이 아니다.
 */
export function liveGrew(prev: LiveMark, next: LiveMark): boolean {
  for (const k of next.keys) if (!prev.keys.has(k)) return true;
  return next.last !== null && next.last === prev.last && next.len > prev.len;
}

export interface LiveMark {
  keys: ReadonlySet<string>;
  last: string | null;
  len: number;
}

export function liveMark(rows: readonly LiveRow[]): LiveMark {
  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  return { keys: new Set(rows.map((r) => r.key)), last: last?.key ?? null, len: last?.item?.text?.length ?? 0 };
}

/**
 * 턴이 도는 동안 받은 기록을 어디서 자를까(`null` = 자르지 않는다) — 그 쪽에는 이미 지금 턴의 앞부분이 들어 있어 꼬리와 겹친다.
 * 보낸 말이 있으면 기록의 마지막 사람 말이 그 글일 때만 그 말부터(앞 턴을 자르지 않는다), F5(`userText: null`)면 마지막 사람 말 뒤부터.
 * `earlier` = 같은 턴에 먼저 읽힌 사람 말(채팅 타일의 끼워 넣은 글 · 앞 → 뒤) — 기록 끝의 사람 말들이 그 차례와 맞으면 턴 첫 말부터 자른다.
 * 기록에 아직 적히지 않은 뒤쪽 말은 건너뛰고 맞춰 본다.
 */
export function liveCut(
  items: readonly TranscriptItem[],
  hold: { userText: string | null; earlier?: readonly string[] } | null,
  same: (sent: string, recorded: string | null) => boolean,
): number | null {
  if (!hold) return null;
  const users: number[] = [];
  for (let i = items.length - 1; i >= 0; i--) if (items[i].role === "user") users.push(i);
  if (users.length === 0) return null;
  if (hold.userText === null) return users[0] + 1;
  const turn = [...(hold.earlier ?? []), hold.userText];
  // 기록의 마지막 사람 말 = 턴의 m 번째 말 — 그 앞 말들이 기록에서도 바로 앞 사람 말들이면 턴 첫 말의 자리
  for (let m = turn.length - 1; m >= 0; m--) {
    if (m + 1 > users.length) continue;
    if (turn.slice(0, m + 1).every((t, k) => same(t, items[users[m - k]].text))) return users[m];
  }
  return null;
}

/** 수식 없는 `V`(물리 키 — 한글 자판의 ㅍ 도 같다) */
export const VIEW_KEY = "KeyV";

export function isViewKey(ev: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; isComposing?: boolean }): boolean {
  return ev.code === VIEW_KEY && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey && !ev.isComposing;
}

/** Claude Code 가 붙여넣기를 감싸 적는 `<pasted_content id>` 꼬리표를 걷는다 — 짝이 맞지 않는 꼬리표는 손대지 않는다 */
export function unwrapPasted(text: string): string {
  return text.replace(/<pasted_content id="([^"]*)">\r?\n?([\s\S]*?)\r?\n?<\/pasted_content id="\1">/g, "$2");
}

/** 답 턴의 앞뒤 사람 줄 — [여기서 분기]가 자를 자리를 고르는 재료 */
export interface AgentTurnEnd {
  /** 그 턴을 연 사람 줄 — 앞에 사람 줄이 없으면 null */
  opener: TranscriptItem | null;
  /** 다음 턴을 연 사람 줄 — 끝 턴이면 null */
  next: TranscriptItem | null;
}

export interface AgentTurn extends AgentTurnEnd {
  /** 복사할 글 — 에이전트 말 원문만 빈 줄로 */
  text: string;
  /** 연 사람 줄 ~ 그 턴의 마지막 기록 시각(권한 대기 포함) — 어느 쪽 시각이든 없으면(꼬리 줄 · 연 줄 없음) null */
  ms: number | null;
}

/** 턴마다 마지막 에이전트 줄 id → 그 턴(복사할 글 · 앞뒤 사람 줄). 끝 턴은 `lastDone` 일 때만 — 답을 쓰는 중이면 단추가 없다 */
export function agentTurns(seq: readonly { id: string; item: TranscriptItem }[], lastDone: boolean): Map<string, AgentTurn> {
  const out = new Map<string, AgentTurn>();
  let texts: string[] = [];
  let last: string | null = null;
  let opener: TranscriptItem | null = null;
  let endAt: number | null = null;
  const flush = (next: TranscriptItem | null) => {
    if (last !== null && texts.length > 0) {
      const from = opener?.at ?? null;
      const ms = from !== null && endAt !== null && endAt >= from ? endAt - from : null;
      out.set(last, { text: texts.join("\n\n"), opener, next, ms });
    }
    texts = [];
    last = null;
    endAt = null;
  };
  for (const { id, item } of seq) {
    if (item.role === "user") {
      flush(item);
      opener = item;
      continue;
    }
    last = id;
    if (item.at !== null && (endAt === null || item.at > endAt)) endAt = item.at;
    if (item.role === "assistant" && item.text && item.text.trim() !== "") texts.push(item.text.trim());
  }
  if (lastDone) flush(null);
  return out;
}

/** 그 대화 파일 안에서 하나 — 줄 시작 · 길이 · 차례 */
export function pictureKey(p: TranscriptPicture): string {
  return `${p.at}:${p.len}:${p.n}`;
}

/** "그림 N" 칩의 N — 자리가 없는 것과 자리는 있지만 못 읽은 것. `showing` 이 거짓이면 전부 칩이다 */
export function hiddenImageCount(item: TranscriptItem, showing: boolean, failed: (p: TranscriptPicture) => boolean): number {
  const pics = showing ? (item.pictures ?? []) : [];
  return Math.max(0, item.images - pics.length) + pics.filter(failed).length;
}

/** 맨 앞에 이어진 `[Image #N]` 자리표는 그 말의 그림이 모두 그려질 때(`drawn`)만 뗀다 — 가운데 자리표 · 사람이 쓴 닮은 글은 그대로 */
export function withoutImagePlaceholders(text: string, drawn: boolean): string {
  if (!drawn) return text;
  const m = /^(?:\[Image #\d+\](?: |$))+/.exec(text);
  return m ? text.slice(m[0].length) : text;
}

export function userPictures(items: Iterable<TranscriptItem>): TranscriptPicture[] {
  const out = new Map<string, TranscriptPicture>();
  for (const it of items) if (it.role === "user") for (const p of it.pictures ?? []) out.set(pictureKey(p), p);
  return [...out.values()];
}
