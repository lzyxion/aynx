<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import Combobox from "$lib/Combobox.svelte";
  import Dropdown from "$lib/Dropdown.svelte";
  import { listAiClis } from "$lib/session";
  import { avatarLabel, refreshAvatars } from "$lib/avatars.svelte.js";
  import { effortLabel, modelLabel, orderModels } from "$lib/model-order";
  import { createArtistLoader } from "$lib/orchestration/artist-loader.svelte.js";
  import { artistDirty, artistFormError, artistInUseRunIds, blankArtist, iconAfterCliChange, type ArtistInput, type ArtistProfile } from "$lib/orchestration/artist-form";
  import { artistRemove, artistSet, artistsSeed, runSnapshot } from "$lib/orchestration/api";
  import { seedNames, tileAlbumFailure } from "$lib/orchestration/album-slash";
  import { artistIconChoices, isBuiltinArtistIcon } from "$lib/orchestration/artists";
  import { EFFORTS, MODEL_SUGGESTIONS, type RoleCli } from "$lib/orchestration/config";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";

  /**
   * 아티스트는 자기 파일(서버)에 산다 — 설정 창의 [저장] · [취소] 와 무관하다. 편집은 줄 하나만 그 자리에서 펼친다.
   */
  let { active = true }: { active?: boolean } = $props();

  const artists = createArtistLoader();
  $effect(() => { if (active) return artists.subscribe(); });

  /** 펼친 줄 — 아티스트 id · 새로 만들기 `"+new"` · 접힘 `null` */
  const NEW = "+new";
  let openId = $state<string | null>(null);
  let form = $state<ArtistInput>(blankArtist());
  let original = $state<ArtistProfile | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let saved = $state(false);
  let blockedAlbums = $state<string[] | null>(null);
  let iconOpen = $state(false);
  /** 이 편집에서 사람이 얼굴을 골랐다 — CLI 를 바꿔도 그 얼굴은 덮지 않는다 */
  let iconPicked = false;
  const validation = $derived(artistFormError(form, original));
  const dirty = $derived(artistDirty(form, original));
  const efforts = $derived(EFFORTS[form.cli].map((value) => ({ value, label: value || t("orch.config.role.cliDefault") })));

  /** agy(실험)는 설치돼 있을 때만 고를 수 있다 — 이미 agy 인 아티스트는 그대로 보인다 */
  let agyInstalled = $state(false);
  $effect(() => { if (active) void listAiClis().then((all) => { agyInstalled = all.some((c) => c.id === "agy" && c.installed); }); });
  const cliChoices = $derived<RoleCli[]>(agyInstalled || form.cli === "agy" ? ["claude", "codex", "agy"] : ["claude", "codex"]);

  // 지운 아티스트의 펼침은 접는다(다른 창에서 지웠을 수 있다)
  $effect(() => {
    const id = openId;
    if (id && id !== NEW && !busy && !artists.list.some((a) => a.id === id)) untrack(() => collapse());
  });

  function edit(artist: ArtistProfile | null): void {
    if (busy) return;
    const id = artist ? artist.id : NEW;
    if (openId === id) return collapse();
    openId = id;
    original = artist ? { ...artist } : null;
    form = artist ? { ...artist } : blankArtist();
    error = null; saved = false; blockedAlbums = null; iconOpen = false; iconPicked = false;
  }
  function collapse(): void {
    openId = null; original = null; form = blankArtist();
    error = null; saved = false; blockedAlbums = null; iconOpen = false;
  }
  let pencil = $state<HTMLButtonElement | null>(null);
  function closeIcons(): void { iconOpen = false; pencil?.focus(); }
  function focusFirstIcon(node: HTMLElement): void { (node.querySelector<HTMLButtonElement>("button.icon.chosen") ?? node.querySelector<HTMLButtonElement>("button.icon"))?.focus(); }
  function changeCli(cli: RoleCli): void {
    form.icon = iconAfterCliChange(form.icon, form.cli, cli, iconPicked);
    form.cli = cli;
    if (!EFFORTS[cli].includes(form.effort)) form.effort = "";
  }
  function cliName(cli: string): string { return cli === "claude" ? "Claude Code" : cli === "agy" ? "Antigravity" : "Codex"; }
  function meta(a: ArtistProfile): string {
    return [cliName(a.cli), a.model ? modelLabel(a.model) : t("orch.artists.defaultModel"), ...(a.effort ? [t("orch.artists.effortMeta", { effort: effortLabel(a.effort) })] : [])].join(" · ");
  }
  async function save(): Promise<void> {
    if (busy || validation) return;
    busy = true; error = null; saved = false; blockedAlbums = null;
    try {
      const next = await artistSet({ ...form, name: form.name.trim(), model: form.model.trim(), ...(original ? { kind: original.kind } : {}) });
      original = { ...next }; form = { ...next }; openId = next.id; saved = true;
      await artists.load();
    } catch (e) { error = String(e); }
    finally { busy = false; }
  }
  /** 0명일 때만 — `/swarm` 과 같은 씨앗 op(설치된 CLI 로 작업형 + 판정형 · 이름은 화면 언어) */
  async function seed(): Promise<void> {
    if (busy) return;
    busy = true; error = null;
    try {
      await artistsSeed(seedNames(t));
      await artists.load();
    } catch (e) {
      if (String(e).includes("[already-has-artists]")) await artists.load();
      else { const f = tileAlbumFailure(e); error = t(f.key, { name: f.detail, detail: f.detail }); }
    } finally { busy = false; }
  }
  async function remove(): Promise<void> {
    if (busy || !original) return;
    busy = true; error = null; saved = false; blockedAlbums = null;
    try {
      await artistRemove(original.id);
      collapse();
      await artists.load();
    } catch (e) {
      const ids = artistInUseRunIds(e);
      if (ids === null) error = String(e);
      else {
        const runs = await runSnapshot().catch(() => []);
        blockedAlbums = ids.map((id) => runs.find((r) => r.runId === id)?.name || id);
      }
    } finally { busy = false; }
  }
