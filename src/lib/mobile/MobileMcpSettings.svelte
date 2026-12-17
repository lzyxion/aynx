<!--
  폰 설정 › MCP — 보기만. 데스크톱 설정 › MCP 와 같은 목록(맨 위 세션 서버 · 범위별 외부 서버)을 이름 · 실리는 에이전트 · 켜짐/꺼짐으로만 보인다.
  명령 · 주소 · 환경변수 · 헤더 값은 싣지 않는다(`mcpGroups` 가 이름과 켜짐만 꺼낸다).
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { agentArgsTargets, mcpStatus, type AgentArgsTarget } from "$lib/context";
  import { anyFormMcpCapable } from "$lib/session";
  import { settings } from "$lib/settings.svelte.js";
  import { DEFAULT_AGENTS, sortForDisplay } from "$lib/settings/model/mcp-server-form";
  import { projects } from "$lib/app/project-list.svelte.js";
  import StatusChip from "$lib/settings/StatusChip.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { mcpGroups, type McpViewRow } from "$lib/mobile/settings-view";
  import "$lib/mobile/mobile-settings.css";

  let targets = $state<AgentArgsTarget[]>([]);
  let serverName = $state("");

  const localProjects = $derived(projects().filter((p) => !p.host));
  function scopeLabel(id: string): string {
    return localProjects.find((p) => p.id === id)?.name ?? t("settings.ai.external.unknown_project", { id });
  }

  const sessionRow = $derived.by((): McpViewRow => {
    const picked = settings.current.ai.mcp_sessions_agents ?? DEFAULT_AGENTS;
    return {
      name: serverName || t("settings.ai.sessions.label"),
      agents: targets.filter(anyFormMcpCapable).filter((tg) => picked.includes(tg.id)).map((tg) => tg.display),
      enabled: settings.current.ai.mcp_sessions_enabled ?? true,
    };
  });
  const groups = $derived(
    mcpGroups(
      sortForDisplay(settings.current.ai.mcp_servers ?? [], scopeLabel).map((x) => x.server),
      targets.filter(anyFormMcpCapable),
      DEFAULT_AGENTS,
    ),
  );
  const globalRows = $derived([sessionRow, ...(groups.find((g) => g.projectId === null)?.rows ?? [])]);
  const projectGroups = $derived(groups.filter((g) => g.projectId !== null));

  onMount(() => {
    void agentArgsTargets().then(
      (list) => (targets = list),
      () => {},
    );
    void mcpStatus().then(
      (s) => (serverName = s?.name ?? ""),
      () => {},
    );
  });
</script>

{#snippet rows(list: McpViewRow[])}
  <div class="panel">
    {#each list as r, i (i)}
      {@const session = r === sessionRow}
      <div class="row" data-mcp-row={r.name}>
        <span class="row-text">
          <span class="row-name">{r.name}</span>
          <span class="row-sub">{r.agents.length > 0 ? r.agents.join(" · ") : t("app.mobile.settings.mcpNoAgents")}</span>
          {#if session}
            <span class="row-sub side-fixed"><UiIcon name="chat" size={14} />{t("settings.ai.sessions.side_fixed")}</span>
          {/if}
        </span>
        <StatusChip tone={r.enabled ? "ok" : "off"}>
          {#if session}{t(r.enabled ? "settings.ai.sessions.tiles_on" : "settings.ai.sessions.tiles_off")}
          {:else}{t(r.enabled ? "app.mobile.settings.on" : "app.mobile.settings.off")}{/if}
        </StatusChip>
      </div>
    {/each}
  </div>
{/snippet}

<div class="touch" data-mobile-mcp>
  <p class="hint">{t("app.mobile.settings.mcpHint")}</p>
  <h3 class="label">{t("app.mobile.settings.mcpGlobal")}</h3>
  {@render rows(globalRows)}
  {#each projectGroups as g (g.projectId)}
    <h3 class="label">{t("app.mobile.settings.mcpProject", { name: scopeLabel(g.projectId ?? "") })}</h3>
    {@render rows(g.rows)}
  {/each}
</div>

<style>
  .side-fixed {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }
</style>
