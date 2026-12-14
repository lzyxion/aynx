<script lang="ts">
  // 진행 칸 — 앨범 하나의 유일한 화면(채팅 타일 `/album` 이 프로듀서 옆에, 알림 · 지난 대화 표식이 새 탭에 연다). 머리 · 칩 줄 · 트랙 표 · 재생 막대(완료 · 중단 때 가운데 ▶| 가 병합).
  // 칸 안 트랙 보기는 `PaneTrack`, 사람이 풀어야 하는 관문(보류 풀기 · 조정 · 이어받기 · 임시 폴더)은 이 칸의 띠에 — 다른 화면이 없다.
  // 알림 포커스(`app/album-tile` `openApprovalNotice`)가 `[data-run-board][data-run-id] [data-worker-approval]` 로 카드를 찾는다 — 뿌리 표지를 지킨다.
  import { untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { listPanes, type PaneSpec } from "$lib/session";
  import { isRemote } from "$lib/ipc";
  import { tabOfPane } from "$lib/app/tabs.svelte.js";
  import { openReportDiff, repoInProjectDock } from "$lib/app/orchestration.svelte.js";
  import { paneTrackAsks } from "$lib/app/album-tile.svelte.js";
  import { adoptWithNewProducer } from "$lib/app/orch-start.svelte.js";
  import { runSummaryOf } from "$lib/app/orch-pulse.svelte.js";
  import { AlbumDiscard, canDiscard } from "$lib/app/album-discard.svelte.js";
  import { leftoverCleanup } from "$lib/app/leftover-cleanup.svelte.js";
  import type { PaneMenuItem } from "$lib/pane/pane-menu";
  import { setPaneTools } from "$lib/pane/pane-tools.svelte.js";
  import { writeClipboard } from "$lib/clipboard";
  import { showNotice } from "$lib/app/notice";
  import { revealItemInDir } from "@tauri-apps/plugin-opener";
  import UiIcon from "$lib/UiIcon.svelte";
  import NotePopover from "$lib/settings/NotePopover.svelte";
  import {
    VERIFY_OUTCOME_KEY,
    clipText,
    currentTrackAttempt,
    formatDuration,
    holdBar,
    integrationChip,
    keyText,
    limitReason,
    mergeCommand,
    mergeRow,
    orchReasonText,
    pauseBand,
    persistBand,
    runActions,
    tempRoleKey,
    tempWhyKey,
    trackRows,
    wantsActivity,
    wantsDrift,
    type AttemptView,
    type ReconcilePreview,
    type WorkerApprovalView,
  } from "../model";
  import { rowLines, trackMark, trackNow } from "../pane-track";
  import { artistOf } from "../artists";
  import { discardTemp, exportBranch, reconcile, reconcilePreview, releaseHold, resumeRun } from "../api";
  import { albumDenyRules, albumModeOf, approvalsByTask, modeWord, withApprovalTone } from "../in-tile";
  import { createArtistLoader } from "../artist-loader.svelte.js";
  import { createBoardLoader } from "../board/board-loader.svelte.js";
  import { createTrackOps } from "../board/track-ops.svelte.js";
  import { shortPath } from "../board/format";
  import WorkerApprovalCard from "./WorkerApprovalCard.svelte";
  import PaneTrack from "./PaneTrack.svelte";
  import AlbumPermissions from "./AlbumPermissions.svelte";
  import MergeDialog from "./MergeDialog.svelte";
  import AlbumHead, { type AlbumMenuItem } from "./AlbumHead.svelte";
  import TrackRow from "./TrackRow.svelte";
  import AlbumTransport from "./AlbumTransport.svelte";
  import CleanupPanel from "../board/CleanupPanel.svelte";
  import ReconcilePanel from "../board/ReconcilePanel.svelte";

  let { pane, visible: shownProp = true }: { pane: PaneSpec; visible?: boolean } = $props();
  // 부모 상자 목록이 다시 지어질 때마다 prop 이 새로 읽힌다 — 값으로 걸러야 구독이 풀렸다 다시 걸리지 않는다
  const visible = $derived(shownProp);

  const runId = $derived(pane.run?.runId ?? null);
  /** 칸 안 트랙 보기 — 탭 경로가 아니라 이 칸의 상태다 */
  let picked = $state<{ taskId: string; attemptId?: string } | null>(null);
  let permOpen = $state(false);
  let mergeOpen = $state(false);
  let recOpen = $state(false);
  let rec = $state<ReconcilePreview | null>(null);
  let recConfirm = $state(false);
  let recReject = $state<string[]>([]);
  $effect(() => {
    void runId;
    untrack(() => {
      picked = null;
      permOpen = false;
      mergeOpen = false;
      recOpen = false;
    });
  });
  // 칸 밖(알림 · 지난 대화 표식)에서 고른 트랙 — 한 번 읽고 지운다
  $effect(() => {
    const ask = paneTrackAsks[pane.id];
    if (!ask) return;
    untrack(() => {
      delete paneTrackAsks[pane.id];
      permOpen = false;
      recOpen = false;
      picked = { ...ask };
    });
  });

  const profiles = createArtistLoader();
  $effect(() => {
    if (visible) return profiles.subscribe();
  });

  const loader = createBoardLoader({
    get runId() {
      return runId;
    },
    get visible() {
      return visible;
    },
    get paneId() {
      return pane.id;
    },
    get detailAttempt() {
      return attemptId;
    },
  });
  const detail = $derived(loader.detail);
  const selectedTask = $derived(picked && detail ? (detail.tasks.find((x) => x.id === picked!.taskId) ?? null) : null);
  const attemptId = $derived(detail && selectedTask ? (currentTrackAttempt(detail, selectedTask.id, picked?.attemptId)?.id ?? null) : null);

  const ops = createTrackOps({
    get detail() {
      return detail;
    },
    reload: () => loader.load(),
    setError: (m) => (loader.error = m),
    openTrack: (taskId) => openTrack(taskId),
  });

  let now = $state(Date.now());

  // 숨은 칸이 다시 보이면 한 번 읽는다
  $effect(() => {
    void runId;
    if (!visible) return;
    untrack(() => {
      loader.forgetSeq();
      if (loader.detail && loader.detail.runId !== runId) loader.detail = null;
      loader.error = null;
      void loader.load();
    });
  });
  $effect(() => {
    if (visible) return loader.subscribe();
  });
  $effect(() => {
    if (!visible || !detail) return;
    void detail.latestSeq;
    untrack(() => {
      void loader.checkDrift();
      void loader.checkActivity();
    });
  });
  $effect(() => {
    const selected = attemptId;
    if (visible && selected) untrack(() => void loader.checkActivity(true));
  });
  // 판정은 불리언으로 — 상세가 다시 올 때마다 돌면 미뤄 둔 읽기(`actLater` — 트랙을 연 때의 바뀐 파일)를 지운다
  const activityWanted = $derived(visible && !!detail && wantsActivity(detail));
  $effect(() => {
    if (!activityWanted) return;
    const id = setInterval(() => void loader.checkActivity(true), 15_000);
    return () => {
      clearInterval(id);
      loader.cancelActivityLater();
    };
  });
  $effect(() => {
    if (!visible || !detail || !wantsDrift(detail)) return;
    const id = setInterval(() => void loader.checkDrift(true), 30_000);
    return () => clearInterval(id);
  });
  $effect(() => {
    if (!visible || !detail || detail.endedAt || detail.state === "orphaned") return;
    now = Date.now();
    const id = setInterval(() => {
      now = Date.now();
      void loader.resyncIfDue(now);
    }, 1000);
    return () => clearInterval(id);
  });
  $effect(() => {
    const d = detail;
    void ops.verifyAsk;
    void ops.overrideAsk;
    ops.checkPins(d);
  });

  function openTrack(taskId: string, attempt?: string | null): void {
    if (!detail) return;
    const a = currentTrackAttempt(detail, taskId, attempt);
    permOpen = false;
    recOpen = false;
    picked = { taskId, ...(a ? { attemptId: a.id } : {}) };
  }

  const tab = $derived(tabOfPane(pane.id));
  /** 같은 탭의 이 앨범 프로듀서 잎 — 모드 낱말은 그 CLI 의 원어 · 재생 막대 ✕ 는 연 잎만 */
  const producerLeaf = $derived(tab ? (listPanes(tab.root).find((x) => x.kind === "producer" && x.producer?.runId === runId)?.producer ?? null) : null);
  const producerCli = $derived(producerLeaf?.cli || null);
  const producerChat = $derived(producerLeaf?.opened ? producerLeaf.chatId : null);
  const live = $derived(!!detail && (detail.state === "running" || detail.state === "paused"));
  const ended = $derived(!!detail && (detail.state === "done" || detail.state === "stopped"));
  const mode = $derived(albumModeOf(detail));
  const modeCli = $derived(producerCli ?? "claude");
  const deny = $derived(albumDenyRules(detail));
  const elapsed = $derived(detail ? formatDuration((detail.endedAt ?? now) - detail.createdAt) : "");
  const asks = $derived(approvalsByTask(detail));
  const askCount = $derived([...asks.byTask.values()].reduce((n, l) => n + l.length, asks.stray.length));
  const rows = $derived(detail ? trackRows(detail, now).map((r) => withApprovalTone(r, asks.byTask.has(r.task.id))) : []);
  const nameOf = (a: AttemptView) => (a.roleId ? profiles.list.find((p) => p.id === a.roleId)?.name : null) || a.roleName?.trim() || artistOf(a.cli).name;
  /** 줄마다 # 그림 · 지금 줄 — 지금 줄은 트랙 보기 가사의 끝과 같은 `trackNow` */
  const looks = $derived(
    detail
      ? rows.map((row) => ({
          mark: trackMark(row, row.task),
          now: trackNow(
            {
              detail: detail!,
              task: row.task,
              row,
              ask: asks.byTask.get(row.task.id)?.[0] ?? null,
              lines: rowLines(row.writer, detail!.reports ?? [], row.writer ? loader.activity[row.writer.id] : null, t),
              judgeName: row.judge ? nameOf(row.judge) : undefined,
            },
            t,
          ),
        }))
      : [],
  );
  const actions = $derived(detail ? runActions(detail.state, detail.coordinatorAttached) : null);
  const pause = $derived(detail ? pauseBand(detail, t) : null);
  const hold = $derived(detail ? holdBar(detail.hold, t) : null);
  const persistWarn = $derived(detail ? persistBand(detail.persist, t) : null);
  const merge = $derived(detail ? mergeRow(detail) : null);
  const limit = $derived(detail ? limitReason(detail, t) : null);
  const headNote = $derived(limit ? { text: limit, warn: true } : askCount > 0 ? { text: t("orch.inTile.pane.note.approval", { n: askCount }), warn: true } : null);
  // [새 프로듀서로 이어받기] — 프로듀서가 끝나 재개가 막혔고, 이 탭에 그 프로듀서 타일이 없을 때만(판정은 서버 `adoptable`)
  const adoptOk = $derived(!!pause && !!actions?.resumeBlocked && !producerLeaf && !isRemote && (runSummaryOf(runId)?.adoptable.restore ?? true));
  const verify = $derived.by(() => {
    const all = Object.values(detail?.lastVerify ?? {});
    return all.length ? all.reduce((a, b) => (b.at > a.at ? b : a)) : null;
  });

  // ── ⋯ 메뉴: 변경 보기 · 브랜치로 내보내기 · 앨범 버리기…(병합한 앨범은 남은 작업 폴더 정리…) — 버리기 · 정리 · 내보내기는 사람만(MCP 길 없음) ──
  const albumDiscard = new AlbumDiscard();
  let inDock = $state<boolean | null>(null);
  $effect(() => {
    const repo = detail?.repo;
    if (!repo) return;
    let alive = true;
    void repoInProjectDock(repo).then((v) => alive && (inDock = v));
    return () => {
      alive = false;
    };
  });
  const integ = $derived(detail ? integrationChip(detail) : null);
  const canDiff = $derived(!!detail?.integration && detail.integration.expectedHead !== detail.integration.baseCommit && inDock === true);
  // 바뀐 것이 없으면 내보낼 것도 없다 — [변경 보기]와 같은 판정(통합 머리 ≠ 기준)
  const canExport = $derived(
    !!detail?.integration && detail.integration.expectedHead !== detail.integration.baseCommit && integ?.exported !== "current" && !ops.busy && detail.state !== "orphaned",
  );
  const discardOk = $derived(!!runId && canDiscard(runSummaryOf(runId)));
  // 병합한 앨범에 폴더가 남았으면(부분 병합에서 빠진 트랙 · 정리를 끈 병합 · 잠김) 팔레트와 같은 정리 창을 이 앨범만으로
  const leftoverOk = $derived.by(() => {
    const s = runId ? runSummaryOf(runId) : null;
    return !!s?.merged && (s.worktreesLeft ?? 0) > 0 && (s.state === "done" || s.state === "stopped");
  });
  const menu = $derived<AlbumMenuItem[]>([
    {
      key: "diff",
      icon: "git-compare",
      label: t("orch.inTile.pane.menu.diff"),
      title: inDock === false ? t("orch.inTile.track.diff.noProject") : t("orch.inTile.pane.menu.diff.title"),
      disabled: !canDiff,
      run: () => void viewChanges(),
    },
    {
      key: "export",
      icon: "git-branch",
      label: t("orch.integration.export"),
      title: detail?.integration ? t("orch.integration.export.title", { branch: detail.integration.exportBranch }) : undefined,
      disabled: !canExport,
      run: () => detail && void ops.act(() => exportBranch(detail!.runId)),
    },
    ...(discardOk
      ? [{ key: "discard", icon: "trash", label: t("orch.discard.menu"), sep: true, danger: true, disabled: albumDiscard.busy, run: () => detail && void albumDiscard.start(detail) }]
      : []),
    ...(leftoverOk
      ? [{ key: "leftover", icon: "trash", label: t("orch.leftover.menu"), title: t("orch.leftover.menu.title"), sep: true, run: () => runId && void leftoverCleanup.open(runId) }]
      : []),
  ]);
  const menuRows = $derived<PaneMenuItem[]>(
    menu.map((m) => ({ action: `tool:album-${m.key}` as const, label: m.label, icon: m.icon, title: m.title, disabled: m.disabled, separator: m.sep })),
  );
  function runMenu(key: string): void {
    menu.find((m) => `album-${m.key}` === key && !m.disabled)?.run();
  }
  $effect(() => setPaneTools(pane.id, { name: () => t("orch.inTile.pane.title"), menu: () => menuRows, run: runMenu }));

  async function viewChanges(): Promise<void> {
    const i = detail?.integration;
    if (!detail || !i) return;
    await openReportDiff(detail.repo, { base: i.baseCommit, tip: i.expectedHead, branch: i.exportBranch });
  }

  const askCli = (a: WorkerApprovalView) => detail?.attempts?.find((x) => x.id === a.attemptId)?.cli ?? "claude";
  const askProfile = (a: WorkerApprovalView) => (a.artist ? (profiles.list.find((p) => p.id === a.artist) ?? null) : null);

  async function copyMerge(branch: string): Promise<void> {
    if (await writeClipboard(mergeCommand(branch))) showNotice(t("orch.integration.merge.hint", { branch }));
  }

  async function openReconcile(): Promise<void> {
    if (!detail) return;
    permOpen = false;
    recOpen = true;
    rec = null;
    recConfirm = false;
    recReject = [];
    try {
      rec = await reconcilePreview(detail.runId);
    } catch (e) {
      recOpen = false;
      loader.error = orchReasonText(String(e), t);
    }
  }
  function doReconcile(how: "revert" | "accept"): void {
    if (!detail) return;
    const id = detail.runId;
    const seen = rec?.currentHead ?? null;
    const rejects = how === "accept" ? [...recReject] : [];
    recOpen = false;
    void ops.act(() => reconcile(id, how, how === "accept" && recConfirm, seen, rejects));
  }
  function toggleRecReject(taskId: string, on: boolean): void {
    recReject = on ? [...recReject.filter((x) => x !== taskId), taskId] : recReject.filter((x) => x !== taskId);
  }

  function pickAttempt(attempt: string): void {
    const a = detail?.attempts?.find((x) => x.id === attempt);
    if (a) openTrack(a.taskId, a.id);
  }
</script>

{#snippet askCards(list: WorkerApprovalView[], flush: boolean)}
  {#each list as a (a.id)}
    <WorkerApprovalCard approval={a} cli={askCli(a)} {mode} profile={askProfile(a)} {flush} busy={ops.busy || !!ops.deciding[a.id]} ondecide={(d) => ops.decideAsk(a, d)} />
  {/each}
{/snippet}

<div class="pane" data-run-board data-album-pane data-run-id={runId ?? ""}>
  {#if loader.missing}
    <p class="empty">{t("orch.board.missing")}</p>
  {:else if !detail}
    <p class="empty">{loader.error ?? t("orch.board.loading")}</p>
  {:else if permOpen && detail.album}
    {#key detail.runId}<AlbumPermissions {detail} oncancel={() => (permOpen = false)} onapplied={() => { permOpen = false; void loader.load(); }} />{/key}
  {:else if recOpen}
    <div class="scroll pad" role="dialog" aria-label={t("orch.hold.reconcile")}>
      <ReconcilePanel {rec} {recReject} bind:recConfirm busy={ops.busy} {toggleRecReject} {doReconcile} oncancel={() => (recOpen = false)} />
    </div>
  {:else if selectedTask}
    {@const pending = asks.byTask.get(selectedTask.id) ?? []}
    <PaneTrack task={selectedTask} {detail} attemptId={picked?.attemptId} activity={loader.activity} {now} {visible} profiles={profiles.list} {ops} drift={loader.drift}
      asks={pending.length > 0 ? trackAsks : undefined} onback={() => (picked = null)} onpick={pickAttempt} onpermissions={() => (permOpen = true)} onreconcile={() => void openReconcile()} />
    {#snippet trackAsks()}{@render askCards(pending, true)}{/snippet}
    {#if loader.error}<p class="error" role="alert">{loader.error}</p>{/if}
  {:else}
    <div class="scroll">
      <div class="head-wrap">
        <AlbumHead {detail} {producerCli} {elapsed} busy={ops.busy} note={headNote} menuItems={menu} permissionsOpen={permOpen}
          onpermissions={() => (permOpen = true)} />
      </div>

      {#if detail.album && live}
        <div class="inh" data-album-inherit={mode}>
          <!-- 상속 모드 칩이 곧 [앨범 권한] 입구다 -->
          <button type="button" class="ichip" data-album-inherit-mode data-album-permissions-open title={t("orch.perm.title")}
            onclick={() => (permOpen = true)}><UiIcon name={mode === "ask" ? "shield-check" : mode === "edits" ? "edit" : "zap"} size={14} />{modeWord(modeCli, mode)}<span
              class="from">{t("orch.inTile.inherit.from")}</span></button>
          {#if deny > 0}<span class="ichip plain" data-album-deny={deny} title={t("orch.inTile.pane.deny.title")}><UiIcon name="shield-off" size={14} />{t("orch.inTile.pane.deny", { n: deny })}</span>{/if}
          {#if detail.verify?.command}<span class="ichip plain" data-album-verify-cmd title={detail.verify.command}><UiIcon name="check" size={14} />{t("orch.inTile.pane.verifyChip", {
                command: clipText(detail.verify.command, 32).short,
              })}</span>{/if}
        </div>
      {/if}

      <div class="bands">
        {@render askCards(asks.stray, true)}
        {#if pause}
          <div class="band" role="status" data-run-pause-band={pause.reason} title={pause.title}>
            <UiIcon name="warning" size={15} /><span class="band-text">{pause.text}</span>
            {#if adoptOk}
              <button type="button" class="btn btn-sm btn-secondary" data-run-pause-action="adopt"
                onclick={() => void adoptWithNewProducer({ runId: detail!.runId, name: detail!.name, repo: detail!.repo, adoptable: runSummaryOf(detail!.runId)?.adoptable ?? null })}
                >{t("orch.home.adopt")}</button>
            {:else if actions?.resume && !actions.resumeBlocked && !hold}
              <button type="button" class="btn btn-sm btn-secondary" data-run-pause-action="resume" disabled={ops.busy}
                onclick={() => void ops.act(() => resumeRun(detail!.runId))}>{t("orch.btn.resume")}</button>
            {/if}
          </div>
        {/if}
        {#if hold && detail.hold}
          <div class="band" role="status" data-run-hold={detail.hold.reason} title={hold.text}>
            <UiIcon name="warning" size={15} /><span class="band-text">{hold.text}</span>
            {#if hold.delegation && detail.album}
              <button type="button" class="btn btn-sm btn-ghost" data-run-action="edit-delegation" onclick={() => (permOpen = true)}>{t("orch.perm.title")}</button>
            {/if}
            {#if hold.release && detail.state !== "orphaned"}
              <button type="button" class="btn btn-sm btn-secondary" data-run-action="release-hold" title={t("orch.hold.release.title")} disabled={ops.busy}
                onclick={() => void ops.act(() => releaseHold(detail!.runId))}>{t("orch.hold.release")}</button>
            {/if}
            {#if hold.reconcile && detail.state !== "orphaned"}
              <button type="button" class="btn btn-sm btn-secondary" data-run-action="reconcile" title={t("orch.hold.reconcile.title")} disabled={ops.busy}
                onclick={() => void openReconcile()}>{t("orch.hold.reconcile")}</button>
            {/if}
          </div>
        {/if}
        {#if persistWarn}<div class="band" role="alert" data-run-persist-failing={persistWarn.reason}><UiIcon name="warning" size={15} /><span class="band-text">{persistWarn.text}</span></div>{/if}
        {#if (detail.tempPending ?? []).length > 0}
          <div class="temp" role="status" data-run-temp-pending>
            <p class="temp-head"><UiIcon name="warning" size={15} /><span><b>{t("orch.temp.title")}.</b> {t("orch.temp.text")}</span></p>
            <ul>
              {#each detail.tempPending ?? [] as p (p.path)}
                <li data-temp-pending={p.path} data-why={p.why}>
                  <span class="tchip">{t(tempRoleKey(p.role))}</span>
                  <span class="mono path" title={p.path}>{shortPath(p.path)}</span>
                  <span class="tchip warn">{t(tempWhyKey(p.why))}</span>
                  <span class="grow"></span>
                  <!-- [열기] 는 메인 PC 의 탐색기라 원격 창에는 없다 -->
                  {#if !isRemote}
                    <button type="button" class="btn btn-sm btn-ghost" data-temp-open onclick={() => void revealItemInDir(p.path).catch(() => {})}>{t("orch.temp.open")}</button>
                  {/if}
                  <button type="button" class="btn btn-sm btn-secondary" data-temp-discard title={t("orch.temp.discard.title")} disabled={ops.busy}
                    onclick={() => void ops.act(() => discardTemp(detail!.runId, p.path))}>{t("orch.temp.discard")}</button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}
        {#if loader.error}<p class="error" role="alert">{loader.error}</p>{/if}
      </div>

      {#if rows.length === 0}
        <p class="empty">{t("orch.track.empty")}</p>
      {:else}
        <div class="table" data-run-tracks>
          <div class="cols" aria-hidden="true">
            <span class="c-no">#</span><span>{t("orch.track.col.track")}</span><span class="c-prog">{t("orch.track.col.progress")}</span>
          </div>
          <ol class="tracks">
            {#each rows as row, i (row.task.id)}
              {@const pending = asks.byTask.get(row.task.id) ?? []}
              <TrackRow {row} now={looks[i].now} mark={looks[i].mark} profiles={profiles.list} ontoggle={() => openTrack(row.task.id)} onartist={pickAttempt}
                below={pending.length > 0 ? rowAsks : undefined} />
              {#snippet rowAsks()}{@render askCards(pending, false)}{/snippet}
            {/each}
          </ol>
        </div>
      {/if}

      {#if ended && verify && detail.verify}
        <div class="verify" data-album-pane-verify={verify.outcome}>
          <span class="st {verify.outcome === 'pass' ? 'done' : 'attention'}">{t("orch.inTile.pane.verify", { outcome: keyText(VERIFY_OUTCOME_KEY, verify.outcome, t) })}</span>
          <span class="mono" title={detail.verify.command}>{clipText(detail.verify.command, 40).short}</span>
          <span class="grow"></span><span class="faint">{formatDuration(verify.durationMs)}</span>
        </div>
      {/if}

    </div>
  {/if}

  <!-- 읽기 전용(orphaned) 앨범은 막대를 두지 않는다. 멈출 · 병합할 것이 없고, 서버가 붙잡지 않은 앨범의 시간 · 종은 맞지 않는다 -->
  {#if detail && detail.state !== "orphaned" && !loader.missing}
    <AlbumTransport {detail} {now} busy={ops.busy} {producerChat} {merge} profiles={profiles.list} act={(fn) => ops.act(fn)}
      onpick={(taskId, attempt) => openTrack(taskId, attempt)} onmerge={() => (mergeOpen = true)} />
  {/if}
  <NotePopover active={visible} />
</div>

{#if mergeOpen && detail}
  <MergeDialog {detail} onclose={() => (mergeOpen = false)} onmerged={() => void loader.load()} oncopy={(branch) => void copyMerge(branch)} />
{/if}
{#if albumDiscard.open && detail}
  <CleanupPanel repo={detail.repo} clean={albumDiscard.clean} bind:cleanWt={albumDiscard.wt} bind:cleanRefs={albumDiscard.refs} bind:cleanBranches={albumDiscard.branches}
    busy={albumDiscard.busy} discard doCleanup={() => void albumDiscard.confirm(() => void loader.load())} oncancel={() => albumDiscard.cancel()} />
{/if}

<style>
  .pane { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; box-sizing: border-box;
    background: var(--tile-inner, var(--bg-panel)); color: var(--fg-1); font-family: var(--font-ui); font-size: var(--t-sm); container-type: inline-size; }
  .pane > :global(.panel) { flex: 1; min-height: 0; overflow: auto; }
  .scroll { flex: 1; min-height: 0; overflow: auto; padding-bottom: 12px; }
  .scroll.pad { padding: 12px 18px; }
  .empty { margin: 12px 18px; color: var(--fg-3); }
  .error { margin: 6px 0 0; padding: 4px 8px; border-radius: var(--radius-sm); background: var(--err-soft); color: var(--fg-1); user-select: text; }
  .grow { flex: 1; }
  .mono { font-family: var(--font-mono); font-size: 12px; }
  .faint { color: var(--fg-3); }

  .head-wrap { padding: 6px 14px 10px 18px; }

  .inh { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 0 18px 10px; }
  .ichip { height: 26px; display: inline-flex; align-items: center; gap: 5px; padding: 0 10px 0 8px; border: 0; border-radius: 999px; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap;
    background: var(--m3-secondary-container, var(--accent-soft)); color: var(--m3-on-secondary-container, var(--fg-1)); cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  .ichip:hover:not(.plain) { filter: brightness(1.08); }
  .ichip .from { font-weight: 400; opacity: 0.7; }
  .ichip.plain { background: var(--control-bg, var(--surface-hover)); color: var(--fg-2); font-weight: 500; cursor: default; }

  .bands { display: flex; flex-direction: column; gap: 8px; padding: 0 18px; }
  .bands:empty { display: none; }
  .bands:not(:empty) { padding-bottom: 8px; }
  .band { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px 6px 12px; border-radius: 999px; font-size: var(--t-sm);
    background: color-mix(in srgb, var(--warn) 16%, var(--m3-surface-container, var(--bg-panel))); border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); }
  .band > :global(svg) { flex: none; color: var(--warn); }
  .band-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .temp { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 14px;
    background: color-mix(in srgb, var(--warn) 12%, var(--m3-surface-container, var(--bg-panel))); }
  .temp-head { display: flex; gap: 8px; margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--fg-1); }
  .temp-head > :global(svg) { flex: none; color: var(--warn); margin-top: 1px; }
  .temp ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
  .temp li { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; }
  .temp .path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg-2); }
  .tchip { flex: none; padding: 0 8px; line-height: 20px; border-radius: 999px; background: var(--control-bg, var(--surface-hover)); color: var(--fg-2); font-size: 11.5px; }
  .tchip.warn { background: var(--warn-soft); color: var(--fg-1); }

  /* 표 머리와 줄(`TrackRow` 의 `.head`)은 같은 격자 — 열 폭을 둘 다에서 바꾼다 */
  .table { padding: 0 8px; }
  .cols { display: grid; grid-template-columns: 28px minmax(0, 1fr) 52px; gap: 12px; padding: 4px 10px 6px; font-size: 11.5px; font-weight: 700;
    color: var(--fg-3); letter-spacing: 0.3px; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
  .c-no { text-align: center; }
  .c-prog { text-align: right; }
  .tracks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }

  /* 상태 칩 — 알약 · 면까지 색(MD3 톤 역할) */
  .st { height: 22px; display: inline-flex; align-items: center; gap: 4px; padding: 0 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; flex: none; }
  .st.attention { background: var(--warn-soft); color: var(--on-warn-soft, var(--fg-1)); }
  .st.done { background: var(--ok-soft); color: var(--on-ok-soft, var(--fg-1)); }

  .verify { display: flex; align-items: center; gap: 8px; margin: 10px 18px 0; padding: 9px 12px; border-radius: 12px; background: var(--control-bg, var(--surface-hover)); font-size: 12.5px; color: var(--fg-2); min-width: 0; }
  .verify .mono { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ichip:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 3px; }

  @container (max-width: 460px) {
    .cols { grid-template-columns: 24px minmax(0, 1fr); }
    .c-prog { display: none; }
    .head-wrap { padding-left: 12px; padding-right: 8px; }
  }
</style>
