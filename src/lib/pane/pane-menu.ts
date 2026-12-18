/**
 * 타일 ⋯ 메뉴 · 터미널 우클릭 메뉴의 항목 목록 — 순수 함수라 종류별 목록이 테스트로 고정된다.
 * 분할 · 분리는 모든 타일에서 "분할 · 분리 ▸" 한 줄이다. SFTP 타일 · 원격 문서 타일은 옆 터미널의 세션을 빌려 쓰므로
 * 그 안에서 분리가 빠지고 라벨이 "분할" 이 된다(`startPaneTear` 와 같은 판정).
 * 지금 못 쓰는 줄은 숨기지 않고 흐리게 둔다 — 기능이 있다는 사실과 어디서 켜는지가 툴팁에서 읽혀야 한다.
 */

import { hasSession, type PaneKind, type Tr } from "$lib/session";
import { snippetSaveLabel } from "$lib/snippets";
import { switchReasonKey, type TileSwitchState } from "$lib/chat-tile/switch";
import { AI_STAGE_NAME, type AiStage } from "$lib/delegation";
import { DB_AI_NAME, type DbAiLevel } from "$lib/db-ai";
import { linkIcon, other, type WebLinkTarget } from "$lib/web/links";

/** 누른 결과를 상위 콜백으로 잇는 열쇠다(`PaneHost` 의 `runTileMenu`) */
export type PaneMenuAction =
  // ── 터미널 우클릭 메뉴에만 ──
  | "open-link"
  /** 설정의 반대쪽(브라우저 타일 ↔ 외부 브라우저) */
  | "open-link-other"
  /** 경로 링크의 파일을 OS 기본 앱으로 */
  | "open-link-external"
  | "copy-link"
  | "copy"
  | "paste"
  | "select-all"
  /** xterm `clear()` — 셸에 `clear` 를 보내는 것이 아니다 */
  | "clear-screen"
  | "save-snippet"
  | "ask-ai"
  /** 고른 글자(없으면 그 블록)를 사이드 채팅 입력 칸에 채운다 — 보내지 않는다 */
  | "ask-side-chat"
  // ── 헤더 ⋯ 와 공통 ──
  | "split-row"
  | "split-col"
  | "folder-conversations"
  | "album-handoff"
  | "forward"
  | "edit-remote"
  | "sftp"
  | "tmux-sessions"
  | "copy-output"
  | "save-scrollback"
  | "session-log"
  | "ai-permission"
  | "copy-path"
  | "new-doc"
  | "toggle-sync"
  | "detach"
  | "close"
  // ── 폰의 위 띠 ⋯ 메뉴에만 — 머리줄에만 있던 단추의 자리 ──
  | "flip"
  | "files"
  | "branches"
  // ── 타일이 머리줄 ⋯ 에 얹은 도구 줄 ──
  | `tool:${string}`;

export interface PaneMenuItem {
  action: PaneMenuAction;
  label: string;
  /** `ui-icons.generated.ts` 의 키 — 오타는 빈 칸으로 조용히 사라지므로 테스트가 생성 목록에 있는지 본다 */
  icon: string | null;
  /** 파비콘 등 이미지 아이콘 주소(`data:image/png` …) — 있으면 `icon` 대신 `.menu-mark` 자리에 그린다 */
  iconSrc?: string;
  checkbox?: boolean;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  /** 이 항목 앞에 구분선 */
  separator?: boolean;
  hint?: string;
}

/** `data-flyout` 속성으로 그대로 나간다 — 헤드리스 스크립트가 겨누는 이름 */
export type PaneFlyoutId =
  | "split"
  | "block"
  | "server"
  | "output"
  | "format"
  | "paragraph"
  | "insert"
  | "copy-as"
  | "filter"
  | "refs"
  | "bookmarks"
  | "zoom";

