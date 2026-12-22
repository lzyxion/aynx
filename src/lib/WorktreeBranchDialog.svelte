<script lang="ts">
  // Escape 는 여기서 끊는다 — 뒤의 독까지 닫지 않게.
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { trapTab } from "$lib/focus-trap";
  import DeletionProgress from "./DeletionProgress.svelte";
  import {
    branchRemoving,
    cancelWorktreeBranch,
    pickBranch,
    submitWorktreeBranch,
    worktreeBranchDialog,
  } from "$lib/app/worktree-branch.svelte.js";

  const d = $derived(worktreeBranchDialog());

  let submitEl = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    if (d) submitEl?.focus();
  });

  let modalEl = $state<HTMLElement | null>(null);

  function onKeydown(ev: KeyboardEvent) {
    if (modalEl && trapTab(ev, modalEl)) return;
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    cancelWorktreeBranch();
  }
</script>

{#if d}
  <div class="overlay">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="modal glass-raised"
      role="dialog"
      aria-modal="true"
      aria-labelledby="worktree-branch-title"
      tabindex="-1"
      data-worktree-branch="delete"
      bind:this={modalEl}
      onkeydown={onKeydown}
    >
      <div class="glass-scroll">
      <h2 id="worktree-branch-title">{t("app.projects.worktrees.branch.delete.title")}</h2>
      <p class="lead">{t("app.projects.worktrees.branch.delete.lead")}</p>
      <div class="list" role="radiogroup" aria-label={t("app.projects.worktrees.branch.list.aria")}>
        {#each d.choices.deletable as b (b)}
          {@const deleting = branchRemoving(d.project, b)}
          <label class="pick" class:deleting>
            <input
              type="radio"
              name="worktree-branch-pick"
              data-worktree-branch-pick={b}
              checked={d.picked === b}
              disabled={deleting}
              onchange={() => pickBranch(b)}
            />
            <span>{b}</span>
            {#if deleting}<DeletionProgress />{/if}
          </label>
        {/each}
      </div>

      <div class="actions">
        <button type="button" class="btn btn-secondary" onclick={() => cancelWorktreeBranch()}
          >{t("app.projects.worktrees.branch.cancel")}</button
        >
        <button
          type="button"
          class="btn danger"
          data-worktree-branch-submit
          bind:this={submitEl}
          disabled={!d.picked || branchRemoving(d.project, d.picked)}
          onclick={() => void submitWorktreeBranch()}>{t("app.projects.worktrees.branch.delete.submit")}</button
        >
      </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* `WorktreeRemoveDialog.svelte` 의 `.overlay`/`.modal` 과 **같은 값**이다 */
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-4);
    background: var(--bg-overlay);
  }

  .modal {
    box-sizing: border-box;
    width: 100%;
    max-width: calc(440px + 2 * var(--space-4) + 2px);
    max-height: calc(100vh - 32px);
    display: flex;
    flex-direction: column;
    overflow: hidden; /* 스크롤은 안쪽 `.glass-scroll` — 흐림 층이 밑동까지 덮게 */
    background: var(--glass-raised, var(--surface-raised-solid));
    border: 1px solid transparent;
    border-radius: var(--radius-surface);
    box-shadow: var(--shadow-raised);
  }

  .glass-scroll {
    padding: var(--space-4);
  }

  .modal h2 {
    margin: 0 0 var(--space-2);
    font-size: var(--t-md);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
  }

  .lead {
    margin: 0 0 var(--space-3);
    font-size: var(--t-sm);
    line-height: 1.55;
    color: var(--fg-2);
    overflow-wrap: anywhere;
  }

  .pick {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--t-sm);
    color: var(--fg-1);
    cursor: pointer;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-height: 240px;
    overflow-y: auto;
    margin: 0 0 var(--space-4);
  }

  .pick span {
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
  }

  .pick.deleting { opacity: 0.65; cursor: default; }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }

  .danger {
    color: var(--on-accent);
    background: var(--err);
    font-weight: var(--fw-semibold);
  }

  .danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--err) 88%, var(--fg));
  }
</style>
