<!--
  공유 받기 시트(원격 창) — 상태 · 넣기는 `app/share-inbox.svelte.ts`. 사람이 줄을 눌러야만 넣고, 입력 칸에 넣기만 한다(보내지 않는다).
  폰 배치와 넓은 배치에서 다 선다(태블릿 · 펼친 폴더블의 기기 앱). 폰은 덮개 칸 `share` 를 빌려 '뒤로' 를 `MobileBar` 가 받고,
  넓은 배치는 이 시트가 기록 칸 하나를 직접 넣는다. 닫기(바깥 · Esc · '뒤로' · 끌어내리기) = 버리기다.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { pushState } from "$app/navigation";
  import { scrimOut, sheetOut } from "$lib/mobile/motion";
  import { pullClose } from "$lib/mobile/pull-close";
  import UiIcon from "$lib/UiIcon.svelte";
  import PaneIcon from "$lib/PaneIcon.svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { formatBytes } from "$lib/settings-transfer";
  import { shareFileIsImage, sharePreview } from "$lib/share-inbox";
  import {
    discardShare,
    pickShareRow,
    shareBusy,
    shareError,
    shareSheetOnPhone,
    shareSheetOpen,
    shareSheetRows,
    shareSheetVisible,
  } from "$lib/app/share-inbox.svelte.js";

  const visible = $derived(shareSheetVisible());
  const share = $derived(visible ? shareSheetOpen() : null);
  const rows = $derived(share ? shareSheetRows() : []);
  const busy = $derived(shareBusy());
  const error = $derived(shareError());
  const preview = $derived(share?.text ? sharePreview(share.text) : null);

  // ── 넓은 배치의 '뒤로' — 폰은 `MobileBar` 가 덮개 칸으로 받는다 ──
  let pushed = false;
  let rewinding = false;
  $effect(() => {
    const want = visible && !shareSheetOnPhone();
    untrack(() => {
      if (want && !pushed) {
        pushState("", { shareSheet: 1 });
        pushed = true;
      } else if (!want && pushed) {
        pushed = false;
        rewinding = true;
        history.back();
      }
    });
  });
  $effect(() => {
    function onpopstate() {
      if (rewinding) {
        rewinding = false;
        return;
      }
      if (!pushed) return;
      pushed = false;
      discardShare();
    }
    addEventListener("popstate", onpopstate);
    return () => removeEventListener("popstate", onpopstate);
  });

  let panel = $state<HTMLElement | null>(null);
  // 판에 포커스 — 화면 키보드가 뜨지 않고, Esc 가 이 판에서 받힌다
  $effect(() => {
    panel?.focus({ preventScroll: true });
  });

  function onkeydown(ev: KeyboardEvent) {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    discardShare();
  }
</script>

