<script lang="ts">
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { talk } from "$lib/app/side-chat-rooms.svelte.js";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { effortLabel, modelLabel } from "$lib/model-order";
  import { aiDisplayName } from "$lib/pane-icons";
  import type { Room } from "$lib/side-chat-room";
  import { openCharacters } from "./actions";
  import { mobileLayout } from "$lib/app/mobile.svelte.js";
  import { runAfterClose } from "$lib/browser/menu-runner";

  let { room, mention, invite }: { room: Room; mention: (name: string) => void; invite: () => void } = $props();
  const direct = $derived(room.kind === "direct");
  let info = $state(false);
  export function isOpen() { return info; }
  export function dismiss() {
    const was = info;
    info = false;
    return was;
  }
</script>

<svelte:window onpointerdown={ev => {
  if (info && ev.target instanceof Element && !ev.target.closest("[data-room-info]")) dismiss();
}} />

<div class="stage" class:direct data-faces="stage">
  {#each room.members as m (m.chatId)}
    {@const profile = personaById(m.personaId)}
    {@const name = profile?.name ?? m.personaId}
    {@const status = talk.memberStatuses[m.personaId]?.status}
    {@const cli = profile?.cli ?? m.cli ?? ""}
    {@const model = profile?.model ?? m.model}
    {@const effort = profile?.effort ?? m.effort}
    <button class="plain person" data-room-info title={direct ? t("app.talk.info") : name} onclick={() => direct ? info = !info : mention(name)}>
      <span class="portrait" data-face={m.chatId} class:speaking={status === "running"}>
        <ArtistAvatar {cli} {profile} size={direct ? 56 : 44} />
        <span class="pip" data-status={status}></span>
      </span>
      <span class="line">
        <strong class="cut">{name}</strong>
        {#if direct && profile?.roleTag}<span class="slist-pill cut">{profile.roleTag}</span>{/if}
      </span>
      {#if direct}
        <span class="muted cut">{[aiDisplayName(cli) || cli, model ? modelLabel(model) : t("app.chatDock.cliDefault"), effort && effortLabel(effort)].filter(Boolean).join(" · ")}</span>
      {/if}
    </button>
    {#if direct && info}
      <div class="menu-surface pop details" data-room-info role="dialog" aria-label={t("app.talk.info")}>
        <div class="line">
          <strong class="grow cut">{name}</strong>
          <button class="plain icon" aria-label={t("app.actions.close")} onclick={dismiss}><UiIcon name="close" size={16} /></button>
        </div>
        <span>{profile?.persona || profile?.roleTag || aiDisplayName(cli) || cli}</span>
        {#if !mobileLayout()}
          <button class="btn btn-secondary btn-sm" onclick={() => runAfterClose(dismiss, openCharacters)}>{t("app.talk.settings")}</button>
        {/if}
      </div>
    {/if}
  {/each}
  {#if !direct}
    <button class="icon plain stage-add" aria-label={t("app.talk.invite")} onclick={invite}><UiIcon name="plus" size={20} /></button>
  {/if}
</div>

<style>
  .details { top: var(--space-3); white-space: pre-wrap; overflow-wrap: anywhere; }
  .stage { display: flex; justify-content: safe center; gap: 10px; padding: 5px 12px 10px; overflow-x: auto; flex: none; }
  .person { flex: none; display: flex; align-items: center; flex-direction: column; gap: 6px; max-width: 100%; }
  .person > span { max-width: 100%; }
  .stage:not(.direct) .person { width: 58px; font-size: var(--t-xs); }
  .portrait { position: relative; display: flex; border-radius: 50%; }
  .person:hover .portrait { box-shadow: 0 0 0 2px var(--line); }
  .portrait.speaking, .person:hover .speaking { box-shadow: 0 0 0 2px var(--accent); }
  .pip { position: absolute; right: 0; bottom: 1px; border: 2px solid var(--m3-surface-container); box-sizing: content-box; }
  .stage .stage-add { width: 44px; height: 44px; border: 1px dashed var(--line); }
  @media (max-height: 540px) {
    .direct .person { display: grid; grid-template-columns: auto 1fr; text-align: left; }
    .direct .portrait { grid-row: span 2; }
  }
</style>
