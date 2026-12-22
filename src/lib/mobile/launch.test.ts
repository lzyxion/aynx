import { describe, expect, it } from "vitest";
import type { AgentStatus } from "$lib/agent-status";
import { folderKeyFor, projectDots, projectFolders, type DockFolder } from "$lib/dock-dots";
import type { Project, WorktreeInfo } from "$lib/projects";
import {
  launchItems,
  MOBILE_BROWSE_KINDS,
  openAliases,
  recentHostRows,
  recentProjectIds,
  sheetAiForm,
  sheetHereBlock,
  worktreeMarks,
  worktreeSummary,
} from "./launch";

describe("둘러보기 칸 순서", () => {
  it("런처 독과 같은 프로젝트 · 호스트 · DB 순서다", () => {
    expect(MOBILE_BROWSE_KINDS).toEqual(["projects", "hosts", "db"]);
  });
});

describe("새 탭 시트의 새 타일 칸", () => {
  it("기본 셸 · AI 마다 · 로컬 파일 · 브라우저 순서 — 같은 AI 는 한 번", () => {
    const items = launchItems({
      shellId: "pwsh",
      shellName: "PowerShell",
      ai: [
        { id: "claude", command: "claude", name: "Claude Code" },
        { id: "codex", command: "codex", name: "Codex" },
        { id: "claude", command: "claude", name: "Claude Code" },
      ],
      filesName: "로컬 파일",
      webName: "브라우저",
    });
    expect(items.map((i) => i.key)).toEqual(["shell", "ai:claude", "ai:codex", "localfs", "web"]);
    expect(items[0]).toMatchObject({ kind: "shell", shellId: "pwsh", name: "PowerShell" });
    expect(items[1]).toMatchObject({ kind: "ai", command: "claude" });
  });

  it("AI 를 모두 끄면 셸 · 로컬 파일 · 브라우저 · 감지가 비면 셸 id 없음", () => {
    const items = launchItems({ shellId: null, shellName: "셸", ai: [], filesName: "파일", webName: "브라우저" });
    expect(items.map((i) => i.kind)).toEqual(["shell", "localfs", "web"]);
    expect(items[0]).toMatchObject({ shellId: null });
  });
});

describe("열기 시트의 AI 타일 모양", () => {
  it("채팅을 켜면 지원하는 CLI 는 설정한 모양으로 연다", () => {
    for (const id of ["claude", "codex", "agy"]) {
      expect(sheetAiForm(id, true, "chat")).toBe("chat");
      expect(sheetAiForm(id, true, "terminal")).toBe("terminal");
    }
  });

  it("채팅을 끄면 기본 모양이 채팅이어도 터미널로 연다", () => {
    expect(sheetAiForm("codex", false, "chat")).toBe("terminal");
  });

  it("채팅을 지원하지 않는 CLI 는 채팅을 켜도 터미널로 연다", () => {
    expect(sheetAiForm("gemini", true, "chat")).toBe("terminal");
  });
});

describe("최근 줄", () => {
  it("열린 SSH 별칭 — 설정 호스트의 SSH 타일만(소문자 · 빠른 접속 뺌)", () => {
    const s = openAliases([
      { kind: "ssh", alias: "Dev-01" },
      { kind: "ssh", alias: "q@x", adhoc: { host: "x" } },
      { kind: "local" },
      { kind: "ssh", alias: "  " },
    ]);
    expect([...s]).toEqual(["dev-01"]);
  });

  it("최근 호스트 — 앞에서 세 줄 · 연결 점 · 시각", () => {
    const rows = recentHostRows(
      [{ name: "a" }, { name: "B" }, { name: "c" }, { name: "d" }],
      (n) => (n === "a" ? 100 : null),
      new Set(["b"]),
    );
    expect(rows).toEqual([
      { name: "a", connected: false, at: 100 },
      { name: "B", connected: true, at: null },
      { name: "c", connected: false, at: null },
    ]);
  });

  it("최근 프로젝트 — 프로젝트마다 한 번 · 늦은 순 · 지금 목록에 있는 것만", () => {
    const opens = [
      { projectId: "p1", at: 10 },
      { projectId: "p2", at: 30 },
      { projectId: "gone", at: 40 },
      { projectId: "p1", at: 20 },
      { projectId: "p3", at: 5 },
      { projectId: "p4", at: 1 },
    ];
    expect(recentProjectIds(opens, new Set(["p1", "p2", "p3", "p4"]))).toEqual([
      { id: "p2", at: 30 },
      { id: "p1", at: 20 },
      { id: "p3", at: 5 },
    ]);
    expect(recentProjectIds([], new Set(["p1"]))).toEqual([]);
  });
});

