<script lang="ts">
  import Toggle from "$lib/Toggle.svelte";
  import { onDestroy, untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { invoke, isRemote } from "$lib/ipc";
  import { removeAlbumAllow, runDetail } from "../api";
  import type { RunDetail } from "../model/types";
  import { ALBUM_LIMITS, albumLimits, limitChanges, limitUsage } from "../album-config";
  import { createArtistLoader } from "../artist-loader.svelte.js";
  import { albumChangeBody, albumPermissionFailureKey, albumPermissionRisk, albumPermissions, albumPermissionsValid, albumWidens, verifyChanged, verifyNext, verifyNextValid, verifyWidens } from "../album-permissions";
  import { VERIFY_COMMAND_MAX, VERIFY_TIMEOUT_MAX } from "../model/integration";
  import AlbumMembers from "./AlbumMembers.svelte";
  import WorkerMcpField from "./WorkerMcpField.svelte";
  import AlbumRisk from "./AlbumRisk.svelte";
  import AutoMergeField from "./AutoMergeField.svelte";
  import UiIcon from "$lib/UiIcon.svelte";

  let { detail, now, oncancel, onapplied }: { detail: RunDetail; now: number; oncancel: () => void; onapplied: () => void } = $props();
  // 열 때의 rev를 고정한다. 방송 갱신이 미저장 편집을 덮지 않는다.
  let base = $state(untrack(() => structuredClone($state.snapshot(detail))));
  let draft = $state(untrack(() => albumPermissions(base.album!)));
  let limits = $state(untrack(() => albumLimits(base.limits)));
  const edits = $derived(limitChanges(base.limits, limits));
  const usage = $derived(limitUsage(detail, now, t));
  const elapsed = $derived(limits.coordinationMinutes !== base.limits.coordinationMinutes && base.createdAt + limits.coordinationMinutes * 60_000 <= now);
  // 검증 칸은 권한 칸과 따로 — 바꿨을 때만 몸에 싣는다. 첫 검증이 서면 잠긴다(방송 갱신이든 열 때의 값이든 — 서버가 `verify-locked` 로 다시 판정).
  let verifyDraft = $state(untrack(() => verifyNext(base.verify)));
  let confirmed = $state(false);
  let forceWiden = $state(false);
  let forceRisk = $state(false);
  let widenConfirmed = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let stale = $state(false);
  let disposed = false;
  const artists = createArtistLoader();
  $effect(() => artists.subscribe());
  onDestroy(() => { disposed = true; });
  const verifyLocked = $derived(!!detail.verifyLocked || !!base.verifyLocked);
  const verifyDirty = $derived(!verifyLocked && verifyChanged(base.verify, verifyDraft));
  const verifyWidened = $derived(verifyDirty && verifyWidens(base.verify, verifyDraft));
  const hasVerify = $derived(verifyDirty ? verifyDraft.command.trim() !== "" : !!base.verify?.command);
  const widened = $derived(forceWiden || edits.wider || albumWidens(base.album!, draft) || verifyWidened);
  const risk = $derived(forceRisk || albumPermissionRisk(base.album!, draft) || verifyWidened);
  const dirty = $derived(edits.dirty || JSON.stringify(albumPermissions(base.album!)) !== JSON.stringify(draft) || verifyDirty);
  const valid = $derived(edits.valid && !elapsed && albumPermissionsValid(draft) && (verifyLocked || verifyNextValid(verifyDraft)));
  const ended = $derived(!["running", "paused"].includes(detail.state) || !["running", "paused"].includes(base.state));
  function changed() { confirmed = false; widenConfirmed = false; }
  // 명령을 비우면 검증이 없어진다 — 검증에 기대는 자동 검증 · 자동 병합도 함께 끈다(서버는 `no-verify-command`).
  function verifyInput() {
    if (verifyDraft.command.trim() === "") { draft.verifyAuto = false; draft.autoMerge = false; }
    changed();
  }
  async function reload() {
    const latest = await runDetail(base.runId);
    if (disposed) return;
    if (!latest.album) throw new Error("[not-found]");
    base = latest; limits = albumLimits(latest.limits); draft = albumPermissions(latest.album); verifyDraft = verifyNext(latest.verify); confirmed = false;
    forceWiden = false; forceRisk = false; widenConfirmed = false; stale = false;
  }
  async function apply() {
    if (busy || stale || ended || !dirty || !valid || (risk && !confirmed) || (forceWiden && !widenConfirmed)) return;
    busy = true; error = null;
    try {
      await invoke(widened ? "orchestration_album_widen" : "orchestration_album_set",
        albumChangeBody(base.runId, base.album!, $state.snapshot(draft), widened, confirmed, verifyDirty ? $state.snapshot(verifyDraft) : undefined, edits.dirty ? $state.snapshot(limits) : undefined));
      if (!disposed) onapplied();
    } catch (e) {
      if (disposed) return;
      const key = albumPermissionFailureKey(e);
      error = t(key);
      if (key === "orch.perm.failure.album-changed" || key === "orch.perm.failure.verify-locked") {
        stale = true;
        try { await reload(); } catch (readError) { if (!disposed) error = `${t(key)} ${t(albumPermissionFailureKey(readError))}`; }
      } else if (key === "orch.perm.failure.widens") {
        forceWiden = true; widenConfirmed = false; confirmed = false;
      } else if (key === "orch.perm.failure.risk-not-confirmed") {
        forceWiden = true; forceRisk = true; confirmed = false;
      }
    } finally { if (!disposed) busy = false; }
  }
  // 기억 허용은 편집 칸(`draft`)과 따로 — 지우기는 곧바로 서버 op 하나(좁히기 · 다음 턴부터). 목록은 방송이 갱신하는 `detail` 에서 읽는다.
  const allows = $derived(detail.albumAllows ?? []);
  let removing = $state<string | null>(null);
  let allowError = $state<string | null>(null);
  async function removeAllow(approvalId: string) {
    if (removing) return;
    removing = approvalId; allowError = null;
    try { await removeAlbumAllow(base.runId, approvalId); }
    catch (e) { if (!disposed) allowError = t("orch.perm.allows.failed", { detail: String(e instanceof Error ? e.message : e).replace(/^\[[a-z:-]+\]\s*/, "") }); }
    finally { if (!disposed) removing = null; }
  }
  const gradeStatus = (id: string) => base.attempts?.some((a) => a.roleId === id && a.state === "running") ? t("orch.perm.working") : t("orch.perm.waiting");
</script>

<form class="panel" data-album-permissions aria-label={t("orch.perm.title")} onsubmit={(e) => { e.preventDefault(); void apply(); }}>
  <header>
    <span class="shield"><UiIcon name="shield-check" size={18} /></span>
    <h2>{t("orch.perm.title")}</h2>
    <button type="button" class="close" disabled={busy} aria-label={t("orch.new.renameCancel")} title={t("orch.new.renameCancel")} onclick={oncancel}><UiIcon name="close" size={12} /></button>
  </header>
  <div class="body">
    <p class="lead">{t("orch.perm.lead")}</p>
    <fieldset disabled={busy || stale || ended}>
      <div class="more" data-perm-limits>
        <span class="group">{t("orch.new.limits")}</span>
        {#each ALBUM_LIMITS as l}
          <label class="row" class:changed={limits[l.key] !== (base.limits[l.key] ?? l.default)}>
            <span class="limit-name">{t(l.label)} <small>1–{l.max}</small>
              <span class="usage">{usage[l.key]}</span>
            </span>
            <input class="field" type="number" min="1" max={l.max} step="1" inputmode="numeric" aria-label={t(l.label)}
              data-perm-limit={l.key} bind:value={limits[l.key]} oninput={changed} />
          </label>
        {/each}
        <p>{t("orch.limit.hint")}</p>
        {#if elapsed}<p role="alert">{t("orch.perm.failure.deadline-passed")}</p>{/if}
      </div>
      <AlbumMembers bind:members={draft.members} bind:accept={draft.accept} artists={artists.list} original={base.album} tag="perm" onchange={changed} status={gradeStatus} />
      {#key base.album?.rev}
        <WorkerMcpField runId={base.runId} original={base.album?.externalMcp ?? []} bind:edit={draft.externalMcp} onchange={changed} />
      {/key}
      <!-- 검증 명령 · 시한은 첫 검증이 서기 전까지만 바꾼다(넣기 · 바꾸기는 넓힘 + 위험 확인). 잠긴 뒤에는 읽기 전용 한 줄 -->
      <div class="verify" data-perm-verify={verifyLocked ? "locked" : "open"} class:changed={verifyDirty || draft.verifyAuto !== base.album?.verifyAuto}>
        <span class="group">{t("orch.perm.verify")}</span>
        {#if verifyLocked}
          <span class="locked"><code data-perm-verify-command>{base.verify?.command || t("orch.perm.noVerify")}</code>{#if base.verify?.command}<span>{t("orch.perm.verifyTimeout", { n: base.verify.timeoutMinutes })}</span>{/if}</span>
          <p class="locked-note" data-perm-verify-locked>{t("orch.perm.verifyLocked")}</p>
        {:else}
          <input class="cmd" data-perm-verify-input aria-label={t("orch.perm.verify")} title={t("orch.field.verify.title")} placeholder={t("orch.field.verify.placeholder")}
            maxlength={VERIFY_COMMAND_MAX} autocomplete="off" spellcheck="false" bind:value={verifyDraft.command} oninput={verifyInput} />
          {#if verifyDraft.command.trim() !== ""}
            <label class="row">{t("orch.field.verify.timeout")}<input class="field" type="number" min="1" max={VERIFY_TIMEOUT_MAX} step="1" inputmode="numeric" data-perm-verify-timeout bind:value={verifyDraft.timeoutMinutes} oninput={changed} /></label>
          {/if}
        {/if}
        {#if hasVerify}<label class="toggle"><Toggle data-perm-verify-auto bind:checked={draft.verifyAuto} onchange={changed} />{t("orch.new.auto")}</label>{/if}
      </div>
      <div class:changed={!!draft.autoMerge !== !!base.album?.autoMerge} class="auto-merge"><AutoMergeField tag="perm" enabled={hasVerify} bind:checked={draft.autoMerge} onchange={changed} /></div>
      <div class="more" data-perm-more>
        <span class="group">{t("orch.new.other")}</span>
        <label class="row" class:changed={draft.planTools !== base.album?.planTools}><Toggle data-perm-plan-tools bind:checked={draft.planTools} onchange={changed} />{t("orch.new.planTools")}</label>
        <label class="row" class:changed={draft.wakeMax !== base.album?.wakeMax}>{t("orch.new.wakeLabel")}<input class="field" type="number" min="0" max="200" data-perm-wake bind:value={draft.wakeMax} oninput={changed} /></label>
      </div>
      <div class="more" data-perm-allows>
        <span class="group">{t("orch.perm.allows")}</span>
        {#if allows.length === 0}<p class="allows-empty" data-perm-allows-empty>{t("orch.perm.allows.empty")}</p>{:else}
          <ul class="allows">
            {#each allows as a (a.approvalId)}
              <li data-perm-allow={a.approvalId} data-perm-allow-kind={a.kind}>
                {#if a.kind === "bash"}<code class="cmd" title={a.command}>{a.command}</code>{:else if a.kind === "edit"}<code class="cmd" title={a.path}>{a.path}</code>{:else}<span class="mcp">{t("orch.perm.allows.mcp", { server: a.server, tool: a.tool })}</span>{/if}
                <button type="button" class="pill small" data-perm-allow-remove={a.approvalId} disabled={removing !== null || ended} title={t("orch.perm.allows.removeTitle")}
                  aria-label={`${t("orch.perm.allows.remove")}: ${a.kind === "bash" ? a.command : a.kind === "edit" ? a.path : `${a.server} · ${a.tool}`}`} onclick={() => void removeAllow(a.approvalId)}>{t("orch.perm.allows.remove")}</button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if allowError}<p role="alert" data-perm-allow-error>{allowError}</p>{/if}
      </div>
      {#if base.verify?.keepDirs?.length || base.verify?.cacheKeyFiles?.length || base.verify?.extraEnvNames?.length}
        <ul class="fixed">
          {#if base.verify?.keepDirs?.length}<li>{t("orch.field.verify.keepDirs")} <code>{base.verify.keepDirs.join(", ")}</code></li>{/if}
          {#if base.verify?.cacheKeyFiles?.length}<li>{t("orch.field.verify.cacheKeys")} <code>{base.verify.cacheKeyFiles.join(", ")}</code></li>{/if}
          {#if base.verify?.extraEnvNames?.length}<li>{t("orch.field.verify.extraEnv")} <code>{base.verify.extraEnvNames.join(", ")}</code></li>{/if}
        </ul>
      {/if}
      {#if risk}<AlbumRisk full={draft.members.some((m) => m.grade === "full")} verify={draft.verifyAuto} planTools={draft.planTools} autoMerge={!!draft.autoMerge} verifyCommand={verifyWidened} bind:confirmed />{/if}
      {#if forceWiden}<label class="row" data-perm-widen-confirm><input type="checkbox" bind:checked={widenConfirmed} />{t("orch.perm.widenConfirm")}</label>{/if}
    </fieldset>
    {#if artists.error}<p role="alert">{artists.error}</p>{/if}
    {#if ended}<p role="status">{t("orch.perm.failure.run-stopped")}</p>{/if}
    {#if error}<p role="alert" data-perm-error>{error}</p>{/if}
    {#if stale}<button type="button" class="btn btn-secondary" disabled={busy} onclick={() => void reload().catch((e) => (error = t(albumPermissionFailureKey(e))))}>{t("orch.new.reload")}</button>{/if}
  </div>
  <footer>
    <p class="note">{#if isRemote}<span data-perm-remote>{t("orch.perm.remote")}</span>{:else}{t("orch.perm.remoteShort")}{/if}</p>
    <div class="buttons">
      <span class="mode" data-perm-mode={widened ? "widen" : "set"} class:widen={widened}>{t(widened ? "orch.perm.widen" : "orch.perm.set")}</span>
      <button type="button" class="pill" disabled={busy} data-perm-cancel onclick={oncancel}>{t("orch.new.renameCancel")}</button>
      <button type="submit" class="pill primary" data-perm-apply disabled={busy || stale || ended || !dirty || !valid || (risk && !confirmed) || (forceWiden && !widenConfirmed)}>{t("orch.perm.apply")}</button>
    </div>
  </footer>
</form>

<style>
  .panel { width: 100%; min-width: 0; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: 14px; padding: 18px;
    background: color-mix(in srgb, var(--accent) 5%, var(--m3-surface-container, var(--bg-panel))); border-left: 1px solid var(--line-faint, var(--line)); color: var(--fg-1); }
  header { display: flex; align-items: center; gap: 8px; }
  .shield { display: inline-flex; color: var(--accent); }
  header h2 { flex: 1; margin: 0; font-size: 16px; font-weight: 700; }
  .close { width: 30px; height: 30px; flex: 0 0 auto; border: 0; border-radius: 50%; padding: 0; display: inline-flex; align-items: center; justify-content: center; color: var(--fg-1); background: var(--control-bg, var(--surface-hover)); cursor: pointer; }
  .close:hover:not(:disabled) { background: var(--control-bg-hover, var(--surface-hover)); }
  /* 안내 줄을 머리에 붙이는 -6px 은 스크롤 칸 바깥(이 칸)이 진다 — 안쪽 음수 여백은 글자 윗부분이 잘린다 */
  .body { flex: 1; min-height: 0; overflow: hidden auto; display: flex; flex-direction: column; gap: 14px; margin: -6px -4px 0; padding: 0 4px; }
  .lead { margin: 0; font-size: var(--t-xs); color: var(--fg-3); line-height: 1.5; }
  fieldset { border: 0; padding: 0; margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
  p, code { font-size: var(--t-xs); line-height: 1.6; overflow-wrap: anywhere; }
  p { margin: 0; color: var(--fg-2); }
  code { font-family: var(--font-mono); color: var(--fg-2); }
  .verify { display: flex; flex-direction: column; align-items: flex-start; gap: 6px 10px; padding: 4px 6px; margin: 0 -6px; border-radius: var(--radius-md); font-size: var(--t-xs); color: var(--fg-3); line-height: 1.5; }
  .verify .locked { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
  .verify .locked-note { color: var(--fg-3); }
  .verify .cmd { align-self: stretch; min-width: 0; box-sizing: border-box; height: var(--field-height); padding: 0 var(--space-3); font: inherit; font-family: var(--font-mono); font-size: var(--t-sm); color: var(--fg-1);
    background: var(--field-bg); border: 1px solid transparent; border-radius: var(--field-radius); box-shadow: var(--glass-ctl-edge, none); outline: none; }
  .verify .cmd:hover:not(:disabled, :focus) { background: var(--control-bg-hover); }
  .verify .cmd:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  
  .auto-merge { padding: 4px 6px; margin: 0 -6px; border-radius: var(--radius-md); }
  .toggle, .row { display: flex; align-items: center; gap: 8px; font-size: var(--t-xs); color: var(--fg-2); }
  .more { font-size: var(--t-xs); color: var(--fg-3); display: flex; flex-direction: column; gap: 4px; }
  .group { font-size: 11.5px; font-weight: 700; color: var(--fg-3); }
  .fixed { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 6px; }
  .fixed li { padding: 3px 10px; border-radius: 999px; background: var(--control-bg, var(--surface-hover)); color: var(--fg-3); font-size: 11.5px; line-height: 1.5; overflow-wrap: anywhere; }
  .limit-name { flex: 1; color: var(--fg-1); }
  .limit-name small, .usage { color: var(--fg-3); font-variant-numeric: tabular-nums; }
  .usage { display: block; margin-top: 2px; }
  .row { padding: 4px 6px; border-radius: var(--radius-md); }
  .allows { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
  .allows li { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .allows .cmd, .allows .mcp { flex: 1; min-width: 0; padding: 3px 8px; border-radius: var(--radius-md); background: var(--control-bg, var(--surface-hover)); color: var(--fg-1); white-space: pre-wrap; }
  .allows-empty { color: var(--fg-3); }
  .pill.small { flex: 0 0 auto; padding: 4px 12px; font-size: var(--t-xs); }
  .changed { background: var(--warn-soft); box-shadow: inset 0 0 0 1px var(--warn); }
  .field { width: 72px; height: 26px; box-sizing: border-box; padding: 0 8px; font: inherit; background: var(--surface-field, var(--field-bg)); color: var(--fg-1); border: 1px solid var(--line); border-radius: 999px; text-align: center; }
  footer { display: flex; flex-direction: column; gap: 8px; }
  .note { font-size: 11.5px; color: var(--fg-3); }
  .buttons { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
  .mode { flex: 1; min-width: 0; font-size: var(--t-xs); color: var(--fg-3); }
  .mode.widen { color: var(--warn); }
  .pill { font: inherit; font-size: var(--t-sm); border: 0; border-radius: 999px; padding: 8px 16px; color: var(--fg-1); background: var(--control-bg, var(--surface-hover)); cursor: pointer; }
  .pill:hover:not(:disabled) { background: var(--control-bg-hover, var(--surface-hover)); }
  .pill.primary { font-weight: 700; color: var(--on-accent); background: var(--accent); }
  .pill.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--on-accent) 8%, var(--accent)); }
  .pill:disabled { opacity: 0.5; cursor: default; }
  .pill:focus-visible, .close:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }
</style>
