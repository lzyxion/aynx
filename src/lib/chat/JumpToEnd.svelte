<script lang="ts">
  /**
   * 대화 끝 가운데에 뜨는 [맨 아래로] — 채팅 타일(`ChatTileFace`)과 대화방(`TalkBubbleList`)이 함께 쓴다.
   * 자리는 부모(`position: relative`)의 바닥 가운데다. 스크롤 칸 밖에 떠 있어 휠을 `scroller` 로 넘긴다 —
   * 넘기지 않으면 포인터 밑에 단추가 뜨는 순간 스크롤이 멎는다.
   */
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    unseen,
    touch = false,
    scroller,
    onjump,
  }: {
    /** 위로 올려 둔 사이 새 내용이 왔다 */
    unseen: boolean;
    touch?: boolean;
    scroller: HTMLElement | null;
    onjump: () => void;
  } = $props();
</script>

<button
  type="button"
  class="jump"
  class:touch
  class:unseen
  data-flip-jump={unseen ? "new" : ""}
  title={t("pane.flip.composer.toBottom")}
  aria-label={t("pane.flip.composer.toBottom")}
  onclick={onjump}
  onwheel={(ev) => scroller?.scrollBy({ top: ev.deltaY })}><UiIcon name="down" size={16} /></button
>

<style>
  .jump {
    position: absolute;
    left: calc(50% - 16px);
    bottom: 4px;
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    padding: 0;
    color: var(--fg-1);
    background: var(--surface-raised-solid);
    border: none;
    border-radius: 50%;
    box-shadow: var(--shadow-tile);
    cursor: pointer;
    animation: jump-in 160ms cubic-bezier(0.2, 0.7, 0.2, 1);
  }

  @keyframes jump-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  .jump:hover {
    background: color-mix(in srgb, var(--fg) 8%, var(--surface-raised-solid));
  }

  .jump.unseen {
    color: var(--on-accent);
    background: var(--accent);
  }

  .jump.unseen:hover {
    background: var(--accent-hover);
  }

  .jump:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .jump.touch::after {
    content: "";
    position: absolute;
    inset: -6px;
  }

  @media (prefers-reduced-motion: reduce) {
    .jump {
      animation: none;
    }
  }
</style>
