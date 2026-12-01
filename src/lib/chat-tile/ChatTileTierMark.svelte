<script lang="ts">
  /** 모델 칩 곁의 속도 등급 표(번개) — 채팅 타일 · 사이드 채팅. 고르기는 모델 메뉴의 속도 줄 */
  import UiIcon from "$lib/UiIcon.svelte";
  import type { TierView } from "$lib/side-chat-api";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let { tier }: { tier: TierView } = $props();
</script>

<span class="tier-mark" title={t("pane.chatTile.tier.chip", { name: tier.name })} data-chat-tile-tier-chip={tier.id}><UiIcon name="zap" size={12} /></span>

<style>
  .tier-mark {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    color: var(--accent);
  }
</style>
