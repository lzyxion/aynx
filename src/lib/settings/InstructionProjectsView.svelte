<script lang="ts">
  import type { Snippet } from "svelte";
  import type { InstructionFileEntry } from "$lib/context";
  import {
    filterInstructionProjectGroups, instructionTargetKey, type InstructionFileGroup,
  } from "$lib/settings/model/instruction-form";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import ChoiceChips, { type ChoiceEntry } from "./ChoiceChips.svelte";
  import SettingsSubView from "./SettingsSubView.svelte";

  /**
   * 설정 › 지침 › 프로젝트 지침 — 프로젝트가 많아도 요약이 길어지지 않게 여기로 뺐다.
   * 찾는 글자 · 필터는 부모가 쥔다: 파일 편집에 갔다 와도 남고, 지침 섹션을 떠나면 지워진다.
   * 줄 마크업은 요약의 전역 줄과 같은 부모 snippet(`row`)이다.
   */
  let {
    groups,
    loaded,
    loading,
    error,
    notice,
    query = $bindable(""),
    onlyExisting = $bindable(false),
    labelOf,
    row,
    onrefresh,
    onback,
  }: {
    /** 프로젝트 묶음만 */
    groups: readonly InstructionFileGroup[];
    /** 목록을 한 번이라도 받았는가 — 받기 전에는 빈 상태를 그리지 않는다 */
    loaded: boolean;
    loading: boolean;
    error: string | null;
    notice: string | null;
    query?: string;
    onlyExisting?: boolean;
    labelOf: (group: InstructionFileGroup) => string;
    row: Snippet<[InstructionFileEntry, InstructionFileGroup]>;
    onrefresh: () => void;
    onback: () => void;
  } = $props();

  const filters: readonly ChoiceEntry[] = [
    ["all", "settings.instructions.projects.filter.all"], ["existing", "settings.instructions.projects.filter.existing"],
  ];
  const filtered = $derived(filterInstructionProjectGroups(groups, query, onlyExisting, labelOf));
</script>

<SettingsSubView title={t("settings.instructions.projects.name")} back={t("settings.instructions.back")}
  backAria={t("settings.instructions.back.aria")} {onback}>
  <div class="tools">
    <input type="search" class="value project-search" placeholder={t("settings.instructions.projects.search")}
      aria-label={t("settings.instructions.projects.search")} autocomplete="off" spellcheck="false" bind:value={query} />
    <div class="tool-row">
      <ChoiceChips id="instructions-projects-filter" label={t("settings.instructions.projects.filter.aria")} entries={filters}
        value={onlyExisting ? "existing" : "all"} onpick={(key) => (onlyExisting = key === "existing")} />
      <span class="spacer"></span>
      {#if loading}<span class="file-state" role="status">{t("settings.instructions.files.loading")}</span>{/if}
      <button type="button" class="btn btn-sm btn-secondary refresh" disabled={loading} onclick={onrefresh}>
        <UiIcon name="refresh" size={12} /><span>{t("settings.instructions.files.refresh")}</span>
      </button>
    </div>
  </div>
  {#if notice}<p class="note" role="status">{notice}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if loaded}
    {#if groups.length === 0}
      <p class="slist-empty">{t("settings.instructions.projects.empty")}</p>
    {:else if filtered.length === 0}
      <p class="slist-empty">{t("settings.instructions.projects.no_match")}</p>
    {/if}
  {/if}
  {#each filtered as group (group.id)}
    <p class="file-group">{labelOf(group)}</p>
    <ul class="slist" aria-label={labelOf(group)}>
      {#each group.entries as entry (instructionTargetKey(entry.target))}
        {@render row(entry, group)}
      {/each}
    </ul>
  {/each}
</SettingsSubView>

<style>
  .tools { display: flex; flex-direction: column; gap: var(--space-2); margin-bottom: var(--space-3); }
  .tool-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-width: 0; }
  .spacer { flex: 1 1 auto; }
  /* 찾는 글자는 프로젝트 이름 · 경로가 섞여 본문 글꼴이다 — 공용 `.value`(고정폭)를 두 클래스로 덮는다 */
  .value.project-search { font-family: var(--font-ui); font-size: var(--t-sm); }
  .refresh { display: inline-flex; align-items: center; gap: var(--space-1); }
  .file-state { font-size: var(--t-xs); color: var(--fg-2); white-space: nowrap; }
  .note { margin-top: 0; font-size: var(--t-xs); color: var(--fg-2); line-height: 1.5; }
  .error { font-size: var(--t-xs); color: var(--err); overflow-wrap: anywhere; }
  .file-group { margin: var(--space-3) 0 var(--space-1); font-size: var(--t-xs); color: var(--fg-2); overflow-wrap: anywhere; }
</style>
