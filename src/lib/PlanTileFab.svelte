<script module lang="ts">
  /** 타일마다 저절로 연 머리 작업안 — 모듈에 둔다: 대기가 비어 칩째 걷혔다 다시 서도 같은 작업안으로는 다시 열지 않게 */
  const autoOpened = new Map<string, string>();
</script>

<script lang="ts">
  /**
   * 터미널 AI 타일의 작업안 승인 대기 — 타일 몸 오른쪽 아래에 겹쳐 뜨는 동그란 칩 + 칩 위로 여는 카드(`PlanReviewCard`).
   * 타일 몸을 줄이지 않는다 — 작업안이 오가도 xterm 의 행 · 열이 그대로여야 TUI 가 다시 그려지지 않는다.
   * 머리 작업안이 새로 오면 카드가 저절로 한 번 열린다(`planAutoOpen` — 사용자 결정 12-11). 닫으면 다음 새 작업안까지 칩으로 있다.
   * 열려도 포커스는 터미널에 둔다(칩 · 카드 모두 `focus()` 없음 · `keepFocus`) · 가림막 아래에서는 아무것도 그리지 않는다(카드 머리말의 보안 규칙).
   * 펼친 카드는 이 타일에 포커스가 있을 때 `Ctrl+1` · `Ctrl+2` 를 받는다 — 타일 상자의 캡처에서 xterm 보다 먼저 잡아 터미널로 보내지 않는다.
   */
  import { untrack } from "svelte";
  import type { Operation } from "$lib/operations";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import { appEscapeLayerOpen } from "$lib/app/keys.svelte.js";
  import { cardHintController } from "$lib/chat-tile/chat-tile-card-keys";
  import { planAutoOpen, planCardTakesKeys } from "$lib/plan-tiles";
  import PlanReviewCard from "$lib/PlanReviewCard.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { paneId, ops, touch = false }: { paneId: string; ops: readonly Operation[]; touch?: boolean } = $props();

  let open = $state(false);
  const veiled = $derived(veilVisible());
  const count = $derived(ops.length);
  const label = $derived(t("app.review.tile.fab", { n: count }));
  const head = $derived(ops[0]?.operationId ?? null);

  $effect(() => {
    if (veiled) open = false;
  });

  $effect(() => {
    const r = planAutoOpen(autoOpened.get(paneId) ?? null, head, veiled);
    if (r.last !== null) autoOpened.set(paneId, r.last);
    if (r.open) open = true;
  });

  /** 고리는 처음 뜰 때와 수가 늘 때만 한 번 — 키가 바뀌면 고리 요소가 새로 서며 애니메이션이 다시 돈다 */
  let pulse = $state(0);
  let seen = 0;
  $effect(() => {
    const n = count;
    if (n > seen) untrack(() => pulse++);
    seen = n;
  });

  function keepFocus(ev: MouseEvent): void {
    if (ev.button === 0) ev.preventDefault();
  }

  const keys = $derived(planCardTakesKeys({ shown: open, veiled, touch, otherCard: false }));
  const keyBlocked = (ev: KeyboardEvent) => appEscapeLayerOpen(ev.target);

  let layerEl = $state<HTMLElement | null>(null);
  const tileOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-pane]");

  /** xterm 은 제 textarea 에서 키를 받는다 — 그보다 앞인 타일 상자의 캡처에 건다(받은 키는 `takeCardKey` 가 전파를 끊는다) */
  function listenTileKeys(card: HTMLElement, on: (ev: KeyboardEvent) => void): () => void {
    const tile = tileOf(card);
    if (!tile) return () => {};
    tile.addEventListener("keydown", on, true);
    return () => tile.removeEventListener("keydown", on, true);
  }

  /** 단추의 번호(`theme.css` 의 `data-card-keys-shown`) — 이 타일에 포커스가 있고 `Ctrl` 을 누르고 있는 동안만(채팅 타일 면과 같은 판) */
  let keysShown = $state(false);
  const hint = cardHintController((on) => (keysShown = on));
  $effect(() => {
    const tile = layerEl ? tileOf(layerEl) : null;
    if (!tile || touch) return;
    const down = (ev: KeyboardEvent) => hint.keydown(ev, keys && !keyBlocked(ev));
    const up = (ev: KeyboardEvent) => hint.keyup(ev);
    const out = (ev: FocusEvent) => {
      if (!(ev.relatedTarget instanceof Node && tile.contains(ev.relatedTarget))) hint.reset();
    };
    const off = () => hint.reset();
    const onVis = () => document.hidden && off();
    tile.addEventListener("keydown", down, true);
    tile.addEventListener("keyup", up, true);
    tile.addEventListener("focusout", out);
    window.addEventListener("blur", off);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      tile.removeEventListener("keydown", down, true);
      tile.removeEventListener("keyup", up, true);
      tile.removeEventListener("focusout", out);
      window.removeEventListener("blur", off);
      document.removeEventListener("visibilitychange", onVis);
      off();
    };
  });
  $effect(() => {
    if (!keys) hint.reset();
  });
