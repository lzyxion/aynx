// 채팅 타일 화면의 순수 판정 — 머리줄 제목 · 모델 칩 · 메뉴 줄 · 턴이 끝난 뒤 기록에 없는 부분 답 · 기록이 숨기는 `/` 명령 끼우기.

import type { TranscriptItem } from "$lib/context";
import type { ConversationList } from "$lib/agent-sessions";
import type { LiveEntry, LiveState } from "$lib/side-chat-live";
import { sentMatches } from "$lib/pane/composer-keys";
import { effortLabel, modelLabel } from "$lib/model-order";
import { t } from "$lib/i18n/i18n.svelte.js";
import { mergeSeen, type ChatTileCliDefault } from "./spec";

export { cliDefaultOf, type ChatTileCliDefault } from "./spec";

// ── 머리줄 제목 ──

/** 목록 제목과 같은 상한(Rust `TITLE_MAX_CHARS`) */
const TITLE_MAX = 80;

/** 기록 최신 쪽이 실은 제목 — 받은 그 대화 id 의 것 */
export interface ChatTilePageTitle {
  conv: string;
  title: string | null;
  /** 그 쪽에 항목이 하나도 없었다(아직 첫 말 전) */
  empty: boolean;
}

/** 앱이 사람 자리에 넣은 고정 글(서버 `agent_sessions::app_fixed` 와 같은 머리) — 어디에서도 제목이 되지 않는다 */
const APP_FIXED_HEADS = ["[Aynx producer brief", "[Aynx app notice"];
export function appFixedText(text: string): boolean {
  const t = text.trimStart();
  return APP_FIXED_HEADS.some((h) => t.startsWith(h));
}

/**
 * 떠 있는 동안의 첫 사람 말 — 목록의 첫 말과 같은 다듬기(공백 한 칸 · 태그처럼 보이는 첫 토막에서 자르기 · 80자).
 * 받아들여진 말만 · `/` 명령 · 주입 글(`<…>` · AGENTS.md) · 앱 고정 글은 제목이 아니다.
 */
export function livePromptTitle(entries: readonly LiveEntry[]): string | null {
  for (const e of entries) {
    if (e.kind !== "user" || !e.accepted || e.failed) continue;
    const raw = e.text.trimStart();
    if (raw === "" || raw.startsWith("/") || raw.startsWith("<") || raw.startsWith("# AGENTS") || appFixedText(raw)) continue;
    const tag = raw.search(/<[A-Za-z_]/);
    const joined = (tag >= 0 ? raw.slice(0, tag) : raw).split(/\s+/).filter(Boolean).join(" ");
    if (joined === "") continue;
    const chars = Array.from(joined);
    return chars.length <= TITLE_MAX ? joined : `${chars.slice(0, TITLE_MAX).join("").trimEnd()}…`;
  }
  return null;
}

/**
 * 머리줄 제목 — 목록의 제목(이름 바꾸기가 곧바로 보인다) → 기록 최신 쪽의 같은 규칙 제목(지금 대화 id 의 것만) →
 * 떠 있는 동안의 첫 사람 말(기록을 아직 못 받았거나 빈 대화였을 때만 — 이어 간 대화의 나중 말을 첫 말로 내세우지 않는다) →
 * 앨범 대화면 앨범 이름(`album` — 서버가 갈라 온 대화의 제목을 모를 때) → 목록의 대체 글. 모르면 null(이름 자리는 CLI 이름).
 */
export function chatTileTitle(o: {
  conv: string | null;
  listed: { title: string; fallback: boolean } | null;
  page: ChatTilePageTitle | null;
  entries: readonly LiveEntry[];
  album?: string | null;
}): string | null {
  const listed = o.listed && o.listed.title.trim() !== "" ? o.listed : null;
  if (listed && !listed.fallback) return listed.title.trim();
  const page = o.conv !== null && o.page?.conv === o.conv ? o.page : null;
  const fromPage = page?.title?.trim();
  if (fromPage) return fromPage;
  if (o.album?.trim()) return o.album.trim();
  if (!page || page.empty) {
    const live = livePromptTitle(o.entries);
    if (live) return live;
  }
  return listed ? listed.title.trim() : null;
}

