<script lang="ts">
  // JPEG에는 커서가 없다. 같은 화면의 정규화 좌표를 현재 확대 · 이동에 맞춰 함께 그린다.
  import { untrack } from "svelte";
  type Pt = { x:number; y:number };
  type Marker = Pt & {who:string; hit:boolean};
  let { marker, activity, click, dragEnd, left, top, width, height, screenWidth, screenHeight }:
    { marker:Marker|null; activity:string; click:Pt|null; dragEnd:Pt|null; left:number; top:number;
      width:number; height:number; screenWidth:number; screenHeight:number } = $props();
  let path = $state.raw<Marker[]>([]);
  const px = (p:Pt) => left + width*p.x;
  const py = (p:Pt) => top + height*p.y;

  $effect(() => {
    const p = marker;
    const points = untrack(() => path);
    const prev = points.at(-1);
    if (!p) { path = []; return; }
    if (prev && prev.who===p.who && prev.x===p.x && prev.y===p.y && prev.hit===p.hit) return;
    path = prev?.who === p.who ? [...points.slice(-5),p] : [p];
  });
</script>

<div class="overlay" aria-hidden="true">
  <svg width="100%" height="100%">
    {#each path.slice(1) as pt, i}
      <line x1={px(path[i])} y1={py(path[i])} x2={px(pt)} y2={py(pt)} stroke="#a995ff" stroke-width="2"
        stroke-dasharray="3 5" stroke-linecap="round" opacity={(i+1)/path.length}/>
    {/each}
    {#if click && dragEnd}
      <line x1={px(click)} y1={py(click)} x2={px(dragEnd)} y2={py(dragEnd)} stroke="#16b8dd" stroke-width="2" stroke-dasharray="4 4"/>
      <circle cx={px(dragEnd)} cy={py(dragEnd)} r="5" fill="#16b8dd" stroke="white" />
    {/if}
  </svg>
  {#if click}
    {#key click}
      <span class="pulse" style:left="{px(click)}px" style:top="{py(click)}px"></span>
    {/key}
  {/if}
  {#if marker}
    <div class="pointer" style:left="{px(marker)}px" style:top="{py(marker)}px">
      <b class:flip={px(marker)>screenWidth/2} class:above={py(marker)>screenHeight-32}
        style:max-width="{Math.max(0,screenWidth/2-22)}px">{marker.who}{activity ? " · "+activity : ""}</b>
      {#if marker.hit}
        {#key path}<span class="pulse hit"></span>{/key}
      {/if}
    </div>
  {/if}
</div>
<style>
  .overlay { position:absolute; inset:0; pointer-events:none; overflow:hidden; }
  .pointer,.pulse { position:absolute; transform:translate(-50%,-50%); border-radius:50%; }
  .pointer { width:12px; height:12px; border:2px solid white; background:#7050c9; box-shadow:0 1px 5px #0007;
    transition:left 180ms ease-out, top 180ms ease-out; }
  b { position:absolute; top:9px; left:11px; padding:3px 7px; border-radius:6px; color:white; background:#6748bd; font:600 11px system-ui; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  b.flip { left:auto; right:11px; }
  b.above { top:auto; bottom:9px; }
  .pulse { width:24px; height:24px; border:2px solid white; background:#15bbe15e; box-shadow:0 0 0 2px #018cab; animation:pulse .4s ease-out both; }
  .hit { top:50%; left:50%; background:#7954ef72; box-shadow:0 0 0 2px #6545bc; }
  @keyframes pulse { from { transform:translate(-50%,-50%) scale(.4); } to { transform:translate(-50%,-50%) scale(1.6); opacity:0; } }
  @media (prefers-reduced-motion:reduce) { .pointer { transition:none; } .pulse { animation:none; display:none; } }
</style>
