<script lang="ts">
  import { sparklineGeometry, type SpeedView } from "$lib/chat-tile/chat-tile-speed";

  let { speed, large = false }: { speed: SpeedView; large?: boolean } = $props();
  const gradient = $props.id();
  const width = $derived(large ? 220 : 32);
  const height = $derived(large ? 36 : 13);
  const geometry = $derived(sparklineGeometry(speed.samples, width, height));
</script>

{#if geometry}
  <svg
    width={large ? "100%" : width}
    {height}
    viewBox="0 0 {width} {height}"
    preserveAspectRatio="none"
    aria-hidden="true"
    data-chat-tile-speed-spark
  >
    <defs>
      <linearGradient id={gradient} x2="0" y2="1">
        <stop stop-color="currentColor" stop-opacity="0.24" />
        <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path d={geometry.area} fill="url(#{gradient})" />
    <path d={geometry.line} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
  </svg>
{/if}

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