/** 읽어 둔 대화 목록에서 그 대화 줄의 제목 — 터미널 AI 타일의 연결 표는 id 를 소문자로 적는다 */
export function listedTitleOf(
  list: ConversationList | null,
  agent: string,
  id: string | null,
): { title: string; fallback: boolean } | null {
  if (!id || !list) return null;
  const want = id.toLowerCase();
  for (const s of [...list.groups.flatMap((g) => g.sessions), ...list.others]) {
    if (s.agent === agent && s.id.toLowerCase() === want) return { title: s.title, fallback: s.titleSource === "fallback" };
  }
  return null;
}

/** 칩이 보일 CLI 기본 — 이 프로세스가 알린 값 ?? 타일이 기억한 값(`seen`). 산 값의 강도를 모르면 같은 모델의 기억한 강도로 */
export function shownCliDefault(live: ChatTileCliDefault | null, seen: ChatTileCliDefault | null): ChatTileCliDefault | null {
  return live ? mergeSeen(seen, live) : seen;
}

export interface ModelChipText {
  label: string;
  /** 참 = 고르지 않은 CLI 기본의 실제 이름 — 흐린 글 */
  dimLabel: boolean;
  /** 강도를 고르지 않았을 때 막대를 흐리게 채울 CLI 기본 강도 */
  dimEffort: string | null;
  /** 메뉴의 Default 줄에 덧붙일 실제 이름 */
  modelHint: string | null;
  /** 강도 Default 고리에 덧붙일 CLI 기본 강도(낱말 — 목록에 있을 때만) */
  defaultEffort: string | null;
  title: string;
}

/**
 * 칩 글 · 막대 · 이름표 — 고른 값은 그대로, 고르지 않았으면 CLI 가 알린 실제 값 ?? 타일이 기억한 값(흐리게), 둘 다 모르면 Default.
 * `pick` 이 있으면 `cliDefault` 를 보지 않는다(서버도 지우지만 고른 직후의 사본이 남을 수 있다).
 * 고른 동안 Default 줄에는 기억한 모델을 붙인다 — 잠긴 줄(`defaultLocked`)에는 붙이지 않는다(되돌릴 수 없는 값을 약속하지 않는다).
 */
export function chatTileModelChip(o: {
  agent: string;
  pick: string;
  effort: string;
  levels: readonly string[];
  cliDefault: ChatTileCliDefault | null;
  seen?: ChatTileCliDefault | null;
  defaultLocked?: boolean;
  tierName: string | null;
}): ModelChipText {
  const seen = o.seen ?? null;
  const d = o.pick === "" ? shownCliDefault(o.cliDefault, seen) : null;
  const known = d?.effort && o.levels.includes(d.effort) ? d.effort : null;
  const dimEffort = o.effort === "" ? known : null;
  const cliDefault = (v: string) => t("pane.chatTile.cliDefault", { v });
  const modelPart = o.pick ? modelLabel(o.pick) : d ? cliDefault(modelLabel(d.model)) : t("app.chatDock.cliDefault");
  const effortPart = o.effort ? effortLabel(o.effort) : dimEffort ? cliDefault(effortLabel(dimEffort)) : t("app.chatDock.effort.default");
  const effortChip = o.levels.length > 0 ? ` · ${t("app.chatDock.effort.chip", { e: effortPart })}` : "";
  const tierChip = o.tierName ? ` · ${t("pane.chatTile.tier.chip", { name: o.tierName })}` : "";
  return {
    label: o.pick ? modelLabel(o.pick) : d ? modelLabel(d.model) : t("app.chatDock.cliDefault"),
    dimLabel: d !== null,
    dimEffort,
    modelHint: d ? modelLabel(d.model) : seen && !o.defaultLocked ? modelLabel(seen.model) : null,
    defaultEffort: known,
    title: `${o.agent} · ${modelPart}${effortChip}${tierChip}`,
  };
}

/**
 * 메뉴의 Default 줄을 잠글지 — Default 는 "이 대화가 처음 쓰던 모델로 되돌리기" 라, 고른 모델이 있고 · 프로세스나 이어 갈 대화가 있는데 ·
 * 서버가 처음 모델을 모르면 되돌릴 수 없다(서버 `[default-unknown]`). 띄운 적 없는 새 대화는 값만 비우니 잠그지 않는다.
 */
export function chatTileDefaultLocked(o: { pick: string; defaultKnown: boolean; alive: boolean; conversation: boolean }): boolean {
  return o.pick !== "" && !o.defaultKnown && (o.alive || o.conversation);
}

