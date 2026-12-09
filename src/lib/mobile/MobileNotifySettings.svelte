<!--
  폰 설정 › 알림 — 데스크톱 알림 섹션의 폰 판. 값은 메인 PC 의 `settings.toml` 이고 [저장] 없이 바꾸는 즉시 저장한다.
  원격 알림은 채널 스위치(메신저 셋 + Aynx 폰 앱 `phone_app`) · 전송 조건 · 자리 비움 시간만 둔다. 폰 앱 알림의 나머지 규칙은 메인 PC 의
  설정 › 알림 › 원격 알림이 정한다. 연결(토큰 · 웹훅 · 짝짓기)은 메인 PC 에서만 하고, 메신저 채널 스위치는 다리도 여는 문이라 켜지 못한다
  (끄기는 된다 · `remote/deny.rs` `settings_home_only`).
-->
<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Toggle from "$lib/Toggle.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import { invoke, isRemote } from "$lib/ipc";
  import {
    settings,
    saveSettings,
    revertSettings,
    setNotifyTurnEnd,
    setNotifyPermission,
    setNotifySideChat,
    setNotifyFocusedAfterSecs,
    setNotifyAfterSecs,
    setOscNotify,
    setNotifyReviewRequests,
    setNotifyOperationResults,
    setMessengerChannel,
    setMessengerPhoneApp,
    setMessengerWhen,
    setMessengerAwayAfterMin,
    NOTIFY_AFTER_MAX_SECS,
  } from "$lib/settings.svelte.js";
  import { MESSENGER_AWAY_MAX_MIN, MESSENGER_WHENS, type MessengerChannel } from "$lib/messenger-notify";
  import {
    BOT_CHANNELS,
    DUAL_CHANNELS,
    channelConnected,
    channelSwitchLocked,
    parseBotStatus,
    parseHookStatus,
    type BotChannel,
    type BotStatus,
    type HookStatus,
  } from "$lib/settings/messenger-view";
  import { askNotifyPermission, deviceTakesAgentAlerts, notifyPermissionState, type NotifyPermission } from "$lib/app/os-notify";
  import { showNotice } from "$lib/app/notice";
  import { stripReason } from "$lib/error-reason";
  import { createSaveQueue, parseCount } from "$lib/mobile/notify-form";
  import "$lib/mobile/mobile-settings.css";

  const queue = createSaveQueue(saveSettings, (e) => {
    revertSettings();
    for (const id of FIELD_IDS) delete drafts[id];
    const reason = stripReason(e instanceof Error ? e.message : String(e));
    showNotice(t("app.mobile.settings.notify.saveFailed", { reason }));
  });

  /** 바꾼 것이 있을 때만 — 폰 덮개가 열린 동안 설정 모달은 닫혀 있어(닫을 때 미저장을 묻는다) 다른 편집이 실리지 않는다 */
  function commitNow(): void {
    if (settings.dirty) queue.request();
  }

  function toggle(set: (on: boolean) => void): (on: boolean) => void {
    return (on) => {
      set(on);
      commitNow();
    };
  }

  // ── 숫자 칸 — 치는 동안은 글자를 쥐고, 멈추면 한 번 · 떠날 때 남은 것을 반영한다 ──

  type FieldId = "focused" | "after" | "away";
  const FIELD_IDS: readonly FieldId[] = ["focused", "after", "away"];
  const FIELDS: Record<FieldId, { get: () => number; set: (n: number) => void; max: number }> = {
    focused: { get: () => settings.notifyFocusedAfterSecs, set: setNotifyFocusedAfterSecs, max: NOTIFY_AFTER_MAX_SECS },
    after: { get: () => settings.notifyAfterSecs, set: setNotifyAfterSecs, max: NOTIFY_AFTER_MAX_SECS },
    away: { get: () => settings.messenger.awayAfterMin, set: setMessengerAwayAfterMin, max: MESSENGER_AWAY_MAX_MIN },
  };
  const INPUT_IDLE_MS = 700;

  const drafts = $state<Partial<Record<FieldId, string>>>({});
  const timers = new Map<FieldId, ReturnType<typeof setTimeout>>();

  function shown(id: FieldId): string {
    return drafts[id] ?? String(FIELDS[id].get());
  }

  function onNumInput(id: FieldId, raw: string): void {
    drafts[id] = raw;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => commitField(id), INPUT_IDLE_MS));
  }

  function commitField(id: FieldId): void {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const raw = drafts[id];
    if (raw === undefined) return;
    const n = parseCount(raw);
    if (n === null) return;
    FIELDS[id].set(n);
    commitNow();
  }

  function onNumBlur(id: FieldId): void {
    commitField(id);
    delete drafts[id];
  }

  onDestroy(() => {
    for (const id of FIELD_IDS) commitField(id);
  });

  // ── 이 기기의 알림 권한 ──

  let perm = $state<NotifyPermission>(notifyPermissionState());
  let asking = $state(false);

  async function allow(): Promise<void> {
    if (asking) return;
    asking = true;
    try {
      perm = await askNotifyPermission();
    } finally {
      asking = false;
    }
  }

  /** 폰 설정에서 허용하고 돌아온 경우 */
  function onVisible(): void {
    if (document.visibilityState === "visible") perm = notifyPermissionState();
  }

  // ── 메신저 — 연결 상태는 읽기만(토큰 · 웹훅 값은 서버 밖으로 나오지 않는다) ──

  const CHANNELS: { id: MessengerChannel; nameKey: Key }[] = [
    { id: "discord", nameKey: "settings.messenger.channel.discord" },
    { id: "slack", nameKey: "settings.messenger.channel.slack" },
    { id: "telegram", nameKey: "settings.messenger.channel.telegram" },
  ];
  const WHENS = Object.entries(MESSENGER_WHENS) as [keyof typeof MESSENGER_WHENS, Key][];

  const hooks = $state<Partial<Record<MessengerChannel, HookStatus | null>>>({});
  const bots = $state<Record<BotChannel, BotStatus | null>>({ telegram: null, discord: null, slack: null });
  let checked = $state(false);

  const rules = $derived(settings.messenger);
  const connected = $derived(
    Object.fromEntries(CHANNELS.map((c) => [c.id, channelConnected(c.id, hooks, bots)])) as Record<MessengerChannel, boolean>,
  );
  const noChannelOn = $derived(!CHANNELS.some((c) => connected[c.id] && rules[c.id]) && !rules.phoneApp);

  function channelSub(id: MessengerChannel): Key {
    if (!checked) return "app.mobile.settings.notify.checking";
    if (!connected[id]) return "settings.messenger.status.none";
    return rules[id] ? "settings.messenger.status.sending" : "settings.messenger.status.paused";
  }

  onMount(() => {
    document.addEventListener("visibilitychange", onVisible);
    let gone = false;
    void Promise.all([
      ...DUAL_CHANNELS.map((c) =>
        invoke<unknown>("messenger_status", { channel: c }).then(
          (s) => {
            if (!gone) hooks[c] = parseHookStatus(s);
          },
          () => {
            if (!gone) hooks[c] = { configured: false, via: null };
          },
        ),
      ),
      ...BOT_CHANNELS.map((c) =>
        invoke<unknown>("messenger_bot_status", { channel: c }).then(
          (s) => {
            if (!gone) bots[c] = parseBotStatus(s);
          },
          () => {},
        ),
      ),
    ]).then(() => {
      if (!gone) checked = true;
    });
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  });
</script>