/** 옆목록(`▸`)을 여는 줄 — 한 켜만 판다(목록 안의 `▸` 는 만들지 않는다) */
export interface PaneMenuGroup {
  flyout: PaneFlyoutId;
  label: string;
  icon: string | null;
  children: PaneMenuItem[];
  disabled?: boolean;
  title?: string;
  separator?: boolean;
}

export type PaneMenuRow = PaneMenuItem | PaneMenuGroup;

export function isGroup(row: PaneMenuRow): row is PaneMenuGroup {
  return "flyout" in row;
}

/** 액션 id 와 옆목록 id 는 겹치지 않는다 */
export function rowId(row: PaneMenuRow): PaneMenuAction | PaneFlyoutId {
  return isGroup(row) ? row.flyout : row.action;
}

/** 자식이 전부 흐리면 부모도 흐리고, 말풍선은 첫 자식의 사유를 그대로 쓴다 */
function flyoutRow(
  flyout: PaneFlyoutId,
  label: string,
  icon: string,
  title: string,
  children: PaneMenuItem[],
): PaneMenuGroup {
  const allOff = children.every((c) => c.disabled === true);
  return {
    flyout,
    label,
    icon,
    children,
    separator: true,
    disabled: allOff || undefined,
    title: allOff ? (children[0]?.title ?? title) : title,
  };
}

export interface PaneMenuCtx {
  /** 호스트 하나의 단계 — 호스트 목록에 없는 원격 타일(빠른 접속)은 `null` 이고 "AI 권한…" 줄이 흐려진다 */
  aiStage?: AiStage | null;
  /** 연결이 목록에 없으면 `null` */
  dbAi?: { level: DbAiLevel; broken: boolean } | null;
  syncOn: boolean;
  included: boolean;
  hasOutput: boolean;
  /** tmux 타일(간이 모드) — `hasOutput` 과 같은 흐림이지만 "기다려도 안 생긴다" 라 툴팁이 다르다 */
  screenOnly: boolean;
  hasScrollback: boolean;
  logging: boolean;
  /** 원격 창이면 메인 PC 의 저장 대화상자 · 기본 앱 · 편집기 · 창을 여는 줄을 그리지 않는다(폴리필 · 명령의 문이 거절한다) */
  remoteWindow?: boolean;
  folderConvoHint?: string;
  /** 종류만으로 갈리지 않는 빌림(원격 문서 타일) — 참이면 분리를 그리지 않는다 */
  borrowed?: boolean;
  /** 위 띠 ⋯(`MobileBar`)로 연 메뉴에만 넘긴다. */
  /** `remoteChat` = 원격 채팅 타일 — 이 PC 폴더가 아니라 [파일]을 빼는 표지 */
  phone?: { remoteChat?: boolean };
  /** 터미널 ⇄ 채팅 전환 — 머리줄 단추 대신 ⋯ 맨 위 줄(데스크톱 · 폰 같음). `hidden` · 없으면 줄 없음 */
  flip?: TileSwitchState;
  flipHint?: string;
  /** 폰 배치 — "분할 · 분리 ▸" 를 그리지 않는다 */
  solo?: boolean;
  /** 로컬 Claude · Codex AI 터미널 — [스웜으로 맡기기](채팅 모양으로 바꾸고 입력 칸에 `/swarm `) */
  albumHandoff?: boolean;
  /** 머리줄 ⋯ · 머리줄 우클릭에만 넘긴다 — 메뉴 맨 위에 얹힌다 */
  tools?: readonly PaneMenuRow[];
  /** 머리줄 ⋯ · 머리줄 우클릭에만 넘긴다 — [경로 복사] 바로 위 */
  fileTools?: readonly PaneMenuItem[];
  /** 복사되는 것은 별칭 없는 `path` */
  docPath?: { path: string; alias: string } | null;
  /** `false` 면 흐리게, `null` · 없음이면 줄이 없다 */
  docNew?: boolean | null;
}

