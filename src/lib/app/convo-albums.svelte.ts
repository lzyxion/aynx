// 지난 대화의 앨범 줄 — 표식 재료를 모으고, 줄을 열면 그 대화 + 오른쪽 진행 칸을 세운다(앨범이 돌면 프로듀서에 다시 붙는다).
// 새 채팅 · 새 턴을 서버에 만들지 않는다. 돌고 있는데 붙을 프로듀서가 없으면 진행 칸만 연다(이어받기는 칸의 멈춤 띠).
import type { AgentConversation, ConversationList } from "$lib/agent-sessions";
import { albumConvos, type AlbumConvos, type AlbumRow, type TileAlbumConvs } from "$lib/orchestration/convo-albums";
import { albumLive } from "$lib/orchestration/model/library";
import { runSnapshot } from "$lib/orchestration/api";
import { producerChatStatus } from "$lib/orchestration/producer-api";
import { producerCliOf } from "$lib/orchestration/config";
import { backPick } from "$lib/orchestration/orch-tab";
import { listPanes, newChatTilePane, newProducerPane, newRunPane, type ChatTileSpec, type PaneSpec } from "$lib/session";
import type { AlbumSegment } from "$lib/session/spec";
import { isRemote } from "$lib/ipc";
import { t } from "$lib/i18n/i18n.svelte.js";
import { showNotice } from "./notice";
import { runSummaries, runSummaryOf } from "./orch-pulse.svelte.js";
import { findPaneAnywhere, focusTile, openInNewTab, openPaneBeside, replaceTile, residentWindowTabs, tabOfPane } from "./tabs.svelte.js";
import {
  conversationKeep,
  conversationOpenOtherWindow,
  forkChatTile,
  goToOpenConversation,
  linkedTile,
  openConversationInChat,
  resumeChatTile,
  resumeProducerChat,
} from "./agent-sessions.svelte.js";
import { openAlbum, openAlbumPane } from "./album-tile.svelte.js";

function tileAlbumConvs(): TileAlbumConvs[] {
  const out: TileAlbumConvs[] = [];
  for (const tab of residentWindowTabs()) {
    for (const p of listPanes(tab.root)) {
      if (p.kind === "producer" && p.producer) out.push({ conv: p.producer.conv ?? null, runId: p.producer.runId ?? null, segments: p.producer.albums ?? [] });
      else if (p.kind === "chat" && p.chat && !p.chat.host) out.push({ conv: p.chat.conv ?? null, runId: null, segments: p.chat.albums ?? [] });
    }
  }
  return out;
}

/** 로컬 목록에만 — 원격 호스트의 대화 목록에는 앨범이 없다 */
export function albumConvosOf(list: ConversationList | null): AlbumConvos {
  return albumConvos(list, runSummaries(), tileAlbumConvs());
}

/** 새 탭 · 그 타일 옆 · 그 자리(시작 타일) */
export type AlbumRowPlace = { how: "tab" } | { how: "beside" | "replace"; at: { tabId: string; paneId: string } };

function place(pane: PaneSpec, runId: string, where: AlbumRowPlace): void {
  let ok = false;
  if (where.how === "replace") ok = replaceTile(where.at.tabId, where.at.paneId, pane);
  else if (where.how === "beside") ok = openPaneBeside(where.at.tabId, where.at.paneId, pane, "row");
  if (!ok) openInNewTab(pane);
  const tab = tabOfPane(pane.id);
  if (!tab) return;
  openPaneBeside(tab.id, pane.id, newRunPane(runId), "row", false);
  focusTile(tab.id, pane.id);
}

/** 이미 열린 대화 — 그 타일로 가고, 진행 칸이 없으면 옆에 세운다 */
function goToOpen(s: AgentConversation, runId: string): boolean {
  const at = linkedTile(s.agent, s.id);
  if (!at) return conversationOpenOtherWindow(s) !== null && goToOpenConversation(s);
  const pane = findPaneAnywhere(at.paneId);
  if (pane && (pane.kind === "producer" || pane.kind === "chat")) openAlbumPane(at.paneId, runId, false);
  focusTile(at.tabId, at.paneId);
  return true;
}

function producerLeafOfChat(chat: string): { tabId: string; paneId: string } | null {
  for (const tab of residentWindowTabs()) {
    const p = listPanes(tab.root).find((x) => x.kind === "producer" && x.producer?.chatId === chat);
    if (p) return { tabId: tab.id, paneId: p.id };
  }
  return null;
}

/** 줄을 연다 — 원격 창은 붙기 · 열기를 메인 PC 창에 맡긴다(돌면 진행 칸 · 끝났으면 보통 채팅 재개) */
export async function openAlbumRow(s: AgentConversation, row: AlbumRow, where: AlbumRowPlace = { how: "tab" }): Promise<void> {
  if (goToOpen(s, row.runId)) return;
  const run = (await runSnapshot().catch(() => null))?.find((r) => r.runId === row.runId) ?? runSummaryOf(row.runId);
  if (run && albumLive(run)) {
    const chat = run.coordinatorChat;
    const leaf = chat ? producerLeafOfChat(chat) : null;
    if (leaf) {
      openAlbumPane(leaf.paneId, row.runId, false);
      focusTile(leaf.tabId, leaf.paneId);
      return;
    }
    if (chat && !isRemote) {
      const status = await producerChatStatus(chat).catch(() => null);
      if (status?.open) {
        const snap = status.snapshot;
        const conv = snap.conversationId ?? undefined;
        place(newProducerPane({ chatId: chat, cli: snap.cli, model: snap.model, effort: snap.effort ?? "", studio: snap.repo, opened: true, runId: row.runId, ...(conv ? { conv } : {}) }), row.runId, where);
        return;
      }
    }
    openAlbum(row.runId);
    return;
  }
  if (isRemote) {
    void openConversationInChat(s, where.how === "tab" ? undefined : where.at, where.how);
    return;
  }
  try {
    const cli = producerCliOf(s.agent);
    const keep = backPick({ model: s.model ?? "", effort: "" }, cli);
    let spec: ChatTileSpec;
    if (row.producer && cli === "agy") spec = await forkChatTile("agy", s.id, row.repo || null, keep);
    else if (row.producer) spec = await resumeProducerChat(cli as "claude" | "codex", s.id, row.repo, keep);
    else spec = await resumeChatTile(s.agent as ChatTileSpec["cli"], s.id, conversationKeep(s));
    // 그 구간을 프로듀서 꼴로 그리고, 이 타일이 이 앨범을 잇는다고 목록이 알게 — 프로듀서 대화를 모르면 싣지 않는다
    const producerConv = row.producer ? s.id.toLowerCase() : (run?.producerConvs ?? []).at(-1);
    const producerChat = run?.producers.at(-1);
    const seg: AlbumSegment[] = producerConv && producerChat ? [{ runId: row.runId, chat: producerChat, conv: producerConv, ...(run ? { from: run.createdAt, until: run.updatedAt } : {}) }] : [];
    place(newChatTilePane({ ...spec, ...(seg.length > 0 ? { albums: seg } : {}) }), row.runId, where);
  } catch (e) {
    showNotice(t("orch.inTile.afterAlbum.failed", { detail: String(e) }));
  }
}
