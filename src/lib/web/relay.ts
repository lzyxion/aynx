// "로컬 서버 보기" — 원격 창이 메인 PC 의 루프백 http 서버를 중계로 여는 순수 조각. 마지막 문은 Rust `remote/relay_rules.rs` 다.
// 경고: 주소 판정은 URL 파서에 맡기지 않는다. WHATWG 파서는 `0x7f.1` · `2130706433` 을 127.0.0.1 로 풀어 Rust 와 갈린다.
// 메인 PC 의 로컬 html(그 파일이 든 폴더를 읽기만 · Rust `remote/relay_files.rs`)도 중계로 열지만 `relayView` 로만 — 사람이 적는 칸은 `relayTarget` 만 쓴다.

import { hasReason } from "$lib/error-reason";
import { localPageName, localPageUrl } from "$lib/web/url";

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

/** 사람에게 보이는 대상 — Rust `Server::authority` 와 같은 글자 */
export function relayAuthority(t: RelayTarget): string {
  return `${t.host}:${t.port}`;
}

/** 중계로 볼 수 있는 것 — 루프백 http 서버, 또는 메인 PC 의 로컬 html(`file:///C:/…/x.html`) */
export type RelayView = { kind: "server"; target: RelayTarget } | { kind: "page"; url: string };

/**
 * 메인 PC 에서 이미 링크로 보이거나 타일로 열린 주소에만 쓴다.
 * 경고: 원격의 사람이 적는 칸(빈 브라우저 타일의 시작 화면 · 로컬 서버 열기)에는 쓰지 않는다. 거기는 `relayTarget` 뿐이라 원격 창이
 * 메인 PC 의 아무 경로나 적어 여는 길이 생기지 않는다.
 */
export function relayView(url: string): RelayView | null {
  const target = relayTarget(url);
  if (target !== null) return { kind: "server", target };
  const u = url.trim();
  return localPageUrl(u) ? { kind: "page", url: u } : null;
}

/** 틀 장부의 열쇠 — 같은 대상이면 같은 글자. 서버는 `localhost:5173` · 로컬 html 은 쿼리 · 조각을 뗀 파일 주소(Rust 대상이 파일 하나다) */
export function relayViewKey(v: RelayView): string {
  return v.kind === "server" ? relayAuthority(v.target) : (v.url.split(/[?#]/)[0] ?? v.url);
}

/** 장부 열쇠를 사람에게 보이는 글자로 — 로컬 html 은 파일 이름 */
export function relayKeyLabel(key: string): string {
  return localPageUrl(key) ? localPageName(key) : key;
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
  /** Rust `remote_relay_ticket` — `publicPort` = 서버가 고른 중계 자리 */
  ticket(url: string): Promise<RelayTicket>;
}

/** Rust `RelayTicket` */
export interface RelayTicket {
  /** 그 자리의 출처로 여는 1회용 주소 */
  url: string;
  /** 화면 표시용 대상 */
  target?: string;
  /** 고른 자리의 tailnet 포트(8443–8446) */
  publicPort: number;
  /** 그 자리에서 밀려난 대상(화면 표시용) */
  displaced?: string;
}

export type RelayOpenResult =
  | { ok: true; via: "relay"; slot: number }
  | { ok: true; via: "direct" }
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
    return { ok: true, via: "relay", slot: ticket.publicPort };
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