/** 끊긴 턴에서 사람이 본 것 — 그 턴의 보낸 말(사람 글 없이 선 턴은 null)과 흘러나온 에이전트 글 */
export interface ChatTilePartial {
  userText: string | null;
  texts: string[];
  /** 턴이 끊겨 끝난 때(이 PC 시계) — 기록의 끊김 표식이 이 즈음에 적힌다 */
  at: number;
  /** 턴이 선 때 — 모르면(다시 붙은 뒤) null */
  start: number | null;
}

/** Claude `initialize` 의 `default` 는 맨 위 "CLI 기본"(빈 값) 줄과 같은 뜻 — 그 값을 고른 대화가 아니면 한 줄만 둔다 */
export function dropDefaultAlias(list: readonly string[], pick: string): string[] {
  return list.filter((m) => m !== "default" || pick === "default");
}

function sameText(a: string, b: string | null): boolean {
  return b !== null && a.trim() === b.trim();
}

/** 끊김 표식은 끊긴 그때 적힌다 — 표식과 끊긴 때의 차이가 이 안이어야 그 턴의 것이다 */
export const PARTIAL_SLACK_MS = 10_000;

/**
 * 끊긴 턴의 부분 답을 기록 쪽에 다시 끼운다 — Codex 롤아웃은 끊긴 턴의 흘러나온 글을 적지 않아, 걷기 뒤 "중단함" 만 남았다.
 * 부분 답 하나는 한 턴에만 — 끊긴 때(`at`)에 가장 가까운 끊김 표식 하나에 붙고, 그 표식의 턴이 보낸 말과 맞지 않으면 버린다(다른 턴에 붙이지 않는다).
 * 그 턴에 같은 글이 이미 있으면(Claude) 넣지 않는다. 받은 배열은 그대로 둔다.
 */
export function withPartials(items: readonly TranscriptItem[], partials: readonly ChatTilePartial[]): TranscriptItem[] {
  const out = items.slice();
  if (partials.length === 0) return out;
  const used = new Set<TranscriptItem>();
  for (const part of [...partials].sort((a, b) => a.at - b.at)) {
    let mark = -1;
    let best = Infinity;
    for (let i = 0; i < out.length; i++) {
      const it = out[i];
      if (it.role !== "interrupted" || it.at === null || used.has(it)) continue;
      if (part.start !== null && it.at < part.start - PARTIAL_SLACK_MS) continue;
      const d = Math.abs(it.at - part.at);
      if (d <= PARTIAL_SLACK_MS && d < best) {
        best = d;
        mark = i;
      }
    }
    if (mark < 0) continue;
    used.add(out[mark]);
    // 그 턴 = 앞 사람 말(또는 앞 끊김 표식) 다음부터 표식까지
    let b = mark - 1;
    while (b >= 0 && out[b].role !== "user" && out[b].role !== "interrupted") b--;
    if (part.userText !== null && (b < 0 || out[b].role !== "user" || !sentMatches(part.userText, out[b].text))) continue;
    const have = out
      .slice(b + 1, mark)
      .filter((x) => x.role === "assistant")
      .map((x) => x.text);
    const missing = part.texts.filter((t) => !have.some((h) => sameText(t, h)));
    if (missing.length === 0) continue;
    const at = out[mark].at;
    out.splice(mark, 0, ...missing.map((text): TranscriptItem => ({ role: "assistant", text, truncated: false, images: 0, tool: null, at })));
  }
  return out;
}

/** 사람이 보낸 `/` 명령의 턴 — 기록 읽기는 로컬 명령의 표식(사람 말 · 출력)을 숨긴다 */
export interface ChatTileLocal {
  userText: string;
  /** 그 턴에 흘러나온 글 — 기록에 있는 것(모델 답)은 끼울 때 뺀다 */
  texts: string[];
  /** 보낸 때(이 PC 시계) — 기록 항목의 `at` 과 같은 시계로 자리를 찾는다 */
  at: number;
}

/** 턴 끝 직전 상태에서 — 이 턴의 사람 말이 `/` 로 시작할 때만(도구가 낀 턴 · 글 없는 턴도) */
export function localCommandOf(s: LiveState, at: number): ChatTileLocal | null {
  let u = -1;
  for (let i = s.entries.length - 1; i >= 0; i--) {
    if (s.entries[i].kind === "user") {
      u = i;
      break;
    }
  }
  const user = u >= 0 ? s.entries[u] : null;
  if (!user || user.kind !== "user" || user.failed || user.n < s.endedAt || !user.text.trim().startsWith("/")) return null;
  const texts = s.entries.slice(u + 1).flatMap((e) => (e.kind === "text" && e.text.trim() !== "" ? [e.text] : []));
  return { userText: user.text, texts, at };
}

