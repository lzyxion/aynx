<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { workerMcpChoices } from "../api";
  import { WORKER_MCP_MAX, workerMcpEdit } from "../album-permissions";

  let { runId, original, edit = $bindable(), onchange }: {
    runId: string;
    original: string[];
    edit?: string[];
    onchange: () => void;
  } = $props();

  let available = $state<string[]>([]);
  let status = $state<"loading" | "ready" | "failed">("loading");
  const selected = $derived(edit ?? original);
  const names = $derived([...new Set([...original, ...available])].sort());

  // 권한 칸은 Run · rev별로 새로 열린다. 목록 응답으로 편집 중인 선택을 덮지 않는다.
  async function load() {
    status = "loading";
    try {
      available = await workerMcpChoices(runId);
      status = "ready";
    } catch {
      status = "failed";
    }
  }
  onMount(() => { void load(); });

  function select(next: string[]) {
    edit = workerMcpEdit(original, next);
    onchange();
  }
</script>

<section data-perm-mcp aria-label={t("orch.perm.mcp.title")}>
  <div class="heading">
    <strong>{t("orch.perm.mcp.title")}</strong>
    <span class="count">{t("orch.perm.mcp.count", { n: selected.length, max: WORKER_MCP_MAX })}</span>
    {#if edit !== undefined}
      <button type="button" onclick={() => select(original)}>{t("orch.perm.mcp.reset")}</button>
    {/if}
    {#if selected.length > 0}
      <button type="button" onclick={() => select([])}>{t("orch.perm.mcp.clear")}</button>
    {/if}
  </div>
  {#if status === "loading"}
    <p role="status">{t("orch.perm.mcp.loading")}</p>
  {:else if status === "failed"}
    <p role="status">{t("orch.perm.mcp.failed")} <button type="button" onclick={() => void load()}>{t("orch.perm.mcp.retry")}</button></p>
  {:else if names.length === 0}
    <p>{t("orch.perm.mcp.empty")}</p>
  {/if}
  {#if names.length > 0}
    <p>{t("orch.perm.mcp.hint")}</p>
    <div class="choices">
      {#each names as name (name)}
        {@const picked = selected.includes(name)}
        <label class:changed={picked !== original.includes(name)}>
          <input type="checkbox" data-perm-mcp-name={name} checked={picked} disabled={!picked && selected.length >= WORKER_MCP_MAX}
            onchange={(event) => select(event.currentTarget.checked ? [...selected, name] : selected.filter((s) => s !== name))} />
          <span>{name}</span>
          {#if status === "ready" && !available.includes(name)}
            <small>{t("orch.perm.mcp.missing")}</small>
          {/if}
        </label>
      {/each}
    </div>
  {/if}
</section>

<style>
  section { display: grid; gap: 6px; min-width: 0; color: var(--fg-2); font-size: var(--t-xs); }
  .heading, label { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .count, p { color: var(--fg-3); }
  .count { margin-right: auto; font-variant-numeric: tabular-nums; }
  p { margin: 0; line-height: 1.55; }
  button { padding: 4px 9px; border: 0; border-radius: 999px; color: var(--fg-1); font: inherit; background: var(--control-bg, var(--surface-hover)); cursor: pointer; }
  button:hover:enabled, label:hover { background: var(--control-bg-hover); }
  button:focus-visible { outline: 2px solid var(--focus-ring); }
  button:disabled { opacity: 0.5; cursor: default; }
  .choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(164px, 100%), 1fr)); gap: 4px; }
  label { cursor: pointer; padding: 6px; border-radius: var(--radius-md); overflow-wrap: anywhere; }
  label.changed { background: var(--warn-soft); box-shadow: inset 0 0 0 1px var(--warn); }
  input { flex: none; margin: 0; }
  label span { min-width: 0; flex: 1; }
  small { color: var(--warn); font: inherit; }
</style>
