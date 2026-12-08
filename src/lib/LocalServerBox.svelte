<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import Keys from "$lib/Keys.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { placeDefaultPalette, type CanvasRect } from "$lib/launcher";
  import { moveStartSelection } from "$lib/project-start";
  import { parseRelayInput, relayLabel } from "$lib/web/relay-input";
  import { relayUsable, watchRelayStatus } from "$lib/app/local-relay.svelte.js";
  import {
    closeLocalServerBox,
    localServerBoxOnPhone,
    openFromLocalServerBox,
    relayRecent,
  } from "$lib/app/local-server-open.svelte.js";

  /**
   * 원격 창의 "로컬 서버 열기" 상자 — 파일 열기 상자와 같은 자리 · 같은 덮개. 해석 · 최근 · 여는 함수는 모듈에 있다(다른 화면이 같이 쓴다).
   * 경고: 여는 함수는 누른 그 처리기 안에서 `await` 없이 부른다 — 한 박자라도 밀리면 모바일 브라우저가 새 창을 막는다.
   */
  let { measureCanvas }: { measureCanvas?: () => CanvasRect | null } = $props();

  const phone = localServerBoxOnPhone();

  let query = $state("");
  let sel = $state(0);

  const parsed = $derived(parseRelayInput(query));
  const off = $derived(relayUsable() === false);
  const rows = $derived(relayRecent().map((url) => ({ url, label: relayLabel(url) ?? url })));
  const selIndex = $derived(rows.length === 0 ? -1 : Math.min(Math.max(0, sel), rows.length - 1));
  const typed = $derived(query.trim() !== "");

  const hint = $derived.by((): { kind: "will" | "err"; text: string } | null => {
    if (!typed) return null;
    if (parsed.ok) return { kind: "will", text: t("app.localServer.will", { target: parsed.label }) };
    if (parsed.reason === "https") return { kind: "err", text: t("app.localServer.https") };
    if (parsed.reason === "not-loopback") return { kind: "err", text: t("app.localServer.notLoopback") };
    if (parsed.reason === "invalid") return { kind: "err", text: t("app.localServer.invalid") };
    return null;
  });

  let vw = $state(0);
  let vh = $state(0);
  const placed = $derived.by(() => {
    if (phone || vw <= 0 || vh <= 0) return null;
    const canvas = measureCanvas?.() ?? null;
    return canvas ? placeDefaultPalette(canvas, vw, vh) : null;
  });

  let inputEl = $state<HTMLInputElement | null>(null);
  let boxEl = $state<HTMLElement | null>(null);

  $effect(() => watchRelayStatus());

  // 폰에서도 입력 칸에 준다 — 화면 키보드가 뜨는 것이 목적이다
  $effect(() => {
    if (off) boxEl?.focus({ preventScroll: true });
    else inputEl?.focus({ preventScroll: true });
  });

  /** 처리기 안에서만 부른다 */
  function submit(): void {
    if (off) return;
    if (typed) {
      if (parsed.ok) openFromLocalServerBox(parsed.url);
      return;
    }
    const row = selIndex >= 0 ? rows[selIndex] : null;
    if (row) openFromLocalServerBox(row.url);
  }

  function onKeydown(ev: KeyboardEvent): void {
    if (ev.isComposing || ev.keyCode === 229) return;
    const plain = !ev.ctrlKey && !ev.altKey && !ev.metaKey;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeLocalServerBox();
    } else if (plain && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
      ev.preventDefault();
      ev.stopPropagation();
      sel = moveStartSelection(rows.length, selIndex, ev.key === "ArrowUp" ? "up" : "down");
    } else if (plain && !ev.shiftKey && ev.key === "Enter") {
      ev.preventDefault();
      ev.stopPropagation();
      submit();
    }
  }
</script>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} />

<div
  class="overlay"
  class:anchored={placed !== null}
  class:phone
  role="presentation"
  onmousedown={(ev) => {
    if (ev.target === ev.currentTarget) closeLocalServerBox();
  }}
