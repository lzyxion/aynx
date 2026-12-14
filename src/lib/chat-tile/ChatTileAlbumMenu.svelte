<script lang="ts">
  /**
   * `/album ` 뒤 자동완성 — 명령 설명 한 줄 + 아티스트 멘션 칩. 포커스는 늘 입력 칸에 있다(칩은 누를 때 포커스를 뺏지 않는다).
   * 칩은 `@이름 ` 을 넣거나(없으면) 뗀다(이미 멘션했으면) — 글을 바꿀 뿐 보내지 않는다. Enter 는 입력 칸의 보내기 그대로.
   * 자리는 `/` 메뉴(`ChatTileSlashMenu`)와 같다 — 입력 칸 상자 위 · 타일 몸 안.
   */
  import { untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import { artistOf } from "$lib/orchestration/artists";
  import { createArtistLoader } from "$lib/orchestration/artist-loader.svelte.js";
  import { mentionedNames } from "$lib/orchestration/album-slash";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    value,
    anchor,
    bound = null,
    touch = false,
    onpick,
    onclose,
  }: {
    value: string;
    anchor: HTMLElement;
    bound?: HTMLElement | null;
    touch?: boolean;
    onpick: (name: string, names: string[]) => void;
    onclose: () => void;
  } = $props();

  const EDGE = 8;
  const MAX_W = 560;
  let el = $state<HTMLElement | null>(null);
  let left = $state(0);
  let bottom = $state(0);
  let width = $state(320);

  const profiles = createArtistLoader();
  $effect(() => profiles.subscribe());
  const names = $derived(profiles.list.map((a) => a.name));
  const picked = $derived(new Set(mentionedNames(value, names)));

  function place(): void {
    const box = anchor.getBoundingClientRect();
    const lim = bound?.getBoundingClientRect() ?? null;
    const lo = Math.max(EDGE, lim ? lim.left + 4 : 0);
    const hi = Math.min(window.innerWidth - EDGE, lim ? lim.right - 4 : Infinity);
    width = Math.max(Math.min(200, hi - lo), Math.min(MAX_W, box.width, hi - lo));
    left = Math.max(lo, Math.min(box.left, hi - width));
    bottom = window.innerHeight - box.top + 4;
  }

  $effect(() => {
    const node = el;
    if (!node) return;
    return untrack(() => {
      place();
      const ro = new ResizeObserver(place);
      ro.observe(anchor);
      if (bound) ro.observe(bound);
      window.addEventListener("resize", place);
      return () => {
        ro.disconnect();
        window.removeEventListener("resize", place);
      };
    });
  });

  $effect(() => {
    const onDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (el?.contains(target) || anchor.contains(target)) return;
      onclose();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  });
</script>

<div class="cam menu-surface" class:touch style="left:{left}px;bottom:{bottom}px;width:{width}px" bind:this={el} role="dialog" aria-label={t("orch.inTile.menu.head")} data-chat-tile-album-menu>
  <div class="cam-head" role="presentation">{t("orch.inTile.menu.head")}</div>
  <div class="cam-cmd" data-chat-tile-album-cmd>
    <span class="cam-ico" aria-hidden="true"><UiIcon name="orchestra" size={16} /></span>
    <span class="cam-text">
      <span class="cam-line"><span class="cam-name">/album</span><span class="cam-hint">{t("pane.chatTile.slash.albumHint")}</span></span>
      <span class="cam-desc">{t("pane.chatTile.slash.action.album")}</span>
    </span>
  </div>
  <div class="cam-sep" role="presentation"></div>
  <div class="cam-artists" role="group" aria-label={t("orch.inTile.mention.label")}>
    <span class="cam-label">{t("orch.inTile.mention.label")}</span>
    {#each profiles.list as a (a.id)}
      {@const on = picked.has(a.name)}
      <button type="button" class="cam-chip" class:on aria-pressed={on} data-album-mention={a.name}
        title={on ? t("orch.inTile.mention.remove", { name: a.name }) : t("orch.inTile.mention.add", { name: a.name })}
        onmousedown={(ev) => ev.preventDefault()} onclick={() => onpick(a.name, names)}>
        <ArtistAvatar cli={a.cli} profile={a} size={20} />
        <span class="cam-chip-name">{a.name}</span>
        <span class="cam-chip-cli">{artistOf(a.cli).name}</span>
        {#if on}<UiIcon name="check" size={13} />{/if}
      </button>
    {:else}
      <span class="cam-none" data-album-mention-none>{t("orch.inTile.mention.none")}</span>
    {/each}
  </div>
  <div class="cam-foot" role="presentation">
    <span><kbd>@</kbd> {t("orch.inTile.mention.foot.at")}</span>
    <span>{t("orch.inTile.mention.foot.all")}</span>
    <span><kbd>Enter</kbd> {t("orch.inTile.mention.foot.enter")}</span>
  </div>
</div>

<style>
  .cam {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    padding-bottom: 2px;
  }
  .cam-head {
    padding: var(--space-2) var(--space-3) 2px;
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-3);
  }
  .cam-cmd {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0 4px;
    padding: 4px var(--space-2);
    min-height: 36px;
    border-radius: var(--radius-sm);
    background: var(--menu-row-selected, var(--surface-hover));
  }
  .cam-ico { flex: none; display: inline-flex; color: var(--accent); }
  .cam-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .cam-line { display: flex; align-items: baseline; gap: var(--space-2); min-width: 0; }
  .cam-name { flex: none; font-family: var(--font-mono); font-size: var(--t-sm); font-weight: var(--fw-semibold); }
  .cam-hint { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: var(--t-xs); color: var(--fg-3); }
  .cam-desc { min-width: 0; font-size: var(--t-xs); color: var(--fg-2); }
  .cam-sep { height: 1px; margin: var(--space-2) var(--space-3) 0; background: var(--line); }
  .cam-artists {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: var(--space-2) var(--space-3);
  }
  .cam-label { font-size: var(--t-xs); font-weight: var(--fw-semibold); color: var(--fg-3); margin-right: 2px; }
  .cam-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px 0 5px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--fg-1);
    font: inherit;
    font-size: var(--t-sm);
    cursor: pointer;
  }
  .cam.touch .cam-chip { height: 40px; }
  .cam-chip:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  .cam-chip.on {
    background: var(--pick-bg, var(--m3-secondary-container, var(--accent-soft)));
    color: var(--pick-fg, var(--m3-on-secondary-container, var(--fg-1)));
    border-color: transparent;
  }
  .cam-chip-cli { font-size: var(--t-xs); color: var(--fg-3); }
  .cam-chip.on .cam-chip-cli { color: inherit; opacity: 0.75; }
  .cam-none { font-size: var(--t-xs); color: var(--fg-3); }
  .cam-foot {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    padding: var(--space-2) var(--space-3);
    border-top: 1px solid var(--line);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }
  kbd {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 0 4px;
    border: 1px solid var(--line);
    border-radius: 4px;
  }
</style>
