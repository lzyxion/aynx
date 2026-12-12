<script lang="ts">
  /**
   * "하는 중" 고리 스피너 — 타일 머리줄 · 탭의 고리(`PaneHeader` `.icon-busy .ring`)와 같은 모양. 색은 `currentColor` 라
   * 흐린 줄 · 단추 안에서 그 글자색을 따른다. 상자는 `size` 정사각형이라 같은 자리의 `UiIcon` 과 바꿔 끼워도 줄 높이가 그대로다.
   */
  let {
    size = 13,
    ring = Math.round(size * 0.85),
  }: {
    /** 차지하는 상자(같은 자리 아이콘의 크기) */
    size?: number;
    /** 고리 지름 — 상자보다 작게 그려야 아이콘과 광학 크기가 맞는다 */
    ring?: number;
  } = $props();
</script>

<span class="busy-ring" data-busy-ring aria-hidden="true" style:width="{size}px" style:height="{size}px"
  ><span class="r" style:width="{ring}px" style:height="{ring}px" style:border-width="{ring >= 11 ? 2 : 1.5}px"></span></span
>

<style>
  .busy-ring {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .r {
    box-sizing: border-box;
    border-style: solid;
    border-color: color-mix(in srgb, currentColor 28%, transparent);
    border-top-color: currentColor;
    border-radius: 50%;
    animation: busy-ring-spin 0.8s steps(24) infinite; /* 초당 30번 — app/anim-clock.ts */
  }

  @keyframes busy-ring-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .r {
      animation: none;
    }
  }
</style>
