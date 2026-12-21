// 브라우저 타일 페이지의 창별 표 — 페이지 사건 받기 · 앞뒤(z) · 앱 바탕의 구멍 · 테마 맞추기. 페이지 하나의 수명 · 자리는 `WebView.svelte` 가 쥔다.
//
// - `web_tile_z` 는 이 창의 페이지 **전부**를 옮긴다 — 앞뒤는 창 하나에 하나다(`queueWebZ` 사슬 하나로만 부른다).
// - 구멍이 열린 자리에 페이지가 없으면 창 뒤 바탕 화면이 비친다 — 구멍은 페이지가 그 자리에 보이는 동안에만 연다(`setWebHole`).
// - 가리는 까닭(`setWebCover`)은 `app/web-layer.svelte.ts` 한 곳이 정한다. 가림막을 그리기 전 순서(`sealWebHoles` · `webPagesMayBeFront` ·
//   `closeShownWebPages`)도 거기서 건다.
// - 페이지 하나를 숨기거나 닫을 때는 먼저 가라앉힌다(`web_tile_sink` → `web/sink-order.ts`). 가라앉은 페이지는 다시 보일 때까지
//   `web_tile_z(front)` 가 올리지 않는다(Rust 가 거른다).
// - 넘어온 키 · 페이지 포커스 · 새 창을 앱 쪽에 잇는 것은 `app/web-keys.svelte.ts`(`setWebPageHooks`). 포커스를 언제 돌려줄지는 `web/page-focus.ts`.

import { invoke, isRemote, listen } from "$lib/ipc";
import { currentWindowLabel } from "$lib/context";
import { bandColour, holesClipPath, type Hole, type Rect } from "$lib/web/hole";
import { parseWebEvent, WEB_TILE_EVENT, type WebControl, type WebEvent } from "$lib/web/events";
import { originOf, shrinkFavicon } from "$lib/web/favicon";
import { sinkThenHide, type SinkIo } from "$lib/web/sink-order";
import { backTarget, restoreVerdict, wantVerdict, type FocusCheck, type RecentPage } from "$lib/web/page-focus";
import { clampZoom } from "$lib/web/zoom";
import { isEditableTarget } from "$lib/keybindings";
import { pageScheme, type WebScheme } from "$lib/web/page-theme";
import { settings } from "$lib/settings.svelte.js";
import { untrack } from "svelte";

export type WebTheme = WebScheme;

/** 페이지 하나 — 값은 사건이 쓴다(`url` 은 페이지가 스스로 옮겨 간 주소까지) */
export class WebPage {
  remoteTab?: (action: "select" | "close") => void;
  readonly id: string;
  readonly paneId: string;
  url = $state("");
  title = $state("");
  back = $state(false);
  forward = $state(false);
  loading = $state(false);
  playingAudio = $state(false);
  muted = $state(false);
  zoom = $state(1.0);
  control = $state<WebControl>("idle");
  aiHit = $state(0);
  get observing(): boolean {
    return this.control === "ai" || this.control === "pending";
  }
  focused = $state(false);
  /** Rust 쪽 페이지가 섰다 */
  opened = $state(false);
  /** `rendererExited` 등 — 다시 읽기 전까지 페이지를 숨긴다 */
  crashed = $state<string | null>(null);
  /** 크기 조절 틈을 칠할 페이지 바탕(`rgb(…)`) — 모르면 `null` */
  bg = $state<string | null>(null);
  /** 페이지 아이콘과 그 사건 때의 출처 — 문서 안 이동(`pushState`)에는 사건이 다시 오지 않아 주소가 아니라 출처로 견준다 */
  favicon = $state<{ origin: string; icon: string } | null>(null);
  /** 아이콘 사건마다 오른다 — 늦게 끝난 앞 그림이 뒤 그림을 덮지 않게 */
  faviconGen = 0;
  /** 가림막이 한도를 넘겨 보이던 이 페이지를 닫았다 — 타일이 명세의 주소로 다시 연다 */
  lost = $state(false);
  /** Rust 쪽 보이기(명령이 끝난 값) — 숨기는 동안은 아직 `true` */
  shown = false;
  /** 가라앉혔다(숨기기 · 닫기 전) — 다시 보일 때까지 포커스를 주지 않는다 */
  sunk = false;
  /** 재웠다(`sleepWebPage`) — 재운 동안 Rust 가 바탕색 읽기를 거절하니 다시 보이면 읽는다 */
  asleep = false;
  /** 보이기를 바꾸는 중 — 이 동안 앞으로 올리지 않는다(낡은 자리의 페이지가 앞에 서지 않게) */
  settling = false;
  /** 이동 · 렌더러 죽음마다 오른다 — 그 앞에 찍은 사진은 쓰지 않는다(`app/web-snaps.svelte.ts`) */
  snapGen = 0;
  onblocked: ((url: string) => void) | null = null;
  /** `web` 층 액션(`web-address` …) — 타일이 단다 */
  runWebAction: ((id: string) => void) | null = null;
  /** 앱의 포커스 타일이 이 페이지의 타일인가 — 타일이 단다 */
  tileActive: () => boolean = () => false;
  /** 페이지 하나의 명령 순서 — 열기 · 보이기 · 닫기가 뒤섞이지 않게 */
  chain: Promise<unknown> = Promise.resolve();

