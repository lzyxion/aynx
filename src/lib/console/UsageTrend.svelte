<script lang="ts">
  /** 일별 추이 — 고른 기간의 하루 합계 선 + 에이전트별 선 + 하루 평균 점선. 올리거나 ←→ 로 그날의 풀이 */
  import { formatTokens } from "$lib/agent-usage";
  import { gridSteps } from "$lib/chart-geom";
  import HostIcon from "$lib/HostIcon.svelte";
  import { glyphFor, iconRef } from "$lib/host-icons";
  import { modelColor, monthDay, type DailyTrend } from "$lib/usage-board";
  import { aiDisplayName } from "$lib/pane-icons";
  import { locale, t } from "$lib/i18n/i18n.svelte.js";

  interface Props {
    trend: DailyTrend;
    today: string;
  }
  let { trend, today }: Props = $props();

  const H = 120;
  const PAD_TOP = 6;

  let width = $state(0);
  let hover = $state<number | null>(null);
  let focusAt = $state<number | null>(null);
  const active = $derived(hover ?? focusAt);

  const n = $derived(trend.days.length);
  /** 에이전트가 하나뿐이면 그 선은 합계와 겹친다 — 합계만 그린다 */
  const lines = $derived(trend.agents.length > 1 ? trend.agents : []);
  const top = $derived(Math.max(trend.max, trend.avg) * 1.05);
  const grid = $derived(gridSteps(top));
  const yTop = $derived(top > 0 ? top : 1);

  const x = (i: number) => (n > 0 ? ((i + 0.5) * width) / n : 0);
  const y = (v: number) => PAD_TOP + (H - PAD_TOP) * (1 - v / yTop);

  function path(values: readonly number[]): string {
    return values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  }

  const totalPath = $derived(width > 0 ? path(trend.days.map((d) => d.total)) : "");
  const areaPath = $derived(
    width > 0 && n > 0 ? `${totalPath} L${x(n - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z` : "",
  );
  const agentPaths = $derived(width > 0 ? lines.map((_, ai) => path(trend.days.map((d) => d.byAgent[ai]))) : []);

  /** 처음 · 셋으로 나눈 자리 · 오늘 — 7일이면 이틀 걸러 */
  const ticks = $derived.by(() => {
    if (n === 0) return [];
    const at = [...new Set([0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1])];
    return at.map((i) => ({ i, label: trend.days[i].date === today ? t("board.usage.day.today") : monthDay(trend.days[i].date, locale()) }));
  });

  const agentName = (a: string) => aiDisplayName(a) ?? a;
  const agentColor = (a: string) => modelColor(a, 0);

  /** 하루 한 칸 — 선이 아니라 그날의 세로 띠 전체가 과녁이다 */
  function onMove(ev: PointerEvent): void {
    if (n === 0 || width <= 0) return;
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    hover = Math.max(0, Math.min(n - 1, Math.floor(((ev.clientX - r.left) / r.width) * n)));
  }

  function onKey(ev: KeyboardEvent): void {
    if (n === 0) return;
    const cur = focusAt ?? n - 1;
    const next =
      ev.key === "ArrowLeft" ? cur - 1 : ev.key === "ArrowRight" ? cur + 1 : ev.key === "Home" ? 0 : ev.key === "End" ? n - 1 : null;
    if (next === null) return;
    ev.preventDefault();
    focusAt = Math.max(0, Math.min(n - 1, next));
    hover = null;
  }

  const day = $derived(active === null ? null : (trend.days[active] ?? null));
  const tipText = $derived(day ? `${monthDay(day.date, locale())} · ${formatTokens(day.total)}` : "");
</script>

