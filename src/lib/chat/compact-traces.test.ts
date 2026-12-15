import { describe, expect, it } from "vitest";
import { COMPACT_TRACES_MAX, addCompactTrace, compactAfterOf, measureCompactTrace, shownCompactTraces } from "./compact-traces";
import { CliSettingsAsks, SETTINGS_WAIT_MS, cliSettingsWanted } from "./cli-settings-ask";
import type { LiveEntry } from "$lib/side-chat-live";

const notice = (n: number, code: string): LiveEntry => ({ kind: "notice", code, detail: null, n });

describe("압축 흔적 줄", () => {
  it("끝 하나 = 흔적 하나(알림 줄과 같은 꼴) · 상한 밖은 오래된 것부터", () => {
    const one = addCompactTrace([], 36241, 8335, 10);
    expect(one).toEqual([{ key: expect.stringMatching(/^cp\d+$/), at: 10, detail: "36241>8335", after: null }]);
    let list = one;
    for (let i = 0; i < COMPACT_TRACES_MAX + 3; i++) list = addCompactTrace(list, i, null, 20 + i);
    expect(list).toHaveLength(COMPACT_TRACES_MAX);
    expect(list.at(-1)?.at).toBe(20 + COMPACT_TRACES_MAX + 2);
    expect(new Set(list.map((x) => x.key)).size).toBe(COMPACT_TRACES_MAX);
  });

  it("꼬리에 끝 알림이 있는 동안은 그 수만큼 최근 것을 그리지 않는다 · 다른 알림은 세지 않는다", () => {
    const list = addCompactTrace(addCompactTrace([], 1, 2, 1), 3, 4, 2);
    expect(shownCompactTraces(list, [notice(1, "compacted")])).toEqual([{ key: list[0].key, at: 1 }]);
    expect(shownCompactTraces(list, [notice(1, "compacting"), notice(2, "compact-failed")])).toHaveLength(2);
    expect(shownCompactTraces(list, [notice(1, "compacted"), notice(2, "compacted"), notice(3, "compacted")])).toEqual([]);
  });

  it("압축 뒤 크기 = 그 뒤 처음 잰 값 · 압축 전 값(`preCompact`)과 두 번째 값은 받지 않는다", () => {
    const list = addCompactTrace([], 371000, 9000, 1);
    expect(measureCompactTrace(list, 371000, "preCompact")).toBe(list);
    const done = measureCompactTrace(list, 46000, "turn");
    expect(done.map((x) => x.after)).toEqual([46000]);
    expect(measureCompactTrace(done, 80000, "turn")).toBe(done);
    expect(measureCompactTrace([], 1, "turn")).toEqual([]);
    expect(measureCompactTrace(addCompactTrace(done, 90000, null, 2), 30000, "tokenUsage").map((x) => x.after)).toEqual([46000, 30000]);
  });

  it("꼬리 알림의 뒤 크기 — 끝에서부터 맞춘다 · 이 창이 못 본 압축은 없음", () => {
    const list = addCompactTrace(measureCompactTrace(addCompactTrace([], 1, 2, 1), 7, "turn"), 3, 4, 2);
    const tail = [notice(5, "compacted"), notice(8, "compacting"), notice(9, "compacted")];
    expect(compactAfterOf(list, tail, 5)).toBe(7);
    expect(compactAfterOf(list, tail, 9)).toBeNull();
    expect(compactAfterOf([], tail, 5)).toBeNull();
  });
});

describe("모델 메뉴의 설정 읽기", () => {
  it("Claude · 산 프로세스 · 고른 모델 없음만", () => {
    expect(cliSettingsWanted("claude", "", "ready")).toBe(true);
    expect(cliSettingsWanted("claude", "", "running")).toBe(true);
    expect(cliSettingsWanted("claude", "opus", "ready")).toBe(false);
    expect(cliSettingsWanted("codex", "", "ready")).toBe(false);
    expect(cliSettingsWanted("claude", "", "stopped")).toBe(false);
    expect(cliSettingsWanted("claude", "", "starting")).toBe(false);
  });

  it("답 · 시한 전에는 다시 보내지 않는다 · 거짓 · 실패는 곧바로 푼다", async () => {
    const asks = new CliSettingsAsks();
    let sent = 0;
    const ok = async () => (++sent, true);
    expect(await asks.ask("a", ok)).toBe(true);
    expect(await asks.ask("a", ok)).toBe(false);
    expect(await asks.ask("b", ok)).toBe(true);
    asks.done("a");
    expect(await asks.ask("a", ok)).toBe(true);
    expect(sent).toBe(3);
    expect(await asks.ask("c", async () => false)).toBe(false);
    expect(await asks.ask("c", ok)).toBe(true);
    expect(
      await asks.ask("d", async () => {
        throw new Error("[not-ready] x");
      }),
    ).toBe(false);
    expect(await asks.ask("d", ok)).toBe(true);
    expect(SETTINGS_WAIT_MS).toBe(15_000);
  });
});
