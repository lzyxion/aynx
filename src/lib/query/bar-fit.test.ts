import { describe, expect, it } from "vitest";
import { DROP_ORDER, fitRunLine, runLineWidth, textPx, txLive, type RunLineFit, type RunLineIn } from "./bar-fit";

const MODE = { long: ["자동", "수동 커밋"] as [string, string], short: ["자동", "수동"] as [string, string] };
const MODE_EN = { long: ["Auto", "Manual commit"] as [string, string], short: ["Auto", "Manual"] as [string, string] };
const TX = (working: boolean) => ({ begin: "시작", commit: "커밋", rollback: "되돌리기", working });
const CHIP = "트랜잭션 활성화";

function line(over: Partial<RunLineIn> = {}): RunLineIn {
  return {
    width: 2000,
    mode: MODE,
    tx: null,
    chip: null,
    ask: true,
    elapsed: null,
    script: "스크립트 실행",
    run: "실행",
    ...over,
  };
}

/** 수동 · 작업 없음 */
const manual = (over: Partial<RunLineIn> = {}) => line({ tx: TX(false), ...over });
/** 작업 중 — 스위치는 숨고 칩이 선다 */
const working = (over: Partial<RunLineIn> = {}) => line({ mode: null, tx: TX(true), chip: CHIP, ...over });

const ALL: RunLineFit = { modeLong: true, idleTx: true, chipLabel: true, txLabels: true, scriptLabel: true };
const NONE: RunLineFit = { modeLong: false, idleTx: false, chipLabel: false, txLabels: false, scriptLabel: false };
const shown = (f: RunLineFit) => Object.values(f).filter(Boolean).length;

describe("textPx — 글자 폭 어림", () => {
  it("한글 11 · 빈칸 3 · 나머지 6.5", () => {
    expect(textPx("실행")).toBe(22);
    expect(textPx("a b")).toBe(16);
  });
});

describe("DROP_ORDER — 빼는 순서", () => {
  it("스위치 긴 글자 → 못 누르는 단추 → 칩 글자 → 작업 단추 글자 → 스크립트 글자", () => {
    expect(DROP_ORDER).toEqual(["modeLong", "idleTx", "chipLabel", "txLabels", "scriptLabel"]);
  });
});

describe("txLive — 지금 누를 수 있는 작업 단추", () => {
  it("작업 없음 = 시작 · 작업 중 = 커밋 · 되돌리기", () => {
    expect(txLive(false, "begin")).toBe(true);
    expect(txLive(false, "commit")).toBe(false);
    expect(txLive(true, "begin")).toBe(false);
    expect(txLive(true, "rollback")).toBe(true);
  });
});

describe("fitRunLine — 접기", () => {
  it("넓으면 다 · 폭을 모르면 다", () => {
    expect(fitRunLine(manual())).toEqual(ALL);
    expect(fitRunLine(manual({ width: 0 }))).toEqual(ALL);
  });

  it("좁아질수록 순서대로 빠진다(수동 · 작업 없음)", () => {
    const full = runLineWidth(manual(), ALL);
    expect(fitRunLine(manual({ width: full + 8 }))).toEqual(ALL);
    const f1 = fitRunLine(manual({ width: full + 7 }));
    expect(f1.modeLong).toBe(false);
    expect(f1.idleTx).toBe(true);
    expect(fitRunLine(manual({ width: 100 }))).toEqual(NONE);
  });

  it("자동(작업 단추 없음)은 스위치 · AI · 스크립트 · 실행뿐이라 좁은 타일에서도 거의 다 남는다", () => {
    expect(runLineWidth(line(), ALL)).toBeLessThan(runLineWidth(manual(), ALL));
    expect(fitRunLine(line({ width: 360 }))).toEqual(ALL);
  });

  it("작업 중 — 칩 글자는 작업 단추 글자보다 먼저 빠지고 점은 남는다", () => {
    const b = working();
    const noLabel = runLineWidth(b, { ...ALL, chipLabel: false });
    expect(runLineWidth(b, ALL) - noLabel).toBe(5 + textPx(CHIP));
    const f = fitRunLine({ ...b, width: runLineWidth(b, { ...ALL, idleTx: false }) + 7 });
    expect(f).toMatchObject({ idleTx: false, chipLabel: false, txLabels: true });
  });

  it("좁으면 못 누르는 작업 단추를 숨긴다", () => {
    const b = manual();
    expect(runLineWidth(b, { ...ALL, modeLong: false, idleTx: false })).toBeLessThan(runLineWidth(b, { ...ALL, modeLong: false }));
  });

  it("[실행] 글자는 빠지지 않는다", () => {
    const f = fitRunLine(working({ width: 10 }));
    expect(f).toEqual(NONE);
    expect(runLineWidth(working(), f)).toBeGreaterThan(textPx("실행"));
  });

  it("어느 폭(320~1400px · 한/영 · 작업 없음/중)에서도 다 빼고 남는 최소 폭보다 넓으면 넘지 않는다", () => {
    const cases: RunLineIn[] = [
      line(),
      manual(),
      working(),
      manual({ mode: MODE_EN, tx: { begin: "Begin", commit: "Commit", rollback: "Roll back", working: false }, script: "Run script", run: "Run" }),
      working({ tx: { begin: "Begin", commit: "Commit", rollback: "Roll back", working: true }, chip: "Transaction active", script: "Run script", run: "Run" }),
      manual({ elapsed: "12.3s", run: "취소" }),
      line({ mode: null }),
    ];
    for (const c of cases) {
      const floor = runLineWidth(c, NONE);
      for (let w = 320; w <= 1400; w += 7) {
        const b = { ...c, width: w };
        const f = fitRunLine(b);
        if (w >= floor + 8) expect(runLineWidth(b, f)).toBeLessThanOrEqual(w);
      }
    }
  });

  it("폭이 늘면 보이는 것이 줄지 않는다(접힘이 떨지 않는다)", () => {
    for (const c of [line(), manual(), working()]) {
      let prev = -1;
      for (let w = 200; w <= 1200; w += 5) {
        const n = shown(fitRunLine({ ...c, width: w }));
        expect(n).toBeGreaterThanOrEqual(prev);
        prev = n;
      }
    }
  });
});
