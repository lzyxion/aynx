<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { isRemote, remoteDeviceName } from "$lib/ipc";
  import { runAfterClose } from "$lib/browser/menu-runner";
  import { placeNotifyPanel, relativeTime } from "$lib/notifications";
  import { logKindKey } from "$lib/remote-access";
  import { disconnectAllRemote, lockThisRemote, remoteActive, remoteLog } from "$lib/app/remote-access.svelte.js";
  import { openSettingsAt } from "$lib/app/overlays.svelte.js";
  import { toast } from "$lib/toast.svelte.js";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import { mobileLayout } from "$lib/app/mobile.svelte.js";
  import { sharedWebPages, type WebPage } from "$lib/app/web-tiles.svelte.js";
  import { revealPane, tabOfPane } from "$lib/app/tabs.svelte.js";
  import { workspaceList } from "$lib/app/workspaces.svelte.js";
  import type { StatusBarPosition } from "$lib/settings.svelte.js";

  /**
   * 메인 PC 창의 "원격 접속 중 (N)" 은 끌 수 없다 — 설정 칸이 없다(늘 보여야 하는 사실이다).
   * 원격 창의 칩은 이 원격 창만 잠근다(`POST /remote/lock` — 메인 PC 는 그대로). 칩 자신은 바깥 누르기 감지가 비켜 간다(`data-remote-chip`).
   * 패널에는 원격 기기가 보고 있는 브라우저 페이지도 적는다 — 칩에는 붙이지 않는다(접속 표시로 충분 · 사용자 결정 2026-12-21).
   */
  let { position, vertical = false }: { position: StatusBarPosition; vertical?: boolean } = $props();

  const ICON_SIZE = 17;

  const active = $derived(isRemote ? [] : remoteActive());
  const names = $derived(active.map((d) => d.name).join(", "));
  const shared = $derived(isRemote ? [] : sharedWebPages());

  function pageName(p: WebPage): string {
    return p.title.trim() || p.url;
  }

  function placeOf(p: WebPage): string {
    const tab = tabOfPane(p.paneId);
    return workspaceList().find((w) => w.id === tab?.workspaceId)?.name ?? "";
  }

  /** 그 타일의 그 페이지 탭으로 — 다른 워크스페이스면 넘어간다 */
  function showPage(p: WebPage): void {
    p.remoteTab?.("select");
    revealPane(p.paneId);
  }
  const selfName = remoteDeviceName();

  let chip = $state<HTMLButtonElement | null>(null);
  let panel = $state<HTMLElement | null>(null);
  let open = $state(false);
  let pos = $state<{ left: number; top: number } | null>(null);
  let busy = $state(false);

  // 가림막이 내려오면 닫는다 — 상자가 가림막보다 위다(알림 상자와 같은 규칙)
  $effect(() => {
    if (active.length === 0 || veilVisible()) open = false;
  });

  $effect(() => {
    const node = panel;
    const anchor = chip;
    if (!open || !node || !anchor) return;
    const place = () => {
      pos = placeNotifyPanel(
        anchor.getBoundingClientRect(),
        { width: node.offsetWidth, height: node.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        position,
      );
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(node);
    window.addEventListener("resize", place);
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-remote-panel], [data-remote-chip]")) return;
      open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      open = false;
      anchor.focus();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  async function disconnectAll(): Promise<void> {
    busy = true;
    try {
      const n = await disconnectAllRemote();
      toast.success(t("app.statusbar.remote.disconnected", { n }));
    } catch (e) {
      toast.error(String(e));
    } finally {
      busy = false;
    }
  }

  const now = $derived(open ? Date.now() : 0);
  function whenOf(stamp: string): string {
    const at = Date.parse(stamp);
    return Number.isFinite(at) ? relativeTime(at, now, t) : "";
  }
</script>

{#if isRemote}
  {@const label = t("app.statusbar.remote.self", { name: selfName || "?" })}
  {@const compact = mobileLayout()}
  <button
    type="button"
    class="rchip self"
    class:vertical
    class:compact
    data-remote-self
    data-compact={compact || undefined}
    title={`${label}\n${t("app.statusbar.remote.self.tip")}`}
    aria-label={`${label}, ${t("app.statusbar.remote.lock")}`}
    onclick={() => void lockThisRemote()}
  >
    <!-- 자물쇠 그림을 쓰지 않는다 — 바로 옆 볼트 자물쇠(메인 PC 까지 잠근다)와 같은 그림이 둘 서면 무엇을 잠그는지 못 가른다 -->
    <UiIcon name="remote" size={ICON_SIZE} />
    {#if !vertical && !compact}<span class="text">{label}</span><span class="sep" aria-hidden="true"></span><UiIcon
        name="lock"
        size={14}
      /><span class="text">{t("app.statusbar.remote.lock")}</span>{/if}
  </button>
{:else if active.length > 0}
  {@const label = t("app.statusbar.remote.active", { n: active.length })}
  <button
    type="button"
    class="rchip"
    class:vertical
    class:active={open}
    data-remote-chip
    data-remote-active={active.length}
    bind:this={chip}
    title={t("app.statusbar.remote.tip", { names })}
    aria-label={`${label}: ${names}`}
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <span class="live" aria-hidden="true"></span>
    <UiIcon name="remote" size={ICON_SIZE} />
    {#if vertical}<span class="badge" aria-hidden="true">{active.length}</span>{:else}<span class="text">{label}</span>{/if}
  </button>
{/if}

{#if open && !isRemote}
  <div
    class="rpanel glass-raised"
    role="dialog"
    aria-label={t("app.statusbar.remote.panel.title")}
    data-remote-panel
    bind:this={panel}
    style:left="{pos?.left ?? -9999}px"
    style:top="{pos?.top ?? -9999}px"
  >
    <div class="ptitle">{t("app.statusbar.remote.panel.title")}</div>
    <ul class="pdevices">
      {#each active as d (d.id)}
        <li>
          <UiIcon name="remote" size={13} />
          <span class="pname" title={d.name}>{d.name}</span>
          <span class="pmeta">{t("app.statusbar.remote.panel.windows", { n: d.connected })}</span>
        </li>
      {/each}
    </ul>
    {#if shared.length > 0}
      <div class="psub">{t("app.statusbar.remote.panel.shared")}</div>
      <ul class="pdevices">
        {#each shared as p (p.id)}
          <li class="pshared">
            <UiIcon name="screen-share" size={13} />
            <span class="pname" title={pageName(p)}>{pageName(p)}</span>
            <span class="pmeta">{placeOf(p)}</span>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              data-remote-show-page
              onclick={() => runAfterClose(() => (open = false), () => showPage(p))}>{t("app.statusbar.remote.panel.show")}</button
            >
          </li>
        {/each}
      </ul>
    {/if}
    <div class="pactions">
      <button type="button" class="btn btn-sm btn-secondary danger" disabled={busy} data-remote-disconnect-all onclick={() => void disconnectAll()}>
        {t("app.statusbar.remote.panel.disconnectAll")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        data-remote-open-settings
        onclick={() => runAfterClose(() => (open = false), () => openSettingsAt("remote"))}
      >
        {t("app.statusbar.remote.panel.settings")}
      </button>
    </div>
    {#if remoteLog().length > 0}
      <div class="psub">{t("app.statusbar.remote.panel.log")}</div>
      <ul class="plog">
        {#each remoteLog().slice(0, 6) as e, i (i + e.at + e.kind)}
          {@const key = logKindKey(e.kind)}
          {#if key}
            <li>
              <span class="when">{whenOf(e.at)}</span>
              <span class="what" class:bad={e.kind === "unlockFailed"}>{t(key)}{#if e.what}<span class="detail">{e.what}</span>{/if}</span>
              <span class="who">{e.deviceName || t("settings.remote.log.all")}</span>
            </li>
          {/if}
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .rchip {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--sb-cell-h);
    padding: 0 var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1;
    white-space: nowrap;
    color: var(--fg-1);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .rchip.vertical {
    width: var(--sb-cell-w);
    padding: 0;
    justify-content: center;
  }

  .rchip:hover,
  .rchip.active {
    background: var(--surface-hover);
  }

  .rchip:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  /* 깜빡이지 않는다 — 늘 보이는 띠에서 움직임은 시선을 빼앗는다 */
  .live {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--warn);
  }

  .rchip.vertical .live {
    position: absolute;
    top: 3px;
    left: 3px;
  }

  .badge {
    position: absolute;
    top: 0;
    right: 0;
    min-width: 14px;
    height: 14px;
    padding: 0 3px;
    box-sizing: border-box;
    font-size: 11px;
    line-height: 14px;
    text-align: center;
    color: var(--fg-1);
    background: var(--line-strong);
    border-radius: 999px;
  }

  .rchip.self {
    color: var(--fg-2);
  }

  .rchip.self:hover {
    color: var(--fg-1);
  }

  /* 모바일 배치 — 누르는 자리는 보이지 않는 44px 정사각형(손가락 크기) */
  .rchip.compact {
    padding: 0 6px;
    gap: 0;
  }

  .rchip.compact::after {
    content: "";
    position: absolute;
    left: 50%;
    top: 50%;
    width: 44px;
    height: 44px;
    transform: translate(-50%, -50%);
  }

  .plog .detail {
    margin-left: 0.5em;
    color: var(--fg-2);
  }

  /* 공유 중인 페이지 — 탭 줄의 공유 아이콘과 같은 초록 */
  .pshared :global(svg) {
    color: var(--ok);
  }

  .sep {
    width: 1px;
    height: 12px;
    margin: 0 2px;
    background: var(--line);
  }

  .rpanel {
    position: fixed;
    z-index: 121;
    box-sizing: border-box;
    width: min(320px, calc(100vw - 16px));
    padding: var(--space-2) var(--space-3) var(--space-3);
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    color: var(--fg-1);
    background: var(--glass-float, var(--surface-raised-solid));
    border: 1px solid transparent;
    border-radius: var(--radius-surface);
    box-shadow: var(--shadow-raised);
  }

  .ptitle {
    padding: var(--space-1) 0 var(--space-2);
    font-size: var(--t-sm);
    font-weight: var(--fw-semibold);
  }

  .psub {
    margin-top: var(--space-3);
    padding-bottom: var(--space-1);
    color: var(--fg-2);
  }

  .pdevices,
  .plog {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .pdevices li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) 0;
    color: var(--fg-1);
  }

  .pname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pmeta {
    color: var(--fg-2);
  }

  .pactions {
    display: flex;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }

  .plog li {
    display: grid;
    grid-template-columns: 5em 6.5em 1fr;
    gap: var(--space-2);
    padding: 2px 0;
    color: var(--fg-2);
  }

  .plog .what {
    color: var(--fg-1);
  }

  .plog .what.bad {
    color: var(--err);
  }

  .plog .who {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
