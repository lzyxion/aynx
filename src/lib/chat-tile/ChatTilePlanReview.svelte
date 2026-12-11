<script lang="ts">
  /**
   * 채팅 타일이 낸 작업안의 승인 카드 — 대화 끝(입력 칸 바로 위) 꼬리 카드. 권한 카드와 같은 자리 규칙(`holdCardInView` — 단추 줄이 늘 보인다).
   * ⌄ 로 한 줄 띠(`PlanStrip`)로 접히고, 머리 작업안이 바뀌면 다시 펴진다(새 요청은 한 번은 보여야 한다).
   * 몸 · 보안 규칙은 `PlanReviewCard` 그대로 — 포커스를 가져오지 않는다. 카드 키(`Ctrl+1` 승인 · `Ctrl+2` 거절)는 펼친 카드만,
   * 그리고 권한 · 질문 · 계획 카드가 기다리지 않을 때만 받는다(그쪽이 먼저 — `keys` 는 `ChatTileFace` 가 가른다).
   */
  import type { Operation } from "$lib/operations";
  import { holdCardInView, listenCardKeys } from "$lib/chat-tile/ChatTilePermCard.svelte";
  import PlanReviewCard from "$lib/PlanReviewCard.svelte";
  import PlanStrip from "$lib/PlanStrip.svelte";

  let {
    ops,
    touch = false,
    keys = false,
    keyBlocked = () => false,
    collapsed = $bindable(false),
  }: {
    ops: readonly Operation[];
    touch?: boolean;
    /** 펼쳐 있으면 카드 키를 받는다 */
    keys?: boolean;
    keyBlocked?: (ev: KeyboardEvent) => boolean;
    /** 면이 번호 표시(`cardHint`)의 차례를 가르려 본다 */
    collapsed?: boolean;
  } = $props();

  let lastHead: string | null = null;
  const head = $derived(ops[0]?.operationId ?? null);
  $effect(() => {
    if (head === lastHead) return;
    lastHead = head;
    collapsed = false;
  });

  let cardEl = $state<HTMLElement | null>(null);
  let footEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const el = cardEl;
    if (!el || collapsed) return;
    return holdCardInView(el, () => footEl, 120);
  });
</script>

<div class="slot" class:collapsed data-chat-tile-plan>
  {#if collapsed}
    <PlanStrip {ops} {touch} ontoggle={() => (collapsed = false)} />
  {:else}
    <PlanReviewCard
      {ops}
      {touch}
      {keys}
      {keyBlocked}
      listenKeys={listenCardKeys}
      oncollapse={() => (collapsed = true)}
      bind:root={cardEl}
      bind:foot={footEl}
    />
  {/if}
</div>

<style>
  .slot {
    width: 100%;
    min-width: 0;
  }
  /* 대화 칸 안의 띠 — 테두리 · 둥근 모서리를 두른다 */
  .slot.collapsed > :global(.strip) {
    height: 32px;
    border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--line-strong));
    border-radius: var(--radius-md);
  }
</style>
