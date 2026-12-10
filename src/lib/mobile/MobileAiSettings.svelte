<!--
  폰 설정 › AI 에이전트 — 에이전트 켜기 · AI 타일 세 줄. 값과 세터는 데스크톱 설정 › AI 에이전트와 같고(채팅 모양이 꺼지면 여는 모양은 잠긴다),
  시작 폴더 · 훅 · 추가 인자는 메인 PC 에서만 바꾼다.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import HostIcon from "$lib/HostIcon.svelte";
  import { iconRef } from "$lib/host-icons";
  import { aiIconName } from "$lib/pane-icons";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import { settings, setAgentEnabled, setAiLaunchForm, setChatTile, setFoldTools } from "$lib/settings.svelte.js";
  import { agentEnabled } from "$lib/agent-enabled";
  import { committing } from "$lib/mobile/settings-commit";
  import { loadPhoneAgents, phoneAgents } from "$lib/mobile/full-settings.svelte.js";
  import "$lib/mobile/mobile-settings.css";

  const LAUNCH_FORMS: [string, Key][] = [
    ["terminal", "settings.ai.launch_form.terminal"],
    ["chat", "settings.ai.launch_form.chat"],
  ];

  const agents = $derived(phoneAgents());
  const enableAgent = committing(setAgentEnabled);
  const pickChatTile = committing(setChatTile);
  const pickFold = committing(setFoldTools);
  const pickLaunch = committing(setAiLaunchForm);

  onMount(loadPhoneAgents);
</script>

<div class="touch" data-mobile-ai>
  <h3 class="label">{t("app.mobile.settings.agents")}</h3>
  <div class="panel">
    {#each agents as agent (agent.id)}
      {@const logo = aiIconName(agent.id)}
      <div class="row" data-agent={agent.id}>
        <span class="row-ico" aria-hidden="true">
          {#if logo}<HostIcon icon={iconRef(logo)} size={18} />{:else}<UiIcon name="ai" size={18} />{/if}
        </span>
        <span class="row-name">{agent.display}</span>
        <Toggle
          checked={agentEnabled(agent.id, settings.disabledAgents)}
          label={t("settings.ai.agent.enabled.aria", { agent: agent.display })}
          onchange={(on) => enableAgent(agent.id, on)}
          data-switch={`agent-${agent.id}`}
        />
      </div>
    {/each}
  </div>

  <h3 class="label">{t("app.mobile.settings.aiTiles")}</h3>
  <div class="panel">
    <div class="row" data-row="chat-tile">
      <span class="row-name">{t("settings.ai.chat_tile.label")}</span>
      <Toggle checked={settings.chatTile} label={t("settings.ai.chat_tile.label")} onchange={pickChatTile} data-switch="chat-tile" />
    </div>
    <div class="row wrap" class:dim={!settings.chatTile} data-row="launch-form">
      <span class="row-text">
        <span class="row-name">{t("settings.ai.launch_form.label")}</span>
      </span>
      <div class="seg" role="radiogroup" aria-label={t("settings.ai.launch_form.label")}>
        {#each LAUNCH_FORMS as [value, key] (value)}
          <button
            type="button"
            role="radio"
            class:selected={settings.aiLaunchForm === value}
            aria-checked={settings.aiLaunchForm === value}
            disabled={!settings.chatTile}
            data-launch-form={value}
            onclick={() => pickLaunch(value)}>{t(key)}</button
          >
        {/each}
      </div>
    </div>
    <div class="row" data-row="fold-tools">
      <span class="row-text">
        <span class="row-name">{t("settings.ai.fold_tools.label")}</span>
        <span class="row-sub">{t("app.mobile.settings.foldSub")}</span>
      </span>
      <Toggle checked={settings.foldTools} label={t("settings.ai.fold_tools.label")} onchange={pickFold} data-switch="fold-tools" />
    </div>
  </div>

  <p class="note">{t("app.mobile.settings.aiNote")}</p>
</div>
