<script lang="ts">
  // 실제 페이지는 앱보다 앞에 설 수 있다. 선과 빛 궤적은 WebView2 바깥 2px에만 그린다.
  import { untrack } from "svelte";

  let { hit }: { hit: number } = $props();
  // 숨은 탭을 다시 열었을 때 이전 누름을 재생하지 않는다.
  const initialHit = untrack(() => hit);
</script>

<div class="control-light" data-web-control-light aria-hidden="true">
  <div class="halo"><div class="rim"></div></div>
  <div class="rim"></div>
  <svg class="trail" width="100%" height="100%" fill="none" stroke="#eaffff" stroke-width="4">
    <!-- 길이가 다른 선의 머리를 맞춰 뒤로 갈수록 옅어지게 한다. -->
    {#each [21, 14, 8, 4, 1] as length, i}
      <rect width="100%" height="100%" pathLength="100"
        stroke-dasharray="{length} {100 - length}" opacity={[0.1, 0.16, 0.26, 0.45, 1][i]}
        style:animation-delay="{(length - 21) / 10}s" />
    {/each}
  </svg>
  {#if hit !== initialHit}
    {#key hit}<div class="flash" data-web-control-flash></div>{/key}
  {/if}
</div>

<style>
  .control-light {
    position: absolute;
    width: calc(var(--view-width) + 4px);
    height: calc(var(--view-height) + 4px);
    pointer-events: none;
    opacity: 0.87;
    animation: appear 300ms ease-out;
  }

  .halo, .rim, .trail, .flash {
    position: absolute;
    inset: 0;
  }

  .rim {
    padding: 2px;
    overflow: hidden;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    mask-composite: exclude;
  }

  /* 16:10의 대각선은 너비의 약 118%. 그라데이션을 다시 칠하지 않고 회전만 한다. */
  .rim::before {
    content: "";
    position: absolute;
    left: 50%;
    top: 50%;
    width: 124%;
    aspect-ratio: 1;
    background: conic-gradient(#bb83ff, #5972fc 17%, #45d8fe 34%, #7bffda 42%, #6397ff 59%, #aa70ff 78%, #fdafed 89%, #bb83ff);
    transform: translate(-50%, -50%);
    animation: flow 10s linear infinite;
  }

  .halo {
    filter: blur(9px);
  }

  .halo .rim {
    padding: 9px;
  }

  .trail {
    overflow: hidden;
    filter: drop-shadow(0 0 4px #a2eaff);
  }

  .trail rect {
    animation: travel 10s linear infinite;
  }

  .flash {
    box-shadow: inset 0 0 0 2px #edffff, 0 0 15px #8dcaff;
    opacity: 0;
    /* cursor.rs의 커서가 목표에 다다를 때(320ms) 가장 밝다. */
    animation: hit 700ms ease-out;
  }

  @keyframes appear {
    from { opacity: 0; }
  }

  @keyframes flow {
    to { transform: translate(-50%, -50%) rotate(1turn); }
  }

  @keyframes travel {
    from { stroke-dashoffset: -12; }
    to { stroke-dashoffset: -112; }
  }

  @keyframes hit {
    46% { opacity: 1; }
  }

  @media (prefers-reduced-motion: reduce) {
    .control-light, .rim::before, .trail rect, .flash { animation: none; }
    .trail { display: none; }
  }
</style>
