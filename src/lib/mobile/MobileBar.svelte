<!--
  모바일 배치의 위 띠. 고르기는 원격 로컬이다 — 메인 PC 화면은 움직이지 않는다. 덮개(고르기 · 시트 · 둘러보기 · 설정 · 알림 · 채팅)는
  한 번에 하나이고 그리는 곳은 이 띠 하나다. 휴대폰 '뒤로' 는 덮개를 닫는다 — 기록 칸 수를 덮개 종류로만 정해 기록이 쌓이지 않게 한다.
-->
<script lang="ts">
  import { activeTabId, currentWorkspaceTabs, paneOf, residentWindowTabs } from "$lib/app/tabs.svelte.js";
  import AgentStatusGlyph from "$lib/AgentStatusGlyph.svelte";
  import { listPanes } from "$lib/session";
  import { displayName } from "$lib/app/titles.svelte.js";
  import { mirrorViewOf } from "$lib/app/mirror.svelte.js";
  import { mirroredWorktreeName } from "$lib/app/project-locations.svelte.js";
  import { attachTileSwipe, swipeCrossing, swipeLabel } from "$lib/app/tile-swipe.svelte.js";
  import { AGENT_LABEL, pillMarks, positionChip, tileParts } from "$lib/mobile/labels";
  import MobilePicker from "$lib/mobile/MobilePicker.svelte";
  import MobileSheet from "$lib/mobile/MobileSheet.svelte";
  import MobileBrowse from "$lib/mobile/MobileBrowse.svelte";
  import MobileSettings from "$lib/mobile/MobileSettings.svelte";
  import MobileAlerts from "$lib/mobile/MobileAlerts.svelte";
  import MobilePlans from "$lib/mobile/MobilePlans.svelte";
  import MobileChat from "$lib/mobile/MobileChat.svelte";
  import { roomsHeadDot } from "$lib/app/side-chat-rooms.svelte.js";
  import {
    backToMobileSheet,
    closeMobileOverlay,
    mobileOverlay,
    mobileSettingsBack,
    mobileSettingsView,
    openMobileChat,
    openMobilePicker,
    openMobileSheet,
    type MobileOverlay,
  } from "$lib/app/mobile-sheets.svelte.js";
  import { viewDepth } from "$lib/mobile/settings-route";
  import { pushState } from "$app/navigation";
  import { tileMenuOpen, toggleFocusedTileMenu } from "$lib/app/tile-menu-bridge.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  const tabs = $derived(currentWorkspaceTabs());
  const active = $derived(tabs.find((tab) => tab.id === activeTabId()) ?? null);
  const focusedId = $derived(active ? paneOf(active) : null);
  const focused = $derived(active ? (listPanes(active.root).find((p) => p.id === focusedId) ?? null) : null);

  /** 밀어 넘기는 중이면 들어오는 타일(옆 탭의 것일 수 있다)의 이름 · 번호를 먼저 보인다 — ⋯ 메뉴의 대상은 `focused` 그대로다 */
  const namedTab = $derived(tabs.find((tab) => listPanes(tab.root).some((p) => p.id === swipeLabel())) ?? active);
  const panes = $derived(namedTab ? listPanes(namedTab.root) : []);
  const named = $derived(panes.find((p) => p.id === swipeLabel()) ?? focused);
  const tabIndex = $derived(tabs.findIndex((tab) => tab.id === namedTab?.id));
  const view = $derived(named ? mirrorViewOf(named.id) : null);
  const parts = $derived(named ? tileParts(displayName(named), view, mirroredWorktreeName(named.id)) : { name: "", sub: "" });
  const chip = $derived(positionChip(tabIndex + 1, panes.findIndex((p) => p.id === named?.id) + 1, panes.length));
  const marks = $derived(
    pillMarks(
      panes.map((p) => p.id),
      named?.id ?? null,
      residentWindowTabs().flatMap((tab) => (tab.id === namedTab?.id ? [] : listPanes(tab.root).map((p) => p.id))),
      (id) => mirrorViewOf(id)?.agent,
    ),
  );
  /** 점은 색으로만 말하므로 이름에 낱말로 싣는다 */
  const chipName = $derived(
    [
      chip,
      ...(marks.dots ?? []).flatMap((d, i) => (d.waiting ? [t("app.mobile.pill.tile", { n: i + 1, state: t(AGENT_LABEL[d.waiting]) })] : [])),
      ...(marks.elsewhere ? [t("app.mobile.pill.elsewhere", { state: t(AGENT_LABEL[marks.elsewhere]) })] : []),
    ].join(", "),
  );

  const overlay = $derived(mobileOverlay());

  let pill = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    if (pill) return attachTileSwipe(pill, false);
  });
  let plus = $state<HTMLButtonElement | null>(null);
  let chat = $state<HTMLButtonElement | null>(null);
  /** 닫히면 그리로 포커스 — 터미널에 주면 폰 화면 키보드가 튄다 */
  let opener: HTMLButtonElement | null = null;

  $effect(() => {
    if (overlay !== null) return;
    const back = opener;
    opener = null;
    if (!back) return;
    requestAnimationFrame(() => {
      const el = document.activeElement;
      if (el === null || el === document.body) back.focus({ preventScroll: true });
    });
  });

  /** 둘러보기는 시트 위에 밀어 넣은 화면이라 둘 · 설정은 하위 화면마다 한 칸 더 */
  function depthOf(o: MobileOverlay | null): number {
    if (o === null) return 0;
    if (o === "browse") return 2;
    return o === "settings" ? 1 + viewDepth(mobileSettingsView()) : 1;
  }
  let pushed = 0;
  let rewinding = 0;

  $effect(() => {
    const need = depthOf(overlay);
    if (need > pushed) {
      for (; pushed < need; pushed++) pushState("", { mobileOverlay: pushed + 1 });
    } else if (need < pushed) {
      const n = pushed - need;
      pushed = need;
      rewinding++;
      history.go(-n);
    }
  });

  $effect(() => {
    function onpopstate() {
      if (rewinding > 0) {
        rewinding--;
        return;
      }
      // 이 띠가 넣은 칸이 없으면(새로 고침 뒤 · 앞으로 가기) 덮개와 관계없는 이동이다
      if (pushed === 0) return;
      pushed--;
      if (pushed === 1 && mobileOverlay() === "browse") backToMobileSheet();
      else if (mobileOverlay() === "settings" && mobileSettingsView() !== "main") mobileSettingsBack();
      else closeMobileOverlay();
    }
    addEventListener("popstate", onpopstate);
    return () => removeEventListener("popstate", onpopstate);
  });

  function openPicker() {
    opener = pill;
    openMobilePicker();
  }

  function openSheet() {
    opener = plus;
    openMobileSheet(undefined, "here");
  }

  function openChat() {
    opener = chat;
    openMobileChat();
  }

  const chatDot = $derived(roomsHeadDot());
  const chatTip = $derived(
    chatDot === "permission"
      ? `${t("app.chatDock.open")} — ${t("app.chatDock.permission")}`
      : chatDot === "finished"
        ? `${t("app.chatDock.open")} — ${t("app.chatDock.unseen")}`
        : chatDot === "running"
          ? `${t("app.chatDock.open")} — ${t("app.chatDock.running")}`
          : t("app.chatDock.open"),
  );
