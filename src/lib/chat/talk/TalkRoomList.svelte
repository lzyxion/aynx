<script lang="ts">
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { relativeTime } from "$lib/notifications";
  import UiIcon from "$lib/UiIcon.svelte";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { personaById, personasList, personasLoaded, personasError, loadPersonas } from "$lib/app/side-chat-personas.svelte.js";
  import { seedPersonas, seedPersonaPayload } from "$lib/side-chat-personas";
  import { filterRooms, type Room } from "$lib/side-chat-room";
  import { talk, openRoom, roomError, showLegacyChat, refreshRooms } from "$lib/app/side-chat-rooms.svelte.js";
  import { mobileLayout } from "$lib/app/mobile.svelte.js";
  import { confirmRemove, openCharacters, tileCount } from "./actions";
  import RoomEditor from "./RoomEditor.svelte";

  let { visible, phone }: { visible: boolean; phone: boolean } = $props();
  let query = $state("");
  let now = $state(Date.now());
  let seeding = $state(false);
  let editor = $state<Room | "new" | null>(null);
  let menu = $state<{ room: Room; trigger: HTMLElement } | null>(null);
  const rows = $derived(filterRooms(talk.rooms, query, personasList()));
  const empty = $derived(personasLoaded() && !personasList().length);
  $effect(() => {
    if (!visible) return;
    now = Date.now();
    const timer = setInterval(() => {
      now = Date.now();
      if (!document.hidden) void refreshRooms();
    }, 30000);
    return () => clearInterval(timer);
  });
  async function seed() {
    seeding = true;
    try {
      await seedPersonas(seedPersonaPayload(t));
      await loadPersonas();
    } catch (e) { roomError(e); }
    finally { seeding = false; }
  }

  function pick(key: string) {
    runOnMenu(() => menu?.room, () => menu = null, room => {
      if (key === "rename") editor = room;
      else void confirmRemove(room);
    });
  }

  export function dismiss() {
    if (!editor && !menu) return false;
    editor = menu = null;
    return true;
  }
</script>

<div class="bar">
  <input class="menu-input grow" type="search" placeholder={t("app.talk.find")} aria-label={t("app.talk.find")} bind:value={query} />
  <button class="btn btn-secondary btn-sm" disabled={!personasList().length} onclick={() => editor = "new"}>
    <UiIcon name="plus" size={16} />{t("app.talk.new")}
  </button>
</div>
<div class="rooms grow">
  {#if personasError()}<div class="warn">{personasError()}</div>{/if}
  {#if empty}
    <div class="center">
      <UiIcon name="user" size={32} />
      {t("app.talk.emptyProfiles")}
      <button class="btn btn-primary btn-sm" disabled={seeding} onclick={seed}>{t("app.talk.seed")}</button>
      {#if !mobileLayout()}<button class="btn btn-ghost btn-sm" onclick={openCharacters}>{t("app.talk.settings")}</button>{/if}
    </div>
  {/if}
  {#if !empty && !rows.length && personasLoaded()}
    <div class="center"><UiIcon name="chat" size={32} />{t(query ? "app.talk.noMatch" : "app.talk.empty")}</div>
  {/if}
  {#each ["direct", "group"] as kind}
    {@const section = rows.filter(s => s.room.kind === kind)}
    {#if section.length}
      <h3>{t(kind === "direct" ? "app.talk.direct" : "app.talk.group")}</h3>
      {#each section as { room, memberStatuses } (room.id)}
        {@const group = kind === "group"}
        {@const count = room.linkedTiles.length}
        {@const statuses = Object.values(memberStatuses).map(m => m.status)}
        <div class="row line hover">
          <button class="line plain grow" onclick={() => void openRoom(room.id)}
            oncontextmenu={ev => { ev.preventDefault(); menu = { room, trigger: ev.currentTarget }; }}>
            <span class="collage" class:group>
              {#each room.members.slice(0, 2) as m (m.chatId)}
                <ArtistAvatar cli={m.cli} profile={personaById(m.personaId)} size={group ? 29 : 42} ring={group} />
              {/each}
              <span class="pip" data-status={statuses.includes("permission") ? "permission" : statuses.includes("running") ? "running" : statuses[0]}></span>
            </span>
            <span class="grow info">
              <span class="line">
                <strong class="cut grow">{room.title}</strong>
                <span class="muted">{relativeTime(room.updatedAt, now, t)}</span>
              </span>
              <span class="line">
                <span class="slist-pill">{count ? tileCount(count) : room.members.length === 1 ? t("app.talk.oneMember") : t("app.talk.people", { n: room.members.length })}</span>
                <span class="cut grow">{room.lastPreview || t("app.talk.start")}</span>
                {#if room.unreadCount}
                  <span class="badge" aria-label={t("app.talk.unread", { n: room.unreadCount })}>{room.unreadCount}</span>
                {/if}
              </span>
            </span>
          </button>
          <button class="plain icon more" aria-label={t("app.chatDock.more")} aria-haspopup="menu"
            onclick={ev => menu = menu?.room.id === room.id ? null : { room, trigger: ev.currentTarget }}>
            <UiIcon name="more" size={18} />
          </button>
        </div>
      {/each}
    {/if}
  {/each}
</div>
<div class="bar">
  <button class="btn btn-ghost btn-sm grow" onclick={() => showLegacyChat(true)}><UiIcon name="chat" size={16} />{t("app.talk.legacy")}</button>
</div>

{#if menu}
  <ToolbarMenu trigger={menu.trigger} align="right" label={t("app.chatDock.more")} touch={phone}
    rows={[{ key: "rename", icon: "edit", label: t("app.chatDock.rename") }, { key: "delete", icon: "erase", label: t("app.chatDock.delete"), danger: true }]}
    onpick={pick} onclose={back => {
      if (back) menu?.trigger.focus({ preventScroll: true });
      menu = null;
    }} />
{/if}
{#if editor}
  <RoomEditor room={editor === "new" ? undefined : editor} rename={editor !== "new"} close={() => editor = null} />
{/if}

<style>
  .rooms { overflow-y: auto; padding: 0 var(--space-2); }
  h3 { margin: var(--space-4) var(--space-3) var(--space-1); font-size: var(--t-xs); color: var(--fg-3); }
  .row { padding: 10px 4px 10px 10px; border-radius: var(--radius-surface-inner); }
  .info { display: grid; gap: 5px; text-align: left; color: var(--fg-2); }
  strong { color: var(--fg-1); font-size: var(--t-md); }
  .collage { position: relative; display: flex; width: 44px; height: 44px; flex: none; }
  .group :global(.avatar:nth-child(2)) { position: absolute; bottom: 0; right: 0; }
  .pip { position: absolute; bottom: 0; right: 0; border: 2px solid var(--m3-surface-container); box-sizing: content-box; }
  .badge { padding: 1px 6px; background: var(--m3-primary-container); color: var(--m3-on-primary-container); border-radius: 999px; font-size: var(--t-xs); }
  @media (hover:hover) { :global(.talk:not(.phone)) .row:not(:hover, :focus-within) .more { opacity: 0; } }
</style>
