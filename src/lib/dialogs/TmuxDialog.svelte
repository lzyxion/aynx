<script lang="ts">
  // tmux 세션 모달 — 이 서버의 세션 목록(전환 · 새 타일로 열기 · 끄기)과 새 세션. 상태 · 동작은 `app/tmux-dialog.svelte.ts`.
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { trapTab } from "$lib/focus-trap";
  import { listTmuxSessions, relativeCreated, type TmuxSessionInfo } from "$lib/tmux";
  import { noteTmuxSessions } from "$lib/pane/tmux-sessions.svelte.js";
  import { sessionOf } from "$lib/app/sessions.svelte.js";
  import { findPaneAnywhere } from "$lib/app/tabs.svelte.js";
  import { displayName } from "$lib/app/titles.svelte.js";
  import {
    closeTmuxDialog,
    killTmuxFromDialog,
    openTmuxInNewTile,
    switchTmuxHere,
    tmuxDialogPaneId,
    tmuxDialogVisible,
  } from "$lib/app/tmux-dialog.svelte.js";

  const paneId = $derived(tmuxDialogVisible() ? tmuxDialogPaneId() : null);
  const pane = $derived(paneId === null ? null : findPaneAnywhere(paneId));
  const sessionId = $derived(paneId === null ? null : sessionOf(paneId));
  const current = $derived(pane?.tmux ?? null);

  let modalEl = $state<HTMLElement | null>(null);

  /** `null` = 아직 읽는 중 · 빈 배열 = 세션이 없다 */
  let rows = $state<TmuxSessionInfo[] | null>(null);
  /** 읽지 못한 사유 — "없음" 과 다르다 */
  let failed = $state<string | null>(null);
  let loading = $state(false);

  /**
   * `gen` 으로 늦게 온 응답을 버린다 — `tmux ls` 는 SSH 왕복이라 순서가 보장되지 않아 낡은 목록이 새 목록을 덮는다.
   * 다시 읽는 동안 앞의 목록은 지우지 않는다 — 누르려던 줄이 손 아래에서 없어진다.
   */
  let gen = 0;
  async function load(id: number): Promise<void> {
    const mine = ++gen;
    loading = true;
    failed = null;
    try {
      const list = await listTmuxSessions(id);
      if (mine !== gen) return;
      rows = list;
      noteTmuxSessions(id, list); // 머리줄 칩의 툴팁도 같은 결과를 쓴다
    } catch (e: unknown) {
      if (mine !== gen) return;
      rows ??= [];
      failed = e instanceof Error ? e.message : String(e);
    } finally {
      if (mine === gen) loading = false;
    }
  }

  function reload(): void {
    if (sessionId !== null) void load(sessionId);
  }

  $effect(() => {
    const id = sessionId;
    if (id === null) return;
    rows = null;
    void load(id);
    return () => {
      gen++;
    };
  });

  $effect(() => {
    if (paneId !== null) modalEl?.focus({ preventScroll: true });
  });

  async function kill(s: TmuxSessionInfo): Promise<void> {
    const killed = await killTmuxFromDialog(s);
    if (paneId === null) return;
    // 확인 상자가 포커스를 가져갔다 — 돌려놓지 않으면 Tab 이 뒤 화면을 돈다
    modalEl?.focus({ preventScroll: true });
    if (killed) reload();
  }

  function usedText(s: TmuxSessionInfo): string {
    if (s.attached === 0) return t("pane.tmux.row.idle");
    return s.attached === 1 ? t("pane.tmux.row.used") : t("pane.tmux.row.used_n", { n: s.attached });
  }
</script>

