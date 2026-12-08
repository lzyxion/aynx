// "로컬 서버 보기" — 원격 창이 메인 PC 의 루프백 http 서버를 중계로 여는 순수 조각. 마지막 문은 Rust `remote/relay_rules.rs` 다.
// 경고: 주소 판정은 URL 파서에 맡기지 않는다. WHATWG 파서는 `0x7f.1` · `2130706433` 을 127.0.0.1 로 풀어 Rust 와 갈린다.

import { hasReason } from "$lib/error-reason";

/** Rust `MAX_URL` */
const MAX_URL = 2048;
/** Rust `RESERVED_PREFIX` — 중계 자신의 경로 */
const RESERVED_PREFIX = "/.aynx-relay/";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface RelayTarget {
  /** 소문자 — `localhost` · `127.0.0.1` · `[::1]` */
  host: string;
  port: number;
  /** `/a?b` — 조각(`#…`)은 버린다 */
  path: string;
}

function splitAuthority(a: string): [string, string | null] | null {
  if (a.startsWith("[")) {
    const close = a.indexOf("]");
    if (close < 0) return null;
    const host = a.slice(0, close + 1);
    const after = a.slice(close + 1);
    if (after === "") return [host, null];
    return after.startsWith(":") ? [host, after.slice(1)] : null;
  }
  const colon = a.indexOf(":");
  if (colon < 0) return [a, null];
  const port = a.slice(colon + 1);
  return port.includes(":") ? null : [a.slice(0, colon), port];
}

function parsePort(p: string): number | null {
  if (!/^\d{1,5}$/.test(p)) return null;
  const n = Number(p);
  return n >= 1 && n <= 65535 ? n : null;
}

/** Rust `relay_rules::parse_target` 와 같은 규칙 — 중계로 열 대상이면 그 대상, 아니면 `null` */
export function relayTarget(url: string): RelayTarget | null {
  const u = url.trim();
  // 공백 · 제어 문자 · `\` 는 모양이 아니다(Rust `is_whitespace` · `is_control`)
  if (u === "" || u.length > MAX_URL || /[\s\p{Cc}\\]/u.test(u)) return null;
  const sep = u.indexOf("://");
  if (sep < 0 || u.slice(0, sep).toLowerCase() !== "http") return null;
  const rest = u.slice(sep + 3);
  const m = /[/?#]/.exec(rest);
  const end = m ? m.index : rest.length;
  const authority = rest.slice(0, end);
  if (authority === "" || authority.includes("@")) return null;
  const parts = splitAuthority(authority);
  if (parts === null) return null;
  const host = parts[0].toLowerCase();
  if (!LOOPBACK.has(host)) return null;
  const port = parts[1] === null ? 80 : parsePort(parts[1]);
  if (port === null) return null;
  const tail = rest.slice(end).split("#")[0] ?? "";
  const path = tail === "" ? "/" : tail.startsWith("?") ? `/${tail}` : tail;
  // 비 ASCII(한글 경로)는 Rust 가 퍼센트 인코딩한다 — 그대로 넘긴다
  if (path.startsWith("//") || isReserved(path)) return null;
  return { host, port, path };
}

function isReserved(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.startsWith(RESERVED_PREFIX) || lower === RESERVED_PREFIX.slice(0, -1);
}

/** 사람에게 보이는 대상 — Rust `Target::authority` 와 같은 글자 */
export function relayAuthority(t: RelayTarget): string {
  return `${t.host}:${t.port}`;
}

/** 여는 창에서 쓰는 것만 — 테스트가 가짜를 꽂는다 */
export interface RelayTab {
  opener: unknown;
  location: { replace(url: string): void };
  close(): void;
}

export interface RelayOpenDeps {
  /** 누른 그 자리에서 빈 창을 연다(`window.open("about:blank", "_blank")`) — 막히면 `null` */
  open(): RelayTab | null;
  /** Rust `remote_relay_ticket` */
  ticket(url: string): Promise<{ url: string }>;
}

export type RelayOpenResult =
  | { ok: true; via: "relay" | "direct" }
  | { ok: false; reason: "blocked" }
  | { ok: false; reason: "failed"; error: unknown };

/**
 * 빈 창 먼저 → 표 → `opener` 끊기 → 이동. 표를 기다리는 동안 `await` 가 끼면 모바일 브라우저가 새 창을 막으므로 창은 부른 그 자리에서 연다.
 * `opener` 를 끊는 것은 이동보다 먼저다(중계된 페이지가 `window.opener` 로 앱 탭을 다른 곳으로 보내지 못하게).
 * `fallback` = 중계가 꺼져 있으면(`[relay-off]`) 그 창에서 원래 주소를 그대로 연다(중계 상태를 모를 때의 링크).
 */
export async function openRelayTab(url: string, deps: RelayOpenDeps, opts: { fallback?: boolean } = {}): Promise<RelayOpenResult> {
  const w = deps.open();
  if (w === null) return { ok: false, reason: "blocked" };
  try {
    const ticket = await deps.ticket(url);
    w.opener = null;
    w.location.replace(ticket.url);
    return { ok: true, via: "relay" };
  } catch (error) {
    if (opts.fallback === true && hasReason(String(error), "relay-off")) {
      w.opener = null;
      w.location.replace(url);
      return { ok: true, via: "direct" };
    }
    w.close();
    return { ok: false, reason: "failed", error };
  }
}
