<script lang="ts">
  import {
    settings,
    NOTIFY_AFTER_MAX_SECS,
    setMessengerWhen,
    setMessengerAgentStop,
    setMessengerAgentPermission,
    setMessengerCommandMinSecs,
    setMessengerOsc,
    setMessengerOperationResults,
    setMessengerOperationPending,
    setMessengerIncludeSummary,
    setMessengerIncludeCommand,
    setMessengerIncludeConversation,
    setMessengerAwayAfterMin,
  } from "$lib/settings.svelte.js";
  import {
    DEFAULT_MESSENGER_AWAY_AFTER_MIN,
    DEFAULT_MESSENGER_COMMAND_MIN_SECS,
    MESSENGER_AWAY_MAX_MIN,
    MESSENGER_WHENS,
  } from "$lib/messenger-notify";
  import { optionEntries, t } from "$lib/i18n/i18n.svelte.js";
  import Toggle from "$lib/Toggle.svelte";
  import TipName, { tipOf } from "$lib/settings/TipName.svelte";
  import WarnChip from "$lib/settings/WarnChip.svelte";
  import ChoiceChips, { type ChoiceIcons } from "$lib/settings/ChoiceChips.svelte";

  /**
   * 원격 알림 규칙 — 설정 › 알림의 하위 화면. 메신저 채널과 Aynx 폰 앱이 함께 따른다(폰 앱은 `remote/alerts.rs` 가 같은 칸을 읽는다).
   * - 싣기 두 칸(비밀이 메신저 서버로 간다)은 실제로 실려 나가는 동안 토글 옆 경고 칩으로도 보인다.
   * - "자리 비움" 의 입력 시계는 보안 섹션의 무입력 자동 잠금과 같은 것이다.
   * - 켠 채널도 폰 앱도 없으면(`noChannelOn`) 줄 전체를 흐린다 · 채널이 있을 때 다른 칸 때문에 꺼진 칸은 컨트롤만 잠근다.
   */
  let { noChannelOn }: { noChannelOn: boolean } = $props();

  const WHEN_ENTRIES = optionEntries(MESSENGER_WHENS);
  const WHEN_ICONS: ChoiceIcons = { away: "away", always: "bell" };

  const rules = $derived(settings.messenger);
</script>

