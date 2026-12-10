<!--
  폰 설정 › 보안 — 볼트 상태와 무입력 자동 잠금만. 잠금은 가림막 하나라(볼트만 잠그는 단추는 두지 않는다 · docs/invariants.md 전문 2)
  [잠그기]는 덮개를 닫고 가림막을 건다. 볼트 값 · 항목 이름은 이 화면에 오지 않는다.
  데스크톱 보안 섹션과 같은 들어가기 관문(`passVaultGate`)을 지나야 줄이 보인다 — 자동 잠금은 메인 PC 까지 걸리는 값이다.
  통과는 이 화면 상태뿐이라 화면을 나갔다 오면(이 컴포넌트가 새로 그려지면) 다시 묻는다.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import { settings, setIdleLockMin, IDLE_LOCK_STEPS } from "$lib/settings.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { passVaultGate, refreshVault, vaultBusy, vaultStatus } from "$lib/app/vault.svelte.js";
  import { VAULT_GATE_TITLE, vaultGateButton, vaultGateKind } from "$lib/settings/credentials-view";
  import { raiseVeil } from "$lib/app/veil.svelte.js";
  import { closeMobileOverlay } from "$lib/app/mobile-sheets.svelte.js";
  import StatusChip from "$lib/settings/StatusChip.svelte";
  import { committing } from "$lib/mobile/settings-commit";
  import { MOBILE_GATE_NOTE, stepAlong } from "$lib/mobile/settings-view";
  import "$lib/mobile/mobile-settings.css";

  const STATE: Record<"absent" | "locked" | "unlocked", { label: Key; tone: "ok" | "idle" | "off" }> = {
    unlocked: { label: "settings.credentials.state.open", tone: "ok" },
    locked: { label: "settings.credentials.state.locked", tone: "idle" },
    absent: { label: "settings.credentials.state.absent", tone: "off" },
  };

  const vault = $derived(vaultStatus());
  const idle = $derived(settings.idleLockMin);
  const down = $derived(stepAlong(IDLE_LOCK_STEPS, idle, -1));
  const up = $derived(stepAlong(IDLE_LOCK_STEPS, idle, 1));
  const setIdle = committing(setIdleLockMin);

  let passed = $state(false);
  let gateBusy = $state(false);
  const gateKind = $derived(vaultGateKind(vault));

  async function pass(): Promise<void> {
    if (gateBusy) return;
    gateBusy = true;
    try {
      passed = await passVaultGate();
    } finally {
      gateBusy = false;
    }
  }

  // 보는 사이 볼트가 잠기면 다시 관문 — 데스크톱 섹션과 같은 규칙
  $effect(() => {
    if (passed && vault.state === "locked") passed = false;
  });

  function lockNow(): void {
    closeMobileOverlay();
    raiseVeil();
  }

  onMount(() => {
    void refreshVault();
  });
</script>

<div class="touch" data-mobile-security>
  {#if !passed}
  <div class="gate panel" role="group" aria-labelledby="m-gate-title" aria-describedby="m-gate-note" data-mobile-gate={gateKind}>
    <span class="gate-icon" aria-hidden="true"><UiIcon name="lock" size={22} /></span>
    <h3 class="gate-title" id="m-gate-title">{t(VAULT_GATE_TITLE[gateKind])}</h3>
    <p class="gate-note" id="m-gate-note">{t(MOBILE_GATE_NOTE[gateKind])}</p>
    <button type="button" class="mbtn primary" disabled={gateBusy || vaultBusy()} data-mobile-gate-pass onclick={() => void pass()}
      >{t(vaultGateButton(gateKind))}</button
    >
  </div>
  {:else}
  <h3 class="label">{t("app.mobile.settings.vault")}</h3>
  <div class="panel">
    <div class="row" data-row="vault-state" data-vault-state={vault.state}>
      <span class="row-text">
        <span class="row-name">{t("settings.credentials.state.label")}</span>
        {#if vault.state === "unlocked" && vault.hasMaster}
          <span class="row-sub">{t("settings.credentials.state.open.master")}</span>
        {/if}
      </span>
      <span class="trail">
        <StatusChip tone={STATE[vault.state].tone}>{t(STATE[vault.state].label)}</StatusChip>
        {#if vault.state === "unlocked"}
          <button type="button" class="mbtn" data-vault-lock onclick={lockNow}>{t("app.mobile.settings.vaultLock")}</button>
        {/if}
      </span>
    </div>
    <div class="row" data-row="idle-lock">
      <span class="row-text">
        <span class="row-name">{t("settings.general.idle.label")}</span>
        <span class="row-sub">{t("app.mobile.settings.idleSub")}</span>
      </span>
      <div class="stepper" role="group" aria-label={t("settings.general.idle.label")}>
        <button
          type="button"
          class="mini"
          disabled={down === null}
          aria-label={t("app.mobile.settings.idleDown")}
          data-idle-step="-1"
          onclick={() => down !== null && setIdle(down)}>−</button
        >
        <span class="value idle" aria-live="polite" data-idle-value
          >{idle === 0 ? t("settings.general.idle.off") : t("settings.general.idle.minutes", { min: idle })}</span
        >
        <button
          type="button"
          class="mini"
          disabled={up === null}
          aria-label={t("app.mobile.settings.idleUp")}
          data-idle-step="1"
          onclick={() => up !== null && setIdle(up)}>+</button
        >
      </div>
    </div>
  </div>
  {/if}
  <p class="note">{t("app.mobile.settings.securityNote")}</p>
</div>

<style>
  /* 데스크톱 보안 섹션의 관문 카드와 같은 구성 — 폰 줄 판 위에 가운데로 */
  .gate {
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-5) var(--space-4);
    text-align: center;
  }
  .gate-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    border-radius: calc(var(--radius-surface-inner) - 2px);
    color: var(--control-sel-fg);
    background: var(--control-sel-bg);
  }
  .gate-title {
    margin: 0;
    font-size: var(--t-md);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
  }
  .gate-note {
    margin: 0;
    font-size: var(--t-sm);
    line-height: 1.55;
    color: var(--fg-2);
    word-break: keep-all;
  }
  .trail {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .idle {
    min-width: 40px;
    font-size: var(--t-sm);
  }
</style>
