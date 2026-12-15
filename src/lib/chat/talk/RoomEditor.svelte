<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { personasList } from "$lib/app/side-chat-personas.svelte.js";
  import { createNewRoom, renameRoom, setRoomMembers } from "$lib/app/side-chat-rooms.svelte.js";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import type { Room } from "$lib/side-chat-room";

  let { room, rename = false, close }: { room?: Room; rename?: boolean; close: () => void } = $props();
  let title = $state("");
  let ids = $state.raw<string[]>([]);
  let form: HTMLFormElement;
  let saving = $state(false);
  // 첫 멤버가 기본 응답자다. 체크박스의 DOM 순서로 기존 명단을 재정렬하지 않는다.
  function toggle(id: string) {
    ids = ids.includes(id) ? ids.filter(v => v !== id) : [...ids, id];
  }
  const heading = $derived(rename ? t("app.chatDock.rename") : room ? t("app.talk.members") : t("app.talk.new"));
  onMount(() => {
    title = room?.title ?? "";
    ids = room?.members.map(m => m.personaId) ?? [];
    form.querySelector("input")?.focus({ preventScroll: true });
  });

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (saving || !ids.length || (rename && !title.trim())) return;
    saving = true;
    if (!room) await createNewRoom(ids, title);
    else if (rename) await renameRoom(room.id, title.trim());
    else await setRoomMembers(room.id, ids);
    close();
  }
</script>

<svelte:window onpointerdown={ev => { if (ev.target instanceof Node && !form.contains(ev.target)) close(); }} />
<div role="dialog" aria-label={heading}>
<form bind:this={form} class="menu-surface pop" onsubmit={submit} data-inline-edit>
  <strong>{heading}</strong>
  {#if rename || !room}
    <input class="menu-input" bind:value={title} maxlength="256" aria-label={t("app.talk.title")} placeholder={t(rename ? "app.talk.title" : "app.talk.optional")} />
  {/if}
  {#if !rename}
    <span class="muted">{t("app.talk.choose")}</span>
    <div class="choices">
      {#each personasList() as p (p.id)}
        <label class="line hover">
          <input type="checkbox" checked={ids.includes(p.id)} onchange={() => toggle(p.id)} disabled={ids.length >= 8 && !ids.includes(p.id)} />
          <ArtistAvatar profile={p} cli={p.cli} size={30} />
          <span class="cut grow">{p.name}</span>
          <span class="cut muted">{p.roleTag || p.cli}</span>
        </label>
      {/each}
      {#each room?.members ?? [] as m (m.personaId)}
        {#if !personasList().some(p => p.id === m.personaId)}
          <label class="line hover"><input type="checkbox" checked={ids.includes(m.personaId)} onchange={() => toggle(m.personaId)} />{m.personaId}</label>
        {/if}
      {/each}
    </div>
  {/if}
  <div class="actions">
    <button type="button" class="btn btn-ghost btn-sm" onclick={close}>{t("app.actions.cancel")}</button>
    <button type="submit" class="btn btn-primary btn-sm" disabled={saving || !ids.length || (rename && !title.trim())}>
      {t(room ? "app.actions.save" : "app.talk.create")}
    </button>
  </div>
</form>
</div>

<style>
  form.pop { top: var(--space-3); }
  .choices { min-height: 44px; overflow: auto; }
  label { border-radius: var(--radius-row); padding: 6px; cursor: pointer; }
</style>
