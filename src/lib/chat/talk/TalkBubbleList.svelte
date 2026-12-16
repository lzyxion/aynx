<script lang="ts">
  import { onMount, tick } from "svelte";
  import { locale, t } from "$lib/i18n/i18n.svelte.js";
  import { parseMarkdown } from "$lib/markdown";
  import MarkdownBlocks from "$lib/MarkdownBlocks.svelte";
  import { openWebLink, tileOfTarget } from "$lib/app/web-links.svelte.js";
  import { decideMemberPermission, sideChatErrorText } from "$lib/app/side-chat-live.svelte.js";
  import { talk, roomError, loadEarlier } from "$lib/app/side-chat-rooms.svelte.js";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { highlightMentions, type Room } from "$lib/side-chat-room";
  import { sidePermView } from "$lib/chat/side-perm-view";
  import { chatPermKindText } from "$lib/chat-tile/chat-tile-text";
  import { chatTileCardKey } from "$lib/chat-tile/chat-tile-card-keys";
  import { takeCardKey } from "$lib/chat-tile/ChatTilePermCard.svelte";
  import ChatPermCardBody from "$lib/chat/ChatPermCardBody.svelte";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import DispatchCard from "./DispatchCard.svelte";
  import TileSummaryCard from "./TileSummaryCard.svelte";
  import { insertCode } from "./actions";
  import UiIcon from "$lib/UiIcon.svelte";

  let { room }: { room: Room } = $props();
  const names = $derived(room.members.map(m => personaById(m.personaId)?.name ?? m.personaId));
  const clock = $derived(new Intl.DateTimeFormat(locale(), { hour: "2-digit", minute: "2-digit" }));
  let viewport: HTMLDivElement;
  let content: HTMLDivElement;
  let away = $state(false);
  let paging = $state(false);
  let deciding = $state(false);
  const requests = $derived(talk.permissions);

  async function answer(card: typeof requests[number], index: number) {
    if (deciding) return;
    deciding = true;
    try {
      await decideMemberPermission(card.member.chatId, card.epoch, card.request.requestId, index === 1 ? "deny" : "allow", index === 2);
    } catch (e) { roomError(sideChatErrorText(e)); }
    finally { deciding = false; }
  }

  export function cardKey(ev: KeyboardEvent, blocked: boolean) {
    const card = requests.at(-1);
    if (!card) return;
    const action = takeCardKey(ev, chatTileCardKey(ev, { kind: "row", count: 3 }, { blocked, busy: deciding }));
    if (action?.act === "pick") void answer(card, action.index);
  }

  function bottom() {
    away = false;
    viewport.scrollTop = viewport.scrollHeight;
  }
  async function earlier() {
    if (paging) return;
    paging = true;
    const before = viewport.scrollHeight;
    const top = viewport.scrollTop;
    await loadEarlier();
    await tick();
    if (viewport) viewport.scrollTop = top + viewport.scrollHeight - before;
    paging = false;
  }
  onMount(() => {
    const observer = new ResizeObserver(() => { if (!away) bottom(); });
    observer.observe(content);
    observer.observe(viewport);
    return () => observer.disconnect();
  });
</script>

