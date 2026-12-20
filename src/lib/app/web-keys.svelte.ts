// 브라우저 타일 페이지와 앱의 키보드를 잇는 곳 — 가로챌 조합 보내기 · 페이지에서 넘어온 키 실행 · 페이지 포커스 → 앱의 포커스 타일.
// MCP 열기는 이 창에 있는 호출 타일만 찾는다. 포커스를 옮기는 사람의 새 창 경로와 구분한다.
// 페이지의 새 창(`target=_blank` 등)도 여기서 잇는다 — 같은 타일의 새 페이지 탭, 안 되면(꽉 참 · 로컬 html) 그 타일 옆의 새 브라우저 타일.
//
// - 넘어온 키는 키 이벤트를 흉내 내지 않고 액션을 바로 부른다(`runAction` — 앱 쪽 키와 같은 몸). 가드는 전역 층과 같이 모달이 먼저다.
// - 경고: 페이지가 키보드를 쥔 동안 앱 문서에는 포커스된 요소를 두지 않는다(`onPageFocused`). 남아 있으면 앱 창이 포커스를 되찾을 때 그
//   요소가 `focus` 를 다시 받는다 — 다른 타일이면 포커스 타일이 그리로 튀고, 브라우저 타일의 뿌리면 페이지가 키보드를 도로 가져간다.

import { tick } from "svelte";
import { currentWindowLabel } from "$lib/context";
import { invoke, isRemote, listen } from "$lib/ipc";
import { settings } from "$lib/settings.svelte.js";
import { resolveBindings } from "$lib/keybindings";
import { pageKeyAction, webInterceptCombos } from "$lib/web/page-keys";
import { anyModalOpen, runAction } from "$lib/app/keys.svelte.js";
import { activeTabId, focusPane, paneOf, tabOfPane } from "$lib/app/tabs.svelte.js";
import { veilVisible } from "$lib/app/veil.svelte.js";
import { noteWebKeyOrigin, setWebPageHooks, type WebPage } from "$lib/app/web-tiles.svelte.js";
import { openBrowserPage, openWebLink } from "$lib/app/web-links.svelte.js";
import { openInWebTile } from "$lib/app/web-tabs.svelte.js";

let sentKeys: string | null = null;

/** `+page.svelte` 의 `$effect` 가 부른다 — 키바인딩을 읽는 것이 곧 구독이다 */
export function syncWebKeys(): void {
  if (isRemote) return;
  const combos = webInterceptCombos(resolveBindings(settings.current.keybindings));
  const key = combos.join(" ");
  if (key === sentKeys) return;
  sentKeys = key;
  void invoke("web_tile_keys", { combos }).catch(() => {
    if (sentKeys === key) sentKeys = null;
  });
}

export function watchWebKeys(): () => void {
  if (isRemote) return () => {};
  setWebPageHooks({
    focused: onPageFocused,
    key: runPageKey,
    newWindow: (page, url) => void (openInWebTile(page.paneId, url) || openWebLink(url, { to: "tile", fresh: true, near: page.paneId })),
  });
  let stopped = false;
  const off = listen<{ window: string; tile: string; id: string; expires: number; busy?: string[] }>("browser-open", ({ payload }) => {
    if (!stopped && payload.window === currentWindowLabel() && Date.now() < payload.expires) openBrowserPage(payload.tile, payload.id, payload.busy);
  });
  return () => {
    stopped = true;
    void off.then((unlisten) => unlisten()).catch(() => {});
    setWebPageHooks(null);
  };
}

/** 보이는 탭의 페이지면 그 타일을 포커스 타일로 */
function aimTile(page: WebPage): void {
  const tab = tabOfPane(page.paneId);
  if (tab === null || tab.id !== activeTabId()) return;
  if (paneOf(tab) !== page.paneId) focusPane(tab.id, page.paneId);
}

function onPageFocused(page: WebPage): void {
  const a = document.activeElement;
  if (a instanceof HTMLElement && a !== document.body) a.blur();
  aimTile(page);
}

/** 넘어온 키 — 그 페이지의 타일이 포커스 타일인 채로 실행한다 */
export function runPageKey(page: WebPage, combo: string): void {
  if (anyModalOpen() || veilVisible()) return;
  const hit = pageKeyAction(combo, resolveBindings(settings.current.keybindings));
  if (hit === null) return;
  aimTile(page);
  noteWebKeyOrigin(page);
  if (hit.scope === "web") page.runWebAction?.(hit.id);
  else runAction(hit.id);
  void tick().then(() => requestAnimationFrame(() => settleAfterKey(page)));
}

/** 액션이 앱 안 다른 곳으로 포커스를 옮겼는데(페이지를 뒤로 보내지 않는 면) 키보드는 아직 페이지에 있으면 앱으로 */
function settleAfterKey(page: WebPage): void {
  if (!page.focused) return;
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a === document.body) return;
  const box = document.querySelector(`[data-pane="${CSS.escape(page.paneId)}"]`);
  if (box?.contains(a)) return;
  void invoke("web_tile_focus_app").catch(() => {});
}
