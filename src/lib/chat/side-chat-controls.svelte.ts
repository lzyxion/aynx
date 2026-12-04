// 고르기는 전부 menu-runner 통로(스냅샷 → 닫기 → 실행)를 지난다 — 타일 체크 줄 · 모델 메뉴 · 허용 목록 × 는 닫기 자리가 빈 같은 통로다(이어서 고르게).
// 권한 모드를 바꾸는 길은 세션 서버 op(`side_chat_set_perm_mode` · `side_chat_forget_allow`)뿐이다 — 메인 PC 독 · 원격 웹 독 · 폰이 같다.
import { runAfterClose, runOnMenu } from "$lib/browser/menu-runner";
import type { ToolbarMenuRow } from "$lib/browser/toolbar-tools";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { openSettingsAt } from "$lib/app/overlays.svelte.js";
import {
  currentSideChat,
  loadCodexModels,
  setSideChatEffortPick,
  setSideChatPick,
  sideChats,
  type CodexModels,
} from "$lib/app/side-chats.svelte.js";
import {
  addSideChatLink,
  askSideChatCliSettings,
  askSideChatMcpStatus,
  compactSideChat,
  fillSideChatComposer,
  forgetSideChatAllow,
  removeSideChatLink,
  setSideChatLinks,
  setSideChatEffort,
  setSideChatModel,
  setSideChatPermMode,
  setSideChatTier,
  sideChatLiveOf,
  switchSideChatCli,
} from "$lib/app/side-chat-live.svelte.js";
import { linkTilesHere } from "$lib/app/side-chat-ask.svelte.js";
import { sideChatCliOk, sideChatEffortChoices, sideChatModelChoices, type SideChat } from "$lib/side-chat";
import { SIDE_CHAT_LINK_MAX, linkTileName, type LinkChip, type LinkTile } from "$lib/side-chat-link";
import { EFFORTS, MODEL_SUGGESTIONS, type RoleCli } from "$lib/orchestration/config";
import { effortLabel, modelLabel, orderModelsOf } from "$lib/model-order";
import { targetOf } from "$lib/chat/chat-presentation";
import type { AiCli } from "$lib/session";
import type { PermMode } from "$lib/side-chat-api";
import { t } from "$lib/i18n/i18n.svelte.js";
import type { KeywordView } from "$lib/chat/ChatModelKeyword.svelte";
import { pendingPermissions } from "$lib/side-chat-live";
import { emptyMeters, sideModelNow, type SideMeters } from "$lib/chat/side-meters";
import { chatTileModelChip } from "$lib/chat-tile/chat-tile-view";
import { contextView } from "$lib/chat-tile/chat-tile-context";
import { speedView } from "$lib/chat-tile/chat-tile-speed";
import { mcpSummary } from "$lib/chat-tile/chat-tile-mcp";
import type { ChatTileMcpStatus } from "$lib/chat-tile/chat-tile-api";
import { tierNowOf, tierRowsOf } from "$lib/chat-tile/spec";
import { sideCliListsFor, sideCliSeenOf } from "$lib/app/chat-tile-seen";

export type PlusView = "root" | "link";

/** `value` 의 `""` = CLI 기본 · `hint` = Default 줄에 흐리게 붙일 실제 이름 */
export interface ModelChoice {
  value: string;
  label: string;
  checked: boolean;
  hint?: string | null;
}

interface Opts {
  chat: () => SideChat | null;
  offered: () => readonly Pick<AiCli, "id" | "name">[] | null;
  chipLinks: () => readonly LinkChip[];
  /** 칩 이름표의 CLI 이름 */
  cliName: () => string;
  focusHome: () => void;
  /** 메뉴 줄의 누름 안에서 곧바로 불러야 브라우저가 파일 상자를 연다 */
  pickFiles: () => void;
}

export function effortName(effort: string): string {
  return effort ? effortLabel(effort) : t("app.chatDock.effort.default");
}

export class SideChatControls {
  readonly #o: Opts;

  constructor(o: Opts) {
    this.#o = o;
  }

  // ── 열림 ───────────────────────────────────────────────────────────────────

  plusOpen = $state(false);
  plusView = $state<PlusView>("root");
  plusBtn = $state<HTMLElement | null>(null);
  modelOpen = $state(false);
  modelBtn = $state<HTMLElement | null>(null);
  codexModels = $state<CodexModels | null>(null);
  permOpen = $state(false);
  permBtn = $state<HTMLElement | null>(null);

