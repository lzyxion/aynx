<script lang="ts">
  /**
   * 앱 툴팁 말풍선 — `+page` 에 한 번만 마운트한다(분리 창은 창마다 하나).
   * 폭이 내용에 달려 있어 먼저 투명하게 그려 잰 뒤 자리를 잡는다.
   * 옆 요소로 옮기면(`glide`) 같은 말풍선이 새 자리 · 새 폭으로 따라간다.
   */
  import { onMount } from "svelte";
  import { placeTooltip, tooltipSegments } from "$lib/tooltip";
  import { installTooltips, tooltipShown } from "$lib/tooltip.svelte.js";
  import Keys from "$lib/Keys.svelte";

  const tip = $derived(tooltipShown());
  const segments = $derived(tip ? tooltipSegments(tip.text) : []);

  let bubble = $state<HTMLDivElement | null>(null);
  let body = $state<HTMLDivElement | null>(null);
  let pos = $state<{ left: number; top: number; origin: string } | null>(null);

  const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
  /** 옮겨 가기 직전에 보이던 상자 */
  let before: DOMRect | null = null;
  let moving: Animation | null = null;

  const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

  function tipOut(_node: Element) {
    return { duration: reduced() ? 0 : 90, css: (t: number) => `opacity: ${t}; scale: ${0.94 + 0.06 * t}` };
  }

  onMount(() => installTooltips());

  // 글이 바뀌기 전의 상자를 재 둔다
  $effect.pre(() => {
    before = tooltipShown()?.glide && bubble ? bubble.getBoundingClientRect() : null;
  });

  $effect(() => {
    const t = tooltipShown();
    const el = bubble;
    if (!t || !el) {
      pos = null;
      return;
    }
    moving?.cancel();
    moving = null;
    // `getBoundingClientRect` 에는 뜨는 중의 `scale` 이 섞인다
    const box = getComputedStyle(el);
    const width = parseFloat(box.width);
    const height = parseFloat(box.height);
    const at = placeTooltip(
      t.rect,
      { width, height },
      { width: window.innerWidth, height: window.innerHeight },
      t.above ? "above" : "below",
    );
    const originX = t.rect.left + t.rect.width / 2 - at.left;
    pos = { left: at.left, top: at.top, origin: `${originX}px ${at.above ? "calc(100% + 8px)" : "-8px"}` };
    if (!before || reduced()) return;
    const frame = (left: number, top: number, w: number, h: number) => ({
      left: `${left}px`,
      top: `${top}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
    moving = el.animate(
      [frame(before.left, before.top, before.width, before.height), frame(at.left, at.top, width, height)],
      { duration: 220, easing: EASE },
    );
    body?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  });
</script>

<!-- 순수한 시각 층이라 `aria-hidden` — `role="tooltip"` 을 붙이면 같은 문구가 두 번 읽힌다 -->
{#if tip}
  <div
    class="tip"
    class:on={pos !== null}
    aria-hidden="true"
    data-float
    bind:this={bubble}
    style:left="{pos?.left ?? 0}px"
    style:top="{pos?.top ?? 0}px"
    style:transform-origin={pos?.origin}
    out:tipOut
  ><div class="body" bind:this={body}>{#each segments as seg, i (i)}{#if seg.kind === "kbd"}<Keys combo={seg.value} size="sm" />{:else}{seg.value}{/if}{/each}{#if tip.sub}<span
        class="sub">{tip.sub}</span
      >{/if}</div></div>
{/if}

<style>
  /* z 130 — 토스트(120) 위, 그 위로는 아무것도 없다(한 층이라도 덮이면 그 자리에서만 툴팁이 사라진다) */
  .tip {
    position: fixed;
    z-index: 130;
    box-sizing: border-box;
    width: max-content;
    overflow: hidden;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1.45;
    /* `title` 의 `\n` 을 그대로 줄로 읽는다 */
    white-space: pre-line;
    overflow-wrap: anywhere;
    color: var(--tip-fg);
    /* 무엇 위에든 뜨므로 비치지 않는 판 */
    background: var(--tip-bg);
    --keycap-fg: currentColor;
    --keycap-bg: color-mix(in srgb, currentColor 9%, transparent);
    --keycap-line: color-mix(in srgb, currentColor 24%, transparent);
    border-radius: var(--radius-sm);
    /* 커서를 먹으면 자기 밑의 요소에서 pointerout 이 나 말풍선이 깜빡인다 */
    pointer-events: none;
    /* 잰 뒤에야 보인다 — 그 전에는 (0,0) 에 투명하게 서 있다 */
    opacity: 0;
  }

  .tip.on {
    opacity: 1;
    /* 전이가 아니라 애니메이션 — 클래스를 붙이는 것이 삽입과 같은 프레임이라 전이는 시작 상태를 못 보고 건너뛸 수 있다 */
    animation: tip-in 190ms cubic-bezier(0.34, 1.45, 0.64, 1);
  }

  /* 줄바꿈 폭은 바깥 상자가 아니라 여기서 정한다 — 상자의 자리 · 폭이 움직이는 동안에도 줄이 흔들리지 않는다 */
  .body {
    box-sizing: border-box;
    width: max-content;
    max-width: min(360px, calc(100vw - 16px));
    padding: 7px 9px;
  }

  @keyframes tip-in {
    from {
      opacity: 0;
      scale: 0.82;
    }
    50% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tip.on {
      animation: none;
    }
  }

  /* 흐린 곁말(`data-tip-sub`) */
  .sub {
    margin-left: 6px;
    color: color-mix(in srgb, currentColor 68%, transparent);
  }
</style>
