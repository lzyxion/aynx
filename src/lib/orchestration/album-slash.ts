// 채팅 타일 `/swarm` 입력의 순수 층 — 글 쪼개기 · 멘션 후보 · 이유 코드 → 문구 열쇠. 값 import 없음.
// 멘션은 줄 머리나 빈칸 뒤의 `@` 만 본다(`a@b` 는 글이다). 아는 이름은 긴 것부터 대소문자 무시로 잡고,
// 모르는 `@낱말` 도 멘션으로 넘긴다 — 판정은 서버(`[unknown-artist]`)가 한다.

import type { Key } from "$lib/i18n/keys";

const HEAD_RE = /^\s*\/swarm(?=\s|$)/i;

/** 입력 칸 글이 `/swarm` 명령인가 — 이름 뒤에 빈칸이 있거나 글 끝 */
export function albumTyping(value: string): boolean {
  return HEAD_RE.test(value);
}

/** `/swarm` 을 다 치면 빈칸 전부터 멘션 칩 바를 연다(`/sw` 까지는 `/` 메뉴가 쥔다) */
export function albumMentionMode(value: string): boolean {
  return HEAD_RE.test(value);
}

interface Mention {
  start: number;
  end: number;
  name: string;
  known: boolean;
}

const low = (s: string) => s.toLowerCase();
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

function scanMentions(body: string, names: readonly string[]): Mention[] {
  const sorted = [...new Set(names.filter((n) => n.trim() !== ""))].sort((a, b) => b.length - a.length);
  const out: Mention[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "@" || !isSpace(i === 0 ? undefined : body[i - 1])) continue;
    const rest = body.slice(i + 1);
    const hit = sorted.find((n) => low(rest.slice(0, n.length)) === low(n) && isSpace(rest[n.length]));
    if (hit) {
      out.push({ start: i, end: i + 1 + hit.length, name: hit, known: true });
      i += hit.length;
      continue;
    }
    const m = /^\S+/.exec(rest);
    if (!m) continue;
    out.push({ start: i, end: i + 1 + m[0].length, name: m[0], known: false });
    i += m[0].length;
  }
  return out;
}

export interface AlbumSlash {
  goal: string;
  /** 고른 순서 · 겹침 없음(대소문자 무시) — 아는 이름은 목록의 글자 그대로 */
  mentions: string[];
}

/** `/swarm` 과 `@이름` 들을 뗀 목표 — 빈칸은 한 칸으로 */
export function parseAlbumSlash(text: string, names: readonly string[]): AlbumSlash {
  const body = text.replace(HEAD_RE, "");
  const found = scanMentions(body, names);
  const mentions: string[] = [];
  for (const m of found) if (!mentions.some((x) => low(x) === low(m.name))) mentions.push(m.name);
  let goal = "";
  let at = 0;
  for (const m of found) {
    goal += body.slice(at, m.start);
    at = m.end;
  }
  goal += body.slice(at);
  return { goal: goal.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim(), mentions };
}

/** 글에 이미 멘션한 아는 이름(칩을 고른 색으로) */
export function mentionedNames(text: string, names: readonly string[]): string[] {
  if (!albumTyping(text)) return [];
  return parseAlbumSlash(text, names).mentions.filter((m) => names.includes(m));
}

/**
 * 칩 누름 — 없으면 `/swarm ` 과 앞선 멘션들 뒤에 `@이름 ` 을 넣고, 이미 있으면 그 멘션을 뗀다.
 * 커서 자리는 돌려주지 않는다(부르는 쪽이 글 끝으로).
 */
export function toggleMention(text: string, name: string, names: readonly string[]): string {
  const head = HEAD_RE.exec(text);
  if (!head) return text;
  const prefix = head[0];
  const body = text.slice(prefix.length);
  const found = scanMentions(body, names);
  const mine = found.filter((m) => low(m.name) === low(name));
  if (mine.length > 0) {
    let out = "";
    let at = 0;
    for (const m of mine) {
      out += body.slice(at, m.start);
      at = m.end;
      // 뒤따르는 빈칸 하나도 함께 뗀다
      if (body[at] === " ") at += 1;
    }
    out += body.slice(at);
    return `${prefix}${out}`;
  }
  // 앞선 멘션 줄(빈칸 · 멘션만 이어진 머리) 끝
  let insertAt = 0;
  const lead = /^\s*/.exec(body)?.[0].length ?? 0;
  insertAt = lead;
  for (const m of found) {
    if (m.start !== insertAt) break;
    insertAt = m.end;
    while (body[insertAt] === " ") insertAt += 1;
  }
  const before = body.slice(0, insertAt);
  const after = body.slice(insertAt);
  const gap = before === "" || /\s$/.test(before) ? "" : " ";
  return `${prefix}${before === "" ? " " : before}${gap}@${name} ${after.replace(/^ +/, "")}`;
}

/** 서버 이유 코드 — 타일 `/swarm` 이 받는 것. 나머지는 `unknown` 문구에 서버 글을 싣는다 */
export const TILE_ALBUM_FAILURES = [
  "remote-not-supported",
  "cli-not-supported",
  "tile-busy",
  "tile-moving",
  "plan-mode",
  "read-only-mode",
  "unknown-artist",
  "ambiguous-artist",
  "no-usable-artist",
  "no-cli-installed",
  "not-a-repo",
  "conversation-in-use",
  "unavailable",
  "too-many-runs",
  "agy-agent-not-applied",
  "agy-producer-unsupported",
  "agy-untested-version",
  "agy-fork-unsupported",
  "branch-pending",
] as const;
export type TileAlbumFailure = (typeof TILE_ALBUM_FAILURES)[number];

/** `"[code] message"` → 문구 열쇠 · 멘션 이름 같은 인자는 `message` 에서 */
export function tileAlbumFailure(error: unknown): { key: Key; code: string | null; detail: string } {
  const text = error instanceof Error ? error.message : String(error);
  const m = /\[([a-z:-]+)\]\s*(.*)$/s.exec(text);
  const code = m?.[1] ?? null;
  const detail = (m?.[2] ?? "").trim();
  const word = TILE_ALBUM_FAILURES.find((w) => w === code);
  if (word) return { key: `orch.inTile.fail.${word}` as Key, code, detail };
  return { key: "orch.inTile.fail.unknown" as Key, code, detail: detail || text };
}

/** 기본 워커 이름 — 화면 언어로(서버는 설치 조합이 고른 둘만 쓴다) */
export function seedNames(tr: (k: Key) => string): { implClaude: string; implCodex: string; reviewClaude: string; reviewCodex: string } {
  return {
    implClaude: tr("orch.inTile.seed.implClaude" as Key),
    implCodex: tr("orch.inTile.seed.implCodex" as Key),
    reviewClaude: tr("orch.inTile.seed.reviewClaude" as Key),
    reviewCodex: tr("orch.inTile.seed.reviewCodex" as Key),
  };
}
