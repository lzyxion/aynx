<script lang="ts" module>
  let faceSeq = 0;
</script>

<script lang="ts">
  /**
   * 채팅 모양 AI 타일의 몸 — 상태는 `app/chat-tile-live.svelte.ts` 가 쥐어 이 컴포넌트가 다시 서도 지금 턴을 잃지 않는다.
   * - stdin 에 닿는 것은 사람이 친 글 · 사람이 누른 카드 결정 · [중지] · 모델/강도/권한 모드 고르기뿐이다 — 이 면은 글을 짓지 않는다.
   *   카드 결정에는 결정 낱말과 사람이 친 글 · 고른 답만 싣는다(늘 허용의 제안 · 규칙 · 모드는 서버 어댑터가 고른다).
   * - 모드 칩은 CLI 가 알린 모드를 보인다 — 칩 밖 모드(사용자 설정의 bypass 등)는 표지일 뿐 고르는 줄이 없다.
   *   Codex는 작업 모드와 권한을 이어서 고른다. Full Access만 풍선을 닫고 위험을 확인한다.
   * - 턴 중 · 카드 대기 중에도 입력 칸은 남는다. 판 46 서버에서 글이나 첨부를 끼워 넣을 수 있으면 [중지]가 보내기로 바뀐다.
   *   턴 중 `/` 글과 옛 서버의 끼워 넣기는 막는다. 입력 칸의 글은 카드 답이 되지 않는다.
   *   끼워 넣은 글은 읽힐 때까지 대화 끝의 흐린 말풍선이다(서버가 쥔 글만 [취소]) · 빠진 글(CLI 끝 · 넘기지 못함)은 입력 칸으로 돌아온다.
   * - 턴이 끝나면(`ended` 가 늘면) 기록을 한 번 받고, 받은 뒤에야 그 턴의 꼬리를 걷는다(`clearEndedChatTile`).
   *   기록에 없는 끊긴 턴의 부분 답(Codex) · 기록 읽기가 숨기는 `/` 명령의 말 · 출력(Claude `/context` · `/goal`)은 받은 쪽에 다시 끼운다
   *   (`withPartials` · `withLocals`) — 걷은 뒤 본 글이 사라지지 않게. 답한 Claude 계획은 사람이 본 글 · 결과를 기록 줄에 얹고(`withPlans`),
   *   [이 대화에서 늘 허용] · 압축 · 검토 끝 표지는 기록에 남지 않아 이 창이 본 것만 흔적 줄로 둔다(다시 열면 없다 — 기록에서 지어내지 않는다).
   * - 첨부는 앱 첨부 자리의 사본 경로만 보낸다 — 사용자 저장소(타일 폴더)에는 아무것도 쓰지 않는다. 서버가 그 자리 안의 실제 파일인지 다시 본다.
   * - `/` 메뉴는 `ChatComposer` 를 고치지 않고 받은 칸에 리스너를 건다 — 안의 `bind:value`(글 넣기 = `setComposerText`) · 위임된 `onkeydown`
   *   (처리한 키는 전파를 끊는다)에 기댄다. 메뉴는 글을 넣거나 Aynx 동작을 할 뿐 보내지 않는다 · 터미널 전용 명령은 보내기 전에 막는다.
   *   정확히 친 이름의 줄은 흐린 줄이어도 고른 줄이다 — 그때 Enter 는 메뉴가 받지 않고 보내기 길로 흘려 막힘 안내를 띄운다.
   *   그대로 보내는 명령을 인자 없이 정확히 친 Enter 도 보내기 길로 흘린다(두 번 누르지 않게). 줄 고르기는 포인터가 실제로 움직였을 때만.
   * - 압축은 사람 op 하나(`compactChatTile`) — 프로세스가 없으면 Claude 는 입력 칸에 `/compact` 를 넣기만 한다(보내기는 사람).
   * - 되감기는 사람이 카드의 [실행]을 눌러야만 간다 — 기록 줄 단추 · `/rewind` 고르기는 카드(미리 보기)를 열 뿐이다.
   *   대화 되감기 뒤 되감은 글은 입력 칸이 비었을 때만 넣는다(보내지 않는다 · 친 글을 덮지 않는다).
   * - 답 줄의 [여기서 분기]는 그 답까지 이어받은 새 채팅 타일을 옆에 연다 — 이 타일 · 원본 대화에는 아무것도 보내지 않는다.
   *   첫 말 전의 분기 타일은 원본 기록을 그 답까지만 보인다(`itemsThroughBranch` — 자를 자리는 서버와 같은 규칙).
   * - 검토 · 목표(Codex)는 사람이 카드의 단추를 눌러야만 간다 — `/review` · `/goal` 은 카드를 열 뿐이고 실패해도 다시 보내지 않는다.
   *   목표 띠의 [멈춤] [다시] [지우기]도 누른 그 한 번뿐 · MCP 상태는 풍선을 열 때 · [새로 고침] 때만 CLI 에 묻는다(열린 동안 스스로 묻지 않는다).
   * - 카드 · 모드 메뉴 · 모델 메뉴 · 맥락 풍선 · MCP 풍선 · `/` 메뉴 · 고르기 메뉴는 한 번에 하나만 열린다.
   * - `[+]` 는 메뉴 없이 파일 고르기 · MCP 풍선은 맥락 풍선의 MCP 줄 · `/mcp` 로만 연다.
   * - 입력 칸 아랫줄은 왼쪽 = 보여 주는 것(`[+]` · 백그라운드), 오른쪽 = 고르는 것(권한 모드 · 모델) + 보내기.
   *   맥락 · 속도는 상자 윗변의 게이지와 새긴 글(`ChatComposer` 의 `edge` · `gauge`)이다.
   * - Esc 는 고정 키 — 열린 층이 먼저 받고, 턴 · 카드 대기 중에는 쓰던 글을 남기고 정지한다. 쉬는 중에는 한 번에 글만 지우고 빈 칸에서 두 번 누르면 되감기를 연다.
   *   카드 답의 고정 키(`Ctrl+숫자` · `Ctrl+Enter`)는 가장 최근 대기 카드 하나(`keyCard`)가 면에 직접 걸어 받는다 — 같은 층에 비켜 선다.
   * - 이 타일이 낸 작업안의 승인 카드(`ChatTilePlanReview`)는 다른 카드와 따로 선다 — 포커스 · 입력 칸과 얽히지 않는다(`PlanReviewCard` 머리말).
   *   카드 키는 대기 카드(`keyCard`)가 없고 펼쳐 있을 때만 받는다(`planKeys`).
   */
  import { onDestroy, tick, untrack } from "svelte";
  import TranscriptBody from "$lib/TranscriptBody.svelte";
  import DomFindBar from "$lib/DomFindBar.svelte";
  import { registerTileFind } from "$lib/app/tile-find";
  import { tileSwapReady } from "$lib/pane/tile-swap";
  import { selectAllIn, selectionIn } from "$lib/doc/context-actions";
  import { fieldEditMenu } from "$lib/doc/field-menu";
  import { createTextSelectBar } from "$lib/text-select-bar.svelte.js";
  import TouchSelection from "$lib/term/TouchSelection.svelte";
  import type { TileMenu } from "$lib/pane/tile-menu-controller.svelte.js";
  import ChatComposer, { type ComposerGate } from "$lib/pane/ChatComposer.svelte";
  import ChatModelMenu, { type ChatModelRow } from "$lib/pane/ChatModelMenu.svelte";
  import ChatModelKeyword, { type KeywordView } from "$lib/chat/ChatModelKeyword.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import JumpToEnd from "$lib/chat/JumpToEnd.svelte";
  import ChatTilePermCard from "$lib/chat-tile/ChatTilePermCard.svelte";
  import ChatTilePlanCard from "$lib/chat-tile/ChatTilePlanCard.svelte";
  import ChatTileQuestionCard from "$lib/chat-tile/ChatTileQuestionCard.svelte";
  import ChatTilePlanBlock from "$lib/chat-tile/ChatTilePlanBlock.svelte";
  import ChatTileModeChip from "$lib/chat-tile/ChatTileModeChip.svelte";
  import ChatTileModeMenu from "$lib/chat-tile/ChatTileModeMenu.svelte";
  import ChatTileCodexChip from "$lib/chat-tile/ChatTileCodexChip.svelte";
  import ChatTileCodexMenu from "$lib/chat-tile/ChatTileCodexMenu.svelte";
  import ChatTileSlashMenu from "$lib/chat-tile/ChatTileSlashMenu.svelte";
  import ChatTileAlbumMenu from "$lib/chat-tile/ChatTileAlbumMenu.svelte";
  import { albumMentionMode, toggleMention } from "$lib/orchestration/album-slash";
  import { albumFromChatTile, openAlbumPane } from "$lib/app/album-tile.svelte.js";
  import ChatTileContextMeter, { meterGauge } from "$lib/chat-tile/ChatTileContextMeter.svelte";
  import ChatTileContextPopover from "$lib/chat-tile/ChatTileContextPopover.svelte";
  import ChatTileRewindCard from "$lib/chat-tile/ChatTileRewindCard.svelte";
  import ChatTileRewindPicker from "$lib/chat-tile/ChatTileRewindPicker.svelte";
  import ChatTileReviewCard from "$lib/chat-tile/ChatTileReviewCard.svelte";
  import ChatTilePlanReview from "$lib/chat-tile/ChatTilePlanReview.svelte";
  import { tilePlans } from "$lib/app/plan-tiles.svelte.js";
  import ChatTileMcpRequest from "$lib/chat-tile/ChatTileMcpRequest.svelte";
  import { tileMcpRequests } from "$lib/app/mcp-requests.svelte.js";
  import { veilVisible } from "$lib/app/veil.svelte.js";
  import ChatTileGoalCard from "$lib/chat-tile/ChatTileGoalCard.svelte";
  import ChatTileGoalBar from "$lib/chat-tile/ChatTileGoalBar.svelte";
  import ChatTileMcpPopover from "$lib/chat-tile/ChatTileMcpPopover.svelte";
  import ChatTileTierMark from "$lib/chat-tile/ChatTileTierMark.svelte";
  import ChatTileBgChip from "$lib/chat-tile/ChatTileBgChip.svelte";
  import ChatTileBgPopover from "$lib/chat-tile/ChatTileBgPopover.svelte";
  import { bgChip, bgRows, formatElapsed, tasksByItem, tasksTicking, toolTaskLine, toolTaskRunning as taskRunning } from "$lib/chat-tile/chat-tile-tasks";
  import { reviewDraft, type ReviewDraft } from "$lib/chat-tile/chat-tile-review";
  import { goalBar, type GoalBudget } from "$lib/chat-tile/chat-tile-goal";
  import { mcpSummary } from "$lib/chat-tile/chat-tile-mcp";
  import type { Key } from "$lib/i18n/keys";
  import { filesAfter, rewindable, rewindScopes, userTurnsFrom } from "$lib/chat-tile/chat-tile-rewind";
  import type { RewindScope } from "$lib/side-chat-api";
  import type { ChatTileCli } from "$lib/session/spec";
  import {
    exactSlash,
    skillsInText,
    slashEnterSends,
    slashEntries,
    slashIntent,
    slashMatches,
    slashPending,
    slashTrigger,
    type AynxAction,
    type SlashEntry,
  } from "$lib/chat-tile/chat-tile-slash";
  import { contextView } from "$lib/chat-tile/chat-tile-context";
  import { speedView } from "$lib/chat-tile/chat-tile-speed";
  import { cancellable, slashText } from "$lib/chat-tile/chat-tile-queue";
  import { composerFillFor, registerComposerFill, setComposerText } from "$lib/chat-tile/composer-text";
  import { isImeKey } from "$lib/pane/composer-keys";
  import { stopReady } from "$lib/pane/stop-gap";
  import { chatTileEsc, chatTileEscInput } from "$lib/chat-tile/chat-tile-esc";
  import { appEscapeLayerOpen } from "$lib/app/keys.svelte.js";
  import { cardHintController } from "$lib/chat-tile/chat-tile-card-keys";
  import { planCardTakesKeys } from "$lib/plan-tiles";
  import { tabOfPane } from "$lib/app/tabs.svelte.js";
  import { openFolderConversations } from "$lib/app/folder-conversations.svelte.js";
  import { openUsageView } from "$lib/app/usage-view.svelte.js";
  import { chatModeView, codexControlsView, collabModeOk, isPlanItem } from "$lib/chat-tile/chat-tile-mode";
  import { chatTileTranscriptRemote, type ChatTileDecision, type ReviewTargetWire } from "$lib/chat-tile/chat-tile-api";
  import { agentConversationImage, agentConversationTranscript, type TranscriptItem, type TranscriptPage, type TranscriptPicture } from "$lib/context";
  import type { AgentTurnEnd } from "$lib/transcript";
  import { chainConvs, chainHistories } from "$lib/orchestration/producer-history";
  import { createAlbumSegments } from "$lib/orchestration/album-segments.svelte.js";
  import AlbumMark from "$lib/orchestration/player/AlbumMark.svelte";
  import { ConvImageCache } from "$lib/conv-images.svelte";
  import { entryItem, historyHold, pendingPermissions, TASK_TURN_NOTICE, type LiveEntry } from "$lib/side-chat-live";
  import type { LiveRow, ToolTaskView } from "$lib/transcript";
  import type { TypingHint } from "$lib/typing-phase";
  import { cliAgentCall } from "$lib/tool-roles";
  import {
    askCliSettings,
    askMcpStatus,
    askRewind,
    awaitingTurn,
    cancelChatTileHeld,
    cancelRewind,
    changeRewindScope,
    chatTileLiveOf,
    chatTileSteerOpen,
    chatTileTierNow,
    chatTileTierOptions,
    chatTileWorking,
    clearEndedChatTile,
    compactChatTile,
    confirmRewind,
    decideChatTile,
    dismissChatTileError,
    dismissChatTileStopError,
    goalChatTile,
    interruptChatTile,
    lastSentClientId,
    newChatInPlace,
    provideChatTileDraft,
    reconnectChatTile,
    retuneChatTile,
    reviewChatTile,
    sendChatTile,
    setChatTileCollabMode,
    setChatTileCompactAt,
    setChatTilePermMode,
    stopChatTileTask,
    readChatTileTaskOutput,
    switchChatTileCli,
    takeChatTileDraft,
    takeChatTileReturns,
    type ChatTileLive,
    type ChatTileTarget,
  } from "$lib/app/chat-tile-live.svelte.js";
  import { offeredAiClis, type AiCli } from "$lib/session";
  import { chatFormCli } from "$lib/ai-launch-pick";
  import { settings } from "$lib/settings.svelte.js";
  import { conversationList, openChatTileBranch } from "$lib/app/agent-sessions.svelte.js";
  import { branchOfTurn, itemsThroughBranch } from "$lib/chat-tile/chat-tile-branch";
  import { remoteConversations } from "$lib/app/remote-conversations.svelte.js";
  import { runSummaries } from "$lib/app/orch-pulse.svelte.js";
  import { albumNameOfConv } from "$lib/orchestration/convo-albums";
  import { loadCodexModels, type CodexModels } from "$lib/chat/codex-models";
  import { sideChatEffortChoices, sideChatModelChoices } from "$lib/chat/model-choices";
  import { EFFORTS, MODEL_SUGGESTIONS } from "$lib/orchestration/config";
  import { cliListsFor, lastCompactAt, watchChatTileLast } from "$lib/app/chat-tile-seen";
  import { compactAtMin, type ComposerCompactFlag } from "$lib/pane/compact-flag";
  import { modelEffortLabel, modelLabel, orderModelsOf } from "$lib/model-order";
  import { aiDisplayName } from "$lib/pane-icons";
  import { runAfterClose, runOnMenu } from "$lib/browser/menu-runner";
  import { DocImageCache } from "$lib/doc-images.svelte";
  import { localBackend } from "$lib/fs-backend";
  import { handheld } from "$lib/app/mobile.svelte.js";
  import { knownAiClis, openPathFromChat } from "$lib/app/panes.svelte.js";
  import { codeToTerminal } from "$lib/app/code-to-term.svelte.js";
  import { resolvePathLink, type PathMatch, type ResolvedPath } from "$lib/path-links";
  import { pathLinkOfAttrs } from "$lib/doc-links";
  import { hasReason, stripReason } from "$lib/error-reason";
  import { toast } from "$lib/toast.svelte.js";
  import { chatTileErrorText, chatTileNoticeText, compactAtTipText, rewindActionKey, rewindTraceText, shortDetail, taskMetaText, taskTurnText } from "$lib/chat-tile/chat-tile-text";
  import CompactMark from "$lib/chat/CompactMark.svelte";
  import { compactAfterOf, shownCompactTraces } from "$lib/chat/compact-traces";
  import { chatTileDefaultLocked, chatTileModelChip, chatTileTitle, dropDefaultAlias, isPlanRow, listedTitleOf, withLocals, withPartials, withPlans, withToolIds, type ChatTilePageTitle } from "$lib/chat-tile/chat-tile-view";
  import { CLI_MODE_WORD } from "$lib/chat-tile/chat-tile-mode";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { attachChatTileFiles } from "$lib/app/chat-tile-attach";  import type { SentPic } from "$lib/pane/composer-attachments";
  import {
    clearComposerAttachments,
    composerAttachmentsOf,
    removeComposerAttachment,
    revokeSentPics,
    takeComposerPictures,
  } from "$lib/pane/composer-attachments.svelte.js";
  import { setPaneTools } from "$lib/pane/pane-tools.svelte.js";
  import { t } from "$lib/i18n/i18n.svelte.js";

  let {
    target,
    live,
    visible,
    onretry,
    onmenu,
    onfieldmenu,
    inputEl = $bindable(null),
  }: {
    target: ChatTileTarget;
    live: ChatTileLive | null;
    visible: boolean;
    /** 서버 표에 다시 세우지 못했을 때(`gone`)의 [다시 시도] */
    onretry?: () => void;
    /** 대화 본문 우클릭 — 타일 메뉴 */
    onmenu?: (x: number, y: number, ctx: NonNullable<TileMenu["term"]>) => void;
    /** 입력 칸 우클릭 — 편집 메뉴(줄 · 실행은 `doc/field-menu.ts`) */
    onfieldmenu?: (x: number, y: number, menu: NonNullable<TileMenu["doc"]>) => void;
    inputEl?: HTMLTextAreaElement | null;
  } = $props();

  const PAGE = 40;
  const phone = $derived(handheld());
  const agent = $derived(aiDisplayName(target.cli) ?? target.cli);

  const st = $derived(live?.state ?? null);
  const conv = $derived(live?.historyConv ?? null);
  /** 위에 잇는 앞 대화 — 스웜 뒤 채팅 타일(agy 는 갈라 온 대화가 앞 기록을 담지 않는다) */
  const chainKey = $derived(target.host ? "" : chainConvs(target.history ?? [], conv).join("<"));
  const chain = $derived(chainKey ? chainKey.split("<") : []);
  // 대화 되감기마다 처음부터 다시 읽는다(다른 창이 되감아도) — 그림 캐시도 이 열쇠
  const convKey = $derived(conv ? `${target.cli}:${conv}:${live?.rewindGen ?? 0}${chainKey ? `<${chainKey}` : ""}` : null);

  /** 기록 속 조정자 구간 — 그 구간만 조정자 채팅 꼴(깨움 알약 · Aynx 사람 말 · 스웜 표지) */
  const segs = createAlbumSegments(() => (target.host ? [] : (target.albums ?? [])));

  /** 앞 대화 줄은 읽기 전용 — 되감기 기준점을 걷는다(그 대화의 자리라 이 대화를 되감지 못한다) */
  function earlierPage(cli: ChatTileTarget["cli"], c: string) {
    return async (before: number | null): Promise<TranscriptPage> => {
      const p = await agentConversationTranscript(cli, c, before, PAGE);
      return { ...p, items: segs.tag(c, p.items.map((it) => (it.anchor ? { ...it, anchor: null } : it))) };
    };
  }
  /** 대화 · 사슬이 바뀔 때만 새로 짓는다 — 앞 대화 끝 쪽을 한 번만 읽게(`chainHistories`) */
  const cliKey = $derived(target.cli);
  const fetchPage = $derived.by(() => {
    const cli = cliKey;
    return chainHistories(ownPage, chain.map((c) => earlierPage(cli, c)));
  });

  /** 첫 말 전의 [여기서 분기] 타일 — 원본 기록(`conv` = `forkFrom`)을 그 답까지만 보인다 */
  const branchCut = $derived(
    !target.conv && target.forkFrom && target.forkAt && conv?.toLowerCase() === target.forkFrom.toLowerCase() ? target.forkAt : null,
  );
  /** 원본이 그 뒤로 길어도 기준점이 든 쪽까지 거슬러 읽는다 — 못 찾으면 최신 쪽 그대로(띄울 때 서버가 `[bad-anchor]` 로 알린다) */
  const BRANCH_PAGES_MAX = 50;
  async function pageThroughBranch(c: string, at: string): Promise<TranscriptPage> {
    let before: number | null = null;
    let first: TranscriptPage | null = null;
    for (let n = 0; n < BRANCH_PAGES_MAX; n++) {
      const p = await agentConversationTranscript(target.cli, c, before, PAGE);
      first ??= p;
      const kept = itemsThroughBranch(p.items, at);
      if (kept) return { ...p, items: kept, ...(first.title !== undefined ? { title: first.title } : {}) };
      if (p.cursor === null) break;
      before = p.cursor;
    }
    return first ?? agentConversationTranscript(target.cli, c, null, PAGE);
  }

  async function ownPage(before: number | null): Promise<TranscriptPage> {
    const c = conv;
    if (!c) throw new Error("no-conversation");
    const seq = before === null ? ++pageTitleSeq : 0;
    const cut = before === null && !target.host ? branchCut : null;
    // 원격 채팅 타일의 기록은 그 호스트에 있다 — 서버가 이 타일의 원격 접속으로 읽는다
    const page = target.host
      ? ((await chatTileTranscriptRemote(target.chat, before, PAGE)) ?? { items: [], cursor: null })
      : await (cut ? pageThroughBranch(c, cut) : agentConversationTranscript(target.cli, c, before, PAGE)).then((p) => ({ ...p, items: segs.tag(c, p.items) }));
    // 늦게 온 옛 응답이 새 응답을 덮지 않게 — 대화 id 가 바뀐 뒤의 응답은 `chatTileTitle` 이 id 로 버린다
    if (before === null && seq === pageTitleSeq) pageTitle = { conv: c, title: page.title ?? null, empty: page.items.length === 0 };
    const partials = untrack(() => live?.partials ?? []);
    const locals = untrack(() => live?.locals ?? []);
    const plans = untrack(() => live?.plans ?? []);
    const toolIds = untrack(() => live?.toolIds ?? []);
    if (partials.length === 0 && locals.length === 0 && plans.length === 0 && toolIds.length === 0) return page;
    // 도구 id 는 받은 기록에서 먼저 — 뒤의 끼우기가 넣은 사람 말에 맞대지 않게
    const own = withToolIds(page.items, toolIds, { latest: before === null });
    const items = withPlans(withLocals(withPartials(own, partials), locals, { latest: before === null, oldest: page.cursor === null }), plans);
    return { ...page, items };
  }

  // 사람 말에 실린 그림 — 기록에서 다시 그린다
  const picCache = new ConvImageCache();
  onDestroy(() => picCache.dispose());
  function fetchPicture(p: TranscriptPicture): Promise<ArrayBuffer> {
    const c = conv;
    if (!c) return Promise.reject(new Error("no-conversation"));
    // 원격 기록의 그림은 이 PC 에 없다 — 깨진 그림 자리로 둔다
    if (target.host) return Promise.reject(new Error("remote"));
    return agentConversationImage(target.cli, c, p);
  }
  let picList: readonly TranscriptPicture[] = [];
  $effect(() => {
    const key = convKey;
    untrack(() => picCache.sync(key === null ? [] : picList, key, fetchPicture));
  });
  const pictures = {
    state: (p: TranscriptPicture) => picCache.state(p),
    broken: (p: TranscriptPicture) => picCache.broken(p),
    source: (p: TranscriptPicture) => picCache.source(p),
    sync: (ps: readonly TranscriptPicture[]) => {
      picList = ps;
      picCache.sync(ps, untrack(() => convKey), fetchPicture);
    },
  };

  // 답 속 그림(`![](경로)`) — 상대 경로는 타일 폴더 기준(폴더를 모르면 절대 경로만)
  const imageCache = new DocImageCache();
  onDestroy(() => imageCache.dispose());
  const images = {
    state: (src: string) => imageCache.state(src),
    broken: (src: string) => imageCache.broken(src),
    source: (src: string) => imageCache.source(src),
    sync: (srcs: readonly string[]) => {
      const dir = target.cwd;
      // `docPath` 는 그 폴더 안의 가짜 파일 — 상대 경로가 폴더 기준으로 풀린다(`resolveDocLink`)
      const docPath = dir ? `${dir.replace(/[\\/]+$/, "")}/.chat` : "";
      // 원격 폴더의 파일은 이 PC 백엔드로 읽지 않는다
      imageCache.sync(target.host ? [] : srcs, { backend: localBackend(), docPath, remote: false, gen: "", noNetwork: true });
    },
  };

  function failureOf(e: unknown): string {
    return t("board.viewer.error", { e: stripReason(e instanceof Error ? e.message : String(e)) });
  }

  /** 기록 최신 쪽이 실은 제목(`fetchPage` 가 받을 때마다) — 목록을 따로 불러오지 않아도 머리줄이 같은 제목을 본다 */
  let pageTitle = $state<ChatTilePageTitle | null>(null);
  let pageTitleSeq = 0;
  const title = $derived.by(() => {
    const id = conv ?? target.conv;
    const remoteRows = target.host ? remoteConversations(target.host.alias).rows : null;
    const list = target.host ? (remoteRows ? { groups: [], others: remoteRows, othersMore: false } : null) : conversationList();
    const listed = listedTitleOf(list, target.cli, id ?? null);
    const album = target.host ? null : albumNameOfConv(id ?? null, runSummaries());
    return chatTileTitle({ conv: id ?? null, listed, page: pageTitle, entries: st?.entries ?? [], album });
  });

  // ── 꼬리 → 줄 ──

  const keyOf = (e: LiveEntry) => `e${e.n}`;
  const HINT_NOTICES = new Set(["needs-terminal", "compact-canceled", "reviewing", "reviewed", "review-stopped", "goal-feedback", TASK_TURN_NOTICE]);
  const ERR_NOTICES = new Set(["compact-failed", "review-failed", "goal-failed", "mcp-status-failed"]);
  /** 되감기 카드는 꼬리 끝 카드 줄로 선다 — 권한 카드처럼 대화 칸 높이까지 묶인다 */
  const REWIND_ROW = "rewind-card";
  /** 이 타일이 낸 작업안의 승인 카드 — 대기하는 동안 대화 맨 끝(끼워 넣은 글 뒤에도)에 붙어 AI 가 말을 더 써도 아래에 남는다 · 가림막 아래에는 없다 */
  const PLAN_ROW = "plan-review";
  const planOps = $derived(tilePlans(target.paneId));
  /** 이 타일이 낸 MCP 서버 등록 요청 카드 — 작업안 카드와 같은 꼬리 자리 · 가림막 아래에는 없다 */
  const MCP_REQUEST_ROW = "mcp-request";
  const mcpReqs = $derived(tileMcpRequests(target.paneId));
  const rows = $derived.by<LiveRow[]>(() => {
    const plan: LiveRow[] = planOps.length > 0 && !veilVisible() ? [{ key: PLAN_ROW, item: null }] : [];
    if (mcpReqs.length > 0 && !veilVisible()) plan.push({ key: MCP_REQUEST_ROW, item: null });
    if (!st) return plan;
    const out = tailRows(st);
    if (live?.rewindAsk) out.push({ key: REWIND_ROW, item: null });
    if (reviewOpen) out.push({ key: `${REVIEW_ROW}-${reviewOpen.gen}`, item: null });
    if (goalOpen) out.push({ key: `${GOAL_ROW}-${goalOpen.gen}`, item: null });
    out.push(...queuedRows(live?.queued ?? []));
    out.push(...plan);
    return out;
  });
  /** 끼워 넣은 글 — 읽힐 때까지 대화 맨 끝(카드 뒤에도) · 보통 말풍선 꼴에 흐림만 */
  function queuedRows(qs: NonNullable<ChatTileLive["queued"]>): LiveRow[] {
    return qs.map((q) => {
      const pics = sentPics[q.clientId];
      return {
        key: `q-${q.clientId}`,
        item: { role: "user", text: q.text, truncated: false, images: 0, tool: null, at: null },
        files: q.files,
        sentPics: pics,
        waiting: q.state,
        cancel: cancellable(q)
          ? { label: t("app.actions.cancel"), aria: t("pane.chatTile.queued.cancel", { text: shortDetail(q.text) }), busy: !!q.canceling, touch: phone, run: () => void cancelChatTileHeld(target.chat, q.clientId) }
          : null,
      };
    });
  }
  function tailRows(st: NonNullable<ChatTileLive["state"]>): LiveRow[] {
    return st.entries.map((e) => {
      // Codex 계획 글은 카드 줄로 그린다(`ChatTilePlanBlock`)
      if (e.kind === "text" && isPlanItem(e.item)) return { key: keyOf(e), item: null };
      const item = entryItem(e);
      if (!item) return { key: keyOf(e), item: null };
      if (e.kind === "user") {
        const note = e.failed ? t("app.chatDock.send.failed") : null;
        const pics = e.clientId ? sentPics[e.clientId] : undefined;
        return { key: keyOf(e), item, dim: !e.accepted, note, files: e.files, sentPics: pics };
      }
      return {
        key: keyOf(e),
        item,
        spinning: e.kind === "tool" && !e.finished,
        streaming: e.kind === "text" && !e.done && st.status === "running",
      };
    });
  }
  const byKey = $derived(new Map((st?.entries ?? []).map((e) => [keyOf(e), e] as const)));
  /** 도는 턴의 기록 자르기 — 끼워 넣어 읽힌 말이 있으면 그 앞 말들도 실어 턴 첫 말부터 자른다(`liveCut`) */
  const turnHold = $derived.by(() => {
    const h = st ? historyHold(st) : null;
    if (!h || h.userText === null || !st) return h;
    const users = st.entries.flatMap((e) => (e.kind === "user" && e.n >= st.endedAt ? [e.text] : []));
    return users.length > 1 ? { ...h, earlier: users.slice(0, -1) } : h;
  });

  const running = $derived(st?.status === "running");
  const awaiting = $derived(!!live?.sending || (st ? awaitingTurn(st) : false));
  const working = $derived(live ? chatTileWorking(live) : false);
  const pendingN = $derived(st ? pendingPermissions(st).length : 0);
  // 카드 대기를 따로 센다 — 대기 중의 상태가 늘 `running` 이라고 기대지 않는다(서버도 둘을 따로 본다)
  const busy = $derived(running || pendingN > 0);
  /** 원격 길이 끊겼다 — 턴은 원격에서 돈다. 입력 칸은 잠그고 중지 단추도 내지 않는다(서버가 거절한다) */
  const remoteDown = $derived(!!live?.remoteDown && !live.gone);

  /** 관문을 사람이 취소했으면 조용히 */
  async function reconnect(): Promise<void> {
    try {
      await reconnectChatTile(target);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!hasReason(msg, "cancelled")) toast.error(chatTileErrorText(msg, target.cli));
    }
  }
  /** "…하는 중" 줄 — 압축 줄이 서 있거나 꼬리 끝이 CLI 다시 시도 알림이면 */
  const typingHint = $derived.by((): TypingHint => {
    if (awaiting && !busy && !remoteDown) return "starting";
    const es = st?.entries ?? [];
    if (es.some((e) => e.kind === "notice" && e.code === "compacting")) return "compacting";
    const last = es.at(-1);
    return last?.kind === "notice" && last.code === "cli-retrying" ? "retrying" : null;
  });
  const activity = $derived.by((): "running" | "permission" | "idle" => {
    if (pendingN > 0) return "permission";
    return running ? "running" : "idle";
  });

  // ── 보내기 · 중지 ──

  const gate = $derived.by((): ComposerGate | null => {
    if (remoteDown) return { text: t("pane.chatTile.remote.locked"), quiet: true };
    // 띄우는 중 · 턴이 서기 전도 — 그 사이 둘째 글을 받지 않는다. 문구는 대화 끝 "…하는 중" 줄이 싣는다(`typingHint`)
    if (!awaiting || busy) return null;
    return { text: t("pane.chatTile.starting", { agent }), quiet: true };
  });

  // ── 첨부 ──

  // AI 타일 = 타일 id 열쇠
  const attachKey = $derived(target.paneId);
  const attachments = $derived(composerAttachmentsOf(attachKey));
  onDestroy(() => clearComposerAttachments(untrack(() => attachKey)));
  let pickEl = $state<HTMLInputElement | null>(null);

  /** 막 보낸 그림의 미리 보기(`clientId` 열쇠) — 그 말이 꼬리에서 걷히거나 면이 사라지면 거둔다 */
  let sentPics = $state<Record<string, SentPic[]>>({});
  $effect(() => {
    const keep = new Set([
      ...(st?.entries ?? []).flatMap((e) => (e.kind === "user" && e.clientId ? [e.clientId] : [])),
      ...(live?.queued ?? []).map((q) => q.clientId),
    ]);
    untrack(() => {
      const gone = Object.keys(sentPics).filter((k) => !keep.has(k));
      if (gone.length === 0) return;
      const next = { ...sentPics };
      for (const k of gone) {
        revokeSentPics(next[k]);
        delete next[k];
      }
      sentPics = next;
    });
  });
  onDestroy(() => {
    for (const pics of Object.values(untrack(() => sentPics))) revokeSentPics(pics);
  });

  // 놓기는 타일 캔버스가 받아 `app/transfer` 가 같은 길(`app/chat-tile-attach`)로 넣는다
  function attachFiles(files: File[]): void {
    void attachChatTileFiles(attachKey, files);
  }

  /** 같은 파일을 다시 고를 수 있게 값을 비운다 */
  function onPicked(ev: Event): void {
    const input = ev.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length > 0) attachFiles(files);
  }

  function send(text: string): boolean {
    closeSlash(false);
    // SSH에서는 메뉴가 없어도 직접 적은 명령이 CLI에 넘어가면 안 된다.
    if (!albumOn && albumMentionMode(text)) {
      slashNote = { kind: "text", text: t("orch.inTile.fail.remote-not-supported") };
      return false;
    }
    // 끼워 넣기는 사람 글만 — `/` 글은 턴 중이면 지금처럼 아무 일 없다(메뉴 동작 · 카드 열기도 하지 않는다)
    if (working && slashText(text)) return false;
    const intent = slashIntent(target.cli, text, slashAll, slashOpts);
    // `/swarm` — 그 자리를 조정자로 바꾼다. 열기 전까지(실패 포함) 글은 입력 칸에 남는다
    if (intent.kind === "aynx" && intent.action === "album") {
      void openAlbumFromSlash(text);
      return false;
    }
    // 터미널 전용 명령은 CLI 에 닿지 않는다 — 글은 남긴다
    if (intent.kind === "terminal") {
      slashNote = { kind: "terminal", name: intent.name };
      slashDismissed = text;
      return false;
    }
    if (intent.kind === "aynx") {
      return runSlashAction(intent.action, target, intent.args);
    }
    // 압축할 수 없으면(턴 중 · 카드 대기) 글을 남긴다
    if (intent.kind === "compact") return startCompact();
    // 칩은 모두 준비된 뒤에만 보낸다(`ChatComposer` 의 `canSend`)
    const ready = attachments.flatMap((a) => (a.path === null ? [] : [{ path: a.path, name: a.name }]));
    if (!sendChatTile(target, text, ready, skillsInText(text, picked))) return false;
    picked = [];
    const cid = lastSentClientId(target.chat);
    const pics = takeComposerPictures(attachKey);
    if (cid && pics.length > 0) sentPics = { ...sentPics, [cid]: pics };
    else revokeSentPics(pics);
    return true;
  }

  /** ■ 와 Esc 가 함께 쓴다 — 연달아 눌러도 한 번(`stopReady`) */
  let stopAt: number | null = null;
  function stop(): void {
    const now = Date.now();
    if (!stopReady(stopAt, now)) return;
    stopAt = now;
    void interruptChatTile(target.chat);
    inputEl?.focus({ preventScroll: true });
  }

  // ── 머리줄 — 대화 제목이 이름 자리에 선다(없으면 CLI 이름 · 도구줄 없음) ──

  $effect(() => setPaneTools(target.paneId, { name: () => title }));

  // ── 권한 ──

  let deciding = $state<Record<string, true>>({});
  async function decide(
    requestId: string,
    decision: ChatTileDecision,
    extra?: { message?: string | null; answers?: Readonly<Record<string, string>> },
  ): Promise<void> {
    if (deciding[requestId]) return;
    deciding[requestId] = true;
    try {
      await decideChatTile(target.chat, requestId, decision, extra);
    } finally {
      delete deciding[requestId];
    }
    requestAnimationFrame(() => inputEl?.focus({ preventScroll: true }));
  }

  /** 카드 키(`chat-tile-card-keys`)를 받는 카드 — 가장 최근(맨 아래) 대기 카드 하나. 터치 배치는 키보드가 없어 없다 */
  const keyCard = $derived.by(() => {
    if (phone || !st) return null;
    const p = pendingPermissions(st);
    return p.length > 0 ? p[p.length - 1].requestId : null;
  });
  /** 이 타일의 메뉴 · 풍선이나 앱 전역 층이 떠 있으면 카드 키는 그쪽에 비켜 선다(Esc 와 같은 층) */
  const cardKeyBlocked = (ev: KeyboardEvent) => surfaceOpen || appEscapeLayerOpen(ev.target);
  let planCollapsed = $state(false);
  const planKeys = $derived(
    planCardTakesKeys({ shown: planOps.length > 0 && !planCollapsed, veiled: veilVisible(), touch: phone, otherCard: keyCard !== null }),
  );
  /** 단추의 번호(`theme.css` 의 `data-card-keys-shown`) — 이 면에 포커스가 있고 `Ctrl` 을 누르고 있는 동안만. 면의 캡처에서 키를 본다 */
  let cardKeysShown = $state(false);
  const cardHint = cardHintController((on) => (cardKeysShown = on));
  $effect(() => {
    // keyup 을 못 받는 길(창을 떠남 · 문서 숨김)에서 남지 않게
    const off = () => cardHint.reset();
    const onVis = () => document.hidden && off();
    window.addEventListener("blur", off);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("blur", off);
      document.removeEventListener("visibilitychange", onVis);
      off();
    };
  });

  // ── 모델 · 강도 ──

  const isCodex = $derived(target.cli === "codex");
  // 사람이 고른 값 — CLI 가 알린 실효 이름이 아니다
  const model = $derived(live?.pick ?? target.model);
  const effort = $derived(st?.effort ?? (target.effort || ""));
  let codexList = $state<CodexModels | null>(null);
  let modelOpen = $state(false);
  let modelBtn = $state<HTMLElement | null>(null);
  const modelLocked = $derived(working || !!live?.gone || !live?.attached);
  /** 처음 모델을 모르는 대화 — Default 줄을 잠근다(서버도 거절한다) */
  const defaultLocked = $derived(
    chatTileDefaultLocked({
      pick: model,
      defaultKnown: live?.defaultKnown ?? false,
      alive: !!st && st.status !== "stopped",
      conversation: !!(st?.conversationId ?? target.conv),
    }),
  );
  $effect(() => {
    if (modelLocked || !visible) modelOpen = false;
  });

  // `ready` 가 없으면 그 CLI 가 지난번 `ready` 로 알린 것(`cliListsFor` — 읽기는 반응하지 않는다) → 내장 표.
  // 오케스트레이션 표(`RoleCli`)에 없는 Antigravity 의 내장 표는 비어 있다
  const TILE_MODELS: Readonly<Record<ChatTileCli, readonly string[]>> = { ...MODEL_SUGGESTIONS, agy: [] };
  const TILE_EFFORTS: Readonly<Record<ChatTileCli, readonly string[]>> = { ...EFFORTS, agy: [] };
  const known = $derived(st?.ready ?? cliListsFor(target.cli));

  const models = $derived.by<ChatModelRow[]>(() => {
    const ready = known;
    const suggestions =
      ready && ready.models.length > 0 ? ready.models : [...TILE_MODELS[target.cli], ...(isCodex ? (codexList?.models ?? []) : [])];
    const choices = sideChatModelChoices(model, isCodex ? codexList?.configured : null, suggestions);
    const list = dropDefaultAlias(orderModelsOf(target.cli, choices), model);
    return [
      {
        value: "",
        label: t("app.chatDock.cliDefault"),
        checked: model === "",
        hint: chip.modelHint,
        locked: defaultLocked,
      },
      ...list.map((m) => ({ value: m, label: modelLabel(m), checked: model === m })),
    ];
  });
  const efforts = $derived.by<string[]>(() => {
    const list = sideChatEffortChoices(known?.efforts ?? null, model, TILE_EFFORTS[target.cli]);
    return effort === "" || list.includes(effort) ? list : [effort, ...list];
  });
  /** Codex 속도 등급 — 지금 모델이 알린 것만(Claude 는 늘 빈 목록) */
  const tierOpts = $derived(live ? chatTileTierOptions(live) : []);
  const tierNow = $derived(live?.tier ?? null);
  /** 고른 등급은 늘 칩에 표 — 그 목록을 몰라도 숨기지 않는다(속도 줄의 "CLI 기본" 으로 끈다) */
  const tierShown = $derived(live ? chatTileTierNow(live) : null);
  /** 속도 줄의 등급 줄 — 지금 모델의 목록 + 목록 밖의 고른 등급 */
  const tierRowsList = $derived(tierShown && !tierOpts.some((o) => o.id === tierShown.id) ? [...tierOpts, tierShown] : tierOpts);

  /** 고르지 않았으면 CLI 가 알린 실제 값 ?? 타일이 기억한 값을 흐리게 — 모르면 Default */
  const chip = $derived(
    chatTileModelChip({
      agent,
      pick: model,
      effort,
      levels: efforts,
      cliDefault: live?.cliDefault ?? null,
      seen: target.seen ?? null,
      defaultLocked,
      tierName: tierShown?.name ?? null,
    }),
  );

  const keyword = $derived.by((): KeywordView => {
    return {
      cli: target.cli,
      label: chip.label,
      efforts,
      effort,
      dim: chip.dimLabel,
      ghost: chip.dimEffort,
      title: chip.title,
      open: modelOpen,
      locked: modelLocked,
      onopen: (el) => {
        modelBtn = el;
        modeOpen = false;
        ctxOpen = false;
        closeSlash(true);
        closeRewindUi();
        closeExtras();
        modelOpen = !modelOpen;
        if (modelOpen && isCodex) void loadCodexModels().then((v) => (codexList = v));
        // Claude 의 실효 강도는 설정 읽기의 답에만 있다 — 사람이 메뉴를 열 때 한 번
        else if (modelOpen) void askCliSettings(target);
      },
    };
  });

  function closeModel(back: boolean): void {
    modelOpen = false;
    if (back) modelBtn?.focus({ preventScroll: true });
  }

  /** 고른 뒤에도 메뉴는 열려 있다(모델과 강도를 한 번에) */
  function pickModel(value: string): void {
    runOnMenu(
      () => (value !== model && !(value === "" && defaultLocked) ? { tg: target, model: value } : null),
      () => {},
      (x) => void retuneChatTile(x.tg, { model: x.model }),
    );
  }

  function pickEffort(value: string): void {
    runOnMenu(
      () => (value !== effort ? { tg: target, effort: value } : null),
      () => {},
      (x) => void retuneChatTile(x.tg, { effort: x.effort }),
    );
  }

  // ── CLI 바꾸기 = 이 자리에 다른 CLI 의 새 대화 ──

  let aiList = $state<AiCli[] | null>(null);
  void knownAiClis().then((v) => (aiList = v));
  /** 런처 [채팅] 과 같은 출처 — 지금 CLI 가 목록에서 빠졌어도(끈 에이전트) 고른 칸은 남긴다 */
  const cliChoices = $derived.by((): { id: ChatTileCli; name: string }[] => {
    if (!aiList) return [];
    const list = offeredAiClis(aiList, settings.disabledAgents).flatMap((c) => (chatFormCli(c.id, !!target.host) ? [{ id: c.id, name: c.name }] : []));
    return list.some((c) => c.id === target.cli) ? list : [{ id: target.cli, name: agent }, ...list];
  });

  /** 확인 없이 바로 — 쓰던 글은 새 몸이 받고 붙인 첨부는 옮기지 않는다 */
  function pickCli(id: string): void {
    const cli = cliChoices.find((c) => c.id === id)?.id;
    if (!cli || cli === target.cli) return;
    runOnMenu(
      () => (!working ? { tg: target, cli, draft: inputEl?.value ?? "" } : null),
      () => closeModel(false),
      (x) => void switchChatTileCli(x.tg, x.cli, x.draft),
    );
  }

  // 몸 밖의 갈아 끼우기(지난 대화 목록)도 쓰던 글을 옮기게
  $effect(() => {
    const chat = target.chat;
    return untrack(() => provideChatTileDraft(chat, () => inputEl?.value ?? ""));
  });

  // 같은 자리 새 채팅의 몸만 받는다 — 옛 몸의 쓰던 글을 넣고 입력 칸으로
  let draftTaken = false;
  $effect(() => {
    const el = inputEl;
    if (!el || draftTaken) return;
    draftTaken = true;
    untrack(() => {
      const d = takeChatTileDraft(target.chat);
      if (d === null) return;
      if (d !== "") setComposerText(el, d, { focus: !phone });
      else if (!phone) el.focus({ preventScroll: true });
    });
  });

  // AI 에게 묻기가 채우는 문(`app/ask-ai`) — 채우기까지이고 보내기는 사람이 한다
  $effect(() => {
    const el = inputEl;
    const id = target.paneId;
    if (!el) return;
    return untrack(() => registerComposerFill(id, composerFillFor(el)));
  });

  // ── 권한 모드(CLI 자신의 모드) ──

  const modeView = $derived(chatModeView(target.cli, live?.cliMode ?? null, live?.permMode ?? null));
  // Codex 는 칩 하나에 두 축(작업 모드 · 실행 권한) — 축마다 CLI 가 알린 것 ?? 사람이 고른 것
  const codexView = $derived(codexControlsView(live?.cliMode ?? null, live?.permMode ?? null, live?.cliCollab ?? null, live?.collabMode ?? null));
  let modeOpen = $state(false);
  let modeBtn = $state<HTMLElement | null>(null);
  const modeMenuId = `ct-codex-${++faceSeq}`;
  // Codex 풍선은 이어서 고르니 바꾸는 중에도 닫지 않는다 — 그동안 누름은 풍선이 버린다
  const modeBusy = $derived(!!live?.modeBusy);
  const modeLocked = $derived(!!live?.gone || !live?.attached || (!isCodex && modeBusy));
  $effect(() => {
    if (modeLocked || !visible) modeOpen = false;
  });

  function toggleMode(el: HTMLElement): void {
    modeBtn = el;
    modelOpen = false;
    ctxOpen = false;
    closeSlash(true);
    closeRewindUi();
    closeExtras();
    modeOpen = !modeOpen;
  }

  function closeMode(back: boolean): void {
    modeOpen = false;
    if (back) modeBtn?.focus({ preventScroll: true });
  }

  /** 고르면 입력 칸으로 — 칩은 보내는 동안 흐려져 포커스를 쥐지 못한다(Esc 는 칩으로) */
  function pickMode(mode: string): void {
    runOnMenu(
      () => (mode !== modeView.current && modeView.choices.includes(mode) ? { tg: target, mode } : null),
      () => {
        closeMode(false);
        inputEl?.focus({ preventScroll: true });
      },
      (x) => void setChatTilePermMode(x.tg, x.mode),
    );
  }

  /** Codex — 고른 축만 바꾼다. Full Access 확인 중에는 타일이 바뀔 수 있다. */
  function pickCodexPerm(mode: string): void {
    runOnMenu(
      () => (!modeBusy && mode !== codexView.perm.current && codexView.perm.choices.includes(mode) ? { tg: target, mode } : null),
      () => { if (mode === "fullAccess") closeMode(true); },
      async (x) => {
        if (x.mode === "fullAccess" && !await askConfirm(t("pane.chatTile.codex.fullRisk"), {
          kind: "warning", danger: true, okLabel: t("pane.chatTile.codex.fullConfirm"),
        })) return;
        if (target.chat === x.tg.chat && !modeBusy) void setChatTilePermMode(x.tg, x.mode);
      },
    );
  }

  function pickCodexCollab(mode: string): void {
    runOnMenu(
      () => (!modeBusy && collabModeOk(mode) && mode !== codexView.collab.current && codexView.collab.choices.includes(mode) ? { tg: target, mode } : null),
      () => {},
      (x) => void setChatTileCollabMode(x.tg, x.mode),
    );
  }

  // ── 계획 덩어리 · 결정 흔적 ──

  // 안내 줄은 지금 Codex Plan 일 때 마지막 계획 덩어리 하나에만
  const codexPlanMode = $derived(isCodex && codexView.plan);
  const lastLivePlan = $derived.by(() => {
    const es = st?.entries ?? [];
    for (let i = es.length - 1; i >= 0; i--) {
      const e = es[i];
      if (e.kind === "text" && isPlanItem(e.item)) return keyOf(e);
    }
    return null;
  });

  // ── 작업(하위 에이전트 · 셸) ──

  /** 걸린 시간을 세는 화면 시계 — 도는 작업이 있고 보이는 동안만 1초마다 */
  let now = $state(Date.now());
  const ticking = $derived(!!live && visible && tasksTicking(live.tasks, live.background));
  $effect(() => {
    if (!ticking) return;
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(id);
  });

  const taskByItem = $derived(live ? tasksByItem(live.tasks) : null);
  const toolTaskRunning = (tool: NonNullable<TranscriptItem["tool"]>): boolean => !!taskByItem && taskRunning(taskByItem, tool.id);

  /** 도구 줄에 그 호출이 띄운 작업의 진행 — 도는 동안 지금 하는 일 · 토큰/도구 수 · 걸린 시간, 끝나면 ✓ + 합계(멈춤 · 실패는 표지) */
  function toolTask(tool: NonNullable<TranscriptItem["tool"]>): ToolTaskView | null {
    // `now` 는 도는 작업의 시간을 셀 때만 읽는다 — 작업 없는 줄 · 끝난 줄은 1초 시계에 다시 그려지지 않는다
    const line = taskByItem ? toolTaskLine(taskByItem, tool.id, () => now) : null;
    if (!line) return null;
    const parts = [line.meta ? taskMetaText(line.meta) : null, line.elapsed !== null ? formatElapsed(line.elapsed) : null];
    const stats = parts.filter((x): x is string => x !== null).join(" · ") || null;
    const flag =
      line.status === "stopped"
        ? { text: t("pane.chatTile.tasks.stopped"), tone: "stopped" as const }
        : line.status === "failed"
          ? { text: t("pane.chatTile.tasks.failed"), tone: "failed" as const }
          : null;
    const tag = line.tag;
    const model = tag
      ? { text: modelEffortLabel(tag.model, tag.effort), title: tag.effort ? `${tag.model} · ${tag.effort}` : tag.model }
      : null;
    return { running: line.running, done: line.status === "completed", activity: line.activity, stats, flag, model };
  }

  const bgView = $derived(live && !live.gone ? bgChip(live.background) : null);
  const bgList = $derived(live ? bgRows(live.background, live.tasks, live.stopping, now, cliAgentCall) : []);
  let bgAnchor = $state<HTMLElement | null>(null);
  /** 상세 카드가 보이는 작업 — null · 목록에서 빠짐 = 첫 작업 */
  let bgPick = $state<string | null>(null);
  const bgShown = $derived((bgList.find((r) => r.id === bgPick) ?? bgList[0])?.id ?? null);
  $effect(() => {
    if (!bgView || !visible) bgAnchor = null;
  });

  function toggleBg(el: HTMLElement): void {
    if (bgAnchor) {
      bgAnchor = null;
      return;
    }
    openBg(null, el);
  }

  /** 알약 · 칩 누름 — 카드가 이미 열려 있으면 고른 작업만 바꾼다 */
  function openBg(id: string | null, el: HTMLElement): void {
    bgPick = id;
    if (bgAnchor) return;
    closeAllSurfaces();
    if (live) dismissChatTileStopError(target.chat);
    bgAnchor = el;
  }

  function readTaskOutput(id: string): Promise<{ text: string; more: boolean }> {
    return readChatTileTaskOutput(target.chat, id);
  }

  function closeBg(back: boolean): void {
    bgAnchor = null;
    if (back) inputEl?.focus({ preventScroll: true });
  }

  /** 사람이 누른 작업 하나 — 카드는 열린 채(그 작업은 목록에서 빠질 때까지 "멈추는 중") */
  function stopTask(id: string): void {
    void stopChatTileTask(target.chat, id);
  }

  /** 꼬리에 아직 그 카드가 있으면 흔적을 그리지 않는다(같은 결정을 두 번 보이지 않게) */
  const traceNotes = $derived.by(() => {
    const inTail = new Set((st?.entries ?? []).flatMap((e) => (e.kind === "permission" ? [e.requestId] : [])));
    const allows = (live?.traces ?? []).filter((x) => !inTail.has(x.requestId)).map((x) => ({ key: x.requestId, at: x.at }));
    const compacts = shownCompactTraces(live?.compactions ?? [], st?.entries ?? []);
    const goals = (live?.goalNotes ?? []).map((x) => ({ key: x.key, at: x.at }));
    // 검토 끝 표지도 압축 줄과 같다 — 꼬리에 있는 동안은 그 수만큼 최근 것을 그리지 않는다
    const tailReviews = (st?.entries ?? []).filter((e) => e.kind === "notice" && (e.code === "reviewed" || e.code === "review-stopped")).length;
    const rvs = live?.reviews ?? [];
    const reviews = rvs.slice(0, Math.max(0, rvs.length - tailReviews)).map((x) => ({ key: x.key, at: x.at }));
    // 자동 턴 표시 줄도 같다 — 꼬리에 있는 동안(그 턴의 답이 기록에 들기 전)은 그 수만큼 최근 것을 그리지 않는다
    const tailTurns = (st?.entries ?? []).filter((e) => e.kind === "notice" && e.code === TASK_TURN_NOTICE).length;
    const tts = live?.taskTurns ?? [];
    const turns = tts.slice(0, Math.max(0, tts.length - tailTurns)).map((x) => ({ key: x.key, at: x.at }));
    return [...allows, ...(live?.rewinds ?? []).map((x) => ({ key: x.key, at: x.at })), ...compacts, ...goals, ...reviews, ...turns, ...segs.notes];
  });

  function traceWhat(allow: { kind: string; detail: string }): string {
    return allow.kind === "mode" ? CLI_MODE_WORD.acceptEdits : allow.detail;
  }

  // ── 경로 링크 ──

  // 폴더를 모르면(홈에서 연 타일) 절대 경로만 건다 · 원격 채팅 타일은 걸지 않는다(빌릴 SSH 세션이 없다)
  const pathPlace = $derived(target.host ? null : { kind: "local" as const, cwd: target.cwd || null });
  const resolveHere = (m: Pick<PathMatch, "path" | "form">): ResolvedPath => (pathPlace ? resolvePathLink(m, pathPlace) : null);
  const pathLinks = $derived.by(() => {
    const label = (r: NonNullable<ResolvedPath>, m: PathMatch) => ("path" in r ? r.path : `~/${r.home}`) + (m.line !== undefined ? `:${m.line}` : "");
    return {
      title: (m: PathMatch) => {
        const r = resolveHere(m);
        return r ? label(r, m) : null;
      },
      open: (m: PathMatch) => {
        const r = resolveHere(m);
        if (r) void openPathFromChat(r, m.line, target.paneId);
      },
    };
  });
  const codeActions = {
    onterm: (code: string, button: HTMLElement) => {
      const r = button.getBoundingClientRect();
      codeToTerminal(target.paneId, code, { x: r.right, y: r.bottom + 4, align: "right" }, button);
    },
  };

  // ── 첫 그림 ──

  /** 다 읽은 기록의 열쇠(실패도 — 까닭 줄이 섰다) */
  let loadedKey = $state<string | null>(null);
  function onHistory(ok: boolean): void {
    loadedKey = convKey;
    if (ok) clearEndedChatTile(target.chat);
  }
  let readyTold = false;
  // 스웜이 끝나 돌아온 자리에서 조정자 화면의 사본을 걷는 신호(한 번) — 방금 끝난 스웜의 표지까지 서야 한다(뒤늦으면 기록을 민다)
  $effect(() => {
    if (readyTold) return;
    if (!live?.attached || (convKey !== null && loadedKey !== convKey)) return;
    const last = target.host ? undefined : target.albums?.at(-1)?.runId;
    if (last && !segs.notes.some((n) => n.key.endsWith(`:${last}`))) return;
    readyTold = true;
    untrack(() => tileSwapReady(target.paneId));
  });

  // ── 대화 안 찾기 · 본문 우클릭 ──

  let bodyEl = $state<HTMLElement | null>(null);
  let transcript = $state<ReturnType<typeof TranscriptBody> | null>(null);
  let trAway = $state(false);
  let trUnseen = $state(false);
  function jumpToEnd(): void {
    transcript?.toEnd();
    if (!phone) inputEl?.focus({ preventScroll: true });
  }
  let finder = $state<ReturnType<typeof DomFindBar> | null>(null);

  $effect(() => {
    const id = target.paneId;
    return untrack(() => registerTileFind(id, () => finder?.show() ?? false));
  });

  function onFindClose(): void {
    inputEl?.focus({ preventScroll: true });
  }

  /** `.face` 의 Svelte 위임(`oncontextmenu`)으로 받는다 — `addEventListener` 로 달면 안쪽 그림 메뉴(위임)보다 먼저 돌아 메뉴가 둘 뜬다 */
  function onBodyContextMenu(ev: MouseEvent): void {
    const el = ev.target instanceof Element ? ev.target : null;
    const body = bodyEl;
    if (ev.defaultPrevented || !el || !body?.contains(el)) return;
    if (el.closest("input, textarea, [contenteditable], button:not([data-href])")) return;
    const linkEl = el.closest<HTMLElement>("[data-href], [data-path-link]");
    // 폰의 손가락 길게 누르기는 브라우저가 글을 고른다 — 브라우저 띠를 막고 앱 띠가 선다. 링크 위에서만 선택을 풀고 링크 줄만 연다
    // (문서 타일과 같다). 폰이 아닌 터치 화면은 브라우저 것 그대로다(앱 띠가 없다).
    const touch = textSel.byTouch(ev);
    if (touch && !phone) return;
    if (touch) ev.preventDefault();
    if (!onmenu || (touch && linkEl === null)) return;
    ev.preventDefault();
    if (touch) textSel.clear();
    const text = touch ? "" : selectionIn(body);
    const pathM = linkEl?.hasAttribute("data-path-link")
      ? pathLinkOfAttrs(linkEl.getAttribute("data-path"), linkEl.getAttribute("data-href"))
      : null;
    onmenu(ev.clientX, ev.clientY, {
      link: linkEl?.getAttribute("data-href") ?? linkEl?.getAttribute("data-path") ?? null,
      pathLink: pathM ? resolveHere(pathM) : null,
      hasSelection: text !== "",
      hasOutput: false,
      snippet: null,
      ask: null,
      selection: text === "" ? null : text,
      linkOnly: touch,
      convo: {
        selectAll: () => selectAllIn(body),
        openLink: () => {
          if (linkEl?.isConnected) linkEl.click();
        },
      },
    });
  }

  $effect(() => {
    const el = inputEl;
    if (!el) return;
    el.addEventListener("contextmenu", onFieldContextMenu);
    return () => el.removeEventListener("contextmenu", onFieldContextMenu);
  });

  /** 폰 · 손가락은 브라우저 것 그대로 — 길게 누르기의 [붙여넣기] 띠가 그 길로 뜬다 */
  function onFieldContextMenu(ev: MouseEvent): void {
    const el = ev.currentTarget;
    if (ev.defaultPrevented || !onfieldmenu || phone || (ev as PointerEvent).pointerType === "touch") return;
    if (!(el instanceof HTMLTextAreaElement)) return;
    ev.preventDefault();
    onfieldmenu(ev.clientX, ev.clientY, fieldEditMenu(el, t));
  }

  // ── 맥락 사용량 · 압축 ──

  let faceEl = $state<HTMLElement | null>(null);
  // 폰의 고른 글 띠 — 고르기 · 손잡이는 브라우저 것이다
  const textSel = createTextSelectBar({ body: () => bodyEl, box: () => faceEl, on: () => phone });
  const ctxView = $derived(contextView(live?.context ?? null));
  const outputSpeed = $derived(speedView(live?.speed ?? null));
  const canCompact = $derived(!!live && !working && pendingN === 0 && !live.gone && !!live.attached);
  let ctxOpen = $state(false);
  let ctxBtn = $state<HTMLElement | null>(null);
  $effect(() => {
    if ((!ctxView && !outputSpeed) || !visible || live?.gone) ctxOpen = false;
  });

  // ── 자동 압축 기준(CLI 하나에 하나 · 서버 `chat_tile_last`) — Claude · Codex 만 ──

  const compactMin = $derived(compactAtMin(target.cli));
  let lastRev = $state(0);
  $effect(() => watchChatTileLast(() => lastRev++));
  const savedCompactAt = $derived.by(() => {
    void lastRev;
    return lastCompactAt(target.cli);
  });
  /** 놓은 자리 — 사본이 따라오거나 실패하면 걷는다 */
  let pendingCompactAt = $state<{ v: number | null } | null>(null);
  const compactAtNow = $derived(pendingCompactAt ? pendingCompactAt.v : savedCompactAt);

  async function commitCompactAt(v: number | null): Promise<void> {
    const mine = { v };
    pendingCompactAt = mine;
    await setChatTileCompactAt(target, v);
    if (pendingCompactAt === mine) pendingCompactAt = null;
  }

  const compactFlag = $derived<ComposerCompactFlag | null>(
    compactMin === null
      ? null
      : {
          at: compactAtNow,
          min: compactMin,
          used: ctxView?.pct ?? null,
          tip: (v) => compactAtTipText(v, ctxView?.window ?? null),
          oncommit: phone ? undefined : (v) => void commitCompactAt(v),
        },
  );

  function toggleCtx(el: HTMLElement): void {
    if (!ctxView && !outputSpeed) return;
    ctxBtn = el;
    modelOpen = false;
    modeOpen = false;
    closeSlash(true);
    closeRewindUi();
    closeExtras();
    ctxOpen = !ctxOpen;
  }

  function closeCtx(back: boolean): void {
    ctxOpen = false;
    if (back) ctxBtn?.focus({ preventScroll: true });
  }

  /** 프로세스가 없으면 띄우지 않는다 — Claude 는 같은 명령을 입력 칸에 넣어 사람이 보내게 하고, Codex 는 서버가 `[not-started]` 로 알린다 */
  function startCompact(): boolean {
    if (!canCompact) return false;
    if (target.cli === "claude" && st?.status === "stopped") {
      if (inputEl) setComposerText(inputEl, "/compact ");
      return true;
    }
    void compactChatTile(target);
    return true;
  }

  function compactFromPopover(): void {
    runAfterClose(
      () => closeCtx(false),
      () => {
        startCompact();
        inputEl?.focus({ preventScroll: true });
      },
    );
  }

  // ── 되감기 ──

  // 원격도 같다 — 기준점 · 표지는 서버가 그 호스트의 기록에서 본다(`server/chat_tile/record.rs`)
  const rewindScopesNow = $derived(rewindScopes(target.cli, live?.rewindCaps ?? null));
  const rewindAsk = $derived(live?.rewindAsk ?? null);
  /** `all` = 받은 쪽 최신 기록 전체(Codex 카드의 셈 재료) */
  let picker = $state<{ items: TranscriptItem[]; all: TranscriptItem[] | null; box: HTMLElement } | null>(null);
  let opening = false;

  /** 고르기 메뉴를 닫고 카드를 거둔다 — 다른 메뉴가 열릴 때. 실행 중인 카드는 남는다(결과를 카드가 받는다) */
  function closeRewindUi(): void {
    picker = null;
    if (untrack(() => live?.rewindAsk)) cancelRewind(target.chat);
  }

  function closeMenusForRewind(): void {
    modelOpen = false;
    modeOpen = false;
    ctxOpen = false;
    closeSlash(true);
    closeExtras();
  }

  /** 받은 쪽 최신 기록 — 실패하면 null(그래도 묻는다) */
  async function latestItems(): Promise<TranscriptItem[] | null> {
    try {
      return (await fetchPage(null)).items;
    } catch {
      return null;
    }
  }

  /** 분기할 대화 — 보이는 기록이 이 타일의 대화일 때만(첫 말 전 포크 타일은 원본 기록을 보인다) */
  const branchConv = $derived(target.forkFrom && !target.conv ? null : conv);
  let branching = false;
  async function branchFrom(at: string | null): Promise<void> {
    const c = branchConv;
    const cli = target.cli;
    if (!c || branching) return;
    branching = true;
    try {
      // Plan 은 작업 모드라 넘기지 않는다(앨범 뒤 채팅의 `backPick` 과 같다)
      const perm = live ? live.permMode : target.permMode;
      const keep = { model: target.model, effort: target.effort, permMode: perm === "plan" ? null : perm };
      // agy 는 기준점을 받지 않는다(서버가 `[unsupported]`) — 늘 대화 끝까지
      await openChatTileBranch({ cli, conv: c, cwd: target.cwd, at: cli === "agy" ? null : at, paneId: target.paneId, tab: phone, keep });
    } finally {
      branching = false;
    }
  }

  /** 카드를 열고 미리 보기를 묻는다 — 되감기는 카드의 [실행]만 시작한다 */
  async function openRewind(item: TranscriptItem, known: TranscriptItem[] | null = null): Promise<void> {
    const anchor = item.anchor;
    const l = chatTileLiveOf(target.chat);
    if (!anchor || !l || opening || chatTileWorking(l) || l.rewindAsk?.phase === "applying") return;
    closeMenusForRewind();
    picker = null;
    if (l.rewindAsk) cancelRewind(target.chat);
    let localTurns: number | null = null;
    let localFiles: string[] | null = null;
    // 받은 쪽에서 센 턴 수 · 바뀐 파일은 Codex 카드만 쓴다
    if (target.cli === "codex") {
      opening = true;
      const items = known ?? (await latestItems());
      opening = false;
      if (items) {
        localTurns = userTurnsFrom(items, anchor);
        localFiles = filesAfter(items, anchor);
      }
    }
    askRewind(target, { anchor, text: item.text, localTurns, localFiles });
  }

  async function openPicker(): Promise<void> {
    if (rewindScopesNow.length === 0) {
      slashNote = { kind: "terminal", name: "rewind" };
      return;
    }
    const box = faceEl?.querySelector<HTMLElement>("[data-flip-composer] .wrap") ?? inputEl;
    if (!box || opening) return;
    closeMenusForRewind();
    if (untrack(() => live?.rewindAsk?.phase) === "applying") return;
    if (untrack(() => live?.rewindAsk)) cancelRewind(target.chat);
    opening = true;
    const all = await latestItems();
    opening = false;
    const scopes = untrack(() => rewindScopesNow);
    picker = { items: (all ?? []).filter((it) => rewindable(it, scopes)).reverse(), all, box };
  }

  function closePicker(back: boolean): void {
    picker = null;
    if (back) inputEl?.focus({ preventScroll: true });
  }

  function pickRewind(it: TranscriptItem): void {
    runOnMenu(
      () => ({ it, all: untrack(() => picker?.all ?? null) }),
      () => closePicker(false),
      (x) => void openRewind(x.it, x.all),
    );
  }

  function cancelRewindCard(): void {
    cancelRewind(target.chat);
    inputEl?.focus({ preventScroll: true });
  }

  function setRewindScope(scope: RewindScope): void {
    changeRewindScope(target, scope);
  }

  $effect(() => {
    if (!visible || live?.gone) picker = null;
  });

  // 카드가 닫히면(되감음 · 취소) 포커스를 입력 칸으로 — 카드 단추에 있던 포커스가 몸으로 떨어지지 않게
  let hadAsk = false;
  $effect(() => {
    const has = rewindAsk !== null;
    if (hadAsk && !has) {
      untrack(() => {
        const a = document.activeElement;
        if (!a || a === document.body || !a.isConnected) inputEl?.focus({ preventScroll: true });
      });
    }
    hadAsk = has;
  });

  // 대화 되감기 뒤 되감은 글 — 입력 칸이 비었을 때만 · 보내지 않는다. 이 면이 서기 전의 것은 다시 넣지 않는다
  let fillGen: number | null = null;
  $effect(() => {
    const l = live;
    const el = inputEl;
    if (!l || !el) return;
    const f = l.composerFill;
    if (fillGen === null) {
      fillGen = f?.gen ?? 0;
      return;
    }
    if (!f || f.gen === fillGen) return;
    fillGen = f.gen;
    untrack(() => {
      if (el.value.trim() === "") setComposerText(el, f.text);
    });
  });

  // 빠진 끼워 넣은 글 — 입력 칸으로(쓰던 글이 있으면 그 앞에 줄을 바꿔 얹는다 · 보내지 않는다)
  $effect(() => {
    const el = inputEl;
    if (!el || (live?.returns.length ?? 0) === 0) return;
    untrack(() => {
      const back = takeChatTileReturns(target.chat).join("\n");
      if (back === "") return;
      // 포커스는 옮기지 않는다 — CLI 가 끝난 것은 사람이 다른 곳을 보는 동안일 수 있다
      setComposerText(el, el.value.trim() === "" ? back : `${back}\n${el.value}`, { focus: false });
    });
  });

  // ── `/` 메뉴 ──

  const slashId = `ct-slash-${++faceSeq}`;
  /** `/swarm` — 어느 창에서든 메인 PC에서 실행하는 채팅 타일만 */
  const albumOn = $derived(!target.host);
  const slashOpts = $derived({ album: albumOn });
  const slashAll = $derived(slashEntries(target.cli, live?.commands ?? null, slashOpts));
  /** `/` 뒤 글 — null 이면 닫힘 */
  let slashQuery = $state<string | null>(null);
  let slashActive = $state(-1);
  /** Esc · 바깥 누름으로 닫은 그 글 — 글이 바뀌기 전에는 다시 열지 않는다 */
  let slashDismissed: string | null = null;
  let slashBox = $state<HTMLElement | null>(null);
  /** 메뉴에서 고른 Codex 스킬 이름 — 보낼 때 글에 `$이름` 이 남은 것만 싣는다 */
  let picked = $state<string[]>([]);
  let slashNote = $state<
    { kind: "terminal"; name: string } | { kind: "copyHint" | "diffHint" } | { kind: "info"; key: Key } | { kind: "text"; text: string } | null
  >(null);

  const SLASH_MAX = 50;
  const slashMatched = $derived(slashQuery === null ? [] : slashMatches(slashAll, slashQuery));
  const slashRows = $derived(slashMatched.slice(0, SLASH_MAX));
  const slashMore = $derived(slashMatched.length - slashRows.length);
  /** 친 글이 정말 글로 보내지는가 — 아니면 빈 결과 줄("보내면 글로 갑니다")을 내지 않는다 */
  const slashSendable = $derived(slashQuery !== null && slashIntent(target.cli, `/${slashQuery}`, slashAll, slashOpts).kind === "send");
  const slashPend = $derived(slashPending(live?.commands ?? null));
  const slashOpen = $derived(
    slashQuery !== null && visible && !live?.gone && (slashRows.length > 0 || slashSendable || slashPend),
  );
  const pickable = (e: SlashEntry) => e.cls !== "terminal";
  const slashAt = $derived.by(() => {
    const cur = slashRows[slashActive];
    if (cur && pickable(cur)) return slashActive;
    const exact = exactSlash(slashRows, slashQuery ?? "");
    return exact >= 0 ? exact : slashRows.findIndex(pickable);
  });

  function closeSlash(dismiss: boolean): void {
    if (slashQuery === null) return;
    slashDismissed = dismiss ? (inputEl?.value ?? null) : null;
    slashQuery = null;
    slashActive = -1;
  }

  function syncSlash(): void {
    const el = inputEl;
    if (!el) return;
    syncAlbum(el);
    // `/swarm` 을 다 치면 `/` 메뉴 대신 워커 멘션 칩 바가 바로 열린다.
    if (albumOn && albumMentionMode(el.value)) {
      slashDismissed = null;
      closeSlash(false);
      return;
    }
    const q = slashTrigger(el.value, el.selectionStart ?? el.value.length);
    if (q === null) {
      slashDismissed = null;
      closeSlash(false);
      return;
    }
    if (slashDismissed === el.value) return;
    slashDismissed = null;
    if (slashQuery === null) {
      slashBox = el.closest<HTMLElement>("[data-flip-composer] .wrap") ?? el;
      modelOpen = false;
      modeOpen = false;
      ctxOpen = false;
      closeRewindUi();
      closeExtras();
    }
    if (q !== slashQuery) {
      slashQuery = q;
      slashActive = -1;
    }
  }

  // ── `/swarm ` 뒤 워커 멘션 줄 ──

  /** 열린 동안의 입력 칸 글 — null 이면 닫힘 */
  let albumText = $state<string | null>(null);
  let albumBox = $state<HTMLElement | null>(null);
  /** Esc · 바깥 누름으로 닫은 그 글 — 글이 바뀌기 전에는 다시 열지 않는다 */
  let albumDismissed: string | null = null;
  let albumStartingNow = $state(false);

  function syncAlbum(el: HTMLTextAreaElement): void {
    if (!albumOn || !albumMentionMode(el.value)) {
      albumDismissed = null;
      albumText = null;
      return;
    }
    if (albumDismissed === el.value) return;
    albumDismissed = null;
    if (albumText === null) albumBox = el.closest<HTMLElement>("[data-flip-composer] .wrap") ?? el;
    albumText = el.value;
  }

  function closeAlbum(dismiss: boolean): void {
    if (albumText === null) return;
    albumDismissed = dismiss ? (inputEl?.value ?? null) : null;
    albumText = null;
  }

  function pickMention(name: string, names: string[]): void {
    const el = inputEl;
    if (!el) return;
    setComposerText(el, toggleMention(el.value, name, names));
  }

  async function openAlbumFromSlash(text: string): Promise<void> {
    if (albumStartingNow) return;
    albumStartingNow = true;
    // 닫은 글로 남긴다 — Enter 의 keyup 이 같은 글로 메뉴를 다시 열면 타일이 걷힐 때 blur 가 그 메뉴를 닫으러 온다
    closeAlbum(true);
    slashNote = { kind: "text", text: t("orch.inTile.opening") };
    try {
      const err = await albumFromChatTile({ paneId: target.paneId, chat: target.chat, cli: target.cli, host: target.host, model, effort }, text);
      slashNote = err ? { kind: "text", text: err } : null;
    } finally {
      albumStartingNow = false;
    }
  }

  function stepSlash(dir: 1 | -1): number {
    const n = slashRows.length;
    if (n === 0) return -1;
    let i = slashAt;
    for (let k = 0; k < n; k++) {
      i = i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n;
      if (pickable(slashRows[i])) return i;
    }
    return -1;
  }

  /** 메뉴가 열려 있을 때만 · 수식 키 없는 다섯 키만 — 나머지(앱 단축키 · Shift+Enter · IME 조합)는 그대로 흘려보낸다 */
  function onFieldKey(ev: KeyboardEvent): void {
    // MCP 풍선은 포커스를 입력 칸에 둔 채 열릴 수 있다 — Esc 는 풍선만 닫는다(글 · 다른 층은 그대로)
    if (mcpAnchor && !slashOpen && ev.key === "Escape" && !isImeKey(ev) && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopPropagation();
      closeMcp(true);
      return;
    }
    if (albumText !== null && !slashOpen && ev.key === "Escape" && !isImeKey(ev) && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopPropagation();
      closeAlbum(true);
      return;
    }
    if (!slashOpen || isImeKey(ev) || ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey) return;
    let handled = true;
    if (ev.key === "Escape") closeSlash(true);
    else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      const i = stepSlash(ev.key === "ArrowDown" ? 1 : -1);
      if (i >= 0) slashActive = i;
      else handled = false;
    } else if (ev.key === "Enter" || ev.key === "Tab") {
      const e = slashRows[slashAt];
      // 인자 없이 정확히 친 그대로 보내는 명령 — Enter 는 넣지 않고 보내기 길로(Tab 은 넣기)
      if (ev.key === "Enter" && slashEnterSends(slashRows, slashAt, slashQuery ?? "")) handled = false;
      else if (e && pickable(e)) pickSlash(e);
      // 흐린 줄을 고른 채 Tab — 아무것도 넣지 않고 안내만(Enter 는 보내기 길이 막고 안내한다)
      else if (e && ev.key === "Tab") slashNote = { kind: "terminal", name: e.name };
      else handled = false;
    } else handled = false;
    if (!handled) return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  function pickSlash(e: SlashEntry): void {
    runOnMenu(
      () => ({ e, tg: target }),
      () => closeSlash(true),
      (x) => runSlashEntry(x.e, x.tg),
    );
  }

  function runSlashEntry(e: SlashEntry, tg: ChatTileTarget): void {
    const el = inputEl;
    if (e.cls === "terminal") {
      slashNote = { kind: "terminal", name: e.name };
      el?.focus({ preventScroll: true });
      return;
    }
    // `/swarm` 은 인자(목표 · 멘션)를 받는다 — 이름만 넣고 멘션 줄로 이어진다
    if (e.cls === "aynx" && e.action === "album") {
      if (el) setComposerText(el, `/${e.name} `);
      return;
    }
    if (e.cls === "aynx" && e.action) {
      if (el && e.action !== "newChat") setComposerText(el, "");
      runSlashAction(e.action, tg);
      return;
    }
    if (!el || e.insert === "") return;
    setComposerText(el, e.insert);
    if (e.skill && !picked.includes(e.name)) picked = [...picked, e.name];
  }

  /** 거짓 = 친 글을 남긴다(카드를 열지 못하고 안내만 했을 때) */
  function runSlashAction(action: AynxAction, tg: ChatTileTarget, args = ""): boolean {
    switch (action) {
      case "model": {
        const el = faceEl?.querySelector<HTMLElement>("[data-chat-model-chip]");
        if (!el || modelLocked) return true;
        closeRewindUi();
        keyword.onopen(el);
        if (!modelOpen) modelOpen = true;
        return true;
      }
      case "mode": {
        const el = faceEl?.querySelector<HTMLElement>("[data-chat-tile-mode-chip]");
        if (!el || modeLocked) return true;
        closeRewindUi();
        closeExtras();
        modeBtn = el;
        modelOpen = false;
        ctxOpen = false;
        modeOpen = true;
        return true;
      }
      case "context": {
        const el = faceEl?.querySelector<HTMLElement>("[data-chat-tile-context], [data-chat-tile-telemetry]");
        if (!el) return true;
        closeRewindUi();
        closeExtras();
        ctxBtn = el;
        modelOpen = false;
        modeOpen = false;
        ctxOpen = true;
        return true;
      }
      case "newChat":
        // 새 몸이 서면 입력 칸도 바뀐다. 거절되면 이 몸에 친 글을 남긴다.
        void newChatInPlace(tg);
        return false;
      case "conversations": {
        const tab = tabOfPane(tg.paneId);
        openFolderConversations(tab ? { tabId: tab.id, paneId: tg.paneId } : undefined);
        return true;
      }
      case "usage":
        openUsageView();
        return true;
      case "compact":
        startCompact();
        return true;
      case "copyHint":
      case "diffHint":
        slashNote = { kind: action };
        return true;
      case "rewind":
        void openPicker();
        return true;
      case "mcpStatus":
        openMcp(null);
        return true;
      case "review":
        return openReview(args);
      case "goal":
        return openGoal(args);
      case "fast":
        openFast();
        return true;
      case "album":
        // 보내기 길(`send`)이 먼저 가른다 — 여기 오면 글을 남긴다
        return false;
    }
  }

  const slashNoteText = $derived.by(() => {
    const n = slashNote;
    if (!n) return "";
    if (n.kind === "terminal") return t("pane.chatTile.slash.terminalOnly", { name: n.name });
    if (n.kind === "info") return t(n.key);
    if (n.kind === "text") return n.text;
    return t(n.kind === "copyHint" ? "pane.chatTile.slash.copyHint" : "pane.chatTile.slash.diffHint");
  });

  $effect(() => {
    if (!visible) closeSlash(false);
  });

  // ── 검토 · 목표 · MCP 상태 · 속도 ──

  const REVIEW_ROW = "review-card";
  const GOAL_ROW = "goal-card";
  let cardGen = 0;
  /** 카드는 열 때의 값으로 선다 — 다시 열면 새 카드(`gen`) */
  let reviewOpen = $state<{ draft: ReviewDraft; gen: number } | null>(null);
  let goalOpen = $state<{ objective: string; gen: number } | null>(null);
  /** 카드에서 보낸 op 의 거절 — 카드에 보이고 다시 보내지 않는다 */
  let cardErr = $state<string | null>(null);
  let cardSending = $state(false);
  let bandErr = $state<string | null>(null);
  let mcpAnchor = $state<HTMLElement | null>(null);

  const goalView = $derived(isCodex ? goalBar(live?.goal ?? null) : null);
  const mcpSum = $derived(mcpSummary(live?.mcpStatus?.servers ?? []));

  function closeCards(): void {
    reviewOpen = null;
    goalOpen = null;
    cardErr = null;
  }

  /** 다른 메뉴 · 카드가 열릴 때 — 검토 · 목표 카드의 글은 버린다 */
  function closeExtras(): void {
    mcpAnchor = null;
    bgAnchor = null;
    closeCards();
  }

  /** 검토 · 목표 카드 · MCP 풍선을 열기 전 — 떠 있는 것 · 다른 카드를 모두 닫는다 */
  function closeAllSurfaces(): void {
    modelOpen = false;
    modeOpen = false;
    ctxOpen = false;
    closeSlash(true);
    closeRewindUi();
    closeExtras();
  }

  $effect(() => {
    // 카드는 한 번에 하나 — 권한 카드가 오면 검토 · 목표 카드를 걷는다
    if (pendingN > 0 || live?.gone) untrack(() => closeCards());
  });
  $effect(() => {
    if (!visible || live?.gone) mcpAnchor = null;
  });
  // 목표가 새로 알려지면 지난 띠 단추의 거절 글은 걷는다
  $effect(() => {
    void live?.goal;
    untrack(() => (bandErr = null));
  });

  function openReview(args: string): boolean {
    if (!isCodex || !live || live.gone) return true;
    if (working) {
      slashNote = { kind: "info", key: "pane.chatTile.review.busy" };
      return false;
    }
    closeAllSurfaces();
    reviewOpen = { draft: reviewDraft(args), gen: ++cardGen };
    return true;
  }

  function openGoal(args: string): boolean {
    if (!isCodex || !live || live.gone) return true;
    if (working) {
      slashNote = { kind: "info", key: "pane.chatTile.goal.busy" };
      return false;
    }
    closeAllSurfaces();
    goalOpen = { objective: args, gen: ++cardGen };
    return true;
  }

  function closeCardBack(): void {
    closeCards();
    inputEl?.focus({ preventScroll: true });
  }

  /** 거절 글은 카드 · 띠에 옮기고 위 배너는 걷는다(같은 글을 두 번 보이지 않게) */
  function takeError(): string | null {
    const e = chatTileLiveOf(target.chat)?.error ?? null;
    if (!e) return null;
    dismissChatTileError(target.chat);
    return chatTileErrorText(e);
  }

  async function startReview(tgt: ReviewTargetWire): Promise<void> {
    if (cardSending) return;
    cardSending = true;
    cardErr = null;
    const ok = await reviewChatTile(target, tgt);
    cardSending = false;
    if (ok) closeCardBack();
    else cardErr = takeError();
  }

  async function setGoal(objective: string, budget: GoalBudget): Promise<void> {
    if (cardSending) return;
    cardSending = true;
    cardErr = null;
    const ok = await goalChatTile(target, "set", objective, budget);
    cardSending = false;
    if (ok) closeCardBack();
    else cardErr = takeError();
  }

  async function goalAction(action: "pause" | "resume" | "clear"): Promise<void> {
    bandErr = null;
    const ok = await goalChatTile(target, action);
    if (!ok) bandErr = takeError();
  }

  /** `anchor` 없음 = 입력 칸 상자 위에 */
  function openMcp(anchor: HTMLElement | null): void {
    const a = anchor ?? faceEl?.querySelector<HTMLElement>("[data-flip-composer] .wrap") ?? null;
    if (!a || !live || live.gone) return;
    closeAllSurfaces();
    mcpAnchor = a;
    void askMcpStatus(target);
  }

  function closeMcp(back: boolean): void {
    mcpAnchor = null;
    if (back) inputEl?.focus({ preventScroll: true });
  }

  function refreshMcp(): void {
    runOnMenu(
      () => ({ tg: target }),
      () => {},
      (x) => void askMcpStatus(x.tg),
    );
  }

  function mcpFromContext(): void {
    runOnMenu(
      () => ctxBtn,
      () => closeCtx(false),
      (el) => openMcp(el),
    );
  }

  /** Codex `/fast` — 모델 메뉴를 열고 속도 줄로. 이 모델에 등급이 없으면 안내만 */
  function openFast(): void {
    if (!isCodex || !live) return;
    if (tierRowsList.length === 0) {
      slashNote = { kind: "info", key: "pane.chatTile.tier.none" };
      return;
    }
    const el = faceEl?.querySelector<HTMLElement>("[data-chat-model-chip]");
    if (!el || modelLocked) return;
    closeRewindUi();
    keyword.onopen(el);
    if (!modelOpen) modelOpen = true;
    // 메뉴가 고른 모델 줄에 포커스를 준 뒤에 옮긴다
    void tick().then(() =>
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>('[data-flip-model-menu] [data-flip-tier][tabindex="0"]')?.focus({ preventScroll: true }),
      ),
    );
  }

  /** `""` = CLI 기본 · 메뉴는 열린 채(모델 · 강도와 같다) */
  function pickTier(id: string): void {
    runOnMenu(
      () => ((id || null) !== tierNow ? { tg: target, tier: id } : null),
      () => {},
      (x) => void retuneChatTile(x.tg, { tier: x.tier }),
    );
  }

  // ── Esc(`chat-tile-esc`) ──
  // 안쪽 층(고르기 목록 · 카드 · 메뉴 · `/` 메뉴)이 제 Esc 를 먼저 받아 끊는다 — 몸까지 온 Esc 만 여기서 판정한다.

  let escArmAt: number | null = null;
  /** 지난 Esc 가 몸(거품 단계)까지 왔는가 — 안쪽 층이 받은 Esc 는 두 번 누름의 첫 번째가 아니다 */
  let escReached = true;
  let composeEndAt: number | null = null;

  const surfaceOpen = $derived(
    slashOpen || !!picker || (!!rewindAsk && rewindAsk.phase !== "applying") || !!mcpAnchor || !!bgAnchor || ctxOpen || modeOpen || modelOpen || !!reviewOpen || !!goalOpen,
  );

  /** 한 번에 하나만 열리지만 혹시 겹치면 위에 뜬 것부터 하나 — 찾기 띠가 먼저다(띠 안의 Esc 는 띠가 받아 끊는다) */
  function closeInnermost(): void {
    if (finder?.isOpen()) {
      finder.close();
      onFindClose();
    } else if (slashOpen) closeSlash(true);
    else if (picker) closePicker(true);
    else if (rewindAsk && rewindAsk.phase !== "applying") cancelRewindCard();
    else if (mcpAnchor) closeMcp(true);
    else if (bgAnchor) closeBg(true);
    else if (ctxOpen) closeCtx(true);
    else if (modeOpen) closeMode(true);
    else if (modelOpen) closeModel(true);
    else closeCardBack();
  }

  function onFaceKeyCapture(ev: KeyboardEvent): void {
    cardHint.keydown(ev, (keyCard !== null || planKeys) && !cardKeyBlocked(ev));
    if (ev.key !== "Escape") {
      escArmAt = null;
      return;
    }
    if (!escReached) escArmAt = null;
    escReached = false;
  }

  function onFaceKey(ev: KeyboardEvent): void {
    if (ev.key !== "Escape") return;
    escReached = true;
    if (ev.defaultPrevented) {
      escArmAt = null;
      return;
    }
    const r = chatTileEsc(ev, {
      now: Date.now(),
      composeEndAt,
      appLayer: appEscapeLayerOpen(ev.target),
      // 찾기 띠는 카드 키를 막지 않아 `surfaceOpen` 밖이다 — Esc 에서만 닫을 것으로 센다(정지보다 먼저)
      open: surfaceOpen || !!finder?.isOpen(),
      stoppable: busy && !live?.gone,
      working,
      ...chatTileEscInput(inputEl?.value ?? "", attachments.length),
      armAt: escArmAt,
      stopAt,
    });
    escArmAt = r.armAt;
    if (r.action === "pass" || r.action === "arm" || r.action === "ignore") return;
    ev.preventDefault();
    ev.stopPropagation();
    if (r.action === "close") closeInnermost();
    else if (r.action === "clear" && inputEl) setComposerText(inputEl, "");
    else if (r.action === "stop") stop();
    // Antigravity 는 되감기가 없다 — 두 번 누름은 아무 일도 하지 않는다(터미널 안내도 없다)
    else if (r.action === "rewind" && live && !live.gone && target.cli !== "agy") void openPicker();
  }

  // 입력 칸 갈고리 — 사건은 칸 자신에 건다(위임된 `onkeydown` 보다 먼저 돈다)
  $effect(() => {
    const el = inputEl;
    if (!el) return;
    return untrack(() => {
      const onInput = () => {
        slashNote = null;
        syncSlash();
      };
      const onKeyup = (ev: KeyboardEvent) => {
        if (!isImeKey(ev)) syncSlash();
      };
      const onBlur = (ev: FocusEvent) => {
        const to = ev.relatedTarget;
        if (to instanceof Element && to.closest("[data-chat-tile-slash-menu], [data-chat-tile-album-menu]")) return;
        // 쓰기는 미룬다 — Svelte 가 DOM 을 걷는 도중 blur 가 동기로 오면 그때 상태 쓰기는 `state_unsafe_mutation`(tooltip.svelte.ts 와 같은 함정)
        queueMicrotask(() => {
          closeSlash(true);
          closeAlbum(true);
        });
      };
      el.addEventListener("input", onInput);
      el.addEventListener("keydown", onFieldKey);
      el.addEventListener("keyup", onKeyup);
      el.addEventListener("blur", onBlur);
      return () => {
        el.removeEventListener("input", onInput);
        el.removeEventListener("keydown", onFieldKey);
        el.removeEventListener("keyup", onKeyup);
        el.removeEventListener("blur", onBlur);
      };
    });
  });

  $effect(() => {
    const el = inputEl;
    if (!el) return;
    if (slashOpen) {
      el.setAttribute("aria-autocomplete", "list");
      el.setAttribute("aria-controls", `${slashId}-list`);
      if (slashAt >= 0) el.setAttribute("aria-activedescendant", `${slashId}-${slashAt}`);
      else el.removeAttribute("aria-activedescendant");
    } else {
      el.removeAttribute("aria-autocomplete");
      el.removeAttribute("aria-controls");
      el.removeAttribute("aria-activedescendant");
    }
  });

  // `routeTileFocus` 가 타일 몸의 `[data-tile-focus]` 자손에 포커스를 준다 — 입력 칸이 그 자리다
  $effect(() => {
    const el = inputEl;
    if (el) untrack(() => el.setAttribute("data-tile-focus", ""));
  });
