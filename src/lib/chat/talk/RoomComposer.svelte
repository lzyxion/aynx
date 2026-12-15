<script lang="ts">
  import { tick } from "svelte";
  import ChatComposer from "$lib/pane/ChatComposer.svelte";
  import { isImeKey, composerEnter } from "$lib/pane/composer-keys";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import Toggle from "$lib/Toggle.svelte";
  import { runOnMenu, runAfterClose } from "$lib/browser/menu-runner";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { talk, sendToRoom, updateRoomLinks, toggleTileSummary, toggleTileDelegation } from "$lib/app/side-chat-rooms.svelte.js";
  import { applyMention, mentionQueryAtCursor, type Room, type RoomTile } from "$lib/side-chat-room";
  import { revealTile, roomTilesHere } from "./actions";

  let { room, phone }: { room: Room; phone: boolean } = $props();
  let input = $state<HTMLTextAreaElement | null>(null);
  let pop = $state<"picker" | RoomTile | null>(null);
  let query = $state<string | null>(null);
  let selected = $state(0);
  let sending = $state(false);
  let prefill = $state<{ text: string; n: number } | null>(null);
  let popup = $state<HTMLDivElement>();
  const choices = $derived(query === null ? [] :
    [...room.members.map(m => personaById(m.personaId)?.name ?? m.personaId), "all"].filter(name => name.toLowerCase().startsWith(query!.toLowerCase())));
  const tiles = $derived(roomTilesHere());
  const same = (a: RoomTile, b: RoomTile) => a.kind === b.kind && a.tileId === b.tileId;
  const linked = $derived(room.linkedTiles.find(l => pop && pop !== "picker" && same(l, pop)));
  const available = $derived(tiles.filter(v => !room.linkedTiles.some(l => same(l, v))));
  const target = $derived(tiles.find(v => linked && same(linked, v)));
  const opened = $derived(!!pop || !!choices.length);

  export function isOpen() { return opened; }
  export function dismiss() {
    const had = opened;
    pop = query = null;
    return had;
  }
  export function picker() {
    query = null;
    pop = pop === "picker" ? null : "picker";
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
    pop = null;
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
      runOnMenu(() => choices[selected], dismiss, mention);
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  function send(text: string) {
    if (sending) return false;
    sending = true;
    dismiss();
    void sendToRoom(room.id, text).then(ok => {
      sending = false;
      if (!ok) prefill = { text, n: (prefill?.n ?? 0) + 1 };
    });
    return true;
  }
</script>

<svelte:window onpointerdown={ev => {
  if (!opened || !(ev.target instanceof Element) || popup?.contains(ev.target) || ev.target.closest("[data-room-link]")) return;
  dismiss();
}} />

{#if room.linkedTiles.length}
  <div class="line chips">
    {#each room.linkedTiles as tile (tile.kind + tile.tileId)}
      <button class="btn btn-secondary btn-sm" data-room-link aria-haspopup="dialog"
        onclick={() => { query = null; pop = linked === tile ? null : tile; }}>
        <UiIcon name={tile.kind} size={14} /><span class="cut">{tile.name}</span>
        {t(tile.autoDispatch ? "app.talk.delegated" : "app.talk.manual")}
      </button>
    {/each}
  </div>
{/if}
<div class="compose" role="presentation" onkeydowncapture={keys}>
  {#if choices.length}
    <div class="menu-surface pop suggestions" role="listbox" aria-label={t("app.talk.mention")} bind:this={popup}>
      {#each choices as name, i (i)}
        <button class="menu-row" class:selected={i === selected} role="option" aria-selected={i === selected}
          onmousedown={e => e.preventDefault()} onclick={() => runOnMenu(() => name, dismiss, mention)}>
          @{name}{#if name === "all"} · {t("app.talk.all")}{/if}
        </button>
      {/each}
    </div>
  {/if}
  <ChatComposer bind:inputEl={input} onsend={send} {prefill} placeholder={t("app.talk.input")} touch={phone} enterNewline={phone} voice={phone}
    gate={sending || talk.loading ? { text: "", quiet: true } : null}>
    {#snippet leading()}
      <button class="btn btn-ghost btn-sm" data-room-link aria-haspopup="dialog" onclick={picker}><UiIcon name="plus" size={15} />{t("app.talk.link")}</button>
    {/snippet}
  </ChatComposer>
</div>

{#if pop}
  <div class="menu-surface pop links" role="dialog" aria-label={t("app.talk.picker")} bind:this={popup}>
    <div class="line">
      <strong class="cut grow">{linked?.name ?? t("app.talk.picker")}</strong>
      <button class="plain icon" aria-label={t("app.actions.close")} onclick={dismiss}><UiIcon name="close" size={16} /></button>
    </div>
    {#if linked}
      <label class="line">{t("app.talk.summary")}
        <Toggle checked={linked.autoSummarize} onchange={on => runOnMenu(() => linked, dismiss, l => toggleTileSummary(room.id, l, on))} />
      </label>
      <label class="line">{t("app.talk.delegate")}
        <Toggle checked={linked.autoDispatch} onchange={on => runOnMenu(() => linked, dismiss, l => toggleTileDelegation(room.id, l, on))} />
      </label>
      <span class="muted">{t("app.talk.warning")}</span>
      <div class="actions">
        <button class="btn btn-secondary btn-sm" disabled={!target} onclick={() => runOnMenu(() => target, dismiss, revealTile)}>{t("app.talk.go")}</button>
        <button class="btn btn-ghost btn-sm" onclick={() => runOnMenu(() => linked, dismiss, l => updateRoomLinks(room.id, room.linkedTiles.filter(v => !same(v, l))))}>{t("app.talk.unlink")}</button>
      </div>
    {:else if room.linkedTiles.length >= 8}
      {t("app.chatDock.link.full", { max: 8 })}
    {:else}
      {#each available as tile (tile.paneId)}
        <button class="menu-row line" onclick={() => runAfterClose(dismiss, () => updateRoomLinks(room.id, [...room.linkedTiles, tile]))}>
          <UiIcon name={tile.kind} size={16} /><span class="grow cut">{tile.name}</span>
          {#if tile.focused}<span class="muted">{t("app.chatDock.link.focused")}</span>{/if}
          <span class="perm-badge">{t(`app.talk.${tile.kind}`)}</span>
        </button>
      {:else}
        <span class="muted">{t("app.talk.noTiles")}</span>
      {/each}
    {/if}
  </div>
{/if}

<style>
  .compose { position: relative; flex: none; }
  .chips { padding: 4px 12px; overflow-x: auto; flex: none; }
  .chips button { flex: none; max-width: 85%; }
  .suggestions.pop { bottom: 100%; padding: 5px; gap: 2px; max-height: min(30vh, 200px); }
  .pop .menu-row { flex: none; height: 36px; }
  .links { bottom: var(--space-3); }
  .links label { justify-content: space-between; }
</style>
