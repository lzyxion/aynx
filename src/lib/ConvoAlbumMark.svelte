<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { AlbumMark } from "$lib/orchestration/convo-albums";

  /** 지난 대화 줄의 앨범 표식 — 지난 대화 찾기 · 프로젝트 시작 화면 · 폰이 같이 쓴다 */
  let { mark }: { mark: AlbumMark } = $props();

  const ICON = { live: "play", approval: "hourglass", paused: "pause", merge: "merge" } as const;
  const KEY = {
    live: "app.folderConvos.album.live",
    approval: "app.folderConvos.album.approval",
    paused: "app.folderConvos.album.paused",
    merge: "app.folderConvos.album.merge",
  } as const;
</script>

<span class="album-mark {mark.kind}" data-convo-album={mark.kind} data-convo-album-n={mark.kind === "approval" ? mark.n : undefined}
  ><UiIcon name={ICON[mark.kind]} size={13} />{t(KEY[mark.kind], { n: mark.n })}</span
>

<style>
  .album-mark {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px var(--space-2) 1px 6px;
    font-size: var(--t-xs);
    line-height: 16px;
    border-radius: 999px;
    white-space: nowrap;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  .album-mark.approval {
    color: var(--warn);
    background: color-mix(in srgb, var(--warn) 16%, transparent);
  }

  .album-mark.paused {
    color: var(--fg-2);
    background: var(--surface-hover);
  }

  .album-mark.merge {
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 16%, transparent);
  }
</style>
