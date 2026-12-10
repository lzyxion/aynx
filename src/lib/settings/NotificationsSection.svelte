<script lang="ts">
  import { tick } from "svelte";
  import {
    settings,
    setNotifyTurnEnd,
    setNotifyFocusedAfterSecs,
    setNotifyPermission,
    setNotifySideChat,
    setNotifyAfterSecs,
    setOscNotify,
    setNotifyReviewRequests,
    setNotifyOperationResults,
    DEFAULT_NOTIFY_AFTER_SECS,
    DEFAULT_NOTIFY_FOCUSED_AFTER_SECS,
    NOTIFY_AFTER_MAX_SECS,
  } from "$lib/settings.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import TipName, { tipOf } from "$lib/settings/TipName.svelte";
  import SubViewStack from "$lib/settings/SubViewStack.svelte";
  import SettingsSubView from "$lib/settings/SettingsSubView.svelte";
  import MessengerSettings from "$lib/settings/MessengerSettings.svelte";
  import MessengerRules from "$lib/settings/MessengerRules.svelte";
  import { MessengerLinks, MESSENGER_CHANNEL_IDS } from "$lib/settings/messenger-links.svelte.js";
  import { noRemoteChannelOn } from "$lib/settings/messenger-view";
  import { countOn, notifyViewFor, type NotifyView } from "$lib/settings/notify-view";
  import { refreshRemoteAccess, remoteDevices } from "$lib/app/remote-access.svelte.js";

  /**
   * 알림 섹션 — 첫 화면은 [앱 · OS] 줄 · 원격 알림(채널 목록 + 규칙 칩)이고, 앱 · OS 줄들과 원격 알림 규칙은 하위 화면이다.
   * `settings.toml` 키 · 문구 키는 원래 섹션의 것 그대로다(docs/conventions.md "id·식별자는 안 바뀐다").
   * `active` 는 이 섹션이 보이는가 — 메신저 봇 상태 · 페어링한 기기 수를 그동안만 읽는다.
   */
  let { active = false }: { active?: boolean } = $props();

  const links = new MessengerLinks();

  $effect(() => {
    links.refreshHooks();
  });

  $effect(() => {
    if (!active) return;
    void refreshRemoteAccess();
    return links.watchBots();
  });

  const rules = $derived(settings.messenger);
  const deviceCount = $derived(remoteDevices().length);
  /** 폰 앱도 원격 알림의 채널이다 — 기기가 없으면 보낼 곳이 없다 */
  const noChannelOn = $derived(noRemoteChannelOn(links.connected, rules, deviceCount));

  const appOn = $derived(
    countOn([
      settings.notifyTurnEnd,
      settings.notifyPermission,
      settings.notifyFocusedAfterSecs,
      settings.notifySideChat,
      settings.notifyAfterSecs,
      settings.oscNotify,
      settings.current.automation.notify_review_requests,
      settings.current.automation.notify_operation_results,
    ]),
  );

  // ── 첫 화면 ↔ 하위 화면 ──
  let view = $state<NotifyView>("summary");
  let dir = $state<"fwd" | "back" | null>(null);
  let rootEl = $state<HTMLElement | null>(null);
  let appBtn = $state<HTMLButtonElement | null>(null);
  let rulesBtn = $state<HTMLButtonElement | null>(null);

  function openSub(v: "app" | "rules"): void {
    dir = "fwd";
    view = v;
    const p = rootEl?.closest<HTMLElement>(".settings-panel");
    if (p) p.scrollTop = 0;
  }

  async function closeSub(returnFocus: boolean): Promise<void> {
    if (view === "summary") return;
    const from = view;
    dir = returnFocus ? "back" : null;
    view = "summary";
    if (!returnFocus) return;
    await tick();
    const btn = from === "app" ? appBtn : rulesBtn;
    btn?.scrollIntoView({ block: "nearest" });
    btn?.focus({ preventScroll: true });
  }

  // 첫 화면에서는 Escape 를 모달 몫으로 넘긴다
  const onescape = $derived(view === "summary" ? null : () => void closeSub(true));

  $effect(() => {
    if (!active) void closeSub(false);
  });

  /** `SettingsModal.revealPendingAnchor` 가 스크롤 전에 부른다 — 그 줄이 든 하위 화면을 열어 둔다 */
  export function expandForAnchor(anchor: string): void {
    const want = notifyViewFor(anchor);
    if (want !== "summary") {
      dir = null;
      view = want;
      return;
    }
    void closeSub(false);
    const channel = MESSENGER_CHANNEL_IDS.find((c) => anchor === `messenger-channel-${c}`);
    if (channel) links.expandForIndex(channel);
  }
</script>

