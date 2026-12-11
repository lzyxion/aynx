<script lang="ts">
  /**
   * 작업안 승인 카드의 몸 — 작업안을 낸 타일 안에만 선다(채팅 타일 꼬리 `chat-tile/ChatTilePlanReview` · 터미널 타일 칩 위 `PlanTileFab`).
   * 타일이 없는 작업안은 카드가 없고 작업안 독(`PlanList` · `PlanConfirm`)에서만 승인한다.
   *
   * 원칙 "승인은 명령 전문이 보이는 자리에서만" — 잘린 채 펼치지 않은 카드의 첫 [승인]은 펼치기다(`approveStep`).
   * AI 가 쓴 설명은 믿지 않는 글자라 `AI` 표지 없이 그리지 않는다. 판정 띠 왼쪽 "Aynx 검토" 는 AI 글 옆에서 앱이 그린 판임을 밝힌다.
   * "승인하면서 자동 승인 목록에 추가" 는 두지 않는다 — 목록을 넓히는 것은 규칙을 미리 보고 내릴 별개의 결정이다.
   *
   * 포커스를 절대 뺏지 않는다(보안) — 터미널 · 입력 칸에 치던 Enter 가 [승인]에 닿으면 보지도 않은 작업안이 승인된다:
   * 1. autofocus 도, 나타날 때 · 바뀔 때의 `focus()` 도 없다.
   * 2. 마우스로 눌러도 포커스가 옮겨 오지 않는다(`keepFocus`).
   * 3. 탭으로 들어와 승인 · 거절하면 곧바로 포커스를 놓는다(`dropFocus`) — 다음 작업안이 같은 자리에 들어앉는다.
   * 4. 카드는 창 키 표(`app/keys`)에 자리가 없다. 카드 키는 채팅 권한 카드와 같은 고정 키(`chat-tile-card-keys` — 사용자 결정 12-11):
   *    `Ctrl+1` = [승인] · `Ctrl+2` = [거절], 받는 것은 포커스가 있는 타일의 펼친 카드(`keys`)뿐이고 단추와 같은 `approve` · `reject` 를 거친다
   *    (잘린 명령의 첫 `Ctrl+1` 도 펼치기 · busy 중 무시). 번호는 `Ctrl` 을 누르는 동안만 보인다.
   * Esc 는 포커스가 카드 안에 있을 때만 받는다(접기) — 터미널에서 친 Esc 를 가로채면 에이전트의 중단이 먹지 않는다.
   * 가림막 아래에서는 서지 않는다(부르는 쪽이 그리지 않고, 모델도 `veiled` 면 비운다) — 대기 수는 `Veil.svelte` 가 그린다.
   */
  import { autoRefusals, refreshPendingPlans } from "$lib/app/pending-plans.svelte.js";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import { openPlansAt } from "$lib/app/plans.svelte.js";
  import { showNotice } from "$lib/app/notice";
  import { approveOperation, rejectOperation, type Operation } from "$lib/operations";
  import { takeCardKey } from "$lib/chat-tile/ChatTilePermCard.svelte";
  import { chatTileCardKey } from "$lib/chat-tile/chat-tile-card-keys";
  import { approveStep, hasFoldedDetail, reasonShown, reviewCardModel, splitLines } from "$lib/review-card";
  import AiNote from "$lib/AiNote.svelte";
  import AiSummaryLine from "$lib/AiSummaryLine.svelte";
  import AnalysisChips from "$lib/AnalysisChips.svelte";
  import CommandClamp from "$lib/CommandClamp.svelte";
  import CommandLines from "$lib/CommandLines.svelte";
  import ReviewMeta from "$lib/ReviewMeta.svelte";
  import VerdictBand from "$lib/VerdictBand.svelte";
  import { windowTargetLookup } from "$lib/console/window-rows";
  import { findDbConn } from "$lib/app/db-conns.svelte.js";
  import { DB_ENGINE_ICON, type DbEngine } from "$lib/db-conn";
  import HostIcon from "$lib/HostIcon.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    ops,
    oncollapse,
    chevron = true,
    touch = false,
    root = $bindable(null),
    foot = $bindable(null),
    keys = false,
    keyBlocked = () => false,
    listenKeys,
  }: {
    /** 이 타일의 대기 — 오래된 것부터 */
    ops: readonly Operation[];
    /** 접기 — 포커스가 카드 안에 있을 때의 Esc 도 이것 */
    oncollapse?: () => void;
    /** 판정 띠 끝의 ⌄ — 터미널 타일은 칩을 다시 누르는 것이 그 자리라 두지 않는다 */
    chevron?: boolean;
    touch?: boolean;
    root?: HTMLElement | null;
    /** 단추 줄 — 채팅 타일이 대화 칸 안에 붙들어 둔다(`holdCardInView`) */
    foot?: HTMLElement | null;
    /** 카드 키를 받는 카드(`planCardTakesKeys`) — 단추에 번호 배지를 단다 */
    keys?: boolean;
    /** 메뉴 · 풍선 · 앱 전역 층이 떠 있다 — 그동안 키는 흘린다 */
    keyBlocked?: (ev: KeyboardEvent) => boolean;
    /** 키를 들을 자리 — 채팅 타일은 면(`listenCardKeys`) · 터미널 타일은 xterm 보다 먼저 받는 타일 상자의 캡처 */
    listenKeys?: (card: HTMLElement, on: (ev: KeyboardEvent) => void) => () => void;
  } = $props();

  const TICK_MS = 30_000;
  let now = $state(Date.now());

  /** id 로 쥔다 — 자리 번호면 앞의 것이 빠질 때 다른 작업안이 그 자리에 들어앉는다. `null` = 맨 앞 */
  let selectedId = $state<string | null>(null);

  const model = $derived(reviewCardModel(ops, veilVisible(), now, autoRefusals(), selectedId, (id) => findDbConn(id)?.via));

  function engineName(engine: string): string {
    return ["sqlite", "postgres", "mysql", "mariadb"].includes(engine)
      ? t(`app.query.engine.${engine}` as "app.query.engine.sqlite")
      : engine;
  }

  // 시계는 불리언 하나에 건다 — `model` 에 걸면 `now` 를 쓰는 순간 제 효과를 다시 깨워 틱마다 인터벌을 새로 건다.
  const showingCard = $derived(model.kind === "card");
  $effect(() => {
    if (!showingCard) return;
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), TICK_MS);
    return () => clearInterval(id);
  });

  const split = $derived(model.kind === "card" ? splitLines(model.op) : null);

  let cmdExpanded = $state(false);
  let cmdTruncated = $state(false);
  let revealHint = $state(false);

  /** 원시값으로 묶는다 — `model` 은 시계 · 목록 갱신마다 새 객체라 거기 걸면 아무것도 안 바뀌어도 펼침이 접힌다 */
  const viewKey = $derived(model.kind === "card" ? `${model.headId}|${model.op.operationId}` : null);

  $effect(() => {
    void viewKey;
    cmdExpanded = false;
    cmdTruncated = false;
    revealHint = false;
  });

  $effect(() => {
    if (selectedId !== null && !ops.some((o) => o.operationId === selectedId)) selectedId = null;
  });

  let busy = $state(false);

  const targetLookup = $derived(windowTargetLookup(t));

  function expiryText(minutes: number | null): string {
    if (minutes === null) return t("app.review.expires.none");
    if (minutes <= 0) return t("app.review.expires.soon");
    return t("app.review.expires", { n: minutes });
  }

  function step(delta: number): void {
    if (model.kind !== "card") return;
    const next = model.index + delta;
    if (next < 0 || next >= ops.length) return;
    selectedId = ops[next].operationId;
  }

  /** 단추 위에서만 막는다 — 명령 상자는 글자를 긁어 복사하는 자리다 */
  function keepFocus(ev: MouseEvent): void {
    if (ev.button !== 0) return;
    if ((ev.target as Element | null)?.closest("button")) ev.preventDefault();
  }

  function dropFocus(): void {
    const el = document.activeElement;
    if (el instanceof HTMLElement && root?.contains(el)) el.blur();
  }

  function onKeydown(ev: KeyboardEvent): void {
    if (ev.key !== "Escape" || ev.isComposing) return;
    ev.preventDefault();
    ev.stopPropagation(); // 타일 · 창의 Escape 사슬(턴 정지 · 다른 층 닫기)로 새지 않게
    dropFocus();
    oncollapse?.();
  }

  async function approve(): Promise<void> {
    if (model.kind !== "card" || busy) return;
    const { op } = model;
    const next = approveStep({
      // 나눠 보기 · 원문 보기는 전문을 다 싣는다(안에서 스크롤) — 잘린 것이 없다.
      hidden: split === null && cmdTruncated && !cmdExpanded,
    });
    if (next === "reveal") {
      cmdExpanded = true;
      revealHint = true;
      return;
    }
    revealHint = false;
    busy = true;
    dropFocus();
    try {
      const r = await approveOperation(op.operationId, "manual");
      if (r.error) showNotice(t("board.notice.rejected", { reason: r.error }));
      await refreshPendingPlans();
    } finally {
      busy = false;
    }
  }

  async function reject(): Promise<void> {
    if (model.kind !== "card" || busy) return;
    const id = model.op.operationId;
    busy = true;
    dropFocus();
    try {
      const ok = await rejectOperation(id);
      if (ok === null) showNotice(t("app.review.reject.failed"));
      await refreshPendingPlans();
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    const el = root;
    if (!el || !keys || !listenKeys) return;
    // 번호 = 화면 순서(권한 카드와 같이 [승인 1][거절 2]) · `keep` = 멈춤 쪽 단추
    return listenKeys(el, (ev) => {
      const run = takeCardKey(ev, chatTileCardKey(ev, { kind: "plan" }, { blocked: keyBlocked(ev), busy }));
      if (run?.act === "approve") void approve();
      else if (run?.act === "keep") void reject();
    });
  });

  function collapse(): void {
    dropFocus();
    oncollapse?.();
  }
