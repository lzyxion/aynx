<script lang="ts">
  // 진행 칸(`AlbumPane`) 안의 트랙 보기 — 경로 줄 · 머리(⋯ 트랙 취소 · 다시 열기) · 지시 카드 · 승인 카드 · 관문 블록 · 시도 고르기 · 가사 · 작업 자원 · 보고 카드 · 검토 한 줄 · 결정 줄.
  // 관문 블록(검증 확인 · 덮어쓰기 · 충돌 조정 · 멈춘 아티스트)은 사람이 풀어야 하는 트랙에만 — 다른 곳에 이 조작의 자리가 없다.
  // 가사의 끝 줄은 트랙 표 둘째 줄과 같은 `trackNow`(같은 입력 `rowLines`)라 두 곳의 낱말이 늘 같다. 툴팁은 사람 글뿐(JSON 없음).
  import { tick, untrack, type Snippet } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { TranscriptItem } from "$lib/context";
  import UiIcon from "$lib/UiIcon.svelte";
  import {
    OUTCOME_KEY,
    attemptChipText,
    currentTrackAttempt,
    fileRows,
    clipText,
    formatDuration,
    isReviewer,
    keyText,
    lyricStep,
    shortOid,
    taskActions,
    trackAttempts,
    trackPresentation,
    trackReviewCount,
    trackRows,
    turnList,
    turnRunning,
    type AttemptView,
    type RunDetail,
    type TaskView,
    type WorkerActivity,
  } from "../model";
  import { artistOf } from "../artists";
  import type { ArtistProfile } from "../artist-form";
  import { approvalsByTask } from "../in-tile";
  import { paneBar, paneBrief, paneDiffGate, paneLines, reportReview, rowLines, trackNow, trackVerdict, withNow, type PaneLine } from "../pane-track";
  import { repoInProjectDock } from "$lib/app/orchestration.svelte.js";
  import { orchEscapeAllowed, orchEscapeTargetBlocked } from "../orch-tab";
  import type { TrackOps } from "../board/track-ops.svelte.js";
  import { clock, shortPath } from "../board/format";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import type { ToolbarMenuRow } from "$lib/browser/toolbar-tools";
  import EqBars from "../EqBars.svelte";
  import ArtistAvatar from "./ArtistAvatar.svelte";
  import { createLyricReader } from "./lyric-reader.svelte.js";
  import TrackActions from "./TrackActions.svelte";
  import ArtistCard from "./ArtistCard.svelte";
  import SegTabs from "./SegTabs.svelte";

  const SHOWN_FILES = 5;

  let {
    task,
    detail,
    attemptId,
    activity,
    now,
    visible,
    profiles = [],
    ops,
    asks,
    onback,
    onpick,
    onpermissions,
    onreconcile,
    drift = new Set<string>(),
  }: {
    task: TaskView;
    detail: RunDetail;
    attemptId?: string | null;
    activity: Record<string, WorkerActivity>;
    now: number;
    visible: boolean;
    profiles?: readonly ArtistProfile[];
    ops: TrackOps;
    /** 이 트랙의 대기 승인 카드 */
    asks?: Snippet;
    onback: () => void;
    /** 시도 고르기 — 이 트랙 보기를 그 시도로 */
    onpick: (attemptId: string) => void;
    onpermissions: () => void;
    /** 충돌 트랙 — 통합 ref 조정 보기를 칸에 연다 */
    onreconcile: () => void;
    drift?: Set<string>;
  } = $props();

  const a = $derived(currentTrackAttempt(detail, task.id, attemptId));
  const attempts = $derived(trackAttempts(detail, task.id));
  const row = $derived(trackRows(detail, now).find((r) => r.task.id === task.id));
  const no = $derived(row?.no ?? detail.tasks.findIndex((x) => x.id === task.id) + 1);
  const myAsks = $derived(approvalsByTask(detail).byTask.get(task.id) ?? []);
  const waiting = $derived(myAsks.length > 0);
  const judge = $derived(!!a && (isReviewer(a) || a.kind === "judge"));
  const playing = $derived(!!a && detail.state !== "orphaned" && turnRunning(a));
  const stateWord = $derived(waiting ? t("orch.player.side.approval") : t(trackPresentation(detail, task).key).split(" · ")[0]);
  const profileOf = (x: AttemptView) => (x.roleId ? (profiles.find((p) => p.id === x.roleId) ?? null) : null);
  const nameOf = (x: AttemptView) => profileOf(x)?.name || x.roleName?.trim() || artistOf(x.cli).name;
  const lastTurn = $derived(a && (a.turns ?? []).length > 0 ? a.turns![a.turns!.length - 1] : null);
  const reviews = $derived(trackReviewCount(detail, task));
  const sub = $derived.by(() => {
    if (!a) return [] as { text: string; warn?: boolean }[];
    const parts: { text: string; warn?: boolean }[] = [{ text: profileOf(a)?.name || a.roleName?.trim() || artistOf(a.cli).name }, { text: artistOf(a.cli).name }];
    if (attempts.length > 1) parts.push({ text: t("orch.player.attempt", { n: attempts.length - attempts.findIndex((x) => x.id === a.id) }) });
    if (lastTurn) parts.push({ text: t("orch.turn.no", { n: lastTurn.n }) });
    if (row?.timeMs != null) parts.push({ text: formatDuration(row.timeMs) });
    if ((lastTurn?.denials ?? 0) > 0) parts.push({ text: t("orch.inTile.track.denials", { n: lastTurn!.denials! }), warn: true });
    if (reviews) parts.push({ text: t("orch.inTile.track.reviews", reviews) });
    return parts;
  });

  // ── 타임라인 ──
  let items = $state<TranscriptItem[]>([]);
  let follow = $state(true);
  let scroller = $state<HTMLDivElement | null>(null);
  const reader = createLyricReader({
    get a() { return a; },
    get detail() { return detail; },
    get activity() { return activity; },
    get visible() { return visible; },
    get items() { return items; },
    set items(v) { items = v; },
  });
  const aid = $derived(a?.id ?? "");
  $effect(() => {
    void aid;
    untrack(() => (follow = true));
  });
  const all = $derived(a ? paneLines(items, a, detail.reports ?? [], t) : []);
  // 지금 줄은 트랙의 지금 시도를 볼 때만 — 지난 시도 · 검토자 기록에는 붙이지 않는다
  const isCurrent = $derived(!a || !row?.writer || a.id === row.writer.id);
  const nowLine = $derived(
    row
      ? trackNow(
          {
            detail,
            task,
            row,
            ask: myAsks[0] ?? null,
            lines: rowLines(row.writer, detail.reports ?? [], row.writer ? activity[row.writer.id] : null, t),
            judgeName: row.judge ? nameOf(row.judge) : undefined,
          },
          t,
        )
      : null,
  );
  const shown = $derived(isCurrent && nowLine ? withNow(all, nowLine) : all);
  const brief = $derived(paneBrief(all, task, a?.startedAt ?? null));
  let briefOpen = $state(false);
  $effect(() => {
    void aid;
    untrack(() => (briefOpen = false));
  });
  const briefLong = $derived(!!brief && (brief.text.split("\n").length > 3 || brief.text.length > 220));
  $effect(() => {
    void shown.length;
    void shown[shown.length - 1]?.key;
    void shown[shown.length - 1]?.text;
    if (!untrack(() => follow)) return;
    void tick().then(() => {
      if (scroller && untrack(() => follow)) scroller.scrollTop = scroller.scrollHeight;
    });
  });

  const report = $derived(a ? judge
    ? detail.reports?.find((r) => r.reportId === a.reviewOf?.reportId) ?? null
    : detail.reports?.find((r) => r.attemptId === a.id && !r.late) ?? detail.reports?.find((r) => r.attemptId === a.id) ?? null : null);
  $effect(() => {
    const r = report;
    if (r) untrack(() => ops.ensureFiles(r.taskId, r.reportId));
  });
  const files = $derived.by(() => {
    if (report) {
      const v = ops.files[report.reportId];
      if (!v || v === "loading" || "error" in v) return null;
      return { rows: fileRows(v.files), total: v.fileCount };
    }
    const w = a ? activity[a.id]?.wip : undefined;
    if (!w || w.error) return null;
    return { rows: fileRows(w.files), total: w.fileCount };
  });
  const reportWarn = $derived(!!report && report.outcome !== "success");
  const review = $derived.by(() => {
    const r = reportReview(detail, report?.reportId);
    if (!r) return null;
    const by = detail.attempts?.find((x) => x.id === r.attemptId);
    const reason = (r.summary.split("\n").find((l) => l.trim() !== "") ?? r.findings[0] ?? "").trim();
    return { pass: r.verdict === "pass", who: by ? nameOf(by) : t("orch.actor.reviewer"), reason: clipText(reason, 120).short };
  });
  /** 프로듀서 · 사람이 이미 정한 트랙 — 단추 대신 누가 정했는지 한 줄(뒤집기 단추는 그대로) */
  const verdict = $derived(trackVerdict(detail, task));
  const moreFiles = $derived(files ? Math.max(0, files.total - Math.min(SHOWN_FILES, files.rows.length)) : 0);
  const canDiff = $derived(report ? !!report.commitOid && !!report.baseCommitOid : !!a?.worktree && (files?.rows.length ?? 0) > 0);
  // 독 목록이 바뀌면 다시 본다(`repoInProjectDock` 가 목록을 읽는다)
  let inDock = $state<boolean | null>(null);
  $effect(() => {
    const repo = detail.repo;
    let alive = true;
    void repoInProjectDock(repo).then((v) => alive && (inDock = v));
    return () => {
      alive = false;
    };
  });
  const diffGate = $derived(paneDiffGate(canDiff, inDock));
  const at5 = (ms: number | null | undefined) => (typeof ms === "number" ? clock(ms).slice(0, 5) : "");
  const bar = $derived(paneBar(detail, task, row?.need ?? null));
  const titles = $derived(new Map(detail.tasks.map((x) => [x.id, x.title] as const)));
  let confirmWt = $state<string | null>(null);

  // ── ⋯ 트랙 메뉴 — 사람 Tauri op `orchestration_set_task_state` 하나(MCP 길 없음). 취소는 확인 창, 버전은 메뉴를 연 순간의 판 ──
  const ta = $derived(taskActions(task, detail.state));
  let moreBtn = $state<HTMLButtonElement | null>(null);
  let menuOpen = $state(false);
  const menuRows = $derived<ToolbarMenuRow[]>([
    ...(ta.reopen ? [{ key: "reopen", icon: "undo", label: t("orch.player.task.reopen"), disabled: ops.busy }] : []),
    ...(ta.cancel ? [{ key: "cancel", icon: "close", label: t("orch.player.task.cancel"), danger: true, disabled: ops.busy }] : []),
  ]);
  $effect(() => {
    if (menuRows.length === 0) menuOpen = false;
  });
  function closeMenu(back: boolean): void {
    menuOpen = false;
    if (back) moreBtn?.focus();
  }
  function pickMenu(key: string): void {
    runOnMenu(
      (): { key: "cancel" | "reopen"; task: TaskView } | null => (key === "cancel" || key === "reopen" ? { key, task } : null),
      () => closeMenu(false),
      (x) => (x.key === "reopen" ? ops.setTask(x.task, "todo") : void askCancel(x.task)),
    );
  }
  async function askCancel(tk: TaskView): Promise<void> {
    let go = false;
    try {
      go = await askConfirm(t("orch.player.task.cancel.body", { title: tk.title }), { title: t("orch.player.task.cancel.title"), kind: "warning",
        okLabel: t("orch.player.task.cancel.ok"), cancelLabel: t("orch.player.task.cancel.keep"), danger: true });
    } catch {
      return;
    }
    if (go) ops.setTask(tk, "cancelled");
  }

  // ── 작업 자원(접힌 줄) — 작업 폴더 · 브랜치 · 기준 · 턴 · 시도 정보 ──
  const uid = $props.id();
  let resOpen = $state(false);
  let resTab = $state<"turns" | "info">("turns");
  const turns = $derived(a ? turnList(a, items, now, t) : []);
  const baseOid = $derived(a ? (judge ? (a.reviewOf?.commitOid ?? null) : (a.baseCommit ?? null)) : null);
  const nextTurnHint = $derived(a && !judge && (a.state === "idle" || a.state === "running") && !a.conversationBroken ? (lastTurn?.n ?? 0) + 1 : null);
  // 멈춘 아티스트 카드가 관문에 이미 서면 시도 정보를 두 번 싣지 않는다(작업 폴더 지우기 확인이 둘로 뜬다)
  const infoInGate = $derived(bar.go === "gate" && row?.need === "stuck");
  $effect(() => {
    if (infoInGate) resTab = "turns";
  });

  function diff(): void {
    if (report) ops.viewDiff(report);
    else if (a) ops.viewWipDiff(a);
  }

  function onScroll(): void {
    const el = scroller;
    if (el) follow = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }
  // 보고 카드 · 승인 카드가 늦게 서면 가사 칸이 줄어든다 — 스크롤 사건 없이 끝 줄이 가려지므로 크기가 바뀔 때도 끝으로
  $effect(() => {
    const el = scroller;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (untrack(() => follow)) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  });

  let root = $state<HTMLDivElement | null>(null);
  $effect(() => {
    const el = root;
    if (!el) return;
    untrack(() => {
      const cur = document.activeElement;
      if (!cur || cur === document.body || el.closest("[data-run-board]")?.contains(cur)) el.focus({ preventScroll: true });
    });
  });
  function onkey(e: KeyboardEvent): void {
    if (!orchEscapeAllowed(e, orchEscapeTargetBlocked(e.target))) return;
    e.preventDefault();
    e.stopPropagation();
    onback();
  }