</script>

{#snippet card(key: string)}
  {@const e = byKey.get(key)}
  {#if key === PLAN_ROW}
    <ChatTilePlanReview ops={planOps} touch={phone} keys={planKeys} keyBlocked={cardKeyBlocked} bind:collapsed={planCollapsed} />
  {:else if key === MCP_REQUEST_ROW}
    <ChatTileMcpRequest reqs={mcpReqs} touch={phone} />
  {:else if reviewOpen && key === `${REVIEW_ROW}-${reviewOpen.gen}`}
    <ChatTileReviewCard
      draft={reviewOpen.draft}
      busy={working}
      sending={cardSending}
      error={cardErr}
      touch={phone}
      onstart={(tg) => void startReview(tg)}
      oncancel={closeCardBack}
    />
  {:else if goalOpen && key === `${GOAL_ROW}-${goalOpen.gen}`}
    <ChatTileGoalCard
      objective={goalOpen.objective}
      replacing={!!live?.goal}
      busy={working}
      sending={cardSending}
      error={cardErr}
      touch={phone}
      onset={(o, b) => void setGoal(o, b)}
      oncancel={closeCardBack}
    />
  {:else if key === REWIND_ROW && rewindAsk}
    <ChatTileRewindCard
      ask={rewindAsk}
      cli={target.cli}
      cwd={target.cwd}
      scopes={rewindScopesNow}
      busy={working}
      touch={phone}
      onconfirm={() => confirmRewind(target)}
      oncancel={cancelRewindCard}
      onscope={setRewindScope}
    />
  {:else if e && e.kind === "permission" && e.toolName === "ExitPlanMode"}
    <ChatTilePlanCard
      perm={e}
      input={live?.permInputs[e.requestId]}
      {agent}
      busy={!!deciding[e.requestId]}
      keys={keyCard === e.requestId}
      keyBlocked={cardKeyBlocked}
      ondecide={(d, message) => void decide(e.requestId, d, { message })}
    />
  {:else if e && e.kind === "permission" && (e.toolName === "AskUserQuestion" || e.toolName === "request_user_input" || e.toolName === "ask_question")}
    <ChatTileQuestionCard
      perm={e}
      input={live?.permInputs[e.requestId]}
      cli={target.cli}
      {agent}
      busy={!!deciding[e.requestId]}
      touch={phone}
      keys={keyCard === e.requestId}
      keyBlocked={cardKeyBlocked}
      onanswer={(answers) => void decide(e.requestId, "answer", { answers })}
      ondecline={() => void decide(e.requestId, "deny")}
    />
  {:else if e && e.kind === "permission"}
    <ChatTilePermCard
      perm={e}
      input={live?.permInputs[e.requestId]}
      sessionAllow={live?.permSessions[e.requestId]}
      {agent}
      busy={!!deciding[e.requestId]}
      keys={keyCard === e.requestId}
      keyBlocked={cardKeyBlocked}
      ondecide={(d) => void decide(e.requestId, d)}
    />
  {:else if e && e.kind === "text" && isPlanItem(e.item)}
    <ChatTilePlanBlock text={e.text} streaming={!e.done} hint={codexPlanMode && key === lastLivePlan} />
  {:else if e && e.kind === "outcome"}
    <div class="note" class:err={e.outcome === "error"} data-chat-tile-outcome={e.outcome}>
      {e.outcome === "interrupted"
        ? t("app.chatDock.outcome.interrupted")
        : e.message
          ? t("app.chatDock.outcome.error.detail", { e: e.message })
          : t("app.chatDock.outcome.error")}
    </div>
  {:else if e && e.kind === "notice" && (e.code === "compacting" || e.code === "compacted")}
    <CompactMark
      busy={e.code === "compacting"}
      detail={e.detail}
      after={compactAfterOf(live?.compactions ?? [], st?.entries ?? [], e.n)}
      data-chat-tile-notice={e.code}
    />
  {:else if e && e.kind === "notice"}
    {@const text = chatTileNoticeText(e.code, e.detail)}
    {#if text !== null}
      <div
        class="note"
        class:hint={HINT_NOTICES.has(e.code)}
        class:err={ERR_NOTICES.has(e.code)}
        data-chat-tile-notice={e.code}
      >
        {#if e.code === "needs-terminal"}<UiIcon name="terminal" size={13} />
        {:else if e.code === "reviewing"}{#if running}<BusyRing size={13} />{:else}<UiIcon name="list-checks" size={13} />{/if}
        {:else if e.code === "reviewed"}<UiIcon name="list-checks" size={13} />
        {:else if e.code === "review-stopped"}<UiIcon name="stop" size={13} />
        {:else if e.code === "goal-feedback"}<UiIcon name="route" size={13} />
        {:else if e.code === TASK_TURN_NOTICE}<UiIcon name="sync" size={13} />
        {/if}<span>{text}</span>
      </div>
    {/if}
  {:else if e && e.kind === "exited" && e.reason !== "remote-cli-missing" && e.reason !== "mcp-renew" && e.reason !== "compact-retune" && e.reason !== "remote-observed"}
    <!-- 원격에 CLI 가 없으면 보내기 거절 띠 한 줄로만 알린다 · 다시 띄우려고 끈 것 · 따라가기를 끝낸 것은 다음 보내기가 같은 대화를 잇는다 -->
    {#if e.reason === "remote-lost"}
      <div class="note err" data-chat-tile-exited={e.reason}>{t("pane.chatTile.exitedRemote")}</div>
    {:else}
      <div class="note" data-chat-tile-exited={e.reason}>{t("pane.chatTile.exited")}</div>
    {/if}
  {/if}
{/snippet}

{#snippet recordPlan(it: TranscriptItem, last: boolean)}
  {#if it.role === "assistant"}
    <ChatTilePlanBlock text={it.text ?? ""} truncated={it.truncated} hint={codexPlanMode && last && lastLivePlan === null} />
  {:else}
    <ChatTilePlanBlock
      text={it.plan?.body ?? null}
      truncated={it.plan?.bodyTruncated ?? false}
      title={t("pane.chatTile.plan.title", { agent })}
      file={it.plan?.file ?? null}
      outcome={it.plan?.outcome ?? null}
      feedback={it.plan?.feedback ?? null}
    />
  {/if}
{/snippet}

{#snippet traceCard(key: string)}
  {@const am = segs.mark(key)}
  {@const rw = am ? undefined : live?.rewinds.find((v) => v.key === key)}
  {@const cp = rw ? undefined : live?.compactions.find((v) => v.key === key)}
  {@const gn = rw || cp ? undefined : live?.goalNotes.find((v) => v.key === key)}
  {@const rv = rw || cp || gn ? undefined : live?.reviews.find((v) => v.key === key)}
  {@const tt = rw || cp || gn || rv ? undefined : live?.taskTurns.find((v) => v.key === key)}
  {@const x = rw || cp || gn || rv || tt ? undefined : live?.traces.find((v) => v.requestId === key)}
  {#if am}
    <AlbumMark end={am.end} detail={am.detail} cli={target.cli} onopen={(id) => openAlbumPane(target.paneId, id)} />
  {:else if tt}
    <div class="note hint" data-chat-tile-task-turn-trace>
      <UiIcon name="sync" size={13} /><span>{taskTurnText(tt.task)}</span>
    </div>
  {:else if rv}
    <div class="note hint" data-chat-tile-review-trace={rv.code}>
      <UiIcon name={rv.code === "review-stopped" ? "stop" : "list-checks"} size={13} /><span>{chatTileNoticeText(rv.code, rv.label)}</span>
    </div>
  {:else if gn}
    <div class="note hint" data-chat-tile-goal-note>
      <UiIcon name="route" size={13} /><span>{chatTileNoticeText("goal-claude", null)}</span>
    </div>
  {:else if cp}
    <CompactMark detail={cp.detail} after={cp.after} data-chat-tile-compact-trace />
  {:else if rw}
    <div class="note trace" data-chat-tile-rewind-trace={rw.scope}>
      <UiIcon name="undo" size={13} /><span>{rewindTraceText(rw)}</span>
    </div>
  {:else if x}
    {@const what = traceWhat(x.allow)}
    <div class="note trace" data-chat-tile-trace={x.allow.kind} title={t("pane.chatTile.trace.session", { what })}>
      <UiIcon name="shield-check" size={13} /><span>{t("pane.chatTile.trace.session", { what: shortDetail(what) })}</span>
    </div>
  {/if}
{/snippet}

{#snippet branchAction(turn: AgentTurnEnd)}
  {@const b = branchOfTurn(turn, { cli: target.cli, remote: !!target.host, conv: branchConv })}
  {#if b}
    <button
      type="button"
      class="rw-btn br-btn"
      data-chat-tile-branch={b.at ?? ""}
      title={t("pane.chatTile.branch.action")}
      aria-label={t("pane.chatTile.branch.action")}
      onclick={() => void branchFrom(b.at)}><UiIcon name="branch-split" size={14} /></button
    >
  {/if}
{/snippet}

{#snippet rewindAction(it: TranscriptItem)}
  {#if live && !live.gone && (target.conv !== null || !!st?.conversationId) && rewindable(it, rewindScopesNow)}
    <button
      type="button"
      class="rw-btn"
      class:touch={phone}
      data-chat-tile-rewind={it.anchor}
      title={working ? t("pane.chatTile.rewind.action.busy") : t(rewindActionKey(rewindScopesNow))}
      aria-label={t(rewindActionKey(rewindScopesNow))}
      aria-disabled={working ? "true" : undefined}
      onclick={() => {
        if (!working) void openRewind(it);
      }}><UiIcon name="undo" size={14} /></button
    >
  {/if}
{/snippet}

{#snippet lead()}
  <button
    type="button"
    class="plus"
    class:touch={phone}
    data-chat-tile-plus
    disabled={!!live?.gone}
    title={t("pane.flip.composer.attach")}
    aria-label={t("pane.flip.composer.attach")}
    onclick={() => pickEl?.click()}><UiIcon name="plus" size={20} /></button
  >
  {#if bgView}
    <span class="lead-gap" aria-hidden="true"></span>
    <ChatTileBgChip rows={bgList} cli={target.cli} open={!!bgAnchor} touch={phone} bound={faceEl} ontoggle={toggleBg} onpick={openBg} />
  {/if}
{/snippet}

{#snippet meterEdge()}
  <ChatTileContextMeter view={ctxView} speed={outputSpeed} busy={working} open={ctxOpen} touch={phone} ontoggle={toggleCtx} />
{/snippet}

{#snippet slashNoteRow()}
  {#if slashNote}
    <div class="slash-note" role="status" data-chat-tile-slash-note={slashNote.kind}>
      <UiIcon name={slashNote.kind === "terminal" ? "terminal" : "info"} size={13} />
      <span class="grow">{slashNoteText}</span>
      <button
        type="button"
        class="banner-x"
        title={t("app.actions.close")}
        aria-label={t("app.actions.close")}
        onclick={() => {
          slashNote = null;
          inputEl?.focus({ preventScroll: true });
        }}><UiIcon name="close" size={12} /></button
      >
    </div>
  {/if}
{/snippet}

{#snippet keywordSlot()}
  {#if isCodex}
    <ChatTileCodexChip view={codexView} open={modeOpen} busy={modeLocked} touch={phone} controls={modeMenuId} ontoggle={toggleMode} />
  {:else}
    <ChatTileModeChip cli={target.cli} view={modeView} open={modeOpen} busy={modeLocked} touch={phone} ontoggle={toggleMode} />
  {/if}
  <ChatModelKeyword view={keyword} touch={phone} />
  {#if tierShown}<ChatTileTierMark tier={tierShown} />{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="face"
  class:holding={pendingN > 0}
  bind:this={faceEl}
  role="region"
  aria-label={t("pane.name.chatTile", { agent })}
  data-chat-tile-face={target.chat}
  data-card-keys-shown={cardKeysShown || undefined}
  onkeydowncapture={onFaceKeyCapture}
  onkeyupcapture={(ev) => cardHint.keyup(ev)}
  onfocusout={(ev) => {
    if (!(ev.relatedTarget instanceof Node && faceEl?.contains(ev.relatedTarget))) cardHint.reset();
  }}
  onkeydown={onFaceKey}
  onpointerdowncapture={() => (escArmAt = null)}
  oncontextmenu={onBodyContextMenu}
  oncompositionend={() => (composeEndAt = Date.now())}
  ontouchstart={textSel.onTouch}
  ontouchend={textSel.onTouch}
  ontouchcancel={textSel.onTouch}
>
  {#if textSel.bar}
    <TouchSelection start={null} end={null} barTop={textSel.bar.top} oncopy={textSel.copy} onselectall={() => bodyEl && selectAllIn(bodyEl)} />
  {/if}
  {#if live?.gone}
    <div class="banner err" role="alert" data-chat-tile-gone>
      <span class="grow">{chatTileErrorText(live.error ?? "", target.cli)}</span>
      {#if onretry}
        <button type="button" class="btn btn-secondary btn-sm" data-chat-tile-retry onclick={onretry}>{t("pane.chatTile.err.retry")}</button>
      {/if}
    </div>
  {:else if remoteDown && live}
    <div class="banner err" role="alert" data-chat-tile-detached>
      <span class="grow">{t("pane.chatTile.remote.down", { host: target.host?.alias ?? "" })}</span>
      <button type="button" class="btn btn-secondary btn-sm" data-chat-tile-reconnect disabled={live.reconnecting} onclick={() => void reconnect()}
        >{t("pane.chatTile.remote.reconnect")}</button
      >
    </div>
  {:else if live?.error}
    <div class="banner err" role="alert" data-chat-tile-error>
      <span class="grow">{chatTileErrorText(live.error, target.cli)}</span>
      <button
        type="button"
        class="banner-x"
        title={t("app.actions.close")}
        aria-label={t("app.actions.close")}
        onclick={() => dismissChatTileError(target.chat)}><UiIcon name="close" size={14} /></button
      >
    </div>
  {/if}

  <DomFindBar bind:this={finder} root={bodyEl} scroller={() => bodyEl} label={t("pane.flip.find")} onclose={onFindClose} />
  <TranscriptBody
    {convKey}
    {fetchPage}
    {failureOf}
    column
    chat
    diagrams
    copyable
    paths={pathLinks}
    {codeActions}
    {images}
    {pictures}
    {activity}
    {typingHint}
    live={rows}
    liveCard={card}
    hold={turnHold}
    refresh={st?.ended ?? 0}
    onrefreshed={(ok) => ok && clearEndedChatTile(target.chat)}
    onloaded={onHistory}
    emptyText={t("pane.chatTile.empty")}
    cardItem={isPlanRow}
    itemCard={recordPlan}
    notes={traceNotes}
    noteCard={traceCard}
    mcpWords={segs.mcpWords}
    userMark={segs.mcpWords ? segs.userMark : undefined}
    userAction={rewindAction}
    agentAction={branchAction}
    turnTime
    {toolTask}
    {toolTaskRunning}
    agentGlyph={target.cli}
    bind:bodyEl
    bind:away={trAway}
    bind:unseen={trUnseen}
    bind:this={transcript}
  />

  <div class="jump-slot">
    {#if trAway}
      <JumpToEnd unseen={trUnseen} touch={phone} scroller={bodyEl} onjump={jumpToEnd} />
    {/if}
  </div>

  {#if goalView && live?.goal}
    <div class="goal-slot" data-chat-tile-goal-slot>
      <ChatTileGoalBar
        bar={goalView}
        objective={live.goal.objective}
        busy={live.goalBusy}
        resumeBlocked={working}
        error={bandErr}
        touch={phone}
        onaction={(a) => void goalAction(a)}
        ondismiss={() => (bandErr = null)}
      />
    </div>
  {/if}
  <ChatComposer
    onsend={send}
    leading={lead}
    inField={keywordSlot}
    above={slashNote ? slashNoteRow : undefined}
    {gate}
    busy={busy && !remoteDown}
    steer={!!live && chatTileSteerOpen(live)}
    oninterrupt={stop}
    stopTitle={t("pane.flip.composer.interruptEsc")}
    terminalKeys
    placeholder={remoteDown ? t("pane.chatTile.remote.locked") : t("pane.chatTile.placeholder", { agent })}
    {attachments}
    onremove={(id) => removeComposerAttachment(attachKey, id)}
    onattach={attachFiles}
    enterNewline={phone}
    touch={phone}
    voice={phone}
    edge={ctxView || outputSpeed ? meterEdge : undefined}
    gauge={meterGauge(ctxView, outputSpeed)}
    {compactFlag}
    bind:inputEl
  />
  <input bind:this={pickEl} class="pick-input" type="file" multiple tabindex="-1" aria-hidden="true" data-chat-tile-pick onchange={onPicked} />
  {#if modelOpen && modelBtn && !modelLocked}
    <ChatModelMenu
      cli={target.cli}
      {models}
      levels={efforts}
      {effort}
      defaultEffort={chip.defaultEffort}
      note={t("pane.chatTile.model.note")}
      trigger={modelBtn}
      touch={phone}
      clis={cliChoices.length > 1 ? cliChoices : undefined}
      tiers={isCodex && tierRowsList.length > 0 ? { rows: tierRowsList, current: tierShown, thread: live?.tiers?.thread ?? null } : undefined}
      onmodel={pickModel}
      oneffort={pickEffort}
      oncli={pickCli}
      ontier={pickTier}
      onclose={closeModel}
    />
  {/if}
  {#if modeOpen && modeBtn && !modeLocked}
    {#if isCodex}
      <ChatTileCodexMenu
        id={modeMenuId}
        view={codexView}
        trigger={modeBtn}
        busy={modeBusy}
        touch={phone}
        oncollab={pickCodexCollab}
        onperm={pickCodexPerm}
        onclose={closeMode}
      />
    {:else}
      <ChatTileModeMenu cli={target.cli} view={modeView} trigger={modeBtn} touch={phone} onpick={pickMode} onclose={closeMode} />
    {/if}
  {/if}
  {#if ctxOpen && ctxBtn && (ctxView || outputSpeed)}
    <ChatTileContextPopover
      cli={target.cli}
      view={ctxView}
      speed={outputSpeed}
      usage={live?.lastUsage ?? null}
      last={live?.lastCompaction ?? null}
      source={live?.context?.source ?? ""}
      status={st?.status ?? "stopped"}
      {canCompact}
      anchor={ctxBtn}
      touch={phone}
      mcp={target.cli === "agy" ? null : mcpSum}
      autoAt={compactFlag ? { at: compactFlag.at, min: compactFlag.min, window: ctxView?.window ?? null } : null}
      onautoat={(v) => void commitCompactAt(v)}
      oncompact={compactFromPopover}
      onmcp={mcpFromContext}
      onclose={closeCtx}
    />
  {/if}
  {#if mcpAnchor && live}
    <ChatTileMcpPopover
      cli={target.cli}
      status={live.mcpStatus}
      ask={live.mcpAsk}
      error={live.mcpError ? chatTileErrorText(live.mcpError) : null}
      notStarted={!live.mcpStatus && (st?.status ?? "stopped") === "stopped"}
      anchor={mcpAnchor}
      bound={faceEl}
      touch={phone}
      onrefresh={refreshMcp}
      onclose={closeMcp}
    />
  {/if}
  {#if bgAnchor && live && bgView}
    <ChatTileBgPopover
      rows={bgList}
      cli={target.cli}
      pick={bgPick}
      steps={(bgShown && live.steps[bgShown]) || []}
      error={live.stopError ? chatTileErrorText(live.stopError) : null}
      anchor={bgAnchor}
      bound={faceEl}
      touch={phone}
      onstop={target.cli === "agy" ? undefined : stopTask}
      onpick={(id) => (bgPick = id)}
      readOutput={readTaskOutput}
      onclose={closeBg}
    />
  {/if}
  {#if picker}
    <ChatTileRewindPicker
      items={picker.items}
      busy={working}
      anchor={picker.box}
      bound={faceEl}
      touch={phone}
      onpick={pickRewind}
      onclose={closePicker}
    />
  {/if}
  {#if slashOpen && slashBox}
    <ChatTileSlashMenu
      entries={slashRows}
      active={slashAt}
      pending={slashPend}
      more={slashMore}
      sendable={slashSendable}
      anchor={slashBox}
      bound={faceEl}
      idBase={slashId}
      touch={phone}
      onpick={pickSlash}
      onhover={(i) => (slashActive = i)}
      onclose={() => closeSlash(true)}
    />
  {/if}
  {#if albumText !== null && albumBox && visible && !live?.gone && !slashOpen}
    <ChatTileAlbumMenu value={albumText} anchor={albumBox} bound={faceEl} touch={phone} onpick={pickMention} onclose={() => closeAlbum(true)} />
  {/if}
</div>

<style>
  .plus {
    position: relative;
    width: 32px;
    height: 32px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--fg-1);
    background: var(--control-tile-bg);
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  .plus:hover:not(:disabled) {
    background: var(--control-tile-bg-hover);
  }

  .plus:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .plus:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  /* 폰 — 보이는 크기는 그대로, 누르는 자리만 44px */
  .plus.touch::after {
    content: "";
    position: absolute;
    inset: -6px;
  }

  .lead-gap {
    flex: none;
    width: 6px;
  }

  .pick-input {
    display: none;
  }

  /* 기록 사람 줄의 [되감기] · 답 줄의 [여기서 분기](`br-btn`) — 복사 단추와 같은 크기. 되감기는 폰에서 늘 보이고,
     분기는 폰에서도 곁의 복사 단추 · 턴 시간처럼 그 줄을 눌렀을 때만 보인다(`touch` 를 붙이지 않는다) */
  .rw-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--fg-3);
    background: transparent;
    cursor: pointer;
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .rw-btn:hover:not([aria-disabled="true"]) {
    color: var(--fg-1);
    background: var(--surface-hover);
  }

  .rw-btn[aria-disabled="true"] {
    cursor: default;
  }

  .rw-btn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  :global([data-item="user"]:hover) .rw-btn,
  :global([data-item="user"]:focus-within) .rw-btn,
  :global(.item:hover) .br-btn,
  :global(.item:focus-within) .br-btn,
  .rw-btn.touch {
    opacity: 1;
  }

  :global([data-item="user"]:hover) .rw-btn[aria-disabled="true"],
  :global([data-item="user"]:focus-within) .rw-btn[aria-disabled="true"],
  .rw-btn.touch[aria-disabled="true"] {
    opacity: 0.45;
  }

  @media (prefers-reduced-motion: reduce) {
    .rw-btn {
      transition: none;
    }
  }

  .face {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    font-family: var(--font-ui);
    color: var(--fg-1);
  }

  .grow {
    flex: 1 1 auto;
    min-width: 0;
  }

  .banner {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-2) var(--space-3) var(--space-1);
    padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3);
    font-size: var(--t-xs);
    color: var(--fg-1);
    border-radius: var(--radius-surface-inner);
  }

  .banner.err {
    background: color-mix(in srgb, var(--err) 12%, var(--surface-field));
    border: 1px solid color-mix(in srgb, var(--err) 25%, var(--line));
  }

  .banner .grow {
    overflow-wrap: anywhere;
  }

  .banner-x {
    flex: 0 0 auto;
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  .banner-x:hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--t-xs);
    color: var(--fg-3);
    overflow-wrap: anywhere;
  }

  .note.err {
    color: var(--err);
  }

  .note.hint {
    color: var(--fg-2);
  }

  .note.trace :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--fg-2);
  }

  .note.hint :global(svg) {
    flex: none;
    margin-top: 1px;
  }

  /* 아이콘 자리와 같은 높이에 선다 */
  .note :global([data-busy-ring]) {
    margin-top: 1px;
  }

  .slash-note {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: var(--space-1) var(--space-1) var(--space-1) var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: var(--control-tile-bg);
    border-radius: var(--radius-sm);
  }

  .slash-note :global(svg) {
    flex: none;
  }

  .slash-note .grow {
    overflow-wrap: anywhere;
  }

  /* 목표 띠 — 입력 칸과 같은 가운데 단 · 입력 칸 · 모드 칩을 덮지 않는 제 줄 */
  /* 높이 없는 자리 — 단추가 기록 끝 위에 뜬다(목표 띠가 있으면 그 위) */
  .jump-slot {
    position: relative;
    flex: none;
    height: 0;
  }

  .goal-slot {
    flex: none;
    box-sizing: border-box;
    width: 100%;
    max-width: calc(760px + 2 * var(--space-5));
    margin: 0 auto;
    padding: var(--space-1) var(--space-5) 0;
    container: ct-face / inline-size;
  }

  /* 아주 좁은 타일(타일 잎 ≤ 400) — 모델 칩의 강도 낱말을 접는다(강도는 말풍선 · 메뉴에 남는다). 권한 칩 · 모델 이름이 자리를 받는다 */
  @container (max-width: 400px) {
    .face :global([data-flip-in-field] .kw-effort) {
      display: none;
    }
  }

  /* 카드가 기다리는 동안 대화 칸 위아래 여백을 줄여 카드(단추 줄 · 선택지)에 높이를 준다 */
  .face.holding :global([data-viewer-body]) {
    padding-top: var(--space-2);
    padding-bottom: var(--space-2);
  }
</style>
