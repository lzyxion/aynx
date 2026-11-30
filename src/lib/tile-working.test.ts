import { describe, expect, it } from "vitest";
import { tileWorking, type TileWorkInput } from "./tile-working";

const base: TileWorkInput = { kind: "local", chatBusy: false, agentLive: false, agent: null, shell: null };
const at = (over: Partial<TileWorkInput>) => tileWorking({ ...base, ...over });

describe("닫으면 멈추는 일을 하는 타일", () => {
  it("채팅 타일 — 바쁨(턴 · 띄우는 중 · 권한 대기)만 본다", () => {
    expect(at({ kind: "chat", chatBusy: true })).toBe(true);
    expect(at({ kind: "chat", chatBusy: false, agent: "running", shell: "running" })).toBe(false);
  });
  it.each(["local", "ssh"] as const)("터미널 AI 타일(%s) — running · permission 은 일하는 중 · finished · 점 없음은 쉬는 중", (kind) => {
    expect(at({ kind, agentLive: true, agent: "running" })).toBe(true);
    expect(at({ kind, agentLive: true, agent: "permission" })).toBe(true);
    expect(at({ kind, agentLive: true, agent: "finished" })).toBe(false);
    expect(at({ kind, agentLive: true, agent: null })).toBe(false);
  });
  it("AI 가 도는 셸의 셸 상태는 보지 않는다 — CLI 가 늘 도는 명령이다", () => {
    expect(at({ agentLive: true, agent: null, shell: "running" })).toBe(false);
    expect(at({ agentLive: true, agent: "finished", shell: "running" })).toBe(false);
  });
  it.each(["local", "ssh"] as const)("일반 셸 타일(%s) — 명령 실행 중만 · 끝난 명령 · 모름은 쉬는 중", (kind) => {
    expect(at({ kind, shell: "running" })).toBe(true);
    expect(at({ kind, shell: "ok" })).toBe(false);
    expect(at({ kind, shell: "fail" })).toBe(false);
    expect(at({ kind, shell: null })).toBe(false);
  });
  it("세션 없는 타일은 묻지 않는다", () => {
    expect(at({ kind: "doc", shell: "running", agent: "running", agentLive: true, chatBusy: true })).toBe(false);
    expect(at({ kind: "start" })).toBe(false);
  });
});
