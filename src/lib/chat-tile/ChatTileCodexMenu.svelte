<script lang="ts">
  /**
   * Codex 작업 모드(Default/Plan) · 실행 권한(넷) 풍선 하나 — 두 묶음은 서로 독립이고 고른 축만 바꾼다.
   * - Full Access 위험 확인 외에는 고른 뒤에도 열려 있다. Esc · 바깥 누름 · 바깥으로 포커스 이동 때 닫는다.
   * - 방향키는 포커스만 옮기고 고르기는 누름 · Enter · Space 다 — 방향키 한 번으로 Full Access 가 켜지지 않게.
   * - CLI 가 알린 choices 밖 줄은 흐린 줄(고를 수 없음) · CLI 설정의 모를 값은 맨 위 표지 줄로만 — 지어내지 않는다.
   * - 바꾸는 중(`busy`)에는 누름을 버린다 — 줄을 disabled 로 만들지 않는다(포커스를 BODY 로 잃지 않게).
   * 고르기는 부르는 쪽의 `runOnMenu` 를 탄다 — 이 풍선은 값을 넘기기만 한다.
   */
  import { untrack } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { CODEX_MODES, COLLAB_MODES, codexPermWord, collabWord, type CodexControlsView } from "$lib/chat-tile/chat-tile-mode";
  import type { Key } from "$lib/i18n/keys";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    id,
    view,
    trigger,
    busy,
    touch = false,
    oncollab,
    onperm,
    onclose,
  }: {
    id: string;
    view: CodexControlsView;
    trigger: HTMLElement;
    busy: boolean;
    touch?: boolean;
    oncollab: (mode: string) => void;
    onperm: (mode: string) => void;
    /** `back` = 칩으로 포커스를 돌린다 */
    onclose: (back: boolean) => void;
  } = $props();

  const EDGE = 8;
  const GAP = 4;
  const MAX_W = 240;
  const MIN_H = 120;
  let el = $state<HTMLElement | null>(null);
  let left = $state(0);
  let top = $state(0);
  let width = $state(MAX_W);
  let maxH = $state<number | null>(null);
  let said = $state("");

  const ICON: Readonly<Record<string, string>> = { auto: "shield-check", autoReview: "check-check", fullAccess: "zap", readOnly: "preview" };

  const planOff = $derived(!view.collab.choices.includes("plan"));

  function place(): void {
    const node = el;
    if (!node) return;
    const r = trigger.getBoundingClientRect();
    // 오른쪽 끝을 입력 칸 상자(`ChatComposer` 의 `.wrap`)에 맞춘다 — 칩은 그 상자의 아랫줄 오른쪽(사이드 채팅 `ChatPermMenu` 와 같은 기준)
    const box = trigger.closest("[data-flip-composer] .wrap")?.getBoundingClientRect() ?? null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    width = Math.max(0, Math.min(MAX_W, box ? box.width : MAX_W, vw - 2 * EDGE));
    // 자연 높이 — scrollHeight 는 높이 제한과 관계없이 내용 전체다(넘치면 풍선 안이 스크롤한다)
    const natural = node.scrollHeight + (node.offsetHeight - node.clientHeight);
    const anchorTop = box ? box.top : r.top;
    const above = anchorTop - GAP - EDGE;
    const below = vh - r.bottom - GAP - EDGE;
    // 입력 칸 상자 위에 — 친 글을 덮지 않게(자리가 모자라고 아래가 더 넓으면 칩 아래)
    const up = natural <= above || above >= below;
    const h = Math.min(natural, Math.max(MIN_H, up ? above : below));
    maxH = h < natural ? h : null;
    left = Math.max(EDGE, Math.min((box ? box.right : r.right) - width, vw - EDGE - width));
    top = up ? Math.max(EDGE, anchorTop - GAP - h) : Math.min(r.bottom + GAP, vh - EDGE - h);
  }

  $effect(() => {
    const node = el;
    if (!node) return;
    return untrack(() => {
      place();
      const ro = new ResizeObserver(place);
      ro.observe(node);
      const first = node.querySelector<HTMLElement>('[data-chat-tile-collab][tabindex="0"]') ?? node.querySelector<HTMLElement>('[role="radio"][tabindex="0"]');
      (first ?? node).focus({ preventScroll: true });
      return () => ro.disconnect();
    });
  });

  $effect(() => {
    const onDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (el?.contains(target) || trigger.contains(target)) return;
      onclose(false);
    };
    // 고르는 동안 열려 있으니 창 크기가 바뀌면 닫지 않고 다시 놓는다
    const onResize = () => place();
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onResize);
    };
  });

  function onFocusOut(ev: FocusEvent): void {
    const next = ev.relatedTarget;
    if (!(next instanceof Node)) return;
    if (el?.contains(next) || trigger.contains(next)) return;
    onclose(false);
  }

  /** 묶음 안 roving — 고른 줄(없으면 첫 고를 수 있는 줄)만 Tab 자리 */
  function tabStop(list: readonly string[], current: string | null, ok: (m: string) => boolean): string | null {
    if (current !== null && list.includes(current) && ok(current)) return current;
    return list.find(ok) ?? null;
  }
  const collabStop = $derived(tabStop(COLLAB_MODES, view.collab.current, (m) => view.collab.choices.includes(m)));
  const permStop = $derived(tabStop(CODEX_MODES, view.perm.current, (m) => view.perm.choices.includes(m)));

  function pickCollab(m: string): void {
    if (busy || !view.collab.choices.includes(m) || m === view.collab.current) return;
    said = t("pane.chatTile.codex.picked", { axis: t("pane.chatTile.codex.collab"), value: collabWord(m) });
    oncollab(m);
  }

  function pickPerm(m: string): void {
    if (busy || !view.perm.choices.includes(m) || m === view.perm.current) return;
    said = t("pane.chatTile.codex.picked", { axis: t("pane.chatTile.codex.perm"), value: codexPermWord(m) });
    onperm(m);
  }

  function onKey(ev: KeyboardEvent): void {
    const node = el;
    if (!node) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      onclose(true);
      return;
    }
    const group = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[role="radiogroup"]');
    if (!group || !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
      // 입력 칸 단축키로 새지 않게 — 글자 키만 끊는다(Tab · Enter · Space 는 그대로)
      if (ev.key.length === 1 && ev.key !== " " && !ev.ctrlKey && !ev.altKey && !ev.metaKey) ev.stopPropagation();
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    const items = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]')).filter((b) => b.getAttribute("aria-disabled") !== "true");
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const fwd = ev.key === "ArrowDown" || ev.key === "ArrowRight";
    const next =
      ev.key === "Home" ? 0 : ev.key === "End" ? items.length - 1 : at < 0 ? 0 : fwd ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus({ preventScroll: true });
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  {id}
  class="cxm menu-surface"
  class:touch
  role="dialog"
  aria-label={t("pane.chatTile.codex.menu")}
  aria-busy={busy}
  tabindex="-1"
  bind:this={el}
  style="left:{left}px;top:{top}px;width:{width}px{maxH !== null ? `;max-height:${maxH}px` : ''}"
  onkeydown={onKey}
  onfocusout={onFocusOut}
  data-chat-tile-mode-menu="codex"
  data-chat-tile-codex-menu
