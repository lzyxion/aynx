import { describe, expect, it } from "vitest";
import { launchItems, MOBILE_BROWSE_KINDS, openAliases, recentHostRows, recentProjectIds, sheetAiForm, sheetHereBlock } from "./launch";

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
