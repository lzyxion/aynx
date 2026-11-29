<script lang="ts">
  /** "백그라운드 N" 칩 — 살아 있는 백그라운드 작업이 하나라도 있을 때만 선다(부르는 쪽이 판정). 좁은 타일은 도는 표시 + 숫자로 접는다. */
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { n, open, touch = false, ontoggle }: { n: number; open: boolean; touch?: boolean; ontoggle: (el: HTMLElement) => void } = $props();
</script>

<button
  type="button"
  class="bgc"
  class:on={open}
  class:touch
  data-chat-tile-bg-chip={n}
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-label={t("pane.chatTile.tasks.chipTitle", { n })}
  title={t("pane.chatTile.tasks.chipTitle", { n })}
  onclick={(ev) => ontoggle(ev.currentTarget)}
>
  <span class="ring" aria-hidden="true"></span>
  <span class="word">{t("pane.chatTile.tasks.chip", { n })}</span>
  <span class="num" aria-hidden="true">{n}</span>
</button>

<style>
  /* 권한 모드 칩(`ChatTileModeChip`)과 같은 판 */
  .bgc {
    position: relative;
    flex: 0 0 auto;
    height: 24px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 9px 0 7px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    white-space: nowrap;
    color: var(--fg-2);
    background: var(--control-tile-bg);
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .bgc:hover {
    color: var(--fg-1);
    background: var(--control-tile-bg-hover);
  }

  .bgc.on {
    box-shadow: 0 0 0 1px var(--line-strong);
  }

  .bgc:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .ring {
    flex: none;
    width: 10px;
    height: 10px;
    box-sizing: border-box;
    border: 1.5px solid color-mix(in srgb, currentColor 30%, transparent);
    border-top-color: currentColor;
    border-radius: 50%;
    animation: bgc-spin 0.9s linear infinite;
  }

  .num {
    display: none;
  }

  .bgc.touch::after {
    content: "";
    position: absolute;
    inset: -10px -3px;
  }

  /* 좁은 타일 — 도는 표시 + 숫자(가장 가까운 너비 컨테이너 = 타일 잎) */
  @container (max-width: 560px) {
    .word {
      display: none;
    }

    .num {
      display: inline;
    }
  }

  @keyframes bgc-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ring {
      animation: none;
    }
  }
</style>
