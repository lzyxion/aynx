<!--
  폰 설정 › 터미널 — 폰의 터미널에도 먹는 줄만 둔다(커서 모양 · 붙여넣기 확인 · 벨은 폰 배치의 터미널 · 길게 누르기 메뉴의 붙여넣기 · 가장자리 벨이 같은 값을 읽는다).
  글꼴 · 기본 셸 · 우클릭 · WebGL 처럼 메인 PC 창에만 걸리는 줄은 두지 않는다.
-->
<script lang="ts">
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import {
    settings,
    setBell,
    setConfirmMultilinePaste,
    setCursorStyle,
    BELL_MODES,
    CURSOR_STYLES,
  } from "$lib/settings.svelte.js";
  import { termThemeOf } from "$lib/theme";
  import { committing } from "$lib/mobile/settings-commit";
  import { currentTermGroups } from "$lib/mobile/full-settings.svelte.js";
  import { termThemeName } from "$lib/mobile/settings-view";
  import type { MobileSettingsView } from "$lib/mobile/settings-route";
  import "$lib/mobile/mobile-settings.css";

  let { onopen }: { onopen: (view: MobileSettingsView) => void } = $props();

  const CURSOR_ENTRIES = Object.entries(CURSOR_STYLES) as [string, Key][];
  // "화면 (테두리 번쩍임)" 은 폰 폭의 묶음에 안 들어간다 — 같은 값의 짧은 이름
  const BELL_ENTRIES = (Object.entries(BELL_MODES) as [string, Key][]).map(
    ([value, key]): [string, Key] => [value, value === "visual" ? "app.mobile.settings.bellVisual" : key],
  );

  const themeName = $derived(termThemeName(currentTermGroups(), settings.presetKey));
  const swatch = $derived.by(() => {
    const th = termThemeOf(settings.presetKey, settings.dynamicTerm, settings.userTermLookup, settings.dynamicFixedTerms);
    return {
      bg: th.background,
      dots: [th.foreground, th.red, th.green, th.blue].filter((c): c is string => typeof c === "string"),
    };
  });

  const pickCursor = committing(setCursorStyle);
  const pickBell = committing(setBell);
  const setPaste = committing(setConfirmMultilinePaste);
</script>

<div class="touch" data-mobile-terminal>
  <h3 class="label">{t("app.mobile.settings.termLook")}</h3>
  <div class="panel">
    <button type="button" class="row link" data-mobile-open="term-theme" onclick={() => onopen("term-theme")}>
      <span class="row-text">
        <span class="row-name">{t("settings.terminal.theme.label")}</span>
        {#if themeName}<span class="row-sub">{themeName}</span>{/if}
      </span>
      <span class="swatch" style:background={swatch.bg} aria-hidden="true">
        {#each swatch.dots as color, i (i)}<i style:background={color}></i>{/each}
      </span>
      <UiIcon name="chevron" size={16} />
    </button>
    <div class="row wrap" data-row="cursor">
      <span class="row-text">
        <span class="row-name">{t("settings.terminal.cursor.label")}</span>
      </span>
      <div class="seg" role="radiogroup" aria-label={t("settings.terminal.cursor.label")}>
        {#each CURSOR_ENTRIES as [value, key] (value)}
          <button
            type="button"
            role="radio"
            class:selected={settings.cursorStyle === value}
            aria-checked={settings.cursorStyle === value}
            data-cursor={value}
            onclick={() => pickCursor(value)}>{t(key)}</button
          >
        {/each}
      </div>
    </div>
  </div>

  <h3 class="label">{t("app.mobile.settings.termBehavior")}</h3>
  <div class="panel">
    <div class="row" data-row="paste-confirm">
      <span class="row-text">
        <span class="row-name">{t("settings.terminal.paste_confirm.label")}</span>
        <span class="row-sub">{t("settings.terminal.paste_confirm.summary")}</span>
      </span>
      <Toggle checked={settings.confirmMultilinePaste} label={t("settings.terminal.paste_confirm.label")} onchange={setPaste} />
    </div>
    <div class="row wrap" data-row="bell">
      <span class="row-text">
        <span class="row-name">{t("settings.terminal.bell.label")}</span>
      </span>
      <div class="seg" role="radiogroup" aria-label={t("settings.terminal.bell.label")}>
        {#each BELL_ENTRIES as [value, key] (value)}
          <button
            type="button"
            role="radio"
            class:selected={settings.bell === value}
            aria-checked={settings.bell === value}
            data-bell={value}
            onclick={() => pickBell(value)}>{t(key)}</button
          >
        {/each}
      </div>
    </div>
  </div>

  <p class="note">{t("app.mobile.settings.terminalNote")}</p>
</div>
