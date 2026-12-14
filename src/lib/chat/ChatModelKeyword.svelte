<script lang="ts" module>
  export interface KeywordView {
    cli: string;
    /** 모르면 `null`(로고만) */
    label: string | null;
    efforts: readonly string[];
    effort: string;
    /** 채팅 타일만 — 참이면 이름이 고른 값이 아니라 CLI 가 알린 기본(흐린 글) */
    dim?: boolean;
    /** 채팅 타일만 — 강도를 고르지 않았을 때 흐리게 채울 CLI 기본 강도 */
    ghost?: string | null;
    title: string;
    /** 사이드 채팅만 — 확인하지 않은 CLI 버전이면 경고 표 */
    untested?: string | null;
    open: boolean;
    locked: boolean;
    onopen: (el: HTMLElement) => void;
  }
</script>

<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import { aiIconName } from "$lib/pane-icons";
  import { effortLabel } from "$lib/model-order";

  let { view: k, touch = false }: { view: KeywordView | null; touch?: boolean } = $props();

  const logo = $derived(k ? aiIconName(k.cli) : null);
  const filled = $derived(k ? k.efforts.indexOf(k.effort) + 1 : 0);
  const ghost = $derived(k && filled === 0 && k.ghost ? k.efforts.indexOf(k.ghost) + 1 : 0);
  /** 고른 강도 · 없으면 CLI 기본(더 흐리게) · 둘 다 없으면 빈 글 */
  const effortWord = $derived(k ? effortLabel(filled > 0 ? k.effort : ghost > 0 ? (k.ghost ?? "") : "") : "");
</script>

{#if k}
  <button
    type="button"
    class="kw"
    class:on={k.open}
    class:locked={k.locked}
    class:touch
    data-chat-model-chip
    data-locked={k.locked ? "" : undefined}
    aria-haspopup="dialog"
    aria-expanded={k.open}
    aria-disabled={k.locked ? "true" : undefined}
    tabindex={k.locked ? -1 : undefined}
    aria-label={k.title}
    title={k.title}
    onclick={(ev) => {
      if (!k.locked) k.onopen(ev.currentTarget);
    }}
  >
    <span class="kw-logo" aria-hidden="true">{#if logo}<AiGlyph name={logo} size={14} mono />{:else}<UiIcon name="ai" size={14} />{/if}</span>
    {#if k.label !== null}<span class="kw-name" class:dim={k.dim} data-chat-model-name data-cli-default={k.dim ? "" : undefined}>{k.label}</span>{/if}
    {#if effortWord}
      <span class="kw-effort" class:ghost={filled === 0} aria-hidden="true" data-chat-effort-bars={filled} data-chat-effort-ghost={ghost || undefined}
        ><span class="kw-sep" aria-hidden="true">·</span>{effortWord}</span
      >
    {/if}
    {#if k.untested}<span class="kw-warn" aria-hidden="true"><UiIcon name="warning" size={12} /></span>{/if}
    {#if !k.locked}<span class="kw-chev" aria-hidden="true"><UiIcon name="chevron-down" size={14} /></span>{/if}
  </button>
{/if}

<style>
  .kw {
    position: relative;
    height: 30px;
    min-width: 0;
    max-width: 100%;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 4px 0 8px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-2);
    white-space: nowrap;
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .kw:hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .kw.on {
    color: var(--control-sel-fg);
    background: var(--control-sel-bg);
  }

  /* 잠긴 동안은 Tab 에서도 빠진다 — 메뉴를 닫으며 돌려받은 포커스가 남아 포커스 고리가 테두리처럼 보였다 */
  .kw.locked {
    padding-right: 8px;
    opacity: 0.5;
    cursor: default;
  }

  .kw.locked:hover {
    color: var(--fg-2);
    background: transparent;
  }

  .kw.locked:focus-visible {
    outline: none;
  }

  .kw:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .kw.touch::after {
    content: "";
    position: absolute;
    inset: -7px -2px;
  }

  .kw-logo,
  .kw-chev,
  .kw-warn {
    flex: none;
    display: inline-flex;
  }

  .kw-warn {
    color: var(--warn);
  }

  .kw-name {
    min-width: 0;
    max-width: 9em;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .kw-effort {
    flex: none;
    display: inline-flex;
    gap: 4px;
    color: var(--fg-3);
  }

  .kw-effort.ghost {
    opacity: 0.7;
  }

  .kw-sep {
    color: var(--line-strong);
  }

  .kw-name.dim {
    color: var(--fg-3);
  }

  .kw:hover .kw-name.dim {
    color: var(--fg-2);
  }

</style>
