<script lang="ts">
  import { tick, untrack } from "svelte";
  import {
    instructionFilesList, instructionsList, sideChatInstructionsLoad,
    type InstructionFileEntry, type InstructionTemplate, type InstructionTemplateList,
  } from "$lib/context";
  import { projects } from "$lib/app/project-list.svelte.js";
  import {
    displayInstructionPath, formatInstructionBytes, groupInstructionFiles, instructionTargetKey, summarizeProjectFiles,
    type InstructionFileGroup, type InstructionTemplateForm,
  } from "$lib/settings/model/instruction-form";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import UiIcon from "$lib/UiIcon.svelte";
  import InfoNote from "./InfoNote.svelte";
  import StatusChip from "./StatusChip.svelte";
  import SubViewStack from "./SubViewStack.svelte";
  import InstructionEditor from "./InstructionEditor.svelte";
  import InstructionFileEditor from "./InstructionFileEditor.svelte";
  import InstructionProjectsView from "./InstructionProjectsView.svelte";
  import InstructionTemplateApply from "./InstructionTemplateApply.svelte";
  import SideChatInstructionEditor from "./SideChatInstructionEditor.svelte";

  /** 지침은 설정 창 [저장]/[취소]와 무관하게 즉시 저장한다 — 파일 편집은 그 파일에, 템플릿은 라이브러리에 */
  let { active = true, onloaded }: { active?: boolean; onloaded?: () => void } = $props();
  let list = $state<InstructionTemplateList>({ items: [], broken: [] });
  let loading = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  /** 못 읽었으면 `null` — 줄은 서되 편집은 막는다 */
  let sideText = $state<string | null>(null);
  let request = 0;
  /** 지침 파일 — 템플릿 읽기와 따로 돈다(원격은 연결을 빌려 몇 초 걸린다). 다시 읽는 동안 지난 결과를 둔다. */
  let files = $state<InstructionFileEntry[] | null>(null);
  let filesLoading = $state(false);
  let filesError = $state<string | null>(null);
  let filesRequest = 0;
  const fileGroups = $derived(files ? groupInstructionFiles(files, projects().map((project) => project.id)) : []);
  const globalGroup = $derived(fileGroups.find((group) => group.scope === "global") ?? null);
  const projectGroups = $derived(fileGroups.filter((group) => group.scope === "project"));
  const projectSummary = $derived(summarizeProjectFiles(projectGroups));
  /** 프로젝트 하위 화면의 찾기 · 필터 — 파일 편집에 갔다 와도 남고, 섹션을 떠나면 지운다 */
  let projectQuery = $state("");
  let projectOnlyExisting = $state(false);
  const agentNames: Record<string, string> = { claude: "Claude Code", codex: "Codex" };

  type View =
    | { kind: "summary" }
    | { kind: "projects" }
    | { kind: "file"; entry: InstructionFileEntry; projectName: string | null; from: "summary" | "projects" }
    | { kind: "add"; draft?: InstructionTemplateForm }
    | { kind: "edit"; name: string }
    | { kind: "apply"; name: string }
    | { kind: "side-chat" };
  let view = $state<View>({ kind: "summary" });
  let dir = $state<"fwd" | "back" | null>(null);
  let rootEl = $state<HTMLElement | null>(null);
  let addBtn = $state<HTMLButtonElement | null>(null);
  let sideBtn = $state<HTMLButtonElement | null>(null);
  /** 요약 · 프로젝트 하위 화면으로 돌아갈 때 포커스를 돌려줄 줄 — `data-focus` 값 */
  let returnTo: string | null = null;
  let projectReturnTo: string | null = null;
  let addSeq = 0;
  const viewKey = $derived(
    view.kind === "file" ? "file-" + instructionTargetKey(view.entry.target)
      : view.kind === "edit" || view.kind === "apply" ? view.kind + "-" + view.name
        : view.kind === "add" ? "add-" + addSeq : view.kind,
  );
  const editing = $derived.by(() => {
    const current = view;
    return current.kind === "edit" ? list.items.find((item) => item.name === current.name) ?? null : null;
  });
  const applying = $derived.by(() => {
    const current = view;
    return current.kind === "apply" ? list.items.find((item) => item.name === current.name) ?? null : null;
  });
  const onescape = $derived(view.kind === "summary" ? null : back);

  $effect(() => {
    if (!active) {
      request++;
      filesRequest++;
      loading = false;
      filesLoading = false;
      untrack(() => {
        projectQuery = "";
        projectOnlyExisting = false;
        void closeSub(false);
      });
    } else untrack(() => void refresh());
  });

  function reason(e: unknown, fallback: string): string {
    return stripReason(typeof e === "string" ? e : e instanceof Error ? e.message : fallback);
  }

  async function refresh(): Promise<void> {
    if (!active) return;
    const current = ++request;
    loading = true;
    error = null;
    void loadFiles();
    try {
      const side = sideChatInstructionsLoad().then((text) => text, () => null);
      const templates = await instructionsList();
      const sideLoaded = await side;
      if (current !== request) return;
      sideText = sideLoaded;
      list = templates;
      onloaded?.();
    } catch (e) {
      if (current === request) error = reason(e, t("settings.instructions.error.load"));
    } finally {
      if (current === request) loading = false;
    }
  }

  async function loadFiles(): Promise<void> {
    if (!active) return;
    const current = ++filesRequest;
    filesLoading = true;
    try {
      const entries = await instructionFilesList();
      if (current !== filesRequest) return;
      files = entries;
      filesError = null;
    } catch (e) {
      if (current !== filesRequest) return;
      files = null;
      filesError = reason(e, t("settings.instructions.files.error.load"));
    } finally {
      if (current === filesRequest) filesLoading = false;
    }
  }

  function projectName(projectId: string | null): string | null {
    if (projectId === null) return null;
    return projects().find((project) => project.id === projectId)?.name ?? t("settings.instructions.project.unknown", { id: projectId });
  }
  function groupLabel(group: InstructionFileGroup): string {
    if (group.scope === "global") return t("settings.instructions.scope.global");
    const name = projectName(group.projectId) ?? "";
    return group.host ? `${name} (${group.host})` : name;
  }
  function projectBase(projectId: string | null): string | null {
    return projectId ? projects().find((project) => project.id === projectId)?.path ?? null : null;
  }
  function fileTitle(entry: InstructionFileEntry): string {
    return entry.target.kind === "global" ? agentNames[entry.target.agent] ?? entry.target.agent : entry.label;
  }
  function fileDetail(entry: InstructionFileEntry): string {
    if (entry.reason && (entry.status === "unavailable" || entry.status === "error")) return stripReason(entry.reason);
    const path = entry.target.kind === "global" ? displayInstructionPath(entry.path, null)
      : displayInstructionPath(entry.path, entry.host ? null : projectBase(entry.target.projectId));
    return entry.status === "missing" ? `${path} · ${t("settings.instructions.files.create")}` : path;
  }
  function fileState(entry: InstructionFileEntry): { tone: "ok" | "off" | "idle" | "bad"; text: string } {
    switch (entry.status) {
      case "ready":
        return { tone: "ok", text: entry.bytes === null ? t("settings.instructions.files.state.ready") : formatInstructionBytes(entry.bytes) };
      case "missing":
        return { tone: "off", text: t("settings.instructions.files.state.missing") };
      case "unavailable":
        return { tone: "idle", text: t(entry.host ? "settings.instructions.files.state.remote" : "settings.instructions.files.state.skipped") };
      default:
        return { tone: "bad", text: t("settings.instructions.files.state.error") };
    }
  }
  const openable = (entry: InstructionFileEntry): boolean => entry.status === "ready" || entry.status === "missing";
  const fileFocus = (entry: InstructionFileEntry): string => "file:" + instructionTargetKey(entry.target);

  function openSub(next: View, focus: string | null = null): void {
    if (loading) return;
    if (view.kind === "summary") returnTo = focus;
    else if (view.kind === "projects") projectReturnTo = focus;
    if (next.kind === "add") addSeq++;
    dir = "fwd";
    view = next;
    const panel = rootEl?.closest<HTMLElement>(".settings-panel");
    if (panel) panel.scrollTop = 0;
  }
  function openFile(entry: InstructionFileEntry, group: InstructionFileGroup, from: "summary" | "projects"): void {
    openSub({ kind: "file", entry, projectName: projectName(group.projectId), from }, fileFocus(entry));
  }

  /** 프로젝트 하위 화면에서 연 파일만 그리로 돌아간다 — 나머지 하위 화면의 부모는 요약이다 */
  const parentOf = (current: View): "summary" | "projects" =>
    current.kind === "file" && current.from === "projects" ? "projects" : "summary";

  /** `returnFocus` 가 거짓이면(섹션을 떠남 · 팔레트 앵커) 어디서든 요약으로 곧장 간다. `focus` 를 안 주면 들어올 때 적어 둔 줄. */
  async function closeSub(returnFocus: boolean, focus?: string | null): Promise<void> {
    if (view.kind === "summary") return;
    const fromSide = view.kind === "side-chat";
    const to = returnFocus ? parentOf(view) : "summary";
    let target: string | null;
    dir = returnFocus ? "back" : null;
    if (to === "projects") {
      target = focus === undefined ? projectReturnTo : focus;
      view = { kind: "projects" };
    } else {
      target = focus === undefined ? returnTo : focus;
      returnTo = null;
      view = { kind: "summary" };
    }
    projectReturnTo = null;
    if (!returnFocus) return;
    await tick();
    // 프로젝트 하위 화면은 줄을 못 찾으면(필터로 빠짐) SettingsSubView 가 잡은 뒤로 단추에 둔다
    const el = (target ? rootEl?.querySelector<HTMLElement>('[data-focus="' + CSS.escape(target) + '"]') : null)
      ?? (to === "projects" ? null : fromSide ? sideBtn : addBtn);
    el?.scrollIntoView({ block: "nearest" });
    el?.focus({ preventScroll: true });
  }
  function back(): void { void closeSub(true); }
  /** 팔레트의 앵커는 요약에 있으므로 같은 섹션의 하위 화면에서도 먼저 요약을 연다. */
  export function showSummary(): void { void closeSub(false); }

  function put(item: InstructionTemplate, previousName: string | null): void {
    list = { ...list, items: [...list.items.filter((old) => old.name !== previousName && old.name !== item.name), item]
      .sort((a, b) => a.name.localeCompare(b.name)) };
  }
  function templateSaved(item: InstructionTemplate): void {
    put(item, view.kind === "edit" ? view.name : null);
    notice = t("settings.instructions.saved");
    void closeSub(true, "tpl:" + item.name);
  }
  function templateDeleted(): void {
    const name = view.kind === "edit" ? view.name : null;
    list = { ...list, items: list.items.filter((item) => item.name !== name) };
    notice = t("settings.instructions.deleted");
    void closeSub(true, "add");
  }
  const fileNotices = {
    saved: "settings.instructions.files.saved",
    deleted: "settings.instructions.files.deleted",
    applied: "settings.instructions.files.applied",
  } as const;
  function fileChanged(key: keyof typeof fileNotices, path: string): void {
    notice = t(fileNotices[key], { path: displayInstructionPath(path, null) });
    void loadFiles();
    void closeSub(true);
  }
  function sideSaved(text: string): void {
    sideText = text;
    notice = t("settings.instructions.side_chat.saved");
    void closeSub(true);
  }