/** 링크 메뉴의 둘째 줄 — 설정의 반대쪽. 단축 힌트는 달지 않는다(메뉴 폭 240px) */
export function otherLinkItem<A extends string>(action: A, to: WebLinkTarget, link: string, tr: Tr): { action: A; label: string; icon: string; title: string } {
  const flip = other(to);
  return {
    action,
    label: tr(flip === "tile" ? "pane.menu.open_link.tile" : "pane.menu.open_link.external"),
    icon: linkIcon(flip),
    title: link,
  };
}

export function newDocItem(enabled: boolean, tr: Tr): PaneMenuItem {
  return {
    action: "new-doc",
    label: tr("files.doc.new"),
    icon: "plus",
    separator: true,
    ...(enabled ? {} : { disabled: true, title: tr("files.doc.edit.block.offline") }),
  };
}

export function docPathShown(p: { path: string; alias: string }): string {
  return p.alias ? `${p.alias}:${p.path}` : p.path;
}

/** 우클릭한 그 순간의 스냅샷 — 메뉴가 떠 있는 동안 화면은 계속 흐른다 */
export interface TermMenuCtx extends PaneMenuCtx {
  link: string | null;
  /** 웹 링크를 여는 쪽(설정) — `null` · 없음이면(원격 창 · 웹 주소가 아님) 반대쪽 줄이 없다 */
  linkTo?: WebLinkTarget | null;
  /** 채팅 본문의 경로 링크이고 이 창이 로컬 파일을 바깥 앱으로 열 수 있다 */
  linkExternal?: boolean;
  hasSelection: boolean;
  snippet: SnippetSource | null;
  askBlock?: { fromRow: boolean } | null;
  askHint?: string;
  sideChat?: boolean;
  /** 채팅 타일 본문에서 열었다 — 같은 메뉴에서 붙여넣기 · 화면 지우기만 뺀다 */
  convo?: boolean;
  /** 폰에서 링크를 길게 눌렀다 — 링크 줄만 낸다(문서 타일과 같다) */
  linkOnly?: boolean;
  /** 타일에 머리줄이 서 있다 — ⋯ 메뉴에 닿으니 "분할 · 분리 ▸" 를 우클릭에 두지 않는다 */
  headed?: boolean;
}

export interface SnippetSource {
  command: string;
  /** `false` = 커서 밑에 블록이 없어 마지막 끝난 명령으로 물러섰다 — 라벨이 다르다 */
  fromRow: boolean;
}

function flipRows(kind: PaneKind, ctx: PaneMenuCtx, tr: Tr): PaneMenuItem[] {
  if (ctx.flip === undefined || ctx.flip === "hidden") return [];
  const toChat = kind !== "chat";
  const reason = switchReasonKey(ctx.flip);
  return [
    {
      action: "flip",
      label: tr(toChat ? "pane.switch.toChat" : "pane.flip.toTerm"),
      icon: toChat ? "conversations" : "terminal",
      hint: ctx.flipHint || undefined,
      ...(reason ? { disabled: true, title: tr(reason) } : {}),
    },
  ];
}

function phoneRows(kind: PaneKind, ctx: PaneMenuCtx, tr: Tr): PaneMenuItem[] {
  const phone = ctx.phone;
  if (phone === undefined) return [];
  const rows: PaneMenuItem[] = [];
  if (kind === "local" || (kind === "chat" && !phone.remoteChat)) rows.push({ action: "files", label: tr("pane.header.folder.unknown"), icon: "folder" });
  if (kind === "local" || kind === "ssh" || kind === "chat") rows.push({ action: "branches", label: tr("pane.menu.branches"), icon: "git-branch" });
  return rows;
}

