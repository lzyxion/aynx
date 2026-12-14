<script lang="ts">
  /**
   * 에이전트의 MCP 서버 등록 요청 카드 — 요청을 낸 타일 안에만 선다(채팅 타일 꼬리 · 터미널 타일 칩 위). 보안 규칙은 `PlanReviewCard` 머리말과 같다:
   * 포커스를 뺏지 않는다(나타날 때 `focus()` 없음 · 단추 누름은 `keepFocus`) · 가림막 아래에서는 서지 않는다 · AI 글은 AI 표지와 함께만.
   * [등록]은 검사 · 볼트 확인을 **꺼내기 전에** 한다 — 실패해도 요청이 사라지지 않게. 비밀 값은 볼트로만 나가고 곧바로 지운다(전문 3).
   */
  import { agentMcpValidate } from "$lib/context";
  import { settings, addMcpServerAndSave } from "$lib/settings.svelte.js";
  import { DEFAULT_AGENTS, collapseAllAgents, sameScopeNames, secretVaultKey, toggleAgentIn } from "$lib/settings/model/mcp-server-form";
  import { launchLine, mcpRequestNotes, NOTE_KEYS, notesWarn, registeredServer, secretNames, type McpRequest } from "$lib/mcp-requests";
  import { takeMcpRequest } from "$lib/app/mcp-requests.svelte.js";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import { showNotice } from "$lib/app/notice";
  import { ensureVaultUnlocked } from "$lib/app/prompts.svelte.js";
  import * as vault from "$lib/vault";
  import { aiDisplayName } from "$lib/pane-icons";
  import AiSummaryLine from "$lib/AiSummaryLine.svelte";
  import AgentChip from "$lib/settings/AgentChip.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    reqs,
    touch = false,
    oncollapse,
    root = $bindable(null),
    foot = $bindable(null),
  }: {
    /** 이 타일의 요청 — 오래된 것부터 · 맨 앞 것만 보인다 */
    reqs: readonly McpRequest[];
    touch?: boolean;
    /** 포커스가 카드 안에 있을 때의 Esc */
    oncollapse?: () => void;
    root?: HTMLElement | null;
    foot?: HTMLElement | null;
  } = $props();

  const head = $derived(veilVisible() ? null : (reqs[0] ?? null));
  const names = $derived(head ? secretNames(head.server) : []);
  const notes = $derived(head ? mcpRequestNotes(head.server) : []);

  let agents = $state<string[]>([]);
  /** 사람이 친 비밀 값 — 이 카드의 메모리에만 · 요청이 바뀌거나 저장하면 비운다 */
  let values = $state<Record<string, string>>({});
  let busy = $state(false);
  let error = $state<string | null>(null);

  let lastId: string | null = null;
  $effect(() => {
    const id = head?.requestId ?? null;
    if (id === lastId) return;
    lastId = id;
    agents = [...(head?.server.agents ?? DEFAULT_AGENTS)];
    values = {};
    error = null;
  });

  const TICK_MS = 30_000;
  let now = $state(Date.now());
  $effect(() => {
    if (!head) return;
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), TICK_MS);
    return () => clearInterval(id);
  });
  const minutes = $derived(head ? Math.ceil((head.expiresMs - now) / 60_000) : 0);

  const missing = $derived(names.some((n) => (values[n] ?? "").trim() === ""));
  const cannot = $derived(busy || agents.length === 0 || missing);

  function keepFocus(ev: MouseEvent): void {
    if (ev.button !== 0) return;
    if ((ev.target as Element | null)?.closest("button")) ev.preventDefault();
  }

  function dropFocus(): void {
    const el = document.activeElement;
    if (el instanceof HTMLElement && root?.contains(el)) el.blur();
  }

  function onKeydown(ev: KeyboardEvent): void {
    if (ev.key !== "Escape" || ev.isComposing || !oncollapse) return;
    ev.preventDefault();
    ev.stopPropagation();
    dropFocus();
    oncollapse();
  }

  function why(e: unknown): string {
    return typeof e === "string" ? e : e instanceof Error ? e.message : t("app.error.unknown");
  }

  async function register(): Promise<void> {
    const r = head;
    if (!r || cannot) return;
    busy = true;
    error = null;
    try {
      const picked = collapseAllAgents(agents);
      const probe = registeredServer(r.server, picked, names.map((name) => ({ name, secret_ref: "pending" })));
      const bad = await agentMcpValidate(probe, sameScopeNames(settings.current.ai.mcp_servers ?? [], null, ""));
      if (bad !== null) {
        error = bad;
        return;
      }
      if (names.length > 0) {
        const st = await vault.status(true);
        if (st.state === "absent") await vault.create(null);
        else if (st.state === "locked") {
          await ensureVaultUnlocked();
          if ((await vault.status(true)).state !== "unlocked") {
            error = t("app.mcpRequest.vaultLocked");
            return;
          }
        }
      }
      dropFocus();
      const taken = await takeMcpRequest(r.requestId);
      if (!taken) {
        values = {};
        showNotice(t("app.mcpRequest.gone"));
        return;
      }
      // 꺼낸 뒤에는 카드가 사라진다 — 실패는 알림으로
      try {
        const refs: { name: string; secret_ref: string }[] = [];
        for (const name of names) {
          refs.push({ name, secret_ref: await vault.storeMcpEnv(secretVaultKey("", taken.server.name, taken.server.transport, name), values[name]) });
        }
        values = {};
        await addMcpServerAndSave(registeredServer(taken.server, picked, refs));
        showNotice(t("app.mcpRequest.done", { name: taken.server.name }));
      } catch (e) {
        values = {};
        showNotice(t("app.mcpRequest.failed", { reason: why(e) }));
      }
    } catch (e) {
      error = why(e);
    } finally {
      busy = false;
    }
  }

  async function reject(): Promise<void> {
    const r = head;
    if (!r || busy) return;
    busy = true;
    dropFocus();
    try {
      await takeMcpRequest(r.requestId);
    } catch (e) {
      showNotice(why(e));
    } finally {
      values = {};
      busy = false;
    }
  }
