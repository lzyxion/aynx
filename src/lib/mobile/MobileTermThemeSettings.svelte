<!--
  폰 설정 › 터미널 › 터미널 테마 — 설정 › 터미널의 테마 고르개와 같은 후보(다크 · 라이트 · 내 테마). 누르면 바로 입히고 저장한다.
-->
<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import { settings, setTermPreset } from "$lib/settings.svelte.js";
  import { termThemeOf } from "$lib/theme";
  import { committing } from "$lib/mobile/settings-commit";
  import { currentTermGroups } from "$lib/mobile/full-settings.svelte.js";
  import type { TermThemeGroupId } from "$lib/mobile/settings-view";
  import "$lib/mobile/mobile-settings.css";

  const GROUP_LABEL: Record<TermThemeGroupId, Key> = {
    dark: "settings.terminal.theme.group.dark",
    light: "settings.terminal.theme.group.light",
    user: "settings.terminal.theme.group.user",
  };

  const groups = $derived(currentTermGroups());
  const pick = committing(setTermPreset);

  function swatchOf(key: string): { bg: string | undefined; dots: string[] } {
    const th = termThemeOf(key, settings.dynamicTerm, settings.userTermLookup, settings.dynamicFixedTerms);
    return {
      bg: th.background,
      dots: [th.foreground, th.red, th.green, th.blue].filter((c): c is string => typeof c === "string"),
    };
  }
</script>

<div class="touch" data-mobile-term-theme>
  {#each groups as g (g.id)}
    <h3 class="label" id="term-theme-{g.id}">{t(GROUP_LABEL[g.id])}</h3>
    <div class="panel" role="radiogroup" aria-labelledby="term-theme-{g.id}">
      {#each g.options as o (o.key)}
        {@const on = settings.presetKey === o.key}
        {@const sw = swatchOf(o.key)}
        <button type="button" class="row link" role="radio" aria-checked={on} data-term-theme={o.key} onclick={() => pick(o.key)}>
          <span class="swatch" style:background={sw.bg} aria-hidden="true">
            {#each sw.dots as color, i (i)}<i style:background={color}></i>{/each}
          </span>
          <span class="row-name">{o.label}</span>
          {#if on}<span class="check" aria-hidden="true"><UiIcon name="check" size={18} /></span>{/if}
        </button>
      {/each}
    </div>
  {/each}
  <p class="note">{t("app.mobile.settings.termThemeNote")}</p>
</div>

<style>
  .check {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--accent);
  }
</style>
