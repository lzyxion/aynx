<script lang="ts">
  import { tick } from "svelte";
  import ChatComposer from "$lib/pane/ChatComposer.svelte";
  import { isImeKey, composerEnter } from "$lib/pane/composer-keys";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { decodeFsDrag, fsDragActive, FS_DRAG_TYPE } from "$lib/fs-drag";
  import { LOCAL_KEY } from "$lib/fs-backend";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { talk, fillRoomComposer, consumeRoomPrefill, sendToRoom } from "$lib/app/side-chat-rooms.svelte.js";
  import { attachRoomFiles, attachRoomFsDrag } from "$lib/app/side-chat-room-attach";
  import { isImageName } from "$lib/pane/composer-attachments";
  import { composerAttachmentsOf, takeComposerAttachments, restoreComposerAttachments, releaseComposerAttachments,
    removeComposerAttachment } from "$lib/pane/composer-attachments.svelte.js";
  import { applyMention, highlightMentions, mentionQueryAtCursor, type Room, type RoomTile } from "$lib/side-chat-room";
  import { roomTilesHere } from "./actions";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";

  let { room, phone, showSettings }: { room: Room; phone: boolean; showSettings: (tile: RoomTile) => void } = $props();
  const attachments = $derived(composerAttachmentsOf(room.id));
  let pickEl: HTMLInputElement;
  let input = $state<HTMLTextAreaElement | null>(null);
  let query = $state<string | null>(null);
  let selected = $state(0);
  let sending = $state(false);
  const prefill = $derived(talk.prefill?.roomId === room.id ? talk.prefill : null);
  let popup = $state<HTMLDivElement>();
  const candidates = $derived([
    ...room.members.map(m => {
      const profile = personaById(m.personaId);
      return { name: profile?.name ?? m.personaId, cli: profile?.cli ?? m.cli ?? "", profile, all: false };
    }),
    { name: "all", cli: "", profile: undefined, all: true },
  ]);
  const memberNames = $derived(candidates.filter(c => !c.all).map(c => c.name));
  const marks = (text: string) => highlightMentions(text, memberNames);
  const choices = $derived(query === null ? [] : candidates.filter(c => c.name.toLowerCase().startsWith(query!.toLowerCase())));
  const tiles = $derived(roomTilesHere());
  const same = (a: RoomTile, b: RoomTile) => a.kind === b.kind && a.tileId === b.tileId;
  export function isOpen() { return choices.length > 0; }
  export function dismiss() {
    const had = isOpen();
    query = null;
    return had;
  }
  export function mention(name: string) {
    const el = input;
    if (!el) return;
    const result = applyMention(el.value, el.selectionStart, name);
    el.focus();
    el.value = result.text;
    el.setSelectionRange(result.cursor, result.cursor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    dismiss();
  }

  function suggest() {
    if (!input || document.activeElement !== input) return;
    selected = 0;
    query = mentionQueryAtCursor(input.value, input.selectionStart)?.query ?? null;
  }

  function moved(ev: KeyboardEvent) {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) suggest();
  }
  $effect(() => {
    const el = input;
    if (!el) return;
    el.addEventListener("input", suggest);
    el.addEventListener("click", suggest);
    el.addEventListener("keyup", moved);
    return () => {
      el.removeEventListener("input", suggest);
      el.removeEventListener("click", suggest);
      el.removeEventListener("keyup", moved);
    };
  });

  function keys(ev: KeyboardEvent) {
    if (!choices.length || isImeKey(ev) || ev.target !== input) return;
    if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
      selected = (selected + (ev.key === "ArrowUp" ? -1 : 1) + choices.length) % choices.length;
      void tick().then(() => popup?.querySelector(".selected")?.scrollIntoView({ block: "nearest" }));
    } else if (composerEnter(ev) === "send" || (ev.key === "Tab" && !ev.shiftKey)) {
      runOnMenu(() => choices[selected]?.name, dismiss, mention);
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  function attach(files: File[]) {
    if (!sending && files.length) void attachRoomFiles(room.id, files);
  }

  function drop(ev: DragEvent) {
    const dt = ev.dataTransfer;
    if (!dt || (!dt.types.includes(FS_DRAG_TYPE) && !dt.types.includes("Files"))) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (sending || ev.type !== "drop") return;
    if (dt.types.includes(FS_DRAG_TYPE)) {
      const drag = decodeFsDrag(dt.getData(FS_DRAG_TYPE));
      // SSH 세션 번호는 드래그를 시작한 창 안에서만 의미가 있다.
      if (drag.backendKey === LOCAL_KEY || fsDragActive()?.backendKey === drag.backendKey) attachRoomFsDrag(room.id, drag);
    } else attach(Array.from(dt.files));
  }

  function send(text: string) {
    if (sending) return false;
    sending = true;
    dismiss();
    const id = room.id;
    const taken = takeComposerAttachments(id);
    const images: string[] = [], files: string[] = [];
    for (const a of taken) {
      if (a.path !== null) (isImageName(a.name) ? images : files).push(a.path);
    }
    void sendToRoom(id, text, images, files).then(ok => {
      sending = false;
      if (ok || !talk.rooms.some(s => s.room.id === id)) releaseComposerAttachments(taken);
      else {
        restoreComposerAttachments(id, taken);
        if (text) fillRoomComposer(id, text);
      }
    });
    return true;
  }
</script>

<svelte:window onpointerdown={ev => {
  if (!isOpen() || !(ev.target instanceof Element) || popup?.contains(ev.target) || ev.target.closest("[data-room-link]")) return;
  dismiss();
}} />

{#if room.linkedTiles.length}
  <div class="line chips">
    {#each room.linkedTiles as tile (tile.kind + tile.tileId)}
      <button class="btn btn-secondary btn-sm" data-room-link aria-haspopup="dialog"
        onclick={() => { dismiss(); showSettings(tile); }}>
        <UiIcon name={tile.kind} size={14} /><span class="cut">{tile.name}</span>
        {#if tiles.find(v => same(v, tile))?.remote ?? tile.remote}
          {t("app.talk.sshTiles")}
        {:else}
          {t(tile.autoDispatch ? "app.talk.delegated" : "app.talk.manual")}
        {/if}
      </button>
    {/each}
  </div>
{/if}
<div class="compose" role="presentation" onkeydowncapture={keys} ondragover={drop} ondrop={drop}>
  {#if choices.length}
    <div class="menu-surface pop suggestions" role="listbox" aria-label={t("app.talk.mention")} bind:this={popup}>
      {#each choices as c, i (i)}
        <button class="menu-row" class:selected={i === selected} role="option" aria-selected={i === selected}
          onmousedown={e => e.preventDefault()} onclick={() => runOnMenu(() => c.name, dismiss, mention)}>
          {#if c.all}
            <span class="all-face" aria-hidden="true"><UiIcon name="conversations" size={14} /></span>
          {:else}
            <ArtistAvatar cli={c.cli} profile={c.profile} size={22} />
          {/if}
          <span class="cut">@{c.name}{#if c.all} · {t("app.talk.all")}{/if}</span>
        </button>
      {/each}
    </div>
  {/if}
  <ChatComposer bind:inputEl={input} onsend={send} {prefill} onprefilled={consumeRoomPrefill} placeholder={t("app.talk.input")} {marks} touch={phone} enterNewline={phone} voice={phone}
    {attachments} onremove={id => removeComposerAttachment(room.id, id)} onattach={attach}
    gate={sending || talk.loading ? { text: "", quiet: true } : null}>
    {#snippet leading()}
      <input hidden type="file" multiple bind:this={pickEl} onchange={() => {
        attach(Array.from(pickEl.files ?? []));
        pickEl.value = "";
      }} />
      <button type="button" class="plus" class:touch={phone} data-room-plus title={t("pane.flip.composer.attach")}
        aria-label={t("pane.flip.composer.attach")} disabled={sending} onclick={() => pickEl.click()}>
        <UiIcon name="plus" size={20} />
      </button>
    {/snippet}
  </ChatComposer>
</div>

<style>
  .compose { position: relative; flex: none; }
  .chips { padding: 4px 12px; overflow-x: auto; flex: none; }
  .chips button { flex: none; max-width: 85%; }
  .suggestions.pop { bottom: 100%; padding: 5px; gap: 2px; max-height: min(30vh, 200px); }
  .pop .menu-row { flex: none; height: 36px; display: flex; align-items: center; gap: 8px; }
  .pop .menu-row .cut { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .all-face { width: 22px; height: 22px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%;
    background: var(--m3-surface-container-highest, var(--surface-hover)); color: var(--fg-1); }
  .plus {
    position: relative;
    width: 32px;
    height: 32px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--fg-1);
    background: var(--control-tile-bg);
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }
  .plus:hover:not(:disabled) { background: var(--control-tile-bg-hover); }
  .plus:disabled { opacity: 0.45; cursor: default; }
  .plus:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .plus.touch::after { content: ""; position: absolute; inset: -6px; }
</style>
