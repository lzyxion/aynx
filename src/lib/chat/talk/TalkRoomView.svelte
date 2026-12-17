<script lang="ts">
  import { onMount, tick } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { talk, closeActiveRoom, setRoomAutoDiscuss, stopActiveRoom } from "$lib/app/side-chat-rooms.svelte.js";
  import { appEscapeLayerOpen } from "$lib/app/keys.svelte.js";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import type { Room, RoomTile } from "$lib/side-chat-room";
  import RoomSettings from "./RoomSettings.svelte";
  import CharacterStage from "./CharacterStage.svelte";
  import TalkBubbleList from "./TalkBubbleList.svelte";
  import RoomComposer from "./RoomComposer.svelte";
  import RoomEditor from "./RoomEditor.svelte";
  import { confirmRemove } from "./actions";

  let { room, phone, closeOverlay }: { room: Room; phone: boolean; closeOverlay?: () => void } = $props();
  let composer: ReturnType<typeof RoomComposer>;
  let stage: ReturnType<typeof CharacterStage>;
  let list: ReturnType<typeof TalkBubbleList>;
  let menu = $state<HTMLElement | null>(null);
  let editor = $state<"rename" | "members" | null>(null);
  let headerHeight = $state(0);
  let settingsOpen = $state(false);
  let selection = $state<RoomTile | null>(null);
  let trigger: HTMLButtonElement;

  function showSettings(tile: RoomTile | null) {
    stage.dismiss();
    composer.dismiss();
    selection = tile;
    settingsOpen = true;
    void tick().then(() => root.querySelector<HTMLElement>("[data-room-settings-panel] button")?.focus({ preventScroll: true }));
  }
  function hideSettings() {
    settingsOpen = false;
    selection = null;
    trigger.focus({ preventScroll: true });
  }
  const config = $derived(room.autoDiscuss);
  const group = $derived(room.kind === "group");
  const round = $derived(talk.roundState?.activeRound ?? 0);
  function invite() { editor = "members"; }
  function pick(key: string) {
    runOnMenu(() => room, () => menu = null, r => {
      if (key === "rename" || key === "members") editor = key;
      else if (key === "auto") void setRoomAutoDiscuss(r.id, { ...r.autoDiscuss, enabled: !r.autoDiscuss.enabled });
      else if (key === "delete") void confirmRemove(r);
    });
  }

  export function dismiss() {
    if (settingsOpen) {
      hideSettings();
      return true;
    }
    if (menu || editor) {
      menu = editor = null;
      return true;
    }
    return stage?.dismiss() || composer?.dismiss();
  }

  let root: HTMLDivElement;
  function focusInput() {
    if (!phone) root.querySelector<HTMLElement>("[data-flip-input]")?.focus({ preventScroll: true });
  }
  onMount(() => {
    if (closeOverlay) root.querySelector<HTMLElement>(".back")?.focus({ preventScroll: true });
    else focusInput();
    const keys = (ev: KeyboardEvent) => list.cardKey(ev, settingsOpen || !!editor || !!menu || stage.isOpen() || composer.isOpen() || appEscapeLayerOpen(ev.target));
    root.addEventListener("keydown", keys);
    return () => root.removeEventListener("keydown", keys);
  });
</script>

<svelte:window onpointerdown={ev => {
  if (settingsOpen && ev.target instanceof Element && !ev.target.closest("[data-room-settings-panel], [data-room-settings], [data-room-link]")) {
    settingsOpen = false;
    selection = null;
  }
}} />