{#if share}
  <div class="scrim" aria-hidden="true" out:scrimOut|global onclick={discardShare}></div>
  <div
    class="sheet"
    class:phone={shareSheetOnPhone()}
    out:sheetOut|global
    role="dialog"
    aria-modal="true"
    aria-labelledby="share-sheet-title"
    aria-busy={busy !== null}
    tabindex="-1"
    data-share-sheet={share.sid}
    bind:this={panel}
    use:pullClose={discardShare}
    {onkeydown}
  >
    <div class="grip" aria-hidden="true"></div>
    <header class="head">
      <h2 id="share-sheet-title" class="title">{t("app.share.title")}</h2>
    </header>

    <div class="body">
      <section class="preview" data-share-preview>
        {#if preview}
          <p class="shared" data-share-text>{preview.text}</p>
          {#if preview.long}<p class="meta">{t("app.share.chars", { n: preview.chars.toLocaleString() })}</p>{/if}
        {/if}
        {#if share.files.length > 0}
          <div class="panel">
            {#each share.files as f, i (i)}
              <div class="file" data-share-file={i}>
                <span class="row-ico" aria-hidden="true"><UiIcon name={shareFileIsImage(f) ? "image" : "file"} size={18} /></span>
                <span class="row-name">{f.name}</span>
                <span class="row-sub">{formatBytes(f.size)}</span>
              </div>
            {/each}
          </div>
        {/if}
        {#if share.cut}<p class="warn" data-share-cut>{t("app.share.cut")}</p>{/if}
        {#if share.skipped > 0}<p class="warn" data-share-skipped>{t("app.share.skipped", { n: share.skipped })}</p>{/if}
      </section>

      <section aria-labelledby="share-sheet-where">
        <h3 id="share-sheet-where" class="label">{t("app.share.where")}</h3>
        <div class="panel">
          {#each rows as r (r.key)}
            <button
              type="button"
              class="row"
              class:current={r.row.kind === "tile" && r.row.current}
              data-share-target={r.key}
              data-share-form={r.row.kind === "tile" ? r.row.tile.form : "side-chat"}
              disabled={busy !== null}
              onclick={() => pickShareRow(r.row)}
            >
              <span class="row-ico" aria-hidden="true">
                {#if r.pane}<PaneIcon pane={r.pane} size={16} />{:else}<UiIcon name="chat" size={18} />{/if}
              </span>
              <span class="text">
                <span class="name">{r.name}</span>
                {#if r.sub}<span class="sub">{r.sub}</span>{/if}
              </span>
            </button>
          {:else}
            <p class="warn">{t("app.share.noFileTarget")}</p>
          {/each}
        </div>
      </section>
    </div>

    <footer class="foot">
      {#if busy}
        <p class="status" role="status" data-share-busy>
          <BusyRing size={16} />
          {busy.n > 0 ? t("app.share.reading", { i: busy.i, n: busy.n, pct: busy.pct }) : t("app.share.putting")}
        </p>
      {:else if error}
        <p class="status error" role="alert" data-share-error>{error}</p>
      {:else}
        <p class="status note">{t("app.share.note")}</p>
      {/if}
      <button type="button" class="pill" data-share-discard disabled={busy !== null} onclick={discardShare}>
        <UiIcon name="trash" size={18} />
        {t("app.share.discard")}
      </button>
    </footer>
  </div>
{/if}

<style>
  /* 모양은 폰 열기 시트(`mobile/MobileSheet`)와 같다 — 넓은 배치에서는 폭만 줄인다 */
  .scrim {
    position: fixed;
    inset: 0;
    height: var(--app-h, 100dvh);
    z-index: 90;
    background: color-mix(in srgb, #000 40%, transparent);
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    width: min(100%, 520px);
    margin: 0 auto;
    bottom: calc(100dvh - var(--app-h, 100dvh));
    max-height: calc(var(--app-h, 100dvh) - 48px);
    /* 확인 상자(114) · 가림막 · 모달(100) 아래 */
    z-index: 90;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-surface) var(--radius-surface) 0 0;
    background: var(--m3-surface-container-low, var(--m3-surface));
    color: var(--fg-1);
    outline: none;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .sheet.phone {
    width: auto;
  }
  @media (prefers-reduced-motion: no-preference) {
    .sheet {
      animation: sheet-in 200ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .scrim {
      animation: scrim-in 200ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  }
  @keyframes sheet-in {
    from {
      transform: translateY(24px);
      opacity: 0;
    }
  }
  @keyframes scrim-in {
    from {
      opacity: 0;
    }
  }
  .grip {
    flex: 0 0 auto;
    width: 32px;
    height: 4px;
    margin: 10px auto 2px;
    border-radius: 999px;
    background: var(--fg-3);
    opacity: 0.5;
  }
  .head {
    flex: 0 0 auto;
    padding: var(--space-2) var(--space-4) var(--space-2);
  }
  .title {
    margin: 0;
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: 0 var(--space-3) var(--space-2);
  }
  .preview {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .shared {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius-surface-inner);
    background: var(--m3-surface-container);
    font-size: var(--t-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow: hidden;
  }
  .meta,
  .warn {
    margin: 0 var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }
  .warn {
    color: var(--warn);
  }
  .label {
    margin: 0 0 var(--space-2) var(--space-2);
    color: var(--accent);
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    letter-spacing: 0.02em;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px;
    border-radius: var(--radius-surface-inner);
    background: var(--m3-surface-container);
  }
  .row,
  .file {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-width: 0;
    min-height: 52px;
    padding: var(--space-1) var(--space-3);
    border: 0;
    border-radius: var(--radius-surface-inner);
    background: transparent;
    color: var(--fg-1);
    font: inherit;
    text-align: left;
  }
  .file {
    min-height: 44px;
  }
  .row {
    cursor: pointer;
  }
  .row.current {
    background: var(--control-sel-bg);
    color: var(--control-sel-fg);
  }
  .row:disabled {
    cursor: default;
    opacity: 0.55;
  }
  .row-ico {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    border-radius: 9px;
    background: var(--m3-surface-container-highest);
    color: var(--fg-2);
  }
  .row .text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name,
  .sub,
  .row-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name,
  .row-name {
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
  }
  .row-name {
    flex: 1 1 auto;
    min-width: 0;
  }
  .sub,
  .row-sub {
    font-size: var(--t-xs);
    color: var(--fg-2);
  }
  .row-sub {
    flex: 0 0 auto;
    font-variant-numeric: tabular-nums;
  }
  .row.current .sub {
    color: inherit;
    opacity: 0.8;
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3) var(--space-3);
  }
  .status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0 var(--space-2);
    min-height: 20px;
    font-size: var(--t-sm);
    color: var(--fg-2);
    overflow-wrap: anywhere;
  }
  .status.error {
    color: var(--err);
  }
  .pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    height: 48px;
    border: 0;
    border-radius: 999px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    font: inherit;
    font-size: var(--t-md);
    cursor: pointer;
  }
  .pill:disabled {
    cursor: default;
    opacity: 0.55;
  }
  .row:focus-visible,
  .pill:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
