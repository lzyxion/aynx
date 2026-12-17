<script lang="ts">
  /**
   * 백그라운드 작업 칩 — 글자 없이 겹친 동그라미(에이전트 무리 · 구분선 · 셸 무리). 살아 있는 작업이 하나라도 있을 때만 선다(부르는 쪽이 판정).
   * 호버하면 칩 바로 위로 작업마다 같은 너비의 알약이 떠오른다(칩의 브라우저 툴팁은 두지 않는다 — 알약과 겹친다). 터치(원격 창 · 폰)는 호버가 없어 칩 누름이 펼침이다.
   * 알약을 누르면 그 작업, 칩을 누르면 첫 작업의 상세 카드(부르는 쪽 · `open`). 카드가 열려 있는 동안은 알약을 띄우지 않는다.
   * 칩과 알약 상자는 맞닿아 있어 닫힘은 미루지 않는다(같은 이동의 leave → enter 만 건넌다).
   * 알약 상자는 작업이 있는 동안 늘 DOM 에 두고 `show` 만 바꾼다 — 접힐 때도 전환이 돌게.
   */
  import { onDestroy } from "svelte";
  import ChatTileBgLogo from "$lib/chat-tile/ChatTileBgLogo.svelte";
  import { bgStack, formatElapsed, type BgRow } from "$lib/chat-tile/chat-tile-tasks";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { modelEffortLabel } from "$lib/model-order";
  import type { ChatTileCli } from "$lib/session/spec";

  let {
    rows,
    cli,
    open,
    touch = false,
    bound = null,
    ontoggle,
    onpick,
  }: {
    rows: readonly BgRow[];
    cli: ChatTileCli;
    open: boolean;
    touch?: boolean;
    bound?: HTMLElement | null;
    /** 칩 누름 — 첫 작업의 상세 카드를 열거나 닫는다 */
    ontoggle: (el: HTMLElement) => void;
    /** 알약 누름 — 그 작업의 상세 카드 */
    onpick: (id: string, el: HTMLElement) => void;
  } = $props();

  const EDGE = 8;
  const CLOSE_DELAY_MS = 0;
  /** 알약 테두리 · 포커스 고리가 스크롤 상자에 잘리지 않게 둔 안쪽 여백 */
  const PAD = 8;
  /** 칩 바로 위 — 입력 칸 글 위에 겹쳐 뜬다 */
  const GAP = 6;
  /** 접힌 알약이 내려가 있는 거리(CSS translateY) — 아래 여백에 더해 넘침 · 스크롤 막대가 생기지 않게 */
  const LIFT = 10;

  let btn = $state<HTMLButtonElement | null>(null);
  let fanEl = $state<HTMLElement | null>(null);
  let fan = $state(false);
  let left = $state(0);
  let bottom = $state(0);
  let maxH = $state<number | null>(null);
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  const stack = $derived(bgStack(rows));
  const both = $derived(stack.agents.total > 0 && stack.shells.total > 0);
  const shown = $derived(fan && !open && rows.length > 0);

  function cancelClose(): void {
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
  }

  function closeSoon(): void {
    cancelClose();
    closeTimer = setTimeout(() => {
      closeTimer = null;
      fan = false;
    }, CLOSE_DELAY_MS);
  }

  function place(): void {
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const ceil = Math.max(EDGE, bound?.getBoundingClientRect().top ?? EDGE);
    left = Math.max(0, Math.min(r.left, window.innerWidth - EDGE - 200) - PAD);
    bottom = window.innerHeight - (r.top - GAP) - PAD - LIFT;
    maxH = Math.max(60, r.top - GAP - ceil) + 2 * PAD + LIFT;
  }

  function showFan(): void {
    cancelClose();
    if (open || fan) return;
    place();
    fan = true;
  }

  function onEnter(ev: PointerEvent): void {
    if (touch || ev.pointerType === "touch") return;
    showFan();
  }

  function onLeave(ev: PointerEvent): void {
    if (touch || ev.pointerType === "touch") return;
    closeSoon();
  }

  $effect(() => {
    if (open) {
      cancelClose();
      fan = false;
    }
  });

  // 터치의 펼침은 바깥을 누르면 접는다
  $effect(() => {
    if (!shown || !touch) return;
    const onDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (fanEl?.contains(target) || btn?.contains(target)) return;
      fan = false;
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  });

  onDestroy(cancelClose);

  function title(r: BgRow): string {
    return r.kind === "agent" ? r.description : (r.command ?? r.description);
  }

  function meta(r: BgRow): string {
    const time = r.elapsed !== null ? formatElapsed(r.elapsed) : null;
    const model = r.kind === "agent" && r.model ? modelEffortLabel(r.model.name, r.model.effort) : null;
    return [model, time].filter((x): x is string => !!x).join(" · ");
  }
</script>

<button
  type="button"
  class="bgc"
  class:on={open}
  class:spread={shown}
  class:touch
  bind:this={btn}
  data-chat-tile-bg-chip={rows.length}
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-label={t("pane.chatTile.tasks.chipTitle", { n: rows.length })}
  onpointerenter={onEnter}
  onpointerleave={onLeave}
  onclick={(ev) => {
    if (touch) {
      if (fan) fan = false;
      else showFan();
      return;
    }
    cancelClose();
    fan = false;
    ontoggle(ev.currentTarget);
  }}
