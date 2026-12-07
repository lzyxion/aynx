import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { orderAudioItems, summarizeTabAudio, type WebAudioState } from "$lib/web/audio";

/**
 * 브라우저 타일의 오디오 재생 · 음소거 상태(이 창 메모리만). AI · MCP · 원격 창으로 나가지 않는다(docs/invariants.md 전문 15).
 * 쓰기는 `$effect` 안에서 불리므로 `untrack` 하고 값이 바뀌지 않았으면 맵을 고치지 않는다.
 */

interface PaneWebAudioEntry extends WebAudioState {
  title: string;
  url: string;
}

export interface WindowWebAudioItem extends WebAudioState {
  paneId: string;
  title: string;
  url: string;
  toggle: () => void;
}

const states = new SvelteMap<string, PaneWebAudioEntry>();
const togglers = new Map<string, (muted: boolean) => void>();

export function setPaneWebAudio(
  paneId: string,
  entry: WebAudioState & { title?: string; url?: string; setMuted: (muted: boolean) => void },
): void {
  const title = entry.title ?? "";
  const url = entry.url ?? "";
  untrack(() => {
    togglers.set(paneId, entry.setMuted);
    const prev = states.get(paneId);
    if (
      prev &&
      prev.playing === entry.playing &&
      prev.muted === entry.muted &&
      prev.title === title &&
      prev.url === url
    ) {
      return;
    }
    states.set(paneId, { playing: entry.playing, muted: entry.muted, title, url });
  });
}

export function dropPaneWebAudio(paneId: string): void {
  untrack(() => {
    togglers.delete(paneId);
    states.delete(paneId);
  });
}

export function paneWebAudio(paneId: string): WebAudioState | null {
  return states.get(paneId) ?? null;
}

export function tabWebAudio(
  paneIds: readonly string[],
): { playing: boolean; muted: boolean; toggle: () => void } | null {
  const entries: { paneId: string; state: WebAudioState }[] = [];
  for (const id of paneIds) {
    const s = states.get(id);
    if (s && (s.playing || s.muted)) entries.push({ paneId: id, state: s });
  }
  const summary = summarizeTabAudio(entries.map((e) => e.state));
  if (!summary) return null;
  return {
    playing: summary.playing,
    muted: summary.muted,
    toggle: () => {
      const want = summary.targetMute;
      for (const e of entries) {
        if (e.state.muted !== want) togglers.get(e.paneId)?.(want);
      }
    },
  };
}

export function windowWebAudio(): {
  items: WindowWebAudioItem[];
  playing: boolean;
  muted: boolean;
  playingCount: number;
  toggleAll: () => void;
} | null {
  const active: WindowWebAudioItem[] = [];
  for (const [paneId, s] of states) {
    if (!s.playing && !s.muted) continue;
    active.push({
      paneId,
      playing: s.playing,
      muted: s.muted,
      title: s.title,
      url: s.url,
      toggle: () => togglers.get(paneId)?.(!s.muted),
    });
  }
  const summary = summarizeTabAudio(active);
  if (!summary) return null;
  const items = orderAudioItems(active);
  const playingCount = items.filter((x) => x.playing && !x.muted).length;
  return {
    items,
    playing: summary.playing,
    muted: summary.muted,
    playingCount,
    toggleAll: () => {
      const want = summary.targetMute;
      for (const item of items) {
        if (item.muted !== want) togglers.get(item.paneId)?.(want);
      }
    },
  };
}
