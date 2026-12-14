<script lang="ts" module>
  import type { ComposerGauge } from "$lib/pane/ChatComposer.svelte";
  import type { ContextView } from "$lib/chat-tile/chat-tile-context";
  import type { SpeedView } from "$lib/chat-tile/chat-tile-speed";

  /** 입력 상자 윗변 게이지 — 새긴 글(이 단추)과 같은 수에서 */
  export function meterGauge(view: ContextView | null, speed: SpeedView | null): ComposerGauge | null {
    if (!view && !speed) return null;
    return { pct: view?.pct ?? null, tone: view?.tone ?? "ok", dim: !!view?.stale };
  }
</script>

<script lang="ts">
  /**
   * 입력 상자 윗변에 새긴 사용량 글(`ChatComposer` 의 `edge`) — `42% · 스파크 · 85 tok/s` 한 덩어리가 곧 단추다. 게이지 선은 상자 윤곽이 그린다(`meterGauge`).
   * 호버 · 키보드 포커스 = 카드(`ChatTileTelemetryCard`) · 누르기 = 팝오버(`ChatTileContextPopover` — 압축은 거기서만). 폰은 누르기만.
   * 압축 직후의 수는 미터와 기준이 달라 보이지 않는다 — 압축 전 값을 흐리게 두고 다음 턴 값을 기다린다(`stale`).
   * 쉬는 중(생성 아님 · 멈춤)에는 지난 속도를 흐리게 남긴다.
   */
  import type { ChatTileCompaction } from "$lib/chat-tile/chat-tile-api";
  import ChatTileSpeedSpark from "$lib/chat-tile/ChatTileSpeedSpark.svelte";
  import ChatTileTelemetryCard from "$lib/chat-tile/ChatTileTelemetryCard.svelte";
  import { createHoverArm } from "$lib/pane/hover-arm.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    view,
    speed = null,
    source = "",
    last = null,
    busy,
    open,
    touch = false,
    ontoggle,
  }: {
    view: ContextView | null;
    speed?: SpeedView | null;
    /** 호버 카드의 덧줄(출처 · 마지막 압축) — 팝오버에 넘기는 값과 같다 */
    source?: string;
    last?: ChatTileCompaction | null;
    /** 압축 · 턴이 도는 중 */
    busy: boolean;
    open: boolean;
    touch?: boolean;
    ontoggle: (el: HTMLElement) => void;
  } = $props();

  const ctxAria = $derived(
    view &&
      `${t("pane.chatTile.ctx.title")} — ${view.label}${view.pct === null ? "" : ` (${view.pct}%)`}` +
        (view.stale ? ` · ${t("pane.chatTile.ctx.src.preCompact")}` : ""),
  );
  const speedAria = $derived(
    speed &&
      [
        t("pane.chatTile.speed.metric", { name: t("pane.chatTile.speed.title"), value: speed.label }),
        speed.paused ? t("pane.chatTile.speed.paused") : speed.live ? t("pane.chatTile.speed.live") : null,
        speed.ttftLabel && t("pane.chatTile.speed.metric", { name: t("pane.chatTile.speed.ttft"), value: speed.ttftLabel }),
        t("pane.chatTile.speed.metric", { name: t("pane.chatTile.speed.output"), value: speed.tokensLabel }),
      ]
        .filter(Boolean)
        .join(" · "),
  );
  const ariaLabel = $derived([ctxAria, speedAria].filter(Boolean).join(" · "));

  let btnEl = $state<HTMLButtonElement | null>(null);
  const hover = createHoverArm({
    target: () => btnEl,
    before: () => !touch && !open && !!(view || speed),
  });

  $effect(() => {
    if (open || touch || (!view && !speed)) hover.hide();
  });

  $effect(() => () => hover.hide());
</script>

{#if view || speed}
  <button
    type="button"
    class="lg"
    class:on={open}
    class:touch
    bind:this={btnEl}
    data-chat-tile-context={view?.tone}
    data-chat-tile-context-stale={view?.stale ? "" : undefined}
    data-chat-tile-telemetry={speed ? "" : undefined}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-busy={busy}
    aria-label={ariaLabel}
    onpointerenter={() => hover.arm()}
    onpointerleave={() => hover.hide()}
    onfocus={(ev) => {
      if (ev.currentTarget.matches(":focus-visible")) hover.arm();
    }}
    onblur={() => hover.hide()}
    onclick={(ev) => {
      hover.hide();
      ontoggle(ev.currentTarget);
    }}
  >
    {#if view}
      <span class="pct" data-tone={view.tone} class:stale={view.stale} data-chat-tile-context-pct>{view.short}</span>
    {/if}
    {#if speed}
      {#if view}<span class="dot" aria-hidden="true">·</span>{/if}
      <span class="spd" class:muted={!speed.live || speed.paused}>
        <span class="spark"><ChatTileSpeedSpark {speed} width={22} height={10} /></span>
        <span data-chat-tile-speed={speed.tone} data-live={speed.live ? "true" : "false"} data-paused={speed.paused ? "true" : "false"}
          >{speed.label}</span
        >
      </span>
    {/if}
  </button>
  {#if hover.anchor && !open && !touch}
    <ChatTileTelemetryCard {view} {speed} {source} {last} anchor={hover.anchor} />
  {/if}
{/if}

<style>
  .lg {
    position: relative;
    height: 18px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 5px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .lg:hover,
  .lg.on {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .lg:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .pct {
    font-weight: 600;
  }

  .pct[data-tone="warn"] {
    color: var(--warn);
  }

  .pct[data-tone="high"] {
    color: var(--err);
  }

  .pct.stale {
    opacity: 0.5;
  }

  .dot {
    color: var(--line-strong);
  }

  .spd {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .spd.muted {
    opacity: 0.6;
  }

  .lg:hover .spd.muted,
  .lg.on .spd.muted {
    opacity: 0.85;
  }

  .spark {
    display: inline-flex;
  }

  /* 폰 — 보이는 크기는 그대로, 누르는 자리만 넓힌다 */
  .lg.touch::after {
    content: "";
    position: absolute;
    inset: -10px -4px;
  }

  /* 좁은 타일(가장 가까운 너비 컨테이너) — 스파크를 접고 수만 */
  @container (max-width: 560px) {
    .spark {
      display: none;
    }
  }
</style>
