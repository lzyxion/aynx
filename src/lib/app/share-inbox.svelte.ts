/**
 * 공유 받기 — 기기 껍데기 앱이 쥔 [공유](글 · 파일)를 원격 창이 끌어와 시트(`ShareSheet.svelte`)로 보인다.
 * 다른 앱이 보낸 믿을 수 없는 입력이다 — 사람이 시트에서 넣을 곳을 눌러야만 들어가고, 입력 칸에 넣기만 한다(Enter · 전송 없음).
 * 터미널에는 정화를 거치는 `insertText` · `insertCode` 로만 넣는다(`sendText` 금지). 링크도 글로만 넣는다(브라우저 타일을 열지 않는다).
 * 가림막이 서 있는 동안은 시트를 띄우지 않는다. 시트를 닫으면 그 공유는 버린다(같은 sid 를 다시 열 길이 없다).
 */

import { t } from "$lib/i18n/i18n.svelte.js";
import { toast } from "$lib/toast.svelte.js";
import {
  DEVICE_SHARE_EVENT,
  doneDeviceShare,
  peekDeviceShare,
  readDeviceShareFile,
  type DeviceShare,
} from "$lib/browser/device-share";
import { shareAttachProblem, shareRows, shareStep, type ShareForm, type ShareRow, type ShareTile } from "$lib/share-inbox";
import { listPanes, type PaneSpec } from "$lib/session";
import { termActionsOf } from "$lib/term-actions";
import { composerFillOf } from "$lib/chat-tile/composer-text";
import { COMPOSER_ATTACH_MAX, SIDE_CHAT_ATTACH_MAX_BYTES } from "$lib/pane/composer-attachments";
import { composerAttachmentsOf } from "$lib/pane/composer-attachments.svelte.js";
import { tileLabel } from "$lib/mobile/labels";
import { isRemote } from "$lib/app/window.svelte.js";
import { veilVisible } from "$lib/app/veil.svelte.js";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { closeMobileOverlay, mobileOverlay, openMobileShare } from "$lib/app/mobile-sheets.svelte.js";
import { findPaneAnywhere, focusedPane, focusTile, residentWindowTabs, tabOfPane } from "$lib/app/tabs.svelte.js";
import { sessionOf } from "$lib/app/sessions.svelte.js";
import { displayName, displayTabTitle } from "$lib/app/titles.svelte.js";
import { mirrorViewOf } from "$lib/app/mirror.svelte.js";
import { glowTile } from "$lib/app/tile-glow.svelte.js";
import { askTiles } from "$lib/app/ask-ai.svelte.js";
import { shellTiles } from "$lib/app/code-to-term.svelte.js";
import { retryUntilViewerBack } from "$lib/app/viewer-wait";
import { attachChatTileFiles } from "$lib/app/chat-tile-attach";
import { attachFilesToAgentTile } from "$lib/app/transfer.svelte.js";
import { attachSideChatFiles, sideChatAttachKey } from "$lib/app/side-chat-attach";
import { ensureSideChat, openSideChatHere } from "$lib/app/side-chat-ask.svelte.js";
import { fillSideChatComposer } from "$lib/app/side-chat-live.svelte.js";
import { currentSideChat } from "$lib/app/side-chats.svelte.js";

export interface ShareProgress {
  /** 읽는 파일 번호(1부터) · 0 = 옮기거나 넣는 중 */
  i: number;
  n: number;
  /** 지금 파일의 읽은 몫(0~100) */
  pct: number;
}

export interface ShareSheetRow {
  key: string;
  row: ShareRow;
  name: string;
  sub: string;
  pane: PaneSpec | null;
}

let open = $state<{ share: DeviceShare; onPhone: boolean } | null>(null);
/** 사람 앞에 한 번 섰다(폰이면 덮개 칸까지 잡았다) — 가림막이 걷히기를 기다리는 동안은 거짓 */
let presented = $state(false);
let busy = $state<ShareProgress | null>(null);
let error = $state<string | null>(null);

const handled = new Set<number>();
/** 지금 공유에서 이미 읽은 파일 — 다른 곳을 다시 고르면 다시 읽지 않는다 */
const read = new Map<number, File>();
let started = false;
let peeking = false;
let peekAgain = false;

export function shareSheetOpen(): DeviceShare | null {
  return open?.share ?? null;
}