</script>

{#snippet editor()}
  <form class="editor" data-artist-editor aria-label={original ? original.name : t("orch.artists.new")} onsubmit={(e) => { e.preventDefault(); void save(); }}>
    <div class="ident">
      <!-- 팝오버가 열린 동안의 Esc 는 여기서 먹는다 — 설정 창 닫기로 새지 않게 -->
      <span class="face" role="presentation" onkeydown={(e) => { if (iconOpen && e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeIcons(); } }}>
        <ArtistAvatar cli={form.icon === "gpt" ? "codex" : form.icon} profile={{ name: form.name || form.icon, icon: form.icon }} size={44} />
        <button type="button" class="pencil" bind:this={pencil} aria-label={t("orch.artists.changeIcon")} title={t("orch.artists.changeIcon")} aria-expanded={iconOpen} data-artist-icon-toggle disabled={busy} onclick={() => { iconOpen = !iconOpen; if (iconOpen) void refreshAvatars(); }}><UiIcon name="edit" size={12} /></button>
        {#if iconOpen}
          <div class="icon-pop" role="dialog" aria-label={t("orch.artists.icon")} tabindex="-1" use:focusFirstIcon>
            {#each artistIconChoices() as icon (icon)}
              {@const label = isBuiltinArtistIcon(icon) ? icon : (avatarLabel(icon) ?? icon)}
              <button type="button" class="icon" class:chosen={form.icon === icon} aria-label={label} title={label} aria-pressed={form.icon === icon} data-artist-icon={icon} disabled={busy} onclick={() => { form.icon = icon; iconPicked = true; closeIcons(); }}><ArtistAvatar cli={icon === "gpt" ? "codex" : icon} profile={{ name: label, icon }} size={36} /></button>
            {/each}
          </div>
        {/if}
      </span>
      <label class="fr name"><span>{t("orch.artists.name")}</span><input class="value" data-artist-name bind:value={form.name} disabled={busy} /></label>
    </div>
    <div class="fr"><span id="artist-cli-label">{t("orch.artists.cli")}</span><div class="seg" role="group" aria-labelledby="artist-cli-label">
      {#each cliChoices as cli (cli)}<button type="button" class="opt with-face" aria-pressed={form.cli === cli} data-artist-cli={cli} disabled={busy} onclick={() => changeCli(cli)}><ArtistAvatar {cli} size={20} />{cliName(cli)}</button>{/each}
    </div></div>
    <div class="fr"><span id="artist-kind-label">{t("orch.artists.kind")}</span><div class="seg" role="group" aria-labelledby="artist-kind-label" title={original ? t("orch.artists.kindLocked") : undefined} data-artist-kind-locked={original ? "" : undefined}>
      {#each ["write", "judge"] as kind (kind)}<button type="button" class="opt" aria-pressed={form.kind === kind} data-artist-kind-choice={kind} disabled={busy || original !== null} onclick={() => (form.kind = kind as "write" | "judge")}>{t(kind === "write" ? "orch.artists.write.long" : "orch.artists.judge.long")}</button>{/each}
    </div></div>
    <div class="fr"><span>{t("settings.artists.modelEffort")}</span><div class="pair">
      <Combobox inputClass="value" suggestions={orderModels(MODEL_SUGGESTIONS[form.cli])} label={modelLabel} placeholder={t("orch.config.role.cliDefault")} disabled={busy} openOnClick data-artist-model bind:value={form.model} />
      <span data-artist-effort title={t("orch.artists.effort")}><span id="artist-effort-label" class="sr-only">{t("orch.artists.effort")}</span><Dropdown value={form.effort} options={efforts} disabled={busy} labelledby="artist-effort-label" onchange={(v) => (form.effort = v)} /></span>
    </div></div>
    <label class="fr"><span>{t("orch.artists.instructions")}</span><textarea class="value" rows="2" data-artist-instructions bind:value={form.instructions} disabled={busy}></textarea></label>
    {#if validation}<p class="error" data-artist-validation>{t(validation)}</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if blockedAlbums !== null}<p class="error" role="alert" data-artist-in-use>{t("orch.artists.inUse", { names: blockedAlbums.join(", ") })}</p>{/if}
    {#if saved}<p class="ok" role="status" data-artist-saved>{t("orch.artists.saved")}</p>{/if}
    <footer>
      {#if original}<button type="button" class="btn btn-sm btn-ghost danger" data-artist-remove disabled={busy} onclick={() => void remove()}>{t("orch.artists.remove")}</button>{/if}
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm btn-secondary" data-artist-cancel disabled={busy} onclick={collapse}>{t("orch.artists.cancel")}</button>
      <button type="submit" class="btn btn-sm btn-primary" data-artist-save disabled={busy || validation !== null || !dirty}>{t("orch.artists.save")}</button>
    </footer>
  </form>
{/snippet}

<div class="artists-section" data-settings-artists>
  <p class="lead">{t("settings.artists.lead")}</p>
  <div class="acts">
    <button type="button" class="btn btn-sm btn-primary" data-artists-create disabled={busy} onclick={() => edit(null)}><UiIcon name="plus" size={14} />{t("orch.artists.new")}</button>
    {#if artists.list.length === 0}
      <button type="button" class="btn btn-sm btn-secondary" data-artists-seed disabled={busy} onclick={() => void seed()}>{t("orch.artists.seed")}</button>
    {/if}
  </div>

  {#if openId === NEW}
    <div class="slist accordion new-artist"><section class="slist-item open g-first g-last" data-artist-row="+new">
      <div class="slist-panel">{@render editor()}</div>
    </section></div>
  {/if}

  {#if artists.list.length > 0}
    <ul class="slist accordion" aria-label={t("settings.artists.list.aria")}>
      {#each artists.list as artist (artist.id)}
        {@const open = openId === artist.id}
        <li class="slist-item g-first g-last" class:open data-artist-row={artist.id} data-artist-open={open ? "" : undefined}>
          <div class="slist-row">
            <button type="button" class="slist-open" aria-expanded={open} aria-label={t("settings.artists.row.edit.aria", { name: artist.name })} data-artist-card={artist.id} disabled={busy} onclick={() => edit(artist)}>
              <span class="avatar-lead" class:judge={artist.kind === "judge"} aria-hidden="true"><ArtistAvatar cli={artist.cli} profile={artist} size={34} /></span>
              <span class="slist-text">
                <span class="slist-title"><span class="slist-name">{artist.name}</span></span>
                <span class="slist-sup">{meta(artist)}</span>
              </span>
            </button>
            <span class="slist-trail"><span class="slist-pill kind" data-kind={artist.kind}>{t(artist.kind === "write" ? "orch.artists.write" : "orch.artists.judge")}</span></span>
          </div>
          {#if open}<div class="slist-panel">{@render editor()}</div>{/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="slist-empty">{t("orch.artists.empty")}</p>
  {/if}
  {#if artists.error}<p role="alert" class="error">{artists.error}</p>{/if}

</div>


<style>
  .acts { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 var(--space-3); }
  .acts .btn { gap: 4px; }
  .new-artist { margin-bottom: var(--space-2); }
  .artists-section .slist.accordion { gap: 6px; }
  .avatar-lead { flex: 0 0 auto; display: inline-flex; border-radius: 50%; }
  .avatar-lead.judge :global(.avatar) { box-shadow: 0 0 0 2px var(--tertiary); }
  .kind[data-kind="judge"] { background: var(--tertiary-soft); color: var(--m3-on-tertiary-container, var(--fg-1)); }
  .artists-section :global(.slist-panel) { opacity: 1; padding: 2px 12px 12px; }
  .editor { display: flex; flex-direction: column; gap: 9px; padding: 14px; border-radius: var(--radius-surface-inner); background: var(--slist-face); }
  .ident { display: flex; align-items: center; gap: 12px; }
  .fr { display: grid; grid-template-columns: 90px minmax(0, 1fr); align-items: center; gap: 10px; min-width: 0; font-size: var(--t-sm); }
  .fr > span:first-child { font-size: var(--t-xs); color: var(--fg-3); }
  .ident .fr.name { flex: 1; grid-template-columns: auto minmax(0, 1fr); }
  .face { position: relative; flex: 0 0 auto; }
  .pencil { position: absolute; right: -4px; bottom: -4px; width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--surface-raised-solid, var(--bg-panel)); background: var(--control-sel-bg); color: var(--control-sel-fg); display: flex; align-items: center; justify-content: center; padding: 0; cursor: pointer; }
  .icon-pop { position: absolute; left: 0; top: calc(100% + 10px); z-index: 5; display: flex; flex-wrap: wrap; width: max-content; max-width: min(300px, 80vw); gap: 6px; padding: 8px; border-radius: 24px; background: var(--glass-float, var(--surface-raised-solid)); backdrop-filter: var(--glass-filter-raised, none); box-shadow: var(--shadow-raised); }
  .icon { padding: 3px; border: 0; border-radius: 50%; background: transparent; cursor: pointer; display: flex; }
  .icon.chosen { box-shadow: 0 0 0 2px var(--accent); }
  .pencil:focus-visible, .icon:focus-visible, .opt:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .value, .editor :global(input.value) { box-sizing: border-box; width: 100%; height: var(--field-height); padding: 0 var(--space-3); background: var(--field-bg, var(--surface-field)); color: var(--fg-1); border: 1px solid transparent; border-radius: var(--field-radius); font: inherit; font-size: var(--t-sm); outline: none; box-shadow: var(--glass-ctl-edge, none); }
  .value:focus-visible, .editor :global(input.value:focus-visible) { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  textarea.value { height: auto; min-height: 56px; padding: 8px 10px; border-radius: var(--field-radius-multi); resize: vertical; line-height: 1.5; }
  .seg { display: inline-flex; justify-self: start; flex-wrap: wrap; gap: 3px; padding: 3px; border-radius: 999px; background: var(--field-bg, var(--surface-field)); }
  .opt { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: var(--control-fg); font: inherit; font-size: var(--t-xs); cursor: pointer; white-space: nowrap; }
  .opt.with-face { padding: 0 10px 0 3px; }
  .opt:hover:not(:disabled) { background: var(--control-ghost-hover); color: var(--fg-1); }
  .opt[aria-pressed="true"] { background: var(--control-sel-bg); color: var(--control-sel-fg); }
  .opt:disabled { cursor: default; }
  .opt:disabled:not([aria-pressed="true"]) { opacity: 0.5; }
  .pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, auto); gap: 8px; min-width: 0; }
  .error { margin: 0; color: var(--err); font-size: var(--t-sm); overflow-wrap: anywhere; }
  .ok { margin: 0; color: var(--ok); font-size: var(--t-sm); }
  footer { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
  .spacer { flex: 1; }
  .danger { color: var(--err); }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @container (max-width: 560px) {
    .fr { grid-template-columns: minmax(0, 1fr); gap: 4px; }
    .pair { grid-template-columns: minmax(0, 1fr); }
  }
</style>
