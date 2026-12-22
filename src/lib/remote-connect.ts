/**
 * 지난 대화를 읽으려고 사람이 누른 연결 — 순수 판정. 상태 · 타일을 여는 일은 `app/remote-connect.svelte.ts` 다.
 */
import type { StartKeyEvent } from "$lib/project-start";

/** 세션 서버가 그 스트림을 어떻게 보나 — `up` 은 붙어 있거나 떨어져 살아 있는 세션 */
export type TileLink = "opening" | "up" | "none";

export function tileLinkOf(state: string | null | undefined): TileLink {
  if (state === "opening") return "opening";
  if (state === "attached" || state === "detached") return "up";
  return "none";
}

/** 그 호스트의 SSH 타일 하나 */
export interface HostTile {
  paneId: string;
  /** 이 창이 세션 id 를 안다 */
  live: boolean;
  /** 복원된 뒤 아직 붙지 않았고 밖에서 붙일 수 있다(`reconnect-registry`) */
  waiting: boolean;
  link: TileLink;
}

export type ConnectPlan =
  | { kind: "none" }
  | { kind: "wait" | "reveal" | "reconnect" | "replace"; paneId: string }
  | { kind: "open" };

/**
 * `own` = 이 길이 열었고 한 번도 붙지 못한 타일. 메인 PC 는 그 자리를 갈아 끼운다(누를 때마다 죽은 타일이 쌓이지 않게).
 * 원격 창은 세션을 스스로 열지 못하고 폰의 숨은 타일은 시청자를 떼어 두므로, 이미 있는 타일은 보여 준다(보이면 붙는다).
 */
export function planConnect(
  tiles: readonly HostTile[],
  o: { own: string | null; prefer: string | null; remoteWindow: boolean },
): ConnectPlan {
  if (tiles.some((x) => x.live)) return { kind: "none" };
  const ordered = [...tiles].sort((a, b) => Number(b.paneId === o.prefer) - Number(a.paneId === o.prefer));
  const opening = ordered.find((x) => x.link === "opening");
  if (opening) return { kind: "wait", paneId: opening.paneId };
  const up = ordered.find((x) => x.link === "up");
  if (up) return { kind: o.remoteWindow ? "reveal" : "wait", paneId: up.paneId };
  const waiting = ordered.find((x) => x.waiting);
  if (waiting) return { kind: "reconnect", paneId: waiting.paneId };
  const own = ordered.find((x) => x.paneId === o.own);
  if (own) return { kind: o.remoteWindow ? "reveal" : "replace", paneId: own.paneId };
  return { kind: "open" };
}

/** 여는 중도 묻는 중도 아닌 채 이만큼 지나면 실패로 본다 — 마운트 · 볼트 확인처럼 서버가 아직 모르는 틈을 넘긴다 */
export const CONNECT_QUIET_MS = 3_000;
/** 원격 창은 메인 PC 가 요청을 적용하고 거울이 돌아오는 시간까지 */
export const CONNECT_QUIET_REMOTE_MS = 8_000;

export interface ConnectSeen {
  live: boolean;
  /** 기다리는 타일이 배치에 있나. 원격 창이 새 타일을 아직 못 봤으면 `true` */
  exists: boolean;
  /** 연결 대기 타일의 시도가 실패해 다시 대기로 돌아왔다 */
  deferred: boolean;
  link: TileLink;
  /** 비밀번호 · 호스트 키 · 볼트를 묻는 창이 떠 있다 */
  prompting: boolean;
  remoteWindow: boolean;
}

export type ConnectStep =
  | { state: "connecting"; quietSince: number | null }
  | { state: "connected" | "gone" | "failed" };

export function stepConnect(quietSince: number | null, seen: ConnectSeen, now: number): ConnectStep {
  if (seen.live) return { state: "connected" };
  if (!seen.exists) return { state: "gone" };
  if (seen.deferred) return { state: "failed" };
  // 원격 창에서 `up` 인데 `live` 가 아니면 시청자가 붙지 않은 것이라 기다려도 바뀌지 않는다
  const busy = seen.prompting || seen.link === "opening" || (seen.link === "up" && !seen.remoteWindow);
  if (busy) return { state: "connecting", quietSince: null };
  const since = quietSince ?? now;
  const limit = seen.remoteWindow ? CONNECT_QUIET_REMOTE_MS : CONNECT_QUIET_MS;
  return now - since >= limit ? { state: "failed" } : { state: "connecting", quietSince: since };
}

export type ConnectOffer = "none" | "main" | "small";

/** 폰은 숨은 타일의 연결을 모른다 — 읽은 목록이 있으면 "다시 연결" 이라 말하지 않는다 */
export function connectOffer(o: { live: boolean; listed: boolean; phone: boolean }): ConnectOffer {
  if (o.live) return "none";
  if (!o.listed) return "main";
  return o.phone ? "none" : "small";
}

/** 별칭이 실리지 않는 물음(볼트 · 키 암호구)은 연결 중이면 그 연결의 것으로 본다 */
export function promptForHost(
  alias: string,
  asked: { hostKey: string | null; password: string | null; other: boolean },
): boolean {
  const want = alias.trim().toLowerCase();
  const same = (a: string | null) => a !== null && a.trim().toLowerCase() === want;
  return same(asked.hostKey) || same(asked.password) || asked.other;
}

/** 시작 화면의 글자 키 — 새로 시작(`START_KEYS`) · 기록 보기(V) · 템플릿(숫자)과 겹치지 않는다 */
export const CONNECT_KEY = "KeyR";

export function isConnectKey(ev: StartKeyEvent): boolean {
  if (ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey) return false;
  if (ev.isComposing || ev.key === "Process") return false;
  return ev.code === CONNECT_KEY;
}
