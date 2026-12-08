<script lang="ts">
  // 원격 창의 거울에서 함께 볼 수 없는 타일의 자리 — 서버 상태(DB 연결 · 트랜잭션)를 타일 열쇠로 쥔 타일. 쿼리 타일은 [가져오기](같은 열쇠로
  // 메인 PC 의 연결을 넘겨받는다 — 한 번에 한쪽만), 모르는 종류는 [원격에서 따로 열기](새 열쇠)다(`mirror/tile-policy`).
  // 브라우저 타일은 페이지가 메인 PC 창의 자식 창이라 거울에 없다 — 따로 열기 대신 이 기기의 브라우저로 연다. 메인 PC 의 루프백 http 는
  // 이 기기에서 그대로 열면 이 기기 자신을 가리키므로 "로컬 서버 보기" 중계로만 연다(새 탭 · 이 타일 안의 틀 — `app/local-relay`).
  // 경고: 틀의 `sandbox` 에 `allow-top-navigation*` · `allow-popups-to-escape-sandbox` 를 넣지 않는다 — 중계된 페이지가 원격 창을 다른 곳으로 보낸다.
  import { onDestroy } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { openOwnInstance, takeOverTile } from "$lib/app/mirror.svelte.js";
  import { openLocalServer, relayTileOf, stopViewingLocalServer, viewLocalServer, watchRelayStatus } from "$lib/app/local-relay.svelte.js";
  import { webHost } from "$lib/web/url";
  import { relayAuthority, relayTarget } from "$lib/web/relay";
  import type { PaneSpec } from "$lib/session";

  /** `shown` 거짓 = 다른 탭 · 다른 타일의 최대화 뒤로 숨었다 — 틀로 보기를 걷는다 */
  let { pane, shown = true }: { pane: PaneSpec; shown?: boolean } = $props();

  const take = $derived(pane.kind === "query");
  const web = $derived(pane.kind === "web");
  const webUrl = $derived(web ? (pane.web?.url ?? "") : "");
  const kindName = $derived(take ? t("pane.mirror.kind.query") : web ? t("pane.mirror.kind.web") : pane.kind);
  const detail = $derived(take ? (pane.query?.name ?? "") : web ? (pane.web?.title ?? "") : "");

  const target = $derived(web ? relayTarget(webUrl) : null);
  const local = $derived(target !== null);
  const relay = $derived(local ? relayTileOf(pane.id, webUrl) : ({ kind: "off" } as const));
  let relayError = $state<string | null>(null);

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
    if (!local) return;
    return watchRelayStatus();
  });

  // 다른 대상에 밀려났거나 중계가 꺼졌거나 타일이 숨었다 — 누르기 전 화면으로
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

  async function view(url: string): Promise<void> {
    relayError = null;
    busy = true;
    const mine = ++gen;
    const r = await viewLocalServer(pane.id, url, () => !destroyed && shown && mine === gen);
    if (mine !== gen || destroyed) return;
    busy = false;
    if (r.ok) {
      viewUrl = url;
      src = r.src;
      return;
    }
    // 오류 줄을 먼저 — 장부를 걷으면 위의 효과가 `close` 로 넘어온다
    if ("message" in r && r.message !== "") relayError = r.message;
    gen++;
    src = null;
    stopViewingLocalServer(pane.id);
  }

  function close(): void {
    gen++;
    busy = false;
    src = null;
    stopViewingLocalServer(pane.id);
  }
</script>

{#if viewing && src !== null && target !== null}
  <div class="relay-view" data-mirror-relay-viewing>
    <div class="relay-bar" role="toolbar" aria-label={t("pane.mirror.relay.bar")} data-mirror-relay-bar>
      <span class="where" title={viewUrl}
        ><UiIcon name="globe" size={13} /><b>{relayAuthority(target)}</b><span class="via">· {t("pane.mirror.relay.via")}</span></span
      >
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
        title={t("pane.mirror.relay.frame", { target: relayAuthority(target) })}
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
        allow=""
        referrerpolicy="no-referrer"
        data-native-tooltip
        data-mirror-relay-frame
      ></iframe>
    {/key}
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
      {#if relay.kind === "idle" || relay.kind === "other" || relay.kind === "viewing"}
        {#if relay.kind === "other"}
          <p class="body" data-mirror-relay-other>{t("pane.mirror.relay.other", { target: relay.viewing })}</p>
        {:else}
          <p class="body">{t("pane.mirror.relay.body")}</p>
        {/if}
        <div class="actions">
          <button type="button" class="take" disabled={busy} onclick={() => void view(webUrl)} data-mirror-relay-view>{t("pane.mirror.relay.view")}</button>
          <button type="button" class="open" onclick={() => openRelay(webUrl)} data-mirror-relay-open>{t("pane.mirror.relay.newTab")}</button>
        </div>
        {#if relayError}<p class="body error" role="alert" data-mirror-relay-error>{relayError}</p>{/if}
      {:else if local}
        <p class="body" data-mirror-relay-off>{t("pane.mirror.relay.off")}</p>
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