>
  <div class="cxm-label" id="{id}-collab">{t("pane.chatTile.codex.collab")}</div>
  {#if view.collab.foreign && view.collab.current !== null}
    <div class="cxm-note warn" data-chat-tile-collab-foreign={view.collab.current}>
      <UiIcon name="warning" size={13} />
      <span>{t("pane.chatTile.mode.foreign", { mode: collabWord(view.collab.current) })} — {t("pane.chatTile.mode.foreignNote")}</span>
    </div>
  {/if}
  <div class="cxm-segs" role="radiogroup" aria-labelledby="{id}-collab">
    {#each COLLAB_MODES as m (m)}
      {@const on = m === view.collab.current}
      {@const off = !view.collab.choices.includes(m)}
      <button
        type="button"
        class="cxm-seg"
        class:on
        role="radio"
        aria-checked={on}
        aria-disabled={off ? "true" : undefined}
        tabindex={m === collabStop ? 0 : -1}
        title={off ? t("pane.chatTile.codex.planOff") : undefined}
        data-chat-tile-collab={m}
        onclick={() => pickCollab(m)}
      >
        {#if on}<UiIcon name="check" size={14} />{/if}
        {collabWord(m)}
      </button>
    {/each}
  </div>
  {#if planOff}
    <div class="cxm-note" data-chat-tile-plan-off>{t("pane.chatTile.codex.planOff")}</div>
  {/if}

  <hr class="menu-sep" />

  <div class="cxm-label" id="{id}-perm">{t("pane.chatTile.codex.perm")}</div>
  {#if view.perm.foreign && view.perm.current !== null}
    <div class="menu-row cxm-row foreign" data-chat-tile-mode-foreign={view.perm.current}>
      <span class="cxm-icon warn" aria-hidden="true"><UiIcon name="warning" size={12} /></span>
      <span class="cxm-text">
        <span class="cxm-word">{t("pane.chatTile.mode.foreign", { mode: codexPermWord(view.perm.current) })}</span>
        <span class="cxm-desc">{t("pane.chatTile.mode.foreignNote")}</span>
      </span>
    </div>
  {/if}
  <div class="cxm-perms" role="radiogroup" aria-labelledby="{id}-perm">
    {#each CODEX_MODES as m (m)}
      {@const on = m === view.perm.current}
      {@const off = !view.perm.choices.includes(m)}
      {@const warm = m === "fullAccess"}
      <button
        type="button"
        class="menu-row cxm-row"
        class:on
        class:warm
        role="radio"
        aria-checked={on}
        aria-disabled={off ? "true" : undefined}
        aria-describedby="{id}-d-{m}"
        tabindex={m === permStop ? 0 : -1}
        data-chat-tile-mode={m}
        onclick={() => pickPerm(m)}
      >
        <span class="cxm-icon" aria-hidden="true"><UiIcon name={ICON[m] ?? "shield-check"} size={12} /></span>
        <span class="cxm-text">
          <span class="cxm-word">{codexPermWord(m)}</span>
          <span class="cxm-desc" id="{id}-d-{m}">
            {#if off}
              {t("pane.chatTile.codex.unavailable")}
            {:else}
              {t(`pane.chatTile.mode.codex.${m}` as Key)}
            {/if}
          </span>
        </span>
        <span class="cxm-check" aria-hidden="true">{#if on}<UiIcon name="check" size={14} />{/if}</span>
      </button>
    {/each}
  </div>
  {#if busy}
    <div class="cxm-note" data-chat-tile-codex-busy>{t("pane.chatTile.codex.busy")}</div>
  {/if}
  <div class="cxm-sr" aria-live="polite">{said}</div>
</div>

<style>
  .cxm {
    position: fixed;
    z-index: 41;
    box-sizing: border-box;
    min-width: 0;
    max-width: none;
    padding: 6px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .cxm-label {
    padding: 2px 6px 3px;
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
  }

  .cxm-segs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
    padding: 2px;
    margin: 0 2px 2px;
    background: var(--control-tile-bg);
    border-radius: 9px;
  }

  .cxm-seg {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 26px;
    font: inherit;
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 7px;
    cursor: pointer;
  }

  .cxm.touch .cxm-seg {
    height: 36px;
  }

  .cxm-seg:hover:not([aria-disabled="true"]) {
    color: var(--fg-1);
    background: var(--control-tile-bg-hover);
  }

  .cxm-seg.on {
    color: var(--on-accent);
    background: var(--accent);
  }

  .cxm-seg[aria-disabled="true"],
  .cxm-row[aria-disabled="true"] {
    opacity: 0.45;
    cursor: default;
  }

  .cxm-seg:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .cxm-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: auto;
    min-height: 28px;
    padding: 4px 6px;
    white-space: normal;
    text-align: left;
  }

  .cxm.touch .cxm-row {
    min-height: 48px;
  }

  .cxm-row.foreign {
    cursor: default;
  }

  .cxm-row.foreign:hover,
  .cxm-row[aria-disabled="true"]:hover {
    background: transparent;
  }

  .cxm-icon {
    flex: none;
    width: 18px;
    height: 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--fg-2);
    background: var(--control-tile-bg);
    border-radius: 50%;
  }

  .cxm-row.on .cxm-icon {
    color: var(--on-accent);
    background: var(--accent);
  }

  .cxm-row.warm .cxm-icon,
  .cxm-icon.warn {
    color: var(--warn);
    background: color-mix(in srgb, var(--warn) 16%, transparent);
  }

  .cxm-row.warm.on .cxm-icon {
    background: color-mix(in srgb, var(--warn) 28%, transparent);
  }

  .cxm-text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    line-height: 1.25;
  }

  .cxm-word {
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
  }

  .cxm-desc {
    font-size: 11px;
    color: var(--fg-2);
    white-space: normal;
    word-break: keep-all;
    overflow-wrap: anywhere;
  }

  .cxm-check {
    flex: none;
    width: 16px;
    display: inline-flex;
    justify-content: center;
    color: var(--fg-2);
  }

  .cxm-row.warm.on .cxm-check {
    color: var(--warn);
  }

  .cxm-note {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .cxm-note.warn :global(svg) {
    flex: none;
    color: var(--warn);
  }

  .cxm-sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
