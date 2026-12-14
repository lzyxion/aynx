<script lang="ts">
  /** 모델별 카드의 속 — 나눔 막대 + 모델 칸. 여섯 이상이면 위 넷 + "그 밖 N개" 단추(누르면 접힌 모델만 표로) */
  import { formatTokens } from "$lib/agent-usage";
  import { foldModels, modelColor, pctText, type ModelRow } from "$lib/usage-board";
  import UsageSplit from "$lib/console/UsageSplit.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  interface Props {
    rows: ModelRow[];
  }
  let { rows }: Props = $props();

  const fold = $derived(foldModels(rows));
  const OTHER = modelColor(null, 0);
  const segs = $derived([
    ...fold.shown.map((r) => ({ key: r.key, total: r.total, color: r.color })),
    ...(fold.rest.length > 0 ? [{ key: "__other", total: fold.restTotal, color: OTHER }] : []),
  ]);
  const label = (r: ModelRow) => (r.label === "" ? t("board.usage.model.unknown") : r.label);

  let open = $state(false);
</script>

<UsageSplit {segs} label={t("board.usage.day.mix.aria")} data-models-mix />
<div class="cells">
  {#each fold.shown as r (r.key)}
    <div
      class="cell"
      data-model-cell={r.model}
      data-agent={r.agent}
      title={t("board.usage.models.cell.title", { model: r.model || label(r), n: formatTokens(r.inputWrite) })}
    >
      <div class="top">
        <span class="name"><span class="sw" style:background={r.color}></span><span class="nm">{label(r)}</span></span>
        <span class="fig"><span class="num v">{formatTokens(r.total)}</span><span class="num dim">{pctText(r.share)}</span></span>
      </div>
      <div class="sub num">{t("board.usage.models.sub", { out: formatTokens(r.output), n: r.conversations })}</div>
    </div>
  {/each}
  {#if fold.rest.length > 0}
    <button
      type="button"
      class="cell more"
      aria-expanded={open}
      aria-controls="usage-models-tail"
      data-model-more
      onclick={() => (open = !open)}
    >
      <span class="top">
        <span class="name"
          ><span class="sw" style:background={OTHER}></span><span class="nm">{t("board.usage.fold.other", { n: fold.rest.length })}</span
          ><span class="chev" class:open><UiIcon name="chevron-down" size={14} /></span></span
        >
        <span class="fig"><span class="num v">{formatTokens(fold.restTotal)}</span><span class="num dim">{pctText(fold.restShare)}</span></span>
      </span>
      <span class="sub">{open ? t("board.usage.models.more.close") : t("board.usage.models.more.open")}</span>
    </button>
  {/if}
</div>
{#if open && fold.rest.length > 0}
  <table class="tail" id="usage-models-tail" data-usage-models-tail>
    <thead>
      <tr>
        <th>{t("board.usage.table.model")}</th>
        <th class="r">{t("board.usage.table.tokens")}</th>
        <th class="r">{t("board.usage.table.share")}</th>
        <th class="r">{t("board.usage.table.output")}</th>
        <th class="r">{t("board.usage.table.convos")}</th>
        <th class="r">{t("board.usage.table.inputWrite")}</th>
      </tr>
    </thead>
    <tbody>
      {#each fold.rest as r (r.key)}
        <tr data-model-row={r.model} data-agent={r.agent}>
          <td><span class="m"><span class="sw" style:background={r.color}></span><span title={r.model}>{label(r)}</span></span></td>
          <td class="r num">{formatTokens(r.total)}</td>
          <td class="r num dim">{pctText(r.share)}</td>
          <td class="r num">{formatTokens(r.output)}</td>
          <td class="r num">{r.conversations}</td>
          <td class="r num">{formatTokens(r.inputWrite)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}

<style>
  .num {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .dim {
    color: var(--fg-3);
  }

  .sw {
    display: inline-block;
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }

  .cells {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
    gap: 0 var(--space-5);
  }

  .cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: var(--space-2) 0 0;
    border-top: 1px solid var(--line);
  }

  button.cell {
    margin: 0;
    font: inherit;
    text-align: left;
    color: inherit;
    background: none;
    border-right: none;
    border-bottom: none;
    border-left: none;
    border-radius: 0;
    cursor: pointer;
  }

  button.cell:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
    border-radius: var(--radius-sm);
  }

  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .name {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--t-sm);
  }

  .nm {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .fig {
    display: inline-flex;
    align-items: baseline;
    gap: var(--space-1);
    flex: none;
  }

  .v {
    font-size: var(--t-md);
    font-weight: var(--fw-semibold);
  }

  .sub {
    font-size: var(--t-xs);
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .more .nm,
  .more .v {
    color: var(--fg-2);
  }

  .more:hover .nm,
  .more:hover .v {
    color: var(--fg-1);
  }

  .chev {
    display: inline-flex;
    flex: none;
    color: var(--fg-3);
    transition: transform 120ms ease;
  }

  .chev.open {
    transform: rotate(180deg);
  }

  /* ── 접힌 모델 표 ── */
  .tail {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--t-xs);
  }

  .tail th {
    padding: var(--space-1) var(--space-2);
    font-weight: var(--fw-regular);
    text-align: left;
    color: var(--fg-3);
    border-bottom: 1px solid var(--line);
  }

  .tail td {
    padding: var(--space-1) var(--space-2);
    border-bottom: 1px solid var(--line-faint);
  }

  .tail th:first-child,
  .tail td:first-child {
    padding-left: 0;
  }

  .tail th:last-child,
  .tail td:last-child {
    padding-right: 0;
  }

  .tail tr:last-child td {
    border-bottom: none;
  }

  .tail .r {
    text-align: right;
  }

  /* 칸 안의 묶음 — td 자체를 flex 로 만들면 표 줄의 테두리가 끊긴다 */
  .tail .m {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    white-space: nowrap;
  }
</style>
