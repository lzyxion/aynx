<script lang="ts">
  /**
   * 브라우저 타일(`kind:"web"`) — 타일 안 페이지 탭 목록을 쥐고, 탭마다 `WebView`(페이지 하나의 자리)를 세운다. 목록 규칙은 `web/tabs.ts`.
   *
   * 함정:
   * - 복원 직후 모두 열지 않도록 고른 탭 · MCP 가 연 탭 · 원격 기기가 고른 탭만 `opened` 에 든다.
   * - 타일 단위 등록(`setPaneTools` · `showPaneFavicon` · 뿌리의 `data-tile-focus` · 글래스 판 높이를 가르는 데이터 속성)은 고른 탭의
   *   `WebView` 만 한다(`current`). 숨은 인스턴스가 하면 머리줄 · 포커스 · `:has()` 가 엉뚱한 페이지를 잡는다.
   * - `WebView` 는 처음 연 순서대로 세운다(탭 순서가 아니라) — 끌어서 순서를 바꿔도 페이지 자리의 DOM 이 옮겨 다니지 않게.
   * - 머리줄 안 탭 우클릭은 직접 리스너로 단다(`tabContext`) — Svelte 위임 `oncontextmenu` 는 타일 메뉴(`PaneHost`)에 먼저 먹힌다.
   */
  import { onDestroy, tick, untrack } from "svelte";
  import WebView from "$lib/WebView.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import { PANE_DRAG_TYPE, TAB_DRAG_TYPE, type PaneSpec, type WebTabSpec } from "$lib/session";
  import { noteWebTabs } from "$lib/app/panes.svelte.js";
  import { noteWebTileUse, registerWebTile, takeFirstPage } from "$lib/app/web-tabs.svelte.js";
  import { sameWebPage } from "$lib/web/links";
  import { newWebPageId, onRemoteTabs, reportWebTabs, setWebPageMuted, sharingPage, type WebPage } from "$lib/app/web-tiles.svelte.js";
  import { paneKeyOf } from "$lib/mirror/reduce";
  import { openWebLink } from "$lib/app/web-links.svelte.js";
  import { dropPaneWebAudio, setPaneWebAudio } from "$lib/app/web-audio.svelte.js";
  import { dropPaneFavicon } from "$lib/app/web-favicons.svelte.js";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { originOf } from "$lib/web/favicon";
  import { webHost } from "$lib/web/url";
  import {
    MAX_WEB_TABS,
    addWebTab,
    closeOtherWebTabs,
    closeWebTab,
    moveWebTab,
    noteWebTab,
    selectWebTab,
    stepWebTab,
    webSpecFromTabs,
    webTabsFromSpec,
    type WebTab,
    type WebTabs,
  } from "$lib/web/tabs";
  import { WEB_TAB_DRAG_TYPE, webInsertIndex, webReorderIndex, webStripDrop, webTabBlank, webTabMovable } from "$lib/web/tab-drag";
  import {
    beginWebTabDrag,
    endWebTabDrag,
    moveWebTabInto,
    noteWebPaneDrop,
    openBlankWebTileBeside,
    webPaneDragOn,
    webTabDrag,
  } from "$lib/app/web-tab-drag.svelte.js";
  import { tabDropPreview, tabDropTarget, type TabDropSnapshotItem, type TabDropTarget } from "$lib/tab-drop-preview";
  import { tabOfPane } from "$lib/app/tabs.svelte.js";
  import { isRemote } from "$lib/ipc";
  import { comboFromEvent, displayCombo, effectiveCombo, resolveBindings } from "$lib/keybindings";
  import { settings } from "$lib/settings.svelte.js";

  let {
    pane,
    visible,
    active,
    onnotice,
    onclose,
  }: {
    pane: PaneSpec;
    visible: boolean;
    active: boolean;
    onnotice?: (message: string) => void;
    /** 머리줄의 타일 닫기 단추와 같은 길 — 마지막 페이지 탭을 닫거나 끌어 가면 탄다 */
    onclose?: () => void;
  } = $props();

  type TabAction = "new" | "close" | "next" | "prev" | { open: string };

  const paneId = $derived(pane.id);

  let keySeq = 0;
  // MCP 로 연 탭은 GUI 에서 받은 64자리 16진수 id 를 열쇠로 쓴다. 수동 탭은 p 로 시작한다.
  const newKey = (): string => `p${++keySeq}`;

  const first = webTabsFromSpec(
    untrack(() => pane.web),
    newKey,
  );
  const firstId = untrack(() => takeFirstPage(paneId));
  if (firstId) first.tabs[first.at]!.key = firstId;
  let tabs = $state.raw<WebTabs>(first);
  /** 웹뷰를 세운 순서 */
  let opened = $state.raw<string[]>([first.tabs[first.at]!.key]);
  /** 탭 열쇠 → 그 `WebView` 의 페이지(반응형 클래스) — 탭 줄이 제목 · 아이콘 · 소리를 여기서 읽는다 */
  let pages = $state.raw<ReadonlyMap<string, WebPage>>(new Map());

  /** 원격 기기가 골라 화면 밖에서 연 탭 → 그 페이지 id(`backgroundId`) */
  let wakeIds = $state.raw<ReadonlyMap<string, string>>(new Map());

  const curKey = $derived(tabs.tabs[tabs.at]?.key ?? "");
  const mounted = $derived(opened.map((k) => tabs.tabs.find((x) => x.key === k)).filter((x): x is WebTab => x !== undefined));

  // 고른 탭이 바뀔 때 떠나는 페이지는 들어오는 페이지가 설 때까지 숨기지 않는다 — 먼저 숨기면 그사이 슬롯의 바탕색이 보인다.
  // 한도를 넘기면 그냥 숨긴다(들어오는 페이지가 끝내 서지 않아도 떠나는 페이지가 남지 않게).
  const HANDOFF_MAX_MS = 400;
  let handoff: { key: string; done: Promise<void>; release: () => void } | null = null;

  function startHandoff(key: string): void {
    handoff?.release();
    const inc = pages.get(key);
    // 설 페이지가 없거나(빈 탭 · 아직 열지 않은 탭) 이미 서 있으면 기다릴 것이 없다
    if (!visible || !inc || !inc.opened || inc.crashed !== null || (inc.shown && !inc.sunk)) return;
    let resolve = (): void => {};
    const done = new Promise<void>((r) => (resolve = r));
    const mine = {
      key,
      done,
      release: (): void => {
        clearTimeout(timer);
        if (handoff === mine) handoff = null;
        resolve();
      },
    };
    const timer = setTimeout(mine.release, HANDOFF_MAX_MS);
    handoff = mine;
  }

  function apply(next: WebTabs): void {
    if (next === tabs) return;
    const now = next.tabs[next.at]!.key;
    if (now !== tabs.tabs[tabs.at]?.key) startHandoff(now);
    tabs = next;
    const keys = new Set(next.tabs.map((x) => x.key));
    const cur = next.tabs[next.at]!.key;
    const kept = opened.filter((k) => keys.has(k));
    opened = kept.includes(cur) ? (kept.length === opened.length ? opened : kept) : [...kept, cur];
    if (pages.size > 0 && [...pages.keys()].some((k) => !keys.has(k))) {
      const m = new Map(pages);
      for (const k of m.keys()) if (!keys.has(k)) m.delete(k);
      pages = m;
    }
  }

  function notifyFull(): void {
    onnotice?.(t("pane.web.tabs.full", { n: MAX_WEB_TABS }));
  }

  // ── 고르기 · 열기 · 닫기 ──

  let hostEl = $state<HTMLDivElement | null>(null);

  /** 고른 탭이 바뀐 뒤 — 이 타일이 포커스 타일이면 새 `WebView` 의 뿌리로(페이지 또는 빈 탭의 주소 칸으로 넘어간다) */
  async function focusCurrent(force = false): Promise<void> {
    await tick();
    if (!force && !active) return;
    hostEl?.querySelector<HTMLElement>("[data-web-current]")?.focus({ preventScroll: true });
  }

  function select(i: number, focusPage = true): void {
    const next = selectWebTab(tabs, i);
    if (next === tabs) return;
    apply(next);
    if (focusPage) void focusCurrent();
  }

  function newTab(url = ""): boolean {
    const next = addWebTab(tabs, { key: newKey(), url, title: "" });
    if (next === null) return false;
    apply(next);
    void focusCurrent(url === "");
    return true;
  }

  function closeAt(i: number): void {
    if (tabs.tabs.length === 1) return onclose?.();
    const wasCur = i === tabs.at;
    apply(closeWebTab(tabs, i));
    if (wasCur) void focusCurrent();
  }

  function urlOf(tab: WebTab): string {
    return pages.get(tab.key)?.url || tab.url;
  }

  function ontab(action: TabAction): void {
    if (action === "new") {
      if (!newTab()) notifyFull();
    } else if (action === "close") closeAt(tabs.at);
    else if (action === "next" || action === "prev") {
      const next = stepWebTab(tabs, action === "next" ? 1 : -1);
      if (next !== tabs) {
        apply(next);
        void focusCurrent();
      }
    } else if (!newTab(action.open)) {
      // 꽉 찼으면 옆 타일로
      openWebLink(action.open, { to: "tile", fresh: true, near: paneId });
    }
  }

  function onpage(key: string, url: string, title: string): void {
    apply(noteWebTab(tabs, key, url, title));
  }

  function onpageobj(key: string, page: WebPage | null): void {
    const had = pages.get(key);
    if (had === page || (page === null && had === undefined)) return;
    if (had) had.remoteTab = undefined;
    if (page) page.remoteTab = (action) => {
      const i = indexOf(key);
      if (i < 0 || pages.get(key) !== page) return;
      if (action === "select") {
        select(i);
      } else if (action === "close") {
        // 마지막 페이지를 닫아도 작업 공간의 타일 자체는 남긴다.
        if (tabs.tabs.length === 1) apply({ tabs: [{ key: newKey(), url: "", title: "" }], at: 0 });
        else closeAt(i);
      }
    };
    const m = new Map(pages);
    if (page) m.set(key, page);
    else m.delete(key);
    pages = m;
  }

  // 명세로 — 배치 저장 · 템플릿 · 거울(같은 값이면 받는 쪽이 건너뛴다)
  $effect(() => {
    const spec = webSpecFromTabs(tabs);
    const id = paneId;
    untrack(() => noteWebTabs(id, spec));
  });

  /** 타일 밖 웹 링크(`web-links`) — 같은 주소의 페이지 탭이 있으면 새로 열지 않고 그것을 고른다 */
  function showPage(url: string): boolean {
    const cur = tabs.tabs[tabs.at];
    const i = cur && sameWebPage(urlOf(cur), url) ? tabs.at : tabs.tabs.findIndex((x) => sameWebPage(urlOf(x), url));
    if (i < 0) return false;
    select(i);
    return true;
  }

  // 페이지의 새 창 · 타일 밖 웹 링크 등 — 꽉 찼으면 `false`(부르는 쪽이 옆 타일로)
  $effect(() => {
    const id = paneId;
    const used = (ok: boolean): boolean => {
      if (ok) noteWebTileUse(id);
      return ok;
    };
    return registerWebTile(id, {
      openPage: (url, backgroundId) => {
        if (!backgroundId) return used(newTab(url));
        const next = addWebTab(tabs, { key: backgroundId, url, title: "" }, undefined, false);
        if (!next) return false;
        apply(next);
        opened = [...opened, backgroundId];
        return true;
      },
      showPage: (url) => used(showPage(url)),
      acceptTab: (url, title, at) => used(acceptTab(url, title, at)),
      acceptTabs: (list, at, pick) => used(acceptTabs(list, at, pick)),
      closeTabByKey,
      isFull: () => tabs.tabs.length >= MAX_WEB_TABS,
      count: () => tabs.tabs.length,
    });
  });

  // 링크를 받을 브라우저 타일을 고를 때 "가장 최근에 쓴" 것의 기준
  $effect(() => {
    if (active) noteWebTileUse(paneId);
  });

  // 타일의 소리 — 고른 페이지가 소리를 내거나 꺼져 있으면 그것, 아니면 소리 내는 첫 페이지 탭
  $effect(() => {
    const id = paneId;
    const live = (p: WebPage | undefined): WebPage | null => (p && p.opened && p.crashed === null ? p : null);
    let pick: WebPage | null = null;
    const cur = live(pages.get(curKey));
    if (cur && (cur.playingAudio || cur.muted)) pick = cur;
    else {
      for (const tab of tabs.tabs) {
        const p = live(pages.get(tab.key));
        if (p?.playingAudio) {
          pick = p;
          break;
        }
      }
    }
    if (pick) {
      const p = pick;
      setPaneWebAudio(id, {
        playing: p.playingAudio,
        muted: p.muted,
        title: p.title,
        url: p.url,
        setMuted: (m) => setMuted(p, m),
      });
    } else {
      dropPaneWebAudio(id);
    }
  });

  function setMuted(p: WebPage, muted: boolean): void {
    void setWebPageMuted(p, muted).catch((e: unknown) => onnotice?.(stripReason(e instanceof Error ? e.message : String(e))));
  }

  // 원격 공유 목록 — 탭 순서 그대로 알린다. 원격 기기가 아직 열지 않은 탭을 고르거나 새 탭을 열면 메인 PC 에서 고른 탭은 그대로 둔 채
  // 화면 밖에서 연다(MCP 가 뒤에서 연 탭과 같은 길). 고른 빈 탭에 넣은 주소만 보이는 자리에서 열린다(그 탭이 보이는 탭이라서).
  const tileKey = $derived(paneKeyOf(pane));
  function openBehind(key: string): void {
    wakeIds = new Map(wakeIds).set(key, newWebPageId());
    opened = [...opened, key];
  }
  const remoteTabs = {
    wake(key: string): void {
      if (!opened.includes(key) && tabs.tabs.some((x) => x.key === key)) openBehind(key);
    },
    open(key: string | null, url: string): void {
      const k = newKey();
      if (key === null) {
        // 원격의 [＋] — 끝에 빈 새 탭(주소 없음 · 페이지 없음)
        const next = addWebTab(tabs, { key: k, url, title: "" }, tabs.tabs.length, false);
        if (!next) return;
        apply(next);
        if (!webTabBlank(url)) openBehind(k);
        return;
      }
      // 빈 탭 자리를 새 열쇠의 탭으로 바꾼다 — 고른 탭이면 apply 가 그 자리에서 열고, 아니면 화면 밖에서 연다
      const i = indexOf(key);
      const live = pages.get(key);
      if (i < 0 || (live?.opened && live.crashed === null) || !webTabBlank(urlOf(tabs.tabs[i]!))) return;
      apply({ tabs: tabs.tabs.map((x, j) => (j === i ? { key: k, url, title: "" } : x)), at: tabs.at });
      if (i !== tabs.at) openBehind(k);
    },
    drop(key: string): void {
      // 고르지 않은 빈 탭만 — 메인 PC 화면은 그대로
      const i = indexOf(key);
      const live = pages.get(key);
      if (i < 0 || i === tabs.at || tabs.tabs.length < 2 || (live?.opened && live.crashed === null)) return;
      if (webTabBlank(urlOf(tabs.tabs[i]!))) closeAt(i);
    },
  };
  $effect(() => onRemoteTabs(tileKey, remoteTabs));
  $effect(() => {
    const tile = tileKey;
    const list = tabs.tabs.map((x, i) => {
      const p = pages.get(x.key);
      const page = p?.opened && p.crashed === null ? p.id : undefined;
      const url = page || webTabBlank(x.url) ? "" : x.url;
      return { key: x.key, url, title: page ? "" : x.title, ...(page ? { page } : {}), current: i === tabs.at };
    });
    untrack(() => reportWebTabs(tile, list));
  });

  onDestroy(() => {
    handoff?.release();
    const id = untrack(() => paneId);
    dropPaneFavicon(id);
    dropPaneWebAudio(id);
  });

  // ── 탭 줄 ──

  const kb = $derived(settings.current.keybindings);
  function shortcutHint(id: string): string {
    const combo = effectiveCombo(id, kb);
    return combo ? displayCombo(combo) : "";
  }
  function withShortcut(label: string, id: string): string {
    const hint = shortcutHint(id);
    return hint ? `${label} (${hint})` : label;
  }

  interface TabView {
    label: string;
    url: string;
    loading: boolean;
    icon: string | null;
    /** 원격 기기가 지금 이 페이지를 보고 있다 — 소리 아이콘 자리에 공유 아이콘 */
    sharing: boolean;
    audio: { muted: boolean; page: WebPage } | null;
  }

  function viewOf(tab: WebTab): TabView {
    const p = pages.get(tab.key);
    const url = p?.url || tab.url;
    const live = p !== undefined && p.opened && p.crashed === null;
    const label = p?.title.trim() || tab.title || webHost(url) || url || t("pane.web.tabs.untitled");
    return {
      label,
      url,
      loading: p?.loading === true,
      icon: p?.favicon && p.favicon.origin === originOf(p.url) ? p.favicon.icon : null,
      sharing: p !== undefined && sharingPage(p.id),
      audio: live && (p.playingAudio || p.muted) ? { muted: p.muted, page: p } : null,
    };
  }

  const stripSel = $derived(`[data-web-tabs="${CSS.escape(paneId)}"]`);

  function tabEl(key: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`${stripSel} [data-web-tab-key="${CSS.escape(key)}"]`);
  }

  // 고른 탭이 굴러간 줄 밖이면 보이는 자리로 — `scrollIntoView` 는 넘침을 숨긴 머리줄 칸까지 굴려 쓰지 않는다
  $effect(() => {
    const key = curKey;
    void tick().then(() => {
      const el = tabEl(key);
      const list = el?.parentElement;
      if (!el || !list) return;
      const l = el.offsetLeft; // `.wtabs` 가 offsetParent 다(`position: relative`)
      const r = l + el.offsetWidth;
      if (l < list.scrollLeft) list.scrollLeft = l;
      else if (r > list.scrollLeft + list.clientWidth) list.scrollLeft = r - list.clientWidth;
    });
  });

  // ── 끌기 ── 판정은 `web/tab-drag.ts`, 끄는 탭은 `app/web-tab-drag.svelte.ts`, 자리 · 이동량은 앱 탭 줄과 같은 `tab-drop-preview`.
  // 탭 줄 밖(타일 본문 · 가장자리 · 앱 탭 줄)은 `pane/drop-controller` · `tabbar/tab-drag` 가 받는다.
  // 경고: 끄는 동안 탭 줄 DOM 순서를 바꾸지 않는다(비켜서기는 transform 만) — 시작 원소가 옮겨지면 `dragend` 가 오지 않는다.

  /** 이 타일에서 끌고 있는 탭 */
  let dragKey = $state<string | null>(null);
  /** 이 탭 줄 위의 끌기 — 첫 `dragover` 의 탭 상자에 고정한다(비켜선 DOM 을 다시 재면 자리가 오락가락한다) */
  let stripDrop = $state.raw<{
    items: TabDropSnapshotItem[];
    left: number;
    top: number;
    gap: number;
    self: string | null;
    target: TabDropTarget | null;
  } | null>(null);
  let dropCommitting = $state(false);
  const dropView = $derived(
    stripDrop === null
      ? null
      : tabDropPreview({ snapshot: stripDrop.items, target: stripDrop.target, draggedTabId: stripDrop.self, gap: stripDrop.gap }),
  );

  /** 끌어 온 페이지 탭 — 받는 쪽이 고르고 페이지로 포커스를 옮긴다 */
  function acceptTab(url: string, title: string, at: number): boolean {
    const next = addWebTab(tabs, { key: newKey(), url, title }, Math.min(at, tabs.tabs.length), true);
    if (next === null) return false;
    apply(next);
    void focusCurrent(true);
    return true;
  }

  /** 합쳐 온 브라우저 타일의 탭 — 고를 탭 하나만 `WebView` 를 세운다(나머지는 고를 때 연다) */
  function acceptTabs(list: readonly WebTabSpec[], at: number, pick: number): boolean {
    if (list.length === 0 || tabs.tabs.length + list.length > MAX_WEB_TABS) return false;
    const i = Math.min(at, tabs.tabs.length);
    let next: WebTabs | null = tabs;
    for (const [k, p] of list.entries()) next = next && addWebTab(next, { key: newKey(), url: p.url, title: p.title ?? "" }, i + k, false);
    if (next === null) return false;
    apply(selectWebTab(next, i + Math.min(Math.max(pick, 0), list.length - 1)));
    void focusCurrent(true);
    return true;
  }

  /** 끌어 간 탭을 뺀다 — 포커스는 옮기지 않는다(받은 타일이 막 가져갔다) */
  function closeTabByKey(key: string): void {
    const i = indexOf(key);
    if (i < 0) return;
    if (tabs.tabs.length === 1) onclose?.();
    else apply(closeWebTab(tabs, i));
  }

  function onDragStart(ev: DragEvent, tab: WebTab): void {
    const dt = ev.dataTransfer;
    if (!dt) return;
    const url = urlOf(tab);
    const blank = webTabBlank(url);
    beginWebTabDrag({
      paneId,
      key: tab.key,
      url: blank ? "" : url,
      title: blank ? "" : pages.get(tab.key)?.title.trim() || tab.title,
      movable: webTabMovable(url, isRemote),
    });
    dt.setData(WEB_TAB_DRAG_TYPE, tab.key);
    dt.effectAllowed = "move";
    dragKey = tab.key;
  }

  function onDragEnd(): void {
    dragKey = null;
    stripDrop = null;
    endWebTabDrag();
  }

  /** 지나가던 transform 을 걷어 낸 자리 */
  function restRect(el: HTMLElement): TabDropSnapshotItem["rect"] {
    const r = el.getBoundingClientRect();
    const tf = getComputedStyle(el).transform;
    const dx = tf === "none" ? 0 : new DOMMatrixReadOnly(tf).m41;
    return { left: r.left - dx, right: r.right - dx, top: r.top, width: r.width, height: r.height };
  }

  function sameTarget(a: TabDropTarget | null, b: TabDropTarget | null): boolean {
    if (a === null || b === null) return a === b;
    if (a.kind === "dwell" || b.kind === "dwell") return a.kind === b.kind;
    return a.beforeId === b.beforeId && a.end === b.end;
  }

  /** 놓은 자리로 옮긴 DOM 이 비켜선 transform 에서 되튀지 않게 한 번 전이를 걷는다 */
  function commitDrop(): void {
    dropCommitting = true;
    void tick().then(() => {
      hostEl?.getBoundingClientRect();
      dropCommitting = false;
    });
  }

  function stripDnd(el: HTMLElement) {
    const list = (): HTMLElement | null => el.querySelector<HTMLElement>("[data-web-tabs]");
    const over = (ev: DragEvent): void => {
      const dt = ev.dataTransfer;
      // 브라우저 타일째 · 앱 탭째 끌기 — 다른 타일에서 온 페이지 탭과 같은 빈칸을 보인다
      const pane = dt?.types.includes(PANE_DRAG_TYPE) === true || dt?.types.includes(TAB_DRAG_TYPE) === true;
      if (!dt || (!pane && !dt.types.includes(WEB_TAB_DRAG_TYPE))) return;
      const d = pane ? null : webTabDrag();
      const mode = pane
        ? webPaneDragOn(dt.types, paneId) ? "accept" : null
        : webStripDrop(d, { paneId, count: tabs.tabs.length });
      const box = list();
      if (mode === null || (!pane && d === null) || box === null) {
        if (stripDrop !== null) stripDrop = null;
        return;
      }
      ev.preventDefault();
      dt.dropEffect = "move";
      const self = mode === "reorder" && d !== null ? d.key : null;
      let s = stripDrop;
      if (s === null || s.self !== self) {
        const r = box.getBoundingClientRect();
        s = {
          items: Array.from(box.querySelectorAll<HTMLElement>("[data-web-tab-key]"), (x) => ({ id: x.dataset.webTabKey!, rect: restRect(x) })),
          left: r.left + box.clientLeft - box.scrollLeft,
          top: r.top + box.clientTop,
          gap: parseFloat(getComputedStyle(box).columnGap) || 0,
          self,
          target: null,
        };
      }
      const target = tabDropTarget({ snapshot: s.items, clientX: ev.clientX, kind: self !== null ? "tab" : "hosts", activeId: null, draggedTabId: self });
      if (s !== stripDrop || !sameTarget(target, s.target)) stripDrop = { ...s, target };
    };
    const leave = (ev: DragEvent): void => {
      const to = ev.relatedTarget;
      if (to instanceof Node && el.contains(to)) return;
      // WebView2 는 자식 사이에서도 relatedTarget 을 비울 수 있다 — 줄 안이면 떠난 것이 아니다
      if (to === null) {
        const r = el.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX < r.right && ev.clientY >= r.top && ev.clientY < r.bottom) return;
      }
      stripDrop = null;
    };
    const drop = (ev: DragEvent): void => {
      const pane = ev.dataTransfer?.types.includes(PANE_DRAG_TYPE) === true || ev.dataTransfer?.types.includes(TAB_DRAG_TYPE) === true;
      if (!pane && !ev.dataTransfer?.types.includes(WEB_TAB_DRAG_TYPE)) return;
      // 타일째 · 앱 탭째 끌기는 캔버스(`PaneHost`)까지 올려 보낸다 — 다른 창의 것은 그쪽만 들일 수 있다
      if (!pane) {
        ev.preventDefault();
        ev.stopPropagation(); // 캔버스(`PaneHost`)가 같은 놓기를 또 받지 않게
      }
      const s = stripDrop;
      stripDrop = null;
      if (s === null || s.target?.kind !== "insert") return;
      const before = s.target.end ? null : s.target.beforeId;
      const keys = tabs.tabs.map((x) => x.key);
      commitDrop();
      if (pane) noteWebPaneDrop(ev, paneId, webInsertIndex(keys, before));
      else if (s.self !== null) {
        const to = webReorderIndex(keys, s.self, before);
        if (to !== null) apply(moveWebTab(tabs, keys.indexOf(s.self), to));
      } else {
        moveWebTabInto(paneId, webInsertIndex(keys, before));
      }
    };
    el.addEventListener("dragenter", over);
    el.addEventListener("dragover", over);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", drop);
    return {
      destroy() {
        el.removeEventListener("dragenter", over);
        el.removeEventListener("dragover", over);
        el.removeEventListener("dragleave", leave);
        el.removeEventListener("drop", drop);
      },
    };
  }

  function onTabKey(ev: KeyboardEvent, i: number): void {
    if (ev.key === "ContextMenu" || (ev.key === "F10" && ev.shiftKey)) {
      ev.preventDefault();
      ev.stopPropagation();
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      openMenu(tabs.tabs[i]!.key, r.left + 24, r.bottom - 4);
      return;
    }
    const n = tabs.tabs.length;
    let j = -1;
    if (ev.key === "ArrowLeft") j = (i - 1 + n) % n;
    else if (ev.key === "ArrowRight") j = (i + 1) % n;
    else if (ev.key === "Home") j = 0;
    else if (ev.key === "End") j = n - 1;
    else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      if (i === tabs.at) void focusCurrent(true);
      else select(i);
      return;
    } else return;
    ev.preventDefault();
    const key = tabs.tabs[j]!.key;
    select(j, false);
    void tick().then(() => tabEl(key)?.focus());
  }

  /** 머리줄 안 탭 줄은 `WebView` 뿌리 밖이라 `web` 층 단축키를 여기서도 받는다 — 탭 넷만 */
  function onStripKey(ev: KeyboardEvent): void {
    const combo = comboFromEvent(ev);
    const id = combo === null ? undefined : resolveBindings(kb).web.get(combo);
    const action: TabAction | null =
      id === "web-new-tab" ? "new" : id === "web-close-tab" ? "close" : id === "web-next-tab" ? "next" : id === "web-prev-tab" ? "prev" : null;
    if (action === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    ontab(action);
  }

  function tabContext(el: HTMLElement, key: string) {
    let cur = key;
    const on = (ev: MouseEvent) => {
      ev.preventDefault();
      openMenu(cur, ev.clientX, ev.clientY);
    };
    el.addEventListener("contextmenu", on);
    return {
      update(next: string) {
        cur = next;
      },
      destroy() {
        el.removeEventListener("contextmenu", on);
      },
    };
  }

  /** 세로 바퀴로도 탭 줄을 가로로 굴린다 */
  function wheelScroll(el: HTMLElement) {
    const on = (ev: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      el.scrollLeft += ev.deltaY;
      ev.preventDefault();
    };
    el.addEventListener("wheel", on, { passive: false });
    return { destroy: () => el.removeEventListener("wheel", on) };
  }

  // ── 우클릭 메뉴 ── 페이지 위로 내려오는 면이라 역할(`menu`)로 페이지를 뒤로 보낸다(`app/web-occlusion.svelte.ts`)

  let menu = $state<{ key: string; x: number; y: number } | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);
  const menuTab = $derived(menu ? (tabs.tabs.find((x) => x.key === menu?.key) ?? null) : null);

  function openMenu(key: string, x: number, y: number): void {
    menu = { key, x: Math.max(4, Math.min(x, window.innerWidth - 216)), y: Math.max(4, Math.min(y, window.innerHeight - 140)) };
    void tick().then(() => {
      const el = menuEl;
      if (!el || !menu) return;
      const r = el.getBoundingClientRect();
      if (r.right > window.innerWidth - 4) el.style.left = `${Math.max(4, window.innerWidth - r.width - 4)}px`;
      if (r.bottom > window.innerHeight - 4) el.style.top = `${Math.max(4, window.innerHeight - r.height - 4)}px`;
      el.querySelector<HTMLElement>("[role='menuitem']:not(:disabled)")?.focus();
    });
  }

  function closeMenu(back = false): void {
    const cur = menu;
    menu = null;
    if (back && cur) tabEl(cur.key)?.focus();
  }

  // 메뉴를 연 탭이 사라졌다(다른 창 · 단축키로 닫힘)
  $effect(() => {
    if (menu !== null && menuTab === null) untrack(() => (menu = null));
  });

  const indexOf = (key: string): number => tabs.tabs.findIndex((x) => x.key === key);

  function menuMoveBeside(): void {
    runOnMenu(() => menu?.key, () => closeMenu(), (key) => {
      const i = indexOf(key);
      const tab = tabs.tabs[i];
      if (!tab) return;
      const url = urlOf(tab);
      // 새 타일이 서지 않았으면(로컬 html 등 이 문이 맡지 않는 주소) 탭을 닫지 않는다
      const opened = webTabBlank(url) ? openBlankWebTileBeside(paneId) : openWebLink(url, { to: "tile", fresh: true, near: paneId });
      if (opened) closeAt(i);
    });
  }

  function menuDuplicate(): void {
    runOnMenu(() => menu?.key, () => closeMenu(), (key) => {
      const i = indexOf(key);
      const tab = tabs.tabs[i];
      if (!tab) return;
      const next = addWebTab(tabs, { key: newKey(), url: urlOf(tab), title: tab.title }, i + 1, true);
      if (next === null) return notifyFull();
      apply(next);
      void focusCurrent();
    });
  }

  function menuCloseOthers(): void {
    runOnMenu(() => menu?.key, () => closeMenu(), (key) => {
      const i = indexOf(key);
      if (i >= 0) apply(closeOtherWebTabs(tabs, i));
    });
  }

  function menuClose(): void {
    runOnMenu(() => menu?.key, () => closeMenu(), (key) => {
      const i = indexOf(key);
      if (i >= 0) closeAt(i);
    });
  }

  function onMenuKey(ev: KeyboardEvent): void {
    ev.stopPropagation();
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeMenu(true);
      return;
    }
    if (ev.key === "Tab") {
      ev.preventDefault();
      return;
    }
    const el = menuEl;
    if (!el || !["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const items = Array.from(el.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)"));
    if (items.length === 0) return;
    ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const n = items.length;
    const next =
      ev.key === "Home" ? 0 : ev.key === "End" ? n - 1 : at < 0 ? (ev.key === "ArrowDown" ? 0 : n - 1) : (at + (ev.key === "ArrowDown" ? 1 : -1) + n) % n;
    items[next]?.focus();
  }
