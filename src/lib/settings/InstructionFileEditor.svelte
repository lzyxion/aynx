<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    instructionFileDelete, instructionFileRead, instructionFileSave,
    type InstructionFileEntry, type InstructionTemplate,
  } from "$lib/context";
  import { composeAppliedPreview, displayInstructionPath, suggestTemplateName } from "$lib/settings/model/instruction-form";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import Dropdown from "$lib/Dropdown.svelte";
  import StatusChip from "./StatusChip.svelte";
  import SettingsSubView from "./SettingsSubView.svelte";

  /** 실제 지침 파일을 그대로 열어 고친다 — 표식 · 관리 블록 없이 [저장]이 곧 파일 쓰기다. "템플릿으로 저장"은 파일을 건드리지 않는다. */
  let { entry, templates, projectName, backLabel, backAria, onback, onsaved, ondeleted, onsaveAsTemplate }: {
    entry: InstructionFileEntry;
    templates: readonly InstructionTemplate[];
    projectName: string | null;
    /** 돌아갈 화면의 이름 — 프로젝트 하위 화면에서 열었으면 그 이름. 없으면 지침 요약 */
    backLabel?: string;
    backAria?: string;
    onback: () => void;
    onsaved: (path: string) => void;
    ondeleted: (path: string) => void;
    onsaveAsTemplate: (draft: { name: string; description: string; body: string }) => void;
  } = $props();

  const target = untrack(() => entry.target);
  const uid = $props.id();
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  let exists = $state(untrack(() => entry.exists));
  let path = $state(untrack(() => entry.path));
  let original = $state("");
  let body = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let pick = $state(untrack(() => templates[0]?.name ?? ""));
  let closed = false;
  let request = 0;

  const templateOptions = $derived(templates.map((item) => ({ value: item.name, label: item.description || item.name })));
  const picked = $derived(templates.find((item) => item.name === pick) ?? null);
  const canSave = $derived(!loading && loadError === null && !busy && (exists ? body !== original : body.trim() !== ""));
  const shownPath = $derived(displayInstructionPath(path, null));

  onMount(() => {
    void load();
    return () => { closed = true; };
  });

  function reason(e: unknown, fallback: string): string {
    return stripReason(typeof e === "string" ? e : e instanceof Error ? e.message : fallback);
  }

  async function load(): Promise<void> {
    const current = ++request;
    loading = true;
    loadError = null;
    try {
      const content = await instructionFileRead(target);
      if (closed || current !== request) return;
      exists = content.exists;
      path = content.path;
      original = content.body;
      body = content.body;
    } catch (e) {
      if (!closed && current === request) loadError = reason(e, t("settings.instructions.file.error.load"));
    } finally {
      if (!closed && current === request) loading = false;
    }
  }

  function insert(mode: "append" | "replace"): void {
    if (!picked) return;
    body = mode === "replace" ? picked.body : composeAppliedPreview(body, picked.body, "append");
  }

  async function save(): Promise<void> {
    if (!canSave) return;
    busy = true;
    error = null;
    try {
      const saved = await instructionFileSave(target, body);
      if (!closed) onsaved(saved.path);
    } catch (e) {
      if (!closed) error = reason(e, t("settings.instructions.file.error.save"));
    } finally { busy = false; }
  }

  async function remove(): Promise<void> {
    if (busy || !exists) return;
    const ok = await askConfirm(t("settings.instructions.file.delete.confirm", { path: shownPath }), {
      kind: "warning", danger: true, okLabel: t("settings.instructions.file.delete"),
    });
    if (!ok || closed) return;
    busy = true;
    error = null;
    try {
      await instructionFileDelete(target);
      if (!closed) ondeleted(path);
    } catch (e) {
      if (!closed) error = reason(e, t("settings.instructions.file.error.delete"));
    } finally { busy = false; }
  }

  function saveAsTemplate(): void {
    if (body.trim() === "") return;
    const name = suggestTemplateName(entry.label, projectName, templates.map((item) => item.name));
    const description = projectName ? `${projectName} · ${entry.label}` : entry.label;
    onsaveAsTemplate({ name, description, body });
  }
