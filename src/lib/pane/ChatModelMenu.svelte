<script lang="ts" module>
  /** `value` 는 보낼 줄의 재료 — 부르는 쪽이 허용 목록으로 거른다 */
  export interface ChatModelRow {
    value: string;
    label: string;
    checked: boolean;
    /** 이름 뒤 흐린 글 — 채팅 타일 Default 줄의 CLI 가 알린 실제 모델 */
    hint?: string | null;
    /** 잠긴 줄의 이유 한 줄 — 있으면 눌러도 올리지 않는다(채팅 타일 Default 줄). 넘기지 않으면 지금과 같다 */
    locked?: string | null;
  }
</script>

<script lang="ts">
  /**
   * 채팅 타일과 사이드 채팅의 모델 메뉴. 고른 값을 적용하는 일은 부르는 쪽이 맡는다.
   * 사이드 채팅은 `portal={false}` — 독(z-index 100) 밖으로 옮기면 독 뒤로 숨는다.
   */
  import { untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import ChatEffortGauge from "$lib/chat/ChatEffortGauge.svelte";
  import { aiIconName } from "$lib/pane-icons";
  import { foldedModels } from "$lib/model-order";
  import { effortName } from "$lib/chat/side-chat-controls.svelte";
  import type { TierView } from "$lib/side-chat-api";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    cli,
    models,
    levels,
    effort,
    defaultEffort = null,
    note = "",
    warn = null,
    clis,
    tiers,
    custom,
    trigger,
    touch = false,
    portal: toBody = true,
    onmodel,
    oneffort,
    oncli,
    ontier,
    onclose,
  }: {
    cli: string;
    models: readonly ChatModelRow[];
    levels: readonly string[];
    /** `""` = Default 고리 */
    effort: string;
    /** Default 고리에 덧붙일 CLI 기본 강도 낱말(채팅 타일) */
    defaultEffort?: string | null;
    note?: string;
    /** 맨 위 경고 한 줄(사이드 채팅의 확인하지 않은 CLI 버전) */
    warn?: string | null;
    /** 주면 맨 위에 CLI 줄 — ←→ 는 옮기기만 하고 고르지 않는다(바꾸면 프로세스를 다시 연다) */
    clis?: readonly { id: string; name: string }[];
    /** 주면 바닥에 Codex 속도 줄(구분선 아래) */
    tiers?: { rows: readonly TierView[]; current: TierView | null; thread: string | null };
    /** 주면 모델 줄 끝에 [직접 입력…] — 이름 검사. Enter 가 `onmodel` 로 올린다 */
    custom?: (name: string) => boolean;
    trigger: HTMLElement;
    touch?: boolean;
    portal?: boolean;
    onmodel: (value: string) => void;
    oneffort: (level: string) => void;
    oncli?: (id: string) => void;
    /** `""` = CLI 기본 */
    ontier?: (id: string) => void;
    /** 참이면 연 단추로 포커스 */
    onclose: (back: boolean) => void;
  } = $props();

  const EDGE = 8;
  const labelId = `flip-models-${Math.random().toString(36).slice(2, 8)}`;
  // 접는 규칙은 `foldedModels` — 고른 줄이 접힌 쪽에 있으면 펼친 채로 연다
  const folded = $derived(foldedModels(cli, models.map((m) => m.value)));
  const isMore = (m: ChatModelRow): boolean => folded.has(m.value);
  const moreCount = $derived(models.filter(isMore).length);
  let moreOpen = $state(untrack(() => models.some((m) => m.checked && isMore(m))));
  const shown = $derived(moreOpen ? models : models.filter((m) => !isMore(m)));
  const anyChecked = $derived(shown.some((m) => m.checked));

  let el = $state<HTMLElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let customOpen = $state(false);
  let customText = $state("");
  const customOk = $derived(!!custom && custom(customText.trim()));

  function portal(node: HTMLElement, on: boolean) {
    if (!on) return;
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
  let left = $state(0);
  let top = $state(0);

  function place(): void {
    const node = el;
    if (!node) return;
    const r = trigger.getBoundingClientRect();
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    left = Math.max(EDGE, Math.min(r.right - w, window.innerWidth - EDGE - w));
    const above = r.top - 4 - h;
    top = above < EDGE ? Math.min(r.bottom + 4, window.innerHeight - EDGE - h) : above;
  }

  $effect(() => {
    const node = el;
    if (!node) return;
    // 붙을 때 한 번만 — 자리 재기가 읽는 것에 매이면 고를 때마다 다시 돌아 포커스를 모델 줄로 빼앗는다
    return untrack(() => {
      place();
      const ro = new ResizeObserver(place);
      ro.observe(node);
      const cur = node.querySelector<HTMLElement>('[data-flip-model][aria-checked="true"]');
      (cur ?? node.querySelector<HTMLElement>("[data-flip-model], [data-chat-effort][tabindex='0']") ?? node).focus({ preventScroll: true });
      return () => ro.disconnect();
    });
  });

  /** 연 단추만 비켜 간다 — 그 단추의 click 이 닫기를 맡는다 */
  $effect(() => {
    const onDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (el?.contains(target) || trigger.contains(target)) return;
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

  $effect(() => {
    if (customOpen && inputEl) {
      inputEl.focus({ preventScroll: true });
      inputEl.select();
    }
  });

  function onKey(ev: KeyboardEvent): void {
    const node = el;
    if (!node) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      onclose(true);
      return;
    }
    if (ev.key === "Tab") {
      const stops = Array.from(node.querySelectorAll<HTMLElement>('button[tabindex="0"], input'));
      if (stops.length === 0) return;
      const i = stops.indexOf(document.activeElement as HTMLElement);
      const next = ev.shiftKey ? (i <= 0 ? stops.length - 1 : i - 1) : i < 0 || i >= stops.length - 1 ? 0 : i + 1;
      ev.preventDefault();
      ev.stopPropagation();
      stops[next].focus({ preventScroll: true });
      return;
    }
    // 뒤의 입력 칸이 받지 않게
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) ev.stopPropagation();
  }

  function rove(ev: KeyboardEvent, sel: string, keys: readonly [string, string], wrap: boolean): void {
    if (ev.key !== keys[0] && ev.key !== keys[1] && ev.key !== "Home" && ev.key !== "End") return;
    const list = Array.from(el?.querySelectorAll<HTMLElement>(sel) ?? []);
    if (list.length === 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const i = list.indexOf(ev.currentTarget as HTMLElement);
    let next: number;
    if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = list.length - 1;
    else if (ev.key === keys[1]) next = wrap ? (i + 1) % list.length : i < 0 || i >= list.length - 1 ? 0 : i + 1;
    else next = wrap ? (i - 1 + list.length) % list.length : i <= 0 ? list.length - 1 : i - 1;
    list[next].focus({ preventScroll: true });
  }

  const MODEL_ROWS = "[data-flip-model], [data-flip-model-more], [data-flip-model-custom]";

  function startCustom(): void {
    customText = models.find((m) => m.checked)?.value ?? "";
    customOpen = true;
  }

  function onCustomKey(ev: KeyboardEvent): void {
    if (ev.isComposing) return;
    if (ev.key === "Enter") {
      ev.preventDefault();
      if (!customOk) return;
      customOpen = false;
      onmodel(customText.trim());
      requestAnimationFrame(() => {
        const cur = el?.querySelector<HTMLElement>('[data-flip-model][aria-checked="true"]');
        (cur ?? el?.querySelector<HTMLElement>("[data-flip-model-custom]"))?.focus({ preventScroll: true });
      });
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation(); // 메뉴를 닫지 않는다 — 입력만 그만둔다
      customOpen = false;
      requestAnimationFrame(() => el?.querySelector<HTMLElement>("[data-flip-model-custom]")?.focus({ preventScroll: true }));
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="fm menu-surface"
  class:touch
  role="dialog"
  aria-label={t("pane.flip.model.menu")}
  tabindex="-1"
  bind:this={el}
  use:portal={toBody}
  style="left:{left}px;top:{top}px"
  onkeydown={onKey}
  data-flip-model-menu={cli}
>
  {#if warn}
    <p class="warn" role="note" data-flip-model-warn><UiIcon name="warning" size={14} /><span>{warn}</span></p>
  {/if}
  {#if clis}
    <div class="cli-row" data-flip-cli-row>
      <div class="seg-group" role="radiogroup" aria-label={t("app.chatDock.cli.aria")} style:--seg-n={clis.length}>
        {#each clis as x (x.id)}
          {@const on = x.id === cli}
          {@const logo = aiIconName(x.id)}
          <button
            type="button"
            role="radio"
            class="seg"
            class:on
            aria-checked={on}
            tabindex={on ? 0 : -1}
            data-flip-cli={x.id}
            onkeydown={(ev) => rove(ev, "[data-flip-cli]", ["ArrowLeft", "ArrowRight"], true)}
            onclick={() => oncli?.(x.id)}
          >
            {#if logo}<AiGlyph name={logo} size={16} mono />{:else}<UiIcon name="ai" size={16} />{/if}
            <span class="seg-name">{x.name}</span>
          </button>
        {/each}
      </div>
    </div>
    <hr class="menu-sep" />
  {/if}
  {#if models.length > 0}
    <div class="label" id={labelId}>{t("app.chatDock.model.label")}</div>
    <!-- 넘치면 이 칸만 굴린다 — 상자를 굴리면 글래스 흐림 층이 밀린다 -->
    <div class="models" role="radiogroup" aria-labelledby={labelId}>
      {#each shown as m, i (m.value)}
        <button
          type="button"
          role="radio"
          class="row menu-row"
          aria-checked={m.checked}
          aria-disabled={m.locked ? "true" : undefined}
          aria-describedby={m.locked ? `${labelId}-why-${i}` : undefined}
          tabindex={m.checked || (!anyChecked && i === 0) ? 0 : -1}
          data-flip-model={m.value}
          onkeydown={(ev) => rove(ev, MODEL_ROWS, ["ArrowUp", "ArrowDown"], false)}
          onclick={() => {
            if (!m.locked) onmodel(m.value);
          }}
        >
          <span class="row-label">{m.label}{#if m.hint}{" "}<span class="row-hint" data-flip-model-hint>{m.hint}</span>{/if}</span>
          <span class="check" aria-hidden="true">{#if m.checked}<UiIcon name="check" size={14} />{/if}</span>
        </button>
        {#if m.locked}<p class="row-why" id="{labelId}-why-{i}" data-flip-model-locked={m.value}>{m.locked}</p>{/if}
      {/each}
      {#if moreCount > 0}
        <button
          type="button"
          class="row menu-row dim"
          tabindex="-1"
          aria-expanded={moreOpen}
          data-flip-model-more
          onkeydown={(ev) => rove(ev, MODEL_ROWS, ["ArrowUp", "ArrowDown"], false)}
          onclick={() => (moreOpen = !moreOpen)}
          ><span class="row-label">{moreOpen ? t("app.chatDock.model.less") : t("app.chatDock.model.more", { n: moreCount })}</span><span
            class="more-chev"
            class:open={moreOpen}
            aria-hidden="true"><UiIcon name="chevron" size={12} /></span
          ></button
        >
      {/if}
      {#if custom}
        {#if customOpen}
          <input
            class="custom menu-input"
            bind:this={inputEl}
            bind:value={customText}
            aria-label={t("app.chatDock.chip.custom.aria")}
            aria-invalid={!customOk}
            title={customOk ? t("app.chatDock.chip.custom.aria") : t("app.chatDock.chip.custom.bad")}
            placeholder={t("app.chatDock.cliDefault")}
            spellcheck="false"
            autocomplete="off"
            data-flip-model-input
            onkeydown={onCustomKey}
            onblur={() => (customOpen = false)}
          />
        {:else}
          <button
            type="button"
            class="row menu-row dim"
            tabindex="-1"
            data-flip-model-custom
            onkeydown={(ev) => rove(ev, MODEL_ROWS, ["ArrowUp", "ArrowDown"], false)}
            onclick={startCustom}><span class="row-label">{t("app.chatDock.chip.custom")}</span></button
          >
        {/if}
      {/if}
    </div>
    <hr class="menu-sep" />
  {/if}
  <ChatEffortGauge
    {levels}
    value={effort}
    nameOf={effortName}
    {defaultEffort}
    {touch}
    onpick={(e) => oneffort(e)}
  />
  {#if note}<p class="note" data-flip-model-note>{note}</p>{/if}
  {#if tiers}
    <hr class="menu-sep" />
    <div class="tiers" data-flip-tiers>
      <div class="tier-head" id="{labelId}-tier">{t("pane.chatTile.tier.title")}</div>
      <div role="radiogroup" aria-labelledby="{labelId}-tier">
        <button
          type="button"
          role="radio"
          class="row menu-row tier-row"
          aria-checked={tiers.current === null}
          tabindex={tiers.current === null ? 0 : -1}
          data-flip-tier="default"
          onkeydown={(ev) => rove(ev, "[data-flip-tier]", ["ArrowUp", "ArrowDown"], true)}
          onclick={() => ontier?.("")}
        >
          <span class="tier-text"
            ><span class="tier-name">{t("pane.chatTile.tier.default")}</span>{#if tiers.thread}<span class="tier-desc" data-flip-tier-thread
                >{tiers.thread}</span
              >{/if}</span
          >
          <span class="check" aria-hidden="true">{#if tiers.current === null}<UiIcon name="check" size={14} />{/if}</span>
        </button>
        {#each tiers.rows as o (o.id)}
          {@const on = tiers.current?.id === o.id}
          <button
            type="button"
            role="radio"
            class="row menu-row tier-row"
            aria-checked={on}
            tabindex={on ? 0 : -1}
            data-flip-tier={o.id}
            onkeydown={(ev) => rove(ev, "[data-flip-tier]", ["ArrowUp", "ArrowDown"], true)}
            onclick={() => ontier?.(o.id)}
          >
            <span class="tier-text"><span class="tier-name">{o.name}</span>{#if o.description}<span class="tier-desc">{o.description}</span>{/if}</span>
            <span class="check" aria-hidden="true">{#if on}<UiIcon name="check" size={14} />{/if}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .fm {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    width: min(240px, calc(100vw - 16px));
    max-height: calc(100vh - 16px);
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px;
    overflow: hidden;
  }

  .warn {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-1) var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .warn :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--warn);
  }

  .cli-row {
    flex: none;
  }

  .seg-group {
    display: grid;
    grid-template-columns: repeat(var(--seg-n), minmax(0, 1fr));
    gap: 2px;
    padding: 3px;
    background: var(--m3-surface-container-low);
    border-radius: 12px;
  }

  /* 로고 위 · 이름 아래 두 줄 — 한 줄이면 메뉴 폭(240)에서 "Claude Code" · "Antigravity" 가 잘린다 */
  .seg {
    min-width: 0;
    height: 42px;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 0 2px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 500;
    color: var(--control-fg);
    background: transparent;
    border: none;
    border-radius: 9px;
    cursor: pointer;
  }

  .seg:not(.on):hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .seg.on {
    color: var(--control-sel-fg);
    background: var(--control-sel-bg);
  }

  .seg:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .seg-name {
    max-width: 100%;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .label {
    flex: none;
    padding: 2px var(--space-3) 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .models {
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 28px;
  }

  .fm.touch .row,
  .fm.touch .seg,
  .fm.touch .custom {
    height: 44px;
  }

  .note {
    margin: 0;
    padding: 0 var(--space-3) 2px;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .row-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row.dim {
    color: var(--fg-2);
  }

  .row-hint {
    margin-left: 0.25em;
    font-weight: var(--fw-regular);
    color: var(--fg-3);
  }

  .more-chev {
    display: inline-flex;
    flex: none;
    color: var(--fg-3);
    transform: rotate(90deg);
  }

  .more-chev.open {
    transform: rotate(-90deg);
  }

  .check {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    color: var(--control-sel-fg);
  }

  .row[aria-checked="true"] {
    font-weight: var(--fw-semibold);
  }

  .row[aria-disabled="true"] {
    color: var(--fg-3);
    cursor: default;
  }

  .row-why {
    margin: 0;
    padding: 0 var(--space-3) 4px;
    font-size: var(--t-xs);
    color: var(--fg-3);
    overflow-wrap: anywhere;
  }

  .custom {
    box-sizing: border-box;
    width: 100%;
    height: 28px;
    margin: 0;
  }

  .custom[aria-invalid="true"] {
    border-color: var(--err);
  }

  .tiers {
    flex: none;
    display: flex;
    flex-direction: column;
  }

  .tier-head {
    padding: 2px var(--space-3) 2px;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .tier-row {
    height: auto;
    min-height: 36px;
    padding-top: 4px;
    padding-bottom: 4px;
    white-space: normal;
  }

  .fm.touch .tier-row {
    height: auto;
  }

  .tier-row[aria-checked="true"] {
    font-weight: inherit;
  }

  .tier-row[aria-checked="true"] .tier-name {
    font-weight: var(--fw-semibold);
  }

  .tier-text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.3;
  }

  .tier-desc {
    font-size: var(--t-xs);
    color: var(--fg-3);
    overflow-wrap: anywhere;
  }
</style>
