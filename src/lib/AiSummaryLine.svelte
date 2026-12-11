<script lang="ts">
  /**
   * AI 가 쓴 승인 요약 한 줄 — 믿지 않는 글자라 AI 표지(아이콘) 없이 그리지 않는다.
   * 단추지만 승인과 무관한 보기 전환이다(검토 카드 안에서는 카드의 `keepFocus` 가 포커스를 옮기지 않게 한다).
   */
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";

  interface Props {
    /** 바뀌면 펼침을 푼다 */
    operationId: string;
    summary: string | null | undefined;
  }
  let { operationId, summary }: Props = $props();

  let open = $state(false);
  $effect(() => {
    void operationId;
    open = false;
  });
</script>

{#if summary}
  <button
    type="button"
    class="summary"
    class:open
    aria-expanded={open}
    title={t(open ? "app.review.summary.less" : "app.review.summary.more")}
    onclick={() => (open = !open)}
    ><span class="sumtext"><span class="aitag" role="img" aria-label={t("app.review.ai")}><UiIcon name="ai" size={14} /></span>{summary}</span
    ></button
  >
{/if}

<style>
  .summary {
    display: block;
    width: 100%;
    margin: 0;
    padding: 0;
    text-align: left;
    font: inherit;
    font-size: var(--t-xs);
    line-height: 1.5;
    color: var(--fg-2);
    background: transparent;
    border: 0;
    cursor: pointer;
  }
  .summary:hover {
    color: var(--fg-1);
  }
  .sumtext {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .summary.open .sumtext {
    display: block;
    -webkit-line-clamp: unset;
    line-clamp: unset;
  }
  /* AI 표지 — 글자 대신 AI 아이콘. 툴팁은 없고 이름표만 있어 화면 읽기에는 "AI" 로 읽힌다 */
  .aitag {
    display: inline-flex;
    margin-right: var(--space-1);
    vertical-align: -2px;
    line-height: 0;
    color: var(--accent);
  }
</style>
