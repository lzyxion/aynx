import { describe, expect, it } from "vitest";
import { sideChatModelChoices, sideChatEffortChoices } from "./model-choices";

describe("sideChatModelChoices", () => {
  it("지금 값 → 설정 기본 → 제안 순서 · 중복과 빈 값은 걷는다", () => {
    expect(sideChatModelChoices("x-2", "x-1", ["x-1", "x-3"])).toEqual(["x-2", "x-1", "x-3"]);
    expect(sideChatModelChoices("", null, [])).toEqual([]);
    expect(sideChatModelChoices("", undefined, ["opus", "opus"])).toEqual(["opus"]);
  });

  it("모양이 틀린 값(셸 글자 · 64자 넘음)은 싣지 않는다", () => {
    expect(sideChatModelChoices("a b", "x;rm", ["ok-1", "y".repeat(65)])).toEqual(["ok-1"]);
  });
});

describe("sideChatEffortChoices", () => {
  const FALLBACK = ["", "low", "medium", "high"];

  it("악수가 그 모델의 목록을 알렸으면 그것 · 빈 모델은 열쇠 \"\"(지금 뜬 CLI 기본 모델)", () => {
    const efforts = { "": ["low", "max"], sonnet: ["low", "high", "xhigh"], "claude-haiku-4-5-20251001": [] };
    expect(sideChatEffortChoices(efforts, "sonnet", FALLBACK)).toEqual(["low", "high", "xhigh"]);
    expect(sideChatEffortChoices(efforts, "", FALLBACK)).toEqual(["low", "max"]);
  });

  it("빈 목록 = 강도를 받지 않는 모델(칩을 숨긴다)", () => {
    expect(sideChatEffortChoices({ old: [] }, "old", FALLBACK)).toEqual([]);
  });

  it("악수 전이거나 모르는 모델은 앱의 CLI 별 목록(빈 값 줄은 빼고) · 모양이 틀린 값은 걷는다", () => {
    expect(sideChatEffortChoices(null, "opus", FALLBACK)).toEqual(["low", "medium", "high"]);
    expect(sideChatEffortChoices({ sonnet: ["low"] }, "custom-1", FALLBACK)).toEqual(["low", "medium", "high"]);
    expect(sideChatEffortChoices({ m: ["a b", "low", "low"] }, "m", FALLBACK)).toEqual(["low"]);
    // `__proto__` 같은 이름이 목록을 지어내지 않는다
    expect(sideChatEffortChoices({}, "constructor", FALLBACK)).toEqual(["low", "medium", "high"]);
  });
});
