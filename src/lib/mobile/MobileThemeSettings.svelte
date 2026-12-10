<!--
  폰 설정 › 테마 — 프로필 고르기만. 누르면 바로 입히고 `applyProfile` 이 저장까지 한다(원격 창은 앱 아이콘을 건드리지 않는다).
  저장 · 이름 변경 · 삭제 · 월페이퍼 손보기는 메인 PC 의 설정 › 테마에서만 한다.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import {
    activeProfileId,
    applyProfile,
    isModified,
    loadThemeProfiles,
    profileWallpaperSrc,
    themeProfiles,
  } from "$lib/theme-profiles.svelte.js";
  import ProfileCardFace from "$lib/ProfileCardFace.svelte";
  import { revealOriginFrom, revealTheme } from "$lib/theme-reveal";
  import { commitSettings } from "$lib/mobile/settings-commit";
  import "$lib/mobile/mobile-settings.css";

  const profiles = $derived(themeProfiles());
  const activeId = $derived(activeProfileId());
  const modified = $derived(isModified());

  /** 데스크톱 카드와 같은 규칙 — 손대지 않은 지금 벌을 다시 누르면 아무 일도 없다. 저장은 `applyProfile` 이 하고, 남은 변경이 있을 때만 한 번 더 */
  function pick(id: string, ev: Event): void {
    if (id === activeId && !modified) return;
    void revealTheme(revealOriginFrom(ev), () => applyProfile(id).then(commitSettings), { preload: profileWallpaperSrc(id) });
  }

  onMount(() => {
    void loadThemeProfiles();
  });
</script>

<div class="touch" data-mobile-theme>
  <h3 class="label">{t("settings.theme.profile.heading")}</h3>
  <p class="hint">{t("app.mobile.settings.profileHint")}</p>
  {#if profiles.length === 0}
    <p class="hint">{t("app.mobile.settings.profileEmpty")}</p>
  {:else}
    <div class="cards" role="list" aria-label={t("settings.theme.profile.list.aria")}>
      {#each profiles as p (p.id)}
        {@const on = p.id === activeId}
        <div class="card" class:active={on} role="listitem">
          <button type="button" class="pick" aria-pressed={on} data-profile={p.id} onclick={(ev) => pick(p.id, ev)}>
            <ProfileCardFace profile={p} active={on} {modified} />
          </button>
        </div>
      {/each}
    </div>
  {/if}
  <p class="note">{t("app.mobile.settings.profileNote")}</p>
</div>

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .card {
    min-width: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface-field);
  }
  .card.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .pick {
    display: grid;
    width: 100%;
    min-height: 44px;
    padding: 0;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .pick:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
