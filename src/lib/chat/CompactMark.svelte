<!-- 컨텍스트 압축 표지 — 앞 대화가 요약으로 바뀐 경계를 가운데 구분선으로 긋는다. 채팅 타일 · 사이드 채팅이 함께 쓴다. -->
<script lang="ts">
  import type { HTMLAttributes } from "svelte/elements";
  import BusyRing from "$lib/BusyRing.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { compactAmountText } from "$lib/chat-tile/chat-tile-text";

  let {
    busy = false,
    detail = null,
    after = null,
    ...rest
  }: {
    /** 압축하는 중 */
    busy?: boolean;
    /** `compactNoticeDetail` 의 글 */
    detail?: string | null;
    /** 압축 뒤 처음 잰 컨텍스트 크기 */
    after?: number | null;
  } & HTMLAttributes<HTMLDivElement> = $props();

  const amount = $derived(busy ? null : compactAmountText(detail, after));
</script>

<div class="compact-mark" {...rest}>
  <span class="pill">
    {#if busy}<BusyRing size={13} />{:else}<UiIcon name="compress" size={13} />{/if}
    <span>{t(busy ? "pane.chatTile.compact.running" : "pane.chatTile.compact.done")}{#if amount}{" · "}<span class="amount">{amount}</span>{/if}</span>
  </span>
</div>

<style>
  .compact-mark {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .compact-mark::before,
  .compact-mark::after {
    content: "";
    flex: 1 1 0;
    min-width: 12px;
    height: 1px;
    background: var(--line);
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 3px 11px;
    border-radius: 999px;
    background: var(--control-tile-bg);
  }

  .pill :global(svg) {
    flex: none;
  }

  .amount {
    color: var(--fg-1);
    font-variant-numeric: tabular-nums;
  }
</style>
