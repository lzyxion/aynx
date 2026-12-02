/**
 * Claude는 칸 끝을 채운 행 다음에도 isWrapped를 세울 수 있다. 화면을 읽는 쪽에 보이는 행 경계를 그대로 전한다.
 */
export interface ScreenRow {
  /** 행 글(`translateToString(true)`) */
  text: string;
  /** 쓰지 않는다(위 머리말) */
  wrapped: boolean;
}

export function screenRowsText(rows: readonly ScreenRow[]): string[] {
  return rows.map((r) => r.text);
}
