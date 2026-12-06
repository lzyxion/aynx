// 원격 창이 직접 연 쿼리 타일을 단추 없이 가져오기 — 순수 모듈. 배치 요청의 답은 새 타일 열쇠를 싣지 않아, 요청 직후 거울에 새로 나타난
// 쿼리 열쇠(`k:`)를 그 요청의 것으로 친다. 기다림 하나가 열쇠 하나를 갖는다(먼저 건 기다림이 먼저).

import type { MirrorNode, MirrorSnapshot } from "./snapshot";
import { paneKeyOf } from "./reduce";

/** 요청 뒤 이만큼 안에 나타난 것만 — 그 뒤에 메인 PC 에서 연 타일은 가져오지 않는다 */
export const TAKE_WINDOW_MS = 5000;

export interface TakeExpect {
  until: number;
  /** 요청을 보낼 때 이미 있던 쿼리 열쇠 */
  known: ReadonlySet<string>;
}

function walk(n: MirrorNode, out: Set<string>): void {
  if (n.type === "split") {
    walk(n.a, out);
    walk(n.b, out);
  } else if (n.pane.kind === "query" && n.pane.tileKey) out.add(paneKeyOf(n.pane));
}

export function queryTileKeys(snap: MirrorSnapshot | null): Set<string> {
  const out = new Set<string>();
  for (const tab of snap?.tabs ?? []) walk(tab.root, out);
  return out;
}

export function claimNewQueryTiles(
  expects: readonly TakeExpect[],
  live: ReadonlySet<string>,
  now: number,
): { claimed: string[]; rest: TakeExpect[] } {
  const claimed: string[] = [];
  const rest: TakeExpect[] = [];
  for (const e of expects) {
    if (e.until < now) continue;
    const hit = [...live].find((k) => !e.known.has(k) && !claimed.includes(k));
    if (hit) claimed.push(hit);
    else rest.push(e);
  }
  return { claimed, rest };
}