</script>

<!-- 지침 파일 줄 하나 — 요약의 전역과 프로젝트 하위 화면이 같이 쓴다(스타일도 이 파일의 것) -->
{#snippet fileRow(entry: InstructionFileEntry, group: InstructionFileGroup, from: "summary" | "projects")}
  {@const title = fileTitle(entry)}
  {@const detail = fileDetail(entry)}
  {@const chip = fileState(entry)}
  <li class="slist-row">
    <button type="button" class="slist-open file-open" data-focus={fileFocus(entry)}
      disabled={loading || !openable(entry)} title={entry.reason ? stripReason(entry.reason) : entry.path}
      aria-label={t("settings.instructions.files.open.aria", { path: entry.path })}
      onclick={() => openFile(entry, group, from)}>
      <span class="slist-lead" aria-hidden="true"><UiIcon name="file-text" size={16} /></span>
      <span class="slist-text">
        <span class="slist-title">
          <span class="slist-name" class:mono={entry.target.kind === "project"}>{title}</span>
          <StatusChip tone={chip.tone}>{chip.text}</StatusChip>
        </span>
        <span class="slist-sup detail" class:mono={!entry.reason}>{detail}</span>
      </span>
    </button>
    <span class="slist-trail">
      {#if openable(entry)}<span class="slist-chev" aria-hidden="true"><UiIcon name="chevron" size={16} /></span>{/if}
    </span>
  </li>
{/snippet}
{#snippet projectFileRow(entry: InstructionFileEntry, group: InstructionFileGroup)}
  {@render fileRow(entry, group, "projects")}
{/snippet}

<SubViewStack view={viewKey} {dir} {onescape} bind:root={rootEl}>
  {#if view.kind === "file"}
    {@const fromProjects = view.from === "projects"}
    <InstructionFileEditor entry={view.entry} templates={list.items} projectName={view.projectName}
      backLabel={fromProjects ? t("settings.instructions.projects.name") : undefined}
      backAria={fromProjects ? t("settings.instructions.projects.back.aria") : undefined} onback={back}
      onsaved={(path) => fileChanged("saved", path)} ondeleted={(path) => fileChanged("deleted", path)}
      onsaveAsTemplate={(draft) => openSub({ kind: "add", draft })} />
  {:else if view.kind === "projects"}
    <InstructionProjectsView groups={projectGroups} loaded={files !== null} loading={filesLoading} error={filesError} {notice}
      bind:query={projectQuery} bind:onlyExisting={projectOnlyExisting} labelOf={groupLabel} row={projectFileRow}
      onrefresh={() => void loadFiles()} onback={back} />
  {:else if view.kind === "add"}
    <InstructionEditor item={null} draft={view.draft ?? null} onback={back} onsaved={templateSaved} ondeleted={templateDeleted} />
  {:else if view.kind === "edit"}
    <InstructionEditor item={editing} onback={back} onsaved={templateSaved} ondeleted={templateDeleted}
      onapply={(name) => openSub({ kind: "apply", name })} />
  {:else if view.kind === "apply" && applying}
    <InstructionTemplateApply template={applying} onback={back} onapplied={(path) => fileChanged("applied", path)} />
  {:else if view.kind === "side-chat"}
    <SideChatInstructionEditor text={sideText ?? ""} onback={back} onsaved={sideSaved} />
  {:else}
    <p class="lead">
      <InfoNote id="instructions-info" label={t("settings.instructions.subhead")} plain>
        {#snippet summary()}{t("settings.instructions.summary")}{/snippet}
        {#snippet note()}{t("settings.instructions.note")}{/snippet}
      </InfoNote>
    </p>
    {#if notice}<p class="note notice" role="status">{notice}</p>{/if}

    <div class="list-head" id="instructions-files">
      <h4 class="subhead">{t("settings.instructions.global.subhead")}</h4>
      <div class="size-row">
        {#if filesLoading}<span class="file-state" role="status">{t("settings.instructions.files.loading")}</span>{/if}
        <button type="button" class="btn btn-sm btn-secondary instruction-action" disabled={filesLoading}
          onclick={() => void loadFiles()}>
          <UiIcon name="refresh" size={12} /><span>{t("settings.instructions.files.refresh")}</span>
        </button>
      </div>
    </div>
    <p class="note files-note">{t("settings.instructions.files.note")}</p>
    {#if filesError}
      <p class="error" role="alert">{filesError}</p>
    {:else if files && !globalGroup}
      <p class="slist-empty">{t("settings.instructions.files.empty")}</p>
    {/if}
    {#if globalGroup}
      {@const group = globalGroup}
      <ul class="slist" aria-label={t("settings.instructions.global.subhead")}>
        {#each group.entries as entry (instructionTargetKey(entry.target))}
          {@render fileRow(entry, group, "summary")}
        {/each}
      </ul>
    {/if}

    <h4 class="subhead">{t("settings.instructions.projects.subhead")}</h4>
    <ul class="slist" aria-label={t("settings.instructions.projects.subhead")}>
      <li class="slist-row">
        <button type="button" id="instructions-projects" class="slist-open" data-focus="projects" disabled={loading}
          aria-label={t("settings.instructions.projects.open.aria")} onclick={() => openSub({ kind: "projects" }, "projects")}>
          <span class="slist-lead" aria-hidden="true"><UiIcon name="folder" size={16} /></span>
          <span class="slist-text">
            <span class="slist-title">
              <span class="slist-name">{t("settings.instructions.projects.name")}</span>
              {#if files !== null}
                {#if projectGroups.length === 0}
                  <StatusChip tone="off">{t("settings.instructions.projects.state.none")}</StatusChip>
                {:else if projectSummary.fileCount > 0}
                  <StatusChip tone="ok">{t("settings.instructions.projects.state.files", { files: projectSummary.fileCount, projects: projectSummary.projectCount })}</StatusChip>
                {:else}
                  <StatusChip tone="off">{t("settings.instructions.projects.state.projects", { projects: projectSummary.projectCount })}</StatusChip>
                {/if}
              {/if}
            </span>
            <span class="slist-sup" class:error-text={!!filesError}>{filesError ?? t("settings.instructions.projects.detail")}</span>
          </span>
        </button>
        <span class="slist-trail"><span class="slist-chev" aria-hidden="true"><UiIcon name="chevron" size={16} /></span></span>
      </li>
    </ul>

    <div class="list-head">
      <h4 class="subhead">{t("settings.instructions.templates.subhead")}</h4>
      <div class="size-row">
        <button type="button" id="instructions-add" class="btn btn-sm btn-secondary instruction-action" bind:this={addBtn}
          data-focus="add" disabled={loading} onclick={() => openSub({ kind: "add" }, "add")}>
          <UiIcon name="plus" size={12} /><span>{t("settings.instructions.add")}</span><UiIcon name="chevron" size={12} />
        </button>
      </div>
    </div>
    <p class="note files-note">{t("settings.instructions.templates.note")}</p>
    {#if loading}<p class="note" role="status">{t("settings.instructions.loading")}</p>{/if}
    {#if error}
      <p class="error" role="alert">{error}</p>
      <button type="button" class="btn btn-sm btn-ghost" disabled={loading} onclick={() => void refresh()}>{t("settings.instructions.retry")}</button>
    {/if}
    <div id="instructions-list">
      {#if list.items.length > 0}
        <ul class="slist" aria-label={t("settings.instructions.list")}>
          {#each list.items as item (item.name)}
            <li class="slist-row">
              <!-- [적용]은 이 단추 밖에 따로 선다 — 단추 안 단추는 무효 마크업이다 -->
              <button type="button" class="slist-open" data-focus={"tpl:" + item.name} disabled={loading}
                aria-label={t("settings.instructions.edit.aria", { name: item.name })}
                onclick={() => openSub({ kind: "edit", name: item.name }, "tpl:" + item.name)}>
                <span class="slist-lead" aria-hidden="true"><UiIcon name="scroll-text" size={16} /></span>
                <span class="slist-text">
                  <span class="slist-title"><span class="slist-name">{item.description || item.name}</span></span>
                  {#if item.description}<span class="slist-sup mono" title={item.name}>{item.name}</span>{/if}
                </span>
              </button>
              <span class="slist-trail">
                <button type="button" class="btn btn-sm btn-ghost" data-focus={"apply:" + item.name} disabled={loading}
                  aria-label={t("settings.instructions.template.apply.aria", { name: item.name })}
                  onclick={() => openSub({ kind: "apply", name: item.name }, "apply:" + item.name)}>{t("settings.instructions.template.apply")}</button>
                <span class="slist-chev" aria-hidden="true"><UiIcon name="chevron" size={16} /></span>
              </span>
            </li>
          {/each}
        </ul>
      {:else if !loading && !error}<p class="slist-empty">{t("settings.instructions.empty")}</p>{/if}
    </div>
    {#each list.broken as broken (broken.name)}
      <p class="error" role="alert">{t("settings.instructions.broken", { name: broken.name, reason: stripReason(broken.reason) })}</p>
    {/each}

    <h4 class="subhead">{t("settings.instructions.side_chat.subhead")}</h4>
    <ul class="slist" aria-label={t("settings.instructions.side_chat.subhead")}>
      <li class="slist-row">
        <button type="button" id="instructions-side-chat" class="slist-open" bind:this={sideBtn}
          disabled={loading || sideText === null} aria-label={t("settings.instructions.side_chat.edit.aria")}
          onclick={() => openSub({ kind: "side-chat" })}>
          <span class="slist-lead" aria-hidden="true"><UiIcon name="chat" size={16} /></span>
          <span class="slist-text">
            <span class="slist-title">
              <span class="slist-name">{t("settings.instructions.side_chat.name")}</span>
              {#if sideText !== null}
                <StatusChip tone={sideText.trim() ? "ok" : "off"}>{t(sideText.trim() ? "settings.instructions.side_chat.state.set" : "settings.instructions.side_chat.state.empty")}</StatusChip>
              {/if}
            </span>
            <span class="slist-sup">{t("settings.instructions.side_chat.detail")}</span>
          </span>
        </button>
        <span class="slist-trail"><span class="slist-chev" aria-hidden="true"><UiIcon name="chevron" size={16} /></span></span>
      </li>
    </ul>
    {#if sideText === null && !loading}<p class="error" role="alert">{t("settings.instructions.side_chat.error.load")}</p>{/if}
  {/if}
</SubViewStack>

<style>
  .instruction-action { display: inline-flex; align-items: center; gap: var(--space-1); }
  .note { font-size: var(--t-xs); color: var(--fg-2); line-height: 1.5; }
  .notice { margin-top: 0; }
  .files-note { margin: 0 0 var(--space-2); }
  .error { font-size: var(--t-xs); color: var(--err); overflow-wrap: anywhere; }
  .file-state { display: inline-flex; align-items: center; font-size: var(--t-xs); color: var(--fg-2); white-space: nowrap; }
  .detail { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* 공용 `.slist-name` · `.slist-sup` 이 UI 글꼴 · 색을 쥐고 있어 세 클래스로 덮는다 */
  .slist .slist-name.mono, .slist .slist-sup.mono { font-family: var(--font-mono); }
  .slist .slist-sup.error-text { color: var(--err); }
</style>
