// 앨범 공용 순수 함수(`model/library.ts`) — 트랙 번호 · 병합 명령 · 도는 앨범 판정.
import { describe, expect, it } from "vitest";
import { albumLive, mergeCommand, trackNo } from "./model";

describe("화면 표기", () => {
  it("트랙 번호 = #n (번호 없으면 —)", () => {
    expect([trackNo(2), trackNo(0)]).toEqual(["#2", "—"]);
  });
  it("병합 명령(복사만)", () => expect(mergeCommand("orch-aaaa-int")).toBe("git merge --no-ff orch-aaaa-int"));
  it("도는 앨범 = 도는 · 멈춘 · 멈추는 중", () => {
    expect(["running", "paused", "stopping", "done", "stopped", "orphaned"].map((state) => albumLive({ state } as never))).toEqual([true, true, true, false, false, false]);
  });
});
