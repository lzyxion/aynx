import { endsUnseen, idleAway, watching } from "$lib/agent-seen";
import { isRemote } from "$lib/ipc";
import { settings } from "$lib/settings.svelte.js";
import { lastInputAt } from "$lib/app/idle-lock.svelte.js";
import { handheld, pageShown } from "$lib/app/mobile.svelte.js";
import { veilVisible } from "$lib/app/veil.svelte.js";

/**
 * 사람이 이 창을 보고 있나 — 완료 확인 공유(`app/agent-seen`)와 턴 끝의 "안 봄" 표식(`app/agent-status` · `app/chat-tile-notify`)이 같은 판정을 쓴다.
 * 포커스는 `app/agent-seen` 이 창 사건으로 적는다(붙기 전에는 참). 메인 PC 는 `pageShown` 이 늘 참이라 최소화는 `blur` 에 기댄다.
 * 자리 비움은 표식을 세우는 쪽만 본다 — 확인 보내기(`shouldSend`)는 입력 번호로 이미 견딘다.
 */

let focused = $state(true);

export function noteWindowFocus(on: boolean): void {
  focused = on;
}

export function windowWatched(): boolean {
  return watching({ veil: veilVisible(), pageShown: pageShown(), handheld: handheld(), focused });
}

/** 반응형이 아니다(입력 시계는 평범한 값) — 턴이 끝난 순간에만 읽는다 */
export function windowAway(): boolean {
  return idleAway({ remote: isRemote, idleMs: Date.now() - lastInputAt(), awayAfterMin: settings.messenger.awayAfterMin });
}

export function turnEndUnseen(shownTab: boolean): boolean {
  return endsUnseen({ shownTab, watching: windowWatched(), away: windowAway() });
}
