<script lang="ts">
  /**
   * 권한 카드의 판 — 머리("X가 권한을 묻고 있습니다") · 무엇을 하려는지 한 줄 · 경로 · 색 diff · 명령 · MCP 인자 · 모델이 쓴 이유, 그리고 단추 줄 자리.
   * 채팅 타일(`chat-tile/ChatTilePermCard`)과 사이드 채팅(`SideChatFace`)이 함께 쓴다 — 단추 낱말 · 뜻 · 끝난 모습은 면마다 다르다(`actions` · `foot`).
   * 안쪽 표지(`data-chat-tile-perm-*`)는 채팅 타일 하네스가 읽는 이름 그대로다 — 두 면에 같이 붙는다. 바깥 표지는 부르는 쪽이 `rest` 로 단다.
   */
  import type { Snippet } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { ChatPermView } from "$lib/chat-tile/chat-tile-text";
  import type { DiffRow } from "$lib/tile-permission";

  let {
    view,
    kindText,
    heading,
    label,
    badge = null,
    kindTip,
    done = false,
    cardEl = $bindable(null),
    actionsEl = $bindable(null),
    actions,
    foot,
    ...rest
  }: {
    view: ChatPermView;
    kindText: string;
    heading: string;
    label: string;
    badge?: string | null;
    /** 무엇을 줄의 툴팁 — 서버가 지은 제목 */
    kindTip?: string;
    /** 답한 카드 — 테두리를 거두고 흐리게 */
    done?: boolean;
    cardEl?: HTMLElement | null;
    actionsEl?: HTMLElement | null;
    /** 단추들 — `.perm-actions` 안에 선다 */
    actions?: Snippet;
    /** 단추 줄 밑 — 안내 · 답한 결과 줄 */
    foot?: Snippet;
    [attr: `data-${string}`]: string | undefined;
  } = $props();
</script>