export function menuItemsFor(kind: PaneKind, ctx: PaneMenuCtx, tr: Tr): PaneMenuRow[] {
  const items: PaneMenuRow[] = [];
  // 원격 창의 새 창은 메인 PC 의 창이라 `open_tear_window` 를 `remote/deny.rs` 가 거절한다
  const detachable =
    kind !== "sftp" &&
    kind !== "start" &&
    ctx.borrowed !== true &&
    ctx.solo !== true &&
    ctx.remoteWindow !== true;
  // 어느 메뉴에서나 맨 첫 줄 — 도구 줄보다도 위다(폰 줄은 `solo` 라 함께 서지 않는다)
  if (ctx.solo !== true) {
    const split: PaneMenuItem[] = [
      { action: "split-row", label: tr("pane.menu.split_row"), icon: "split-h" },
      { action: "split-col", label: tr("pane.menu.split_col"), icon: "split-v" },
    ];
    if (detachable) split.push({ action: "detach", label: tr("pane.menu.detach"), icon: "window" });
    items.push(
      detachable
        ? flyoutRow("split", tr("pane.menu.splitDetach"), "layout", tr("pane.menu.splitDetach.title"), split)
        : flyoutRow("split", tr("pane.menu.split"), "layout", tr("pane.menu.split.title"), split),
    );
  }
  const lead: PaneMenuRow[] = [...flipRows(kind, ctx, tr), ...phoneRows(kind, ctx, tr), ...(ctx.tools ?? [])];
  const leadHead = lead[0];
  if (leadHead !== undefined) lead[0] = { ...leadHead, separator: true };
  items.push(...lead);

  const convo: PaneMenuItem[] = [];
  // 채팅 타일은 세션이 없어도 폴더(`pane.chat.cwd`)가 있다 — 목록의 기준 폴더는 `folder-conversations.svelte.ts` 의 `paneFolder`
  if (hasSession(kind) || kind === "chat") {
    convo.push({
      action: "folder-conversations",
      label: tr("pane.menu.folder_conversations"),
      icon: "conversations",
      hint: ctx.folderConvoHint || undefined,
    });
  }
  if (kind === "local" && ctx.albumHandoff === true) {
    convo.push({
      action: "album-handoff",
      label: tr("pane.menu.albumHandoff"),
      icon: "orchestra",
      title: tr("pane.menu.albumHandoff.title"),
    });
  }
  // 묶지 않고 바로 — 지난 대화는 자주 가는 길이라 하위 메뉴 한 단계를 줄인다. 줄은 종류로만 서서 자리가 흔들리지 않는다
  const convoHead = convo[0];
  if (convoHead !== undefined) {
    convo[0] = { ...convoHead, separator: true };
    items.push(...convo);
  }

  if (kind === "ssh") {
    const server: PaneMenuItem[] = [
      { action: "forward", label: tr("pane.menu.forward"), icon: "forward" },
      { action: "sftp", label: tr("pane.menu.sftp"), icon: "folder" },
      ...(ctx.remoteWindow ? [] : [{ action: "edit-remote" as const, label: tr("pane.menu.edit_remote"), icon: "edit" }]),
    ];
    // 머리줄의 tmux 칩이 주 입구지만 지우지 않는다 — `[app] tile_header` 로 머리줄을 끄면 여기가 유일한 길이다
    if (ctx.screenOnly) {
      server.push({
        action: "tmux-sessions",
        label: tr("pane.menu.tmux"),
        icon: "list",
        title: tr("pane.menu.tmux.title"),
      });
    }
    items.push(
      flyoutRow("server", tr("pane.menu.server"), "server", tr("pane.menu.server.title"), server),
    );
  }

  if (hasSession(kind)) {
    items.push(
      flyoutRow("output", tr("pane.menu.output"), "terminal", tr("pane.menu.output.title"), [
        {
          action: "copy-output",
          label: tr("pane.menu.copy_output"),
          icon: "copy",
          disabled: ctx.screenOnly || !ctx.hasOutput,
          title: ctx.screenOnly
            ? tr("pane.menu.copy_output.title.screen_only")
            : ctx.hasOutput
              ? tr("pane.menu.copy_output.title.ready")
              : tr("pane.menu.copy_output.title.empty"),
        },
        // tmux 타일에서도 스크롤백 저장은 살아 있다 — 버퍼는 간이 모드에도 있다(원격은 브라우저 다운로드)
        {
          action: "save-scrollback" as const,
          label: tr("pane.menu.save_scrollback"),
          icon: "file-down",
          disabled: !ctx.hasScrollback,
          title: ctx.hasScrollback
            ? tr("pane.menu.save_scrollback.title.ready")
            : tr("pane.menu.save_scrollback.title.empty"),
        },
        ...(ctx.remoteWindow
          ? []
          : [
              {
                action: "session-log" as const,
                label: tr("pane.menu.session_log"),
                icon: "file-text",
                disabled: !ctx.logging,
                title: ctx.logging
                  ? tr("pane.menu.session_log.title.on")
                  : tr("pane.menu.session_log.title.off"),
              },
            ]),
      ]),
    );
    if (kind === "ssh") {
      items.push({
        action: "ai-permission",
        separator: true,
        label: tr("pane.menu.aiperm"),
        icon: "shield-check",
        disabled: ctx.aiStage == null,
        title: ctx.aiStage == null
          ? tr("app.ai.adhoc")
          : tr("pane.menu.aiperm.title", { stage: tr(AI_STAGE_NAME[ctx.aiStage]) }),
      });
    }
    items.push(
      {
        action: "toggle-sync",
        separator: kind === "local",
        label: tr("pane.menu.sync"),
        icon: "keyboard",
        checkbox: true,
        checked: ctx.included,
        disabled: !ctx.syncOn,
        title: ctx.syncOn ? tr("pane.menu.sync.title.on") : tr("pane.menu.sync.title.off"),
      },
    );
  }

  if (kind === "query") {
    const db = ctx.dbAi ?? null;
    items.push({
      action: "ai-permission",
      separator: true,
      label: tr("pane.menu.aiperm"),
      icon: "shield-check",
      disabled: db === null,
      title:
        db === null
          ? tr("pane.menu.dbaiperm.missing")
          : db.broken
            ? tr("app.dbai.broken")
            : tr("pane.menu.dbaiperm.title", { stage: tr(DB_AI_NAME[db.level]) }),
    });
  }

  if (kind === "doc" || kind === "image") {
    const file: PaneMenuItem[] = (ctx.fileTools ?? []).map((x) => ({ ...x, separator: undefined }));
    if (ctx.docPath != null && ctx.docPath.path !== "") {
      file.push({
        action: "copy-path",
        label: tr("files.menu.copypath"),
        icon: "copy",
        title: docPathShown(ctx.docPath),
      });
    }
    const head = file[0];
    if (head !== undefined) file[0] = { ...head, separator: true };
    items.push(...file);
  }
  if (kind === "doc" && ctx.docNew != null) items.push(newDocItem(ctx.docNew, tr));

  items.push({
    action: "close",
    label: tr("pane.menu.close"),
    icon: "close",
    separator: true,
  });
  const first = items[0];
  if (first !== undefined && first.separator === true) items[0] = { ...first, separator: undefined };
  return items;
}

