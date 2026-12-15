<script lang="ts">
  // 진행 칸의 공용 보드 — 초안은 이 스웜 칸에만 둔다. 멘션 판정 · 깨움은 서버 몫이며 답글에는 원문 대신 id 만 보낸다.
  import { tick, type Snippet } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import { composerEnter, isImeKey } from "$lib/pane/composer-keys";
  import UiIcon from "$lib/UiIcon.svelte";
  import { postBoard } from "../api";
  import type { ArtistProfile } from "../artist-form";
  import { clock } from "../board/format";
  import {
    ACTOR_KEY, activeBoardMention, applyBoardMention, boardMentionCandidates, boardMessageCounts, clipText,
    filterBoardMessages, filterMentionCandidates, keyText, orchReasonText, recipientsOf, roleOutcomeText, splitBoardBody,
    type BoardFilter, type BoardMessageView, type RunDetail,
  } from "../model";
  import ArtistAvatar from "./ArtistAvatar.svelte";

  let { detail, profiles, busy = false, onposted, onpicktrack, approvalDock }: {
    detail: RunDetail;
    profiles: readonly ArtistProfile[];
    busy?: boolean;
    onposted?: () => void;
    onpicktrack?: (taskId: string, attemptId?: string | null) => void;
    approvalDock?: Snippet;
  } = $props();

  const live = $derived(detail.state === "running" || detail.state === "paused");
  const messages = $derived(detail.board ?? []);
  const counts = $derived(boardMessageCounts(messages));
  const byId = $derived(new Map(messages.map((m) => [m.id, m])));
  const tracks = $derived(new Map(detail.tasks.map((task, i) => [task.id, i + 1])));
  const attempts = $derived(new Map(detail.attempts?.map((a) => [a.id, a])));
  const filters = ["all", "conversation", "key"] as const;
  let filter = $state<BoardFilter>("all");
  const shown = $derived(filterBoardMessages(messages, filter));

  function author(m: BoardMessageView): string {
    if (m.actor === "human") return t("orch.board.role.human");
    if ((m.actor === "worker" || m.actor === "reviewer") && m.authorName) return m.authorName;
    return keyText(ACTOR_KEY, m.actor, t);
  }

  // 서버의 고정 사건만 번역한다. 새 사건이나 옛 장부의 글은 본문 그대로 보인다.
  function systemText(m: BoardMessageView): string {
    const outcome = m.meta?.outcome;
    if (typeof outcome !== "string") return m.body;
    switch (m.meta?.event) {
      case "report_done": return t("orch.action.worker_reported") + " · " + roleOutcomeText(outcome, t);
      case "report_review": return t("orch.action.reviewer_reported") + " · " + roleOutcomeText(outcome, t);
      case "approval-waiting":
        if (outcome === "waiting") return t("orch.player.side.approval");
        break;
      case "approval-decided":
        if (outcome === "once" || outcome === "album" || outcome === "deny") {
          return t("orch.action.worker_approval_requested") + " · " + t(`orch.inTile.ask.btn.${outcome}`);
        }
        break;
      case "integration":
        if (outcome === "integrated") return t("orch.action.task_integrated");
        if (outcome === "conflict") return t("orch.action.integration_conflict");
        if (outcome === "verify-failed") return t("orch.reason.verify-failed");
    }
    return m.body;
  }

  let list = $state<HTMLOListElement>();
  let follow = $state(true);
  function onScroll() {
    if (list?.clientHeight) follow = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
  }
  function toEnd() {
    if (follow && list?.clientHeight) list.scrollTop = list.scrollHeight;
  }
  // 500개에서 맨 앞 글이 빠져도 새 글은 따라간다. 위를 읽는 동안에는 자리를 지킨다.
  const lastId = $derived(shown[shown.length - 1]?.id);
  $effect(() => {
    void lastId;
    void filter;
    toEnd();
  });
  $effect(() => {
    if (!list) return;
    // 숨은 보드로 돌아오거나 답글 미리보기가 생길 때도 끝 줄을 가리지 않는다.
    const observer = new ResizeObserver(toEnd);
    observer.observe(list);
    return () => observer.disconnect();
  });

  const kinds = ["note", "question", "decision", "handoff"] as const;
  let kind = $state<(typeof kinds)[number]>("note");
  let input = $state<HTMLTextAreaElement>();
  let text = $state("");
  let replyTo = $state<string | null>(null);
  let posting = $state(false);
  let error = $state("");
  const canSend = $derived(live && !busy && !posting && !!text.trim() && (!replyTo || byId.has(replyTo)));

  const menuId = $props.id();
  const candidates = $derived(boardMentionCandidates(detail, profiles).map((c) => ({
    ...c,
    label: c.kind === "producer" ? t("orch.actor.coordinator") : c.kind === "all" ? t("orch.board.everyone") : c.label,
  })));
  const quick = $derived([...candidates].sort((a, b) => Number(b.kind === "all") - Number(a.kind === "all")));
  let range = $state<ReturnType<typeof activeBoardMention>>(null);
  let selection = $state(0);
  const choices = $derived(range ? filterMentionCandidates(candidates, range.query) : []);
  const selected = $derived(selection < choices.length ? selection : 0);

  function updateMention() {
    if (!input) return;
    text = input.value;
    const at = input.selectionStart;
    range = at === input.selectionEnd ? activeBoardMention(text, at) : null;
    selection = 0;
  }
  function closeMention() {
    range = null;
  }
  async function replaceMention(at: { start: number; end: number }, token: string) {
    const next = applyBoardMention(text, at, token);
    text = next.text;
    await tick();
    input?.focus();
    input?.setSelectionRange(next.cursor, next.cursor);
  }
  function choose(token: string) {
    runOnMenu(() => range, closeMention, (at) => replaceMention(at, token));
  }
  // 빠른 호출과 워커 카드로 포커스가 옮겨지면 자동 완성이 닫혀도 입력 칸의 선택 범위는 남는다.
  export function insertMention(token: string) {
    if (!input || posting || !live) return;
    const { selectionStart: start, selectionEnd: end } = input;
    const partial = start === end ? activeBoardMention(text, start) : null;
    closeMention();
    void replaceMention(partial ?? { start, end }, token);
  }
  function onKey(e: KeyboardEvent) {
    if (isImeKey(e)) return;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    if (plain && choices.length && ["ArrowUp", "ArrowDown", "Enter", "Tab", "Escape"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") closeMention();
      else if (e.key === "Tab" || e.key === "Enter") choose(choices[selected].token);
      else {
        selection = (selected + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length;
        document.getElementById(`${menuId}-${selected}`)?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (composerEnter(e) === "send") {
      e.preventDefault();
      if (!e.repeat) void send();
    }
  }
  async function send() {
    if (!canSend) return;
    posting = true;
    error = "";
    closeMention();
    try {
      await postBoard(detail.runId, text.trim(), { kind, replyTo });
    } catch (e) {
      error = t("orch.board.postFailed", { reason: clipText(orchReasonText(String(e), t)).short });
      return;
    } finally {
      posting = false;
    }
    text = "";
    replyTo = null;
    kind = "note";
    follow = true;
    onposted?.();
  }
</script>

{#snippet track(m: BoardMessageView)}
  {@const n = m.taskId && tracks.get(m.taskId)}
  {#if n && m.taskId}
    <button type="button" class="track" data-album-board-track={m.taskId} title={detail.tasks[n - 1]?.title}
      disabled={!onpicktrack} onclick={() => onpicktrack?.(m.taskId!, m.attemptId)}>
      {t("orch.inTile.pane.track", { n })}
    </button>
  {/if}
{/snippet}

{#snippet preview(id: string)}
  {@const m = byId.get(id)}
  <span class="preview">
    <UiIcon name="undo" size={14} />
    <span class="cut">{#if m}<strong>{author(m)}</strong> · {m.kind === "system" ? systemText(m) : clipText(m.body).short}{:else}{t("orch.board.replyMissing")}{/if}</span>
  </span>
{/snippet}

<section class="board" aria-label={t("orch.board.title")} data-album-board>
  <div class="bar">
    <div class="options" role="group" aria-label={t("orch.board.filter")}>
      {#each filters as f}
        <button type="button" data-album-board-filter={f} aria-pressed={f === filter}
          onclick={() => { follow = true; filter = f; }}>
          {t(`orch.board.${f}`)}
          <span class="count">{f === "all" ? counts.total : counts[f]}</span>
        </button>
      {/each}
    </div>
  </div>

  <ol class="messages" bind:this={list} onscroll={onScroll} data-album-board-list>
    {#each shown as m (m.id)}
      <li data-album-board-message={m.id} data-kind={m.kind} data-actor={m.actor}>
        {#if m.kind === "system"}
          <div class="system" title={m.body}>
            <UiIcon name="info" label={t("orch.board.kind.system")} />
            <time>{clock(m.at)}</time>
            {@render track(m)}
            <span>{systemText(m)}</span>
          </div>
        {:else}
          {@const a = m.attemptId && attempts.get(m.attemptId)}
          {@const name = author(m)}
          {@const recipients = recipientsOf(m)}
          {@const role = keyText(ACTOR_KEY, m.actor, t)}
          <div class="card" class:mine={m.actor === "human"}>
            <div class="head">
              {#if a}
                <ArtistAvatar cli={a.cli} profile={profiles.find((p) => p.id === a.roleId)} size={22} />
              {:else}
                <span class="badge"><UiIcon name={m.actor === "human" ? "user" : "orchestra"} size={15} /></span>
              {/if}
              <strong class="cut" title={name}>{name}</strong>
              {#if name !== role && m.actor !== "human"}<span class="role">{role}</span>{/if}
              {#if recipients}<span class="cut recipients" title={recipients}>→ {recipients}</span>{/if}
              {@render track(m)}
              {#if m.kind !== "note"}<span class="pill" data-kind={m.kind}>{t(`orch.board.kind.${m.kind}`)}</span>{/if}
              <time title={new Date(m.at).toLocaleString()}>{clock(m.at)}</time>
              {#if live}
                <button type="button" class="reply" data-album-board-reply={m.id} disabled={posting}
                  onclick={() => { replyTo = m.id; input?.focus(); }}>
                  <UiIcon name="undo" size={14} />{t("orch.board.reply")}
                </button>
              {/if}
            </div>
            {#if m.replyTo}{@render preview(m.replyTo)}{/if}
            <div class="body">{#each splitBoardBody(m.body, m.mentions ?? []) as part}{#if part.mention}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</div>
          </div>
        {/if}
      </li>
    {:else}
      <li class="empty"><UiIcon name="chat" size={24} />{t(filter === "all" ? "orch.board.empty" : filter === "key" ? "orch.board.noKey" : "orch.board.noConversation")}</li>
    {/each}
  </ol>

  {@render approvalDock?.()}
  {#if live}
    <div class="composer">
      <div class="quick" role="group" aria-label={t("orch.board.quick")}>
        <span>{t("orch.board.quick")}</span>
        {#each quick as c (c.token)}
          {@const attempt = c.attemptId && attempts.get(c.attemptId)}
          <button type="button" disabled={posting} data-album-board-quick={c.token}
            title={c.sub ? `@${c.token} · ${c.sub}` : `@${c.token}`} onclick={() => insertMention(c.token)}>
            {#if attempt}
              <ArtistAvatar cli={c.cli} profile={profiles.find((p) => p.id === attempt.roleId)} size={14} />
            {/if}
            <span class="cut">@{c.kind === "all" ? c.token : c.label}</span>
            {#if c.taskNo && c.label !== c.token}<span class="count">#{c.taskNo}</span>{/if}
          </button>
        {/each}
      </div>
      {#if replyTo}
        <div class="context" data-album-board-replying={replyTo}>
          {@render preview(replyTo)}
          <button type="button" class="cancel" aria-label={t("orch.board.cancelReply")} title={t("orch.board.cancelReply")}
            disabled={posting} onclick={() => { replyTo = null; input?.focus(); }}><UiIcon name="close" /></button>
        </div>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="field">
        {#if choices.length}
          <div class="mentions menu-surface menu-keyed" id={menuId} role="listbox" aria-label={t("orch.board.mentions")} data-album-board-mentions>
            {#each choices as choice, i (choice.token)}
              <button type="button" class="menu-row" class:selected={i === selected} id="{menuId}-{i}" role="option" aria-selected={i === selected}
                data-album-board-mention={choice.token} tabindex="-1" onmousedown={(e) => e.preventDefault()}
                onpointermove={() => (selection = i)} onclick={() => choose(choice.token)}>
                {#if choice.cli}<ArtistAvatar cli={choice.cli} size={18} />{/if}
                <strong class="cut">@{choice.token}</strong>
                {#if choice.label !== choice.token}<span class="cut">{choice.label}</span>{/if}
                {#if choice.sub}<span class="cut sub">{choice.sub}</span>{/if}
              </button>
            {/each}
          </div>
        {/if}
        <textarea data-album-board-input bind:this={input} value={text} readonly={posting} rows="2"
          aria-label={t("orch.board.input")} placeholder={t("orch.board.placeholder")} aria-autocomplete="list"
          aria-controls={choices.length ? menuId : undefined} aria-activedescendant={choices.length ? `${menuId}-${selected}` : undefined}
          oninput={updateMention} onclick={updateMention} onblur={closeMention} onkeydown={onKey}
          onselect={({ currentTarget }) => { if (currentTarget.selectionStart !== currentTarget.selectionEnd) closeMention(); }}
          onkeyup={(e) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) updateMention(); }}
        ></textarea>
      </div>
      <div class="tools">
        <div class="options" role="group" aria-label={t("orch.board.kind")}>
          {#each kinds as k}
            <button type="button" disabled={posting} aria-pressed={kind === k} data-album-board-kind={k}
              onclick={() => (kind = k)}>{t(`orch.board.kind.${k}`)}</button>
          {/each}
        </div>
        <button class="send" type="button" disabled={!canSend} data-album-board-send title={t("orch.board.send")}
          aria-label={t("orch.board.send")} onclick={() => void send()}><UiIcon name="up" size={18} /></button>
      </div>
    </div>
  {/if}
</section>

<style>
  .board { container-type: size; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: auto; --gutter: 16px; }
  .bar, .tools, .context, .head, .system, .preview { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .bar, .composer { flex: none; margin: 0 var(--gutter); }
  .bar { padding: 6px 0; overflow-x: auto; scrollbar-width: none; }
  .bar .options { flex-wrap: nowrap; background: var(--surface-field); }
  .options { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 2px; border-radius: 999px; }
  button:not(.menu-row), .pill {
    display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 4px; white-space: nowrap;
    font: inherit; font-size: var(--t-xs); color: var(--fg-2); border: 0; border-radius: 999px; background: transparent; padding: 4px 8px;
  }
  button:not(:disabled) { cursor: pointer; }
  button:disabled:not(.track) { opacity: 0.5; }
  button:not(.menu-row):hover:enabled { background: var(--control-ghost-hover); color: var(--fg-1); }
  button:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .options button[aria-pressed="true"], mark, .pill[data-kind], .badge {
    color: var(--control-sel-fg); background: var(--control-sel-bg); font-weight: 600;
  }
  .options button[aria-pressed="true"]:hover:enabled { background: var(--control-sel-bg-hover); }
  .count, time { font-variant-numeric: tabular-nums; }
  .count { font-size: 11px; opacity: 0.85; }
  .cut { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pill, button.track { background: var(--control-bg); font-size: 11.5px; padding: 3px 7px; }
  .pill[data-kind="question"] { background: var(--warn-soft); color: var(--on-warn-soft, var(--fg-1)); }
  .pill[data-kind="decision"] { background: var(--ok-soft); color: var(--on-ok-soft, var(--fg-1)); }
  button.track { color: var(--accent); font-weight: 600; }
  button.track:hover:enabled { text-decoration: underline; }

  .messages { flex: 1; min-height: 68px; overflow: auto; margin: 0; padding: 2px var(--gutter) 8px; list-style: none; }
  li + li { margin-top: 6px; }
  .empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; height: 100%; text-align: center; color: var(--fg-3); }
  .system, time, .role, .sub { color: var(--fg-3); font-size: var(--t-xs); }
  .system { padding: 2px 6px; flex-wrap: wrap; }
  .system > span, .body, .error { overflow-wrap: anywhere; user-select: text; }
  .card { display: flex; flex-direction: column; gap: 5px; padding: 9px 12px 11px; background: var(--m3-surface-container, var(--surface-field)); border-radius: var(--radius-surface-inner); }
  .card.mine { background: color-mix(in srgb, var(--control-sel-bg) 42%, var(--m3-surface-container, var(--surface-field))); }
  li[data-kind="decision"] .card { background: color-mix(in srgb, var(--ok) 9%, var(--m3-surface-container, var(--surface-field))); }
  li[data-kind="question"] .card { background: color-mix(in srgb, var(--warn) 11%, var(--m3-surface-container, var(--surface-field))); }
  li[data-kind="handoff"] .card { background: color-mix(in srgb, var(--accent) 9%, var(--m3-surface-container, var(--surface-field))); }
  .head { flex-wrap: wrap; gap: 3px 6px; }
  .head time { margin-left: auto; }
  .recipients { color: var(--accent); font-size: var(--t-xs); max-width: 48%; }
  .badge { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; }
  .body { line-height: 1.5; white-space: pre-wrap; }
  mark { border-radius: 4px; }
  .preview { padding-left: 8px; border-left: 2px solid var(--accent); font-size: var(--t-xs); color: var(--fg-2); }

  .composer { border-radius: var(--radius-surface); padding: 8px; margin-bottom: 8px; border: 1px solid var(--line-strong); background: var(--surface-field); }
  .composer:focus-within { border-color: var(--focus-border); }
  .quick {
    display: flex; align-items: center; gap: 4px; padding: 3px; overflow-x: auto; scrollbar-width: none;
    white-space: nowrap; color: var(--fg-3); font-size: var(--t-xs);
  }
  .quick > span { margin-right: 3px; }
  .quick button { padding: 3px 7px; max-width: 16em; background: var(--control-bg); }
  .context .preview { flex: 1; }
  button.cancel { padding: 5px; }
  .error { margin: 0 4px 4px; color: var(--err); font-size: var(--t-xs); }
  .field { position: relative; }
  textarea {
    display: block; box-sizing: border-box; width: 100%; resize: none; padding: 4px 6px;
    border: 0; outline: none; background: transparent; color: var(--fg-1); font: inherit; line-height: 1.45;
  }
  textarea::placeholder { color: var(--fg-3); }
  .tools { justify-content: space-between; margin-top: 4px; }
  button.send { background: var(--control-on-bg); color: var(--control-on-fg); width: 32px; height: 32px; }
  button.send:hover:enabled { background: var(--control-on-bg-hover); color: var(--control-on-fg); }
  button.send:disabled { background: var(--control-bg); color: var(--fg-2); }
  .mentions { position: absolute; bottom: calc(100% + 4px); left: 0; right: 0; z-index: 1; max-height: clamp(32px, 100cqh - 112px, 200px); overflow-y: auto; }
  .menu-row { display: flex; align-items: center; gap: 8px; height: 32px; }
  .menu-row strong { color: var(--accent); }
  .sub { margin-left: auto; }

  @container (max-width: 420px) {
    .bar, .messages, .composer { --gutter: 8px; }
    .options button { padding: 4px 6px; }
    .card { padding: 8px; }
  }
  @container (max-height: 425px) {
    .options { flex-wrap: nowrap; }
    .tools .options { overflow-x: auto; scrollbar-width: none; }
    .composer { padding: 4px; }
  }
  @container (max-height: 405px) {
    .bar { padding-block: 0; }
    .composer { margin-bottom: 2px; }
    textarea { height: calc(1.45em + 8px); }
    .messages { padding-bottom: 2px; }
  }
</style>
