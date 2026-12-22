import { tick, untrack } from "svelte";
import { connectPane, awaitsConnect } from "$lib/reconnect-registry";
import { insertSubtree, leafOf, listPanes, probeSession, sessionStreamOf, usesHostAlias, type PaneSpec } from "$lib/session";
import {
  planConnect,
  promptForHost,
  stepConnect,
  tileLinkOf,
  type ConnectPlan,
  type HostTile,
  type TileLink,
} from "$lib/remote-connect";
import { liveSessionFor } from "$lib/app/remote-home.svelte.js";
import {
  hostKeyPrompt,
  passphraseVisible,
  passwordPrompt,
  promptsBlocking,
  vaultUnlockVisible,
} from "$lib/app/prompts.svelte.js";
import { sessionOf } from "$lib/app/sessions.svelte.js";
import {
  autoDirFor,
  findPaneAnywhere,
  focusedPane,
  focusPane,
  focusTile,
  isLoneStart,
  openPaneBeside,
  openPaneHere,
  paneOf,
  replaceTile,
  replaceTileWithTree,
  residentWindowTabs,
  tabOfPane,
} from "$lib/app/tabs.svelte.js";
import { isRemote } from "$lib/app/window.svelte.js";
import { focusPaneBody } from "$lib/pane/focus";

/**
 * 지난 대화를 읽으려고 **사람이 누른** 연결 — 별칭마다 한 번에 하나. 그 호스트의 SSH 타일을 열거나 다시 붙일 뿐이고,
 * 목록은 세션이 붙은 뒤 부르는 화면이 읽는다. 타일 없는 접속은 만들지 않는다.
 *
 * 접속 실패는 `Terminal.svelte` 의 지역 상태라 밖에서 보이지 않는다 — 세션 서버에 그 스트림이 여는 중인지 묻는다(`stepConnect`).
 * 새 타일은 포커스를 받지 않는다. 비밀번호 · 호스트 키는 앱 모달이 묻고, 닫히면 포커스가 누른 화면으로 돌아온다.
 */

const POLL_MS = 700;

type At = { tabId: string; paneId: string };

/** 기다리는 타일 — 원격 창이 새 타일을 아직 거울에서 못 봤으면 `null` */
const attempts = $state<Record<string, { paneId: string | null }>>({});
/** 이 길이 열었고 한 번도 붙지 못한 타일. 붙은 적이 있으면 화면 이력이 있으므로 갈아 끼우지 않는다 */
const owned: Record<string, { paneId: string; unwatch: () => void }> = {};
const follows: Record<string, () => void> = {};

const keyOf = (alias: string) => alias.trim().toLowerCase();

export function connectingTo(alias: string): boolean {
  return attempts[keyOf(alias)] !== undefined && liveSessionFor(alias) === null;
}

/** 연결 중인 타일이 사람에게 묻고 있다 */
export function connectPrompting(alias: string): boolean {
  if (!connectingTo(alias)) return false;
  const pw = passwordPrompt();
  return promptForHost(alias, {
    hostKey: hostKeyPrompt()?.alias ?? null,
    password: pw && !pw.db ? pw.alias : null,
    other: vaultUnlockVisible() || passphraseVisible(),
  });
}

function hostPanes(alias: string): PaneSpec[] {
  return residentWindowTabs().flatMap((tab) => listPanes(tab.root)).filter((p) => usesHostAlias(p, alias));
}

async function linkOf(pane: PaneSpec): Promise<TileLink> {
  return tileLinkOf((await probeSession(sessionStreamOf(pane), "ssh"))?.state);
}

/** 돌려주는 것은 한 일의 종류 — `null` 이면 이미 연결 중이거나 할 일이 없다 */
export async function connectToRead(alias: string, at: At | null, makePane: () => PaneSpec): Promise<ConnectPlan["kind"] | null> {
  const k = keyOf(alias);
  if (attempts[k] || liveSessionFor(alias) !== null) return null;
  // 묻기 전에 세운다 — 답을 기다리는 사이의 둘째 누름을 막는다
  attempts[k] = { paneId: null };
  let watching = false;
  try {
    const panes = hostPanes(alias);
    const tiles = await Promise.all(
      panes.map(async (p): Promise<HostTile> => ({
        paneId: p.id,
        live: sessionOf(p.id) !== null,
        waiting: awaitsConnect(p.id),
        link: await linkOf(p),
      })),
    );
    const plan = planConnect(tiles, { own: owned[k]?.paneId ?? null, prefer: at?.paneId ?? null, remoteWindow: isRemote });
    if (plan.kind === "none") return null;
    const paneId = act(k, plan, at, makePane);
    if (paneId === false) return null;
    attempts[k] = { paneId };
    watching = true;
    watch(k, alias, new Set(panes.map((p) => p.id)), null);
    return plan.kind;
  } finally {
    if (!watching) finish(k);
  }
}

