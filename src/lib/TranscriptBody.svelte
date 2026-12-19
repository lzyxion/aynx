<script lang="ts">
  /**
   * 기록 보기의 몸 — 기록 시트 · 채팅 타일 · 프로듀서 채팅이 같이 쓴다.
   *
   * - 본문은 글자로만 그린다 — `{@html}` 을 쓰지 않는다. 본문은 이 컴포넌트의 상태에만 있고 사라지면 버린다.
   * - 생각은 싣지 않는다(Rust 가 내지 않는다).
   * - 코드 블록 단추(`codeActions` — [복사] · [터미널에 넣기])는 닫힌 블록에만 선다 — 자라는 꼬리 글의 닫히지 않은 울타리
   *   (`splitOpenFence`)에는 넘기지 않는다(반쯤 쓴 명령을 넣지 않게).
   * - 말 복사(`copyable`)는 화면의 글만 — 첨부 · 그림 칩 · "잘림" 같은 표식은 넣지 않는다. 답을 아직 쓰는 턴에는 없다.
   *   답 복사 곁의 `agentAction`(채팅 타일의 [여기서 분기])도 같은 자리 · 같은 때에만 선다.
   * - 도구 줄 묶기(`[ai] fold_tools` · 판정은 `tool-fold.ts` · 문장은 `tool-fold-text.ts`): 접힌 도구의 `lead` · 알림 줄은 제자리에 그리고, 말 복사는 run 의 마지막 보이는 줄로
   *   옮긴다(`copyAt`). 프로듀서 채팅도 같은 길이고, `mcpWords` 는 MCP 도구의 글만 바꾼다(묶는 판정은 그대로 · `on` 이 있으면 그 줄만).
   */
  import { onDestroy, tick, untrack, type ComponentProps, type Snippet } from "svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import AiGlyph from "$lib/AiGlyph.svelte";
  import { aiAvatarSrc } from "$lib/avatars.svelte.js";
  import { aiIconName } from "$lib/pane-icons";
  import { settings } from "$lib/settings.svelte.js";
  import { cliAgentCall, commandDescription, ROLE_ICON, roleShowsName, toolRole, type ToolRole } from "$lib/tool-roles";
  import { foldTools, foldUnit, type ToolFold } from "$lib/tool-fold";
  import { foldPhrases, linePhrase, pagePhrase } from "$lib/tool-fold-text";
  import { typingPhase, type TypingHint } from "$lib/typing-phase";
  import { modelEffortLabel } from "$lib/model-order";
  import MarkdownBlocks from "$lib/MarkdownBlocks.svelte";
  import { splitOpenFence } from "$lib/markdown";
  import { imageSrcsOfTexts } from "$lib/doc-images";
  import type { DocImageState } from "$lib/doc-images.svelte";
  import type { PathMatch } from "$lib/path-links";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { TranscriptItem, TranscriptPage, TranscriptPicture } from "$lib/context";
  import { filesBesidePics, type SentPic } from "$lib/pane/composer-attachments";
  import ImageMenu from "$lib/ImageMenu.svelte";
  import { imageMenuActions, inlineImageName, type ImageMenuAction } from "$lib/image-menu";
  import { runImageAction } from "$lib/image-actions";
  import { isRemote } from "$lib/ipc";
  import { writeClipboard } from "$lib/clipboard";
  import { formatDuration } from "$lib/finish-notify";
  import { toast } from "$lib/toast.svelte.js";
  import { openWebLink, tileOfTarget } from "$lib/app/web-links.svelte.js";
  import type { LinkHow } from "$lib/web/links";
  import {
    linkChips,
    liveCut,
    mcpToolParts,
    mergeLatestPage,
    parseMarkdown,
    notesInReach,
    placeNotes,
    prependItems,
    runningToolIndexes,
    toolFlag,
    toolHeadline,
    unwrapPasted,
    agentTurns,
    liveGrew,
    liveMark,
    hiddenImageCount,
    withoutImagePlaceholders,
    pictureKey,
    userPictures,
    type AgentTurn,
    type AgentTurnEnd,
    type LiveRow,
    type McpWords,
    type TranscriptNote,
    type ToolTaskView,
  } from "$lib/transcript";
  import { sentMatches } from "$lib/pane/composer-keys";

  let {
    convKey,
    fetchPage,
    failureOf,
    emptyText,
    column = false,
    bodyEl = $bindable(null),
    onloaded,
    chat = false,
    activity = null,
    typingHint = null,
    live = [],
    liveCard,
    hold = null,
    refresh = 0,
    onrefreshed,
    diagrams = false,
    images,
    pictures,
    agentHead,
    mcpWords,
    userMark,
    turnBreak,
    notes = [],
    noteCard,
    paths,
    codeActions,
    copyable = false,
    cardItem,
    itemCard,
    userAction,
    agentAction,
    turnTime = false,
    toolTask,
    toolTaskRunning,
    agentGlyph = null,
    away = $bindable(false),
    unseen = $bindable(false),
  }: {
    /** 바뀌면(열림 포함) 처음부터 · `null` 이면 아무것도 읽지 않는다 */
    convKey: string | null;
    /** `before` 가 없으면 최신 쪽 */
    fetchPage: (before: number | null) => Promise<TranscriptPage>;
    failureOf: (e: unknown) => string;
    emptyText?: string;
    column?: boolean;
    bodyEl?: HTMLElement | null;
    onloaded?: (ok: boolean) => void;
    chat?: boolean;
    activity?: "running" | "permission" | "idle" | null;
    /** 맨 끝 "…하는 중" 줄에 부르는 쪽만 아는 상황(채팅 타일의 압축 · 다시 시도) */
    typingHint?: TypingHint;
    /** 자리 규칙은 `notesInReach` · `placeNotes` */
    notes?: readonly TranscriptNote[];
    noteCard?: Snippet<[string]>;
    live?: readonly LiveRow[];
    liveCard?: Snippet<[string]>;
    /** 턴이 도는 동안 받은 쪽은 그 턴의 앞부분을 품고 있어 이것으로 잘라 그린다(`liveCut`) — 받는 때에만 읽는다 */
    hold?: { userText: string | null; earlier?: readonly string[] } | null;
    /** 올라가면 최신 쪽을 한 번 받는다 — 부르는 쪽은 `onrefreshed` 뒤에 꼬리를 걷는다 */
    refresh?: number;
    onrefreshed?: (ok: boolean) => void;
    diagrams?: boolean;
    images?: {
      state(src: string): DocImageState;
      broken(src: string): void;
      sync(srcs: readonly string[]): void;
      source?(src: string): { path: string; mime: string; read: () => Promise<ArrayBuffer> } | null;
    };
    pictures?: {
      state(p: TranscriptPicture): DocImageState;
      broken(p: TranscriptPicture): void;
      sync(ps: readonly TranscriptPicture[]): void;
      source(p: TranscriptPicture): { mime: string; read: () => Promise<ArrayBuffer> } | null;
    };
    /** 인자 = 이 덩어리가 지금 응답 중인 마지막 덩어리인가 */
    agentHead?: Snippet<[boolean]>;
    mcpWords?: McpWords;
    /** `pill` = 기록이 맞는 앱의 깨움(말풍선 대신 알약) · `note` = 꼴만 맞고 앱 기록 없음 */
    userMark?: (items: readonly TranscriptItem[]) => readonly ({ pill: string } | { note: string } | { hide: true } | null)[];
    /** 인자 = 직전 에이전트 줄의 시각 */
    turnBreak?: (at: number | null) => string;
    paths?: { title: (m: PathMatch) => string | null; open: (m: PathMatch) => void };
    /** 닫힌 블록에만 넘긴다(머리말) */
    codeActions?: ComponentProps<typeof MarkdownBlocks>["codeActions"];
    copyable?: boolean;
    /** 참인 기록 줄은 줄 대신 `itemCard` 로 그린다(둘째 인자 = 받은 쪽의 마지막 그런 줄인가) — 없으면 모두 보통 줄 */
    cardItem?: (item: TranscriptItem) => boolean;
    itemCard?: Snippet<[TranscriptItem, boolean]>;
    /** 받은 쪽 사람 줄의 복사 단추 곁에 그린다(꼬리 · 보내는 중 줄에는 없다) — 없으면 아무것도 그리지 않는다 */
    userAction?: Snippet<[TranscriptItem]>;
    /** 답 턴의 복사 단추 곁에 그린다(`copyable` 일 때 · 답을 쓰는 턴에는 없다) — 없으면 아무것도 그리지 않는다 */
    agentAction?: Snippet<[AgentTurnEnd]>;
    /** 채팅 타일만 — 답 턴의 복사 단추 줄 오른쪽 끝에 그 턴의 총 소요 시간(늘 보임) */
    turnTime?: boolean;
    /** 채팅 타일만 — 그 도구 호출이 띄운 작업의 진행(도는 표시 · 지금 하는 일 · 합계 · 멈춤/실패 표지). 없거나 `null` 이면 보통 줄 */
    toolTask?: (tool: NonNullable<TranscriptItem["tool"]>) => ToolTaskView | null;
    /** 그 작업이 도는가 — 도구 묶기(`fold`)는 `toolTask` 대신 이것만 본다(`toolTask` 는 걸린 시간 시계를 읽어 1초마다 기록 전체를 다시 묶는다) */
    toolTaskRunning?: (tool: NonNullable<TranscriptItem["tool"]>) => boolean;
    /** 하위 에이전트 줄의 그림 — 그 대화 CLI 의 `AiGlyph` 이름. 없으면 `ai` 아이콘 */
    agentGlyph?: string | null;
    /** 맨 아래가 아니다(읽기만) — 채팅 타일의 [맨 아래로] */
    away?: boolean;
    /** 맨 아래가 아닌 사이 새 내용이 왔다(읽기만) */
    unseen?: boolean;
  } = $props();

  const agentCopies = $derived.by(() => {
    if (!copyable) return new Map<string, AgentTurn>();
    const seq = [
      ...shown.map((x) => ({ id: `h${x.k}`, item: x.item })),
      ...live.flatMap((r) => (r.item ? [{ id: `l${r.key}`, item: r.item }] : [])),
    ];
    const busy = activity === "running" || activity === "permission" || live.some((r) => r.streaming);
    return agentTurns(seq, !busy);
  });

  async function copyMessage(text: string) {
    const ok = await writeClipboard(text);
    if (ok) toast.success(t("board.viewer.copy.done"));
    else toast.error(t("board.viewer.copy.fail"));
  }

  /** 이름표가 있는 것만 번역 — 나머지는 CLI 의 이름 그대로 */
  const toolLabel = (name: string | null) =>
    name === null ? t("board.viewer.tool.result") : name === "imageGeneration" ? t("board.viewer.tool.imageGeneration") : name;

  /** 그 줄에 사람 말을 쓰나 — `on` 이 가른 구간(돌아온 채팅 타일의 프로듀서 구간)만 */
  const wordsFor = (item: TranscriptItem | null | undefined): McpWords | null =>
    mcpWords && (!mcpWords.on || (!!item && mcpWords.on(item))) ? mcpWords : null;
  const foldText = (g: ToolFold) => g.parts.flatMap((p) => foldPhrases(p, t, wordsFor(flatItem.get(p.ids[0]))));
  /** 도구 한 줄의 이름표 · 요약 — 사람 말이 있는 MCP 도구는 `서버말  도구말`(돌면 `doing`), 서버 말만 있으면 서버 이름만 바꾼다 */
  function toolText(item: TranscriptItem, spinning: boolean): { label: string; summary: string; said: boolean } {
    const tool = item.tool!;
    const h = toolHeadline(tool);
    // 웹은 묶기를 꺼도 검색어 뒤에 결과 사이트까지 — 요약(검색어)만으로는 어디를 봤는지 모른다
    const role = toolRole(tool.name, tool.summary);
    if (role === "page") {
      const summary = pagePhrase([tool], t);
      return { label: summary, summary, said: true };
    }
    // AI CLI 를 부른 명령은 하위 에이전트 줄과 같은 글 — 명령 대신 설명(없으면 명령 그대로)
    if (role === "agent" && cliAgentCall(tool.summary)) return { label: toolLabel(h.name), summary: commandDescription(tool.input) ?? h.summary, said: false };
    if (role === "web") {
      const p = linePhrase(tool, spinning, t);
      return { label: toolLabel(h.name), summary: p ? `${p.pre}${p.names}${p.post}` : h.summary, said: false };
    }
    const words = wordsFor(item);
    const parts = words ? mcpToolParts(tool.name) : null;
    if (!parts || !words) return { label: toolLabel(h.name), summary: h.summary, said: false };
    const server = words.server(parts.server);
    const word = words.tool(parts.server, parts.tool, tool.input);
    if (word === null) return { label: server === null ? toolLabel(h.name) : `${server} · ${parts.tool}`, summary: h.summary, said: false };
    return { label: server ?? parts.server, summary: (spinning ? words.doing?.(parts.server, parts.tool, tool.input) : null) ?? word, said: true };
  }

  const STICK_PX = 32;

  /** 열쇠는 받은 차례 — 앞에 붙어도 펼침 상태가 따라간다 */
  let items = $state<{ k: number; item: TranscriptItem }[]>([]);
  let cursor = $state<number | null>(null);
  let loading = $state(false);
  let loadingOlder = $state(false);
  let failed = $state<string | null>(null);
  let open = $state<Set<number>>(new Set());
  let nextKey = 0;
  /** 늦게 온 옛 답이 새 대화를 덮지 않게 */
  let seq = 0;
  // 사라진 뒤 돌아온 읽기는 버린다 — 이어 가면 부모의 derived(`hold` 등)를 읽어 `derived_inert` 가 난다
  onDestroy(() => {
    seq++;
  });
  let polling = false;
  /** 사람이 스크롤하면 다시 잰다 — 붙어 있는 동안 높이가 늘면(늦게 그려지는 코드 블록 등) 맨 아래로 따라간다 */
  let stuck = $state(true);
  let colEl = $state<HTMLElement | null>(null);
  /** `null` = 전부 */
  let cut = $state<number | null>(null);
  const shown = $derived(cut === null ? items : items.slice(0, cut));
  /** 기록도 말 줄도 없이 카드만 선 대화(새 채팅 타일의 작업안 꼬리 카드) — 대화가 있을 때처럼 칸 바닥(입력 칸 바로 위)에 붙인다 */
  const cardsOnly = $derived(
    !loading && items.length === 0 && live.length > 0 && live.every((r) => !r.item) && (notes.length === 0 || !noteCard),
  );

  const noteUser = $derived(new Set(notes.filter((n) => n.user).map((n) => n.key)));

  const carded = $derived.by(() => {
    const ks = new Set<number>();
    if (!cardItem || !itemCard) return { ks, last: -1 };
    for (const x of shown) if (cardItem(x.item)) ks.add(x.k);
    let last = -1;
    for (const k of ks) last = k;
    return { ks, last };
  });

  const notePlace = $derived(
    placeNotes(shown, noteCard ? notesInReach(items.map((x) => x.item), notes, cursor !== null) : []),
  );

  $effect(() => {
    if (!images) return;
    const texts: string[] = [];
    for (const { item } of shown) if (item.role === "assistant" && item.text) texts.push(item.text);
    for (const r of live) if (r.item?.role === "assistant" && r.item.text) texts.push(r.item.text);
    const srcs = imageSrcsOfTexts(texts);
    untrack(() => images.sync(srcs));
  });
  $effect(() => {
    if (!pictures) return;
    const ps = userPictures([...shown.map((x) => x.item), ...live.flatMap((r) => (r.item ? [r.item] : []))]);
    untrack(() => pictures.sync(ps));
  });

  /** 주소는 `MarkdownBlocks` 가 `isWebUrl` 로 이미 걸렀다 */
  function openLink(href: string, how?: LinkHow) {
    openWebLink(href, { reverse: how?.reverse === true, near: tileOfTarget(how?.from ?? null) });
  }

  /** 손잡이는 여는 순간 지역 값으로 묶는다(docs/conventions.md 의 "메뉴를 닫는 코드") */
  let picMenu = $state<{ x: number; y: number; run: (a: ImageMenuAction) => void } | null>(null);
  function openPicMenu(ev: MouseEvent, p: TranscriptPicture, i: number) {
    const el = ev.currentTarget instanceof HTMLImageElement ? ev.currentTarget : null;
    const source = pictures?.source(p);
    if (!el || !source) return;
    ev.preventDefault(); // 앱 메뉴 — 창 전역의 네이티브 메뉴 막기가 비켜 선다
    ev.stopPropagation();
    const target = { kind: "inline" as const, name: inlineImageName(source.mime, i), ...source };
    picMenu = { x: ev.clientX, y: ev.clientY, run: (a) => runImageAction(a, target, el) };
  }
  const cutNow = (xs: { item: TranscriptItem }[]) =>
    liveCut(
      xs.map((x) => x.item),
      untrack(() => hold),
      sentMatches,
    );

  const atBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_PX;
  const toBottom = () => {
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
    stuck = true;
  };

  $effect(() => {
    away = !stuck;
    if (stuck) unseen = false;
  });

  /** 부드러운 스크롤이 도는 동안 중간 `scroll` 로 `stuck` 을 풀지 않는다 — 사람이 휠 · 키 · 누르기로 끼어들면 곧바로 거둔다 */
  let glideUntil = 0;
  export function toEnd(): void {
    const el = bodyEl;
    if (!el) return;
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    stuck = true;
    glideUntil = smooth ? performance.now() + 900 : 0;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }
  function onBodyScroll(): void {
    const el = bodyEl;
    if (!el) return;
    if (glideUntil > performance.now() && !atBottom(el)) return;
    glideUntil = 0;
    stuck = atBottom(el);
  }
  $effect(() => {
    const el = bodyEl;
    if (!el) return;
    const stop = () => (glideUntil = 0);
    const kinds = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    for (const k of kinds) el.addEventListener(k, stop, { passive: true });
    return () => {
      for (const k of kinds) el.removeEventListener(k, stop);
    };
  });

  let mark = liveMark([]);
  $effect(() => {
    const next = liveMark(live);
    const grew = liveGrew(mark, next);
    mark = next;
    if (grew && !untrack(() => stuck)) unseen = true;
  });

  $effect(() => {
    const col = colEl;
    if (!col || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (stuck && bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
    });
    ro.observe(col);
    return () => ro.disconnect();
  });

  const wrap = (xs: TranscriptItem[]) => xs.map((item) => ({ k: nextKey++, item }));
  const fetchNow = (before: number | null) => untrack(() => fetchPage)(before);
  const failText = (e: unknown) => untrack(() => failureOf)(e);

  $effect(() => {
    const key = convKey;
    items = [];
    cut = null;
    cursor = null;
    failed = null;
    open = new Set();
    openFolds = new Set();
    loadingOlder = false;
    stuck = true;
    if (!key) {
      loading = false;
      return;
    }
    const mine = ++seq;
    loading = true;
    void (async () => {
      await tick();
      let ok = false;
      try {
        const page = await fetchNow(null);
        if (mine !== seq) return;
        items = wrap(page.items);
        cursor = page.cursor;
        cut = cutNow(items);
        ok = true;
      } catch (e) {
        if (mine === seq) failed = failText(e);
      } finally {
        if (mine === seq) loading = false;
      }
      await tick();
      if (mine !== seq) return;
      toBottom();
      untrack(() => onloaded)?.(ok);
    })();
  });

  async function loadOlder(): Promise<void> {
    if (convKey === null || cursor === null || loadingOlder) return;
    const mine = seq;
    loadingOlder = true;
    try {
      const page = await fetchNow(cursor);
      if (mine !== seq) return;
      const before = bodyEl ? bodyEl.scrollHeight - bodyEl.scrollTop : 0;
      stuck = false; // 앞에 붙여 늘어난 높이로 맨 아래까지 끌려가지 않게
      items = prependItems(wrap(page.items), items);
      cursor = page.cursor;
      await tick();
      if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight - before;
    } catch (e) {
      if (mine === seq) failed = failText(e);
    } finally {
      if (mine === seq) loadingOlder = false;
    }
  }

  /** `busy` = 다른 읽기가 돌아 비켜 섰다 */
  async function poll(): Promise<"busy" | "ok" | "fail"> {
    if (loading || loadingOlder || polling || convKey === null) return "busy";
    const mine = seq;
    polling = true;
    try {
      const page = await fetchNow(null);
      if (mine !== seq) return "busy";
      const el = bodyEl;
      const stick = !el || stuck || atBottom(el);
      // 꼬리가 있으면 새로 읽은 줄은 꼬리가 이미 보인 턴이다 — 새 내용은 꼬리 쪽이 잰다
      const news = !stick && live.length === 0;
      const cur = items;
      const m = cur.length === 0 ? null : mergeLatestPage(cur.map((x) => x.item), page.items);
      if (m === null) {
        if (cur.length > 0 || page.items.length > 0) {
          if (news) unseen = true;
          items = wrap(page.items);
          cursor = page.cursor;
          open = new Set();
        }
      } else {
        const fresh = page.items.slice(m.skip);
        const tail = fresh.map((item, i) => {
          const old = cur[m.at + i];
          if (!old) return { k: nextKey++, item };
          return JSON.stringify(old.item) === JSON.stringify(item) ? old : { k: old.k, item };
        });
        const same = tail.length === cur.length - m.at && tail.every((x, i) => x === cur[m.at + i]);
        if (!same) {
          if (news) unseen = true;
          items = [...cur.slice(0, m.at), ...tail];
        }
      }
      cut = cutNow(items);
      failed = null;
      if (stick) {
        await tick();
        if (mine === seq) toBottom();
      }
      return "ok";
    } catch (e) {
      if (mine === seq && items.length === 0) failed = failText(e);
      return "fail";
    } finally {
      polling = false;
    }
  }

  // ── 턴 끝의 한 번 ──

  /** CLI 가 기록 파일에 마지막 줄을 적을 틈 */
  const REFRESH_DELAY_MS = 250;
  const REFRESH_RETRY_MS = 300;
  const REFRESH_TRIES = 20;
  let lastRefresh = untrack(() => refresh);
  $effect(() => {
    const r = refresh;
    if (r === lastRefresh) return;
    lastRefresh = r;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = async (left: number) => {
      if (stop) return;
      if (untrack(() => convKey) === null) {
        untrack(() => onrefreshed)?.(false);
        return;
      }
      const got = await poll();
      if (stop) return;
      if (got === "busy" && left > 0) {
        timer = setTimeout(() => void run(left - 1), REFRESH_RETRY_MS);
        return;
      }
      untrack(() => onrefreshed)?.(got === "ok");
    };
    timer = setTimeout(() => void run(REFRESH_TRIES), REFRESH_DELAY_MS);
    return () => {
      stop = true;
      if (timer !== null) clearTimeout(timer);
    };
  });

  /** 꼬리가 있으면 기록 쪽 도구는 돌지 않는다 — 꼬리가 제 것을 안다 */
  const running = $derived.by(() => {
    if ((activity !== "running" && activity !== "permission") || live.length > 0) return new Set<number>();
    return new Set(runningToolIndexes(shown.map((x) => x.item)).map((i) => shown[i].k));
  });

  /** 꼬리에 답 줄이 있으면 꼬리만 · 없으면 받은 쪽(도는 도구는 `running`) */
  const typing = $derived.by(() => {
    // 뜨는 중은 턴이 서기 전이라 activity 가 아직 idle 이다
    if (activity !== "running" && activity !== "permission" && typingHint !== "starting") return null;
    const tail = live.some((r) => r.item && r.item.role !== "user")
      ? live.map((r) => ({ item: r.item, running: (r.spinning ?? false) || (!!r.item?.tool && !!toolTaskRunning?.(r.item.tool)), streaming: r.streaming ?? false }))
      : shown.map((x) => ({ item: x.item, running: running.has(x.k), streaming: false }));
    return typingPhase(tail, { permission: activity === "permission", hint: typingHint });
  });

  let openLive = $state<Set<string>>(new Set());
  function toggleLive(key: string): void {
    const next = new Set(openLive);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    openLive = next;
  }

  // ── 에이전트 머리 · 도구 묶음 ──

  /** 머리 · 도구 묶음의 경계는 받은 쪽과 꼬리를 건너 이어진다 */
  const flat = $derived.by(() => {
    if (!agentHead && !turnBreak && !foldOn) return [];
    return [
      ...shown.map((x) => ({ id: `h${x.k}`, item: x.item as TranscriptItem | null, spinning: running.has(x.k) })),
      ...live.map((r) => ({ id: `l${r.key}`, item: r.item, spinning: r.spinning ?? false })),
    ];
  });

  const marks = $derived.by(() => {
    const m = new Map<number, { pill: string } | { note: string } | { hide: true }>();
    if (!userMark) return m;
    const out = userMark(shown.map((x) => x.item));
    shown.forEach((x, i) => {
      const v = out[i];
      if (v) m.set(x.k, v);
    });
    return m;
  });

  const breaks = $derived.by(() => {
    const out = new Map<string, number | null>();
    if (!turnBreak) return out;
    let agentAt: number | null | undefined = undefined;
    for (const f of flat) {
      const role = f.item?.role;
      if (!role) continue;
      if (role === "user") {
        if (agentAt !== undefined) out.set(f.id, agentAt);
        agentAt = undefined;
      } else {
        agentAt = f.item?.at ?? agentAt ?? null;
      }
    }
    return out;
  });

  const heads = $derived.by(() => {
    const out = new Set<string>();
    let last: string | null = null;
    if (!agentHead) return { set: out, last };
    let afterUser = true;
    for (const f of flat) {
      const role = f.item?.role;
      if (!role) continue;
      if (role === "user") {
        afterUser = true;
        continue;
      }
      if ((role === "assistant" || role === "tool") && afterUser) {
        out.add(f.id);
        last = f.id;
        afterUser = false;
      }
    }
    return { set: out, last };
  });

  const foldOn = $derived(settings.foldTools);
  const fold = $derived.by(() => {
    if (!foldOn) return null;
    const entries = flat.map((f) => ({
      id: f.id,
      item: f.item,
      running: f.spinning || (!!f.item?.tool && !!toolTaskRunning?.(f.item.tool)),
    }));
    return foldTools(entries, {
      cards: new Set([...carded.ks].map((k) => `h${k}`)),
      busy: activity === "running" || activity === "permission",
      copies: new Set(agentCopies.keys()),
    });
  });
  const flatItem = $derived(new Map(flat.map((f) => [f.id, f.item])));
  /** 그 자리의 말 복사 — 접힌 도구에 걸린 것도 여기로 옮겨 온다 */
  const copyFor = (unit: string): AgentTurn | null => {
    const moved = fold?.copyAt.get(unit);
    return agentCopies.get(moved ?? unit) ?? null;
  };

  let openFolds = $state<Set<string>>(new Set());
  function toggleFold(key: string): void {
    const next = new Set(openFolds);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    openFolds = next;
  }

  let lastLiveUser = "";
  $effect(() => {
    const last = live.length > 0 ? live[live.length - 1] : null;
    if (!last || last.item?.role !== "user" || last.key === lastLiveUser) return;
    lastLiveUser = last.key;
    void tick().then(toBottom);
  });

  function toggle(k: number): void {
    const next = new Set(open);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    open = next;
  }

  const fmtAt = (ms: number | null) => (ms === null ? undefined : new Date(ms).toLocaleString());
