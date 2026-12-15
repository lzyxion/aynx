<script lang="ts">
  /**
   * 사용량 화면의 본문 — 에이전트의 토큰과 요금제 한도. 요금은 어디에도 없다(구독제 — 환산하지 않는다).
   * 원격 몫은 센 대화만 든다 — 큰 대화는 사람이 [전체 사용량 읽기] 를 눌러야 센다. 호스트의 한도는 Codex 만(Claude 한도는 이 PC 의 상태줄에서만 온다).
   */
  import { untrack } from "svelte";
  import { usageViewOpen } from "$lib/app/usage-view.svelte.js";
  import {
    loadLimits,
    loadUsage,
    loadUsageSummary,
    pickedUsageDay,
    pickUsageDay,
    setUsageFilter,
    usageFilter,
    usageSummary,
    usageSummaryError,
    usageSummaryLoading,
  } from "$lib/app/agent-usage.svelte.js";
  import { formatTokens } from "$lib/agent-usage";
  import {
    buildHeatmap,
    composition,
    dailyTrend,
    dayDetail,
    foldModels,
    modelColor,
    modelTable,
    monthDay,
    pctText,
    periodLabel,
    periodTokens,
    PERIODS,
    shortModel,
    summaryStrip,
    usageColors,
    type UsagePeriod,
  } from "$lib/usage-board";
  import { donutArcs } from "$lib/chart-geom";
  import UsageLimits from "$lib/console/UsageLimits.svelte";
  import UsageHeatmap from "$lib/console/UsageHeatmap.svelte";
  import UsageTrend from "$lib/console/UsageTrend.svelte";
  import UsageSplit from "$lib/console/UsageSplit.svelte";
  import UsageModels from "$lib/console/UsageModels.svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import HostIcon from "$lib/HostIcon.svelte";
  import { glyphFor, iconRef } from "$lib/host-icons";
  import { aiDisplayName } from "$lib/pane-icons";
  import { stripReason } from "$lib/error-reason";
  import { locale, t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import SourceChips from "$lib/console/SourceChips.svelte";
  import { dashboardSources, pickDashboardSource, refreshDashboardSource } from "$lib/app/dashboard-source.svelte.js";
  import {
    loadRemoteConversations,
    readRemoteUsageFully,
    remoteConversations,
    remoteUsageRead,
    stopRemoteUsageRead,
  } from "$lib/app/remote-conversations.svelte.js";
  import { loadConversations, conversationList } from "$lib/app/agent-sessions.svelte.js";
  import { setUsageSource } from "$lib/app/agent-usage.svelte.js";
  import { liveSessionFor } from "$lib/app/remote-home.svelte.js";
  import { coverageLine, formatBytes, sourceScope, type CoverageLine } from "$lib/dashboard-source";

  const visible = $derived(usageViewOpen());

  let now = $state(Date.now());
  $effect(() => {
    if (!visible) return;
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(id);
  });

  /** 판이 화면에 먼저 열리고 로딩 표시가 그려진 뒤 무거운 조회를 시작한다 — 열림 첫 프레임이 IPC · 파일 스캔과 겹치지 않게 */
  function afterPaint(fn: () => void): () => void {
    let alive = true;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (alive) fn();
      });
    });
    return () => {
      alive = false;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }

  // 칩의 "이 PC · N" 은 대화 목록의 수다
  $effect(() => {
    if (!visible || conversationList() !== null) return;
    return afterPaint(() => void loadConversations());
  });

  const sources = $derived(dashboardSources());
  const scope = $derived(sourceScope(sources.key, sources.chips));
  const hostChips = $derived(
    sources.chips.filter((c) => c.kind === "host" && (sources.key === "all" || c.key === sources.key)),
  );
  /** 바뀌면 요약을 다시 읽는다 */
  const remoteStamp = $derived(
    hostChips
      .map((c) => {
        const r = remoteUsageRead(c.alias ?? "");
        return `${c.alias}:${remoteConversations(c.alias ?? "").readAt ?? 0}:${c.loading}:${r?.doneBytes ?? 0}`;
      })
      .join("|"),
  );
  /** 글자로 비교한다 — 탭이 바뀌어 칩이 다시 지어져도 요약을 다시 읽지 않게 */
  const scopeSig = $derived(JSON.stringify(scope));
  $effect(() => {
    if (!visible) return;
    const sc = JSON.parse(scopeSig) as { local: boolean; hosts: string[] };
    void remoteStamp;
    return afterPaint(() => untrack(() => setUsageSource(sc, true)));
  });
  $effect(() => {
    if (!visible) return;
    return afterPaint(() => untrack(() => refreshDashboardSource()));
  });

  const coverage = $derived(
    (usageSummary()?.remote ?? [])
      .map((cov) => coverageLine(cov, remoteUsageRead(cov.host), liveSessionFor(cov.host) !== null))
      .filter((l): l is CoverageLine => l !== null),
  );

  function coverageText(l: CoverageLine): string {
    const r = remoteUsageRead(l.host);
    switch (l.kind) {
      case "running":
        return t("board.usage.remote.reading", {
          host: l.host,
          done: formatBytes(r?.doneBytes ?? 0),
          total: formatBytes(r?.totalBytes ?? 0),
        });
      case "error":
        return t("board.usage.remote.error", { host: l.host, reason: r?.error ?? "" });
      case "offline":
        return t("board.usage.remote.offline", { host: l.host });
      case "done":
        return t("board.usage.remote.done", { host: l.host, n: l.n });
      case "pendingClaude":
        return t("board.usage.remote.pendingClaude", { host: l.host, n: l.n, size: formatBytes(l.bytes) });
      default:
        return t("board.usage.remote.pending", { host: l.host, n: l.n, size: formatBytes(l.bytes) });
    }
  }

  function readAll(host: string): void {
    void readRemoteUsageFully(host, () => setUsageSource(scope, true));
  }

  let refreshing = $state(false);

  async function refreshUsage(): Promise<void> {
    if (refreshing) return;
    const current = { local: scope.local, hosts: [...scope.hosts] };
    refreshing = true;
    try {
      await Promise.all([
        ...(current.local ? [loadLimits(true), loadUsage()] : []),
        ...current.hosts.map((host) => loadRemoteConversations(host, true)),
      ]);
      await loadUsageSummary();
    } finally {
      refreshing = false;
    }
  }

  const filter = $derived(usageFilter());
  const s = $derived(usageSummary());
  const strip = $derived(s ? summaryStrip(s) : null);
  const heat = $derived(s ? buildHeatmap(s, locale()) : null);
  const selected = $derived(pickedUsageDay() ?? s?.today ?? "");
  const detail = $derived(s && selected ? dayDetail(s, selected) : null);
  const detailColors = $derived(s ? usageColors(s) : new Map<string, string>());
  const OTHER_COLOR = modelColor(null, 0);
  const dayFold = $derived(foldModels(detail?.models ?? []));
  const daySegs = $derived([
    ...dayFold.shown.map((m) => ({ key: m.key, total: m.total, color: detailColors.get(m.key) ?? OTHER_COLOR })),
    ...(dayFold.rest.length > 0 ? [{ key: "__other", total: dayFold.restTotal, color: OTHER_COLOR }] : []),
  ]);
  const dayRestTip = $derived(
    dayFold.rest.map((m) => `${modelName(m.model)} · ${formatTokens(m.total)} · ${pctText(m.share)}`).join("\n"),
  );
  const trend = $derived(s ? dailyTrend(s) : null);
  const comp = $derived(s ? composition(periodTokens(s)) : null);
  const arcs = $derived(comp ? donutArcs(comp.rows) : []);
  const table = $derived(s ? modelTable(s) : []);
  const tableTotal = $derived(table.reduce((n, r) => n + r.total, 0));

  const modelName = (m: string) => (shortModel(m) === "" ? t("board.usage.model.unknown") : shortModel(m));
  const agentName = (a: string) => aiDisplayName(a) ?? a;

  function setAgent(agent: string | null): void {
    setUsageFilter({ agent });
  }

  function setPeriod(period: UsagePeriod): void {
    setUsageFilter({ period });
  }

  const COMP_KEY: Record<string, Key> = {
    cacheRead: "board.usage.tip.cacheRead",
    cacheWrite: "board.usage.tip.cacheWrite",
    output: "board.usage.tip.output",
    input: "board.usage.tip.input",
  };

  /** 한 빛깔(강조색)의 네 밝기 — 모델 빛깔과 갈린다 */
  const DONUT_COLOR: Record<string, string> = {
    cacheRead: "var(--usage-d1)",
    cacheWrite: "var(--usage-d2)",
    output: "var(--usage-d3)",
    input: "var(--usage-d4)",
  };

  const signed = (n: number) => `${n >= 0 ? "+" : ""}${n}%`;
