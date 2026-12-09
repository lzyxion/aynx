import {
  defaultTabNumber,
  listPanes,
  paneName,
  sessionStreamOf,
  tabFixedTitle,
  tabTitleLabel,
  type PaneSpec,
  type TabSpec,
  type Tr,
} from "$lib/session";
import { aiDisplayName } from "$lib/pane-icons";
import { remotePaneName } from "$lib/pane-identity";

/**
 * 메신저 알림 이름 · 폰 알림 이름표 — 타일 이름을 "어디"(없을 수 있다)와 "타일"(늘 있다) 두 조각으로 짓는다.
 * 다른 타일의 이름 · OSC 제목은 섞지 않는다. 화면 탭 제목(`composeTabTitle`)과 달리 타일이 여럿인 이름 없는 탭에서는 이어 붙이지 않는다.
 * 폰 이름표는 메인 PC 안(프런트 → GUI Rust `remote/alerts.rs`)에서만 움직인다 — 거울 스냅숏(`mirror/snapshot.ts`)에는 싣지 않는다.
 */

export interface TileNames {
  where: string | null;
  tile: string;
}

/** `title` = 그 타일 머리줄의 대화 제목(폰 알림 본문 앞) — 메신저 이름(`TileNames`)에는 넣지 않는다 */
export interface AlertLabel {
  where?: string;
  tile: string;
  title?: string;
}

/** 열쇠 — `streams` = `sessionStreamOf`(Rust `agent-signal` 의 `stream`) · `chats` = `chat.chatId`(`chat-tile-note` 의 `chat`) */
export interface AlertLabels {
  streams: Record<string, AlertLabel>;
  chats: Record<string, AlertLabel>;
}

/** 프로젝트 범위(`" / "` 로 이은 것) → 사람이 붙인 이름 → 고정 제목(화면 탭 제목과 같은 순서) → 타일 하나인 탭의 번호 아닌 제목 */
export function whereOf(tab: TabSpec | null, scope: string | null, tr: Tr): string | null {
  if (scope) return scope.split(" · ").join(" / ");
  if (!tab) return null;
  const fixed = tabFixedTitle(tab);
  if (fixed) return fixed;
  const panes = listPanes(tab.root);
  const lone = panes.length === 1 ? panes[0] : undefined;
  if (lone && lone.kind !== "start" && defaultTabNumber(tab.title) === null) return tabTitleLabel(tab.title, tr).trim() || null;
  return null;
}

/** 그 타일 자신의 이름 — 런타임 신호 중 AI 종류만 본다 */
export function tileNameOf(pane: PaneSpec, tr: Tr, agentOf: (pane: PaneSpec) => string | null): string {
  if (pane.kind === "ssh") return remotePaneName(paneName(pane, tr), agentOf(pane));
  if (pane.kind === "local") {
    // `localPaneIdentity` 는 AI 를 모르면 OSC 제목을 이름으로 쓴다 — 그 갈래를 타지 않는다
    const ai = agentOf(pane);
    if (ai !== null) return aiDisplayName(ai) ?? ai;
  }
  return paneName(pane, tr);
}

/** 메신저 알림의 이름표. 폰 알림 제목(`remote/alerts.rs` 의 `title()`)과 같은 꼴이다. */
export function namesText(n: TileNames): string {
  return n.where ? `${n.where} · ${n.tile}` : n.tile;
}

/** `namesOf` = `app/messenger-label` 의 `tileNames` · `titleOf` = 머리줄 대화 제목(없으면 `null`) */
export function buildAlertLabels(
  tabs: readonly TabSpec[],
  namesOf: (pane: PaneSpec) => TileNames,
  titleOf: (pane: PaneSpec) => string | null,
): AlertLabels {
  // `Object.fromEntries` — 열쇠가 `__proto__` 여도 제 칸이 된다
  const streams: [string, AlertLabel][] = [];
  const chats: [string, AlertLabel][] = [];
  const entry = (pane: PaneSpec): AlertLabel | null => {
    const n = namesOf(pane);
    const tile = n.tile.trim();
    if (!tile) return null;
    const out: AlertLabel = { tile };
    const where = n.where?.trim();
    if (where) out.where = where;
    const title = titleOf(pane)?.trim();
    if (title) out.title = title;
    return out;
  };
  for (const tab of tabs) {
    for (const pane of listPanes(tab.root)) {
      if (pane.kind === "chat" && pane.chat) {
        const e = entry(pane);
        if (e) chats.push([pane.chat.chatId, e]);
      } else if (pane.kind === "local" || pane.kind === "ssh") {
        const e = entry(pane);
        if (e) streams.push([sessionStreamOf(pane), e]);
      }
    }
  }
  return { streams: Object.fromEntries(streams), chats: Object.fromEntries(chats) };
}