</script>

{#snippet row(
  item: TranscriptItem,
  expanded: boolean,
  ontoggle: () => void,
  spinning: boolean,
  dim = false,
  note: string | null = null,
  streaming = false,
  files: readonly string[] = [],
  mark: { pill: string } | { note: string } | { hide: true } | null = null,
  copy: AgentTurn | null = null,
  sentPics: readonly SentPic[] = [],
  acted = false,
  waiting: string | null = null,
  cancel: LiveRow["cancel"] = null,
  inFold = false,
)}
  {#if item.role === "user" && mark && "hide" in mark}
    <!-- 같은 깨움을 꼬리가 지금 그린다 — 기록 쪽은 그리지 않는다 -->
  {:else if item.role === "user" && mark && "pill" in mark}
    <li class="item wake-pill" data-item="wake" title={fmtAt(item.at)}>
      <span class="wake-in"><UiIcon name="bell" size={13} /><span>{mark.pill}</span></span>
    </li>
  {:else if item.role === "user"}
    {@const chips = linkChips(item.link)}
    {@const pics = pictures ? (item.pictures ?? []) : []}
    {@const hidden = hiddenImageCount(item, !!pictures, (p) => pictures?.state(p).status === "fail")}
    <!-- `[Image #N]` 자리표를 떼는 판정은 여기 — 불러오기 실패는 화면만 안다 -->
    {@const shownText = item.text ? withoutImagePlaceholders(unwrapPasted(item.text), item.images > 0 && pics.length > 0 && hidden === 0) : ""}
    {@const utext = copyable ? shownText : ""}
    {@const okPics = pics.filter((p) => pictures?.state(p).status === "ok")}
    {@const fileNames = [...(item.files ?? []), ...filesBesidePics(files, sentPics)]}
    {@const hasPics = okPics.length > 0 || sentPics.length > 0}
    <!-- 그림만 보낸 말은 빈 말풍선을 그리지 않는다 — 대기 · 흐림 표시는 그림 줄이 대신 받는다 -->
    {@const bubble = !hasPics || shownText !== "" || hidden > 0 || fileNames.length > 0 || !!item.truncated || !!note || !!(mark && "note" in mark) || !!cancel}
    {#if chips.length > 0}
      <li class="item linkchip" data-item="link" data-link={chips[0].key === "board.viewer.unlinked" ? "off" : "on"}>
        {#each chips as chip, i (i)}<span>{t(chip.key, { label: chip.label })}</span>{/each}
      </li>
    {/if}
    {#if hasPics}
      <!-- 그림은 말풍선 밖 위에 정사각 썸네일로 -->
      <li class="item upics" class:hug={bubble} class:pending={dim} class:waiting={waiting !== null} data-item="user-pics" title={fmtAt(item.at)}>
        {#if !bubble && waiting !== null}<span class="sr">{t("board.viewer.waiting")}</span>{/if}
        {#each okPics as p (pictureKey(p))}
          {@const i = pics.indexOf(p)}
          {@const st = pictures?.state(p)}
          {#if st?.status === "ok"}
            <img
              class="upic"
              src={st.url}
              alt={inlineImageName(p.mime, i)}
              oncontextmenu={(ev) => openPicMenu(ev, p, i)}
              onerror={() => pictures?.broken(p)}
            />
          {/if}
        {/each}
        {#each sentPics as sp, i (i)}<img class="upic" src={sp.url} alt={sp.name} data-sent-pic />{/each}
      </li>
    {/if}
    {#if bubble}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <li
      class="item user"
      class:pending={dim}
      class:waiting={waiting !== null}
      class:copyable={utext.trim() !== "" || !!cancel}
      data-item="user"
      data-waiting={waiting ?? undefined}
      title={fmtAt(item.at)}
      tabindex={copyable ? -1 : undefined}
    >
      <!-- 대기 표시는 흐림뿐 — 보조 기술에만 글로 알린다 -->
      {#if waiting !== null}<span class="sr">{t("board.viewer.waiting")}</span>{/if}
      {#if shownText}<p class="utext">{shownText}</p>{/if}
      {#if hidden > 0}<span class="chip">{t("board.viewer.images", { n: hidden })}</span>{/if}
      {#each fileNames as f, i (i)}<span class="chip file" data-sent-file><UiIcon name="file" size={14} /><span>{f}</span></span>{/each}
      {#if item.truncated}<span class="cut">{t("board.viewer.truncated")}</span>{/if}
      {#if note}<span class="cut">{note}</span>{/if}
      {#if mark && "note" in mark}<span class="cut" data-wake-unrecorded>{mark.note}</span>{/if}
      {#if utext.trim() !== ""}{@render msgCopy(utext, "user", acted ? item : null, cancel)}
      {:else if cancel}<span class="mcopy user">{@render cancelBtn(cancel)}</span>{/if}
    </li>
    {/if}
  {:else if item.role === "assistant"}
    {@const parts = streaming && (diagrams || codeActions) ? splitOpenFence(item.text ?? "") : { done: item.text ?? "", open: null }}
    <!-- 다이어그램 · 코드 블록 단추는 닫힌 몫에만 — 머리말 -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <li class="item assistant" data-item="assistant" tabindex={copyable ? -1 : undefined}>
      <MarkdownBlocks blocks={parseMarkdown(parts.done)} compact {diagrams} {images} linkImages={!!images} onlink={openLink} linkClick="plain" linkStyle="chip" {paths} {codeActions} />
      {#if parts.open !== null}<MarkdownBlocks blocks={parseMarkdown(parts.open)} compact {images} linkImages={!!images} onlink={openLink} linkClick="plain" linkStyle="chip" {paths} />{/if}
      {#if item.truncated}<span class="cut">{t("board.viewer.truncated")}</span>{/if}
      {#if copy !== null}{@render msgCopy(copy.text, "agent", null, null, copy)}{/if}
    </li>
  {:else if item.role === "interrupted"}
    <li class="item stopped" data-item="interrupted" title={fmtAt(item.at)}>{t("board.viewer.interrupted")}{#if copy !== null}{@render msgCopy(copy.text, "agent", null, null, copy)}{/if}</li>
  {:else if item.tool}
    {@const h = toolHeadline(item.tool)}
    {@const flag = toolFlag(item.tool)}
    {@const task = toolTask?.(item.tool) ?? null}
    {@const role = toolRole(item.tool.name, item.tool.summary)}
    {@const cliCall = role === "agent" ? cliAgentCall(item.tool.summary) : null}
    {@const said = toolText(item, spinning || !!task?.running)}
    {@const label = said.label}
    {@const busy = spinning || !!task?.running}
    {@const phrase = foldOn && !inFold ? linePhrase(item.tool, busy, t) : null}
    <li class="item tool" class:err={flag === "error"} class:denied={flag === "denied"} data-item="tool">
      <button
        type="button"
        class="tline"
        aria-expanded={expanded}
        data-tool={h.name ?? ""}
        data-tool-task={task ? (task.running ? "running" : (task.flag?.tone ?? "done")) : undefined}
        onclick={ontoggle}
      >
        <!-- 펼침 표시는 두지 않는다 — 줄 전체가 펼치는 단추다(aria-expanded). 도는 표시만 맨 앞에 선다 -->
        {#if busy}
          <span class="spin" data-tool-running aria-hidden="true"></span>
        {/if}
        {#if !(phrase && busy) && (role !== "page" || busy)}{@render roleGlyph(role, label, cliCall?.cli)}{/if}
        {#if roleShowsName(role)}<span class="tname">{label}</span>{/if}
        {#if task?.model}<span class="tmdl" title={task.model.title} data-tool-task-model={task.model.title}>{task.model.text}</span>
        {:else if cliCall?.model}<span class="tmdl" title={cliCall.model} data-tool-task-model={cliCall.model}>{modelEffortLabel(cliCall.model, null)}</span>{/if}
        {#if phrase}<span class="tsay" data-tool-say>{phrase.pre}<b>{phrase.names}</b>{phrase.post}</span>
        {:else if said.summary}<span class="tsum" class:task={role === "agent" || said.said} data-tool-said={said.said ? "" : undefined}>{said.summary}</span>{/if}
        {#if task?.activity}<span class="tact" data-tool-task-activity>· {task.activity}</span>{/if}
        {#if task?.flag}<span class="tflag" class:denied={task.flag.tone === "stopped"} data-tool-task-flag={task.flag.tone}>{task.flag.text}</span>
        {:else if flag === "denied"}<span class="tflag denied" data-tool-denied>{t("board.viewer.tool.denied")}</span>
        {:else if flag === "error"}<span class="tflag">{t("board.viewer.tool.error")}</span>{/if}
        {#if task?.done}<span class="tdone" aria-hidden="true"><UiIcon name="check" size={12} /></span>{/if}
        {#if task?.stats}<span class="tstat" data-tool-task-stats>{task.stats}</span>{/if}
      </button>
      {#if expanded}
        <div class="tbody" data-tool-body>
          {#if item.tool.input}
            <p class="tlabel">{t("board.viewer.tool.input")}</p>
            <pre class="code small">{item.tool.input}</pre>
            {#if item.tool.inputTruncated}<span class="cut">{t("board.viewer.truncated")}</span>{/if}
          {/if}
          {#if item.tool.output !== null}
            <p class="tlabel">{t("board.viewer.tool.output")}</p>
            <pre class="code small">{item.tool.output}</pre>
            {#if item.tool.outputTruncated}<span class="cut">{t("board.viewer.truncated")}</span>{/if}
          {:else}
            <p class="tlabel">{t("board.viewer.tool.pending")}</p>
          {/if}
        </div>
      {/if}
      {#if copy !== null}{@render msgCopy(copy.text, "agent", null, null, copy)}{/if}
    </li>
  {/if}
{/snippet}

{#snippet roleGlyph(role: ToolRole, label: string, cli: string | undefined = undefined)}
  <span class="kic" role="img" aria-label={label} title={label}>
    {#if role !== "agent"}<UiIcon name={ROLE_ICON[role]} size={14} />
    {:else if cli ?? agentGlyph}<AiGlyph name={cli ?? agentGlyph ?? ""} size={14} />
    {:else}<UiIcon name="ai" size={14} />{/if}
  </span>
{/snippet}

{#snippet foldRow(g: ToolFold, anchor: string)}
  {@const expanded = openFolds.has(g.key)}
  {@const copy = copyFor(foldUnit(anchor))}
  <li class="item tool fold" data-item="tool-fold">
    <button type="button" class="sent" aria-expanded={expanded} data-tool-fold={g.parts.map((p) => p.role).join(" ")} onclick={() => toggleFold(g.key)}>
      {#each foldText(g) as p, i (i)}{i > 0 ? " · " : ""}<span data-tool-fold-part={p.role}
          >{p.pre}<b>{p.names}</b>{p.post}{#if p.failed > 0}{" "}<span class="tflag" data-tool-fold-failed>{t("board.viewer.tool.fold.failed", { n: p.failed })}</span
            >{/if}{#if p.denied > 0}{" "}<span class="tflag denied" data-tool-fold-denied>{t("board.viewer.tool.fold.denied", { n: p.denied })}</span>{/if}</span
        >{/each}<span class="chev" aria-hidden="true"><UiIcon name={expanded ? "chevron-down" : "chevron"} size={12} /></span>
    </button>
    {#if copy !== null}{@render msgCopy(copy.text, "agent", null, null, copy)}{/if}
  </li>
  {#if expanded}
    <li class="item sub-rows" data-tool-fold-rows>
      <ol class="sub">
        {#each g.ids as id (id)}
          {@const it = flatItem.get(id)}
          {#if it && id.startsWith("h")}
            {@const k = Number(id.slice(1))}
            {@render row(it, open.has(k), () => toggle(k), false, false, null, false, [], null, null, [], false, null, null, true)}
          {:else if it}
            {@const key = id.slice(1)}
            {@render row(it, openLive.has(key), () => toggleLive(key), false, false, null, false, [], null, null, [], false, null, null, true)}
          {/if}
        {/each}
      </ol>
    </li>
  {/if}
{/snippet}

{#snippet cancelBtn(c: NonNullable<LiveRow["cancel"]>)}
  <button type="button" class="wait-x" class:touch={c.touch} data-wait-cancel disabled={c.busy} aria-label={c.aria} onclick={c.run}>{c.label}</button>
{/snippet}

{#snippet msgCopy(text: string, side: "user" | "agent", actItem: TranscriptItem | null = null, cancel: LiveRow["cancel"] = null, turn: AgentTurn | null = null)}
  <span class="mcopy" class:user={side === "user"} data-msg-copy={side}>
    <button
      type="button"
      class="mcopy-btn"
      title={t("board.viewer.copy")}
      aria-label={t("board.viewer.copy")}
      onclick={() => void copyMessage(text)}><UiIcon name="copy" size={14} /></button
    >
    {#if actItem && userAction}{@render userAction(actItem)}{/if}
    {#if turn && agentAction}{@render agentAction(turn)}{/if}
    <!-- 말풍선 오른쪽 끝 — 복사 단추는 호버 때만 비친다 -->
    {#if cancel}{@render cancelBtn(cancel)}{/if}
    {#if turnTime && turn && turn.ms !== null}<span class="mtime" data-msg-time={turn.ms} title={t("board.viewer.turnTime")}
        >{formatDuration(turn.ms, t)}</span
      >{/if}
  </span>
{/snippet}

{#snippet lead(id: string)}
  {#if turnBreak && breaks.has(id)}
    <li class="item turn-break" data-item="turn-break"><span class="rule"></span>{turnBreak(breaks.get(id) ?? null)}<span class="rule"></span></li>
  {/if}
  {#if agentHead && heads.set.has(id)}
    <li class="item agent-head" data-item="agent-head">{@render agentHead(heads.last === id && activity === "running")}</li>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="body" class:column class:chat class:avatars={!!agentHead} class:cards-only={cardsOnly} class:folded={foldOn} tabindex="0" bind:this={bodyEl} data-viewer-body onscroll={onBodyScroll}>
  <div class="col" bind:this={colEl}>
    {#if loading}
      <p class="quiet" data-viewer-loading>{t("board.viewer.loading")}</p>
    {:else if failed && items.length === 0 && live.length === 0}
      <p class="quiet" data-viewer-error>{failed}</p>
    {:else if items.length === 0 && live.length === 0 && (notes.length === 0 || !noteCard)}
      <p class="quiet" data-viewer-empty>{emptyText ?? t("board.viewer.empty")}</p>
    {:else}
      {#if convKey !== null}
      <div class="older">
        {#if failed}
          <span class="quiet" data-viewer-error>{failed}</span>
        {:else if cursor !== null}
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            data-viewer-older
            disabled={loadingOlder}
            onclick={() => void loadOlder()}
            >{loadingOlder ? t("board.viewer.olderLoading") : t("board.viewer.older")}</button
          >
        {:else}
          <span class="quiet" data-viewer-start>{t("board.viewer.start")}</span>
        {/if}
      </div>
      {/if}
      <ol class="items" data-viewer-items>
        {#each notePlace.head as nk (nk)}
          <li class="item" class:card={!noteUser.has(nk)} class:user={noteUser.has(nk)} data-item="note">{@render noteCard?.(nk)}</li>
        {/each}
        {#each shown as { k, item } (k)}
          {@render lead(`h${k}`)}
          {#if carded.ks.has(k) && itemCard}
            <li class="item card" data-item="card">{@render itemCard(item, k === carded.last)}</li>
          {:else if fold?.at.has(`h${k}`)}
            {@render foldRow(fold.at.get(`h${k}`)!, `h${k}`)}
          {:else if fold?.hidden.has(`h${k}`)}
            <!-- 묶음에 접혔다 -->
          {:else}
            {@render row(item, open.has(k), () => toggle(k), running.has(k), false, null, false, [], marks.get(k) ?? null, copyFor(`h${k}`), [], true)}
          {/if}
          {#each notePlace.after.get(k) ?? [] as nk (nk)}
            <li class="item" class:card={!noteUser.has(nk)} class:user={noteUser.has(nk)} data-item="note">{@render noteCard?.(nk)}</li>
          {/each}
        {/each}
        {#each notePlace.tail as nk (nk)}
          <li class="item" class:card={!noteUser.has(nk)} class:user={noteUser.has(nk)} data-item="note">{@render noteCard?.(nk)}</li>
        {/each}
        {#each live as r (r.key)}
          {@render lead(`l${r.key}`)}
          {#if fold?.at.has(`l${r.key}`)}
            {@render foldRow(fold.at.get(`l${r.key}`)!, `l${r.key}`)}
          {:else if fold?.hidden.has(`l${r.key}`)}
            <!-- 묶음에 접혔다 -->
          {:else if r.item}
            {@render row(
              r.item,
              openLive.has(r.key),
              () => toggleLive(r.key),
              r.spinning ?? false,
              r.dim ?? false,
              r.note ?? null,
              r.streaming ?? false,
              r.files ?? [],
              null,
              copyFor(`l${r.key}`),
              r.sentPics ?? [],
              false,
              r.waiting ?? null,
              r.cancel ?? null,
            )}
          {:else if liveCard}
            <li class="item card" data-item="live-card">{@render liveCard(r.key)}</li>
          {/if}
        {/each}
        {#if typing}
          {@const typingCli = agentGlyph ? aiIconName(agentGlyph) : null}
          {@const typingAvatar = aiAvatarSrc(agentGlyph) !== null}
          <li
            class="item typing"
            data-item="typing"
            role="status"
            aria-label={t("pane.flip.typing")}
            data-typing={typing}
            style:--typing-accent={typing === "approval" || typing === "retrying" ? "var(--warn)" : typingCli ? `var(--agent-${typingCli}-1)` : "var(--accent)"}
          >
            <span class="typing-emblem" aria-hidden="true">
              <span class="typing-glyph" class:logo={!typingAvatar}>
                {#if agentGlyph}<AiGlyph name={agentGlyph} size={typingAvatar ? 18 : 11} />
                {:else}<UiIcon name="ai" size={11} />{/if}
              </span>
              <svg class="typing-spark s1" viewBox="0 0 16 16" fill="currentColor">
                <path d="M8 1L9.6 6.4L15 8L9.6 9.6L8 15L6.4 9.6L1 8L6.4 6.4Z" />
              </svg>
              <svg class="typing-spark s2" viewBox="0 0 16 16" fill="currentColor">
                <path d="M8 1L9.6 6.4L15 8L9.6 9.6L8 15L6.4 9.6L1 8L6.4 6.4Z" />
              </svg>
            </span>
            <span class="typing-label" aria-hidden="true">{t(`pane.flip.typing.${typing}`)}</span>
          </li>
        {/if}
      </ol>
    {/if}
  </div>
</div>

{#if picMenu}
  <ImageMenu actions={imageMenuActions("inline", isRemote)} x={picMenu.x} y={picMenu.y} onclose={() => (picMenu = null)} onpick={picMenu.run} />
{/if}

<style>
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-3) var(--space-5) var(--space-5);
    outline: none;
  }

  .body.column .col {
    max-width: 760px;
    margin: 0 auto;
  }

  /* 위쪽 자동 여백으로 바닥에 붙인다 — 넘치면 0 이 되어 스크롤은 그대로(`justify-content: flex-end` 는 위로 넘친 몫을 못 굴린다) */
  .body.cards-only {
    display: flex;
    flex-direction: column;
  }
  .body.cards-only > .col {
    width: 100%;
    margin-top: auto;
  }

  .quiet {
    margin: 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .older {
    display: flex;
    justify-content: center;
    padding: var(--space-1) 0 var(--space-3);
  }

  .items {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .item.tool + .item.tool {
    margin-top: calc(-1 * var(--space-3));
  }

  .item {
    min-width: 0;
    font-size: var(--t-sm);
    line-height: 1.6;
  }

  .item.user {
    align-self: stretch;
    padding: var(--space-2) var(--space-3);
    background: var(--surface-hover);
    border-radius: var(--radius-md);
  }

  /* 폰에서 누르면 포커스만 받는다 — 복사 단추가 그 표시다 */
  .item.user:focus,
  .item.assistant:focus {
    outline: none;
  }

  /* 말 복사 — 단추 자리는 늘 잡아 두고(대화가 들썩이지 않게) 단추만 비친다 */
  .item.user.copyable {
    position: relative;
    margin-bottom: 20px;
  }

  .mcopy {
    display: flex;
    height: 22px;
    margin-top: 2px;
  }

  /* 단추 바로 오른쪽 · 복사 단추와 같이 호버 때만 비친다 */
  .mtime {
    opacity: 0;
    transition: opacity 120ms ease;
    padding-left: var(--space-1);
    align-self: center;
    font-size: var(--t-xs);
    font-variant-numeric: tabular-nums;
    color: var(--fg-3);
    white-space: nowrap;
  }

  .mcopy.user {
    position: absolute;
    top: 100%;
    right: 0;
  }

  .mcopy {
    gap: 2px;
  }

  .mcopy-btn {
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

  .mcopy-btn:hover {
    color: var(--fg-1);
    background: var(--surface-hover);
  }

  .item:hover .mcopy-btn,
  .item:focus-within .mcopy-btn,
  .item:hover .mtime,
  .item:focus-within .mtime {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .mcopy-btn,
    .mtime {
      transition: none;
    }
  }

  .item.user.pending {
    opacity: 0.6;
  }

  .body.chat .item.user {
    align-self: flex-end;
    max-width: 78%;
    background: color-mix(in srgb, var(--accent) 18%, var(--surface-raised-solid));
    border-radius: 12px 12px 4px 12px;
  }

  /* 읽히기 전의 끼워 넣은 글 — 면과 글을 따로 옅게(통째 반투명은 배경 그림 위에서 글이 덜 읽힌다) · 테두리 없음 */
  .item.user.waiting {
    background: color-mix(in srgb, var(--surface-hover) 45%, transparent);
    color: color-mix(in srgb, var(--fg-1) 55%, transparent);
  }

  /* 면 = 위 `.body.chat .item.user` 의 면을 45 % 로 */
  .body.chat .item.user.waiting {
    background: color-mix(in srgb, color-mix(in srgb, var(--accent) 18%, var(--surface-raised-solid)) 45%, transparent);
  }

  .item.user.waiting .chip,
  .item.upics.waiting .upic {
    opacity: 0.55;
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* 대기 말풍선 아래 오른쪽 — 복사 단추 자리 줄에 선다(늘 보인다) */
  .wait-x {
    height: 22px;
    padding: 0 10px;
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: var(--control-ghost-hover);
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    cursor: pointer;
  }

  .wait-x:hover:not(:disabled) {
    color: var(--fg-1);
  }

  .wait-x:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .wait-x:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  /* 폰 — 누르는 자리만 넓힌다(줄 높이는 그대로) */
  .wait-x.touch {
    position: relative;
  }

  .wait-x.touch::after {
    content: "";
    position: absolute;
    inset: -11px -6px;
  }

  .body.avatars .item.assistant,
  .body.avatars .item.tool,
  .body.avatars .item.sub-rows,
  .body.avatars .item.stopped,
  .body.avatars .item.typing {
    margin-left: 42px;
  }

  .item.agent-head + .item {
    margin-top: calc(-1 * var(--space-3));
  }

  .spin {
    flex: 0 0 auto;
    width: 10px;
    height: 10px;
    box-sizing: border-box;
    border: 2px solid color-mix(in srgb, var(--fg-2) 25%, transparent);
    border-top-color: var(--fg-1);
    border-radius: 50%;
    animation: tb-spin 0.8s steps(24) infinite; /* 초당 30번 — app/anim-clock.ts */
  }

  .item.typing {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
  }

  .typing-emblem {
    position: relative;
    flex: 0 0 auto;
    width: 22px;
    height: 22px;
    margin-left: -2px;
    display: inline-grid;
    place-items: center;
  }

  .typing-glyph {
    width: 18px;
    height: 18px;
    display: inline-grid;
    place-items: center;
    border-radius: 50%;
    overflow: hidden;
    color: var(--fg-2);
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--typing-accent) 26%, transparent),
      0 2px 5px rgb(0 0 0 / 0.18);
    /* 초당 30번 — 길이와 지연은 1/30초 배수로 맞춰 다른 스피너와 같은 박자에 바뀐다(app/anim-clock.ts) */
    animation: tb-bob 1.2s steps(36) infinite;
  }

  .typing-glyph.logo {
    background: color-mix(in srgb, var(--typing-accent) 14%, var(--surface-field-solid));
  }

  .typing-spark {
    position: absolute;
    color: var(--typing-accent);
    pointer-events: none;
    animation: tb-spark 1.2s steps(36) infinite;
  }

  .typing-spark.s1 {
    top: -2px;
    right: -2px;
    width: 8px;
    height: 8px;
  }

  .typing-spark.s2 {
    bottom: -1px;
    left: -2px;
    width: 6px;
    height: 6px;
    animation-delay: 0.6s;
  }

  .typing-label {
    font-size: var(--t-xs);
    font-weight: 500;
    letter-spacing: -0.01em;
    background: linear-gradient(
      105deg,
      var(--fg-3) 0%,
      var(--fg-3) 35%,
      var(--fg-1) 50%,
      var(--fg-3) 65%,
      var(--fg-3) 100%
    );
    background-size: 240% 100%;
    background-clip: text;
    -webkit-background-clip: text;
    color: transparent;
    animation: tb-shimmer 1.8s steps(54) infinite;
  }

  @keyframes tb-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes tb-bob {
    0%,
    100% {
      transform: translateY(0.6px) rotate(-4deg);
    }
    50% {
      transform: translateY(-1.4px) rotate(4deg);
    }
  }

  @keyframes tb-spark {
    0%,
    100% {
      transform: scale(0.45) rotate(0deg);
      opacity: 0.2;
    }
    50% {
      transform: scale(1.15) rotate(45deg);
      opacity: 1;
    }
  }

  @keyframes tb-shimmer {
    0% {
      background-position: 115% 0;
    }
    100% {
      background-position: -115% 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spin,
    .typing-glyph,
    .typing-spark,
    .typing-label {
      animation: none;
    }

    .typing-spark {
      opacity: 0.75;
    }

    .typing-label {
      background: none;
      color: var(--fg-3);
    }
  }

  .utext {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .item.upics {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  /* 바로 아래 말풍선에 붙인다(`.linkchip` 과 같은 당김) */
  .item.upics.hug {
    margin-bottom: calc(-1 * var(--space-3));
  }

  .body.chat .item.upics {
    justify-content: flex-end;
  }

  .item.upics.pending {
    opacity: 0.6;
  }

  .upic {
    display: block;
    width: 96px;
    height: 96px;
    object-fit: cover;
    border-radius: var(--radius-md);
    outline: 1px solid var(--line);
    outline-offset: -1px;
  }

  .chip {
    display: inline-block;
    margin-top: var(--space-1);
    padding: 0 var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: var(--bg-chip);
    border-radius: var(--radius-sm);
  }

  /* 입력 칸 칩(`ChatComposer` 의 `.att`)과 같은 그림 크기 · 간격 */
  .chip.file {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    margin-right: var(--space-1);
    vertical-align: middle;
  }

  .cut {
    display: inline-block;
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-style: italic;
  }

  .item.assistant > :global(*) {
    margin: 0 0 var(--space-2);
  }

  .item.assistant > :global(:last-child) {
    margin-bottom: 0;
  }

  .code {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    line-height: 1.5;
    color: var(--fg-1);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    overflow-x: auto;
    white-space: pre;
  }

  .code.small {
    max-height: 240px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .tline {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
    height: 24px;
    padding: 0 var(--space-1);
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    text-align: left;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .tline:hover {
    background: var(--surface-hover);
    color: var(--fg-1);
  }

  .tline:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .chev {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--fg-3);
  }

  .tname {
    flex: 0 0 auto;
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
  }

  .tsum {
    flex: 0 1 auto;
    min-width: 0;
    font-family: var(--font-mono);
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tflag {
    flex: 0 0 auto;
    color: var(--err);
  }

  /* 작업 진행(채팅 타일) — 지금 하는 일은 요약 뒤에서 줄어들고 합계는 오른쪽 끝 */
  .tact {
    flex: 0 1 auto;
    min-width: 0;
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tstat {
    flex: 0 0 auto;
    margin-left: auto;
    padding-left: var(--space-2);
    color: var(--fg-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* 끝난 작업의 체크는 오른쪽 합계 앞 */
  .tdone {
    flex: 0 0 auto;
    display: inline-flex;
    margin-left: auto;
    padding-left: var(--space-2);
    color: var(--ok);
  }

  .tdone + .tstat {
    margin-left: 0;
    padding-left: var(--space-1);
  }

  .item.tool.err .tname,
  .item.tool.err .kic {
    color: var(--err);
  }

  .kic {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--fg-3);
  }

  .tsum.task {
    font-family: var(--font-ui);
    color: var(--fg-2);
  }

  /* 좁으면 맡긴 일보다 먼저 줄어 사라진다 */
  .tmdl {
    flex: 0 1000 auto;
    min-width: 0;
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tsay {
    flex: 0 1 auto;
    min-width: 0;
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tsay b,
  .sent b {
    font-weight: var(--fw-semibold);
    color: var(--fg-2);
  }

  /* 글줄에 맞춰 왼쪽 끝을 세우고 누르는 면만 바깥으로 낸다 · 좁으면 자르지 않고 다음 줄로 */
  .sent {
    display: block;
    width: fit-content;
    max-width: calc(100% + 2 * var(--space-2));
    margin-left: calc(-1 * var(--space-2));
    padding: 3px var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--t-xs);
    line-height: 1.5;
    text-align: left;
    word-break: keep-all;
    overflow-wrap: anywhere;
    color: var(--fg-3);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .sent:hover {
    background: var(--surface-hover);
  }

  .sent:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  /* 도구 줄에는 펼침 표시가 없다 — 글줄에 왼쪽 끝을 맞춘다 */
  .tline {
    width: calc(100% + 2 * var(--space-1));
    margin-left: calc(-1 * var(--space-1));
  }

  /* 묶기 — 문장은 앞 글에 붙인다 */
  .body.folded .item.assistant + .item.tool {
    margin-top: calc(-1 * var(--space-2));
  }

  .sent .chev {
    margin-left: var(--space-1);
    vertical-align: -2px;
  }

  .item.tool + .item.sub-rows,
  .item.sub-rows + .item.tool {
    margin-top: calc(-1 * var(--space-3));
  }

  .sub {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .sub .tflag {
    margin-left: auto;
  }

  .sub > .item.tool + .item.tool {
    margin-top: 0;
  }

  .body.avatars .sub > .item.tool {
    margin-left: 0;
  }

  /* 거절됨은 실패가 아니다(사람 · 규칙이 막았다) — 빨강 없이 */
  .tflag.denied {
    color: var(--fg-3);
  }

  .item.linkchip {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin-bottom: calc(-1 * var(--space-3));
    font-size: var(--t-xs);
    line-height: 1.4;
    color: var(--fg-3);
  }

  .item.linkchip > span {
    padding: 0 var(--space-2);
    background: var(--bg-chip);
    border-radius: var(--radius-sm);
  }

  .body.chat .item.linkchip {
    justify-content: flex-end;
  }

  .item.wake-pill {
    display: flex;
    justify-content: center;
  }

  .wake-in {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    max-width: 100%;
    padding: 6px 12px;
    font-size: var(--t-xs);
    color: var(--fg-2);
    border: 1px dashed var(--line-strong);
    border-radius: 999px;
    overflow-wrap: anywhere;
  }

  .wake-in :global(svg) {
    flex: 0 0 auto;
    color: var(--accent);
  }

  .item.turn-break {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .item.turn-break .rule {
    flex: 1;
    height: 1px;
    background: var(--line);
  }

  .item.stopped {
    font-size: var(--t-xs);
    color: var(--fg-3);
    font-style: italic;
  }

  .tbody {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-1) 0 var(--space-2) var(--space-5);
  }

  .tlabel {
    margin: var(--space-1) 0 0;
    font-size: var(--t-xs);
    color: var(--fg-3);
  }
</style>
