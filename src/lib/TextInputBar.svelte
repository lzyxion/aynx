<!--
  폰 · 태블릿 입력 칸의 앱 띠(잘라내기 · 복사 · 붙여넣기 · 모두 선택) — 상태 · 동작은 `text-input-bar.svelte.ts`, 판정 · 자리는 `text-input-rules.ts`.
  창에 한 벌, 화면 맨 바깥 층에 선다(칸이 든 스크롤 상자 · 모달에 갇히지 않게). 모양은 `term/TouchSelection.svelte` 의 `.bar` 와 같다.
-->
<script lang="ts">
  import { inputBar, runInputBar } from "$lib/text-input-bar.svelte.js";
  import { placeInputBar, type InputBarAction } from "$lib/text-input-rules";
  import { TOUCH_BAR_H } from "$lib/term/touch-select";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let layer = $state<HTMLDivElement | null>(null);
  let barW = $state(0);

  const LABEL = {
    cut: "pane.menu.cut",
    copy: "pane.menu.copy",
    paste: "pane.menu.paste",
    "select-all": "pane.menu.select_all",
  } as const satisfies Record<InputBarAction, string>;

  const pos = $derived.by(() => {
    const b = inputBar();
    if (!b || !layer) return null;
    const box = layer.getBoundingClientRect();
    // 원격의 UI 크기는 루트 CSS zoom 이다 — 잰 값(화면 px)과 이 층 안의 px 를 오간다
    const zoom = layer.offsetWidth > 0 && box.width > 0 ? box.width / layer.offsetWidth : 1;
    const p = placeInputBar(b.sel, b.view, { w: barW * zoom, h: TOUCH_BAR_H * zoom });
    return { left: (p.left - box.left) / zoom, top: (p.top - box.top) / zoom };
  });

  /** 단추가 포커스를 훔치지 않게 — 칸이 포커스를 잃으면 화면 키보드가 내려가고 띠도 걷힌다 */
  function keep(ev: PointerEvent) {
    ev.preventDefault();
  }
</script>

<div class="input-bar-layer" bind:this={layer}>
  {#if pos !== null}
    {@const b = inputBar()}
    <div
      class="bar glass-raised glass-rimmed"
      role="toolbar"
      aria-label={t("pane.term.touchsel.bar")}
      data-input-bar
      data-float
      bind:offsetWidth={barW}
      style:left="{pos.left}px"
      style:top="{pos.top}px"
    >
      {#each b?.actions ?? [] as action, i (action)}
        <button type="button" class:main={i === 0} data-input-bar-action={action} onpointerdown={keep} onclick={() => runInputBar(action)}>
          {t(LABEL[action])}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  /* 띠의 글이 칸의 선택에 섞이지 않게 */
  .input-bar-layer {
    position: fixed;
    inset: 0;
    z-index: 140;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .bar {
    position: absolute;
    display: flex;
    max-width: calc(100% - 16px);
    height: 40px;
    overflow: hidden;
    pointer-events: auto;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    color: var(--fg);
    background: var(--glass-float, var(--surface-raised-solid));
    border: 1px solid var(--border);
    border-radius: 999px;
    box-shadow: var(--shadow-modal);
    white-space: nowrap;
  }
  .bar button {
    flex: 0 0 auto;
    min-width: 44px;
    padding: 0 12px;
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .bar button + button {
    border-left: 1px solid var(--border);
  }
  .bar button.main {
    font-weight: var(--fw-semibold);
  }
  .bar button:active {
    background: var(--surface-hover);
  }
  .bar button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>
