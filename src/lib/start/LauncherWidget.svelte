<script module lang="ts">
  import { isRemote } from "$lib/ipc";
  import { offeredAiClis } from "$lib/session";
  import { detectedAiClis } from "$lib/app/panes.svelte.js";
  import { settings } from "$lib/settings.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";

  export interface LauncherChoice {
    id: string;
    label: string;
    cli?: { id: string; command: string };
  }

  export function launcherChoices(): LauncherChoice[] {
    const terminal = { id: "terminal", label: t("app.start.quick.terminal") };
    // 원격에서는 기존 셸 위젯과 같은 기본 터미널만 연다. 로컬 폴더 선택기는 쓰지 않는다.
    if (isRemote) return [terminal];
    const clis = detectedAiClis();
    const agents = clis?.length ? offeredAiClis(clis, settings.disabledAgents) : [];
    return [
      ...agents.map((cli) => ({ id: "ai:" + cli.id, label: cli.name, cli })),
      terminal,
      { id: "folder", label: t("app.start.quick.folder") },
    ];
  }
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { open as openDialog } from "@tauri-apps/plugin-dialog";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { chatTileCli, launchFormFor } from "$lib/ai-launch-pick";
  import { showNotice } from "$lib/app/notice";
  import { openPalette } from "$lib/app/overlays.svelte.js";
  import { addLocal, knownAiClis, noteShellMenuAi, openAiPaneHere, openChatTileHere, openLocalFsPaneHere } from "$lib/app/panes.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import { displayCombo, effectiveCombo } from "$lib/keybindings";
  import { aiIconName } from "$lib/pane-icons";
  import type { LauncherOptions } from "$lib/start-widgets";

  let { options, choices }: { options: LauncherOptions; choices: LauncherChoice[] } = $props();
  const combo = $derived(effectiveCombo("command-palette", settings.current.keybindings));
  const actions = $derived(options.actions
    ? options.actions.flatMap((id) => choices.filter((c) => c.id === id))
    : choices);
  let choosing = $state(false);
  let alive = false;

  onMount(() => {
    alive = true;
    if (!isRemote) void knownAiClis();
    return () => { alive = false; };
  });

  function launch(cli: { id: string; command: string }) {
    noteShellMenuAi(cli.id);
    const form = launchFormFor(settings.chatTile && chatTileCli(cli.id), settings.aiLaunchForm);
    void (form === "chat" ? openChatTileHere(cli) : openAiPaneHere(cli));
  }

  async function openFolder() {
    if (choosing) return;
    choosing = true;
    try {
      const path = await openDialog({ directory: true, multiple: false, title: t("app.start.quick.folder") });
      if (alive && typeof path === "string" && path) openLocalFsPaneHere(path);
    } catch (e) {
      showNotice(stripReason(e instanceof Error ? e.message : String(e)));
    } finally {
      choosing = false;
    }
  }
</script>

<div class="quick glass-raised" data-quick-start>
  {#if options.only !== "actions" || !actions.length}
    <button class="search" type="button" aria-label={t("app.start.quick.search")} onclick={() => openPalette()}>
      <UiIcon name="search" size={18} />
      <span>{t("app.start.quick.search")}</span>
      {#if combo}<kbd>{displayCombo(combo)}</kbd>{/if}
    </button>
  {/if}
  {#if options.only !== "search" && actions.length}
    <div class="actions">
      {#each actions as { id, label, cli } (id)}
        {@const logo = cli && aiIconName(cli.id)}
        <button type="button" title={label} aria-label={label} data-action={id} data-agent={cli?.id}
          disabled={id === "folder" && choosing}
          onclick={() => cli ? launch(cli) : id === "terminal" ? void addLocal() : void openFolder()}>
          {#if logo}<AiGlyph name={logo} size={18} />
          {:else}<UiIcon name={id === "folder" ? "folder-open" : "terminal"} size={18} />{/if}
          <span>{label}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .quick {
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 100%;
    box-sizing: border-box;
    padding: 8px;
    gap: 8px;
    border-radius: var(--radius-surface);
    color: var(--fg-1);
    container-type: size;
  }
  .actions {
    display: flex;
    gap: var(--space-1);
    min-height: 0;
    flex: 0 1 36px;
  }
  button {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: 0 var(--space-2);
    background: transparent;
    border: 0;
    border-radius: 999px;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  button span {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .search {
    flex: 0 1 44px;
    min-height: 0;
    padding-inline: var(--space-3);
    border-radius: var(--radius-surface-inner);
    background: var(--surface-field);
    color: var(--fg-2);
    justify-content: flex-start;
  }
  kbd { margin-left: auto; font: inherit; font-size: var(--t-xs); }
  button:hover { background: var(--control-ghost-hover); }
  @container (max-width: 410px) {
    kbd, .actions button span { display: none; }
    .actions button { flex-basis: 0; }
  }
  @container (max-height: 64px) {
    .actions, .search { flex-basis: calc(50% - 4px); }
    .actions:only-child, .search:only-child { flex-basis: 100%; }
  }
</style>