<div class="rows term">
  <div class="srow" class:dim={noChannelOn}>
    <TipName id="messenger-when" label={t("settings.messenger.when.label")} tip={t("settings.messenger.when.note")} />
    <ChoiceChips
      id="messenger-when"
      labelledby="messenger-when-label"
      entries={WHEN_ENTRIES}
      icons={WHEN_ICONS}
      value={rules.when}
      disabled={noChannelOn}
      onpick={setMessengerWhen}
    />
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-away-after"
      for="messenger-away-after"
      label={t("settings.messenger.away.label")}
      tip={t("settings.messenger.away.note")}
    />
    <div class="size-row">
      <input
        id="messenger-away-after"
        class="value size"
        type="number"
        min="0"
        max={MESSENGER_AWAY_MAX_MIN}
        value={rules.awayAfterMin}
        placeholder={String(DEFAULT_MESSENGER_AWAY_AFTER_MIN)}
        disabled={noChannelOn || rules.when === "always"}
        oninput={(e) => setMessengerAwayAfterMin(e.currentTarget.valueAsNumber)}
      />
      <span class="hint">{t("settings.messenger.minutes_hint")}</span>
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-agent-stop"
      for="messenger-agent-stop"
      label={t("settings.messenger.agent_stop.label")}
      tip={t("settings.messenger.agent_stop.note")}
    />
    <div class="size-row">
      <Toggle id="messenger-agent-stop" checked={rules.agentStop} disabled={noChannelOn} onchange={setMessengerAgentStop} />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-agent-permission"
      for="messenger-agent-permission"
      label={t("settings.messenger.agent_permission.label")}
      tip={t("settings.messenger.agent.note")}
    />
    <div class="size-row">
      <Toggle
        id="messenger-agent-permission"
        checked={rules.agentPermission}
        disabled={noChannelOn}
        onchange={setMessengerAgentPermission}
      />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-command-min"
      for="messenger-command-min"
      label={t("settings.messenger.command.label")}
      tip={t("settings.messenger.command.note")}
    />
    <div class="size-row">
      <input
        id="messenger-command-min"
        class="value size"
        type="number"
        min="0"
        max={NOTIFY_AFTER_MAX_SECS}
        value={rules.commandMinSecs}
        placeholder={String(DEFAULT_MESSENGER_COMMAND_MIN_SECS)}
        disabled={noChannelOn}
        oninput={(e) => setMessengerCommandMinSecs(e.currentTarget.valueAsNumber)}
      />
      <span class="hint">{t("settings.terminal.seconds_hint")}</span>
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-include-command"
      for="messenger-include-command"
      label={t("settings.messenger.include_command.label")}
      tip={tipOf(t("settings.messenger.include_command.note"), t("settings.messenger.include_command.warn"))}
    />
    <div class="size-row">
      {#if !noChannelOn && rules.commandMinSecs > 0 && rules.includeCommand}
        <WarnChip label={t("settings.messenger.include.chip")} detail={t("settings.messenger.include_command.warn")} />
      {/if}
      <Toggle
        id="messenger-include-command"
        checked={rules.includeCommand}
        disabled={noChannelOn || rules.commandMinSecs <= 0}
        onchange={setMessengerIncludeCommand}
      />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-include-conversation"
      for="messenger-include-conversation"
      label={t("settings.messenger.include_conversation.label")}
      tip={tipOf(t("settings.messenger.include_conversation.note"), t("settings.messenger.include_conversation.warn"))}
    />
    <div class="size-row">
      {#if !noChannelOn && (rules.agentStop || rules.agentPermission) && rules.includeConversation}
        <WarnChip label={t("settings.messenger.include.chip")} detail={t("settings.messenger.include_conversation.warn")} />
      {/if}
      <Toggle
        id="messenger-include-conversation"
        checked={rules.includeConversation}
        disabled={noChannelOn || (!rules.agentStop && !rules.agentPermission)}
        onchange={setMessengerIncludeConversation}
      />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName id="messenger-osc" for="messenger-osc" label={t("settings.messenger.osc.label")} tip={t("settings.messenger.osc.note")} />
    <div class="size-row">
      <Toggle id="messenger-osc" checked={rules.osc} disabled={noChannelOn} onchange={setMessengerOsc} />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-operation-results"
      for="messenger-operation-results"
      label={t("settings.messenger.operation_results.label")}
      tip={t("settings.messenger.operation_results.note")}
    />
    <div class="size-row">
      <Toggle
        id="messenger-operation-results"
        checked={rules.operationResults}
        disabled={noChannelOn}
        onchange={setMessengerOperationResults}
      />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-operation-pending"
      for="messenger-operation-pending"
      label={t("settings.messenger.operation_pending.label")}
      tip={t("settings.messenger.operation_pending.note")}
    />
    <div class="size-row">
      <Toggle
        id="messenger-operation-pending"
        checked={rules.operationPending}
        disabled={noChannelOn}
        onchange={setMessengerOperationPending}
      />
    </div>
  </div>

  <div class="srow" class:dim={noChannelOn}>
    <TipName
      id="messenger-include-summary"
      for="messenger-include-summary"
      label={t("settings.messenger.include_summary.label")}
      tip={t("settings.messenger.include_summary.note")}
    />
    <div class="size-row">
      <Toggle
        id="messenger-include-summary"
        checked={rules.includeSummary}
        disabled={noChannelOn || !rules.operationPending}
        onchange={setMessengerIncludeSummary}
      />
    </div>
  </div>
</div>
