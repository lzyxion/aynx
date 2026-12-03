<script lang="ts">
  import { onMount } from "svelte";
  import {
    instructionFileRead, instructionTemplateApply,
    type ApplyMode, type InstructionTarget, type InstructionTemplate,
  } from "$lib/context";
  import { projects } from "$lib/app/project-list.svelte.js";
  import {
    composeAppliedPreview, displayInstructionPath, instructionTargetKey, normalizeInstructionSubpath,
  } from "$lib/settings/model/instruction-form";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import Dropdown from "$lib/Dropdown.svelte";
  import SettingsSubView from "./SettingsSubView.svelte";
  import ChoiceChips, { type ChoiceEntry } from "./ChoiceChips.svelte";

  /** 템플릿을 고른 파일에 한 번 넣는다 — 넣기 전에 대상 파일을 읽어 결과를 그대로 보여 준다. 표식 주석은 없다. */
  let { template, onback, onapplied }: {
    template: InstructionTemplate;
    onback: () => void;
    onapplied: (path: string) => void;
  } = $props();

  const uid = $props.id();
  const scopes: readonly ChoiceEntry[] = [
    ["global", "settings.instructions.scope.global"], ["project", "settings.instructions.scope.project"],
  ];
  const modes: readonly ChoiceEntry[] = [
    ["append", "settings.instructions.apply.mode.append"], ["replace", "settings.instructions.apply.mode.replace"],
  ];
  const agentOptions = [
    { value: "claude", label: "Claude Code · ~/.claude/CLAUDE.md" },
    { value: "codex", label: "Codex · ~/.codex/AGENTS.md" },
  ] as const;
  /** 적용은 루트 파일 둘만 — 나머지 허용 파일은 [지침 파일]에서 직접 고친다 */
  const files = ["AGENTS.md", "CLAUDE.md"] as const;

  const knownProjects = $derived(projects());
  let scope = $state<"global" | "project">("global");
  let agent = $state<"claude" | "codex">("claude");
  let projectId = $state(projects()[0]?.id ?? "");
  let file = $state<(typeof files)[number]>("AGENTS.md");
  let subpath = $state("");
  let mode = $state<ApplyMode>("append");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let closed = false;

  type Probe =
    | { key: string; state: "checking" }
    | { key: string; state: "ready"; exists: boolean; path: string; body: string }
    | { key: string; state: "error"; reason: string };
  let probe = $state<Probe | null>(null);
  let request = 0;

  const project = $derived(knownProjects.find((item) => item.id === projectId) ?? null);
  const normalizedSubpath = $derived(normalizeInstructionSubpath(subpath));
  const subpathBad = $derived(scope === "project" && normalizedSubpath === undefined);
  const target = $derived.by((): InstructionTarget | null => {
    if (scope === "global") return { kind: "global", agent };
    if (!project || normalizedSubpath === undefined) return null;
    return { kind: "project", projectId: project.id, file, subpath: normalizedSubpath };
  });
  const targetKey = $derived(target ? instructionTargetKey(target) : null);
  const current = $derived(probe && probe.key === targetKey ? probe : null);
  const ready = $derived(current?.state === "ready" ? current : null);
  const effectiveMode = $derived<ApplyMode>(ready?.exists ? mode : "replace");
  const preview = $derived(ready ? composeAppliedPreview(ready.exists ? ready.body : null, template.body, effectiveMode) : "");
  const projectOptions = $derived(knownProjects.map((item) => ({
    value: item.id, label: item.host ? `${item.name} (${item.host})` : item.name,
  })));

  onMount(() => () => { closed = true; });

  // 대상이 바뀔 때마다 읽는다 — 하위 폴더를 치는 동안은 잠깐 기다린다
  $effect(() => {
    const next = target;
    const key = targetKey;
    if (!next || !key) { probe = null; return; }
    const id = ++request;
    probe = { key, state: "checking" };
    const timer = setTimeout(() => void read(id, key, next), scope === "project" ? 250 : 0);
    return () => clearTimeout(timer);
  });

  function reason(e: unknown, fallback: string): string {
    return stripReason(typeof e === "string" ? e : e instanceof Error ? e.message : fallback);
  }

  async function read(id: number, key: string, next: InstructionTarget): Promise<void> {
    try {
      const content = await instructionFileRead(next);
      if (closed || id !== request) return;
      probe = { key, state: "ready", exists: content.exists, path: content.path, body: content.body };
    } catch (e) {
      if (closed || id !== request) return;
      probe = { key, state: "error", reason: reason(e, t("settings.instructions.apply.error.read")) };
    }
  }

  async function apply(): Promise<void> {
    if (busy || !target || !ready) return;
    busy = true;
    error = null;
    try {
      const res = await instructionTemplateApply(template.name, target, effectiveMode);
      if (!closed) onapplied(res.path);
    } catch (e) {
      if (!closed) error = reason(e, t("settings.instructions.apply.error"));
    } finally { busy = false; }
  }
</script>

