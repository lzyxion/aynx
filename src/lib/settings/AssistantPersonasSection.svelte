<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { hasReason, stripReason } from "$lib/error-reason";
  import { avatarLabel, avatarLibrary, refreshAvatars } from "$lib/avatars.svelte.js";
  import { effortLabel, modelLabel } from "$lib/model-order";
  import { cliShort, type RoleCli } from "$lib/orchestration/config";
  import { listAiClis } from "$lib/session";
  import {
    PERSONAS_MAX, blankPersona, iconAfterCliChange, personaDirty, personaFormError, personaIconChoices,
    removePersona, savePersona, seedPersonaPayload, seedPersonas, type PersonaInput, type PersonaProfile,
  } from "$lib/side-chat-personas";
  import {
    loadPersonas, personasError, personasList, personasLoaded, subscribePersonas,
  } from "$lib/app/side-chat-personas.svelte.js";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import Combobox from "$lib/Combobox.svelte";
  import Dropdown from "$lib/Dropdown.svelte";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { createProfileModels } from "./profile-models.svelte.js";
  import "./profile-editor.css";

  // 설정 창의 저장 · 취소와 별개로, 펼친 캐릭터 한 명씩 저장한다.
  let { active = true }: { active?: boolean } = $props();
  const NEW = "+new";
  const presets = ["brief", "review", "guide"] as const;
  let openId = $state<string | null>(null);
  let original = $state.raw<PersonaProfile | null>(null);
  let form = $state<PersonaInput>(blankPersona());
  let busy = $state(false);
  let saved = $state(false);
  let error = $state<string | null>(null);
  let iconOpen = $state(false);
  let iconPicked = false;
  let pencil: HTMLButtonElement;
  let agyInstalled = $state(false);
  const list = $derived(personasList());
  const validation = $derived(personaFormError(form, list));
  const dirty = $derived(personaDirty(form, original));
  const cliChoices = $derived<RoleCli[]>(agyInstalled || form.cli === "agy" ? ["claude", "codex", "agy"] : ["claude", "codex"]);
  const lists = createProfileModels(() => active && openId !== null
    ? { cli: form.cli, model: form.model, effort: form.effort, saved: original?.cli === form.cli ? original.model : "" } : null);
  const efforts = $derived(lists.efforts.map((value) => ({
    value, label: value ? effortLabel(value) : t("settings.personas.cliDefault"),
  })));

  $effect(() => {
    if (!active) return;
    void listAiClis().then((all) => { agyInstalled = all.some((c) => c.id === "agy" && c.installed); });
    return subscribePersonas();
  });

  // 다른 창이 지운 줄은 접는다. 목록을 다시 읽어도 쓰던 초안은 남긴다.
  $effect(() => {
    if (!original || busy) return;
    const current = list.find((p) => p.id === original?.id);
    if (!current) untrack(() => edit(null));
    else if (!dirty && personaDirty(current, original)) untrack(() => edit(current));
  });

  function edit(profile: PersonaProfile | null, create = false): void {
    openId = create ? NEW : profile?.id ?? null;
    original = profile;
    form = profile ? { ...profile } : blankPersona();
    error = null;
    saved = false;
    iconOpen = false;
    iconPicked = false;
  }

  function closeIcons(): void {
    iconOpen = false;
    pencil?.focus();
  }

  function focusIcon(node: HTMLElement): void {
    (node.querySelector<HTMLButtonElement>(".chosen") ?? node.querySelector("button"))?.focus();
  }

  function changeCli(cli: RoleCli): void {
    if (cli === form.cli) return;
    form.icon = iconAfterCliChange(form.icon, form.cli, cli, iconPicked);
    form.cli = cli;
    // 모델 이름 · 강도는 CLI 마다 다르다 — 저장된 CLI 로 돌아오면 저장된 값을 되살린다
    const back = original?.cli === cli ? original : null;
    form.model = back?.model ?? "";
    form.effort = back?.effort ?? "";
  }

  function meta(p: PersonaProfile): string {
    return [p.roleTag, cliShort(p.cli), p.model ? modelLabel(p.model) : t("settings.personas.defaultModel"),
      p.effort && effortLabel(p.effort)].filter(Boolean).join(" · ");
  }

  async function apply(action: "seed" | "save" | "remove"): Promise<void> {
    if (busy || (action === "save" && (validation || !dirty))) return;
    busy = true;
    error = null;
    saved = false;
    try {
      if (action === "seed") {
        await seedPersonas(seedPersonaPayload(t));
      } else if (action === "remove" && original) {
        await removePersona(original.id);
        edit(null);
      } else if (action === "save") {
        edit(await savePersona({ ...form }));
        saved = true;
      }
      await loadPersonas();
    } catch (e) {
      if (hasReason(String(e), "already-has-personas")) await loadPersonas();
      else error = stripReason(String(e));
    } finally {
      busy = false;
    }
  }