/**
 * 사이드 채팅에 묻는 줄이 서는 타일 — 터미널 메뉴와 손가락 선택의 띠(`term/TouchSelection.svelte`)가 이 판정 하나를 쓴다.
 * `sideChat` 은 이 창이 사이드 채팅을 쓰는가(`app/side-chat-ask.svelte.ts` `sideChatWindow` — 주 창 · 원격 창).
 */
export function asksSideChat(kind: PaneKind, sideChat: boolean | undefined): boolean {
  return sideChat === true && (kind === "local" || kind === "ssh");
}

/**
 * 헤더 ⋯ 메뉴와 한 정의다 — 머리줄을 끈 사람에게 타일 조작으로 가는 유일한 마우스 길이라 새 항목이 저절로 따라와야 한다.
 * 맨 위는 링크 · 편집 묶음 · 우클릭한 자리에 하는 일(고른 글자의 사이드 채팅 · "이 블록 ▸" · 끌어올린 "출력 ▸")이고,
 * 그 뒤가 ⋯ 의 나머지다(같은 대상엔 같은 명령 — "서버 ▸" 도). 머리줄이 없는 타일에서만 "분할 · 분리 ▸" 를 맨 위에 얹는다.
 * 쓸 수 없는 줄을 숨기는 것은 부르는 쪽(`hideUnavailable`)이다 — ⋯ 는 흐린 줄로 있다는 것 · 까닭을 알린다.
 */
