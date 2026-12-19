<script lang="ts">
  /**
   * 텔레메트리 팝오버 — 위는 읽는 칸(`ChatTileTelemetryReadout`)과 그 모양을 따른 MCP 줄, 아래는 압축. MCP 줄 · 압축은 맥락 값이 있을 때만이다.
   * 압축은 부르는 쪽이 한다(`runOnMenu` → 사람 op 하나 · 프로세스가 없으면 입력 칸에 넣기만). `oncompact` 를 넘기지 않으면 압축 줄이 없다(Antigravity 사이드 채팅).
   * 자동 압축 줄(− 값 +)은 입력 상자 깃발의 터치 · 키보드 길이다 — 누를 때마다 부르는 쪽이 넘긴다. `autoAt` 를 넘기지 않으면 없다(Antigravity).
   * MCP 줄은 누르면 MCP 상태 풍선(`ChatTileMcpPopover`, 같은 폭 · 오른쪽 정렬)으로 바꿔 연다(부르는 쪽) — 이 풍선은 CLI 에 묻지 않는다.
   */
  import { untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import type { ChatTileCompaction } from "$lib/chat-tile/chat-tile-api";
  import type { ContextView } from "$lib/chat-tile/chat-tile-context";
  import type { McpSummary } from "$lib/chat-tile/chat-tile-mcp";
  import type { SpeedView } from "$lib/chat-tile/chat-tile-speed";
  import ChatTileTelemetryReadout from "$lib/chat-tile/ChatTileTelemetryReadout.svelte";
  import type { SideChatStatus, TurnUsageWire } from "$lib/side-chat-api";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { compactAtValueText } from "$lib/chat-tile/chat-tile-text";
  import { stepCompactAt } from "$lib/pane/compact-flag";
  import type { ChatTileCli } from "$lib/session/spec";

  let {
    cli,
    view,
    speed = null,
    usage = null,
    last,
    source,
    status,
    canCompact,
    anchor,
    touch = false,
    mcp = null,
    autoAt = null,
    onautoat,
    oncompact,
    onmcp,
    onclose,
  }: {
    cli: ChatTileCli;
    view: ContextView | null;
    speed?: SpeedView | null;
    usage?: TurnUsageWire | null;
    last: ChatTileCompaction | null;
    source: string;
    status: SideChatStatus;
    canCompact: boolean;
    /** 입력 상자 윗변에 새긴 계기 글 */
    anchor: HTMLElement;
    touch?: boolean;
    /** `mcpSummary` — null 이면 줄이 없다 */
    mcp?: McpSummary | null;
    /** 자동 압축 기준 · 그 CLI 의 하한 · 모델 창 — null 이면 줄이 없다 */
    autoAt?: { at: number | null; min: number; window: number | null } | null;
    onautoat?: (at: number | null) => void;
    /** 없으면 [지금 압축] 칸을 보이지 않는다 */
    oncompact?: () => void;
    onmcp?: () => void;
    /** `back` = 칩으로 포커스를 돌린다 */
    onclose: (back: boolean) => void;
  } = $props();

  const EDGE = 8;
  const MAX_W = 260;
  let el = $state<HTMLElement | null>(null);
  let left = $state(0);
  let top = $state(0);
  let width = $state<number | null>(null);
  // 폰 화면 키보드가 오르내리면 높이만 바뀐다 — 그때는 닫지 않고 자리만 다시 잡는다(포커스가 옮겨 가며 키보드가 내려가도 열려 있게)
  let openWidth = 0;

  // Codex · Antigravity 는 프로세스가 없으면 압축할 것이 없다 — Claude 는 입력 칸에 넣어 사람이 보내게 한다
  const blocked = $derived(!canCompact ? t("pane.chatTile.ctx.busy") : cli !== "claude" && status === "stopped" ? t("pane.chatTile.ctx.notStarted") : null);

  const mcpValue = $derived(
    !mcp
      ? ""
      : mcp.connected > 0
        ? t("pane.chatTile.mcp.sum.connected", { n: mcp.connected })
        : mcp.connecting > 0
          ? t("pane.chatTile.mcp.sum.allConnecting", { n: mcp.connecting })
          : t("pane.chatTile.mcp.sum.none"),
  );
  const mcpDetail = $derived(
    !mcp
      ? ""
      : [
          mcp.failed.length === 0
            ? null
            : mcp.failed.length === 1
              ? t("pane.chatTile.mcp.sum.failedOne", { name: mcp.failed[0] })
              : t("pane.chatTile.mcp.sum.failedMore", { name: mcp.failed[0], n: mcp.failed.length - 1 }),
          mcp.needsLogin > 0 ? t("pane.chatTile.mcp.sum.needsLogin", { n: mcp.needsLogin }) : null,
          mcp.connected > 0 && mcp.connecting > 0 ? t("pane.chatTile.mcp.sum.connecting", { n: mcp.connecting }) : null,
        ]
          .filter((p) => p !== null)
          .join(" · "),
  );
  /** 경고색은 실패에만 — 로그인 필요는 늘 남는 상태라 흐린 글로만 */
  const mcpTone = $derived(!mcp ? "off" : mcp.failed.length > 0 ? "warn" : mcp.connected > 0 ? "ok" : "off");

  function place(): void {
    const node = el;
    if (!node) return;
    const r = anchor.getBoundingClientRect();
    const box = anchor.closest("[data-flip-composer] .wrap")?.getBoundingClientRect() ?? null;
    if (box) width = Math.min(MAX_W, box.width, window.innerWidth - 2 * EDGE);
    const w = box && width !== null ? width : node.offsetWidth;
    const h = node.offsetHeight;
    const start = box ? Math.max(box.left, box.right - w) : r.right - w;
    left = Math.max(EDGE, Math.min(start, window.innerWidth - EDGE - w));
    // 입력 칸 상자 위에 — 친 글을 덮지 않게
    // 앵커(윗변에 새긴 글)는 상자 위로 반쯤 나와 있다 — 그것도 덮지 않게
    const above = Math.min(box ? box.top : r.top, r.top) - 6 - h;
    top = above >= EDGE ? above : Math.min(r.bottom + 4, Math.max(EDGE, window.innerHeight - EDGE - h));
  }

  $effect(() => {
    const node = el;
    if (!node) return;
    return untrack(() => {
      place();
      const ro = new ResizeObserver(place);
      ro.observe(node);
      // 막힌 [지금 압축] 에는 포커스를 주지 않는다 — 포커스 말풍선이 이유를 가리지 않게(이유는 단추 밑 줄에 늘 보인다)
      const go = blocked === null ? node.querySelector<HTMLElement>("[data-chat-tile-compact]") : null;
      (go ?? node).focus({ preventScroll: true });
      return () => ro.disconnect();
    });
  });

  $effect(() => {
    const onDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (el?.contains(target) || anchor.contains(target)) return;
      onclose(false);
    };
    openWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== openWidth) onclose(false);
      else place();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onResize);
    };
  });

  const autoDown = $derived(autoAt ? stepCompactAt(autoAt.at, -1, autoAt.min) : null);
  const autoUp = $derived(autoAt ? stepCompactAt(autoAt.at, 1, autoAt.min) : null);

  function stepAuto(next: number | null): void {
    if (!autoAt || next === autoAt.at) return;
    onautoat?.(next);
  }

  function compact(): void {
    if (blocked !== null || !oncompact) return;
    oncompact();
  }

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      onclose(true);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="ctp menu-surface"
  class:touch
  role="dialog"
  aria-label={t(view ? "pane.chatTile.ctx.title" : "pane.chatTile.speed.title")}
  tabindex="-1"
  bind:this={el}
  style="left:{left}px;top:{top}px{width !== null ? `;width:${width}px;min-width:0;max-width:none` : ''}"
  onkeydown={onKey}
  data-chat-tile-context-popover={cli}
