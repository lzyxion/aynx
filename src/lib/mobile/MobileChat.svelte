<script lang="ts">
  import { pushOut } from "$lib/mobile/motion";
  import TalkSurface from "$lib/chat/talk/TalkSurface.svelte";
  import { talk, roomsHeadDot, closeActiveRoom } from "$lib/app/side-chat-rooms.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { closeMobileOverlay } from "$lib/app/mobile-sheets.svelte.js";
  import type { Dot } from "$lib/chat/chat-presentation";

  const headDot = $derived<Dot>(roomsHeadDot());
  const inRoom = $derived(!!talk.activeRoom);

  let backBtn = $state<HTMLButtonElement | null>(null);

  // 방에서 목록으로 돌아올 때도 화면 키보드를 띄우지 않고 다음 Esc를 받는다.
  $effect(() => {
    backBtn?.focus({ preventScroll: true });
  });

  function dotLabel(d: Dot): string {
    if (d === "running") return t("app.chatDock.running");
    if (d === "permission") return t("app.chatDock.permission");
    if (d === "finished") return t("app.chatDock.unseen");
    return "";
  }

  function onkeydown(ev: KeyboardEvent) {
    if (ev.key !== "Escape" || ev.isComposing || ev.keyCode === 229) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (inRoom) closeActiveRoom();
    else closeMobileOverlay();
  }
</script>

{#snippet dot(d: Dot)}
  {#if d}<span class="dot" data-dot={d} title={dotLabel(d)} aria-label={dotLabel(d)}></span>{/if}
{/snippet}

<div
  class="mchat"
  out:pushOut|global
  role="dialog"
  aria-modal="true"
  aria-label={t("app.chatDock.open")}
  tabindex="-1"
  data-mobile-chat
  {onkeydown}
>
  {#if !inRoom}
    <header class="head">
      <button
        type="button"
        class="round"
        bind:this={backBtn}
        title={t("app.mobile.picker.close")}
        aria-label={t("app.mobile.picker.close")}
        data-mobile-chat-back
        onclick={closeMobileOverlay}><UiIcon name="chevron-left" size={20} /></button
      >
      <strong>{t("app.talk.rooms")}</strong>
      {@render dot(headDot)}
    </header>
  {/if}

  <div class="body">
    <TalkSurface visible phone closeOverlay={closeMobileOverlay} />
  </div>
</div>

<style>
  .mchat {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: var(--app-h, 100dvh);
    /* 확인 상자(114) · 가림막 · 모달(100) 아래 */
    z-index: 90;
    display: flex;
    flex-direction: column;
    background: var(--m3-surface-container);
    color: var(--fg-1);
    outline: none;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  @media (prefers-reduced-motion: no-preference) {
    .mchat {
      animation: mchat-in 280ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  }
  @keyframes mchat-in {
    from {
      transform: translateX(100%);
    }
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 48px;
    padding: max(var(--space-2), env(safe-area-inset-top)) var(--space-2) var(--space-1);
    border-bottom: 1px solid var(--line-faint);
  }
  .round {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--fg-1);
    cursor: pointer;
  }
  .round:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .dot {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }
  .dot[data-dot="permission"] {
    background: var(--warn);
  }
  .dot[data-dot="finished"] {
    background: var(--ok);
  }
  .body {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
</style>
