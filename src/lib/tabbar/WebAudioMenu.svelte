<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { paneFavicon } from "$lib/app/web-favicons.svelte.js";
  import type { WindowWebAudioItem } from "$lib/app/web-audio.svelte.js";
  import { webHost } from "$lib/web/url";
  import { onListMenuKey } from "./tab-menu";

  let {
    menu,
    items,
    allMuted,
    el = $bindable(),
    onclose,
    onjump,
    ontoggleall,
  }: {
    menu: { right: number; top: number };
    items: readonly WindowWebAudioItem[];
    allMuted: boolean;
    el: HTMLElement | null;
    onclose: (back?: boolean) => void;
    onjump: (paneId: string) => void;
    ontoggleall: () => void;
  } = $props();
</script>

<div
  class="menu audio-menu menu-surface md3-list"
  role="menu"
  tabindex="-1"
  aria-label={t("app.tabs.audio.menu")}
  data-web-audio-menu
  bind:this={el}
  style="right:{menu.right}px;top:{menu.top}px"
  onkeydown={(ev) => onListMenuKey(ev, el, onclose)}
>
  <div class="audio-head">
    <span class="audio-head-title">{t("app.tabs.audio.menu")}</span>
    {#if items.length > 1}
      <button
        type="button"
        class="audio-all"
        data-web-audio-all
        onclick={ontoggleall}
      >{allMuted ? t("app.tabs.audio.unmuteAll") : t("app.tabs.audio.muteAll")}</button>
    {/if}
  </div>
  <div class="md3-scroll audio-scroll">
    {#each items as item (item.paneId)}
      {@const icon = paneFavicon(item.paneId)}
      {@const host = webHost(item.url)}
      {@const title = item.title.trim() || host || item.url}
      {@const stateText = item.muted ? t("app.tabs.audio.state.muted") : t("app.tabs.audio.state.playing")}
      <div class="audio-row">
        <button
          type="button"
          class="menu-row audio-jump"
          role="menuitem"
          data-web-audio-jump={item.paneId}
          title={item.url || title}
          onclick={() => runOnMenu(() => item.paneId, () => onclose(), onjump)}
        >
          <span class="menu-mark audio-mark" aria-hidden="true">
            {#if icon}
              <img class="audio-ico" src={icon} alt="" draggable="false" />
            {:else}
              <UiIcon name="globe" size={14} />
            {/if}
          </span>
          <span class="audio-meta">
            <span class="audio-title">{title}</span>
            <span class="audio-sub">{host ? `${host} · ${stateText}` : stateText}</span>
          </span>
        </button>
        <button
          type="button"
          class="audio-mute"
          class:muted={item.muted}
          data-web-audio-item-mute={item.paneId}
          aria-pressed={item.muted}
          title={item.muted ? t("pane.web.audio.muted") : t("pane.web.audio.playing")}
          aria-label={item.muted ? t("pane.web.audio.muted") : t("pane.web.audio.playing")}
          onclick={() => item.toggle()}
        >
          <UiIcon name={item.muted ? "volume-off" : "volume-up"} size={14} />
        </button>
      </div>
    {/each}
  </div>
</div>

<style>
  .menu.audio-menu {
    position: fixed;
    z-index: 40; /* hug 캔버스 모서리 조각(30)보다 위 */
    width: 280px;
    max-width: calc(100vw - 16px);
    overflow: hidden;
  }

  .audio-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 4px var(--space-2) 6px;
    border-bottom: 1px solid var(--border);
  }

  .audio-head-title {
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
  }

  .audio-all {
    padding: 2px 6px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .audio-all:hover {
    color: var(--fg-1);
    background: var(--bg-hover);
  }

  .audio-scroll {
    max-height: 60vh;
    padding-top: 2px;
  }

  .audio-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .menu-row.audio-jump {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    text-align: left;
  }

  .audio-mark {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .audio-ico {
    width: 14px;
    height: 14px;
    object-fit: contain;
    border-radius: 2px;
  }

  .audio-meta {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .audio-title,
  .audio-sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .audio-title {
    font-size: var(--t-sm);
    color: var(--fg-1);
  }

  .audio-sub {
    font-size: 11px;
    color: var(--fg-3);
  }

  .audio-mute {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin-right: 2px;
    padding: 0;
    color: var(--fg-1);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .audio-mute:hover {
    background: var(--bg-hover);
  }

  .audio-mute.muted {
    color: var(--fg-3);
  }

  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
</style>