<div class="room" bind:this={root} style:--room-header={headerHeight + "px"}>
  <div class="bar" bind:offsetHeight={headerHeight} class:mobile-head={phone && !!closeOverlay}>
    <button class="plain icon back" aria-label={t("app.talk.rooms")} onclick={closeActiveRoom}>
      <UiIcon name="chevron-left" size={20} />
      {#if talk.unread > room.unreadCount}
        <span class="pip" data-status="running" title={t("app.talk.unread", { n: talk.unread - room.unreadCount })}></span>
      {/if}
    </button>
    <strong class="grow cut" title={room.title}>{room.title}</strong>
    <button class="plain icon" aria-label={t("app.talk.invite")} title={t("app.talk.invite")} onclick={invite}><UiIcon name="plus" size={18} /></button>
    <button class="plain icon" bind:this={trigger} data-room-settings aria-label={t("app.talk.roomSettings")} title={t("app.talk.roomSettings")}
      aria-haspopup="dialog" aria-expanded={settingsOpen} onclick={() => settingsOpen ? hideSettings() : showSettings(null)}>
      <UiIcon name="settings" size={18} />
    </button>
    <button class="plain icon" aria-label={t("app.chatDock.more")} aria-haspopup="menu" onclick={e => menu = menu ? null : e.currentTarget}><UiIcon name="more" size={18} /></button>
    {#if phone && closeOverlay}
      <button class="plain icon" aria-label={t("app.mobile.picker.close")} onclick={closeOverlay}><UiIcon name="close" size={18} /></button>
    {/if}
  </div>
  <CharacterStage bind:this={stage} {room} {invite} mention={name => composer.mention(name)} />
  {#if group || config.enabled || talk.running}
    <div class="bar rounds">
      <span class="pip" data-status={talk.running ? "running" : "idle"}></span>
      {#if group}
        <label class="line">{t("app.talk.auto")}
          <Toggle checked={config.enabled} onchange={enabled => void setRoomAutoDiscuss(room.id, { ...config, enabled })} />
        </label>
        <span>{t("app.talk.round", { n: round, max: config.maxRounds })}</span>
        <select aria-label={t("app.talk.max")} value={config.maxRounds}
          onchange={e => void setRoomAutoDiscuss(room.id, { ...config, maxRounds: Number(e.currentTarget.value) })}>
          {#each Array(12) as _, i (i)}<option value={i+1}>{i+1}</option>{/each}
        </select>
      {:else}
        <span>{t("app.chatDock.running")}</span>
      {/if}
      {#if talk.running}
        <button class="btn btn-danger btn-sm" onclick={() => void stopActiveRoom()}><UiIcon name="stop" size={14} />{t("app.talk.stop")}</button>
      {/if}
    </div>
  {/if}
  <TalkBubbleList bind:this={list} {room} {phone} onjumped={focusInput} />
  <RoomComposer bind:this={composer} {room} {phone} {showSettings} />
  {#if settingsOpen}
    <RoomSettings {room} {selection} select={showSettings} dismiss={hideSettings} />
  {/if}
  {#if menu}
    <ToolbarMenu trigger={menu} label={t("app.chatDock.more")} align="right" touch={phone}
      rows={[
        { key: "rename", icon: "edit", label: t("app.chatDock.rename") },
        { key: "members", icon: "user", label: t("app.talk.members") },
        ...(group ? [{ key: "auto", icon: "chat", label: t("app.talk.auto"), checked: config.enabled }] : []),
        { key: "delete", icon: "erase", label: t("app.chatDock.delete"), sep: true, danger: true },
      ]} onpick={pick} onclose={back => {
        if (back) menu?.focus({ preventScroll: true });
        menu = null;
      }} />
  {/if}
  {#if editor}
    <RoomEditor {room} rename={editor === "rename"} close={() => editor = null} />
  {/if}
</div>

<style>
  .room { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .room .bar { gap: var(--space-1); }
  .room .mobile-head {
    min-height: 48px;
    padding: max(var(--space-2), env(safe-area-inset-top)) var(--space-2) var(--space-1);
    border-bottom: 1px solid var(--line-faint);
  }
  .back { position: relative; }
  .back .pip { position: absolute; top: 3px; right: 3px; }
  .room .rounds { flex-wrap: wrap; justify-content: center; gap: var(--space-2); color: var(--fg-2); font-size: var(--t-xs); }
  select { background: var(--surface-field); color: var(--fg-1); border: 1px solid var(--line); border-radius: 999px; padding: 3px; }
  .rounds .btn-danger { color: var(--warn); background: var(--surface-field); border: 1px solid var(--line); }
</style>
