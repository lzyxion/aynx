<script lang="ts">
  // 원격 창의 거울에서 함께 볼 수 없는 타일의 자리 — 서버 상태(DB 연결 · 트랜잭션)를 타일 열쇠로 쥔 타일. 쿼리 타일은 [가져오기](같은 열쇠로
  // 메인 PC 의 연결을 넘겨받는다 — 한 번에 한쪽만), 모르는 종류는 [원격에서 따로 열기](새 열쇠)다(`mirror/tile-policy`).
  // 화면 공유를 켠 메인 PC의 보이는 페이지는 RemoteBrowserTile로 보고, 그 [↗] 가 이 기기에서 연다. 루프백 http 는
  // 이 기기에서 그대로 열면 이 기기 자신을 가리키므로 "로컬 서버 보기" 중계로만 연다(새 탭 · 이 타일 안의 틀 — `app/local-relay`).
  // 메인 PC 가 연 로컬 html(`file:///C:/…`)도 같은 단추 둘로 중계해 연다(그 폴더를 읽기만). 시작 화면에서 적은 주소는 루프백 http 뿐이다.
  // 경고: 틀의 `sandbox` 에 `allow-top-navigation*` · `allow-popups-to-escape-sandbox` 를 넣지 않는다 — 중계된 페이지가 원격 창을 다른 곳으로 보낸다.
  // 빈 브라우저 타일(원격 창이 독 · 팔레트로 연 것)은 "로컬 서버 보기" 시작 화면이다. 적은 주소는 메인 PC 타일로 보내지 않는다 — 이 창의
  // 메모리 · 이 브라우저의 최근 목록에만 남는다.
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { homeTileKey, openOwnInstance, takeOverTile } from "$lib/app/mirror.svelte.js";
  import { invoke } from "$lib/ipc";
  import type { SharedPage } from "$lib/web/browser-feed";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import { reportRemoteWebPage } from "$lib/app/titles.svelte.js";
  import RemoteBrowserTile from "./RemoteBrowserTile.svelte";
  import { openLocalServer, relayTileOf, relayUsable, stopViewingLocalServer, viewLocalServer, watchRelayStatus } from "$lib/app/local-relay.svelte.js";
  import {
    openRelayAddress,
    relayRecent,
    relayStartText,
    rememberRelayRecent,
    setRelayStartText,
  } from "$lib/app/local-server-open.svelte.js";
  import { mobileLayout } from "$lib/app/mobile.svelte.js";
  import { focusedPane } from "$lib/app/tabs.svelte.js";
  import { webHost } from "$lib/web/url";
  import { relayKeyLabel, relayView, relayViewKey } from "$lib/web/relay";
  import { parseRelayInput, relayLabel } from "$lib/web/relay-input";
  import type { PaneSpec } from "$lib/session";
  import { toast } from "$lib/toast.svelte";
  import { bookmarkFrom, bookmarkName, type WebBookmark } from "$lib/web/bookmarks";

  /** `shown` 거짓 = 다른 탭 · 다른 타일의 최대화 뒤로 숨었다 — 틀로 보기를 걷는다 */
  let { pane, shown = true }: { pane: PaneSpec; shown?: boolean } = $props();

  const take = $derived(pane.kind === "query");
  const web = $derived(pane.kind === "web");
  const webUrl = $derived(web ? (pane.web?.url ?? "") : "");
  /** 메인 PC 가 주소를 넣으면 거짓이 된다 — 그때 시작 화면에서 연 틀은 걷는다 */
  const blank = $derived(web && (webUrl.trim() === "" || webUrl.trim() === "about:blank"));
  const kindName = $derived(take ? t("pane.mirror.kind.query") : web ? t("pane.mirror.kind.web") : pane.kind);
  const detail = $derived(take ? (pane.query?.name ?? "") : web ? (pane.web?.title ?? "") : "");

  // ── 시작 화면 ──
  let startInput = $state(untrack(() => relayStartText(pane.id)));
  /** 시작 화면에서 틀로 연 주소 — 비어 있으면 시작 화면에서 연 것이 없다 */
  let startUrl = $state("");
  const parsed = $derived(parseRelayInput(startInput));
  const relayOff = $derived(relayUsable() === false);
  const recentRows = $derived(relayRecent().map((url) => ({ url, label: relayLabel(url) ?? url })));
  const phone = $derived(mobileLayout());
  let startField = $state<HTMLInputElement | null>(null);

  /** 화면 공유 보기의 [↗] 에서 이 타일로 고른 주소 — RemoteBrowserTile 이 적은 주소는 루프백 서버만 넘긴다 */
  let pickedUrl = $state("");
  /** 틀이 보는 주소 — 시작 화면이면 거기서 연 주소 */
  const relayUrl = $derived(pickedUrl !== "" ? pickedUrl : blank ? startUrl : webUrl);
  /** 시작 화면에서 연 것은 루프백 서버만 — 원격의 사람이 적은 글로 메인 PC 의 파일을 열지 않는다 */
  const target = $derived.by(() => {
    if (!web) return null;
    const v = relayView(relayUrl);
    return blank && pickedUrl === "" && v?.kind !== "server" ? null : v;
  });
  const local = $derived(target !== null);
  const page = $derived(target?.kind === "page");
  const targetLabel = $derived(target === null ? "" : relayKeyLabel(relayViewKey(target)));
  const relay = $derived(local ? relayTileOf(pane.id, relayUrl) : ({ kind: "off" } as const));
  let mode = $state(0);
  let foreground = $state(!document.hidden);
  const home = $derived(web ? homeTileKey(pane.id) : null);
  /** 메인 PC 에서 고른 탭이 빈 새 탭이어도 이 타일의 다른 탭이 공유 중이면 원격 화면으로 본다 — 거울 명세에는 고른 탭의 주소만 온다 */
  let otherShared = $state(false);
  const tile = $derived(home !== null && (!blank || otherShared) ? home : null);
  const live = $derived(home !== null && shown && foreground && !veilVisible());
  // 메인 PC 탭 주소가 읽는 중에 잠깐 비었다 채워져도(`blank`) 값을 지우지 않는다 — 지우면 원격 화면 전체가 다시 만들어져 깜빡인다
  $effect(() => {
    if (!live) return;
    const key = home;
    let active = true;
    const refresh = () => void invoke<number>("remote_browser_mode").then(async (n) => {
      if (!active) return;
      mode = n;
      // 빈 탭이 되는 순간 낡은 값으로 화면이 빠지지 않게 공유 중에는 늘 묻는다
      const rows = n ? await invoke<SharedPage[]>("remote_browser_pages").catch(() => null) : [];
      if (active && rows) otherShared = rows.some((row) => row.tile === key);
    }).catch(() => { if (active) mode = 0; });
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => { active = false; clearInterval(timer); mode = 0; otherShared = false; };
  });
  let relayError = $state<string | null>(null);

  // 시작 화면의 메인 PC 북마크 — 화면 공유가 조작 허용일 때만 읽는다. 누르면 메인 PC 의 이 타일(빈 탭)에서 연다
  let startMarks = $state.raw<WebBookmark[]>([]);
  const canOpenOnMain = $derived(live && blank && (mode & 3) === 2);
  $effect(() => {
    if (!canOpenOnMain) {
      startMarks = [];
      return;
    }
    let active = true;
    void invoke<{ url: string; title: string; icon?: string }[]>("remote_browser_bookmarks").then(
      (rows) => {
        if (active) startMarks = Array.isArray(rows) ? rows.flatMap((r) => bookmarkFrom(r.url, r.title, r.icon) ?? []) : [];
      },
      () => {
        if (active) startMarks = [];
      },
    );
    return () => {
      active = false;
    };
  });
  let openingMark = $state(false);
  async function openMarkOnMain(url: string) {
    if (home === null || openingMark) return;
    openingMark = true;
    const rows = await invoke<SharedPage[]>("remote_browser_pages").catch(() => [] as SharedPage[]);
    const row = rows.find((r) => r.tile === home && r.blank && r.wake);
    const ok = row ? await invoke("remote_browser_open", { tile: home, key: row.wake, url }).then(() => true, () => false) : false;
    openingMark = false;
    if (!ok) toast.error(t("pane.mirror.cast.inputError"));
  }

  // ── 타일 안에서 보기 ──
  /** 틀의 주소(표) — 받기 전에는 틀을 만들지 않는다 */
  let src = $state<string | null>(null);
  /** 처음 연 주소 — 틀의 지금 주소는 출처가 달라 읽을 수 없어 새로고침도 이 주소로 표를 다시 받는다 */
  let viewUrl = $state("");
  let busy = $state(false);
  /** 표를 기다리는 사이 닫기 · 숨김 · 다시 누름이 오면 늦게 온 표를 버린다 */
  let gen = 0;
  let destroyed = false;
  let frame = $state<HTMLIFrameElement | null>(null);
  const viewing = $derived(src !== null && relay.kind === "viewing");

  $effect(() => {
    if (!local && !blank) return;
    return watchRelayStatus();
  });

  // 메인 PC 가 이 타일에 주소를 넣었다 — 시작 화면에서 따로 보던 틀은 걷는다
  $effect(() => {
    if (blank || startUrl === "") return;
    startUrl = "";
    if (src !== null) close();
  });

  // 방금 연 타일(초점 타일)일 때 한 번만 — 거울이 갱신될 때마다 포커스를 훔치지 않게. 폰은 화면 키보드가 튀어 주지 않는다
  onMount(() => {
    if (!blank || mobileLayout() || focusedPane()?.id !== pane.id) return;
    void tick().then(() => {
      const el = document.activeElement;
      if (el === null || el === document.body) startField?.focus({ preventScroll: true });
    });
  });

  // 그 자리의 대상이 바뀌었거나 중계가 꺼졌거나 타일이 숨었다 — 누르기 전 화면으로
  $effect(() => {
    if (src === null) return;
    if (relay.kind !== "viewing" || !shown) close();
  });

  onDestroy(() => {
    destroyed = true;
    gen++;
    stopViewingLocalServer(pane.id);
  });

  // 틀 안을 누르면 앱은 클릭을 못 본다 — 틀이 초점을 가져가면 타일 머리의 `focusin` 통로로 이 타일을 초점 타일로 만든다.
  // 원격 창의 무입력 시계는 되감지 않는다(되감는 것은 이 창 문서의 키 · 누름뿐이다).
  $effect(() => {
    const el = frame;
    if (el === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.activeElement === el) el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      }, 0);
    };
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
    };
  });

  /** http(s) 만 — 다른 스킴은 이 기기의 앱을 띄울 수 있다 */
  function openHere(): void {
    if (webHost(webUrl) === "") return;
    window.open(webUrl, "_blank", "noopener,noreferrer");
  }

  function openRelay(url: string): void {
    relayError = null;
    openLocalServer(url, { onerror: (m) => (relayError = m) });
  }

  async function view(url: string, fromStart = false): Promise<void> {
    relayError = null;
    busy = true;
    const mine = ++gen;
    const r = await viewLocalServer(pane.id, url, () => !destroyed && shown && mine === gen && (!fromStart || blank));
    if (mine !== gen || destroyed) return;
    busy = false;
    if (r.ok) {
      viewUrl = url;
      if (fromStart) {
        startUrl = url;
        rememberRelayRecent(url);
      }
      src = r.src;
      return;
    }
    // 오류 줄을 먼저 — 장부를 걷으면 위의 효과가 `close` 로 넘어온다
    if ("message" in r && r.message !== "") {
      // 화면 공유 보기에서 고른 것이면 자리 표시가 안 보인다 — 알림으로
      if (pickedUrl !== "") toast.error(r.message);
      else relayError = r.message;
    }
    gen++;
    src = null;
    pickedUrl = "";
    stopViewingLocalServer(pane.id);
  }

  function close(): void {
    gen++;
    busy = false;
    src = null;
    pickedUrl = "";
    stopViewingLocalServer(pane.id);
  }

  /** 화면 공유 보기의 [↗] — 이 타일의 틀 또는 이 기기의 새 탭(오류는 알림) */
  function openFromShare(url: string, how: "tile" | "tab"): void {
    if (how === "tab") return openLocalServer(url);
    pickedUrl = url;
    void view(url);
  }

  function startView(): void {
    if (relayOff || busy || !parsed.ok) return;
    setRelayStartText(pane.id, startInput);
    void view(parsed.url, true);
  }

  /** 누른 그 자리에서 창을 연다 — `await` 를 앞에 두지 않는다 */
  function startNewTab(): void {
    if (relayOff || !parsed.ok) return;
    setRelayStartText(pane.id, startInput);
    relayError = null;
    openRelayAddress(parsed.url, { onerror: (m) => (relayError = m) });
  }

  function pickRecent(url: string, label: string): void {
    if (relayOff || busy) return;
    startInput = label;
    setRelayStartText(pane.id, label);
    void view(url, true);
  }

  function onStartKey(ev: KeyboardEvent): void {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key !== "Enter" || ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey) return;
    ev.preventDefault();
    ev.stopPropagation();
    startView();
  }

  const startHint = $derived.by((): { kind: "will" | "err"; text: string } | null => {
    if (startInput.trim() === "") return null;
    if (parsed.ok) return { kind: "will", text: t("pane.mirror.start.target", { target: parsed.label }) };
    if (parsed.reason === "https") return { kind: "err", text: t("app.localServer.https") };
    if (parsed.reason === "not-loopback") return { kind: "err", text: t("app.localServer.notLoopback") };
    if (parsed.reason === "invalid") return { kind: "err", text: t("app.localServer.invalid") };
    return null;
  });
