/** Claude 의 Esc 두 번은 다른 뜻(되감기 메뉴)이라 한 번만 보낸다 */
export const STOP_GAP_MS = 1000;

export function stopReady(lastAt: number | null, now: number, gap: number = STOP_GAP_MS): boolean {
  return lastAt === null || now - lastAt >= gap;
}
