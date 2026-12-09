import { describe, expect, it } from "vitest";
import { countOn, ruleChipParts } from "$lib/settings/notify-view";

describe("설정 › 알림 첫 화면 요약", () => {
  it("켜진 수 — 스위치는 켬 · 숫자 칸은 0 보다 크면", () => {
    expect(countOn([])).toBe(0);
    expect(countOn([true, false, 60, 0, true, Number.NaN])).toBe(3);
    expect(countOn([false, 0, -1])).toBe(0);
  });

  it("규칙 칩 — 항상 · 자리 비움 시 · N분 · 0 이면 가림막", () => {
    expect(ruleChipParts("always", 5)).toEqual([{ key: "settings.messenger.when.always" }]);
    expect(ruleChipParts("away", 5)).toEqual([
      { key: "settings.messenger.when.away" },
      { key: "settings.messenger.rules.minutes", n: 5 },
    ]);
    expect(ruleChipParts("away", 0)).toEqual([{ key: "settings.messenger.when.away" }, { key: "settings.messenger.rules.veil" }]);
  });
});
