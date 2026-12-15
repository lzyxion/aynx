// 스웜 상태 문구의 순수 판정 — 작업 수 · 재시작 뒤 상태 · 앱을 켤 때 알릴 스웜.
import { describe, expect, it } from "vitest";
import { ko } from "$lib/i18n/ko/index";
import { en } from "$lib/i18n/en/index";
import { albumEndKind, changeAction, runStatePhrase, shownRunState, interruptedAlbums, trackCountText, type RunState } from "$lib/orchestration/model";

const tr = ((key: string) => key) as never;

describe("수 문구", () => {
  const lang = (table: Record<string, string>) =>
    ((key: string, p?: Record<string, string | number>) => table[key.replace(/^orch\./, "")].replace("{n}", String(p?.n))) as never;
  it("영어는 1 일 때 단수", () => {
    const tr = lang(en.orch as Record<string, string>);
    expect([0, 1, 2].map((n) => trackCountText(n, tr))).toEqual(["0 tasks", "1 task", "2 tasks"]);
  });
  it("한국어 작업 수는 어디서나 '작업 n' 한 가지", () => {
    const tr = lang(ko.orch as Record<string, string>);
    expect([0, 1, 2].map((n) => trackCountText(n, tr))).toEqual(["작업 0", "작업 1", "작업 2"]);
  });
});

describe("shownRunState — 사람에게 보일 상태", () => {
  it("서버 재시작 뒤에는 재시작 전의 끝난 상태 · 그 밖은 그대로", () => {
    expect(shownRunState("orphaned", "done")).toBe("done");
    expect(shownRunState("orphaned", "stopped")).toBe("stopped");
    expect(shownRunState("orphaned", "running")).toBe("orphaned");
    expect(shownRunState("orphaned", null)).toBe("orphaned");
    expect(shownRunState("running", null)).toBe("running");
  });

  it("읽기 전용 띠는 돌던 중 멈춘 스웜에만", () => {
    const phrase = (previousState: RunState | null) => runStatePhrase({ state: "orphaned", pauseReason: null, previousState }, tr);
    expect(phrase("done")).toBeNull();
    expect(phrase("stopped")).toBeNull();
    expect(phrase("running")).not.toBeNull();
    expect(phrase(null)).not.toBeNull();
  });

  it("앱을 켤 때 알릴 스웜 = 돌던 중 멈춘 것만", () => {
    const r = (orphaned: boolean, previousState?: string | null) => ({ orphaned, previousState });
    const list = [r(true, "done"), r(true, "stopped"), r(true, "stopping"), r(true, null), r(true), r(false, "running"), r(true, "running"), r(true, "paused")];
    expect(interruptedAlbums(list).map((x) => x.previousState)).toEqual(["running", "paused"]);
  });
});

describe("보관 사건", () => {
  it("보던 스웜이 복원되면 seq 가 같아도 다시 읽는다 · 보관되면 닫힌다", () => {
    expect(changeAction({ runId: "r", seq: 5, archive: true }, "r", 5)).toBe("refetch");
    expect(changeAction({ runId: "r", seq: 5, archive: true, closed: true }, "r", 5)).toBe("closed");
    expect(changeAction({ runId: "x", seq: 5, archive: true }, "r", 5)).toBe("skip");
    expect(changeAction({ runId: "r", seq: 5 }, "r", 5)).toBe("skip");
  });
});

describe("대화 안 끝 표지 — 진행 칸과 같은 판정", () => {
  it("버림이 먼저 · done 만 완료 · 나머지는 중단 · 재시작 뒤 orphaned 는 앞 상태", () => {
    expect(albumEndKind("done", null, true)).toBe("discarded");
    expect(albumEndKind("stopped", null, true)).toBe("discarded");
    expect(albumEndKind("done", null, false)).toBe("done");
    expect(albumEndKind("stopped", null, undefined)).toBe("stopped");
    expect(albumEndKind("orphaned", "done", false)).toBe("done");
    expect(albumEndKind("orphaned", "stopped", false)).toBe("stopped");
    expect(albumEndKind("orphaned", "running", false)).toBe("stopped");
  });
});
