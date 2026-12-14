<script lang="ts">
  /**
   * 자원 시간 차트(CPU %) — 가로는 표본 순번이 아니라 시각이라 지난 30분 칸이 늘 같은 자리다(표본이 아직 적으면 선이 오른쪽에서 시작한다).
   * 올리거나 ←→(Shift 는 표본 30개씩) 로 그 시각의 풀이.
   */
  import { brokenLine, gridSteps } from "$lib/chart-geom";
  import { RESOURCE_KEEP_MS, type ResourceChartData } from "$lib/resources";
  import { t } from "$lib/i18n/i18n.svelte.js";

  interface Props {
    data: ResourceChartData;
    /** 말풍선의 줄 이름 */
    labels: (key: string) => string;
    colors: (key: string) => string;
    format: (v: number) => string;
    /** 옅은 면을 까는 줄 */
    fillKey?: string;
    "aria-label": string;
  }
  let { data, labels, colors, format, fillKey, "aria-label": ariaLabel }: Props = $props();

  const H = 150;
  const PAD_TOP = 6;
  /** 오른쪽 y 눈금 글자 자리 */
  const GUTTER = 40;
  const WINDOW_SEC = RESOURCE_KEEP_MS / 1000;
  const WINDOW_MIN = WINDOW_SEC / 60;

  let width = $state(0);
  let hover = $state<number | null>(null);
  let focusAt = $state<number | null>(null);
  const active = $derived(hover ?? focusAt);

  const n = $derived(data.xs.length);
  const pw = $derived(Math.max(0, width - GUTTER));
  const start = $derived(n > 0 ? data.xs[n - 1] - WINDOW_SEC : 0);
  const top = $derived.by(() => {
    let m = 0;
    for (const s of data.series) for (const v of s.values) if (v !== null && v > m) m = v;
    return Math.max(5, Math.min(100, m * 1.15));
  });
  const grid = $derived(gridSteps(top));

  /** 분 전 — 좁으면 가운데 둘의 글자가 겹친다(영어 "20 min ago") */
  const ticks = $derived(pw >= 320 ? [WINDOW_MIN, (WINDOW_MIN * 2) / 3, WINDOW_MIN / 3, 0] : [WINDOW_MIN, 0]);

  const x = (sec: number) => ((sec - start) / WINDOW_SEC) * pw;
  const y = (v: number) => PAD_TOP + (H - PAD_TOP) * (1 - v / top);

  const lines = $derived(
    width > 0
      ? data.series.map((s) => ({
          key: s.key,
          color: colors(s.key),
          ...brokenLine(
            data.xs.map((sec, i) => ({ x: x(sec), y: s.values[i] === null ? null : y(s.values[i]!) })),
            H,
          ),
          end: lastPoint(s.values),
        }))
      : [],
  );

  function lastPoint(values: readonly (number | null)[]): { x: number; y: number } | null {
    for (let i = values.length - 1; i >= 0; i--) {
      const v = values[i];
      if (v !== null) return { x: x(data.xs[i]), y: y(v) };
    }
    return null;
  }

  function nearest(sec: number): number {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (data.xs[mid] < sec) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && sec - data.xs[lo - 1] < data.xs[lo] - sec ? lo - 1 : lo;
  }

  function onMove(ev: PointerEvent): void {
    if (n === 0 || pw <= 0) return;
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const px = Math.max(0, Math.min(pw, ev.clientX - r.left));
    hover = nearest(start + (px / pw) * WINDOW_SEC);
  }

  function onKey(ev: KeyboardEvent): void {
    if (n === 0) return;
    const cur = focusAt ?? n - 1;
    const step = ev.shiftKey ? 30 : 1;
    const next =
      ev.key === "ArrowLeft"
        ? cur - step
        : ev.key === "ArrowRight"
          ? cur + step
          : ev.key === "Home"
            ? 0
            : ev.key === "End"
              ? n - 1
              : null;
    if (next === null) return;
    ev.preventDefault();
    focusAt = Math.max(0, Math.min(n - 1, next));
    hover = null;
  }

  function timeText(sec: number): string {
    const d = new Date(sec * 1000);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, "0")).join(":");
  }

  const at = $derived(active !== null && active < n ? active : null);
  const tipRows = $derived(
    at === null
      ? []
      : data.series.map((s) => ({ key: s.key, color: colors(s.key), v: s.values[at] })),
  );
