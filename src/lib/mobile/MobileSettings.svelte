<!--
  폰 설정 화면 — 전체 화면 덮개. 첫 화면은 "이 기기" 값(이 브라우저의 `localStorage` 에만 산다 · 메인 PC 의 `settings.toml` 에 쓰지 않는다)과 이 기기 관리.
  Aynx 폰 앱 안에서는 "이 기기" 맨 아래에 앱 버전 줄이 서고, 업데이트가 있으면 앱 업데이트 화면(`MobileAppUpdate`)으로 간다.
  [전체 설정 열기]는 메인 PC 와 함께 쓰는 설정의 폰 화면(`MobileFullSettings` 와 그 아래 `Mobile*Settings`)으로 간다. 데스크톱 설정 창은 폰 폭에서
  깨지므로 폰 배치에서는 뜨지 않는다(`app/dock` 의 `setSettingsOpener`). 지금 화면은 `app/mobile-sheets` 가 쥔다(휴대폰 '뒤로' 의 기록 칸과 함께 센다).
-->
<script lang="ts">
  import { pushOut } from "$lib/mobile/motion";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import { remoteDeviceId, remoteDeviceName } from "$lib/ipc";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { raiseVeil } from "$lib/app/veil.svelte.js";
  import { lockThisRemote, revokeRemoteDevice } from "$lib/app/remote-access.svelte.js";
  import { showNotice } from "$lib/app/notice";
  import {
    fitThisDevice,
    inputMode,
    keyStrip,
    setFitThisDevice,
    setInputMode,
    setKeyStrip,
    setThemeChoice,
    stepTerminalFont,
    terminalFontSize,
    themeChoice,
  } from "$lib/app/mobile.svelte.js";
  import {
    closeMobileOverlay,
    mobileSettingsBack,
    mobileSettingsView,
    setMobileSettingsView,
  } from "$lib/app/mobile-sheets.svelte.js";
  import type { MobileSettingsView } from "$lib/mobile/settings-route";
  import {
    FONT_MAX,
    FONT_MIN,
    INPUT_MODES,
    moveStrip,
    THEME_PREFS,
    toggleStrip,
    visibleStrip,
    type InputMode,
    type StripId,
    type ThemePref,
  } from "$lib/mobile/prefs";
  import { STRIP_KEYS } from "$lib/mobile/strip-keys";
  import MobileNotifySettings from "$lib/mobile/MobileNotifySettings.svelte";
  import MobileFullSettings from "$lib/mobile/MobileFullSettings.svelte";
  import MobileThemeSettings from "$lib/mobile/MobileThemeSettings.svelte";
  import MobileTerminalSettings from "$lib/mobile/MobileTerminalSettings.svelte";
  import MobileTermThemeSettings from "$lib/mobile/MobileTermThemeSettings.svelte";
  import MobileAiSettings from "$lib/mobile/MobileAiSettings.svelte";
  import MobileMcpSettings from "$lib/mobile/MobileMcpSettings.svelte";
  import MobileSecuritySettings from "$lib/mobile/MobileSecuritySettings.svelte";
  import MobileRemoteSettings from "$lib/mobile/MobileRemoteSettings.svelte";
  import MobileAppUpdate from "$lib/mobile/MobileAppUpdate.svelte";
  import { appUpdateRow } from "$lib/app/app-update.svelte.js";
  import "$lib/mobile/mobile-settings.css";

  const view = $derived(mobileSettingsView());

  const VIEW_TITLE: Record<Exclude<MobileSettingsView, "main">, Key> = {
    keys: "app.mobile.settings.keys",
    full: "app.mobile.settings.fullTitle",
    theme: "settings.nav.theme",
    terminal: "settings.nav.terminal",
    "term-theme": "app.mobile.settings.termTheme",
    ai: "settings.nav.ai",
    mcp: "settings.nav.mcp",
    notify: "app.mobile.settings.notify",
    security: "settings.nav.credentials",
    remote: "settings.nav.remote",
    "app-update": "app.mobile.appUpdate.title",
  };

  function go(next: MobileSettingsView): void {
    setMobileSettingsView(next);
  }

  // 화면을 옮기면 맨 위부터 — 앞 화면의 스크롤이 남으면 새 화면의 머리가 가려진다
  let bodyEl = $state<HTMLElement | null>(null);
  $effect(() => {
    void view;
    if (bodyEl) bodyEl.scrollTop = 0;
  });

  const font = $derived(terminalFontSize());
  const strip = $derived(keyStrip());
  const shown = $derived(visibleStrip(strip));
  const deviceId = remoteDeviceId();
  const appRow = $derived(appUpdateRow());

  const THEME_LABEL: Record<ThemePref, Key> = {
    main: "app.mobile.settings.theme.main",
    system: "app.mobile.settings.theme.system",
    light: "app.mobile.settings.theme.light",
    dark: "app.mobile.settings.theme.dark",
  };

  const INPUT_LABEL: Record<InputMode, Key> = {
    field: "app.mobile.settings.inputMode.field",
    direct: "app.mobile.settings.inputMode.direct",
  };


  function lockNow() {
    closeMobileOverlay();
    raiseVeil();
  }

  async function disconnect() {
    const ok = await askConfirm(t("app.mobile.settings.disconnect.body"), {
      title: t("app.mobile.settings.disconnect"),
      okLabel: t("app.mobile.settings.disconnect.ok"),
      kind: "warning",
    }).catch(() => false);
    if (ok) await lockThisRemote();
  }

  async function unpair() {
    if (!deviceId) return;
    const ok = await askConfirm(t("app.mobile.settings.unpair.body", { name: remoteDeviceName() || "?" }), {
      title: t("app.mobile.settings.unpair"),
      okLabel: t("app.mobile.settings.unpair.ok"),
      kind: "warning",
      danger: true,
    }).catch(() => false);
    if (!ok) return;
    try {
      await revokeRemoteDevice(deviceId);
    } catch (e) {
      showNotice(String(e));
    }
  }

  function move(id: StripId, by: -1 | 1) {
    setKeyStrip(moveStrip(strip, id, by));
  }

  let closeBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    closeBtn?.focus({ preventScroll: true });
  });

  /** 한 칸씩 오른다 — 하위 화면의 칸(이름 바꾸기 등)이 먼저 Esc 를 쓰면 여기 오지 않는다 */
  function onkeydown(ev: KeyboardEvent) {
    if (ev.key !== "Escape" || ev.defaultPrevented) return;
    ev.preventDefault();
    ev.stopPropagation();
    mobileSettingsBack();
  }
