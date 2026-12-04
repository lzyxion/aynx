import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";

/**
 * 데이터 탭에 모아 두고 아직 [적용] 하지 않은 셀 변경이 있는 쿼리 타일 — 타일 · 탭 · 창을 닫기 전에 묻는다. 모은 변경은 화면에만 있어
 * 닫으면 사라진다. 적용은 그 데이터 탭에서 한다(여기서는 버리고 닫기 · 취소만 — 타일 안의 탭 닫기 · 쪽 넘김은 `DataTab.settle` 이 적용까지 묻는다).
 */
const pending = new Map<string, number>();

/** `0` · `null` = 없음(지운다) */
export function noteDbEdits(paneId: string, cells: number | null): void {
  if (!cells) pending.delete(paneId);
  else pending.set(paneId, cells);
}

export function hasDbEdits(paneId: string): boolean {
  return pending.has(paneId);
}

export function dbEditPanes(paneIds: readonly string[]): string[] {
  return [...new Set(paneIds)].filter((id) => pending.has(id));
}

/** 대화를 못 띄우면 닫지 않는다 — 묻지 못한 채 변경을 버리지 않는다 */
export async function confirmDbEditsClose(paneIds: readonly string[], nameOf: (paneId: string) => string): Promise<boolean> {
  const ids = dbEditPanes(paneIds);
  if (ids.length === 0) return true;
  const cells = ids.reduce((n, id) => n + (pending.get(id) ?? 0), 0);
  const names = ids.map(nameOf).filter((n) => n !== "");
  const body = [t("app.dbEdits.close.body", { cells }), "", ...names.map((n) => `· ${n}`)].join("\n").trimEnd();
  try {
    return await askConfirm(body, {
      title: t("app.dbEdits.close.title"),
      kind: "warning",
      okLabel: t("app.dbEdits.close.ok"),
      cancelLabel: t("app.dbEdits.close.cancel"),
      danger: true,
    });
  } catch {
    showNotice(t("app.dbEdits.close.noDialog"));
    return false;
  }
}