export function terminalMenuItems(kind: PaneKind, ctx: TermMenuCtx, tr: Tr): PaneMenuRow[] {
  const links = linkRows(ctx, tr);
  if (ctx.linkOnly === true && links.length > 0) return links;
  const items: PaneMenuRow[] = [];
  const rest = menuItemsFor(kind, ctx, tr);
  const split = rest.find((row) => rowId(row) === "split");
  if (split && ctx.headed !== true) items.push({ ...split, separator: undefined });
  for (const [i, row] of links.entries()) items.push(i === 0 && items.length > 0 ? { ...row, separator: true } : row);

  // 편집 묶음 — 채팅 본문에 없는 것(붙여넣을 자리 · 지울 화면)을 뺀다
  const edit: PaneMenuItem[] = [];
  if (ctx.hasSelection) edit.push({ action: "copy", label: tr("pane.menu.copy"), icon: "copy" });
  if (!ctx.convo) edit.push({ action: "paste", label: tr("pane.menu.paste"), icon: "paste" });
  edit.push({ action: "select-all", label: tr("pane.menu.select_all"), icon: "select-all" });
  if (!ctx.convo) {
    edit.push({ action: "clear-screen", label: tr("pane.menu.clear"), icon: "erase", title: tr("pane.menu.clear.title") });
  }
  if (edit.length > 0 && items.length > 0) edit[0] = { ...edit[0], separator: true };
  items.push(...edit);

  const sideChat = asksSideChat(kind, ctx.sideChat);
  const at = items.length;

  // 고른 글자에 하는 일이라 "이 블록 ▸" 에 넣지 않는다
  if (sideChat && ctx.hasSelection) {
    items.push({
      action: "ask-side-chat",
      label: tr("pane.menu.askSideChat"),
      icon: "chat",
      title: tr("pane.menu.askSideChat.selection"),
    });
  }

  // 블록이 없으면(셸 통합 없음 · tmux 간이 모드) 넘길 것이 영영 없어 흐리게가 아니라 아예 없다.
  // `askBlock` · `snippet` 은 `block-target.ts` 의 같은 판정에서 나와 함께 있고 `fromRow` 도 같다
  const block: { item: PaneMenuItem; short: string }[] = [];
  if (!ctx.screenOnly && ctx.askBlock) {
    block.push({
      item: {
        action: "ask-ai",
        label: ctx.askBlock.fromRow ? tr("pane.menu.askai.row") : tr("pane.menu.askai.last"),
        icon: "ai",
        title: tr("pane.menu.askai.title"),
        hint: ctx.askHint || undefined,
      },
      short: tr("pane.menu.askai.short"),
    });
    if (sideChat && !ctx.hasSelection) {
      const label = tr("pane.menu.askSideChat");
      block.push({
        item: { action: "ask-side-chat", label, icon: "chat", title: tr("pane.menu.askSideChat.block") },
        short: label,
      });
    }
  }
  if (!ctx.screenOnly && ctx.snippet !== null) {
    block.push({
      item: {
        action: "save-snippet",
        label: ctx.snippet.fromRow
          ? tr("pane.menu.snippet.row", { name: snippetSaveLabel(ctx.snippet.command) })
          : tr("pane.menu.snippet.last"),
        icon: "bookmark",
        title: ctx.snippet.fromRow
          ? tr("pane.menu.snippet.row.title")
          : tr("pane.menu.snippet.last.title"),
      },
      short: tr("pane.menu.snippet.short"),
    });
  }
  if (block.length >= 2) {
    const fromRow = (ctx.askBlock ?? ctx.snippet)?.fromRow !== false;
    items.push({
      ...flyoutRow(
        "block",
        tr(fromRow ? "pane.menu.block.row" : "pane.menu.block.last"),
        "command",
        tr("pane.menu.block.title"),
        block.map((b) => ({ ...b.item, label: b.short })),
      ),
      separator: undefined,
    });
  } else if (block[0] !== undefined) {
    items.push(block[0].item);
  }

  const output = rest.find((row) => rowId(row) === "output");
  if (output) items.push({ ...output, separator: undefined });
  // 이 묶음의 선은 첫 줄 하나만 인다
  const head = items[at];
  if (head !== undefined) items[at] = { ...head, separator: at > 0 || undefined };

  const tail = dropRows(rest, ["split", "output"]);
  for (const [i, item] of tail.entries()) {
    items.push(i === 0 ? { ...item, separator: items.length > 0 } : item);
  }
  return items;
}