</script>

<div
  class="msettings"
  out:pushOut|global
  role="dialog"
  aria-modal="true"
  aria-labelledby="mobile-settings-title"
  tabindex="-1"
  data-mobile-settings-view={view}
  {onkeydown}
>
  <header class="head">
    {#if view !== "main"}
      <button type="button" class="round" title={t("app.mobile.back")} aria-label={t("app.mobile.back")} data-mobile-back onclick={mobileSettingsBack}
        ><UiIcon name="chevron-left" size={20} /></button
      >
      <h2 id="mobile-settings-title" class="title">{t(VIEW_TITLE[view])}</h2>
    {:else}
      <h2 id="mobile-settings-title" class="title">{t("app.mobile.settings.title")}</h2>
    {/if}
    <span class="spacer"></span>
    <button
      type="button"
      class="round"
      bind:this={closeBtn}
      title={t("app.mobile.picker.close")}
      aria-label={t("app.mobile.picker.close")}
      onclick={closeMobileOverlay}><UiIcon name="close" size={18} /></button
    >
  </header>

  <div class="body" bind:this={bodyEl}>
    {#if view === "full"}
      <MobileFullSettings onopen={go} />
    {:else if view === "theme"}
      <MobileThemeSettings />
    {:else if view === "terminal"}
      <MobileTerminalSettings onopen={go} />
    {:else if view === "term-theme"}
      <MobileTermThemeSettings />
    {:else if view === "ai"}
      <MobileAiSettings />
    {:else if view === "mcp"}
      <MobileMcpSettings />
    {:else if view === "notify"}
      <MobileNotifySettings />
    {:else if view === "security"}
      <MobileSecuritySettings />
    {:else if view === "remote"}
      <MobileRemoteSettings />
    {:else if view === "app-update"}
      <MobileAppUpdate />
    {:else if view === "keys"}
      <p class="hint">{t("app.mobile.settings.keys.hint")}</p>
      <ul class="panel keys">
        {#each strip.order as id, i (id)}
          {@const k = STRIP_KEYS[id]}
          {@const on = !strip.hidden.includes(id)}
          <li class="row">
            <span class="chip" class:off={!on}>{k.label}</span>
            <span class="row-name">{t(k.name)}</span>
            <button
              type="button"
              class="mini"
              disabled={i === 0}
              aria-label={t("app.mobile.settings.keys.up", { name: t(k.name) })}
              onclick={() => move(id, -1)}><UiIcon name="chevron-up" size={18} /></button
            >
            <button
              type="button"
              class="mini"
              disabled={i === strip.order.length - 1}
              aria-label={t("app.mobile.settings.keys.down", { name: t(k.name) })}
              onclick={() => move(id, 1)}><UiIcon name="chevron-down" size={18} /></button
            >
            <Toggle checked={on} label={t("app.mobile.settings.keys.show", { name: t(k.name) })} onchange={() => setKeyStrip(toggleStrip(strip, id))} />
          </li>
        {/each}
      </ul>
    {:else}
      <h3 class="label">{t("app.mobile.settings.device")}</h3>
      <div class="panel">
        <div class="row">
          <span class="row-name">{t("app.mobile.settings.font")}</span>
          <div class="stepper" role="group" aria-label={t("app.mobile.settings.font")}>
            <button type="button" class="mini" disabled={font <= FONT_MIN} aria-label={t("app.mobile.settings.font.down")} onclick={() => stepTerminalFont(-1)}
              >−</button
            >
            <span class="value" aria-live="polite">{font}</span>
            <button type="button" class="mini" disabled={font >= FONT_MAX} aria-label={t("app.mobile.settings.font.up")} onclick={() => stepTerminalFont(1)}
              >+</button
            >
          </div>
        </div>
        <div class="row">
          <span class="row-text">
            <span class="row-name">{t("app.mobile.fit")}</span>
          </span>
          <Toggle checked={fitThisDevice()} label={t("app.mobile.fit")} onchange={(on) => setFitThisDevice(on)} />
        </div>
        <div class="row">
          <span class="row-name">{t("app.mobile.settings.inputMode")}</span>
          <div class="seg" role="radiogroup" aria-label={t("app.mobile.settings.inputMode")}>
            {#each INPUT_MODES as mode (mode)}
              <button
                type="button"
                role="radio"
                class:selected={inputMode() === mode}
                aria-checked={inputMode() === mode}
                onclick={() => setInputMode(mode)}>{t(INPUT_LABEL[mode])}</button
              >
            {/each}
          </div>
        </div>
        <button type="button" class="row link" onclick={() => go("keys")}>
          <span class="row-text">
            <span class="row-name">{t("app.mobile.settings.keys")}</span>
            <span class="chips" aria-hidden="true">
              {#each shown as id (id)}<span class="chip small">{STRIP_KEYS[id].label}</span>{/each}
            </span>
          </span>
          <UiIcon name="chevron" size={16} />
        </button>
        <div class="row">
          <span class="row-name">{t("app.mobile.settings.theme")}</span>
          <div class="seg" role="radiogroup" aria-label={t("app.mobile.settings.theme")}>
            {#each THEME_PREFS as pref (pref)}
              <button
                type="button"
                role="radio"
                class:selected={themeChoice() === pref}
                aria-checked={themeChoice() === pref}
                onclick={() => setThemeChoice(pref)}>{t(THEME_LABEL[pref])}</button
              >
            {/each}
          </div>
        </div>
        <!-- Aynx 폰 앱 안에서만(다리가 없으면 none). 권할 것이 있을 때만 누를 수 있다 -->
        {#if appRow.kind === "available" || appRow.kind === "manual"}
          <button type="button" class="row link" data-app-version={appRow.kind} onclick={() => go("app-update")}>
            <span class="row-text">
              <span class="row-name">{t("app.mobile.appUpdate.row")}</span>
              <span class="row-sub"
                >{appRow.kind === "available"
                  ? t("app.mobile.appUpdate.row.available", { version: appRow.version })
                  : t("app.mobile.appUpdate.row.manual")}</span
              >
            </span>
            <UiIcon name="chevron" size={16} />
          </button>
        {:else if appRow.kind !== "none"}
          <div class="row" data-app-version={appRow.kind}>
            <span class="row-text">
              <span class="row-name">{t("app.mobile.appUpdate.row")}</span>
              <span class="row-sub">{appRow.kind === "latest" ? t("app.mobile.appUpdate.row.latest", { current: appRow.current }) : appRow.current}</span>
            </span>
          </div>
        {/if}
      </div>

      <h3 class="label">{t("app.mobile.settings.manage")}</h3>
      <div class="panel">
        <button type="button" class="row link" onclick={lockNow}>
          <span class="row-ico" aria-hidden="true"><UiIcon name="lock" size={18} /></span>
          <span class="row-name">{t("app.mobile.settings.lock")}</span>
        </button>
        <button type="button" class="row link" onclick={() => void disconnect()}>
          <span class="row-ico" aria-hidden="true"><UiIcon name="power" size={18} /></span>
          <span class="row-name">{t("app.mobile.settings.disconnect")}</span>
        </button>
        {#if deviceId}
          <button type="button" class="row link danger" onclick={() => void unpair()}>
            <span class="row-ico" aria-hidden="true"><UiIcon name="remote" size={18} /></span>
            <span class="row-name">{t("app.mobile.settings.unpair")}</span>
          </button>
        {/if}
      </div>
    {/if}
  </div>

  {#if view === "main"}
    <footer class="foot">
      <button type="button" class="pill" data-mobile-full onclick={() => go("full")}>
        {t("app.mobile.settings.full")}
        <UiIcon name="chevron" size={16} />
      </button>
    </footer>
  {/if}
</div>

<style>
  .msettings {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: var(--app-h, 100dvh);
    z-index: 90;
    display: flex;
    flex-direction: column;
    background: var(--m3-surface);
    color: var(--fg-1);
    outline: none;
  }
  @media (prefers-reduced-motion: no-preference) {
    .msettings {
      animation: msettings-in 280ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  }
  @keyframes msettings-in {
    from {
      transform: translateX(100%);
    }
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-3) var(--space-2) var(--space-4);
  }
  .title {
    margin: 0;
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
  }
  .spacer {
    flex: 1 1 auto;
  }
  .round {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    cursor: pointer;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 var(--space-3) var(--space-3);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chip {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 36px;
    height: 30px;
    padding: 0 6px;
    border-radius: 8px;
    background: var(--m3-surface-container-highest);
    color: var(--fg-1);
    font-size: 13px;
  }
  .chip.small {
    min-width: 0;
    height: 22px;
    padding: 0 6px;
    font-size: 11px;
    color: var(--fg-2);
  }
  .chip.off {
    opacity: 0.4;
  }
  .keys .row {
    gap: var(--space-2);
  }
  .foot {
    flex: 0 0 auto;
    padding: var(--space-2) var(--space-3) var(--space-3);
  }
  .pill {
    width: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    height: 48px;
    border: 0;
    border-radius: 999px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    font: inherit;
    font-size: var(--t-md);
    cursor: pointer;
  }
  .round:focus-visible,
  .pill:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
