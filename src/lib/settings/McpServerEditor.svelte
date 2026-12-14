<script lang="ts">
  import Dropdown from "$lib/Dropdown.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { agentMcpValidate, type AgentArgsTarget } from "$lib/context";
  import { settings, setAiMcpServers } from "$lib/settings.svelte.js";
  import {
    DEFAULT_AGENTS,
    buildServer,
    cannotSubmitServer,
    putServer,
    sameScopeNames,
    secretDrafts,
    secretRefs,
    secretVaultKey,
    oauthPortOk,
    toggleAgentIn,
    type SecretDraft,
  } from "$lib/settings/model/mcp-server-form";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import SettingsSubView from "$lib/settings/SettingsSubView.svelte";
  import TipName from "$lib/settings/TipName.svelte";
  import AgentChip from "./AgentChip.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import Toggle from "$lib/Toggle.svelte";
  import * as vault from "$lib/vault";
  import { ensureVaultUnlocked } from "$lib/app/prompts.svelte.js";

  /**
   * 순서: Rust 검사(`agentMcpValidate`) → 볼트 → 설정 초안. 볼트가 끝내 잠겨 있으면 아무것도 쓰지 않는다.
   * 비밀 값은 `vault.storeMcpEnv` 로만 나가고 돌려받는 것은 참조뿐이다 (→ docs/invariants.md 전문 3).
   */
  let {
    index,
    targets,
    projectOptions,
    onback,
    onsaved,
    ondeleted,
  }: {
    /** `null` 이면 추가 */
    index: number | null;
    targets: AgentArgsTarget[];
    projectOptions: { id: string; name: string }[];
    onback: () => void;
    onsaved: (index: number) => void;
    ondeleted: () => void;
  } = $props();

  const list = $derived(settings.current.ai.mcp_servers ?? []);

  const editingIndex = untrack(() => index);
  const initial = untrack(() => (editingIndex === null ? null : (list[editingIndex] ?? null)));
  const adding = initial === null;
  let name = $state(initial?.name ?? "");
  let transport = $state<"stdio" | "http">(initial?.transport ?? "stdio");
  let command = $state(initial?.command ?? "");
  let args = $state<string[]>([...(initial?.args ?? [])]);
  let url = $state(initial?.url ?? "");
  let oauthClientId = $state(initial?.oauth?.client_id ?? "");
  let oauthCallbackPort = $state(initial?.oauth?.callback_port === undefined ? "" : String(initial.oauth.callback_port));
  let projectId = $state(initial?.project_id ?? "");
  let env = $state<SecretDraft[]>(secretDrafts(initial?.env));
  let headers = $state<SecretDraft[]>(secretDrafts(initial?.headers));
  const secrets = $derived(transport === "stdio" ? env : headers);
  let storeEnv = $state((initial?.env?.length ?? 0) + (initial?.headers?.length ?? 0) > 0);
  let envContainer = $state<HTMLDivElement>();
  let enabled = $state(initial?.enabled ?? true);
  let agents = $state<string[]>([...(initial?.agents ?? DEFAULT_AGENTS)]);
  let agentsChanged = $state(false);
  let sideChat = $state(initial?.side_chat ?? false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let argsContainer = $state<HTMLDivElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let closed = false;
  const cannotSubmit = $derived(
    cannotSubmitServer({ busy, name, transport, command, url, secretCount: secrets.length, storeSecrets: storeEnv }),
  );

  onMount(() => () => {
    closed = true;
  });

  // 항목이 바깥에서 사라지면 요약으로 — 없는 자리에 쓰지 않게
  $effect(() => {
    if (editingIndex !== null && list[editingIndex] === undefined) untrack(onback);
  });

  // 검사 중 입력칸이 disabled 되어도 포커스(→ Escape)가 설정 안에 머물게
  $effect(() => {
    if (busy) cancelButton?.focus();
  });

  async function addArg() {
    args = [...args, ""];
    await tick();
    argsContainer?.querySelector<HTMLInputElement>(".arg-row:last-of-type input")?.focus();
  }

  async function addEnv() {
    const entry = { name: "", value: "", changed: true };
    if (transport === "stdio") env = [...env, entry];
    else headers = [...headers, entry];
    await tick();
    envContainer?.querySelector<HTMLInputElement>(".env-row:last-child input")?.focus();
  }

  function removeSecret(i: number) {
    if (transport === "stdio") env = env.filter((_, k) => k !== i);
    else headers = headers.filter((_, k) => k !== i);
  }

  function toggleAgent(id: string) {
    agents = toggleAgentIn(agents, id);
    agentsChanged = true;
  }

  async function submit() {
    if (cannotSubmit) return;
    // 숫자가 아닌 포트는 JSON 에서 null 이 되어 조용히 빠진다 — 여기서 먼저 막는다
    if (transport === "http" && oauthClientId.trim() && !oauthPortOk(oauthCallbackPort)) {
      error = t("settings.ai.external.oauth_port_invalid");
      return;
    }
    const next = buildServer(
      { name, enabled, agents, projectId, transport, command, args, url, secrets, sideChat, oauthClientId, oauthCallbackPort },
      initial,
      agentsChanged,
    );
    busy = true;
    error = null;
    try {
      const result = await agentMcpValidate(next, sameScopeNames(list, editingIndex, projectId));
      if (closed) return;
      error = result;
      if (result !== null) return;
      if (secrets.some((entry) => entry.changed)) {
        const status = await vault.status(true);
        if (closed) return;
        if (status.state === "absent") await vault.create(null);
        else if (status.state === "locked") {
          await ensureVaultUnlocked();
          if ((await vault.status(true)).state !== "unlocked") {
            error = t(transport === "stdio" ? "settings.ai.external.env_locked" : "settings.ai.external.headers_locked");
            return;
          }
        }
        for (const entry of secrets) {
          if (closed) return;
          if (entry.changed) {
            entry.secret_ref = await vault.storeMcpEnv(secretVaultKey(projectId, next.name, transport, entry.name), entry.value);
            entry.value = "";
            entry.changed = false;
          }
        }
        if (transport === "stdio") next.env = secretRefs(secrets);
        else next.headers = secretRefs(secrets);
      }
      if (closed) return;
      const put = putServer(list, editingIndex, next);
      setAiMcpServers(put.list);
      onsaved(put.index);
    } catch (e) {
      if (!closed) error = typeof e === "string" ? e : t("settings.ai.external.validate_failed");
    } finally {
      busy = false;
    }
  }

  function remove() {
    if (editingIndex === null) return;
    setAiMcpServers(list.filter((_, i) => i !== editingIndex));
    ondeleted();
  }
</script>

<SettingsSubView
  title={t(adding ? "settings.ai.external.form_new" : "settings.ai.external.form_edit")}
  back={t("settings.ai.external.back")}
  backAria={t("settings.ai.external.back_aria")}
  {onback}
>
  <form aria-label={t(adding ? "settings.ai.external.form_new" : "settings.ai.external.form_edit")}
    onsubmit={(ev) => { ev.preventDefault(); void submit(); }}>
    <div class="mcp-box">
    <div class="fields">
      <TipName id="ai-mcp-name-f" for="ai-mcp-name" label={t("settings.ai.external.name")} tip={t("settings.ai.external.name_tip")} />
      <input id="ai-mcp-name" bind:value={name} maxlength={48} disabled={busy}
        autocomplete="off" spellcheck="false" placeholder="playwright" />

      <TipName id="ai-mcp-transport" label={t("settings.ai.external.transport")} tip={t("settings.ai.external.transport_tip")} />
      <div class="field"><div class="opt-chips seg" role="group" aria-labelledby="ai-mcp-transport-label">
        <button type="button" class="opt-chip seg-btn" class:active={transport === "stdio"} aria-pressed={transport === "stdio"}
          disabled={busy} onclick={() => (transport = "stdio")}>{t("settings.ai.external.transport_stdio")}<span class="proto">stdio</span></button>
        <button type="button" class="opt-chip seg-btn" class:active={transport === "http"} aria-pressed={transport === "http"}
          disabled={busy} onclick={() => (transport = "http")}>{t("settings.ai.external.transport_http")}<span class="proto">HTTP</span></button>
      </div></div>

      {#if transport === "stdio"}
        <label class="field-label" for="ai-mcp-command">{t("settings.ai.external.command")}</label>
        <input id="ai-mcp-command" bind:value={command} disabled={busy} autocomplete="off" spellcheck="false" placeholder="npx" />

        <span class="field-label" id="ai-mcp-args-label">{t("settings.ai.external.args")}</span>
        <div class="field" role="group" aria-labelledby="ai-mcp-args-label">
          <div class="arg-list" bind:this={argsContainer}>
            {#each args as arg, i}
              <div class="arg-row">
                <input id={"ai-mcp-arg-" + i} value={arg} oninput={(ev) => (args[i] = ev.currentTarget.value)}
                  aria-label={t("settings.ai.external.arg", { index: i + 1 })} disabled={busy} autocomplete="off" spellcheck="false" />
                <button type="button" class="btn btn-sm btn-ghost arg-remove" disabled={busy}
                  onclick={() => (args = args.filter((_, k) => k !== i))}
                  title={t("settings.ai.external.arg_delete")} aria-label={t("settings.ai.external.arg_delete_aria", { index: i + 1 })}>
                  <UiIcon name="close" size={13} />
                </button>
              </div>
            {/each}
          </div>
          <button type="button" class="btn btn-sm btn-ghost arg-add" disabled={busy} onclick={() => void addArg()}>
            <UiIcon name="plus" size={13} />{t("settings.ai.external.arg_add")}
          </button>
        </div>
      {:else}
        <label class="field-label" for="ai-mcp-url">{t("settings.ai.external.url")}</label>
        <input id="ai-mcp-url" bind:value={url} disabled={busy} autocomplete="off" spellcheck="false" placeholder="https://…" />

        <TipName id="ai-mcp-oauth" label={t("settings.ai.external.oauth")} tip={t("settings.ai.external.oauth_tip")} />
        <div class="field oauth-row" role="group" aria-labelledby="ai-mcp-oauth-label">
          <input id="ai-mcp-oauth-client" bind:value={oauthClientId} disabled={busy} autocomplete="off" spellcheck="false" maxlength={256}
            aria-label={t("settings.ai.external.oauth_client")} placeholder={t("settings.ai.external.oauth_client")} />
          <input id="ai-mcp-oauth-port" bind:value={oauthCallbackPort} disabled={busy} autocomplete="off" spellcheck="false" inputmode="numeric" maxlength={5}
            aria-label={t("settings.ai.external.oauth_port")} placeholder={t("settings.ai.external.oauth_port")} />
        </div>
      {/if}

      <TipName id={transport === "stdio" ? "ai-mcp-env" : "ai-mcp-headers"}
        label={t(transport === "stdio" ? "settings.ai.external.env" : "settings.ai.external.headers")}
        tip={t(transport === "stdio" ? "settings.ai.external.env_tip" : "settings.ai.external.headers_tip")} />
      <div class="field" role="group" aria-labelledby={transport === "stdio" ? "ai-mcp-env-label" : "ai-mcp-headers-label"}>
        <div class="env-list" bind:this={envContainer}>
          {#each secrets as entry, i}
            <div class="env-row">
              <input value={entry.name} oninput={(ev) => (entry.name = ev.currentTarget.value)}
                id={(transport === "stdio" ? "ai-mcp-env-name-" : "ai-mcp-header-name-") + i} aria-label={t(transport === "stdio" ? "settings.ai.external.env_name" : "settings.ai.external.headers_name")}
                placeholder={transport === "stdio" ? "DATABASE_URI" : "Authorization"} maxlength={128} autocomplete="off" spellcheck="false" disabled={busy} />
              <input type="password" value={entry.value} oninput={(ev) => { entry.value = ev.currentTarget.value; entry.changed = true; }}
                id={(transport === "stdio" ? "ai-mcp-env-value-" : "ai-mcp-header-value-") + i} aria-label={t("settings.ai.external.env_value")}
                placeholder={entry.secret_ref && !entry.changed ? t("settings.ai.external.env_saved") : t("settings.ai.external.env_value")}
                maxlength={4096} autocomplete="new-password" disabled={busy} />
              <button type="button" class="btn btn-sm btn-ghost" disabled={busy} onclick={() => removeSecret(i)}
                aria-label={t(transport === "stdio" ? "settings.ai.external.env_delete" : "settings.ai.external.headers_delete")} title={t(transport === "stdio" ? "settings.ai.external.env_delete" : "settings.ai.external.headers_delete")}><UiIcon name="close" size={13} /></button>
            </div>
          {/each}
        </div>
        <button type="button" class="btn btn-sm btn-ghost env-add" disabled={busy || secrets.length >= (transport === "stdio" ? 128 : 32)} onclick={() => void addEnv()}>
          <UiIcon name="plus" size={13} />{t(transport === "stdio" ? "settings.ai.external.env_add" : "settings.ai.external.headers_add")}
        </button>
        {#if secrets.length > 0}
          <label class="env-consent"><Toggle bind:checked={storeEnv} disabled={busy} />{t(transport === "stdio" ? "settings.ai.external.env_store" : "settings.ai.external.headers_store")}</label>
        {/if}
      </div>

      <TipName id="ai-mcp-scope-f" for="ai-mcp-form-scope" label={t("settings.ai.external.scope_label")} tip={t("settings.ai.external.scope_tip")} />
      <Dropdown id="ai-mcp-form-scope" bind:value={projectId} disabled={busy}
        options={[{ value: "", label: t("settings.ai.external.scope_global") }, ...projectOptions.map((project) => ({ value: project.id, label: t("settings.ai.external.scope_project_only", { name: project.name }) }))]} />

      <TipName id="ai-mcp-agents" label={t("settings.ai.external.targets")} tip={t("settings.ai.external.targets_tip")} />
      <div class="targets" role="group" aria-labelledby="ai-mcp-agents-label">
        <div class="agent-chips" role="group" aria-label={t("settings.ai.external.targets_tiles")}>
          <span class="group-label" aria-hidden="true">{t("settings.ai.external.targets_tiles")}</span>
          {#each targets as target (target.id)}
            {@const pressed = agents.includes(target.id)}
            <AgentChip agent={target} {pressed} disabled={busy} showLabel
              title={t(pressed ? "settings.ai.external.target_on" : "settings.ai.external.target_off", { agent: target.display })}
              onclick={() => toggleAgent(target.id)} />
          {/each}
        </div>
        <span class="targets-divider" aria-hidden="true"></span>
        <AgentChip agent={{ id: "side-chat", display: t("settings.ai.external.side_chat") }} pressed={sideChat} disabled={busy} showLabel
          title={t(sideChat ? "settings.ai.external.side_chat_on" : "settings.ai.external.side_chat_off")}
          onclick={() => (sideChat = !sideChat)}>
          {#snippet icon()}<UiIcon name="side-panel" size={14} />{/snippet}
        </AgentChip>
      </div>

      <TipName id="ai-mcp-enabled-f" for="ai-mcp-enabled" label={t("settings.ai.external.enabled_label")} tip={t("settings.ai.external.enabled_note")} />
      <div class="field">
        <Toggle id="ai-mcp-enabled" bind:checked={enabled} disabled={busy} />
      </div>
    </div>
    </div>
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
    <div class="form-actions">
      {#if !adding}
        <button type="button" class="btn btn-sm btn-ghost del" disabled={busy} onclick={remove}
          aria-label={t("settings.ai.external.delete_aria", { name: initial?.name ?? "" })}>{t("settings.ai.external.delete")}</button>
      {/if}
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm btn-ghost cancel" bind:this={cancelButton} onclick={onback}>{t("settings.actions.cancel")}</button>
      <button type="submit" id="ai-mcp-submit" class="btn btn-sm btn-primary commit" disabled={cannotSubmit}>
        {t(adding ? "settings.ai.external.submit_add" : "settings.actions.save")}
      </button>
    </div>
  </form>
</SettingsSubView>

<style>
  .mcp-box {
    container-type: inline-size;
    padding: var(--space-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
  }

  .env-list { display: grid; gap: var(--space-1); }
  .oauth-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 9em); gap: var(--space-1); }
  .oauth-row input { min-width: 0; width: 100%; }
  .env-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) auto; align-items: center; gap: var(--space-1); }
  .env-row input { min-width: 0; width: 100%; }
  .fields .env-consent { display: flex; align-items: flex-start; gap: var(--space-2); margin-top: var(--space-2); white-space: normal; }
  .fields {
    display: grid;
    grid-template-columns: minmax(88px, max-content) minmax(0, 1fr);
    align-items: start;
    gap: var(--space-3);
  }

  .fields label,
  .field-label,
  .fields :global(.name.has-tip) {
    font-size: var(--t-sm);
    color: var(--fg-2);
    white-space: nowrap;
  }

  .fields :global(.name.has-tip) {
    justify-self: start;
    cursor: help;
  }

  .fields :global(.tip-desc) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .field,
  .arg-list {
    min-width: 0;
  }

  .fields :global(.dd) {
    width: 100%;
    min-width: 0;
  }

  .fields input {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: var(--field-height);
    padding: 0 var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--t-sm);
    color: var(--fg-1);
    background: var(--field-bg);
    border: 1px solid transparent;
    border-radius: var(--field-radius);
    outline: none;
    box-shadow: var(--glass-ctl-edge, none);
  }

  .fields input:hover:not(:disabled, :focus) {
    background: var(--control-bg-hover);
  }

  .fields input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .fields input::placeholder {
    font-family: var(--font-ui);
    color: var(--fg-3);
  }

  .fields input:disabled,
  .seg-btn:disabled {
    opacity: .45;
  }

  .arg-list {
    display: grid;
    gap: var(--space-2);
  }

  .arg-row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .arg-remove {
    flex: none;
    width: var(--space-5);
    padding: 0;
  }

  .arg-add {
    padding: 0;
    margin-top: var(--space-1);
  }

  .targets {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-3);
  }

  /* 칩 셋 + 이름표는 좁은 창(480px)에서 한 줄에 못 선다 — 줄을 바꾼다 */
  .agent-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    min-width: 0;
    gap: var(--space-1);
  }

  .group-label {
    margin-right: 2px;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .targets-divider {
    width: 1px;
    height: 18px;
    background: var(--line);
  }

  .proto {
    color: var(--fg-3);
    font-weight: 400;
  }

  .seg-btn.active .proto {
    color: inherit;
    opacity: .7;
  }

  .seg-btn {
    font-size: var(--t-xs);
  }

  /* 스니펫 · 트리거 편집과 같은 문턱 */
  @container (max-width: 420px) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
      row-gap: var(--space-1);
    }

    .fields > :not(label, .field-label) {
      margin-bottom: var(--space-2);
    }
  }

  .form-error {
    margin: var(--space-3) 0 0;
    font-size: var(--t-xs);
    color: var(--err);
  }

  .form-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin-top: var(--space-3);
  }

  .spacer {
    flex: 1 1 auto;
  }

  .del {
    color: var(--fg-2);
  }

  .del:hover {
    color: var(--err);
    background: var(--err-soft);
  }
</style>
