import { t } from "$lib/i18n/i18n.svelte.js";
import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { removeRoom } from "$lib/app/side-chat-rooms.svelte.js";
import { currentWorkspaceTabs, focusedPane, focusTile, residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { displayName } from "$lib/app/titles.svelte.js";
import { isRemote } from "$lib/ipc";
import { listPanes } from "$lib/session";
import { linkableRoomTiles, type LinkedTileKind, type Room } from "$lib/side-chat-room";
import { mobileLayout } from "$lib/app/mobile.svelte.js";
import { closeMobileOverlay } from "$lib/app/mobile-sheets.svelte.js";
import { codeToTerminal } from "$lib/app/code-to-term.svelte.js";
import { openSettingsAt } from "$lib/app/overlays.svelte.js";

export async function confirmRemove(room: Room) {
  if (await askConfirm(t("app.talk.delete", { title: room.title }), {
    kind: "warning", danger: true, okLabel: t("app.chatDock.delete"),
  })) await removeRoom(room.id);
}

export function openCharacters() {
  openSettingsAt("personas");
}

export function tileCount(n: number) {
  return n === 1 ? t("app.talk.oneTile") : t("app.talk.tiles", { n });
}

export function roomTilesHere() {
  const tabs = isRemote ? currentWorkspaceTabs() : residentWindowTabs();
  const index = new Map(tabs.flatMap(tab => listPanes(tab.root).map(pane => [pane.id, { tab, pane }] as const)));
  const panes = [...index.values()].map(v => v.pane);
  return linkableRoomTiles(panes, focusedPane()?.id ?? null).map(tile => {
    const { tab, pane } = index.get(tile.paneId)!;
    return { ...tile, tabId: tab.id, name: displayName(pane).slice(0, 256) };
  });
}

export function tileTarget(tileId: string, kind: LinkedTileKind) {
  return roomTilesHere().find(v => v.tileId === tileId && v.kind === kind);
}

export function revealTile(target: { tabId: string; paneId: string }) {
  if (mobileLayout()) closeMobileOverlay();
  focusTile(target.tabId, target.paneId);
}

export function insertCode(code: string, button: HTMLElement) {
  const r = button.getBoundingClientRect();
  codeToTerminal(null, code, { x: r.right, y: r.bottom + 4, align: "right" }, button, mobileLayout() ? closeMobileOverlay : undefined);
}
