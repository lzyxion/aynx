<script module lang="ts">
  /** 타일마다 저절로 연 머리 요청 — 칩째 걷혔다 다시 서도 같은 요청으로는 다시 열지 않게 */
  const autoOpened = new Map<string, string>();
</script>

<script lang="ts">
  /**
   * 터미널 타일의 MCP 서버 등록 요청 — 작업안 칩(`PlanTileFab`)과 같은 층 · 같은 규칙(타일 몸을 줄이지 않는다 · 포커스를 뺏지 않는다 · 가림막 아래 없음).
   * 작업안 칩이 함께 서면 그 위에 쌓는다(`stacked`).
   */
  import type { McpRequest } from "$lib/mcp-requests";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import McpRequestCard from "$lib/McpRequestCard.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { paneId, reqs, touch = false, stacked = false }: { paneId: string; reqs: readonly McpRequest[]; touch?: boolean; stacked?: boolean } =
    $props();

  let open = $state(false);
  const veiled = $derived(veilVisible());
  const count = $derived(reqs.length);
  const label = $derived(t("app.mcpRequest.fab", { n: count }));
  const head = $derived(reqs[0]?.requestId ?? null);

  $effect(() => {
    if (veiled) open = false;
  });

  $effect(() => {
    if (veiled || head === null || autoOpened.get(paneId) === head) return;
    autoOpened.set(paneId, head);
    open = true;
  });

  function keepFocus(ev: MouseEvent): void {
    if (ev.button === 0) ev.preventDefault();
  }
</script>

{#if !veiled && count > 0}
  <div class="mcp-layer" class:touch class:stacked data-mcp-request-tile>
    {#if open}
      <div class="mcp-pop">
        <McpRequestCard {reqs} {touch} oncollapse={() => (open = false)} />
      </div>
    {/if}
    <button
      type="button"
      class="fab"
      class:on={open}
      title={label}
      aria-label={label}
      aria-expanded={open}
      data-mcp-request-fab={head}
      onmousedown={keepFocus}
      onclick={() => (open = !open)}
    >
      <UiIcon name="mcp" size={touch ? 24 : 22} />
      <span class="badge" aria-hidden="true">{count}</span>
    </button>
  </div>
{/if}

<style>
  /* `PlanTileFab` 의 `.plan-layer` 와 같은 자리 · 같은 z-index — 누름은 칩 · 카드만 받는다 */
  .mcp-layer {
    --fab: 44px;
    --fab-inset: 16px;
    --fab-bottom: var(--fab-inset);
    position: absolute;
    top: var(--plan-layer-top, 0);
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    pointer-events: none;
  }
  .mcp-layer.touch {
    --fab: 48px;
  }
  /* 작업안 칩 바로 위 */
  .mcp-layer.stacked {
    --fab-bottom: calc(var(--fab-inset) + var(--fab) + 12px);
  }

  .mcp-pop {
    position: absolute;
    top: var(--fab-inset);
    right: var(--fab-inset);
    bottom: calc(var(--fab-bottom) + var(--fab) + 12px);
    width: min(430px, calc(100% - 2 * var(--fab-inset)));
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }
  .mcp-pop > :global(.mcard) {
    flex: 0 1 auto;
    min-height: 0;
    pointer-events: auto;
    box-shadow: var(--shadow-raised);
  }

  .fab {
    position: absolute;
    right: var(--fab-inset);
    bottom: var(--fab-bottom);
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--fab);
    height: var(--fab);
    padding: 0;
    --fab-bg: var(--m3-secondary-container);
    --fab-fg: var(--m3-on-secondary-container);
    color: var(--fab-fg);
    background: var(--fab-bg);
    border: 0;
    border-radius: 50%;
    box-shadow: var(--shadow-raised);
    cursor: pointer;
    pointer-events: auto;
  }
  .fab:hover {
    background: color-mix(in srgb, var(--fab-fg) var(--state-hover), var(--fab-bg));
  }
  .fab.on {
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--accent) 40%, transparent),
      var(--shadow-raised);
  }
  .fab:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 3px;
  }
  .badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    box-sizing: border-box;
    font-size: 11px;
    font-weight: var(--fw-semibold);
    line-height: 18px;
    text-align: center;
    color: var(--on-accent, #fff);
    background: var(--accent);
    border-radius: 9px;
  }
</style>
