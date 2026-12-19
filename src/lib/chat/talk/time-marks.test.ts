import { describe, expect, it } from "vitest";
import { TIME_GAP_MS, timeMarkText, timeMarks } from "./time-marks";

const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();

describe("timeMarks", () => {
  it("처음 · 벌어진 곳 · 날이 바뀐 곳에만 세운다", () => {
    const s = [at(17, 23, 50), at(17, 23, 52), at(17, 23, 58), at(18, 0, 1), at(18, 0, 2)];
    expect(timeMarks(s)).toEqual([s[0], null, s[2], s[3], null]);
  });
  it("벌어진 폭은 경계 값부터 세운다", () => {
    const a = at(18, 10, 0);
    expect(timeMarks([a, a + TIME_GAP_MS - 1, a + 2 * TIME_GAP_MS - 1])).toEqual([a, null, a + 2 * TIME_GAP_MS - 1]);
  });
  it("말이 아닌 줄은 건너뛰고 앞 말과 잰다", () => {
    const a = at(18, 10, 0);
    expect(timeMarks([null, a, null, a + 1000, null, a + 2 * TIME_GAP_MS])).toEqual([null, a, null, null, null, a + 2 * TIME_GAP_MS]);
  });
  it("빈 목록", () => expect(timeMarks([])).toEqual([]));
});

describe("timeMarkText", () => {
  const now = at(18, 16, 30);
  it("오늘은 시각만", () => expect(timeMarkText(at(18, 14, 40), now, "ko")).toBe("오후 2:40"));
  it("지난 날은 년 · 월 · 일까지", () => expect(timeMarkText(at(17, 23, 26), now, "ko")).toBe("2026년 12월 17일 오후 11:26"));
});
