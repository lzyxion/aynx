<script lang="ts">
  import type { Snippet } from "svelte";
  import type { TransitionConfig } from "svelte/transition";
  import UiIcon from "$lib/UiIcon.svelte";

  let {
    icon,
    text,
    action,
    intro,
    ...rest
  }: {
    icon: string;
    text: string;
    /** 글 아래 단추 */
    action?: Snippet;
    /** 부모의 `in:` — 컴포넌트에는 지시자를 넘길 수 없어 함수로 받는다(`row-exit` 의 `makeEmptyIn`) */
    intro?: (node: HTMLElement) => () => TransitionConfig;
    [attr: `data-${string}`]: unknown;
  } = $props();

  function enter(node: HTMLElement): () => TransitionConfig {
    return intro ? intro(node) : () => ({ duration: 0 });
  }
</script>

<!-- 부모는 flex 기둥이어야 한다 — 남은 높이를 채워 그 가운데에 선다 -->
<div class="empty-state" {...rest} in:enter>
  <span class="mark"><UiIcon name={icon} size={28} /></span>
  <p class="text">{text}</p>
  {@render action?.()}
</div>

<style>
  .empty-state {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    padding: var(--space-4) var(--space-5);
    text-align: center;
  }

  /* 부모의 `> *` 규칙(`DockAlerts` 의 `flex: 0 0 auto`)에 지지 않게 두 클래스로 — 낮은 칸에서는 줄지 않고 부모가 스크롤한다 */
  .empty-state.empty-state {
    flex: 1 0 auto;
  }

  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    flex: none;
    color: var(--fg-2);
    background: var(--control-tile-bg);
    border-radius: 50%;
  }

  .text {
    margin: 0;
    font-size: var(--t-sm);
    line-height: 1.5;
    color: var(--fg-2);
  }
</style>
