<script lang="ts">
  // 패널은 부르는 쪽이 `id = {idBase}-{탭 id}` · `role="tabpanel"` · `aria-labelledby = {idBase}-{탭 id}-tab` 으로 단다.
  // `name` 은 `data-{name}-tab="{id}"` 이름표의 머리다(하네스가 누른다).
  let {
    tabs,
    value = $bindable(),
    label,
    idBase,
    name,
    wide = false,
    onpick,
  }: {
    tabs: readonly { id: string; label: string; title?: string; count?: number }[];
    value: string;
    label: string;
    idBase: string;
    name: string;
    wide?: boolean;
    onpick?: (id: string) => void;
  } = $props();

  let el = $state<HTMLDivElement | null>(null);

  function pick(id: string): void {
    value = id;
    onpick?.(id);
  }

  function onkey(e: KeyboardEvent): void {
    // 수식이 붙은 화살표는 앱 단축키(Alt+화살표 = 타일 포커스 · Ctrl+Alt+화살표 = 확장)의 것이다
    if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
    const i = tabs.findIndex((x) => x.id === value);
    const n = tabs.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0 || n === 0) return;
    e.preventDefault();
    pick(tabs[to].id);
    el?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to]?.focus();
  }
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="seg" class:wide role="tablist" aria-label={label} tabindex={-1} bind:this={el} onkeydown={onkey}>
  {#each tabs as tab (tab.id)}
    <button type="button" role="tab" id="{idBase}-{tab.id}-tab" aria-selected={value === tab.id} aria-controls="{idBase}-{tab.id}" tabindex={value === tab.id ? 0 : -1} title={tab.title}
      {...{ [`data-${name}-tab`]: tab.id }} onclick={() => pick(tab.id)}>
      {tab.label}{#if tab.count != null}<span class="count">{tab.count}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .seg { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border-radius: 999px; background: var(--surface-field); max-width: 100%; box-sizing: border-box; overflow-x: auto; scrollbar-width: none; }
  .seg.wide { display: flex; }
  .seg:focus { outline: none; }
  button { flex: 0 0 auto; padding: 5px 14px; border: 0; border-radius: 999px; background: transparent; color: var(--fg-2); font: inherit; font-size: var(--t-xs); white-space: nowrap; cursor: pointer; }
  button:hover { background: var(--control-ghost-hover); color: var(--fg-1); }
  button[aria-selected="true"] { background: var(--control-sel-bg); color: var(--control-sel-fg); font-weight: 700; }
  .count { display: inline-block; margin-left: 6px; min-width: 1.5em; padding: 0 4px; box-sizing: border-box; line-height: 1.5; border-radius: 999px;
    background: color-mix(in srgb, currentColor 12%, transparent); font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; }
  button:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 1px; }
</style>
