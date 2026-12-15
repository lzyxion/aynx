<script module lang="ts">
  import type { ToolbarMenuRow } from "$lib/browser/toolbar-tools";

  export type AlbumMenuItem = ToolbarMenuRow & { run: () => void };
</script>

<script lang="ts">
  // 진행 칸 머리에서 조율을 제어한다. 중단은 스웜 전체, 끊기는 같은 탭에서 실행 중인 조정자의 응답에만 적용한다.
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { interruptProducer, producerLiveOf } from "$lib/app/producer-chat.svelte.js";
  import { quietRunEnded } from "$lib/app/orch-notice-quiet";
  import { pauseRun, resumeRun, stopRun } from "../api";
  import { mergeControl } from "./swarm-controls";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import {
    RUN_STATE_KEY,
    shownRunState,
    keyText,
    shortOid,
    formatDuration,
    runActions,
    integrationChip,
    detailStatusIcon,
    mergedEnd,
    trackCountText,
    type RunDetail,
  } from "$lib/orchestration/model";
  import StatusIcon from "../StatusIcon.svelte";
  import { shortPath } from "../board/format";
  import ArtistAvatar from "./ArtistAvatar.svelte";
  import { albumFaces, albumMembers } from "./album-faces";
  import UiIcon from "$lib/UiIcon.svelte";
  import { invoke } from "$lib/ipc";
  import { albumPermissionFailureKey } from "../album-permissions";
  import type { ArtistProfile } from "../artist-form";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import { runOnMenu } from "$lib/browser/menu-runner";

  let {
    detail,
    producerCli,
    elapsed,
    busy,
    onpermissions,
    profiles,
    producerChat,
    act,
    onmerge,
    note = null,
    menuItems,
  }: {
    detail: RunDetail;
    producerCli: string | null;
    elapsed: string;
    busy: boolean;
    onpermissions: () => void;
    profiles: readonly ArtistProfile[];
    producerChat: string | null;
    act: (fn: () => Promise<unknown>) => Promise<void>;
    onmerge: () => void;
    /** 상태 낱말 뒤 한 마디 — 승인 대기 수 · 닿은 한도 */
    note?: { text: string; warn: boolean } | null;
    menuItems: readonly AlbumMenuItem[];
  } = $props();

  let moreBtn = $state<HTMLButtonElement | null>(null);
  let menuOpen = $state(false);
  function pick(key: string): void {
    runOnMenu(() => menuItems.find((m) => m.key === key)?.run, () => (menuOpen = false), (fn) => fn());
  }
  function closeMenu(back: boolean): void {
    menuOpen = false;
    if (back) moreBtn?.focus();
  }

  const artists = $derived(albumMembers(detail, profiles));
  let renaming = $state(false);
  let name = $state("");
  let savingName = $state(false);
  let renameError = $state<string | null>(null);
  async function rename() {
    if (savingName || !name.trim() || [...name.trim()].length > 80) return;
    savingName = true; renameError = null;
    try { await invoke("orchestration_rename_album", { runId: detail.runId, name: name.trim() }); renaming = false; }
    catch (e) { renameError = t(albumPermissionFailureKey(e)); }
    finally { savingName = false; }
  }
  const integ = $derived(integrationChip(detail));
  const accepted = $derived(detail.tasks.filter((x) => x.state === "accepted").length);
  // 중단 후에 일부만 병합한 경우에도 병합 결과를 보여 준다.
  const merged = $derived(mergedEnd(detail));
  const ok = $derived(detail.state === "done" || !!merged);
  const status = $derived(detailStatusIcon(detail));
  const stateIcon = $derived(merged ? "done" : detail.state === "running" && status === "idle" ? "playing" : status);
  const stateWord = $derived(
    merged
      ? t(merged.auto ? "orch.bar.done.mergedAuto" : "orch.bar.done.merged", { branch: merged.target })
      : keyText(RUN_STATE_KEY, shownRunState(detail.state, detail.previousState), t),
  );
  const faces = $derived(albumFaces(artists, producerCli));
  const live = $derived(detail.state === "running" || detail.state === "paused");
  const actions = $derived(runActions(detail.state, detail.coordinatorAttached));
  const merge = $derived(mergeControl(detail, t));
  const canInterrupt = $derived(live && !!producerChat && producerLiveOf(producerChat)?.state.status === "running");
  const stoppedBy = $derived(detail.state === "stopped" && !merged ? detail.log?.find((e) => e.action === "human_stopped") : null);

  async function stop(): Promise<void> {
    const id = detail.runId;
    let go = false;
    try {
      go = await askConfirm(t("orch.stop.text"), { title: t("orch.stop.title"), kind: "warning", okLabel: t("orch.stop.ok"), cancelLabel: t("orch.stop.cancel"), danger: true });
    } catch {
      return;
    }
    if (!go) return;
    // 사람이 방금 누른 ■ — 멈춤이 서며 오는 끝 사건은 토스트로 띄우지 않는다(진행 칸 머리를 가린다 · 알림 센터에는 남는다)
    quietRunEnded(id);
    await act(() => stopRun(id));
  }
