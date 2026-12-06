<script lang="ts">
  // 원격 창의 거울에서 함께 볼 수 없는 타일의 자리 — 서버 상태(DB 연결 · 트랜잭션)를 타일 열쇠로 쥔 타일. 쿼리 타일은 [가져오기](같은 열쇠로
  // 메인 PC 의 연결을 넘겨받는다 — 한 번에 한쪽만), 모르는 종류는 [원격에서 따로 열기](새 열쇠)다(`mirror/tile-policy`).
  // 브라우저 타일은 페이지가 메인 PC 창의 자식 창이라 거울에 없다 — 따로 열기 대신 이 기기의 브라우저로 연다.
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { openOwnInstance, takeOverTile } from "$lib/app/mirror.svelte.js";
  import { webHost } from "$lib/web/url";
  import type { PaneSpec } from "$lib/session";

  let { pane }: { pane: PaneSpec } = $props();

  const take = $derived(pane.kind === "query");
  const web = $derived(pane.kind === "web");
  const webUrl = $derived(web ? (pane.web?.url ?? "") : "");
  const kindName = $derived(take ? t("pane.mirror.kind.query") : web ? t("pane.mirror.kind.web") : pane.kind);
  const detail = $derived(take ? (pane.query?.name ?? "") : web ? (pane.web?.title ?? "") : "");

  /** http(s) 만 — 다른 스킴은 이 기기의 앱을 띄울 수 있다 */
  function openHere(): void {
    if (webHost(webUrl) === "") return;
    window.open(webUrl, "_blank", "noopener,noreferrer");
  }
</script>

<div class="mirror-placeholder" data-tile-focus={pane.id}>
  <p class="title">{t("pane.mirror.placeholder.title", { kind: kindName })}</p>
  {#if detail}<p class="detail">{detail}</p>{/if}
  {#if take}
    <p class="body">{t("pane.mirror.take.body")}</p>
    <button type="button" class="take" onclick={() => takeOverTile(pane.id)} data-mirror-take>{t("pane.mirror.take.open")}</button>
  {:else if web}
    {#if webUrl}<p class="detail url">{webUrl}</p>{/if}
    <p class="body">{t("pane.mirror.web.body")}</p>
    {#if webHost(webUrl) !== ""}
      <button type="button" class="open" onclick={openHere}>{t("pane.mirror.web.open")}</button>
    {/if}
  {:else}
    <p class="body">{t("pane.mirror.placeholder.body")}</p>
    <button type="button" class="open" onclick={() => openOwnInstance(pane.id)}>{t("pane.mirror.placeholder.open")}</button>
  {/if}
</div>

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
  .take:hover {
    background: color-mix(in srgb, var(--accent) 88%, var(--fg));
  }
  .take:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
