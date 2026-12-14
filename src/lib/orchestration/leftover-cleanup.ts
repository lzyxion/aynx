/**
 * 명령 팔레트 "남은 앨범 작업 폴더 정리…" — 자동 정리(서버)가 남긴 작업 폴더를 사람이 골라 지운다(순수).
 * **병합했거나 버린 앨범만** 대상이다 — 병합하지 않은 앨범의 폴더는 절대 넣지 않는다(설계 노트 13절 4).
 * 병합한 앨범의 통합 안 된 폴더(중단 앨범의 부분 병합에서 빠진 트랙)는 자동 정리가 지우지 않으니 여기서 보이되, 기본 꺼짐이라 사람이 골라야 지운다.
 */
import type { CleanupPreview, RunSummary } from "$lib/orchestration/model";

/** 앨범이 끝났고 결과를 더 볼 일이 없다 — 앱이 병합했거나 사람이 [앨범 버리기]로 버렸다 */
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
 * ref 는 기본으로 고르는 서버 임시 기록만 — 복구용 기록은 이 창에서 지우지 않는다.
 */
export function settledPreview(p: CleanupPreview): CleanupPreview {
  return {
    ...p,
    worktrees: p.worktrees.filter((w) => w.exists),
    refs: p.refs.filter((r) => r.eligible && r.defaultChecked),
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
    .filter((a) => pickable(a).worktrees > 0 || pickable(a).refs > 0);
}

/** 정리 창의 기본 고름 — 통합된 폴더만. 버린 앨범은 고를 수 있는 작업 폴더 전부(버리기 창에서 사람이 본 묶음) */
export function cleanupAlbumDefaults(a: CleanupAlbum): { worktrees: string[]; refs: string[] } {
  return {
    worktrees: a.preview.worktrees.filter((w) => w.eligible && (w.defaultChecked || a.discarded)).map((w) => w.path),
    refs: a.preview.refs.filter((r) => r.eligible && r.defaultChecked).map((r) => r.name),
  };
}

/** 사람이 고를 수 있는 수 — 기본 꺼짐(통합 안 됨) 줄도 센다 */
function pickable(a: CleanupAlbum): { worktrees: number; refs: number } {
  return { worktrees: a.preview.worktrees.filter((w) => w.eligible).length, refs: a.preview.refs.length };
}

/** 고를 수 있는 작업 폴더 수 · 앨범 수 — 앨범이 없으면 `null`("남은 작업 폴더가 없습니다") */
export function cleanupLine(albums: readonly CleanupAlbum[]): { worktrees: number; albums: number } | null {
  if (albums.length === 0) return null;
  return { worktrees: albums.reduce((n, a) => n + pickable(a).worktrees, 0), albums: albums.length };
}
