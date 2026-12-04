<script lang="ts">
  /**
   * 쿼리 타일의 실행 줄 — 상태와 명령은 부모가 쥐고 여기는 그리기만 한다.
   * 왼쪽은 `자동 | 수동` 스위치 하나다(사람 연결은 늘 쓰기 — 읽기 전용 모드는 없다). 수동이면 [시작] [커밋] [되돌리기] 가 서고,
   * 작업이 열리면 스위치는 숨고 그 자리에 "트랜잭션 활성화" 칩이 선다. 경과 · 방치 경고 · [연장] 은 결과 칸(`QueryView`)에 있다.
   */
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { displayCombo } from "$lib/keybindings";
  import type { DbAiLevel } from "$lib/db-ai";
  import type { DbOpened, DbTxAction } from "$lib/query/query-backend";
  import type { AutoCommitToggle } from "$lib/query/auto-commit";
  import type { RunLineFit } from "$lib/query/bar-fit";
  import { formatClock, type TxButtons, type TxChip, type TxSeen } from "$lib/query/tx-work";

  let {
    fit,
    acToggle,
    txShown,
    txb,
    txSupported,
    opened,
    chip,
    tx,
    askLevel,
    askCombo,
    askBtn = $bindable(),
    running,
    elapsed,
    scriptSupported,
    runOff,
    scriptTitle,
    onModeKey,
    setAutoCommit,
    txCall,
    askAi,
    runScript,
    cancel,
    run,
  }: {
    fit: RunLineFit;
    acToggle: AutoCommitToggle;
    txShown: boolean;
    txb: TxButtons;
    txSupported: boolean;
    opened: DbOpened | null;
    chip: TxChip | null;
    tx: TxSeen | null;
    askLevel: DbAiLevel;
    askCombo: string | null;
    askBtn: HTMLButtonElement | null;
    running: { queryId: string; startedAt: number; tab: number } | null;
    elapsed: number;
    scriptSupported: boolean;
    runOff: boolean;
    scriptTitle: string;
    onModeKey: (ev: KeyboardEvent) => void;
    setAutoCommit: (on: boolean) => Promise<void>;
    txCall: (action: DbTxAction) => Promise<void>;
    askAi: () => void;
    runScript: () => Promise<void>;
    cancel: () => boolean;
    run: () => Promise<void>;
  } = $props();

  const working = $derived(chip !== null);
</script>

