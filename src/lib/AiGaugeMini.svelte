<script lang="ts">
  /** 보기만 하는 AI 권한 게이지 — 모두 승인 확인 상자의 그림. 뜻은 옆 글자가 말한다 */
  import { GAUGE_SEGMENTS, gaugeTone, segmentFilled, segmentShape } from "$lib/ai-gauge";

  let { at }: { at: number } = $props();

  const segs = Array.from({ length: GAUGE_SEGMENTS }, (_, i) => i + 1);
</script>

<span class="mini" data-ai-tone={gaugeTone(at)} aria-hidden="true">
  <span class="ring" class:on={at === 0}></span>
  {#each segs as seg (seg)}
    <span class="seg" class:filled={segmentFilled(seg, at)} data-shape={segmentShape(seg)}></span>
  {/each}
</span>

<style>
  .mini {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    width: 100%;
  }

  .ring {
    flex: none;
    box-sizing: border-box;
    width: 12px;
    height: 12px;
    margin-right: var(--space-2);
    border-radius: 999px;
    border: 2px solid var(--ai-ring);
  }

  .ring.on {
    border-color: var(--ai-lv0);
  }

  .seg {
    flex: 1;
    height: 8px;
    border-radius: 3px;
    background: var(--ai-track);
  }

  .seg[data-shape="start"] {
    border-radius: 999px 3px 3px 999px;
  }

  .seg[data-shape="end"] {
    border-radius: 3px 999px 999px 3px;
  }

  .seg.filled {
    background: var(--ai-c);
  }
</style>