</script>

{#if head}
  {@const s = head.server}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="mcard"
    class:warnb={notesWarn(notes)}
    class:touch
    data-mcp-request-card={head.requestId}
    role="group"
    aria-live="off"
    aria-label={t("app.mcpRequest.title")}
    bind:this={root}
    onmousedown={keepFocus}
    onkeydown={onKeydown}
  >
    <div class="headrow">
      <UiIcon name="mcp" size={14} />
      <span class="htitle">{t("app.mcpRequest.title")}</span>
      {#if head.requestedBy}<span class="by">{head.requestedBy}</span>{/if}
      <span class="spacer"></span>
      {#if reqs.length > 1}<span class="more">{t("app.mcpRequest.more", { n: reqs.length - 1 })}</span>{/if}
      <span class="expiry" class:soon={minutes <= 0}
        >{minutes <= 0 ? t("app.review.expires.soon") : t("app.review.expires", { n: minutes })}</span
      >
    </div>

    <div class="scroll">
      <div class="namerow">
        <span class="sname">{s.name}</span>
        <span class="proto">{s.transport === "http" ? "HTTP" : "stdio"}</span>
      </div>
      <code class="launch" data-mcp-request-launch>{launchLine(s)}</code>
      {#if s.transport === "http" && s.oauth}
        <div class="oauth" data-mcp-request-oauth>
          <span class="olabel">{t("app.mcpRequest.oauth")}</span>
          <code>{s.oauth.client_id}</code>
          {#if s.oauth.callback_port !== undefined}<span class="olabel">{t("app.mcpRequest.oauthPort", { port: s.oauth.callback_port })}</span>{/if}
        </div>
      {/if}
      <AiSummaryLine operationId={head.requestId} summary={head.summary} />
      {#if notes.length > 0}
        <div class="notes" data-mcp-request-notes>
          <span class="aynx" title={t("app.review.aynx.title")}><UiIcon name="lock" size={12} />{t("app.review.aynx")}</span>
          <span class="ntext">{notes.map((n) => t(NOTE_KEYS[n])).join(" · ")}</span>
        </div>
      {/if}

      {#if names.length > 0}
        <div class="secrets">
          <span class="slabel">{t("app.mcpRequest.secrets")}</span>
          {#each names as name (name)}
            <label class="srow">
              <span class="sn">{name}</span>
              <input
                type="password"
                autocomplete="new-password"
                spellcheck="false"
                disabled={busy}
                value={values[name] ?? ""}
                oninput={(ev) => (values = { ...values, [name]: ev.currentTarget.value })}
              />
            </label>
          {/each}
        </div>
      {/if}

      <div class="agents">
        <span class="slabel">{t("app.mcpRequest.agents")}</span>
        {#each DEFAULT_AGENTS as id (id)}
          {@const display = aiDisplayName(id) ?? id}
          <AgentChip agent={{ id, display }} pressed={agents.includes(id)} disabled={busy} title={display} onclick={() => (agents = toggleAgentIn(agents, id))} />
        {/each}
      </div>

      {#if error}<p class="err" data-mcp-request-error>{error}</p>{/if}
    </div>

    <div class="foot" bind:this={foot}>
      <span class="hint">{t("app.mcpRequest.hint")}</span>
      <button type="button" class="btn btn-primary btn-sm" data-mcp-request-register disabled={cannot} onclick={() => void register()}
        >{t("app.mcpRequest.register")}</button
      >
      <button type="button" class="btn btn-ghost btn-sm" data-mcp-request-reject disabled={busy} onclick={() => void reject()}
        >{t("app.review.reject")}</button
      >
    </div>
  </div>
{/if}

<style>
  /* 작업안 카드(`PlanReviewCard` 의 `.pcard`)와 같은 판 — 머리 · 단추 줄은 늘 보이고 몸만 스크롤한다 */
  .mcard {
    box-sizing: border-box;
    width: 100%;
    max-height: var(--perm-room, 100%);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    overflow: hidden;
    font-size: var(--t-sm);
    line-height: 1.5;
    color: var(--fg-1);
    background: var(--surface-raised-solid);
    border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--line-strong));
    border-radius: var(--radius-md);
  }
  .mcard.warnb {
    border-color: color-mix(in srgb, var(--warn) 45%, var(--line-strong));
  }

  .headrow {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    color: var(--fg-2);
  }
  .htitle {
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
    white-space: nowrap;
  }
  .by {
    min-width: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  .more,
  .expiry {
    flex: none;
    font-size: var(--t-xs);
    color: var(--fg-3);
    white-space: nowrap;
  }
  .expiry.soon {
    color: var(--warn);
  }

  .scroll {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-height: 0;
    overflow-y: auto;
    user-select: text;
  }

  .namerow {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .sname {
    font-weight: var(--fw-semibold);
    overflow-wrap: anywhere;
  }
  .proto {
    flex: none;
    padding: 0 6px;
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: var(--surface-hover);
    border-radius: var(--radius-sm);
  }
  /* 실행 모양 전문 — 자르지 않는다(작업안 카드의 "승인은 명령 전문이 보이는 자리에서만") */
  .launch {
    display: block;
    padding: var(--space-1) var(--space-2);
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface-sunken, var(--surface-hover));
    border-radius: var(--radius-sm);
  }

  .oauth {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-1) var(--space-2);
    font-size: var(--t-xs);
  }
  .oauth code {
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
  }
  .olabel {
    color: var(--fg-3);
  }

  .notes {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }
  .aynx {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 18px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
    background: var(--surface-hover);
    white-space: nowrap;
  }
  .ntext {
    overflow-wrap: anywhere;
  }

  .secrets {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .slabel {
    font-size: var(--t-xs);
    color: var(--fg-3);
  }
  .srow {
    display: grid;
    grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
    align-items: center;
    gap: var(--space-2);
  }
  .sn {
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    overflow-wrap: anywhere;
  }
  .srow input {
    min-width: 0;
  }

  .agents {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .agents .slabel {
    margin-right: var(--space-1);
  }

  .err {
    margin: 0;
    font-size: var(--t-xs);
    color: var(--err);
    overflow-wrap: anywhere;
  }

  .foot {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .hint {
    flex: 1;
    min-width: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }
  .foot .btn {
    flex: none;
  }
  .mcard.touch .foot .btn {
    min-height: 44px;
    font-size: var(--t-md);
  }
</style>
