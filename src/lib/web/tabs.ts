// 브라우저 타일 안 페이지 탭 목록(순수 · 불변) — 바뀐 것이 없으면 받은 객체를 그대로 돌려준다(부르는 쪽이 `===` 로 쓰기를 건너뛴다).
// `key` 는 화면 수명의 열쇠라 명세에 싣지 않는다.

import type { WebSpec } from "$lib/session/spec";
import { MAX_WEB_TABS, parseWebSpec, saveWebSpec } from "./spec";
import { localPageUrl, webUrlAllowed } from "./url";

export { MAX_WEB_TABS };

export interface WebTab {
  key: string;
  url: string;
  title: string;
}

/** tabs 는 늘 하나 이상 */
export interface WebTabs {
  tabs: readonly WebTab[];
  at: number;
}

export function webTabsFromSpec(spec: WebSpec | undefined, newKey: () => string): WebTabs {
  const s = parseWebSpec(spec);
  const pages = s.tabs ?? [s];
  return {
    tabs: pages.map((p) => ({ key: newKey(), url: p.url, title: p.title ?? "" })),
    at: s.at ?? 0,
  };
}

export function webSpecFromTabs(s: WebTabs): WebSpec {
  const tabs = s.tabs.map((t) => ({ url: t.url, title: t.title }));
  return saveWebSpec({ ...tabs[s.at]!, tabs, at: s.at });
}

const inRange = (s: WebTabs, i: number): boolean => Number.isInteger(i) && i >= 0 && i < s.tabs.length;

export function addWebTab(s: WebTabs, tab: WebTab, index = s.at + 1, select = true): WebTabs | null {
  if (s.tabs.length >= MAX_WEB_TABS) return null;
  const i = Math.max(0, Math.min(Number.isInteger(index) ? index : s.at + 1, s.tabs.length));
  const tabs = [...s.tabs.slice(0, i), tab, ...s.tabs.slice(i)];
  return { tabs, at: select ? i : s.at >= i ? s.at + 1 : s.at };
}

/** 고른 탭을 닫으면 오른쪽 이웃, 없으면 왼쪽 — 마지막 하나는 닫지 않는다(그때는 타일을 닫는다) */
export function closeWebTab(s: WebTabs, index: number): WebTabs {
  if (!inRange(s, index) || s.tabs.length === 1) return s;
  const tabs = s.tabs.filter((_, i) => i !== index);
  const at = index < s.at ? s.at - 1 : index === s.at ? Math.min(index, tabs.length - 1) : s.at;
  return { tabs, at };
}

export function closeOtherWebTabs(s: WebTabs, index: number): WebTabs {
  if (!inRange(s, index) || s.tabs.length === 1) return s;
  return { tabs: [s.tabs[index]!], at: 0 };
}

/** 고른 탭은 그대로 따라간다 */
export function moveWebTab(s: WebTabs, from: number, to: number): WebTabs {
  if (!inRange(s, from) || !inRange(s, to) || from === to) return s;
  const tabs = [...s.tabs];
  const [moved] = tabs.splice(from, 1);
  tabs.splice(to, 0, moved!);
  const chosen = s.tabs[s.at]!;
  return { tabs, at: tabs.indexOf(chosen) };
}

export function selectWebTab(s: WebTabs, index: number): WebTabs {
  if (!inRange(s, index) || index === s.at) return s;
  return { tabs: s.tabs, at: index };
}

/** 끝에서 돈다 */
export function stepWebTab(s: WebTabs, delta: 1 | -1): WebTabs {
  if (s.tabs.length <= 1) return s;
  return { tabs: s.tabs, at: (s.at + delta + s.tabs.length) % s.tabs.length };
}

/** 적을 수 없는 주소(오류 페이지 등)는 적지 않는다 — 다시 켰을 때 그 페이지로 돌아가지 않게 */
export function noteWebTab(s: WebTabs, key: string, url: string, title: string): WebTabs {
  if (!webUrlAllowed(url) && !localPageUrl(url)) return s;
  const i = s.tabs.findIndex((t) => t.key === key);
  if (i < 0) return s;
  const name = title.trim();
  const old = s.tabs[i]!;
  if (old.url === url && old.title === name) return s;
  const tabs = [...s.tabs];
  tabs[i] = { key, url, title: name };
  return { tabs, at: s.at };
}