</script>

<header class="album-head" data-album-head data-run-state-word={detail.state} data-album-merged={merged ? "1" : undefined}>
  <div class="cover" class:ok data-faces={faces.length} aria-hidden="true">
    {#each faces as a, i (a.id)}
      <span class="face" data-i={i}><ArtistAvatar cli={a.cli} profile={a.profile} size={faces.length === 1 ? 40 : i === 0 ? 30 : 23} ring /></span>
    {:else}
      <span class="cover-empty"></span>
    {/each}
  </div>

  <div class="title-block">
    <div class="kicker" class:ok class:warn={note?.warn}>
      <span class="state-word" title={stoppedBy ? t("orch.bar.stopped.byHuman", { time: formatDuration(stoppedBy.at - detail.createdAt) }) : note ? `${stateWord} · ${note.text}` : stateWord} data-run-state data-run-state-icon={stateIcon}
        >{#if stateIcon !== "idle"}<StatusIcon icon={stateIcon} />{/if}{t("orch.album.kicker", { state: stateWord })}{#if note}<span
            class="note" data-album-note title={note.text}>{` · ${note.text}`}</span>{/if}</span
      >
    </div>
    {#if renaming}
      <form class="rename" onsubmit={(e) => { e.preventDefault(); void rename(); }}>
        <input class="field" aria-label={t("orch.new.rename")} data-album-name-input bind:value={name} maxlength="80" disabled={savingName} />
        <button class="btn btn-secondary" type="submit" data-album-name-save disabled={savingName || !name.trim()}>{t("orch.new.renameSave")}</button>
        <button class="btn btn-ghost" type="button" disabled={savingName} onclick={() => (renaming = false)}>{t("orch.new.renameCancel")}</button>
      </form>
    {:else}<h2 class="name" title={detail.name}><button class="rename-title" type="button" data-album-rename aria-label={`${t("orch.new.rename")}: ${detail.name}`} title={t("orch.new.rename")} disabled={busy} onclick={() => { name = detail.name; renaming = true; }}><span class="title-text">{detail.name}</span><span class="rename-icon"><UiIcon name="edit" size={15} /></span></button></h2>{/if}
    {#if renameError}<p role="alert">{renameError}</p>{/if}
  </div>

  <div class="info">
    <!-- 항목마다 앞 구분점을 함께 묶는다 — 줄이 바뀌어도 점이 앞 줄 끝에 외톨이로 남지 않는다 -->
    <div class="meta">
      <span class="repo" title={detail.repo}><UiIcon name="folder" size={13} />{shortPath(detail.repo)}</span>
      <span class="item"><span class="dot" aria-hidden="true">•</span><span data-album-tracks={detail.tasks.length}>{trackCountText(detail.tasks.length, t)}</span></span>
      <span class="item"><span class="dot" aria-hidden="true">•</span><span data-album-accepted={accepted}>{t("orch.album.accepted", { n: accepted })}</span></span>
      {#if integ && detail.integration}
        {@const ip = t("orch.album.integration", { oid: "\u0000", n: integ.integrated }).split("\u0000")}
        <span class="item"><span class="dot" aria-hidden="true">•</span><span data-integration-head={detail.integration.expectedHead}
          title={`${t("orch.album.integration.count", { n: integ.integrated })} · ${t("orch.integration.chip.title", {
            ref: detail.integration.workRef,
            base: `${detail.integration.baseBranch ?? t("orch.start.base.detached")} · ${shortOid(detail.integration.baseCommit)}`,
          })}`}>{ip[0]}<span class="mono">{shortOid(integ.head)}</span>{ip[1] ?? ""}</span></span>
      {/if}
      {#if elapsed}
        <span class="item"><span class="dot" aria-hidden="true">•</span><span data-album-elapsed title={`${t("orch.bar.time")} · ${formatDuration(detail.coordinationDeadlineAt - detail.createdAt)}`}>{elapsed}</span></span>
      {/if}
    </div>
    <!-- 사람이 알아야 할 표지라 접지 않는다 -->
    {#if detail.gen > 1 && !detail.coordinatorAttached}
      <span class="chip faint old" title={t("orch.gen.old.title")} data-run-old-coordinator>{t("orch.gen.old")}</span>
    {/if}
  </div>

  <div class="actions" data-swarm-controls>
    {#if live}
      <button type="button" class="round stop" data-orch-bar-action="stop" aria-label={t("orch.bar.stop")} title={t("orch.bar.stop")}
        disabled={busy || !actions.stop} onclick={() => void stop()}><UiIcon name="stop" size={14} /></button>
      {#if actions.resume}
        <button type="button" class="round main" data-orch-bar-action="resume" aria-label={t("orch.btn.resume")}
          title={actions.resumeBlocked ? t("orch.btn.resume.noCoordinator") : t("orch.btn.resume")} disabled={busy || actions.resumeBlocked}
          onclick={() => void act(() => resumeRun(detail.runId))}><UiIcon name="play" size={18} filled /></button>
      {:else}
        <button type="button" class="round main" data-orch-bar-action="pause" aria-label={t("orch.btn.pause")} title={t("orch.btn.pause")}
          disabled={busy || !actions.pause} onclick={() => void act(() => pauseRun(detail.runId))}><UiIcon name="pause" size={18} filled /></button>
      {/if}
    {/if}
    {#if merge}
      <button type="button" class="pill" class:primary={merge.enabled} class:merged={!!merged} data-orch-bar-action="merge" data-run-action="merge"
        data-merge-state={merge.state} aria-label={merge.label} title={merge.hint ? `${merge.label} · ${merge.hint}` : merge.label}
        disabled={busy || !merge.enabled} onclick={onmerge}>
        <UiIcon name={merged ? "check" : "skip-next"} size={15} filled={!merged} /><span>{merge.label}</span>
      </button>
    {/if}
    {#if canInterrupt}
      <button type="button" class="round" data-orch-bar-action="interrupt" aria-label={t("orch.bar.interrupt")} title={t("orch.bar.interrupt")}
        disabled={busy} onclick={() => producerChat && void interruptProducer(producerChat, false)}><UiIcon name="close" size={14} /></button>
    {/if}
    {#if detail.album && live}
      <button type="button" class="round" data-album-permissions-open title={t("orch.perm.title")} aria-label={t("orch.perm.title")}
        onclick={onpermissions}><UiIcon name="shield-check" size={16} /></button>
    {/if}
    <button type="button" class="round" data-album-more data-album-menu aria-label={t("orch.album.more")} title={t("orch.album.more")} aria-haspopup="menu"
      aria-expanded={menuOpen} bind:this={moreBtn} onclick={() => (menuOpen = !menuOpen)}>
      <UiIcon name="more" size={16} />
    </button>
  </div>
  {#if merge?.hint && detail.state === "done" && !merged}
    <span class="merge-hint" class:warn={merge.state !== "nothing"} data-merge-hint>{merge.hint}</span>
  {/if}
</header>

{#if menuOpen && moreBtn}
  <ToolbarMenu label={t("orch.album.more")} rows={menuItems} trigger={moreBtn} align="right" onpick={pick} onclose={closeMenu} />
{/if}

<style>
  .rename { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .rename .btn { height: var(--field-height); }
  .field { box-sizing: border-box; height: var(--field-height); background: var(--field-bg); color: var(--fg-1); border: 1px solid transparent; border-radius: var(--field-radius); box-shadow: var(--glass-ctl-edge, none); outline: none; font: inherit; padding: 0 var(--space-3); min-width: 0; }
  .field:hover:not(:disabled, :focus) { background: var(--control-bg-hover); }
  .field:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .rename-title { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; font: inherit; color: inherit; background: transparent; border: 0; border-radius: var(--radius-md); padding: 0; cursor: text; text-align: left; }
  .title-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rename-icon { display: inline-flex; flex: 0 0 auto; color: var(--fg-3); opacity: 0; transition: opacity 120ms; }
  .rename-title:hover .rename-icon, .rename-title:focus-visible .rename-icon { opacity: 1; }
  .rename-title:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }

  .album-head {
    display: grid;
    grid-template-columns: 58px minmax(0, 1fr) auto;
    grid-template-areas: "cover title actions" "cover info info";
    align-items: start;
    gap: 2px 12px;
  }
  .cover {
    grid-area: cover;
    position: relative;
    width: 58px;
    height: 58px;
    border-radius: 13px;
    --album-bg: var(--m3-primary-container, var(--accent-soft));
    background: var(--album-bg);
    overflow: hidden;
  }
  .cover.ok { --album-bg: color-mix(in srgb, var(--ok-soft) 80%, var(--m3-primary-container, var(--accent-soft))); }
  .face { position: absolute; display: inline-flex; }
  .cover[data-faces="1"] .face { left: 50%; top: 50%; transform: translate(-50%, -50%); }
  .cover[data-faces="2"] .face[data-i="0"] { left: 5px; top: 5px; }
  .cover[data-faces="2"] .face[data-i="1"] { right: 5px; bottom: 5px; }
  .cover-empty { position: absolute; inset: 36%; border-radius: 50%; background: var(--m3-on-primary-container, var(--accent)); opacity: 0.4; }
  .title-block { grid-area: title; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .info { grid-area: info; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .kicker { display: flex; align-items: center; min-width: 0; font-size: 11.5px; font-weight: 700; letter-spacing: 0.8px; color: var(--accent); }
  .kicker.ok { color: var(--ok); }
  .kicker.warn { color: var(--warn); }
  .state-word { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .note { min-width: 0; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0.2px; }
  .name { margin: 0; font-size: 18px; font-weight: 800; line-height: 1.25; color: var(--fg-1); min-width: 0; }
  .meta { display: flex; overflow-x: auto; scrollbar-width: none; align-items: center; gap: 2px 8px; color: var(--fg-2); font-size: 12px; }
  .meta > .item { display: inline-flex; align-items: center; gap: 8px; }
  .meta > span, .meta > .item > span, .state-word { white-space: nowrap; }
  .repo { display: inline-flex; flex: none; align-items: center; gap: 4px; }
  .dot { color: var(--fg-3); }
  .mono { font-family: var(--font-mono); font-size: 11.5px; }
  .merge-hint { grid-column: 1 / -1; margin-top: 4px; font-size: var(--t-xs); color: var(--fg-2); overflow-wrap: anywhere; }
  .merge-hint.warn { color: var(--warn); }
  .chip { display: inline-flex; align-items: center; padding: 0 var(--space-2); font-size: var(--t-xs); line-height: 20px; color: var(--fg-2); border: 1px solid var(--line); border-radius: 999px; white-space: nowrap; }
  .chip.old { align-self: flex-start; }
  .actions { grid-area: actions; display: flex; align-items: center; justify-content: flex-end; gap: 5px; }
  .pill span { max-width: 15ch; overflow: hidden; text-overflow: ellipsis; }
  .pill:disabled, .round:disabled { cursor: default; color: var(--fg-3); }
  .pill.merged { color: var(--ok); background: var(--ok-soft); }
  .round.main { width: 34px; height: 34px; background: var(--fg-1); color: var(--surface-raised-solid); }
  .round.stop:hover:enabled { color: var(--err); background: var(--err-soft); }
  .round.main:hover:enabled, .pill.primary:hover:enabled { filter: brightness(1.1); }
  .round.main:disabled, .pill.primary:disabled { opacity: 0.55; }
  .pill { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 12px; font: inherit; font-size: 12px; color: var(--fg-1);
    background: var(--control-bg, var(--surface-hover)); border: 0; border-radius: 999px; cursor: pointer; white-space: nowrap; }
  .pill:hover:not(:disabled) { background: var(--control-bg-hover, var(--surface-hover)); }
  .pill.primary, .pill.primary:hover:not(:disabled) { background: var(--accent); color: var(--on-accent); font-weight: 700; }
  .round { width: 28px; height: 28px; flex: 0 0 auto; border-radius: 50%; border: 0; background: var(--control-bg, var(--surface-hover)); color: var(--fg-1);
    display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }
  .round:hover:enabled:not(.main, .stop) { background: var(--control-bg-hover, var(--surface-hover)); }
  .round[aria-expanded="true"] { background: var(--control-sel-bg, var(--accent-soft)); color: var(--control-sel-fg, var(--fg-1)); }
  .round:focus-visible, .pill:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }

  /* 승인 수는 카드 위에도 나온다. 단추 옆에 제목이 들어갈 자리가 빠듯하면 덧말을 접는다. */
  @container (465px < width <= 560px) {
    .note { display: none; }
  }
  /* 좁은 타일에서도 표지와 이름을 남기고 단추 묶음만 다음 줄로 내린다. */
  @container (max-width: 465px) {
    .album-head { grid-template-columns: 58px minmax(0, 1fr); grid-template-areas: "cover title" "cover info" "actions actions"; gap: 3px 10px; }
    .actions { flex-wrap: wrap; margin-top: 3px; }
    .name { font-size: 17px; }
  }
</style>