  constructor(id: string, paneId: string) {
    this.id = id;
    this.paneId = paneId;
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => {});
    return next;
  }
}

const pages = new Map<string, WebPage>();

/** `[A-Za-z0-9_-]{1,64}` · 창마다 따로 도는 `pane-N` 과 달리 창을 건너도 겹치지 않는다(Rust 표는 앱 하나) */
export function newWebPageId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return `w${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function createWebPage(paneId: string, id = newWebPageId()): WebPage {
  ensureListener();
  const page = new WebPage(id, paneId);
  pages.set(page.id, page);
  notifyLayout();
  return page;
}

const goneListeners = new Set<(id: string) => void>();

/** 페이지가 표에서 빠졌다(닫기 · 가림막이 닫음) — 사진 표가 그 페이지의 사진을 버린다 */
export function onWebPageGone(fn: (id: string) => void): () => void {
  goneListeners.add(fn);
  return () => goneListeners.delete(fn);
}

function pageGone(id: string): void {
  for (const fn of goneListeners) fn(id);
}

/** 구멍 · 표에서 빼고 Rust 페이지를 닫는다 */
export function dropWebPage(page: WebPage): void {
  setWebHole(page.id, null);
  pageGone(page.id);
  pages.delete(page.id);
  areas.delete(page.id);
  notifyLayout();
  if (focusedPage === page.id) focusedPage = null;
  page.runWebAction = null;
  if (!page.opened) return;
  page.opened = false;
  const close = () => invoke("web_tile_close", { id: page.id });
  // 보이던 페이지는 가라앉힌 뒤 닫는다 — 바로 닫으면 화면에 남은 옛 프레임의 구멍으로 바탕 화면이 비친다
  void page
    .run(() => (page.shown ? sinkThenHide(webSinkIo(page, { closeHole: () => {}, hide: close, keep: () => false })) : close()))
    .catch(() => {});
}

// ── 사건 ──

let listening = false;

/** 앱 쪽에 잇는 곳(`app/web-keys.svelte.ts`) — 이 파일이 탭 · 키 실행을 들이지 않게 */
export interface WebPageHooks {
  /** 페이지가 키보드를 쥐었다 */
  focused(page: WebPage): void;
  /** 페이지에서 가로챈 앱 단축키 */
  key(page: WebPage, combo: string): void;
  /** `target=_blank` · 기능 칸 없는 `window.open` — 사람이 눌러 연 것만 온다(Rust `popup.rs`) */
  newWindow(page: WebPage, url: string): void;
}

let hooks: WebPageHooks | null = null;

export function setWebPageHooks(h: WebPageHooks | null): void {
  hooks = h;
}

// 원격 기기가 지금 보고 있는 페이지 → 공유 번호. 메인 PC 에만 오는 알림이다(Rust `web_tile/cast.rs`).
let sharing = $state<Record<string, number>>({});
export function sharingPage(id: string): boolean {
  return sharing[id] !== undefined;
}
/** 원격 칩 패널의 "공유 중인 페이지" — 공유 탭이 다른 워크스페이스에 있어 탭 표시가 안 보일 때도 찾아가게 */
export function sharedWebPages(): WebPage[] {
  return Object.keys(sharing).flatMap((id) => pages.get(id) ?? []);
}

/**
 * 페이지 탭 목록 — 원격 공유 목록이 메인 PC 와 같은 순서로 탭을 싣는다(Rust `web_tile/tab_list.rs`). 열린 페이지는 id 만,
 * 페이지가 없는 탭(빈 탭 · 아직 열지 않은 탭)은 이름과 주소를 싣는다. 원격 목록이 주 창 몫만 싣듯 주 창만 알린다.
 */
export type ReportedTab = { key: string; url: string; title: string; page?: string; current: boolean };
/** 원격 기기의 요청 — `wake` = 아직 열지 않은 탭을 화면 밖에서 열기 · `open` = 빈 탭(`key`)에 주소 넣기 또는 빈 새 탭(`null`) ·
 * `drop` = 고르지 않은 빈 탭 닫기 */
export type RemoteTabHandlers = {
  wake: (key: string) => void;
  open: (key: string | null, url: string) => void;
  drop: (key: string) => void;
};
const remoteTabHandlers = new Map<string, RemoteTabHandlers>();
const reported = new Map<string, string>();

export function reportWebTabs(tile: string, tabs: ReportedTab[]): void {
  if (isRemote || currentWindowLabel() !== "main") return;
  const json = JSON.stringify(tabs);
  if ((reported.get(tile) ?? "[]") === json) return;
  if (tabs.length) reported.set(tile, json);
  else reported.delete(tile);
  void invoke("web_tile_tabs", { tile, tabs }).catch(() => {});
}

/** 돌려준 함수가 등록과 알린 목록을 걷는다 */
export function onRemoteTabs(tile: string, handlers: RemoteTabHandlers): () => void {
  if (isRemote || currentWindowLabel() !== "main") return () => {};
  ensureListener();
  remoteTabHandlers.set(tile, handlers);
  return () => {
    // 같은 타일을 새 인스턴스가 이미 맡았으면(다시 그리기) 그쪽이 알린 목록을 지우지 않는다
    if (remoteTabHandlers.get(tile) !== handlers) return;
    remoteTabHandlers.delete(tile);
    reportWebTabs(tile, []);
  };
}

function ensureListener(): void {
  if (listening || isRemote) return;
  listening = true;
  void listen<{ tile: string; key: string }>("browser-wake-tab", ({ payload }) => {
    remoteTabHandlers.get(payload.tile)?.wake(payload.key);
  }).catch(() => {});
  void listen<{ tile: string; key: string | null; url: string }>("browser-tab-open", ({ payload }) => {
    remoteTabHandlers.get(payload.tile)?.open(payload.key, payload.url);
  }).catch(() => {});
  void listen<{ tile: string; key: string }>("browser-tab-drop", ({ payload }) => {
    remoteTabHandlers.get(payload.tile)?.drop(payload.key);
  }).catch(() => {});
  void listen<{id:string;action:"select"|"close";expires:number}>("browser-tab-action",({payload})=>{
    const page=pages.get(payload.id);
    if(page?.opened && !page.crashed && Date.now()<payload.expires) page.remoteTab?.(payload.action);
  }).catch(()=>{});
  void listen<{id:string;url:string}>("browser-open-link",({payload})=>{
    const page=pages.get(payload.id);
    if(page?.opened && !page.crashed) hooks?.newWindow(page,payload.url);
  }).catch(()=>{});
  void listen<import("$lib/web/browser-video").Offer>("browser-video",({payload})=>{
    void import("$lib/web/browser-video").then(m=>m.streamPage(payload)).catch(()=>{});
  }).catch(()=>{});
  void listen<{page: string; stream: number; active: boolean}>("browser-sharing", ({ payload }) => {
    if (payload.page === "") return;
    if (payload.active) sharing[payload.page] = payload.stream;
    else if (sharing[payload.page] === payload.stream) delete sharing[payload.page];
  }).catch(() => {});
  void listen(WEB_TILE_EVENT, (e) => {
    const ev = parseWebEvent(e.payload, currentWindowLabel());
    if (ev === null) return;
    const page = pages.get(ev.id);
    if (page) applyWebEvent(page, ev);
  }).catch(() => {
    listening = false;
  });
}

function applyWebEvent(page: WebPage, ev: WebEvent): void {
  switch (ev.kind) {
    case "url":
      page.url = ev.url;
      page.snapGen++;
      return;
    case "title":
      page.title = ev.title;
      return;
    case "history":
      page.back = ev.back;
      page.forward = ev.forward;
      return;
    case "loadStart":
      page.url = ev.url;
      page.loading = true;
      // 숨은 채 이동 · 기록으로 깼다(Rust `wake`)
      page.asleep = false;
      page.snapGen++;
      return;
    // 실패해도 페이지는 그대로 둔다 — Chromium 오류 페이지가 보인다(사용자 결정). 틈 색은 지금 문서에서 다시 읽는다
    case "loadEnd":
      page.loading = false;
      refreshWebBg(page);
      return;
    case "focus":
      page.focused = ev.focused;
      if (ev.focused) {
        focusedPage = page.id;
        hooks?.focused(page);
      } else {
        if (focusedPage === page.id) focusedPage = null;
        recentPage = { id: page.id, at: performance.now() };
      }
      return;
    case "key":
      hooks?.key(page, ev.combo);
      return;
    case "crashed":
      page.crashed = ev.reason;
      page.loading = false;
      page.playingAudio = false;
      page.snapGen++;
      return;
    case "blocked":
      page.onblocked?.(ev.url);
      return;
    case "newWindow":
      hooks?.newWindow(page, ev.url);
      return;
    case "favicon":
      void applyFavicon(page, ev.url, ev.png);
      return;
    case "audio":
      page.playingAudio = ev.playing;
      page.muted = ev.muted;
      return;
    case "control":
      page.control = ev.state;
      return;
    case "aiHit":
      if (page.observing) page.aiHit++;
      return;
    case "zoom":
      page.zoom = ev.factor;
      return;
  }
}

async function applyFavicon(page: WebPage, url: string, png: string): Promise<void> {
  const gen = ++page.faviconGen;
  const origin = originOf(url);
  const icon = origin === null ? null : await shrinkFavicon(png);
  if (page.faviconGen !== gen) return;
  page.favicon = origin !== null && icon !== null ? { origin, icon } : null;
}

// ── 바탕색 ──

/** 페이지 바탕을 다시 읽는다 — 투명 · 반투명이면 버린다(틈이 바탕 화면을 비춘다) */
function refreshWebBg(page: WebPage): void {
  // `opened` 를 보지 않는다 — 열기 명령이 첫 프레임을 기다리는 사이 빠른 페이지의 loadEnd 가 먼저 온다(Rust 표에는 이미 있다)
  void invoke<string>("web_tile_bg", { id: page.id })
    .then((raw) => {
      const c = bandColour(raw);
      if (c !== null && pages.get(page.id) === page) page.bg = c;
    })
    .catch(() => {});
}

let probe: CanvasRenderingContext2D | null = null;

/** 앱 바탕(`--bg-base`)을 `#rrggbb` 로 — Rust 는 `color-mix()` 같은 글을 읽지 못한다 */
function themeBgHex(): string {
  const fallback = "#000000";
  if (typeof document === "undefined") return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--bg-base").trim();
  if (raw === "") return fallback;
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe) return fallback;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000000";
  probe.fillStyle = raw;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function appThemeOf(): "dark" | "light" {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/** 페이지에 보낼 `prefers-color-scheme` — 설정 `[web] page_theme` 과 앱 테마로 */
function themeOf(): WebTheme {
  return pageScheme(settings.webPageTheme, appThemeOf());
}

let sentTheme = "";
let themeTimer: ReturnType<typeof setTimeout> | null = null;

/** 앱 테마 · 페이지 테마 설정이 바뀌면 이 창의 페이지들에 — 페이지는 제 박자로 `prefers-color-scheme` 를 따라가 바탕은 조금 뒤에 다시 읽는다 */
function syncWebTheme(): void {
  if (pages.size === 0 || isRemote) return;
  const theme = themeOf();
  const bg = themeBgHex();
  const key = `${theme} ${bg}`;
  if (key === sentTheme) return;
  sentTheme = key;
  void invoke("web_tile_theme", { theme, bg }).catch(() => {
    sentTheme = "";
  });
  if (themeTimer !== null) clearTimeout(themeTimer);
  themeTimer = setTimeout(() => {
    themeTimer = null;
    for (const p of pages.values()) refreshWebBg(p);
  }, 300);
}

/** 테마 · 색 토큰은 `<html>` 의 속성으로 온다 — 구멍 변수는 `<body>` 에 적어 여기에 걸리지 않는다. 페이지 테마 설정은 룬으로 듣는다 */
export function watchWebTheme(): () => void {
  if (isRemote || typeof MutationObserver === "undefined") return () => {};
  const stopSetting = $effect.root(() => {
    $effect(() => {
      void settings.webPageTheme;
      untrack(syncWebTheme);
    });
  });
  let raf = 0;
  const mo = new MutationObserver(() => {
    if (raf !== 0) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      syncWebTheme();
    });
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  return () => {
    stopSetting();
    mo.disconnect();
    if (raf !== 0) cancelAnimationFrame(raf);
  };
}

/** 열 때 함께 보내는 테마 — 이 값을 보낸 셈으로 친다 */
export function openThemeArgs(): { theme: WebTheme; bg: string } {
  const theme = themeOf();
  const bg = themeBgHex();
  sentTheme = `${theme} ${bg}`;
  return { theme, bg };
}

// ── 구멍 ──

const holes = new Map<string, Hole>();
let holesKey = "";
/** 페이지가 실제로 서 있는 자리 — 구멍을 닫아도 가라앉히거나 숨길 때까지 남는다(겹침 감지가 새 면을 감출지 본다) */
const areas = new Map<string, Rect>();
/** 구멍을 모두 닫는 까닭(가림막) — 하나라도 있으면 페이지마다의 구멍과 상관없이 모두 닫는다 */
const seals = new Set<string>();

const layoutListeners = new Set<() => void>();

/** 구멍 · 페이지 표가 바뀌면 — 겹침 감지(`app/web-occlusion.svelte.ts`)가 다시 잰다 */
export function onWebLayout(fn: () => void): () => void {
  layoutListeners.add(fn);
  return () => layoutListeners.delete(fn);
}

function notifyLayout(): void {
  for (const fn of layoutListeners) fn();
}

export function hasWebPages(): boolean {
  return pages.size > 0;
}

/** 지금 열린 구멍(CSS px) */
export function webHoles(): Rect[] {
  return seals.size > 0 ? [] : [...holes.values()].map((h) => h.rect);
}

/** 숨기지 않은 페이지의 자리(CSS px) */
export function webPageAreas(): Rect[] {
  return [...areas.values()];
}

/** 숨기지 않은 페이지가 있다 */
export function webPagesShown(): boolean {
  for (const p of pages.values()) if (p.opened && p.shown) return true;
  return false;
}

/** `WebView.svelte` 가 보이기 명령이 끝날 때마다 */
export function setWebPageShown(page: WebPage, shown: boolean): void {
  page.shown = shown;
  if (shown) page.sunk = false;
  else areas.delete(page.id);
  if (shown && page.asleep) {
    page.asleep = false;
    refreshWebBg(page);
  }
}

/**
 * 오래 숨은 페이지를 재운다(시계는 `WebView.svelte` · 판정 `web/sleep.ts`). 보이면 Rust 가 깨운다. 실패는 조용히 — 다시 숨을 때 다시 센다.
 * 페이지 사슬에 걸지 않는다 — 답을 기다리는 동안 보이기를 막지 않게(보이는 페이지는 Rust 가 거른다).
 */
export function sleepWebPage(page: WebPage): void {
  if (!page.opened || page.shown || page.crashed !== null) return;
  void invoke<boolean>("web_tile_suspend", { id: page.id })
    .then((ok) => {
      if (ok && !page.shown) page.asleep = true;
    })
    .catch(() => {});
}

/** 프레임을 기다리는 안전 한도 — 이 사슬에 숨기기 · 닫기가 걸려 있어 영원히 기다리지는 않는다 */
const PAINT_WAIT_MAX_MS = 2000;

/**
 * 다음 실제 프레임 — 문서가 숨었으면(최소화) 바로.
 * 경고: 짧은 시계로 앞당기지 않는다. 프레임이 멈춘 동안(리로드 · 유휴 뒤 첫 큰 그리기) 시계로 풀면 구멍 닫은 화면이 나가기 전에 페이지를 숨겨
 * 그 자리로 바탕 화면이 비친다. 멈춘 동안은 새 화면도 나가지 않으니 기다려도 눈에 늦지 않다.
 */
export function nextPaint(): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "hidden") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      resolve();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") done();
    };
    const raf = requestAnimationFrame(done);
    const timer = setTimeout(done, PAINT_WAIT_MAX_MS);
    document.addEventListener("visibilitychange", onVisibility);
  });
}

