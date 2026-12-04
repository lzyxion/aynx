<script lang="ts">
  /** 결과 칸 상태 줄 오른쪽 끝의 `● 트랜잭션 01:12` — 열린 작업의 경과(`tx-work` 의 `txChip`). 경고면 색만 바뀐다 */
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { elapsed, warn }: { elapsed: string; warn: boolean } = $props();
</script>

<span class="tx-clock" class:warn data-query-tx-elapsed={elapsed}
  ><span class="dot" aria-hidden="true"></span>{t("pane.query.tx.clock", { elapsed })}</span
>

<style>
  .tx-clock {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--fg-1);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }

  .tx-clock.warn {
    color: var(--warn);
  }

  .tx-clock.warn .dot {
    background: var(--warn);
  }
</style>
