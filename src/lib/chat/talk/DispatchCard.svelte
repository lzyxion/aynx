<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { decideDispatch } from "$lib/app/side-chat-rooms.svelte.js";
  import type { DispatchProposal } from "$lib/side-chat-room";
  import { insertCode } from "./actions";

  let { roomId, proposal }: { roomId: string; proposal: DispatchProposal } = $props();
  let draft = $state(untrack(() => proposal.prompt));
  let busy = $state(false);
  const pending = $derived(proposal.status === "pending");
  const unsupported = $derived(proposal.error === "[dispatch-unsupported-tile]");

  async function decide(decision: "send" | "reject") {
    if (busy || !pending) return;
    busy = true;
    await decideDispatch(roomId, proposal.id, decision, decision === "send" ? draft : undefined);
    busy = false;
  }
</script>

<div class="talk-card" class:pending>
  <div class="line">
    <strong class="grow">{proposal.tileName}</strong>
    <span class="perm-badge">{t(`app.talk.${proposal.tileKind}`)}</span>
    <span class="perm-badge">{t(`app.talk.${proposal.status}`)}</span>
  </div>
  <strong>{proposal.title}</strong>
  {#if proposal.reason}<span>{proposal.reason}</span>{/if}
  {#if pending}
    <textarea rows="4" bind:value={draft} aria-label={t("app.talk.prompt")} disabled={busy}></textarea>
    <div class="actions">
      <button class="btn btn-secondary btn-sm" disabled={busy} onclick={() => decide("reject")}>{t("app.chatDock.perm.deny")}</button>
      <button class="btn btn-primary btn-sm" disabled={busy || !draft.trim()} onclick={() => decide("send")}>{t("app.talk.send")}</button>
    </div>
  {:else}
    <pre>{proposal.prompt}</pre>
    {#if proposal.status === "failed"}
      {#if unsupported}
        <span class="warn">{t("app.talk.unsupported")}</span>
      {:else if proposal.error === "[dispatch-unconfirmed]"}
        <span class="warn">{t("app.talk.unconfirmed")}</span>
      {:else if proposal.error === "[dispatch-not-ready]"}
        <span class="warn">{t("app.talk.notReady")}</span>
      {/if}
      {#if unsupported && proposal.tileKind === "terminal"}
        <button class="btn btn-secondary btn-sm" onclick={e => insertCode(proposal.prompt, e.currentTarget)}>{t("app.talk.paste")}</button>
      {/if}
    {/if}
  {/if}
</div>

<style>
  textarea, pre {
    resize: vertical;
    margin: 0;
    max-height: 220px;
    overflow: auto;
    font: var(--t-xs)/1.55 var(--font-mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    padding: var(--space-2);
    background: var(--surface-raised-solid);
    border-radius: var(--radius-surface-inner);
    color: var(--fg-1);
    border: 1px solid var(--line-faint);
  }
</style>