/** 기다릴 타일의 id(원격 창이 요청만 보냈으면 `null`) · 놓을 자리가 사라졌으면 `false` */
function act(k: string, plan: Exclude<ConnectPlan, { kind: "none" }>, at: At | null, makePane: () => PaneSpec): string | null | false {
  if (plan.kind === "open") {
    const pane = makePane();
    if (!placeBeside(at, pane)) return false;
    if (isRemote) return null;
    own(k, pane.id);
    return pane.id;
  }
  const tab = tabOfPane(plan.paneId);
  if (!tab) return false;
  switch (plan.kind) {
    case "wait":
      break;
    case "reveal":
      focusTile(tab.id, plan.paneId);
      break;
    case "reconnect":
      connectPane(plan.paneId);
      break;
    case "replace": {
      const pane = makePane();
      const focused = paneOf(tab);
      if (!replaceTile(tab.id, plan.paneId, pane)) return false;
      if (focused !== plan.paneId) focusPane(tab.id, focused);
      own(k, pane.id);
      return pane.id;
    }
  }
  return plan.paneId;
}

/**
 * 시작 화면 하나뿐인 탭에서 `openPaneBeside` 는 옆에 열지 않고 시작 화면을 갈아 끼운다(`placePane` 의 `isLoneStart`) —
 * 그때는 시작 화면과 새 타일을 함께 담은 나무로 바꾼다. 시작 화면은 같은 타일이라 다시 마운트되지 않는다.
 */
function placeBeside(at: At | null, pane: PaneSpec): boolean {
  if (at === null) {
    openPaneHere(pane);
    return true;
  }
  const tab = residentWindowTabs().find((x) => x.id === at.tabId);
  if (!tab) return false;
  if (isLoneStart(tab) && tab.root.type === "leaf" && tab.root.pane.id === at.paneId) {
    const tree = insertSubtree(leafOf(tab.root.pane), at.paneId, autoDirFor(tab, at.paneId), leafOf(pane), "after");
    return replaceTileWithTree(at.tabId, at.paneId, tree);
  }
  return openPaneBeside(at.tabId, at.paneId, pane, undefined, false);
}

function own(k: string, paneId: string): void {
  disown(k);
  owned[k] = {
    paneId,
    unwatch: $effect.root(() => {
      $effect(() => {
        if (sessionOf(paneId) !== null) disown(k);
      });
    }),
  };
}

function disown(k: string): void {
  const o = owned[k];
  if (!o) return;
  delete owned[k];
  o.unwatch();
}

function finish(k: string): void {
  delete attempts[k];
  follows[k]?.();
  delete follows[k];
}

function watch(k: string, alias: string, known: ReadonlySet<string>, quietSince: number | null): void {
  setTimeout(() => void look(k, alias, known, quietSince), POLL_MS);
}

async function look(k: string, alias: string, known: ReadonlySet<string>, quietSince: number | null): Promise<void> {
  const a = attempts[k];
  if (!a) return;
  if (a.paneId === null) {
    // 배치 요청의 답은 새 타일을 알려 주지 않는다 — 요청 뒤에 나타난 그 호스트의 타일을 그것으로 친다
    const fresh = hostPanes(alias).find((p) => !known.has(p.id));
    if (fresh) {
      a.paneId = fresh.id;
      own(k, fresh.id);
    }
  }
  const pane = a.paneId !== null ? findPaneAnywhere(a.paneId) : null;
  const link = pane ? await linkOf(pane) : "none";
  const step = stepConnect(
    quietSince,
    {
      live: liveSessionFor(alias) !== null,
      exists: a.paneId === null || findPaneAnywhere(a.paneId) !== null,
      deferred: !isRemote && pane?.deferred === true,
      link,
      prompting: promptsBlocking(),
      remoteWindow: isRemote,
    },
    Date.now(),
  );
  if (step.state === "connecting") {
    watch(k, alias, known, step.quietSince);
    return;
  }
  if (step.state === "gone") disown(k);
  finish(k);
}

/**
 * 묻는 창이 떠 고르기 창이 물러날 때 — 연결 중인 타일로 포커스를 보낸다. 묻는 창은 뜰 때의 자리로 포커스를 되돌리므로
 * 닫힐 때마다 한 번 더 보낸다. 그 사이 사람이 다른 타일로 갔으면 그대로 둔다.
 */
export function focusConnectingTile(alias: string): void {
  const k = keyOf(alias);
  const id = attempts[k]?.paneId ?? null;
  const tab = id !== null ? tabOfPane(id) : null;
  if (id === null || !tab) return;
  const from = focusedPane()?.id ?? null;
  focusTile(tab.id, id);
  follows[k]?.();
  follows[k] = $effect.root(() => {
    $effect(() => {
      if (promptsBlocking()) return;
      untrack(() => {
        // 묻는 창의 포커스 되돌리기(`returnFocus` — 한 틱 뒤)보다 늦게
        void tick().then(tick).then(() => {
          const now = focusedPane()?.id ?? null;
          if (promptsBlocking() || (now !== from && now !== id)) return;
          const t = tabOfPane(id);
          if (!t) return;
          focusTile(t.id, id);
          focusPaneBody(id);
        });
      });
    });
  });
}
