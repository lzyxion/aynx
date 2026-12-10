// 폰 "전체 설정" 하위 화면의 저장 — [저장] 없이 바꾸는 즉시 메인 PC 의 `settings.toml` 에 쓴다(알림 화면 `MobileNotifySettings` 와 같은 규칙).
// 폰 덮개가 열린 동안 설정 창은 뜨지 않으므로(`app/dock` 의 `setSettingsOpener`) 다른 미저장 편집이 함께 실리지 않는다.

import { revertSettings, saveSettings, settings } from "$lib/settings.svelte.js";
import { showNotice } from "$lib/app/notice";
import { t } from "$lib/i18n/i18n.svelte.js";
import { stripReason } from "$lib/error-reason";
import { createSaveQueue } from "$lib/mobile/notify-form";

const queue = createSaveQueue(saveSettings, (e) => {
  revertSettings();
  const reason = stripReason(e instanceof Error ? e.message : String(e));
  showNotice(t("app.mobile.settings.saveFailed", { reason }));
});

export function commitSettings(): void {
  if (settings.dirty) queue.request();
}

/** 세터를 부른 뒤 곧바로 저장 */
export function committing<A extends unknown[]>(set: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    set(...args);
    commitSettings();
  };
}