</script>

{#snippet line(l: PaneLine, isNow: boolean, step: number)}
  <li class="ly" class:now={isNow} class:warn={l.warn || (isNow && waiting)} class:ok={l.ok} data-step={step} data-kind={l.kind} data-now={isNow ? "1" : undefined} title={l.full ?? l.text}>
    <span class="at">{l.at === null ? "" : at5(l.at)}</span>
    <span class="tx">{l.text}{#if isNow && playing && !waiting}<span class="eq"><EqBars state={judge ? "reviewing" : "playing"} size={18} /></span>{/if}</span>
  </li>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_static_element_interactions -->
<div class="track" data-pane-track={task.id} tabindex="-1" bind:this={root} onkeydown={onkey}>
  <div class="crumb" data-album-pane-crumb>
    <button type="button" class="back" title={t("orch.artist.back")} aria-label={t("orch.artist.back")} data-album-pane-back onclick={onback}
      ><UiIcon name="chevron-left" size={16} /></button>
    <span class="crumb-album" title={detail.name}>{detail.name}</span>
    <UiIcon name="chevron" size={12} />
    <b>{t("orch.inTile.pane.track", { n: no > 0 ? no : "?" })}</b>
  </div>

  <div class="body">
    <header class="who" data-pane-track-head>
      {#if a}
        <span class="face" class:live={playing} class:judge><ArtistAvatar cli={a.cli} profile={profileOf(a)} size={64} /></span>
      {:else}
        <span class="face none" aria-hidden="true"><UiIcon name="clock" size={26} /></span>
      {/if}
      <div class="who-t">
        <span class="k" class:warn={waiting} data-pane-track-state={waiting ? "approval" : task.state}>{t("orch.player.kicker", { no, state: stateWord })}</span>
        <span class="tt">{task.title}</span>
        <span class="s" data-pane-track-sub>
          {#if sub.length === 0}{task.goal}{/if}
          {#each sub as p, i (i)}{#if i > 0}{" · "}{/if}<span class:warn={p.warn}>{p.text}</span>{/each}
        </span>
      </div>
      {#if menuRows.length > 0}
        <button type="button" class="round" data-pane-track-more aria-haspopup="menu" aria-expanded={menuOpen} aria-label={t("orch.player.more")} title={t("orch.player.more")}
          bind:this={moreBtn} onclick={() => (menuOpen = !menuOpen)}><UiIcon name="more" size={16} /></button>
      {/if}
    </header>

    {#if brief}
      <section class="card brief" data-pane-track-brief>
        <div class="card-h">
          <UiIcon name="orchestra" size={15} /><b>{t("orch.inTile.brief.label")}</b>
          <span class="faint">{t("orch.inTile.brief.from", { artist: a ? nameOf(a) : "" })}{#if brief.at !== null}{" · "}{at5(brief.at)}{/if}</span>
        </div>
        <p class="card-b" class:clamp={!briefOpen} data-pane-track-brief-text>{brief.text}</p>
        {#if briefLong}
          <button type="button" class="link" aria-expanded={briefOpen} data-pane-track-brief-toggle onclick={() => (briefOpen = !briefOpen)}
            >{t(briefOpen ? "orch.inTile.brief.less" : "orch.inTile.brief.more")}</button>
        {/if}
      </section>
    {/if}

    {#if asks}<div class="asks" data-track-asks>{@render asks()}</div>{/if}

    {#if bar.go === "gate"}
      <div class="gate" data-pane-track-gate={row?.need ?? ""}>
        <TrackActions {task} {detail} {titles} busy={ops.busy} {now} {drift} files={ops.files} filesOpen={ops.filesOpen} verifyAsk={ops.verifyAsk} overrideAsk={ops.overrideAsk}
          setTask={ops.setTask} review={ops.review} toggleFiles={ops.toggleFiles} viewDiff={ops.viewDiff} cancelTaskIntegration={ops.cancelTaskIntegration}
          askVerify={ops.askVerify} cancelVerify={ops.cancelVerify} runVerify={ops.runVerify} askOverride={ops.askOverride} cancelOverride={ops.cancelOverride}
          confirmOverride={ops.confirmOverride} taskState={false} attention reviewButtons={false} />
        {#if task.state === "conflict"}
          <button type="button" class="btn out reconcile" data-track-reconcile title={t("orch.hold.reconcile.title")} disabled={ops.busy} onclick={onreconcile}>{t("orch.hold.reconcile")}</button>
        {/if}
        {#if row?.need === "stuck" && a}
          <ArtistCard {a} {detail} {activity} {now} {titles} busy={ops.busy} bind:confirmWt stopAttempt={ops.stopAttempt}
            removeWorktree={(x) => { confirmWt = null; ops.removeWorktree(x); }} editDelegation={() => onpermissions()} viewTranscript={ops.viewTranscript} />
        {/if}
      </div>
    {/if}

    {#if attempts.length > 1}
      <section class="attempts" data-pane-track-attempts={attempts.length}>
        <div class="sect">{t("orch.player.attempts")}<span class="cnt">{t("orch.player.attempts.hint")}</span></div>
        <div class="att-list">
          {#each attempts as x, i (x.id)}
            {@const isJudge = x.kind === "judge" || isReviewer(x)}
            {@const selected = a?.id === x.id}
            <button type="button" class="att" class:selected class:judge={isJudge} data-pane-track-attempt={x.id} aria-pressed={selected} onclick={() => onpick(x.id)}>
              <ArtistAvatar cli={x.cli} profile={profileOf(x)} size={26} dim={!selected && !isJudge && x.state !== "running"} />
              <span class="att-t">
                <strong>{nameOf(x)}{isJudge ? "" : ` · ${t("orch.player.attempt", { n: attempts.length - i })}`}</strong>
                <span>{attemptChipText(x, detail.state, t)}</span>
              </span>
              {#if selected}<span class="viewing">{t("orch.player.viewing")}</span>{/if}
            </button>
          {/each}
        </div>
      </section>
    {/if}

    <div class="timeline" bind:this={scroller} onscroll={onScroll} aria-label={t("orch.artist.lyrics.label")} data-pane-track-lines data-follow={follow ? "1" : "0"}>
      <ol class="lines">
        {#if shown.length === 0}<li class="empty" data-pane-track-empty>{a ? (reader.readErr ?? t("orch.artist.lyrics.empty")) : t("orch.player.noAttempts")}</li>{/if}
        {#each shown as l, i (l.key)}
          {@render line(l, isCurrent && i === shown.length - 1, lyricStep(i, shown.length))}
        {/each}
      </ol>
    </div>

    {#if !report && files && files.rows.length > 0}
      <div class="sect" data-pane-track-files={files.total}>{t("orch.artist.stat.files")}<span class="cnt">{files.total}</span></div>
      <ul class="files">
        {#each files.rows.slice(0, SHOWN_FILES) as f (f.path)}
          <li data-pane-track-file={f.path}>
            <UiIcon name="file" size={15} />
            <span class="p" title={f.path}>{f.path}</span>
            {#if f.binary}<span class="faint">{t("orch.artist.files.binary")}</span>
            {:else if f.adds === null && f.untracked}<span class="faint">{t("orch.artist.files.new")}</span>
            {:else}<span class="add">+{f.adds ?? 0}</span><span class="del">−{f.dels ?? 0}</span>{/if}
          </li>
        {/each}
      </ul>
      {#if moreFiles > 0}<p class="more faint">{t("orch.inTile.track.files.more", { n: moreFiles })}</p>{/if}
    {/if}

    {#if a}
      <section class="res" data-pane-track-res={resOpen ? "open" : "closed"}>
        <button type="button" class="res-head" aria-expanded={resOpen} aria-controls="res-{uid}" data-pane-track-res-toggle onclick={() => (resOpen = !resOpen)}>
          <span class="chev" class:open={resOpen} aria-hidden="true"><UiIcon name="chevron" size={14} /></span>
          <span class="res-title">{t("orch.artist.resources")}</span>
          {#if !resOpen && (a.branch || a.worktree)}<span class="res-sum" title={a.worktree ?? ""}>{a.branch ?? shortPath(a.worktree)}</span>{/if}
        </button>
        {#if resOpen}
          <div class="res-body" id="res-{uid}">
            {#if a.worktree || a.branch || baseOid}
              <dl class="kv" data-pane-track-res-kv>
                {#if a.worktree}<dt>{t("orch.artist.worktree")}</dt><dd class="mono" title={a.worktree}>{shortPath(a.worktree)}</dd>{/if}
                {#if a.branch}<dt>{t("orch.artist.branch")}</dt><dd class="mono">{a.branch}</dd>{/if}
                {#if baseOid}<dt>{t(judge ? "orch.artist.reviewOf" : "orch.artist.base")}</dt><dd class="mono">{shortOid(baseOid)}</dd>{/if}
              </dl>
            {/if}
            {#if !infoInGate}
              <SegTabs tabs={[{ id: "turns", label: turns.length > 0 ? `${t("orch.artist.res.turns")} ${turns.length}` : t("orch.artist.res.turns") }, { id: "info", label: t("orch.artist.res.info") }]}
                bind:value={resTab} label={t("orch.artist.res.tabs")} idBase="res-{uid}" name="track-res" />
            {/if}
            <div class="turns" role={infoInGate ? undefined : "tabpanel"} id="res-{uid}-turns" aria-labelledby={infoInGate ? undefined : `res-${uid}-turns-tab`}
              data-pane-track-turns={turns.length} hidden={resTab !== "turns"}>
              {#if turns.length > 0}
                <ul>
                  {#each turns as r (r.n)}
                    <li class="turn" class:running={r.running} class:bad={r.bad} data-turn-outcome={r.outcome}>
                      {#if r.running}<EqBars state={judge ? "reviewing" : "playing"} size={12} />{:else}<span class="turn-no mono">{r.n}</span>{/if}
                      <span class="turn-text" title={r.prompt}>{t("orch.turn.no", { n: r.n })} · {r.prompt}</span>
                      {#if r.bad}<span class="turn-bad">{r.outcomeText}</span>{/if}
                      <span class="mono faint">{formatDuration(r.durationMs)}</span>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="faint small">{t("orch.artist.turns.none")}</p>
              {/if}
              {#if nextTurnHint !== null}<p class="faint small">{t("orch.artist.turns.hint", { n: nextTurnHint })}</p>{/if}
            </div>
            {#if !infoInGate}
              <div class="info" role="tabpanel" id="res-{uid}-info" aria-labelledby="res-{uid}-info-tab" hidden={resTab !== "info"} data-pane-track-res-info>
                <ArtistCard {a} {detail} {activity} {now} {titles} busy={ops.busy} bind:confirmWt stopAttempt={ops.stopAttempt}
                  removeWorktree={(x) => { confirmWt = null; ops.removeWorktree(x); }} editDelegation={() => onpermissions()} viewTranscript={ops.viewTranscript} />
              </div>
            {/if}
          </div>
        {/if}
      </section>
    {/if}

    {#if report}
      <section class="card report" class:warn={reportWarn} data-pane-track-report={report.outcome}>
        <div class="card-h">
          <UiIcon name={reportWarn ? "warning" : "check"} size={15} />
          <b>{t("orch.inTile.report.head", { outcome: keyText(OUTCOME_KEY, report.outcome, t) })}</b>
          <span class="faint">{at5(report.at)}</span>
          <span class="grow"></span>
          {#if report.commitOid}<span class="mono faint" title={report.commitOid}>{t("orch.inTile.report.commit", { oid: shortOid(report.commitOid) })}</span>{/if}
        </div>
        {#if report.summary.trim()}<p class="card-b full" data-pane-track-report-summary>{report.summary}</p>{/if}
        {#if report.notes?.trim()}<p class="card-b full notes"><b>{t("orch.inTile.report.notes")}</b>{" "}{report.notes}</p>{/if}
        {#if files && files.rows.length > 0}
          <ul class="files in" data-pane-track-files={files.total} aria-label={t("orch.inTile.report.files", { n: files.total })}>
            {#each files.rows.slice(0, SHOWN_FILES) as f (f.path)}
              <li data-pane-track-file={f.path}>
                <UiIcon name="file" size={15} />
                <span class="p" title={f.path}>{f.path}</span>
                {#if f.binary}<span class="faint">{t("orch.artist.files.binary")}</span>
                {:else if f.adds === null && f.untracked}<span class="faint">{t("orch.artist.files.new")}</span>
                {:else}<span class="add">+{f.adds ?? 0}</span><span class="del">−{f.dels ?? 0}</span>{/if}
              </li>
            {/each}
          </ul>
          {#if moreFiles > 0}<p class="more faint">{t("orch.inTile.track.files.more", { n: moreFiles })}</p>{/if}
        {/if}
      </section>
      {#if review}
        <p class="review" class:warn={!review.pass} data-pane-track-review={review.pass ? "pass" : "changes"}>
          <UiIcon name={review.pass ? "check" : "warning"} size={14} /><b>{t(review.pass ? "orch.inTile.review.pass" : "orch.inTile.review.changes", { who: review.who })}</b>
          {#if review.reason}<span class="faint">{` · ${review.reason}`}</span>{/if}
        </p>
      {/if}
    {/if}
  </div>

  <div class="actbar" data-pane-track-bar>
    <button type="button" class="btn tonal" data-pane-track-diff title={t(diffGate.title)} disabled={!diffGate.on} onclick={diff}
      ><UiIcon name="git-compare" size={16} />{t("orch.inTile.track.diff")}</button>
    <span class="grow"></span>
    {#if verdict}
      <span class="cap decided" class:ok={verdict.decision === "accepted"} data-pane-track-decided={`${verdict.decision}-${verdict.by}`}
        >{#if verdict.decision === "accepted"}<UiIcon name="check" size={14} />{/if}{t(`orch.inTile.track.decided.${verdict.decision}.${verdict.by}`, { at: at5(verdict.at) })}</span>
      {#if bar.rejectFlip}
        <button type="button" class="btn out" data-pane-track-reject disabled={ops.busy || !bar.reject} onclick={() => ops.review(task, "reject")}>{t("orch.review.flipReject")}</button>
      {/if}
      {#if bar.acceptFlip}
        <button type="button" class="btn filled" data-pane-track-accept disabled={ops.busy || !bar.accept} onclick={() => ops.review(task, "accept")}
          ><UiIcon name="check" size={16} />{t("orch.review.flipAccept")}</button>
      {/if}
    {:else}
      {#if bar.cap}<span class="cap" data-pane-track-cap>{t(bar.cap)}</span>{/if}
      {#if bar.go === "permissions"}
        <button type="button" class="btn out" data-pane-track-go="permissions" onclick={onpermissions}>{t("orch.perm.title")}</button>
      {/if}
      <button type="button" class="btn out" data-pane-track-reject disabled={ops.busy || !bar.reject}
        onclick={() => ops.review(task, "reject")}>{bar.rejectFlip ? t("orch.review.flipReject") : t("orch.review.reject")}</button>
      <button type="button" class="btn filled" data-pane-track-accept disabled={ops.busy || !bar.accept}
        onclick={() => ops.review(task, "accept")}><UiIcon name="check" size={16} />{bar.acceptFlip ? t("orch.review.flipAccept") : t("orch.review.accept")}</button>
    {/if}
  </div>
</div>

{#if menuOpen && moreBtn}
  <ToolbarMenu label={t("orch.player.more")} rows={menuRows} trigger={moreBtn} align="right" onpick={pickMenu} onclose={closeMenu} />
{/if}

<style>
  .track { flex: 1; min-height: 0; display: flex; flex-direction: column; outline: none; }
  .grow { flex: 1; }
  .faint { color: var(--fg-3); }
  .warn { color: var(--warn); }

  .crumb { flex: none; display: flex; align-items: center; gap: 6px; min-width: 0; padding: 8px 14px 0; font-size: 12.5px; color: var(--fg-2); }
  .crumb b { color: var(--fg-1); font-weight: 600; white-space: nowrap; }
  .crumb-album { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crumb > :global(svg) { flex: none; color: var(--fg-3); }
  .back { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; border-radius: 50%; border: 0; cursor: pointer;
    background: var(--control-bg, var(--surface-hover)); color: var(--fg-1); }
  .back:hover { background: var(--control-bg-hover, var(--surface-hover)); }

  .body { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
  .body > * { flex: none; }

  .who { display: flex; align-items: center; gap: 16px; padding: 14px 20px 0; min-width: 0; }
  .face { display: inline-flex; flex: none; border-radius: 50%; }
  .face.live { box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 16%, transparent); }
  .face.live.judge { box-shadow: 0 0 0 6px color-mix(in srgb, var(--tertiary, var(--accent)) 18%, transparent); }
  .face.none { width: 64px; height: 64px; align-items: center; justify-content: center; color: var(--fg-3); background: var(--control-bg, var(--surface-hover)); }
  .who-t { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .k { font-size: 12px; font-weight: 700; letter-spacing: 1px; color: var(--accent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .k.warn { color: color-mix(in srgb, var(--warn) 70%, var(--fg-1)); }
  .tt { font-size: 21px; font-weight: 900; line-height: 1.25; color: var(--fg-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .s { font-size: 12.5px; color: var(--fg-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .who-t { flex: 1; }
  .round { width: 30px; height: 30px; flex: none; align-self: flex-start; display: flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
    background: var(--control-bg, var(--surface-hover)); color: var(--fg-1); }
  .round:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  .round[aria-expanded="true"] { background: var(--control-sel-bg, var(--accent-soft)); color: var(--control-sel-fg, var(--fg-1)); }

  .attempts { padding: 0 18px; }
  .attempts .sect { padding: 10px 0 6px; }
  .attempts .cnt { font-weight: 500; letter-spacing: 0; }
  .att-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px; }
  .att { display: flex; align-items: center; gap: 9px; min-width: 0; padding: 7px 9px; border: 0; border-radius: 12px; text-align: left; cursor: pointer; font: inherit; color: var(--fg-2);
    background: var(--m3-surface-container, var(--surface-hover)); }
  .att:hover { background: var(--m3-surface-container-high, var(--surface-hover)); }
  .att.selected { background: color-mix(in srgb, var(--accent) 12%, var(--m3-surface-container, transparent)); box-shadow: inset 0 0 0 2px var(--accent); color: var(--fg-1); }
  .att.judge > :global(.avatar) { box-shadow: 0 0 0 2px var(--tertiary, var(--accent)); }
  .att-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; font-size: var(--t-xs); }
  .att-t strong { color: var(--fg-1); font-size: 12.5px; }
  .att-t strong, .att-t span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .viewing { flex: none; font-size: 11px; color: var(--accent); white-space: nowrap; }

  .asks { display: flex; flex-direction: column; gap: 8px; padding: 12px 18px 0; }
  .asks :global(.ask) { margin: 0; }

  .gate { display: flex; flex-direction: column; gap: 10px; margin: 12px 18px 0; padding: 12px 14px; border-radius: 14px;
    background: color-mix(in srgb, var(--warn) 9%, var(--m3-surface-container, var(--bg-panel))); }
  .gate .reconcile { align-self: flex-start; }

  .card { margin: 12px 18px 0; padding: 10px 12px; border-radius: 14px; background: var(--m3-surface-container, var(--surface-hover)); display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .card-h { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; color: var(--fg-2); white-space: nowrap; }
  .card-h b { color: var(--fg-1); }
  .card-h > :global(svg) { flex: none; color: var(--accent); }
  .card-h .faint { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .card-b { margin: 0; font-size: 13px; line-height: 1.5; color: var(--fg-1); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
  .card-b.clamp { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .card-b.notes { color: var(--fg-2); font-size: 12.5px; }
  .link { align-self: flex-start; padding: 0; border: 0; background: none; font: inherit; font-size: 12px; font-weight: 700; color: var(--accent); cursor: pointer; }
  .link:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }
  .card.report { margin-top: 0; }
  .card.report .card-h > :global(svg) { color: var(--ok); }
  .card.report.warn { background: color-mix(in srgb, var(--warn) 12%, var(--m3-surface-container, var(--bg-panel))); }
  .card.report.warn .card-h b, .card.report.warn .card-h > :global(svg) { color: var(--warn); }
  .files.in { padding: 0; }
  .files.in li { padding: 2px 4px; }
  .card .more { padding: 0 8px; }
  .review { display: flex; align-items: center; gap: 6px; min-width: 0; margin: 6px 18px 12px; padding: 0 4px; font-size: 12.5px; white-space: nowrap; }
  .review > :global(svg) { flex: none; color: var(--ok); }
  .review b { color: var(--ok); }
  .review.warn > :global(svg), .review.warn b { color: var(--warn); }
  .review .faint { min-width: 0; overflow: hidden; text-overflow: ellipsis; }

  /* 줄이 많으면 이 칸만 줄어 스크롤한다 — 머리 · 파일 · 단추 줄은 제자리 */
  .body > .timeline { flex: 0 1 auto; min-height: 96px; overflow: auto; padding: 6px 20px 8px; scrollbar-width: thin; }
  .lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 11px; }
  .ly { display: flex; gap: 12px; min-width: 0; line-height: 1.45; font-size: 14px; color: var(--fg-3); }
  .ly .at { flex: 0 0 52px; font-family: var(--font-mono); font-size: 11.5px; color: var(--fg-3); padding-top: 3px; }
  .ly .tx { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* 옛 줄일수록 바탕 쪽으로 섞어 가라앉힌다 */
  .ly[data-step="4"] { font-size: 13.5px; color: color-mix(in srgb, var(--fg-3) 55%, transparent); }
  .ly[data-step="3"] { font-size: 14px; color: color-mix(in srgb, var(--fg-3) 78%, transparent); }
  .ly[data-step="2"] { font-size: 14.5px; color: var(--fg-3); }
  .ly[data-step="1"] { font-size: 15.5px; color: var(--fg-2); }
  .ly[data-step="0"] { font-size: 15.5px; color: var(--fg-1); }
  .ly.ok { color: var(--ok); }
  .ly.warn { color: var(--warn); }
  .ly.now { font-size: 17px; font-weight: 800; color: var(--fg-1); line-height: 1.35; align-items: flex-start; }
  .ly.now.warn { color: var(--warn); }
  .ly.now.ok { color: var(--ok); }
  .ly.now .at { color: var(--accent); padding-top: 4px; }
  .ly.now .tx { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .eq { display: inline-flex; vertical-align: middle; margin-left: 8px; }
  .empty { font-size: var(--t-xs); color: var(--fg-3); }

  .sect { display: flex; align-items: center; gap: 8px; padding: 10px 18px 6px; font-size: 12px; font-weight: 700; color: var(--fg-3); letter-spacing: 0.3px; }
  .sect .cnt { font-weight: 500; }
  .files { list-style: none; margin: 0; padding: 0 18px; display: flex; flex-direction: column; gap: 2px; }
  .files li { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 8px; font-size: 12.5px; min-width: 0; }
  .files li:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  .files li > :global(svg) { flex: none; color: var(--fg-3); }
  .files .p { flex: 1; min-width: 0; font-family: var(--font-mono); font-size: 12px; color: var(--fg-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .add, .del { font-family: var(--font-mono); font-size: 12px; }
  .add { color: var(--ok); }
  .del { color: var(--err); min-width: 32px; text-align: right; }
  .more { margin: 2px 0 0; padding: 0 26px; font-size: var(--t-xs); }

  .res { margin: 10px 18px 12px; border-radius: 12px; background: var(--m3-surface-container-low, var(--bg-panel)); }
  .res-head { width: 100%; display: flex; align-items: center; gap: 8px; min-width: 0; padding: 8px 10px; border: 0; border-radius: 12px; background: transparent; cursor: pointer;
    font: inherit; font-size: 12px; font-weight: 700; color: var(--fg-3); letter-spacing: 0.3px; text-align: left; }
  .res-head:hover { background: var(--control-bg-hover, var(--surface-hover)); color: var(--fg-2); }
  .chev { flex: none; display: inline-flex; color: var(--fg-3); transition: transform 0.12s ease; }
  .chev.open { transform: rotate(90deg); }
  .res-title { flex: none; }
  .res-sum { min-width: 0; font-family: var(--font-mono); font-size: 11.5px; font-weight: 400; letter-spacing: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .res-body { display: flex; flex-direction: column; gap: 10px; padding: 2px 12px 12px 32px; font-size: 12.5px; }
  .kv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 14px; margin: 0; }
  .kv dt { color: var(--fg-3); }
  .kv dd { margin: 0; min-width: 0; color: var(--fg-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mono { font-family: var(--font-mono); font-size: 12px; }
  .small { font-size: var(--t-xs); margin: 4px 0 0; }
  .turns[hidden], .info[hidden] { display: none; }
  .turns ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
  .turn { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--fg-2); }
  .turn.running { color: var(--fg-1); }
  .turn-no { flex: 0 0 18px; color: var(--fg-3); text-align: right; }
  .turn-text { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .turn-bad { flex: none; color: var(--warn); font-size: var(--t-xs); }
  .info { min-width: 0; font-size: var(--t-xs); overflow-wrap: anywhere; }
  @media (prefers-reduced-motion: reduce) {
    .chev { transition: none; }
  }

  .actbar { flex: none; display: flex; align-items: center; gap: 6px; padding: 10px 18px 14px; border-top: 1px solid var(--line); min-width: 0; }
  .cap { min-width: 0; font-size: 12px; color: var(--fg-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cap.decided { display: inline-flex; align-items: center; gap: 4px; font-weight: 700; color: var(--fg-2); }
  .cap.decided.ok { color: var(--ok); }
  .btn { height: 30px; display: inline-flex; align-items: center; gap: 5px; flex: none; padding: 0 14px; border: 0; border-radius: 999px; cursor: pointer;
    font: inherit; font-size: 12.5px; font-weight: 700; white-space: nowrap; }
  .btn:disabled { opacity: 0.42; cursor: default; }
  .btn:focus-visible, .back:focus-visible, .round:focus-visible, .att:focus-visible, .res-head:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }
  .btn.filled { background: var(--accent); color: var(--on-accent, var(--bg-panel)); }
  .btn.tonal { background: var(--m3-secondary-container, var(--accent-soft)); color: var(--m3-on-secondary-container, var(--fg-1)); }
  .btn.out { background: transparent; color: var(--fg-1); box-shadow: inset 0 0 0 1px var(--line-strong, var(--line)); }
  .btn:hover:not(:disabled) { filter: brightness(1.08); }
  .btn.out:hover:not(:disabled) { background: var(--control-bg-hover, var(--surface-hover)); filter: none; }

  @container (max-width: 460px) {
    .cap { display: none; }
  }
</style>
