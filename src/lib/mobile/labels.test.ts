import { describe, expect, it } from "vitest";
import { mostUrgentAgent, pillMarks, positionChip, tileLabel, tileParts, workspaceChips } from "./labels";

describe("모바일 라벨(10-16 · 고르기 화면 10-20)", () => {
  it("AI 타일은 에이전트 이름이 굵은 토막, 폴더가 덧말", () => {
    expect(tileParts("Claude Code", { ai: "claude", agent: "running", folder: "proj" })).toEqual({ name: "Claude Code", sub: "proj" });
    expect(tileLabel("Codex", { ai: "codex", agent: "finished", folder: "api" })).toBe("Codex · api");
  });

  it("일반 셸은 셸 이름(+폴더) — 보이는 모습이 없으면 덧말도 없다", () => {
    expect(tileLabel("PowerShell 7", { folder: "proj" })).toBe("PowerShell 7 · proj");
    expect(tileParts("PowerShell 7", null)).toEqual({ name: "PowerShell 7", sub: "" });
  });

  it("원격 AI 타일은 호스트가 덧말 앞 — 폴더만 덧붙이고 같은 낱말은 겹치지 않는다", () => {
    expect(tileParts("Claude Code · dev-01", { ai: "claude", folder: "src" })).toEqual({ name: "Claude Code", sub: "dev-01 · src" });
    expect(tileLabel("dev-01", { folder: "dev-01" })).toBe("dev-01");
  });

  it("프로젝트 타일은 워크트리가 폴더보다 앞 — 브랜치를 모르면 폴더 이름 · 같은 낱말은 한 번만", () => {
    const place = { projectId: "p", path: "C:/work/api-wt/login" };
    const branched = { ...place, branch: "feat/login" };
    expect(tileParts("Claude Code", { ai: "claude", folder: "src", place: branched })).toEqual({ name: "Claude Code", sub: "feat/login · src" });
    expect(tileParts("Claude Code", { ai: "claude", folder: "login", place })).toEqual({ name: "Claude Code", sub: "login" });
    expect(tileParts("Claude Code · dev-01", { place: branched }).sub).toBe("dev-01 · feat/login");
    expect(tileLabel("feat/login", { place: branched })).toBe("feat/login");
    expect(tileLabel("api · feat/login", { place: branched })).toBe("api · feat/login");
  });

  it("이 창이 읽은 브랜치를 넘기면 거울의 이름을 이긴다", () => {
    expect(tileParts("Codex", { place: { projectId: "p", path: "C:/wt/a" } }, "feat/a").sub).toBe("feat/a");
  });

  it("위치 칩 — 타일이 하나면 탭 번호만, 둘 이상이면 탭 · 타일/수", () => {
    expect(positionChip(2, 1, 1)).toBe("2");
    expect(positionChip(1, 2, 3)).toBe("1 · 2/3");
    expect(positionChip(0, 1, 1)).toBe("");
  });
});

describe("위 띠의 위치 칩", () => {
  const states: Record<string, "running" | "permission" | "finished"> = { b: "running", c: "permission", x: "finished", y: "permission" };
  const of = (id: string) => states[id];
  it("타일마다 점 — 지금 타일과 도는 중은 표시하지 않고 · 다른 탭은 따로", () => {
    expect(pillMarks(["a", "b", "c"], "a", ["x"], of)).toEqual({
      dots: [
        { id: "a", current: true, waiting: null },
        { id: "b", current: false, waiting: null },
        { id: "c", current: false, waiting: "permission" },
      ],
      elsewhere: "finished",
    });
    expect(pillMarks(["c", "a"], "c", [], of).dots?.[0]).toEqual({ id: "c", current: true, waiting: null });
    expect(pillMarks(["a", "b"], "a", ["b"], of).elsewhere).toBeNull();
  });
  it("타일이 하나이거나 여섯 이상이면 점 줄이 없고 · 많을 때는 이 탭의 다른 타일도 모서리 점이 말한다", () => {
    expect(pillMarks(["a"], "a", ["x", "y"], of)).toEqual({ dots: null, elsewhere: "permission" });
    expect(pillMarks(["a", "1", "2", "3", "4", "c"], "a", [], of)).toEqual({ dots: null, elsewhere: "permission" });
    expect(pillMarks(["a", "1", "2", "3", "4", "c"], "c", [], of).elsewhere).toBeNull();
  });
});

describe("워크스페이스 칩(10-20)", () => {
  it("가장 급한 에이전트 상태 — 권한 대기 > 안 본 끝 > 실행 중", () => {
    expect(mostUrgentAgent(["running", "finished", undefined])).toBe("finished");
    expect(mostUrgentAgent(["running", "permission", "finished"])).toBe("permission");
    expect(mostUrgentAgent([null, undefined])).toBeNull();
    expect(mostUrgentAgent([])).toBeNull();
  });

  it("순서 그대로 · 탭 수 · 점 · 고른 칩 — cold 는 저장된 탭 수 · 점 없음", () => {
    const rows = [
      { id: "w1", name: "Home" },
      { id: "w2", name: "회사" },
      { id: "w3", name: "개인", cold: true, tabCount: 2 },
    ];
    const tabs = [
      { workspaceId: "w1", paneIds: ["a", "b"] },
      { workspaceId: "w2", paneIds: ["c"] },
      { workspaceId: "w2", paneIds: ["d"] },
      { workspaceId: "w3", paneIds: ["e"] }, // cold 의 탭은 세지 않는다(오면 안 되지만)
    ];
    const agents: Record<string, "running" | "permission"> = { a: "running", d: "permission", e: "permission" };
    expect(workspaceChips(rows, tabs, (id) => agents[id], "w2")).toEqual([
      { id: "w1", name: "Home", tabs: 1, cold: false, agent: "running", selected: false },
      { id: "w2", name: "회사", tabs: 2, cold: false, agent: "permission", selected: true },
      { id: "w3", name: "개인", tabs: 2, cold: true, agent: null, selected: false },
    ]);
  });
});