</script>

{#snippet editor()}
  <form class="editor" data-persona-editor aria-label={original?.name ?? t("settings.personas.new")}
    onsubmit={(e) => { e.preventDefault(); void apply("save"); }}>
    <div class="ident">
      <div class="face" role="presentation"
        onfocusout={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) iconOpen = false; }}
        onkeydown={(e) => {
          if (iconOpen && e.key === "Escape" && !e.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            closeIcons();
          }
        }}>
        <ArtistAvatar cli={form.cli} profile={form} size={44} />
        <button type="button" class="pencil" bind:this={pencil} data-persona-icon-toggle
          aria-label={t("settings.personas.icon")} title={t("settings.personas.icon")} aria-expanded={iconOpen}
          disabled={busy} onclick={() => { iconOpen = !iconOpen; if (iconOpen) void refreshAvatars(); }}>
          <UiIcon name="edit" size={12} />
        </button>
        {#if iconOpen}
          <div class="icon-pop" role="dialog" aria-label={t("settings.personas.icon")} tabindex="-1" use:focusIcon>
            {#each personaIconChoices(avatarLibrary.list) as icon (icon)}
              {@const label = icon === "codex" ? cliShort("codex") : (avatarLabel(icon) ?? icon)}
              <button type="button" class="icon" class:chosen={form.icon === icon} data-persona-icon={icon}
                aria-label={label} title={label} aria-pressed={form.icon === icon} disabled={busy}
                onclick={() => { form.icon = icon; iconPicked = true; closeIcons(); }}>
                <ArtistAvatar cli={form.cli} profile={{ name: label, icon }} size={36} />
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <label class="fr name"><span>{t("settings.personas.name")}</span>
        <input class="value" data-persona-name bind:value={form.name} disabled={busy} />
      </label>
    </div>
    <label class="fr"><span>{t("settings.personas.role")}</span>
      <input class="value" data-persona-role bind:value={form.roleTag} placeholder={t("settings.personas.roleHint")} disabled={busy} />
    </label>
    <div class="fr">
      <span id="persona-cli">{t("settings.personas.cli")}</span>
      <div class="seg" role="group" aria-labelledby="persona-cli">
        {#each cliChoices as cli (cli)}
          <button type="button" class="opt with-face" aria-pressed={form.cli === cli} data-persona-cli={cli}
            disabled={busy} onclick={() => changeCli(cli)}><ArtistAvatar {cli} size={20} />{cliShort(cli)}</button>
        {/each}
      </div>
    </div>
    <div class="fr"><span>{t("settings.personas.modelEffort")}</span>
      <div class="pair">
        <Combobox inputClass="value" suggestions={lists.models} label={modelLabel}
          ariaLabel={t("settings.personas.model")} placeholder={t("settings.personas.cliDefault")}
          openOnClick data-persona-model bind:value={form.model} disabled={busy} />
        <span data-persona-effort>
          <span id="persona-effort" class="sr-only">{t("settings.personas.effort")}</span>
          <Dropdown value={form.effort} options={efforts} disabled={busy} labelledby="persona-effort" onchange={(v) => (form.effort = v)} />
        </span>
      </div>
    </div>
    <div class="fr"><span>{t("settings.personas.presets")}</span>
      <div class="presets">
        {#each presets as preset (preset)}
          {@const text = t(`settings.personas.preset.${preset}Text`)}
          <button type="button" class="btn btn-sm btn-secondary" data-persona-preset={preset} title={text}
            disabled={busy} onclick={() => (form.persona = text)}>{t(`settings.personas.preset.${preset}`)}</button>
        {/each}
      </div>
    </div>
    <label class="fr"><span>{t("settings.personas.instructions")}</span>
      <textarea class="value" rows="4" data-persona-text bind:value={form.persona} disabled={busy}
        placeholder={t("settings.personas.hint")}></textarea>
    </label>
    <label class="fr"><span>{t("settings.personas.default")}</span>
      <Toggle data-persona-default bind:checked={form.defaultAssistant} disabled={busy} />
    </label>
    {#if validation}<p class="error" data-persona-validation>{t(validation)}</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if saved && !dirty}<p class="ok" role="status">{t("settings.personas.saved")}</p>{/if}
    <footer>
      {#if original}
        <button type="button" class="btn btn-sm btn-ghost danger" data-persona-remove disabled={busy}
          onclick={() => void apply("remove")}>{t("settings.personas.remove")}</button>
      {/if}
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm btn-secondary" disabled={busy} onclick={() => edit(null)}>{t("settings.personas.cancel")}</button>
      <button type="submit" class="btn btn-sm btn-primary" data-persona-save disabled={busy || validation !== null || !dirty}>{t("settings.personas.save")}</button>
    </footer>
  </form>
{/snippet}

<div class="profile-section" data-settings-personas>
  <p class="lead">{t("settings.personas.lead")}</p>
  <div class="acts">
    <button type="button" class="btn btn-sm btn-primary" id="persona-create" data-personas-create
      disabled={busy || list.length >= PERSONAS_MAX} onclick={() => edit(null, openId !== NEW)}>
      <UiIcon name="plus" size={14} />{t("settings.personas.new")}
    </button>
    {#if personasLoaded() && !list.length && !openId && !personasError()}
      <button type="button" class="btn btn-sm btn-secondary" data-personas-seed disabled={busy}
        onclick={() => void apply("seed")}>{t("settings.personas.seed")}</button>
    {/if}
  </div>
  {#if personasError()}
    <p class="error" role="alert">{personasError()}</p>
    <button type="button" class="btn btn-sm btn-secondary" onclick={() => void loadPersonas()}>{t("settings.personas.retry")}</button>
  {/if}
  {#if !openId && error}<p class="error" role="alert">{error}</p>{/if}
  {#if list.length >= PERSONAS_MAX}<p class="lead">{t("settings.personas.limit")}</p>{/if}
  {#if openId === NEW}
    <div class="slist accordion new-profile">
      <section class="slist-item open g-first g-last" data-persona-row="+new">
        <div class="slist-panel">{@render editor()}</div>
      </section>
    </div>
  {/if}
  {#if list.length}
    <ul class="slist accordion" aria-label={t("settings.nav.personas")}>
      {#each list as p (p.id)}
        {@const open = openId === p.id}
        <li class="slist-item g-first g-last" class:open data-persona-row={p.id}>
          <div class="slist-row">
            <button type="button" class="slist-open" aria-expanded={open} aria-label={t("settings.personas.edit", { name: p.name })}
              data-persona-card={p.id} disabled={busy} onclick={() => edit(open ? null : p)}>
              <span class="avatar-lead" aria-hidden="true"><ArtistAvatar cli={p.cli} profile={p} size={34} /></span>
              <span class="slist-text">
                <span class="slist-title"><span class="slist-name">{p.name}</span></span>
                <span class="slist-sup">{meta(p)}</span>
              </span>
            </button>
            {#if p.defaultAssistant}
              <span class="slist-trail"><span class="slist-pill">{t("settings.personas.default")}</span></span>
            {/if}
          </div>
          {#if open}<div class="slist-panel">{@render editor()}</div>{/if}
        </li>
      {/each}
    </ul>
  {:else if personasLoaded() && !openId && !personasError()}
    <p class="slist-empty">{t("settings.personas.empty")}</p>
  {/if}
</div>

<style>
  .presets { display: flex; flex-wrap: wrap; gap: var(--space-1); }
</style>
