// 원격 창에서 메인 PC 의 로컬 서버 · 로컬 html 을 여는 문 하나 — 브라우저 타일 자리 표시와 링크(`web-links`)가 함께 쓴다(여는 순서는 `web/relay.ts`).
// 새 탭으로도, 타일 안의 틀로도 연다. 틀로 보는 대상의 장부도 여기 하나다(새 탭이 그 자리의 대상을 바꾸면 그 자리의 틀이 걷혀야 한다).
// 중계 자리(8443–8446)는 서버가 고르고 표 답(`publicPort`)으로 알려 준다 — 서로 다른 대상 넷까지 나란히 틀로 본다.
// 중계를 켜고 끄는 것은 메인 PC 의 설정에서만이다 — 여기서는 상태를 읽고 표를 받아 열기만 한다.

import { invoke, isRemote } from "$lib/ipc";
import { t } from "$lib/i18n/i18n.svelte.js";
import { toast } from "$lib/toast.svelte";
import { hasReason, stripReason } from "$lib/error-reason";
import { refreshRemoteStatus, remoteStatus } from "$lib/app/remote-access.svelte.js";
import { openRelayTab, relayTarget, relayView, relayViewKey, type RelayTicket } from "$lib/web/relay";
import { dropView, relayTileState, retargetView, takeView, type RelayBook, type RelayTileState } from "$lib/web/relay-view";

/** `true` · `false` = 지금 쓸 수 있는가 · `null` = 아직 모른다(이 창이 상태를 읽은 적이 없다) */
export function relayUsable(): boolean | null {
  const relay = remoteStatus()?.relay;
  return relay ? relay.listening : null;
}

let watchers = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/** 원격 창은 `remote-sessions` 이벤트를 받지 않는다 — 자리 표시가 떠 있는 동안만 읽는다. 돌려주는 함수로 멈춘다 */
export function watchRelayStatus(): () => void {
  if (!isRemote) return () => {};
  watchers++;
  if (watchers === 1) {
    void refreshRemoteStatus();
    timer = setInterval(() => void refreshRemoteStatus(), 5000);
  }
  return () => {
    watchers--;
    if (watchers === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** 이 문이 맡는 주소인가 — 원격 창의 루프백 http 이고 중계가 꺼진 줄 아는 것이 아닐 때 */
export function relayWanted(url: string): boolean {
  return isRemote && relayTarget(url) !== null && relayUsable() !== false;
}

/**
 * 반드시 누른 그 자리(이벤트 처리기 안)에서 부른다 — 빈 창을 곧바로 연다. 실패는 `onerror` · 없으면 토스트.
 * `fallback` = 중계가 꺼져 있었으면 원래 주소를 그대로 연다(상태를 모른 채 누른 링크). `onopen` = 중계로 열렸을 때만.
 * `otherwise` = 중계로 못 열면(꺼짐 · 막힌 창 · 거절) 부르는 쪽의 원래 길로 — 꺼짐 · 막힌 창은 조용히, 그 밖의 거절은 까닭도 알린다.
 */
export function openLocalServer(
  url: string,
  opts: { fallback?: boolean; onerror?: (message: string) => void; onopen?: () => void; otherwise?: () => void } = {},
): void {
  const fail = opts.onerror ?? ((message: string) => toast.error(message));
  void openRelayTab(url, { open: () => window.open("about:blank", "_blank"), ticket: askTicket }, { fallback: opts.fallback }).then((r) => {
    // 메인 PC 에서 꺼졌을 수 있다 — 다음 판정이 지난 값을 쓰지 않게
    if (!r.ok || r.via === "direct") void refreshRemoteStatus();
    if (r.ok) {
      // 표가 그 자리의 대상을 바꿨을 수 있다 — 그 자리에서 다른 대상을 틀로 보던 타일은 걷힌다
      const view = relayView(url);
      if (r.via === "relay" && view !== null) book = retargetView(book, r.slot, relayViewKey(view));
      if (r.via === "relay") opts.onopen?.();
      return;
    }
    if (opts.otherwise) {
      const quiet = r.reason === "blocked" || hasReason(String(r.error), "relay-off");
      if (!quiet) fail(errorText(r.error));
      opts.otherwise();
      return;
    }
    fail(r.reason === "blocked" ? t("pane.mirror.relay.blocked") : errorText(r.error));
  });
}

/**
 * 원격 창에서 누른 메인 PC 의 로컬 html(`file:///C:/…`) — 중계를 쓸 수 있거나 아직 모르면 새 탭으로 열고 맡았다고 답한다. 꺼진 줄 알면
 * 맡지 않는다(부르는 쪽이 문서 타일로). 맡은 뒤 표를 받지 못하면 `otherwise`(문서 타일)로 — 둘 다 열리거나 아무것도 안 열리는 틈이 없다.
 * 경로 확인(`await`) 뒤에 불려 브라우저가 새 창을 막을 수 있다. 그때도 `otherwise` 다.
 */
export function openLocalPageRemote(url: string, otherwise: () => void): boolean {
  if (!isRemote || relayView(url)?.kind !== "page" || relayUsable() === false) return false;
  openLocalServer(url, { otherwise });
  return true;
}

const askTicket = (url: string) => invoke<RelayTicket>("remote_relay_ticket", { url });
const errorText = (e: unknown) => stripReason(e instanceof Error ? e.message : String(e));

// ── 타일 안에서 보기 ──
// 기기 세션은 중계 자리마다 대상이 하나라 이 창에서 틀로 보는 대상도 자리마다 하나다(`web/relay-view`).

let book = $state<RelayBook>([]);

/** 그 타일의 화면 — 꺼짐 / 누르기 전 / 보는 중 */
export function relayTileOf(tile: string, url: string): RelayTileState {
  const view = relayView(url);
  if (view === null) return { kind: "off" };
  return relayTileState({ usable: relayUsable(), tile, target: relayViewKey(view), book });
}

/**
 * 표를 받아 그 타일을 장부에 올린다 — 돌려준 `src` 를 틀에 그대로 쓴다(1회용 · 60초).
 * 표를 받는 사이 타일이 사라졌으면(`stillWanted` 거짓) 그 타일은 올리지 않는다.
 */
export async function viewLocalServer(
  tile: string,
  url: string,
  stillWanted: () => boolean,
): Promise<{ ok: true; src: string } | { ok: false; message: string } | { ok: false; gone: true }> {
  const view = relayView(url);
  if (view === null) return { ok: false, message: "" };
  try {
    const ticket = await askTicket(url);
    const authority = relayViewKey(view);
    if (!stillWanted()) {
      // 표는 이미 나왔다 — 그 자리의 대상이 바뀌었을 수 있으니 새 탭처럼 다룬다
      book = retargetView(book, ticket.publicPort, authority);
      return { ok: false, gone: true };
    }
    book = takeView(book, ticket.publicPort, tile, authority);
    return { ok: true, src: ticket.url };
  } catch (e) {
    // 장부는 부른 쪽이 걷는다(`stopViewingLocalServer`) — 여기서 걷으면 타일이 오류 줄을 쓰기 전에 밀려난 것으로 본다
    void refreshRemoteStatus();
    return { ok: false, message: errorText(e) };
  }
}

/** 닫기 · 타일이 숨거나 내려감 */
export function stopViewingLocalServer(tile: string): void {
  book = dropView(book, tile);
}
