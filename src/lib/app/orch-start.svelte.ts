/**
 * 이어받기 — 프로듀서가 없는 앨범에 새 프로듀서 채팅을 세운다(`mode:adopt` 로 귀속만 · 조율은 사람이 보낸 뒤 AI 의 `adopt_run`).
 * - 이어받기 문장은 입력 칸에 채우기만 한다(사람이 보고 [보내기]) — 앱이 보이지 않는 글을 보내는 길은 없다.
 * - Run 을 여는 길은 여기 없다 — 채팅 타일 `/album`(`app/album-tile.svelte.ts`) 하나다.
 */

import { t } from "$lib/i18n/i18n.svelte.js";
import { showNotice } from "$lib/app/notice";
import { focusTile, openInNewTab, openPaneBeside, residentWindowTabs, tabOfPane } from "$lib/app/tabs.svelte.js";
import { newProducerChatId } from "$lib/orchestration/orch-tab";
import { fillProducer as fillProducerChat, openProducer, type ProducerTarget } from "$lib/app/producer-chat.svelte.js";
import { listAiClis, listPanes, newProducerPane, newRunPane, offeredAiClis } from "$lib/session";
import { settings } from "$lib/settings.svelte.js";
import { albumPaneOf } from "./album-tile.svelte.js";
import { lastProducerOf } from "./producer-record";

/** `adoptable.autoResume` 이 거짓이면(사람이 멈춤 · 거두기) "멈춤은 그대로" 를 말하는 문장을 채운다 */
type AdoptTarget = {
  runId: string;
  name: string;
  repo: string;
  adoptable?: { restore: boolean; autoResume: boolean } | null;
  /** 사람이 고른 CLI(전송 막대) — 없으면 이 앨범의 지난 프로듀서 · 설치된 첫 것 */
  cli?: string;
};
const adopting = new Set<string>();
export async function adoptWithNewProducer(run: AdoptTarget): Promise<void> {
  if (adopting.has(run.runId)) return;
  adopting.add(run.runId);
  try { await adoptProducer(run); }
  catch { showNotice(t("orch.new.adoptFailed")); }
  finally { adopting.delete(run.runId); }
}

async function adoptProducer(run: AdoptTarget): Promise<void> {
  const clis = offeredAiClis(await listAiClis(), settings.disabledAgents).filter((c) => c.id === "claude" || c.id === "codex");
  const last = lastProducerOf(run.runId);
  const cli = clis.find((c) => c.id === run.cli) ?? clis.find((c) => c.id === last?.cli) ?? clis[0];
  if (!cli) {
    showNotice(t("app.ai.noneEnabled"));
    return;
  }
  const pick = last && last.cli === cli.id ? last : { model: "", effort: "" };
  const had = residentWindowTabs().flatMap((tab) => listPanes(tab.root).map((p) => ({ tab, p })))
    .find(({ p }) => p.kind === "producer" && p.producer?.runId === run.runId);
  if (had) {
    focusTile(had.tab.id, had.p.id);
    showNotice(t("orch.home.adopt.hasProducer"));
    return;
  }
  const cliId = cli.id === "codex" ? "codex" : "claude";
  const chat = newProducerChatId();
  const target: ProducerTarget = { chat, cli: cliId, model: pick.model, effort: pick.effort, studio: run.repo, conv: null, adoptRun: run.runId };
  if (!await openProducer(target)) { showNotice(t("orch.new.adoptFailed")); return; }
  // 진행 칸 왼쪽에 프로듀서 타일 — 칸이 없으면 새 탭에 둘을 나란히(`/album` 이 여는 배치와 같다)
  const leaf = newProducerPane({ chatId: chat, cli: cliId, model: pick.model, effort: pick.effort, studio: run.repo, opened: true, runId: run.runId });
  const at = albumPaneOf(run.runId);
  if (at) openPaneBeside(at.tabId, at.paneId, leaf, "row", true, "before");
  else {
    openInNewTab(leaf, run.name);
    const tab = tabOfPane(leaf.id);
    if (tab) openPaneBeside(tab.id, leaf.id, newRunPane(run.runId), "row", false);
  }
  const keep = !!run.adoptable && run.adoptable.restore && !run.adoptable.autoResume;
  fillProducerChat(chat, t(keep ? "orch.producer.adopt.text.keep" : "orch.home.adopt.text", { name: run.name, runId: run.runId }));
  showNotice(t("orch.home.adopt.filled"));
}

export { lastProducerOf, rememberProducer, type ProducerPick } from "./producer-record";
