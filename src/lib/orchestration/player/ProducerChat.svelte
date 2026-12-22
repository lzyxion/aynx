<script lang="ts">
  /**
  * 프로듀서 채팅 면. 사람이 보낸 글과 첨부만 서버로 간다 — 이 면이 짓는 글은 없다(이어받기 문장은 칸에 채우기만).
  * 권한 카드는 서버가 카드로 세운 요청만 온다(그 밖은 서버가 카드 없이 거절한다).
  * 깨움 알약은 id → 트랙 번호만 여기서 짓고 서버 문장은 쓰지 않는다.
   */
  import { onDestroy, untrack, type Snippet } from "svelte";
  import TranscriptBody from "$lib/TranscriptBody.svelte";
  import TouchSelection from "$lib/term/TouchSelection.svelte";
  import { createTextSelectBar } from "$lib/text-select-bar.svelte.js";
  import { selectAllIn } from "$lib/doc/context-actions";
  import { handheld } from "$lib/app/mobile.svelte.js";
  import ChatComposer, { type ComposerGate } from "$lib/pane/ChatComposer.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import { agentConversationImage, agentConversationTranscript, type TranscriptItem, type TranscriptPage, type TranscriptPicture } from "$lib/context";
  import { ConvImageCache } from "$lib/conv-images.svelte";
  import { attachProducerFiles, attachProducerFsDrag } from "$lib/app/producer-attach";
  import { decodeFsDrag, fsDragActive, FS_DRAG_TYPE } from "$lib/fs-drag";
  import { LOCAL_KEY } from "$lib/fs-backend";
  import { isImageName, type SentPic } from "$lib/pane/composer-attachments";
  import {
    composerAttachmentsOf, removeComposerAttachment, takeComposerAttachments, restoreComposerAttachments,
    releaseComposerAttachments, revokeSentPics,
  } from "$lib/pane/composer-attachments.svelte.js";
  import { entryItem, historyHold, pendingPermissions, type LiveEntry } from "$lib/side-chat-live";
  import type { LiveRow, TranscriptNote } from "$lib/transcript";
  import { t, type Key } from "$lib/i18n/i18n.svelte.js";
  import { stripReason } from "$lib/error-reason";
  import {
    cancelQueued,
    clearEndedProducer,
    decideProducer,
    dismissProducerDenied,
    dismissProducerError,
    fillProducer,
    interruptProducer,
    producerFillOf,
    producerLiveOf,
    restartProducer,
    retuneProducer,
    sendProducer,
    takeProducerFill,
    type ProducerTarget,
  } from "$lib/app/producer-chat.svelte.js";
  import { runSummaryOf } from "$lib/app/orch-pulse.svelte.js";
  import { listen, type UnlistenFn } from "$lib/ipc";
  import { RUN_CHANGED_EVENT, runDetail } from "../api";
  import { needsHuman, type RunDetail } from "../model";
  import {
    WAKE_NOTE,
    albumEnded,
    wakeBanner,
    wakeMarks,
    agyMcpName,
    historyNotYet,
    producerSendClosed,
    queueRows,
    queueSummary,
    restartableWhy,
  } from "../model/producer";
  import { producerMcpWords, wakePillText, type WakePillSource } from "../producer-words";
  import AlbumMark from "./AlbumMark.svelte";
  import { artistOf } from "../artists";
  import { EFFORTS, MODEL_SUGGESTIONS, producerCliOf, type ProducerCli } from "../config";
  import { effortLabel, modelLabel, orderModels } from "$lib/model-order";
  import { rememberProducer } from "$lib/app/orch-start.svelte.js";
  import { listAiClis, offeredAiClis } from "$lib/session";
  import { settings } from "$lib/settings.svelte.js";
  import { chainConvs, chainHistories } from "../producer-history";
  import ChatModelMenu, { type ChatModelRow } from "$lib/pane/ChatModelMenu.svelte";
  import ChatModelKeyword, { type KeywordView } from "$lib/chat/ChatModelKeyword.svelte";
  import { runOnMenu } from "$lib/browser/menu-runner";

  const NO_EARLIER: readonly string[] = [];

  let {
    target,
    runId = null,
    onalbum,
    respec,
    onretune,
    source = null,
    earlier = NO_EARLIER,
    modeChip,
    onready,
    inputEl = $bindable(null),
  }: {
    target: ProducerTarget;
    runId?: string | null;
    onalbum?: () => void;
    /** 잎이 주소에 적고 서버에 다시 연다(띄우지 않는다) */
    respec?: (p: { cli: ProducerCli; model: string; effort: string }) => void;
    /** 잎이 주소에 적는다(다음 띄우기도 그 값) */
    onretune?: (p: { model?: string; effort?: string }) => void;
    /** 출발 채팅 타일의 대화 — 프로듀서 기록 위에 읽기 전용으로 잇는다(`chainHistories`) */
    source?: string | null;
    /** 출발 대화보다 앞의 대화들(가까운 것부터) — 출발 타일이 앨범 뒤 agy 채팅 타일이었을 때 */
    earlier?: readonly string[];
    /** 입력 칸 아랫줄의 앨범 모드 칩(잎이 쥔다) */
    modeChip?: Snippet;
    /** 첫 기록이 그려졌다(한 번) — 옛 채팅 화면의 사본을 걷는 신호(`pane/tile-swap`) */
    onready?: () => void;
    inputEl?: HTMLTextAreaElement | null;
  } = $props();

  const PAGE = 40;

  const live = $derived(producerLiveOf(target.chat));
  const st = $derived(live?.state ?? null);
  const art = $derived(artistOf(target.cli));
  const own = $derived(live?.historyConv ?? null);
  /** 화면이 위에 잇는 앞 대화 — 출발 대화부터 더 앞으로 */
  const chain = $derived(chainConvs([source, ...earlier], own));
  const from = $derived(chain[0] ?? null);
  // 첫 턴이 돌아 자기 대화가 아직 없으면 원본만 보인다
  const conv = $derived(own ?? from);
  const convKey = $derived(conv ? `${target.cli}:${own ?? ""}<${chain.join("<")}` : null);
  const summary = $derived(runSummaryOf(runId));

  async function ownPage(before: number | null): Promise<TranscriptPage> {
    const c = own;
    if (!c) throw new Error("no-conversation");
    try {
      return await agentConversationTranscript(target.cli, c, before, PAGE);
    } catch (e) {
      // 첫 턴이 도는 동안의 실패 = 아직 기록 없음(CLI 가 대화 파일을 쓰기 전) — 턴 끝의 다시 읽기가 받는다
      if (before === null && historyNotYet(st)) return { items: [], cursor: null };
      throw e;
    }
  }

  /** 앞 대화에서 온 줄 — 시각 없는 기록(agy)에서 "앨범 시작" 표지가 그 끝 뒤에 선다 */
  // 표지는 줄 객체에 단다 — 본문이 기록을 `$state` 프록시로 쥐어 WeakSet 의 같은 객체 판정이 빗나간다
  const EARLIER: unique symbol = Symbol("earlier");
  const tagOf = (it: TranscriptItem) => it as TranscriptItem & Record<symbol, true | undefined>;
  const PIC_CONV: unique symbol = Symbol("pictureConversation");
  const picOf = (p: TranscriptPicture) => p as TranscriptPicture & { [PIC_CONV]?: string };
  function markEarlier(id: string, f: (before: number | null) => Promise<TranscriptPage>) {
    return async (before: number | null): Promise<TranscriptPage> => {
      const p = await f(before);
      for (const it of p.items) {
        tagOf(it)[EARLIER] = true;
        // 그림의 바이트 위치는 그 그림을 읽은 대화 파일 안에서만 유효하다.
        for (const pic of it.pictures ?? []) picOf(pic)[PIC_CONV] = id;
      }
      return p;
    };
  }

  /** agy `call_mcp_tool` 을 `mcp__서버__도구` 로 — 줄 묶기가 서버마다 가르고 Aynx 도구에 사람 말을 단다(표시만) */
  function unwrapAgy(it: TranscriptItem): TranscriptItem {
    const name = it.tool ? agyMcpName(it.tool) : null;
    return name && it.tool ? { ...it, tool: { ...it.tool, name } } : it;
  }
  const unwrapPage = (f: (before: number | null) => Promise<TranscriptPage>) => async (before: number | null): Promise<TranscriptPage> => {
    const p = await f(before);
    return { ...p, items: p.items.map(unwrapAgy) };
  };

  /** 대화가 바뀔 때만 새로 짓는다 — 원본 끝 쪽을 한 번만 읽게(`chainHistories`) */
  const cliKey = $derived(target.cli);
  const fetchPage = $derived.by((): ((before: number | null) => Promise<TranscriptPage>) => {
    const cli = cliKey;
    const pagesOf = chain.map((c) => markEarlier(c, unwrapPage((before: number | null) => agentConversationTranscript(cli, c, before, PAGE))));
    if (!own) return pagesOf.length > 0 ? chainHistories(pagesOf[0], pagesOf.slice(1)) : unwrapPage(ownPage);
    return chainHistories(unwrapPage(ownPage), pagesOf);
  });

  const picCache = new ConvImageCache();
  const pictures = {
    state: (p: TranscriptPicture) => picCache.state(p),
    broken: (p: TranscriptPicture) => picCache.broken(p),
    source: (p: TranscriptPicture) => picCache.source(p),
    sync: (ps: readonly TranscriptPicture[]) => {
      const cli = target.cli;
      const id = conv;
      if (id === null) return picCache.dispose();
      picCache.sync(ps, convKey, p => agentConversationImage(cli, picOf(p)[PIC_CONV] ?? id, p));
    },
  };

  function failureOf(e: unknown): string {
    return t("board.viewer.error", { e: stripReason(e instanceof Error ? e.message : String(e)) });
  }

  let faceEl = $state<HTMLElement | null>(null);
  let bodyEl = $state<HTMLElement | null>(null);
  // 폰의 고른 글 띠 — 앱 메뉴가 없는 면이라 길게 누르기는 브라우저 띠를 막기만 한다(`blockTouchMenu`)
  const textSel = createTextSelectBar({ body: () => bodyEl, box: () => faceEl, on: () => handheld() });

  // ── 상태 ──

  const pendingN = $derived(st ? pendingPermissions(st).length : 0);
  const responding = $derived(st?.status === "running");

  const modelRaw = $derived(st?.model || st?.ready?.models?.[0] || target.model || "");
  const modelText = $derived(modelRaw ? modelLabel(modelRaw) : t("orch.producer.model.default"));
  const effortRaw = $derived(st?.effort || target.effort || "");
  const effortText = $derived(effortRaw ? effortLabel(effortRaw) : t("orch.producer.effort.default"));

  // ── 꼬리 → 줄 ──

  const keyOf = (e: LiveEntry) => `e${e.n}`;
  const rows = $derived.by<LiveRow[]>(() => {
    if (!st) return [];
    return st.entries.map((e) => {
      const raw = entryItem(e);
      if (!raw) return { key: keyOf(e), item: null };
      const item = unwrapAgy(raw);
      if (e.kind === "user") {
        const note = e.failed ? t("app.chatDock.send.failed") : null;
        return { key: keyOf(e), item, dim: !e.accepted, note, files: e.files, sentPics: e.clientId ? sentPics[e.clientId] : undefined };
      }
      return {
        key: keyOf(e),
        item,
        spinning: e.kind === "tool" && !e.finished,
        streaming: e.kind === "text" && !e.done && st.status === "running",
      };
    });
  });
  const byKey = $derived(new Map((st?.entries ?? []).map((e) => [keyOf(e), e] as const)));
  const bodyActivity = $derived.by((): "running" | "permission" | "idle" => {
    if (pendingN > 0) return "permission";
    return responding ? "running" : "idle";
  });

  // ── 도구 줄 — 채팅 타일과 같은 줄 묶기 · Aynx 조율 도구만 사람 말 ──

  const mcpWords = producerMcpWords({ detail: () => detail });

  // 라이브러리 이어받기 칩의 기본값 — 이 브라우저의 편의
  $effect(() => {
    const r = runId;
    const tg = target;
    // 갈라 온 원본 대화는 적지 않는다
    if (!r) return;
    untrack(() => rememberProducer(r, { cli: tg.cli, model: tg.model, effort: tg.effort, chat: tg.chat, ...(tg.conv ? { conv: tg.conv } : {}) }));
  });

  // ── 띄우기 전 칩 ──

  /** 갈라 온 채팅은 CLI 가 원본 대화의 것으로 정해져 있어 이 칩 줄이 없다 */
  const prelaunch = $derived(
    !!respec &&
      !target.forkFrom &&
      !!live &&
      live.attached &&
      live.epoch === 0 &&
      !target.conv &&
      !live.sending &&
      !live.readOnly &&
      live.gone === null &&
      (st?.entries.length ?? 0) === 0,
  );
  let preClis = $state<{ id: string; name: string }[]>([]);
  $effect(() => {
    if (!prelaunch) return;
    untrack(() => {
      void listAiClis().then((all) => (preClis = offeredAiClis(all, settings.disabledAgents).filter((c) => c.id === "claude" || c.id === "codex")));
    });
  });
  const preCli = $derived(producerCliOf(target.cli));
  // 직전 프로듀서가 제안 밖 모델(Codex 의 계정 모델 등)이었으면 그 칩도 보인다
  const preModels = $derived(["", ...orderModels([...new Set([...MODEL_SUGGESTIONS[preCli], target.model])].filter(Boolean))]);
  const preEfforts = $derived(EFFORTS[preCli]);

  function pickPre(p: Partial<{ cli: ProducerCli; model: string; effort: string }>): void {
    if (!respec) return;
    const cli = p.cli ?? preCli;
    const model = p.model ?? (cli === preCli ? target.model : "");
    const effort = p.effort ?? (EFFORTS[cli].includes(target.effort) ? target.effort : "");
    if (cli === preCli && model === target.model && effort === target.effort) return;
    respec({ cli, model, effort });
  }

  // ── 대기열 ──

  const qrows = $derived(queueRows(live?.queue, live?.texts ?? {}));
  const qsum = $derived(queueSummary(qrows, live?.queue.held ?? false));

  // ── 보내기 ──

  /** 턴 중에는 막지 않는다 — 대기열 */
  const gate = $derived.by((): ComposerGate | null => {
    if (live?.readOnly) return { text: t("orch.producer.gate.readOnly") };
    if (live?.sending && !responding && (live.epoch === 0 || live.life !== "live" || st?.status === "stopped")) {
      return { text: t("orch.producer.gate.starting", { cli: art.name }) };
    }
    return null;
  });

  let pickEl = $state<HTMLInputElement>();
  let sentPics = $state<Record<string, SentPic[]>>({});
  let disposed = false;
  onDestroy(() => {
    disposed = true;
    picCache.dispose();
    for (const pics of Object.values(sentPics)) revokeSentPics(pics);
  });

  // 기록이 말풍선을 받거나 대기열에서 취소되면 임시 미리보기를 거둔다.
  $effect(() => {
    const keep = new Set((live?.queue.items ?? []).map(q => q.clientId));
    for (const e of st?.entries ?? []) if (e.kind === "user" && e.clientId) keep.add(e.clientId);
    for (const id of Object.keys(sentPics)) {
      if (!keep.has(id)) {
        revokeSentPics(sentPics[id]);
        delete sentPics[id];
      }
    }
  });

  function attach(files: File[]) {
    if (tileClosed === null && files.length) void attachProducerFiles(target.chat, files);
  }

  function drop(ev: DragEvent) {
    const dt = ev.dataTransfer;
    if (!dt || (!dt.types.includes(FS_DRAG_TYPE) && !dt.types.includes("Files"))) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (tileClosed !== null || ev.type !== "drop") return;
    if (dt.types.includes(FS_DRAG_TYPE)) {
      const drag = decodeFsDrag(dt.getData(FS_DRAG_TYPE));
      // SSH 세션 번호는 드래그를 시작한 창 안에서만 의미가 있다.
      if (drag.backendKey === LOCAL_KEY || fsDragActive()?.backendKey === drag.backendKey) attachProducerFsDrag(target.chat, drag);
    } else attach(Array.from(dt.files));
  }

  function send(text: string): boolean {
    if (tileClosed !== null) return false;
    const chat = target.chat;
    const taken = takeComposerAttachments(chat);
    const images: string[] = [], files: string[] = [];
    for (const a of taken) {
      if (a.path !== null) (isImageName(a.name) ? images : files).push(a.path);
    }
    void sendProducer(target, text, images, files).then(id => {
      if (disposed || target.chat !== chat) releaseComposerAttachments(taken);
      else if (id === null) {
        restoreComposerAttachments(chat, taken);
        if (text) fillProducer(chat, text);
      } else {
        const pics = taken.flatMap(a => a.url ? [{ name: a.name, url: a.url }] : []);
        if (pics.length) sentPics[id] = pics;
      }
    });
    return true;
  }

  // ── 권한 · 끝 ──

  let deciding = $state<Record<string, true>>({});
  async function decide(requestId: string, decision: "allow" | "deny"): Promise<void> {
    if (deciding[requestId]) return;
    deciding[requestId] = true;
    try {
      await decideProducer(target.chat, requestId, decision);
    } finally {
      delete deciding[requestId];
    }
    inputEl?.focus({ preventScroll: true });
  }

  function resolvedText(e: Extract<LiveEntry, { kind: "permission" }>): string {
    const r = e.resolved;
    if (!r) return "";
    if (r.by === "human") return r.decision === "allow" ? t("app.chatDock.perm.allowed") : t("app.chatDock.perm.denied");
    if (r.by === "cli") return t("app.chatDock.perm.byCli");
    return t("app.chatDock.perm.closed");
  }

  const WHY_KEY: Record<string, Key> = {
    exited: "orch.producer.exit.why.exited",
    crashed: "orch.producer.exit.why.crashed",
    "album-ended": "orch.producer.exit.why.albumEnded",
    "start-failed": "orch.producer.exit.why.startFailed",
    "server-restarted": "orch.producer.exit.why.serverRestarted",
    closed: "orch.producer.exit.why.closed",
    "close-all": "orch.producer.exit.why.closed",
  };
  function whyText(why: string | null | undefined): string {
    return t(WHY_KEY[why ?? ""] ?? "orch.producer.exit.why.exited");
  }

  /** 끝난 앨범에 "다시 띄워 이어받으라" 를 말하지 않게 */
  const ended = $derived(!!runId && albumEnded(summary ?? live?.album ?? null));
  const sendClosed = $derived(live && !live.readOnly ? producerSendClosed({ albumEnded: ended, exitWhy: live.ended, gone: live.gone }) : null);
  const restartTip: Key = "orch.producer.exit.tip";
  /** 입력 칸을 끄는 까닭(자리 글) — 칸 모양은 그대로 두고 끈다 */
  const tileClosed = $derived.by((): string | null => {
    if (live?.readOnly) return t("orch.producer.gate.readOnly");
    if (!sendClosed) return null;
    if (sendClosed !== "albumEnded") return t("orch.producer.gate.closed");
    return t(ended ? "orch.inTile.afterAlbum.wait" : "orch.producer.gate.albumEnded");
  });

  const endNote = $derived.by((): { why: string; restartable: boolean } | null => {
    // 끝난 앨범은 잎이 곧 같은 자리를 채팅 타일로 바꾼다 — 끝남 배너 · 카드를 띄우지 않는다
    if (!live || live.readOnly || ended) return null;
    if (live.gone) return { why: live.gone, restartable: !ended && restartableWhy(live.gone) };
    return null;
  });

  // ── 앨범 상세 ──

  let detail = $state<RunDetail | null>(null);
  /** 상세를 한 번 읽어 보았다(실패도) */
  let detailTried = $state(false);
  // 프로필 · 권한의 원천은 서버다.
  $effect(() => {
    const id = runId;
    if (id === null) {
      detail = null;
      return;
    }
    if (untrack(() => detail)?.runId !== id) detail = null;
    let alive = true;
    const load = () =>
      runDetail(id).then(
        (d) => {
          if (!alive) return;
          detail = d;
          detailTried = true;
        },
        () => alive && (detailTried = true),
      );
    void load();
    let un: UnlistenFn | null = null;
    void listen<{ runId?: string }>(RUN_CHANGED_EVENT, (ev) => {
      if (ev.payload?.runId === id) void load();
    })
      .then((f) => {
        if (alive) un = f;
        else f();
      })
      .catch(() => {});
    return () => {
      alive = false;
      un?.();
    };
  });

  // ── 첫 그림 ──

  /** 다 읽은 기록의 열쇠(실패도 — 까닭 줄이 섰다) */
  let loadedKey = $state<string | null>(null);
  function onHistory(ok: boolean): void {
    loadedKey = convKey;
    if (ok) clearEndedProducer(target.chat);
  }
  let readyTold = false;
  // 붙기를 기다리는 것은 꼬리(보낸 목표 말풍선) 때문이고, 상세를 기다리는 것은 뒤늦은 "앨범 시작" 표지가 기록을 밀기 때문이다
  $effect(() => {
    if (readyTold) return;
    const joined = !!live && (live.attached || live.error !== null);
    if (!joined || (convKey !== null && loadedKey !== convKey) || (runId !== null && !detailTried)) return;
    readyTold = true;
    untrack(() => onready?.());
  });

  // ── 앱이 깨움 ──

  const wakePill = (w: WakePillSource) => wakePillText(w, detail);

  /** 기록이 같은 깨움 말을 이미 받았으면 기록 쪽은 그리지 않는다 — 안 그러면 F5 직후 알약이 둘 선다 */
  const tailWakes = $derived(new Set((st?.entries ?? []).flatMap((e) => (e.kind === "notice" && e.code === WAKE_NOTE && e.detail ? [e.detail] : []))));

  /** 앨범의 예약 기록과 한 번씩 맞춘다(표시용) */
  function userMark(items: readonly TranscriptItem[]): readonly ({ pill: string } | { note: string } | { hide: true } | null)[] {
    const recs = detail?.wakes ?? [];
    return wakeMarks(items, recs, target.chat).map((m) => {
      if (!m) return null;
      if (m.kind === "unrecorded") return { note: t("orch.producer.wake.unrecorded") };
      if (tailWakes.has(m.record.wakeId)) return { hide: true };
      const rec = recs.find((r) => r.wakeId === m.record.wakeId);
      return { pill: wakePill(rec ?? {}) };
    });
  }

  const wakeOff = $derived(wakeBanner(summary?.wake ?? null, summary?.state ?? null));

  function lastEarlier(xs: readonly TranscriptItem[]): number {
    for (let i = xs.length - 1; i >= 0; i--) if (tagOf(xs[i])[EARLIER]) return i;
    return -1;
  }

  /** "앨범 시작" · "앨범 완료" 표지 — 기록 시각 자리에 끼운다(대화 기록에는 없는 줄). 시각 없는 기록은 앞 대화 끝 뒤 · 마지막 줄 뒤 */
  const marks = $derived.by((): TranscriptNote[] => {
    const d = detail;
    if (!d || d.runId !== runId) return [];
    const out: TranscriptNote[] = [{ key: "album-start", at: d.createdAt, slot: lastEarlier }];
    if (ended && d.endedAt) out.push({ key: "album-end", at: d.endedAt, slot: (xs) => xs.length - 1 });
    return out;
  });

  // ── 대화 중 모델 · 강도 칩 ──

  const tuneCli = $derived(producerCliOf(target.cli));
  const tuneModels = $derived([
    "",
    ...orderModels(
      [...new Set([...MODEL_SUGGESTIONS[tuneCli], ...(st?.ready?.models ?? []), st?.model ?? ""])].filter(Boolean),
    ),
  ]);
  const tuneEfforts = $derived(EFFORTS[tuneCli]);
  const canRetune = $derived(!!live && !live.readOnly && live.gone === null && !prelaunch);

  async function retune(p: { model?: string; effort?: string }): Promise<void> {
    if (await retuneProducer(target.chat, p)) onretune?.(p);
  }

  // ── 사람 필요 카드 ──

  const NEED_KEY: Record<string, Key> = {
    "no-producer": "orch.producer.human.need.no-producer",
    orphaned: "orch.producer.human.need.orphaned",
    blocked: "orch.producer.human.need.blocked",
    conflict: "orch.producer.human.need.conflict",
    "verify-failed": "orch.producer.human.need.verify-failed",
    stuck: "orch.producer.human.need.stuck",
    verify: "orch.producer.human.need.verify",
  };

  const human = $derived.by((): { text: string } | null => {
    if (detail && detail.runId === runId) {
      const needs = needsHuman(detail);
      const first = needs[0];
      if (first) {
        const idx = first.taskId ? detail.tasks.findIndex((x) => x.id === first.taskId) : -1;
        const no = idx >= 0 ? `#${idx + 1}` : "";
        const body = first.kind === "hold" ? t("orch.producer.human.hold") : t(NEED_KEY[first.kind] ?? "orch.producer.human.limit", { no });
        return { text: needs.length > 1 ? `${body} · ${t("orch.producer.human.more", { n: needs.length - 1 })}` : body };
      }
    }
    const r = summary;
    if (!r) return null;
    if (r.hold) return { text: t("orch.producer.human.hold") };
    if ((r.blocked ?? 0) > 0) return { text: t("orch.producer.human.blocked", { n: r.blocked ?? 0 }) };
    if (r.state === "paused" && /limit/.test(r.pauseReason ?? "")) return { text: t("orch.producer.human.limit") };
    if (r.state === "paused" && r.pauseReason === "human") return { text: t("orch.producer.human.paused") };
    return null;
  });

  // ── 채팅 타일 입력 칸의 모델 칩 · 메뉴(대화 중 바꾸기와 같은 `retune`) ──

  let modelOpen = $state(false);
  let modelBtn = $state<HTMLElement | null>(null);
  const pickedModel = $derived(st?.model ?? target.model);
  const pickedEffort = $derived(st?.effort ?? target.effort ?? "");
  const keyword = $derived.by((): KeywordView => ({
    cli: target.cli,
    label: modelText,
    efforts: tuneEfforts.filter((e) => e !== ""),
    effort: pickedEffort,
    dim: !modelRaw,
    title: `${modelText} · ${effortText}`,
    open: modelOpen,
    locked: !canRetune || tileClosed !== null,
    onopen: (el) => {
      modelBtn = el;
      modelOpen = !modelOpen;
    },
  }));
  const modelRows = $derived<ChatModelRow[]>(
    tuneModels.map((m) => ({ value: m, label: m ? modelLabel(m) : t("orch.producer.model.default"), checked: pickedModel === m })),
  );
  $effect(() => {
    if (keyword.locked) modelOpen = false;
  });

  /** 고른 뒤에도 메뉴는 열려 있다(모델과 강도를 한 번에) — 채팅 타일과 같다 */
  function pickTune(p: { model?: string; effort?: string }): void {
    runOnMenu(() => (p.model !== undefined ? p.model !== pickedModel : p.effort !== pickedEffort) ? p : null, () => {}, (x) => void retune(x));
  }
