<!--
  손가락으로 고른 터미널 선택의 손잡이 둘 · 작은 띠(원격 창의 터치). 자리는 `Terminal` 이 `touch-select.ts` 로 재서 준다.
  손잡이 끌기는 여기서 받지 않는다 — `.term` 의 터치 몸짓이 `data-term-handle` 을 보고 고르기로 들어간다(`data-term-touch-ui` 안의 나머지는 몸짓 없음).
-->
<script lang="ts">
  import type { Pt } from "$lib/term/touch-select";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    start,
    end,
    barTop,
    oncopy,
    onpaste,
    onselectall,
    onask,
  }: {
    start: Pt | null;
    end: Pt | null;
    /** `null` = 띠 없음(손잡이를 끄는 중 · 선택이 화면 밖) */
    barTop: number | null;
    oncopy: () => void;
    /** 없으면 [붙여넣기] 단추가 없다 */
    onpaste?: () => void;
    onselectall: () => void;
    /** 없으면 [사이드 채팅에 묻기] 단추가 없다 */
    onask?: () => void;
  } = $props();

  /** 단추가 포커스를 훔치지 않게 — 화면 키보드가 오르내리면 선택 자리가 밀린다 */
  function keep(ev: PointerEvent) {
    ev.preventDefault();
  }
</script>

<div class="touch-sel" data-term-touch-ui>
  <!-- 화면 밖으로 나간 손잡이도 DOM 에 둔다(가리기만) — 끄는 중에 요소가 사라지면 그 터치의 남은 사건이 `.term` 까지 올라오지 않는다 -->
  <span class="handle start" class:off={!start} data-term-handle="start" style:left="{start?.x ?? 0}px" style:top="{start?.y ?? 0}px" aria-hidden="true"></span>
  <span class="handle end" class:off={!end} data-term-handle="end" style:left="{end?.x ?? 0}px" style:top="{end?.y ?? 0}px" aria-hidden="true"></span>
  {#if barTop !== null}
    <div class="bar glass-raised glass-rimmed" role="toolbar" aria-label={t("pane.term.touchsel.bar")} style:top="{barTop}px">
      <button type="button" class="main" onpointerdown={keep} onclick={oncopy}><span>{t("pane.menu.copy")}</span></button>
      {#if onpaste}<button type="button" onpointerdown={keep} onclick={onpaste}><span>{t("pane.menu.paste")}</span></button>{/if}
      <button type="button" onpointerdown={keep} onclick={onselectall}><span>{t("pane.menu.select_all")}</span></button>
      {#if onask}<button type="button" class="long" onpointerdown={keep} onclick={onask}><span>{t("pane.menu.askSideChat")}</span></button>{/if}
    </div>
  {/if}
</div>

<style>
  /* 띠의 글이 고른 글에 섞이지 않게 — 문서 타일은 띠가 고를 수 있는 본문과 같은 스크롤 상자 안에 선다 */
  .touch-sel {
    position: absolute;
    inset: 0;
    z-index: 4;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
  }

  /* 누르는 자리는 44px, 보이는 물방울은 18px — 선택 끝을 가리키는 모서리만 각지다 */
  .handle {
    position: absolute;
    width: 44px;
    height: 44px;
    pointer-events: auto;
    touch-action: none;
  }
  .handle::after {
    content: "";
    position: absolute;
    top: 0;
    width: 18px;
    height: 18px;
    background: var(--accent);
  }
  .handle.off {
    visibility: hidden;
  }
  .handle.start {
    transform: translateX(-100%);
  }
  .handle.start::after {
    right: 0;
    border-radius: 50% 0 50% 50%;
  }
  .handle.end::after {
    left: 0;
    border-radius: 0 50% 50% 50%;
  }

  .bar {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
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
  /* 좁은 폭(360px)에서 단추 넷이 다 안 들어가면 긴 글(`long`)만 말줄임으로 줄어든다 */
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
  .bar button.long {
    flex-shrink: 1;
  }
  .bar button span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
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