export function shareSheetVisible(): boolean {
  if (!open || !presented || veilVisible()) return false;
  return !open.onPhone || mobileOverlay() === "share";
}

export function shareSheetOnPhone(): boolean {
  return open?.onPhone ?? false;
}

export function shareBusy(): ShareProgress | null {
  return busy;
}

export function shareError(): string | null {
  return error;
}

// ── 끌어오기 ──

/** 부팅이 끝난 뒤 한 번 — 원격 창만. 이음매가 없으면(브라우저) peek 이 늘 `null` 이라 아무 일도 없다 */
export function startDeviceShare(): void {
  if (!isRemote || started) return;
  started = true;
  window.addEventListener(DEVICE_SHARE_EVENT, () => void peekShare());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void peekShare();
  });
  $effect.root(() => {
    // 가림막이 걷힌 뒤에 띄운다
    $effect(() => {
      if (!open || presented || veilVisible()) return;
      present();
    });
    // 폰의 '뒤로' · 다른 덮개가 칸을 가져가면 닫힌 것 — 닫기는 버리기다(넣는 중에는 기다린다)
    $effect(() => {
      if (!open?.onPhone || !presented || busy !== null || mobileOverlay() === "share") return;
      discardShare();
    });
  });
  void peekShare();
}

function present(): void {
  if (!open) return;
  open.onPhone = mobileLayout();
  presented = true;
  if (open.onPhone) openMobileShare();
}

/** 묻는 사이 온 귀띔은 버리지 않고 끝난 뒤 한 번 더 묻는다 */
async function peekShare(): Promise<void> {
  if (!started) return;
  if (peeking) {
    peekAgain = true;
    return;
  }
  peeking = true;
  try {
    const got = await peekDeviceShare();
    const step = shareStep({ got, shownSid: open?.share.sid ?? null, handled, busy: busy !== null });
    if (step === "ignore" || !got) return;
    if (step === "discard") {
      handled.add(got.sid);
      doneDeviceShare(got.sid);
      return;
    }
    // 띄운 것과 다른 새 공유 — 앱이 이미 새것으로 바꿨다. 옛것은 끝낸다
    if (open) finish(open.share.sid, false);
    read.clear();
    error = null;
    presented = false;
    open = { share: got, onPhone: false };
  } finally {
    peeking = false;
    if (peekAgain) {
      peekAgain = false;
      void peekShare();
    }
  }
}

function finish(sid: number, again: boolean): void {
  handled.add(sid);
  doneDeviceShare(sid);
  const phone = open?.onPhone ?? false;
  open = null;
  presented = false;
  busy = null;
  error = null;
  read.clear();
  if (phone && mobileOverlay() === "share") closeMobileOverlay();
  // 넣는 사이 새 공유가 왔을 수 있다
  if (again) void peekShare();
}

/** [버리기] · 시트 바깥 · Esc · '뒤로' — 넣는 중에는 받지 않는다 */
export function discardShare(): void {
  if (!open || busy) return;
  finish(open.share.sid, true);
}

// ── 넣을 곳 ──

function formOf(pane: PaneSpec, ai: ReadonlySet<string>, shells: ReadonlySet<string>): ShareForm | null {
  if (pane.kind === "chat") return ai.has(pane.id) ? "chat" : null;
  if (ai.has(pane.id)) return "agent";
  if (shells.has(pane.id)) return "shell";
  return null;
}

function candidateTiles(): ShareTile[] {
  const ai = new Set(askTiles().map((x) => x.paneId));
  const shells = new Set(shellTiles().map((x) => x.paneId));
  const out: ShareTile[] = [];
  for (const tab of residentWindowTabs()) {
    for (const pane of listPanes(tab.root)) {
      const form = formOf(pane, ai, shells);
      if (form) out.push({ paneId: pane.id, tabId: tab.id, form });
    }
  }
  return out;
}

