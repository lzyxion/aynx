<!--
  폰 설정 › 앱 업데이트 — Aynx 폰 앱을 메인 PC 의 버전으로 올린다. 사람이 [업데이트]를 눌러야 앱이 받기 시작하고, 받은 뒤에는 앱이 바로 설치로 넘긴다.
  상태는 `app/app-update` 가 쥐고, 이 화면은 그리기만 한다. 0.1.15 앱(스스로 업데이트하지 못함)은 릴리스 페이지로 보낸다.
-->
<script lang="ts">
  import BusyRing from "$lib/BusyRing.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { mobileSettingsBack } from "$lib/app/mobile-sheets.svelte.js";
  import {
    appUpdateView,
    beginAppUpdate,
    cancelAppUpdate,
    openReleasePage,
    skipAppVersion,
  } from "$lib/app/app-update.svelte.js";
  import { failText } from "$lib/mobile/app-update";
  import "$lib/mobile/mobile-settings.css";

  const view = $derived(appUpdateView());

  function skip(version: string): void {
    skipAppVersion(version);
    mobileSettingsBack();
  }
</script>

<div class="aupd" data-app-update={view.kind}>
  {#if view.kind === "manual"}
    <p class="hint">{t("app.mobile.appUpdate.manual")}</p>
    <div class="acts">
      <button type="button" class="mbtn primary" data-app-update-act="releases" onclick={openReleasePage}>{t("app.mobile.appUpdate.openReleases")}</button>
    </div>
  {:else if view.kind !== "none"}
    <div class="panel">
      <div class="row">
        <span class="row-name">{t("app.mobile.appUpdate.phone")}</span>
        <span class="muted num">{view.current}</span>
      </div>
      {#if view.kind !== "current"}
        <div class="row">
          <span class="row-name">{t("app.mobile.appUpdate.pc")}</span>
          <span class="muted num">{view.version}</span>
        </div>
      {/if}
    </div>

    {#if view.kind === "available"}
      <p class="hint">{t("app.mobile.appUpdate.hint")}</p>
      <div class="acts">
        <button type="button" class="mbtn" data-app-update-act="skip" onclick={() => skip(view.version)}>{t("app.mobile.appUpdate.skip")}</button>
        <button type="button" class="mbtn primary" data-app-update-act="update" onclick={beginAppUpdate}>{t("app.mobile.appUpdate.update")}</button>
      </div>
    {:else if view.kind === "downloading"}
      <div class="progress">
        <div
          class="bar"
          role="progressbar"
          aria-label={t("app.mobile.appUpdate.downloadingPlain")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.pct ?? undefined}
        >
          <div class="fill" class:unknown={view.pct === null} style:width={view.pct === null ? undefined : `${view.pct}%`}></div>
        </div>
        <p class="line">
          <span>{view.pct === null ? t("app.mobile.appUpdate.downloadingPlain") : t("app.mobile.appUpdate.downloading", { pct: view.pct })}</span>
          <span
            >{view.total === null
              ? t("app.mobile.appUpdate.sizeOnly", { received: view.received })
              : t("app.mobile.appUpdate.size", { received: view.received, total: view.total })}</span
          >
        </p>
      </div>
      <div class="acts">
        <button type="button" class="mbtn" data-app-update-act="cancel" onclick={cancelAppUpdate}>{t("app.actions.cancel")}</button>
      </div>
    {:else if view.kind === "installing"}
      <p class="busy" role="status"><BusyRing size={16} />{t("app.mobile.appUpdate.installing")}</p>
    {:else if view.kind === "failed"}
      <p class="fail" role="alert">{t(failText(view.reason))}</p>
      <div class="acts">
        <button type="button" class="mbtn" data-app-update-act="skip" onclick={() => skip(view.version)}>{t("app.mobile.appUpdate.skip")}</button>
        <button type="button" class="mbtn primary" data-app-update-act="retry" onclick={beginAppUpdate}>{t("app.mobile.appUpdate.retry")}</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .num {
    font-variant-numeric: tabular-nums;
  }
  .acts {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: var(--space-2);
    margin-top: var(--space-3);
  }
  .acts .mbtn {
    width: 100%;
  }
  .progress {
    margin: var(--space-3) var(--space-2) 0;
  }
  .bar {
    height: 6px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--line);
  }
  .fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width 200ms ease;
  }
  .fill.unknown {
    width: 30%;
  }
  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    margin: 4px 0 0;
    color: var(--fg-2);
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
  }
  .busy {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-3) var(--space-2) 0;
    color: var(--fg-2);
    font-size: var(--t-sm);
  }
  .fail {
    margin: var(--space-3) 0 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--err-soft);
    color: var(--fg-1);
    font-size: var(--t-sm);
  }
</style>