{#snippet num(id: FieldId, label: string, unit: string, disabled: boolean)}
  <span class="num-wrap">
    <input
      class="num"
      type="text"
      inputmode="numeric"
      pattern="[0-9]*"
      enterkeyhint="done"
      autocomplete="off"
      maxlength={String(FIELDS[id].max).length}
      aria-label={label}
      data-num={id}
      value={shown(id)}
      {disabled}
      oninput={(e) => onNumInput(id, e.currentTarget.value)}
      onblur={() => onNumBlur(id)}
      onkeydown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
    <span class="muted">{unit}</span>
  </span>
{/snippet}

{#snippet switchRow(name: string, sub: string, checked: boolean, set: (on: boolean) => void, data: string)}
  <div class="row">
    <span class="row-text">
      <span class="row-name">{name}</span>
      <span class="row-sub">{sub}</span>
    </span>
    <Toggle {checked} label={name} onchange={toggle(set)} data-switch={data} />
  </div>
{/snippet}

<div class="nset">
  <p class="hint">{t("app.mobile.settings.notify.hint")}</p>

  <h3 class="label">{t("app.mobile.settings.device")}</h3>
  <div class="panel">
    <div class="row" data-perm={perm}>
      <span class="row-text">
        <span class="row-name">{t("app.mobile.settings.notify.phone")}</span>
        <span class="row-sub">
          {#if perm === "denied"}{t("app.mobile.settings.notify.phone.deniedSub")}{:else if perm === "unsupported"}{t(
              "app.mobile.settings.notify.phone.unsupported",
            )}{:else if deviceTakesAgentAlerts()}{t("app.mobile.settings.notify.phone.subAlerts")}{:else}{t("app.mobile.settings.notify.phone.sub")}{/if}
        </span>
      </span>
      {#if perm === "granted"}
        <span class="muted">{t("app.mobile.settings.notify.phone.allowed")}</span>
      {:else if perm === "denied"}
        <span class="muted">{t("app.mobile.settings.notify.phone.denied")}</span>
      {:else if perm === "default"}
        <button type="button" class="act" disabled={asking} onclick={() => void allow()}>{t("app.mobile.settings.notify.phone.allow")}</button>
      {/if}
    </div>
  </div>

  <h3 class="label">{t("settings.nav.ai")}</h3>
  <div class="panel">
    {@render switchRow(
      t("settings.ai.notify_turn_end.label"),
      t("app.mobile.settings.notify.turnEnd"),
      settings.notifyTurnEnd,
      setNotifyTurnEnd,
      "turn-end",
    )}
    {@render switchRow(
      t("settings.ai.notify_permission.label"),
      t("app.mobile.settings.notify.permission"),
      settings.notifyPermission,
      setNotifyPermission,
      "permission",
    )}
    {@render switchRow(
      t("settings.ai.notify_side_chat.label"),
      t("app.mobile.settings.notify.sideChat"),
      settings.notifySideChat,
      setNotifySideChat,
      "side-chat",
    )}
    <div class="row">
      <span class="row-text">
        <span class="row-name">{t("settings.ai.notify_focused.label")}</span>
        <span class="row-sub">{t("app.mobile.settings.notify.focused")}</span>
      </span>
      {@render num(
        "focused",
        t("settings.ai.notify_focused.label"),
        t("app.mobile.settings.notify.sec"),
        !settings.notifyTurnEnd && !settings.notifyPermission,
      )}
    </div>
  </div>

  <h3 class="label">{t("settings.nav.terminal")}</h3>
  <div class="panel">
    <div class="row">
      <span class="row-text">
        <span class="row-name">{t("settings.terminal.notify.label")}</span>
        <span class="row-sub">{t("app.mobile.settings.notify.after")}</span>
      </span>
      {@render num("after", t("settings.terminal.notify.label"), t("app.mobile.settings.notify.sec"), false)}
    </div>
    {@render switchRow(
      t("settings.terminal.osc_notify.label"),
      t("app.mobile.settings.notify.osc"),
      settings.oscNotify,
      setOscNotify,
      "osc",
    )}
  </div>

  <h3 class="label">{t("app.mobile.sheet.plans")}</h3>
  <div class="panel">
    {@render switchRow(
      t("settings.automation.notify.label"),
      t("app.mobile.settings.notify.review"),
      settings.current.automation.notify_review_requests,
      setNotifyReviewRequests,
      "review",
    )}
    {@render switchRow(
      t("settings.automation.notifyResults.label"),
      t("app.mobile.settings.notify.results"),
      settings.current.automation.notify_operation_results,
      setNotifyOperationResults,
      "results",
    )}
  </div>

  <h3 class="label">{t("settings.messenger.heading")}</h3>
  <div class="panel">
    {#each CHANNELS as c (c.id)}
      {@const name = t(c.nameKey)}
      <div class="row" data-channel={c.id}>
        <span class="row-text">
          <span class="row-name">{name}</span>
          <span class="row-sub">{t(channelSub(c.id))}</span>
        </span>
        {#if checked && connected[c.id]}
          {@const locked = channelSwitchLocked(isRemote, settings.saved.messenger[c.id])}
          <Toggle
            checked={rules[c.id]}
            disabled={locked && !rules[c.id]}
            title={locked ? t("settings.remote.homeOnly") : undefined}
            label={t("settings.messenger.channel.send.label", { channel: name })}
            onchange={toggle((on) => setMessengerChannel(c.id, on))}
            data-switch={`messenger-${c.id}`}
          />
        {/if}
      </div>
    {/each}
    {@render switchRow(
      t("settings.messenger.phone.name"),
      t("settings.messenger.phone.note"),
      rules.phoneApp,
      setMessengerPhoneApp,
      "phone-app",
    )}
    {#if checked}
      <div class="row wrap">
        <span class="row-text">
          <span class="row-name">{t("settings.messenger.when.label")}</span>
          <span class="row-sub">{t("app.mobile.settings.notify.when")}</span>
        </span>
        <div class="seg" role="radiogroup" aria-label={t("settings.messenger.when.label")}>
          {#each WHENS as [key, labelKey] (key)}
            <button
              type="button"
              role="radio"
              class:selected={rules.when === key}
              aria-checked={rules.when === key}
              disabled={noChannelOn}
              onclick={() => {
                setMessengerWhen(key);
                commitNow();
              }}>{t(labelKey)}</button
            >
          {/each}
        </div>
      </div>
      <div class="row">
        <span class="row-text">
          <span class="row-name">{t("settings.messenger.away.label")}</span>
          <span class="row-sub">{t("app.mobile.settings.notify.away")}</span>
        </span>
        {@render num(
          "away",
          t("settings.messenger.away.label"),
          t("app.mobile.settings.notify.min"),
          noChannelOn || rules.when === "always",
        )}
      </div>
    {/if}
  </div>
  <p class="hint">{t("app.mobile.settings.notify.messengerHome")}</p>
</div>

<style>
  .num-wrap {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  /* 16px 아래면 iOS 가 칸에 포커스할 때 화면을 확대한다 */
  .num {
    box-sizing: border-box;
    width: 68px;
    height: 44px;
    padding: 0 10px;
    border: 1px solid transparent;
    border-radius: 12px;
    background: var(--m3-surface-container-high);
    color: var(--fg-1);
    font: inherit;
    font-size: 16px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .num:focus {
    outline: none;
    border-color: var(--focus-ring);
  }
  .num:disabled {
    opacity: 0.45;
  }
  .num:disabled + .muted {
    opacity: 0.45;
  }
  .act {
    flex: 0 0 auto;
    min-width: 64px;
    height: 44px;
    padding: 0 16px;
    border: 0;
    border-radius: 999px;
    background: var(--control-sel-bg);
    color: var(--control-sel-fg);
    font: inherit;
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
    cursor: pointer;
  }
  .act:disabled {
    opacity: 0.6;
  }
  .act:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  /* 전송 조건은 폭이 좁으면 묶음을 이름 아래로 내린다 */
  .row.wrap {
    flex-wrap: wrap;
    row-gap: var(--space-2);
    padding-top: 10px;
    padding-bottom: 10px;
  }
  .row.wrap .row-text {
    flex-basis: 160px;
  }
  .seg button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  /* 스위치(40×24)는 보이는 모양은 두고 누르는 자리만 44px 로 넓힌다 */
  .nset :global(.toggle > input[type="checkbox"]) {
    inset: -10px -2px;
    width: auto;
    height: auto;
  }
  /* 묶음 단추도 누르는 자리 44px — 둥근 끝은 높이의 반 */
  .seg > button {
    height: 44px;
  }
  .seg > button:first-child {
    border-top-left-radius: 22px;
    border-bottom-left-radius: 22px;
  }
  .seg > button:last-child {
    border-top-right-radius: 22px;
    border-bottom-right-radius: 22px;
  }
  .seg > button.selected {
    border-radius: 22px;
  }
</style>