export function shareSheetRows(): ShareSheetRow[] {
  const share = open?.share;
  if (!share) return [];
  const rows = shareRows({
    tiles: candidateTiles(),
    focusedId: focusedPane()?.id ?? null,
    hasText: share.text !== null,
    hasFiles: share.files.length > 0,
  });
  return rows.map((row) => {
    if (row.kind === "sideChat") {
      const chat = currentSideChat();
      return {
        key: "side-chat",
        row,
        name: chat ? chat.title || t("app.chatDock.untitled") : t("app.share.newChat"),
        sub: t("app.share.sideChat"),
        pane: null,
      };
    }
    const pane = findPaneAnywhere(row.tile.paneId);
    const tab = tabOfPane(row.tile.paneId);
    return {
      key: row.tile.paneId,
      row,
      name: pane ? tileLabel(displayName(pane), mirrorViewOf(pane.id)) : row.tile.paneId,
      sub: row.current ? t("app.share.current") : tab ? displayTabTitle(tab) : "",
      pane,
    };
  });
}

// ── 넣기 ──

type Outcome = { ok: true } | { ok: false; reason: string };
const fail = (reason: string): Outcome => ({ ok: false, reason });

/** 사람이 시트에서 줄을 누른 그 자리에서만 부른다 */
export function pickShareRow(row: ShareRow): void {
  const o = open;
  if (!o || busy) return;
  error = null;
  busy = { i: 0, n: 0, pct: 0 };
  const sid = o.share.sid;
  void (row.kind === "sideChat" ? toSideChat(o.share) : toTile(o.share, row.tile)).then(
    (r) => settle(sid, r),
    (e) => settle(sid, fail(t("app.share.fail.other", { reason: e instanceof Error ? e.message : String(e) }))),
  );
}

function settle(sid: number, r: Outcome): void {
  if (open?.share.sid !== sid) return;
  if (r.ok) {
    toast.info(t("app.share.put"));
    finish(sid, true);
    return;
  }
  error = r.reason;
  // 사이드 채팅을 연 뒤 실패했으면 폰 덮개 칸이 채팅으로 넘어가 있다 — 시트를 다시 세워 다른 곳을 고르게 한다
  if (open.onPhone && mobileOverlay() !== "share") openMobileShare();
  busy = null;
  // 넣는 사이 앱이 새 공유로 바꿨으면 옛 sid 읽기가 실패한다 — 넣는 중에 거른 새 공유를 다시 묻는다
  void peekShare();
}

async function readFiles(share: DeviceShare): Promise<File[] | Outcome> {
  const n = share.files.length;
  for (let i = 0; i < n; i++) {
    if (read.has(i)) continue;
    const size = share.files[i].size;
    busy = { i: i + 1, n, pct: 0 };
    try {
      const file = await readDeviceShareFile(share.sid, i, (loaded) => {
        if (busy && busy.i === i + 1) busy.pct = size > 0 ? Math.min(100, Math.round((loaded / size) * 100)) : 0;
      });
      read.set(i, file);
    } catch {
      return fail(t("app.share.fail.read", { name: share.files[i].name }));
    }
  }
  busy = { i: 0, n: 0, pct: 0 };
  return share.files.map((_, i) => read.get(i)!);
}

/** 채팅 입력 칸의 첨부 상한 — 넣기 전에 본다(넘으면 아무것도 붙이지 않는다) */
function attachProblem(share: DeviceShare, key: string | null): Outcome | null {
  const existing = key === null ? 0 : composerAttachmentsOf(key).length;
  const p = shareAttachProblem(share.files, existing, COMPOSER_ATTACH_MAX, SIDE_CHAT_ATTACH_MAX_BYTES);
  if (!p) return null;
  return fail(p.kind === "tooMany" ? t("pane.flip.composer.tooMany", { n: p.max }) : t("pane.flip.composer.fileTooBig", { name: p.name }));
}

function tileName(paneId: string): string {
  const pane = findPaneAnywhere(paneId);
  return pane ? tileLabel(displayName(pane), mirrorViewOf(pane.id)) : "";
}