/** 기록의 사람 말 줄은 CLI 가 받은 뒤에 적힌다 — 보낸 때보다 조금 이른 시계 차이까지 같은 턴으로 본다 */
const LOCAL_SLACK_MS = 1_000;

/**
 * 기록이 숨긴 `/` 명령의 사람 말 · 출력을 보낸 때(`at`) 자리에 끼운다 — 걷기 뒤에도 사라지지 않게. 기록에서 짓지 않는다(타일이 떠 있는 동안만).
 * 조각마다 따진다: 보낸 뒤 첫 사람 말 줄이 같은 말이면(기록이 돌려준 사람 말) 말은 넣지 않고 그 줄 뒤에 기록에 없는 출력만 끼운다.
 * 그 턴의 기록에 이미 있는 글(모델 답)은 넣지 않고 본 순서대로 사이에 끼운다.
 * 쪽 경계에 걸리면: 뒤가 없으면 최신 쪽(`latest`) 끝에만, 앞이 없으면 가장 옛 쪽(`oldest`) 머리에만.
 */
export function withLocals(
  items: readonly TranscriptItem[],
  locals: readonly ChatTileLocal[],
  page: { latest: boolean; oldest: boolean },
): TranscriptItem[] {
  const out = items.slice();
  for (const l of locals) {
    const row = (role: "user" | "assistant", text: string): TranscriptItem => ({ role, text, truncated: false, images: 0, tool: null, at: l.at });
    // 받은 기록만 본다 — 앞서 끼운 로컬 명령(같은 `/context` 두 번)과 맞대지 않게
    const u = items.findIndex((x) => x.role === "user" && x.at !== null && x.at >= l.at - LOCAL_SLACK_MS);
    if (u >= 0 && sentMatches(l.userText, items[u].text)) {
      // 같은 글은 한 번만 — 기록이 돌려준 말 뒤에 이 턴의 출력만
      const once = l.texts.filter((t, i) => l.texts.findIndex((x) => sameText(x, t)) === i);
      mergeTurn(out, out.indexOf(items[u]), once, (t) => ({ ...row("assistant", t), at: items[u].at }));
      continue;
    }
    let k = out.findIndex((x) => x.at !== null && x.at > l.at);
    if (k < 0) {
      if (!page.latest) continue;
      k = out.length;
    } else if (k === 0 && !page.oldest) continue;
    out.splice(k, 0, row("user", l.userText));
    mergeTurn(out, k, l.texts, (t) => row("assistant", t));
  }
  return out;
}

/** 끝난 턴의 본 대화 도구 줄(본 차례) — 그 턴의 보낸 말과 함께 */
export interface ChatTileTurnTools {
  userText: string;
  tools: { name: string; item: string }[];
}

/** 턴 끝 직전 상태에서 — 이 턴의 보낸 말이 있고 이름 있는 도구 줄이 하나라도 있을 때만 */
export function turnToolsOf(s: LiveState): ChatTileTurnTools | null {
  let user: LiveEntry | null = null;
  for (let i = s.entries.length - 1; i >= 0; i--) {
    if (s.entries[i].kind === "user") {
      user = s.entries[i];
      break;
    }
  }
  if (!user || user.kind !== "user" || user.failed || user.n < s.endedAt) return null;
  const from = user.n;
  const tools = s.entries.flatMap((e) => (e.kind === "tool" && e.n > from && e.name !== "" ? [{ name: e.name, item: e.item }] : []));
  return tools.length > 0 ? { userText: user.text, tools } : null;
}

const AGY_TOOL_ID = /^agy-\d+-\d+$/;

/**
 * agy 기록의 도구 id(`agy-<step>-<n>`)는 앱이 짓는 값이라 살아 있을 때의 ACP 호출 id 와 다르다 — 턴 끝에 본 호출 id 로 되돌려
 * 도구 줄과 작업(`TaskView.item`)이 다시 이어지게 한다. 최신 쪽(`latest`)만 · 턴마다 보낸 말이 맞는 가장 가까운 사람 말 턴에서,
 * 이름 있는 도구 줄이 모두 `agy-` id 이고 이름 차례가 꼭 같을 때만 바꾼다(틀리게 잇느니 잇지 않는다).
 */
