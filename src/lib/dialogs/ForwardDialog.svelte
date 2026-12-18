<script lang="ts">
  // 포트 포워딩 모달 하나 — 위는 그 타일에 걸린 목록(보기 · 열기 · 중지), 아래는 새로 거는 칸. 머리줄 칩 · "+N" · ⋯ 메뉴가 모두 이것을 연다.
  // `ChoiceChips` 의 `.opt-chips` 규칙이 `.settings-view` 아래에만 걸려(settings.css) 감싸개를 둔다.
  import UiIcon from "$lib/UiIcon.svelte";
  import ChoiceChips, { type ChoiceEntry } from "$lib/settings/ChoiceChips.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { trapTab } from "$lib/focus-trap";
  import {
    forwardBrowserUrl,
    forwardKindFlag,
    forwardLabel,
    forwardStateLabel,
    isForwardActive,
    relayingConns,
    type ForwardInfo,
    type ForwardKind,
  } from "$lib/forward";
  import { forwardsOf, openForwardUrl, stopPaneForward } from "$lib/app/forwards.svelte.js";
  import { findPaneAnywhere } from "$lib/app/tabs.svelte.js";
  import { displayName } from "$lib/app/titles.svelte.js";
  import {
    closeForward,
    forwardPaneId,
    forwardVisible,
    fw,
    setForwardKind,
    submitForward,
  } from "$lib/app/transfer.svelte.js";

  const KINDS: readonly ChoiceEntry[] = [
    ["local", "pane.forward.kind.local"],
    ["remote", "pane.forward.kind.remote"],
    ["dynamic", "pane.forward.kind.dynamic"],
  ];

  $effect(() => {
    if (forwardVisible()) fw.firstField?.focus();
  });

  let modalEl = $state<HTMLElement | null>(null);

  const paneId = $derived(forwardPaneId());
  const pane = $derived(paneId === null ? null : findPaneAnywhere(paneId));
  const forwards = $derived<ForwardInfo[]>(paneId === null ? [] : forwardsOf(paneId));
  const relaying = $derived(relayingConns(forwards));

  /** 타일로 열면 새 타일이 포커스를 가져야 한다 — 모달을 먼저 닫는다(닫기가 원래 타일로 포커스를 돌린다) */
  function openInTile(url: string, id: string): void {
    closeForward();
    openForwardUrl(url, "tile", id);
  }
</script>