async function toTile(share: DeviceShare, tile: ShareTile): Promise<Outcome> {
  const gone = fail(t("app.share.fail.gone"));
  const pane = findPaneAnywhere(tile.paneId);
  if (!pane) return gone;
  const name = tileName(tile.paneId);
  if (tile.form === "chat") {
    if (!composerFillOf(tile.paneId)) return gone;
    const problem = attachProblem(share, tile.paneId);
    if (problem) return problem;
    focusTile(tabOfPane(tile.paneId)?.id ?? tile.tabId, tile.paneId);
    const files = await readFiles(share);
    if (!Array.isArray(files)) return files;
    const fill = composerFillOf(tile.paneId);
    if (!fill) return gone;
    if (files.length > 0 && !(await attachChatTileFiles(tile.paneId, files))) return fail(t("app.share.fail.attach"));
    if (share.text !== null) fill.fill(share.text);
    arrive(tile.paneId, () => composerFillOf(tile.paneId)?.focus());
    return { ok: true };
  }

  if (!termActionsOf(tile.paneId)) return gone;
  // 폰은 숨은 타일의 시청자를 떼어 둔다 — 그 타일로 옮기고 다시 붙을 때까지 기다린다
  const ready =
    sessionOf(tile.paneId) !== null
      ? "ok"
      : await retryUntilViewerBack(tile.tabId, tile.paneId, () => {
          if (!termActionsOf(tile.paneId) || !findPaneAnywhere(tile.paneId)) return "gone" as const;
          return sessionOf(tile.paneId) === null ? "closed" : "ok";
        });
  if (ready === "gone") return gone;
  if (ready === "closed") return fail(t("app.share.fail.closed", { name }));
  focusTile(tabOfPane(tile.paneId)?.id ?? tile.tabId, tile.paneId);
  const api = termActionsOf(tile.paneId);
  if (!api) return gone;

  if (tile.form === "shell") {
    // 파일이 있으면 셸 타일은 후보에 없다
    const r = api.insertCode(share.text ?? "");
    if (r === "multiline") return fail(t("app.share.fail.multiline", { name }));
    if (r === "empty") return fail(t("app.share.fail.empty"));
    if (r === "closed") return fail(t("app.share.fail.closed", { name }));
    arrive(tile.paneId, () => termActionsOf(tile.paneId)?.focus());
    return { ok: true };
  }

  // 괄호 붙여넣기가 꺼진 AI 타일은 여러 줄이 줄마다 보내진다 — 글 · 파일 경로 모두 넣지 않는다.
  // 다시 붙은 시청자는 화면을 다시 받는 동안 모드가 잠깐 꺼져 보인다 — 잠깐 기다린 뒤 판정한다
  if (!(await bracketedSoon(tile.paneId))) return fail(t("app.share.fail.bracketed", { name }));
  const files = await readFiles(share);
  if (!Array.isArray(files)) return files;
  if (files.length > 0 && !(await attachFilesToAgentTile(tile.tabId, tile.paneId, files))) return fail(t("app.share.fail.attach"));
  if (share.text !== null) {
    const r = termActionsOf(tile.paneId)?.insertText(share.text) ?? "closed";
    if (r === "no-bracketed") return fail(t("app.share.fail.bracketed", { name }));
    if (r === "closed") return fail(t("app.share.fail.closed", { name }));
  }
  arrive(tile.paneId, () => termActionsOf(tile.paneId)?.focus());
  return { ok: true };
}

const BRACKETED_GRACE_MS = 2000;

async function bracketedSoon(paneId: string): Promise<boolean> {
  const started = Date.now();
  for (;;) {
    if (termActionsOf(paneId)?.bracketedPaste()) return true;
    if (Date.now() - started >= BRACKETED_GRACE_MS) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** 탭이 바뀌었으면 받는 칸은 다음 프레임에야 보인다 — 숨은 칸은 포커스를 받지 않는다 */
function arrive(paneId: string, focus: () => void): void {
  glowTile(paneId, "accent");
  requestAnimationFrame(() => requestAnimationFrame(focus));
}

async function toSideChat(share: DeviceShare): Promise<Outcome> {
  const now = currentSideChat();
  const early = attachProblem(share, now ? sideChatAttachKey(now.id) : null);
  if (early) return early;
  let id: string | null;
  try {
    id = await ensureSideChat();
  } catch {
    id = null;
  }
  if (!id) return fail(t("app.chatDock.noCli"));
  // 파일을 다 읽은 뒤에 연다 — 폰은 채팅 덮개가 시트 자리를 가져간다
  const files = await readFiles(share);
  if (!Array.isArray(files)) return files;
  const problem = attachProblem(share, sideChatAttachKey(id));
  if (problem) return problem;
  openSideChatHere();
  if (share.text !== null) fillSideChatComposer(id, share.text);
  if (files.length > 0 && !(await attachSideChatFiles(id, files))) return fail(t("app.share.fail.attach"));
  return { ok: true };
}
