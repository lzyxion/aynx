<script lang="ts">
  import { tick, untrack } from "svelte";
  import HostIcon from "$lib/HostIcon.svelte";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import Keys from "$lib/Keys.svelte";
  import ProjectIcon from "$lib/ProjectIcon.svelte";
  import ScopeChips from "$lib/ScopeChips.svelte";
  import ConvoRowActions from "$lib/ConvoRowActions.svelte";
  import ConvoMeta from "$lib/ConvoMeta.svelte";
  import ConvoTitleEdit from "$lib/ConvoTitleEdit.svelte";
  import ConvoAlbumMark from "$lib/ConvoAlbumMark.svelte";
  import { albumConvosOf, openAlbumRow } from "$lib/app/convo-albums.svelte.js";
  import TemplatePreview from "$lib/TemplatePreview.svelte";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import {
    deleteTabTemplate,
    openTabTemplate,
    projectTabTemplates,
    reloadTabTemplates,
    renameTabTemplate,
    templateSummary,
  } from "$lib/app/tab-templates.svelte.js";
  import { aiLeafTakes, firstAiLeaf, sameAiLeaf, type AiForm, type FirstAiPatch, type TabTemplate } from "$lib/tab-templates";
  import { chatFormCli, launchFormFor, type AiLaunchForm } from "$lib/ai-launch-pick";
  import { newChatTileSpec, refreshChatTileLast } from "$lib/app/chat-tile-seen";
  import type { ChatTileSpec } from "$lib/session/spec";
  import { chatTileCliOk } from "$lib/chat-tile/spec";
  import { agentSessionLaunchSpec, agentSessionRemoteLaunchSpec } from "$lib/context";
  import { showNotice } from "$lib/app/notice";
  import { stripReason } from "$lib/error-reason";
  import { convoMetaChips, type ConvoMetaChip } from "$lib/convo-meta";
  import { folderNameOf } from "$lib/pane-chips";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { iconRef } from "$lib/host-icons";
  import { aiDisplayName, aiIconName, shellIconName } from "$lib/pane-icons";
  import { relativeTime } from "$lib/history-search";
  import { settings } from "$lib/settings.svelte.js";
  import { projectById, projects, rememberProjectAgent } from "$lib/app/project-list.svelte.js";
  import { worktreesOf } from "$lib/app/worktrees.svelte.js";
  import { knownAiClis, knownShellList } from "$lib/app/panes.svelte.js";
  import { focusTile, replaceTile, tabOfPane } from "$lib/app/tabs.svelte.js";
  import {
    conversationHome,
    conversationList,
    conversationOpenElsewhere,
    conversationRunningRemote,
    conversationsError,
    conversationsExpand,
    expandConversations,
    conversationDeleting,
    deleteBlockedReason,
    deleteConversation,
    conversationChatState,
    conversationForkable,
    conversationLaunchForm,
    conversationOpen,
    conversationOpenOtherWindow,
    goToOpenConversation,
    renameBlockedReason,
    linkOpenedConversation,
    loadConversations,
    openConversation,
    openConversationInChat,
    openConversationInChatVia,
    readyWorktrees,
    renameConversation,
  } from "$lib/app/agent-sessions.svelte.js";
  import { conversationUsage } from "$lib/app/agent-usage.svelte.js";
  import { viewConversation } from "$lib/app/conversation-viewer.svelte.js";
  import {
    ensureRemoteConversations,
    openRemoteConversation,
    remoteConversations,
  } from "$lib/app/remote-conversations.svelte.js";
  import { refreshRemoteLeftRuns } from "$lib/app/remote-left-runs.svelte.js";
  import { liveSessionFor } from "$lib/app/remote-home.svelte.js";
  import { connectingTo, connectToRead } from "$lib/app/remote-connect.svelte.js";
  import { CONNECT_KEY, connectOffer, isConnectKey } from "$lib/remote-connect";
  import { mobileLayout } from "$lib/app/mobile.svelte.js";
  import { fetchTmuxRuns, focusChatTile, focusRunTile, streamHeldByTile } from "$lib/app/tmux-runs.svelte.js";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { killTmuxSession, tmuxKillPrompt } from "$lib/tmux";
  import {
    chatRunChipOf,
    chatRunSpec,
    initialStartCursor,
    NO_RUNS,
    runChipOf,
    runElapsed,
    runKillable,
    runOpenPlan,
    runPane,
    runsAlias,
    runsShown,
    runsWanted,
    type ChatRun,
    type TmuxRun,
    type TmuxRunsReply,
  } from "$lib/tmux-runs";
  import { lookupHost } from "$lib/app/hosts.svelte.js";
  import { confirmRemoteAgentStart } from "$lib/app/remote-agent-ask";
  import { rememberTarget } from "$lib/app/prompts.svelte.js";
  import { isRemoteConversation, remoteHere, remoteScopeChips } from "$lib/remote-conversations";
  import { isViewKey } from "$lib/transcript";
  import UiIcon from "$lib/UiIcon.svelte";
  import EmptyState from "$lib/EmptyState.svelte";
  import { formatTokens, usageKey } from "$lib/agent-usage";
  import { chatOpenBlockKey, conversationCanFork, conversationCanRename, pathKey, resumeAutorunFor, shortenHome, type AgentConversation, type ChatOpenState } from "$lib/agent-sessions";
  import { isRemote, paneForWorktree, projectTail, type Project } from "$lib/projects";
  import {
    effectiveDefaultShellId,
    newChatTilePane,
    newSshPane,
    projectOfferedAiClis,
    shellInfoLabel,
    type AiCli,
    type PaneSpec,
    type ShellList,
  } from "$lib/session";
  import {
    canForkHere,
    effectiveScope,
    folderLists,
    hiddenCounts,
    listForScope,
    nextScope,
    resolveFolderContext,
    scopeChips,
    type FolderScope,
  } from "$lib/folder-conversations";
  import {
    agentToRemember,
    keyLetter,
    moveStartSelection,
    START_ROWS_INITIAL,
    startActionForKey,
    startKeyOf,
    defaultStartAction,
    type StartAction,
  } from "$lib/project-start";

  /**
   * 프로젝트 시작 화면 — 프로젝트 · 워크트리를 열 때 셸 대신 서는 타일(docs/log/2026-09-26-project-start-screen.md).
   *
   * - 무엇을 고르든 이 타일 자리에서 바뀐다(`replaceTile` — 같은 탭 · 같은 칸). 새로 시작의 타일은 새 원격 워크트리와 같은 명세(`paneForWorktree`)로 짓는다.
   * - 키는 이 타일이 포커스를 가졌을 때만 뿌리에서 듣는다. V(기록 보기)는 새로 시작의 글자와 겹치지 않는다.
   * - 밖에서 열린 대화는 처음 고르는 줄이 되지 않고 재개 전에 한 번 묻는다 — 분기는 원본을 건드리지 않아 묻지 않는다.
   * - 목록이 0 이어도 화면은 그대로다 — 이미 보고 있는 화면을 셸로 바꾸지 않는다. 기록 보기(`V`)는 원격 줄에 아직 없다.
   * - 원격 프로젝트에 연결이 없으면 [연결해서 읽기](`R`)가 셸 타일을 옆에 연다 — 이 화면은 남고 세션이 붙으면 목록이 스스로 채워진다.
   * - 실행 중인 세션(원격 · tmux 프로젝트만)은 ↑↓ 고르기 자리를 지난 대화와 함께 쓴다 — 세션 줄이 먼저다(`sel` 은 둘을 이은 자리).
   */
  let {
    paneId,
    start,
  }: {
    paneId: string;
    /** `PaneSpec.startProject` */
    start: { projectId: string; folder: string; host?: string };
  } = $props();

  // ---------------------------------------------------------------------------
  // 읽기
  // ---------------------------------------------------------------------------

  /** 주소에 없으면(옛 배치) 프로젝트의 호스트. 원격이면 폴더는 서버의 경로다(docs/log/2026-09-27-remote-conversations.md) */
  const remoteAlias = $derived.by((): string | null => {
    if (start.host) return start.host;
    const p = projectById(start.projectId);
    return p && isRemote(p) ? p.host : null;
  });

  /** 같은 파일이면 Rust 캐시가 답한다 */
  $effect(() => {
    if (remoteAlias !== null) return;
    untrack(() => void loadConversations());
  });

  /** 원격은 그 별칭에 붙은 타일 세션이 **있을 때만** 읽는다 — 새 접속은 사람이 누를 때만(`connect`) */
  $effect(() => {
    const alias = remoteAlias;
    if (alias === null) return;
    const live = liveSessionFor(alias) !== null;
    untrack(() => {
      if (live || remoteConversations(alias).rows === null) ensureRemoteConversations(alias);
      else void refreshRemoteLeftRuns(alias);
    });
  });
  const rh = $derived(remoteAlias !== null ? remoteConversations(remoteAlias) : null);
  const connecting = $derived(remoteAlias !== null && connectingTo(remoteAlias));
  const offer = $derived(
    remoteAlias === null
      ? "none"
      : connectOffer({ live: liveSessionFor(remoteAlias) !== null, listed: (rh?.rows ?? null) !== null, phone: mobileLayout() }),
  );
  let connectEl = $state<HTMLButtonElement | null>(null);

  function connect(): void {
    const tab = tabOfPane(paneId);
    if (remoteAlias === null || connecting || !tab) return;
    void connectToRead(remoteAlias, { tabId: tab.id, paneId }, () => paneOfAction({ kind: "shell" }));
  }

  // 연결되어 단추가 사라질 때 — 단추가 포커스를 쥐고 있었으면 고른 줄로 옮긴다(DOM 이 바뀌기 전에 본다). 다른 타일에 있는 포커스는 건드리지 않는다
  $effect.pre(() => {
    if (offer !== "none") return;
    untrack(() => {
      if (connectEl && document.activeElement === connectEl) void focusSelected();
    });
  });

  /** 상대 시각의 "지금" — launcher · 대시보드와 같은 간격 */
  let now = $state(Date.now());
  $effect(() => {
    const id = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(id);
  });

  let shellList = $state<ShellList | null>(null);
  let clis = $state<AiCli[] | null>(null);
  /** 셸 · AI 감지 둘 다 온 뒤에 단추를 세운다 — 도착 순서대로 줄이 바뀌며 깜박이지 않게 */
  $effect(() => {
    let alive = true;
    void Promise.all([knownShellList(), knownAiClis()]).then(([l, a]) => {
      if (!alive) return;
      shellList = l;
      clis = a;
    });
    return () => {
      alive = false;
    };
  });

  const project = $derived<Project | null>(projectById(start.projectId));
  const folderKey = $derived(pathKey(start.folder));
  const title = $derived(project?.name ?? projectTail(start.folder));
  const shownPath = $derived(remoteAlias !== null ? start.folder : shortenHome(start.folder, conversationHome()));

  const list = $derived(conversationList());
  /** 앨범 줄 — 프로듀서 대화는 저장소 폴더로 · 앨범 하나에 줄 하나(`convo-albums`). 원격 프로젝트의 목록에는 없다 */
  const albums = $derived(remoteAlias !== null ? null : albumConvosOf(list));
  const albumOf = (s: AgentConversation) => albums?.rows.get(s.id.toLowerCase()) ?? null;
  /** `FolderConversations` 와 같은 판정 · 같은 칩이다 */
  const folderCtx = $derived(resolveFolderContext({ focused: start.folder, tabFolders: [] }, projects(), readyWorktrees));
  const lists = $derived(
    remoteAlias !== null
      ? { here: remoteHere(rh?.rows ?? null, start.folder, rh?.home ?? null), project: null, all: rh?.rows ?? [] }
      : folderLists(albums?.list ?? list, folderCtx),
  );
  const chips = $derived(
    remoteAlias !== null ? remoteScopeChips(true, lists.here.length, lists.all.length) : scopeChips(folderCtx, lists, true),
  );
  const unread = $derived(remoteAlias !== null ? !rh || rh.rows === null : list === null);
  let pickedScope = $state<FolderScope | null>(null);
  const scope = $derived(effectiveScope(chips, pickedScope));
  const convos = $derived(listForScope(lists, scope));
  /** 서버 상한에 잘린 대화(로컬만) — 불러온 것을 다 펼친 뒤에 [이전 대화 더 보기] 를 세운다(`FolderConversations` 와 같은 규칙) */
  const older = $derived(
    remoteAlias === null && conversationsExpand() !== "on" ? (hiddenCounts(list, folderCtx)[scope as "here" | "project" | "all"] ?? 0) : 0,
  );
  const olderLoading = $derived(older > 0 && conversationsExpand() === "loading");

  function showOlder(): void {
    // 불러온 것을 다 본 뒤에 누른다 — 새로 온 줄도 접지 않고 보인다
    expanded = true;
    void expandConversations();
  }

  // 빈 칸에는 단추를 세우지 않는다 — 잘린 대화가 남았으면 곧장 이어 읽는다(`FolderConversations` 와 같다)
  $effect(() => {
    if (list !== null && convos.length === 0 && older > 0 && conversationsExpand() === "off") showOlder();
  });

  /** 워크트리 사본이 없으면 가장 최근 대화가 적어 둔 것 */
  const branch = $derived.by((): string | null => {
    const w = worktreesOf(start.projectId);
    const hit = w?.state === "ok" ? w.list.find((x) => pathKey(x.path) === folderKey) : undefined;
    if (hit) return hit.branch;
    return lists.here.find((s) => s.branch)?.branch ?? null;
  });

  // ---------------------------------------------------------------------------
  // 새로 시작
  // ---------------------------------------------------------------------------

  /** 없으면 지금의 기본 셸 — `>_` 메뉴 · 설정과 같은 판정 */
  const shellId = $derived(
    project?.shell ??
      (shellList ? effectiveDefaultShellId(shellList.shells, settings.defaultShell, shellList.default_id) : null),
  );
  const shellName = $derived(
    shellInfoLabel(shellId ? shellList?.shells.find((s) => s.id === shellId) : undefined, t),
  );

  const actions = $derived.by((): StartAction[] => {
    if (!shellList || !clis) return [];
    const out: StartAction[] = [{ kind: "shell" }];
    // 설정에서 끈 에이전트는 프로젝트에 적힌 것이어도 세우지 않는다 — 프로젝트 값은 지우지 않는다
    const offered = projectOfferedAiClis(clis, settings.disabledAgents, remoteAlias !== null);
    for (const c of offered) out.push({ kind: "ai", id: c.id, command: c.command, name: c.name });
    return out;
  });

  /** 지난 대화 줄을 고르지 않았을 때 포커스가 여기 서서 Enter 한 번이면 뜬다 */
  const defaultAction = $derived(defaultStartAction(actions, project?.agent ?? null));
  const actionKey = (a: StartAction) => (a.kind === "ai" ? `ai:${a.id}` : a.kind);

  /** 새 원격 워크트리와 **같은 함수**(`paneForWorktree`)에 에이전트만 바꿔 넘긴다 */
  function paneOfAction(a: StartAction): PaneSpec {
    const base: Project = project ?? {
      id: start.projectId,
      name: title,
      host: null,
      path: start.folder,
      shell: null,
      agent: null,
      setupScript: "",
      migration: null,
      tmux: false,
      worktreeDir: null,
    };
    const agent = a.kind === "shell" ? null : a.command;
    if (remoteAlias !== null) {
      // 원격 타일의 Aynx 세션 도구는 Rust 열기가 정한다(→ docs/invariants.md 전문 11) — 프런트는 토큰 표식을 켜지 않는다
      const host = lookupHost(remoteAlias);
      if (host) rememberTarget(host);
      return paneForWorktree({ ...base, host: remoteAlias, agent }, start.folder, null, host?.meta?.scrollback);
    }
    // 로컬 에이전트는 `paneForProject` 가 MCP 토큰 표식을 켠다 — codex 가 그것으로 인증한다
    return paneForWorktree({ ...base, agent }, start.folder, shellId);
  }

  /** 탭 제목은 그대로다 */
  function replaceWith(pane: PaneSpec): void {
    const tab = tabOfPane(paneId);
    if (tab && replaceTile(tab.id, paneId, pane)) focusTile(tab.id, pane.id);
  }

  /** 원격 프로젝트의 채팅 타일은 그 호스트에서 CLI 가 돈다 — Claude · Codex 만 */
  function chatable(a: StartAction): boolean {
    return a.kind === "ai" && settings.chatTile && chatFormCli(a.id, remoteAlias !== null);
  }

  /** 누르기 · 글자 키 · Enter 가 여는 모양 — 독의 새 타일 칸과 같은 설정(`[ai] launch_form`) */
  function formOf(a: StartAction): AiForm {
    return launchFormFor(chatable(a), settings.aiLaunchForm);
  }

  function runAction(a: StartAction): void {
    launch(a, formOf(a));
  }

  /**
   * 템플릿을 고른 채 AI 단추 — 첫 AI 칸을 이 모양 · 이 CLI 로 바꿔 연다. 모양도 CLI 도 같으면 저장된 그대로(추가 인자 · 모델 · 권한이 산다).
   * 첫 AI 칸이 그 모양을 못 받으면(SSH 칸 → 채팅) 템플릿 없이 연다.
   */
  function launch(a: StartAction, form: AiForm): void {
    // 호스트 에이전트 켜기 확인은 터미널 모양에만 — 채팅 타일은 그 PATH 심을 쓰지 않는다
    const chatForm = form === "chat" && chatable(a);
    if (a.kind === "ai" && remoteAlias !== null && !chatForm) {
      void confirmRemoteAgentStart(remoteAlias).then((go) => {
        if (go) launchNow(a, form);
      });
      return;
    }
    launchNow(a, form);
  }

  function launchNow(a: StartAction, form: AiForm): void {
    const tpl = armedTpl;
    armed = null;
    // 시작 화면을 건너뛰는 새 워크트리가 이 값을 띄운다
    const remember = agentToRemember(project, a);
    if (remember) void rememberProjectAgent(start.projectId, remember);
    if (a.kind === "ai" && form === "chat" && !chatable(a)) form = "terminal";
    // 원격 채팅 타일은 템플릿 칸에 끼우지 않는다 — 템플릿 칸은 이 PC 의 칸이다
    const leaf = tpl && a.kind === "ai" && !(form === "chat" && remoteAlias !== null) ? firstAiLeaf(tpl.root) : null;
    if (tpl && a.kind === "ai" && leaf && aiLeafTakes(leaf, form)) {
      if (sameAiLeaf(leaf, form, a.id)) {
        void openTemplate(tpl);
        return;
      }
      void (async () => {
        const patch: FirstAiPatch =
          form === "chat"
            ? { form, chat: { ...(await freshChatSpec(a.id)), cwd: undefined } } // 폴더는 템플릿 칸의 것
            : { form, autorun: paneOfAction(a).autorun ?? a.command, ...(shellId ? { shell: shellId } : {}) };
        await openTemplate(tpl, patch);
      })();
      return;
    }
    if (a.kind === "ai" && form === "chat") {
      void (async () => replaceWith(newChatTilePane(await freshChatSpec(a.id))))();
      return;
    }
    replaceWith(paneOfAction(a));
  }

  async function freshChatSpec(id: string): Promise<ChatTileSpec> {
    await refreshChatTileLast();
    return newChatTileSpec(chatTileCliOk(id) ? id : "claude", start.folder, remoteAlias !== null ? { alias: remoteAlias } : undefined);
  }

  function actionTitle(a: StartAction, code: string | null): string {
    const base = code ? t("app.projectStart.key", { label: actionLabel(a), key: keyLetter(code) }) : actionLabel(a);
    return defaultAction && actionKey(defaultAction) === actionKey(a) ? t("app.projectStart.default", { label: base }) : base;
  }

  function actionLabel(a: StartAction): string {
    if (a.kind === "shell") return remoteAlias !== null ? t("app.projectStart.remoteShell") : shellName;
    return a.name;
  }

  // ---------------------------------------------------------------------------
  // 템플릿
  // ---------------------------------------------------------------------------

  /** 뜰 때마다 다시 읽는다 — 다른 창이 고쳤을 수 있다 */
  $effect(() => {
    untrack(() => void reloadTabTemplates());
  });

  const templates = $derived(projectTabTemplates(start.projectId));
  const TEMPLATE_KEYS = 9;

  /** `firstAi` 를 주면 첫 AI 칸을 그 조각(모양 · 실행 줄 · 폴더)으로 바꿔 연다. 그 칸의 타일 id 를 돌려준다 */
  async function openTemplate(tpl: TabTemplate, firstAi?: FirstAiPatch, beforePlace?: (paneId: string) => void): Promise<string | null> {
    const tab = tabOfPane(paneId);
    if (!tab) return null;
    return openTabTemplate(
      tpl.id,
      {
        kind: "replace",
        tabId: tab.id,
        paneId,
        folder: start.folder,
        ...(remoteAlias !== null ? { host: remoteAlias } : {}),
      },
      { ...(firstAi ? { firstAi } : {}), ...(beforePlace ? { beforePlace } : {}) },
    );
  }

  /**
   * 고른 템플릿 — AI 칸(터미널 · 채팅 모양 무관)이 든 템플릿 카드는 곧장 열지 않고 고른 채 선다. 그 동안 재개 · 채팅으로 열기와
   * AI CLI 단추가 첫 AI 칸에 그 대화 · 그 CLI 를 그 모양으로 싣는다(나머지 칸은 저장된 그대로).
   * 같은 카드를 다시 누르면 고르기만 푼다 · 고른 동안 위 단추들의 모양은 바꾸지 않는다(사용자 결정).
   */
  let armed = $state<string | null>(null);
  /** 목록에서 사라졌으면 `null` */
  const armedTpl = $derived(armed !== null ? (templates.find((x) => x.id === armed) ?? null) : null);
  const aiNames = $derived(actions.filter((a) => a.kind === "ai").map(actionLabel));
  /** 카드 툴팁 · 숨은 상태 줄에만 — 본문에 띄우지 않는다(사용자 결정) */
  const armedHint = $derived(
    aiNames.length > 0
      ? t("app.projectStart.template.armed", { clis: aiNames.join(" · ") })
      : t("app.projectStart.template.armedNoCli"),
  );

  function pickTemplate(tpl: TabTemplate): void {
    // 여는 것이 아니라 토글(사용자 결정) — 저장된 그대로 열기는 같은 모양 · 같은 CLI 단추
    if (armed === tpl.id) {
      armed = null;
      return;
    }
    if (firstAiLeaf(tpl.root) === null) {
      armed = null;
      void openTemplate(tpl);
      return;
    }
    armed = tpl.id;
  }

  /** 빈 곳 클릭만 고르기를 푼다 */
  function onRootClick(ev: MouseEvent): void {
    if (armed === null) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (target?.closest("button, a, input, textarea, select, [role='option'], [role='menu'], [contenteditable='true']")) return;
    armed = null;
  }

  /**
   * 재개 줄은 대화의 CLI 것이다(템플릿 칸의 CLI 와 달라도). 폴더는 늘 그 대화의 폴더(명세의 `cwd`)다. 저장된 칸이 채팅이어도 터미널로 선다.
   * 첫 AI 칸이 그 대화를 열 수 없는 꼴이면 `false` — 부르는 쪽이 평소 재개로.
   */
  function resumeInTemplate(tpl: TabTemplate, s: AgentConversation): boolean {
    const leaf = firstAiLeaf(tpl.root);
    if (!leaf) return false;
    const remote = isRemoteConversation(s);
    if (remote ? !(leaf.kind === "ssh" && !leaf.adhoc && leaf.alias === s.host) : leaf.kind !== "local" && leaf.kind !== "chat") return false;
    void (async () => {
      if (remote && !(await confirmRemoteAgentStart(s.host))) return;
      let spec;
      try {
        spec = remote
          ? await agentSessionRemoteLaunchSpec(s.host, s.agent, s.id, "resume")
          : await agentSessionLaunchSpec(s.agent, s.id, "resume");
      } catch (e) {
        showNotice(stripReason(String(e)));
        return;
      }
      const autorun = resumeAutorunFor(leaf.autorun, s.agent, s.id) ?? spec.command;
      const pane = await openTemplate(tpl, { form: "terminal", autorun, cwd: spec.cwd, ...(shellId ? { shell: shellId } : {}) });
      // 재개면 id 를 이미 안다 — 첫 훅 신호 전에도 "열림" 이 서고 두 번 열리지 않는다(`openConversation` 과 같다)
      if (pane) linkOpenedConversation(pane, s.agent, s.id);
    })();
    return true;
  }

  /** 항목은 통로 `runOnMenu` 하나 — 스냅샷 → 닫기 → 실행 */
  let tplMenu = $state<{ id: string; x: number; y: number } | null>(null);
  let tplMenuEl = $state<HTMLElement | null>(null);
  /** 템플릿 id */
  let tplRenaming = $state<string | null>(null);

  function openTplMenu(ev: MouseEvent, tpl: TabTemplate): void {
    ev.preventDefault();
    ev.stopPropagation();
    tplMenu = { id: tpl.id, x: ev.clientX, y: ev.clientY };
  }

  function closeTplMenu(): void {
    tplMenu = null;
  }

  /** 타일 안에서는 `position: fixed` 의 기준이 창이 아닐 수 있다 — `body` 끝으로 옮긴다 */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** 창 밖으로 나가지 않게 */
  function placeMenu(el: HTMLElement, x: number, y: number): void {
    const r = el.getBoundingClientRect();
    const nx = x + r.width > window.innerWidth ? window.innerWidth - r.width - 4 : x;
    const ny = y + r.height > window.innerHeight ? window.innerHeight - r.height - 4 : y;
    el.style.left = Math.max(4, nx) + "px";
    el.style.top = Math.max(4, ny) + "px";
  }

  $effect(() => {
    if (!tplMenuEl || !tplMenu) return;
    (tplMenuEl.querySelector('[role="menuitem"]') as HTMLElement | null)?.focus();
    placeMenu(tplMenuEl, tplMenu.x, tplMenu.y);
  });

  function tplMenuKeydown(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeTplMenu();
    }
  }

  /** 새로 시작 AI 단추의 모양 메뉴 — 독의 새 타일 칸 메뉴와 같은 줄 · 같은 낱말. 채팅을 받는 단추에만 */
  let formMenu = $state<{ a: StartAction; x: number; y: number } | null>(null);
  let formMenuEl = $state<HTMLElement | null>(null);
  const AI_FORMS: readonly AiForm[] = ["terminal", "chat"];
  const formMenuDefault = $derived<AiForm>(formMenu ? formOf(formMenu.a) : "terminal");

  /** 메뉴 키로 열면 좌표가 없다 — 단추 가운데에 띄운다 */
  function openFormMenu(ev: MouseEvent, a: StartAction): void {
    ev.preventDefault();
    ev.stopPropagation();
    let { clientX: x, clientY: y } = ev;
    if (x === 0 && y === 0 && ev.currentTarget instanceof HTMLElement) {
      const r = ev.currentTarget.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    }
    formMenu = { a, x, y };
  }

  function closeFormMenu(): void {
    formMenu = null;
  }

  function pickForm(form: AiForm): void {
    runOnMenu(() => (formMenu ? { a: formMenu.a, form } : null), closeFormMenu, (x) => launch(x.a, x.form));
  }

  $effect(() => {
    if (!formMenuEl || !formMenu) return;
    (formMenuEl.querySelector('[role="menuitem"]') as HTMLElement | null)?.focus();
    placeMenu(formMenuEl, formMenu.x, formMenu.y);
  });

  function formMenuKeydown(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      const from = formMenu ? root?.querySelector<HTMLElement>(`[data-start-action="${formMenu.a.kind === "ai" ? formMenu.a.id : ""}"]`) : null;
      closeFormMenu();
      from?.focus();
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    ev.preventDefault();
    const rows = [...(formMenuEl?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    rows[(at + (ev.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  }

  function tplRenameDone(): void {
    tplRenaming = null;
    void focusSelected();
  }

  // ---------------------------------------------------------------------------
  // 실행 중인 세션 — 앱이 이 폴더에서 띄운 원격 tmux 세션 · 남은 원격 채팅 실행(tmux 줄 뒤)
  // ---------------------------------------------------------------------------

  const runsOn = $derived(runsWanted(remoteAlias, project?.tmux));
  let runsReply = $state<TmuxRunsReply>(NO_RUNS);
  const runs = $derived(runsReply.rows);
  const chatRuns = $derived<ChatRun[]>(runsReply.chats ?? []);
  /** 세션 칸의 줄 수 — tmux 줄 다음에 채팅 실행 줄을 이어 센다 */
  const runCount = $derived(runs.length + chatRuns.length);
  let runsSeq = 0;

  function loadRuns(alias: string | null, folder: string, live: number | null, tmuxOn: boolean): void {
    const seq = ++runsSeq;
    if (alias === null) {
      runsReply = NO_RUNS;
      return;
    }
    void fetchTmuxRuns(alias, folder, live).then((got) => {
      if (seq !== runsSeq) return;
      const r = runsShown(got, tmuxOn);
      const had = runsReply.rows.length + (runsReply.chats?.length ?? 0) > 0;
      runsReply = r;
      // 목록은 첫 포커스(기본 단추 · 대화 줄) 뒤에 온다. 그 포커스를 두면 Enter 가 새 세션이나 대화를 연다 — 첫 세션 줄로 되돌린다.
      if (!had && r.rows.length + (r.chats?.length ?? 0) > 0 && root?.contains(document.activeElement)) {
        sel = null;
        hot = null;
        void focusSelected();
      }
    });
  }

  /** 새 접속을 열지 않는다 — 그 호스트에 산 타일이 생기거나 바뀌면 다시 읽어 서버 목록으로 확인한다 */
  $effect(() => {
    const alias = runsAlias(remoteAlias, project !== null);
    const tmuxOn = runsOn;
    const live = alias !== null && tmuxOn ? liveSessionFor(alias) : null;
    const folder = start.folder;
    untrack(() => loadRuns(alias, folder, live, tmuxOn));
  });

  /** 이 앱의 타일이 붙어 있으면 그 타일로 · 아니면 이 자리에 붙기만 하는 새 SSH 타일(세션이 끝나 있으면 이 시작 화면으로 되돌아온다) */
  function openRun(run: TmuxRun): void {
    const alias = remoteAlias;
    if (alias === null) return;
    armed = null;
    const plan = runOpenPlan(run, streamHeldByTile);
    if (plan.kind === "focus" && focusRunTile(plan.streams)) return;
    const host = lookupHost(alias);
    if (host) rememberTarget(host);
    const stream = plan.kind === "open" ? plan.stream : null;
    const back = { projectId: start.projectId, folder: start.folder, host: alias };
    replaceWith(runPane(newSshPane(alias, host?.meta?.scrollback), run, back, stream));
  }

  /** 이 창에 그 채팅 타일이 있으면 그 타일로 · 아니면 이 자리에 같은 채팅 id 의 채팅 타일(세션 서버가 남은 실행에 다시 붙는다) */
  function openChatRun(run: ChatRun): void {
    const cli = run.cli;
    if (remoteAlias === null || !chatTileCliOk(cli)) return;
    armed = null;
    if (focusChatTile(run.chat)) return;
    if (run.open) {
      showNotice(t("app.projectStart.runs.chatElsewhere"));
      return;
    }
    const host = { alias: remoteAlias };
    void (async () => {
      await refreshChatTileLast();
      replaceWith(newChatTilePane(chatRunSpec(newChatTileSpec(cli, run.folder, host), run)));
    })();
  }

  /** 타일 tmux 모달과 같은 확인 창 — 이 화면에는 붙은 타일이 없어 "이 타일" 갈래는 없다 */
  async function killRun(run: TmuxRun): Promise<void> {
    const alias = remoteAlias;
    const id = alias !== null ? liveSessionFor(alias) : null;
    if (alias === null || id === null || !runKillable(runsReply)) return;
    const p = tmuxKillPrompt(run, false, t, run.appStreams.length);
    const ok = await askConfirm(p.body, { title: p.title, kind: "warning", danger: true, okLabel: p.okLabel, points: p.points });
    if (ok) {
      try {
        await killTmuxSession(id, run.name);
        runsReply = { ...runsReply, rows: runsReply.rows.filter((r) => r.name !== run.name) };
        loadRuns(alias, start.folder, id, runsOn);
      } catch (e) {
        showNotice(t("pane.tmux.kill.failed", { reason: e instanceof Error ? e.message : String(e) }));
      }
    }
    void focusSelected();
  }

  /** 항목은 통로 `runOnMenu` 하나 — 스냅샷 → 닫기 → 실행 */
  let runMenu = $state<{ name: string; x: number; y: number } | null>(null);
  let runMenuEl = $state<HTMLElement | null>(null);

  function openRunMenu(ev: MouseEvent, run: TmuxRun): void {
    ev.preventDefault();
    ev.stopPropagation();
    const r = ev.currentTarget instanceof HTMLElement ? ev.currentTarget.getBoundingClientRect() : null;
    runMenu = { name: run.name, x: r ? r.left : ev.clientX, y: r ? r.bottom + 2 : ev.clientY };
  }

  function closeRunMenu(): void {
    runMenu = null;
  }

  $effect(() => {
    if (!runMenuEl || !runMenu) return;
    (runMenuEl.querySelector('[role="menuitem"]') as HTMLElement | null)?.focus();
    placeMenu(runMenuEl, runMenu.x, runMenu.y);
  });

  function runMenuKeydown(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeRunMenu();
      void focusSelected();
    }
  }

  // ---------------------------------------------------------------------------
  // 지난 대화
  // ---------------------------------------------------------------------------

  let expanded = $state(false);
  const visible = $derived(expanded ? convos : convos.slice(0, START_ROWS_INITIAL));
  const keyOf = (s: AgentConversation) => `${s.agent}:${s.id}`;
  // 앨범 줄은 서버 채팅에 붙거나 그 대화를 여는 길이라 "밖에서 열림" 을 묻지 않는다
  const elsewhere = $derived(new Set(visible.filter((s) => !albumOf(s) && conversationOpenElsewhere(s, now)).map(keyOf)));
  /** 세션 줄 다음에 대화 줄을 이어 센 자리. 아직 안 골랐으면 `null` — 그동안은 첫 세션 줄, 없으면 사용 중이 아닌 가장 최근 대화 */
  let sel = $state<number | null>(null);
  const rowCount = $derived(runCount + visible.length);
  const cursor = $derived(
    rowCount === 0
      ? -1
      : sel === null
        ? initialStartCursor(runCount, visible.map((s) => elsewhere.has(keyOf(s))))
        : Math.min(sel, rowCount - 1),
  );
  const runIndex = $derived(cursor >= 0 && cursor < runs.length ? cursor : -1);
  /** 채팅 실행 줄 안의 자리 */
  const chatRunIndex = $derived(cursor >= runs.length && cursor < runCount ? cursor - runs.length : -1);
  /** 대화 줄 안의 자리 — 세션 줄을 골랐으면 `-1` */
  const selIndex = $derived(cursor >= runCount ? cursor - runCount : -1);
  const selKey = $derived(selIndex >= 0 ? keyOf(visible[selIndex]) : null);
  /** 단추는 이 줄에, 없으면 고른 줄에 선다 — 주 동작은 늘 하나 */
  let hot = $state<string | null>(null);
  /** 재개를 한 번 묻는 중인 줄 — 다른 줄로 손이 가면 거둔다 */
  let confirmKey = $state<string | null>(null);
  const actsKey = $derived(confirmKey ?? hot ?? selKey);
  /** 열린 동안은 마우스를 따라 고른 줄을 옮기지 않는다 — 메뉴로 가는 길에 다른 줄을 지난다 */
  let menuOpen = $state(false);
  let renaming = $state<string | null>(null);

  /** 원격 대화는 단추가 없다(`onrename` 을 넘기지 않는다) */
  function renameBlockedOf(s: AgentConversation, open: boolean, key: string): string | null {
    return renameBlockedReason(s, { open, elsewhere: elsewhere.has(key) });
  }

  function renameDone(): void {
    renaming = null;
    void focusSelected();
  }

  const enterForm = $derived.by<AiLaunchForm>(() => {
    const s = selIndex >= 0 ? visible[selIndex] : undefined;
    return s ? conversationLaunchForm(s, now) : launchFormFor(chatOn, settings.aiLaunchForm);
  });
  const forkHereSel = $derived.by(() => {
    const s = selIndex >= 0 ? visible[selIndex] : null;
    return remoteAlias === null && s !== null && !isRemoteConversation(s) && conversationCanFork(s.agent) && canForkHere(s, start.folder);
  });

  function resume(s: AgentConversation): void {
    const album = albumOf(s);
    if (album) {
      armed = null;
      confirmKey = null;
      const tab = tabOfPane(paneId);
      void openAlbumRow(s, album, tab ? { how: "replace", at: { tabId: tab.id, paneId } } : { how: "tab" });
      return;
    }
    if (goToOpenConversation(s)) {
      armed = null;
      return;
    }
    if (!s.cwdExists) return;
    // 밖에서 열려 있다 — 한 번 묻는다(같은 대화를 두 곳에서 잇지 않게)
    if (elsewhere.has(keyOf(s)) && confirmKey !== keyOf(s)) {
      confirmKey = keyOf(s);
      return;
    }
    confirmKey = null;
    const tpl = armedTpl;
    armed = null;
    if (tpl && resumeInTemplate(tpl, s)) return;
    const tab = tabOfPane(paneId);
    if (isRemoteConversation(s)) void openRemoteConversation(s, "resume", tab ? { tabId: tab.id, paneId } : undefined, "replace");
    else void openConversation(s, "resume", tab ? { tabId: tab.id, paneId } : undefined);
  }

  /** 끄면 줄 DOM 이 오늘 그대로. SSH 대화는 그 호스트의 채팅 타일로 연다(agy 는 `conversationChatState` 가 거른다) */
  const chatOn = $derived(settings.chatTile);
  function chatOf(s: AgentConversation): ChatOpenState {
    return conversationChatState(s, now);
  }
  function chatBlockedOf(s: AgentConversation): string | null {
    const k = chatOpenBlockKey(chatOf(s));
    return k ? t(k) : null;
  }

  /**
   * 템플릿을 고른 채면 템플릿을 열고 첫 AI 칸에 그 대화의 채팅 타일을 세운다(저장된 칸이 터미널이어도).
   * 첫 AI 칸이 채팅을 못 받으면(SSH 칸) · SSH 대화면 템플릿 없이 채팅 타일 하나.
   */
  function chat(s: AgentConversation): void {
    if (albumOf(s)) {
      resume(s);
      return;
    }
    if (chatOf(s) !== "ok") return;
    confirmKey = null;
    const tpl = armedTpl;
    armed = null;
    const tab = tabOfPane(paneId);
    const at = tab ? { tabId: tab.id, paneId } : undefined;
    const leaf = tpl && !isRemoteConversation(s) ? firstAiLeaf(tpl.root) : null;
    if (tpl && leaf && aiLeafTakes(leaf, "chat")) {
      void openConversationInChatVia(s, async (spec, link) => (await openTemplate(tpl, { form: "chat", chat: spec }, link)) !== null, at);
      return;
    }
    void openConversationInChat(s, at);
  }

  /** Enter · 더블클릭 — 설정의 모양 */
  function openDefault(s: AgentConversation): void {
    if (conversationLaunchForm(s, now) === "chat") chat(s);
    else resume(s);
  }

  /** Alt+Enter — 다른 모양 */
  function openOther(s: AgentConversation): void {
    if (conversationLaunchForm(s, now) === "chat") resume(s);
    else chat(s);
  }

  /** 포커스를 되돌린다 — 확인 단추가 사라지며 포커스를 잃지 않게 */
  function cancelConfirm(): void {
    confirmKey = null;
    void focusSelected();
  }

  function setScope(next: FolderScope): void {
    pickedScope = next;
    expanded = false;
    sel = null;
    hot = null;
    confirmKey = null;
    void focusSelected();
  }

  function fork(s: AgentConversation): void {
    if (!s.cwdExists || !conversationForkable(s)) return;
    confirmKey = null;
    const tab = tabOfPane(paneId);
    if (isRemoteConversation(s)) void openRemoteConversation(s, "fork", tab ? { tabId: tab.id, paneId } : undefined, "replace");
    else void openConversation(s, "fork", tab ? { tabId: tab.id, paneId } : undefined);
  }

  /** 다른 워크트리의 대화를 이 폴더에서 새 대화로 — 로컬만 · 원래 폴더가 지워졌어도 된다 */
  function forkHere(s: AgentConversation): void {
    if (remoteAlias !== null || isRemoteConversation(s) || !conversationCanFork(s.agent) || !canForkHere(s, start.folder)) return;
    confirmKey = null;
    const tab = tabOfPane(paneId);
    void openConversation(s, "fork", tab ? { tabId: tab.id, paneId } : undefined, "replace", start.folder);
  }

  /** 시트의 재개 · 분기가 이 타일 자리를 갈아 끼우도록 자리를 함께 넘긴다 */
  function view(s: AgentConversation): void {
    confirmKey = null;
    const tab = tabOfPane(paneId);
    viewConversation(s, tab ? { tabId: tab.id, paneId } : undefined);
  }

  /** 상태줄 지난 대화와 같은 칩 */
  function metaOf(s: AgentConversation): ConvoMetaChip[] {
    const u = isRemoteConversation(s)
      ? s.tokens !== null
        ? { total: s.tokens, forked: s.forkedFrom !== null }
        : undefined
      : conversationUsage().get(usageKey(s.agent, s.id));
    const tokens = u ? t(u.forked ? "board.usage.tokens.fork" : "board.usage.tokens", { n: formatTokens(u.total) }) : null;
    return convoMetaChips(s, { mixed: scope !== "here", tokens, forkedLabel: t("board.convo.forked") });
  }

  // ---------------------------------------------------------------------------
  // 키보드 — 뿌리 하나에서 듣는다
  // ---------------------------------------------------------------------------

  let root = $state<HTMLDivElement | null>(null);

  async function focusSelected(): Promise<void> {
    await tick();
    const row = root?.querySelector<HTMLElement>(`[data-start-run][data-sel="true"], [data-start-chat-run][data-sel="true"], [data-start-row][data-sel="true"]`);
    if (row) row.focus({ preventScroll: false });
    else (root?.querySelector<HTMLElement>("[data-start-default]") ?? root?.querySelector<HTMLElement>("[data-start-action]"))?.focus();
  }

  function onRootFocus(ev: FocusEvent): void {
    if (ev.target === root) void focusSelected();
  }

  /** 다루는 것만 멈춰 세운다 — 나머지(`Ctrl+Shift+*` · `Alt+화살표`)는 창의 전역 처리기로 흘려보내야 산다 */
  function onKeydown(ev: KeyboardEvent): void {
    if (ev.defaultPrevented) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    const onButton = target instanceof HTMLButtonElement;
    if (confirmKey !== null && ev.code === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      cancelConfirm();
      return;
    }
    if (armed !== null && ev.code === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      armed = null;
      return;
    }
    // 상태줄 지난 대화와 같은 조합
    if ((ev.code === "Enter" || ev.code === "NumpadEnter") && ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey && !onButton) {
      const s = selIndex >= 0 ? visible[selIndex] : null;
      if (!s) return;
      ev.preventDefault();
      ev.stopPropagation();
      forkHere(s);
      return;
    }
    if ((ev.code === "Enter" || ev.code === "NumpadEnter") && ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey && !onButton && chatOn) {
      const s = selIndex >= 0 ? visible[selIndex] : null;
      if (!s) return;
      ev.preventDefault();
      ev.stopPropagation();
      openOther(s);
      return;
    }
    if (!ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      // 범위 칩이 둘 이상이면 단추 사이를 도는 Tab 은 범위에 양보한다
      if (ev.code === "Tab" && chips.length > 1) {
        ev.preventDefault();
        setScope(nextScope(chips, scope));
        return;
      }
      if (!ev.shiftKey && (ev.code === "ArrowDown" || ev.code === "ArrowUp")) {
        if (rowCount === 0) return;
        ev.preventDefault();
        sel = moveStartSelection(rowCount, cursor, ev.code === "ArrowUp" ? "up" : "down");
        hot = null;
        confirmKey = null;
        void focusSelected();
        return;
      }
      if ((ev.code === "Enter" || ev.code === "NumpadEnter") && !onButton) {
        if (runIndex >= 0) {
          ev.preventDefault();
          if (!ev.shiftKey) openRun(runs[runIndex]);
          return;
        }
        if (chatRunIndex >= 0) {
          ev.preventDefault();
          if (!ev.shiftKey) openChatRun(chatRuns[chatRunIndex]);
          return;
        }
        const s = selIndex >= 0 ? visible[selIndex] : null;
        if (!s) return;
        ev.preventDefault();
        if (ev.shiftKey) fork(s);
        else openDefault(s);
        return;
      }
    }
    if (offer !== "none" && isConnectKey(ev)) {
      ev.preventDefault();
      connect();
      return;
    }
    if (isViewKey(ev)) {
      const s = selIndex >= 0 ? visible[selIndex] : null;
      if (!s) return;
      ev.preventDefault();
      view(s);
      return;
    }
    if (!ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && templates.length > 0) {
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(ev.code);
      const tpl = m ? templates[Number(m[1]) - 1] : undefined;
      if (tpl) {
        ev.preventDefault();
        pickTemplate(tpl);
        return;
      }
    }
    const a = startActionForKey(ev, actions);
    if (a) {
      ev.preventDefault();
      runAction(a);
    }
  }

  const letters = $derived(
    actions
      .map(startKeyOf)
      .filter((k): k is string => k !== null)
      .map(keyLetter),
  );
</script>

<!-- `tabindex="-1" data-tile-focus` — 이 상자가 타일의 키보드 몸이다(포커스 라우팅이 여기에 준다) -->
{#snippet olderButton()}
  <button type="button" class="btn btn-ghost btn-sm older" data-start-older disabled={olderLoading} onclick={showOlder}
    >{#if olderLoading}{t("app.folderConvos.older.loading")}{:else}<UiIcon name="chevron-down" size={14} />{t("app.folderConvos.older")}{/if}</button
  >
{/snippet}

<!-- `disabled` 가 아니라 `aria-disabled` — 누른 순간 포커스를 잃지 않게 -->
{#snippet connectButton(main: boolean)}
  <button
    type="button"
    class="btn btn-sm {main ? 'btn-primary' : 'btn-ghost'}"
    data-start-connect={main ? "main" : "small"}
    aria-disabled={connecting}
    bind:this={connectEl}
    onclick={connect}>{t(main ? "app.remoteConvos.connect" : "app.remoteConvos.reconnect")}</button
  >
{/snippet}

<div
  class="pstart"
  role="presentation"
  tabindex="-1"
  data-tile-focus
  data-project-start={start.projectId}
  data-folder={start.folder}
  data-remote={remoteAlias ?? undefined}
  bind:this={root}
  onfocus={onRootFocus}
  onkeydown={onKeydown}
  onclick={onRootClick}
>
  <div class="inner">
    <header class="head">
      <div class="who">
        <div class="nameline">
          {#if project}
            <span class="picon" data-start-icon><ProjectIcon {project} size={20} /></span>
          {/if}
          <h2 class="name" data-start-name>{title}</h2>
          {#if remoteAlias !== null}
            <span class="hostchip" title={t("app.remoteConvos.hostChip", { host: remoteAlias })} data-start-host
              ><span aria-hidden="true">⇄</span> {remoteAlias}</span
            >
          {/if}
        </div>
        <span class="path" title={start.folder} data-start-path>{shownPath}</span>
      </div>
      {#if branch}
        <span class="branch" title={t("app.projectStart.branch")} data-start-branch><span class="bglyph" aria-hidden="true">⎇</span> {branch}</span>
      {/if}
    </header>

    <!-- ── 실행 중인 세션 ── -->
    {#if runCount > 0}
      <section class="sec" aria-labelledby="pstart-runs-{paneId}" data-start-runs data-checked={runsReply.checked ? "true" : "false"}>
        <h3 id="pstart-runs-{paneId}">
          {t("app.projectStart.runs.title")}<span class="count" data-start-runs-count
            >{runsReply.checked || runs.length === 0 ? runCount : t("app.projectStart.runs.unchecked")}</span
          >
        </h3>
        <ul class="rows" role="listbox" aria-label={t("app.projectStart.runs.title")}>
          {#each runs as run, i (run.name)}
            {@const chip = runChipOf(run)}
            {@const logo = run.agent !== null ? aiIconName(run.agent) : null}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <li
              class="crow"
              class:selected={i === runIndex}
              role="option"
              aria-selected={i === runIndex}
              tabindex={i === runIndex ? 0 : -1}
              data-start-run={run.name}
              data-sel={i === runIndex ? "true" : "false"}
              data-run-state={run.state}
              onmouseenter={() => {
                if (menuOpen || runMenu) return;
                hot = null;
                sel = i;
                confirmKey = null;
              }}
              onfocus={() => {
                sel = i;
                confirmKey = null;
              }}
              onclick={() => (sel = i)}
              ondblclick={() => openRun(run)}
            >
              <span class="logo">
                {#if run.agent === null}
                  <HostIcon icon={iconRef(shellIconName(null))} size={16} />
                {:else if logo}
                  <AiGlyph name={logo} size={16} />
                {/if}
              </span>
              <span class="main">
                <span class="title">{run.agent === null ? t("app.projectStart.remoteShell") : (aiDisplayName(run.agent) ?? run.agent)}</span>
                <span class="rsub">{run.name} · <span data-run-elapsed>{runElapsed(run.createdAt, now)}</span></span>
              </span>
              <span class="pill rchip {chip.tone}" data-run-chip={chip.tone}>{t(chip.key, chip.params)}</span>
              {#if i === runIndex}
                <button type="button" class="btn btn-primary btn-sm" tabindex="-1" data-run-act="open" onclick={() => openRun(run)}
                  >{t("app.projectStart.runs.open")}</button
                >
              {/if}
              {#if runKillable(runsReply)}
                <button
                  type="button"
                  class="btn btn-ghost btn-sm rmore"
                  tabindex="-1"
                  data-run-act="menu"
                  aria-label={t("app.projectStart.runs.menu", { name: run.name })}
                  title={t("app.projectStart.runs.menu", { name: run.name })}
                  onclick={(ev) => openRunMenu(ev, run)}>⋯</button
                >
              {/if}
            </li>
          {/each}
          {#each chatRuns as run, j (run.chat)}
            {@const i = runs.length + j}
            {@const chip = chatRunChipOf(run)}
            {@const logo = aiIconName(run.cli)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <li
              class="crow"
              class:selected={i === cursor}
              role="option"
              aria-selected={i === cursor}
              tabindex={i === cursor ? 0 : -1}
              data-start-chat-run={run.chat}
              data-sel={i === cursor ? "true" : "false"}
              data-run-state={chip.tone}
              onmouseenter={() => {
                if (menuOpen || runMenu) return;
                hot = null;
                sel = i;
                confirmKey = null;
              }}
              onfocus={() => {
                sel = i;
                confirmKey = null;
              }}
              onclick={() => (sel = i)}
              ondblclick={() => openChatRun(run)}
            >
              <span class="logo">
                {#if logo}
                  <AiGlyph name={logo} size={16} />
                {/if}
              </span>
              <span class="main">
                <span class="title">{aiDisplayName(run.cli) ?? run.cli}</span>
                <span class="rsub">{t("app.projectStart.runs.chat")} · <span data-run-elapsed>{runElapsed(run.createdAt, now)}</span></span>
              </span>
              <span class="pill rchip {chip.tone}" data-run-chip={chip.tone}>{t(chip.key, chip.params)}</span>
              {#if i === cursor}
                <button type="button" class="btn btn-primary btn-sm" tabindex="-1" data-run-act="open" onclick={() => openChatRun(run)}
                  >{t("app.projectStart.runs.open")}</button
                >
              {/if}
            </li>
          {/each}
        </ul>
        {#if !runsReply.checked && runs.length > 0}
          <p class="quiet" data-start-runs-note>{t("app.projectStart.runs.note")}</p>
        {/if}
      </section>
    {/if}

    <!-- ── 새로 시작 ── -->
    <section class="sec" aria-labelledby="pstart-new-{paneId}">
      <h3 id="pstart-new-{paneId}">
        {remoteAlias !== null ? t("app.projectStart.newOn", { host: remoteAlias }) : t("app.projectStart.new")}
      </h3>
      <div class="acts" data-start-actions>
        {#each actions as a (actionKey(a))}
          {@const code = startKeyOf(a)}
          {@const isDefault = defaultAction !== null && actionKey(defaultAction) === actionKey(a)}
          <button
            type="button"
            class="act"
            class:default={isDefault}
            data-start-action={a.kind === "ai" ? a.id : a.kind}
            data-start-default={isDefault ? "" : undefined}
            title={actionTitle(a, code)}
            onclick={() => runAction(a)}
            oncontextmenu={chatable(a) ? (ev) => openFormMenu(ev, a) : undefined}
          >
            <span class="ico">
              {#if a.kind === "shell"}
                <HostIcon icon={iconRef(shellIconName(remoteAlias !== null ? null : shellId))} size={14} />
              {:else}
                {@const logo = aiIconName(a.id)}
                <!-- 모르는 CLI 는 빈 칸 — 지어낸 로고를 붙이지 않는다 -->
                {#if logo}<AiGlyph name={logo} size={14} />{/if}
              {/if}
            </span>
            <span class="label">{actionLabel(a)}</span>
            {#if code}<span class="letter"><Keys combo={keyLetter(code)} size="sm" /></span>{/if}
          </button>
        {/each}
      </div>
    </section>

    <!-- ── 템플릿 ── -->
    {#if templates.length > 0}
      <section class="sec" aria-labelledby="pstart-tpl-{paneId}" data-start-templates>
        <h3 id="pstart-tpl-{paneId}">{t("app.projectStart.templates")}<span class="count">{templates.length}</span></h3>
        <div class="tcards">
          {#each templates as tpl, i (tpl.id)}
            {@const key = i < TEMPLATE_KEYS ? String(i + 1) : null}
            {#if tplRenaming === tpl.id}
              <div class="tcard renaming" data-start-template={tpl.id}>
                <TemplatePreview root={tpl.root} width={64} height={40} />
                <span class="tmain">
                  <ConvoTitleEdit
                    value={tpl.name}
                    label={t("app.tabTemplates.rename.aria")}
                    onsave={async (name) => void (await renameTabTemplate(tpl.id, name))}
                    ondone={tplRenameDone}
                  />
                </span>
              </div>
            {:else}
              {@const isArmed = armedTpl?.id === tpl.id}
              <button
                type="button"
                class="tcard"
                class:armed={isArmed}
                data-start-template={tpl.id}
                data-armed={isArmed ? "" : undefined}
                aria-pressed={isArmed}
                title={isArmed
                  ? armedHint
                  : key
                    ? t("app.projectStart.template.open", { name: tpl.name, key })
                    : tpl.name}
                onclick={() => pickTemplate(tpl)}
                oncontextmenu={(ev) => openTplMenu(ev, tpl)}
              >
                <TemplatePreview root={tpl.root} width={64} height={40} />
                <span class="tmain">
                  <span class="tnameline"
                    ><span class="tname">{tpl.name}</span>{#if isArmed}<span class="tcheck" aria-hidden="true">✓</span>{/if}</span
                  >
                  <span class="tsum">{templateSummary(tpl.root)}</span>
                </span>
                {#if key}<span class="letter"><Keys combo={key} size="sm" /></span>{/if}
              </button>
            {/if}
          {/each}
        </div>
        {#if armedTpl}
          <p class="thint" role="status" data-start-template-hint>{armedHint}</p>
        {/if}
      </section>
    {/if}

    <!-- ── 지난 대화 · 이 워크트리 ── -->
    <section class="sec" aria-labelledby="pstart-past-{paneId}" data-start-past>
      {#if chips.length > 1}
        <div class="pasthead">
          <h3 id="pstart-past-{paneId}">{t("app.projectStart.pastBare")}</h3>
          <ScopeChips
            {chips}
            current={scope}
            registered={remoteAlias !== null ? false : folderCtx.registered}
            host={remoteAlias}
            onpick={setScope}
          />
        </div>
      {:else}
        <h3 id="pstart-past-{paneId}">
          {t("app.projectStart.past")}{#if convos.length > 0}<span class="count">{convos.length}</span>{/if}
        </h3>
      {/if}
      {#if unread && remoteAlias !== null}
        <div class="offer">
          <p
            class="quiet"
            role="status"
            data-start-loading
            data-start-remote-state={connecting ? "connecting" : rh?.error ? "error" : rh?.offline ? "offline" : "loading"}
          >
            {connecting
              ? t("app.remoteConvos.connecting", { host: remoteAlias })
              : rh?.error
                ? t("app.remoteConvos.error", { host: remoteAlias, reason: rh.error })
                : rh?.offline
                  ? t("app.remoteConvos.offline", { host: remoteAlias })
                  : t("app.remoteConvos.reading", { host: remoteAlias })}
          </p>
          {#if offer === "main"}{@render connectButton(true)}{/if}
        </div>
      {:else if unread}
        {#if !conversationsError()}<p class="quiet" data-start-loading>{t("board.convo.loading")}</p>{/if}
      {:else if convos.length === 0}
        <!-- 아이콘 · 글만 — 범위는 위 칩 · Tab 이 바꾼다 -->
        <EmptyState
          icon="conversations"
          text={older > 0
            ? t("app.folderConvos.older.loading")
            : scope === "project"
              ? t("app.folderConvos.empty.project")
              : scope === "all"
                ? t("app.folderConvos.empty.all")
                : t("app.projectStart.empty")}
          data-start-empty
        />
      {:else}
        <ul class="rows" role="listbox" aria-label={t("app.projectStart.past")}>
          {#each visible as s, i (keyOf(s))}
            {@const key = keyOf(s)}
            {@const at = conversationOpen(s)}
            {@const meta = metaOf(s)}
            {@const album = albumOf(s)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <li
              class="crow"
              class:selected={i === selIndex}
              class:inert={!s.cwdExists}
              class:deleting={conversationDeleting(s)}
              role="option"
              aria-selected={i === selIndex}
              tabindex={i === selIndex ? 0 : -1}
              data-start-row={s.id}
              data-album={album?.runId}
              data-sel={i === selIndex ? "true" : "false"}
              data-agent={s.agent}
              data-state={at ? "open" : !s.cwdExists ? "missing" : elsewhere.has(key) ? "elsewhere" : "ok"}
              onmouseenter={() => {
                if (menuOpen || runMenu) return;
                hot = key;
                sel = runCount + i;
                if (confirmKey !== null && confirmKey !== key) confirmKey = null;
              }}
              onmouseleave={() => {
                if (hot === key) hot = null;
              }}
              onfocus={() => {
                sel = runCount + i;
                if (confirmKey !== null && confirmKey !== key) confirmKey = null;
              }}
              onclick={() => (sel = runCount + i)}
              ondblclick={() => openDefault(s)}
            >
              <span class="logo" title={aiDisplayName(s.agent) ?? s.agent}><AiGlyph name={s.agent} size={16} /></span>
              <span class="main">
                <span class="tline"
                  >{#if renaming === key}<ConvoTitleEdit
                      value={s.title}
                      onsave={(name) => renameConversation(s, name)}
                      ondone={renameDone}
                    />{:else}<span class="title" class:fallback={s.titleSource === "fallback"}>{s.title}</span
                    >{/if}{#if album?.mark}<ConvoAlbumMark mark={album.mark} />{/if}{#if at}<span
                      class="pill open"
                      data-pill="open"
                      title={conversationOpenOtherWindow(s) ? t("board.convo.openOther.title") : undefined}
                      >{t("board.convo.open")}</span
                    >{:else if !s.cwdExists}<span class="pill" data-pill="missing" title={t("board.convo.missing.title")}
                      >{t("board.convo.missing")}</span
                    >{:else if elsewhere.has(key) && confirmKey !== key}<span
                      class="pill elsewhere"
                      data-pill="elsewhere"
                      title={t("board.convo.elsewhere.title", { when: relativeTime(s.updatedAt, now, t) })}
                      >{t("board.convo.elsewhere")}</span
                    >{:else if conversationRunningRemote(s)}<span
                      class="pill open"
                      data-pill="remote-running"
                      title={t("board.convo.remoteRunning.title")}
                      >{t("board.convo.remoteRunning")}</span
                    >{/if}</span
                >
                <ConvoMeta chips={meta} />
              </span>
              {#if actsKey === key}
                <span class="racts" data-start-acts>
                  {#if confirmKey === key}
                    <span class="warnq" data-start-confirm>{t("board.convo.elsewhere.confirm")}</span>
                    <button
                      type="button"
                      class="btn btn-secondary btn-sm"
                      tabindex="-1"
                      data-act="cancel"
                      onclick={cancelConfirm}>{t("board.convo.elsewhere.cancel")}</button
                    >
                    <button
                      type="button"
                      class="btn btn-primary btn-sm"
                      tabindex="-1"
                      data-act="resume-anyway"
                      onclick={() => resume(s)}>{t("board.convo.elsewhere.resume")}</button
                    >
                  {:else}
                    <ConvoRowActions
                      open={at}
                      cwdExists={s.cwdExists}
                      viewKey="V"
                      onview={() => view(s)}
                      onfork={conversationForkable(s) ? () => fork(s) : undefined}
                      onhere={remoteAlias === null && !isRemoteConversation(s) && conversationCanFork(s.agent) && canForkHere(s, start.folder)
                        ? () => forkHere(s)
                        : undefined}
                      onrename={remoteAlias === null && !isRemoteConversation(s) && conversationCanRename(s.agent) ? () => (renaming = key) : undefined}
                      renameBlocked={renameBlockedOf(s, at, key)}
                      ondelete={remoteAlias === null && !isRemoteConversation(s) ? () => void deleteConversation(s) : undefined}
                      deleteBlocked={deleteBlockedReason(s, { open: at, elsewhere: elsewhere.has(key) })}
                      onprimary={() => resume(s)}
                      onchat={chatOf(s) === "hidden" ? undefined : () => chat(s)}
                      chatBlocked={chatBlockedOf(s)}
                      enterForm={conversationLaunchForm(s, now)}
                      onmenu={(open) => (menuOpen = open)}
                      onclosefocus={() => void focusSelected()}
                    />
                  {/if}
                </span>
              {:else}
                <span class="time">{relativeTime(s.updatedAt, now, t)}</span>
              {/if}
            </li>
          {/each}
        </ul>
        <div class="tail">
          {#if convos.length > visible.length}
            <button type="button" class="btn btn-ghost btn-sm" data-start-more onclick={() => (expanded = true)}
              >{t("board.convo.more", { n: convos.length - visible.length })}</button
            >
          {:else if older > 0}
            {@render olderButton()}
          {/if}
        </div>
      {/if}
      {#if remoteAlias !== null && rh && rh.rows !== null && rh.loading}
        <p class="quiet remote-more" data-start-progress>
          {rh.progress
            ? t("app.remoteConvos.readingMore", { host: remoteAlias, done: rh.progress.done, total: rh.progress.total })
            : t("app.remoteConvos.reading", { host: remoteAlias })}
        </p>
      {:else if remoteAlias !== null && rh && rh.rows !== null && rh.error}
        <p class="quiet remote-more" data-start-error>
          {t("app.remoteConvos.error", { host: remoteAlias, reason: rh.error })}
        </p>
      {/if}
      {#if remoteAlias !== null && offer === "small"}
        <div class="offer" data-start-stale>
          {#if connecting}<p class="quiet" role="status">{t("app.remoteConvos.connecting", { host: remoteAlias })}</p>{/if}
          {@render connectButton(false)}
        </div>
      {/if}
    </section>

    <!-- ── 바닥 줄 ── -->
    <footer class="keys" data-start-keys>
      {#if runIndex >= 0}
        <span><Keys combo="↑↓" /> {t("app.projectStart.keys.move")}</span>
        <span><Keys combo="Enter" /> {t("app.projectStart.runs.open")}</span>
      {:else if convos.length > 0}
        <span><Keys combo="↑↓" /> {t("app.projectStart.keys.move")}</span>
        <!-- 두 길이 함께 보일 때는 모양 이름(터미널 · 채팅), 하나뿐이면 "재개" -->
        <span><Keys combo="Enter" /> {t(!chatOn ? "board.convo.resume" : enterForm === "chat" ? "board.convo.openChat" : "board.convo.openTerminal")}</span>
        {#if chatOn}<span data-start-chat-key><Keys combo="Alt+Enter" /> {t(enterForm === "chat" ? "board.convo.openTerminal" : "board.convo.openChat")}</span>{/if}
        <span><Keys combo="Shift+Enter" /> {t("board.convo.fork")}</span>
        {#if forkHereSel}<span class="here"><Keys combo="Ctrl+Shift+Enter" /> {t("app.folderConvos.forkHere")}</span>{/if}
        <span><Keys combo="V" /> {t("app.projectStart.keys.view")}</span>
      {/if}
      {#if offer !== "none"}
        <span data-start-connect-key
          ><Keys combo={keyLetter(CONNECT_KEY)} /> {t(offer === "main" ? "app.remoteConvos.connect" : "app.remoteConvos.reconnect")}</span
        >
      {/if}
      {#if chips.length > 1}
        <span><Keys combo="Tab" /> {t("app.projectStart.keys.scope")}</span>
      {/if}
      {#if templates.length > 0}
        <span data-start-keys-templates
          ><Keys combo={templates.length > 1 ? `1–${Math.min(templates.length, TEMPLATE_KEYS)}` : "1"} />
          {t("app.projectStart.keys.templates")}</span
        >
      {/if}
      {#if letters.length > 0}
        <span>{#each letters as letter, i (i)}{#if i > 0}<span class="keycap-sep">{" "}</span>{/if}<Keys combo={letter} />{/each} {t("app.projectStart.new")}</span>
      {/if}
    </footer>
  </div>
</div>

{#if runMenu}
  <div class="tpl-portal" use:portal>
    <button
      type="button"
      class="tpl-backdrop"
      tabindex="-1"
      aria-label={t("files.menu.close.aria")}
      onclick={closeRunMenu}
      oncontextmenu={(ev) => {
        ev.preventDefault();
        closeRunMenu();
      }}
    ></button>
    <div
      class="tpl-menu menu-surface"
      role="menu"
      tabindex="-1"
      aria-label={t("app.projectStart.runs.menu", { name: runMenu.name })}
      data-start-run-menu={runMenu.name}
      style:left="{runMenu.x}px"
      style:top="{runMenu.y}px"
      bind:this={runMenuEl}
      onkeydown={runMenuKeydown}
    >
      <button
        type="button"
        class="menu-row"
        role="menuitem"
        data-run-menu-act="kill"
        onclick={() => runOnMenu(() => runs.find((r) => r.name === runMenu?.name), closeRunMenu, (run) => void killRun(run))}
        >{t("app.projectStart.runs.kill")}</button
      >
    </div>
  </div>
{/if}

{#if tplMenu}
  <div class="tpl-portal" use:portal>
    <button
      type="button"
      class="tpl-backdrop"
      tabindex="-1"
      aria-label={t("files.menu.close.aria")}
      onclick={closeTplMenu}
      oncontextmenu={(ev) => {
        ev.preventDefault();
        closeTplMenu();
      }}
    ></button>
    <div
      class="tpl-menu menu-surface"
      role="menu"
      tabindex="-1"
      aria-label={t("app.tabTemplates.menu.aria")}
      data-start-template-menu
      style:left="{tplMenu.x}px"
      style:top="{tplMenu.y}px"
      bind:this={tplMenuEl}
      onkeydown={tplMenuKeydown}
    >
      <button
        type="button"
        class="menu-row"
        role="menuitem"
        data-tpl-act="rename"
        onclick={() => runOnMenu(() => tplMenu?.id, closeTplMenu, (id) => {
          tplRenaming = id;
        })}
        >{t("app.tabTemplates.menu.rename")}</button
      >
      <div class="menu-sep" role="separator"></div>
      <button
        type="button"
        class="menu-row"
        role="menuitem"
        data-tpl-act="delete"
        onclick={() => runOnMenu(() => tplMenu?.id, closeTplMenu, (id) => void deleteTabTemplate(id))}
        >{t("app.tabTemplates.menu.delete")}</button
      >
    </div>
  </div>
{/if}

{#if formMenu && formMenu.a.kind === "ai"}
  <div class="tpl-portal" use:portal>
    <button
      type="button"
      class="tpl-backdrop"
      tabindex="-1"
      aria-label={t("files.menu.close.aria")}
      onclick={closeFormMenu}
      oncontextmenu={(ev) => {
        ev.preventDefault();
        closeFormMenu();
      }}
    ></button>
    <div
      class="tpl-menu form-menu menu-surface menu-keyed"
      role="menu"
      tabindex="-1"
      aria-label={formMenu.a.name}
      data-start-form-menu={formMenu.a.id}
      style:left="{formMenu.x}px"
      style:top="{formMenu.y}px"
      bind:this={formMenuEl}
      onkeydown={formMenuKeydown}
    >
      <p class="menu-title">{formMenu.a.name}</p>
      {#each AI_FORMS as form (form)}
        <button
          type="button"
          class="menu-row form-row"
          role="menuitem"
          data-launch-form={form}
          data-default={form === formMenuDefault ? "" : undefined}
          onpointermove={(ev) => {
            if (document.activeElement !== ev.currentTarget) ev.currentTarget.focus({ preventScroll: true });
          }}
          onclick={() => pickForm(form)}
        >
          <span class="form-name">{t(form === "chat" ? "app.ai.launch.chat" : "app.ai.launch.terminal")}</span>
          {#if form === formMenuDefault}<span class="menu-kbd">{t("app.shellmenu.default")}</span>{/if}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .nameline {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .picon {
    display: flex;
    flex: 0 0 auto;
  }

  .nameline .name {
    min-width: 0;
  }

  .hostchip {
    flex: none;
    padding: 0 var(--space-2);
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    line-height: 18px;
    border-radius: 999px;
    color: var(--fg-2);
    background: var(--surface-hover);
  }

  .remote-more {
    margin: var(--space-2) 0 0;
  }

  /* 조용한 한 줄 + 단추 — 좁으면 단추가 아랫줄로 */
  .offer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  /* 배경을 칠하지 않는다 — 판은 PaneHost 의 `.pane-box.start` 가 깐다 */
  .pstart {
    position: absolute;
    inset: 0;
    overflow: auto;
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    color: var(--fg-1);
    outline: none;
  }

  .inner {
    box-sizing: border-box;
    width: min(calc(720px + 2 * var(--space-4)), 100%);
    margin: 0 auto;
    padding: 72px var(--space-4) var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }

  /* ── 머리 ── */
  .head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-4);
    padding: 0 var(--space-2);
  }

  .who {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .name {
    margin: 0;
    font-size: var(--t-lg);
    font-weight: var(--fw-semibold);
    color: var(--fg-1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .path,
  .branch {
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .branch {
    flex: 0 1 auto;
    max-width: 40%;
  }

  /* 브랜치 기호는 고정폭 글꼴에 없는 경우가 많다 — UI 글꼴로 그린다 */
  .bglyph {
    font-family: var(--font-ui);
  }

  /* ── 덩어리 ── */
  .sec {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .sec h3 {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0 0 var(--space-1);
    padding: 0 var(--space-2);
    font-size: var(--t-xs);
    font-weight: var(--fw-regular);
    line-height: 20px;
    color: var(--fg-3);
  }

  .count {
    font-variant-numeric: tabular-nums;
  }

  .pasthead {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin: 0 0 var(--space-1);
  }

  .pasthead h3 {
    margin: 0;
  }

  /* ── 새로 시작 ── */
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .act {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    max-width: 100%;
    height: 32px;
    padding: 0 var(--space-2) 0 var(--space-3);
    font-family: inherit;
    font-size: var(--t-sm);
    color: var(--fg-1);
    background: transparent;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .act:hover {
    background: var(--surface-hover);
    border-color: var(--line-strong);
  }

  .act:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .ico {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    color: var(--fg-3);
  }

  .label {
    flex: 0 0 auto;
    white-space: nowrap;
  }

  /* 강조색은 쓰지 않는다(강조색은 셋뿐). `--surface-tile` 은 터미널 테마 색이라 크롬 글자와 갈린다(docs/log/2026-10-01-field-surface.md) */
  .act.default {
    background: var(--surface-raised);
    border-color: var(--line-strong);
  }

  .letter {
    flex: 0 0 auto;
    display: inline-flex;
  }

  /* ── 지난 대화 ── */
  .quiet {
    margin: 0;
    padding: var(--space-1) var(--space-2);
    font-size: var(--t-xs);
    line-height: 20px;
    color: var(--fg-3);
  }

  /* 여는 단추(`ConvoOpenButton`)가 이 폭으로 글자를 걷는다 */
  .rows {
    container: convo-list / inline-size;
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .crow {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 44px;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    outline: none;
    cursor: default;
  }

  .crow:hover {
    background: color-mix(in srgb, var(--surface-hover) 50%, transparent);
  }

  .crow.selected {
    background: var(--accent-soft);
  }

  /* 줄 자체가 아니라 내용 칸만 흐린다 — 줄에 opacity 를 걸면 그 안에서 뜨는 ⋯ 메뉴(`ConvoRowActions`)까지 반투명해진다 */
  .crow.inert > :not(.racts) {
    opacity: 0.6;
  }

  /* 지우는 중 — 자리는 그대로 두고 내용만 흐린다(칸이 뛰지 않게) */
  .crow.deleting > :not(.racts) {
    opacity: 0.45;
  }

  /* 포커스가 고른 줄을 따라다니므로 링을 겹쳐 그리지 않는다 — 선택은 판이 말한다 */
  .crow:focus-visible {
    outline: none;
  }

  .logo {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    line-height: 0;
  }

  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .title {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title {
    font-size: var(--t-sm);
    color: var(--fg-1);
  }

  .title.fallback {
    color: var(--fg-2);
    font-style: italic;
  }

  .time {
    flex: 0 0 auto;
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .racts {
    flex: 0 0 auto;
    display: inline-flex;
    gap: var(--space-2);
  }


  .pill {
    flex: 0 0 auto;
    padding: 1px var(--space-2);
    font-size: var(--t-xs);
    line-height: 18px;
    border-radius: var(--radius-sm);
    color: var(--fg-2);
    background: var(--surface-hover);
  }

  .tline {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .tline .title {
    min-width: 0;
  }

  .tline .pill {
    flex: none;
    line-height: 16px;
  }

  .pill.open {
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 16%, transparent);
  }

  /* 강조색이 아니라 경고색 — 주 동작이 아니라 조심하라는 표시 */
  .pill.elsewhere {
    color: var(--warn);
    background: color-mix(in srgb, var(--warn) 16%, transparent);
  }

  .rsub {
    min-width: 0;
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .rchip {
    border-radius: 999px;
  }

  .rchip.idle {
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 16%, transparent);
  }

  .rchip.app {
    color: var(--warn);
    background: color-mix(in srgb, var(--warn) 16%, transparent);
  }

  /* 확인 전 — 아직 모른다는 뜻이라 면을 칠하지 않는다 */
  .rchip.unchecked {
    color: var(--fg-3);
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }

  .rmore {
    flex: 0 0 auto;
  }


  .warnq {
    min-width: 0;
    max-width: 380px;
    font-size: var(--t-xs);
    line-height: 16px;
    color: var(--warn);
    word-break: keep-all;
  }

  .racts:has(.warnq) {
    flex: 0 1 auto;
    min-width: 0;
    align-items: center;
  }

  .racts:has(.warnq) :global(.btn) {
    flex: 0 0 auto;
  }

  .tail {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-top: var(--space-1);
  }

  /* ── 템플릿 ── */
  .tcards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .tcard {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
    padding: var(--space-2) var(--space-3);
    font-family: inherit;
    font-size: var(--t-sm);
    text-align: left;
    color: var(--fg-1);
    background: transparent;
    border: 1px solid var(--line);
    border-radius: var(--radius-surface-inner);
    cursor: pointer;
  }

  .tcard:hover {
    background: var(--surface-hover);
    border-color: var(--line-strong);
  }

  .tcard:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .tcard.renaming {
    cursor: default;
  }

  /* 고른 템플릿 — 앱의 고른 칩 · 줄과 같은 판 + 설정 카드의 "지금 쓰는 것" 과 같은 강조 테두리 */
  .tcard.armed,
  .tcard.armed:hover {
    color: var(--control-sel-fg);
    background: var(--control-sel-bg);
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .tcard.armed:hover {
    background: var(--control-sel-bg-hover);
  }

  .tcard.armed .tsum {
    color: var(--control-sel-fg);
    opacity: 0.8;
  }

  .tnameline {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
  }

  .tcheck {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 999px;
    font-size: 10px;
    line-height: 1;
    color: var(--control-on-fg);
    background: var(--control-on-bg);
  }

  /* 화면 읽기 프로그램에만 — 눈에는 고른 카드의 툴팁(사용자 결정) */
  .thint {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .tmain {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .tname,
  .tsum {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tsum {
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .tpl-portal {
    display: contents;
  }

  /* `ImageMenu` 와 같은 층 */
  .tpl-backdrop {
    position: fixed;
    inset: 0;
    z-index: 105;
    padding: 0;
    background: transparent;
    border: none;
    cursor: default;
  }

  .tpl-menu {
    position: fixed;
    z-index: 106;
    min-width: 170px;
    max-width: 260px;
  }

  /* 독의 새 타일 칸 모양 메뉴(`DockLaunch`)와 같은 폭 · 줄 */
  .tpl-menu.form-menu {
    min-width: 200px;
    max-width: min(320px, calc(100vw - 16px));
  }

  .form-row {
    display: flex;
    align-items: center;
  }

  .form-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* ── 바닥 줄 ── */
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-3) var(--space-2) 0;
    border-top: 1px solid var(--line);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .keys > span {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }

  .keys .here {
    color: var(--accent);
  }
</style>