</script>

<!-- `aria-live="off"` — 30초마다 바뀌는 만료 문구 때문에 살아 있는 영역이면 스크린리더가 틱마다 명령문까지 다시 읽는다 -->
{#if model.kind === "card"}
  {@const op = model.op}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="pcard"
    class:danger={model.risk === "dangerous"}
    class:touch
    data-plan-card={op.operationId}
    role="group"
    aria-live="off"
    aria-label={t("app.review.label")}
    bind:this={root}
    onmousedown={keepFocus}
    onkeydown={onKeydown}
  >
    <VerdictBand verdict={model.verdict}>
      {#snippet start()}
        <span class="aynx" title={t("app.review.aynx.title")} data-plan-card-mark
          ><UiIcon name="lock" size={12} />{t("app.review.aynx")}</span
        >
      {/snippet}
      {#snippet end()}
        {#if model.total > 1}
          <span class="nav">
            <button
              type="button"
              class="navbtn"
              aria-label={t("app.review.prev")}
              title={t("app.review.prev")}
              disabled={model.index === 0}
              onclick={() => step(-1)}
              ><UiIcon name="chevron-left" size={13} /></button
            >
            <span class="pos">{t("app.review.position", { i: model.index + 1, n: model.total })}</span>
            <button
              type="button"
              class="navbtn"
              aria-label={t("app.review.next")}
              title={t("app.review.next")}
              disabled={model.index >= model.total - 1}
              onclick={() => step(1)}><UiIcon name="chevron" size={13} /></button
            >
          </span>
        {/if}
        <span class="expiry" class:soon={model.expiryMinutes !== null && model.expiryMinutes <= 0}
          >{expiryText(model.expiryMinutes)}</span
        >
        {#if oncollapse && chevron}
          <button
            type="button"
            class="chev"
            data-plan-card-collapse
            aria-label={t("app.review.collapse")}
            title={t("app.review.collapse")}
            onclick={collapse}><UiIcon name="chevron-down" size={13} /></button
          >
        {/if}
      {/snippet}
    </VerdictBand>

    <div class="scroll">
      {#if op.title}
        <div class="title">{op.title}</div>
      {/if}

      <AiSummaryLine operationId={op.operationId} summary={op.summary} />

      {#if model.db}
        {@const d = model.db}
        <!-- 문장 전문이 보이는 상자가 있어서 승인 단추가 선다 — 셸 명령과 같은 원칙 -->
        <div class="dbhead" data-review-db={d.engine}>
          {#if d.engine in DB_ENGINE_ICON}
            <HostIcon icon={DB_ENGINE_ICON[d.engine as DbEngine]} size={14} label={engineName(d.engine)} />
          {:else}
            <UiIcon name="database" size={13} />
          {/if}
          <span class="dbname">{d.connName}</span>
          <span class="dbmeta"
            >{engineName(d.engine)}{#if d.database}&nbsp;· {d.database}{/if}{#if d.via}&nbsp;· {t("app.review.db.via", {
                host: d.via,
              })}{/if}</span
          >
        </div>
        {#if split}
          <CommandLines operationId={op.operationId} command={op.command} lines={split} reason={op.reason} maxRows={16} />
          <AnalysisChips {op} only={["limit"]} />
        {:else}
          <CommandClamp
            text={d.sql}
            lang="sql"
            more={hasFoldedDetail(op)}
            expanded={cmdExpanded}
            onToggle={() => (cmdExpanded = !cmdExpanded)}
            onTruncated={(v) => (cmdTruncated = v)}
          />
          <AiNote label={t("app.review.reason.label")} text={reasonShown(op, cmdExpanded)} />
          <AnalysisChips {op} only={["stmt", "limit"]} />
        {/if}
      {:else if split}
        <CommandLines operationId={op.operationId} command={op.command} lines={split} reason={op.reason} maxRows={16} />
      {:else}
        <CommandClamp
          text={op.command}
          more={hasFoldedDetail(op)}
          expanded={cmdExpanded}
          onToggle={() => (cmdExpanded = !cmdExpanded)}
          onTruncated={(v) => (cmdTruncated = v)}
        />
        <AiNote label={t("app.review.reason.label")} text={reasonShown(op, cmdExpanded)} />
      {/if}

      <ReviewMeta {op} {targetLookup} autoRefused={model.autoRefused} targets={model.db === null} />

      {#if model.db}
        {@const d = model.db}
        <div class="meta">
          {#if !op.analysis}
            <!-- 분석이 있으면 상한은 문장 칩 줄이 말한다 -->
            <span class="metaline" data-review-db-max={d.maxAffected}
              >{t("app.review.db.max", { n: d.maxAffected, count: d.statementCount })}</span
            >
          {/if}
          <span class="metaline">{t("app.review.db.tx")}</span>
          {#if d.uncounted > 0}
            <span class="metaline warnline">{t("app.review.db.uncounted", { n: d.uncounted })}</span>
          {/if}
        </div>
      {/if}

      {#if revealHint}
        <p class="warn" data-reveal-hint>{t("app.review.cmd.revealHint")}</p>
      {/if}
    </div>

    <div class="foot" bind:this={foot}>
      <button type="button" class="link" data-plan-card-plans onclick={() => {
          oncollapse?.();
          openPlansAt(op.operationId);
        }}
        >{t("app.review.plans")}</button
      >
      <!-- [승인 1] [거절 2] — 권한 카드처럼 진행 쪽이 왼쪽 · 1번. 위험은 강조색으로 권하지 않는다 — 단추 색만 가르고 누르면 곧장 승인이다 -->
      <button
        type="button"
        class="approve btn btn-sm {model.risk === 'dangerous' ? 'danger-solid' : 'btn-primary'}"
        data-plan-card-approve
        data-key-hint={keys ? "1" : undefined}
        aria-keyshortcuts={keys ? "Control+1" : undefined}
        disabled={busy}
        onclick={() => void approve()}>{t("app.review.approve")}</button
      >
      <button
        type="button"
        class="reject btn btn-ghost btn-sm"
        data-plan-card-reject
        data-key-hint={keys ? "2" : undefined}
        aria-keyshortcuts={keys ? "Control+2" : undefined}
        disabled={busy}
        onclick={() => void reject()}>{t("app.review.reject")}</button
      >
    </div>
  </div>
{/if}

<style>
  /* `overflow: hidden` 은 음수 여백으로 붙은 판결 띠가 둥근 모서리까지 닿게 하려는 것이다.
   * 높이는 부르는 쪽이 `--perm-room`(채팅 타일 — 대화 칸 높이) 또는 부모 높이로 묶는다 — 머리 · 단추 줄은 늘 보이고 몸만 스크롤한다 */
  .pcard {
    box-sizing: border-box;
    width: 100%;
    max-height: var(--perm-room, 100%);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    overflow: hidden;
    font-size: var(--t-sm);
    line-height: 1.5;
    color: var(--fg-1);
    background: var(--surface-raised-solid);
    border: 1px solid color-mix(in srgb, var(--warn) 40%, var(--line-strong));
    border-radius: var(--radius-md);
  }

  .pcard > :global(.vband) {
    flex: none;
    margin: calc(-1 * var(--space-2)) calc(-1 * var(--space-3)) 0;
  }

  /* 테두리만 — 배경까지 물들이면 명령 글자 대비가 흔들린다 */
  .pcard.danger {
    border-color: color-mix(in srgb, var(--err) 45%, var(--line-strong));
  }

  .aynx {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 18px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
    background: var(--surface-hover);
    white-space: nowrap;
  }

  .nav {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .pos {
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
  }

  .dbhead {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .dbname {
    font-weight: var(--fw-semibold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dbmeta {
    color: var(--fg-2);
    font-size: var(--t-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .warnline {
    color: var(--warn);
  }

  .expiry {
    font-size: var(--t-xs);
    color: var(--fg-3);
    white-space: nowrap;
  }
  .expiry.soon {
    color: var(--warn);
  }

  .scroll {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-height: 0;
    overflow-y: auto;
    user-select: text;
  }

  .title {
    min-width: 0;
    font-weight: var(--fw-semibold);
    overflow-wrap: anywhere;
  }

  .meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }
  .metaline {
    overflow-wrap: anywhere;
  }

  .warn {
    margin: 0;
    font-size: var(--t-xs);
    color: var(--err);
  }

  .foot {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .foot .approve {
    margin-left: auto;
  }
  .reject,
  .approve {
    flex: none;
  }

  /* 터치 — [작업안에서 보기] 한 줄, 아래 [승인] · [거절] 반씩(폰 작업안 카드와 같은 꼴). 마크업 순서(= 탭 순서)는 그대로 두고 격자로만 나눈다 */
  .pcard.touch .foot {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .pcard.touch .foot .link {
    grid-column: 1 / -1;
    justify-self: start;
    min-height: 44px;
  }
  .pcard.touch .foot .reject,
  .pcard.touch .foot .approve {
    min-width: 0;
    height: auto;
    min-height: 44px;
    margin-left: 0;
    padding: 4px 12px;
    font-size: var(--t-md);
    line-height: 1.25;
    white-space: normal;
    text-align: center;
  }

  /* 관제판 `.btn.danger-solid` 는 스코프돼 있어 여기 따로 둔다 */
  .btn.danger-solid {
    color: var(--err);
    background: var(--err-soft);
    font-weight: var(--fw-semibold);
  }
  .btn.danger-solid:hover {
    background: color-mix(in srgb, var(--err) 22%, var(--err-soft));
  }

  .link {
    flex: none;
    padding: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
    background: transparent;
    border: 0;
    cursor: pointer;
    text-underline-offset: 2px;
  }
  .link:hover {
    color: var(--fg-1);
    text-decoration: underline;
  }

  .chev,
  .navbtn {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    padding: 0;
    color: var(--fg-3);
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .chev:hover,
  .navbtn:hover:not(:disabled) {
    color: var(--fg-1);
    background: var(--surface-hover);
  }
  .navbtn:disabled {
    opacity: 0.35;
    cursor: default;
  }
</style>