{#if forwardVisible() && paneId !== null}
  {@const id = paneId}
  <div class="overlay">
    <div
      class="modal glass-raised"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fw-title"
      tabindex="-1"
      data-forward-dialog
      bind:this={modalEl}
      onkeydown={(ev) => modalEl && trapTab(ev, modalEl)}
    >
      <div class="glass-scroll">
        <div class="head">
          <h2 id="fw-title">{t("app.forward.title")}</h2>
          {#if pane}<span class="host">· {displayName(pane)}</span>{/if}
          {#if relaying > 0}
            <span class="summary">{t("pane.header.forward.relaying", { n: relaying })}</span>
          {/if}
        </div>
        <p class="lead">{t("app.forward.lead")}</p>

        {#if forwards.length === 0}
          <p class="empty" data-forward-empty>{t("app.forward.empty")}</p>
        {:else}
          <ul class="list" aria-label={t("pane.header.forward.aria")}>
            {#each forwards as f (f.id)}
              {@const on = isForwardActive(f)}
              {@const label = forwardLabel(f, t)}
              {@const url = forwardBrowserUrl(f)}
              <li class="row" data-forward-row={f.id}>
                <span
                  class="dot"
                  class:on
                  title={on ? t("app.forward.dot.active") : t("app.forward.dot.idle")}
                  aria-hidden="true"
                ></span>
                <span class="flag">{forwardKindFlag(f)}</span>
                <span class="route" title={label}>{label}</span>
                <span class="state" class:on>{forwardStateLabel(f, t)}</span>
                <!-- 원격 창에는 `url` 이 없다(`forwardBrowserUrl`) — 두 단추는 메인 PC 에만 선다 -->
                {#if url !== null}
                  <button
                    type="button"
                    class="side"
                    title={t("pane.menu.open_link.tile")}
                    aria-label={t("pane.fwmenu.tile.aria", { url })}
                    data-forward-open="tile"
                    onclick={() => openInTile(url, id)}
                  >
                    <UiIcon name="globe" size={15} />
                  </button>
                  <button
                    type="button"
                    class="side"
                    title={t("pane.menu.open_link.external")}
                    aria-label={t("pane.fwmenu.external.aria", { url })}
                    data-forward-open="external"
                    onclick={() => openForwardUrl(url, "external", id)}
                  >
                    <UiIcon name="external" size={15} />
                  </button>
                {/if}
                <button
                  type="button"
                  class="side stop"
                  title={t("app.forward.stop")}
                  aria-label={t("pane.fwmenu.stop.aria", { label })}
                  data-forward-stop
                  onclick={() => void stopPaneForward(id, f.id)}
                >
                  <UiIcon name="close" size={15} />
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        <hr class="sep" />

        <form onsubmit={(ev) => void submitForward(ev)}>
          <p class="sub" id="fw-new">{t("app.forward.new")}</p>
          <div class="settings-view kinds">
            <ChoiceChips
              id="fw-kind"
              labelledby="fw-new"
              entries={KINDS}
              value={fw.kind}
              onpick={(v) => setForwardKind(v as ForwardKind)}
            />
          </div>

          <!-- 칸 순서 = 흐름 방향(원격은 서버 → 내 PC). 포커스는 언제나 `fw-local` — 세 종류 모두에 있는 유일한 칸이다 -->
          <div class="fields">
            {#if fw.kind === "remote"}
              <label class="cell port">
                <span class="cap">{t("app.forward.cap.server")}</span>
                <input id="fw-remote" type="number" min="1" max="65535" bind:value={fw.remotePort} placeholder="18080" required />
              </label>
              <span class="arw" aria-hidden="true">→</span>
            {/if}
            <label class="cell port">
              <span class="cap">{t("app.forward.cap.local")}</span>
              <input
                id="fw-local"
                type="number"
                min="1"
                max="65535"
                bind:this={fw.firstField}
                bind:value={fw.localPort}
                placeholder={fw.kind === "dynamic" ? "1080" : fw.kind === "remote" ? "8080" : "15432"}
                required
              />
            </label>
            {#if fw.kind === "local"}
              <span class="arw" aria-hidden="true">→</span>
              <label class="cell host">
                <span class="cap">{t("app.forward.cap.host")}</span>
                <input
                  id="fw-host"
                  bind:value={fw.remoteHost}
                  placeholder="localhost"
                  autocomplete="off"
                  spellcheck="false"
                  required
                />
              </label>
              <span class="arw" aria-hidden="true">:</span>
              <label class="cell port">
                <span class="cap">{t("app.forward.cap.port")}</span>
                <input id="fw-remote" type="number" min="1" max="65535" bind:value={fw.remotePort} placeholder="5432" required />
              </label>
            {:else}
              <span class="fill"></span>
            {/if}
            <button type="submit" class="primary btn btn-primary add" disabled={fw.busy} data-forward-submit>
              {fw.busy ? t("app.forward.busy") : t("app.forward.add")}
            </button>
          </div>

          {#if fw.error}
            <p class="error" role="alert">{fw.error}</p>
          {/if}

          <p class="fw-hint">
            {#if fw.kind === "remote"}
              {t("app.forward.hint.remote")}
            {:else if fw.kind === "dynamic"}
              {t("app.forward.hint.dynamic")}
            {:else}
              {t("app.forward.hint.local.1")}<code>localhost</code>{t("app.forward.hint.local.2")}
            {/if}
          </p>
        </form>

        <div class="actions">
          <button type="button" class="ghost btn btn-secondary" onclick={closeForward}>{t("app.actions.close")}</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    /* 모달은 언제나 최상층 — 패널 안 요소(재연결 배너 등)가 새어 나와 덮으면 보이는데 클릭·입력이 안 된다 */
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
  }

  .glass-scroll {
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-4);
  }

  .head {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0 0 var(--space-1);
  }

  .head h2 {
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

  .summary {
    flex: none;
    margin-left: auto;
    font-size: var(--t-xs);
    color: var(--ok);
    font-variant-numeric: tabular-nums;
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
    min-height: 34px;
    padding: 0 var(--space-1) 0 var(--space-3);
    font-size: var(--t-sm);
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

  .flag {
    flex: none;
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    color: var(--fg-3);
  }

  .route {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono, monospace);
    font-size: 12px;
    color: var(--fg-1);
  }

  .state {
    flex: none;
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  .state.on {
    color: var(--ok);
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

  .side:hover,
  .side:focus-visible {
    color: var(--fg-1);
    background: var(--surface-hover);
  }

  .side:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .side.stop:hover,
  .side.stop:focus-visible {
    color: var(--err);
  }

  .sep {
    margin: 0 0 var(--space-3);
    border: none;
    border-top: 1px solid var(--line);
  }

  .sub {
    margin: 0 0 var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .kinds {
    margin: 0 0 var(--space-3);
  }

  /* 설정 화면의 칩 줄은 오른쪽 정렬 — 여기서는 칸들과 같은 왼쪽 */
  .kinds :global(.choice-chips) {
    justify-content: flex-start;
  }

  /* 칸 위 작은 글자 + 칸, 사이 화살표는 칸 높이 가운데 */
  .fields {
    display: flex;
    align-items: flex-end;
    gap: 6px;
  }

  .cell {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .cell.port {
    flex: 0 0 92px;
  }

  .cell.host {
    flex: 1 1 auto;
  }

  .cap {
    padding-left: var(--space-3);
    font-size: var(--t-xs);
    color: var(--fg-3);
    white-space: nowrap;
  }

  .arw {
    flex: none;
    display: flex;
    align-items: center;
    height: var(--field-height);
    font-size: var(--t-sm);
    color: var(--fg-3);
  }

  .fill {
    flex: 1;
  }

  .add {
    flex: none;
  }

  .fields input {
    width: 100%;
    box-sizing: border-box;
    height: var(--field-height);
    padding: 0 var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--t-sm);
    color: var(--fg-1);
    background: var(--field-bg);
    border: 1px solid transparent;
    border-radius: var(--field-radius);
    outline: none;
    box-shadow: var(--glass-ctl-edge, none);
    appearance: textfield;
  }

  /* 숫자 칸의 위아래 단추는 92px 칸에서 숫자를 가린다 */
  .fields input::-webkit-inner-spin-button,
  .fields input::-webkit-outer-spin-button {
    appearance: none;
    margin: 0;
  }

  .fields input:hover:not(:disabled, :focus) {
    background: var(--control-bg-hover);
  }

  .fields input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .fields input::placeholder {
    font-family: var(--font-ui);
    color: var(--fg-3);
  }

  .error {
    margin: var(--space-2) 0 0;
    padding: var(--space-2) var(--space-3);
    font-size: var(--t-sm);
    line-height: 1.5;
    color: var(--fg-1);
    background: var(--err-soft);
    border-radius: var(--radius-sm);
    user-select: text;
  }

  .fw-hint {
    margin: var(--space-2) 0 0;
    font-size: var(--t-xs);
    line-height: 1.6;
    color: var(--fg-3);
  }

  .fw-hint code {
    font-family: var(--font-mono);
  }

  /* `.ghost`/`.primary` 는 표식으로만 남는다 — 검증 도구가 찾는 손잡이 */
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--space-4);
  }
</style>
