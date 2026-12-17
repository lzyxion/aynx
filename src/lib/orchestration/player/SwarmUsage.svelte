<script lang="ts">
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { isReviewer, trackNoOf, usageBreakdown, type RunDetail } from "../model";

  let { detail }: { detail: RunDetail } = $props();
  const rows = $derived(usageBreakdown(detail));
</script>

{#snippet counts({ usage, newInput, total }: NonNullable<typeof rows.summary>)}
  <td>{usage.measured} / {usage.turns}</td>
  <td><strong>{total?.toLocaleString() ?? "—"}</strong></td>
  <td>
    {newInput?.toLocaleString() ?? "—"}
    {#if newInput != null && usage.counts.cacheWrite > 0}
      <small>{t("orch.usage.split", {
        input: usage.counts.input.toLocaleString(), cacheWrite: usage.counts.cacheWrite.toLocaleString(),
      })}</small>
    {/if}
  </td>
  <td>{usage.measured ? usage.counts.cacheRead.toLocaleString() : "—"}</td>
  <td>{usage.measured ? usage.counts.output.toLocaleString() : "—"}</td>
{/snippet}

<div class="usage" data-swarm-usage-detail>
  {#if rows.summary || rows.models.length}
    <table>
      <caption>{t("orch.usage.caption")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("orch.usage.source")}</th>
          <th scope="col">{t("orch.usage.turns")}</th>
          <th scope="col">{t("orch.usage.sum")}</th>
          <th scope="col">{t("orch.usage.input")}</th>
          <th scope="col">{t("orch.usage.read")}</th>
          <th scope="col">{t("orch.usage.output")}</th>
        </tr>
      </thead>
      <tbody>
        {#each rows.models as row (row.attempt?.id ?? "coordinator")}
          {@const attempt = row.attempt}
          <tr>
            <th scope="row" title={attempt?.id}>
              {#if attempt}
                #{trackNoOf(detail, attempt)} {attempt.roleName || t(isReviewer(attempt) ? "orch.actor.reviewer" : "orch.actor.worker")}
                <small>{attempt.roleName && isReviewer(attempt) ? t("orch.actor.reviewer") : ""} {attempt.cli} · {attempt.id.slice(-6)}</small>
              {:else}
                {t("orch.actor.coordinator")}
              {/if}
            </th>
            {@render counts(row)}
          </tr>
        {/each}
      </tbody>
      {#if rows.summary}
        <tfoot>
          <tr><th scope="row">{t("orch.usage.all")}</th>{@render counts(rows.summary)}</tr>
        </tfoot>
      {/if}
    </table>
  {/if}
  {#if rows.tools.length}
    <table>
      <caption>{t("orch.usage.toolCaption")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("orch.usage.tool")}</th>
          <th scope="col">{t("orch.usage.calls")}</th>
          <th scope="col">{t("orch.usage.errors")}</th>
          <th scope="col">{t("orch.usage.bytes")}</th>
          <th scope="col">{t("orch.usage.average")}</th>
        </tr>
      </thead>
      <tbody>
        {#each rows.tools as [name, tool] (name)}
          <tr>
            <th scope="row">{name}</th>
            <td>{tool.calls.toLocaleString()}</td>
            <td>{tool.errors.toLocaleString()}</td>
            <td><strong>{tool.bytes.toLocaleString()}</strong></td>
            <td>{tool.calls ? Math.round(tool.bytes / tool.calls).toLocaleString() : "—"}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</div>

<style>
  .usage { margin: 0 12px 8px; max-height: 240px; overflow: auto; scrollbar-width: thin; user-select: text; }
  table { width: 100%; border-spacing: 0; text-align: right; white-space: nowrap; font-size: 12px; font-variant-numeric: tabular-nums; }
  table + table { margin-top: 8px; }
  caption, th, td { padding: 4px 7px; }
  caption, th:first-child { text-align: left; }
  caption { color: var(--fg-2); font-weight: 600; white-space: normal; }
  th { font-weight: 500; }
  thead { color: var(--fg-2); background: var(--control-bg, var(--surface-hover)); }
  tfoot { background: var(--control-bg, var(--surface-hover)); font-weight: 600; }
  tfoot small { font-weight: 400; }
  tbody tr:hover { background: var(--surface-hover); }
  small { display: block; color: var(--fg-3); font-size: 11px; }
</style>
