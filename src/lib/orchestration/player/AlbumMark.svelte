<script lang="ts">
  /** 대화 안 "앨범 시작" · 끝 표지 — 프로듀서 채팅과 앨범 뒤 채팅 타일의 프로듀서 구간이 같이 쓴다(기록에는 없는 줄) */
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { runSummaryOf } from "$lib/app/orch-pulse.svelte.js";
  import { albumEndKind, type RunDetail } from "../model";
  import { albumModeOf, modeWord } from "../in-tile";

  let { end, detail, cli }: { end: boolean; detail: RunDetail; cli: string } = $props();

  // 버림은 요약(진행 칸 메뉴 · 지난 대화 줄과 같은 칸)에만 있다
  const kind = $derived(end ? albumEndKind(detail.state, detail.previousState, runSummaryOf(detail.runId)?.discarded) : null);
</script>

<div class="album-mark" class:done={kind === "done"} class:off={kind !== null && kind !== "done"} data-album-mark={end ? "album-end" : "album-start"}
  data-album-end={kind ?? undefined} data-album-mark-run={detail.runId}>
  <span class="rule"></span>
  <span class="mark-body">
    {#if kind === "done"}
      <UiIcon name="check" size={14} /><b>{t("orch.inTile.mark.end")}</b>
      <span>{t("orch.inTile.mark.accepted", { n: detail.tasks.filter((x) => x.state === "accepted").length })}</span>
    {:else if kind === "discarded"}
      <UiIcon name="trash" size={14} /><b>{t("orch.inTile.mark.discarded")}</b>
    {:else if kind === "stopped"}
      <UiIcon name="stop" size={14} /><b>{t("orch.inTile.mark.stopped")}</b>
    {:else}
      <UiIcon name="orchestra" size={14} /><b>{t("orch.inTile.mark.start")}</b><span>{detail.name}</span>
      <span class="dot">·</span><UiIcon name="folder" size={12} />{detail.repo.split(/[\\/]/).filter(Boolean).pop() ?? detail.repo}
      <span class="dot">·</span>{modeWord(cli, albumModeOf(detail))}
    {/if}
  </span>
  <span class="rule"></span>
</div>

<style>
  .album-mark { display: flex; align-items: center; gap: 10px; color: var(--fg-2); font-size: var(--t-xs); }
  .album-mark .rule { flex: 1; height: 1px; background: var(--line); }
  .album-mark .mark-body {
    display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: center;
    padding: 4px 12px; border-radius: 999px; background: var(--m3-primary-container, var(--accent-soft)); color: var(--m3-on-primary-container, var(--fg-1));
  }
  .album-mark.done .mark-body { background: var(--ok-soft, var(--surface-hover)); }
  /* 중단 · 버림은 중립 회색 */
  .album-mark.off .mark-body { background: var(--surface-hover); color: var(--fg-2); }
  .album-mark .dot { opacity: 0.6; }
</style>
