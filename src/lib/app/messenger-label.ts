import { t } from "$lib/i18n/i18n.svelte.js";
import { paneName, type PaneSpec } from "$lib/session";
import { namesText, tileNameOf, whereOf, type TileNames } from "$lib/alert-labels";
import { tabOfPane } from "$lib/app/tabs.svelte.js";
import { displayTabTitle, paneAi } from "$lib/app/titles.svelte.js";
import { buildScopes, scopeLabelForPath } from "$lib/agent-sessions";
import { projects } from "$lib/app/project-list.svelte.js";
import { worktreesOf } from "$lib/app/worktrees.svelte.js";
import { reportedCwd } from "$lib/app/pane-cwd.svelte.js";
import { tabProjectFolder } from "$lib/start-dir";
import { bridgeLabelText } from "$lib/messenger-notify";

function localFolderOf(pane: PaneSpec): string | null {
  if (pane.kind !== "local") return null;
  return reportedCwd(pane.id) || pane.cwd?.trim() || tabProjectFolder(tabOfPane(pane.id)) || null;
}

/** 탭 제목을 쓴다 — `paneName` 은 로컬 AI 타일에서 셸 라벨이라 Claude 타일이 여럿이면 어느 것인지 못 가른다 */
export function tileLabel(pane: PaneSpec): string {
  const tab = tabOfPane(pane.id);
  return (tab ? displayTabTitle(tab).trim() : "") || paneName(pane, t);
}

/** 채팅 잎은 셸이 없어 보고된 폴더가 없다 — 명세의 폴더("" = 홈)가 그 자리다 */
function folderOf(pane: PaneSpec): string | null {
  return pane.kind === "chat" ? pane.chat?.cwd?.trim() || null : localFolderOf(pane);
}

export function scopeOf(pane: PaneSpec): string | null {
  const folder = folderOf(pane);
  if (!folder) return null;
  const ready = (id: string) => {
    const w = worktreesOf(id);
    return w?.state === "ok" ? w.list : null;
  };
  return scopeLabelForPath(folder, buildScopes(projects(), ready, null, null).rows) || null;
}

/** 메신저 알림 이름과 폰 알림 이름표의 한 근거 — 범위는 `/` 로 잇는다(첫 줄의 `등급 · 이름` 과 섞이지 않게) */
export function tileNames(pane: PaneSpec): TileNames {
  return { where: whereOf(tabOfPane(pane.id), scopeOf(pane), t), tile: tileNameOf(pane, t, agentOf) };
}

/** 메신저 알림의 이름 — 어디가 없으면 그 타일 이름(이어 붙인 탭 제목 · OSC 제목은 쓰지 않는다) */
export function messengerLabel(pane: PaneSpec): string {
  return namesText(tileNames(pane));
}

/** `app/agent-status` 의 `agentKindOf` 와 같다 — 그 모듈을 부르면 `agent-notify` 를 거쳐 순환한다 */
function agentOf(pane: PaneSpec): string | null {
  return pane.kind === "local" || pane.kind === "ssh" ? paneAi(pane) : null;
}

/** 탭 제목 · 타일 이름은 쓰지 않는다 — 한 탭에 타일이 늘면 탭 제목이 바뀌어 이름표가 타일을 가리키지 못한다 */
export function bridgeLabel(pane: PaneSpec, agent: string | null): string {
  return bridgeLabelText(agent, scopeOf(pane), folderOf(pane));
}
