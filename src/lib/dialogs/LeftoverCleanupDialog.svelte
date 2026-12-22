<script lang="ts">
  // 명령 팔레트 "남은 앨범 작업 폴더 정리…" 의 창 — 앨범마다 같은 정리 창(`CleanupPanel`)을 차례로 띄운다.
  import { t } from "$lib/i18n/i18n.svelte.js";
  import CleanupPanel from "$lib/orchestration/board/CleanupPanel.svelte";
  import { leftoverCleanup as lc } from "$lib/app/leftover-cleanup.svelte.js";

  const current = $derived(lc.current);
</script>

{#if current}
  {#key current.runId}
    {@const album = current}
    <CleanupPanel repo={current.repo} clean={current.preview}
      album={lc.queue.length > 1 ? t("orch.leftover.album", { name: current.name, at: lc.at + 1, of: lc.queue.length }) : current.name}
      bind:cleanWt={lc.wt} bind:cleanRefs={lc.refs} bind:cleanBranches={lc.branches} busy={lc.confirmLocked}
      doCleanup={(ev) => void lc.confirm(album, ev.detail)} oncancel={() => lc.cancel()} />
  {/key}
{/if}
