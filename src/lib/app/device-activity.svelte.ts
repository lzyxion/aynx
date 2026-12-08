import { listPanes } from "$lib/session";
import { activityPhase, countActivity, deviceActivitySeam, type ActivityPhase } from "$lib/device-activity";
import { isRemote } from "$lib/app/window.svelte.js";
import { residentWindowTabs } from "$lib/app/tabs.svelte.js";
import { mirrorViewOf } from "$lib/app/mirror.svelte.js";

/**
 * 원격 창 → 기기 껍데기 앱의 상시 알림 수. 메인 PC 가 비춰 준 타일 상태(`mirrorViewOf` — 폰의 상태 점과 같은 값)를 센다.
 * 이 창의 신호 · 채팅 표는 이 창이 쥔 타일만 알아서 쓰지 않는다. AI 가 없는 셸 · 사이드 채팅은 거울에 상태가 없어 빠진다.
 */

const MIN_GAP_MS = 1000;

let started = false;

function* phases(): Generator<ActivityPhase> {
  for (const tab of residentWindowTabs()) {
    for (const pane of listPanes(tab.root)) yield activityPhase(mirrorViewOf(pane.id)?.agent ?? null);
  }
}

/** 부팅 뒤 한 번 — 원격 창이고 이음매가 있을 때만 */
export function startDeviceActivity(): void {
  const send = deviceActivitySeam();
  if (!isRemote || started || !send) return;
  started = true;
  let sentKey = "";
  let sentAt = 0;
  let next = { running: 0, waiting: 0 };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const key = `${next.running}/${next.waiting}`;
    if (key === sentKey) return;
    sentKey = key;
    sentAt = Date.now();
    try {
      send(next.running, next.waiting);
    } catch (e) {
      console.warn("[aynx] 기기 알림 수를 넘기지 못했습니다:", e);
    }
  };
  $effect.root(() => {
    $effect(() => {
      next = countActivity(phases());
      if (timer !== null) return;
      const wait = sentAt + MIN_GAP_MS - Date.now();
      if (wait <= 0) flush();
      else timer = setTimeout(flush, wait);
    });
  });
}
