<script lang="ts">
  /**
   * 백그라운드 작업 상세 카드 — 입력 칸 위(MCP 풍선과 같은 통로 · 자리). 머리 = 로고 · 제목 · 회색 둘째 줄 · [중지], 그 아래 동그라미 줄로
   * 다른 작업을 고른다(←/→). 몸은 에이전트면 이 창이 본 단계 기록(부르는 쪽 `steps`), 셸이면 출력 꼬리.
   * - 셸 출력은 카드가 그 셸을 보이는 동안만 1초 간격으로 묻는다 — 답이 온 뒤에 다음을 건다(겹쳐 돌지 않게). 닫거나 다른 작업을 고르면 멈춘다.
   *   사람이 위로 올려 읽는 동안은 맨 아래를 따라가지 않는다.
   * - 중지는 사람이 누른 작업 하나에 한 번 — 목록에서 빠질 때까지 "멈추는 중" 으로 잠긴다(부르는 쪽 상태). `onstop` 이 없으면(agy) 단추를 숨긴다.
   * - 목록이 비면 닫는다(부르는 쪽). 고른 작업이 빠지면 첫 작업으로 옮겨 간다.
   */
  import { untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import ChatTileBgLogo from "$lib/chat-tile/ChatTileBgLogo.svelte";
  import { formatElapsed, type BgRow, type TaskStep } from "$lib/chat-tile/chat-tile-tasks";
  import { taskMetaText, taskOutputNote } from "$lib/chat-tile/chat-tile-text";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { modelEffortLabel } from "$lib/model-order";
  import type { ChatTileCli } from "$lib/session/spec";

  let {
    rows,
    cli,
    pick = null,
    steps = [],
    error = null,
    anchor,
    bound = null,
    touch = false,
    onstop = undefined,
    onpick,
    readOutput = undefined,
    onclose,
  }: {
    rows: readonly BgRow[];
    cli: ChatTileCli;
    /** 고른 작업 — 없거나 목록에 없으면 첫 작업 */
    pick?: string | null;
    /** 고른 에이전트의 단계 기록 */
    steps?: readonly TaskStep[];
    /** 중지의 거절 — 문구로 고른 것 */
    error?: string | null;
    anchor: HTMLElement;
    bound?: HTMLElement | null;
    touch?: boolean;
    /** 없으면 개별 작업 중지 단추를 숨긴다(agy 처럼 개별 중지 RPC 가 없는 CLI) */
    onstop?: (id: string) => void;
    onpick: (id: string) => void;
    /** 셸 출력 꼬리 읽기 한 번 — 거절은 던진다(`[no-output]` · `[no-such-task]` · `[unsupported]` …) */
    readOutput?: (id: string) => Promise<{ text: string; more: boolean }>;
    /** `back` = 입력 칸으로 포커스를 돌린다 */
    onclose: (back: boolean) => void;
  } = $props();

  const EDGE = 8;
  const MAX_W = 420;
  const POLL_MS = 1000;
  const headId = `ct-bg-${Math.random().toString(36).slice(2, 10)}`;
  let el = $state<HTMLElement | null>(null);
  let tabsEl = $state<HTMLElement | null>(null);
  let bodyEl = $state<HTMLElement | null>(null);
  let left = $state(0);
  let top = $state(0);
  let width = $state<number | null>(null);
  let maxH = $state<number | null>(null);

  const row = $derived(rows.find((r) => r.id === pick) ?? rows[0] ?? null);
  const agent = $derived(row?.kind === "agent");
  /** 출력 꼬리를 읽는 셸 — 에이전트로 그리는 AI CLI 셸(`row.cli`)도 셸이다 */
  const shellId = $derived(row && (row.kind !== "agent" || row.cli) ? row.id : null);

  function titleOf(r: BgRow): string {
    return r.kind === "agent" ? r.description : (r.command ?? r.description);
  }

  const sub = $derived.by(() => {
    if (!row) return "";
    const time = row.elapsed !== null ? formatElapsed(row.elapsed) : null;
    if (row.kind === "agent") {
      const model = row.model ? modelEffortLabel(row.model.name, row.model.effort) : null;
      const tokens = row.tokens ? taskMetaText({ kind: "tokens", n: row.tokens }) : null;
      return [model, tokens, time].filter((x): x is string => !!x).join(" · ");
    }
    // 명령을 모르면(옛 서버) 제목이 설명이다 — 같은 글을 두 번 보이지 않는다
    const desc = row.command && row.description && row.description !== row.command ? row.description : null;
    return [desc, time].filter((x): x is string => !!x).join(" · ");
  });

  /** 단계 기록 — 이 창이 아직 쌓지 못했으면 지금 하는 일 하나 */
  const shownSteps = $derived<readonly TaskStep[]>(steps.length > 0 ? steps : row?.activity ? [{ ms: row.elapsed, text: row.activity }] : []);

  // ── 셸 출력 꼬리 ──

  let out = $state<{ text: string; more: boolean } | null>(null);
  let outNote = $state<string | null>(null);
  /** 맨 아래를 따라간다 — 사람이 위로 올리면 멈춘다 */
  let follow = true;

  $effect(() => {
    const id = shellId;
    const read = readOutput;
    if (!id || !read) return;
    return untrack(() => {
      let alive = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      out = null;
      outNote = null;
      follow = true;
      const tick = async () => {
        let again = true;
        try {
          const got = await read(id);
          if (!alive) return;
          if (got.text === "") outNote = t("pane.chatTile.tasks.out.none");
          else {
            out = got;
            outNote = null;
          }
        } catch (e) {
          if (!alive) return;
          const note = taskOutputNote(e);
          outNote = note.text;
          again = note.again;
        }
        if (alive && again) timer = setTimeout(tick, POLL_MS);
      };
      void tick();
      return () => {
        alive = false;
        if (timer !== null) clearTimeout(timer);
      };
    });
  });

  // 새 글 · 새 단계가 붙으면 맨 아래로(따라가는 중일 때만)
  $effect(() => {
    void out;
    void shownSteps.length;
    const node = bodyEl;
    if (node && follow) node.scrollTop = node.scrollHeight;
  });

  $effect(() => {
    void row?.id;
    follow = true;
  });

  function onBodyScroll(): void {
    const node = bodyEl;
    if (node) follow = node.scrollHeight - node.scrollTop - node.clientHeight < 8;
  }

  // ── 자리 · 닫기 ──

  function place(): void {
    const node = el;
    if (!node) return;
    const r = anchor.getBoundingClientRect();
    const box = anchor.closest("[data-flip-composer] .wrap")?.getBoundingClientRect() ?? r;
    width = Math.min(MAX_W, Math.max(300, box.width * 0.6), window.innerWidth - 2 * EDGE);
    const w = width;
    left = Math.max(EDGE, Math.min(r.left, window.innerWidth - EDGE - w));
    // 입력 칸 상자 위에 — 친 글을 덮지 않게
    const ceil = Math.max(EDGE, bound?.getBoundingClientRect().top ?? EDGE);
    const room = box.top - 4 - ceil;
    const below = window.innerHeight - EDGE - (r.bottom + 4);
    if (room >= 140 || room >= below) {
      maxH = Math.max(120, room);
      const h = Math.min(node.scrollHeight, maxH);
      top = Math.max(ceil, box.top - 4 - h);
    } else {
      maxH = Math.max(120, below);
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
      (tabsEl?.querySelector<HTMLElement>("[aria-selected='true']") ?? node).focus({ preventScroll: true });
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
    // 중지로 고른 작업이 목록에서 빠지면 포커스가 카드 밖(본문)으로 떨어진다 — 그때의 Esc 도 닫기
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented) return;
      const a = document.activeElement;
      if (a && a !== document.body && !el?.contains(a)) return;
      ev.preventDefault();
      onclose(true);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onEsc);
    };
  });

  function pickAt(step: number): void {
    if (!row || rows.length < 2) return;
    const i = rows.findIndex((r) => r.id === row.id);
    const next = rows[(i + step + rows.length) % rows.length];
    onpick(next.id);
    void Promise.resolve().then(() => tabsEl?.querySelector<HTMLElement>(`[data-chat-tile-bg-row="${CSS.escape(next.id)}"]`)?.focus({ preventScroll: true }));
  }

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      onclose(true);
      return;
    }
    if ((ev.key === "ArrowLeft" || ev.key === "ArrowRight") && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopPropagation();
      pickAt(ev.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) ev.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="bgp menu-surface"
  class:touch
  role="dialog"
  aria-labelledby={headId}
  tabindex="-1"
  bind:this={el}
  style="left:{left}px;top:{top}px{width !== null ? `;width:${width}px` : ''}{maxH !== null ? `;max-height:${maxH}px` : ''}"
  onkeydown={onKey}
  data-chat-tile-bg-popover={rows.length}
  data-chat-tile-bg-pick={row?.id}
  data-kind={row?.kind}
>
  {#if row}
    <div class="head" class:stopping={row.stopping}>
      <ChatTileBgLogo kind={row.kind} command={row.command} {cli} agentCli={row.cli} size={28} />
      <div class="txt">
        <div class="title" id={headId} title={titleOf(row)} data-chat-tile-bg-title>{titleOf(row)}</div>
        {#if sub}<div class="sub" data-chat-tile-bg-sub>{sub}</div>{/if}
      </div>
      {#if onstop}
        {@const label = row.stopping ? t("pane.chatTile.tasks.stopping") : t("pane.chatTile.tasks.stopTitle")}
        {@const id = row.id}
        <button
          type="button"
          class="btn btn-ghost btn-sm stop"
          aria-disabled={row.stopping ? "true" : undefined}
          title={label}
          aria-label={label}
          data-chat-tile-bg-stop={id}
          onclick={() => {
            if (!row?.stopping) onstop(id);
          }}><UiIcon name="stop" size={16} filled /></button
        >
      {/if}
    </div>
    {#if error}<div class="line err" role="alert" data-chat-tile-bg-error>{error}</div>{/if}
    {#if rows.length > 1}
      <div class="tabs" role="tablist" aria-label={t("pane.chatTile.tasks.list")} bind:this={tabsEl}>
        {#each rows as r (r.id)}
          {@const on = r.id === row.id}
          <button
            type="button"
            class="tab"
            class:on
            role="tab"
            aria-selected={on}
            tabindex={on ? 0 : -1}
            aria-label={titleOf(r)}
            title={titleOf(r)}
            data-chat-tile-bg-row={r.id}
            data-kind={r.kind}
            onclick={() => onpick(r.id)}><ChatTileBgLogo kind={r.kind} command={r.command} {cli} agentCli={r.cli} size={24} /></button
          >
        {/each}
      </div>
    {/if}
    {#if row.cli && row.command}<div class="line quiet cmd" title={row.command} data-chat-tile-bg-cmd>{row.command}</div>{/if}
    {#if agent && !row.cli}
      {#if shownSteps.length > 0}
        <ol class="body steps" data-chat-tile-bg-steps bind:this={bodyEl} onscroll={onBodyScroll}>
          {#each shownSteps as s, i (i)}
            <li class="step" class:now={i === shownSteps.length - 1}>
              <span class="tm">{s.ms !== null ? formatElapsed(s.ms) : ""}</span><span class="tx">{s.text}</span>
            </li>
          {/each}
        </ol>
      {/if}
    {:else if out}
      <!-- 사람이 고르고 복사할 수 있게 그냥 글 상자 -->
      <pre class="body out" data-chat-tile-bg-out bind:this={bodyEl} onscroll={onBodyScroll}>{#if out.more}<span class="dim">…</span>
{/if}{out.text}</pre>
      {#if outNote}<div class="line quiet" data-chat-tile-bg-note>{outNote}</div>{/if}
    {:else if outNote}
      <div class="line quiet" data-chat-tile-bg-note>{outNote}</div>
    {/if}
  {/if}
</div>

<style>
  /* 테두리 없이(사람 결정) — 유리 재질 규칙(body 특이도)까지 덮는다 */
  .bgp,
  :global(:root[data-material="glass"] body) .bgp {
    border-color: transparent;
  }

  .bgp {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: calc(100vw - 16px);
    padding: 0;
    overflow: hidden;
  }

  .head {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 10px 8px 8px 12px;
  }

  .head.stopping .txt {
    opacity: 0.55;
  }

  .txt {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .title {
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    font-size: var(--t-xs);
    color: var(--fg-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .stop {
    flex: none;
    width: 28px;
    padding: 0;
  }

  .stop[aria-disabled="true"] {
    opacity: 0.4;
    cursor: default;
  }

  .bgp.touch .stop {
    width: 40px;
    min-height: 40px;
  }

  .tabs {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 0 10px 8px;
  }

  .tab {
    display: inline-grid;
    place-items: center;
    padding: 3px;
    background: none;
    border: none;
    border-radius: 50%;
    opacity: 0.6;
    cursor: pointer;
  }

  .tab:hover {
    opacity: 1;
  }

  .tab.on {
    opacity: 1;
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .tab:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .bgp.touch .tab {
    padding: 8px;
  }

  .line {
    flex: none;
    padding: 0 12px 8px;
    font-size: var(--t-xs);
    overflow-wrap: anywhere;
  }

  .line.quiet {
    color: var(--fg-3);
  }

  /* 원래 명령은 한 줄 — 전체는 툴팁 */
  .line.cmd {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .line.err {
    color: var(--err);
  }

  .body {
    flex: 0 1 auto;
    min-height: 0;
    max-height: 180px;
    margin: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    border-top: 1px solid var(--line-faint);
  }

  .steps {
    list-style: none;
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .step {
    display: flex;
    gap: var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .step .tm {
    flex: none;
    width: 52px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .step .tx {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .step.now {
    color: var(--fg-1);
  }

  .step.now .tm::before {
    content: "●";
    margin-right: 4px;
    color: var(--accent);
  }

  .out {
    padding: 8px 12px;
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    line-height: 1.5;
    color: var(--fg-2);
    background: var(--surface-field-solid);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }

  .out .dim {
    color: var(--fg-3);
  }
</style>