</script>

<div class="usage" data-usage-board>
  <SourceChips chips={sources.chips} current={sources.key} {now} onpick={pickDashboardSource} />

  <UsageLimits
    host={scope.local ? null : (scope.hosts[0] ?? null)}
    mixed={scope.local && scope.hosts.length > 0}
    stamp={remoteConversations(scope.hosts[0] ?? "").readAt ?? 0}
    {refreshing}
    onrefresh={refreshUsage}
  />

  {#each coverage as l (l.host)}
    <p class="quiet remote-line" data-usage-remote={l.host} data-state={l.kind}>
      <span>{coverageText(l)}</span>
      {#if l.kind === "running"}
        <button type="button" class="btn btn-ghost btn-sm" data-usage-remote-stop onclick={() => stopRemoteUsageRead(l.host)}
          >{t("board.usage.remote.stop")}</button
        >
      {:else if l.canRead}
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          data-usage-remote-read
          title={t("board.usage.remote.readAll.title", { host: l.host })}
          onclick={() => readAll(l.host)}>{t("board.usage.remote.readAll")}</button
        >
      {/if}
    </p>
  {/each}
  {#if !scope.local || scope.hosts.length > 0}
    <p class="quiet" data-usage-remote-note>{t("board.usage.remote.subagents")}</p>
  {/if}

  <div class="filters">
    {#if (s?.agents.length ?? 0) > 1}
      <div class="seg" role="group" aria-label={t("board.usage.filter.agent.aria")}>
        <button
          type="button"
          class="seg-btn"
          class:on={filter.agent === null}
          aria-pressed={filter.agent === null}
          data-usage-agent="all"
          onclick={() => setAgent(null)}>{t("board.usage.filter.all")}</button
        >
        {#each s?.agents ?? [] as a (a)}
          <button
            type="button"
            class="seg-btn"
            class:on={filter.agent === a}
            aria-pressed={filter.agent === a}
            data-usage-agent={a}
            onclick={() => setAgent(a)}
          >
            {#if glyphFor(a)}
              <span class="seg-logo" aria-hidden="true"><HostIcon icon={iconRef(a)} size={13} /></span>
            {/if}
            <span>{agentName(a)}</span>
          </button>
        {/each}
      </div>
    {/if}
    <div class="seg" role="group" aria-label={t("board.usage.filter.period.aria")}>
      {#if s !== null && usageSummaryLoading()}
        <span class="filter-busy" role="status" aria-label={t("board.usage.loading")} data-usage-reloading
          ><BusyRing size={13} /></span
        >
      {/if}
      {#each PERIODS as p (p)}
        <button
          type="button"
          class="seg-btn"
          class:on={filter.period === p}
          aria-pressed={filter.period === p}
          data-usage-period={p}
          onclick={() => setPeriod(p)}>{periodLabel(p, t)}</button
        >
      {/each}
    </div>
  </div>

  {#if s === null}
    {#if usageSummaryError()}
      <p class="quiet" data-usage-error>{t("board.usage.error", { e: stripReason(usageSummaryError() ?? "") })}</p>
    {:else}
      <div class="loading-shell" data-usage-loading>
        <div class="loading-bar" role="status" aria-live="polite">
          <BusyRing size={14} />
          <span>{t("board.usage.loading")}</span>
        </div>
        <ul class="strip skel-strip" aria-hidden="true">
          {#each [0, 1, 2, 3, 4] as i (i)}
            <li>
              <span class="skel skel-k"></span>
              <span class="skel skel-v"></span>
              <span class="skel skel-sub"></span>
            </li>
          {/each}
        </ul>
        <div class="pair" aria-hidden="true">
          <div class="card skel-card">
            <span class="skel skel-h"></span>
            <span class="skel skel-box"></span>
          </div>
          <div class="card skel-card">
            <span class="skel skel-h"></span>
            <span class="skel skel-box"></span>
          </div>
        </div>
      </div>
    {/if}
  {:else if strip}
    <ul class="strip" data-usage-strip>
      <li data-cell="today">
        <span class="k">{t("board.usage.strip.today")}</span>
        <span class="v">{formatTokens(strip.today)}</span>
        <span class="sub"
          >{strip.todayDelta === null
            ? t("board.usage.strip.today.nodelta")
            : t("board.usage.strip.today.delta", { n: s.priorDays, d: signed(strip.todayDelta) })}</span
        >
      </li>
      <li data-cell="total">
        <span class="k">{t("board.usage.strip.total")}</span>
        <span class="v">{formatTokens(strip.periodTotal)}</span>
        <span class="sub">{t("board.usage.strip.total.avg", { n: formatTokens(strip.dailyAvg) })}</span>
      </li>
      <li data-cell="active">
        <span class="k">{t("board.usage.strip.active")}</span>
        <span class="v">{t("board.usage.strip.days", { n: strip.activeDays })}</span>
        <span class="sub">{t("board.usage.strip.active.of", { n: strip.recordedDays })}</span>
      </li>
      <li data-cell="streak">
        <span class="k">{t("board.usage.strip.streak")}</span>
        <span class="v">{t("board.usage.strip.days", { n: strip.streak })}</span>
        <span class="sub">{t("board.usage.strip.streak.sub", { n: s.daily.length })}</span>
      </li>
      <li data-cell="busiest">
        <span class="k">{t("board.usage.strip.busiest")}</span>
        <span class="v">{strip.busiest ? formatTokens(strip.busiest.total) : "—"}</span>
        <span class="sub">{strip.busiest ? monthDay(strip.busiest.date, locale()) : ""}</span>
      </li>
    </ul>

    {#if strip.periodTotal === 0 && s.firstDay === null}
      <p class="quiet" data-usage-nodata>{t("board.usage.nodata")}</p>
    {/if}

    <div class="pair">
      <section class="card" aria-labelledby="usage-heat-h">
        <h2 class="c-head" id="usage-heat-h">
          {t("board.usage.heat.heading")}
          {#if heat}<span class="c-aside" data-heat-months>{heat.months.join(" · ")}</span>{/if}
        </h2>
        {#if heat}
          <UsageHeatmap {heat} {selected} onpick={(d) => pickUsageDay(d === s.today ? null : d)} />
        {/if}
      </section>

      <section class="card" aria-labelledby="usage-day-h" data-usage-day={detail?.date ?? ""}>
        <h2 class="c-head" id="usage-day-h">
          {detail?.date === s.today ? t("board.usage.day.today") : monthDay(detail?.date ?? s.today, locale())}
          <span class="c-total">{formatTokens(detail?.total ?? 0)}</span>
        </h2>
        {#if !detail || detail.total === 0}
          <p class="quiet">{t("board.usage.day.empty")}</p>
        {:else}
          <ul class="agents">
            {#each detail.agents as a (a.agent)}
              <li data-day-agent={a.agent}>
                <span class="logo" aria-hidden="true"><HostIcon icon={iconRef(a.agent)} size={14} /></span>
                <span class="a-name">{agentName(a.agent)}</span>
                <span class="num v">{formatTokens(a.total)}</span>
                <span class="num dim">{pctText(a.share)}</span>
              </li>
            {/each}
          </ul>
          <UsageSplit segs={daySegs} label={t("board.usage.day.mix.aria")} data-day-mix />
          <ul class="rows">
            {#each dayFold.shown as m (m.key)}
              <li data-day-model={m.model}>
                <span class="sw" style:background={detailColors.get(m.key)}></span>
                <span class="m-name">{modelName(m.model)}</span>
                <span class="num v">{formatTokens(m.total)}</span>
                <span class="num dim">{pctText(m.share)}</span>
              </li>
            {/each}
            {#if dayFold.rest.length > 0}
              <li class="more" data-day-model-more title={dayRestTip}>
                <span class="sw" style:background={OTHER_COLOR}></span>
                <span class="m-name">{t("board.usage.fold.other", { n: dayFold.rest.length })}</span>
                <span class="num v">{formatTokens(dayFold.restTotal)}</span>
                <span class="num dim">{pctText(dayFold.restShare)}</span>
              </li>
            {/if}
          </ul>
        {/if}
      </section>
    </div>

    <div class="pair">
      <section class="card" aria-labelledby="usage-trend-h">
        <h2 class="c-head" id="usage-trend-h">
          {t("board.usage.trend.heading", { period: periodLabel(filter.period, t) })}
          {#if trend && trend.total > 0}
            <span class="c-note" data-trend-avg-text>{t("board.usage.strip.total.avg", { n: formatTokens(trend.avg) })}</span>
          {/if}
          <span class="c-total">{formatTokens(trend?.total ?? 0)}</span>
        </h2>
        {#if trend && trend.total > 0}
          <UsageTrend {trend} today={s.today} />
        {:else}
          <p class="quiet">{t("board.usage.nodata")}</p>
        {/if}
      </section>

      <section class="card" aria-labelledby="usage-comp-h" data-usage-comp>
        <h2 class="c-head" id="usage-comp-h">
          {t("board.usage.comp.heading")}
          <span class="c-total">{formatTokens(comp?.total ?? 0)}</span>
        </h2>
        {#if comp}
          <div class="donut-row">
            <div class="donut" data-usage-donut>
              <svg viewBox="-1 -1 2 2" role="img" aria-label={t("board.usage.comp.heading")}>
                {#if arcs.length === 0}
                  <circle class="d-empty" r="0.8" />
                {/if}
                {#each arcs as a (a.key)}
                  <circle
                    class="d-arc"
                    r="0.8"
                    pathLength="100"
                    stroke-dasharray="{a.len} {100 - a.len}"
                    stroke-dashoffset={-a.offset}
                    style:stroke={DONUT_COLOR[a.key]}
                    data-donut-arc={a.key}
                  />
                {/each}
              </svg>
              <div class="d-center">
                <span class="d-v num" data-comp-hit>{comp.hitRate === null ? "—" : pctText(comp.hitRate)}</span>
                <span class="d-k">{t("board.usage.comp.hit")}</span>
              </div>
            </div>
            <ul class="comp">
              {#each comp.rows as r (r.key)}
                <li data-comp-row={r.key}>
                  <span class="sw d-sw" style:background={DONUT_COLOR[r.key]}></span>
                  <span class="k">{t(COMP_KEY[r.key])}</span>
                  <span class="num v">{formatTokens(r.total)}</span>
                  <span class="num dim">{pctText(r.share)}</span>
                </li>
              {/each}
              <li class="reuse">
                <span class="k">{t("board.usage.comp.reuse")}</span>
                <span class="num v" data-comp-reuse>
                  {comp.reuse === null
                    ? t("board.usage.comp.reuse.none")
                    : t("board.usage.comp.reuse.times", {
                        n: comp.reuse >= 10 ? Math.round(comp.reuse) : Math.round(comp.reuse * 10) / 10,
                      })}
                </span>
              </li>
            </ul>
          </div>
        {/if}
      </section>
    </div>

    <section class="card" aria-labelledby="usage-models-h" data-usage-models>
      <h2 class="c-head" id="usage-models-h">
        {t("board.usage.table.heading", { period: periodLabel(filter.period, t) })}
        <span class="c-total">{formatTokens(tableTotal)}</span>
      </h2>
      {#if table.length === 0}
        <p class="quiet">{t("board.usage.nodata")}</p>
      {:else}
        <UsageModels rows={table} />
      {/if}
    </section>

    {#if s.agents.includes("claude")}
      <p class="quiet foot" data-usage-retention>{t("board.usage.retention")}</p>
    {/if}
  {/if}
</div>

<style>
  .usage {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4) 0 var(--space-6);
    font-family: var(--font-ui);
    color: var(--fg-1);
  }

  .remote-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  /* ── 거르개 ── */
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .seg {
    display: inline-flex;
    gap: var(--space-1);
    margin-left: auto;
  }

  .seg:first-child {
    margin-left: 0;
  }

  .seg-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .seg-logo {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 13px;
    height: 13px;
    line-height: 0;
  }

  .seg-btn:hover {
    color: var(--fg-1);
  }

  .seg-btn.on {
    color: var(--fg-1);
    background: var(--surface-hover);
  }

  .seg-btn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .filter-busy {
    display: inline-flex;
    align-items: center;
    padding: 0 var(--space-1);
    color: var(--fg-3);
  }

  /* ── 초기 로딩 스켈레톤 ── */
  .loading-shell {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .loading-bar {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .skel {
    display: block;
    border-radius: var(--radius-sm);
    background: linear-gradient(
      90deg,
      var(--surface-hover) 0%,
      color-mix(in srgb, var(--line-strong) 45%, var(--surface-hover)) 50%,
      var(--surface-hover) 100%
    );
    background-size: 200% 100%;
    /* 초당 30번 — 다른 스피너와 같은 박자(app/anim-clock.ts) */
    animation: usage-skel 1.2s steps(36) infinite;
  }

  .skel-strip li {
    gap: 6px;
  }

  .skel-k {
    width: 44%;
    height: 11px;
  }

  .skel-v {
    width: 68%;
    height: 18px;
  }

  .skel-sub {
    width: 56%;
    height: 11px;
  }

  .skel-card {
    min-height: 188px;
  }

  .skel-h {
    width: 34%;
    height: 14px;
  }

  .skel-box {
    flex: 1;
    min-height: 120px;
  }

  @keyframes usage-skel {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -100% 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .skel {
      animation: none;
      background: var(--surface-hover);
    }
  }

  /* ── 요약 띠 ── */
  .strip {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .strip li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: var(--space-3) var(--space-4);
    box-shadow: -1px 0 0 var(--line);
  }

  .strip .k {
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .strip .v {
    font-size: var(--t-md);
    font-weight: var(--fw-semibold);
    font-variant-numeric: tabular-nums;
  }

  .strip .sub {
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  /* ── 카드 두 장 줄 ── */
  .pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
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
  }

  /* 카드의 합 — 네 카드가 같은 크기 */
  .c-total {
    margin-left: auto;
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .c-aside {
    margin-left: auto;
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    color: var(--fg-3);
  }

  .c-note {
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    color: var(--fg-2);
    font-variant-numeric: tabular-nums;
  }

  .quiet {
    margin: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .num {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .dim {
    color: var(--fg-3);
  }

  .sw {
    display: inline-block;
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }

  /* ── 고른 날 ── */
  .agents {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .agents li {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
  }

  .agents .v {
    margin-left: var(--space-1);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
  }

  .logo {
    display: inline-flex;
    margin-right: 2px;
    line-height: 0;
  }

  .a-name,
  .m-name {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .rows,
  .comp {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .rows li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto 40px;
    align-items: center;
    gap: var(--space-2);
    padding: 3px 0;
    font-size: var(--t-xs);
    border-top: 1px solid var(--line-faint);
  }

  .rows li:first-child {
    border-top: none;
  }

  .rows .v,
  .comp .v {
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
  }

  .rows .dim,
  .comp .dim {
    text-align: right;
  }

  .rows .more {
    color: var(--fg-2);
    cursor: default;
  }

  .rows .more .v {
    color: var(--fg-2);
  }

  /* ── 토큰 구성(도넛) ── 강조색 하나를 카드 면과 섞은 네 밝기 */
  .donut-row {
    --usage-d1: var(--control-on-bg);
    --usage-d2: color-mix(in srgb, var(--control-on-bg) 70%, var(--surface-raised-solid));
    --usage-d3: color-mix(in srgb, var(--control-on-bg) 50%, var(--surface-raised-solid));
    --usage-d4: color-mix(in srgb, var(--control-on-bg) 34%, var(--surface-raised-solid));
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3) var(--space-5);
  }

  .donut {
    position: relative;
    flex: none;
    width: 128px;
    height: 128px;
  }

  .donut svg {
    display: block;
    width: 100%;
    height: 100%;
    transform: rotate(-90deg);
  }

  .d-arc,
  .d-empty {
    fill: none;
    stroke-width: 0.3;
  }

  .d-empty {
    stroke: var(--line);
  }

  .d-center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
  }

  .d-v {
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
    line-height: 1;
  }

  .d-k {
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .comp {
    flex: 1 1 200px;
    min-width: 0;
    gap: var(--space-1);
    font-size: var(--t-xs);
  }

  .comp li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto 40px;
    align-items: center;
    gap: var(--space-2);
  }

  .comp .k {
    color: var(--fg-2);
  }

  .comp .reuse {
    grid-template-columns: minmax(0, 1fr) auto;
    margin-top: var(--space-1);
    padding-top: var(--space-2);
    border-top: 1px solid var(--line);
  }
</style>