<SettingsSubView title={t("settings.instructions.apply.title")}
  back={t("settings.instructions.back")} backAria={t("settings.instructions.back.aria")} {onback}>
  <p class="note lead">{t("settings.instructions.apply.lead", { name: template.description || template.name })}</p>
  <form onsubmit={(ev) => { ev.preventDefault(); void apply(); }}>
    <fieldset class="apply-form" disabled={busy}>
      <legend class="sr-only">{t("settings.instructions.apply.title")}</legend>
      <div class="field">
        <span id="{uid}-scope-label">{t("settings.instructions.apply.scope")}</span>
        <ChoiceChips id="{uid}-scope" labelledby="{uid}-scope-label" entries={scopes} value={scope} disabled={busy}
          onpick={(key) => { scope = key === "project" ? "project" : "global"; }} />
      </div>
      {#if scope === "global"}
        <div class="field">
          <span id="{uid}-agent-label">{t("settings.instructions.apply.agent")}</span>
          <div class="pick">
            <Dropdown id="{uid}-agent" bind:value={agent} options={agentOptions} disabled={busy} labelledby="{uid}-agent-label" />
          </div>
        </div>
      {:else if knownProjects.length === 0}
        <p class="note">{t("settings.instructions.projects.empty")}</p>
      {:else}
        <div class="field">
          <span id="{uid}-project-label">{t("settings.instructions.apply.project")}</span>
          <div class="pick">
            <Dropdown id="{uid}-project" bind:value={projectId} options={projectOptions} disabled={busy} labelledby="{uid}-project-label" />
          </div>
          {#if project?.host}<p class="note">{t("settings.instructions.apply.remote")}</p>{/if}
        </div>
        <div class="field">
          <span id="{uid}-file-label">{t("settings.instructions.apply.file")}</span>
          <!-- 파일 이름은 번역하지 않는 글자라 ChoiceChips(번역 키) 대신 같은 모양의 칩을 직접 그린다 -->
          <div class="opt-chips choice-chips" id="{uid}-file" role="group" aria-labelledby="{uid}-file-label">
            {#each files as name (name)}
              <button type="button" class="opt-chip mono" class:active={file === name} aria-pressed={file === name}
                data-value={name} disabled={busy} onclick={() => { file = name; }}><span>{name}</span></button>
            {/each}
          </div>
        </div>
        <div class="field">
          <label for="{uid}-subpath">{t("settings.instructions.field.subpath")}</label>
          <input id="{uid}-subpath" class="value" bind:value={subpath} placeholder="packages/api" autocomplete="off" spellcheck="false"
            aria-invalid={subpathBad}
            aria-describedby={uid + "-subpath-help" + (subpathBad ? " " + uid + "-subpath-error" : "")} />
          <p class="note" id="{uid}-subpath-help">{t("settings.instructions.subpath.help")}</p>
          {#if subpathBad}<p class="field-error" id="{uid}-subpath-error" role="alert">{t("settings.instructions.error.subpath")}</p>{/if}
        </div>
      {/if}

      {#if current?.state === "checking"}
        <p class="note" role="status">{t("settings.instructions.apply.checking")}</p>
      {:else if current?.state === "error"}
        <p class="field-error" role="alert">{current.reason}</p>
      {:else if ready}
        <div class="target" role="status">
          <span class="target-path" title={ready.path}>{displayInstructionPath(ready.path, null)}</span>
          <span class="note">{t(ready.exists ? "settings.instructions.apply.exists" : "settings.instructions.apply.new")}</span>
        </div>
        {#if ready.exists}
          <div class="field">
            <span id="{uid}-mode-label">{t("settings.instructions.apply.mode")}</span>
            <ChoiceChips id="{uid}-mode" labelledby="{uid}-mode-label" entries={modes} value={mode} disabled={busy}
              onpick={(key) => { mode = key === "replace" ? "replace" : "append"; }} />
          </div>
        {/if}
        <details class="preview">
          <summary>{t("settings.instructions.apply.preview")}</summary>
          <pre class="preview-body">{preview || t("settings.instructions.apply.preview.empty")}</pre>
        </details>
      {/if}
    </fieldset>
    {#if error}<p class="field-error" role="alert">{error}</p>{/if}
    <div class="form-actions">
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={onback}>{t("settings.actions.cancel")}</button>
      <button type="submit" class="btn btn-sm btn-primary" disabled={busy || !ready}>{t("settings.instructions.apply.submit")}</button>
    </div>
  </form>
</SettingsSubView>

<style>
  .lead { margin: 0 0 var(--space-3); }
  .apply-form { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; margin: 0; padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-md); }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .field { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); min-width: 0; }
  .field > label, .field > span { font-size: var(--t-xs); color: var(--fg-2); }
  .field > .value { box-sizing: border-box; width: 100%; min-width: 0; }
  .pick { width: 100%; min-width: 0; }
  .mono, .target-path { font-family: var(--font-mono); }
  .target { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .target-path { overflow-wrap: anywhere; font-size: var(--t-xs); color: var(--fg-1); }
  .note { margin: 0; color: var(--fg-2); font-size: var(--t-xs); line-height: 1.5; }
  .field-error { margin: 0; color: var(--err); font-size: var(--t-xs); overflow-wrap: anywhere; }
  .preview summary { cursor: pointer; font-size: var(--t-xs); color: var(--fg-2); }
  .preview-body { box-sizing: border-box; max-height: 320px; margin: var(--space-2) 0 0; padding: var(--space-2); overflow: auto; font-family: var(--font-mono); font-size: var(--t-xs); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--m3-surface-container-highest); border-radius: var(--radius-md); }
  .form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-3); }
  .spacer { flex: 1 1 auto; }
</style>
