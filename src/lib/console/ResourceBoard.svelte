<script lang="ts">
  /**
   * 자원 화면의 몸통. 차트는 이 PC 전체 · 앱 · 타일 합계 세 줄뿐이다 — 타일마다의 선은 걷었다(사용자 결정).
   * 보이는 동안만 표본을 당긴다(`watchResources` — 세션 서버의 관찰 임대).
   */
  import { resourceViewOpen } from "$lib/app/usage-view.svelte.js";
  import {
    resourceError,
    resourceInterval,
    resourceOutdated,
    resourceRing,
    resourceTop,
    watchResources,
  } from "$lib/app/resources.svelte.js";
  import { focusTile } from "$lib/app/tabs.svelte.js";
  import { localTileInfo } from "$lib/console/resource-tiles";
  import PaneIcon from "$lib/PaneIcon.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import type { PaneSpec } from "$lib/session";
  import {
    SYSTEM_SERIES,
    TILES_SERIES,
    appUsage,
    chartData,
    formatCpu,
    formatMem,
    memSplit,
    sparkPath,
    sparkRange,
    systemCpuAverage,
    topLine,
    usageTrend,
    type MemPartKey,
    type ResourceUsage,
    type TopProc,
  } from "$lib/resources";
  import { arcPath, donutArcs } from "$lib/chart-geom";
  import { formatMemPair, lastSystemSample, systemPct } from "$lib/resource-status";
  import ResourceChart from "$lib/console/ResourceChart.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  const visible = $derived(resourceViewOpen());
  $effect(() => {
    if (!visible) return;
    return watchResources();
  });

  const ring = $derived(resourceRing());
  const last = $derived(ring.length > 0 ? ring[ring.length - 1] : null);
  const top = $derived(resourceTop());

  const tileInfo = $derived(localTileInfo());
  /** 옛 서버면 `system` 이 없다 */
  const sys = $derived(lastSystemSample(ring)?.system ?? null);

  /** 이 PC 전체는 지표 색(상태바 호버 카드의 같은 지표 스파크라인과 같은 색) · 앱 · 타일은 CPU 선 · 도넛 · 표가 같은 색 */
  const SYS_CPU = "var(--accent)";
  const SYS_MEM = "var(--chip-branch)";
  const APP = "var(--chip-folder)";
  const TILES = "var(--chip-tmux)";
  const PART_COLOR: Record<MemPartKey, string> = {
    app: APP,
    tiles: TILES,
    other: `color-mix(in srgb, ${SYS_MEM} 70%, var(--surface-raised-solid))`,
    free: "color-mix(in srgb, var(--fg-3) 22%, var(--surface-raised-solid))",
  };

  const cpuColor = (key: string) => (key === SYSTEM_SERIES ? SYS_CPU : key === TILES_SERIES ? TILES : APP);

  function labelOf(key: string): string {
    if (key === SYSTEM_SERIES) return t("board.resources.system");
    if (key === TILES_SERIES) return t("board.resources.tiles", { n: tileRows.length });
    return t("board.resources.app");
  }

  function legendOf(key: string): string {
    if (key === SYSTEM_SERIES) return t("board.resources.system");
    return t(key === TILES_SERIES ? "board.resources.part.tiles" : "board.resources.part.app");
  }

  function splitUnit(text: string): [string, string] {
    const m = text.match(/^([\d.]+)(.*)$/);
    return m ? [m[1], m[2]] : [text, ""];
  }

  function pct(share: number): string {
    return share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`;
  }

  const cpuData = $derived(chartData(ring, "cpu", resourceInterval()));
  const cpuAvg = $derived(systemCpuAverage(ring));

  interface Row {
    key: string;
    label: string;
    usage: ResourceUsage;
    tops: TopProc[];
    jump: { tabId: string; paneId: string } | null;
    pane: PaneSpec | null;
    ui: string | null;
  }

  const appRows = $derived<Row[]>(
    last === null
      ? []
      : [
          { key: "@gui", label: t("board.resources.gui"), usage: last.gui, tops: top.gui, jump: null, pane: null, ui: "monitor" },
          { key: "@server", label: t("board.resources.server"), usage: last.server, tops: top.server, jump: null, pane: null, ui: "server" },
        ],
  );

  const tileRows = $derived<Row[]>(
    last === null
      ? []
      : Object.entries(last.tiles)
          .map(([key, usage]) => {
            const info = tileInfo.get(key) ?? null;
            return {
              key,
              label: info?.name ?? t("board.resources.otherTile"),
              usage,
              tops: top.tiles[key] ?? [],
              jump: info ? { tabId: info.tabId, paneId: info.paneId } : null,
              pane: info?.pane ?? null,
              ui: null,
            };
          })
          .sort((a, b) => b.usage.cpu - a.usage.cpu || b.usage.mem - a.usage.mem || a.label.localeCompare(b.label)),
  );

  const tilesSum = $derived(
    tileRows.reduce((acc, r) => ({ cpu: Math.min(100, acc.cpu + r.usage.cpu), mem: acc.mem + r.usage.mem }), { cpu: 0, mem: 0 }),
  );

  /** 표의 막대는 표 안 최댓값 기준 */
  const barMax = $derived(
    [...appRows, ...tileRows].reduce((m, r) => ({ cpu: Math.max(m.cpu, r.usage.cpu), mem: Math.max(m.mem, r.usage.mem) }), { cpu: 0, mem: 0 }),
  );
  const bar = (v: number, max: number) => (max > 0 && v > 0 ? Math.max(2, (v / max) * 100) : 0);

  const parts = $derived(sys && last ? memSplit(sys, appUsage(last).mem, tilesSum.mem) : null);
  const arcs = $derived(parts ? donutArcs(parts) : []);
  let partHover = $state<MemPartKey | null>(null);

  const MB = 1024 * 1024;
  const SPARK = { w: 88, h: 18 } as const;
  const MEM_SPARK = { w: 200, h: 22 } as const;
  const memLine = $derived.by(() => {
    if (!sys) return "";
    const values = chartData(ring, "mem", resourceInterval()).series.find((s) => s.key === SYSTEM_SERIES)?.values ?? [];
    return sparkPath(values, MEM_SPARK.w, MEM_SPARK.h, sparkRange(values, sys.memTotal / MB));
  });
</script>

{#snippet nameCell(r: Row)}
  <span class="name">
    <span class="logo">
      {#if r.pane}<PaneIcon pane={r.pane} size={14} />{:else}<UiIcon name={r.ui ?? "terminal"} size={14} />{/if}
    </span>
    <span class="nm">
      <span class="label">{r.label}</span>
      {#if r.tops[0]}<span class="proc">{topLine(r.tops[0])}</span>{/if}
    </span>
  </span>
{/snippet}

{#snippet meter(v: number, max: number, text: string, color: string)}
  <span class="meter">
    <span class="track"><i style:width="{bar(v, max)}%" style:background={color}></i></span>
    <span class="num">{text}</span>
  </span>
{/snippet}

{#snippet rowCells(r: Row, color: string)}
  {@render nameCell(r)}
  {@render meter(r.usage.cpu, barMax.cpu, formatCpu(r.usage.cpu), color)}
  {@render meter(r.usage.mem, barMax.mem, formatMem(r.usage.mem), color)}
  <svg class="spark" width={SPARK.w} height={SPARK.h} viewBox="0 0 {SPARK.w} {SPARK.h}" preserveAspectRatio="none" aria-hidden="true">
    <path d={sparkPath(usageTrend(ring, r.key, "mem"), SPARK.w, SPARK.h)} stroke={color} />
  </svg>
{/snippet}

<div class="res-board" data-resource-board>
  {#if resourceOutdated()}
    <p class="note" role="note">{resourceError() ?? t("board.resources.outdated")}</p>
  {:else}
    <div class="strip">
      {#if sys}
        {@const memPct = systemPct(sys, "mem")}
        <div class="cell" data-resource-system>
          <span class="k"
            ><span class="mark" style:--mark="linear-gradient(90deg, {SYS_CPU} 50%, {SYS_MEM} 50%)"></span>{t(
              "board.resources.system",
            )}</span
          >
          <span class="v">{formatCpu(sys.cpu)}</span>
          <span class="s"
            >{memPct === null ? formatMem(sys.memUsed) : `${formatMemPair(sys.memUsed, sys.memTotal)} · ${Math.round(memPct)}%`}</span
          >
        </div>
      {/if}
      <div class="cell" data-resource-app>
        <span class="k"><span class="mark" style:--mark={APP}></span>{t("board.resources.app")}</span>
        <span class="v">{last ? formatCpu(appUsage(last).cpu) : "—"}</span>
        <span class="s">{last ? formatMem(appUsage(last).mem) : ""}</span>
      </div>
      <div class="cell" data-resource-tiles>
        <span class="k"><span class="mark" style:--mark={TILES}></span>{t("board.resources.tiles", { n: tileRows.length })}</span>
        <span class="v">{last ? formatCpu(tilesSum.cpu) : "—"}</span>
        <span class="s">{last ? formatMem(tilesSum.mem) : ""}</span>
      </div>
    </div>
    {#if resourceError()}
      <p class="note" role="note">{resourceError()}</p>
    {/if}

    <div class="charts">
      <section class="card" data-resource-cpu>
        <h3 class="c-head">
          {t("board.resources.cpu")}
          {#if cpuAvg !== null}<span class="c-note" data-cpu-avg>{t("board.resources.cpuAside", { pct: formatCpu(cpuAvg) })}</span>{/if}
          {#if sys}
            {@const [v, u] = splitUnit(formatCpu(sys.cpu))}
            <span class="c-total">{v}<small>{u}</small></span>
          {/if}
        </h3>
        <ResourceChart
          data={cpuData}
          labels={labelOf}
          colors={cpuColor}
          format={formatCpu}
          fillKey={SYSTEM_SERIES}
          aria-label={t("board.resources.cpuChart")}
        />
        <ul class="legend" data-cpu-legend>
          {#each cpuData.series as s (s.key)}
            <li><span class="ln" style:background={cpuColor(s.key)}></span>{legendOf(s.key)}</li>
          {/each}
        </ul>
      </section>

      <section class="card" data-resource-mem>
        <h3 class="c-head">
          {t("board.resources.mem")}
          {#if sys && sys.memTotal > 0}
            {@const [v, u] = splitUnit(formatMem(sys.memUsed))}
            <span class="c-note">{t("board.resources.memOf", { total: formatMem(sys.memTotal) })}</span>
            <span class="c-total">{v}<small>{u} · {Math.round(systemPct(sys, "mem") ?? 0)}%</small></span>
          {/if}
        </h3>
        {#if parts === null || sys === null}
          <p class="empty">{t("board.resources.waiting")}</p>
        {:else}
          <div class="donut-row">
            <div class="donut" data-resource-donut>
              <svg viewBox="-1 -1 2 2" aria-hidden="true">
                {#each arcs as a (a.key)}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <path
                    class="d-arc"
                    class:dim={partHover !== null && partHover !== a.key}
                    d={arcPath(a, 0.8)}
                    style:stroke={PART_COLOR[a.key as MemPartKey]}
                    data-donut-arc={a.key}
                    onpointerenter={() => (partHover = a.key as MemPartKey)}
                    onpointerleave={() => (partHover = null)}
                  />
                {/each}
              </svg>
              <div class="d-center">
                <span class="d-v">{Math.round(systemPct(sys, "mem") ?? 0)}%</span>
                <span class="d-k">{t("board.resources.inUse")}</span>
              </div>
            </div>
            <div class="d-side">
              <ul class="parts">
                {#each parts as p (p.key)}
                  <li
                    class:on={partHover === p.key}
                    data-mem-part={p.key}
                    data-bytes={p.bytes}
                    onpointerenter={() => (partHover = p.key)}
                    onpointerleave={() => (partHover = null)}
                  >
                    <span class="sw" style:background={PART_COLOR[p.key]}></span>
                    <span class="p-k">{t(`board.resources.part.${p.key}`)}</span>
                    <span class="num p-v">{formatMem(p.bytes)}</span>
                    <span class="num p-pct">{pct(p.share)}</span>
                  </li>
                {/each}
              </ul>
              <div class="mem-spark">
                <svg
                  width="100%"
                  height={MEM_SPARK.h}
                  viewBox="0 0 {MEM_SPARK.w} {MEM_SPARK.h}"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path d={memLine} stroke={SYS_MEM} data-mem-spark />
                </svg>
                <span class="cap">{t("board.resources.memSpark")}</span>
              </div>
            </div>
          </div>
        {/if}
      </section>
    </div>

    <section class="card" data-resource-now>
      <h3 class="c-head">
        {t("board.resources.now")}
        <span class="c-note">{t("board.resources.nowAside")}</span>
        {#if last !== null}
          <span class="c-total">{appRows.length + tileRows.length}<small>{t("board.resources.rows")}</small></span>
        {/if}
      </h3>
      {#if last === null}
        <p class="empty">{t("board.resources.waiting")}</p>
      {:else}
        <div class="rows">
          <div class="row head" aria-hidden="true">
            <span>{t("board.resources.nameHead")}</span>
            <span>{t("board.resources.cpu")}</span>
            <span>{t("board.resources.mem")}</span>
            <span>{t("board.resources.trend")}</span>
          </div>
          <div class="group">{t("board.resources.app")}</div>
          {#each appRows as r (r.key)}
            <div class="row">{@render rowCells(r, APP)}</div>
          {/each}
          <div class="group">{t("board.resources.tiles", { n: tileRows.length })}</div>
          {#each tileRows as r (r.key)}
            {@const jump = r.jump}
            {#if jump}
              <button type="button" class="row link" title={t("board.resources.goto")} onclick={() => focusTile(jump.tabId, jump.paneId)}>
                {@render rowCells(r, TILES)}
              </button>
            {:else}
              <div class="row">{@render rowCells(r, TILES)}</div>
            {/if}
          {:else}
            <p class="empty">{t("board.resources.noTiles")}</p>
          {/each}
        </div>
      {/if}
    </section>
  {/if}
</div>

<style>
  /* `data-resource-board` · `.charts` 는 `dashboard-motion.ts` 의 `RISE_SELECTOR` 가 고른다 */
  .res-board {
    container: res-board / inline-size;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4) 0 var(--space-6);
  }

  .note {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    font-size: var(--t-sm);
    color: var(--fg-2);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }

  .strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: var(--space-3) var(--space-4);
    box-shadow: -1px 0 0 var(--line);
  }

  .cell .k {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .cell .v {
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }

  .cell .s {
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
    color: var(--fg-3);
  }

  .mark {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--mark);
  }

  .charts {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    gap: var(--space-3);
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
    padding: var(--space-3) var(--space-4);
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
  }

  .c-head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 var(--space-2);
    min-height: 24px;
    margin: 0;
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
  }

  .c-note {
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    color: var(--fg-2);
    font-variant-numeric: tabular-nums;
  }

  .c-total {
    margin-left: auto;
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .c-total small {
    margin-left: 3px;
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    color: var(--fg-3);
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

  /* ── 메모리 도넛 ── */
  .donut-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3) var(--space-5);
  }

  .donut {
    position: relative;
    flex: none;
    width: 136px;
    height: 136px;
  }

  .donut svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .d-arc {
    fill: none;
    stroke-width: 0.3;
    transition: opacity 0.12s;
  }

  .d-arc.dim {
    opacity: 0.35;
  }

  .d-center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    pointer-events: none;
  }

  .d-v {
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .d-k {
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .d-side {
    display: flex;
    flex: 1 1 200px;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .parts {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .parts li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto 40px;
    align-items: center;
    gap: var(--space-2);
    padding: 3px var(--space-1);
    font-size: var(--t-xs);
    color: var(--fg-2);
    border-top: 1px solid var(--line-faint);
    border-radius: var(--radius-sm);
  }

  .parts li:first-child {
    border-top-color: transparent;
  }

  .parts li.on {
    background: var(--surface-hover);
  }

  .sw {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }

  .p-k {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .p-v {
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
  }

  .p-pct {
    text-align: right;
    color: var(--fg-3);
  }

  .mem-spark {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .mem-spark svg {
    display: block;
    overflow: visible;
  }

  .mem-spark path,
  .spark path {
    fill: none;
    stroke-width: 1.5;
    stroke-linejoin: round;
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
  }

  .cap {
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  /* ── 지금 표 ── */
  .rows {
    display: flex;
    flex-direction: column;
  }

  .group {
    margin: var(--space-2) 0 2px;
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .row {
    display: grid;
    grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.3fr) minmax(0, 1.3fr) 88px;
    align-items: center;
    gap: var(--space-4);
    width: 100%;
    box-sizing: border-box;
    padding: 5px 6px;
    font: inherit;
    font-size: var(--t-sm);
    color: var(--fg-1);
    text-align: left;
    background: none;
    border: none;
    border-top: 1px solid var(--line-faint);
    border-radius: var(--radius-sm);
  }

  .group + .row,
  .group + .link {
    border-top-color: transparent;
  }

  .row.head {
    padding-block: 0 var(--space-1);
    font-size: var(--t-xs);
    color: var(--fg-3);
    border-top: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
  }

  .row.head > * {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row.link {
    cursor: pointer;
  }

  .row.link:hover {
    background: var(--surface-field);
  }

  .row.link:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .logo {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
  }

  .nm {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .label,
  .proc {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .proc {
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .meter {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  /* `.bar` 는 파일 탐색기 도구 줄이 전역으로 쓴다 */
  .track {
    flex: 1 1 auto;
    min-width: 0;
    height: 6px;
    overflow: hidden;
    background: var(--line-faint);
    border-radius: 3px;
  }

  .track i {
    display: block;
    height: 100%;
    border-radius: 3px;
  }

  .num {
    flex: none;
    min-width: 48px;
    text-align: right;
    font-weight: var(--fw-semibold);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .spark {
    display: block;
    overflow: visible;
  }

  .empty {
    margin: var(--space-2) 0;
    font-size: var(--t-sm);
    color: var(--fg-2);
  }

  /* CPU 카드가 차트 둘 중 넓은 칸 — 좁으면 세로로 쌓는다 */
  @container res-board (max-width: 760px) {
    .charts {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  /* 폰 폭 — 한 줄에 넷이면 이름이 몇 글자 안 남는다. 10분 선을 빼고 이름은 제 줄, 막대 둘은 그 아래 줄 */
  @container res-board (max-width: 480px) {
    .row {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 2px var(--space-3);
    }

    .name {
      grid-column: 1 / -1;
    }

    .num {
      min-width: 40px;
    }

    .spark,
    .row.head > :first-child,
    .row.head > :last-child {
      display: none;
    }
  }
</style>
