import { describe, expect, it } from "vitest";
import { emptyAgentSignals } from "$lib/agent-status";
import { aiTileTitleOn, titleRead, TITLE_RETRY_MS, turnRunning, type TitleReadKeys } from "./ai-tile-title-rule";

describe("터미널 AI 타일 머리줄 대화 제목 — 판정", () => {
  it("로컬과 별칭이 있는 SSH의 Claude · Codex만 제목을 읽는다", () => {
    for (const cli of ["claude", "codex"]) {
      expect(aiTileTitleOn({ kind: "local" }, cli)).toBe(true);
      expect(aiTileTitleOn({ kind: "ssh", alias: "host" }, cli)).toBe(true);
      expect(aiTileTitleOn({ kind: "ssh", alias: " " }, cli)).toBe(false);
      expect(aiTileTitleOn({ kind: "ssh", alias: "host", adhoc: { host: "host" } }, cli)).toBe(false);
      expect(aiTileTitleOn({ kind: "chat" }, cli)).toBe(false);
    }
    for (const cli of [null, "agy"]) expect(aiTileTitleOn({ kind: "local" }, cli)).toBe(false);
  });

  it("턴이 도는 중 — 시작이 마지막 멈춤보다 늦을 때만", () => {
    const sig = emptyAgentSignals();
    expect(turnRunning(null)).toBe(false);
    expect(turnRunning(sig)).toBe(false);
    expect(turnRunning({ ...sig, signalRunningAt: 10 })).toBe(true);
    expect(turnRunning({ ...sig, signalRunningAt: 10, signalStopAt: 20 })).toBe(false);
    expect(turnRunning({ ...sig, signalRunningAt: 30, signalStopAt: 20 })).toBe(true);
  });

  it("다시 읽기는 횟수가 묶여 있다", () => {
    expect(TITLE_RETRY_MS.length).toBeGreaterThan(0);
    expect(TITLE_RETRY_MS.length).toBeLessThanOrEqual(3);
  });
});

describe("titleRead — 제목을 읽는 때(로컬 · 원격 같은 판정)", () => {
  const k = (o: Partial<TitleReadKeys> = {}): TitleReadKeys => ({ link: "claude\u0000c1", sessionId: 7, running: false, stopAt: null, ...o });

  it("연결 · 세션이 없으면 읽지 않는다", () => {
    expect(titleRead(null, k({ link: null }), false)).toBe(false);
    expect(titleRead(null, k({ sessionId: null }), false)).toBe(false);
    expect(titleRead(k(), k({ sessionId: null, stopAt: 5 }), false)).toBe(false);
  });

  it("처음 · 연결이 바뀜 · 세션이 다시 붙음 → 읽는다(제목을 알아도)", () => {
    expect(titleRead(null, k(), true)).toBe(true);
    expect(titleRead(k(), k({ link: "claude\u0000c2" }), true)).toBe(true);
    expect(titleRead(k({ sessionId: null }), k(), true)).toBe(true);
    expect(titleRead(k({ sessionId: 7 }), k({ sessionId: 8 }), true)).toBe(true);
  });

  it("멈춤 신호가 바뀌면 읽는다 · 신호를 잊는 쪽(null)은 아니다", () => {
    expect(titleRead(k({ stopAt: 1 }), k({ stopAt: 2 }), true)).toBe(true);
    expect(titleRead(k(), k({ stopAt: 2 }), true)).toBe(true);
    expect(titleRead(k({ stopAt: 2 }), k({ stopAt: null }), false)).toBe(false);
  });

  it("턴이 막 시작됐을 때는 제목을 모를 때만 읽는다", () => {
    expect(titleRead(k({ running: false }), k({ running: true }), false)).toBe(true);
    expect(titleRead(k({ running: false }), k({ running: true }), true)).toBe(false);
    expect(titleRead(k({ running: true }), k({ running: false }), false)).toBe(false);
  });

  it("도는 중에 running 이 그대로면(도구 신호) 제목을 몰라도 읽지 않는다", () => {
    expect(titleRead(k({ running: true, stopAt: 2 }), k({ running: true, stopAt: 2 }), false)).toBe(false);
    expect(titleRead(k({ running: true }), k({ running: true }), false)).toBe(false);
  });
});
