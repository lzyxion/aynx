<script lang="ts">
  /**
   * Codex 의 작업 모드 · 실행 권한 칩 하나 — Plan 이면 `Plan`, 아니면 실행 권한 이름(번역하지 않는다).
   * 두 축의 정확한 조합은 늘 title · aria-label 에 있다. Full Access 는 Plan 이어도 테두리 · 아이콘 색으로 알린다.
   * `data-chat-tile-mode-chip` 은 Claude 칩과 같은 이름이다 — `/approvals` · 한 번에 하나 열기가 이 이름으로 칩을 찾는다.
   */
  import UiIcon from "$lib/UiIcon.svelte";
  import { codexPermWord, collabWord, type CodexControlsView } from "$lib/chat-tile/chat-tile-mode";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    view,
    open,
    busy,
    touch = false,
    controls,
    ontoggle,
  }: { view: CodexControlsView; open: boolean; busy: boolean; touch?: boolean; controls: string; ontoggle: (el: HTMLElement) => void } = $props();

  const permWord = $derived(
    view.perm.current === null
      ? t("pane.chatTile.mode.unknown")
      : view.perm.foreign
        ? t("pane.chatTile.mode.foreign", { mode: codexPermWord(view.perm.current) })
        : codexPermWord(view.perm.current),
  );
  const modeWord = $derived(
    view.collab.current === null
      ? t("pane.chatTile.mode.unknown")
      : view.collab.foreign
        ? t("pane.chatTile.mode.foreign", { mode: collabWord(view.collab.current) })
        : collabWord(view.collab.current),
  );
  const label = $derived(view.plan ? collabWord("plan") : permWord);
  const title = $derived(`${modeWord} · ${permWord} · ${t("pane.chatTile.mode.codexNext")}`);
  const foreign = $derived(!view.plan && view.perm.foreign);
  const icon = $derived(
    view.plan
      ? "list-checks"
      : foreign
        ? "warning"
        : view.perm.current === "fullAccess"
          ? "zap"
          : view.perm.current === "autoReview"
            ? "check-check"
            : view.perm.current === "readOnly"
              ? "preview"
              : "shield-check",
  );

  function onKey(ev: KeyboardEvent): void {
    if ((ev.key === "ArrowUp" || ev.key === "ArrowDown") && !open && !busy) {
      ev.preventDefault();
      ontoggle(ev.currentTarget as HTMLElement);
    }
  }
</script>

<button
  type="button"
  class="cx"
  class:warm={view.full && !view.plan}
  class:warm-hint={view.full && view.plan}
  class:foreign
  class:on={open}
  class:touch
  data-chat-tile-mode-chip={view.plan ? "plan" : (view.perm.current ?? "unknown")}
  data-chat-tile-codex-chip
  data-collab={view.collab.current ?? "unknown"}
  data-perm={view.perm.current ?? "unknown"}
  data-foreign={foreign}
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-controls={open ? controls : undefined}
  aria-label={t("pane.chatTile.codex.chip", { mode: modeWord, perm: permWord })}
  {title}
  disabled={busy}
  onclick={(ev) => ontoggle(ev.currentTarget)}
  onkeydown={onKey}
>
  <UiIcon name={icon} size={13} />
  <span class="cx-word">{label}</span>
  <span class="cx-caret" aria-hidden="true"><UiIcon name="chevron-up" size={11} /></span>
</button>

<style>
  /* Claude 칩(`ChatTileModeChip`)과 같은 판 — 좁으면 옆 모델 키워드의 이름이 먼저 준다 · 그래도 모자라면 글자만 줄임표 */
  .cx {
    position: relative;
    flex: 0 0.1 auto;
    min-width: 0;
    max-width: 180px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 7px 0 7px;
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

  .cx :global(svg) {
    flex: none;
  }

  .cx-word {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cx-caret {
    flex: none;
    display: inline-flex;
    color: var(--fg-3, var(--fg-2));
    transition: transform 0.15s;
  }

  .cx.on .cx-caret {
    transform: rotate(180deg);
  }

  .cx:hover:not(:disabled) {
    color: var(--fg-1);
    background: var(--control-tile-bg-hover);
  }

  .cx.on {
    color: var(--fg-1);
    box-shadow: 0 0 0 1px var(--line-strong);
  }

  /* Full Access — 묻지 않고 실행한다는 표지. 사이드 채팅 Auto · Claude 칩의 강조와 같은 채움 */
  .cx.warm {
    color: var(--on-accent);
    background: var(--accent);
  }

  .cx.warm:hover:not(:disabled) {
    color: var(--on-accent);
    background: var(--accent-hover, var(--accent));
  }

  .cx.warm .cx-caret {
    color: inherit;
  }

  /* Plan + Full Access — 글은 Plan, 테두리 · 아이콘으로만 */
  .cx.warm-hint {
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .cx.warm-hint > :global(svg:first-child) {
    color: var(--accent);
  }

  .cx.foreign {
    color: var(--fg-1);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warn) 70%, transparent);
  }

  .cx.foreign > :global(svg:first-child) {
    color: var(--warn);
  }

  .cx:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .cx:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .cx.touch::after {
    content: "";
    position: absolute;
    inset: -10px -3px;
  }

  @media (prefers-reduced-motion: reduce) {
    .cx-caret {
      transition: none;
    }
  }
</style>
