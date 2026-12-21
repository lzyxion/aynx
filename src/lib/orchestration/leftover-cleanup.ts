/**
 * 명령 팔레트 "남은 앨범 작업 폴더 정리…" — 자동 정리(서버)가 남긴 작업 폴더를 사람이 골라 지운다(순수).
 * **병합했거나 버린 앨범만** 대상이다 — 병합하지 않은 앨범의 폴더는 절대 넣지 않는다(설계 노트 13절 4).
 * 병합한 앨범의 통합 안 된 폴더(중단 앨범의 부분 병합에서 빠진 트랙)는 자동 정리가 지우지 않으니 여기서 보이되, 기본 꺼짐이라 사람이 골라야 지운다.
 */
import type { CleanupPreview, RunSummary } from "$lib/orchestration/model";

/** 스웜이 끝나고 병합이 확인됐거나 사람이 [스웜 버리기]로 버렸다. */
export function settledAlbum(run: Pick<RunSummary, "state" | "merged" | "discarded">): boolean {
  const ended = run.state === "done" || run.state === "stopped" || run.state === "orphaned";
  return ended && (run.merged === true || run.discarded === true);
}

/** 미리보기를 읽어 볼 앨범 — 디스크에 폴더가 남은 것만 */
export function cleanupCandidates(runs: readonly RunSummary[]): RunSummary[] {
  return runs.filter((r) => settledAlbum(r) && (r.worktreesLeft ?? 0) > 0);
}

/**
 * 디스크에 남은 폴더만 남긴다(이미 지운 줄은 뺀다). 고를 수 없는 줄(사용 중 · 고친 것 있음 …)은 까닭을 보이게 남긴다.
 * 버리기 · 남은 폴더 정리 모두 브랜치를 확인한 뒤 서버가 ref 를 회수한다. 선택 탭과 지울 개수에는 넣지 않는다.
 */
export function settledPreview(p: CleanupPreview): CleanupPreview {
  return {
    ...p,
    worktrees: p.worktrees.filter((w) => w.exists),
    refs: [],
  };
}

export interface CleanupAlbum {
  runId: string;
  name: string;
  repo: string;
  preview: CleanupPreview;
  discarded: boolean;
}

/** 고를 수 있는 것이 하나도 없는 앨범은 뺀다 */
export function cleanupAlbums(rows: readonly { run: RunSummary; preview: CleanupPreview }[]): CleanupAlbum[] {
  return rows
    .map(({ run, preview }) => {
      const discarded = run.discarded === true && run.merged !== true;
      return { runId: run.runId, name: run.name, repo: run.repo, preview: settledPreview(preview), discarded };
    })
    .filter((a) => pickable(a) > 0);
}

/** 정리 창의 기본 고름 — 통합된 폴더만. 버린 앨범은 고를 수 있는 작업 폴더 전부(버리기 창에서 사람이 본 묶음) */
export function cleanupAlbumDefaults(a: CleanupAlbum): { worktrees: string[]; refs: string[] } {
  return {
    worktrees: a.preview.worktrees.filter((w) => w.eligible && (w.defaultChecked || a.discarded)).map((w) => w.path),
    refs: [],
  };
}

/** 사람이 고를 수 있는 수 — 기본 꺼짐(통합 안 됨) 줄도 센다 */
function pickable(a: CleanupAlbum): number {
  return a.preview.worktrees.filter((w) => w.eligible).length;
}

/** 고를 수 있는 작업 폴더 수 · 앨범 수 — 앨범이 없으면 `null`("남은 작업 폴더가 없습니다") */
export function cleanupLine(albums: readonly CleanupAlbum[]): { worktrees: number; albums: number } | null {
  if (albums.length === 0) return null;
  return { worktrees: albums.reduce((n, a) => n + pickable(a), 0), albums: albums.length };
}
