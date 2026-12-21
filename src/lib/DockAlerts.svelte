<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import EmptyState from "$lib/EmptyState.svelte";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import type { ExitSide } from "$lib/dock-alert-exit";
  import { exitingIn, makeEmptyIn, makeRowExit, reducedMotion } from "$lib/row-exit";
  import { slide } from "svelte/transition";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { runAfterClose, runOnMenu } from "$lib/browser/menu-runner";
  import { relativeTime, type NotificationEntry, type RunNotificationParts } from "$lib/notifications";
  import {
    dismissNotification,
    markNotificationsRead,
    notificationList,
  } from "$lib/app/notifications.svelte.js";
  import { pendingPlans } from "$lib/app/pending-plans.svelte.js";
  import {
    agentBannerItems,
    forgetResolvedBanner,
    openAgentBanner,
    resolvedAgentBanners,
  } from "$lib/app/agent-banners.svelte.js";
  import type { ResolvedBanner } from "$lib/agent-banners";
  import { groupAlertRows, type AlertGroup, type AlertGroupView } from "$lib/dock-alert-groups";
  import { openPlansAt } from "$lib/app/plans.svelte.js";
  import { openRoomFromAlert } from "$lib/app/side-chat-open";
  import { focusTile, tabOfPane } from "$lib/app/tabs.svelte.js";
  import { currentWorkspaceId } from "$lib/app/workspaces.svelte.js";
  import { windowSessionCards, workspaceSheetBuckets } from "$lib/console/window-cards";
  import { sheetBuckets, sheetCounts } from "$lib/console/session-sheet";

  /**
   * 독의 알림 칸. 다른 곳으로 가는 줄은 메뉴 통로(`runOnMenu` · `runAfterClose`)를 지난다 — 스냅샷 → 독 닫기 → 실행(docs/conventions.md).
   * 칸이 보이는 동안 전부 읽음이고, 보이기 시작할 때 읽지 않았던 줄만 점으로 남긴다 — 본문은 언마운트하지 않으니 점은 다시 보일 때마다 새로 잡는다.
   * 승인 대기 줄은 작업안 독을 연다 — 타일 없이 온 작업안이 승인되는 길이 여기다(보조 창은 주 창에 부탁한다).
   * Escape 는 여기서 받지 않는다 — 독의 Escape(`Dock.svelte`)가 닫는다.
   */
  let {
    open,
    onclose,
    onsessions,
    side = "left",
  }: {
    open: boolean;
    /** 다른 곳으로 가는 줄이 실행 전에 부른다(메뉴 통로) */
    onclose: () => void;
    onsessions: () => void;
    /** 지운 줄이 이쪽으로 밀려 나간다 */
    side?: ExitSide;
  } = $props();

  let el = $state<HTMLElement | null>(null);

  const list = $derived(notificationList());
  const pending = $derived(pendingPlans());
  const todo = $derived(agentBannerItems());

  // ── 세션 요약 줄 ── (워크스페이스가 없는 창이면 창 전체)
  const sessions = $derived.by(() => {
    const id = currentWorkspaceId();
    const here =
      id === null ? sheetBuckets(windowSessionCards(t).board, Date.now()) : workspaceSheetBuckets(t, Date.now()).get(id);
    return here ? sheetCounts(here) : { running: 0, waiting: 0 };
  });

  type HistoryRow = { key: string; at: number; group?: AlertGroup } & (
    | { type: "generic"; entry: NotificationEntry }
    | { type: "agent"; entry: ResolvedBanner }
  );

  /** 에이전트 알림은 해결된 시각에 선다 */
  const history = $derived.by((): HistoryRow[] => {
    const rows: HistoryRow[] = [
      ...list.map((entry): HistoryRow => ({ key: `g${entry.id}`, at: entry.at, group: entry.group, type: "generic", entry })),
      ...resolvedAgentBanners().map(
        (entry): HistoryRow => ({ key: `a${entry.id}`, at: entry.resolvedAt, group: entry.group, type: "agent", entry }),
      ),
    ];
    return rows.sort((a, b) => b.at - a.at);
  });

  const views = $derived(groupAlertRows(history));

  /** 컴포넌트 메모리뿐이다 */
  let expanded = $state<ReadonlySet<string>>(new Set());
  function toggleGroup(key: string): void {
    const next = new Set(expanded);
    if (!next.delete(key)) next.add(key);
    expanded = next;
  }

  function whenOf(row: HistoryRow): string {
    const when = relativeTime(row.at, now, t);
    if (row.type === "generic") return when;
    const how = row.entry.resolution === "checked" ? "app.notify.resolved.checked" : "app.notify.resolved.auto";
    return `${when} · ${t(how)}`;
  }

  function kindOf(row: HistoryRow): NotificationEntry["kind"] {
    if (row.type === "generic") return row.entry.kind;
    if (row.entry.roomId !== undefined) return "room";
    return row.entry.kind === "permission" || row.entry.kind === "plan" ? "agent-permission" : "agent-stop";
  }

  function levelOf(row: HistoryRow): "info" | "success" | "error" {
    if (row.type === "generic") return row.entry.level ?? "info";
    return row.entry.kind === "failed" ? "error" : "info";
  }

  function runOf(row: HistoryRow): RunNotificationParts | null {
    return row.type === "generic" && row.entry.operationId && row.entry.run ? row.entry.run : null;
  }

  /** 윗줄의 "어디" — 묶음 이름, 없는 실행 줄은 종류 이름. 그것도 없는 줄은 글이 윗줄에 선다 */
  function sourceOf(row: HistoryRow): string | null {
    return row.group?.label ?? (runOf(row) ? t("app.opnotify.kind") : null);
  }

  /** AI 알림이 프로젝트 · 호스트로 묶이면 묶음 이름에 타일 이름이 없다 — 그때는 타일 이름이 든 긴 글을 쓴다 */
  function wordsOf(row: HistoryRow, source: string | null, child: boolean): string {
    const entry = row.entry;
    if (child) return entry.short ?? entry.text;
    if (source === null || (row.type === "agent" && row.entry.label !== source)) return entry.text;
    return entry.short ?? entry.text;
  }

  /** 실행 줄의 셋째 줄(대상별 결과 · 성공이 아니면 "결과 보기 →")이 서는가 */
  function hasRunDetail(row: HistoryRow, alarm: boolean): boolean {
    const run = runOf(row);
    return run !== null && (run.details.length > 0 || alarm || levelOf(row) !== "success");
  }

  /**
   * 윗줄이 줄 가운데에서 올라간 높이(px) — 줄 끝 도구(`.tools`)는 단추 밖에 있어 이 값으로 윗줄에 맞춰 앉는다.
   * 줄 높이(윗줄 20 · 글 2+18 · 셋째 줄 2+16)는 아래 스타일과 한 쌍이다.
   */
  function liftOf(source: string | null, third: boolean): number {
    return (source ? 10 : 0) + (third ? 9 : 0);
  }

  function actionOf(row: HistoryRow): (() => void) | null {
    if (row.type === "generic" && row.entry.operationId && row.entry.run) {
      const entry = row.entry;
      return () => goToRun(entry);
    }
    if (row.entry.paneId) return () => goTo(row.entry);
    if (row.type === "agent" && row.entry.roomId !== undefined) return () => goToRoom(row.entry);
    return null;
  }

  /** 룬이 아닌 `wasOpen` 으로 "보이기 시작한 그 틱" 만 잡는다 */
  let fresh = $state<ReadonlySet<number>>(new Set());
  let wasOpen = false;
  $effect(() => {
    void list;
    if (!open) {
      wasOpen = false;
      return;
    }
    if (!wasOpen) {
      wasOpen = true;
      fresh = new Set(notificationList().filter((e) => !e.read).map((e) => e.id));
    }
    markNotificationsRead();
  });

  const isFresh = (row: HistoryRow) => row.type === "generic" && fresh.has(row.entry.id);

  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(id);
  });

  export function focusList(): void {
    el?.focus({ preventScroll: true });
  }

  function openSessions(): void {
    runAfterClose(onclose, onsessions);
  }

  /** 가장 오래된(먼저 만료될) 대기 작업안 */
  function openPending(): void {
    runOnMenu(() => pending[0]?.operationId, onclose, openPlansAt);
  }

  function openTodo(id: number): void {
    runOnMenu(() => id, onclose, openAgentBanner);
  }

  function goToRun(entry: NotificationEntry): void {
    runOnMenu(() => entry.operationId, onclose, openPlansAt);
  }

  /** 탭은 누를 때 다시 찾는다 — 그 사이 타일을 다른 탭으로 옮겼을 수 있다 */
  function goTo(entry: { paneId?: string }): void {
    runOnMenu(
      () => entry.paneId,
      onclose,
      (paneId) => {
        const tab = tabOfPane(paneId);
        if (!tab) return;
        focusTile(tab.id, paneId);
      },
    );
  }

  function goToRoom(entry: { roomId?: string }): void {
    runOnMenu(() => entry.roomId, onclose, (id) => void openRoomFromAlert(id));
  }

  /** 누른 × 가 사라지면 포커스가 몸통으로 떨어지니 목록에 남긴다 */
  function remove(row: HistoryRow): void {
    if (row.type === "agent") forgetResolvedBanner(row.entry.id);
    else dismissNotification(row.entry.id);
    el?.focus({ preventScroll: true });
  }

  function removeGroup(view: AlertGroupView<HistoryRow>): void {
    for (const row of view.rows) {
      if (row.type === "agent") forgetResolvedBanner(row.entry.id);
      else dismissNotification(row.entry.id);
    }
    el?.focus({ preventScroll: true });
  }

  /** 지운 줄은 데이터에서 곧바로 빠지고 DOM 만 나간다 — 나가는 줄은 Svelte 가 `inert` 로 둔다 */
  const rowExit = makeRowExit(() => side);

  /** 줄이 나가는 동안 "알림 없음" 이 먼저 서지 않게 */
  let historyRows = $state<HTMLElement | null>(null);
  const emptyIn = makeEmptyIn(() => exitingIn(historyRows));

  function onKey(ev: KeyboardEvent): void {
    const node = el;
    if (!node) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    ev.preventDefault();
    const buttons = Array.from(node.querySelectorAll<HTMLButtonElement>("button[data-alert-row]:not([inert] *)"));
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
    buttons[next]?.focus();
  }

  const KIND_ICON = {
    "agent-stop": "ai",
    "agent-permission": "ai",
    "command-finish": "terminal",
    transfer: "file-down",
    "program-notify": "bell",
    "operation-finish": "console",
    orchestration: "orchestra",
    "room": "chat",
  } as const;
