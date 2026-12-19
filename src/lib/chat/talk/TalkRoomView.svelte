<script lang="ts">
  import { onMount, tick } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { talk, closeActiveRoom, setRoomAutoDiscuss, startNewTalk, stopActiveRoom } from "$lib/app/side-chat-rooms.svelte.js";
  import { appEscapeLayerOpen } from "$lib/app/keys.svelte.js";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { accordion, treeMotion } from "$lib/browser/tree-accordion";
  import { readRoomHeadOpen, writeRoomHeadOpen } from "$lib/dock";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import Dropdown from "$lib/Dropdown.svelte";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { isNewTalk, type Room, type RoomTile } from "$lib/side-chat-room";
  import RoomSettings from "./RoomSettings.svelte";
  import CharacterStage from "./CharacterStage.svelte";
  import MemberStack from "./MemberStack.svelte";
  import { faceRects, flyFaces } from "./fly-faces";
  import TalkBubbleList from "./TalkBubbleList.svelte";
  import RoomComposer from "./RoomComposer.svelte";
  import RoomEditor from "./RoomEditor.svelte";
  import { confirmRemove } from "./actions";

  let { room, phone, closeOverlay }: { room: Room; phone: boolean; closeOverlay?: () => void } = $props();
  let composer: ReturnType<typeof RoomComposer>;
  let stage = $state<ReturnType<typeof CharacterStage>>();
  let list: ReturnType<typeof TalkBubbleList>;
  let menu = $state<HTMLElement | null>(null);
  let editor = $state<"rename" | "members" | null>(null);
  let headerHeight = $state(0);
  let settingsOpen = $state(false);
  let selection = $state<RoomTile | null>(null);
  let trigger: HTMLButtonElement;

  const ROUND_LIMITS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
  const HEAD_MOTION = "room:head";
  let headOpen = $state(readRoomHeadOpen());
  async function toggleHead() {
    stage?.dismiss();
    const from = faceRects(root);
    headOpen = !headOpen;
    writeRoomHeadOpen(headOpen);
    treeMotion.mark(HEAD_MOTION);
    await tick();
    flyFaces(root, from, headOpen ? "stage" : "head");
  }

  function showSettings(tile: RoomTile | null) {
    stage?.dismiss();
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
  const rounds = $derived(group && config.enabled);
  function invite() { editor = "members"; }
  function pick(key: string) {
    runOnMenu(() => room, () => menu = null, r => {
      if (key === "new") {
        // 올려 보던 중이어도 새 구분선과 입력 칸으로 간다
        list.bottom();
        focusInput();
        void startNewTalk(r.id);
      } else if (key === "rename" || key === "members") editor = key;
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
    const keys = (ev: KeyboardEvent) => list.cardKey(ev, settingsOpen || !!editor || !!menu || !!stage?.isOpen() || composer.isOpen() || appEscapeLayerOpen(ev.target));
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

<div class="room" class:head-open={headOpen} bind:this={root} style:--room-header={headerHeight + "px"}>
  <div class="bar" bind:offsetHeight={headerHeight} class:mobile-head={phone && !!closeOverlay}>
    <button class="plain icon back" aria-label={t("app.talk.rooms")} onclick={closeActiveRoom}>
      <UiIcon name="chevron-left" size={20} />
      {#if talk.unread > room.unreadCount}
        <span class="pip" data-status="running" title={t("app.talk.unread", { n: talk.unread - room.unreadCount })}></span>
      {/if}
    </button>
    <div class="grow">
      <button class="plain title hover" aria-expanded={headOpen} aria-label={room.title}
        title={t(headOpen ? "app.talk.headClose" : "app.talk.headOpen")} onclick={() => void toggleHead()}>
        {#if !headOpen}<MemberStack {room} {phone} />{/if}
        <strong class="cut" data-room-title title={room.title}>{room.title}</strong>
        {#if headOpen || !phone || !talk.running}<span class="chevron"><UiIcon name="chevron-down" size={16} /></span>{/if}
      </button>
    </div>
    {#if !headOpen && talk.running}
      <button class="plain stop" aria-label={t("app.talk.stop")}
        title={rounds ? `${t("app.talk.round", { n: round, max: config.maxRounds })} · ${t("app.talk.stop")}` : t("app.talk.stop")} onclick={() => void stopActiveRoom()}>
        <UiIcon name="stop" size={14} />{rounds ? `${round}/${config.maxRounds}` : t("app.talk.stop")}
      </button>
    {/if}
    <button class="plain icon" bind:this={trigger} data-room-settings aria-label={t("app.talk.roomSettings")} title={t("app.talk.roomSettings")}
      aria-haspopup="dialog" aria-expanded={settingsOpen} onclick={() => settingsOpen ? hideSettings() : showSettings(null)}>
      <UiIcon name="settings" size={18} />
    </button>
    <button class="plain icon" aria-label={t("app.chatDock.more")} aria-haspopup="menu" onclick={e => menu = menu ? null : e.currentTarget}><UiIcon name="more" size={18} /></button>
    {#if phone && closeOverlay}
      <button class="plain icon" aria-label={t("app.mobile.picker.close")} onclick={closeOverlay}><UiIcon name="close" size={18} /></button>
    {/if}
  </div>
  {#if headOpen}
    <div transition:accordion={{ key: HEAD_MOTION }}>
      <CharacterStage bind:this={stage} {room} {invite} mention={name => composer.mention(name)} />
      {#if group || config.enabled || talk.running}
        <div class="bar rounds">
          <span class="pip" data-status={talk.running ? "running" : "idle"}></span>
          {#if group}
            <label class="line">{t("app.talk.auto")}
              <Toggle checked={config.enabled} onchange={enabled => void setRoomAutoDiscuss(room.id, { ...config, enabled })} />
            </label>
            <span>{t("app.talk.round", { n: round, max: config.maxRounds })}</span>
            <span class="limit" title={t("app.talk.max")}>
              <Dropdown value={String(config.maxRounds)} options={ROUND_LIMITS} ariaLabel={t("app.talk.max")}
                onchange={max => void setRoomAutoDiscuss(room.id, { ...config, maxRounds: Number(max) })} />
            </span>
          {:else}
            <span>{t("app.chatDock.running")}</span>
          {/if}
          {#if talk.running}
            <button class="btn btn-danger btn-sm" onclick={() => void stopActiveRoom()}><UiIcon name="stop" size={14} />{t("app.talk.stop")}</button>
          {/if}
        </div>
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
        { key: "new", icon: "plus", label: t("app.talk.newTalk"), disabled: !talk.messages.length || isNewTalk(talk.messages[talk.messages.length - 1]) },
        { key: "rename", icon: "edit", label: t("app.chatDock.rename"), sep: true },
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
  }
  .head-open .mobile-head { border-bottom: 1px solid var(--line-faint); }
  .room .title {
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: 100%;
    min-height: var(--talk-target, 32px);
    padding: 0 6px;
    border-radius: 999px;
  }
  .chevron { display: flex; flex: none; color: var(--fg-3); transition: rotate 0.2s cubic-bezier(0.2, 0.8, 0.2, 1); }
  .head-open .chevron { rotate: 180deg; }
  .room .stop {
    display: flex;
    align-items: center;
    flex: none;
    gap: 4px;
    min-height: var(--talk-target, 26px);
    padding: 0 10px 0 7px;
    border-radius: 999px;
    position: relative;
    isolation: isolate;
    color: var(--warn);
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  /* 폰에서 누르는 범위(44px)가 커져도 보이는 알약은 그대로 */
  .stop::before {
    content: "";
    position: absolute;
    inset: calc(50% - 13px) 0;
    z-index: -1;
    border-radius: 999px;
    background: color-mix(in srgb, var(--warn) 14%, transparent);
  }
  .stop:hover::before { background: color-mix(in srgb, var(--warn) 22%, transparent); }
  @media (prefers-reduced-motion: reduce) {
    .chevron { transition: none; }
  }
  .back { position: relative; }
  .back .pip { position: absolute; top: 3px; right: 3px; }
  .room .rounds { flex-wrap: wrap; justify-content: center; gap: var(--space-2); color: var(--fg-2); font-size: var(--t-xs); }
  .limit { flex: none; width: 60px; }
  .limit :global(.trigger) { height: var(--talk-target, 26px); border-radius: 999px; font-size: var(--t-xs); font-variant-numeric: tabular-nums; }
  .rounds .btn-danger { color: var(--warn); background: var(--surface-field); border: 1px solid var(--line); }
</style>
