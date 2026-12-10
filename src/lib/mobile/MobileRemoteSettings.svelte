<!--
  폰 설정 › 원격 접속 — 페어링된 기기 목록과 끊기 · 끄기. 원격 창은 원격 접속을 끌 수만 있고 켜기 · 이름 · 포트 · 로컬 서버 보기는
  메인 PC 에서만 바꾼다(`remote/deny.rs` 의 `settings_home_only`). 이 기기는 첫 화면의 [이 기기 페어링 해제]로 지우므로 [폐기]를 두지 않는다.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { remoteDeviceId } from "$lib/ipc";
  import { setRemoteEnabled } from "$lib/settings.svelte.js";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { showNotice } from "$lib/app/notice";
  import {
    disconnectAllRemote,
    refreshRemoteAccess,
    remoteDevices,
    renameRemoteDevice,
    revokeRemoteDevice,
  } from "$lib/app/remote-access.svelte.js";
  import StatusChip from "$lib/settings/StatusChip.svelte";
  import { commitSettings } from "$lib/mobile/settings-commit";
  import { pairedDay, thisDeviceFirst } from "$lib/mobile/settings-view";
  import "$lib/mobile/mobile-settings.css";

  const thisId = remoteDeviceId();
  const devices = $derived(thisDeviceFirst(remoteDevices(), thisId));
  const openCount = $derived(devices.filter((d) => d.unlocked).length);

  let busy = $state(false);
  let editing = $state<string | null>(null);
  let draft = $state("");
  /** 데스크톱과 같은 두 번 누르기 — 처음 누르면 단추가 [폐기 확인]이 된다 */
  let confirmRevoke = $state<string | null>(null);
  let nameInput = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (editing !== null) nameInput?.focus();
  });

  async function act(fn: () => Promise<unknown>): Promise<void> {
    busy = true;
    try {
      await fn();
    } catch (e) {
      showNotice(String(e));
    } finally {
      busy = false;
    }
  }

  function startRename(id: string, name: string): void {
    editing = id;
    draft = name;
    confirmRevoke = null;
  }

  function saveRename(id: string): void {
    const name = draft.trim();
    if (!name) return;
    void act(async () => {
      await renameRemoteDevice(id, name);
      editing = null;
    });
  }

  function revoke(id: string): void {
    if (confirmRevoke !== id) {
      confirmRevoke = id;
      return;
    }
    confirmRevoke = null;
    void act(() => revokeRemoteDevice(id));
  }

  async function turnOff(): Promise<void> {
    const ok = await askConfirm(t("app.mobile.settings.remoteOffBody"), {
      title: t("app.mobile.settings.remoteOff"),
      okLabel: t("app.mobile.settings.remoteOffOk"),
      kind: "warning",
      danger: true,
    }).catch(() => false);
    if (!ok) return;
    setRemoteEnabled(false);
    commitSettings();
  }

  onMount(() => {
    void refreshRemoteAccess();
  });
</script>

<div class="touch" data-mobile-remote>
  <h3 class="label">
    {t("settings.remote.devices.subhead")} · {t("settings.remote.devices.open", { n: openCount })} · {t("settings.remote.devices.total", {
      n: devices.length,
    })}
  </h3>
  <div class="panel">
    {#if devices.length === 0}
      <p class="hint">{t("settings.remote.devices.empty")}</p>
    {/if}
    {#each devices as d (d.id)}
      {@const mine = d.id === thisId}
      <div class="row wrap" data-remote-device={d.id}>
        {#if editing === d.id}
          <input
            class="rename"
            type="text"
            maxlength="80"
            bind:this={nameInput}
            bind:value={draft}
            aria-label={t("settings.remote.devices.rename.aria", { name: d.name })}
            onkeydown={(e) => {
              if (e.key === "Enter") saveRename(d.id);
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                editing = null;
              }
            }}
          />
          <button type="button" class="mbtn" disabled={busy || !draft.trim()} onclick={() => saveRename(d.id)}
            >{t("settings.remote.devices.rename.save")}</button
          >
          <button type="button" class="mbtn" onclick={() => (editing = null)}>{t("settings.remote.devices.rename.cancel")}</button>
        {:else}
          <span class="row-text">
            <span class="row-name dname">
              <span class="ellipsis">{d.name}</span>
              {#if mine}<StatusChip tone="info">{t("app.mobile.settings.device")}</StatusChip>{/if}
            </span>
            <span class="row-sub"
              >{d.unlocked ? t("settings.remote.devices.unlocked") : t("app.mobile.settings.deviceClosed")} · {t(
                "settings.remote.devices.created",
                { when: pairedDay(d.created, new Date()) },
              )}</span
            >
          </span>
          <span class="acts">
            <button type="button" class="mbtn" disabled={busy} data-device-rename={d.id} onclick={() => startRename(d.id, d.name)}
              >{t("app.mobile.settings.deviceRename")}</button
            >
            {#if !mine}
              <button
                type="button"
                class="mbtn danger"
                disabled={busy}
                aria-label={t("settings.remote.devices.revoke.aria", { name: d.name })}
                data-device-revoke={d.id}
                onclick={() => revoke(d.id)}
                >{confirmRevoke === d.id ? t("settings.remote.devices.revoke.confirm") : t("settings.remote.devices.revoke")}</button
              >
            {/if}
          </span>
        {/if}
      </div>
    {/each}
  </div>

  <h3 class="label">{t("app.mobile.settings.cut")}</h3>
  <div class="panel">
    <button type="button" class="row link" disabled={busy} data-remote-disconnect-all onclick={() => void act(disconnectAllRemote)}>
      <span class="row-ico" aria-hidden="true"><UiIcon name="power" size={18} /></span>
      <span class="row-text">
        <span class="row-name">{t("settings.remote.disconnectAll")}</span>
        <span class="row-sub">{t("app.mobile.settings.disconnectAllSub")}</span>
      </span>
    </button>
    <button type="button" class="row link danger" disabled={busy} data-remote-off onclick={() => void turnOff()}>
      <span class="row-ico" aria-hidden="true"><UiIcon name="stop" size={18} /></span>
      <span class="row-text">
        <span class="row-name">{t("app.mobile.settings.remoteOff")}</span>
        <span class="row-sub">{t("app.mobile.settings.remoteOffSub")}</span>
      </span>
    </button>
  </div>

  <p class="note">{t("app.mobile.settings.remoteNote")}</p>
</div>

<style>
  .dname {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ellipsis {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .acts {
    flex: 0 0 auto;
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
  /* 16px 아래면 iOS 가 칸에 포커스할 때 화면을 확대한다 */
  .rename {
    box-sizing: border-box;
    flex: 1 1 140px;
    min-width: 0;
    height: 44px;
    padding: 0 12px;
    border: 1px solid transparent;
    border-radius: 12px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    font: inherit;
    font-size: 16px;
  }
  .rename:focus {
    outline: none;
    border-color: var(--focus-ring);
  }
</style>
