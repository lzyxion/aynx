<script lang="ts">
  /**
   * 백그라운드 작업 목록 풍선 — MCP 풍선과 같은 통로 · 모양. 줄 = 종류 · 설명 · (에이전트) 지금 하는 일 · 모델 · 토큰/도구 수 · 걸린 시간 ·
   * (지원 시) 중지 아이콘. 중지는 사람이 누른 줄 하나에 한 번 — 누른 줄은 목록에서 빠질 때까지 "멈추는 중" 으로 잠긴다(시한 뒤 풀림 · 부르는 쪽 상태).
   * 개별 중지가 없는 CLI(agy 등)는 `onstop` 을 비워 단추를 숨긴다. 목록이 비면 닫는다(부르는 쪽).
   */
  import { untrack } from "svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { formatElapsed, type BgRow } from "$lib/chat-tile/chat-tile-tasks";
  import { taskKindText, taskMetaText } from "$lib/chat-tile/chat-tile-text";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { modelEffortLabel } from "$lib/model-order";

  let {
    rows,
    error = null,
    anchor,
    bound = null,
    touch = false,
    onstop = undefined,
    onclose,
  }: {
    rows: readonly BgRow[];
    /** 중지의 거절 — 문구로 고른 것 */
    error?: string | null;
    anchor: HTMLElement;
    bound?: HTMLElement | null;
    touch?: boolean;
    /** 없으면 개별 작업 중지 단추를 숨긴다(agy 처럼 개별 중지 RPC 가 없는 CLI) */
    onstop?: (id: string) => void;
    /** `back` = 입력 칸으로 포커스를 돌린다 */
    onclose: (back: boolean) => void;
  } = $props();

  const EDGE = 8;
  const MAX_W = 420;
  const headId = `ct-bg-${Math.random().toString(36).slice(2, 10)}`;
  let el = $state<HTMLElement | null>(null);
  let left = $state(0);
  let top = $state(0);
  let width = $state<number | null>(null);
  let maxH = $state<number | null>(null);

  function place(): void {
    const node = el;
    if (!node) return;
    const r = anchor.getBoundingClientRect();
    const box = anchor.closest("[data-flip-composer] .wrap")?.getBoundingClientRect() ?? r;
    width = Math.min(MAX_W, Math.max(260, box.width * 0.6), window.innerWidth - 2 * EDGE);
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
      (node.querySelector<HTMLElement>("[data-chat-tile-bg-stop]:not([aria-disabled='true'])") ?? node).focus({ preventScroll: true });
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
    // 중지로 누른 줄이 목록에서 빠지면 포커스가 풍선 밖(본문)으로 떨어진다 — 그때의 Esc 도 닫기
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

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      onclose(true);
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
>
  <div class="head">
    <span class="title" id={headId}>{t("pane.chatTile.tasks.title", { n: rows.length })}</span>
  </div>
  {#if error}<div class="line err" role="alert" data-chat-tile-bg-error>{error}</div>{/if}
  {#if rows.length === 0}
    <div class="line quiet" data-chat-tile-bg-empty>{t("pane.chatTile.tasks.empty")}</div>
  {:else}
    <ul class="rows" data-chat-tile-bg-rows>
      {#each rows as r (r.id)}
        <li class="row" class:stopping={r.stopping} data-chat-tile-bg-row={r.id} data-kind={r.kind}>
          <span class="ring"><BusyRing size={10} ring={10} /></span>
          <div class="txt">
            <div class="r1">
              <span class="kind">{taskKindText(r.kind)}</span><span class="sep" aria-hidden="true">·</span><span class="desc" title={r.description}>{r.description}</span>
            </div>
            {#if r.activity || r.meta || r.model}
              <!-- 좁으면 지금 하는 일이 먼저 말줄임된다 · 모델 · 수치와 그 앞 점은 좁은 풍선에서 숨는다 -->
              <div class="r2" class:only-num={!r.activity}>
                {#if r.activity}<span class="act" title={r.activity} data-chat-tile-bg-activity>{r.activity}</span>{/if}
                {#if r.model || r.meta}<span class="num"
                    >{#if r.activity}<span class="sep" aria-hidden="true">·</span>{/if}{#if r.model}<span
                        title={r.model.effort ? `${r.model.name} · ${r.model.effort}` : r.model.name}
                        data-chat-tile-bg-model>{modelEffortLabel(r.model.name, r.model.effort)}</span
                      >{/if}{#if r.model && r.meta}<span class="sep" aria-hidden="true">·</span>{/if}{#if r.meta}<span
                        data-chat-tile-bg-meta={r.meta.kind}>{taskMetaText(r.meta)}</span
                      >{/if}</span
                  >{/if}
              </div>
            {/if}
          </div>
          {#if r.elapsed !== null}<span class="time" data-chat-tile-bg-time>{formatElapsed(r.elapsed)}</span>{/if}
          {#if onstop}
            {@const label = r.stopping ? t("pane.chatTile.tasks.stopping") : t("pane.chatTile.tasks.stopTitle")}
            <button
              type="button"
              class="btn btn-ghost btn-sm stop"
              aria-disabled={r.stopping ? "true" : undefined}
              title={label}
              aria-label={label}
              data-chat-tile-bg-stop={r.id}
              onclick={() => {
                if (!r.stopping) onstop(r.id);
              }}><UiIcon name="stop" size={16} filled /></button
            >
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .bgp {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
    max-width: calc(100vw - 16px);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    overflow: hidden;
  }

  .head {
    flex: none;
    display: flex;
    align-items: center;
  }

  .title {
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-3);
  }

  .line {
    flex: none;
    font-size: var(--t-xs);
    overflow-wrap: anywhere;
  }

  .line.quiet {
    color: var(--fg-3);
  }

  .line.err {
    color: var(--err);
  }

  /* 풍선은 fixed 에 폭을 스크립트가 정한다 — 그 폭을 따르는 목록을 컨테이너로 */
  .rows {
    container: bg-rows / inline-size;
    flex: 0 1 auto;
    min-height: 0;
    margin: 0;
    padding: 0 var(--space-1) 0 0;
    list-style: none;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
  }

  .row {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 6px 0;
    border-top: 1px solid var(--line);
  }

  .row:first-child {
    border-top: none;
  }

  .row.stopping .txt,
  .row.stopping .time {
    opacity: 0.55;
  }

  .ring {
    flex: none;
    display: inline-flex;
    color: var(--fg-2);
  }

  .txt {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .r1 {
    display: flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
    font-size: var(--t-sm);
  }

  .kind {
    flex: none;
    font-weight: var(--fw-semibold);
  }

  .sep {
    flex: none;
    color: var(--fg-3);
  }

  .desc,
  .act {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .r2 {
    display: flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .num {
    flex: none;
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  /* 풍선 약 320px 아래(목록 안쪽 폭 = 풍선 - 26px) — 모델 · 수치를 접는다 */
  @container bg-rows (max-width: 293px) {
    .r2.only-num,
    .num {
      display: none;
    }
  }

  .time {
    flex: none;
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  .stop {
    flex: none;
    width: 24px;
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
</style>