<div class="trend" data-usage-trend>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="plot"
    role="group"
    tabindex="0"
    aria-label={day ? `${t("board.usage.trend.aria")} · ${tipText}` : t("board.usage.trend.aria")}
    bind:clientWidth={width}
    onkeydown={onKey}
    onfocus={() => (focusAt = focusAt ?? n - 1)}
    onblur={() => (focusAt = null)}
    onpointermove={onMove}
    onpointerleave={() => (hover = null)}
  >
    <svg width="100%" height={H} viewBox="0 0 {Math.max(width, 1)} {H}" aria-hidden="true">
      {#each grid as g (g)}
        <line class="grid" x1="0" x2={width} y1={y(g)} y2={y(g)} />
        <text class="g-label" x={width} y={y(g) - 3} text-anchor="end">{formatTokens(g)}</text>
      {/each}
      <line class="base" x1="0" x2={width} y1={H - 0.5} y2={H - 0.5} />
      <path class="area" d={areaPath} />
      {#if trend.avg > 0}
        <line class="avg" data-trend-avg x1="0" x2={width} y1={y(trend.avg)} y2={y(trend.avg)} />
      {/if}
      {#each agentPaths as d, ai (lines[ai])}
        <path class="line agent" {d} style:stroke={agentColor(lines[ai])} data-trend-line={lines[ai]} />
      {/each}
      <path class="line total" d={totalPath} data-trend-line="total" />
      {#if day && active !== null}
        <line class="cross" x1={x(active)} x2={x(active)} y1="0" y2={H} />
        <circle class="dot" cx={x(active)} cy={y(day.total)} r="3.5" style:fill="var(--trend-total)" />
        {#each lines as a, ai (a)}
          <circle class="dot" cx={x(active)} cy={y(day.byAgent[ai])} r="3.5" style:fill={agentColor(a)} />
        {/each}
      {/if}
    </svg>
    <div class="cols">
      {#each trend.days as d, i (d.date)}
        <span class="col" class:on={i === active} data-trend-day={d.date} data-total={d.total}></span>
      {/each}
    </div>
    {#if day && active !== null}
      <div class="pop" class:flip={x(active) > width / 2} style:left="{x(active)}px" role="tooltip" data-trend-tip>
        <span class="p-head">{tipText}</span>
        {#each lines as a, ai (a)}
          <span class="p-row" data-trend-agent={a}>
            {#if glyphFor(a)}
              <span class="p-logo" aria-hidden="true"><HostIcon icon={iconRef(a)} size={14} /></span>
            {/if}
            <span class="p-name">{agentName(a)}</span>
            <span class="p-n">{formatTokens(day.byAgent[ai])}</span>
          </span>
        {/each}
      </div>
    {/if}
  </div>
  <div class="axis" aria-hidden="true">
    {#each ticks as tk (tk.i)}
      <span
        class="tick"
        class:first={tk.i === 0}
        class:last={tk.i === n - 1}
        style:left={tk.i === 0 || tk.i === n - 1 ? undefined : `${((tk.i + 0.5) / n) * 100}%`}>{tk.label}</span
      >
    {/each}
  </div>
  <ul class="legend">
    <li><span class="ln" style:background="var(--trend-total)"></span>{t("board.usage.trend.total")}</li>
    {#each lines as a (a)}
      <li><span class="ln" style:background={agentColor(a)}></span>{agentName(a)}</li>
    {/each}
    <li><span class="ln dash"></span>{t("board.usage.trend.avg")}</li>
  </ul>
</div>

<style>
  .trend {
    /* 합계 선 — Codex 첫 빛깔(어두운 판 거의 흰색 · 밝은 판 중간 회색)과 두 판 모두에서 갈리는 밝기. 글자 토큰은 유리 판에서 다 희어져 못 쓴다 */
    --trend-total: color-mix(in srgb, var(--fg-1) 75%, var(--surface-raised-solid));
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .plot {
    position: relative;
    height: 120px;
    border-radius: var(--radius-sm);
    outline: none;
  }

  .plot:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 4px;
  }

  svg {
    display: block;
    overflow: visible;
  }

  .grid {
    stroke: var(--line-faint);
    stroke-width: 1;
  }

  .base {
    stroke: var(--line);
    stroke-width: 1;
  }

  .g-label {
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    fill: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  .area {
    fill: color-mix(in srgb, var(--trend-total) 8%, transparent);
  }

  .avg {
    stroke: var(--fg-3);
    stroke-width: 1;
    stroke-dasharray: 3 3;
  }

  .line {
    fill: none;
    stroke-width: 1.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .line.total {
    stroke: var(--trend-total);
    stroke-width: 2;
  }

  .cross {
    stroke: var(--line-strong);
    stroke-width: 1;
  }

  .dot {
    stroke: var(--surface-raised-solid);
    stroke-width: 2;
  }

  /* 하루 한 칸의 자리 — 손잡이(`data-trend-day`)일 뿐 그리지 않는다 */
  .cols {
    position: absolute;
    inset: 0;
    display: flex;
  }

  .col {
    flex: 1 1 0;
    min-width: 0;
  }

  .pop {
    position: absolute;
    z-index: 5;
    top: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 148px;
    margin-left: 10px;
    padding: var(--space-2) var(--space-3);
    font-size: var(--t-xs);
    color: var(--fg-1);
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-raised);
    pointer-events: none;
    white-space: nowrap;
  }

  .pop.flip {
    margin-left: -10px;
    transform: translateX(-100%);
  }

  .p-head {
    font-weight: var(--fw-semibold);
    font-variant-numeric: tabular-nums;
  }

  .p-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .p-logo {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    line-height: 0;
  }

  .p-name {
    flex: 1;
    color: var(--fg-2);
  }

  .p-n {
    padding-left: var(--space-2);
    font-variant-numeric: tabular-nums;
  }

  .axis {
    position: relative;
    height: 16px;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .tick {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    white-space: nowrap;
  }

  /* 끝 칸의 글자는 판 밖으로 나가지 않게 안쪽으로 붙인다 */
  .tick.first {
    left: 0;
    transform: none;
  }

  .tick.last {
    right: 0;
    transform: none;
    color: var(--fg-2);
  }

  .legend {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .legend li {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }

  .ln {
    display: inline-block;
    width: 14px;
    height: 2px;
    border-radius: 1px;
  }

  .ln.dash {
    background: repeating-linear-gradient(90deg, var(--fg-3) 0 3px, transparent 3px 6px);
  }
</style>
