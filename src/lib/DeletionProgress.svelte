<script lang="ts">
  import UiIcon from "./UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { stopping = false }: { stopping?: boolean } = $props();
</script>

<span class="progress" role="status" data-deletion-progress>
  <UiIcon name="refresh" size={13} />
  {t(stopping ? "orch.state.stopping" : "app.deleting")}
</span>

<style>
  .progress {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    white-space: nowrap;
    font-size: var(--t-xs);
  }
  @media (prefers-reduced-motion: no-preference) {
    .progress :global(svg) { animation: spin 0.9s linear infinite; }
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
