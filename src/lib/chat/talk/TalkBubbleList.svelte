<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { locale, t } from "$lib/i18n/i18n.svelte.js";
  import { parseMarkdown } from "$lib/markdown";
  import MarkdownBlocks from "$lib/MarkdownBlocks.svelte";
  import { openWebLink, tileOfTarget } from "$lib/app/web-links.svelte.js";
  import { talk, roomError, loadEarlier, decideMemberPermission } from "$lib/app/side-chat-rooms.svelte.js";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { highlightMentions, isNewTalk, type Room } from "$lib/side-chat-room";
  import { sidePermView } from "$lib/chat/side-perm-view";
  import { chatPermKindText } from "$lib/chat-tile/chat-tile-text";
  import { chatTileCardKey } from "$lib/chat-tile/chat-tile-card-keys";
  import { takeCardKey } from "$lib/chat-tile/ChatTilePermCard.svelte";
  import ChatPermCardBody from "$lib/chat/ChatPermCardBody.svelte";
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import DispatchCard from "./DispatchCard.svelte";
  import TileSummaryCard from "./TileSummaryCard.svelte";
  import { insertCode } from "./actions";
  import JumpToEnd from "$lib/chat/JumpToEnd.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { baseName } from "$lib/pane/composer-attachments";
  import RoomImage from "./RoomImage.svelte";
  import { DocImageCache } from "$lib/doc-images.svelte";
  import { localBackend } from "$lib/fs-backend";
  import { ROOM_IMAGE_PLACE, roomImageSrcs } from "./room-images";
  import { timeMarkText, timeMarks } from "./time-marks";

  let { room, phone, onjumped }: { room: Room; phone: boolean; onjumped: () => void } = $props();
  const names = $derived(room.members.map(m => personaById(m.personaId)?.name ?? m.personaId));
  const marks = $derived(timeMarks(talk.messages.map(m => isNewTalk(m) ? null : m.ts)));
  let viewport = $state<HTMLDivElement>(null!);
  let content: HTMLDivElement;
  let away = $state(false);
  let unseen = $state(false);
  let paging = $state(false);
  let deciding = $state(false);
  const requests = $derived(talk.permissions);

  // 답 속 그림 — 목록에 캐시 하나. 이미 읽은 주소는 `sync` 가 다시 읽지 않고, 목록에서 빠진 주소는 거둔다
  const images = new DocImageCache();
  onDestroy(() => images.dispose());
  $effect(() => {
    const srcs = roomImageSrcs(talk.messages);
    untrack(() => images.sync(srcs, { backend: localBackend(), ...ROOM_IMAGE_PLACE }));
  });

  async function answer(card: typeof requests[number], index: number) {
    if (deciding) return;
    deciding = true;
    try {
      await decideMemberPermission(card.member.chatId, card.epoch, card.request.requestId, index === 1 ? "deny" : "allow", index === 2);
    } catch (e) { roomError(e); }
    finally { deciding = false; }
  }

  export function cardKey(ev: KeyboardEvent, blocked: boolean) {
    const card = requests.at(-1);
    if (!card) return;
    const action = takeCardKey(ev, chatTileCardKey(ev, { kind: "row", count: 3 }, { blocked, busy: deciding }));
    if (action?.act === "pick") void answer(card, action.index);
  }

  // 바닥에 붙어 있던 마지막 자리 — 늦게 뜬 그림이 `scroll` 사건보다 먼저 글을 늘리면 바닥에서 멀어 보인다.
  // 자리가 위로 움직였을 때만 사람이 올려 본 것이다(늘어난 만큼은 ResizeObserver 가 다시 붙인다)
  let pinnedTop = 0;
  export function bottom() {
    away = false;
    viewport.scrollTop = viewport.scrollHeight;
    pinnedTop = viewport.scrollTop;
  }

  // 부드러운 스크롤 중간의 `scroll` 로 `away` 를 다시 켜지 않는다 — 사람이 끼어들면 거둔다
  let glideUntil = 0;
  function jump() {
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    away = false;
    glideUntil = smooth ? performance.now() + 900 : 0;
    pinnedTop = viewport.scrollHeight - viewport.clientHeight;
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    onjumped();
  }
  function scrolled() {
    const off = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 40;
    if (off && glideUntil > performance.now()) return;
    glideUntil = 0;
    if (off && !away && viewport.scrollTop >= pinnedTop - 1) return;
    away = off;
    if (!off) pinnedTop = viewport.scrollTop;
  }

  // 새 내용 = 남의 새 말 · 새 권한 카드. 앞쪽 기록을 더 불러온 것과 내가 보낸 말 · 새 대화 구분선은 아니다
  let lastSeq = 0;
  let lastCards = 0;
  $effect(() => {
    const last = talk.messages.at(-1);
    const seq = last?.seq ?? 0;
    const cards = requests.length;
    const fresh = (seq > lastSeq && !!last && last.sender.kind !== "user" && !isNewTalk(last)) || cards > lastCards;
    lastSeq = seq;
    lastCards = cards;
    if (fresh && untrack(() => away)) unseen = true;
  });
  $effect(() => {
    if (!away) unseen = false;
  });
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
    const stop = () => { glideUntil = 0; };
    const kinds = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    for (const kind of kinds) viewport.addEventListener(kind, stop, { passive: true });
    return () => observer.disconnect();
  });
