<script lang="ts">
  /**
   * 맥락 사용량 칩 — 출력 속도가 오면 같은 칩에 스파크라인과 수를 더한다. 속도가 있어도 테두리 · 바탕을 두지 않는다(호버 · 열림만 옅은 바탕).
   * 채운 알약은 옆의 백그라운드 · 권한 칩 몫이다. 압축은 눌러서 여는 팝오버(`ChatTileContextPopover`)에서만 실행한다.
   * 데스크톱도 `%` 로 짧게 보이고(최대치를 모르면 토큰 수), 호버 · 키보드 포커스에서는 카드(`ChatTileTelemetryCard`)로 상세를 띄운다.
   * 압축 직후의 수는 미터와 기준이 달라 보이지 않는다 — 압축 전 값을 흐리게 두고 다음 턴 값을 기다린다(`stale`).
   */
  import type { ChatTileCompaction } from "$lib/chat-tile/chat-tile-api";
  import type { ContextView } from "$lib/chat-tile/chat-tile-context";
  import type { SpeedView } from "$lib/chat-tile/chat-tile-speed";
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

  const R = 5.5;
  const C = 2 * Math.PI * R;
  const dash = $derived((C * (view?.pct ?? 0)) / 100);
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
    class="ctm"
    class:has-speed={!!speed}
    class:on={open}
    class:touch
    class:stale={view?.stale}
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
      <svg class="ring" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
        <circle class="track" cx="7" cy="7" r={R} />
        {#if view.pct !== null}
          <circle class="fill" cx="7" cy="7" r={R} stroke-dasharray="{dash} {C}" transform="rotate(-90 7 7)" />
        {/if}
      </svg>
      <span class="ctm-word">{view.short}</span>
    {/if}
    {#if speed}
      {#if view}<span class="ctm-sep" aria-hidden="true"></span>{/if}
      <span class="ctm-speed" data-tone={speed.tone} class:muted={!speed.live || speed.paused}>
        <span class="ctm-spark"><ChatTileSpeedSpark {speed} /></span>
        <span data-chat-tile-speed={speed.tone} data-live={speed.live ? "true" : "false"} data-paused={speed.paused ? "true" : "false"}>
          {#if touch}
            {speed.short}
          {:else}
            <span class="ctm-speed-full">{speed.label}</span><span class="ctm-speed-short">{speed.short}</span>
          {/if}
        </span>
      </span>
    {/if}
  </button>
  {#if hover.anchor && !open && !touch}
    <ChatTileTelemetryCard {view} {speed} {source} {last} anchor={hover.anchor} />
  {/if}
{/if}

<style>
  .ctm {
    position: relative;
    flex: none;
    height: 24px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 9px 0 7px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
    --ring: var(--fg-2);
  }

  .ctm:hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .ctm.on {
    background: var(--control-ghost-hover);
    box-shadow: 0 0 0 1px var(--line-strong);
  }

  .ctm-sep {
    width: 1px;
    height: 11px;
    background: var(--line-strong);
  }

  .ctm-speed {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--accent);
  }

  .ctm-speed[data-tone="slow"] {
    color: var(--warn);
  }

  .ctm-speed[data-tone="fast"] {
    color: var(--ok);
  }

  .ctm-speed.muted {
    color: var(--fg-2);
    opacity: 0.82;
  }

  .ctm.touch .ctm-spark,
  .ctm-speed-short {
    display: none;
  }

  .ctm:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .ctm[data-chat-tile-context="warn"] {
    --ring: var(--warn);
    color: var(--fg-1);
  }

  .ctm[data-chat-tile-context="high"] {
    --ring: var(--err);
    color: var(--err);
  }

  .ring {
    flex: none;
    display: block;
  }

  .ctm.stale .ring,
  .ctm.stale .ctm-word {
    opacity: 0.5;
  }

  .track {
    fill: none;
    stroke: var(--line-strong);
    stroke-width: 2;
  }

  .fill {
    fill: none;
    stroke: var(--ring);
    stroke-width: 2;
    stroke-linecap: round;
  }

  .ctm-word {
    min-width: 0;
  }

  .ctm.touch::after {
    content: "";
    position: absolute;
    inset: -10px -3px;
  }

  /*
   * 좁은 타일(가장 가까운 너비 컨테이너 = 타일 잎) — 보여 주는 것부터 접는다(숫자 → 고리만 · 속도가 있으면 % 는 두고 스파크라인 숨기고 축약 속도).
   * 오른쪽의 고르는 칩(권한 · 모델)은 남긴다. 폰은 이미 짧은 % 와 축약 속도다.
   */
  @container (max-width: 400px) {
    .ctm:not(.touch, .has-speed) .ctm-word {
      display: none;
    }
  }

  @container (max-width: 380px) {
    .ctm.has-speed:not(.touch) .ctm-speed-full,
    .ctm.has-speed:not(.touch) .ctm-spark {
      display: none;
    }

    .ctm.has-speed:not(.touch) .ctm-speed-short {
      display: inline;
    }
  }
</style>