/** 까닭 `why` 로 구멍을 모두 닫는다(`true`) · 그 까닭을 걷는다(`false`) — 까닭이 다 걷히면 페이지마다의 구멍으로 돌아간다 */
export function sealWebHoles(why: string, on: boolean): void {
  if (seals.has(why) === on) return;
  if (on) seals.add(why);
  else seals.delete(why);
  writeHoles();
}

/** 페이지 하나를 앱 페이지 뒤로 — 뒤라서 새 면을 감출 자리(`areas`)에서도 뺀다(다시 보이면 구멍이 다시 넣는다) */
async function sinkWebPage(page: WebPage): Promise<void> {
  page.sunk = true;
  await invoke("web_tile_sink", { id: page.id });
  areas.delete(page.id);
}

/** 가라앉히기 순서(`web/sink-order.ts`)의 입출력 — 구멍 · 숨김(닫기) · 다시 보일지는 부르는 쪽이 준다 */
export function webSinkIo(page: WebPage, parts: Pick<SinkIo, "closeHole" | "hide" | "keep" | "wake">): SinkIo {
  return {
    ...parts,
    sink: () => sinkWebPage(page),
    frame: nextPaint,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/**
 * 가림막의 마지막 수 — 보이는 페이지만 닫고(기다리지 않는다 · 페이지 사슬도 거치지 않는다) `lost` 로 둔다. 다른 탭의 숨은 페이지는 그대로다.
 * 구멍은 바로 닫는다 — 닫힌 페이지 자리에 구멍이 남으면 바탕 화면이 비친다.
 */
export function closeShownWebPages(): void {
  if (isRemote) return;
  for (const p of pages.values()) {
    if (!p.opened || !p.shown) continue;
    void invoke("web_tile_close", { id: p.id }).catch(() => {});
    p.opened = false;
    p.shown = false;
    p.lost = true;
    holes.delete(p.id);
    areas.delete(p.id);
    pageGone(p.id);
    if (focusedPage === p.id) focusedPage = null;
  }
  writeHoles();
}

/** 앱 바탕 층(`.app-bg` · 월페이퍼 · 번짐)의 `clip-path` 를 동기로 적는다 — 다음 프레임에 이미 맞아 있어야 한다 */
export function setWebHole(id: string, hole: Hole | null): void {
  if (hole === null) {
    if (!holes.delete(id)) return;
  } else {
    holes.set(id, hole);
    areas.set(id, hole.rect);
  }
  writeHoles();
}

function writeHoles(): void {
  const path = seals.size > 0 ? "" : holesClipPath([...holes.values()]);
  if (path === holesKey || typeof document === "undefined") return;
  holesKey = path;
  notifyLayout();
  const root = document.documentElement;
  if (path === "") {
    document.body.style.removeProperty("--web-holes");
    root.removeAttribute("data-web-holes");
  } else {
    document.body.style.setProperty("--web-holes", path);
    if (!root.hasAttribute("data-web-holes")) root.setAttribute("data-web-holes", "");
  }
}

// ── 가림(앞뒤 · 숨김) ──

let coverBack = $state(false);
let coverHide = $state(false);

/** `back` = 앱이 페이지 위에 그린다(페이지를 뒤로 · 구멍은 그대로) · `hide` = 페이지를 숨긴다(가림막 — 그린 뒤) */
export function setWebCover(back: boolean, hide: boolean): void {
  if (coverBack === back && coverHide === hide) return;
  coverBack = back;
  coverHide = hide;
  queueWebZ();
}

export function webPagesHidden(): boolean {
  return coverHide;
}

/** 페이지가 앞에 있다(마지막으로 끝난 `web_tile_z` 기준) */
let zFront = false;

let zChain: Promise<void> = Promise.resolve();
/** 걸었지만 아직 끝나지 않은 앞뒤 명령 */
let zPending = 0;
let focusedPage: string | null = null;
/** 방금 키보드를 놓친 페이지 · 방금 앱 단축키를 넘긴 페이지 */
let recentPage: RecentPage | null = null;
/** 앞으로 돌아오면 포커스를 돌려줄 페이지(`backTarget`) */
let restorePage: string | null = null;
/** 포커스를 부탁받은 페이지(`wantWebPageFocus`) — 앞으로 오면 그 페이지에 */
let wantPage: string | null = null;

/** `force` — 다시 보인 페이지는 뒤로 온다(Rust `visible`) — 앞이라고 알고 있어도 한 번 더 올린다 */
export function queueWebZ(force = false): Promise<void> {
  zPending++;
  zChain = zChain
    .then(() => applyZ(force))
    .catch(() => {})
    .finally(() => {
      zPending--;
    });
  return zChain;
}

/** 페이지가 앞에 있거나 곧 앞으로 올 수 있다 — 도는 앞뒤 명령이 끝나기 전에는 `zFront` 가 옛 값이다 */
export function webPagesMayBeFront(): boolean {
  return zFront || zPending > 0;
}

/** 페이지가 앞에 서 있고 도는 앞뒤 명령도 없다 — 이때 찍어야 앱 층이 사진에 끼지 않는다 */
export function webPagesFront(): boolean {
  return zFront && zPending === 0 && !coverBack && !coverHide;
}

/** 이미 걸린 앞뒤 명령이 다 끝나면 풀린다(새로 걸지 않는다) */
export function webZSettled(): Promise<void> {
  return zChain;
}

async function applyZ(force: boolean): Promise<void> {
  if (isRemote || pages.size === 0) return;
  const open = [...pages.values()].filter((p) => p.opened);
  if (open.length === 0) return;
  const front = !coverBack && !coverHide;
  if (front) {
    if (open.some((p) => p.settling)) return;
    if (!zFront || force) {
      await invoke<boolean>("web_tile_z", { front: true });
      zFront = true;
    }
    await focusWanted();
    return;
  }
  if (zFront || force) {
    const had = await invoke<boolean>("web_tile_z", { front: false });
    restorePage = backTarget({ had, focused: focusedPage, recent: recentPage, now: performance.now(), pending: restorePage });
    zFront = false;
  }
}

function focusCheck(page: WebPage): FocusCheck {
  return {
    // 관찰하려고 탭을 고른 것만으로 페이지 포커스를 옮기면 AI가 사람 입력으로 오인한다.
    live: page.opened && page.crashed === null && !page.observing,
    sunk: page.sunk,
    tileActive: page.tileActive(),
    editing: typeof document !== "undefined" && isEditableTarget(document.activeElement),
  };
}

/** 가라앉은 페이지는 다시 보일 때(`queueWebZ(true)`)까지 기다린다 */
async function focusWanted(): Promise<void> {
  const want = wantPage !== null ? (pages.get(wantPage) ?? null) : null;
  const back = restorePage !== null ? (pages.get(restorePage) ?? null) : null;
  const w = want ? wantVerdict(focusCheck(want)) : "drop";
  const b = back ? restoreVerdict(focusCheck(back)) : "drop";
  if (w !== "wait") wantPage = null;
  if (b !== "wait" || w === "focus") restorePage = null;
  const target = w === "focus" ? want : b === "focus" ? back : null;
  if (target) await invoke("web_tile_focus", { id: target.id }).catch(() => {});
}

/** 앱 단축키를 넘긴 페이지 — 그 키가 연 면이 페이지를 뒤로 보냈다가 닫히면 이 페이지로 돌아온다 */
export function noteWebKeyOrigin(page: WebPage): void {
  recentPage = { id: page.id, at: performance.now() };
}

/** 페이지에 키보드를 준다 — 페이지 자리를 눌렀다(뒤에 있어 앱이 받았다) · 주소로 갔다 · 앱이 이 타일로 키보드를 옮겼다 */
export function wantWebPageFocus(page: WebPage): void {
  wantPage = page.id;
  void queueWebZ();
}

export function setWebPageMuted(page: WebPage, muted: boolean): Promise<void> {
  return page.run(async () => {
    if (!page.opened || page.crashed !== null) return;
    page.muted = await invoke<boolean>("web_tile_mute", { id: page.id, muted });
  });
}

export function setWebPageZoom(page: WebPage, factor: number): Promise<void> {
  const target = clampZoom(factor);
  return page.run(async () => {
    if (!page.opened || page.crashed !== null) return;
    page.zoom = await invoke<number>("web_tile_zoom", { id: page.id, factor: target });
  });
}