{#snippet diffRows(rows: DiffRow[])}
  <div class="perm-diff" data-chat-tile-perm-diff>
    {#each rows as r, i (i)}
      {#if r.op === "gap"}
        <div class="row gap" aria-hidden="true">⋯</div>
      {:else}
        <div class="row" class:add={r.op === "+"} class:del={r.op === "-"} class:hunk={r.op === "hunk"} data-op={r.op}>
          <span class="sign" aria-hidden="true">{r.op === "hunk" ? "" : r.op}</span><span class="txt">{r.text}</span>
        </div>
      {/if}
    {/each}
  </div>
{/snippet}

<div bind:this={cardEl} class="perm" class:done role="group" aria-label={label} {...rest}>
  <div class="perm-head">
    <UiIcon name="shield-check" size={16} />
    <span class="perm-title">{heading}</span>
    {#if badge}<span class="perm-badge">{badge}</span>{/if}
  </div>
  <div class="perm-body" data-chat-tile-perm-body>
    <div class="perm-kind" title={kindTip || undefined}>{kindText}</div>
    {#if view.patch}
      {#if view.patch.files.length > 0}<div class="perm-path" data-chat-tile-perm-patch-files>{view.patch.files.join(" · ")}</div>{/if}
      <div data-chat-tile-perm-patch>{@render diffRows(view.patch.rows)}</div>
      {#if view.patch.truncated}<div class="perm-warn" data-chat-tile-perm-patch-truncated>{t("pane.chatTile.perm.truncated")}</div>{/if}
    {/if}
    {#if view.command}
      {#if view.patch}<div class="perm-label" data-chat-tile-perm-patch-command>{t("pane.chatTile.perm.patchCommand")}</div>{/if}
      <pre class="perm-detail perm-cmd" data-chat-tile-perm-command>{view.command.text}</pre>
      {#if view.command.truncated}<div class="perm-warn" data-chat-tile-perm-truncated>{t("pane.chatTile.perm.truncated")}</div>{/if}
      {#if view.command.cwd}
        <div class="perm-field" data-chat-tile-perm-cwd>
          <span class="perm-label">{t("pane.chatTile.perm.cwd")}</span><span class="perm-path">{view.command.cwd}</span>
        </div>
      {/if}
    {:else if view.mcp}
      <div class="perm-field" data-chat-tile-perm-mcp-server>
        <span class="perm-label">{t("pane.chatTile.perm.server")}</span><span class="perm-path">{view.mcp.server}</span>
      </div>
      <div class="perm-field" data-chat-tile-perm-mcp-tool>
        <span class="perm-label">{t("pane.chatTile.perm.tool")}</span><span class="perm-path">{view.mcp.tool || "?"}</span>
      </div>
      <div class="perm-field top" data-chat-tile-perm-mcp-args>
        <span class="perm-label">{t("pane.chatTile.perm.args")}</span>
        {#if view.mcp.args !== null}
          <pre class="perm-detail perm-args">{view.mcp.args}</pre>
        {:else}
          <span class="perm-none">{t("pane.chatTile.perm.noArgs")}</span>
        {/if}
      </div>
    {:else if view.target}
      <div class="perm-path" data-chat-tile-perm-target>{view.target}</div>
    {/if}
    {#if view.diff && view.diff.length > 0}
      {@render diffRows(view.diff)}
    {:else if view.text}
      <pre class="perm-detail" class:diff={view.kind === "patch"} data-chat-tile-perm-text>{view.text}</pre>
    {/if}
    {#if view.reason}
      <div class="perm-reason" data-chat-tile-perm-reason>
        <span class="perm-label">{t("pane.chatTile.perm.reason")}</span><span class="perm-reason-text">{view.reason}</span>
      </div>
    {/if}
  </div>
  {#if actions}
    <div bind:this={actionsEl} class="perm-actions" data-chat-tile-perm-actions>{@render actions()}</div>
  {/if}
  {#if foot}{@render foot()}{/if}
</div>

<style>
  /* AI 타일 권한 카드(`pane/TilePermissionCard`)와 같은 판 */
  .perm {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    font-size: var(--t-sm);
    color: var(--fg-1);
    background: var(--surface-field);
    border: 1px solid color-mix(in srgb, var(--warn) 55%, var(--line-strong));
    border-radius: 10px;
    overflow: hidden;
    box-sizing: border-box;
    max-height: var(--perm-room, none);
  }

  .perm.done {
    border-color: var(--line-strong);
    opacity: 0.85;
  }

  .perm-head,
  .perm-actions {
    flex: none;
  }

  /* 긴 몫(명령 · diff · 인자)은 여기서 구른다 — 머리 · 단추 줄은 카드에 붙어 있다 */
  .perm-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .perm-body > * {
    flex-shrink: 0;
  }

  .perm-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: var(--fw-semibold);
  }

  .perm-title {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .perm-badge {
    flex: none;
    padding: 1px 8px;
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    color: var(--fg-2);
    border: 1px solid var(--line);
    border-radius: 999px;
  }

  .perm-kind {
    font-size: var(--t-xs);
    color: var(--fg-1);
  }

  .perm-field {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--t-xs);
  }

  .perm-field.top {
    flex-direction: column;
    align-items: stretch;
    gap: var(--space-1);
  }

  .perm-label {
    flex: none;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .perm-none {
    color: var(--fg-3);
  }

  .perm-cmd {
    color: var(--fg-1);
  }

  .perm-warn {
    font-size: var(--t-xs);
    color: var(--warn);
    overflow-wrap: anywhere;
  }

  /* 모델이 쓴 글 — 허용할 것 자체(위)보다 낮게 */
  .perm-reason {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-left: var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
    border-left: 2px solid var(--line);
    overflow-wrap: anywhere;
  }

  .perm-reason-text {
    font-style: italic;
  }

  .perm-path {
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    color: var(--fg-2);
    overflow-wrap: anywhere;
  }

  .perm-detail {
    margin: 0;
    max-height: 240px;
    overflow: auto;
    padding: var(--space-2) var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }

  .perm-detail.diff {
    white-space: pre;
    overflow-wrap: normal;
  }

  .perm-diff {
    max-height: 260px;
    overflow-x: hidden;
    overflow-y: auto;
    padding: var(--space-1) 0;
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    line-height: 1.5;
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }

  /* 긴 줄은 감싼다 — 좁은 타일에서 가로 스크롤 없이 */
  .row {
    display: flex;
    min-width: 0;
    padding: 0 var(--space-3) 0 var(--space-2);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .row .txt {
    flex: 1 1 auto;
    min-width: 0;
  }

  .row .sign {
    flex: none;
    width: 1.4em;
    color: var(--fg-3);
    user-select: none;
  }

  .row.add {
    background: color-mix(in srgb, var(--ok) 14%, transparent);
  }

  .row.add .sign {
    color: var(--ok);
  }

  .row.del {
    background: color-mix(in srgb, var(--err) 12%, transparent);
  }

  .row.del .sign {
    color: var(--err);
  }

  .row.hunk {
    color: var(--fg-3);
  }

  .row.gap {
    justify-content: center;
    color: var(--fg-3);
  }

  /* 좁은 독(320px) · 좁은 타일에서는 단추가 다음 줄로 넘어간다 */
  .perm-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .perm-actions :global(.btn) {
    flex: 1 1 auto;
    justify-content: center;
    white-space: nowrap;
  }
</style>