<div class="runline" role="toolbar" aria-label={t("pane.query.runline")} data-query-runline>
  {#if txSupported && opened && chip}
    <span
      class="txstat"
      class:warn={chip.warn}
      title={t("pane.query.tx.chip.title", { n: chip.statements, elapsed: chip.elapsed, left: formatClock(chip.idleLeftMs) })}
      data-query-tx={tx?.view.state}
      data-query-tx-warn={chip.warn ? "" : undefined}
    >
      <span class="dot" aria-hidden="true"></span>
      {#if fit.chipLabel}<span class="tx-label">{t("pane.query.tx.active")}</span>{/if}
    </span>
  {/if}
  {#if acToggle.shown}
    <div
      class="seg"
      role="radiogroup"
      aria-label={t("pane.query.commitMode")}
      tabindex="-1"
      onkeydown={onModeKey}
      data-query-autocommit={acToggle.on ? "on" : "off"}
    >
      <button
        type="button"
        role="radio"
        aria-checked={acToggle.on}
        aria-disabled={acToggle.disabled}
        tabindex={acToggle.on ? 0 : -1}
        title={t("pane.query.autoCommit.on.title")}
        onclick={() => void setAutoCommit(true)}
        data-query-commit-mode="auto">{t("pane.query.commitMode.auto")}</button
      ><button
        type="button"
        role="radio"
        aria-checked={!acToggle.on}
        aria-disabled={acToggle.disabled}
        tabindex={acToggle.on ? -1 : 0}
        title={t("pane.query.autoCommit.off.title")}
        onclick={() => void setAutoCommit(false)}
        data-query-commit-mode="manual"
        >{fit.modeLong ? t("pane.query.commitMode.manual") : t("pane.query.commitMode.manual.short")}</button
      >
    </div>
  {/if}
  {#if txShown}
    {#if fit.idleTx || !working}
      <button
        type="button"
        class="tb"
        disabled={txb.begin.disabled}
        title={t("pane.query.tx.begin.title")}
        aria-label={t("pane.query.tx.begin")}
        onclick={() => void txCall("begin")}
        data-query-tx-begin
        >{#if fit.txLabels}{t("pane.query.tx.begin.short")}{:else}<UiIcon name="list-checks" size={12} />{/if}</button
      >
    {/if}
    {#if fit.idleTx || working}
      <button
        type="button"
        class="tb"
        disabled={txb.end.disabled}
        title={t("pane.query.tx.commit.title")}
        aria-label={t("pane.query.tx.commit")}
        onclick={() => void txCall("commit")}
        data-query-tx-commit
        >{#if fit.txLabels}{t("pane.query.tx.commit")}{:else}<UiIcon name="check" size={12} />{/if}</button
      >
      <button
        type="button"
        class="tb"
        disabled={txb.end.disabled}
        title={t("pane.query.tx.rollback.title")}
        aria-label={t("pane.query.tx.rollback")}
        onclick={() => void txCall("rollback")}
        data-query-tx-rollback
        >{#if fit.txLabels}{t("pane.query.tx.rollback")}{:else}<UiIcon name="undo" size={12} />{/if}</button
      >
    {/if}
  {/if}
  <span class="sp"></span>
  <button
    type="button"
    class="tb icon ask"
    class:off={askLevel === "off"}
    bind:this={askBtn}
    title={askLevel === "off" ? t("pane.query.ask.title.off") : t("pane.query.ask.title", { key: askCombo ? displayCombo(askCombo) : "—" })}
    aria-label={t("pane.query.ask")}
    onclick={askAi}
    data-query-ask={askLevel}><UiIcon name={askLevel === "off" ? "ai-off" : "ai"} size={13} /></button
  >
  {#if running}
    <span class="elapsed" data-query-elapsed>{(elapsed / 1000).toFixed(1)}s</span>
  {/if}
  {#if scriptSupported && opened}
    <button
      type="button"
      class="tb script"
      disabled={runOff}
      onclick={() => void runScript()}
      data-query-script-run
      title={scriptTitle}
      aria-label={t("pane.query.script")}
      >{#if fit.scriptLabel}{t("pane.query.script")}{:else}<UiIcon name="scroll-text" size={12} />{/if}</button
    >
  {/if}
  {#if running}
    <button type="button" class="tb run cancel" onclick={() => cancel()} data-query-cancel title={t("pane.query.cancel.title")}
      ><UiIcon name="close" size={12} /><span>{t("pane.query.cancel")}</span></button
    >
  {:else}
    <button type="button" class="tb run" disabled={runOff} onclick={() => void run()} data-query-run title={t("pane.query.run.title")}
      ><UiIcon name="play" size={12} /><span>{t("pane.query.run")}</span></button
    >
  {/if}
</div>

<style>
  .sp {
    flex: 1 1 auto;
  }

  /* 치수는 `query/bar-fit` 의 어림과 맞춘다(고치면 같이) */
  .runline {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 5px 10px;
    border-bottom: 1px solid var(--line);
    /* 글래스 크롬 타일이면 비운다(`--tile-inner` · `PaneHost`) */
    background: var(--tile-inner, var(--bg-panel));
    font-size: 11px;
    color: var(--fg-2);
  }

  .seg {
    flex: 0 0 auto;
    display: inline-flex;
    padding: 2px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--bg-chip);
    outline: none;
  }

  .seg button {
    padding: 2px 8px;
    font-family: var(--font-ui);
    font-size: 11px;
    line-height: 1.4;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 999px;
    white-space: nowrap;
    cursor: pointer;
  }

  .seg button:hover:not([aria-disabled="true"]) {
    color: var(--fg);
  }

  .seg button[aria-checked="true"] {
    color: var(--fg);
    background: var(--surface-field);
    box-shadow: 0 0 0 1px var(--line);
    font-weight: var(--fw-semibold);
  }

  .seg button[aria-disabled="true"] {
    cursor: not-allowed;
  }

  .seg button:focus-visible {
    outline: 1px solid var(--focus-border);
    outline-offset: -1px;
  }

  .tb {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 22px;
    padding: 2px 8px;
    font-family: var(--font-ui);
    font-size: 11px;
    line-height: 1.4;
    color: var(--fg-1);
    background: var(--bg-chip);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    white-space: nowrap;
    cursor: pointer;
  }

  .tb:hover:not(:disabled) {
    color: var(--fg);
    background: var(--bg-hover);
  }

  .tb:disabled {
    color: var(--fg-3);
    background: transparent;
    border-color: color-mix(in srgb, var(--line) 60%, transparent);
    cursor: default;
  }

  .tb:focus-visible {
    outline: 1px solid var(--focus-border);
    outline-offset: 1px;
  }

  .tb.icon {
    padding: 2px 5px;
    background: transparent;
    border-color: transparent;
  }

  .tb.icon.ask.off {
    color: var(--fg-3);
  }

  .tb.run {
    color: var(--on-accent);
    background: var(--accent);
    border-color: var(--accent);
    font-weight: var(--fw-semibold);
  }

  .tb.run:hover:not(:disabled) {
    color: var(--on-accent);
    background: color-mix(in srgb, var(--accent) 88%, var(--fg));
  }

  .tb.run:disabled {
    color: var(--on-accent);
    background: var(--accent);
    opacity: 0.45;
  }

  .tb.run.cancel {
    background: var(--err);
    border-color: var(--err);
  }

  .tb.run.cancel:hover {
    background: color-mix(in srgb, var(--err) 88%, var(--fg));
  }

  /* 스위치 자리에 서는 알약 — 방치 상한이 다가오면 색만 경고색으로 바뀐다 */
  .txstat {
    flex: 0 1 auto;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    line-height: 1.4;
    border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--on-accent-soft);
    white-space: nowrap;
    overflow: hidden;
  }

  .txstat .dot {
    flex: 0 0 auto;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }

  .txstat .tx-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: var(--fw-semibold);
  }

  .txstat.warn {
    color: var(--warn);
    background: var(--warn-soft);
    border-color: color-mix(in srgb, var(--warn) 55%, transparent);
  }

  .txstat.warn .dot {
    background: var(--warn);
  }

  .elapsed {
    font-family: var(--font-mono);
    color: var(--fg-2);
    white-space: nowrap;
  }
</style>
