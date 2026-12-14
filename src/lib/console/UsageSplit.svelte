<script lang="ts">
  /** 얇은 나눔 막대 — 몫마다 한 칸 · 칸 사이 2px 틈 · 글자는 넣지 않는다(이름 · 숫자는 아래 줄이 맡는다) */
  import type { HTMLAttributes } from "svelte/elements";

  interface Props extends HTMLAttributes<HTMLDivElement> {
    segs: { key: string; total: number; color: string }[];
    label: string;
  }
  let { segs, label, ...rest }: Props = $props();
</script>

<div class="split" role="img" aria-label={label} {...rest}>
  {#each segs as s (s.key)}
    <span style:flex-grow={s.total} style:background={s.color}></span>
  {/each}
</div>

<style>
  .split {
    display: flex;
    gap: 2px;
    height: 8px;
    border-radius: 4px;
    overflow: hidden;
  }

  .split span {
    flex-basis: 0;
    min-width: 3px;
  }
</style>