</script>

{#snippet prose(text: string)}{#each highlightMentions(text, names) as part, i (i)}{#if part.mention}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{/snippet}

<div class="timeline grow">
  <div class="scroll" bind:this={viewport} role="log" aria-label={room.title}
    onscroll={scrolled}>
    <div class="content" bind:this={content}>
      {#if talk.hasEarlier}
        <button class="btn btn-ghost btn-sm" disabled={paging || talk.loading} onclick={earlier}>{t("app.talk.earlier")}</button>
      {/if}
      {#if !talk.messages.length}
        <div class="center">{t(talk.loading ? "app.talk.loading" : "app.talk.start")}</div>
      {/if}
      {#each talk.messages as message, mi (message.id)}
        {@const sender = message.sender}
        {@const mark = marks[mi]}
        {#if mark !== null && mark !== undefined}
          <time class="when muted" datetime={new Date(mark).toISOString()}>{timeMarkText(mark, Date.now(), locale())}</time>
        {/if}
        {#if isNewTalk(message)}
          <div class="new-talk" role="separator" aria-label={t("app.talk.newTalkMark")}><span>{t("app.talk.newTalkMark")}</span></div>
        {:else}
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
                {#if message.images?.length || message.files?.length}
                  <div class="attachments" aria-label={t("pane.flip.composer.attachments")} role="group">
                    {#each message.images ?? [] as path, i (i)}
                      <RoomImage {path} />
                    {/each}
                    {#each message.files ?? [] as path, i (i)}
                      <span class="file line" title={baseName(path)}>
                        <UiIcon name="file" size={16} /><span class="cut">{baseName(path)}</span>
                      </span>
                    {/each}
                  </div>
                {/if}
                {#if message.text.trim()}<div class="bubble">{@render prose(message.text)}</div>{/if}
              {:else if profile}
                <div class="bubble">
                  <MarkdownBlocks blocks={parseMarkdown(message.text)} compact {prose} {images} linkImages linkClick="plain" linkStyle="chip"
                    codeActions={{ onterm: insertCode }}
                    onlink={(href, how) => openWebLink(href, { reverse: how?.reverse === true, near: tileOfTarget(how?.from ?? null) })} />
                </div>
              {:else}
                <span class="muted">{message.text}</span>
              {/if}
            </div>
          </article>
        {/if}
      {/each}
      {#each room.members as m, i (m.chatId)}
        {@const status = talk.memberStatuses[m.personaId]?.status}
        {#if status === "running"}
          <div class="line">
            <ArtistAvatar cli={m.cli} profile={personaById(m.personaId)} size={30} />
            <div class="bubble typing" role="status" aria-label={t("app.talk.typing", { name: names[i] })}><i></i><i></i><i></i></div>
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
    <JumpToEnd {unseen} touch={phone} scroller={viewport} onjump={jump} />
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
  .attachments { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--space-1); }
  .file { background: var(--m3-primary-container); color: var(--m3-on-primary-container); padding: 7px 11px; border-radius: 999px; max-width: 100%; }
  .bubble { padding: 9px 13px; background: var(--m3-surface-container-high); border-radius: var(--radius-surface-inner); line-height: 1.55; }
  .user .bubble { background: var(--m3-primary-container); color: var(--m3-on-primary-container); white-space: pre-wrap; text-align: left; }
  .bubble :global(.md) { overflow-x: auto; }
  /* 멘션 칩은 tertiary — 내 말풍선(primary-container)과 색상이 달라야 보인다 · 입력 칸 칩(`ChatComposer` 의 `.backdrop mark`)과 같은 색 */
  mark { background: var(--m3-tertiary-container); color: var(--m3-on-tertiary-container); border-radius: 4px; padding: 0 3px; margin: 0 1px; }
  .when { justify-self: center; font-size: var(--t-xs); }
  .new-talk { display: flex; align-items: center; gap: 10px; font-size: var(--t-xs); color: var(--fg-2); }
  .new-talk::before, .new-talk::after { content: ""; flex: 1 1 0; min-width: 12px; height: 1px; background: var(--line); }
  .new-talk span { padding: 3px 11px; border-radius: 999px; background: var(--control-tile-bg); }
  .typing { display: flex; align-items: center; gap: 4px; height: 36px; box-sizing: border-box; color: var(--fg-2); }
  i { display: block; width: 6px; height: 6px; background: currentColor; border-radius: 50%; }
  @media (prefers-reduced-motion: no-preference) {
    i { animation: pulse 1.2s ease-in-out infinite; }
    i:nth-child(2) { animation-delay: .15s; }
    i:nth-child(3) { animation-delay: .3s; }
  }
  @keyframes pulse { 50% { opacity: .35; transform: translateY(-2px); } }
</style>