</script>

{#snippet card(key: string)}
  {@const e = byKey.get(key)}
  {#if e && e.kind === "permission"}
    <div class="perm" class:done={e.resolved !== null} data-producer-perm={e.requestId} role="group" aria-label={t("app.chatDock.perm.aria")}>
      <div class="perm-head">
        <UiIcon name="shield-check" size={16} />
        <span class="perm-title">{e.title || t("app.chatDock.perm.title")}</span>
      </div>
      {#if e.toolName}<div class="perm-tool">{e.toolName}</div>{/if}
      {#if e.detail}<pre class="perm-detail">{e.detail}</pre>{/if}
      {#if e.resolved === null}
        <div class="perm-actions">
          <button type="button" class="btn btn-primary btn-sm" data-producer-allow disabled={!!deciding[e.requestId]}
            onclick={() => void decide(e.requestId, "allow")}>{t("app.chatDock.perm.allow")}</button>
          <button type="button" class="btn btn-secondary btn-sm" data-producer-deny disabled={!!deciding[e.requestId]}
            onclick={() => void decide(e.requestId, "deny")}>{t("app.chatDock.perm.deny")}</button>
        </div>
      {:else}
        <div class="perm-result">{resolvedText(e)}</div>
      {/if}
    </div>
  {:else if e && e.kind === "outcome"}
    <div class="note" class:err={e.outcome === "error"} data-producer-outcome={e.outcome}>
      {e.outcome === "interrupted"
        ? t("app.chatDock.outcome.interrupted")
        : e.message
          ? t("app.chatDock.outcome.error.detail", { e: e.message })
          : t("app.chatDock.outcome.error")}
    </div>
  {:else if e && e.kind === "notice" && e.code === WAKE_NOTE}
    {@const w = live?.wakes[e.detail ?? ""]}
    <div class="wake" data-producer-wake={e.detail ?? ""}>
      <span class="wake-in"><UiIcon name="bell" size={13} /><span>{w ? wakePill(w) : t("orch.producer.wake.title")}</span></span>
    </div>
  {:else if e && e.kind === "notice" && e.code === "denied-by-policy"}
    <div class="note policy" data-producer-denied={e.detail ?? ""}>
      <UiIcon name="shield-check" size={13} />{t("orch.producer.denied")}
    </div>
  {:else if e && e.kind === "notice"}
    <div class="note" data-producer-notice={e.code}>{e.detail ? `${e.code}: ${e.detail}` : e.code}</div>
  {:else if e && e.kind === "exited" && !ended}
    {@const why = live?.ended ?? null}
    <div class="exited" data-producer-exited={why ?? e.reason}>
      <div class="exited-text"><b>{t("orch.producer.exit.title")}</b> — {whyText(why)}</div>
      {#if ended}
        <div class="exited-tip" data-producer-album-ended>{t("orch.producer.exit.tipEnded")}</div>
      {:else}
        <div class="exited-tip">{runId ? t("orch.producer.exit.tipAlbum") : t(restartTip)}</div>
        <button type="button" class="btn btn-secondary btn-sm" data-producer-restart onclick={() => void restartProducer(target)}
          >{t("orch.producer.restart")}</button>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet deliver()}
  {#if responding}
    <button type="button" class="ghost-pill" title={t("orch.producer.deliver.title")} data-producer-deliver
      onclick={() => void interruptProducer(target.chat, true)}>{t("orch.producer.deliver")}</button>
  {/if}
{/snippet}

{#snippet tileLead()}
  <input hidden type="file" multiple bind:this={pickEl} onchange={(ev) => {
    attach(Array.from(ev.currentTarget.files ?? []));
    ev.currentTarget.value = "";
  }} />
  <button type="button" class="plus" data-producer-plus disabled={tileClosed !== null}
    title={t("pane.flip.composer.attach")} aria-label={t("pane.flip.composer.attach")} onclick={() => pickEl?.click()}
    ><UiIcon name="plus" size={20} /></button
  >
{/snippet}

{#snippet tileField()}
  {@render deliver()}
  {@render modeChip?.()}
  <ChatModelKeyword view={keyword} />
{/snippet}

{#snippet markCard(key: string)}
  {#if detail}
    <AlbumMark end={key === "album-end"} {detail} cli={target.cli} onopen={onalbum ? () => onalbum() : undefined} />
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="face"
  role="region"
  aria-label={t("orch.producer.aria")}
  data-producer-face={target.chat}
  bind:this={faceEl}
  ondragover={drop}
  ondrop={drop}
  oncontextmenu={textSel.blockTouchMenu}
  ontouchstart={textSel.onTouch}
  ontouchend={textSel.onTouch}
  ontouchcancel={textSel.onTouch}
>
  {#if textSel.bar}
    <TouchSelection start={null} end={null} barTop={textSel.bar.top} oncopy={textSel.copy} onselectall={() => bodyEl && selectAllIn(bodyEl)} />
  {/if}

  {#if live?.error}
    <div class="banner err" role="alert" data-producer-error>
      <span class="grow">{live.error}</span>
      <button type="button" class="icon-btn" aria-label={t("app.actions.close")} onclick={() => dismissProducerError(target.chat)}>
        <UiIcon name="close" size={12} />
      </button>
    </div>
  {/if}
  {#if live?.readOnly}
    <div class="banner" data-producer-readonly>{t("orch.producer.readOnly")}</div>
  {/if}
  {#if wakeOff}
    <div class="banner wakeoff" data-producer-wake-off={wakeOff.why}>
      <UiIcon name="bell-off" size={13} />
      <span class="grow">{t(`orch.producer.wake.off.${wakeOff.why}` as Key, { segment: wakeOff.segment, cap: wakeOff.cap, total: wakeOff.total, max: wakeOff.max })}</span>
    </div>
  {/if}
  {#if (live?.denied ?? 0) > 0}
    <div class="banner policy" data-producer-denied-line>
      <UiIcon name="shield-check" size={13} />
      <span class="grow">{t("orch.producer.denied")}</span>
      <button type="button" class="icon-btn" aria-label={t("app.actions.close")} onclick={() => dismissProducerDenied(target.chat)}>
        <UiIcon name="close" size={12} />
      </button>
    </div>
  {/if}
  {#if prelaunch}
    <div class="prelaunch" data-producer-prelaunch>
      <span class="pre-note">{t("orch.producer.prelaunch")}</span>
      {#if preClis.length > 1}
        <div class="pre-row" role="radiogroup" aria-label={t("orch.producer.prelaunch.cli")}>
          <span class="pre-label">{t("orch.producer.prelaunch.cli")}</span>
          {#each preClis as c (c.id)}
            <button type="button" class="pre-chip" role="radio" aria-checked={preCli === c.id} data-producer-pre-cli={c.id}
              onclick={() => pickPre({ cli: c.id === "codex" ? "codex" : "claude" })}>{artistOf(c.id).name}</button>
          {/each}
        </div>
      {/if}
      <div class="pre-row" role="radiogroup" aria-label={t("orch.producer.draft.model")}>
        <span class="pre-label">{t("orch.producer.draft.model")}</span>
        {#each preModels as m (m)}
          <button type="button" class="pre-chip" role="radio" aria-checked={target.model === m} data-producer-pre-model={m}
            onclick={() => pickPre({ model: m })}>{m ? modelLabel(m) : t("orch.producer.model.default")}</button>
        {/each}
      </div>
      {#if preEfforts.length > 1}
        <div class="pre-row" role="radiogroup" aria-label={t("orch.producer.draft.effort")}>
          <span class="pre-label">{t("orch.producer.draft.effort")}</span>
          {#each preEfforts as e (e)}
            <button type="button" class="pre-chip" role="radio" aria-checked={target.effort === e} data-producer-pre-effort={e}
              onclick={() => pickPre({ effort: e })}>{e || t("orch.producer.effort.default")}</button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
  {#if endNote}
    <div class="banner" data-producer-gone={endNote.why}>
      <span class="grow"><b>{t("orch.producer.exit.title")}</b> — {whyText(endNote.why)}{#if endNote.restartable}{" · "}{t(restartTip)}{:else if ended}{" · "}{t("orch.producer.exit.tipEnded")}{/if}</span>
      {#if endNote.restartable}
        <button type="button" class="ghost-pill" data-producer-restart onclick={() => void restartProducer(target)}>{t("orch.producer.restart")}</button>
      {/if}
    </div>
  {/if}

  <TranscriptBody
    {convKey}
    {fetchPage}
    {failureOf}
    column
    chat
    diagrams
    activity={bodyActivity}
    live={rows}
    {pictures}
    liveCard={card}
    agentGlyph={target.cli}
    copyable
    {mcpWords}
    {userMark}
    notes={marks}
    noteCard={markCard}
    hold={st ? historyHold(st) : null}
    refresh={st?.ended ?? 0}
    onrefreshed={(ok) => ok && clearEndedProducer(target.chat)}
    onloaded={onHistory}
    emptyText={t(live?.readOnly || sendClosed ? "orch.producer.emptyClosed" : "orch.producer.empty")}
    bind:bodyEl
  />

  <div class="foot">
    {#if human}
      <div class="human" role="status" data-producer-human>
        <div class="human-head"><UiIcon name="warning" size={15} />{t("orch.producer.human.title")}</div>
        <div class="human-text">{human.text}</div>
        {#if onalbum}
          <div><button type="button" class="human-btn" data-producer-human-open onclick={onalbum}>{t("orch.producer.human.open")}</button></div>
        {/if}
      </div>
    {/if}
    {#if qsum.count > 0}
      <div class="queue" data-producer-queue={qsum.count} data-held={qsum.held ? "1" : "0"}>
        <div class="queue-head">
          <span class="qchip">{t("orch.producer.queue", { n: qsum.count })}</span>
          <span class="grow">{qsum.held ? t("orch.producer.queue.held") : t("orch.producer.queue.running")}</span>
          {#if qsum.held && !responding}
            <button type="button" class="ghost-pill" data-producer-queue-send onclick={() => void interruptProducer(target.chat, true)}
              >{qsum.failed > 0 ? t("orch.producer.queue.retry") : t("orch.producer.queue.send")}</button>
          {/if}
        </div>
        <ul class="qlist">
          {#each qrows as q (q.clientId)}
            <li class="qrow" class:failed={q.state === "failed"} data-producer-queue-item={q.clientId}>
              <span class="qtext">{q.text ?? t("orch.producer.queue.other")}</span>
              {#if q.state === "failed"}<span class="qflag">{t("orch.producer.queue.failed")}</span>{/if}
              {#if q.cancellable}
                <button type="button" class="btn btn-sm btn-ghost qcancel" data-producer-queue-cancel onclick={() => void cancelQueued(target.chat, q.clientId)}
                  >{t("orch.producer.queue.cancel")}</button>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>

  <ChatComposer
    prefill={producerFillOf(target.chat)}
    onprefilled={(n) => takeProducerFill(target.chat, n)}
    onsend={send}
    attachments={composerAttachmentsOf(target.chat)}
    onremove={id => removeComposerAttachment(target.chat, id)}
    onattach={attach}
    leading={tileLead}
    inField={tileField}
    {gate}
    busy={responding}
    steer
    oninterrupt={() => void interruptProducer(target.chat, false)}
    stopTitle={t("orch.producer.interrupt")}
    disabled={tileClosed !== null}
    placeholder={tileClosed ?? t("orch.producer.placeholder")}
    bind:inputEl
  />
  {#if modelOpen && modelBtn && !keyword.locked}
    <ChatModelMenu
      cli={target.cli}
      models={modelRows}
      levels={keyword.efforts}
      effort={pickedEffort}
      trigger={modelBtn}
      onmodel={(v) => pickTune({ model: v })}
      oneffort={(v) => pickTune({ effort: v })}
      onclose={(back) => {
        modelOpen = false;
        if (back) modelBtn?.focus({ preventScroll: true });
      }}
    />
  {/if}
</div>

<style>
  .face {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    font-family: var(--font-ui);
    color: var(--fg-1);
  }

  .plus {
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
  }
  .plus:not(:disabled) { cursor: pointer; }
  .plus:disabled { opacity: 0.45; cursor: default; }

  .grow {
    flex: 1 1 auto;
    min-width: 0;
  }

  .icon-btn {
    flex: 0 0 auto;
    width: 26px;
    height: 26px;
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

  .icon-btn:hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  .banner {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-2) var(--space-3) 0;
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
    font-size: var(--t-xs);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: 10px;
    overflow-wrap: anywhere;
  }

  .banner.err {
    background: color-mix(in srgb, var(--err) 12%, var(--surface-field));
    border-color: color-mix(in srgb, var(--err) 25%, var(--line));
  }

  .banner.policy {
    background: color-mix(in srgb, var(--warn) 10%, var(--surface-field));
    border-color: color-mix(in srgb, var(--warn) 20%, var(--line));
  }

  .ghost-pill {
    flex: 0 0 auto;
    padding: 5px 12px;
    font: inherit;
    font-size: var(--t-xs);
    color: var(--fg-1);
    background: transparent;
    border: 1px solid var(--line);
    border-radius: 999px;
    cursor: pointer;
    white-space: nowrap;
  }

  .ghost-pill:hover {
    background: var(--control-ghost-hover);
  }

  /* 좌우 여백 = 아래 입력 칸(`ChatComposer` 의 좁은 여백 12px)과 같게 — 칩 · 항목 글 · 알약 칸의 왼쪽 가장자리가 한 줄에 선다 */
  .foot {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    box-sizing: border-box;
    width: 100%;
    max-width: calc(760px + 2 * var(--space-5));
    margin: 0 auto;
    padding: 0 var(--space-5);
  }

  .foot:empty {
    display: none;
  }

  .human {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--space-3);
    font-size: var(--t-sm);
    background: color-mix(in srgb, var(--warn) 12%, var(--surface-field));
    border: 1px solid color-mix(in srgb, var(--warn) 30%, var(--line));
    border-radius: 12px;
  }

  .human-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: var(--fw-semibold);
    color: var(--warn);
  }

  .human-btn {
    padding: 5px 12px;
    font: inherit;
    font-size: var(--t-xs);
    font-weight: var(--fw-semibold);
    color: var(--surface-raised-solid);
    background: var(--warn);
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .queue {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .queue-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 24px;
  }

  .queue-head .grow {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .qchip {
    padding: 3px 10px;
    color: var(--fg-1);
    background: var(--surface-hover);
    border-radius: 999px;
    white-space: nowrap;
  }

  .qlist {
    list-style: none;
    margin: 0;
    padding: 0 0 0 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .qrow {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    min-height: 24px;
  }

  .qcancel {
    flex: 0 0 auto;
    margin-right: -4px;
  }

  .qtext {
    flex: 1 1 auto;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg-1);
  }

  .qrow.failed .qtext {
    color: var(--err);
  }

  .qflag {
    color: var(--err);
  }

  .perm {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    font-size: var(--t-sm);
    background: var(--surface-field);
    border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
    border-radius: 10px;
  }

  .perm.done {
    border-color: var(--line);
    opacity: 0.85;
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

  .perm-tool {
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    color: var(--fg-2);
  }

  .perm-detail {
    margin: 0;
    max-height: 200px;
    overflow: auto;
    padding: var(--space-2) var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--t-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface-raised-solid);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }

  .perm-actions {
    display: flex;
    gap: var(--space-2);
  }

  .perm-actions .btn {
    flex: 1;
    justify-content: center;
  }

  .perm-result,
  .exited-tip {
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .note {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--t-xs);
    color: var(--fg-3);
    overflow-wrap: anywhere;
  }

  .note.err {
    color: var(--err);
  }

  .note.policy {
    color: var(--warn);
  }

  .exited {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    font-size: var(--t-sm);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: 10px;
  }

  .exited .btn {
    align-self: flex-start;
  }

  /* TranscriptBody `.wake-in` 과 같은 모양 */
  .wake {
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

  .banner.wakeoff {
    color: var(--fg-2);
    border-style: dashed;
  }

  .prelaunch {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: var(--space-2) var(--space-3) 0;
    padding: var(--space-2) var(--space-3);
    font-size: var(--t-xs);
    background: var(--surface-field);
    border: 1px solid var(--line);
    border-radius: 10px;
  }

  .pre-note {
    color: var(--fg-3);
  }

  .pre-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .pre-label {
    min-width: 3.5em;
    color: var(--fg-3);
  }

  .pre-chip {
    font: inherit;
    font-size: var(--t-xs);
    color: var(--fg-2);
    background: var(--control-bg, var(--surface-hover));
    border: 0;
    border-radius: 999px;
    padding: 4px 10px;
    cursor: pointer;
    white-space: nowrap;
  }

  .pre-chip[aria-checked="true"] {
    background: var(--control-sel-bg, var(--m3-secondary-container, var(--accent-soft)));
    color: var(--control-sel-fg, var(--fg-1));
  }

</style>
