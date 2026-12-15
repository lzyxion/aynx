// 사람이 이 창에서 멈춘 스웜(진행 칸 머리 ■ · [스웜 버리기])의 끝 사건 토스트를 띄우지 않는다 — 진행 칸 머리 · 정리 창 위에 겹친다(알림 센터에는 그대로 남는다).
const quiet = new Map<string, number>();

/** 멈추기 전에 부른다 — 멈춤이 서는 동안(최대 기다림보다 길게)만 */
export function quietRunEnded(runId: string, ms = 60_000, now = Date.now()): void {
  quiet.set(runId, now + ms);
}

export function runEndedQuiet(runId: string, now = Date.now()): boolean {
  const until = quiet.get(runId);
  if (until === undefined) return false;
  if (now < until) return true;
  quiet.delete(runId);
  return false;
}
