<script lang="ts">
  import { onMount } from "svelte";
  import { DocImageCache } from "$lib/doc-images.svelte";
  import { localBackend } from "$lib/fs-backend";
  import { baseName } from "$lib/pane/composer-attachments";
  import { ROOM_IMAGE_PLACE } from "./room-images";

  let { path }: { path: string } = $props();
  let box: HTMLSpanElement;
  const cache = new DocImageCache();
  // 문서 링크 해석기가 파일명의 %와 #을 디코딩하거나 조각으로 자르지 않게 한다.
  const src = $derived(path.replaceAll("%", "%25").replaceAll("#", "%23"));
  const image = $derived(cache.state(src));
  onMount(() => {
    // 긴 보드를 열어도 화면 근처의 그림만 메인 PC에서 읽는다.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) cache.sync([src], { backend: localBackend(), ...ROOM_IMAGE_PLACE });
      else cache.dispose();
    }, { rootMargin: "240px" });
    observer.observe(box);
    return () => { observer.disconnect(); cache.dispose(); };
  });
</script>

<span bind:this={box} title={image.status === "fail" ? image.why : baseName(path)}>
  {#if image.status === "ok"}
    <img src={image.url} alt={baseName(path)} onerror={() => cache.broken(src)} />
  {:else}
    <small>{baseName(path)}</small>
  {/if}
</span>

<style>
  span {
    display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center;
    width: 96px; max-width: 100%; aspect-ratio: 1;
    background: var(--m3-surface-container-high); border-radius: var(--radius-surface-inner); overflow: hidden;
  }
  img { width: 100%; height: 100%; object-fit: cover; min-width: 0; min-height: 0; }
  small { padding: 6px; text-align: center; overflow-wrap: anywhere; }
</style>