>
  {#each [stack.agents, stack.shells] as g, gi (gi)}
    {#if g.total > 0}
      {#if gi === 1 && both}<span class="gsep" aria-hidden="true"></span>{/if}
      <span class="group" data-chat-tile-bg-group={gi === 0 ? "agent" : "shell"}>
        {#each g.shown as r, i (r.id)}
          <span class="slot" class:lead={i === 0} data-chat-tile-bg-av={r.id}><ChatTileBgLogo kind={r.kind} command={r.command} {cli} agentCli={r.cli} size={20} /></span>
        {/each}
        {#if g.more > 0}<span class="more" data-chat-tile-bg-more>+{g.more}</span>{/if}
        <span class="count" data-chat-tile-bg-count>{g.total}</span>
      </span>
    {/if}
  {/each}
</button>

{#if rows.length > 0}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fan"
    class:show={shown}
    inert={!shown}
    aria-hidden={!shown}
    data-float={shown ? "" : undefined}
    data-chat-tile-bg-fan={shown ? rows.length : undefined}
    bind:this={fanEl}
    style="left:{left}px;bottom:{bottom}px{maxH !== null ? `;max-height:${maxH}px` : ''}"
    onpointerenter={onEnter}
    onpointerleave={onLeave}
  >
    {#each rows as r, i (r.id)}
      <button
        type="button"
        class="pill"
        class:touch
        style:--i={rows.length - 1 - i}
        data-chat-tile-bg-pill={r.id}
        data-kind={r.kind}
        onclick={() => {
          cancelClose();
          fan = false;
          if (btn) onpick(r.id, btn);
        }}
      >
        <ChatTileBgLogo kind={r.kind} command={r.command} {cli} agentCli={r.cli} size={20} />
        <span class="d">{title(r)}</span>
        {#if meta(r)}<span class="m">{meta(r)}</span>{/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  /* 권한 모드 칩(`ChatTileModeChip`)과 같은 판 */
  .bgc {
    position: relative;
    flex: 0 0 auto;
    height: 26px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 7px 0 4px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    white-space: nowrap;
    color: var(--fg-2);
    background: var(--control-tile-bg);
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .bgc:hover {
    color: var(--fg-1);
    background: var(--control-tile-bg-hover);
  }

  .bgc.on {
    box-shadow: 0 0 0 1px var(--line);
  }

  .bgc:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .bgc.touch::after {
    content: "";
    position: absolute;
    inset: -10px -3px;
  }

  .group {
    display: inline-flex;
    align-items: center;
  }

  .slot {
    display: inline-flex;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--surface-raised-solid);
    transition: margin-left 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  .slot + .slot {
    margin-left: -6px;
  }

  .bgc.spread .slot + .slot {
    margin-left: 2px;
  }

  .more,
  .count {
    margin-left: 3px;
    font-variant-numeric: tabular-nums;
  }

  .count {
    display: none;
  }

  .gsep {
    width: 1px;
    height: 12px;
    background: var(--line-strong);
  }

  /* 좁은 타일 — 무리마다 맨 앞 하나 + 숫자(가장 가까운 너비 컨테이너 = 타일 잎) */
  @container (max-width: 560px) {
    .slot:not(.lead),
    .more {
      display: none;
    }

    .count {
      display: inline;
    }
  }

  .fan {
    position: fixed;
    z-index: 41;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    max-width: min(296px, calc(100vw - 8px));
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 8px 8px 18px; /* PAD · 아래는 PAD + LIFT */
    pointer-events: none;
    visibility: hidden;
    transition: visibility 0s linear 0.22s;
  }

  .fan.show {
    pointer-events: auto;
    visibility: visible;
    transition-delay: 0s;
  }

  .pill {
    flex: none;
    min-width: 0;
    height: 30px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 11px 0 5px;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    color: var(--fg-1);
    white-space: nowrap;
    background: var(--surface-raised-solid); /* 입력 칸 글 위에 겹쳐 뜬다 — 비치지 않게 */
    border: 1px solid transparent;
    border-radius: 999px;
    cursor: pointer;
    opacity: 0;
    transform: translateY(10px) scale(0.9);
    transform-origin: left bottom;
    transition:
      opacity 0.18s,
      transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  /* 칩에 가까운 것부터 차례로 — 접힐 때는 지연 없이 함께 가라앉는다 */
  .fan.show .pill {
    opacity: 1;
    transform: none;
    transition-delay: calc(var(--i) * 30ms);
  }

  .pill:hover {
    background: var(--surface-hover);
    border-color: var(--line-faint);
  }

  .pill:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .pill.touch {
    height: 40px;
  }

  .d {
    flex: 1 1 auto;
    min-width: 0;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m {
    flex: none;
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-reduced-motion: reduce) {
    .slot {
      transition: none;
    }

    .fan,
    .pill {
      transition: none;
    }
  }
</style>
