<script lang="ts">
  /**
   * 계기의 읽는 칸 — 텔레메트리 팝오버(`ChatTileContextPopover`)의 컨텍스트 · 생성 속도 영역.
   * 마지막 압축은 압축 전 수만 보인다 — 압축 뒤 수는 CLI 마다 미터와 기준이 다르다.
   */
  import type { ChatTileCompaction } from "$lib/chat-tile/chat-tile-api";
  import { formatTokens, type ContextView } from "$lib/chat-tile/chat-tile-context";
  import type { SpeedView } from "$lib/chat-tile/chat-tile-speed";
  import type { TurnUsageWire } from "$lib/side-chat-api";
  import ChatTileSpeedSpark from "$lib/chat-tile/ChatTileSpeedSpark.svelte";
  import type { Key } from "$lib/i18n/keys";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    view,
    speed,
    usage = null,
    source = "",
    last = null,
  }: {
    view: ContextView | null;
    speed: SpeedView | null;
    usage?: TurnUsageWire | null;
    /** 맥락 사건의 `source` — 아는 값만 덧줄에 */
    source?: string;
    last?: ChatTileCompaction | null;
  } = $props();

  const SOURCES = new Set(["turn", "command", "compact", "tokenUsage", "preCompact"]);
  const sourceText = $derived(SOURCES.has(source) ? t(`pane.chatTile.ctx.src.${source}` as Key) : null);
  const lastText = $derived(
    last === null
      ? null
      : last.preTokens !== null
        ? t("pane.chatTile.ctx.lastShort", { pre: formatTokens(last.preTokens) })
        : t("pane.chatTile.ctx.lastShortNoTokens"),
  );
  const speedLive = $derived(!!speed && speed.live && !speed.paused);
  const speedParts = $derived(
    speed === null
      ? []
      : [
          speed.ttftLabel === null ? null : t("pane.chatTile.speed.metric", { name: t("pane.chatTile.speed.ttftShort"), value: speed.ttftLabel }),
          t("pane.chatTile.speed.metric", { name: t("pane.chatTile.speed.outputShort"), value: speed.tokensLabel }),
          t("pane.chatTile.speed.metric", { name: t("pane.chatTile.speed.genShort"), value: speed.genLabel }),
        ].filter((p) => p !== null),
  );
</script>

<div class="ro">
  {#if view}
    <div class="ro-sec" data-telemetry-section="context">
      <div class="ro-kv">
        <span class="ro-k">{t("pane.chatTile.ctx.short")}</span>
        <span class="ro-v" data-tone={view.tone} class:stale={view.stale} data-chat-tile-context-tokens
          >{#if view.window !== null}{formatTokens(view.used)}<span class="ro-dim">{` / ${formatTokens(view.window)}`}</span>{` · ${view.short}`}{:else}{view.label}{/if}</span
        >
      </div>
      {#if view.pct !== null}
        <div class="ro-bar" data-tone={view.tone} class:stale={view.stale} aria-hidden="true"><span style:width="{view.pct}%"></span></div>
      {/if}
      {#if sourceText !== null || lastText !== null}
        <div class="ro-sub">
          {#if sourceText !== null}<span data-chat-tile-context-source={source}>{sourceText}</span>{/if}{#if sourceText !== null && lastText !== null}{" · "}{/if}{#if lastText !== null}<span
              data-chat-tile-context-last>{lastText}</span
            >{/if}
        </div>
      {/if}
    </div>
  {/if}
  {#if usage}
    <div class="ro-sec" data-telemetry-section="usage">
      <div class="ro-kv">
        <span class="ro-k">{t("pane.chatTile.usage.input")}</span>
        <span class="ro-v">{usage.input.toLocaleString()}</span>
      </div>
      <div class="ro-sub">
        {t("pane.chatTile.usage.details", {
          fresh: (usage.input - usage.cached).toLocaleString(),
          cached: usage.cached.toLocaleString(),
          output: usage.output.toLocaleString(),
        })}
      </div>
    </div>
  {/if}
  {#if speed}
    <div class="ro-sec" data-telemetry-section="speed" data-chat-tile-speed-popover>
      <div class="ro-kv">
        <span class="ro-k">{t("pane.chatTile.speed.title")}</span>
        <span class="ro-v ro-speed" data-tone={speed.tone} class:live={speedLive}><ChatTileSpeedSpark {speed} width={56} height={16} />{speed.label}</span>
      </div>
      <div class="ro-sub">
        <span class="ro-state" data-tone={speed.tone} class:live={speedLive}
          >{t(speed.paused ? "pane.chatTile.speed.paused" : speed.exact ? "pane.chatTile.speed.exact" : "pane.chatTile.speed.estimated")}</span
        >{#each speedParts as part}{` · ${part}`}{/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .ro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--t-xs);
    line-height: 1.35;
  }

  .ro-sec {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .ro-kv {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    min-height: 16px;
  }

  .ro-k {
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
    white-space: nowrap;
  }

  .ro-v {
    margin-left: auto;
    font-weight: var(--fw-semibold);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--fg-1);
  }

  .ro-v[data-tone="warn"] {
    color: var(--warn);
  }

  .ro-v[data-tone="high"] {
    color: var(--err);
  }

  .ro-dim {
    font-weight: var(--fw-regular);
    color: var(--fg-3);
  }

  /* 속도 색은 쓰는 중에만 — 쉬는 동안은 지난 값이다 */
  .ro-speed {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--fg-2);
  }

  .ro-speed.live,
  .ro-state.live {
    color: var(--accent);
  }

  .ro-speed.live[data-tone="slow"],
  .ro-state.live[data-tone="slow"] {
    color: var(--warn);
  }

  .ro-speed.live[data-tone="fast"],
  .ro-state.live[data-tone="fast"] {
    color: var(--ok);
  }

  .ro-bar {
    height: 3px;
    margin-top: 5px;
    overflow: hidden;
    background: var(--line);
    border-radius: 2px;
  }

  .ro-bar > span {
    display: block;
    height: 100%;
    background: var(--fg-2);
    border-radius: inherit;
  }

  .ro-bar[data-tone="warn"] > span {
    background: var(--warn);
  }

  .ro-bar[data-tone="high"] > span {
    background: var(--err);
  }

  .stale {
    opacity: 0.6;
  }

  .ro-sub {
    margin-top: 2px;
    font-size: 11px;
    line-height: 1.35;
    color: var(--fg-3);
    overflow-wrap: anywhere;
  }
</style>
