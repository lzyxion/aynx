import { agentDotPane, agentKindOf, agentPlanWaiting, agentStatusOf } from "$lib/app/agent-status.svelte.js";
import { chatTilePlanWaiting, chatTileStatusOf } from "$lib/app/chat-tile-status.svelte.js";
import { displayName } from "$lib/app/titles.svelte.js";
import { localReportedFolder, reportedCwd } from "$lib/app/pane-cwd.svelte.js";
import { projects } from "$lib/app/project-list.svelte.js";
import { remoteHomeOf } from "$lib/app/remote-home.svelte.js";
import { worktreesOf } from "$lib/app/worktrees.svelte.js";
import { residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { dockWaiting, projectFolders, type DockAgentPane, type DockFolder } from "$lib/dock-dots";
import { t } from "$lib/i18n/i18n.svelte.js";
import { aiDisplayName } from "$lib/pane-icons";
import { listPanes } from "$lib/session";

/** 빠른 접속 SSH 타일은 어느 줄에도 서지 않는다 */
export function dockAgentPanes(): DockAgentPane[] {
  const out: DockAgentPane[] = [];
  for (const tab of residentWindowTabs()) {
    for (const pane of listPanes(tab.root)) {
      // 채팅 잎 — 폴더는 명세에 고정돼 셸이 알려 주는 값이 없다
      if (pane.kind === "chat" && pane.chat) {
        const cli = pane.chat.cli;
        out.push({
          id: pane.id,
          name: aiDisplayName(cli) ?? cli,
          state: chatTileStatusOf(pane.id),
          // 원격 채팅 타일은 그 호스트의 자리(빠른 접속은 자리를 모른다)
          host: pane.chat.host && !pane.chat.host.adhoc ? pane.chat.host.alias : null,
          start: pane.chat.host?.adhoc ? null : pane.chat.cwd.trim() || null,
          current: null,
          ...(chatTilePlanWaiting(pane.id) ? { plan: true } : {}),
        });
        continue;
      }
      if (pane.kind !== "local" && (pane.kind !== "ssh" || pane.adhoc || !pane.alias?.trim())) continue;
      // 감싸개 셸에서 손으로 띄운 CLI 도 작업안을 기다리면 선다(`agentDotPane`)
      if (!agentDotPane(pane)) continue;
      const kind = agentKindOf(pane);
      const local = pane.kind === "local";
      out.push({
        id: pane.id,
        name: kind ? (aiDisplayName(kind) ?? kind) : displayName(pane),
        state: agentStatusOf(pane),
        host: local ? null : (pane.alias?.trim() ?? null),
        start: pane.cwd?.trim() || null,
        current: local ? localReportedFolder(pane) : reportedCwd(pane.id)?.trim() || null,
        ...(agentPlanWaiting(pane) ? { plan: true } : {}),
      });
    }
  }
  return out;
}

export function dockProjectFolders(): DockFolder[] {
  return projectFolders(projects(), worktreesOf, remoteHomeOf);
}

export function dockEntranceAttention(): string | null {
  const w = dockWaiting(dockAgentPanes(), dockProjectFolders(), remoteHomeOf);
  const lines: string[] = [];
  if (w.hosts) lines.push(t("app.dock.dot.entrance.hosts"));
  if (w.projects) lines.push(t("app.dock.dot.entrance.projects"));
  return lines.length > 0 ? lines.join("\n") : null;
}
