<script module lang="ts">
  import type { ToolbarMenuRow } from "$lib/browser/toolbar-tools";

  export type AlbumMenuItem = ToolbarMenuRow & { run: () => void };
</script>

<script lang="ts">
  // 진행 칸(`AlbumPane`)의 앨범 머리 — 표지 · ALBUM 상태 · 제목(누르면 이름 바꾸기) · 폴더 · 트랙 · 수락 · 통합 · 시간 · 아티스트 줄 · [앨범 권한] · ⋯.
  import { t } from "$lib/i18n/i18n.svelte.js";
  import {
    RUN_STATE_KEY,
    shownRunState,
    keyText,
    shortOid,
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
  import { artistOf } from "../artists";
  import { createArtistLoader } from "../artist-loader.svelte.js";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import { runOnMenu } from "$lib/browser/menu-runner";

  let {
    detail,
    producerCli,
    elapsed,
    busy,
    onpermissions,
    permissionsOpen = false,
    note = null,
    menuItems,
  }: {
    detail: RunDetail;
    producerCli: string | null;
    elapsed: string;
    busy: boolean;
    onpermissions: () => void;
    permissionsOpen?: boolean;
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

  const profiles = createArtistLoader();
  $effect(() => profiles.subscribe());
  const artists = $derived(albumMembers(detail, profiles.list));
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
  // 병합한 끝난 앨범은 끝 상태(완료 · 중단됨) 대신 막대 왼쪽과 같은 "main에 병합함" 을 초록으로
  const merged = $derived(mergedEnd(detail));
  const ok = $derived(detail.state === "done" || !!merged);
  const stateIcon = $derived(merged ? "done" : detailStatusIcon(detail));
  const stateWord = $derived(
    merged
      ? t(merged.auto ? "orch.bar.done.mergedAuto" : "orch.bar.done.merged", { branch: merged.target })
      : keyText(RUN_STATE_KEY, shownRunState(detail.state, detail.previousState), t),
  );
  const faces = $derived(albumFaces(artists, producerCli));
  const live = $derived(detail.state === "running" || detail.state === "paused");
</script>

<header class="album-head" data-album-head data-run-state-word={detail.state} data-album-merged={merged ? "1" : undefined}>
  <div class="cover" class:ok data-faces={faces.length} aria-hidden="true">
    {#each faces as a, i (a.id)}
      <span class="face" data-i={i}><ArtistAvatar cli={a.cli} profile={a.profile} size={faces.length === 1 ? 52 : i === 0 ? 40 : 30} ring /></span>
    {:else}
      <span class="cover-empty"></span>
    {/each}
  </div>

  <div class="title-block">
    <div class="kicker" class:ok class:warn={note?.warn}>
      <span class="state-word" data-run-state data-run-state-icon={stateIcon}
        ><!-- 쉼(idle)의 그림은 회색 점이라 "ALBUM" 앞에 외톨이 점으로 보인다 — 쉬면 그림 없이 낱말만 -->{#if stateIcon !== "idle"}<StatusIcon icon={stateIcon} />{/if}{t("orch.album.kicker", { state: stateWord })}{#if note}<span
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
        <span class="item"><span class="dot" aria-hidden="true">•</span><span data-album-elapsed>{elapsed}</span></span>
      {/if}
    </div>
    {#if artists.length > 0}
      <div class="artists" data-album-artists aria-label={t("orch.album.artists")}>
        {#each artists as a (a.id)}
          <span class="artist" class:judge={a.judge} data-artist={a.cli}><ArtistAvatar cli={a.cli} profile={a.profile} size={18} />{a.name}{#if a.cli}<span class="cli">{` · ${artistOf(a.cli).name}`}</span>{/if}</span>
        {/each}
      </div>
    {/if}
    <!-- 사람이 알아야 할 표지라 접지 않는다 -->
    {#if detail.gen > 1 && !detail.coordinatorAttached}
      <span class="chip faint old" title={t("orch.gen.old.title")} data-run-old-coordinator>{t("orch.gen.old")}</span>
    {/if}
  </div>

  <div class="actions">
    {#if detail.album && live}<button type="button" class="pill" class:on={permissionsOpen} data-album-permissions-open aria-expanded={permissionsOpen} onclick={onpermissions}
        ><UiIcon name="shield-check" size={13} />{t("orch.perm.title")}</button
      >{/if}
    <button type="button" class="round" data-album-more data-album-menu aria-label={t("orch.album.more")} title={t("orch.album.more")} aria-haspopup="menu"
      aria-expanded={menuOpen} bind:this={moreBtn} onclick={() => (menuOpen = !menuOpen)}>
      <UiIcon name="more" size={16} />
    </button>
  </div>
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
    grid-template-columns: 76px minmax(0, 1fr) auto;
    grid-template-areas: "cover title actions" "cover info info";
    align-items: start;
    gap: 2px 14px;
    padding: 10px 18px 12px;
  }
  .cover {
    grid-area: cover;
    position: relative;
    width: 76px;
    height: 76px;
    border-radius: 14px;
    --album-bg: var(--m3-primary-container, var(--accent-soft));
    background: var(--album-bg);
    overflow: hidden;
  }
  .cover.ok { --album-bg: color-mix(in srgb, var(--ok-soft) 80%, var(--m3-primary-container, var(--accent-soft))); }
  .face { position: absolute; display: inline-flex; }
  .cover[data-faces="1"] .face { left: 50%; top: 50%; transform: translate(-50%, -50%); }
  .cover[data-faces="2"] .face[data-i="0"] { left: 8px; top: 8px; }
  .cover[data-faces="2"] .face[data-i="1"] { right: 8px; bottom: 8px; }
  .cover-empty { position: absolute; inset: 36%; border-radius: 50%; background: var(--m3-on-primary-container, var(--accent)); opacity: 0.4; }
  .title-block { grid-area: title; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .info { grid-area: info; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .kicker { display: flex; align-items: center; min-width: 0; font-size: 11.5px; font-weight: 700; letter-spacing: 0.8px; color: var(--accent); }
  .kicker.ok { color: var(--ok); }
  .kicker.warn { color: var(--warn); }
  .state-word { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .note { min-width: 0; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0.2px; }
  .name { margin: 0; font-size: 20px; font-weight: 800; line-height: 1.25; color: var(--fg-1); min-width: 0; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; color: var(--fg-2); font-size: 12px; }
  .meta > .item { display: inline-flex; align-items: center; gap: 8px; }
  .meta > span, .meta > .item > span, .state-word { white-space: nowrap; }
  .repo { display: inline-flex; align-items: center; gap: 4px; }
  .dot { color: var(--fg-3); }
  .mono { font-family: var(--font-mono); font-size: 11.5px; }
  .artists { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 12px; color: var(--fg-2); }
  .artist { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; color: var(--fg-1); }
  .artist .cli { color: var(--fg-3); }
  .artist.judge > :global(.avatar) { box-shadow: 0 0 0 2px var(--tertiary, var(--accent)); }
  .chip { display: inline-flex; align-items: center; padding: 0 var(--space-2); font-size: var(--t-xs); line-height: 20px; color: var(--fg-2); border: 1px solid var(--line); border-radius: 999px; white-space: nowrap; }
  .chip.old { align-self: flex-start; }
  .actions { grid-area: actions; display: flex; align-items: center; gap: 6px; }
  .pill { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 12px; font: inherit; font-size: 12px; color: var(--fg-1);
    background: var(--control-bg, var(--surface-hover)); border: 0; border-radius: 999px; cursor: pointer; white-space: nowrap; }
  .pill:hover:not(:disabled) { background: var(--control-bg-hover, var(--surface-hover)); }
  .pill.on, .pill.on:hover:not(:disabled) { background: var(--accent); color: var(--on-accent); font-weight: 700; }
  .round { width: 28px; height: 28px; flex: 0 0 auto; border-radius: 50%; border: 0; background: var(--control-bg, var(--surface-hover)); color: var(--fg-1);
    display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }
  .round:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  .round[aria-expanded="true"] { background: var(--control-sel-bg, var(--accent-soft)); color: var(--control-sel-fg, var(--fg-1)); }
  .round:focus-visible, .pill:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }

  /* 진행 칸(`.pane`)이 크기 컨테이너 — 좁으면 단추 줄을 아래로, 더 좁으면 표지를 걷는다 */
  @container (max-width: 520px) {
    .album-head { grid-template-columns: 64px minmax(0, 1fr); grid-template-areas: "cover title" "cover info" "actions actions"; gap: 4px 12px; padding: 10px 14px; }
    .cover { width: 64px; height: 64px; }
    .actions { justify-content: flex-end; }
    .name { font-size: 18px; }
  }
  @container (max-width: 380px) {
    .album-head { grid-template-columns: minmax(0, 1fr); grid-template-areas: "title" "info" "actions"; }
    .cover { display: none; }
  }
</style>