function linkRows(ctx: TermMenuCtx, tr: Tr): PaneMenuItem[] {
  if (ctx.link === null) return [];
  const to = ctx.linkTo ?? null;
  const rows: PaneMenuItem[] = [{ action: "open-link", label: tr("pane.menu.open_link"), icon: linkIcon(to), title: ctx.link }];
  if (to !== null) rows.push(otherLinkItem("open-link-other", to, ctx.link, tr));
  if (ctx.linkExternal) rows.push({ action: "open-link-external", label: tr("files.menu.openexternal"), icon: "external", title: ctx.link });
  rows.push({ action: "copy-link", label: tr("pane.menu.copy_link"), icon: "copy", title: ctx.link });
  return rows;
}

/**
 * 우클릭 메뉴(머리줄 · 본문)는 쓸 수 없는 줄을 숨긴다 — 커서 자리에서 짧게. ⋯ 단추는 그대로 흐린 줄 · 까닭을 보인다.
 * 묶음은 안을 거르고 비면 묶음째 뺀다. 빠진 줄의 구분선은 다음 줄이 잇는다.
 */
export function hideUnavailable(rows: readonly PaneMenuRow[]): PaneMenuRow[] {
  const out: PaneMenuRow[] = [];
  let carried = false;
  for (const row of rows) {
    let keep: PaneMenuRow | null = row;
    if (isGroup(row)) {
      const children = row.children.filter((c) => c.disabled !== true);
      keep = row.disabled === true || children.length === 0 ? null : { ...row, children };
    } else if (row.disabled === true) {
      keep = null;
    }
    if (keep === null) {
      carried ||= row.separator === true;
      continue;
    }
    out.push(carried && keep.separator !== true ? { ...keep, separator: true } : keep);
    carried = false;
  }
  const first = out[0];
  if (first !== undefined && first.separator === true) out[0] = { ...first, separator: undefined };
  return out;
}

/** 빼는 줄이 들고 있던 구분선은 다음 줄에 넘긴다 — 구분선은 묶음의 경계다 */
function dropRows(
  rows: readonly PaneMenuRow[],
  ids: readonly (PaneMenuAction | PaneFlyoutId)[],
): PaneMenuRow[] {
  const out: PaneMenuRow[] = [];
  let carried = false;
  for (const row of rows) {
    if (ids.includes(rowId(row))) {
      carried ||= row.separator === true;
      continue;
    }
    out.push(carried && row.separator !== true ? { ...row, separator: true } : row);
    carried = false;
  }
  return out;
}
