<script lang="ts">
  import { tick, untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { bootRooms, clearRoomError, readRoom, stopActiveRoom, talk } from "$lib/app/side-chat-rooms.svelte.js";
  import { appEscapeLayerOpen } from "$lib/app/keys.svelte.js";
  import { chatDockEsc } from "$lib/chat/side-chat-esc";
  import TalkRoomList from "./TalkRoomList.svelte";
  import TalkRoomView from "./TalkRoomView.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import "./talk.css";

  // 넓은 터치 화면의 독도 phone을 쓴다. 전체 화면 덮개만 닫기 단추를 둔다.
  let { visible, phone, closeOverlay }: { visible: boolean; phone: boolean; closeOverlay?: () => void } = $props();
  let list = $state<ReturnType<typeof TalkRoomList>>();
  let view = $state<ReturnType<typeof TalkRoomView>>();
  let composeEndAt: number | null = null;
  let stopAt: number | null = null;

  $effect(() => {
    if (visible) untrack(() => void bootRooms());
    else untrack(() => { list?.dismiss(); view?.dismiss(); });
  });
  $effect(() => {
    const room = talk.activeRoom;
    if (visible && !talk.loading && room?.unreadCount) untrack(() => void readRoom(room.id));
  });
  function keydown(ev: KeyboardEvent) {
    if (ev.key !== "Escape" || ev.isComposing || ev.keyCode === 229 || appEscapeLayerOpen(ev.target)) return;
    const now = Date.now();
    const action = chatDockEsc(ev, { now, composeEndAt, stopAt, pinned: true, listOpen: false, inner: false, appLayer: false, running: talk.running });
    if (view?.dismiss() || list?.dismiss()) {
      // 편집 칸이 사라져 포커스가 빠지면 다음 Esc도 이 면에서 받는다.
      const surface = ev.currentTarget as HTMLElement;
      if (closeOverlay) void tick().then(() => {
        if (document.activeElement === document.body) surface.focus({ preventScroll: true });
      });
    } else {
      if (action === "pass") return;
      if (action === "stop") {
        stopAt = now;
        void stopActiveRoom();
      }
    }
    ev.preventDefault();
    ev.stopPropagation();
  }
</script>

<div class="talk" class:phone role="presentation" tabindex="-1" onkeydown={keydown} oncompositionend={() => composeEndAt = Date.now()}>
  {#if talk.error}
    <div class="bar warn" role="alert">
      <span class="grow">{talk.error}</span>
      <button class="plain icon" aria-label={t("app.talk.retry")} onclick={() => { clearRoomError(); void bootRooms(); }}><UiIcon name="refresh" size={16} /></button>
      <button class="plain icon" aria-label={t("app.actions.close")} onclick={clearRoomError}><UiIcon name="close" size={16} /></button>
    </div>
  {/if}
  {#if talk.activeRoom}
    {#key talk.activeRoom.id}
      <TalkRoomView bind:this={view} room={talk.activeRoom} {phone} {closeOverlay} />
    {/key}
  {:else}
    <TalkRoomList bind:this={list} {visible} {phone} />
  {/if}
</div>
