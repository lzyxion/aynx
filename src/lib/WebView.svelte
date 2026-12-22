<script lang="ts">
  /**
   * 브라우저 타일의 페이지 탭 하나 — 페이지는 Rust 가 쥔 WebView2 자식 창(`web_tile.rs`)이고, 여기는 그 자리(슬롯) · 보이기 · 주소 칸을 맡는다.
   * 탭 목록과 타일 단위 상태(소리 · 명세)는 감싸개 `WebTile.svelte`, 표 · 사건 · 앞뒤 · 앱 바탕의 구멍은 `app/web-tiles.svelte.ts`.
   *
   * 함정(어기면 바탕 화면이 비치거나 페이지가 엉뚱한 자리에 선다):
   * - 타일 단위 등록(`setPaneTools` · `showPaneFavicon` · `data-tile-focus` · 글래스 판 높이의 데이터 속성)은 고른 탭(`current`)일 때만.
   *   고르지 않은 탭의 뿌리는 `display: none` — 슬롯 크기가 0 이 되어 `canShow` 가 꺼진다(`visible` 과 이중으로 막는다).
   * - 구멍은 페이지가 그 자리에 보이는 동안에만 연다. 숨길 때는 구멍을 먼저 닫고 두 프레임 뒤 `visible(false)`.
   * - 열기 · 다시 보이기 뒤 페이지는 **뒤**에 있다 — 자리를 보낸 뒤 구멍을 열고 앞으로 올린다(`queueWebZ(true)`).
   * - 페이지 위는 투명하게 둔다. 슬롯 밖 관찰 여백은 슬롯의 바깥 그림자, 슬롯 안 구멍 둘레는 `.band` 의 그림자가 칠한다.
   * - MCP 가 연 페이지 외에는 처음 보일 때 열고 타일이 사라지면 닫는다. 페이지 id 는 마운트마다 새로 — 창을 건너도 겹치지 않는다.
   * - Rust 쪽 보이기가 바뀌면 `setWebPageShown` 으로 알린다 — 가림막이 이것으로 뒤로 보낼지 · 한도에서 닫을지 정한다.
   * - 키보드: 앱이 이 타일로 포커스를 옮기면(뿌리 `focus`) 페이지로 넘기고, 페이지가 쥔 채 포커스 타일이 바뀌면 앱으로 돌린다.
   *   페이지가 쥔 동안은 `data-page-focus` — `routeTileFocus` 가 뿌리에 포커스를 다시 주지 않는다(`app/web-keys.svelte.ts` 머리말).
   * - 이동 실패에는 앱 화면을 덮지 않는다 — Chromium 오류 페이지를 그대로 보인다(사용자 결정 2026-12-06). 앱 화면은 렌더러가 죽었을 때
   *   (`crashed`)와 페이지를 짓지 못했을 때(`openError`)뿐이다.
   * - 탭 슬라이드 동안 페이지는 움직이지 않는다 — 사진(`app/web-snaps.svelte.ts`)이 상자와 함께 간다. 떠나는 페이지는 사진을 걸며 구멍을
   *   닫고 그 뒤에 가라앉히며, 들어오는 페이지는 슬라이드가 끝난 뒤에 보인다. 사진이 없으면 그 자리는 바탕색이다.
   *   배치 애니메이션도 같다 — 트랜지션이 첫 자리에 멈춘 동안(페이지는 앞) 찍어 걸고, 트랜지션이 끝나면(늦어도 플래그 `layoutAnimating`
   *   이 꺼지면) 새 자리에 다시 선다(`moving`).
   */
  import { onDestroy, tick, untrack, type Snippet } from "svelte";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import UiIcon from "$lib/UiIcon.svelte";
  import WebControlLight from "$lib/web/WebControlLight.svelte";
  import EmptyState from "$lib/EmptyState.svelte";
  import { invoke } from "$lib/ipc";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { writeClipboard } from "$lib/clipboard";
  import { stripReason } from "$lib/error-reason";
  import { currentZoom } from "$lib/ui-scale";
  import type { PaneSpec } from "$lib/session";
  import { paneKeyOf } from "$lib/mirror/reduce";
  import type { PaneMenuRow } from "$lib/pane/pane-menu";
  import { paneHeadShown, setPaneTools } from "$lib/pane/pane-tools.svelte.js";
  import {
    createWebPage,
    dropWebPage,
    nextPaint,
    openThemeArgs,
    queueWebZ,
    setWebHole,
    setWebPageMuted,
    setWebPageShown,
    setWebPageZoom,
    sleepWebPage,
    wantWebPageFocus,
    webPagesHidden,
    webSinkIo,
    webZSettled,
    type WebPage,
  } from "$lib/app/web-tiles.svelte.js";
  import { openWebLink } from "$lib/app/web-links.svelte.js";
  import { setWebZoomForOrigin, webZoomForOrigin } from "$lib/app/web-zoom.svelte.js";
  import { webMotion } from "$lib/app/web-holds.svelte.js";
  import { layoutAnimating } from "$lib/layout-anim.svelte.js";
  import {
    cachedWebSnap,
    captureWebSnap,
    joinWebSlide,
    onWebLayoutMove,
    onWebSnapPrefetch,
    prefetchWebSnap,
    releaseWebLayoutMove,
    webBoxSettled,
    webSnapEpoch,
    webSnapSize,
  } from "$lib/app/web-snaps.svelte.js";
  import { tabSlide } from "$lib/pane/tab-slide.svelte.js";
  import { suppressWebFloats } from "$lib/app/web-occlusion.svelte.js";
  import { HOLE_INSET, innerRadius, inset, inter, observationMargins, rectKey, snapIn, toLogical, type Rect } from "$lib/web/hole";
  import { BoundsPump } from "$lib/web/pump";
  import { addressOrSearch, addressParts, webHost } from "$lib/web/url";
  import {
    MAX_WEB_BOOKMARKS,
    bookmarkAddress,
    bookmarkDragSlots,
    bookmarkDropBefore,
    bookmarkFrom,
    bookmarkName,
    bookmarkOpenBeside,
    bookmarkToolAction,
    bookmarkUrlFromTool,
    fitBookmarkBar,
    moveBookmark,
    suggestBookmarks,
    type WebBookmark,
  } from "$lib/web/bookmarks";
  import { insertIndexAt, measureStarts, playFlip } from "$lib/flip";
  import {
    addWebBookmark,
    isWebBookmarked,
    moveWebBookmark,
    removeWebBookmark,
    renameWebBookmark,
    setWebBookmarkIcon,
    toggleWebBookmarksBar,
    webBookmarks,
    webBookmarksBarShown,
  } from "$lib/app/web-bookmarks.svelte.js";
  import { clampZoom, isDefaultZoom, stepZoom, zoomPercent } from "$lib/web/zoom";
  import { trapTab } from "$lib/focus-trap";
  import { originOf } from "$lib/web/favicon";
  import { showPaneFavicon } from "$lib/app/web-favicons.svelte.js";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { DROPDOWN_GAP } from "$lib/dropdown";
  import { reopenAddress } from "$lib/web/cover-order";
  import { sinkThenHide } from "$lib/web/sink-order";
  import { canSleep, WEB_SLEEP_AFTER_MS } from "$lib/web/sleep";
  import { comboFromEvent, displayCombo, effectiveCombo, isEditableTarget, resolveBindings } from "$lib/keybindings";
  import { settings } from "$lib/settings.svelte.js";

  let {
    pane,
    tab,
    backgroundId,
    current,
    strip,
    visible,
    active,
    onnotice,
    onpage,
    onpageobj,
    ontab,
    holdhide,
    onup,
  }: {
    pane: PaneSpec;
    /** 이 페이지 탭의 주소 · 제목 — 처음 열 주소이자 페이지가 알린 마지막 값 */
    tab: { url: string; title: string };
    /** 고른 페이지 탭이다 */
    current: boolean;
    backgroundId?: string;
    /** 감싸개가 그리는 탭 줄(인자 = 머리줄 안인가) */
    strip: Snippet<[boolean]>;
    /** 활성 탭에 보이는 타일(최대화에 가려지지 않음) · 고른 페이지 탭 */
    visible: boolean;
    /** 앱의 포커스 타일 · 고른 페이지 탭 */
    active: boolean;
    onnotice?: (message: string) => void;
    onpage: (url: string, title: string) => void;
    onpageobj: (page: WebPage | null) => void;
    ontab: (action: "new" | "close" | "next" | "prev" | { open: string }) => void;
    /** 숨기기 전에 기다릴 것 — 페이지 탭을 바꾸는 중이면 들어오는 페이지가 설 때까지(감싸개가 한도를 건다) */
    holdhide?: () => Promise<void> | null;
    /** 다시 선 페이지가 앞에 그려졌다 */
    onup?: () => void;
  } = $props();

  const paneId = $derived(pane.id);

  let reservedId = $state(untrack(() => backgroundId));
  /** 아직 열지 않은 주소 — 페이지가 서면 비운다 */
  let pending = $state(untrack(() => tab.url));
  let page = $state<WebPage | null>(null);
  let openError = $state<string | null>(null);
  let slotEl = $state<HTMLDivElement | null>(null);
  let bandEl = $state<HTMLDivElement | null>(null);
  let rootEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let slotArea = $state(false);
  let editing = $state(false);
  let draft = $state("");
  let invalid = $state(false);
  let disposed = false;
  /** 주소 칸에서 처음 연 페이지는 열리면 키보드를 받는다(복원된 타일은 아니다) */
  let focusOnOpen = false;

  /** Rust 쪽 보이기 — 열기 직후는 보임(뒤) */
  let shownState: boolean | null = null;
  /** 숨기기 사슬이 끝까지 숨겼다 — 재우기 시계(`web/sleep.ts`)가 센다. 다시 보이기 시작하면 내린다 */
  let parked = $state(false);
  /** 아래 두 모서리 반지름(CSS px) — 타일 상자에서 잰다 */
  let radius = 0;
  let lastSlotKey = "";

  /** 자리가 움직이는 동안(탭 슬라이드 · 배치 애니메이션) 페이지 대신 그리는 사진 — 페이지가 그 자리에 다시 서면 걷는다 */
  let snapSrc = $state<string | null>(null);
  let snapEl = $state<HTMLImageElement | null>(null);
  let snapRadius = $state(0);
  /** 찍은 자리의 크기(CSS px) — 사진은 늘이지 않고 왼쪽 위에 둔다. 상자가 커져 남는 칸은 틈 색이다 */
  let snapW = $state(0);
  let snapH = $state(0);
  /** 들어오는 슬라이드의 순번 — 그 슬라이드가 끝날 때까지 페이지를 보이지 않는다 */
  let enterSeq = $state<number | null>(null);
  /** 떠나는 페이지를 사진을 걸 때까지 보인 채 둔다 */
  let leaving = $state(false);
  /** 배치 애니메이션의 사진을 걸었다 — 트랜지션이 끝날 때(`settle`) · 늦어도 플래그가 꺼질 때까지 페이지를 보이지 않는다 */
  let moving = $state(false);
  /** 떠나는 페이지를 사진(없으면 바탕색)이 덮었다 — 숨기기 사슬이 `shownState` 를 내리기 전에도 구멍을 닫아 둔다 */
  let snapCover = false;
  /** 보이기가 바뀔 때마다 오른다 — 늦게 끝난 앞 차례가 지금 차례의 사진 · 깃발을 건드리지 않게 */
  let snapTurn = 0;

  const inHead = $derived(paneHeadShown(paneId));
  const shownUrl = $derived(page?.url || pending || tab.url);
  const parts = $derived(addressParts(shownUrl));
  const canShow = $derived(visible && slotArea && !webPagesHidden());
  const live = $derived(page !== null && page.opened && page.crashed === null);
  const snapHold = $derived(enterSeq !== null && tabSlide()?.seq === enterSeq);
  const moveHold = $derived(moving && layoutAnimating());
  const wantShown = $derived(live && !snapHold && !moveHold && (canShow || (leaving && !webPagesHidden())));
  const loading = $derived(page?.loading === true);
  const observing = $derived(page?.observing ?? false);

  function switchControl(p: WebPage): void {
    const take = p.control === "ai";
    void p.run(() => invoke("web_tile_control", { id: p.id, take }))
      .catch((e: unknown) => onnotice?.(stripReason(e instanceof Error ? e.message : String(e))));
  }

  const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
  /** 자리만 바뀐 슬롯을 찾는 주기 — 바뀌었을 때만 자리를 보낸다 */
  const POS_CHECK_MS = 500;

  // ── 자리 ──

  function slotRect(): Rect | null {
    if (!slotEl) return null;
    const b = slotEl.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  }

  function measureRadius(): void {
    // 관찰 화면은 타일의 모서리에서 떨어진 사각형이다.
    if (observing) {
      radius = 0;
      return;
    }
    const box = slotEl?.closest<HTMLElement>(".pane-box");
    if (!box) return;
    const cs = getComputedStyle(box);
    radius = innerRadius(parseFloat(cs.borderBottomLeftRadius), parseFloat(cs.borderBottomWidth));
  }

  let wakeTimer: ReturnType<typeof setTimeout> | null = null;

  const pump = new BoundsPump({
    now: () => performance.now(),
    frame,
    send: async (rect, zoom) => {
      const p = page;
      if (!p || !p.opened) throw new Error("gone");
      await invoke("web_tile_bounds", { id: p.id, rect: toLogical(rect, zoom), radius: radius * zoom });
    },
    changed: () => updateHole(),
    wake: (ms) => {
      if (wakeTimer !== null) clearTimeout(wakeTimer);
      wakeTimer = setTimeout(() => {
        wakeTimer = null;
        updateHole();
      }, ms);
    },
  });

  let keepMargins = false;

  /** 슬롯 안 틈 그림자와 앱 바탕의 구멍을 같은 틱에 맞춘다 */
  function updateHole(): void {
    const p = page;
    const slot = slotRect();
    const open = p !== null && p.opened && shownState === true && p.crashed === null && !snapCover;
    // 경고: 사진이 걸린 동안은 사진 자리까지만 연다 — 커지는 배치에서 사진 옆 띠 자리로 새 크기의 페이지가 비쳐 같은 그림이 둘로 보였다
    const area = slot && snapSrc !== null ? inter(slot, { x: slot.x, y: slot.y, w: snapW, h: snapH }) : slot;
    const covered = open && area ? inter(pump.covered(), area) : null;
    const r = snapIn(inset(covered, HOLE_INSET), devicePixelRatio);
    keepMargins = observationMargins(observing, keepMargins, slot, covered);
    const rad = Math.max(0, radius - HOLE_INSET);
    if (bandEl) {
      const s = bandEl.style;
      // 인계 직후에는 커진 슬롯 안으로 여백이 들어온다. 페이지가 다 차면 원래 틈 색으로 돌아간다.
      if (keepMargins) s.setProperty("--web-band", "var(--surface-raised-solid)");
      else s.removeProperty("--web-band");
      s.left = r && slot ? `${r.x - slot.x}px` : "0px";
      s.top = r && slot ? `${r.y - slot.y}px` : "0px";
      s.width = r ? `${r.w}px` : "0px";
      s.height = r ? `${r.h}px` : "0px";
      s.borderRadius = r ? `0 0 ${rad}px ${rad}px` : "0";
    }
    if (p) setWebHole(p.id, r ? { rect: r, radius: rad } : null);
  }

  // `live` 가 켜진 첫 틱엔 `.band` 가 아직 DOM 에 없다 — 마운트 직후 구멍 자리를 입혀 `0×0` 그림자가 뒤로 간 페이지를 가리지 않게 한다
  $effect(() => {
    if (bandEl) untrack(updateHole);
  });

  function sync(): void {
    if (!slotEl) return;
    measureRadius();
    updateHole();
    const p = page;
    if (!p || !p.opened || shownState !== true) return;
    const r = slotRect();
    if (!r || r.w < 1 || r.h < 1) return;
    lastSlotKey = rectKey(r, currentZoom());
    void pump.request(r, currentZoom());
  }

  /** 크기는 그대로인 채 자리만 옮겨 간 슬롯(탭 미끄러짐 · 배치 애니메이션 · 끌기)은 관찰자가 모른다 */
  function syncIfMoved(): void {
    if (shownState !== true || !page?.opened || leaving || snapCover) return;
    const r = slotRect();
    if (r && rectKey(r, currentZoom()) !== lastSlotKey) sync();
  }

  // 움직이는 동안(`webMotion` — 페이지는 뒤에 있다)만 프레임마다 따라가고, 끝나면 한 번 더 맞춘다
  $effect(() => {
    if (!webMotion()) return;
    let raf = requestAnimationFrame(function step() {
      syncIfMoved();
      raf = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(raf);
      if (!disposed) untrack(sync);
    };
  });

  // 쉴 때 크기 그대로 자리만 바뀌면(조상의 `translate` 등) 관찰자가 모른다 — 보이는 동안 가볍게 확인한다
  $effect(() => {
    if (!wantShown) return;
    const id = setInterval(syncIfMoved, POS_CHECK_MS);
    return () => clearInterval(id);
  });

  $effect(() => {
    const el = slotEl;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (box) slotArea = box.width >= 1 && box.height >= 1;
      sync();
    });
    ro.observe(el);
    window.addEventListener("resize", sync);
    // DPI 가 바뀌면 같은 논리 자리도 물리 자리가 달라진다 — 한 번 더 보낸다
    let mq: MediaQueryList | null = null;
    const onDpr = () => {
      pump.force();
      sync();
      armDpr();
    };
    const armDpr = () => {
      mq?.removeEventListener("change", onDpr);
      mq = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      mq.addEventListener("change", onDpr);
    };
    armDpr();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", sync);
      mq?.removeEventListener("change", onDpr);
    };
  });

  // ── 열기 · 보이기 · 닫기 ──

  /**
   * 마운트 뒤 첫 열기만 배치 애니메이션이 끝난 뒤로 미룬다 — 플래그가 꺼지고 이 상자의 애니메이션(등장 `in:` 포함)이 끝나면 연다.
   * 경고: 움직이는 상자를 새 페이지가 따라가면 구멍과 어긋나고, 짓기 비용에 화면이 멈추면 플래그가 먼저 꺼져 트랜지션이 순간이동했다(분할).
   */
  let firstOpen = true;
  /** 상자의 애니메이션을 기다리는 끝(`performance.now`) — 0 이면 아직 기다리지 않았다 */
  let openBy = 0;
  let openWait = $state(false);
  const FIRST_OPEN_WAIT_MS = 1000;

  $effect(() => {
    if (page !== null || pending === "" || (!canShow && !reservedId) || !slotEl || openWait) return;
    if (firstOpen && layoutAnimating()) return;
    const url = pending;
    const box = slotEl.closest(".pane-box");
    untrack(() => {
      if (firstOpen && openBy === 0) openBy = performance.now() + FIRST_OPEN_WAIT_MS;
      const boxStill = firstOpen ? webBoxSettled(box, openBy) : null;
      if (boxStill === null) {
        firstOpen = false;
        return void openPage(url);
      }
      openWait = true;
      void boxStill.then(() => (openWait = false));
    });
  });

  async function openPage(url: string): Promise<void> {
    const initial = reservedId;
    reservedId = undefined;
    const p = createWebPage(paneId, initial);
    p.url = url;
    p.title = tab.title;
    p.onblocked = () => onnotice?.(t("pane.web.onlyHttp"));
    p.runWebAction = runWebAction;
    p.tileActive = () => active;
    page = p;
    pending = "";
    openError = null;
    measureRadius();
    // 숨은 탭은 슬롯이 0 × 0 이다. 보일 때 show 에서 실제 자리로 옮긴다.
    const rect = initial && !canShow ? { x: -4096, y: -4096, w: 1280, h: 800 } : slotRect();
    const zoom = currentZoom();
    if (!rect) {
      page = null;
      dropWebPage(p);
      pending = url;
      return;
    }
    p.settling = true;
    try {
      await p.run(() => invoke("web_tile_open", { id: p.id, tile: paneKeyOf(pane), url, rect: toLogical(rect, zoom), ...openThemeArgs() }));
    } catch (e) {
      p.settling = false;
      dropWebPage(p);
      if (page === p && !disposed) {
        page = null;
        openError = stripReason(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    p.opened = true;
    if (page !== p || disposed) {
      p.settling = false;
      dropWebPage(p);
      return;
    }
    shownState = true;
    setWebPageShown(p, true);
    pump.placed(rect, zoom);
    lastSlotKey = rectKey(rect, zoom);
    p.settling = false;
    updateHole();
    void queueWebZ(true);
    if (focusOnOpen) wantWebPageFocus(p);
    focusOnOpen = false;
    sync();
    reconcile(p);
  }

  let reconciling = false;

  /** 바라는 보이기와 Rust 쪽 보이기가 같아질 때까지 — 한 페이지의 명령 사슬 위에서만. 명령이 실패하면 다음 바뀜까지 멈춘다 */
  function reconcile(p: WebPage): void {
    if (reconciling) return;
    reconciling = true;
    let broke = false;
    void p
      .run(async () => {
        while (page === p && p.opened && !disposed) {
          const want = wantShown;
          if (want === shownState) break;
          try {
            if (want) await show(p);
            else await hide(p);
          } catch {
            broke = true;
            break;
          }
        }
      })
      .finally(() => {
        reconciling = false;
        // 사슬이 도는 사이에 바뀐 값 · 그사이 새로 연 페이지(`reopen`)는 이 깃발 때문에 건너뛰었다
        const cur = page;
        if (cur && cur.opened && !disposed && !(broke && cur === p) && wantShown !== shownState) reconcile(cur);
      });
  }

  async function show(p: WebPage): Promise<void> {
    parked = false;
    p.settling = true;
    try {
      await invoke("web_tile_visible", { id: p.id, visible: true });
      setWebPageShown(p, true);
      // 그사이 `reopen` 했으면 `shownState` · 펌프는 새 페이지의 것이다
      if (page !== p) return;
      shownState = true;
      snapCover = false;
      pump.reset();
      measureRadius();
      const r = slotRect();
      if (r && r.w >= 1 && r.h >= 1) {
        lastSlotKey = rectKey(r, currentZoom());
        await pump.request(r, currentZoom());
      }
    } finally {
      p.settling = false;
    }
    updateHole();
    void queueWebZ(true);
    if (snapSrc !== null) void dropSnapWhenUp(p);
    void noteUp(p);
  }

  /** 다시 선 페이지가 앞으로 오고 두 프레임 뒤에 알린다 — 떠나는 페이지 탭이 이때 숨는다(`holdhide`) */
  async function noteUp(p: WebPage): Promise<void> {
    await webZSettled();
    await nextPaint();
    await nextPaint();
    if (page === p && shownState === true) onup?.();
  }

  /** 가라앉혀 숨기기를 기다리는 중 — 그사이 다시 보여야 하면 깨운다 */
  let wakeHide: (() => void) | null = null;

  /** 구멍 닫기 + 가라앉히기 → 두 프레임 + 지연 → 숨김(`web/sink-order.ts`). 그사이 다시 보여야 하면 숨기지 않고 돌아간다(사슬이 `show` 를 부른다) */
  async function hide(p: WebPage): Promise<void> {
    // 경고: 가라앉히기 전에 기다린다 — 가라앉히면 구멍 없는 페이지는 곧바로 안 보인다
    const held = holdhide?.() ?? null;
    if (held !== null) {
      await held;
      if (page !== p || wantShown) return;
    }
    try {
      const hid = await sinkThenHide(
        webSinkIo(p, {
          closeHole: () => {
            shownState = false;
            updateHole();
          },
          hide: () => invoke("web_tile_visible", { id: p.id, visible: false }).catch(() => {}),
          keep: () => page === p && wantShown,
          wake: () => new Promise<void>((resolve) => (wakeHide = resolve)),
        }),
      );
      if (hid) {
        setWebPageShown(p, false);
        if (page === p) parked = true;
      }
      // 보이지도 숨지도 않은 채(가라앉음)다 — 사슬이 지금 바라는 쪽으로 다시 간다
      else if (page === p) shownState = null;
    } finally {
      wakeHide = null;
    }
  }

  $effect(() => {
    const p = page;
    const want = wantShown;
    if (!p || !p.opened) return;
    untrack(() => {
      if (want) wakeHide?.();
      reconcile(p);
    });
  });

  // 오래 숨은 페이지는 재운다 — 깨우기는 다시 보일 때 Rust 가 한다(`web_tile_visible`)
  $effect(() => {
    const p = page;
    if (!p) return;
    const check = { hidden: parked, opened: p.opened, crashed: p.crashed !== null, playingAudio: p.playingAudio, loading: p.loading };
    if (!canSleep(check)) return;
    const timer = setTimeout(() => sleepWebPage(p), WEB_SLEEP_AFTER_MS);
    return () => clearTimeout(timer);
  });

  // ── 탭 슬라이드의 사진 ──

  let wasVisible = untrack(() => visible);
  $effect(() => {
    const v = visible;
    untrack(() => {
      if (v === wasVisible) return;
      wasVisible = v;
      slideTurn(v);
    });
  });

  /** 탭이 바뀌어 이 타일이 들어오거나 떠난다 — 슬라이드면 사진으로 움직이고(문은 `PaneHost` 가 건다), 아니면 사진을 걷는다 */
  function slideTurn(entering: boolean): void {
    const my = ++snapTurn;
    leaving = false;
    moving = false;
    enterSeq = null;
    if (snapCover) {
      snapCover = false;
      updateHole();
    }
    const s = tabSlide();
    const p = page;
    if (s !== null) releaseWebLayoutMove();
    if (s === null || p === null || !live) {
      snapSrc = null;
      return;
    }
    if (entering) {
      // 떠나다 곧바로 돌아왔다 — 페이지가 아직 그 자리에 서 있다
      if (shownState === true) {
        snapSrc = null;
        return;
      }
      enterSeq = s.seq;
      joinWebSlide(s.seq, () => enterSnap(p, my));
    } else if (shownState === true && !webPagesHidden()) {
      // 이미 사진인 타일(들어오다 곧바로 떠남)은 그 사진 그대로 나간다
      leaving = true;
      joinWebSlide(s.seq, (late) => leaveSnap(p, my, late));
    }
  }

  function showSnap(url: string | null, r: Rect | null): void {
    measureRadius();
    snapRadius = radius;
    if (r) {
      snapW = r.w;
      snapH = r.h;
    }
    snapSrc = url;
  }

  /**
   * 걸어 둔 사진을 그릴 수 있다 — 찍을 때 이미 풀어 둔(`decode`) 그림이라 곧 풀린다. 그다음 프레임을 기다리지 않는다: 사진은 같은 프레임에
   * 그려지고, 떠나는 페이지는 앱 뒤에 있어 사진이 덮는다.
   */
  async function snapReady(stop?: Promise<unknown>): Promise<void> {
    await tick();
    const ready = snapEl?.decode().catch(() => {});
    await (stop ? Promise.race([ready, stop]) : ready);
  }

  /** 들어오는 타일 — 같은 문서 · 크기 · 페이지 바탕색의 사진이 있으면 건다. 없으면 바탕색 */
  async function enterSnap(p: WebPage, my: number): Promise<void> {
    const r = slotRect();
    const url = r ? cachedWebSnap(p, webSnapSize(r)) : null;
    if (my !== snapTurn) return;
    showSnap(url, r);
    if (url !== null) await snapReady();
  }

  /**
   * 떠나는 타일 — 찍은 사진을 걸고, 그릴 수 있게 되면 같은 틱에 구멍을 닫고 숨기기 사슬을 연다(가라앉히기 · 숨김은 기다리지 않는다).
   * 페이지가 앱 뒤로 간 것(`webZSettled`)까지만 문을 붙잡는다. 문의 한도(`late`)가 먼저 차면 사진 없이 구멍만 닫는다(바탕색).
   * 경고: 가라앉힌 페이지를 찍으면 앱 층이 찍힌다 — 찍기가 끝나기 전에는 숨기기 사슬을 열지 않는다(`leaving`).
   */
  async function leaveSnap(p: WebPage, my: number, late: Promise<void>): Promise<void> {
    let gaveUp = false;
    const giveUp = late.then(() => {
      gaveUp = true;
      return null;
    });
    try {
      const r = slotRect();
      const url = r ? await Promise.race([captureWebSnap(p, webSnapSize(r)), giveUp]) : null;
      if (url !== null && !gaveUp && my === snapTurn) {
        showSnap(url, r);
        await snapReady(giveUp);
      }
    } finally {
      if (my === snapTurn) {
        snapCover = true;
        updateHole();
        leaving = false;
      }
    }
    await webZSettled();
  }

  /**
   * 배치 애니메이션 — 상자가 첫 자리에 멈춘 동안(페이지는 앞) 찍은 사진을 걸고 구멍을 닫은 뒤 숨기기 사슬을 연다(`moving`). 문이 풀리면
   * 페이지를 뒤로 보낸 뒤 튼다(`app/web-snaps.svelte.ts`). 트랜지션이 끝나면(`settle` · 늦어도 플래그가 꺼지면) 사슬이 새 자리에 다시
   * 세우고 사진을 걷는다(`show` → `dropSnapWhenUp`). 페이지는 플래그가 꺼질 때까지 뒤에 있어 구멍으로 보인다. 찍지 못하면(`shoot`
   * 거짓 · 한도) 바탕색이다.
   */
  async function moveSnap(p: WebPage, shoot: boolean, late: Promise<void>): Promise<void> {
    const my = ++snapTurn;
    let gaveUp = false;
    const giveUp = late.then(() => {
      gaveUp = true;
      return null;
    });
    const r = slotRect();
    try {
      const url = shoot && r ? await Promise.race([captureWebSnap(p, webSnapSize(r)), giveUp]) : null;
      if (url !== null && !gaveUp && my === snapTurn) {
        showSnap(url, r);
        await snapReady(giveUp);
      }
    } finally {
      if (my === snapTurn && layoutAnimating()) {
        snapCover = true;
        updateHole();
        moving = true;
      } else if (my === snapTurn) {
        // 그사이 분할선을 잡았다 — 페이지는 그 자리에 선 채다
        snapSrc = null;
      }
    }
  }

  // 사진을 걸거나 걷으면 구멍도 그 자리에 맞춘다 — 그림이 바뀌는 같은 반응 플러시라 같은 프레임에 그려진다
  $effect(() => {
    void snapSrc;
    untrack(updateHole);
  });

  /** 다시 선 페이지가 앞으로 오고(또는 구멍으로 보이고) 두 프레임 뒤에 사진을 걷는다 */
  async function dropSnapWhenUp(p: WebPage): Promise<void> {
    const my = snapTurn;
    await webZSettled();
    await nextPaint();
    await nextPaint();
    if (my === snapTurn && page === p && shownState === true) snapSrc = null;
  }

  // 다른 탭을 누른 순간(`Tabs.svelte`) — 지금 그 자리에 보이는 페이지만 미리 찍는다. 슬라이드 중이면 지금 길(떠날 때 찍기)을 탄다
  $effect(() =>
    onWebSnapPrefetch(() => {
      const p = page;
      if (!p || !live || !canShow || shownState !== true || snapCover || leaving || tabSlide() !== null) return;
      const r = slotRect();
      if (r) prefetchWebSnap(p, webSnapSize(r));
    }),
  );

  // 배치 애니메이션(`withLayoutAnim`) — 지금 그 자리에 보이는 페이지만 사진으로 움직인다. 이미 사진인 타일은 그 사진 그대로 간다
  $effect(() =>
    onWebLayoutMove({
      box: () => {
        if (!page || !live || !canShow || shownState !== true || snapCover || leaving || moving || tabSlide() !== null) return null;
        return slotEl?.closest<HTMLElement>(".pane-box") ?? null;
      },
      move: (shoot, late) => (page ? moveSnap(page, shoot, late) : Promise.resolve()),
      settle: () => (moving = false),
    }),
  );

  $effect(() => {
    if (!layoutAnimating()) untrack(() => (moving = false));
  });

  // 떠난 탭이 다 숨었다 — 다음에 들어올 때 사진을 다시 고른다
  $effect(() => {
    if (visible || tabSlide() !== null || snapSrc === null) return;
    untrack(() => (snapSrc = null));
  });

  // 가림막이 올랐다 — 걸린 사진도 걷는다
  $effect(() => {
    webSnapEpoch();
    untrack(() => (snapSrc = null));
  });

  // 가림막이 페이지를 닫았다 — 다시 보일 때(가림막이 걷힌 뒤) 명세의 주소로 연다
  $effect(() => {
    const p = page;
    if (!p || !p.lost) return;
    untrack(() => reopen(reopenAddress(tab.url, p.url)));
  });

  /** 멈춘 페이지는 버리고 새 id 로 다시 연다 — 브라우저 프로세스가 죽었으면 그 페이지는 되살릴 수 없다 */
  function reopen(url: string): void {
    const old = page;
    parked = false;
    if (old) {
      shownState = null;
      page = null;
      dropWebPage(old);
    }
    snapTurn++;
    snapSrc = null;
    leaving = false;
    moving = false;
    snapCover = false;
    enterSeq = null;
    pump.reset();
    updateHole();
    pending = url;
  }

  onDestroy(() => {
    disposed = true;
    clearDragListeners();
    if (wakeTimer !== null) clearTimeout(wakeTimer);
    const p = page;
    page = null;
    if (p) dropWebPage(p);
    onpageobj(null);
  });

  // 페이지가 알린 주소 · 제목은 감싸개를 거쳐 명세로 — 배치 저장 · 템플릿 · 거울
  $effect(() => {
    const p = page;
    if (!p) return;
    const url = p.url;
    const title = p.title;
    untrack(() => onpage(url, title));
  });

  $effect(() => {
    const p = page;
    untrack(() => onpageobj(p));
  });

  // ── 주소 칸 · 이동 ──

  function go(url: string): void {
    if (observing) return;
    const p = page;
    if (p === null) {
      openError = null;
      focusOnOpen = true;
      pending = url;
      return;
    }
    if (p.crashed !== null) {
      reopen(url);
      return;
    }
    p.url = url;
    void p.run(() => invoke<string>("web_tile_navigate", { id: p.id, url })).catch((e: unknown) => {
      onnotice?.(stripReason(e instanceof Error ? e.message : String(e)));
    });
    wantWebPageFocus(p);
  }

  function submit(): void {
    const url = addressOrSearch(draft, settings.webSearchEngine);
    if (url === null) {
      invalid = true;
      onnotice?.(t("pane.web.onlyHttp"));
      return;
    }
    invalid = false;
    editing = false;
    closeSuggest();
    go(url);
  }

  async function beginEdit(): Promise<void> {
    if (observing) return;
    draft = shownUrl;
    invalid = false;
    editing = true;
    closeSuggest();
    await tick();
    inputEl?.focus({ preventScroll: true });
    inputEl?.select();
  }

  // ── 북마크 ── 더하기는 주소 칸 단추 하나, 여는 곳은 빈 타일 목록 · 주소 칸 제안 · 타일 ⋯ 메뉴 · 북마크 바 넷이다

  /** 저장할 수 있는 페이지 — 선 페이지의 http · https 주소 */
  const markUrl = $derived(live && page !== null && bookmarkFrom(page.url, "") !== null ? page.url : null);
  const marked = $derived(markUrl !== null && isWebBookmarked(markUrl));
  /** 지금 페이지의 아이콘 — 이동 중이거나 다른 사이트에서 받은 것이면 없다 */
  const pageIcon = $derived(
    page !== null && !page.loading && page.favicon !== null && page.favicon.origin === originOf(page.url) ? page.favicon.icon : null,
  );

  // 타일 아이콘(머리줄 · 탭) — 이동 중에도 같은 사이트면 앞의 것을 둔다(`web/favicon.ts` 의 `headIconStep`)
  $effect(() => {
    if (!current) return;
    const id = paneId;
    const p = live ? page : null;
    const origin = p ? originOf(p.url) : null;
    const icon = p?.favicon && p.favicon.origin === origin ? p.favicon.icon : null;
    untrack(() => showPaneFavicon(id, origin, icon));
  });

  // 북마크한 페이지를 열면 그 아이콘으로 고친다 — 더할 때 아직 오지 않은 아이콘도 여기서 든다
  $effect(() => {
    const url = markUrl;
    const icon = pageIcon;
    if (url !== null && icon !== null && marked) untrack(() => setWebBookmarkIcon(url, icon));
  });

  function toggleBookmark(): void {
    const p = page;
    const url = markUrl;
    if (p === null || url === null) return;
    if (isWebBookmarked(url)) {
      removeWebBookmark(url);
      return;
    }
    // 이동 중이면 제목은 아직 앞 페이지 것이다 — 비워 두면 호스트 이름으로 보인다
    if (addWebBookmark(url, p.loading ? "" : p.title, pageIcon) === "full") onnotice?.(t("pane.web.bookmark.full", { max: MAX_WEB_BOOKMARKS }));
  }

  function openBookmark(mark: WebBookmark): void {
    invalid = false;
    editing = false;
    closeSuggest();
    go(mark.url);
  }

  /** 가운데 클릭 · Ctrl+클릭 — 같은 타일의 새 페이지 탭(꽉 찼으면 감싸개가 옆 타일로) */
  function openBookmarkBeside(mark: WebBookmark): void {
    invalid = false;
    editing = false;
    closeSuggest();
    ontab({ open: mark.url });
  }

  /** 글을 친 뒤에만 제안한다 — 편집을 열 때의 글은 지금 주소라 그 페이지의 북마크가 걸린다 */
  let typed = $state(false);
  /** `-1` = 안 골랐다 — 그때 Enter 는 친 글로 간다 */
  let suggestSel = $state(-1);
  let addrEl = $state<HTMLDivElement | null>(null);
  let suggestEl = $state<HTMLDivElement | null>(null);
  const suggestions = $derived(typed && (editing || shownUrl === "") ? suggestBookmarks(webBookmarks(), draft) : []);
  const suggestId = $derived(`web-suggest-${paneId}`);

  function closeSuggest(): void {
    typed = false;
    suggestSel = -1;
  }

  function onAddressInput(): void {
    typed = true;
    suggestSel = -1;
  }

  // 머리줄 안의 주소 칸은 머리줄 상자에 잘린다 — 창 좌표(`fixed`)로 주소 칸 아래에 댄다
  $effect(() => {
    const el = suggestEl;
    const anchor = addrEl;
    if (!el || !anchor || suggestions.length === 0) return;
    const r = anchor.getBoundingClientRect();
    el.style.left = `${r.left}px`;
    el.style.top = `${r.bottom + DROPDOWN_GAP}px`;
    el.style.width = `${Math.max(r.width, 240)}px`;
    const bail = () => closeSuggest();
    window.addEventListener("resize", bail);
    return () => window.removeEventListener("resize", bail);
  });

  // ── 빈 타일 목록 · 북마크 바의 우클릭 메뉴 · 이름 바꾸기 · 끌어서 순서 ──
  type MarkMenuFrom = "empty" | "bar" | "more";
  let markMenu = $state<{ url: string; x: number; y: number; from: MarkMenuFrom } | null>(null);
  let markMenuEl = $state<HTMLDivElement | null>(null);
  let marksEl = $state<HTMLDivElement | null>(null);

  let renameMark = $state<{ url: string; title: string; from: MarkMenuFrom } | null>(null);
  let renameModalEl = $state<HTMLDivElement | null>(null);
  let renameInputEl = $state<HTMLInputElement | null>(null);

  // 끄는 동안 두 표면은 미리보기 순서(`dragList`)로 그리고 이웃은 FLIP 으로 비켜선다 — 끄는 항목 자리는 빈칸, 커서는 잔상이 따라간다
  type MarkSurface = "bar" | "empty";
  let marksInEl = $state<HTMLDivElement | null>(null);
  let dragUrl = $state<string | null>(null);
  let dragSurface = $state<MarkSurface | null>(null);
  /** `moveBookmark` 의 `beforeUrl` — 미리보기 순서는 커밋된 목록에서 늘 다시 만든다(다른 창이 목록을 바꿔도 어긋나지 않게) */
  let dragBefore = $state<string | null>(null);
  let ghost = $state<{ x: number; y: number; w: number; h: number } | null>(null);
  let suppressClick = false;
  let dragSession: {
    url: string;
    surface: MarkSurface;
    startX: number;
    startY: number;
    active: boolean;
    /** 항목 안에서 잡은 자리 */
    ox: number;
    oy: number;
    /** 잔상은 한 축으로만 움직인다 — `fixed` = 다른 축 자리 · `lo`~`hi` = 움직이는 축의 범위 */
    fixed: number;
    lo: number;
    hi: number;
  } | null = null;
  let dragClean: (() => void) | null = null;

  const dragList = $derived(dragUrl !== null ? moveBookmark(webBookmarks(), dragUrl, dragBefore) : null);
  const barMarks = $derived(dragSurface === "bar" && dragList ? dragList : webBookmarks());
  const emptyMarks = $derived(dragSurface === "empty" && dragList ? dragList : webBookmarks());
  const dragMark = $derived(dragUrl !== null ? (webBookmarks().find((b) => b.url === dragUrl) ?? null) : null);

  function clearDragListeners(): void {
    dragClean?.();
    dragClean = null;
    dragSession = null;
    dragUrl = null;
    dragSurface = null;
    dragBefore = null;
    ghost = null;
  }

  // 다른 창이 끄는 항목을 지웠으면 조용히 끝낸다
  $effect(() => {
    const url = dragUrl;
    if (url !== null && dragMark === null) untrack(clearDragListeners);
  });

  function markHost(surface: MarkSurface): HTMLElement | null {
    return surface === "bar" ? bmTrackEl : marksInEl;
  }

  async function flipMarks(surface: MarkSurface, change: () => void, pop: string | null = null): Promise<void> {
    const host = markHost(surface);
    const axis = surface === "bar" ? "x" : "y";
    const before = host ? measureStarts(host, axis) : null;
    change();
    if (!host || !before) return;
    await tick();
    if (host.isConnected) playFlip(host, before, pop, axis);
  }

  function beginMarkDrag(s: NonNullable<typeof dragSession>): boolean {
    const host = markHost(s.surface);
    const el = host?.querySelector<HTMLElement>(`[data-web-bookmark="${CSS.escape(s.url)}"]`);
    if (!host || !el) return false;
    const r = el.getBoundingClientRect();
    s.ox = s.startX - r.left;
    s.oy = s.startY - r.top;
    if (s.surface === "bar") {
      // 바 아래는 앱 위에 서는 페이지(네이티브 창)라 그리로 나간 잔상은 가려진다 — 바 안에서 가로로만
      const track = host.getBoundingClientRect();
      s.fixed = r.top;
      s.lo = track.left;
      s.hi = track.right - r.width;
    } else {
      const all = host.querySelectorAll<HTMLElement>("[data-web-bookmark]");
      const first = all[0]!.getBoundingClientRect();
      const last = all[all.length - 1]!.getBoundingClientRect();
      const view = marksEl?.getBoundingClientRect();
      s.fixed = r.left;
      s.lo = Math.max(first.top, view?.top ?? -Infinity);
      s.hi = Math.min(last.bottom, view?.bottom ?? Infinity) - r.height;
    }
    ghost = { x: r.left, y: r.top, w: r.width, h: r.height };
    const list = webBookmarks();
    dragBefore = list[list.findIndex((b) => b.url === s.url) + 1]?.url ?? null;
    dragSurface = s.surface;
    dragUrl = s.url;
    return true;
  }

  function moveMarkDrag(s: NonNullable<typeof dragSession>, x: number, y: number): void {
    const clamp = (v: number) => Math.max(s.lo, Math.min(v, s.hi));
    if (ghost) ghost = s.surface === "bar" ? { ...ghost, x: clamp(x - s.ox), y: s.fixed } : { ...ghost, x: s.fixed, y: clamp(y - s.oy) };
    const host = markHost(s.surface);
    if (!host) return;
    const order = (s.surface === "bar" ? barMarks : emptyMarks).map((b) => b.url);
    const slots = bookmarkDragSlots(order, s.url, s.surface === "bar" ? bmVisible : order.length);
    const axis = s.surface === "bar" ? "x" : "y";
    const before = bookmarkDropBefore(slots, insertIndexAt(host, slots.rest, axis === "x" ? x : y, axis));
    if (before !== dragBefore) void flipMarks(s.surface, () => (dragBefore = before));
  }

  function startMarkDrag(ev: PointerEvent, url: string, surface: MarkSurface): void {
    if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || markMenu !== null) return;
    clearDragListeners();
    const s = { url, surface, startX: ev.clientX, startY: ev.clientY, active: false, ox: 0, oy: 0, fixed: 0, lo: 0, hi: 0 };
    dragSession = s;
    const onMove = (me: PointerEvent) => {
      if (dragSession !== s) return;
      if (!s.active) {
        if (Math.hypot(me.clientX - s.startX, me.clientY - s.startY) < 5) return;
        if (!beginMarkDrag(s)) return clearDragListeners();
        s.active = true;
      }
      moveMarkDrag(s, me.clientX, me.clientY);
    };
    const onEnd = () => {
      if (dragSession !== s) return;
      if (!s.active) return clearDragListeners();
      const before = dragBefore;
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      void flipMarks(s.surface, () => {
        moveWebBookmark(s.url, before);
        clearDragListeners();
      }, s.url);
    };
    const onCancel = () => {
      if (dragSession !== s) return;
      if (!s.active) return clearDragListeners();
      void flipMarks(s.surface, clearDragListeners);
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onEnd, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("blur", onCancel);
    dragClean = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onEnd, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("blur", onCancel);
    };
  }

  function focusBookmarkTrigger(url: string, from: MarkMenuFrom): void {
    if (from === "more") {
      bmMoreEl?.focus();
      return;
    }
    const host = from === "bar" ? bmTrackEl : marksEl;
    host?.querySelector<HTMLElement>(`[data-web-bookmark="${CSS.escape(url)}"]`)?.focus();
  }

  function openMarkMenu(url: string, x: number, y: number, from: MarkMenuFrom): void {
    markMenu = {
      url,
      x: Math.max(4, Math.min(x, window.innerWidth - 196)),
      y: Math.max(4, Math.min(y, window.innerHeight - 124)),
      from,
    };
    void tick().then(() => markMenuEl?.querySelector<HTMLElement>("[role='menuitem']")?.focus());
  }

  function closeMarkMenu(back = false): void {
    const cur = markMenu;
    markMenu = null;
    if (!back || !cur) return;
    focusBookmarkTrigger(cur.url, cur.from);
  }

  function openFromMarkMenu(): void {
    runOnMenu(() => markMenu, () => (markMenu = null), (cur) => {
      const target = webBookmarks().find((b) => b.url === cur.url);
      if (target) openWebLink(target.url, { to: "tile", fresh: true, near: paneId });
    });
  }

  function renameFromMarkMenu(): void {
    runOnMenu(() => markMenu, () => (markMenu = null), (cur) => {
      const target = webBookmarks().find((b) => b.url === cur.url);
      if (!target) return;
      renameMark = { url: target.url, title: target.title, from: cur.from };
      if (page?.focused) void invoke("web_tile_focus_app").catch(() => {});
      void tick().then(() => {
        renameInputEl?.focus({ preventScroll: true });
        renameInputEl?.select();
      });
    });
  }

  /** 스냅샷 → 닫기 → 빼기 (docs/conventions.md "메뉴를 닫는 코드") */
  function removeFromMarkMenu(): void {
    runOnMenu(() => markMenu, () => (markMenu = null), (cur) => {
      removeWebBookmark(cur.url);
      if (cur.from === "empty") inputEl?.focus({ preventScroll: true });
    });
  }

  function closeRenameMark(back = true): void {
    const cur = renameMark;
    renameMark = null;
    if (!back || !cur) return;
    void tick().then(() => focusBookmarkTrigger(cur.url, cur.from));
  }

  function submitRenameMark(): void {
    const cur = renameMark;
    if (!cur) return;
    renameWebBookmark(cur.url, cur.title);
    closeRenameMark(true);
  }

  function onMarkMenuKey(ev: KeyboardEvent): void {
    ev.stopPropagation();
    if (ev.code === "Escape") {
      ev.preventDefault();
      closeMarkMenu(true);
      return;
    }
    const menu = markMenuEl;
    if (!menu || !["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not([disabled])"));
    if (items.length === 0) return;
    ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      ev.key === "Home"
        ? 0
        : ev.key === "End"
          ? items.length - 1
          : at < 0
            ? ev.key === "ArrowDown"
              ? 0
              : items.length - 1
            : (at + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  function onMarkKey(ev: KeyboardEvent, url: string, from: MarkMenuFrom): void {
    if (ev.key !== "ContextMenu" && !(ev.key === "F10" && ev.shiftKey)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    openMarkMenu(url, r.left + 40, r.bottom - 4, from);
  }

  // ── 북마크 바 · 넘침 메뉴 ──
  const BM_GAP = 2;
  const BM_MORE_W = 24;
  const bookmarksBar = $derived(webBookmarksBarShown());
  let bmBarEl = $state<HTMLDivElement | null>(null);
  let bmTrackEl = $state<HTMLDivElement | null>(null);
  let bmMoreEl = $state<HTMLButtonElement | null>(null);
  let bmMoreMenuEl = $state<HTMLDivElement | null>(null);
  let bmVisible = $state<number>(MAX_WEB_BOOKMARKS);
  let morePos = $state<{ left: number; top: number } | null>(null);
  const bmOverflow = $derived(webBookmarks().slice(bmVisible));

  function measureBookmarkBar(): void {
    // 끄는 동안 재면 미리보기 순서에 따라 넘침 개수가 흔들린다 — 끝나면 아래 효과가 다시 잰다
    if (dragSurface === "bar") return;
    const bar = bmBarEl;
    const track = bmTrackEl;
    if (!bar || !track) {
      bmVisible = MAX_WEB_BOOKMARKS;
      return;
    }
    const cs = getComputedStyle(bar);
    const available = bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const widths = Array.from(track.children, (el) => (el as HTMLElement).offsetWidth);
    bmVisible = fitBookmarkBar(widths, available, BM_GAP, BM_MORE_W);
  }

  $effect(() => {
    const bar = bmBarEl;
    if (!bar) return;
    const ro = new ResizeObserver(() => measureBookmarkBar());
    ro.observe(bar);
    return () => ro.disconnect();
  });

  $effect(() => {
    if (!bookmarksBar) return;
    void webBookmarks();
    measureBookmarkBar();
  });

  // 북마크 바를 켜고 끌 때 `.slot` 높이가 달라진다 — 구멍과 WebView2 자리를 곧바로 맞춘다
  $effect(() => {
    void bookmarksBar;
    untrack(sync);
  });

  $effect(() => {
    if (!bookmarksBar || bmOverflow.length === 0) morePos = null;
  });

  $effect(() => {
    if (morePos === null) return;
    const onDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (bmMoreMenuEl?.contains(target) || bmMoreEl?.contains(target)) return;
      closeMore();
    };
    const bail = () => closeMore();
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", bail);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", bail);
    };
  });

  function closeMore(back = false): void {
    if (morePos === null) return;
    morePos = null;
    if (back) bmMoreEl?.focus();
  }

  async function toggleMore(): Promise<void> {
    if (morePos !== null) {
      closeMore();
      return;
    }
    const btn = bmMoreEl;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const estW = 220;
    morePos = {
      left: Math.max(8, Math.min(r.right - estW, window.innerWidth - estW - 8)),
      top: r.bottom + DROPDOWN_GAP,
    };
    await tick();
    const menu = bmMoreMenuEl;
    if (!menu || morePos === null) return;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    morePos = {
      left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)),
      top: Math.max(8, Math.min(r.bottom + DROPDOWN_GAP, window.innerHeight - h - 8)),
    };
    menu.querySelector<HTMLElement>("[role='menuitem']")?.focus();
  }

  function onMoreMenuKey(ev: KeyboardEvent): void {
    const menu = bmMoreMenuEl;
    if (!menu) return;
    if (ev.code === "Escape" || ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeMore(true);
      return;
    }
    if (ev.key === "Tab") {
      closeMore();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not([disabled])"));
    if (items.length === 0) return;
    ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      ev.key === "Home"
        ? 0
        : ev.key === "End"
          ? items.length - 1
          : at < 0
            ? ev.key === "ArrowDown"
              ? 0
              : items.length - 1
            : (at + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  function onAddressKey(ev: KeyboardEvent): void {
    if (ev.isComposing) return;
    const n = suggestions.length;
    if (n > 0 && (ev.key === "ArrowDown" || ev.key === "ArrowUp")) {
      // 안 고름(-1)을 거쳐 돈다
      ev.preventDefault();
      suggestSel = ((suggestSel + 1 + (ev.key === "ArrowDown" ? 1 : n)) % (n + 1)) - 1;
      return;
    }
    if (n > 0 && ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeSuggest();
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const picked = suggestSel >= 0 ? suggestions[suggestSel] : undefined;
      if (picked) openBookmark(picked);
      else submit();
    } else if (ev.key === "Escape" && (editing || invalid)) {
      ev.preventDefault();
      ev.stopPropagation();
      invalid = false;
      draft = shownUrl;
      if (shownUrl !== "") {
        editing = false;
        rootEl?.focus({ preventScroll: true });
      }
    }
  }

  function onAddressBlur(): void {
    if (shownUrl !== "") editing = false;
    invalid = false;
    closeSuggest();
  }

  /** 앱이 이 타일로 포커스를 옮겼다(타일 이동 · 모달 닫기 · 주소 칸 Esc) — 페이지가 있으면 페이지로, 빈 타일이면 주소 칸으로 */
  function onRootFocus(ev: FocusEvent): void {
    if (ev.target !== rootEl) return;
    const p = page;
    if (p !== null) {
      if (live && !p.focused) wantWebPageFocus(p);
      return;
    }
    if (pending !== "") return;
    draft = "";
    void tick().then(() => inputEl?.focus({ preventScroll: true }));
  }

  // 페이지가 키보드를 쥔 채 포커스 타일이 다른 타일로 갔다(넘어온 단축키 · 앱 코드) — 키보드를 앱으로. 바뀐 순간에만 본다
  let wasActive = false;
  $effect(() => {
    const now = active;
    untrack(() => {
      if (wasActive && !now && page?.focused) void invoke("web_tile_focus_app").catch(() => {});
      wasActive = now;
    });
  });

  const kb = $derived(settings.current.keybindings);
  function shortcutHint(id: string): string {
    const combo = effectiveCombo(id, kb);
    return combo ? displayCombo(combo) : "";
  }
  function withShortcut(label: string, id: string): string {
    const hint = shortcutHint(id);
    return hint ? `${label} (${hint})` : label;
  }

  function toggleMute(): void {
    const p = page;
    if (!p || !live) return;
    void setWebPageMuted(p, !p.muted).catch((e: unknown) =>
      onnotice?.(stripReason(e instanceof Error ? e.message : String(e))),
    );
  }

  function applyZoom(factor: number, saveOrigin: string | null = null): void {
    if (observing) return;
    const p = page;
    if (!p || !live) return;
    const next = clampZoom(factor);
    if (saveOrigin !== null) setWebZoomForOrigin(saveOrigin, next);
    zoomBusy = true;
    void setWebPageZoom(p, next)
      .catch((e: unknown) => onnotice?.(stripReason(e instanceof Error ? e.message : String(e))))
      .finally(() => {
        zoomBusy = false;
        if (page === p) zoomValue = p.zoom;
      });
  }

  let zoomOrigin: string | null = null;
  let zoomValue: number | null = null;
  let zoomBusy = false;

  $effect(() => {
    const p = live ? page : null;
    if (!p) {
      zoomOrigin = null;
      zoomValue = null;
      zoomBusy = false;
      return;
    }
    const origin = originOf(p.url);
    const zoom = p.zoom;
    const busy = p.loading;
    untrack(() => {
      if (origin !== zoomOrigin) {
        zoomOrigin = origin;
        zoomValue = null;
        const want = webZoomForOrigin(origin);
        if (Math.abs(want - zoom) >= 0.005) {
          zoomBusy = true;
          void setWebPageZoom(p, want)
            .catch(() => {})
            .finally(() => {
              zoomBusy = false;
              if (page === p) zoomValue = p.zoom;
            });
        } else {
          zoomValue = zoom;
        }
        return;
      }
      if (busy || zoomBusy || origin === null) return;
      if (zoomValue === null || Math.abs(zoomValue - zoom) >= 0.001) {
        zoomValue = zoom;
        setWebZoomForOrigin(origin, zoom);
      }
    });
  });

  /** `web` 층 단축키 — 페이지에서 넘어왔거나 앱 쪽 도구줄에서 눌렸다 */
  function runWebAction(id: string): void {
    switch (id) {
      case "web-address":
        // 치던 글은 지우지 않고 고르기만 한다
        if (editing && inputEl) {
          inputEl.focus({ preventScroll: true });
          inputEl.select();
          return;
        }
        // 페이지가 키보드를 쥐고 있었으면 앱으로 가져와야 주소 칸에 글이 들어간다
        void beginEdit().then(() => invoke("web_tile_focus_app").catch(() => {}));
        return;
      case "web-devtools":
        runTool("devtools");
        return;
      case "web-back":
        navHistory("back");
        return;
      case "web-forward":
        navHistory("forward");
        return;
      case "web-bookmark":
        toggleBookmark();
        return;
      case "web-bookmarks-bar":
        toggleWebBookmarksBar();
        return;
      case "web-new-tab":
        ontab("new");
        return;
      case "web-close-tab":
        ontab("close");
        return;
      case "web-next-tab":
        ontab("next");
        return;
      case "web-prev-tab":
        ontab("prev");
        return;
    }
  }

  function onRootKey(ev: KeyboardEvent): void {
    if (markMenu !== null || renameMark !== null) return;
    const combo = comboFromEvent(ev);
    const id = combo === null ? undefined : resolveBindings(kb).web.get(combo);
    if (id === undefined) return;
    if ((id === "web-back" || id === "web-forward" || id === "web-bookmark") && isEditableTarget(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    runWebAction(id);
  }

  function navHistory(action: "back" | "forward" | "reload" | "stop"): void {
    if (observing) return;
    const p = page;
    if (!p || !p.opened) return;
    if (action === "reload" && p.crashed !== null) {
      reopen(p.url || shownUrl);
      return;
    }
    void p.run(() => invoke("web_tile_history", { id: p.id, action })).catch(() => {});
  }

  /** 페이지를 짓지 못했다(`openError`) — 같은 주소로 다시 짓는다 */
  function retry(): void {
    const url = shownUrl;
    openError = null;
    if (url !== "") pending = url;
  }

  /** 페이지가 뒤에 있을 때만 여기까지 온다 — 겹친 수동 면을 빼고 페이지를 올린다 */
  function onSlotPointerDown(): void {
    if (!page || !live || observing) return;
    suppressWebFloats();
    wantWebPageFocus(page);
  }

  // ── ⋯ 메뉴(머리줄이 있을 때) ──

  function menuItems(): PaneMenuRow[] {
    const opened = page?.opened === true;
    const http = webHost(shownUrl) !== "";
    const marks = webBookmarks();
    const curZoom = page?.zoom ?? 1.0;
    const pct = zoomPercent(curZoom);
    return [
      { action: "tool:reload", label: t("pane.web.reload"), icon: "refresh", disabled: !opened },
      {
        action: "tool:mute",
        label: page?.muted ? t("pane.web.audio.unmute") : t("pane.web.audio.mute"),
        icon: page?.muted ? "volume-up" : "volume-off",
        disabled: !live,
      },
      {
        flyout: "zoom",
        label: t("pane.web.menu.zoom", { pct }),
        icon: "zoom-in",
        disabled: !live || undefined,
        children: [
          { action: "tool:zoom-in", label: t("pane.web.menu.zoomIn"), icon: "zoom-in" },
          { action: "tool:zoom-out", label: t("pane.web.menu.zoomOut"), icon: "zoom-out" },
          { action: "tool:zoom-reset", label: t("pane.web.menu.zoomReset"), icon: "reset", disabled: isDefaultZoom(curZoom) },
        ],
      },
      { action: "tool:copy-url", label: t("pane.web.menu.copyUrl"), icon: "copy", disabled: shownUrl === "" },
      { action: "tool:external", label: t("pane.web.menu.external"), icon: "external", disabled: !http },
      {
        action: "tool:devtools",
        label: t("pane.web.menu.devtools"),
        icon: "code",
        disabled: !opened || page?.crashed != null,
        hint: shortcutHint("web-devtools") || undefined,
      },
      {
        flyout: "bookmarks",
        label: t("pane.web.bookmarks"),
        icon: "bookmark",
        separator: true,
        disabled: marks.length === 0 || undefined,
        title: marks.length === 0 ? t("pane.web.bookmarks.empty") : undefined,
        children: marks.map((mark) => ({
          action: bookmarkToolAction(mark.url),
          label: bookmarkName(mark),
          icon: mark.icon ? null : "globe",
          iconSrc: mark.icon,
          title: mark.url,
        })),
      },
      {
        action: "tool:bookmarks-bar",
        label: t("pane.web.menu.bookmarksBar"),
        icon: null,
        checkbox: true,
        checked: webBookmarksBarShown(),
        hint: shortcutHint("web-bookmarks-bar") || undefined,
      },
    ];
  }

  function runTool(key: string): void {
    const bookmarkUrl = bookmarkUrlFromTool(key);
    if (bookmarkUrl !== null) {
      invalid = false;
      editing = false;
      closeSuggest();
      go(bookmarkUrl);
      return;
    }
    const url = shownUrl;
    switch (key) {
      case "bookmarks-bar":
        toggleWebBookmarksBar();
        return;
      case "mute":
        toggleMute();
        return;
      case "zoom-in":
        if (page && live) applyZoom(stepZoom(page.zoom, "in"), originOf(page.url));
        return;
      case "zoom-out":
        if (page && live) applyZoom(stepZoom(page.zoom, "out"), originOf(page.url));
        return;
      case "zoom-reset":
        if (page && live) applyZoom(1.0, originOf(page.url));
        return;
      case "reload":
        navHistory("reload");
        return;
      case "copy-url":
        if (url === "") return;
        void writeClipboard(url).then((ok) =>
          onnotice?.(ok ? t("pane.web.copied") : t("pane.term.clipboard.write_failed")),
        );
        return;
      case "external":
        if (webHost(url) === "") return;
        void openUrl(url).catch((e: unknown) => onnotice?.(stripReason(e instanceof Error ? e.message : String(e))));
        return;
      case "devtools": {
        const p = page;
        if (!p?.opened) return;
        void invoke("web_tile_devtools", { id: p.id }).catch((e: unknown) =>
          onnotice?.(stripReason(e instanceof Error ? e.message : String(e))),
        );
        return;
      }
    }
  }

  $effect(() => {
    if (!current) return;
    const id = paneId;
    // 탭 줄이 머리줄의 아이콘 · 이름 자리까지 쓴다(탭이 하나여도) — 읽는 중 고리는 탭마다 선다
    return setPaneTools(id, { bar: strip, replaceName: true, hideIcon: true, menu: menuItems, run: runTool });
  });
</script>

{#snippet webBar()}
  <div class="bar" role="presentation">
    <div class="nav" data-head-act role="group" aria-label={t("pane.web.nav")}>
      <button
        type="button"
        class="btn ico"
        disabled={observing || !page?.back}
        title={withShortcut(t("pane.web.back"), "web-back")}
        aria-label={t("pane.web.back")}
        onclick={() => navHistory("back")}><UiIcon name="chevron-left" size={14} /></button
      >
      <button
        type="button"
        class="btn ico"
        disabled={observing || !page?.forward}
        title={withShortcut(t("pane.web.forward"), "web-forward")}
        aria-label={t("pane.web.forward")}
        onclick={() => navHistory("forward")}><UiIcon name="chevron" size={14} /></button
      >
      <!-- 열기 전에도 자리는 둔다 — 주소 칸이 옆으로 밀리지 않게 -->
      <button
        type="button"
        class="btn ico"
        data-web-reload
        disabled={observing || !page?.opened}
        title={loading ? t("pane.web.stop") : t("pane.web.reload")}
        aria-label={loading ? t("pane.web.stop") : t("pane.web.reload")}
        onclick={() => navHistory(loading ? "stop" : "reload")}><UiIcon name={loading ? "close" : "refresh"} size={14} /></button
      >
    </div>
    {#if live && page && page.control !== "idle"}
      {@const p = page}
      <button
        type="button"
        class="addr-zoom control"
        data-web-control={p.control}
        disabled={p.control === "pending" || (p.control === "local" && loading)}
        onclick={() => switchControl(p)}
      >
        <UiIcon name="ai" size={13} />
        {t(p.control === "local" ? "pane.mirror.cast.handBack" : p.control === "pending" ? "pane.mirror.cast.taking" : "pane.mirror.cast.take")}
      </button>
    {/if}
    <div class="addr" class:editing={editing || shownUrl === ""} class:invalid bind:this={addrEl}>
      {#if editing || shownUrl === ""}
        <input
          bind:this={inputEl}
          readonly={observing}
          bind:value={draft}
          class="addr-input"
          type="text"
          spellcheck="false"
          autocomplete="off"
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls={suggestions.length > 0 ? suggestId : undefined}
          aria-activedescendant={suggestSel >= 0 ? `${suggestId}-${suggestSel}` : undefined}
          aria-autocomplete="list"
          aria-label={t("pane.web.address")}
          placeholder={t("pane.web.address.placeholder")}
          oninput={onAddressInput}
          onkeydown={onAddressKey}
          onblur={onAddressBlur}
        />
      {:else}
        <button type="button" class="addr-view" disabled={observing} title={shownUrl} aria-label={t("pane.web.address")} onclick={() => void beginEdit()}
          ><span class="dim">{parts.scheme}</span><span class="host">{parts.host}</span><span class="dim">{parts.rest}</span></button
        >
      {/if}
      {#if live && page && !observing && !isDefaultZoom(page.zoom)}
        {@const pct = zoomPercent(page.zoom)}
        <button
          type="button"
          class="addr-zoom"
          data-web-zoom-reset
          title={t("pane.web.zoom.reset", { pct })}
          aria-label={t("pane.web.zoom.reset", { pct })}
          onclick={() => {
            const p = page;
            if (p) applyZoom(1.0, originOf(p.url));
          }}>{pct}%</button
        >
      {/if}
      {#if live && page && (page.playingAudio || page.muted)}
        <button
          type="button"
          class="addr-btn audio-btn"
          class:muted={page.muted}
          data-web-audio-toggle
          aria-pressed={page.muted}
          title={page.muted ? t("pane.web.audio.muted") : t("pane.web.audio.playing")}
          aria-label={page.muted ? t("pane.web.audio.muted") : t("pane.web.audio.playing")}
          onclick={toggleMute}><UiIcon name={page.muted ? "volume-off" : "volume-up"} size={13} /></button
        >
      {/if}
      {#if markUrl !== null}
        <button
          type="button"
          class="addr-btn"
          class:marked
          data-web-bookmark-toggle
          aria-pressed={marked}
          title={withShortcut(marked ? t("pane.web.bookmark.remove") : t("pane.web.bookmark.add"), "web-bookmark")}
          aria-label={marked ? t("pane.web.bookmark.remove") : t("pane.web.bookmark.add")}
          onclick={toggleBookmark}><UiIcon name="bookmark" size={13} filled={marked} /></button
        >
      {/if}
    </div>
    {#if suggestions.length > 0}
      <!-- 포커스는 주소 칸에 둔다 — 줄을 눌러도 칸이 포커스를 잃지 않게 `mousedown` 의 기본 동작을 막는다 -->
      <div
        class="suggest menu-surface md3-list"
        id={suggestId}
        role="listbox"
        aria-label={t("pane.web.bookmark.suggest")}
        data-web-suggest
        bind:this={suggestEl}
      >
        {#each suggestions as mark, i (mark.url)}
          <div
            class="menu-row sug"
            class:selected={i === suggestSel}
            id="{suggestId}-{i}"
            role="option"
            tabindex="-1"
            aria-selected={i === suggestSel}
            title={mark.url}
            onmousedown={(ev) => ev.preventDefault()}
            onauxclick={(ev) => {
              if (ev.button !== 1) return;
              ev.preventDefault();
              openBookmarkBeside(mark);
            }}
            onclick={(ev) => (bookmarkOpenBeside(ev) ? openBookmarkBeside(mark) : openBookmark(mark))}
            onkeydown={() => {}}
          >
            {#if mark.icon}
              <img class="sug-ico" src={mark.icon} alt="" draggable="false" />
            {:else}
              <UiIcon name="bookmark" size={14} />
            {/if}
            <span class="sug-name">{bookmarkName(mark)}</span>
            <span class="sug-addr">{bookmarkAddress(mark)}</span>
          </div>
        {/each}
      </div>
    {/if}
    {#if loading}<span class="progress" aria-hidden="true"></span>{/if}
  </div>
{/snippet}

<!-- 데이터 속성은 고른 탭만 단다 — `PaneHost` 의 `:has()` 가 숨은 탭의 것을 집지 않게 -->
<div
  class="web"
  class:off={!current}
  bind:this={rootEl}
  tabindex="-1"
  role="presentation"
  data-tile-focus={current ? "" : undefined}
  data-web-current={current ? "" : undefined}
  data-page-focus={current && page?.focused ? "" : undefined}
  onfocus={onRootFocus}
  onkeydown={onRootKey}
>
  {#if !inHead}{@render strip(false)}{/if}
  {@render webBar()}
  {#if bookmarksBar && current}
    <div class="bm-bar" role="toolbar" aria-label={t("pane.web.bookmarksBar")} data-web-bookmarks-bar bind:this={bmBarEl}>
      {#if webBookmarks().length === 0}
        <span class="bm-empty">{t("pane.web.bookmarksBar.empty")}</span>
      {:else}
        <div class="bm-track" bind:this={bmTrackEl}>
          {#each barMarks as mark, i (mark.url)}
            <button
              type="button"
              class="bm-item"
              class:active={markUrl === mark.url}
              class:menued={markMenu?.url === mark.url && markMenu.from === "bar"}
              class:lifted={dragUrl === mark.url && dragSurface === "bar"}
              class:bm-hidden={i >= bmVisible}
              aria-hidden={i >= bmVisible ? "true" : undefined}
              tabindex={i >= bmVisible ? -1 : undefined}
              data-flip-id={i < bmVisible ? mark.url : undefined}
              data-web-bookmark={mark.url}
              title={mark.url}
              onmousedown={(ev) => {
                if (ev.button === 1) ev.preventDefault();
              }}
              onpointerdown={(ev) => startMarkDrag(ev, mark.url, "bar")}
              onauxclick={(ev) => {
                if (ev.button !== 1) return;
                ev.preventDefault();
                openBookmarkBeside(mark);
              }}
              onclick={(ev) => {
                if (suppressClick) return;
                if (bookmarkOpenBeside(ev)) openBookmarkBeside(mark);
                else openBookmark(mark);
              }}
              oncontextmenu={(ev) => {
                ev.preventDefault();
                openMarkMenu(mark.url, ev.clientX, ev.clientY, "bar");
              }}
              onkeydown={(ev) => onMarkKey(ev, mark.url, "bar")}
            >
              {#if mark.icon}
                <img class="bm-ico" src={mark.icon} alt="" draggable="false" />
              {:else}
                <UiIcon name="globe" size={14} />
              {/if}
              <span class="bm-name">{bookmarkName(mark)}</span>
            </button>
          {/each}
        </div>
        {#if bmOverflow.length > 0}
          <button
            type="button"
            class="bm-more"
            bind:this={bmMoreEl}
            data-web-bookmarks-more
            aria-haspopup="menu"
            aria-expanded={morePos !== null}
            title={t("pane.web.bookmarksBar.more", { count: bmOverflow.length })}
            aria-label={t("pane.web.bookmarksBar.more", { count: bmOverflow.length })}
            onclick={() => void toggleMore()}><UiIcon name="more" size={14} /></button
          >
        {/if}
      {/if}
    </div>
  {/if}

  <!-- AI_VIEW와 같은 비율로 호스트와 구멍을 함께 줄인다. 관찰 중에도 기존 자리·사진 처리를 그대로 쓴다. -->
  <div class="viewport" class:observing>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="slot"
    class:live
    class:web-live={live && current}
    bind:this={slotEl}
    style:--web-band={page?.bg ?? null}
    onpointerdown={onSlotPointerDown}
  >
    {#if live}
      <div class="band" bind:this={bandEl} aria-hidden="true"></div>
      {#if snapSrc !== null}
        <img
          class="snap"
          bind:this={snapEl}
          src={snapSrc}
          alt=""
          aria-hidden="true"
          draggable="false"
          style:width="{snapW}px"
          style:height="{snapH}px"
          style:border-radius="0 0 {snapRadius}px {snapRadius}px"
        />
      {/if}
    {:else if page?.crashed != null}
      <EmptyState icon="warning" text={t("pane.web.crashed")}>
        {#snippet action()}
          <button type="button" class="act" onclick={() => navHistory("reload")}>{t("pane.web.crashed.reload")}</button>
        {/snippet}
      </EmptyState>
    {:else if openError !== null}
      <EmptyState icon="warning" text={t("pane.web.openFailed", { reason: openError })}>
        {#snippet action()}
          <button type="button" class="act" onclick={retry}>{t("pane.web.retry")}</button>
        {/snippet}
      </EmptyState>
    {:else if page === null && pending === ""}
      {#if webBookmarks().length > 0}
        <div class="marks" data-web-bookmarks bind:this={marksEl}>
          <div class="marks-in" role="group" aria-label={t("pane.web.bookmarks")} bind:this={marksInEl}>
            <h4 class="marks-head">{t("pane.web.bookmarks")}</h4>
            {#each emptyMarks as mark (mark.url)}
              <button
                type="button"
                class="mark"
                class:menued={markMenu?.url === mark.url && markMenu.from === "empty"}
                class:lifted={dragUrl === mark.url && dragSurface === "empty"}
                data-flip-id={mark.url}
                data-web-bookmark={mark.url}
                title={mark.url}
                onmousedown={(ev) => {
                  if (ev.button === 1) ev.preventDefault();
                }}
                onpointerdown={(ev) => startMarkDrag(ev, mark.url, "empty")}
                onauxclick={(ev) => {
                  if (ev.button !== 1) return;
                  ev.preventDefault();
                  openBookmarkBeside(mark);
                }}
                onclick={(ev) => {
                  if (suppressClick) return;
                  if (bookmarkOpenBeside(ev)) openBookmarkBeside(mark);
                  else openBookmark(mark);
                }}
                oncontextmenu={(ev) => {
                  ev.preventDefault();
                  openMarkMenu(mark.url, ev.clientX, ev.clientY, "empty");
                }}
                onkeydown={(ev) => onMarkKey(ev, mark.url, "empty")}
              >
                <span class="mark-lead" class:pic={mark.icon !== undefined} aria-hidden="true">
                  {#if mark.icon}
                    <img src={mark.icon} alt="" draggable="false" />
                  {:else}
                    <UiIcon name="globe" size={16} />
                  {/if}
                </span>
                <span class="mark-name">{bookmarkName(mark)}</span>
                <span class="mark-host">{webHost(mark.url)}</span>
              </button>
            {/each}
          </div>
        </div>
      {:else}
        <EmptyState icon="globe" text={t("pane.web.empty")} />
      {/if}
    {/if}
  </div>
  <!-- 슬롯 그림자 위에 빛을 그린다. -->
  {#if observing && page && current && wantShown}
    <WebControlLight hit={page.aiHit} />
  {/if}
  </div>
</div>

<!-- 끌기 잔상 — 바 · 목록 안에만 머물러 페이지와 겹치지 않으니 떠 있는 면 표식(`data-float`)을 달지 않는다 -->
{#if ghost && dragMark}
  {#if dragSurface === "bar"}
    <span
      class="bm-item mark-ghost"
      aria-hidden="true"
      data-web-bookmark-ghost
      style:left="{ghost.x}px"
      style:top="{ghost.y}px"
      style:width="{ghost.w}px"
      style:height="{ghost.h}px"
    >
      {#if dragMark.icon}
        <img class="bm-ico" src={dragMark.icon} alt="" draggable="false" />
      {:else}
        <UiIcon name="globe" size={14} />
      {/if}
      <span class="bm-name">{bookmarkName(dragMark)}</span>
    </span>
  {:else}
    <span
      class="mark mark-ghost"
      aria-hidden="true"
      data-web-bookmark-ghost
      style:left="{ghost.x}px"
      style:top="{ghost.y}px"
      style:width="{ghost.w}px"
      style:height="{ghost.h}px"
    >
      <span class="mark-lead" class:pic={dragMark.icon !== undefined}>
        {#if dragMark.icon}
          <img src={dragMark.icon} alt="" draggable="false" />
        {:else}
          <UiIcon name="globe" size={16} />
        {/if}
      </span>
      <span class="mark-name">{bookmarkName(dragMark)}</span>
      <span class="mark-host">{webHost(dragMark.url)}</span>
    </span>
  {/if}
{/if}

{#if morePos && bmOverflow.length > 0}
  <div
    class="bm-more-menu menu-surface"
    role="menu"
    tabindex="-1"
    aria-label={t("pane.web.bookmarks")}
    data-web-bookmarks-more-menu
    bind:this={bmMoreMenuEl}
    style:left={morePos.left + "px"}
    style:top={morePos.top + "px"}
    onkeydown={onMoreMenuKey}
  >
    {#each bmOverflow as mark (mark.url)}
      <button
        type="button"
        class="menu-row bm-more-row"
        role="menuitem"
        title={mark.url}
        onmousedown={(ev) => {
          if (ev.button === 1) ev.preventDefault();
        }}
        onauxclick={(ev) => {
          if (ev.button !== 1) return;
          ev.preventDefault();
          runOnMenu(() => mark, () => closeMore(), openBookmarkBeside);
        }}
        onclick={(ev) => runOnMenu(() => mark, () => closeMore(), bookmarkOpenBeside(ev) ? openBookmarkBeside : openBookmark)}
        oncontextmenu={(ev) => {
          ev.preventDefault();
          runOnMenu(() => mark.url, () => closeMore(), (url) => openMarkMenu(url, ev.clientX, ev.clientY, "more"));
        }}
        onkeydown={(ev) => {
          if (ev.key !== "ContextMenu" && !(ev.key === "F10" && ev.shiftKey)) return;
          ev.preventDefault();
          ev.stopPropagation();
          const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
          runOnMenu(() => mark.url, () => closeMore(), (url) => openMarkMenu(url, r.left + 40, r.bottom - 4, "more"));
        }}
      >
        <span class="menu-mark" aria-hidden="true"
          >{#if mark.icon}<img class="bm-ico" src={mark.icon} alt="" draggable="false" />{:else}<UiIcon name="globe" size={14} />{/if}</span
        >
        <span class="bm-more-name">{bookmarkName(mark)}</span>
      </button>
    {/each}
  </div>
{/if}

{#if markMenu}
  {@const target = webBookmarks().find((b) => b.url === markMenu?.url)}
  <div class="mark-menu-backdrop" role="presentation" onmousedown={() => closeMarkMenu()}></div>
  <div
    class="mark-menu menu-surface"
    role="menu"
    tabindex="-1"
    aria-label={target ? bookmarkName(target) : t("pane.web.bookmarks")}
    bind:this={markMenuEl}
    style:left={markMenu.x + "px"}
    style:top={markMenu.y + "px"}
    onkeydown={onMarkMenuKey}
  >
    <button type="button" class="menu-row" role="menuitem" data-web-bookmark-open-beside onclick={openFromMarkMenu}
      >{t("pane.web.bookmark.openBeside")}</button
    >
    <button type="button" class="menu-row" role="menuitem" data-web-bookmark-rename onclick={renameFromMarkMenu}
      >{t("pane.web.bookmark.rename")}</button
    >
    <hr class="menu-sep" />
    <button type="button" class="menu-row danger" role="menuitem" data-web-bookmark-remove onclick={removeFromMarkMenu}
      >{t("pane.web.bookmark.remove")}</button
    >
  </div>
{/if}

{#if renameMark}
  <div class="rename-overlay">
    <div class="rename-backdrop" role="presentation" onmousedown={() => closeRenameMark(true)}></div>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="rename-modal modal glass-raised"
      role="dialog"
      aria-modal="true"
      aria-labelledby="web-bookmark-rename-title-{paneId}"
      tabindex="-1"
      data-web-bookmark-rename
      bind:this={renameModalEl}
      onkeydown={(ev) => {
        if (renameModalEl && trapTab(ev, renameModalEl)) return;
        if (ev.code === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeRenameMark(true);
        }
      }}
    >
      <div class="glass-scroll">
        <h2 id="web-bookmark-rename-title-{paneId}">{t("pane.web.bookmark.rename.title")}</h2>
        <p class="rename-url" title={renameMark.url}>{renameMark.url}</p>
        <form
          onsubmit={(ev) => {
            ev.preventDefault();
            submitRenameMark();
          }}
        >
          <label class="rename-label" for="web-bookmark-rename-input-{paneId}">{t("pane.web.bookmark.rename.label")}</label>
          <input
            id="web-bookmark-rename-input-{paneId}"
            class="rename-input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            bind:this={renameInputEl}
            bind:value={renameMark.title}
          />
          <div class="rename-actions">
            <button type="button" class="rename-btn" onclick={() => closeRenameMark(true)}
              >{t("pane.web.bookmark.rename.cancel")}</button
            >
            <button type="submit" class="rename-btn rename-save">{t("pane.web.bookmark.rename.save")}</button>
          </div>
        </form>
      </div>
    </div>
  </div>
{/if}

<style>
  .web {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    outline: none;
  }

  .web.off {
    display: none;
  }

  /* ── 도구줄 ── 높이는 `PaneHost` 의 `--web-bar-h`(글래스 판이 이 높이까지만 깔린다) */
  .bar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
    box-sizing: border-box;
    height: var(--web-bar-h, 35px);
    padding: 0 6px;
    border-bottom: 1px solid var(--border);
    background: var(--tile-inner, var(--bg-panel));
  }

  .nav {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 2px;
  }

  .btn {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 24px;
    padding: 0;
    color: var(--fg-muted);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .btn.ico {
    width: 24px;
  }

  .btn:hover:not(:disabled) {
    color: var(--fg);
    background: var(--bg-hover);
  }

  .btn:focus-visible,
  .addr-btn:focus-visible,
  .addr-zoom:focus-visible,
  .addr-view:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* 파일 타일 경로 칸과 같은 우물 */
  .addr {
    flex: 1 1 auto;
    min-width: 60px;
    display: flex;
    align-items: center;
    height: 24px;
    box-sizing: border-box;
    padding: 0 2px;
    background: var(--surface-field);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
  }

  .addr:not(.editing):hover {
    border-color: var(--line);
  }

  .addr.editing {
    border-color: var(--accent);
  }

  .addr.invalid {
    border-color: var(--err);
  }

  .addr-input,
  .addr-view {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    padding: 0 6px;
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--fg);
    background: transparent;
    border: none;
    outline: none;
  }

  .addr-view {
    display: block;
    overflow: hidden;
    text-align: left;
    white-space: nowrap;
    text-overflow: ellipsis;
    cursor: text;
  }

  .addr-view .dim {
    color: var(--fg-muted);
  }

  .addr-view .host {
    color: var(--fg);
  }

  .addr-btn {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    padding: 0;
    color: var(--fg-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .addr-btn:hover {
    color: var(--fg);
    background: var(--bg-hover);
  }

  .addr-btn.marked,
  .addr-btn.marked:hover {
    color: var(--accent);
  }

  .addr-btn.audio-btn:not(.muted),
  .addr-btn.audio-btn:not(.muted):hover {
    color: var(--fg);
  }

  .addr-zoom {
    flex: 0 0 auto;
    height: 18px;
    padding: 0 5px;
    margin: 0 2px;
    font-family: var(--font-ui);
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    color: var(--fg-2);
    background: color-mix(in srgb, var(--fg-1) 8%, transparent);
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .addr-zoom:hover {
    color: var(--fg);
    background: var(--bg-hover);
  }

  /* ── 주소 칸 제안 ── 판 · 줄은 전역 `.menu-surface.md3-list` · `.menu-row`. 자리는 스크립트가 창 좌표로 댄다 */
  .suggest {
    position: fixed;
    z-index: 111;
    box-sizing: border-box;
    max-width: calc(100vw - 16px);
  }

  .sug {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .sug :global(.ui-icon) {
    flex: 0 0 auto;
    color: var(--fg-3);
  }

  /* 받은 그림이 16px 이다 — 그 크기 그대로 둔다(줄이면 흐려진다) */
  .sug-ico {
    flex: 0 0 auto;
    width: 16px;
    height: 16px;
    object-fit: contain;
    border-radius: 3px;
  }

  .sug-name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sug-addr {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  /* ── 빈 타일의 북마크 목록 ── 줄은 사이드 독의 목록 줄과 같은 꼴(알약 · 동그란 앞머리) */
  .marks {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: var(--space-5) var(--space-4) var(--space-4);
    overflow-y: auto;
  }

  .marks-in {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    max-width: 380px;
  }

  .marks-head {
    margin: 0;
    padding: 0 var(--space-3) 6px;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.06em;
    color: var(--fg-muted);
  }

  .mark {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 36px;
    padding: 0 var(--space-3) 0 4px;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    color: var(--fg-1);
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--radius-row);
    cursor: pointer;
  }

  .mark:hover,
  .mark.menued {
    background: color-mix(in srgb, var(--fg-1) var(--state-hover), transparent);
  }

  /* 자리(크기)는 남긴다 — 그 빈칸이 곧 놓일 자리다 */
  .mark.lifted,
  .bm-item.lifted {
    visibility: hidden;
  }

  .mark-ghost.mark,
  .mark-ghost.bm-item {
    position: fixed;
    z-index: 104;
    box-sizing: border-box;
    color: var(--fg-1);
    background: var(--surface-raised-solid);
    box-shadow: var(--shadow-tile);
    pointer-events: none;
  }

  .mark:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .mark-lead {
    flex: 0 0 28px;
    display: grid;
    place-items: center;
    height: 28px;
    color: var(--m3-on-primary-container);
    background: var(--m3-primary-container);
    border-radius: 50%;
  }

  /* 사이트 아이콘은 제 색을 쓴다 — 톤 원 대신 옅은 중성 면 위에 */
  .mark-lead.pic {
    background: color-mix(in srgb, var(--fg-1) 8%, transparent);
  }

  .mark-lead img {
    width: 16px;
    height: 16px;
    object-fit: contain;
    border-radius: 3px;
  }

  .mark-name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .mark-host {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    font-size: var(--t-xs);
    color: var(--fg-3);
    text-align: right;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .mark-menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 105;
  }

  .mark-menu {
    position: fixed;
    z-index: 106;
    min-width: 180px;
  }

  /* ── 북마크 바 · 넘침 메뉴 ── */
  .bm-bar {
    flex: 0 0 auto;
    box-sizing: border-box;
    height: var(--web-bm-bar-h, 28px);
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 6px;
    border-bottom: 1px solid var(--border);
    background: var(--tile-inner, var(--bg-panel));
  }

  /* `insertIndexAt` 이 칩의 offsetLeft 를 이 줄 기준으로 잰다(목록은 `.marks-in`) */
  .bm-track {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    overflow: hidden;
  }

  .bm-item {
    flex: 0 0 auto;
    max-width: 140px;
    height: 22px;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 7px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .bm-item:hover,
  .bm-item.menued {
    color: var(--fg-1);
    background: var(--bg-hover);
  }

  .bm-item.active {
    color: var(--fg-1);
    background: color-mix(in srgb, var(--fg-1) var(--state-hover), transparent);
  }

  .bm-item:focus-visible,
  .bm-more:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .bm-item :global(.ui-icon) {
    flex: 0 0 auto;
    color: var(--fg-3);
  }

  /* 숨은 칩도 폭을 잰 채로 남긴다 — display:none 이면 넓어졌을 때 다시 꺼낼 폭을 못 잰다 */
  .bm-hidden {
    visibility: hidden;
    pointer-events: none;
  }

  .bm-ico {
    flex: 0 0 auto;
    width: 14px;
    height: 14px;
    object-fit: contain;
    border-radius: 2px;
  }

  .bm-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bm-more {
    flex: 0 0 24px;
    width: 24px;
    height: 22px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--fg-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .bm-more:hover {
    color: var(--fg);
    background: var(--bg-hover);
  }

  .bm-empty {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 4px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .bm-more-menu {
    position: fixed;
    z-index: 106;
    min-width: 180px;
    max-width: 260px;
    max-height: 60vh;
    overflow-y: auto;
  }

  .bm-more-row {
    display: flex;
    align-items: center;
  }

  .bm-more-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 머리줄 밖 도구줄에서만 — 머리줄 안에서는 아이콘 자리의 고리가 말한다 */
  .progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    overflow: hidden;
    pointer-events: none;
  }

  .progress::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    width: 30%;
    background: var(--accent);
    animation: web-progress 1.1s ease-in-out infinite;
  }

  @keyframes web-progress {
    from {
      left: -30%;
    }
    to {
      left: 100%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .progress::after {
      left: 0;
      width: 100%;
      animation: none;
      opacity: 0.6;
    }
  }

  /* ── 페이지 칸 ── 바탕을 깔면 뒤로 간 페이지까지 가려진다. */
  .viewport {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
  }

  .viewport.observing {
    /* 자식 창이 앞에 있어도 보이도록 테두리 자리를 슬롯 밖에 둔다. */
    --view-width: min(100cqw, 160cqh);
    --view-height: min(100cqh, 62.5cqw);
    position: relative;
    overflow: hidden;
    padding: 2px;
    container-type: size;
    align-items: center;
    justify-content: center;
  }

  .observing .slot {
    flex: none;
    width: var(--view-width);
    height: var(--view-height);
    /* .band는 슬롯에서 잘린다. 슬롯 밖만 칠하고 .viewport에서 잘라 유리·배경 그림도 가린다. */
    box-shadow: 0 0 0 100vmax var(--surface-raised-solid);
  }

  .addr-zoom.control {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    color: var(--accent);
    white-space: nowrap;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .slot {
    min-width: 0;
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .slot:not(.live) {
    background: var(--tile-inner, var(--bg-panel));
  }

  /* 구멍 자리 그 자체 — 둘레를 그림자로 칠한다. 크기 0 이면 칸 전체가 틈 색이다 */
  .band {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    pointer-events: none;
    box-shadow: 0 0 0 100vmax var(--web-band, var(--bg-base));
  }

  /* 자리가 움직이는 동안 페이지 대신 — 상자와 함께 움직인다. 크기는 찍은 자리 그대로(`snapW` · `snapH`) */
  .snap {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    user-select: none;
  }

  .act {
    padding: 5px 12px;
    font: inherit;
    font-size: 12px;
    color: var(--fg);
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: 6px;
    cursor: pointer;
  }

  .act:hover {
    border-color: var(--accent);
  }

  /* ── 북마크 이름 바꾸기 ── */
  .rename-overlay {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-4);
  }

  .rename-backdrop {
    position: absolute;
    inset: 0;
    background: var(--bg-overlay);
  }

  .rename-modal {
    position: relative;
    width: min(360px, calc(100vw - 32px));
    padding: var(--space-4);
    border-radius: var(--radius-lg, 12px);
  }

  .rename-modal h2 {
    margin: 0 0 var(--space-1);
    font-family: var(--font-ui);
    font-size: var(--t-md, 14px);
    font-weight: 600;
    color: var(--fg-1);
  }

  .rename-url {
    margin: 0 0 var(--space-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .rename-label {
    display: block;
    margin-bottom: var(--space-1);
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .rename-input {
    width: 100%;
    box-sizing: border-box;
    height: 30px;
    padding: 0 var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    color: var(--fg);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    outline: none;
  }

  .rename-input:focus {
    border-color: var(--accent);
  }

  .rename-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-3);
  }

  .rename-btn {
    padding: 5px 12px;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    color: var(--fg);
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .rename-btn:hover {
    border-color: var(--line-strong, var(--accent));
  }

  .rename-save {
    color: var(--m3-on-primary, var(--bg-base));
    background: var(--accent);
    border-color: transparent;
  }

  .rename-save:hover {
    filter: brightness(1.06);
  }
</style>