</script>

{#if !veiled && count > 0}
  <div class="plan-layer" class:touch data-plan-tile data-card-keys-shown={keysShown || undefined} bind:this={layerEl}>
    {#if open}
      <div class="plan-pop" data-plan-tile-pop>
        <PlanReviewCard {ops} {touch} {keys} {keyBlocked} listenKeys={listenTileKeys} chevron={false} oncollapse={() => (open = false)} />
      </div>
    {/if}
    <button
      type="button"
      class="fab"
      class:on={open}
      title={label}
      aria-label={label}
      aria-expanded={open}
      data-plan-fab={ops[0]?.operationId}
      onmousedown={keepFocus}
      onclick={() => (open = !open)}
    >
      {#key pulse}<span class="ring" aria-hidden="true"></span>{/key}
      <UiIcon name="list-checks" size={touch ? 24 : 22} />
      <span class="badge" aria-hidden="true" data-plan-fab-count={count}>{count}</span>
    </button>
  </div>
{/if}

<style>
  /* 타일 몸 자리(머리줄 아래 — `--plan-layer-top` 은 `PaneHost`)를 덮는 층. 누름은 칩 · 카드만 받고 나머지는 터미널로 지나간다.
   * z-index 는 타일 상자 안에서만 뜻이 있다(`.tile-frame` 의 `isolation`) — 이웃 타일 · 팔레트 · 모달 위로 새지 않는다 */
  .plan-layer {
    --fab: 44px;
    --fab-inset: 16px;
    position: absolute;
    top: var(--plan-layer-top, 0);
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    pointer-events: none;
  }
  .plan-layer.touch {
    --fab: 48px;
  }

  /* 칩 위로 연다 — 오른쪽 끝을 칩에 맞추고 높이는 타일 안. 몸만 스크롤하고 단추 줄은 늘 보인다(`.pcard` 의 열 배치) */
  .plan-pop {
    position: absolute;
    top: var(--fab-inset);
    right: var(--fab-inset);
    bottom: calc(var(--fab-inset) + var(--fab) + 12px);
    width: min(430px, calc(100% - 2 * var(--fab-inset)));
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }
  .plan-pop > :global(.pcard) {
    flex: 0 1 auto;
    min-height: 0;
    pointer-events: auto;
    box-shadow: var(--shadow-raised);
  }

  .fab {
    position: absolute;
    right: var(--fab-inset);
    bottom: var(--fab-inset);
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--fab);
    height: var(--fab);
    padding: 0;
    /* 런처 독의 고른 단추(`--control-sel-*`)와 같은 색 짝 — 유리 테마의 반투명 판 대신 불투명 짝을 써 터미널 글자가 비치지 않게 */
    --fab-bg: var(--m3-secondary-container);
    --fab-fg: var(--m3-on-secondary-container);
    color: var(--fab-fg);
    background: var(--fab-bg);
    border: 0;
    border-radius: 50%;
    box-shadow: var(--shadow-raised);
    cursor: pointer;
    pointer-events: auto;
    transition: box-shadow 120ms ease;
  }
  .fab:hover {
    background: color-mix(in srgb, var(--fab-fg) var(--state-hover), var(--fab-bg));
  }
  .fab.on {
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--accent) 40%, transparent),
      var(--shadow-raised);
  }
  .fab:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 3px;
  }

  /* 런처 독 알림 배지(`Dock` 의 `.seg-badge.urgent`)와 같은 색 */
  .badge {
    position: absolute;
    top: -4px;
    right: -4px;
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

  .ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 2px solid var(--accent);
    opacity: 0;
    pointer-events: none;
    animation: fab-ring 900ms ease-out 1;
  }
  @keyframes fab-ring {
    0% {
      opacity: 0.8;
      transform: scale(1);
    }
    100% {
      opacity: 0;
      transform: scale(1.6);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ring {
      display: none;
    }
    .fab {
      transition: none;
    }
  }
</style>