>
  <div
    class="box"
    bind:this={boxEl}
    style={placed
      ? `left:${placed.left}px;top:${placed.top}px;width:${placed.width}px;max-height:${placed.maxHeight}px`
      : undefined}
    role="dialog"
    aria-modal="true"
    aria-label={t("app.localServer.aria")}
    tabindex="-1"
    data-local-server
    data-relay-off={off ? "true" : "false"}
    onkeydown={onKeydown}
  >
    <div class="search">
      <UiIcon name="globe" size={16} />
      <input
        class="q"
        type="text"
        inputmode="url"
        enterkeyhint="go"
        bind:this={inputEl}
        bind:value={query}
        disabled={off}
        placeholder={t("app.localServer.placeholder")}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        aria-label={t("app.localServer.placeholder")}
        data-ls-input
      />
      {#if phone}
        <button
          type="button"
          class="go"
          disabled={off || !parsed.ok}
          onmousedown={(ev) => ev.preventDefault()}
          onclick={submit}
          data-ls-open>{t("app.localServer.open")}</button
        >
      {:else}
        <Keys combo="Esc" />
      {/if}
    </div>

    {#if off}
      <p class="off" role="status" data-ls-off>{t("app.localServer.off")}</p>
    {:else}
      {#if hint}
        <p class="hint" class:err={hint.kind === "err"} data-ls-hint={hint.kind}>{hint.text}</p>
      {/if}

      {#if rows.length > 0}
        <div class="rows" role="listbox" aria-label={t("app.localServer.recent")}>
          <div class="label">{t("app.localServer.recent")}</div>
          {#each rows as r, i (r.url)}
            <button
              type="button"
              class="row"
              class:sel={!phone && i === selIndex}
              role="option"
              aria-selected={i === selIndex}
              tabindex="-1"
              title={r.url}
              data-ls-recent={r.url}
              onmousedown={(ev) => ev.preventDefault()}
              onmouseenter={() => (sel = i)}
              onclick={() => openFromLocalServerBox(r.url)}
            >
              <UiIcon name="external" size={14} />
              <span class="name">{r.label}</span>
              {#if !phone && !typed && i === selIndex}<span class="enter"><Keys combo="Enter" /></span>{/if}
            </button>
          {/each}
        </div>
      {/if}
    {/if}

    {#if !phone}
      <div class="foot" data-ls-keys>
        <span class="grp"><Keys combo="↑↓" />{t("app.localServer.keys.move")}</span>
        <span class="grp primary"><Keys combo="Enter" />{t("app.localServer.keys.open")}</span>
        <span class="grp"><Keys combo="Esc" />{t("app.localServer.keys.close")}</span>
      </div>
    {/if}
  </div>
</div>

<style>
  /* 파일 열기 상자와 같은 덮개 · 같은 층 */
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 12vh var(--space-4) var(--space-4);
    background: var(--bg-overlay);
  }

  .overlay.anchored {
    display: block;
    padding: 0;
  }

  .overlay.anchored .box {
    position: absolute;
    max-width: none;
  }

  .overlay.phone {
    height: var(--app-h, 100dvh);
    padding: calc(env(safe-area-inset-top, 0px) + var(--space-2)) var(--space-2) var(--space-2);
  }

  .box {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: var(--palette-w);
    max-height: 70vh;
    overflow: hidden;
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-surface);
    box-shadow: var(--shadow-raised);
    outline: none;
  }

  .phone .box {
    max-width: none;
    max-height: 100%;
  }

  .search {
    box-sizing: border-box;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    height: 48px;
    padding: 0 var(--space-4);
    color: var(--fg-3);
    border-bottom: 1px solid var(--line);
  }

  .phone .search {
    height: 56px;
    padding-right: var(--space-2);
  }

  .q {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    padding: 0;
    font-family: var(--font-ui);
    font-size: var(--t-md);
    color: var(--fg-1);
    background: transparent;
    border: 0;
    outline: none;
  }

  .q::placeholder {
    color: var(--fg-3);
  }

  .go {
    flex: 0 0 auto;
    height: 40px;
    padding: 0 var(--space-4);
    border: 0;
    border-radius: 999px;
    background: var(--control-sel-bg);
    color: var(--control-sel-fg);
    font: inherit;
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
    cursor: pointer;
  }

  .go:disabled {
    background: var(--m3-surface-container-high, var(--surface-field));
    color: var(--fg-3);
    cursor: default;
  }

  .hint,
  .off {
    flex: 0 0 auto;
    margin: 0;
    padding: var(--space-2) var(--space-4);
    font-size: var(--t-sm);
    color: var(--fg-2);
    border-bottom: 1px solid var(--line);
    word-break: break-word;
  }

  .hint.err {
    color: var(--err);
  }

  .off {
    margin: var(--space-3);
    padding: var(--space-3);
    border: 0;
    border-radius: var(--radius-surface-inner);
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    color: var(--warn);
  }

  .rows {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: var(--space-1) var(--space-2) var(--space-2);
  }

  .label {
    padding: var(--space-2) var(--space-3) var(--space-1);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--t-sm);
    color: var(--fg-3);
    text-align: left;
    background: none;
    border: 0;
    border-radius: var(--radius-row);
    cursor: pointer;
  }

  .phone .row {
    min-height: 44px;
  }

  .row.sel {
    background: var(--accent-soft);
  }

  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg-1);
  }

  .enter {
    flex: 0 0 auto;
  }

  .foot {
    box-sizing: border-box;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--space-4);
    min-height: 36px;
    padding: var(--space-1) var(--space-4);
    font-size: var(--t-xs);
    color: var(--fg-3);
    border-top: 1px solid var(--line);
    flex-wrap: wrap;
  }

  .foot .grp {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    white-space: nowrap;
  }

  .foot .primary {
    color: var(--fg-2);
  }
</style>
