<!--
  폰 설정 › 전체 설정 — 메인 PC 와 함께 쓰는 설정(`settings.toml`)의 폰 입구. 묶음 · 순서 · 이름은 데스크톱 설정 창의 섹션 그대로다.
  자동 승인(`[automation]`)은 원격 창의 칸 단위 문(`remote/deny.rs` 의 `settings_home_only`)이 막는 칸이라 읽기 전용 줄이다.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import { settings, LANGUAGES, LANGUAGE_AUTO, LANGUAGE_NAMES, setLanguage, CURSOR_STYLES } from "$lib/settings.svelte.js";
  import { agentEnabled } from "$lib/agent-enabled";
  import { activeProfileId, findThemeProfile, loadThemeProfiles } from "$lib/theme-profiles.svelte.js";
  import { refreshVault, vaultStatus } from "$lib/app/vault.svelte.js";
  import { refreshRemoteAccess, remoteDevices } from "$lib/app/remote-access.svelte.js";
  import { notifyPermissionState, type NotifyPermission } from "$lib/app/os-notify";
  import { committing } from "$lib/mobile/settings-commit";
  import { currentTermGroups, loadPhoneAgents, phoneAgents } from "$lib/mobile/full-settings.svelte.js";
  import { termThemeName } from "$lib/mobile/settings-view";
  import type { MobileSettingsView } from "$lib/mobile/settings-route";
  import "$lib/mobile/mobile-settings.css";

  let { onopen }: { onopen: (view: MobileSettingsView) => void } = $props();

  const PERM_SUMMARY: Record<NotifyPermission, Key> = {
    granted: "app.mobile.settings.notify.summary.granted",
    default: "app.mobile.settings.notify.summary.default",
    denied: "app.mobile.settings.notify.summary.denied",
    unsupported: "app.mobile.settings.notify.summary.unsupported",
  };
  const VAULT_STATE: Record<"absent" | "locked" | "unlocked", Key> = {
    absent: "settings.credentials.state.absent",
    locked: "settings.credentials.state.locked",
    unlocked: "settings.credentials.state.open",
  };

  const LANGUAGE_CHOICES = [
    { value: LANGUAGE_AUTO, label: () => t("app.mobile.settings.languageAuto") },
    ...Object.keys(LANGUAGES).map((key) => ({ value: key, label: () => LANGUAGE_NAMES[key as keyof typeof LANGUAGES] })),
  ];
  const language = $derived(settings.current.app.language ?? LANGUAGE_AUTO);
  const pickLanguage = committing(setLanguage);

  const profileName = $derived.by(() => {
    const id = activeProfileId();
    return id === null ? "" : (findThemeProfile(id)?.name ?? "");
  });
  const terminalSub = $derived(
    t("app.mobile.settings.terminalSub", {
      theme: termThemeName(currentTermGroups(), settings.presetKey),
      cursor: t(CURSOR_STYLES[settings.cursorStyle]),
    }),
  );
  const agentsSub = $derived.by(() => {
    const on = phoneAgents().filter((a) => agentEnabled(a.id, settings.disabledAgents));
    return on.length > 0 ? on.map((a) => a.display).join(" · ") : t("app.mobile.settings.aiNone");
  });
  // 세션 서버 줄은 데스크톱 MCP 목록처럼 늘 맨 위에 있다
  const mcpCount = $derived((settings.current.ai.mcp_servers ?? []).length + 1);
  const autoApprove = $derived(settings.automationPrefs.auto_approve === true);
  const securitySub = $derived.by(() => {
    const state = t(VAULT_STATE[vaultStatus().state]);
    const min = settings.idleLockMin;
    return min > 0
      ? t("app.mobile.settings.securitySubIdle", { state, min })
      : t("app.mobile.settings.securitySubNoIdle", { state });
  });
  /** 화면을 옮길 때마다 새로 그려지므로 알림 화면에서 허용하고 돌아오면 다시 읽힌다 */
  const perm = notifyPermissionState();

  onMount(() => {
    loadPhoneAgents();
    void loadThemeProfiles();
    void refreshVault();
    void refreshRemoteAccess();
  });
</script>

{#snippet link(view: MobileSettingsView, name: string, sub: string)}
  <button type="button" class="row link" data-mobile-open={view} onclick={() => onopen(view)}>
    <span class="row-text">
      <span class="row-name">{name}</span>
      {#if sub}<span class="row-sub">{sub}</span>{/if}
    </span>
    <UiIcon name="chevron" size={16} />
  </button>
{/snippet}

<div class="touch" data-mobile-full-settings>
  <p class="hint">{t("app.mobile.settings.fullHint")}</p>

  <div class="panel" data-group="look">
    {@render link("theme", t("settings.nav.theme"), profileName)}
    <div class="row wrap" data-row="language">
      <span class="row-text">
        <span class="row-name">{t("settings.general.language.label")}</span>
      </span>
      <div class="seg" role="radiogroup" aria-label={t("settings.general.language.label")}>
        {#each LANGUAGE_CHOICES as c (c.value)}
          <button
            type="button"
            role="radio"
            class:selected={language === c.value}
            aria-checked={language === c.value}
            data-lang={c.value}
            onclick={() => pickLanguage(c.value)}>{c.label()}</button
          >
        {/each}
      </div>
    </div>
  </div>

  <div class="panel" data-group="terminal">
    {@render link("terminal", t("settings.nav.terminal"), terminalSub)}
  </div>

  <div class="panel" data-group="ai">
    {@render link("ai", t("settings.nav.ai"), agentsSub)}
    {@render link("mcp", t("settings.nav.mcp"), t("app.mobile.settings.mcpSub", { n: mcpCount }))}
    <!-- 자동 승인 — 메인 PC 전용 칸(`[automation]`) · 원격에서는 보기만 -->
    <div class="row" data-row="auto-approve">
      <span class="row-text">
        <span class="row-name">{t("app.mobile.settings.autoApprove")}</span>
        <span class="row-sub">{autoApprove ? t("app.mobile.settings.on") : t("app.mobile.settings.off")}</span>
      </span>
      <span class="muted">{t("app.mobile.settings.homeOnly")}</span>
    </div>
    {@render link("notify", t("app.mobile.settings.notify"), t(PERM_SUMMARY[perm]))}
  </div>

  <div class="panel" data-group="security">
    {@render link("security", t("settings.nav.credentials"), securitySub)}
    {@render link("remote", t("settings.nav.remote"), t("app.mobile.settings.remoteSub", { n: remoteDevices().length }))}
  </div>

  <p class="note">{t("app.mobile.settings.fullNote")}</p>
</div>
