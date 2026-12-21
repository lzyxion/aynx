<script lang="ts">
  import {
    settings,
    settingsNav,
    setWebLinkTarget,
    setWebReuseTile,
    WEB_LINK_TARGETS,
    setWebSearchEngine,
    WEB_SEARCH_ENGINES,
    setWebPageTheme,
    WEB_PAGE_THEMES,
  } from "$lib/settings.svelte.js";
  import { optionEntries, t } from "$lib/i18n/i18n.svelte.js";
  import Toggle from "$lib/Toggle.svelte";
  import SettingRow from "$lib/settings/SettingRow.svelte";
  import { tipOf } from "$lib/settings/TipName.svelte";
  import ChoiceChips, { type ChoiceIcons } from "$lib/settings/ChoiceChips.svelte";
  import { clearWebZooms } from "$lib/app/web-zoom.svelte.js";
  import { browserSharing, changeBrowserSharing, watchBrowserSharing } from "$lib/app/browser-sharing.svelte.js";
  import { refreshRemoteAccess, refreshRemoteServe, remoteDevices, remoteServe, remoteStatus } from "$lib/app/remote-access.svelte.js";
  import { remoteStateView } from "$lib/remote-access";
  import { invoke, isRemote } from "$lib/ipc";

  /**
   * 설정 › 브라우저 — 브라우저 타일의 동작과 원격 기기와의 화면 공유를 한곳에 둔다. 원격 창에는 이 칸이 없다(`settings-index.ts`).
   * - 공유 스위치는 설정 값이 아니라 메인 PC 전용 명령으로 곧바로 저장한다(`app/browser-sharing.svelte.ts`). 원격 접속이 꺼져 있어도
   *   바꿀 수 있고, 켜면 그때부터 걸린다 — 그래서 막지 않고 첫 줄에 원격 접속 상태만 밝힌다.
   * - 그 상태 줄은 설정 › 원격 접속의 상태 줄과 같은 판정(`remoteStateView`)이다. 볼트 마스터 경고는 원격 접속 탭이 맡는다.
   * - 상태는 이번 방문에 새로 읽은 값으로만 그린다 — 지난 값이면 잘못된 상태가 잠깐 보인다.
   */
  let { active = false }: { active?: boolean } = $props();

  // ── 사이트 데이터 지우기 — 접속 이력과 같은 두 번 누르기. 앱 자신의 저장소는 건드리지 않는다(Rust `web_tile_clear_data`) ──
  let webDataArmed = $state(false);
  let webDataCleared = $state(false);
  let webDataError = $state<string | null>(null);

  async function onClearWebData() {
    if (!webDataArmed) {
      webDataArmed = true;
      webDataCleared = false;
      return;
    }
    webDataArmed = false;
    webDataError = null;
    try {
      await invoke("web_tile_clear_data");
      clearWebZooms();
      webDataCleared = true;
    } catch (e) {
      // Rust 가 다 된 문장을 준다(`web_tile_clear_data`).
      webDataError = e instanceof Error ? e.message : String(e);
    }
  }

  const WEB_LINK_ENTRIES = optionEntries(WEB_LINK_TARGETS);
  const WEB_LINK_ICONS: ChoiceIcons = { tile: "globe", external: "external" };
  const WEB_SEARCH_ENTRIES = optionEntries(WEB_SEARCH_ENGINES);
  const WEB_PAGE_THEME_ENTRIES = optionEntries(WEB_PAGE_THEMES);

  // ── 원격 기기와 공유 ──
  $effect(() => (active && !isRemote ? watchBrowserSharing() : undefined));

  let accessFresh = $state(false);
  let serveFresh = $state(false);
  const servePort = $derived(settings.current.remote.port ?? null);
  $effect(() => {
    if (!active || isRemote) {
      accessFresh = serveFresh = false;
      return;
    }
    const p = servePort;
    let live = true;
    void refreshRemoteAccess().then(() => live && (accessFresh = true));
    void refreshRemoteServe(p).then(() => live && (serveFresh = true));
    const access = setInterval(() => void refreshRemoteAccess(), 3000);
    const serve = setInterval(() => void refreshRemoteServe(p), 15_000);
    return () => {
      live = false;
      clearInterval(access);
      clearInterval(serve);
    };
  });
  const remoteView = $derived(
    remoteStateView({
      remote: false,
      status: accessFresh ? remoteStatus() : null,
      serve: serveFresh ? remoteServe() : null,
      savedEnabled: !!settings.saved.remote.enabled,
      hasMaster: true,
      deviceCount: remoteDevices().length,
    }),
  );
  const mode = $derived(browserSharing.mode);
</script>

