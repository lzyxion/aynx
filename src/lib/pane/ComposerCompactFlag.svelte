<script lang="ts">
  /**
   * 입력 상자 윗변 게이지에 선 자동 압축 기준 깃발(`ChatComposer` 의 `compactFlag`) — 깃대 발이 게이지 길(`path`)의 그 % 자리다.
   * 평소에는 없다. 마우스가 상자 위면 흐리게(치기 시작하면 마우스가 다시 움직일 때까지 숨김) · 기준 10%p 밑까지 오면 마우스 없이도 진하게 · 깃발 호버 · 끌기는 강조색 + 말풍선.
   * 끌기는 놓을 때 한 번만 `oncommit` 한다 · Esc 는 끌기를 버린다(채팅 타일의 Esc 정지까지 가지 않게 창 캡처에서 먹는다).
   * 말풍선은 앱 툴팁(`title`)이 끌기를 따라가지 못해 같은 토큰으로 따로 그린다 — 깃발에 `title` 을 달지 않는다(둘이 겹친다).
   */
  import { compactAtNear, defaultFlagX, pctOfX, snapCompactAt, type ComposerCompactFlag } from "$lib/pane/compact-flag";

  let {
    flag,
    path,
    w,
    h,
    startX,
    endX,
    wrap,
    input,
  }: {
    flag: ComposerCompactFlag;
    /** 게이지와 같은 길 */
    path: string;
    w: number;
    h: number;
    /** 곧은 윗변의 시작(모서리 곡선 끝) · 끝(새긴 글 왼쪽) */
    startX: number;
    endX: number;
    wrap: HTMLElement;
    input: HTMLTextAreaElement | null;
  } = $props();

  let svgEl = $state<SVGSVGElement | null>(null);
  let pathEl = $state<SVGPathElement | null>(null);
  /** DOM 의 `d` 가 바뀐 뒤에 잰다 — 그리기 중에 재면 지난 길을 읽는다 */
  let measured = $state<{ d: string; total: number } | null>(null);
  $effect(() => {
    const d = path;
    const p = pathEl;
    measured = p ? { d, total: p.getTotalLength() } : null;
  });
  const total = $derived(measured?.total ?? 0);

  /** undefined = 끄는 중 아님 */
  let dragAt = $state<number | null | undefined>(undefined);
  const dragging = $derived(dragAt !== undefined);
  const shown = $derived(dragging ? (dragAt ?? null) : flag.at);
  const canDrag = $derived(!!flag.oncommit);

  const foot = $derived.by((): { x: number; y: number } | null => {
    const p = pathEl;
    if (!p || !measured || total <= 0) return null;
    if (shown === null) return { x: defaultFlagX(endX, total), y: p.getPointAtLength(total).y };
    const pt = p.getPointAtLength((Math.min(100, shown) / 100) * total);
    // 모서리 곡선에 앉으면 깃대가 기운다 — 곧은 변 시작으로
    return pt.x < startX ? { x: startX, y: p.getPointAtLength(total).y } : { x: pt.x, y: pt.y };
  });

  // ── 보이는 때 ──
  let over = $state(false);
  let typed = $state(false);
  let onFlag = $state(false);
  let lastPt = { x: Number.NaN, y: Number.NaN };

  $effect(() => {
    const el = wrap;
    const fine = (ev: PointerEvent) => ev.pointerType === "mouse" || ev.pointerType === "pen";
    const enter = (ev: PointerEvent) => {
      if (!fine(ev)) return;
      over = true;
      lastPt = { x: ev.screenX, y: ev.screenY };
    };
    // 글이 늘어 상자가 커질 때 오는 가짜 이동에는 다시 보이지 않게 — 자리가 바뀐 이동만 본다
    const move = (ev: PointerEvent) => {
      if (!fine(ev)) return;
      over = true;
      if (ev.screenX === lastPt.x && ev.screenY === lastPt.y) return;
      lastPt = { x: ev.screenX, y: ev.screenY };
      typed = false;
    };
    const leave = () => (over = false);
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  });

  $effect(() => {
    const el = input;
    if (!el) return;
    const typing = () => (typed = true);
    el.addEventListener("input", typing);
    return () => el.removeEventListener("input", typing);
  });

  const near = $derived(compactAtNear(shown, flag.used));
  const active = $derived(dragging || onFlag);
  const look = $derived<"active" | "solid" | "faint" | null>(
    active ? "active" : near ? "solid" : canDrag && over && !typed ? "faint" : null,
  );

  // ── 끌기 ──
  let dragId: number | null = null;
  let grab = 0;
  let downX = 0;
  let moved = false;

  function xOf(ev: PointerEvent): number {
    const r = svgEl?.getBoundingClientRect();
    return r ? ev.clientX - r.left - grab : 0;
  }

  function onDown(ev: PointerEvent): void {
    if (!canDrag || ev.button !== 0 || ev.pointerType === "touch" || !foot) return;
    // 상자의 mousedown(빈 자리 = 글 칸 포커스)까지 가지 않는다
    ev.preventDefault();
    (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
    dragId = ev.pointerId;
    const r = svgEl?.getBoundingClientRect();
    grab = r ? ev.clientX - r.left - foot.x : 0;
    downX = ev.clientX;
    moved = false;
    dragAt = flag.at;
    window.addEventListener("keydown", onEsc, true);
  }

  function onMove(ev: PointerEvent): void {
    if (ev.pointerId !== dragId) return;
    if (!moved && Math.abs(ev.clientX - downX) < 2) return;
    moved = true;
    dragAt = snapCompactAt(pctOfX(xOf(ev), startX, endX, total), flag.min);
  }

  function end(commit: boolean): void {
    const v = dragAt;
    dragId = null;
    dragAt = undefined;
    window.removeEventListener("keydown", onEsc, true);
    if (commit && moved && v !== undefined && v !== flag.at) flag.oncommit?.(v);
  }

  function onUp(ev: PointerEvent): void {
    if (ev.pointerId !== dragId) return;
    end(true);
  }

  function onLost(ev: PointerEvent): void {
    if (ev.pointerId === dragId) end(false);
  }

  function onEsc(ev: KeyboardEvent): void {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    end(false);
  }

  $effect(() => () => window.removeEventListener("keydown", onEsc, true));

  // ── 말풍선 ──
  let tipEl = $state<HTMLDivElement | null>(null);
  let tipPos = $state<{ left: number; top: number } | null>(null);
  const EDGE = 8;
  const tipText = $derived(active ? flag.tip(shown) : null);

  $effect(() => {
    const f = foot;
    const svg = svgEl;
    void tipText;
    if (!active || !f || !svg) {
      tipPos = null;
      return;
    }
    const r = svg.getBoundingClientRect();
    const half = (tipEl?.offsetWidth ?? 0) / 2;
    const cx = r.left + f.x;
    tipPos = { left: Math.max(EDGE + half, Math.min(window.innerWidth - EDGE - half, cx)), top: r.top + f.y - 22 };
  });
</script>

<svg class="flag" bind:this={svgEl} width={w} height={h} aria-hidden="true">
  <path class="measure" d={path} bind:this={pathEl} />
  {#if look && foot}
    <g class="mark" class:grab={canDrag} data-compact-flag={look} data-compact-at={shown ?? "default"} transform="translate({foot.x} {foot.y})">
      <line x1="0" y1="-15" x2="0" y2="0" />
      <path d="M0 -15 L9 -11.8 L0 -8.6 Z" />
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <rect
        class="hit"
        x="-8"
        y="-22"
        width="22"
        height="26"
        onpointerenter={(ev) => (onFlag = canDrag && ev.pointerType !== "touch")}
        onpointerleave={() => (onFlag = false)}
        onpointerdown={onDown}
        onpointermove={onMove}
        onpointerup={onUp}
        onpointercancel={onLost}
        onlostpointercapture={onLost}
      />
    </g>
  {/if}
</svg>
{#if tipText !== null}
  <div class="tip" class:on={tipPos !== null} bind:this={tipEl} style:left="{tipPos?.left ?? 0}px" style:top="{tipPos?.top ?? 0}px" aria-hidden="true" data-float data-compact-tip>
    {tipText}
  </div>
{/if}

<style>
  /* 상자 윤곽(`.shape`)과 같은 자리 · 크기 — 누르기는 깃발 둘레만 받는다 */
  .flag {
    position: absolute;
    left: -1px;
    top: -1px;
    overflow: visible;
    pointer-events: none;
  }

  .measure {
    fill: none;
    stroke: none;
  }

  .mark {
    color: var(--fg-2);
    transition: opacity 120ms ease;
  }

  .mark line,
  .mark path {
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .mark path {
    fill: currentColor;
  }

  .mark[data-compact-flag="faint"] {
    opacity: 0.45;
  }

  /* 속 빈 깃발 — 상자 바탕으로 채운다 */
  .mark[data-compact-flag="faint"] path {
    fill: var(--surface-field);
  }

  .mark[data-compact-flag="active"] {
    color: var(--accent);
  }

  .hit {
    fill: transparent;
    pointer-events: all;
  }

  .mark.grab .hit {
    cursor: ew-resize;
  }

  /* 앱 툴팁(`Tooltip.svelte`)과 같은 반전 판 */
  .tip {
    position: fixed;
    z-index: 130;
    box-sizing: border-box;
    padding: 7px 9px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1.45;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--tip-fg);
    background: var(--tip-bg);
    border-radius: var(--radius-sm);
    transform: translate(-50%, -100%);
    pointer-events: none;
    opacity: 0;
  }

  .tip.on {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .mark {
      transition: none;
    }
  }
</style>
