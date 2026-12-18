/** 대화방 가운데 시각 줄 — 처음 · 날이 바뀐 곳 · 앞 말과 이만큼 벌어진 곳에만 선다 */
export const TIME_GAP_MS = 5 * 60_000;

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** 메시지마다 그 앞에 세울 시각(ms) — 세우지 않으면 null */
export function timeMarks(stamps: readonly number[], gap = TIME_GAP_MS): (number | null)[] {
  return stamps.map((ts, i) => {
    if (i === 0) return ts;
    const prev = stamps[i - 1];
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
