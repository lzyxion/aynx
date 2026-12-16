<script lang="ts">
  /**
   * MCP 서버 상태 풍선 — 읽기만. 줄은 이름 · 상태 · 인증 낱말 · 도구 수 · Aynx 표뿐이다(값 · URL · 오류 글은 받지도 그리지도 않는다).
   * CLI 에 묻는 것은 여는 쪽(연 때 한 번 · [새로 고침])뿐 — 열려 있는 동안 스스로 다시 묻지 않는다. 켜기 · 끄기 · 로그인 단추는 짓지 않는다.
   */
  import { untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import type { ChatTileMcpStatus } from "$lib/chat-tile/chat-tile-api";
  import { mcpAskKey, mcpAuthKey, mcpNeedsLogin, mcpRowIdle, mcpRowsSorted, mcpStateKey, type McpAsk } from "$lib/chat-tile/chat-tile-mcp";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { ChatTileCli } from "$lib/session/spec";

  let {
    cli,
    status,
    ask,
    error = null,
    notStarted = false,
    anchor,
    bound = null,
    touch = false,
    loginHint = true,
    onrefresh,
    onsettings,
    onclose,
  }: {
    cli: ChatTileCli;
    status: ChatTileMcpStatus | null;
    ask: McpAsk | null;
    /** 읽기 op 의 거절 — 문구로 고른 것 */
    error?: string | null;
    /** CLI 를 한 번도 띄우지 않아 아는 것이 없다 — 빈 목록 대신 "첫 메시지 뒤에 보인다" */
    notStarted?: boolean;
    /** 입력 칸 상자(또는 그 안의 칩) — 그 위에 선다 */
    anchor: HTMLElement;
    /** 위 끝을 이 상자(타일 몸) 안에 — 탭 띠 · 옆 타일을 덮지 않게 */
    bound?: HTMLElement | null;
    touch?: boolean;
    /** 로그인이 필요한 줄 밑의 "터미널 모양으로" 안내 — 터미널 모양이 없는 사이드 채팅은 끈다 */
    loginHint?: boolean;
    onrefresh: () => void;
    /** 주면 바닥에 [MCP 설정 열기](사이드 채팅) */
    onsettings?: () => void;
    /** `back` = 입력 칸으로 포커스를 돌린다 */
    onclose: (back: boolean) => void;
  } = $props();

  const EDGE = 8;
  const MAX_W = 260;
  const MAX_H = 340;
  const headId = `ct-mcp-${Math.random().toString(36).slice(2, 10)}`;
  let el = $state<HTMLElement | null>(null);
  let left = $state(0);
  let top = $state(0);
  let width = $state<number | null>(null);
  let maxH = $state<number | null>(null);

  const rows = $derived(mcpRowsSorted(status?.servers ?? []));
  const asking = $derived(ask === "asking" || ask === "slow");
  const fresh = $derived(notStarted && (status?.servers.length ?? 0) === 0);
  const dimKey = $derived(fresh ? null : mcpAskKey(ask, status?.stale ?? false));
  /** 빨리 끝나도 한 바퀴는 채운 뒤 바퀴 끝에서 멈춘다(LocationBar · DocToolbar · BranchGraph 와 같은 규칙) */
  let spinning = $state(false);
  $effect(() => {
    if (asking) spinning = true;
  });

  function place(): void {
    const node = el;
    if (!node) return;
    const r = anchor.getBoundingClientRect();
    const box = anchor.closest("[data-flip-composer] .wrap")?.getBoundingClientRect() ?? r;
    width = Math.min(MAX_W, window.innerWidth - 2 * EDGE);
    const w = width;
    // 우측 컨텍스트 · 속도 칩 팝오버와 같은 자리(입력 칸 상자 오른쪽 끝)에 맞춰 전환되듯 띄운다
    left = Math.max(EDGE, Math.min(box.right - w, window.innerWidth - EDGE - w));
    // 입력 칸 상자 위에 — 친 글을 덮지 않게. 앵커(윗변에 새긴 계기 글)도 덮지 않게
    const anchorTop = Math.min(box.top, r.top);
    const ceil = Math.max(EDGE, bound?.getBoundingClientRect().top ?? EDGE);
    const room = anchorTop - 12 - ceil;
    const below = window.innerHeight - EDGE - (r.bottom + 4);
    if (room >= 160 || room >= below) {
      maxH = Math.min(MAX_H, Math.max(120, room));
      const h = Math.min(node.scrollHeight, maxH);
      top = Math.max(ceil, anchorTop - 12 - h);
    } else {
      maxH = Math.min(MAX_H, Math.max(120, below));
      top = r.bottom + 4;
    }
  }

  $effect(() => {
    const node = el;
    if (!node) return;
    return untrack(() => {
      place();
      const ro = new ResizeObserver(place);
      ro.observe(node);
      const list = node.querySelector("[data-chat-tile-mcp-rows]");
      if (list) ro.observe(list);
      node.focus({ preventScroll: true });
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
    const onResize = () => onclose(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onResize);
    };
  });

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      onclose(true);
      return;
    }
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) ev.stopPropagation();
  }

  function refresh(): void {
    if (asking) return;
    spinning = true;
    onrefresh();
  }

  /** 상태 점의 색 무리 */
  function tone(state: string): string {
    if (state === "connected") return "ok";
    if (state === "needsAuth" || state === "failed") return "warn";
    if (state === "connecting") return "run";
    return "off";
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="mcp menu-surface"
  class:touch
  role="dialog"
  aria-labelledby={headId}
  tabindex="-1"
  bind:this={el}
  style="left:{left}px;top:{top}px{width !== null ? `;width:${width}px` : ''}{maxH !== null ? `;max-height:${maxH}px` : ''}"
  onkeydown={onKey}
  data-chat-tile-mcp-popover={cli}
  data-ask={ask ?? "idle"}
>
  <div class="head">
    <UiIcon name="mcp" size={14} />
    <span class="title" id={headId}>{t("pane.chatTile.mcp.title")}</span>
    <button
      type="button"
      class="refresh"
      class:spinning
      aria-label={t("pane.chatTile.mcp.refresh")}
      title={t("pane.chatTile.mcp.refresh")}
      aria-busy={asking}
      aria-disabled={asking ? "true" : undefined}
      data-chat-tile-mcp-refresh
      onclick={refresh}
      onanimationiteration={() => {
        if (!asking) spinning = false;
      }}><UiIcon name="refresh" size={13} /></button
    >
  </div>
  {#if asking}
    <div class="line quiet" role="status" data-chat-tile-mcp-asking>
      <BusyRing size={12} /><span>{t(ask === "slow" ? "pane.chatTile.mcp.slow" : "pane.chatTile.mcp.asking")}</span>
    </div>
  {:else if dimKey}
    <div class="line" class:quiet={ask !== "failed"} class:err={ask === "failed"} role="status" data-chat-tile-mcp-dim={ask ?? "stale"}>{t(dimKey)}</div>
  {/if}
  {#if error}<div class="line err" role="alert" data-chat-tile-mcp-error>{error}</div>{/if}
  {#if rows.length === 0}
    {#if fresh}<div class="line quiet" data-chat-tile-mcp-empty="not-started">{t("pane.chatTile.mcp.notStarted")}</div>
    {:else if !asking}<div class="line quiet" data-chat-tile-mcp-empty>{t("pane.chatTile.mcp.empty")}</div>{/if}
  {:else}
    <ul class="rows" data-chat-tile-mcp-rows>
      {#each rows as r (r.name)}
        {@const auth = mcpAuthKey(r.auth)}
        {@const stateText = t(mcpStateKey(r.state))}
        {@const toolsText = r.tools !== null ? t("pane.chatTile.mcp.tools", { n: r.tools }) : null}
        {@const loginText = loginHint && mcpNeedsLogin(r) ? t("pane.chatTile.mcp.loginTerminal") : null}
        {@const rowTip = [r.name, stateText, auth ? t(auth) : null, toolsText, loginText].filter(Boolean).join(" · ")}
        <li class="row" class:idle={mcpRowIdle(r)} data-chat-tile-mcp-row={r.name} data-state={r.state} title={rowTip}>
          <div class="r1">
            {#if r.state === "connecting"}
              <span class="dot-spin"><BusyRing size={10} /></span>
            {:else}
              <span class="dot" data-tone={tone(r.state)} aria-hidden="true"></span>
            {/if}
            <span class="name">{r.name}</span>
            {#if r.aynx}<span class="tag" data-chat-tile-mcp-tag="aynx">{t("pane.chatTile.mcp.tag.aynx")}</span>{/if}
            {#if r.picked}<span class="tag" data-chat-tile-mcp-tag="picked">{t("pane.chatTile.mcp.tag.picked")}</span>{/if}
            <span class="meta">
              <span
                class="state"
                class:sr-only={r.state === "connected"}
                data-tone={tone(r.state)}
                data-chat-tile-mcp-state={r.state}>{stateText}</span
              >
              {#if toolsText}
                <span
                  class="tools"
                  class:sr-only={r.state !== "connected" && r.tools === 0}
                  data-chat-tile-mcp-tools={r.tools}>{toolsText}</span
                >
              {/if}
            </span>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  {#if onsettings}
    <button type="button" class="btn btn-ghost btn-sm settings" data-chat-tile-mcp-settings onclick={onsettings}
      ><UiIcon name="settings" size={13} />{t("app.chatDock.mcp.settings")}</button
    >
  {/if}
</div>

<style>
  .mcp {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    max-width: calc(100vw - 16px);
    padding: 6px;
    overflow: hidden;
    transform-origin: bottom right;
    animation: mcp-in 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  .head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 2px 2px 6px;
    color: var(--fg-2);
  }

  .title {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-3);
  }

  .refresh {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    color: var(--fg-3);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .refresh:hover:not([aria-disabled="true"]) {
    background: var(--surface-hover);
    color: var(--fg-1);
  }

  .refresh:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .refresh[aria-disabled="true"] {
    cursor: default;
  }

  /* 도는 동안은 흐리지 않는다 — 눌러서 돌고 있다는 것이 곧 응답이다 */
  .refresh.spinning {
    opacity: 1;
  }

  .refresh.spinning :global(svg) {
    animation: mcp-spin 0.9s linear infinite;
  }

  .mcp.touch .refresh {
    width: 36px;
    height: 36px;
  }

  .line {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--t-xs);
    overflow-wrap: anywhere;
  }

  .line.quiet {
    color: var(--fg-3);
  }

  .line.err {
    color: var(--err);
  }

  .rows {
    flex: 0 1 auto;
    min-height: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .row {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px 6px;
    border-radius: var(--radius-sm);
  }

  .row:hover {
    background: var(--surface-hover);
  }

  .row.idle {
    opacity: 0.5;
  }

  .r1 {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--fg-3);
  }

  .dot[data-tone="ok"] {
    background: var(--ok);
  }

  .dot[data-tone="warn"] {
    background: var(--warn);
  }

  .dot[data-tone="off"] {
    opacity: 0.5;
  }

  .dot-spin {
    flex: none;
    display: inline-flex;
    color: var(--fg-2);
  }

  .name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--t-sm);
  }

  .tag {
    flex: none;
    padding: 1px 5px;
    font-size: 10px;
    line-height: 1.3;
    color: var(--fg-3);
    background: var(--m3-surface-container-high);
    border-radius: 999px;
    white-space: nowrap;
  }

  .meta {
    flex: none;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: var(--fg-3);
    white-space: nowrap;
  }

  .state[data-tone="warn"] {
    color: var(--warn);
  }

  .state[data-tone="ok"] {
    color: var(--ok);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .settings {
    flex: none;
    align-self: flex-start;
    gap: 4px;
  }

  .mcp.touch .settings {
    min-height: 40px;
  }

  @keyframes mcp-in {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.97);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @keyframes mcp-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* 돌지 않으니 바퀴 끝 이벤트도 없다 — 흐림은 `spinning` 이 아니라 `aria-busy` 를 따른다 */
  @media (prefers-reduced-motion: reduce) {
    .mcp,
    .refresh.spinning :global(svg) {
      animation: none;
    }

    .refresh[aria-busy="true"] :global(svg) {
      opacity: 0.45;
    }
  }
</style>