export function withToolIds(items: readonly TranscriptItem[], turns: readonly ChatTileTurnTools[], page: { latest: boolean }): TranscriptItem[] {
  if (!page.latest || turns.length === 0) return items.slice();
  const out = items.slice();
  let end = out.length;
  for (let r = turns.length - 1; r >= 0 && end > 0; r--) {
    const turn = turns[r];
    let u = -1;
    for (let i = end - 1; i >= 0; i--) {
      if (out[i].role === "user" && sentMatches(turn.userText, out[i].text)) {
        u = i;
        break;
      }
    }
    if (u < 0) continue;
    end = u;
    let stop = out.findIndex((x, i) => i > u && x.role === "user");
    if (stop < 0) stop = out.length;
    const at: number[] = [];
    for (let i = u + 1; i < stop; i++) {
      const tool = out[i].tool;
      if (out[i].role === "tool" && tool && tool.name !== "") at.push(i);
    }
    if (at.length !== turn.tools.length) continue;
    const ok = at.every((i, k) => {
      const tool = out[i].tool!;
      return AGY_TOOL_ID.test(tool.id ?? "") && tool.name === turn.tools[k].name;
    });
    if (!ok) continue;
    at.forEach((i, k) => {
      out[i] = { ...out[i], tool: { ...out[i].tool!, id: turn.tools[k].item } };
    });
  }
  return out;
}

/** `k` 의 사람 말 턴(다음 사람 말 전까지)과 본 순서대로 맞춰 — 기록에 있는 글은 건너뛰고 없는 글만 그 자리에 */
function mergeTurn(out: TranscriptItem[], k: number, texts: readonly string[], make: (t: string) => TranscriptItem): void {
  let end = out.findIndex((x, i) => i > k && x.role === "user");
  if (end < 0) end = out.length;
  let pos = k + 1;
  for (const t of texts) {
    let j = -1;
    for (let i = pos; i < end; i++) {
      if (out[i].role === "assistant" && sameText(t, out[i].text)) {
        j = i;
        break;
      }
    }
    if (j >= 0) pos = j + 1;
    else {
      out.splice(pos, 0, make(t));
      pos += 1;
      end += 1;
    }
  }
}

// ── 계획 · 늘 허용 흔적 — 타일이 떠 있는 동안 ──

/** 사람이 답한 Claude 계획 — 그때 카드에 보인 글 · 결과(이 창에서 친 고칠 점) */
export interface ChatTilePlanDone {
  /** 답이 닿은 때(이 PC 시계) */
  at: number;
  plan: string;
  file: string | null;
  outcome: "approved" | "kept" | "cancelled";
  feedback: string | null;
}

/** 요청 하나보다 넓게 바뀐 결정(이 대화에서 늘 허용)의 흔적 — 기록에는 남지 않는다 */
export interface ChatTileSessionTrace {
  requestId: string;
  at: number;
  allow: { kind: string; detail: string };
}

/** 기록 쪽에서 계획 덩어리로 그릴 줄 */
export function isPlanRow(it: TranscriptItem): boolean {
  if (!it.plan) return false;
  return it.role === "assistant" ? (it.text ?? "").trim() !== "" : it.role === "tool" && it.tool?.name === "ExitPlanMode";
}

/**
 * 기록의 Claude 계획 줄에 사람이 실제로 본 글 · 결과를 얹는다 — 기록은 본문을 모를 수 있다(본문 없음 = 경로 · 결과만).
 * 답한 때보다 늦지 않은 마지막 계획 줄 가운데 그 사이 사람 말이 없는 것만 맞춘다. 받은 배열은 그대로 둔다.
 */
export function withPlans(items: readonly TranscriptItem[], done: readonly ChatTilePlanDone[]): TranscriptItem[] {
  const out = items.slice();
  if (done.length === 0) return out;
  const used = new Set<number>();
  for (const p of [...done].sort((a, b) => a.at - b.at)) {
    let hit = -1;
    for (let i = out.length - 1; i >= 0; i--) {
      const it = out[i];
      if (it.at !== null && it.at > p.at) continue;
      if (it.role === "user") break;
      if (it.role === "tool" && it.tool?.name === "ExitPlanMode" && it.plan && !used.has(i)) {
        hit = i;
        break;
      }
    }
    if (hit < 0) continue;
    used.add(hit);
    const old = out[hit].plan ?? {};
    out[hit] = {
      ...out[hit],
      plan: {
        ...old,
        body: p.plan,
        bodyTruncated: false,
        file: p.file ?? old.file,
        outcome: p.outcome === "cancelled" ? old.outcome : p.outcome,
        feedback: p.feedback ?? old.feedback,
      },
    };
  }
  return out;
}
