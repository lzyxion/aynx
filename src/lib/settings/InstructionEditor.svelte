<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { instructionDelete, instructionSave, type InstructionTemplate } from "$lib/context";
  import {
    emptyTemplateForm, formToTemplate, templateFormProblems, templateProblemKeys, templateToForm,
    type InstructionTemplateForm,
  } from "$lib/settings/model/instruction-form";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import SettingsSubView from "./SettingsSubView.svelte";

  /** 템플릿은 라이브러리에만 저장한다 — 파일에 넣는 일은 [파일에 적용…]이 따로 한다. `draft` 는 "템플릿으로 저장"이 채운 새 템플릿 초안이다. */
  let { item, draft = null, onback, onsaved, ondeleted, onapply }: {
    item: InstructionTemplate | null;
    draft?: InstructionTemplateForm | null;
    onback: () => void;
    onsaved: (item: InstructionTemplate) => void;
    ondeleted: () => void;
    onapply?: (name: string) => void;
  } = $props();

  const initial = untrack(() => item);
  const adding = initial === null;
  const uid = $props.id();
  const seed = untrack(() => draft);
  const start: InstructionTemplateForm = initial ? templateToForm(initial) : seed ? { ...seed } : emptyTemplateForm();
  let form = $state<InstructionTemplateForm>({ ...start });
  let busy = $state(false);
  let tried = $state(false);
  let error = $state<string | null>(null);
  let cancelButton = $state<HTMLButtonElement>();
  let closed = false;
  const problems = $derived(templateFormProblems(form));
  const dirty = $derived(form.name !== start.name || form.description !== start.description || form.body !== start.body);

  onMount(() => () => { closed = true; });
  $effect(() => { if (busy) cancelButton?.focus(); });

  function reason(e: unknown, fallback: string): string {
    return stripReason(typeof e === "string" ? e : e instanceof Error ? e.message : fallback);
  }
  async function save(): Promise<void> {
    if (busy) return;
    tried = true;
    error = null;
    const next = formToTemplate(form);
    if (!next) return;
    busy = true;
    try {
      const saved = await instructionSave(next, initial?.name ?? null);
      if (!closed) onsaved(saved);
    } catch (e) {
      if (!closed) error = reason(e, t("settings.instructions.error.save"));
    } finally { busy = false; }
  }
  async function remove(): Promise<void> {
    if (busy || !initial) return;
    busy = true;
    error = null;
    try {
      await instructionDelete(initial.name);
      if (!closed) ondeleted();
    } catch (e) {
      if (!closed) error = reason(e, t("settings.instructions.error.delete"));
    } finally { busy = false; }
  }
</script>

<SettingsSubView title={t(adding ? "settings.instructions.title.add" : "settings.instructions.title.edit")}
  back={t("settings.instructions.back")} backAria={t("settings.instructions.back.aria")} {onback}>
  <form onsubmit={(ev) => { ev.preventDefault(); void save(); }}>
    <fieldset class="instruction-form" disabled={busy}>
      <legend class="sr-only">{t(adding ? "settings.instructions.title.add" : "settings.instructions.title.edit")}</legend>
      <div class="field">
        <label for="{uid}-name">{t("settings.instructions.field.name")}</label>
        <input id="{uid}-name" class="value" bind:value={form.name} maxlength={48} autocomplete="off" spellcheck="false"
          aria-invalid={tried && problems.includes("name")}
          aria-describedby={tried && problems.includes("name") ? uid + "-name-error" : undefined} />
        {#if tried && problems.includes("name")}
          <p class="field-error" id="{uid}-name-error" role="alert">{t(templateProblemKeys.name)}</p>
        {/if}
      </div>
      <div class="field">
        <label for="{uid}-description">{t("settings.instructions.field.description")}</label>
        <input id="{uid}-description" class="value" bind:value={form.description} aria-describedby="{uid}-description-help" />
        <p class="note" id="{uid}-description-help">{t("settings.instructions.description.help")}</p>
      </div>
      <div class="field">
        <label for="{uid}-body">{t("settings.instructions.field.body")}</label>
        <textarea id="{uid}-body" class="value body-input" bind:value={form.body} rows="14" spellcheck="false"
          aria-describedby="{uid}-body-help"></textarea>
        <p class="note" id="{uid}-body-help">{t("settings.instructions.body.help")}</p>
      </div>
    </fieldset>
    <p class="note">{t("settings.instructions.library.help")}</p>
    {#if error}<p class="field-error" role="alert">{error}</p>{/if}
    <div class="form-actions">
      {#if initial}
        <button type="button" class="btn btn-sm btn-ghost delete" disabled={busy}
          title={t("settings.instructions.delete.title")} onclick={() => void remove()}>{t("settings.instructions.delete")}</button>
        {#if onapply}
          <!-- 고친 채로 넘어가면 적용은 저장된 본문을 쓴다 — 헷갈리지 않게 먼저 저장하게 한다 -->
          <button type="button" class="btn btn-sm btn-secondary" disabled={busy || dirty}
            title={dirty ? t("settings.instructions.template.apply_to.dirty") : undefined}
            onclick={() => onapply?.(initial.name)}>{t("settings.instructions.template.apply_to")}</button>
        {/if}
      {/if}
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm btn-ghost" bind:this={cancelButton} onclick={onback}>{t("settings.actions.cancel")}</button>
      <button type="submit" class="btn btn-sm btn-primary" disabled={busy}>{t(adding ? "settings.instructions.add" : "settings.actions.save")}</button>
    </div>
  </form>
</SettingsSubView>

<style>
  .instruction-form { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; margin: 0; padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-md); }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .field { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); min-width: 0; }
  .field > label { font-size: var(--t-xs); color: var(--fg-2); }
  .field > .value { box-sizing: border-box; width: 100%; min-width: 0; }
  .body-input { min-height: 240px; font-family: var(--font-mono); line-height: 1.5; resize: vertical; }
  .note { margin: 0; color: var(--fg-2); font-size: var(--t-xs); line-height: 1.5; }
  form > .note { margin-top: var(--space-2); }
  .field-error { margin: 0; color: var(--err); font-size: var(--t-xs); overflow-wrap: anywhere; }
  .form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-3); }
  .spacer { flex: 1 1 auto; }
  .delete:hover { color: var(--err); background: var(--err-soft); }
</style>
