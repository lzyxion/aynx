/**
 * 캐릭터 · 스웜 워커 편집의 모델 · 강도 목록 — 채팅 타일과 같은 출처다(CLI 가 `ready` 로 알린 목록 · Codex 는 그 모델 캐시 → 내장 표).
 * 떠 있는 CLI 가 없어 Codex 는 기억보다 캐시 파일을 먼저 본다 — 기억은 마지막 채팅 타일 때의 것이라 새 모델이 빠질 수 있다.
 */
import { untrack } from "svelte";
import { cliListsFor } from "$lib/app/chat-tile-seen";
import { dropDefaultAlias } from "$lib/chat-tile/chat-tile-view";
import { loadCodexModels, type CodexModels } from "$lib/chat/codex-models";
import { sideChatEffortChoices, sideChatModelChoices, type CliLists } from "$lib/chat/model-choices";
import { orderModelsOf } from "$lib/model-order";
import { EFFORTS, MODEL_SUGGESTIONS, effortOk, type RoleCli } from "$lib/orchestration/config";

export interface ProfilePick {
  cli: RoleCli;
  model: string;
  effort: string;
  /** 저장돼 있던 모델 — 목록에 없어도 보인다. 치는 중인 글(`model`)은 목록에 넣지 않는다 */
  saved: string;
}

/** `efforts` 의 맨 앞은 늘 빈 값(CLI 기본)이다 */
export function profileLists(p: ProfilePick, known: CliLists | null, codex: CodexModels | null): { models: string[]; efforts: string[] } {
  const file = p.cli === "codex" ? codex : null;
  const listed = file?.models.length ? file.models : known?.models.length ? known.models : MODEL_SUGGESTIONS[p.cli];
  const models = dropDefaultAlias(orderModelsOf(p.cli, sideChatModelChoices(p.saved, file?.configured, listed)), p.saved);

  const table: Record<string, readonly string[]> = { ...known?.efforts };
  for (const [slug, v] of Object.entries(file?.levels ?? {})) table[slug] = v.levels;
  const own = file?.configured ? file.levels?.[file.configured] : undefined;
  if (own) table[""] = own.levels;
  const efforts = sideChatEffortChoices(table, p.model.trim(), EFFORTS[p.cli]).filter(effortOk);
  if (p.effort && !efforts.includes(p.effort)) efforts.unshift(p.effort);
  return { models, efforts: ["", ...efforts] };
}

/** `pick` 이 `null` 이면(접힘) 읽지 않는다. 펼칠 때 · CLI 를 바꿀 때 다시 읽는다 */
export function createProfileModels(pick: () => ProfilePick | null) {
  let known = $state.raw<CliLists | null>(null);
  let codex = $state.raw<CodexModels | null>(null);
  const cli = $derived(pick()?.cli ?? null);
  $effect(() => {
    const c = cli;
    if (!c) return;
    untrack(() => (known = cliListsFor(c)));
    if (c === "codex") void loadCodexModels().then((v) => (codex = v));
  });
  const lists = $derived.by(() => {
    const p = pick();
    return p ? profileLists(p, known, codex) : { models: [], efforts: [""] };
  });
  return {
    get models() { return lists.models; },
    get efforts() { return lists.efforts; },
  };
}