</script>

{#snippet strip(head: boolean)}
  <!-- `data-web-tab-drop` — 캔버스의 놓기(`pane/drop-controller`)가 이 줄 위에서는 비켜선다 -->
  <div
    class="wstrip"
    class:inhead={head}
    class:dnd={(stripDrop !== null || dragKey !== null) && !dropCommitting}
    role="presentation"
    data-web-tab-drop
    onkeydown={onStripKey}
    use:stripDnd
  >
    <div
      class="wtabs"
      role="tablist"
      aria-label={t("pane.web.tabs")}
      data-web-tabs={paneId}
      style:--wt-n={tabs.tabs.length + (stripDrop !== null && stripDrop.self === null ? 1 : 0)}
      use:wheelScroll
    >
      {#each tabs.tabs as tab, i (tab.key)}
        {@const on = i === tabs.at}
        {@const v = viewOf(tab)}
        {@const dx = dropView?.offsets[tab.key] ?? 0}
        <div
          class="wtab"
          class:on
          class:menued={menu?.key === tab.key}
          class:lifted={dragKey === tab.key && stripDrop !== null}
          class:away={dragKey === tab.key && stripDrop === null}
          style:transform={dx ? `translateX(${dx}px)` : undefined}
          role="tab"
          tabindex={on ? 0 : -1}
          aria-selected={on}
          draggable="true"
          title={v.url && v.url !== v.label ? `${v.label}\n${v.url}` : v.label}
          data-web-tab-key={tab.key}
          ondragstart={(ev) => onDragStart(ev, tab)}
          ondragend={onDragEnd}
          onmousedown={(ev) => {
            if (ev.button === 1) ev.preventDefault();
          }}
          onauxclick={(ev) => {
            if (ev.button !== 1) return;
            ev.preventDefault();
            closeAt(i);
          }}
          onclick={() => (on ? void focusCurrent(true) : select(i))}
          onkeydown={(ev) => onTabKey(ev, i)}
          use:tabContext={tab.key}
        >
          <span class="wt-in">
            <span class="wt-ico" aria-hidden="true">
              {#if v.loading}
                <BusyRing size={14} ring={11} />
              {:else if v.icon}
                <img src={v.icon} alt="" draggable="false" />
              {:else}
                <UiIcon name="globe" size={14} />
              {/if}
            </span>
            <span class="wt-title">{v.label}</span>
            {#if v.sharing}
              <span class="wt-share" title={t("pane.mirror.cast.sharing")} aria-label={t("pane.mirror.cast.sharing")} role="img"
                ><UiIcon name="screen-share" size={13} /></span
              >
            {/if}
            {#if v.audio}
              {@const a = v.audio}
              <button
                type="button"
                class="wt-aud"
                class:muted={a.muted}
                tabindex="-1"
                aria-pressed={a.muted}
                title={a.muted ? t("pane.web.audio.muted") : t("pane.web.audio.playing")}
                aria-label={a.muted ? t("pane.web.audio.muted") : t("pane.web.audio.playing")}
                onclick={(ev) => {
                  ev.stopPropagation();
                  setMuted(a.page, !a.muted);
                }}><UiIcon name={a.muted ? "volume-off" : "volume-up"} size={13} /></button
              >
            {/if}
            <button
              type="button"
              class="wt-x"
              tabindex="-1"
              title={withShortcut(t("pane.web.tabs.close"), "web-close-tab")}
              aria-label={t("pane.web.tabs.close")}
              onclick={(ev) => {
                ev.stopPropagation();
                closeAt(i);
              }}><UiIcon name="close" size={12} /></button
            >
          </span>
        </div>
      {/each}
      {#if dropView?.ghost && stripDrop}
        <div
          class="wt-slot"
          style:left={`${dropView.ghost.left - stripDrop.left}px`}
          style:top={`${dropView.ghost.top - stripDrop.top}px`}
          style:width={`${dropView.ghost.width}px`}
          style:height={`${dropView.ghost.height}px`}
          aria-hidden="true"
        ></div>
      {/if}
    </div>
    <button
      type="button"
      class="wplus"
      data-head-act
      data-web-tab-new
      title={withShortcut(t("pane.web.tabs.new"), "web-new-tab")}
      aria-label={t("pane.web.tabs.new")}
      onclick={() => ontab("new")}><UiIcon name="plus" size={14} /></button
    >
  </div>
{/snippet}

<div class="web-tile" bind:this={hostEl}>
  {#each mounted as tab (tab.key)}
    {@const cur = tab.key === curKey}
    <WebView
      {pane}
      {tab}
      backgroundId={wakeIds.get(tab.key) ?? (tab.key.startsWith("p") ? undefined : tab.key)}
      current={cur}
      visible={visible && cur}
      active={active && cur}
      {onnotice}
      {strip}
      onpage={(url, title) => onpage(tab.key, url, title)}
      onpageobj={(p) => onpageobj(tab.key, p)}
      {ontab}
      holdhide={() => (handoff !== null && handoff.key !== tab.key ? handoff.done : null)}
      onup={() => {
        if (handoff?.key === tab.key) handoff.release();
      }}
    />
  {/each}
</div>

{#if menu && menuTab}
  {@const i = indexOf(menuTab.key)}
  {@const hasUrl = urlOf(menuTab) !== ""}
  <div class="wt-menu-backdrop" role="presentation" onmousedown={() => closeMenu()}></div>
  <div
    class="wt-menu menu-surface"
    role="menu"
    tabindex="-1"
    aria-label={viewOf(menuTab).label}
    data-web-tab-menu
    bind:this={menuEl}
    style:left={menu.x + "px"}
    style:top={menu.y + "px"}
    onkeydown={onMenuKey}
  >
    <button type="button" class="menu-row" role="menuitem" disabled={!webTabMovable(urlOf(menuTab), isRemote)} data-web-tab-action="move-beside" onclick={menuMoveBeside}
      ><span class="lbl">{t("pane.web.tabs.moveBeside")}</span></button
    >
    <button type="button" class="menu-row" role="menuitem" disabled={!hasUrl} data-web-tab-action="duplicate" onclick={menuDuplicate}
      ><span class="lbl">{t("pane.web.tabs.duplicate")}</span></button
    >
    <hr class="menu-sep" />
    <button
      type="button"
      class="menu-row"
      role="menuitem"
      disabled={tabs.tabs.length <= 1 || i < 0}
      data-web-tab-action="close-others"
      onclick={menuCloseOthers}><span class="lbl">{t("pane.web.tabs.closeOthers")}</span></button
    >
    <button type="button" class="menu-row" role="menuitem" data-web-tab-action="close" onclick={menuClose}
      ><span class="lbl">{t("pane.web.tabs.close")}</span>{#if shortcutHint("web-close-tab")}<kbd class="menu-kbd"
          >{shortcutHint("web-close-tab")}</kbd
        >{/if}</button
    >
  </div>
{/if}

<style>
  .web-tile {
    display: contents;
  }

  /* ── 탭 줄 ── 머리줄 밖 높이는 `PaneHost` 의 `--web-tabs-h`(글래스 판이 이 줄까지 깔린다) */
  .wstrip {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 4px;
    box-sizing: border-box;
    min-width: 0;
    height: var(--web-tabs-h, 30px);
    padding: 0 6px 2px;
    background: var(--tile-inner, var(--bg-panel));
  }

  .wstrip.inhead {
    flex: 1 1 0;
    align-self: stretch;
    height: auto;
    padding: 0;
    background: none;
  }

  /* 폭은 탭 수로 준다 — 탭이 크기 컨테이너라 내용 폭이 0 이고, `auto` 면 탭이 가장 좁은 폭(30px)으로 선다.
   * `relative` 는 자리 칸(`wt-slot`)과 고른 탭 굴리기(`offsetLeft`)의 기준 */
  .wtabs {
    position: relative;
    flex: 0 1 calc(var(--wt-n, 1) * 170px - 2px);
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .wtabs::-webkit-scrollbar {
    display: none;
  }

  /* 끄는 동안 이웃이 비켜서는 움직임 — 앱 탭 줄(`Tabs.svelte`)과 같은 시간 · 곡선 */
  .wstrip.dnd .wtab {
    transition: transform 180ms cubic-bezier(0.2, 0, 0, 1);
  }

  /* 놓일 자리 — 끄는 탭 자신은 비운 칸, 다른 타일에서 온 탭은 `wt-slot` */
  .wtab.lifted {
    opacity: 0;
  }

  .wtab.away {
    opacity: 0.45;
  }

  .wt-slot {
    position: absolute;
    box-sizing: border-box;
    pointer-events: none;
    border: 1px solid color-mix(in srgb, var(--fg) 22%, transparent);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--tertiary) 7%, transparent);
  }

  @media (prefers-reduced-motion: reduce) {
    .wstrip.dnd .wtab {
      transition: none;
    }
  }

  /* 고른 면은 앱 탭 줄의 고른 탭(`Tabs.svelte` `.tab.active`)과 같은 토큰 — 글래스가 아니면 뒤 값 */
  .wtab {
    flex: 0 1 168px;
    min-width: 30px;
    height: 24px;
    box-sizing: border-box;
    container-type: inline-size;
    overflow: hidden;
    font-family: var(--font-ui);
    font-size: 12px;
    white-space: nowrap;
    color: var(--fg-3);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
    user-select: none;
    outline: none;
  }

  .wtab:hover,
  .wtab.menued {
    color: var(--fg-1);
    background: var(--bg-hover);
  }

  .wtab.on {
    color: var(--fg-1);
    background: var(--glass-pick, var(--surface-field));
    border-color: var(--glass-border, var(--line));
  }

  .wtab:focus-visible {
    outline: 1px solid var(--focus-border);
    outline-offset: -2px;
  }

  .wt-in {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 100%;
    padding: 0 4px 0 7px;
  }

  .wt-ico {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
  }

  .wt-ico img {
    width: 14px;
    height: 14px;
    object-fit: contain;
    border-radius: 2px;
  }

  .wt-title {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .wt-aud,
  .wt-x {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    background: transparent;
    border: none;
    cursor: pointer;
  }

  .wt-aud {
    color: var(--fg-2);
  }

  .wt-share {
    flex: 0 0 auto;
    display: flex;
    color: var(--ok);
  }

  .wt-aud.muted {
    color: var(--fg-3);
  }

  .wt-aud:hover {
    color: var(--fg-1);
  }

  .wt-x {
    width: 16px;
    height: 16px;
    color: var(--fg-3);
    border-radius: 999px;
  }

  .wtab:not(.on):not(:hover) .wt-x {
    display: none;
  }

  .wt-x:hover {
    color: var(--fg-1);
    background: var(--bg-hover);
  }

  /* 가장 좁으면 아이콘만 */
  @container (max-width: 40px) {
    .wt-in {
      justify-content: center;
      padding: 0;
    }

    .wt-title,
    .wt-aud,
    .wt-x {
      display: none;
    }
  }

  .wplus {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--fg-3);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .wplus:hover {
    color: var(--fg-1);
    background: var(--bg-hover);
  }

  .wplus:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .wt-menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 105;
  }

  .wt-menu {
    position: fixed;
    z-index: 106;
    min-width: 180px;
  }

  .lbl {
    flex: 1 1 auto;
  }
</style>
