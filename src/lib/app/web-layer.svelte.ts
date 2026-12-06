// 브라우저 타일 페이지의 앞뒤를 정하는 한 곳 — 앱이 페이지 위에 그리거나 페이지 자리가 움직이는 동안만 뒤로, 가림막이면 그린 뒤 숨김.
// 모달도 뒤로만 보낸다 — 구멍은 열어 두어 페이지가 다른 타일처럼 배경막 너머로 보인다(사용자 결정 2026-12-06).
// 경고: 모달에 숨김을 쓰지 않는다 — 숨김이 화면 출력보다 앞서면 옛 프레임의 열린 구멍으로 바탕 화면이 비친다.
// 까닭은 셋: 붙잡기(`app/web-holds.svelte.ts`), 열린 상태(팔레트 · 독 · 모달 …), 떠 있는 면(`app/web-occlusion.svelte.ts` 가 붙잡기 쪽으로 알린다).
// 채팅 독은 고정해 둘 수 있어 열린 상태가 아니라 겹침으로 센다(`data-float`).
// 경고: 배치 애니메이션이 사진을 기다리며 멈춘 동안은 페이지를 앞에 둔다(`setWebLayoutPaused`) — 찍는 동안 뒤로 보내면 찍기가 문을 넘겼다.
// 가림막은 페이지를 뒤로 보낸 뒤 그리고, 그린 뒤에 숨긴다(`web/cover-order.ts` — 한도를 넘겼는데 아직 앞일 수 있으면 보이는 페이지를 닫는다).
// 다른 모달은 새로 선 면을 앞뒤가 끝날 때까지 감춘다(`app/web-occlusion.svelte.ts`).

import { untrack } from "svelte";
import {
  closeShownWebPages,
  nextPaint,
  sealWebHoles,
  setWebCover,
  webPagesMayBeFront,
  webPagesShown,
  webZSettled,
} from "$lib/app/web-tiles.svelte.js";
import { holdWebPages, onWebHoldsChanged, webFloatBack, webMotion } from "$lib/app/web-holds.svelte.js";
import { dropWebSnaps } from "$lib/app/web-snaps.svelte.js";
import { paletteVisible, searchVisible } from "$lib/app/overlays.svelte.js";
import { tileMenuOpen } from "$lib/app/tile-menu-bridge.svelte.js";
import { dockKind } from "$lib/app/dock.svelte.js";
import { sessionSheetOpen } from "$lib/app/session-sheet.svelte.js";
import { setVeilDrawHook, veilDrawn, veilVisible } from "$lib/app/veil.svelte.js";
import { coverViewOpen } from "$lib/app/usage-view.svelte.js";
import { conversationViewOpen } from "$lib/app/conversation-viewer.svelte.js";
import { keygenVisible } from "$lib/app/keygen.svelte.js";
import { vaultUnlockVisible } from "$lib/app/prompts.svelte.js";
import { anyModalOpen } from "$lib/app/keys.svelte.js";
import { isRemote } from "$lib/ipc";
import { CoverOrder, veilCover } from "$lib/web/cover-order";

/** `+page.svelte` 의 `$effect` 가 부른다 — 읽는 값이 곧 구독이다 */
export function syncWebLayer(): void {
  if (isRemote) return;
  const palette = paletteVisible();
  const search = searchVisible();
  const dock = dockKind();
  const veil = veilCover(veilVisible(), veilDrawn());
  const back =
    veil.back ||
    webMotion() ||
    webFloatBack() ||
    palette ||
    search ||
    tileMenuOpen() ||
    (dock !== null && dock !== "settings") ||
    sessionSheetOpen();
  // `anyModalOpen` 은 팔레트 · 찾기도 센다 — 둘은 페이지 위에 뜨기만 해서 뒤로만 보낸다
  const modal =
    dock === "settings" ||
    (anyModalOpen() && !palette && !search) ||
    keygenVisible() ||
    vaultUnlockVisible() ||
    coverViewOpen() ||
    conversationViewOpen();
  setWebCover(back || modal, veil.hide);
}

/** 붙잡기 · 떠 있는 면은 효과를 기다리지 않고 바로 — 부르는 쪽이 남의 효과 안이어도 그 효과가 여기 값을 구독하지 않게 `untrack` */
export function watchWebLayer(): () => void {
  if (isRemote) return () => {};
  const off = onWebHoldsChanged(() => untrack(syncWebLayer));
  const offDrag = watchDragHold();
  const order = new CoverOrder({
    shown: webPagesShown,
    front: () => webPagesShown() && webPagesMayBeFront(),
    // 효과를 기다리지 않고 지금 뒤로 거는 명령까지 사슬에 넣는다(열림은 이미 참이다)
    back: () => {
      untrack(syncWebLayer);
      return webZSettled();
    },
    seal: (on) => sealWebHoles("veil", on),
    frame: nextPaint,
    closeShown: closeShownWebPages,
    timer: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  });
  const offVeil = setVeilDrawHook({
    raise: (draw) => {
      dropWebSnaps();
      order.raise(draw);
    },
    lower: () => order.lower(),
  });
  return () => {
    off();
    offDrag();
    offVeil();
    order.lower();
  };
}

/** 끌기가 끝났다고 보는 조용한 틈 — 끄는 동안 `dragover` 는 쉬지 않고 온다 */
const DRAG_QUIET_MS = 300;

/**
 * 탭 끌기 · 타일 놓기 · 떼기 · 파일 끌기는 모두 HTML 끌어 놓기다 — 끄는 동안 페이지가 앞이면 놓기를 페이지가 받는다.
 * 시작 원소가 끄는 중에 사라지면(떼기 · 승격) `dragend` 가 오지 않고, 창 밖으로 나간 바깥 끌기는 끝을 알리지 않는다 — 끝난 뒤 첫 포인터 움직임에서도 놓는다.
 */
function watchDragHold(): () => void {
  let release: (() => void) | null = null;
  let lastDragAt = 0;
  const begin = () => {
    lastDragAt = performance.now();
    release ??= holdWebPages("drag");
  };
  const end = () => {
    release?.();
    release = null;
  };
  // 놓기 처리(배치 애니메이션 · 떼기)가 제 붙잡기를 먼저 걸게 한 프레임 뒤에 놓는다 — 아니면 그 사이 한 번 앞으로 튄다
  const endLater = () => {
    if (release !== null) requestAnimationFrame(end);
  };
  const onDragOver = () => {
    lastDragAt = performance.now();
  };
  const onPointer = () => {
    if (release !== null && performance.now() - lastDragAt > DRAG_QUIET_MS) end();
  };
  const opts = { capture: true, passive: true } as const;
  window.addEventListener("dragstart", begin, opts);
  window.addEventListener("dragenter", begin, opts);
  window.addEventListener("dragover", onDragOver, opts);
  window.addEventListener("dragend", endLater, opts);
  window.addEventListener("drop", endLater, opts);
  window.addEventListener("pointermove", onPointer, opts);
  window.addEventListener("pointerdown", onPointer, opts);
  return () => {
    window.removeEventListener("dragstart", begin, opts);
    window.removeEventListener("dragenter", begin, opts);
    window.removeEventListener("dragover", onDragOver, opts);
    window.removeEventListener("dragend", endLater, opts);
    window.removeEventListener("drop", endLater, opts);
    window.removeEventListener("pointermove", onPointer, opts);
    window.removeEventListener("pointerdown", onPointer, opts);
    end();
  };
}