</script>

<SettingsSubView title={projectName ? `${projectName} · ${entry.label}` : entry.label}
  back={backLabel ?? t("settings.instructions.back")} backAria={backAria ?? t("settings.instructions.back.aria")} {onback}>
  <p class="file-path">
    <span class="mono" title={path}>{shownPath}</span>
    {#if !loading && !loadError && !exists}<StatusChip tone="off">{t("settings.instructions.file.new")}</StatusChip>{/if}
  </p>
  {#if loading}
    <p class="note" role="status">{t("settings.instructions.file.loading")}</p>
  {:else if loadError}
    <p class="field-error" role="alert">{loadError}</p>
    <button type="button" class="btn btn-sm btn-ghost" onclick={() => void load()}>{t("settings.instructions.retry")}</button>
  {:else}
    <form onsubmit={(ev) => { ev.preventDefault(); void save(); }}>
      <fieldset class="file-form" disabled={busy}>
        <legend class="sr-only">{entry.label}</legend>
        {#if templates.length > 0}
          <div class="insert-row">
            <span class="insert-label" id="{uid}-template-label">{t("settings.instructions.file.template")}</span>
            <div class="insert-pick">
              <Dropdown id="{uid}-template" bind:value={pick} options={templateOptions} disabled={busy} labelledby="{uid}-template-label" />
            </div>
            <button type="button" class="btn btn-sm btn-secondary" disabled={busy || !picked}
              onclick={() => insert("append")}>{t("settings.instructions.file.template.append")}</button>
            <button type="button" class="btn btn-sm btn-ghost" disabled={busy || !picked}
              onclick={() => insert("replace")}>{t("settings.instructions.file.template.replace")}</button>
          </div>
          <p class="note">{t("settings.instructions.file.template.help")}</p>
        {/if}
        <label class="body-label" for="{uid}-body">{t("settings.instructions.file.body")}</label>
        <textarea id="{uid}-body" class="value body-input" bind:value={body} rows="18" spellcheck="false"
          aria-describedby="{uid}-body-help"></textarea>
        <p class="note" id="{uid}-body-help">{t("settings.instructions.file.body.help")}</p>
      </fieldset>
      {#if error}<p class="field-error" role="alert">{error}</p>{/if}
      <div class="form-actions">
        {#if exists}
          <button type="button" class="btn btn-sm btn-ghost delete" disabled={busy}
            onclick={() => void remove()}>{t("settings.instructions.file.delete")}</button>
        {/if}
        <button type="button" class="btn btn-sm btn-secondary" disabled={busy || body.trim() === ""}
          title={t("settings.instructions.file.save_template.title")} onclick={saveAsTemplate}>{t("settings.instructions.file.save_template")}</button>
        <span class="spacer"></span>
        <button type="button" class="btn btn-sm btn-ghost" onclick={onback}>{t("settings.actions.cancel")}</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={!canSave}>{t("settings.actions.save")}</button>
      </div>
    </form>
  {/if}
</SettingsSubView>

<style>
  .file-path { display: flex; align-items: center; gap: var(--space-2); min-width: 0; margin: 0 0 var(--space-2); }
  .mono { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: var(--t-xs); color: var(--fg-2); }
  .file-form { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; margin: 0; padding: 0; border: 0; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .insert-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-width: 0; }
  .insert-label, .body-label { font-size: var(--t-xs); color: var(--fg-2); }
  .insert-pick { flex: 1 1 160px; min-width: 0; }
  .body-input { box-sizing: border-box; width: 100%; min-width: 0; min-height: 320px; font-family: var(--font-mono); line-height: 1.5; resize: vertical; }
  .note { margin: 0; color: var(--fg-2); font-size: var(--t-xs); line-height: 1.5; }
  .field-error { margin: 0; color: var(--err); font-size: var(--t-xs); overflow-wrap: anywhere; }
  .form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-3); }
  .spacer { flex: 1 1 auto; }
  .delete:hover { color: var(--err); background: var(--err-soft); }
</style>
