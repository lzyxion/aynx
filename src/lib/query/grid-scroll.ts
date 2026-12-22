/** 결과 표의 스크롤 기억 — 결과마다 표를 새로 만들어도(`{#key}`) 보던 자리를 잇는 판정. 저장하지 않는다 */

export interface KeptScroll {
  /** `columnsKey` — 다르면 다른 표로 본다 */
  columns: string;
  /** 같은 행 묶음(같은 쪽 · 정렬 · 조건)인지 가르는 열쇠. 심볼은 표 하나 안에서만 같다 */
  page: string | symbol;
  left: number;
  top: number;
}

/** 열 이름과 순서 */
export function columnsKey(columns: readonly { name: string }[]): string {
  return JSON.stringify(columns.map((c) => c.name));
}

/** 새 표가 설 자리 — 가로는 열이 같으면, 세로는 행 묶음까지 같아야 잇는다. 넘치는 값은 브라우저가 끝에서 자른다 */
export function scrollStart(kept: KeptScroll | undefined, columns: string, page: string | symbol): { left: number; top: number } {
  if (!kept || kept.columns !== columns) return { left: 0, top: 0 };
  return { left: kept.left, top: kept.page === page ? kept.top : 0 };
}
