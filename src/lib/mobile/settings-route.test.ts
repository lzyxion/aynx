import { describe, expect, it } from "vitest";
import { parentView, viewDepth, viewForSection, type MobileSettingsView } from "./settings-route";
import { mcpGroups, pairedDay, stepAlong, termThemeGroups, termThemeName, thisDeviceFirst } from "./settings-view";
import { SETTINGS_SECTIONS } from "$lib/settings-index";

describe("폰 설정 화면 지도", () => {
  it("뒤로는 한 칸씩 — 터미널 테마 → 터미널 → 전체 설정 → 첫 화면 → 닫힘", () => {
    const chain: (MobileSettingsView | null)[] = [];
    for (let v: MobileSettingsView | null = "term-theme"; v !== null; v = parentView(v)) chain.push(v);
    chain.push(null);
    expect(chain).toEqual(["term-theme", "terminal", "full", "main", null]);
  });

  it("키 띠 · 앱 업데이트는 첫 화면 아래 · 알림은 전체 설정 아래", () => {
    expect(parentView("keys")).toBe("main");
    expect(parentView("app-update")).toBe("main");
    expect(parentView("notify")).toBe("full");
    for (const v of ["theme", "terminal", "ai", "mcp", "security", "remote"] as const) expect(parentView(v)).toBe("full");
  });

  it("깊이 = 첫 화면에서 들어온 칸 수", () => {
    expect(viewDepth("main")).toBe(0);
    expect(viewDepth("keys")).toBe(1);
    expect(viewDepth("full")).toBe(1);
    expect(viewDepth("mcp")).toBe(2);
    expect(viewDepth("term-theme")).toBe(3);
  });
});

describe("섹션 → 폰 화면", () => {
  it("폰 화면이 있는 섹션", () => {
    expect(viewForSection("theme")).toEqual({ view: "theme", homeOnly: false });
    expect(viewForSection("terminal")).toEqual({ view: "terminal", homeOnly: false });
    expect(viewForSection("ai")).toEqual({ view: "ai", homeOnly: false });
    expect(viewForSection("mcp")).toEqual({ view: "mcp", homeOnly: false });
    expect(viewForSection("notifications")).toEqual({ view: "notify", homeOnly: false });
    expect(viewForSection("credentials")).toEqual({ view: "security", homeOnly: false });
    expect(viewForSection("remote")).toEqual({ view: "remote", homeOnly: false });
  });

  it("폰 화면이 없는 섹션은 전체 설정 + 알림", () => {
    for (const id of ["general", "automation", "keys", "snippets", "triggers", "templates", "instructions", "nope"]) {
      expect(viewForSection(id)).toEqual({ view: "full", homeOnly: true });
    }
  });

  it("섹션 없이 열면 첫 화면", () => {
    expect(viewForSection(null)).toEqual({ view: "main", homeOnly: false });
  });

  it("메인 PC 설정의 모든 섹션이 어느 한쪽으로 간다", () => {
    for (const s of SETTINGS_SECTIONS) expect(["full", "theme", "terminal", "ai", "mcp", "notify", "security", "remote"]).toContain(viewForSection(s.id).view);
  });
});

describe("MCP 보기만 목록", () => {
  const targets = [
    { id: "claude", display: "Claude Code" },
    { id: "codex", display: "Codex" },
  ];
  it("범위가 바뀔 때마다 묶음 · 대상에 없는 에이전트는 빠진다 · 값은 싣지 않는다", () => {
    const groups = mcpGroups(
      [
        { name: "ctx", enabled: true, transport: "stdio", command: "npx", env: [{ name: "K", secret_ref: "r" }] },
        { name: "pw", enabled: false, transport: "http", url: "http://x", agents: ["claude", "agy"] },
        { name: "pg", enabled: true, transport: "stdio", project_id: "p1", agents: [] },
      ],
      targets,
      ["claude", "codex", "agy"],
    );
    expect(groups).toEqual([
      {
        projectId: null,
        rows: [
          { name: "ctx", agents: ["Claude Code", "Codex"], enabled: true },
          { name: "pw", agents: ["Claude Code"], enabled: false },
        ],
      },
      { projectId: "p1", rows: [{ name: "pg", agents: [], enabled: true }] },
    ]);
  });
});

describe("페어링 날짜", () => {
  const now = new Date(2026, 11, 10);
  it("올해는 월-일 · 다른 해는 연도까지 · 못 읽으면 빈 글자", () => {
    expect(pairedDay(new Date(2026, 11, 8, 9).toISOString(), now)).toBe("12-08");
    expect(pairedDay(new Date(2025, 0, 3, 9).toISOString(), now)).toBe("2025-01-03");
    expect(pairedDay("nope", now)).toBe("");
  });
});

describe("기기 목록 — 이 기기를 맨 앞으로", () => {
  const list = [{ id: "a" }, { id: "b" }, { id: "me" }, { id: "c" }];
  it("이 기기만 앞으로 · 나머지는 원래 순서 · 입력은 그대로", () => {
    const before = JSON.stringify(list);
    expect(thisDeviceFirst(list, "me").map((d) => d.id)).toEqual(["me", "a", "b", "c"]);
    expect(JSON.stringify(list)).toBe(before);
  });
  it("이미 맨 앞이거나 · 없거나 · null 이면 원래 순서의 사본", () => {
    for (const id of ["a", "nope", "", null]) {
      const out = thisDeviceFirst(list, id);
      expect(out.map((d) => d.id)).toEqual(["a", "b", "me", "c"]);
      expect(out).not.toBe(list);
    }
  });
});

describe("고르지 않은 단계의 스테퍼", () => {
  const steps = [0, 1, 3, 5, 10, 15, 30];
  it("단계 위의 값은 이웃으로 · 끝이면 null", () => {
    expect(stepAlong(steps, 0, 1)).toBe(1);
    expect(stepAlong(steps, 10, -1)).toBe(5);
    expect(stepAlong(steps, 30, 1)).toBeNull();
    expect(stepAlong(steps, 0, -1)).toBeNull();
  });
  it("단계에 없는 값은 그 너머 첫 단계로", () => {
    expect(stepAlong(steps, 7, 1)).toBe(10);
    expect(stepAlong(steps, 7, -1)).toBe(5);
    expect(stepAlong(steps, 240, -1)).toBe(30);
  });
});

describe("터미널 테마 후보", () => {
  const label = (k: string) => `<${k}>`;
  it("다크 · 라이트 · 내 테마 — 고정 밝기는 그 밝기 끝 · 빈 묶음은 뺀다", () => {
    const g = termThemeGroups({ presetKey: "aynx", userThemes: [], userKnown: () => true, fixed: { dark: {} }, label });
    expect(g.map((x) => x.id)).toEqual(["dark", "light"]);
    expect(g[0].options.at(-1)?.key).toBe("dynamic-dark");
    expect(g[1].options.some((o) => o.key === "dynamic-light")).toBe(false);
  });
  it("내 테마 · 파일 없는 내 테마는 한 줄로 · 이름 찾기", () => {
    const g = termThemeGroups({
      presetKey: "user:gone",
      userThemes: [{ id: "mine", name: "my-theme" }],
      userKnown: (id) => id === "mine",
      fixed: {},
      label,
    });
    const user = g.find((x) => x.id === "user");
    expect(user?.options).toEqual([
      { key: "user:mine", label: "my-theme" },
      { key: "user:gone", label: "<settings.terminal.theme.userMissing>" },
    ]);
    expect(termThemeName(g, "user:mine")).toBe("my-theme");
    expect(termThemeName(g, "dynamic")).toBe("");
  });
});
