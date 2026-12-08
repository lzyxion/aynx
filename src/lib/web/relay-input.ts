// 원격 창에서 사람이 적은 포트 · 주소를 중계로 열 주소로 바꾸는 순수 조각 + 이 기기의 최근 목록.
// 마지막 판정은 늘 `relayTarget` 이다 — 여기서 URL 파서로 미리 걸러 내면 Rust 와 갈린다(`web/relay.ts` 머리말).

import { relayAuthority, relayTarget } from "$lib/web/relay";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type RelayInputReason = "empty" | "https" | "not-loopback" | "invalid";

export type RelayInput = { ok: true; url: string; label: string } | { ok: false; reason: RelayInputReason };

/** 사람이 읽는 대상 — `localhost:5173` · `localhost:8000/docs`(경로가 `/` 뿐이면 뺀다) */
export function relayLabel(url: string): string | null {
  const t = relayTarget(url);
  if (t === null) return null;
  return t.path === "/" ? relayAuthority(t) : `${relayAuthority(t)}${t.path}`;
}

function hostOf(rest: string): string {
  const m = /[/?#]/.exec(rest);
  const authority = rest.slice(0, m ? m.index : rest.length);
  if (authority.startsWith("[")) {
    const close = authority.indexOf("]");
    return close < 0 ? "" : authority.slice(0, close + 1);
  }
  const colon = authority.indexOf(":");
  return colon < 0 ? authority : authority.slice(0, colon);
}

/** `5173` · `:5173` · `5173/docs` = 메인 PC 의 localhost · 스킴이 없으면 `http://` 를 붙인다 */
export function parseRelayInput(raw: string): RelayInput {
  const s = raw.trim();
  if (s === "") return { ok: false, reason: "empty" };
  let url: string;
  const port = /^:?(\d+)([/?#].*)?$/.exec(s);
  if (port) {
    const tail = port[2] ?? "/";
    url = `http://localhost:${port[1]}${tail.startsWith("/") ? tail : `/${tail}`}`;
  } else {
    const sep = s.indexOf("://");
    if (sep >= 0) {
      const scheme = s.slice(0, sep).toLowerCase();
      if (scheme === "https") return { ok: false, reason: "https" };
      if (scheme !== "http") return { ok: false, reason: "not-loopback" };
      url = s;
    } else {
      url = `http://${s}`;
    }
  }
  const label = relayLabel(url);
  if (label !== null) return { ok: true, url, label };
  const host = hostOf(url.slice(url.indexOf("://") + 3)).toLowerCase();
  // 호스트처럼 생긴 글자만 "루프백이 아님" 으로 본다 — 나머지는 꼴이 틀린 것
  if (host !== "" && /^[a-z0-9.\-[\]:]+$/.test(host) && !LOOPBACK.has(host)) return { ok: false, reason: "not-loopback" };
  return { ok: false, reason: "invalid" };
}

// ── 최근 ──
// 값은 그 브라우저의 `localStorage` 에만 산다 — 메인 PC 에는 가지 않는다.

export const RELAY_RECENT_MAX = 5;

/** 같은 대상(`relayLabel`)은 하나만 · 중계로 열 수 없는 값은 버린다 · 망가진 값은 빈 목록 */
export function parseRelayRecent(raw: string | null): string[] {
  if (raw === null) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of v) {
    if (typeof x !== "string") continue;
    const label = relayLabel(x);
    if (label === null || seen.has(label)) continue;
    seen.add(label);
    out.push(x);
    if (out.length === RELAY_RECENT_MAX) break;
  }
  return out;
}

export function serializeRelayRecent(list: readonly string[]): string {
  return JSON.stringify(list);
}

/** 맨 앞에 넣는다 — 같은 대상이 있으면 그것을 걷고 */
export function pushRelayRecent(list: readonly string[], url: string): string[] {
  const label = relayLabel(url);
  if (label === null) return [...list];
  return [url, ...list.filter((x) => relayLabel(x) !== label)].slice(0, RELAY_RECENT_MAX);
}
