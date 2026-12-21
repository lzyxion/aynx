<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import type { Dot } from "$lib/chat/chat-presentation";
  import TalkSurface from "$lib/chat/talk/TalkSurface.svelte";
  import { roomsHeadDot } from "$lib/app/side-chat-rooms.svelte.js";
  import PlansView from "$lib/PlansView.svelte";
  import { pendingCount } from "$lib/app/pending-plans.svelte.js";
  import {
    chatDockOpen,
    chatDockPinned,
    chatDockSection,
    chatDockWidth,
    closeChatDock,
    openChatDock,
    restoreChatDockWidth,
    setChatDockAvailable,
    setChatDockPinned,
    setChatDockSection,
    setChatDockWidth,
  } from "$lib/app/chat-dock.svelte.js";
  import { dockSides } from "$lib/dock";
  import { createEdgeHover } from "$lib/chrome/edge-dock";
  import { displayCombo, effectiveCombo } from "$lib/keybindings";
  import { settings } from "$lib/settings.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { anyModalOpen, appEscapeLayerOpen } from "$lib/app/keys.svelte.js";
  import { chatDockEsc } from "$lib/chat/side-chat-esc";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import { handheld, mobileLayout } from "$lib/app/mobile.svelte.js";
  import { shortcutTitle } from "$lib/status-items";

  // 숨김은 `transform` 만이다 — `{#if}` 로 걷지도 `display:none` 으로 끄지도 않는다. 닫힌 동안은 창 끝 밖으로 밀려 있고 `inert` 다.
  // 두 몸통(채팅 · 작업안)은 함께 마운트된 채 갈래가 아닌 쪽만 숨는다 — 갈래를 오가도 지금 턴 · 펼친 명령 · 위험 카드의 확인 상태가 남는다.
  // 고정(pin)이면 Esc · 바깥 누르기 둘 다 닫지 않는다.

  let dockEl = $state<HTMLElement | null>(null);
  let bodyEl = $state<HTMLElement | null>(null);

  const open = $derived(chatDockOpen());
  const pinned = $derived(chatDockPinned());
  const side = $derived(dockSides(settings.dockLayout).chat);

  onMount(() => {
    restoreChatDockWidth();
    setChatDockAvailable(true);
    window.addEventListener("pointerdown", onOutsidePointerDown, true);
    const offEdge = edgeHover.attach();
    return () => {
      setChatDockAvailable(false);
      window.removeEventListener("pointerdown", onOutsidePointerDown, true);
      offEdge();
    };
  });

  const headDot = $derived<Dot>(roomsHeadDot());

  function dotLabel(d: Dot): string {
    if (d === "running") return t("app.chatDock.running");
    if (d === "permission") return t("app.chatDock.permission");
    if (d === "finished") return t("app.chatDock.unseen");
    return "";
  }

  /** 작업안은 첫 대기 카드 자신에 포커스한다 — [승인] 단추에 두면 Enter 한 번에 승인된다 */
  async function focusHome(): Promise<void> {
    await tick();
    const el =
      section === "plans"
        ? (plansEl?.querySelector<HTMLElement>("[data-plan-pending]") ??
          plansEl?.querySelector<HTMLElement>("[data-plans-body]") ??
          null)
        : (bodyEl?.querySelector<HTMLElement>("textarea[data-flip-input], .talk input[type=search]") ?? null);
    (el ?? dockEl)?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------------
  // 가장자리 호버로 열기
  // ---------------------------------------------------------------------------

  const edgeHover = createEdgeHover({
    side: () => side,
    blocked: () => chatDockOpen() || anyModalOpen() || veilVisible() || mobileLayout(),
    open: () => openChatDock(),
    previewPanel: () => chatDockOpen() && !chatDockPinned() ? dockEl : null,
    closePreview: () => closeChatDock(),
  });

  $effect(() => {
    void side;
    edgeHover.forgetStrip();
  });

  $effect(() => {
    const bar = document.querySelector(".titlebar");
    if (!bar) return;
    const ro = new ResizeObserver(edgeHover.forgetStrip);
    ro.observe(bar);
    return () => ro.disconnect();
  });

  /** 띠를 한 번 벗어나야 다시 센다 — 커서 아래에서 닫힌 독이 도로 열리지 않게 */
  $effect(() => {
    void open;
    untrack(() => edgeHover.afterClose());
  });

  $effect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => void focusHome());
    return () => cancelAnimationFrame(raf);
  });

  // ---------------------------------------------------------------------------
  // 닫기 — 바깥 누르기 · Esc (고정이면 둘 다 아니다)
  // ---------------------------------------------------------------------------

  /** 런처 독의 `FLOATING` 과 같은 목록 */
  const FLOATING = ".overlay, .modal, .menu, .menu-backdrop, [role='dialog'], [role='menu']";

  function onOutsidePointerDown(ev: PointerEvent): void {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    if (!chatDockOpen() || chatDockPinned()) return;
    if (dockEl?.contains(target)) return;
    if (target.closest(FLOATING)) return;
    if (target.closest("[data-chrome-toggle]")) return;
    if (anyModalOpen()) return;
    closeChatDock(false); // 누른 곳이 곧 갈 곳이다
  }

  let composeEndAt: number | null = null;
  function onKeydown(ev: KeyboardEvent): void {
    const now = Date.now();
    const act = chatDockEsc(ev, {
      now,
      composeEndAt,
      running: false,
      appLayer: appEscapeLayerOpen(ev.target),
      stopAt: null,
      pinned,
    });
    if (act === "pass") return;
    ev.preventDefault();
    ev.stopPropagation();
    if (act === "close") closeChatDock();
  }

  // ---------------------------------------------------------------------------
  // 폭 손잡이
  // ---------------------------------------------------------------------------

  const width = $derived(chatDockWidth());
  let resizing = $state(false);

  function onResizeDown(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    ev.preventDefault();
    resizing = true;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
  }

  function onResizeMove(ev: PointerEvent): void {
    if (!resizing || !dockEl) return;
    const rect = dockEl.getBoundingClientRect();
    setChatDockWidth(side === "right" ? rect.right - ev.clientX : ev.clientX - rect.left);
  }

  function onResizeUp(ev: PointerEvent): void {
    if (!resizing) return;
    resizing = false;
    (ev.currentTarget as HTMLElement).releasePointerCapture(ev.pointerId);
    setChatDockWidth(width, true);
  }

  const closeTitle = $derived.by(() => {
    const combo = effectiveCombo("open-chat-dock", settings.current.keybindings);
    return shortcutTitle(t("app.actions.close"), combo ? displayCombo(combo) : null);
  });

  // ---------------------------------------------------------------------------
  // 갈래 [채팅 | 작업안]
  // ---------------------------------------------------------------------------

  const section = $derived(chatDockSection());
  const plansWaiting = $derived(pendingCount());
  let plansEl = $state<HTMLElement | null>(null);

  /** 몸통은 둘 다 마운트된 채 `hidden` 만 바뀌므로 CSS 전환 대신 Web Animations 로 한 번 돌린다 */
  let shownSection: "chat" | "plans" | null = null;
  $effect(() => {
    const now = section;
    const prev = shownSection;
    shownSection = now;
    if (prev === null || prev === now || !untrack(() => open)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dx = now === "plans" ? 24 : -24;
    const opts: KeyframeAnimationOptions = { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
    const body = now === "plans" ? plansEl : bodyEl;
    body?.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: "none" }], opts);
  });

  /** 포커스가 독 안이었을 때만 옮긴다 — 숨는 몸통 안의 포커스는 `<body>` 로 떨어지므로 `<body>` 도 독 안으로 본다 */
  let focusedSection: "chat" | "plans" | null = null;
  $effect(() => {
    const now = section;
    const prev = focusedSection;
    focusedSection = now;
    if (prev === null || prev === now || !untrack(() => open)) return;
    const active = document.activeElement;
    if (active && active !== document.body && !dockEl?.contains(active)) return;
    void focusHome();
  });

  function pickSection(next: "chat" | "plans"): void {
    setChatDockSection(next);
    void focusHome();
  }