</script>

<div class="mobile-bar glass-band">
  <button
    type="button"
    class="pill"
    bind:this={pill}
    title={t("app.mobile.picker.open")}
    aria-haspopup="dialog"
    aria-expanded={overlay === "picker"}
    onclick={openPicker}
  >
    {#if view?.agent}
      <AgentStatusGlyph state={view.agent} role="img" aria-label={t(AGENT_LABEL[view.agent])} />
    {/if}
    <span class="text">
      <span class="name">{parts.name || t("app.mobile.picker.open")}</span>
      {#if parts.sub}<span class="sub">{parts.sub}</span>{/if}
    </span>
    {#if chip}
      <span class="chip" class:cross={swipeCrossing()} role="img" aria-label={chipName}>
        {#if marks.dots}
          {tabIndex + 1}
          {#each marks.dots as d (d.id)}<i class="tdot" class:current={d.current} data-tile-dot={d.waiting ?? ""}></i>{/each}
        {:else}{chip}{/if}
        {#if marks.elsewhere}<i class="elsewhere" data-elsewhere={marks.elsewhere}></i>{/if}
      </span>
    {/if}
    <UiIcon name="chevron-down" size={16} />
  </button>
  {#if focused}
    <button
      type="button"
      class="round more"
      data-tile-menu-btn
      aria-haspopup="menu"
      aria-expanded={tileMenuOpen()}
      title={t("pane.header.menu.title")}
      aria-label={t("pane.header.menu.aria")}
      onclick={(e) => toggleFocusedTileMenu(e.currentTarget)}><UiIcon name="more" size={20} /></button
    >
  {/if}
  <button
    type="button"
    class="round plus"
    bind:this={plus}
    title={t("app.mobile.sheet.title")}
    aria-label={t("app.mobile.sheet.title")}
    aria-haspopup="dialog"
    aria-expanded={overlay === "sheet" || overlay === "browse"}
    onclick={openSheet}><UiIcon name="plus" size={20} /></button
  >
  <!-- 맞춤(⤢)은 이 띠가 아니라 상태줄 왼쪽 끝이다 — 터미널 타일을 볼 때만 선다(`StatusBar` 의 `fit`) -->
  <button
    type="button"
    class="round chat"
    bind:this={chat}
    data-signal="side-chat"
    title={chatTip}
    aria-label={chatTip}
    aria-haspopup="dialog"
    aria-expanded={overlay === "chat"}
    onclick={openChat}
    ><UiIcon name="chat" size={20} />{#if chatDot}<span class="chat-dot" data-chat-dot={chatDot}></span>{/if}</button
  >
</div>

{#if overlay === "picker"}<MobilePicker />{:else if overlay === "sheet"}<MobileSheet />{:else if overlay === "browse"}<MobileBrowse
  />{:else if overlay === "settings"}<MobileSettings />{:else if overlay === "alerts"}<MobileAlerts />{:else if overlay === "plans"}<MobilePlans />{:else if overlay === "chat"}<MobileChat />{/if}

<style>
  .mobile-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    min-width: 0;
    background: var(--glass-band, var(--bg-panel));
    border-bottom: 1px solid var(--border);
  }
  .pill {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 40px;
    padding: 0 var(--space-3) 0 var(--space-4);
    border: 0;
    border-radius: 999px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    overflow: hidden;
    white-space: nowrap;
  }
  .name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
  }
  .sub {
    flex: 0 10 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--t-xs);
    color: var(--fg-2);
  }
  .chip {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--m3-surface-container-highest);
    color: var(--fg-2);
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
    transition:
      background 160ms ease,
      color 160ms ease;
  }
  .chip.cross {
    background: var(--accent);
    color: var(--on-accent);
  }
  .tdot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--fg-2) 45%, transparent);
    transition: width 160ms ease;
  }
  .tdot.current {
    width: 14px;
    background: var(--fg-1);
  }
  .cross .tdot {
    background: color-mix(in srgb, var(--on-accent) 45%, transparent);
  }
  .cross .tdot.current {
    background: var(--on-accent);
  }
  .tdot[data-tile-dot="permission"],
  .tdot[data-tile-dot="finished"] {
    width: 8px;
    height: 8px;
  }
  .elsewhere {
    position: absolute;
    top: -2px;
    right: -2px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--m3-surface-container-high);
  }
  .tdot[data-tile-dot="permission"],
  .elsewhere[data-elsewhere="permission"] {
    background: var(--warn);
  }
  .tdot[data-tile-dot="finished"],
  .elsewhere[data-elsewhere="finished"] {
    background: var(--ok);
  }
  @media (prefers-reduced-motion: reduce) {
    .chip,
    .tdot {
      transition: none;
    }
  }
  .round.more {
    width: 40px;
  }
  .round {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    cursor: pointer;
  }
  .chat {
    position: relative;
  }
  .chat-dot {
    position: absolute;
    top: 9px;
    left: calc(50% + 5px);
    width: 8px;
    height: 8px;
    background: var(--accent);
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--m3-surface-container-high);
    pointer-events: none;
  }
  .chat-dot[data-chat-dot="permission"] {
    background: var(--warn);
  }
  .chat-dot[data-chat-dot="finished"] {
    background: var(--ok);
  }
  .pill:focus-visible,
  .round:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
