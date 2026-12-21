<script lang="ts">
  import type { Snippet } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Box, StartWidgetKind } from "$lib/start-widgets";

  /**
   * 끄는 동안은 `translate` 에 포인터의 차만 더한다 — 배치를 다시 계산하지 않는다(합성만) (docs/log/2026-10-28-start-widgets.md).
   * 편집 중에는 자식 단추를 비활성화해 위젯을 끌어도 실행하지 않는다.
   */
  let {
    kind,
    title,
    box,
    offset = null,
    mode = null,
    fixed = false,
    editing = false,
    ongrip,
    onremove,
    onresize,
    children,
  }: {
    kind: StartWidgetKind;
    title: string;
    box: Box;
    /** 끄는 동안 포인터가 간 만큼(판 좌표) */
    offset?: { dx: number; dy: number } | null;
    mode?: "drag" | "resize" | null;
    /** 좁은 판 — 쌓아 그린 자리 */
    fixed?: boolean;
    editing?: boolean;
    ongrip: (ev: PointerEvent) => void;
    onremove: () => void;
    onresize: (ev: PointerEvent) => void;
    children: Snippet;
  } = $props();

  const tx = $derived(box.x + (offset?.dx ?? 0));
  const ty = $derived(box.y + (offset?.dy ?? 0));
  const movable = $derived(editing && !fixed);
</script>

{#snippet removeButton()}
  <button
    type="button"
    class="remove"
    tabindex="-1"
    aria-label={t("app.start.widget.remove", { name: title })}
    title={t("app.start.widget.remove", { name: title })}
    data-widget-remove
    onmousedown={(ev) => ev.preventDefault()}
    onclick={onremove}
  >
    <UiIcon name="close" size={12} />
  </button>
{/snippet}

<!-- `data-widget-grip` — 하네스가 끄는 자리를 이 표식으로 찾는다 -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
  class="widget"
  class:editing
  class:movable
  class:dragging={mode === "drag"}
  class:resizing={mode === "resize"}
  class:fixed
  data-start-widget={kind}
  data-widget-grip={movable ? "" : undefined}
  aria-label={title}
  style:width="{box.w}px"
  style:height="{box.h}px"
  style:transform="translate({tx}px, {ty}px)"
  onpointerdown={movable ? ongrip : undefined}
>
  <div class="body" inert={editing}>
    {@render children()}
  </div>
  {#if editing}{@render removeButton()}{/if}

  {#if movable}
    <span
      class="corner"
      role="presentation"
      title={t("app.start.widget.resize", { name: title })}
      data-widget-resize
      onmousedown={(ev) => ev.preventDefault()}
      onpointerdown={onresize}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M9 3 3 9M9 6.5 6.5 9" /></svg>
    </span>
  {/if}
</section>

<style>
  .widget {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-surface);
  }

  /* `opacity` 를 낮추지 않는다 — 1 아래면 카드가 배경 뿌리가 되어 흐림이 창 뒤를 못 본다(theme.css "글래스 면의 등장은 `opacity` 를 움직이지 않는다") */
  .widget.dragging {
    z-index: 2;
    will-change: transform;
    cursor: grabbing;
  }

  .widget.editing {
    outline: 1px dashed var(--line-strong, var(--line));
    /* `--start-scale` — `StartPage` 의 무대 배율 */
    outline-width: max(1px, calc(1px / var(--start-scale, 1)));
    outline-offset: -1px;
  }

  .remove,
  .corner {
    scale: max(1, calc(0.75 / var(--start-scale, 1)));
  }

  .remove {
    transform-origin: right center;
  }

  .corner {
    transform-origin: right bottom;
  }

  .widget.movable {
    cursor: grab;
    user-select: none;
    touch-action: none;
  }

  .widget.movable.dragging {
    cursor: grabbing;
  }

  .remove {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    padding: 0;
    color: var(--fg-3);
    background: var(--bg-chip);
    border: 0;
    border-radius: 999px;
    cursor: pointer;
    position: absolute;
    top: -10px;
    right: -10px;
  }

  .remove:hover {
    color: var(--fg-1);
    background: var(--surface-hover);
  }

  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: visible;
  }

  .corner {
    position: absolute;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    width: 20px;
    height: 20px;
    padding: 0 5px 5px 0;
    box-sizing: border-box;
    color: var(--fg-3);
    cursor: nwse-resize;
    touch-action: none;
  }

  .corner svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linecap: round;
  }

</style>
