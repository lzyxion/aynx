<script lang="ts">
  /**
   * 아티스트(작업자 Claude · Codex)의 승인 요청 카드 — 서버가 `pending` 으로 둔 요청 하나. 단추는 사람 Tauri op 하나로만 간다
   * (`orchestration_worker_approval_decide` · 원격 창은 그 op 가 다시 확인을 묻는다). AI 는 이 카드를 누를 길이 없다.
   * 명령은 고정폭 한 덩어리로 보인다 — 서버가 보인 글(`shown`)이고, Codex 가 따옴표 안에 겹쳐 쓴 `\\` · `\"` 만 푼다(`approvalShownText`).
   * 숨은 서식 문자는 서버가 `⟨U+…⟩` 로 드러낸다.
   * 빈 글은 서버가 대상을 모르는 요청이다("대상 정보 없음" · 기억할 수 없다).
   */
  import UiIcon from "$lib/UiIcon.svelte";
  import { t, locale } from "$lib/i18n/i18n.svelte.js";
  import type { AlbumMode, WorkerApprovalDecision, WorkerApprovalView } from "../model";
  import type { ArtistProfile } from "../artist-form";
  import { approvalButtons, approvalReason, approvalShownText, modeWord } from "../in-tile";
  import ArtistAvatar from "./ArtistAvatar.svelte";

  let {
    approval,
    cli,
    mode,
    profile = null,
    busy = false,
    flush = false,
    ondecide,
  }: {
    approval: WorkerApprovalView;
    /** 그 아티스트의 CLI — 모드 낱말 · 얼굴 */
    cli: string;
    mode: AlbumMode;
    profile?: ArtistProfile | null;
    busy?: boolean;
    /** 트랙 줄 아래가 아니라 칸 폭 그대로(트랙 화면) */
    flush?: boolean;
    ondecide: (decision: WorkerApprovalDecision) => void;
  } = $props();

  const name = $derived(profile?.name || approval.artistName?.trim() || t("orch.inTile.ask.someone"));
  // Codex 는 명령 `commandExecution` · 파일 바꾸기 `fileChange`(보인 글은 경로 목록) — 서버 `orchestration::codex_app`. agy 는 `agyCommand` · `agyEdit`(`agy_acp`)
  const isBash = $derived(approval.tool === "Bash" || approval.tool === "commandExecution" || approval.tool === "agyCommand");
  const isFiles = $derived(approval.tool === "fileChange" || approval.tool === "agyEdit");
  const what = $derived(
    isBash
      ? t("orch.inTile.ask.what.bash")
      : isFiles
        ? t("orch.inTile.ask.what.files")
        : approval.mcpServer
          ? t("orch.inTile.ask.what.mcp")
          : t("orch.inTile.ask.what.tool", { tool: approval.tool }),
  );
  const buttons = $derived(approvalButtons(approval));
  const shown = $derived(approvalShownText(approval.tool, approval.shown));
  const reason = $derived(approvalReason(approval.reason, shown));

  function subject(n: string): string {
    if (locale() !== "ko") return n;
    const code = n.trim().charCodeAt(n.trim().length - 1);
    return `${n}${code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28 !== 0 ? "이" : "가"}`;
  }
</script>

<!-- 알림으로 들어오면 카드 자체가 포커스를 받는다(tabindex -1) — 첫 단추 [한 번 허용]에 두면 Enter 한 번이 허용이 된다 -->
<div class="ask" class:flush role="group" tabindex="-1" aria-label={t("orch.inTile.ask.aria", { name })} data-worker-approval={approval.id} data-approval-state={approval.state}>
  <div class="ask-top">
    <ArtistAvatar {cli} {profile} size={20} />
    <span class="ask-title">{t("orch.inTile.ask.title", { who: subject(name), what })}</span>
    <span class="grow"></span>
    <span class="scope" data-approval-scope={mode}>{t("orch.inTile.ask.scope", { mode: modeWord(cli, mode) })}</span>
  </div>
  <div class="cmd" data-approval-shown><UiIcon name={isBash ? "terminal" : approval.mcpServer ? "mcp" : "file"} size={14} /><span class="cmd-text" class:none={!approval.shown} title={shown !== approval.shown ? approval.shown : undefined}>{shown || t("orch.inTile.ask.noTarget")}</span></div>
  {#if reason}<p class="why" data-approval-reason><b>{t("orch.inTile.ask.why")}</b> {reason}</p>{/if}
  <div class="btns">
    {#each buttons as b (b)}
      <button type="button" class="btn btn-sm" class:btn-primary={b === "once"} class:btn-secondary={b === "album"} class:btn-ghost={b === "deny"}
        data-approval-decide={b} disabled={busy} onclick={() => ondecide(b)}>{t(`orch.inTile.ask.btn.${b}`)}</button>
    {/each}
  </div>
</div>

<style>
  .ask {
    margin: 6px 0 10px 36px;
    padding: 12px 14px;
    border-radius: var(--radius-md, 12px);
    background: color-mix(in srgb, var(--warn, #c78a00) 9%, var(--m3-surface-container, var(--bg-panel)));
    border: 1px solid color-mix(in srgb, var(--warn, #c78a00) 35%, transparent);
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .ask.flush { margin: 0; }
  .ask:focus-within { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 1px; }
  .ask-top { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: var(--t-sm); }
  .ask-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .grow { flex: 1; }
  .scope {
    flex: none; font-size: var(--t-xs); padding: 1px 8px; border-radius: 999px;
    color: var(--warn-fg, var(--fg-2)); border: 1px solid color-mix(in srgb, var(--warn, #c78a00) 45%, transparent);
  }
  .cmd {
    display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border-radius: var(--radius-sm, 8px);
    background: var(--code-bg, var(--m3-surface-container-highest, var(--surface-hover)));
    font-family: var(--font-mono); font-size: var(--t-sm); min-width: 0;
  }
  .cmd-text { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .cmd-text.none { font-family: inherit; color: var(--fg-2); }
  .why { margin: 0; font-size: var(--t-sm); color: var(--fg-2); }
  .btns { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