<SubViewStack {view} {dir} {onescape} bind:root={rootEl}>
{#if view === "app"}
  <SettingsSubView
    title={t("settings.notifications.app.subhead")}
    back={t("settings.nav.notifications")}
    backAria={t("settings.notifications.back.aria")}
    onback={() => void closeSub(true)}
  >
    <div class="rows term">
      <div class="srow">
        <TipName
          id="ai-notify-turn-end"
          for="ai-notify-turn-end"
          label={t("settings.ai.notify_turn_end.label")}
          tip={t("settings.ai.notify_turn_end.note")}
        />
        <div class="size-row">
          <Toggle id="ai-notify-turn-end" checked={settings.notifyTurnEnd} onchange={setNotifyTurnEnd} />
        </div>
      </div>

      <div class="srow">
        <TipName
          id="ai-notify-permission"
          for="ai-notify-permission"
          label={t("settings.ai.notify_permission.label")}
          tip={t("settings.ai.notify_permission.note")}
        />
        <div class="size-row">
          <Toggle id="ai-notify-permission" checked={settings.notifyPermission} onchange={setNotifyPermission} />
        </div>
      </div>

      <div class="srow">
        <!-- 턴 끝 · 권한 물음 둘 다에 걸리므로 둘 다 꺼야 잠근다(값은 남는다) -->
        <TipName
          id="ai-notify-focused-after"
          for="ai-notify-focused-after"
          label={t("settings.ai.notify_focused.label")}
          tip={t("settings.ai.notify_focused.note")}
        />
        <div class="size-row">
          <input
            id="ai-notify-focused-after"
            class="value size"
            type="number"
            min="0"
            max={NOTIFY_AFTER_MAX_SECS}
            value={settings.notifyFocusedAfterSecs}
            placeholder={String(DEFAULT_NOTIFY_FOCUSED_AFTER_SECS)}
            disabled={!settings.notifyTurnEnd && !settings.notifyPermission}
            oninput={(e) => setNotifyFocusedAfterSecs(e.currentTarget.valueAsNumber)}
          />
          <span class="hint">{t("settings.terminal.seconds_hint")}</span>
        </div>
      </div>

      <div class="srow">
        <TipName
          id="ai-notify-side-chat"
          for="ai-notify-side-chat"
          label={t("settings.ai.notify_side_chat.label")}
          tip={t("settings.ai.notify_side_chat.note")}
        />
        <div class="size-row">
          <Toggle id="ai-notify-side-chat" checked={settings.notifySideChat} onchange={setNotifySideChat} />
        </div>
      </div>

      <div class="srow">
        <TipName
          id="notify-after"
          for="notify-after"
          label={t("settings.terminal.notify.label")}
          tip={tipOf(t("settings.terminal.notify.summary"), t("settings.terminal.notify.note"))}
        />
        <div class="size-row">
          <input
            id="notify-after"
            class="value size"
            type="number"
            min="0"
            max={NOTIFY_AFTER_MAX_SECS}
            value={settings.notifyAfterSecs}
            placeholder={String(DEFAULT_NOTIFY_AFTER_SECS)}
            oninput={(e) => setNotifyAfterSecs(e.currentTarget.valueAsNumber)}
          />
          <span class="hint">{t("settings.terminal.seconds_hint")}</span>
        </div>
      </div>

      <div class="srow">
        <TipName
          id="osc-notify"
          for="osc-notify"
          label={t("settings.terminal.osc_notify.label")}
          tip={tipOf(t("settings.terminal.osc_notify.summary"), t("settings.terminal.osc_notify.note"))}
        />
        <div class="size-row">
          <Toggle id="osc-notify" checked={settings.oscNotify} onchange={setOscNotify} />
        </div>
      </div>

      <div class="srow">
        <TipName
          id="notify-review"
          for="notify-review"
          label={t("settings.automation.notify.label")}
          tip={t("settings.automation.notify.note")}
        />
        <div class="size-row">
          <Toggle
            id="notify-review"
            checked={settings.current.automation.notify_review_requests}
            onchange={setNotifyReviewRequests}
          />
        </div>
      </div>

      <div class="srow">
        <!-- 끄는 것은 OS 알림뿐 — 토스트 · 알림 센터 기록에는 끄는 칸을 두지 않는다(실행 결과를 조용히 삼키는 길을 만들지 않는다) -->
        <TipName
          id="notify-run-results"
          for="notify-run-results"
          label={t("settings.automation.notifyResults.label")}
          tip={t("settings.automation.notifyResults.note")}
        />
        <div class="size-row">
          <Toggle
            id="notify-run-results"
            checked={settings.current.automation.notify_operation_results}
            onchange={setNotifyOperationResults}
          />
        </div>
      </div>
    </div>
  </SettingsSubView>
{:else if view === "rules"}
  <SettingsSubView
    title={t("settings.messenger.rules.title")}
    back={t("settings.nav.notifications")}
    backAria={t("settings.notifications.back.aria")}
    onback={() => void closeSub(true)}
  >
    <MessengerRules {noChannelOn} />
  </SettingsSubView>
{:else}
  <ul class="slist first-list" aria-label={t("settings.notifications.app.subhead")}>
    <li class="slist-row">
      <button type="button" id="notify-app-open" class="slist-open" bind:this={appBtn} onclick={() => openSub("app")}>
        <span class="slist-lead" aria-hidden="true"><UiIcon name="bell" size={16} /></span>
        <span class="slist-text">
          <span class="slist-title"><span class="slist-name">{t("settings.notifications.app.subhead")}</span></span>
          <span class="slist-sup">{t("settings.notifications.app.detail")}</span>
        </span>
      </button>
      <span class="slist-trail">
        <span class="hint" data-notify-app-on>{t("settings.notifications.app.on", { n: appOn })}</span>
        <span class="slist-chev" aria-hidden="true"><UiIcon name="chevron" size={16} /></span>
      </span>
    </li>
  </ul>

  <MessengerSettings {links} {deviceCount} onrules={() => openSub("rules")} bind:rulesBtn />
{/if}
</SubViewStack>

<style>
  .first-list {
    margin-top: 0;
  }

  .slist-trail .hint {
    font-size: var(--t-xs);
    color: var(--fg-2);
    white-space: nowrap;
  }
</style>
