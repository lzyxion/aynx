<script module lang="ts">
  import type { CardAction, CardKeyResult } from "$lib/chat-tile/chat-tile-card-keys";

  function scrollerOf(el: HTMLElement): HTMLElement | null {
    for (let x = el.parentElement; x; x = x.parentElement) {
      const o = getComputedStyle(x).overflowY;
      if (o === "auto" || o === "scroll") return x;
    }
    return null;
  }

  /**
   * 기다리는 카드를 대화 칸 높이(`--perm-room`)까지로 묶고 단추 줄이 보이게 굴려 둔다 — 계획 · 질문 카드도 같은 규칙.
   * 카드 CSS 는 `max-height: var(--perm-room)` · 머리 · 단추 줄 `flex: none` · 몸만 `overflow-y: auto` 여야 단추 줄이 늘 보인다.
   * `minRoom` 보다 대화 칸이 낮으면 카드가 칸을 넘는다 — 그 칸 높이까지 줄어도 되는 카드만 낮춘다.
   */
  export function holdCardInView(card: HTMLElement, actions: () => HTMLElement | null, minRoom = 140): () => void {
    const sc = scrollerOf(card);
    if (!sc) return () => {};
    const fit = () => {
      const cs = getComputedStyle(sc);
      const room = sc.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - 8;
      card.style.setProperty("--perm-room", `${Math.max(minRoom, room)}px`);
      // 낮은 타일 — 카드가 여백을 줄여 몸(선택지 · diff)에 높이를 더 준다
      card.toggleAttribute("data-tight", room < 360);
    };
    // 단추 줄이 대화 칸 안에 들게 — 위로 넘치면 카드 머리가 보이게
    const reveal = () => {
      const a = actions()?.getBoundingClientRect();
      if (!a) return;
      const c = card.getBoundingClientRect();
      const S = sc.getBoundingClientRect();
      if (a.bottom > S.bottom) sc.scrollTop += a.bottom - S.bottom + 12;
      else if (c.top < S.top && a.bottom - c.top <= S.height) sc.scrollTop -= S.top - c.top + 12;
    };
    fit();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    ro?.observe(sc);
    const raf = requestAnimationFrame(() => requestAnimationFrame(reveal));
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }

  /**
   * 카드 키(`chat-tile-card-keys`)를 그 타일의 면에 건다 — 입력 칸 · 카드 안 칸 어디서 난 키든 면을 지난다. 직접 건 리스너라
   * 위임된 `onkeydown`(입력 칸의 보내기 · 카드 칸의 Enter · 면의 Esc)보다 먼저 돌고, 받은 키는 전파를 끊어 거기까지 가지 않는다.
   * `defaultPrevented` 는 보지 않는다 — 창 캡처 단계가 브라우저 가속키(`Ctrl+숫자`)의 기본 동작을 먼저 끊어 둔다.
   */
  export function listenCardKeys(card: HTMLElement, on: (ev: KeyboardEvent) => void): () => void {
    const face = card.closest<HTMLElement>("[data-chat-tile-face]");
    if (!face) return () => {};
    face.addEventListener("keydown", on);
    return () => face.removeEventListener("keydown", on);
  }

  /** 받은 키(`held` 포함)는 기본 동작 · 전파를 끊는다 — 브라우저 가속키 · 앱 단축키 · 입력 칸으로 새지 않게. 할 일이 있으면 돌려준다 */
  export function takeCardKey(ev: KeyboardEvent, r: CardKeyResult): CardAction | null {
    if (r.action === "pass") return null;
    ev.preventDefault();
    ev.stopPropagation();
    return r.action === "run" ? r.run : null;
  }
</script>