describe("시트의 \"지금 탭에\" — 못 쓰는 자리(11-15)", () => {
  const at = { target: "w1", current: "w1", hasTab: true };
  it("원격 창에서 대상 워크스페이스를 보고 있고 탭이 있으면 쓸 수 있다", () => {
    expect(sheetHereBlock(at)).toBeNull();
    expect(sheetHereBlock({ ...at, target: null })).toBeNull();
  });
  it("대상이 다른(고르기 화면의 다른 · cold) 워크스페이스 · 탭 없음 = none", () => {
    expect(sheetHereBlock({ ...at, target: "w3" })).toBe("none");
    expect(sheetHereBlock({ ...at, hasTab: false })).toBe("none");
    expect(sheetHereBlock({ ...at, current: null })).toBe("none");
  });
});

describe("진행 중인 워크트리 — 접힌 프로젝트 줄 · 최근 줄의 부제", () => {
  const project = { id: "P", name: "api", host: null, path: "C:/work/api" } as Project;
  const wt = (path: string, branch: string | null): WorktreeInfo => ({ path, branch, head: null, bare: false, detached: branch === null }) as WorktreeInfo;
  const listed = projectFolders([project], () => ({
    state: "ok",
    list: [wt("C:/work/api", "main"), wt("C:/work/api-wt/login", "feat/login"), wt("C:/work/api-wt/pay", "feat/pay")],
  }));
  const unread = projectFolders([project], () => undefined);
  const key = folderKeyFor(null, () => null);
  const marksOf = (folders: DockFolder[], agents: [string, AgentStatus][], open: string[]) => {
    const panes = agents.map(([folder, state], i) => ({ id: `t${i}`, name: "Claude Code", state, host: null, start: null, current: folder }));
    const dots = projectDots(panes, folders, () => null, (k) => k);
    return worktreeMarks("P", folders, dots, (path) => open.some((o) => key(o) === key(path)), key);
  };

  it("열린 것이 없으면 부제를 바꾸지 않는다", () => {
    expect(marksOf(listed, [], [])).toEqual([]);
    expect(worktreeSummary([])).toBeNull();
  });

  it("열리기만 한 워크트리도 이름이 나온다 · 본 폴더는 브랜치 이름으로", () => {
    expect(worktreeSummary(marksOf(listed, [], ["C:/work/api-wt/pay"]))).toEqual({ name: "feat/pay", more: 0 });
    expect(worktreeSummary(marksOf(listed, [], ["C:/work/api"]))).toEqual({ name: "main", more: 0 });
  });

  it("여럿이면 가장 급한 것이 앞 — 권한 대기 > 완료 > 실행 중 > 열림", () => {
    const open = ["C:/work/api", "C:/work/api-wt/login", "C:/work/api-wt/pay"];
    expect(worktreeSummary(marksOf(listed, [["C:/work/api-wt/login/src", "running"], ["C:/work/api-wt/pay", "permission"]], open))).toEqual({ name: "feat/pay", more: 2 });
    expect(worktreeSummary(marksOf(listed, [["C:/work/api-wt/login", "running"]], open))).toEqual({ name: "feat/login", more: 2 });
  });

  it("한 폴더의 여러 타일은 한 줄 — 상태는 가장 급한 것", () => {
    const marks = marksOf(listed, [["C:/work/api-wt/login", "running"], ["C:/work/api-wt/login/a", "finished"]], []);
    expect(marks).toEqual([{ name: "feat/login", tail: "login", open: false, agent: "finished" }]);
  });

  it("목록을 못 읽어도 거울의 자리로 이름이 나온다 — 목록이 있으면 같은 폴더를 두 번 세지 않는다", () => {
    const mirrored: DockFolder = { projectId: "P", host: null, path: "C:\\work\\api-wt\\login", worktree: "C:\\work\\api-wt\\login", label: "login", main: false };
    const agents: [string, AgentStatus][] = [["C:/work/api-wt/login", "running"]];
    expect(worktreeSummary(marksOf([...unread, mirrored], agents, []))).toEqual({ name: "login", more: 0 });
    expect(worktreeSummary(marksOf([...listed, mirrored], agents, []))).toEqual({ name: "feat/login", more: 0 });
  });

  it("브랜치를 모르는 본 폴더 하나뿐이면 원래 부제 · 다른 것과 함께면 폴더 이름", () => {
    expect(worktreeSummary(marksOf(unread, [["C:/work/api", "running"]], []))).toBeNull();
    const other: DockFolder = { projectId: "P", host: null, path: "C:/work/api-wt/pay", worktree: "C:/work/api-wt/pay", label: "feat/pay", main: false };
    expect(worktreeSummary(marksOf([...unread, other], [["C:/work/api", "permission"]], ["C:/work/api-wt/pay"]))).toEqual({ name: "api", more: 1 });
  });
});
