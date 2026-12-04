<script lang="ts">
  /**
   * 텔레메트리 호버 카드 — 맥락 사용량과 출력 속도를 표 줄로 정리해 보여 준다.
   * 시각 층(`HoverCard` = `aria-hidden`, 커서를 먹지 않음)이며, 접근성 이름은 계기 단추의 `aria-label` 이 쥔다.
   */
  import HoverCard from "$lib/HoverCard.svelte";
  import type { ContextView } from "$lib/chat-tile/chat-tile-context";
  import type { SpeedView } from "$lib/chat-tile/chat-tile-speed";
  import type { TooltipRect } from "$lib/tooltip";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    view,
    speed,
    anchor,
  }: {
    view: ContextView | null;
    speed: SpeedView | null;
    anchor: TooltipRect;
  } = $props();

  const speedStateKey = $derived(
    speed === null
      ? null
      : speed.paused
        ? "pane.chatTile.speed.paused"
        : speed.live
          ? "pane.chatTile.speed.live"
          : speed.exact
            ? "pane.chatTile.speed.exact"
            : "pane.chatTile.speed.estimated",
  );
  const speedLive = $derived(!!speed && speed.live && !speed.paused);
</script>

<HoverCard
  {anchor}
  prefer="above"
  watch={[view, speed]}
  minWidth={228}
  maxWidth={300}
  gap="var(--space-2)"
  data-chat-tile-telemetry-tip=""
>
  {#if view}
    <div class="tc-sec" data-telemetry-section="context">
      <div class="tc-head">
        <span class="tc-title">{t("pane.chatTile.ctx.title")}</span>
        <span class="tc-hero" data-tone={view.tone} class:stale={view.stale}>{view.short}</span>
      </div>
      {#if view.window !== null}
        <dl class="tc-rows">
          <dt>{t("pane.chatTile.ctx.used")}</dt>
          <dd class:stale={view.stale}>{view.label}</dd>
        </dl>
      {/if}
      {#if view.stale}
        <div class="tc-note">{t("pane.chatTile.ctx.src.preCompact")}</div>
      {/if}
    </div>
  {/if}
  {#if speed}
    <div class="tc-sec" class:separated={!!view} data-telemetry-section="speed">
      <div class="tc-head">
        <span class="tc-title">{t("pane.chatTile.speed.title")}</span>
        <span class="tc-hero tc-speed" data-tone={speed.tone} class:muted={!speedLive}>{speed.label}</span>
      </div>
      <dl class="tc-rows">
        {#if speedStateKey}
          <dt>{t("pane.chatTile.speed.state")}</dt>
          <dd class="tc-state" data-tone={speedLive ? speed.tone : undefined}>
            {#if speedLive}<span class="tc-dot" aria-hidden="true"></span>{/if}{t(speedStateKey)}
          </dd>
        {/if}
        {#if speed.ttftLabel !== null}
          <dt>{t("pane.chatTile.speed.ttft")}</dt>
          <dd>{speed.ttftLabel}</dd>
        {/if}
        <dt>{t("pane.chatTile.speed.output")}</dt>
        <dd>{speed.tokensLabel}</dd>
        <dt>{t("pane.chatTile.speed.genTime")}</dt>
        <dd>{speed.genLabel}</dd>
      </dl>
    </div>
  {/if}
</HoverCard>

<style>
  .tc-sec {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .tc-sec.separated {
    padding-top: var(--space-2);
    border-top: 1px solid var(--line);
  }

  .tc-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    min-width: 0;
  }

  .tc-title {
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
    white-space: nowrap;
  }

  .tc-hero {
    font-weight: var(--fw-semibold);
    font-variant-numeric: tabular-nums;
    color: var(--fg-1);
    white-space: nowrap;
  }

  .tc-hero[data-tone="warn"] {
    color: var(--warn);
  }

  .tc-hero[data-tone="high"] {
    color: var(--err);
  }

  .tc-speed {
    color: var(--accent);
  }

  .tc-speed[data-tone="slow"] {
    color: var(--warn);
  }

  .tc-speed[data-tone="fast"] {
    color: var(--ok);
  }

  .tc-speed.muted {
    color: var(--fg-1);
  }

  .tc-rows {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: var(--space-4);
    row-gap: 3px;
    margin: 0;
  }

  .tc-rows dt {
    color: var(--fg-3);
    white-space: nowrap;
  }

  .tc-rows dd {
    margin: 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--fg-1);
    white-space: nowrap;
  }

  .tc-state {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
  }

  .tc-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }

  .tc-state[data-tone="slow"] .tc-dot {
    background: var(--warn);
  }

  .tc-state[data-tone="fast"] .tc-dot {
    background: var(--ok);
  }

  .stale {
    opacity: 0.6;
  }

  .tc-note {
    color: var(--fg-3);
    line-height: 1.35;
  }
</style>
