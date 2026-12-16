<script lang="ts">
  import { tick } from "svelte";
  import ChatComposer from "$lib/pane/ChatComposer.svelte";
  import { isImeKey, composerEnter } from "$lib/pane/composer-keys";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import Toggle from "$lib/Toggle.svelte";
  import { runOnMenu, runAfterClose } from "$lib/browser/menu-runner";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { talk, fillRoomComposer, consumeRoomPrefill, sendToRoom, updateRoomLinks, toggleLocalAutoSummary, toggleTileSummary, toggleTileDelegation,
    updateRoomPermMode, forgetRoomAllow } from "$lib/app/side-chat-rooms.svelte.js";
  import { allowKeyLabel, PERM_MANUAL_ICON, PERM_AUTO_ICON, PERM_MODE_WORD, PERM_MODES } from "$lib/chat/perm-mode";
  import { ROOM_LINK_MAX, applyMention, mentionQueryAtCursor, type Room, type RoomTile } from "$lib/side-chat-room";
  import { revealTile, roomTilesHere } from "./actions";

  let { room, phone }: { room: Room; phone: boolean } = $props();
  let input = $state<HTMLTextAreaElement | null>(null);
  let pop = $state<"picker" | RoomTile | null>(null);
  let query = $state<string | null>(null);
  let selected = $state(0);
  let sending = $state(false);
  const prefill = $derived(talk.prefill?.roomId === room.id ? talk.prefill : null);
  let popup = $state<HTMLDivElement>();
  const choices = $derived(query === null ? [] :
    [...room.members.map(m => personaById(m.personaId)?.name ?? m.personaId), "all"].filter(name => name.toLowerCase().startsWith(query!.toLowerCase())));
  const tiles = $derived(roomTilesHere());
  const same = (a: RoomTile, b: RoomTile) => a.kind === b.kind && a.tileId === b.tileId;
  const selection = $derived(pop && pop !== "picker" ? pop : null);
  const linked = $derived(room.linkedTiles.find(l => selection && same(l, selection)));
  const target = $derived(tiles.find(v => selection && same(selection, v)));
  const local = $derived(tiles.filter(tile => !tile.remote));
  const remote = $derived(tiles.filter(tile => tile.remote));
  const full = $derived(room.linkedTiles.length >= ROOM_LINK_MAX);
  const opened = $derived(!!pop || !!choices.length);
  const defaultMode = $derived(talk.activeSummary?.defaultPermMode ?? "manual");
  const effective = $derived(talk.activeSummary?.effectivePermMode ?? room.permMode ?? defaultMode);
  const allowed = $derived(talk.activeSummary?.permAllow ?? []);
  let permBusy = $state(false);

  // 대화상자를 유지한다. 응답 전에 같은 조작을 반복해도 요청은 한 번만 보낸다.
  async function changePerm(action: () => Promise<void>) {
    if (permBusy) return;
    permBusy = true;
    try { await action(); }
    finally { permBusy = false; }
  }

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
      if (!ok) fillRoomComposer(room.id, text);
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
        {#if tiles.find(v => same(v, tile))?.remote ?? tile.remote}
          {t("app.talk.sshTiles")}
        {:else}
          {t(tile.autoDispatch ? "app.talk.delegated" : "app.talk.manual")}
        {/if}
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
  <ChatComposer bind:inputEl={input} onsend={send} {prefill} onprefilled={consumeRoomPrefill} placeholder={t("app.talk.input")} touch={phone} enterNewline={phone} voice={phone}
    gate={sending || talk.loading ? { text: "", quiet: true } : null}>
    {#snippet leading()}
      <button class="btn btn-ghost btn-sm" data-room-link aria-haspopup="dialog" onclick={picker}><UiIcon name="link" size={15} />{t("app.talk.link")}</button>
    {/snippet}
  </ChatComposer>
</div>

{#if pop}
  <div class="menu-surface pop links" role="dialog" aria-label={t("app.talk.picker")} bind:this={popup}>
    <div class="line">
      <strong class="cut grow">{target?.name ?? linked?.name ?? t("app.talk.picker")}</strong>
      <button class="plain icon" aria-label={t("app.actions.close")} onclick={dismiss}><UiIcon name="close" size={16} /></button>
    </div>
    {#if selection}
      {#if target && (!target.remote || linked)}
        <label class="line">{t("app.talk.summary")}
          <Toggle checked={linked?.autoSummarize ?? room.autoSummarizeLocal ?? false} disabled={full && !linked}
            onchange={on => runOnMenu(() => target, dismiss, tile => toggleTileSummary(room.id, tile, on))} />
        </label>
      {/if}
      {#if target && !target.remote}
        <label class="line">{t("app.talk.delegate")}
          <Toggle checked={linked?.autoDispatch ?? false} disabled={full && !linked}
            onchange={on => runOnMenu(() => target, dismiss, tile => toggleTileDelegation(room.id, tile, on))} />
        </label>
        <span class="muted">{t("app.talk.warning")}</span>
      {:else if target?.remote}
        <span class="muted">{t("app.talk.sshAccess")}</span>
      {:else}
        <span class="muted">{t("app.chatDock.link.closedNote", { name: selection.name })}</span>
      {/if}
      {#if full && !linked}<span class="muted">{t("app.talk.limit")}</span>{/if}
      <div class="actions">
        <button class="btn btn-secondary btn-sm" disabled={!target} onclick={() => runOnMenu(() => target, dismiss, revealTile)}>{t("app.talk.go")}</button>
        {#if linked}
          <button class="btn btn-ghost btn-sm" onclick={() => runOnMenu(() => linked, dismiss, l => updateRoomLinks(room.id, room.linkedTiles.filter(v => !same(v, l))))}>
            {t((target?.remote ?? linked.remote) ? "app.talk.unlink" : "app.talk.reset")}
          </button>
        {:else if target?.remote}
          <button class="btn btn-primary btn-sm" disabled={full} onclick={() => runOnMenu(() => target, dismiss, tile => updateRoomLinks(room.id, [...room.linkedTiles, tile]))}>
            {t("app.talk.linkSsh")}
          </button>
        {/if}
      </div>
    {:else}
      {#if talk.activeSummary?.defaultPermMode}
        <div class="policy">
          <strong>{t("app.talk.perm.title")}</strong>
          <div class="modes" role="group" aria-label={t("app.talk.perm.title")} aria-busy={permBusy}>
            {#each [null, ...PERM_MODES] as mode (mode)}
              <button type="button" class="plain" aria-pressed={(room.permMode ?? null) === mode}
                aria-disabled={permBusy} onclick={() => (room.permMode ?? null) !== mode && changePerm(() => updateRoomPermMode(room.id, mode))}>
                {#if mode}
                  <UiIcon name={mode === "auto" ? PERM_AUTO_ICON : PERM_MANUAL_ICON} size={14} />{PERM_MODE_WORD[mode]}
                {:else}
                  {t("app.talk.perm.default", { mode: PERM_MODE_WORD[defaultMode] })}
                {/if}
              </button>
            {/each}
          </div>
          <span class="muted" aria-live="polite">{t(`app.talk.perm.${effective}`)}</span>
          {#if allowed.length}
            <strong>{t("app.talk.perm.allowed")}</strong>
            {#each allowed as kind (kind)}
              {@const name = allowKeyLabel(kind, t, room.members.some(m => m.cli === "agy") ? "agy" : "")}
              {@const forget = t("app.chatDock.permMode.forget", { name })}
              <div class="line">
                <span class="grow">{name}</span>
                <button type="button" class="plain icon" title={forget} aria-label={forget} aria-disabled={permBusy}
                  onclick={() => changePerm(() => forgetRoomAllow(room.id, kind))}><UiIcon name="close" size={15} /></button>
              </div>
            {/each}
          {/if}
        </div>
      {/if}
      <span class="muted">{t("app.talk.localAccess")}</span>
      <label class="line summary-default">{t("app.talk.localSummary")}
        <Toggle checked={room.autoSummarizeLocal ?? false}
          onchange={on => runAfterClose(dismiss, () => toggleLocalAutoSummary(room.id, on))} />
      </label>
      {#each [local, remote] as group, i}
        {#if group.length}
          <div class="tile-list">
            <strong>{t(i ? "app.talk.sshTiles" : "app.talk.localTiles")}</strong>
            {#if i}<span class="muted">{t("app.talk.sshAccess")}</span>{/if}
            {#each group as tile (tile.paneId)}
              {@const saved = room.linkedTiles.find(l => same(l, tile))}
              <button class="menu-row line" onclick={() => runOnMenu(() => tile, dismiss, v => { pop = v; })}>
                <UiIcon name={tile.kind} size={16} /><span class="grow cut">{tile.name}</span>
                {#if tile.focused}<span class="muted">{t("app.chatDock.link.focused")}</span>{/if}
                {#if tile.remote}
                  <span class="perm-badge">{t(saved ? "app.talk.linked" : "app.talk.linkSsh")}</span>
                {:else}
                  {#if saved?.autoDispatch}<span class="perm-badge">{t("app.talk.delegated")}</span>{/if}
                  <span class="perm-badge">{t(`app.talk.${tile.kind}`)}</span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      {/each}
      {#if !tiles.length}<span class="muted">{t("app.talk.noTiles")}</span>{/if}
    {/if}
  </div>
{/if}

<style>
  .compose { position: relative; flex: none; }
  .chips { padding: 4px 12px; overflow-x: auto; flex: none; }
  .chips button { flex: none; max-width: 85%; }
  .suggestions.pop { bottom: 100%; padding: 5px; gap: 2px; max-height: min(30vh, 200px); }
  .pop .menu-row { flex: none; height: 36px; }
  .pop.links {
    bottom: var(--space-3);
    box-sizing: border-box;
    max-height: min(70vh, 520px, calc(100% - 24px));
    overflow-y: auto;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
  }
  .links > * { flex: none; min-width: 0; }
  .policy { display: grid; gap: var(--space-2); padding-bottom: var(--space-3); border-bottom: 1px solid var(--line); }
  .modes { display: flex; flex-wrap: wrap; gap: var(--space-1); }
  .modes .plain {
    flex: 1 0 auto;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 4px;
    min-height: var(--talk-target, 32px);
    padding: 0 var(--space-2);
    border-radius: 999px;
    background: var(--m3-surface-container-high);
  }
  .modes .plain:hover { background: var(--m3-surface-container-highest); }
  .modes .plain[aria-pressed="true"] { background: var(--m3-secondary-container); color: var(--m3-on-secondary-container); }
  .links label { justify-content: space-between; }
  .links .muted { line-height: 1.5; }
  .summary-default { padding: var(--space-2); background: var(--surface-hover); border-radius: var(--radius-sm); }
  .tile-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1); }
  .tile-list strong { font-size: var(--t-xs); color: var(--fg-2); }
</style>