{#if paneId !== null}
  <div class="overlay">
    <div
      class="modal glass-raised"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tmux-title"
      tabindex="-1"
      data-tmux-dialog
      bind:this={modalEl}
      onkeydown={(ev) => modalEl && trapTab(ev, modalEl)}
    >
      <div class="glass-scroll">
        <div class="head">
          <h2 id="tmux-title">{t("pane.tmux.title")}</h2>
          {#if pane}<span class="host">· {displayName(pane)}</span>{/if}
          <button
            type="button"
            class="side refresh"
            class:spinning={loading}
            disabled={loading}
            title={t("pane.tmux.refresh.title")}
            aria-label={t("pane.tmux.refresh.aria")}
            data-tmux-refresh
            onclick={reload}
          >
            <UiIcon name="refresh" size={15} />
          </button>
        </div>
        <p class="lead">{t("pane.tmux.lead")}</p>

        {#if failed}
          <p class="error" role="alert">{failed}</p>
        {/if}
        {#if rows === null}
          <p class="empty">{t("pane.tmux.loading")}</p>
        {:else if rows.length === 0}
          {#if !failed}<p class="empty" data-tmux-empty>{t("pane.tmux.empty")}</p>{/if}
        {:else}
          <ul class="list" aria-label={t("pane.tmux.title")}>
            {#each rows as s (s.name)}
              {@const here = s.name === current}
              <li class="row" aria-current={here ? "true" : undefined} data-tmux-row={s.name}>
                <span class="dot" class:on={s.attached > 0} aria-hidden="true"></span>
                <span class="what">
                  <span class="name" title={s.name}>{s.name}</span>
                  <span class="sub"
                    >{t("pane.tmux.row.windows", { n: s.windows })} · {relativeCreated(s.created, Date.now(), t)} ·
                    <span class="state" class:on={s.attached > 0}>{usedText(s)}</span></span
                  >
                </span>
                {#if here}
                  <span class="here" data-tmux-here>{t("pane.tmux.here")}</span>
                {:else}
                  <button
                    type="button"
                    class="btn btn-sm btn-secondary switch"
                    title={t("pane.tmux.switch.title", { name: s.name })}
                    data-tmux-switch={s.name}
                    onclick={() => void switchTmuxHere(s.name)}>{t("pane.tmux.switch")}</button
                  >
                {/if}
                <button
                  type="button"
                  class="side"
                  title={t("pane.tmux.open.title", { name: s.name })}
                  aria-label={t("pane.tmux.open.aria", { name: s.name })}
                  data-tmux-open={s.name}
                  onclick={() => openTmuxInNewTile(s.name)}
                >
                  <UiIcon name="split-h" size={15} />
                </button>
                <!-- 이 타일이 붙어 있는 줄도 끄기 단추를 감추지 않는다 — 감추면 "끄려면 다른 타일로 가라" 가 된다 -->
                <button
                  type="button"
                  class="side kill"
                  title={here
                    ? t("pane.tmux.kill.title_attr_here", { name: s.name })
                    : t("pane.tmux.kill.title_attr", { name: s.name })}
                  aria-label={t("pane.tmux.kill.aria", { name: s.name })}
                  data-tmux-kill={s.name}
                  onclick={() => void kill(s)}
                >
                  <UiIcon name="trash" size={15} />
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        <hr class="sep" />

        <div class="new">
          <p class="hint">{t("pane.tmux.new.hint")}</p>
          <button type="button" class="btn btn-primary" data-tmux-new onclick={() => openTmuxInNewTile(null)}>
            <UiIcon name="plus" size={14} />{t("pane.tmux.new")}
          </button>
        </div>

        <div class="actions">
          <button type="button" class="btn btn-secondary" onclick={closeTmuxDialog}>{t("app.actions.close")}</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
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
    max-width: 520px;
    max-height: calc(100vh - 32px);
    display: flex;
    flex-direction: column;
    overflow: hidden; /* 스크롤은 안쪽 `.glass-scroll` — 흐림 층이 밑동까지 덮게 */
    background: var(--glass-raised, var(--surface-raised-solid));
    border: 1px solid transparent;
    border-radius: var(--radius-surface);
    box-shadow: var(--shadow-raised);
    outline: none;
  }

  .glass-scroll {
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-4);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0 0 var(--space-1);
  }

  .head h2 {
    flex: none;
    margin: 0;
    font-size: var(--t-md);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
  }

  .host {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--t-sm);
    color: var(--fg-3);
  }

  .lead {
    margin: 0 0 var(--space-3);
    font-size: var(--t-sm);
    line-height: 1.55;
    color: var(--fg-2);
  }

  .empty {
    margin: 0 0 var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--t-xs);
    text-align: center;
    color: var(--fg-3);
    background: var(--surface-hover);
    border-radius: var(--radius-sm);
  }

  .error {
    margin: 0 0 var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--t-sm);
    line-height: 1.5;
    color: var(--fg-1);
    background: var(--err-soft);
    border-radius: var(--radius-sm);
    user-select: text;
  }

  .list {
    list-style: none;
    margin: 0 0 var(--space-3);
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 50px;
    padding: 0 var(--space-1) 0 var(--space-3);
    background: var(--surface-hover);
    border-radius: var(--radius-sm);
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--fg-muted);
    opacity: 0.5;
  }

  .dot.on {
    background: var(--ok);
    opacity: 1;
  }

  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .name,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-family: var(--font-mono, monospace);
    font-size: 12.5px;
    color: var(--fg-1);
  }

  .sub {
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  .state.on {
    color: var(--ok);
  }

  .switch,
  .here {
    flex: none;
    box-sizing: border-box;
    min-width: 56px;
    justify-content: center;
    text-align: center;
    white-space: nowrap;
  }

  .here {
    padding: 3px 8px;
    font-size: var(--t-xs);
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border-radius: 999px;
  }

  .side {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    color: var(--fg-3);
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .side:hover:not(:disabled),
  .side:focus-visible {
    color: var(--fg-1);
    background: var(--surface-hover);
  }

  .side:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .side.kill:hover,
  .side.kill:focus-visible {
    color: var(--err);
  }

  .refresh {
    margin-left: auto;
  }

  .refresh:disabled {
    cursor: default;
  }

  .refresh.spinning :global(svg) {
    animation: tmux-spin 0.9s linear infinite;
  }

  @keyframes tmux-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .refresh.spinning :global(svg) {
      animation: none;
      opacity: 0.5;
    }
  }

  .sep {
    margin: 0 0 var(--space-3);
    border: none;
    border-top: 1px solid var(--line);
  }

  .new {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  .new .btn {
    flex: none;
  }

  .hint {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--t-xs);
    line-height: 1.6;
    color: var(--fg-3);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--space-4);
  }
</style>
