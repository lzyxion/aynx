<script lang="ts">
  /** 채팅 타일이 낸 MCP 서버 등록 요청 — 대화 끝 꼬리 카드. 작업안 꼬리 카드(`ChatTilePlanReview`)와 같은 자리 규칙(단추 줄이 늘 보인다) */
  import type { McpRequest } from "$lib/mcp-requests";
  import { holdCardInView } from "$lib/chat-tile/ChatTilePermCard.svelte";
  import McpRequestCard from "$lib/McpRequestCard.svelte";

  let { reqs, touch = false }: { reqs: readonly McpRequest[]; touch?: boolean } = $props();

  let cardEl = $state<HTMLElement | null>(null);
  let footEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const el = cardEl;
    if (!el) return;
    return holdCardInView(el, () => footEl, 120);
  });
</script>

<div class="slot" data-chat-tile-mcp-request>
  <McpRequestCard {reqs} {touch} bind:root={cardEl} bind:foot={footEl} />
</div>

<style>
  .slot {
    width: 100%;
    min-width: 0;
  }
</style>
