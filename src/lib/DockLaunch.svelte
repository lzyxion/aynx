<script lang="ts">
  import { tick } from "svelte";
  import HostIcon from "$lib/HostIcon.svelte";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import { aiAvatarSrc } from "$lib/avatars.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { runAfterClose, runOnMenu } from "$lib/browser/menu-runner";
  import { placeFlyout, type RectLike } from "$lib/menu-flyout";
  import { iconRef } from "$lib/host-icons";
  import { aiIconName, shellIconName } from "$lib/pane-icons";
  import { shellColumn } from "$lib/launcher";
  import { DEFAULT_ROW_WIDTH, gridColumn, launchLayout, rowTemplate } from "$lib/dock-launch-layout";
  import { effectiveDefaultShellId, offeredAiClis, shellInfoLabel, shellLabel, type AiCli, type ShellInfo } from "$lib/session";
  import { noneInstalled } from "$lib/app/ai-none-notice";
  import { addLocal, detectedAiClis, knownAiClis, knownShellList, noteShellMenuAi, openAiPaneHere, openChatTileHere, refreshKnownAiClis } from "$lib/app/panes.svelte.js";
  import { chatTileCli, launchFormFor, type AiLaunchForm } from "$lib/ai-launch-pick";
  import { openSettingsAt } from "$lib/app/overlays.svelte.js";
  import { runAction } from "$lib/app/keys.svelte.js";
  import { displayCombo, effectiveCombo } from "$lib/keybindings";
  import { shortcutTitle } from "$lib/status-items";
  import { settings } from "$lib/settings.svelte.js";
  import { keepAwakeOn, keepAwakeSupported, toggleKeepAwake } from "$lib/app/keep-awake.svelte.js";

  /**
   * 독의 실행 단추 — 항목은 전부 메뉴 통로(`runOnMenu` · `runAfterClose`)를 지난다: 스냅샷 → (메뉴와 독) 닫기 → 실행(docs/conventions.md).
   * 셸 메뉴에서 고른 셸은 그 한 번만 연다 — 설정의 기본 셸(`[shell] default`)은 건드리지 않는다.
   * 셸 메뉴 · 백드롭은 독 안의 DOM 이다 — 밖이면 독의 바깥 누르기 감지가 메뉴 줄을 누르는 순간 독을 접는다. 독이 쉬는 동안
   * `transform` 이 없고 흐림은 `::before` 에만 걸려(`theme.css`) 안쪽 `fixed` 의 기준은 창 그대로다.
   * 채팅 모양 설정이 켜지면 AI 칸(Claude Code · Codex · Antigravity)의 누르기는 `[ai] launch_form` 모양 · 우클릭 = 두 모양 메뉴 — 꺼지면 터미널만.
   * 줄마다 따로 잡는 격자다(`launchLayout`): 1줄 = 셸 + 로컬 파일 · 브라우저, 2줄 = AI 통합 알약 + 지난 대화 · 잠자기 방지.
   * 아이콘은 줄 오른쪽 끝에 붙고, 셸 칸이 아이콘 칸보다 좁아지는 좁은 독은 아이콘을 두 열로 쌓는다.
   * AI 칸은 2줄의 통합 알약 하나에 같은 폭으로 묶인다 — 이름이 안 들어가면 아이콘만, 아주 좁으면 줄마다 둘씩 나눈다.
   */
  let {
    onclose,
  }: {
    /** 항목이 실행 전에 부른다(메뉴 통로) */
    onclose: () => void;
  } = $props();

  const LOGO_PX = 20;
  const AVATAR_PX = 28;
  const AVATAR_LABELED_PX = 24;
  const ICON_PX = 22;

  /** `null` = 아직 감지가 안 왔다 */
  let shells = $state<ShellInfo[] | null>(null);
  let osDefaultId = $state<string | null>(null);
  /** `null` 인 동안 AI 칸을 세우지 않는다 — "설치" 칸이 번쩍이지 않게 */
  const clis = $derived(detectedAiClis());

  $effect(() => {
    let alive = true;
    void knownAiClis();
    void knownShellList().then((list) => {
      if (!alive) return;
      osDefaultId = list.default_id;
      shells = list.shells;
    });
    // 감지는 CLI 마다 `--version` 프로세스 하나라 깔리지 않은 CLI 가 있을 때만 · 30초에 한 번까지 다시 본다
    let lastCheck = 0;
    const recheck = () => {
      const now = detectedAiClis();
      if (now !== null && now.every((c) => c.installed)) return;
      if (Date.now() - lastCheck < 30_000) return;
      lastCheck = Date.now();
      void refreshKnownAiClis();
    };
    window.addEventListener("focus", recheck);
    return () => {
      alive = false;
      window.removeEventListener("focus", recheck);
    };
  });

  const defaultId = $derived(shells ? effectiveDefaultShellId(shells, settings.defaultShell, osDefaultId) : null);
  const defaultShell = $derived(shells?.find((s) => s.id === defaultId) ?? null);
  const defaultName = $derived(defaultShell ? shellInfoLabel(defaultShell, t) : shellLabel(undefined, t));
  const ordered = $derived(shells ? shellColumn(shells, defaultId, shells.length).shells : []);
  const aiItems = $derived(clis ? offeredAiClis(clis, settings.disabledAgents) : []);
  const noAiInstalled = $derived(clis !== null && noneInstalled(clis));

  /** 1줄 아이콘(로컬 파일 · 브라우저), 2줄 아이콘(지난 대화 · 잠자기 방지). 원격 창의 브라우저 칸은 빈 타일을 연다(원격 창에서는 로컬 서버 보기 시작 화면) */
  const TOP_KEYS = ["localfs", "web"] as const;
  const bottomKeys = $derived(["folder-conversations", ...(keepAwakeSupported() ? ["keep-awake"] : [])]);
  const iconKeys = $derived([...TOP_KEYS, ...bottomKeys]);
  /** 1줄 전체 폭을 잰다 — 독 폭만 따르고 칸 배치와 무관해 되먹임이 없다 */
  let rowWidth = $state<number | undefined>(undefined);
  const layout = $derived(
    launchLayout(noAiInstalled ? 1 : aiItems.length, TOP_KEYS.length, bottomKeys.length, rowWidth || DEFAULT_ROW_WIDTH),
  );
  const chatOn = $derived(settings.chatTile && !noAiInstalled);
  /** 이 칸이 채팅 모양으로도 열린다 — 아니면 우클릭 메뉴도 없다 */
  function chatCli(id: string): boolean {
    return chatOn && chatTileCli(id);
  }

  type LaunchAi = Pick<AiCli, "command" | "id" | "name">;
  /** `keyed` 면 바깥 누르기로 닫아도 칸으로 포커스를 돌려준다 · `ai` 가 있으면 그 CLI 의 모양 메뉴, 없으면 셸 메뉴 */
  let menu = $state<{ x: number; y: number; keyed: boolean; ai: LaunchAi | null } | null>(null);
  /** 메뉴를 연 칸 — 닫으면 포커스가 돌아간다 */
  let menuFrom: HTMLElement | null = null;
  /** 붙은 직후는 `null` — 숨기지 않는다(숨기면 첫 줄 포커스가 빗나간다) */
  let menuPos = $state<{ left: number; top: number } | null>(null);
  let menuEl = $state<HTMLElement | null>(null);
  let tileEl = $state<HTMLButtonElement | null>(null);

  function tip(name: string, action: string): string {
    const combo = effectiveCombo(action, settings.current.keybindings);
    return shortcutTitle(name, combo ? displayCombo(combo) : null);
  }

  function close(): void {
    menu = null;
    onclose();
  }

  /** 독의 Escape 가 먼저 묻는다 — 한 겹씩 벗는다(메뉴 → 독) */
  export function collapse(focusTo = false): boolean {
    if (menu === null) return false;
    menu = null;
    const back = menuFrom ?? tileEl;
    if (focusTo) void tick().then(() => back?.focus());
    return true;
  }

  function openMenu(next: NonNullable<typeof menu>, from: HTMLElement | null): void {
    menu = next;
    menuFrom = from;
    menuPos = null;
    void tick().then(() => menuEl?.querySelector<HTMLElement>("button[role='menuitem']")?.focus({ preventScroll: true }));
  }

  /** `preventDefault` 했으니 창 전역 차단(`shouldBlockNativeContextMenu`)은 앱 메뉴로 친다 */
  function onTileContext(ev: MouseEvent, ai: LaunchAi | null = null): void {
    ev.preventDefault();
    openMenu({ x: ev.clientX, y: ev.clientY, keyed: false, ai }, ev.currentTarget as HTMLElement);
  }

  function onTileKey(ev: KeyboardEvent, ai: LaunchAi | null = null): void {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key !== "ContextMenu" && !(ev.key === "F10" && ev.shiftKey)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const from = ev.currentTarget as HTMLElement;
    const r = from.getBoundingClientRect();
    openMenu({ x: r.left + r.width / 2, y: r.top + r.height / 2, keyed: true, ai }, from);
  }

  $effect(() => {
    const node = menuEl;
    const m = menu;
    if (!node || !m) return;
    const win = { width: window.innerWidth, height: window.innerHeight };
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    const at: RectLike = { left: m.x, right: m.x, top: m.y };
    menuPos = placeFlyout(at, at, size, win);
  });

  /** 창 크기가 바뀌면 잰 자리가 낡으니 닫는다 */
  $effect(() => {
    if (!menu) return;
    const onResize = () => collapse();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  });

  function openDefault(): void {
    runAfterClose(close, () => runAction("new-shell"));
  }

  /** `null`(감지가 빈 기기)은 셸을 지정하지 않고 백엔드 폴백에 맡긴다 */
  function pickShell(shell: ShellInfo | null): void {
    runOnMenu(() => ({ shell }), close, (s) => void addLocal(s.shell ?? undefined));
  }

  function openAiSettings(): void {
    runOnMenu(() => true, close, () => openSettingsAt("ai"));
  }

  function openAiAs(c: { command: string; id: string }, form: AiLaunchForm): void {
    // 블록 넘기기의 "새로 열기" 기본값이 이것을 읽는다 (docs/log/2026-09-28-ask-ai-block.md)
    noteShellMenuAi(c.id);
    void (form === "chat" ? openChatTileHere(c) : openAiPaneHere(c));
  }

  /** 칸 누르기 = 기본 모양 */
  function pickAi(cli: LaunchAi): void {
    runOnMenu(() => ({ cli: { command: cli.command, id: cli.id }, form: launchFormFor(chatCli(cli.id), settings.aiLaunchForm) }), close, (x) =>
      openAiAs(x.cli, x.form),
    );
  }

  /** 모양 메뉴 항목 — CLI 는 메뉴 상태에서 스냅샷한다 */
  function pickAiForm(form: AiLaunchForm): void {
    runOnMenu(
      () => {
        const ai = menu?.ai;
        return ai ? { cli: { command: ai.command, id: ai.id }, form: chatCli(ai.id) ? form : "terminal" } : null;
      },
      close,
      (x) => openAiAs(x.cli, x.form),
    );
  }

  const menuAiDefault = $derived<AiLaunchForm>(menu?.ai ? launchFormFor(chatCli(menu.ai.id), settings.aiLaunchForm) : "terminal");
  const AI_FORMS: readonly AiLaunchForm[] = ["terminal", "chat"];

  function act(action: string): void {
    runAfterClose(close, () => runAction(action));
  }

  /** Escape 는 받지 않는다 — 독으로 올라가 독이 먼저 이 메뉴를 닫는다(`collapse`) */
  function onMenuKey(ev: KeyboardEvent): void {
    const node = menuEl;
    if (!node || !["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    ev.preventDefault();
    const buttons = Array.from(node.querySelectorAll<HTMLButtonElement>("button[role='menuitem']"));
    if (buttons.length === 0) return;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const down = ev.key === "ArrowDown";
    const next =
      ev.key === "Home"
        ? 0
        : ev.key === "End"
          ? buttons.length - 1
          : at < 0
            ? down
              ? 0
              : buttons.length - 1
            : (at + (down ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  }

  function hover(ev: PointerEvent): void {
    const b = ev.currentTarget;
    if (b instanceof HTMLButtonElement && document.activeElement !== b) b.focus({ preventScroll: true });
  }

  const shellTip = $derived(tip(defaultName, "new-shell"));
  /** 메뉴를 여는 단추가 보이지 않으니 여는 길을 툴팁에 말로 남긴다 */
  const shellHint = $derived(t("app.dock.launch.otherShells"));
  const shellTitle = $derived(`${shellTip}\n${shellHint}`);
  const shellAria = $derived(`${shellTip} — ${shellHint}`);
  const convTip = $derived(tip(t("settings.keybinding.folder-conversations"), "folder-conversations"));
  const filesName = $derived(t("app.dock.launch.localfs"));
  const filesTip = $derived(tip(filesName, "open-localfs"));
  const webTip = $derived(tip(t("commands.palette.action.openWeb"), "open-web"));
  const awakeName = $derived(t("app.keepAwake.label"));
  const awakeTip = $derived(t(keepAwakeOn() ? "app.keepAwake.on" : "app.keepAwake.off"));
</script>

<!-- 아이콘 칸은 `layout.icons` 가 정한 줄에 선다 — 좁은 독(`stacked`)은 잠자기 방지가 아랫줄로 내려간다 -->
{#snippet iconTiles(row: number)}
  {#each iconKeys as key, j (key)}
    {@const at = layout.icons[j]}
    {#if at?.row === row}
      {#if key === "localfs"}
        <button type="button" class="tile icon" data-launch="localfs" title={filesTip} aria-label={filesTip}
          onclick={() => act("open-localfs")} style:grid-column={gridColumn(at)}>
          <span class="ico"><UiIcon name="folder-open" size={ICON_PX} filled /></span>
        </button>
      {:else if key === "web"}
        <button type="button" class="tile icon" data-launch="web" title={webTip} aria-label={webTip}
          onclick={() => act("open-web")} style:grid-column={gridColumn(at)}>
          <span class="ico"><UiIcon name="globe" size={ICON_PX} /></span>
        </button>
      {:else if key === "keep-awake"}
        <!-- 토글은 독을 닫지 않는다 — 바뀐 상태를 그 자리에서 보게 -->
        <button type="button" class="tile icon" class:on={keepAwakeOn()} data-launch="keep-awake" title={awakeTip}
          aria-label={awakeName} aria-pressed={keepAwakeOn()} onclick={toggleKeepAwake} style:grid-column={gridColumn(at)}>
          <span class="ico"><UiIcon name="away" size={ICON_PX} /></span>
        </button>
      {:else if key === "folder-conversations"}
        <button type="button" class="tile icon" data-launch="folder-conversations" title={convTip} aria-label={convTip}
          onclick={() => act("folder-conversations")} style:grid-column={gridColumn(at)}>
          <span class="ico"><UiIcon name="conversations" size={ICON_PX} /></span>
        </button>
      {/if}
    {/if}
  {/each}
{/snippet}

<div class="launch" role="group" aria-label={t("app.dock.launch.aria")} data-dock-launch>
  <div class="launch-row" style:grid-template-columns={rowTemplate(layout.rows[0])} bind:clientWidth={rowWidth}>
    <button type="button" class="tile text" class:bare={!layout.shellLabel} data-launch="shell" data-shell-id={defaultId ?? ""}
      title={shellTitle} aria-label={shellAria} bind:this={tileEl} onclick={openDefault} oncontextmenu={onTileContext} onkeydown={onTileKey}
      style:grid-column="1">
      <span class="ico"><HostIcon icon={iconRef(shellIconName(defaultId))} size={LOGO_PX} mono /></span>
      {#if layout.shellLabel}<span class="lbl">{defaultName}</span>{/if}
    </button>
    {@render iconTiles(1)}
  </div>

  {#each layout.rows.slice(1) as shape, k (k)}
    {@const row = k + 2}
    {@const rowAis = aiItems.filter((_, i) => layout.ais[i]?.row === row)}
    <div class="launch-row" style:grid-template-columns={rowTemplate(shape)}>
      {#if rowAis.length > 0}
        <div class="ai-group" role="group" aria-label="AI" data-launch-ai-group style:grid-column="1">
          <!-- 모르는 CLI 에는 지어낸 로고를 붙이지 않는다 -->
          {#each rowAis as cli (cli.id)}
            {@const logo = aiIconName(cli.id)}
            {@const avatar = logo ? aiAvatarSrc(logo) !== null : false}
            {@const chat = chatCli(cli.id)}
            <button type="button" class="ai-seg" class:bare={!layout.aiLabels} data-launch="ai" data-ai-id={cli.id} title={cli.name}
              aria-label={cli.name} onclick={() => pickAi(cli)} oncontextmenu={chat ? (ev) => onTileContext(ev, cli) : undefined}
              onkeydown={chat ? (ev) => onTileKey(ev, cli) : undefined}>
              <span class="ai-mark"
                >{#if logo}<AiGlyph name={logo} size={avatar ? (layout.aiLabels ? AVATAR_LABELED_PX : AVATAR_PX) : LOGO_PX} />{:else}<UiIcon name="ai" size={LOGO_PX} />{/if}</span
              >
              {#if layout.aiLabels}<span class="lbl">{cli.name}</span>{/if}
            </button>
          {/each}
        </div>
      {/if}
      {#if noAiInstalled && layout.ais[0]?.row === row}
        <button type="button" class="tile text add" class:bare={!layout.aiLabels} data-launch="ai-install"
          title={t("app.dock.launch.installAiTip")} aria-label={t("app.dock.launch.installAi")}
          onclick={openAiSettings} style:grid-column={gridColumn(layout.ais[0])}>
          <span class="ico"><UiIcon name="plus" size={LOGO_PX} /></span>
          {#if layout.aiLabels}<span class="lbl">{t("app.dock.launch.installAi")}</span>{/if}
        </button>
      {/if}
      {@render iconTiles(row)}
    </div>
  {/each}
</div>

{#if menu}
  <!-- 닫기는 click 에서 — mousedown 에서 닫으면 그 아래 칸이 이어지는 click 을 받아 셸을 연다 -->
  <div class="launch-menu-backdrop" role="presentation" onclick={() => collapse(menu?.keyed)}
    oncontextmenu={(ev) => { ev.preventDefault(); collapse(menu?.keyed); }}></div>
  {#if menu.ai}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="launch-menu menu-surface menu-keyed" role="menu" tabindex="-1" aria-label={menu.ai.name} data-launch-menu="ai"
      data-ai-id={menu.ai.id} bind:this={menuEl} onkeydown={onMenuKey}
      style:left={(menuPos?.left ?? 0) + "px"} style:top={(menuPos?.top ?? 0) + "px"}>
      <p class="menu-title">{menu.ai.name}</p>
      {#each AI_FORMS as form (form)}
        <button type="button" class="menu-row row" role="menuitem" data-launch-form={form}
          data-default={form === menuAiDefault ? "" : undefined} onpointermove={hover} onclick={() => pickAiForm(form)}>
          <span class="name">{t(form === "chat" ? "app.ai.launch.chat" : "app.ai.launch.terminal")}</span>
          {#if form === menuAiDefault}<span class="menu-kbd">{t("app.shellmenu.default")}</span>{/if}
        </button>
      {/each}
    </div>
  {:else}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="launch-menu menu-surface menu-keyed" role="menu" tabindex="-1" aria-label={t("app.shellmenu.here")} data-launch-menu="shell"
    bind:this={menuEl} onkeydown={onMenuKey}
    style:left={(menuPos?.left ?? 0) + "px"} style:top={(menuPos?.top ?? 0) + "px"}>
    <p class="menu-title">{t("app.shellmenu.here")}</p>
    <div class="scroll">
      {#if ordered.length === 0}
        <button type="button" class="menu-row row" role="menuitem" onpointermove={hover} onclick={() => pickShell(null)}>
          <span class="menu-mark mark"><HostIcon icon={iconRef(shellIconName(null))} size={14} mono /></span>
          <span class="name">{shellLabel(undefined, t)}</span>
        </button>
      {/if}
      {#each ordered as shell (shell.id)}
        <button type="button" class="menu-row row" role="menuitem" data-shell-id={shell.id} onpointermove={hover}
          onclick={() => pickShell(shell)}>
          <span class="menu-mark mark"><HostIcon icon={iconRef(shellIconName(shell.id))} size={14} mono /></span>
          <span class="name">{shellInfoLabel(shell, t)}</span>
          {#if shell.id === defaultId}<span class="menu-kbd">{t("app.shellmenu.default")}</span>{/if}
        </button>
      {/each}
    </div>
  </div>
  {/if}
{/if}

<style>
  /* 단색 로고(`HostIcon mono`)의 안쪽 무늬 구멍은 `--mono-cut` 색으로 메운다 — 그 아래 판 색과 같아야 한다 */

  /* 여백 · 간격 · 칸 크기는 `dock-launch-layout.ts` 의 셈과 맞춘다 — 열은 줄마다 `rowTemplate` */
  .launch {
    flex: 0 0 auto;
    padding: 0 var(--space-3) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .launch-row {
    display: grid;
    grid-auto-rows: 52px;
    gap: 6px;
  }

  .tile {
    --tile-face: var(--control-tile-bg);
    position: relative;
    box-sizing: border-box;
    min-width: 0;
    height: 52px;
    display: flex;
    align-items: center;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    font-weight: 500;
    color: var(--fg-1);
    background: var(--tile-face);
    border: none;
    border-radius: 26px;
    box-shadow: var(--glass-ctl-edge, none);
    cursor: pointer;
    --mono-cut: var(--tile-face);
  }

  .tile:hover {
    --tile-face: var(--control-tile-bg-hover);
  }

  .tile:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .tile.text {
    gap: 10px;
    padding: 0 14px;
    text-align: start;
  }

  .tile.text.bare {
    justify-content: center;
    padding: 0;
  }

  /* AI 통합 세그먼트 알약 — 바깥 곡선 26 − 안쪽 여백 4 = 세그먼트 곡선 22(docs/conventions.md) */
  .ai-group {
    box-sizing: border-box;
    min-width: 0;
    height: 52px;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    align-items: stretch;
    padding: 4px;
    gap: 2px;
    border-radius: 26px;
    background: var(--control-tile-bg);
    box-shadow: var(--glass-ctl-edge, none);
  }

  .ai-seg {
    position: relative;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    padding: 0 8px;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    font-weight: 500;
    color: var(--fg-1);
    background: transparent;
    border: none;
    border-radius: 22px;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ai-seg.bare {
    padding: 0;
  }

  .ai-seg:hover {
    background: var(--control-tile-bg-hover);
  }

  .ai-seg:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .ai-seg + .ai-seg::before {
    content: "";
    position: absolute;
    left: -1px;
    top: 12px;
    bottom: 12px;
    width: 1px;
    background: var(--line-faint);
    pointer-events: none;
  }

  .ai-seg:hover::before,
  .ai-seg:hover + .ai-seg::before {
    opacity: 0;
  }

  .ai-mark {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    line-height: 0;
    color: var(--accent);
  }

  .tile.add {
    --tile-face: transparent;
    color: var(--accent);
    border: 1px dashed var(--line-strong);
    box-shadow: none;
  }
  .tile.add:hover {
    --tile-face: var(--control-tile-bg);
  }
  .lbl {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .tile.icon {
    justify-content: center;
    padding: 0;
  }

  .ico {
    display: inline-flex;
    line-height: 0;
    color: var(--accent);
  }

  .tile.on {
    --tile-face: var(--control-on-bg);
    box-shadow: var(--glass-on-edge, none);
  }

  .tile.on:hover {
    --tile-face: var(--control-on-bg-hover);
  }

  .tile.on .ico {
    color: var(--control-on-fg);
  }

  /* 즐겨찾기 칸 메뉴와 같은 겹. 긴 목록은 안쪽 `.scroll` 이 굴린다 — 바깥이 굴리면 글래스 흐림 층이 함께 굴러간다 */
  .launch-menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 105;
  }

  .launch-menu {
    position: fixed;
    z-index: 106;
    min-width: 200px;
    max-width: min(320px, calc(100vw - 16px));
    /* 글래스 판은 반투명이라 구멍만 불투명으로 남는다 — 14px 라 받아들인다 */
    --mono-cut: var(--surface-raised-solid);
  }

  .scroll {
    max-height: 40vh;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .row {
    display: flex;
    align-items: center;
  }

  .mark {
    color: var(--accent);
  }

  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