</script>

{#snippet dot(d: Dot)}
  {#if d}<span class="dot" data-dot={d} title={dotLabel(d)} aria-label={dotLabel(d)}></span>{/if}
{/snippet}

<div
  class="chat-dock edge-dock glass-mid"
  class:open
  class:pinned
  class:resizing
  style:--chat-dock-px="{width}px"
  data-chat-dock
  data-dock-side={side}
  data-float
  role="presentation"
  aria-label={t("app.chatDock.aria")}
  inert={!open}
  tabindex="-1"
  bind:this={dockEl}
  onkeydown={onKeydown}
  oncompositionend={() => (composeEndAt = Date.now())}
>
  <div class="top" data-chat-dock-top>
    <span aria-hidden="true"></span>
    <div class="sections" role="group" aria-label={t("app.chatDock.section.aria")} data-chat-dock-sections>
      <span class="sec-thumb" data-section={section} aria-hidden="true"></span>
      <button
        type="button"
        class="sec"
        class:on={section === "chat"}
        aria-pressed={section === "chat"}
        data-dock-section="chat"
        title={t("app.chatDock.section.chat")}
        aria-label={t("app.chatDock.section.chat")}
        onclick={() => pickSection("chat")}
        ><UiIcon name="ai" size={18} />{@render dot(headDot)}</button
      >
      <button
        type="button"
        class="sec"
        class:on={section === "plans"}
        aria-pressed={section === "plans"}
        data-dock-section="plans"
        title={t("app.chatDock.section.plans")}
        aria-label={plansWaiting > 0
          ? t("app.chatDock.section.plansPending", { n: plansWaiting })
          : t("app.chatDock.section.plans")}
        onclick={() => pickSection("plans")}
        ><UiIcon name="list-checks" size={18} />{#if plansWaiting > 0}<span class="sec-badge" aria-hidden="true"
            >{plansWaiting}</span
          >{/if}</button
      >
    </div>
    <div class="top-btns">
      <button
        type="button"
        class="head-btn"
        class:on={pinned}
        data-chat-dock-pin
        aria-pressed={pinned}
        title={pinned ? t("app.chatDock.unpin") : t("app.chatDock.pin")}
        aria-label={pinned ? t("app.chatDock.unpin") : t("app.chatDock.pin")}
        onclick={() => setChatDockPinned(!pinned)}
        ><UiIcon name={pinned ? "pin-off" : "pin"} size={18} /></button
      >
      <button
        type="button"
        class="head-btn"
        data-chat-dock-close
        title={closeTitle}
        aria-label={t("app.actions.close")}
        onclick={() => closeChatDock()}
        ><UiIcon name="close" size={18} /></button
      >
    </div>
  </div>

  <div class="chat-body" data-chat-dock-body hidden={section !== "chat"} bind:this={bodyEl}>
    <TalkSurface visible={open && section === "chat"} phone={handheld()} />
  </div>

  <div class="plans-body" data-chat-dock-plans hidden={section !== "plans"} bind:this={plansEl}>
    <PlansView visible={open && section === "plans"} exitSide={side} />
  </div>

  <div
    class="grip"
    role="separator"
    aria-orientation="vertical"
    aria-label={t("app.dock.resize.aria")}
    data-chat-dock-grip
    onpointerdown={onResizeDown}
    onpointermove={onResizeMove}
    onpointerup={onResizeUp}
    onpointercancel={onResizeUp}
  ></div>
</div>

<style>
  /* DOM 에서 런처 독(과 설정 모달)보다 앞에 놓여 설정 모달 · 그 배경막이 이 독을 덮는다 */
  .chat-dock {
    --chat-dock-w: min(var(--chat-dock-px, 380px), calc(100% - 2 * var(--gap)));
    position: absolute;
    top: var(--gap);
    /* `--dock-reserve` = 고정한 하단 독 자리(`+page` 의 `.body`) — 타일 영역과 같은 선에서 끝난다 */
    bottom: calc(var(--gap) + var(--dock-inset-bottom, 0px) + var(--dock-reserve, 0px));
    left: calc(var(--gap) + var(--dock-inset-left, 0px));
    z-index: 100;
    box-sizing: border-box;
    width: var(--chat-dock-w);
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--glass-mid, var(--surface-raised-solid));
    border: 1px solid transparent;
    border-radius: var(--radius-surface);
    box-shadow: var(--shadow-raised);
    overflow: hidden;
    /* 숨김은 이 이동뿐이다(`display` 는 늘 flex). 열리면 `transform: none` — 남기면 안쪽 `position: fixed` 메뉴의 기준 상자가 독으로 바뀐다 */
    transform: translateX(var(--edge-dock-off));
    transition: transform var(--edge-dock-dur) var(--edge-dock-ease);
  }

  .chat-dock[data-dock-side="right"] {
    left: auto;
    right: calc(var(--gap) + var(--dock-inset-right, 0px));
  }

  .chat-dock.open {
    transform: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .chat-dock {
      transition: none;
    }
  }

  .chat-dock:focus {
    outline: none;
  }

  .top {
    flex: 0 0 auto;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
    align-items: center;
    margin: 6px 0 2px;
  }

  .top-btns {
    display: flex;
    justify-content: flex-end;
    gap: 2px;
    padding-right: var(--space-2);
  }

  .sections {
    position: relative;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px;
    box-sizing: border-box;
    padding: 3px;
    background: var(--m3-surface-container-low);
    border-radius: 999px;
  }

  .sec-thumb {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    width: calc((100% - 6px - 2px) / 2);
    background: var(--control-sel-bg);
    border-radius: 999px;
    transition: transform 280ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  .sec-thumb[data-section="plans"] {
    transform: translateX(calc(100% + 2px));
  }

  @media (prefers-reduced-motion: reduce) {
    .sec-thumb {
      transition: none;
    }
  }

  .sec {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 32px;
    padding: 0;
    color: var(--control-fg);
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .sec:not(.on):hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  /* 고른 칸의 면은 `.sec-thumb` 가 깐다 — 단추는 글자색만 */
  .sec.on {
    color: var(--control-sel-fg);
  }

  .sec:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .sec-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    box-sizing: border-box;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--on-accent);
    background: var(--accent);
    border-radius: 999px;
  }

  .plans-body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .plans-body[hidden],
  .chat-body[hidden] {
    display: none;
  }

  .head-btn {
    flex: 0 0 auto;
    width: 36px;
    height: 36px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--control-fg);
    background: transparent;
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  .head-btn:hover:not(:disabled) {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .head-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .head-btn.on {
    color: var(--accent);
  }

  .head-btn:focus-visible {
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

  .chat-body {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--glass-inner, transparent);
  }

  .grip {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 3;
    width: 6px;
    cursor: ew-resize;
    touch-action: none; /* 포인터 캡처가 스크롤 제스처에 뺏기지 않게 */
  }

  .grip:hover,
  .chat-dock.resizing .grip {
    background: var(--line-strong);
  }

  .chat-dock[data-dock-side="right"] .grip {
    left: 0;
    right: auto;
  }

  .chat-dock.resizing {
    user-select: none;
  }
</style>
