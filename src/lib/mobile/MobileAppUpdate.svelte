<!--
  폰 설정 › 앱 업데이트 — Aynx 폰 앱을 메인 PC 의 버전으로 올린다. [업데이트]는 그 판의 APK 를 바깥 브라우저로 열 뿐이고,
  설치는 사람이 받기 완료 알림을 눌러 Android 설치 창에서 한다. 상태는 `app/app-update` 가 쥐고, 이 화면은 그리기만 한다.
-->
<script lang="ts">
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { mobileSettingsBack } from "$lib/app/mobile-sheets.svelte.js";
  import { appUpdateRow, openAppApk, skipAppVersion } from "$lib/app/app-update.svelte.js";
  import "$lib/mobile/mobile-settings.css";

  const row = $derived(appUpdateRow());

  function skip(version: string): void {
    skipAppVersion(version);
    mobileSettingsBack();
  }
</script>

<div class="aupd" data-app-update={row.kind}>
  {#if row.kind !== "none"}
    <div class="panel">
      {#if row.current !== null}
        <div class="row">
          <span class="row-name">{t("app.mobile.appUpdate.phone")}</span>
          <span class="muted num">{row.current}</span>
        </div>
      {/if}
      {#if row.kind === "available"}
        <div class="row">
          <span class="row-name">{t("app.mobile.appUpdate.pc")}</span>
          <span class="muted num">{row.version}</span>
        </div>
      {/if}
    </div>

    {#if row.kind === "available"}
      <p class="hint">{t("app.mobile.appUpdate.hint")}</p>
      <div class="acts">
        <button type="button" class="mbtn" data-app-update-act="skip" onclick={() => skip(row.version)}>{t("app.mobile.appUpdate.skip")}</button>
        <button type="button" class="mbtn primary" data-app-update-act="update" onclick={openAppApk}>{t("app.mobile.appUpdate.update")}</button>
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
</style>
