import type { Tr } from "./text";
import type { RunSummary } from "./types";

export function trackCountText(n: number, tr: Tr): string {
  return tr(n === 1 ? "orch.count.tracks.one" : "orch.count.tracks.many", { n });
}

/** 돌던 중 멈춘 것만 — 끝난 앨범도 재시작이면 `orphaned` 로 읽히지만 할 일이 없다 */
export function interruptedAlbums<T extends { orphaned: boolean; previousState?: string | null }>(runs: readonly T[]): T[] {
  return runs.filter((r) => r.orphaned && (r.previousState === "running" || r.previousState === "paused"));
}

export function albumLive(r: Pick<RunSummary, "state">): boolean {
  return r.state === "running" || r.state === "stopping" || r.state === "paused";
}

/** 복사용 글자다 — 실행하지 않는다 */
export function mergeCommand(branch: string): string {
  return `git merge --no-ff ${branch}`;
}
