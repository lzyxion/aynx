<script lang="ts">
  /**
   * 작업안 승인 대기 한 줄 띠 — 접힌 채팅 타일 카드(`chat-tile/ChatTilePlanReview`).
   * 승인 단추는 없다 — "명령 전문이 보이는 자리에서만 승인" 이라 펼쳐야 단추가 선다. 제목은 알림과 같은 한 줄(`headlineOf`)뿐 명령 전문은 싣지 않는다.
   * [보기]도 포커스를 가져오지 않는다(누르는 동안 `preventDefault`) — 입력 칸의 포커스가 그대로 남는다.
   */
  import type { Operation } from "$lib/operations";
  import { planStripModel } from "$lib/plan-tiles";
  import { windowTargetLookup } from "$lib/console/window-rows";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { ops, ontoggle, touch = false }: { ops: readonly Operation[]; ontoggle: () => void; touch?: boolean } = $props();

  const TICK_MS = 30_000;
  let now = $state(Date.now());
  $effect(() => {
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), TICK_MS);
    return () => clearInterval(id);
  });

  const lookup = $derived(windowTargetLookup(t));
  const m = $derived(planStripModel(ops, now, (x) => lookup.get(x)?.label));

  const parts = $derived.by(() => {
    if (!m) return [];
    const out: string[] = [];
    if (m.targets.length > 0) {
      out.push(m.targets.join(" · ") + (m.moreTargets > 0 ? ` ${t("app.review.tile.more", { n: m.moreTargets })}` : ""));
    }
    if (m.minutes !== null) out.push(m.minutes <= 0 ? t("app.review.expires.soon") : t("app.review.tile.minutes", { n: m.minutes }));
    return out;
  });

  function keepFocus(ev: MouseEvent): void {
    if (ev.button === 0) ev.preventDefault();
  }
</script>

{#if m}
  <div class="strip {m.tone}" class:touch data-plan-strip={m.operationId}>
    <span class="ic" aria-hidden="true"><UiIcon name="warning" size={14} /></span>
    <span class="lbl">{t("app.review.tile.waiting")}</span>
    <span class="ttl" title={m.headline}>{m.headline}</span>
    {#if parts.length > 0}<span class="tg">· {parts.join(" · ")}</span>{/if}
    {#if m.count > 1}<span class="n" title={t("app.review.tile.count", { n: m.count })} data-plan-strip-count={m.count}>{m.count}</span>{/if}
    <button type="button" class="open" aria-expanded="false" data-plan-strip-toggle onmousedown={keepFocus} onclick={ontoggle}
      >{t("app.review.tile.show")}<UiIcon name="chevron-up" size={13} /></button
    >
  </div>
{/if}

<style>
  .strip {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    height: 100%;
    min-height: 30px;
    padding: 0 6px 0 10px;
    font-size: var(--t-xs);
    line-height: 1.2;
    color: var(--fg-1);
    background: color-mix(in srgb, var(--warn) 12%, var(--surface-raised-solid));
    border-top: 1px solid color-mix(in srgb, var(--warn) 45%, var(--line-strong));
    user-select: none;
  }
  .strip.err {
    background: color-mix(in srgb, var(--err) 12%, var(--surface-raised-solid));
    border-top-color: color-mix(in srgb, var(--err) 45%, var(--line-strong));
  }
  .ic {
    flex: none;
    display: inline-flex;
    color: var(--warn);
  }
  .strip.err .ic {
    color: var(--err);
  }
  .lbl {
    flex: none;
    font-weight: var(--fw-semibold);
    color: var(--warn);
    white-space: nowrap;
  }
  .strip.err .lbl {
    color: var(--err);
  }
  .ttl {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tg {
    flex: 0 2 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg-3);
  }
  .n {
    flex: none;
    padding: 0 6px;
    border-radius: 999px;
    font-size: 10.5px;
    color: var(--fg-2);
    background: var(--surface-hover);
    font-variant-numeric: tabular-nums;
  }
  .open {
    flex: none;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px 0 10px;
    font: inherit;
    color: var(--fg-1);
    background: var(--surface-hover);
    border: 0;
    border-radius: 999px;
    cursor: pointer;
    white-space: nowrap;
  }
  .open:hover {
    background: color-mix(in srgb, var(--fg-1) 12%, transparent);
  }
  .strip.touch .open {
    height: 32px;
    padding: 0 12px 0 14px;
  }
</style>