{#if !isRemote}
  <h4 class="subhead first">{t("settings.browser.links.heading")}</h4>
  <SettingRow
    id="web-open-links"
    label={t("settings.general.web_links.label")}
    tip={tipOf(t("settings.general.web_links.summary"), t("settings.general.web_links.note"))}
  >
    {#snippet control()}
      <ChoiceChips
        id="web-open-links"
        label={t("settings.general.web_links.label")}
        entries={WEB_LINK_ENTRIES}
        icons={WEB_LINK_ICONS}
        value={settings.webLinkTarget}
        onpick={setWebLinkTarget}
      />
    {/snippet}
  </SettingRow>
  <!-- 외부 브라우저 설정이어도 끄지 않는다 — Ctrl+Shift+클릭 · 포워딩의 브라우저 타일 단추는 여전히 타일로 간다 -->
  <SettingRow
    id="web-reuse-tile"
    label={t("settings.general.web_reuse.label")}
    tip={tipOf(t("settings.general.web_reuse.summary"), t("settings.general.web_reuse.note"))}
  >
    {#snippet control()}
      <Toggle id="web-reuse-tile" checked={settings.webReuseTile} onchange={setWebReuseTile} />
    {/snippet}
  </SettingRow>
  <SettingRow
    id="web-search-engine"
    label={t("settings.general.web_search.label")}
    tip={tipOf(t("settings.general.web_search.summary"), t("settings.general.web_search.note"))}
  >
    {#snippet control()}
      <ChoiceChips
        id="web-search-engine"
        label={t("settings.general.web_search.label")}
        entries={WEB_SEARCH_ENTRIES}
        value={settings.webSearchEngine}
        onpick={setWebSearchEngine}
      />
    {/snippet}
  </SettingRow>

  <h4 class="subhead">{t("settings.browser.page.heading")}</h4>
  <SettingRow
    id="web-page-theme"
    label={t("settings.general.web_page_theme.label")}
    tip={tipOf(t("settings.general.web_page_theme.summary"), t("settings.general.web_page_theme.note"))}
  >
    {#snippet control()}
      <ChoiceChips
        id="web-page-theme"
        label={t("settings.general.web_page_theme.label")}
        entries={WEB_PAGE_THEME_ENTRIES}
        value={settings.webPageTheme}
        onpick={setWebPageTheme}
      />
    {/snippet}
  </SettingRow>
  <SettingRow
    id="web-site-data"
    label={t("settings.general.web_data.label")}
    tip={tipOf(t("settings.general.web_data.summary"), t("settings.general.web_data.note"))}
  >
    {#snippet control()}
      <button
        type="button"
        id="web-site-data"
        class="btn btn-sm btn-secondary danger"
        onclick={() => void onClearWebData()}
        onblur={() => (webDataArmed = false)}
      >
        {webDataArmed
          ? t("settings.general.web_data.clear.confirm")
          : webDataCleared
            ? t("settings.general.web_data.clear.done")
            : t("settings.general.web_data.clear")}
      </button>
    {/snippet}
  </SettingRow>
  {#if webDataError}
    <p class="lead" role="alert">{webDataError}</p>
  {/if}

  <h4 class="subhead">{t("settings.browser.share.heading")}</h4>
  <div class="srow share-state" id="browser-remote-state" data-tone={remoteView.tone} data-remote-status={remoteView.phase}>
    <span class="name"><span class="dot" aria-hidden="true"></span>{t(remoteView.title)}</span>
    <span class="hint" role="status">{remoteView.note ? t(remoteView.note) : ""}</span>
    <button type="button" class="btn btn-sm btn-secondary" onclick={() => (settingsNav.want = "remote")}>
      {t("settings.browser.share.open")}
    </button>
  </div>
  <SettingRow id="remote-browser" label={t("settings.remote.browser.label")} tip={t("settings.remote.browser.note")}>
    {#snippet control()}
      <Toggle
        id="remote-browser"
        checked={mode > 0}
        disabled={browserSharing.busy}
        label={t("settings.remote.browser.label")}
        onchange={(on) => void changeBrowserSharing(on ? 1 : 0)}
      />
    {/snippet}
  </SettingRow>
  {#if mode > 0}
    <SettingRow id="remote-browser-control" label={t("settings.remote.browser.control")} tip={t("settings.remote.browser.controlNote")}>
      {#snippet control()}
        <Toggle
          id="remote-browser-control"
          checked={(mode & 3) === 2}
          disabled={browserSharing.busy}
          label={t("settings.remote.browser.control")}
          onchange={(on) => void changeBrowserSharing((mode & ~3) | (on ? 2 : 1))}
        />
      {/snippet}
    </SettingRow>
    <SettingRow id="remote-browser-video" label={t("settings.remote.browser.video")} tip={t("settings.remote.browser.videoNote")}>
      {#snippet control()}
        <Toggle
          id="remote-browser-video"
          checked={!!(mode & 8)}
          disabled={browserSharing.busy}
          label={t("settings.remote.browser.video")}
          onchange={(on) => void changeBrowserSharing(on ? mode | 8 : mode & ~8)}
        />
      {/snippet}
    </SettingRow>
  {/if}
  {#if browserSharing.retry !== null}
    {@const pending = browserSharing.retry}
    <p class="lead warn" role="alert">
      {t("settings.remote.browser.saveError")}
      <button type="button" class="btn btn-sm btn-secondary" disabled={browserSharing.busy} onclick={() => void changeBrowserSharing(pending)}>
        {t("settings.remote.connect.retry")}
      </button>
    </p>
  {:else if browserSharing.failed}
    <p class="lead warn" role="alert">{t("settings.remote.browser.error")}</p>
  {/if}
{/if}

<style>
  .share-state .name {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }

  .share-state .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: 0 0 auto;
    background: var(--fg-3);
  }

  .share-state[data-tone="ok"] .dot {
    background: var(--ok);
  }

  .share-state[data-tone="warn"] .dot {
    background: var(--warn);
  }

  .share-state[data-tone="bad"] .dot {
    background: var(--err);
  }

  .lead.warn {
    color: var(--warn);
  }
</style>
