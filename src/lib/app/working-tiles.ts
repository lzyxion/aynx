import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";
import { chatTileBusy, chatTileKeeps } from "$lib/app/chat-tile-busy";

/**
 * 닫으면 멈추는 일을 하는 타일(`tileWorking`)의 물음 — 타일 · 탭 묶음 · 보조 창 · 워크스페이스 지우기 · 원격 창 닫기가 모두 여기를 지난다.
 * 판정 재료(에이전트 · 셸 상태)는 부팅이 단다(`setTileWorkProbe`) — `app/agent-status` 를 여기서 부르면 tabs 와 순환이 된다.
 */

let probe: (paneId: string) => boolean = chatTileBusy;

export function setTileWorkProbe(fn: (paneId: string) => boolean): void {
  probe = fn;
}

export function workingTiles(paneIds: readonly string[]): string[] {
  return [...new Set(paneIds)].filter((id) => probe(id));
}

/** 종류가 섞여도 한 번만 묻는다. 일하는 것이 없으면 묻지 않고 `true` · 대화를 못 띄우면 닫지 않는다(`confirmDbTxClose` 와 같은 규칙) */
export async function confirmWorkingClose(paneIds: readonly string[], nameOf: (paneId: string) => string): Promise<boolean> {
  const ids = workingTiles(paneIds);
  if (ids.length === 0) return true;
  const one = ids.length === 1;
  const names = ids.map(nameOf).filter((n) => n !== "");
  // 모두 원격 채팅 타일의 턴이면 멈추지 않는다 — 원격에서 이어 가고 다시 열면 붙는다
  const remote = ids.every((id) => chatTileKeeps(id));
  const head = one
    ? t(remote ? "pane.closeWorking.remoteBody" : "pane.closeWorking.body")
    : t(remote ? "pane.closeWorkingMany.remoteBody" : "pane.closeWorkingMany.body", { count: ids.length });
  const body = [head, "", ...names.map((n) => `· ${n}`)].join("\n").trimEnd();
  try {
    return await askConfirm(body, {
      title: t(one ? "pane.closeWorking.title" : "pane.closeWorkingMany.title"),
      kind: "warning",
      okLabel: t("pane.closeWorking.ok"),
    });
  } catch {
    return false;
  }
}