<script lang="ts">
  /**
   * 채팅 타일의 권한 카드 — 답은 사람만 낸다(`chat_tile_decide`). [이 대화에서 늘 허용]은 서버가 그 요청에 요약을 실었을 때만 서고
   * 결정 낱말만 보낸다 — 무엇을 실을지는 서버 어댑터가 고른다. 단추 글(`sessionAllowLabel`)은 누르면 실제로 되는 일을 말한다.
   * diff 는 요청에 실린 도구 입력으로만 짓는다(파일을 읽지 않는다) — 입력이 없으면 서버의 설명 글을 그대로.
   * 명령은 전체 글 · MCP 는 서버 · 도구 · 인자를 보인다. Codex 패치는 diff 를 위에, 실제로 도는 명령 전체를 밑에 둔다.
   * 모델이 쓴 이유는 그 아래 따로 — 사람이 그 설명만 보고 허용하지 않게. 카드의 판(머리 · 몸 · 단추 줄 자리)은 사이드 채팅과 함께 쓰는 `chat/ChatPermCardBody`.
   * 키를 받는 카드(`keys`)면 `Ctrl+1/2/3` 이 단추와 같은 콜백을 부른다(`chat-tile-card-keys` · 번호 배지는 `theme.css` 의 `data-key-hint` — `Ctrl` 을 누르는 동안만 보인다).
   */
  import { onMount } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { LiveEntry } from "$lib/side-chat-live";
  import type { SessionAllowView } from "$lib/side-chat-api";
  import { chatPermKindText, chatPermView, sessionAllowLabel } from "$lib/chat-tile/chat-tile-text";
  import { chatTileCardKey } from "$lib/chat-tile/chat-tile-card-keys";
  import ChatPermCardBody from "$lib/chat/ChatPermCardBody.svelte";

  let {
    perm,
    input,
    sessionAllow,
    agent,
    busy,
    keys = false,
    keyBlocked = () => false,
    ondecide,
  }: {
    perm: Extract<LiveEntry, { kind: "permission" }>;
    /** `live.permInputs[requestId]` */
    input?: unknown;
    /** `live.permSessions[requestId]` — 없으면 셋째 단추가 없다 */
    sessionAllow?: SessionAllowView;
    agent: string;
    busy: boolean;
    /** 카드 키를 받는 카드(가장 최근 대기 카드 · 터치 배치 아님) — 단추에 번호 배지를 단다(보이는 것은 Ctrl 을 누르는 동안만) */
    keys?: boolean;
    /** 메뉴 · 풍선 · 앱 전역 층이 떠 있다 — 그동안 키는 흘린다 */
    keyBlocked?: (ev: KeyboardEvent) => boolean;
    ondecide: (d: "allow" | "deny" | "allowSession") => void;
  } = $props();

  let cardEl = $state<HTMLElement | null>(null);
  let actionsEl = $state<HTMLElement | null>(null);
  /** 이 카드에서 [늘 허용]을 눌렀다 — 끝난 줄 글자만 고른다 */
  let pickedSession = $state(false);

  onMount(() => {
    const el = cardEl;
    if (!el || perm.resolved) return;
    return holdCardInView(el, () => actionsEl);
  });

  function allowSession(): void {
    pickedSession = true;
    ondecide("allowSession");
  }

  $effect(() => {
    const el = cardEl;
    if (!el || !keys) return;
    return listenCardKeys(el, (ev) => {
      const run = takeCardKey(ev, chatTileCardKey(ev, { kind: "perm", session: !!sessionAllow }, { blocked: keyBlocked(ev), busy }));
      if (run?.act === "allow" || run?.act === "deny") ondecide(run.act);
      else if (run?.act === "allowSession") allowSession();
    });
  });

  const view = $derived(chatPermView(perm, input));
  const kindText = $derived(chatPermKindText(view, perm.toolName));
  const doneWhat = $derived(
    view.patch && view.patch.files.length > 0
      ? view.patch.files.join(" · ")
      : view.command
        ? view.command.text.split("\n")[0]
        : view.mcp
          ? `${view.mcp.server} · ${view.mcp.tool}`
          : view.target,
  );
  const resolvedText = $derived.by(() => {
    const r = perm.resolved;
    if (!r) return "";
    if (r.by === "human" && r.decision === "allow" && pickedSession) return t("pane.chatTile.perm.allowedSession");
    if (r.by === "human") return t(r.decision === "allow" ? "pane.chatTile.perm.allowed" : "pane.chatTile.perm.denied");
    return t("pane.chatTile.perm.cancelled");
  });
</script>

{#if perm.resolved}
  <div class="done" data-chat-tile-perm={perm.requestId} data-chat-tile-perm-result={perm.resolved.by}>
    <span class="done-icon" aria-hidden="true"><UiIcon name="shield-check" size={13} /></span>
    <span class="done-title">{kindText}{doneWhat ? ` · ${doneWhat}` : ""}</span>
    <span class="done-result">{resolvedText}</span>
  </div>
{:else}
  <ChatPermCardBody
    bind:cardEl
    bind:actionsEl
    {view}
    {kindText}
    heading={t("pane.chatTile.perm.title", { agent })}
    label={t("pane.chatTile.perm.title", { agent })}
    badge={view.kind === "mcp" ? "MCP" : null}
    kindTip={perm.title}
    data-chat-tile-perm={perm.requestId}
    data-chat-tile-perm-kind={view.kind}
  >
    {#snippet actions()}
      <button
        type="button"
        class="btn btn-primary btn-sm"
        data-chat-tile-allow
        data-key-hint={keys ? "1" : undefined}
        aria-keyshortcuts={keys ? "Control+1" : undefined}
        disabled={busy}
        onclick={() => ondecide("allow")}>{t("pane.chatTile.perm.allow")}</button
      >
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        data-chat-tile-deny
        data-key-hint={keys ? "2" : undefined}
        aria-keyshortcuts={keys ? "Control+2" : undefined}
        disabled={busy}
        onclick={() => ondecide("deny")}>{t("pane.chatTile.perm.deny")}</button
      >
      {#if sessionAllow}
        <button
          type="button"
          class="btn btn-secondary btn-sm session"
          data-chat-tile-perm-session={sessionAllow.kind}
          data-key-hint={keys ? "3" : undefined}
          aria-keyshortcuts={keys ? "Control+3" : undefined}
          title={`${sessionAllowLabel(sessionAllow, true)}\n${t("pane.chatTile.perm.session.tip")}`}
          disabled={busy}
          onclick={allowSession}>{sessionAllowLabel(sessionAllow)}</button
        >
      {/if}
    {/snippet}
  </ChatPermCardBody>
{/if}

<style>
  /* 늘 허용 글은 규칙 · 폴더를 실어 길다 — 한 줄을 다 쓰고 넘치면 감싼다(단추 줄은 `chat/ChatPermCardBody` 의 것) */
  :global(.perm-actions) .btn.session {
    flex: 1 1 100%;
    min-width: 0;
    height: auto;
    min-height: 28px;
    padding-top: 4px;
    padding-bottom: 4px;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: center;
  }

  .done {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .done-icon {
    flex: none;
    display: inline-flex;
    color: var(--fg-2);
  }

  .done-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg-2);
  }

  .done-result {
    flex: none;
    white-space: nowrap;
  }

  .done-result::before {
    content: "· ";
  }
</style>