>
  <ChatTileTelemetryReadout {view} {speed} {usage} {source} {last} />
  {#if view && mcp && onmcp}
    <button type="button" class="ctp-mcp" data-chat-tile-context-mcp onclick={onmcp}>
      <span class="ctp-kv"
        ><span class="ctp-k">MCP</span><span class="ctp-v"
          ><span class="ctp-dot" data-tone={mcpTone} aria-hidden="true"></span><span data-chat-tile-context-mcp-value>{mcpValue}</span><span
            class="ctp-chev"
            aria-hidden="true"><UiIcon name="chevron" size={12} /></span
          ></span
        ></span
      >
      {#if mcpDetail}<span class="ctp-sub" data-chat-tile-context-mcp-detail>{mcpDetail}</span>{/if}
    </button>
  {/if}
  {#if (view && oncompact) || (autoAt && onautoat)}
    <div class="ctp-rule" aria-hidden="true"></div>
  {/if}
  {#if autoAt && onautoat}
    <div class="ctp-kv ctp-auto" data-compact-step-row>
      <span class="ctp-k">{t("pane.chatTile.ctx.autoAt")}</span>
      <span class="ctp-step">
        <button
          type="button"
          class="btn btn-ghost btn-sm ctp-step-btn"
          aria-label={t("pane.chatTile.ctx.autoAt.lower")}
          aria-disabled={autoDown === autoAt.at ? "true" : undefined}
          data-compact-step="down"
          onclick={() => stepAuto(autoDown)}><span aria-hidden="true">−</span></button
        >
        <span class="ctp-step-v" data-compact-step="value">{compactAtValueText(autoAt.at, autoAt.window)}</span>
        <button
          type="button"
          class="btn btn-ghost btn-sm ctp-step-btn"
          aria-label={t("pane.chatTile.ctx.autoAt.raise")}
          aria-disabled={autoUp === autoAt.at ? "true" : undefined}
          data-compact-step="up"
          onclick={() => stepAuto(autoUp)}><span aria-hidden="true">+</span></button
        >
      </span>
    </div>
  {/if}
  {#if view && oncompact}
    <!-- 이유는 단추 왼쪽 같은 줄 — 단추는 글 길이만큼 오른쪽 끝에 -->
    <div class="ctp-act">
      {#if blocked !== null}
        <span class="ctp-why" data-chat-tile-compact-blocked>{blocked}</span>
      {/if}
      <button
        type="button"
        class="btn btn-primary btn-sm ctp-go"
        aria-disabled={blocked === null ? undefined : "true"}
        title={blocked ?? t("pane.chatTile.ctx.autoNote")}
        data-chat-tile-compact
        onclick={compact}>{t("pane.chatTile.ctx.compact")}</button
      >
    </div>
  {/if}
</div>

<style>
  /* 테두리 없이(사람 결정) — 유리 재질 규칙(body 특이도)까지 덮는다 */
  .ctp,
  :global(:root[data-material="glass"] body) .ctp {
    border-color: transparent;
  }

  .ctp {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    width: max-content;
    min-width: 220px;
    max-width: min(260px, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
    padding: var(--space-2) 10px;
    transform-origin: bottom right;
    animation: ctp-in 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  .ctp-rule {
    flex: none;
    margin: 7px -10px;
    border-top: 1px solid var(--line);
  }

  .ctp-act {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
    min-width: 0;
  }

  .ctp-go {
    flex: none;
    height: 24px;
    padding: 0 10px;
    font-size: var(--t-xs);
  }

  .ctp.touch .ctp-go {
    height: 36px;
  }

  /* [지금 압축] 줄과 같은 높이 · 글 크기 */
  .ctp-auto {
    font-size: var(--t-xs);
    line-height: 1.35;
  }

  .ctp-auto + .ctp-act {
    margin-top: 6px;
  }

  .ctp-step {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    margin-left: auto;
  }

  .ctp-step-btn {
    width: 24px;
    padding: 0;
    font-size: var(--t-sm);
  }

  .ctp.touch .ctp-step-btn {
    width: 36px;
    height: 36px;
  }

  .ctp-step-v {
    min-width: 72px;
    text-align: center;
    font-weight: var(--fw-semibold);
    font-variant-numeric: tabular-nums;
    color: var(--fg-1);
    white-space: nowrap;
  }

  .ctp-why {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  /* 글 · 간격은 읽는 칸(`ChatTileTelemetryReadout` 의 `.ro-kv` · `.ro-sub`)과 같다 — 바깥 여백은 안쪽 여백만큼 뺀 값 */
  .ctp-mcp {
    display: flex;
    flex: none;
    flex-direction: column;
    margin: 6px -6px -2px;
    padding: 4px 6px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1.35;
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .ctp-mcp:hover {
    background: var(--control-ghost-hover);
  }

  .ctp-mcp:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .ctp.touch .ctp-mcp {
    justify-content: center;
    min-height: 40px;
  }

  .ctp-kv {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 16px;
  }

  .ctp-k {
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
  }

  .ctp-v {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
    white-space: nowrap;
  }

  .ctp-dot {
    flex: none;
    width: 7px;
    height: 7px;
    background: var(--fg-3);
    border-radius: 50%;
  }

  .ctp-dot[data-tone="ok"] {
    background: var(--ok);
  }

  .ctp-dot[data-tone="warn"] {
    background: var(--warn);
  }

  .ctp-sub {
    margin-top: 2px;
    font-size: 11px;
    line-height: 1.35;
    color: var(--fg-3);
    overflow-wrap: anywhere;
  }

  .ctp-chev {
    display: inline-flex;
    flex: none;
    color: var(--fg-3);
  }

  @keyframes ctp-in {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.97);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ctp {
      animation: none;
    }
  }
</style>
