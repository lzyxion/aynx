/** 대화방 가운데 시각 줄 — 처음 · 날이 바뀐 곳 · 앞 말과 이만큼 벌어진 곳에만 선다 */
export const TIME_GAP_MS = 5 * 60_000;

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** 메시지마다 그 앞에 세울 시각(ms) — 세우지 않으면 null. 말이 아닌 줄(새 대화 구분선)은 null 로 넘기고 건너뛴다 */
export function timeMarks(stamps: readonly (number | null)[], gap = TIME_GAP_MS): (number | null)[] {
  let last: number | null = null;
  return stamps.map((ts) => {
    if (ts === null) return null;
    const prev = last;
    last = ts;
    if (prev === null) return ts;
    return ts - prev >= gap || !sameDay(new Date(prev), new Date(ts)) ? ts : null;
  });
}

/** 오늘이면 시각만, 아니면 년 · 월 · 일과 시각 */
export function timeMarkText(ts: number, now: number, locale: string): string {
  const today = sameDay(new Date(ts), new Date(now));
  return new Intl.DateTimeFormat(locale, today
    ? { hour: "numeric", minute: "2-digit" }
    : { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ts);
}