{#snippet prose(text: string)}{#each highlightMentions(text, names) as part, i (i)}{#if part.mention}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{/snippet}

<div class="timeline grow">
  <div class="scroll" bind:this={viewport} role="log" aria-label={room.title}
    onscroll={() => away = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 40}>
    <div class="content" bind:this={content}>
      {#if talk.hasEarlier}
        <button class="btn btn-ghost btn-sm" disabled={paging || talk.loading} onclick={earlier}>{t("app.talk.earlier")}</button>
      {/if}
      {#if !talk.messages.length}
        <div class="center">{t(talk.loading ? "app.talk.loading" : "app.talk.start")}</div>
      {/if}
      {#each talk.messages as message (message.id)}
        {@const sender = message.sender}
        {@const user = sender.kind === "user"}
        {@const profile = sender.kind === "persona" ? personaById(sender.personaId) ?? sender : null}
        <article class:user>
          {#if profile}
            <ArtistAvatar {profile} cli={"cli" in profile ? profile.cli : null} size={30} />
          {/if}
          <div class="body" class:card={message.dispatch || message.tileRef}>
            {#if profile}
              <div class="line who">
                <strong class="cut">{profile.name}</strong>
                {#if profile.roleTag}<span class="slist-pill cut">{profile.roleTag}</span>{/if}
              </div>
            {/if}
            {#if message.dispatch}
              <DispatchCard roomId={room.id} proposal={message.dispatch} />
            {:else if message.tileRef}
              <TileSummaryCard tile={message.tileRef} />
            {:else if user}
              <div class="bubble">{@render prose(message.text)}</div>
            {:else if profile}
              <div class="bubble">
                <MarkdownBlocks blocks={parseMarkdown(message.text)} compact {prose} linkClick="plain" linkStyle="chip"
                  codeActions={{ onterm: insertCode }}
                  onlink={(href, how) => openWebLink(href, { reverse: how?.reverse === true, near: tileOfTarget(how?.from ?? null) })} />
              </div>
            {:else}
              <span class="muted">{message.text}</span>
            {/if}
            <time class="muted" datetime={new Date(message.ts).toISOString()}>{clock.format(message.ts)}</time>
          </div>
        </article>
      {/each}
      {#each room.members as m, i (m.chatId)}
        {@const status = talk.memberStatuses[m.personaId]?.status}
        {#if status === "running"}
          <div class="line">
            <ArtistAvatar cli={m.cli} profile={personaById(m.personaId)} size={30} />
            <div class="bubble typing">{t("app.talk.typing", { name: names[i] })}<i></i><i></i><i></i></div>
          </div>
        {:else if status === "error"}
          <div class="warn">{t("app.talk.turnError", { name: names[i] })}</div>
        {/if}
      {/each}
      {#each requests as card, i (card.member.chatId + ":" + card.epoch + ":" + card.request.requestId)}
        {@const p = personaById(card.member.personaId)}
        {@const req = card.request}
        {@const view = sidePermView({ ...req, permKind: req.kind }, p?.cli ?? card.member.cli ?? "")}
        <ChatPermCardBody {view} kindText={chatPermKindText(view, req.toolName)} kindTip={req.title}
          badge={view.kind === "mcp" ? t("app.chatDock.perm.mcp") : null}
          heading={t("pane.chatTile.perm.title", { agent: p?.name ?? card.member.personaId })} label={t("app.chatDock.perm.aria")}>
          {#snippet actions()}
            {#each [t("app.chatDock.perm.allow"), t("app.chatDock.perm.deny"), t(talk.activeSummary?.defaultPermMode ? "app.talk.allowRoom" : "app.chatDock.perm.allowChat")] as label, n (n)}
              <button class="btn btn-sm" class:btn-primary={n === 0} class:btn-secondary={n !== 0} disabled={deciding}
                title={n === 2 && talk.activeSummary?.defaultPermMode ? t("app.talk.remember") : undefined}
                aria-keyshortcuts={i === requests.length - 1 ? "Control+" + (n+1) : undefined}
                onclick={() => answer(card, n)}>{label}</button>
            {/each}
          {/snippet}
        </ChatPermCardBody>
      {/each}
    </div>
  </div>
  {#if away}
    <button class="btn btn-secondary btn-sm jump" onclick={bottom}><UiIcon name="chevron-down" size={14} />{t("pane.flip.composer.toBottom")}</button>
  {/if}
</div>

<style>
  .timeline { position: relative; min-height: 0; border-top: 1px solid var(--line-faint); }
  .scroll { height: 100%; overflow-y: auto; overscroll-behavior: contain; }
  .content { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); padding: var(--space-3); }
  article { display: flex; gap: var(--space-2); min-width: 0; overflow-wrap: anywhere; }
  .body { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; }
  .body.card { flex: 1; }
  .user { justify-content: flex-end; }
  .user .body { max-width: 88%; text-align: right; }
  .bubble { padding: 9px 13px; background: var(--m3-surface-container-high); border-radius: var(--radius-surface-inner); line-height: 1.55; }
  .user .bubble { background: var(--m3-primary-container); color: var(--m3-on-primary-container); white-space: pre-wrap; text-align: left; }
  .bubble :global(.md) { overflow-x: auto; }
  mark { background: var(--control-sel-bg); color: var(--control-sel-fg); border-radius: var(--radius-row); font-weight: var(--fw-semibold); }
  .user mark { background: transparent; color: inherit; text-decoration: underline; }
  time { margin-inline: 4px; }
  .jump { position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%); }
  .typing { font-size: var(--t-xs); color: var(--fg-2); overflow-wrap: anywhere; }
  i { display: inline-block; width: 4px; height: 4px; margin-left: 3px; background: currentColor; border-radius: 50%; }
  @media (prefers-reduced-motion: no-preference) {
    i { animation: pulse 1.2s ease-in-out infinite; }
    i:nth-child(2) { animation-delay: .15s; }
    i:nth-child(3) { animation-delay: .3s; }
  }
  @keyframes pulse { 50% { opacity: .35; transform: translateY(-2px); } }
</style>
