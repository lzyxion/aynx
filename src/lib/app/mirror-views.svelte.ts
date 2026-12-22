import { SvelteMap } from "svelte/reactivity";
import type { MirrorPlace, PaneView } from "$lib/mirror/snapshot";

/**
 * 거울로 받은 타일의 보이는 모습 — 원격 창에서만 찬다. 잎 모듈이다(`app/mirror` 가 적고 `app/project-locations` 가 읽는다 —
 * `app/mirror` 에 두면 순환이 선다).
 */

const views = new SvelteMap<string, PaneView>();
let home = $state(false);

export function mirrorViewOf(paneId: string): PaneView | null {
  return views.get(paneId) ?? null;
}

/** 메인 PC 창이 보낸 거울인가 — 저장된 배치(`file`)에는 보이는 모습이 없어 `place` 가 없다고 "자리 없음" 으로 읽지 못한다 */
export function mirrorPlacesKnown(): boolean {
  return home;
}

/** 타일들이 선 등록 폴더 — 겹치는 것은 한 번만 */
export function mirrorPlaces(): MirrorPlace[] {
  const out = new Map<string, MirrorPlace>();
  for (const v of views.values()) if (v.place) out.set(`${v.place.projectId}\n${v.place.path}`, v.place);
  return [...out.values()];
}

export function setMirrorViews(next: ReadonlyMap<string, PaneView>, fromHome: boolean): void {
  home = fromHome;
  for (const id of [...views.keys()]) if (!next.has(id)) views.delete(id);
  for (const [id, v] of next) if (JSON.stringify(views.get(id)) !== JSON.stringify(v)) views.set(id, v);
}
