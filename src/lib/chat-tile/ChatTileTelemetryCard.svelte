<script lang="ts">
  /**
   * 텔레메트리 호버 카드 — 안은 클릭 팝오버의 읽는 칸과 같은 부품(`ChatTileTelemetryReadout`)이다.
   * 시각 층(`HoverCard` = `aria-hidden`, 커서를 먹지 않음)이며, 접근성 이름은 계기 단추의 `aria-label` 이 쥔다.
   */
  import HoverCard from "$lib/HoverCard.svelte";
  import type { ChatTileCompaction } from "$lib/chat-tile/chat-tile-api";
  import type { ContextView } from "$lib/chat-tile/chat-tile-context";
  import type { SpeedView } from "$lib/chat-tile/chat-tile-speed";
  import ChatTileTelemetryReadout from "$lib/chat-tile/ChatTileTelemetryReadout.svelte";
  import type { TooltipRect } from "$lib/tooltip";

  let {
    view,
    speed,
    source = "",
    last = null,
    anchor,
  }: {
    view: ContextView | null;
    speed: SpeedView | null;
    source?: string;
    last?: ChatTileCompaction | null;
    anchor: TooltipRect;
  } = $props();
</script>

<HoverCard {anchor} prefer="above" watch={[view, speed, source, last]} minWidth={240} maxWidth={300} data-chat-tile-telemetry-tip="">
  <ChatTileTelemetryReadout {view} {speed} {source} {last} />
</HoverCard>

<style>
  /* 입력 상자 계기의 카드는 테두리 없이(사람 결정) — 유리 재질 규칙(body 특이도)까지 덮는다 */
  :global(.hcard[data-chat-tile-telemetry-tip]),
  :global(:root[data-material="glass"] body .hcard[data-chat-tile-telemetry-tip]) {
    border-color: transparent;
  }
</style>