</script>

{#snippet agentMark(logo: string | null, small = false)}
  {#if logo}<AiGlyph name={logo} size={small ? 16 : 22} />{:else}<UiIcon name="ai" size={small ? 14 : 18} />{/if}
{/snippet}

{#snippet words(row: HistoryRow, text: string)}
  {@const run = runOf(row)}
  {#if run}{run.headline}{#if run.auto}<span class="chip" title={t("app.opnotify.auto.title")}
        >{t("app.opnotify.auto")}</span
      >{/if} — <span class="result {run.tone}">{run.result}</span>{:else}{text}{/if}
{/snippet}

<!-- `alarm` — 묶음 안에 실패가 있으면 최근 줄이 성공이어도 실패색으로(실패가 접힌 채 묻히지 않게).
     `ghost` — 줄 끝 개수 알약과 같은 폭의 빈자리(알약은 단추 밖 `.tools` 에 있다) -->
{#snippet face(
  row: HistoryRow,
  source: string | null,
  child: boolean,
  alarm: boolean,
  prev: HistoryRow | null,
  ghost: number,
)}
  {@const kind = kindOf(row)}
  {@const level = alarm ? "error" : levelOf(row)}
  {@const run = runOf(row)}
  {@const logo = row.type === "agent" ? row.entry.logo : null}
  <span class="mark {run ? 'run ' : ''}{level}" class:logo={!!logo}
    >{#if logo}{@render agentMark(logo, child)}{:else}<UiIcon
        name={KIND_ICON[kind]}
        size={child ? 14 : 18}
      />{/if}</span
  >
  <span class="text">
    <span class="top">
      {#if source}<span class="src">{source}</span>{:else}<span class="name"
          >{@render words(row, wordsOf(row, source, child))}</span
        >{/if}
      <span class="when">{whenOf(row)}</span>
      {#if ghost > 0}<span class="cnt ghost" aria-hidden="true"
          >{ghost}<UiIcon name="chevron-down" size={14} /></span
        >{/if}
      <span class="xgap" aria-hidden="true"></span>
    </span>
    {#if source}<span class="name">{@render words(row, wordsOf(row, source, child))}</span>{/if}
    {#if run && hasRunDetail(row, alarm)}
      <span class="detail"
        >{run.details.join(" · ")}{#if level !== "success"}{run.details.length > 0 ? "\u00a0· " : ""}<span class="go"
            >{t("app.opnotify.open.go")}</span
          >{/if}</span
      >
    {:else if prev}
      <span class="prev">{@render words(prev, prev.entry.short ?? prev.entry.text)}</span>
    {/if}
  </span>
{/snippet}

{#snippet rowPick(
  row: HistoryRow,
  source: string | null,
  child: boolean,
  alarm: boolean,
  prev: HistoryRow | null,
  ghost: number,
)}
  {@const go = actionOf(row)}
  {#if go}
    <button
      type="button"
      class="pick"
      data-alert-row
      data-notify-run={row.type === "generic" && runOf(row) ? row.entry.operationId : undefined}
      data-notify-room={row.type === "agent" && !row.entry.paneId ? row.entry.roomId : undefined}
      onclick={go}
    >
      {@render face(row, source, child, alarm, prev, ghost)}
    </button>
  {:else}
    <div class="pick static">{@render face(row, source, child, alarm, prev, ghost)}</div>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="alerts"
  role="group"
  aria-label={t("app.notify.aria")}
  tabindex="-1"
  data-dock-alerts
  bind:this={el}
  onkeydown={onKey}
>
  <button
    type="button"
    class="pick sessions"
    data-alert-row
    data-dock-sessions
    aria-label={t("app.dock.alerts.sessions.aria", { running: sessions.running, waiting: sessions.waiting })}
    onclick={openSessions}
  >
    <span class="mark"><UiIcon name="list" size={18} /></span>
    <span class="name one">{t("app.dock.alerts.sessions")}</span>
    {#if sessions.running > 0}
      <span class="count run" data-sessions-running={sessions.running}
        >{t("app.dock.alerts.sessions.running", { n: sessions.running })}</span
      >
    {/if}
    {#if sessions.waiting > 0}
      <span class="count wait" data-sessions-waiting={sessions.waiting}
        >{t("app.dock.alerts.sessions.waiting", { n: sessions.waiting })}</span
      >
    {/if}
    <span class="chev" aria-hidden="true"><UiIcon name="chevron" size={14} /></span>
  </button>
  <hr />

  {#if pending.length > 0}
    <button type="button" class="pick pending" data-alert-row data-notify-pending onclick={openPending}>
      <span class="mark"><UiIcon name="console" size={18} /></span>
      <span class="text"><span class="name">{t("app.notify.pending", { n: pending.length })}</span></span>
    </button>
    <hr />
  {/if}

  {#if todo.length > 0}
    <p class="group">{t("app.notify.todo")}</p>
    <div class="rows" data-notify-todo-list>
      {#each todo as item (item.id)}
        <div
          class="row card"
          style:--lift="{liftOf(item.label, false)}px"
          data-notify-todo={item.id}
          data-kind={item.kind}
          data-hidden={item.hidden}
        >
          <button type="button" class="pick" data-alert-row onclick={() => openTodo(item.id)}>
            <span
              class="mark {item.kind === 'permission' || item.kind === 'plan' ? 'permission' : item.kind === 'failed' ? 'error' : 'stop'}"
              class:logo={!!item.logo}
              >{@render agentMark(item.logo)}</span
            >
            <span class="text">
              <span class="top">
                {#if item.label}<span class="src">{item.label}</span>{:else}<span class="name">{item.text}</span>{/if}
                <span class="when"
                  >{relativeTime(item.at, now, t)}{#if item.hidden}&nbsp;· <span class="later"
                      >{t("app.notify.later")}</span
                    >{/if}</span
                >
              </span>
              {#if item.label}<span class="name">{item.short ?? item.text}</span>{/if}
            </span>
          </button>
        </div>
      {/each}
    </div>
    <hr />
  {/if}

  <p class="group">{t("app.notify.history")}</p>
  <!-- 목록 상자는 늘 선다 — `{:else}` 로 가르면 상자째 사라져 줄의 `out:`(지역)이 돌지 못한다.
       직속 자식은 칸마다 `.bundle` 하나 — 묶음이 한 줄 ↔ 여럿으로 바뀌어도 같은 요소라 `out:` 이 지우지 않은 칸에 돌지 않는다 -->
  <div class="rows" bind:this={historyRows}>
    {#each views as view (view.key)}
      {@const head = view.rows[0]}
      {@const many = view.group !== null && view.rows.length > 1}
      {@const unfolded = expanded.has(view.key)}
      {@const source = sourceOf(head)}
      {@const alarm = many && view.rows.some((r) => levelOf(r) === "error")}
      {@const prev = many && !unfolded ? view.rows[1] : null}
      <!-- 접힌 묶음은 그 앞 알림 한 줄(`prev`)을 흐리게 미리 보인다 -->
      <div
        class="bundle card"
        class:open={many && unfolded}
        data-notify-group={view.group?.key}
        role={many ? "group" : undefined}
        aria-label={many && view.group
          ? t("app.notify.group.aria", { label: view.group.label, n: view.rows.length })
          : undefined}
        out:rowExit
      >
        <div
          class="row"
          style:--lift="{liftOf(source, hasRunDetail(head, alarm) || prev !== null)}px"
          data-notify-entry={head.key}
          data-notify-resolved={head.type === "agent" ? head.entry.resolution : undefined}
          class:grouped={many}
          class:fresh={many ? view.rows.some(isFresh) : isFresh(head)}
        >
          {@render rowPick(head, source, false, alarm, prev, many ? view.rows.length : 0)}
          <span class="tools">
            {#if many}
              <button
                type="button"
                class="cnt"
                class:open={unfolded}
                data-alert-row
                data-notify-expand
                data-notify-group-count={view.rows.length}
                aria-expanded={unfolded}
                title={t(unfolded ? "app.notify.group.collapse" : "app.notify.group.expand")}
                aria-label={t(unfolded ? "app.notify.group.collapse" : "app.notify.group.expand")}
                onclick={() => toggleGroup(view.key)}
                >{view.rows.length}<UiIcon name="chevron-down" size={14} /></button
              >
            {/if}
            <button
              type="button"
              class="side"
              data-notify-remove
              title={t(many ? "app.notify.group.remove" : "app.notify.remove")}
              aria-label={t(many ? "app.notify.group.remove" : "app.notify.remove")}
              onclick={() => (many ? removeGroup(view) : remove(head))}
            >
              <UiIcon name="close" size={12} />
            </button>
          </span>
        </div>
        {#if unfolded}
          <div class="sub" transition:slide={{ duration: reducedMotion() ? 0 : 160 }}>
            {#each view.rows.slice(1) as row (row.key)}
              <div
                class="row"
                style:--lift="{liftOf(null, hasRunDetail(row, false))}px"
                data-notify-entry={row.key}
                data-notify-resolved={row.type === "agent" ? row.entry.resolution : undefined}
                class:fresh={isFresh(row)}
                out:rowExit
              >
                {@render rowPick(row, null, true, false, null, 0)}
                <span class="tools">
                  <button
                    type="button"
                    class="side"
                    data-notify-remove
                    title={t("app.notify.remove")}
                    aria-label={t("app.notify.remove")}
                    onclick={() => remove(row)}
                  >
                    <UiIcon name="close" size={12} />
                  </button>
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </div>
  {#if history.length === 0}
    <EmptyState icon="bell" text={t("app.notify.empty")} intro={emptyIn} data-notify-empty />
  {/if}
</div>

<style>
  .alerts {
    box-sizing: border-box;
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden; /* 오른쪽으로 밀려 나가는 줄이 가로 스크롤 막대를 세우지 않게 */
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3) var(--space-3);
    font-family: var(--font-ui);
  }

  .alerts:focus {
    outline: none;
  }

  /* 직속 자식이 `flex: 1` 을 받으면 남는 높이를 다 먹는다(`flex: 1` 은 `.row > .pick` 에만). `.alerts > *` 는 `.pick` 과 우선순위가 같아 졌다 */
  .alerts > :global(*) {
    flex: 0 0 auto;
  }

  .group {
    margin: var(--space-1) 0 0;
    padding: 0 var(--space-1);
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  /* 지난 알림의 칸은 `.bundle`, 확인할 것의 칸은 `.row` — `.bundle` 만 세면 확인할 것 목록이 늘 숨는다 */
  .rows:not(:has(> .bundle, > .row)) {
    display: none;
  }

  /* `rowExit` 의 높이 셈은 이 상자 단위다 */
  .bundle {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  /* 두 줄짜리 줄(56px)의 반 — `--radius-row`(999px)는 묶음이 펼쳐져 키가 커지면 알약이 아니게 된다 */
  .card {
    --card-r: 28px;
    background: var(--control-tile-bg);
    border-radius: var(--card-r);
    box-shadow: var(--glass-ctl-edge, none);
  }

  /* 펼친 줄은 같은 카드 안에서 아래로 늘어난다 */
  .sub {
    display: flex;
    flex-direction: column;
  }
  .sub:not(:has(> .row)) {
    display: none;
  }
  .sub > .row {
    border-top: 1px solid color-mix(in srgb, var(--fg-1) 8%, transparent);
    border-radius: 0;
  }
  .sub > .row:last-child {
    border-radius: 0 0 var(--card-r) var(--card-r);
  }
  /* 왼쪽 여백은 작은 표식(28px)이 머리 줄 표식(40px)의 가운데 아래에 오게 맞춘 값이다 */
  .sub .pick {
    min-height: 44px;
    padding: var(--space-1) var(--space-3) var(--space-1) 14px;
  }
  .sub .mark {
    width: 28px;
    height: 28px;
  }

  /* 줄은 호버 층의 모양만 쥔다 — 바탕 · 테두리는 `.card` */
  .row {
    --dismiss-size: 24px;
    position: relative;
    display: flex;
    align-items: center;
    border-radius: var(--card-r, 28px);
  }
  .bundle.open > .row {
    border-radius: var(--card-r) var(--card-r) 0 0;
  }

  /* 줄 안의 시간과 빈자리가 줄 밖 도구와 같은 오른쪽 끝을 쓴다. */
  .row > .pick {
    flex: 1;
    padding: var(--space-2) var(--space-3) var(--space-2) var(--space-2);
    border-radius: inherit;
  }

  /* 줄 높이는 `liftOf` 와 한 쌍이다(윗줄 20 · 글 18 · 셋째 줄 16 · 사이 2) */
  .top {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    height: 20px;
  }
  .src {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--t-xs);
    color: var(--fg-2);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .when {
    flex: none;
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
    color: var(--fg-3);
  }
  .row .name {
    display: block;
    height: 18px;
    line-height: 18px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .row .top > .name {
    flex: 1;
    min-width: 0;
    height: 20px;
    line-height: 20px;
  }
  .detail,
  .prev {
    height: 16px;
    overflow: hidden;
    font-size: var(--t-xs);
    line-height: 16px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .detail {
    color: var(--fg-2);
  }
  .prev {
    color: var(--fg-3);
  }

  /* 개수 · × 는 줄 단추 밖에 두고 윗줄 높이에 맞춘다(`liftOf`). × 는 항상 오른쪽 끝이다. */
  .tools {
    position: absolute;
    top: 50%;
    right: var(--space-3);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 20px;
    margin-top: calc(-10px - var(--lift, 0px));
  }

  /* 단추 안의 `.cnt.ghost` 가 같은 글자로 같은 폭을 비워 둔다 — 두 쪽의 글자 · 여백을 따로 바꾸면 시간이 알약 밑으로 들어간다 */
  .cnt {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 1px;
    height: 20px;
    padding: 0 4px 0 8px;
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--fg-1);
    background: color-mix(in srgb, var(--fg-1) 12%, transparent);
    border: none;
    border-radius: 999px;
  }
  .cnt.ghost {
    visibility: hidden;
  }
  button.cnt {
    cursor: pointer;
  }
  button.cnt:hover {
    background: color-mix(in srgb, var(--fg-1) 20%, transparent);
  }
  button.cnt:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .cnt :global(svg) {
    transition: transform 160ms ease;
  }
  .cnt.open :global(svg) {
    transform: rotate(180deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .cnt :global(svg) {
      transition: none;
    }
  }

  /* 카드 밖 왼쪽 — 알약 곡선에 겹치지 않게 */
  .row.fresh::before {
    position: absolute;
    top: 50%;
    left: -8px;
    width: 4px;
    height: 4px;
    margin-top: -2px;
    content: "";
    border-radius: 50%;
    background: var(--fg-2);
  }

  .pick {
    display: flex;
    align-items: center;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    min-height: 56px;
    padding: var(--space-2) var(--space-3);
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    text-align: left;
    color: var(--fg-1);
    background: transparent;
    border: none;
    border-radius: var(--radius-surface-inner);
    cursor: pointer;
  }

  .pick.static {
    cursor: default;
  }

  button.pick:hover,
  button.pick:focus-visible,
  .side:hover,
  .side:focus-visible {
    background: color-mix(in srgb, var(--fg-1) var(--state-hover), transparent);
  }

  button.pick:focus-visible,
  .side:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  /* 호버 층은 줄에 한 장 — 줄 단추만 밝히면 그 위에 얹힌 × · 알약에 올렸을 때 꺼진다 */
  .row:hover,
  .row:has(> button.pick:focus-visible) {
    background-image: linear-gradient(
      color-mix(in srgb, var(--fg-1) var(--state-hover), transparent),
      color-mix(in srgb, var(--fg-1) var(--state-hover), transparent)
    );
  }

  .row > button.pick:hover,
  .row > button.pick:focus-visible {
    background: transparent;
  }

  .pick.sessions {
    min-height: 52px;
    gap: var(--space-2);
    font-weight: 500;
    background: var(--control-tile-bg);
    border-radius: var(--radius-row);
    box-shadow: var(--glass-ctl-edge, none);
  }
  .pick.sessions:hover,
  .pick.sessions:focus-visible {
    background: var(--control-tile-bg-hover);
  }
  .pick.sessions .mark {
    width: 22px;
    height: 22px;
    margin-right: 0;
    color: var(--accent);
    background: transparent;
  }
  .name.one {
    flex: 1 1 auto;
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  .count {
    flex: 0 0 auto;
    padding: 3px 10px;
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    font-variant-numeric: tabular-nums;
    color: var(--fg-2);
    border: 1px solid transparent;
    border-radius: 999px;
  }
  .count.run {
    color: var(--control-sel-fg);
    background: var(--control-sel-bg);
  }
  .count.wait {
    color: var(--m3-on-tertiary-container);
    background: var(--tertiary-soft);
  }
  .chev {
    display: inline-flex;
    flex: 0 0 auto;
    color: var(--fg-2);
  }

  .pick.pending {
    min-height: 56px;
    padding: var(--space-3) var(--space-4);
    font-weight: var(--fw-semibold);
    color: var(--m3-on-primary-container);
    background: var(--m3-primary-container);
    border-radius: var(--radius-surface-inner);
  }
  .pick.pending:hover,
  .pick.pending:focus-visible {
    background: color-mix(in srgb, var(--m3-on-primary-container) var(--state-hover), var(--m3-primary-container));
  }
  .pick.pending .mark {
    color: var(--m3-on-primary-container);
    background: transparent;
    width: 22px;
    height: 22px;
  }

  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 40px;
    height: 40px;
    margin-right: var(--space-3);
    color: var(--control-sel-fg);
    background: var(--control-sel-bg);
    border-radius: 50%;
  }

  .mark.logo {
    color: var(--fg-1);
    background: color-mix(in srgb, var(--accent) 16%, var(--control-tile-bg));
  }

  .mark.error {
    color: var(--m3-on-error-container);
    background: var(--err-soft);
  }

  .mark.run.success {
    color: var(--ok);
  }
  .result.good {
    color: var(--ok);
  }
  .result.bad {
    color: var(--err);
  }
  .chip {
    display: inline-block;
    margin-left: 6px;
    padding: 0 6px;
    font-size: 11px;
    line-height: 16px;
    vertical-align: 1px;
    color: var(--fg-2);
    border: 1px solid var(--line);
    border-radius: 6px;
  }
  .go {
    color: var(--fg-2);
    white-space: nowrap; /* "결과 보기 →" 가 두 줄로 쪼개지지 않게 */
  }

  .mark.permission {
    color: var(--m3-on-tertiary-container);
    background: var(--tertiary-soft);
  }

  .later {
    color: var(--fg-2);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    gap: 2px;
  }

  .name {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-weight: 500;
  }

  .row .chip {
    line-height: 14px;
    vertical-align: 0;
  }

  .side {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: var(--dismiss-size);
    height: var(--dismiss-size);
    padding: 0;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  /* 묶음은 × 가 숨어 있을 때도 자리를 비워 개수 버튼이 포인터 아래에서 움직이지 않게 한다. */
  .xgap {
    flex: none;
    width: var(--dismiss-size);
  }

  /* 단일 알림은 호버 · 키보드 포커스 때 시간 자리에 × 를 보인다. */
  @media (hover: hover) {
    .row:not(.grouped) .xgap {
      display: none;
    }
    .tools > .side {
      opacity: 0;
      transition: opacity 120ms ease;
    }
    .row:not(.grouped):has(> .tools) .when {
      transition: opacity 120ms ease;
    }
    .row:hover > .tools > .side,
    .row:has(:focus-visible) > .tools > .side {
      opacity: 1;
    }
    .row:not(.grouped):has(> .tools):hover .when,
    .row:not(.grouped):has(> .tools):has(:focus-visible) .when {
      opacity: 0;
    }
  }
  @media (hover: hover) and (prefers-reduced-motion: reduce) {
    .tools > .side,
    .row:not(.grouped):has(> .tools) .when {
      transition: none;
    }
  }
  /* 호버 없는 기기에서는 × 가 항상 보이고, 버튼 사이의 간격까지 누를 수 있다. */
  @media (hover: none) {
    .row {
      --dismiss-size: 28px;
    }
    .tools > .side::before,
    button.cnt::before {
      position: absolute;
      inset: -8px -4px;
      content: "";
    }
  }

  hr {
    display: none;
  }
</style>