</script>

<svelte:document onvisibilitychange={() => (foreground = !document.hidden)} />
{#if live && tile !== null && mode && !viewing && pickedUrl === ""}
  {#key tile + "/" + mode}
    <RemoteBrowserTile {tile} url={webUrl} allowInput={(mode & 3) === 2} allowVideo={!!(mode & 8)} openHere={openFromShare}
      onPage={(seen) => reportRemoteWebPage(pane.id, seen)} />
  {/key}
{:else if viewing && src !== null && target !== null}
  <div class="relay-view" data-mirror-relay-viewing>
    <div class="relay-bar" role="toolbar" aria-label={t("pane.mirror.relay.bar")} data-mirror-relay-bar>
      <span class="where" title={viewUrl}
        ><UiIcon name="globe" size={13} /><b>{targetLabel}</b><span class="via">· {t("pane.mirror.relay.via")}</span></span
      >
      {#if live && tile !== null && mode}
        <button type="button" class="bar-btn back" onclick={close} data-mirror-relay-back
          ><UiIcon name="monitor" size={13} />{t("pane.mirror.cast.title")}</button
        >
      {/if}
      <button
        type="button"
        class="bar-btn"
        title={`${t("pane.mirror.relay.reload")}\n${t("pane.mirror.relay.reloadTip")}`}
        aria-label={t("pane.mirror.relay.reload")}
        disabled={busy}
        onclick={() => void view(viewUrl)}
        data-mirror-relay-reload><UiIcon name="refresh" size={13} /></button
      >
      <button
        type="button"
        class="bar-btn"
        title={t("pane.mirror.relay.newTab")}
        aria-label={t("pane.mirror.relay.newTab")}
        onclick={() => openRelay(viewUrl)}
        data-mirror-relay-tab><UiIcon name="external" size={13} /></button
      >
      <button
        type="button"
        class="bar-btn"
        title={t("pane.mirror.relay.close")}
        aria-label={t("pane.mirror.relay.close")}
        onclick={close}
        data-mirror-relay-close><UiIcon name="close" size={13} /></button
      >
    </div>
    {#key src}
      <!-- `title` 은 접근성 이름이다 — 앱 툴팁 층이 호버에 `title` 을 걷어 가지 않게 `data-native-tooltip` -->
      <iframe
        bind:this={frame}
        class="relay-frame"
        {src}
        title={t(page ? "pane.mirror.relay.pageFrame" : "pane.mirror.relay.frame", { target: targetLabel })}
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
        allow=""
        referrerpolicy="no-referrer"
        data-native-tooltip
        data-mirror-relay-frame
      ></iframe>
    {/key}
  </div>
{:else if blank}
  <div class="mirror-placeholder start" class:phone data-tile-focus={pane.id} data-mirror-relay-start>
    <span class="mark" aria-hidden="true"><UiIcon name="globe" size={28} /></span>
    <p class="title">{t("pane.mirror.start.title")}</p>
    <p class="body">{t("pane.mirror.start.body")}</p>
    {#if relayOff}
      <p class="off" role="status" data-mirror-relay-off>{t("app.localServer.off")}</p>
    {/if}
    <input
      class="field"
      type="text"
      inputmode="url"
      enterkeyhint="go"
      bind:this={startField}
      bind:value={startInput}
      oninput={() => (relayError = null)}
      onkeydown={onStartKey}
      disabled={relayOff}
      placeholder={t("app.localServer.placeholder")}
      aria-label={t("app.localServer.placeholder")}
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck="false"
      data-mirror-start-input
    />
    {#if startHint && !relayOff}
      <p class="hint" class:error={startHint.kind === "err"} data-mirror-start-hint={startHint.kind}>{startHint.text}</p>
    {/if}
    <div class="actions">
      <button type="button" class="take" disabled={relayOff || busy || !parsed.ok} onclick={startView} data-mirror-relay-view
        >{t("pane.mirror.relay.view")}</button
      >
      <button type="button" class="open" disabled={relayOff || !parsed.ok} onclick={startNewTab} data-mirror-relay-open
        >{t("pane.mirror.relay.newTab")}</button
      >
    </div>
    {#if relayError}<p class="body error" role="alert" data-mirror-relay-error>{relayError}</p>{/if}
    {#if recentRows.length > 0 && !relayOff}
      <p class="recent-label">{t("app.localServer.recent")}</p>
      <div class="chips">
        {#each recentRows as r (r.url)}
          <button type="button" class="chip" title={r.url} disabled={busy} onclick={() => pickRecent(r.url, r.label)} data-mirror-start-recent={r.url}
            >{r.label}</button
          >
        {/each}
      </div>
    {/if}
    {#if startMarks.length > 0}
      <p class="recent-label">{t("pane.web.bookmarks")}</p>
      <div class="chips" data-mirror-start-marks>
        {#each startMarks as mark (mark.url)}
          <button type="button" class="chip mark-chip" title={mark.url} disabled={openingMark} onclick={() => void openMarkOnMain(mark.url)}
            >{#if mark.icon}<img src={mark.icon} alt="" draggable="false" />{:else}<UiIcon name="globe" size={13} />{/if}<span
              >{bookmarkName(mark)}</span
            ></button
          >
        {/each}
      </div>
    {/if}
  </div>
{:else}
  <div class="mirror-placeholder" data-tile-focus={pane.id}>
    <p class="title">{t("pane.mirror.placeholder.title", { kind: kindName })}</p>
    {#if detail}<p class="detail">{detail}</p>{/if}
    {#if take}
      <p class="body">{t("pane.mirror.take.body")}</p>
      <button type="button" class="take" onclick={() => takeOverTile(pane.id)} data-mirror-take>{t("pane.mirror.take.open")}</button>
    {:else if web}
      {#if webUrl}<p class="detail url">{webUrl}</p>{/if}
      {#if relay.kind === "idle" || relay.kind === "viewing"}
        <p class="body">{t(page ? "pane.mirror.relay.pageBody" : "pane.mirror.relay.body")}</p>
        <div class="actions">
          <button type="button" class="take" disabled={busy} onclick={() => void view(webUrl)} data-mirror-relay-view>{t("pane.mirror.relay.view")}</button>
          <button type="button" class="open" onclick={() => openRelay(webUrl)} data-mirror-relay-open>{t("pane.mirror.relay.newTab")}</button>
        </div>
        {#if relayError}<p class="body error" role="alert" data-mirror-relay-error>{relayError}</p>{/if}
      {:else if local}
        <p class="body" data-mirror-relay-off>{t(page ? "pane.mirror.relay.pageOff" : "pane.mirror.relay.off")}</p>
      {:else}
        <p class="body">{t("pane.mirror.web.body")}</p>
        {#if webHost(webUrl) !== ""}
          <button type="button" class="open" onclick={openHere}>{t("pane.mirror.web.open")}</button>
        {/if}
      {/if}
    {:else}
      <p class="body">{t("pane.mirror.placeholder.body")}</p>
      <button type="button" class="open" onclick={() => openOwnInstance(pane.id)}>{t("pane.mirror.placeholder.open")}</button>
    {/if}
  </div>
{/if}

<style>
  .mirror-placeholder {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 100%;
    padding: 24px;
    box-sizing: border-box;
    text-align: center;
    color: var(--fg-2);
    /* 월페이퍼 위에서 글자가 묻히지 않게 — 글래스면 타일 상자가 흐림 판을 깔므로 비운다(`--tile-inner`) */
    background: var(--tile-inner, var(--surface-raised-solid));
  }
  .title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--fg);
  }
  .detail {
    margin: 0;
    font-size: 12px;
  }
  .url {
    max-width: 100%;
    overflow-wrap: anywhere;
    color: var(--fg-muted);
  }
  .body {
    margin: 0;
    max-width: 420px;
    font-size: 12px;
    line-height: 1.5;
  }
  .error {
    color: var(--err);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }
  .open {
    margin-top: 4px;
    padding: 5px 12px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: var(--surface-raised-solid);
    color: var(--fg);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .open:hover {
    border-color: var(--accent);
  }
  .take {
    margin-top: 4px;
    padding: 5px 14px;
    border-radius: 6px;
    border: none;
    background: var(--accent);
    color: var(--on-accent);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .take:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 88%, var(--fg));
  }
  .take:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .take:focus-visible,
  .open:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 빈 브라우저 타일의 시작 화면 — 공용 빈 상태(`EmptyState`)의 톤 원과 같은 꼴 */
  .start {
    overflow-y: auto;
    justify-content: safe center;
  }
  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    flex: none;
    color: var(--fg-2);
    background: var(--control-tile-bg);
    border-radius: 50%;
  }
  .field {
    box-sizing: border-box;
    width: 100%;
    max-width: 320px;
    height: 34px;
    margin-top: 4px;
    padding: 0 10px;
    font: inherit;
    font-size: 13px;
    color: var(--fg);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    outline: none;
  }
  .field:focus-visible {
    border-color: var(--accent);
  }
  .field::placeholder {
    color: var(--fg-3);
  }
  .field:disabled {
    opacity: 0.6;
  }
  .hint {
    margin: 0;
    max-width: 320px;
    font-size: 12px;
    color: var(--fg-2);
    overflow-wrap: anywhere;
  }
  .off {
    margin: 0;
    max-width: 320px;
    padding: 8px 12px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--warn);
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    border-radius: var(--radius-surface-inner);
  }
  .open:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .open:disabled:hover {
    border-color: var(--line);
  }
  .recent-label {
    margin: 8px 0 0;
    font-size: 11px;
    color: var(--fg-3);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    max-width: 360px;
  }
  .chip {
    max-width: 100%;
    padding: 3px 10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: inherit;
    font-size: 12px;
    color: var(--fg-2);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: 999px;
    cursor: pointer;
  }
  .chip:hover:not(:disabled) {
    color: var(--fg);
    border-color: var(--accent);
  }
  .mark-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .mark-chip img {
    flex: none;
    width: 14px;
    height: 14px;
    object-fit: contain;
    border-radius: 2px;
  }
  .mark-chip span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chip:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .phone .field,
  .phone .take,
  .phone .open,
  .phone .chip {
    min-height: 44px;
  }
  .phone .field {
    font-size: 16px;
  }

  /* 타일 안에서 보기 — 머리줄이 없는 타일(폰 · 혼자 · 머리줄 끔)도 있어 조작은 늘 페이지 위 얇은 줄에 둔다 */
  .relay-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    background: var(--tile-inner, var(--surface-raised-solid));
  }
  .relay-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 2px;
    height: 28px;
    padding: 0 6px 0 10px;
    border-bottom: 1px solid var(--line);
    min-width: 0;
    color: var(--fg-2);
    font-size: 12px;
  }
  .where {
    flex: 1 1 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .where b {
    color: var(--fg);
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .via {
    flex: 0 0 auto;
    color: var(--fg-muted);
  }
  .bar-btn {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    color: var(--fg-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .bar-btn:hover:not(:disabled) {
    color: var(--fg);
    background: var(--bg-hover);
  }
  .bar-btn:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
  .bar-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .bar-btn.back {
    width: auto;
    gap: 4px;
    padding: 0 7px;
    color: var(--accent);
    font-size: 11.5px;
  }
  .relay-frame {
    flex: 1 1 auto;
    display: block;
    width: 100%;
    min-height: 0;
    border: 0;
    /* 바탕을 칠하지 않은 페이지가 브라우저 탭에서처럼 흰 바탕에 서게 */
    background: #fff;
  }
</style>