  readonly chat = $derived.by(() => this.#o.chat());
  readonly offered = $derived.by(() => this.#o.offered() ?? []);
  readonly #live = $derived.by(() => (this.chat ? sideChatLiveOf(this.chat.id) : null));

  readonly untested = $derived(this.#live?.state.untested ?? null);

  /** Antigravity 채팅 — 압축 · MCP 상태 보기 없음 */
  readonly agy = $derived(this.chat?.cli === "agy");
  readonly permMode = $derived<PermMode>(this.#live?.state.perm.mode ?? "manual");
  readonly permAllow = $derived<readonly string[]>(this.#live?.state.perm.allow ?? []);

  // ── 모델 ───────────────────────────────────────────────────────────────────

  /** `ready` 가 없으면 그 CLI 가 지난번 `ready` 로 알린 것(`sideCliListsFor` — 읽기는 반응하지 않는다) → 내장 표 */
  readonly #known = $derived.by(() => {
    const c = this.chat;
    if (!c) return null;
    return this.#live?.state.ready ?? sideCliListsFor(c.cli);
  });

  readonly models = $derived.by<ModelChoice[]>(() => {
    const c = this.chat;
    if (!c) return [];
    const isCodex = c.cli === "codex";
    const ready = this.#known;
    const codex = this.codexModels;
    const suggestions =
      ready && ready.models.length > 0
        ? ready.models
        : [...(MODEL_SUGGESTIONS[c.cli as RoleCli] ?? []), ...(isCodex ? (codex?.models ?? []) : [])];
    const list = orderModelsOf(c.cli, sideChatModelChoices(c.model, isCodex ? codex?.configured : null, suggestions));
    return [
      { value: "", label: t("app.chatDock.cliDefault"), checked: c.model === "", hint: this.chip?.modelHint ?? null },
      ...list.map((m) => ({ value: m, label: modelLabel(m), checked: c.model === m })),
    ];
  });

  // ── 강도 ───────────────────────────────────────────────────────────────────

  readonly #effortChoices = $derived.by<string[]>(() => {
    const c = this.chat;
    if (!c) return [];
    return sideChatEffortChoices(this.#known?.efforts ?? null, c.model, EFFORTS[c.cli as RoleCli] ?? []);
  });

  readonly efforts = $derived.by<string[]>(() => {
    const c = this.chat;
    if (!c) return [];
    const list = this.#effortChoices;
    return c.effort === "" || list.includes(c.effort) ? list : [c.effort, ...list];
  });

  readonly effortShown = $derived(!!this.chat && this.efforts.length > 0);

  // ── 속도 등급(Codex) ───────────────────────────────────────────────────────

  readonly meters = $derived<SideMeters>(this.#live?.meters ?? emptyMeters());
  readonly #tierModel = $derived(this.chat ? sideModelNow(this.meters, this.chat.model, this.#live?.state.model ?? "") : "");
  readonly tierNow = $derived(this.chat ? tierNowOf(this.chat.cli, this.meters.tier, this.meters.tiers, this.#tierModel) : null);
  readonly tierRows = $derived(this.chat ? tierRowsOf(this.chat.cli, this.meters.tier, this.meters.tiers, this.#tierModel) : []);

  pickTier(id: string): void {
    this.#pick(
      () => (this.chat && (id || null) !== this.meters.tier ? this.chat.id : null),
      (chat) => void setSideChatTier(chat, id),
    );
  }

  /**
   * 칩 글 · 막대 · Default 줄 이름 — 채팅 타일과 같은 판정(`chatTileModelChip`): 고르지 않았으면 CLI 가 알린 실제 값 ?? CLI 별 기억(흐리게).
   * 이름을 알려고 CLI 를 미리 띄우지 않는다.
   */
  readonly chip = $derived.by(() => {
    const c = this.chat;
    if (!c) return null;
    return chatTileModelChip({
      agent: this.#o.cliName(),
      pick: c.model,
      effort: c.effort,
      levels: this.effortShown ? this.efforts : [],
      cliDefault: this.meters.cliDefault,
      seen: c.cli === "claude" || c.cli === "codex" ? sideCliSeenOf(c.cli) : null,
      tierName: this.tierNow?.name ?? null,
    });
  });

  /** 입력 칸의 모델 칩 — 채팅 타일 · AI 타일과 같은 `ChatModelKeyword` 의 `view` */
  readonly keyword = $derived.by((): KeywordView | null => {
    const chat = this.chat;
    const chip = this.chip;
    if (!chat || !chip) return null;
    return {
      cli: chat.cli,
      label: chip.label,
      efforts: this.effortShown ? this.efforts : [],
      effort: chat.effort,
      dim: chip.dimLabel,
      ghost: chip.dimEffort,
      title: this.untested ? `${chip.title}\n${t("app.chatDock.chip.untested", { v: this.untested })}` : chip.title,
      untested: this.untested,
      open: this.modelOpen,
      locked: false,
      onopen: (el) => this.toggleModel(el),
    };
  });

  // ── 맥락 · 압축 ────────────────────────────────────────────────────────────

  ctxOpen = $state(false);
  ctxBtn = $state<HTMLElement | null>(null);
  readonly ctxView = $derived(contextView(this.meters.context));
  readonly speedView = $derived(speedView(this.meters.speed));
  /** 채팅 타일과 같다 — 턴 · 보내기 · 기다리는 카드 · 압축 중이면 막는다 */
  readonly canCompact = $derived.by(() => {
    const l = this.#live;
    return !this.agy && !!l && l.attached && l.state.status !== "running" && !l.sending && !l.meters.compactBusy && pendingPermissions(l.state).length === 0;
  });

  toggleCtx(el: HTMLElement): void {
    if (!this.ctxView && !this.speedView) return;
    const was = this.ctxOpen;
    this.closeAll();
    this.ctxBtn = el;
    this.ctxOpen = !was;
  }

  closeCtx(back: boolean): void {
    this.ctxOpen = false;
    if (back) this.ctxBtn?.focus({ preventScroll: true });
  }

  /** 프로세스가 없으면 띄우지 않는다 — Claude 는 같은 명령을 입력 칸에 넣어 사람이 보내게 하고, Codex 는 서버가 `[not-started]` 로 알린다 */
  compact(instructions: string | null): boolean {
    const c = this.chat;
    if (!c || !this.canCompact) return false;
    if (c.cli === "claude" && this.#live?.state.status === "stopped") {
      fillSideChatComposer(c.id, instructions ? `/compact ${instructions}` : "/compact ");
      return true;
    }
    void compactSideChat(c.id, instructions);
    return true;
  }

  compactFromPopover(instructions: string | null): void {
    runOnMenu(
      () => ({ instructions }),
      () => this.closeCtx(false),
      (x) => {
        this.compact(x.instructions);
        this.#o.focusHome();
      },
    );
  }

  // ── MCP 상태 풍선 ──────────────────────────────────────────────────────────

  mcpAnchor = $state<HTMLElement | null>(null);
  readonly mcpSum = $derived(mcpSummary(this.mcpStatus?.servers ?? []));

  /** 옛 서버(상태 칸 없음)면 서버가 실은 이름만이라도 — 상태는 모름 */
  get mcpStatus(): ChatTileMcpStatus | null {
    const s = this.meters.mcpStatus;
    if (s) return s;
    const names = this.mcp;
    return names.length > 0 ? { servers: names.map((name) => ({ name, state: "unknown" as const, auth: null, tools: null, scope: "other" })), source: "list", stale: true } : null;
  }

  openMcp(anchor: HTMLElement): void {
    const c = this.chat;
    if (!c || !this.#live) return;
    this.closeAll();
    this.mcpAnchor = anchor;
    void askSideChatMcpStatus(c.id);
  }

  closeMcp(back: boolean): void {
    this.mcpAnchor = null;
    if (back) this.#o.focusHome();
  }

  refreshMcp(): void {
    runOnMenu(
      () => this.chat?.id ?? null,
      () => {},
      (id) => void askSideChatMcpStatus(id),
    );
  }

  mcpFromContext(): void {
    runOnMenu(
      () => this.ctxBtn,
      () => this.closeCtx(false),
      (el) => this.openMcp(el),
    );
  }

  mcpSettings(): void {
    runAfterClose(
      () => this.closeMcp(false),
      () => openSettingsAt("mcp", "ai-mcp-servers"),
    );
  }

  // ── 연결 · MCP ─────────────────────────────────────────────────────────────

  readonly linkTiles = $derived.by<LinkTile[]>(() => (this.chat ? linkTilesHere() : []));
  readonly chipLinks = $derived.by(() => this.#o.chipLinks());
  readonly mcp = $derived<string[]>(this.#live?.state.mcp ?? []);

  readonly #linkRows = $derived.by<ToolbarMenuRow[]>(() => {
    const c = this.chat;
    if (!c) return [];
    const full = c.tiles.length >= SIDE_CHAT_LINK_MAX;
    const out: ToolbarMenuRow[] = this.linkTiles.map((x) => {
      const checked = c.tiles.some((l) => l.stream === x.stream);
      const blocked = full && !checked;
      return {
        key: `tile:${x.paneId}`,
        icon: x.kind === "ssh" ? "server" : "terminal",
        pane: x.pane,
        label: linkTileName(x),
        code: x.code,
        hint: x.readable ? (x.focused ? t("app.chatDock.link.focused") : "") : t("app.chatDock.link.readOff"),
        title: blocked ? t("app.chatDock.link.full", { max: SIDE_CHAT_LINK_MAX }) : x.readable ? undefined : t("app.chatDock.link.readOff.title"),
        checked,
        disabled: blocked,
      };
    });
    if (out.length === 0) out.push({ key: "none", icon: "", label: t("app.chatDock.link.noTiles"), disabled: true });
    out.push({ key: "unlink", icon: "close", label: t("app.chatDock.link.unlinkAll"), disabled: c.tiles.length === 0, sep: true });
    return out;
  });

  readonly plusRows = $derived.by<ToolbarMenuRow[]>(() => {
    const view = this.plusView;
    if (view === "link") {
      return [
        { key: "back", icon: "chevron-left", label: t("app.chatDock.plus.link") },
        ...this.#linkRows.map((r, i) => (i === 0 ? { ...r, sep: true } : r)),
      ];
    }
    const links = this.chipLinks;
    const linkMore = links.length === 1 ? links[0].name : links.length > 1 ? String(links.length) : "";
    // MCP 상태 풍선은 여기 없다 — 맥락 고리 풍선의 MCP 줄(`mcpFromContext`)로만 연다
    return [
      { key: "attach", icon: "attach-file", label: t("pane.flip.composer.attach") },
      { key: "link", icon: "link", label: t("app.chatDock.plus.link"), more: linkMore },
    ];
  });

  // ── [+] 메뉴 ───────────────────────────────────────────────────────────────

  togglePlus(el: HTMLElement): void {
    const was = this.plusOpen;
    this.closeAll();
    this.plusBtn = el;
    this.plusOpen = !was;
  }

  closePlus(back: boolean): void {
    this.plusOpen = false;
    this.plusView = "root";
    if (back) this.plusBtn?.focus({ preventScroll: true });
  }

  plusBack(): void {
    if (this.plusView !== "root") this.plusView = "root";
  }

  pickPlus(key: string): void {
    if (key === "link") {
      this.plusView = key;
      return;
    }
    if (key === "back") {
      this.plusView = "root";
      return;
    }
    if (key === "attach") {
      runAfterClose(
        () => this.closePlus(false),
        () => this.#o.pickFiles(),
      );
      return;
    }
    if (key === "unlink") {
      runOnMenu(
        () => this.chat?.id ?? null,
        () => this.closePlus(false),
        (chat) => {
          void setSideChatLinks(chat, []).then(() => {
            if (currentSideChat()?.id === chat) this.#o.focusHome();
          });
        },
      );
      return;
    }
    // 타일 체크 줄 — 닫지 않는다(이어서 고르게)
    runOnMenu(
      () => {
        const c = this.chat;
        const tile = c && key.startsWith("tile:") ? this.linkTiles.find((x) => x.paneId === key.slice(5)) : undefined;
        if (!c || !tile) return null;
        const on = c.tiles.some((l) => l.stream === tile.stream);
        return { chat: c.id, on, tile: { stream: tile.stream, name: linkTileName(tile) } };
      },
      () => {},
      ({ chat, on, tile }) => {
        void (on ? removeSideChatLink(chat, tile.stream) : addSideChatLink(chat, tile));
      },
    );
  }

  /** 입력 칸 위 연결 칩의 × — 그 타일만 끊는다 */
  unlink(stream: string): void {
    const c = this.chat;
    if (!c) return;
    void removeSideChatLink(c.id, stream).then(() => this.#o.focusHome());
  }

  // ── 모델 메뉴 ──────────────────────────────────────────────────────────────

  toggleModel(el: HTMLElement): void {
    const was = this.modelOpen;
    this.closeAll();
    this.modelBtn = el;
    this.modelOpen = !was;
    if (this.modelOpen && this.chat?.cli === "codex") this.#loadCodex();
    // Claude 의 실효 강도는 설정 읽기의 답에만 있다 — 사람이 메뉴를 열 때 한 번
    else if (this.modelOpen && this.chat) void askSideChatCliSettings(this.chat.id);
  }

  closeModel(back: boolean): void {
    this.modelOpen = false;
    if (back) this.modelBtn?.focus({ preventScroll: true });
  }

  #loadCodex(): void {
    void loadCodexModels().then((v) => (this.codexModels = v));
  }

  #pick<T>(target: () => T | null, fn: (x: T) => void): void {
    runOnMenu(target, () => {}, fn);
  }

  pickCli(cli: string): void {
    this.#pick(
      () => (this.chat && cli !== this.chat.cli ? this.chat : null),
      (chat) => {
        if (cli === "codex") this.#loadCodex();
        void this.#applyChange(chat, cli, "");
      },
    );
  }

  pickModel(model: string): void {
    this.#pick(
      () => (this.chat && model !== this.chat.model ? this.chat : null),
      (chat) => void this.#applyChange(chat, chat.cli, model),
    );
  }

  pickEffort(effort: string): void {
    this.#pick(
      () => (this.chat && effort !== this.chat.effort ? this.chat : null),
      (chat) => void this.#applyEffort(chat, effort),
    );
  }

  // ── 권한 모드 메뉴 ─────────────────────────────────────────────────────────

  togglePerm(el: HTMLElement): void {
    const was = this.permOpen;
    this.closeAll();
    this.permBtn = el;
    this.permOpen = !was;
  }

  closePerm(back: boolean): void {
    this.permOpen = false;
    if (back) this.permBtn?.focus({ preventScroll: true });
  }

  pickPermMode(mode: PermMode): void {
    runOnMenu(
      () => (this.chat && mode !== this.permMode ? this.chat.id : null),
      () => this.closePerm(true),
      (chat) => void setSideChatPermMode(chat, mode),
    );
  }

  forgetAllow(kind: string): void {
    runOnMenu(
      () => (this.chat && this.permAllow.includes(kind) ? this.chat.id : null),
      () => {},
      (chat) => void forgetSideChatAllow(chat, kind),
    );
  }

  closeAll(): void {
    this.permOpen = false;
    this.plusOpen = false;
    this.plusView = "root";
    this.modelOpen = false;
    this.ctxOpen = false;
    this.mcpAnchor = null;
  }

  /** 떠 있는 것이 있다 — 독의 Esc 차례 · 카드 키가 본다 */
  get anyOpen(): boolean {
    return this.plusOpen || this.modelOpen || this.permOpen || this.ctxOpen || this.mcpAnchor !== null;
  }

  /** CLI 바꾸기와 "CLI 기본" 은 프로세스를 닫으므로 답하는 중이면 한 번 묻는다(지금 턴이 끊긴다) — 모델 값은 산 프로세스에 곧바로 */
  async #applyChange(chat: SideChat, cli: string, model: string): Promise<void> {
    if (!sideChatCliOk(cli)) return;
    // `chat` 은 목록의 그 채팅 자체다 — 적기 전에 갈래를 정한다(적은 뒤엔 `chat.cli` 가 이미 새 값)
    const switching = cli !== chat.cli;
    const closes = switching || model === "";
    if (closes && sideChatLiveOf(chat.id)?.state.status === "running") {
      const ok = await askConfirm(t("app.chatDock.switch.busy"), { kind: "warning", okLabel: t("app.chatDock.switch.now") });
      if (!ok) return;
    }
    setSideChatPick(chat.id, cli, model);
    const c = sideChats().find((x) => x.id === chat.id);
    if (!c) return;
    if (switching) await switchSideChatCli(targetOf(c));
    else await setSideChatModel(targetOf(c));
  }

  async #applyEffort(chat: SideChat, effort: string): Promise<void> {
    setSideChatEffortPick(chat.id, effort);
    const c = sideChats().find((x) => x.id === chat.id);
    if (!c) return;
    await setSideChatEffort(targetOf(c));
  }
}
