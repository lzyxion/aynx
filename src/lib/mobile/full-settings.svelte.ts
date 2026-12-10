// 폰 전체 설정 화면들이 함께 읽는 값 — 에이전트 목록은 데스크톱 설정 › AI 에이전트와 같은 출처 셋(훅 대상 · 추가 인자 대상 · 감지된 CLI)을
// 같은 규칙으로 합치고, 터미널 테마 후보는 설정 › 터미널의 고르개와 같은 목록이다.

import { agentArgsTargets, type AgentArgsTarget } from "$lib/context";
import { hookTargets, loadHookTargets } from "$lib/app/agent-hooks.svelte.js";
import { detectedAiClis, knownAiClis } from "$lib/app/panes.svelte.js";
import { mergeAgents } from "$lib/agent-enabled";
import { settings } from "$lib/settings.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";
import { termThemeGroups, type TermThemeGroup } from "$lib/mobile/settings-view";

let argsTargets = $state<AgentArgsTarget[]>([]);
let asked = false;

/** 창마다 한 번만 묻는다 — 감지 결과는 데스크톱 섹션과 같은 캐시다 */
export function loadPhoneAgents(): void {
  void loadHookTargets();
  void knownAiClis();
  if (asked) return;
  asked = true;
  void agentArgsTargets().then(
    (list) => (argsTargets = list),
    () => {
      asked = false;
    },
  );
}

export function phoneAgents(): { id: string; display: string }[] {
  return mergeAgents([hookTargets(), argsTargets, (detectedAiClis() ?? []).map((x) => ({ id: x.id, display: x.name }))]);
}

export function currentTermGroups(): TermThemeGroup[] {
  return termThemeGroups({
    presetKey: settings.presetKey,
    userThemes: settings.userTermThemes,
    userKnown: (id) => !!settings.userTermLookup.themes[id],
    fixed: settings.dynamicFixedTerms,
    label: (key) => t(key),
  });
}
