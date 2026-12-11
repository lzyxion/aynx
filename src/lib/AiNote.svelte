<script lang="ts">
  /** AI 가 쓴 글 한 덩이 — AI 표지(아이콘) 없이 그리지 않는다(앱이 쓴 글로 읽히면 안 된다) */
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";

  interface Props {
    label: string;
    text: string | null | undefined;
  }
  let { label, text }: Props = $props();
</script>

{#if text && text.trim() !== ""}
  <p class="ainote" data-ai-note={label}>
    <span class="aitag" role="img" aria-label={t("app.review.ai")}><UiIcon name="ai" size={14} /></span><span class="alabel">{label}</span>
    <span class="atext">{text}</span>
  </p>
{/if}

<style>
  .ainote {
    margin: 0;
    font-size: var(--t-xs);
    line-height: 1.5;
    color: var(--fg-2);
    overflow-wrap: anywhere;
  }
  /* AI 표지 — 글자 대신 AI 아이콘. 툴팁은 없고 이름표만 있어 화면 읽기에는 "AI" 로 읽힌다 */
  .aitag {
    display: inline-flex;
    margin-right: var(--space-1);
    vertical-align: -2px;
    line-height: 0;
    color: var(--accent);
  }
  .alabel {
    margin-right: var(--space-1);
    color: var(--fg-3);
  }
  .atext {
    color: var(--fg-2);
  }
</style>