</script>

<div class="r-chart" data-resource-chart>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="plot"
    role="group"
    tabindex="0"
    aria-label={at === null ? ariaLabel : `${ariaLabel} · ${timeText(data.xs[at])}`}
    bind:clientWidth={width}
    onkeydown={onKey}
    onfocus={() => (focusAt = focusAt ?? (n > 0 ? n - 1 : null))}
    onblur={() => (focusAt = null)}
    onpointermove={onMove}
    onpointerleave={() => (hover = null)}
  >
    <svg width="100%" height={H} viewBox="0 0 {Math.max(width, 1)} {H}" aria-hidden="true">
      {#each grid as g (g)}
        <line class="grid" x1="0" x2={pw} y1={y(g)} y2={y(g)} />
        <text class="g-label" x={pw + 6} y={y(g) + 4}>{Math.round(g)}%</text>
      {/each}
      <line class="base" x1="0" x2={pw} y1={H - 0.5} y2={H - 0.5} />
      <text class="g-label" x={pw + 6} y={H + 4}>0%</text>
      {#each lines as l (l.key)}
        {#if l.key === fillKey}
          <path class="area" d={l.area} style:fill="color-mix(in srgb, {l.color} 12%, transparent)" />
        {/if}
      {/each}
      {#each lines as l (l.key)}
        <path class="line" d={l.line} style:stroke={l.color} data-chart-line={l.key} />
      {/each}
      {#if at !== null}
        <line class="cross" x1={x(data.xs[at])} x2={x(data.xs[at])} y1="0" y2={H} />
      {/if}
      {#each lines as l (l.key)}
        {#if at !== null}
          {@const v = data.series.find((s) => s.key === l.key)?.values[at] ?? null}
          {#if v !== null}
            <circle class="dot" cx={x(data.xs[at])} cy={y(v)} r="3.5" style:fill={l.color} />
          {/if}
        {:else if l.end}
          <circle class="dot" cx={l.end.x} cy={l.end.y} r="3.5" style:fill={l.color} data-chart-end={l.key} />
        {/if}
      {/each}
    </svg>
    {#if n === 0}
      <p class="empty">{t("board.resources.waiting")}</p>
    {/if}
    {#if at !== null}
      {@const ax = x(data.xs[at])}
      <div class="pop" class:flip={ax > pw / 2} style:left="{ax}px" role="tooltip" data-chart-tip>
        <span class="p-head">{timeText(data.xs[at])}</span>
        {#each tipRows as r (r.key)}
          <span class="p-row"
            ><span class="p-dot" style:background={r.color}></span><span class="p-name">{labels(r.key)}</span><span class="p-n"
              >{r.v === null ? "—" : format(r.v)}</span
            ></span
          >
        {/each}
      </div>
    {/if}
  </div>
  <div class="axis" aria-hidden="true" style:width="{pw}px">
    {#each ticks as m (m)}
      <span class="tick" class:first={m === WINDOW_MIN} class:last={m === 0} style:left="{((WINDOW_MIN - m) / WINDOW_MIN) * 100}%"
        >{m === 0 ? t("board.resources.now") : t("board.resources.ago", { n: m })}</span
      >
    {/each}
  </div>
</div>

<style>
  .r-chart {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  .plot {
    position: relative;
    height: 150px;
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

  .line {
    fill: none;
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .cross {
    stroke: var(--line-strong);
    stroke-width: 1;
  }

  .dot {
    stroke: var(--surface-raised-solid);
    stroke-width: 2;
  }

  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    font-size: var(--t-sm);
    color: var(--fg-2);
    pointer-events: none;
  }

  /* 크롬 면 위 크롬 글자 — 터미널 면 토큰 금지(conventions) */
  .pop {
    position: absolute;
    z-index: 5;
    top: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 140px;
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
    color: var(--fg-2);
    font-variant-numeric: tabular-nums;
  }

  .p-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .p-dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }

  .p-name {
    flex: 1;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .p-n {
    margin-left: var(--space-2);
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
    transform: none;
  }

  .tick.last {
    transform: translateX(-100%);
    color: var(--fg-2);
  }
</style>
