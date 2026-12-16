import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGY_MODES,
  CLAUDE_MODES,
  CLI_MODE_WORD,
  CODEX_MODES,
  COLLAB_MODES,
  chatModeView,
  cliModeWord,
  codexControlsView,
  codexPermWord,
  collabModeOk,
  collabWord,
  isPlanItem,
  legacyCodexMode,
  legacyCodexView,
  permModeOk,
  planOf,
} from "./chat-tile-mode";

const CODEX4 = ["auto", "autoReview", "fullAccess", "readOnly"];

describe("chatModeView — 칩이 보일 값 · 메뉴 줄", () => {
  it("아직 모름 → current null · 띄우기 전 줄은 칩이 내는 값 전부(Claude auto 맨 끝)", () => {
    expect(chatModeView("claude", null, null)).toEqual({ current: null, foreign: false, choices: ["default", "acceptEdits", "plan", "auto"] });
    expect(chatModeView("codex", null, null)).toEqual({ current: null, foreign: false, choices: CODEX4 });
  });

  it("CLI 가 알린 것이 사람이 고른 것보다 먼저 · 알림이 없으면 고른 것", () => {
    expect(chatModeView("claude", { mode: "acceptEdits", choices: ["default", "acceptEdits", "plan"] }, "plan").current).toBe("acceptEdits");
    expect(chatModeView("claude", null, "plan").current).toBe("plan");
  });

  it("띄운 뒤에는 서버가 auto 를 알렸을 때만 Claude 메뉴에 auto", () => {
    const v = chatModeView("claude", { mode: "default", choices: ["default", "acceptEdits", "plan", "auto"] }, null);
    expect(v.choices).toEqual(["default", "acceptEdits", "plan", "auto"]);
    expect(chatModeView("claude", { mode: "default", choices: ["default", "acceptEdits", "plan"] }, null).choices).not.toContain("auto");
  });

  it("bypass · 묻지 않기 · Codex custom → foreign(읽기 전용 표지) · 메뉴에 그 줄은 없다", () => {
    const b = chatModeView("claude", { mode: "bypassPermissions", choices: ["default", "acceptEdits", "plan"] }, null);
    expect(b).toMatchObject({ current: "bypassPermissions", foreign: true });
    expect(chatModeView("claude", { mode: "dontAsk", choices: ["default"] }, null).foreign).toBe(true);
    expect(chatModeView("codex", { mode: "custom", choices: CODEX4 }, null).foreign).toBe(true);
    // 서버 목록에 섞여 와도 칩이 내지 않는 값은 줄로 서지 않는다
    const leak = chatModeView("claude", { mode: "default", choices: ["default", "bypassPermissions", "dontAsk"] }, null);
    expect(leak.choices).toEqual(["default"]);
    expect(chatModeView("codex", { mode: "readOnly", choices: ["readOnly", "plan", "never", "dangerFullAccess"] }, null).choices).toEqual(["readOnly"]);
  });

  it("띄우기 전 명세의 Claude auto(새 타일이 물려받은 값) → foreign 아님 · 메뉴 넷 · CLI 가 알리면 그 목록", () => {
    const four = ["default", "acceptEdits", "plan", "auto"];
    expect(chatModeView("claude", null, "auto")).toEqual({ current: "auto", foreign: false, choices: four });
    expect(chatModeView("claude", null, "acceptEdits").choices).toEqual(four);
    // 칩 밖 값은 메뉴 줄로 서지 않는다
    expect(chatModeView("claude", null, "bypassPermissions")).toMatchObject({ foreign: true, choices: four });
    expect(chatModeView("claude", null, "dontAsk").choices).not.toContain("dontAsk");
    // 알린 뒤에는 서버 목록이 기준이다(미지원 모델 — default 로 떴다)
    expect(chatModeView("claude", { mode: "default", choices: ["default", "acceptEdits", "plan"] }, "auto")).toEqual({
      current: "default",
      foreign: false,
      choices: ["default", "acceptEdits", "plan"],
    });
    // Codex 는 띄우기 전 메뉴가 넷 다다 — 명세의 값은 늘 그 줄이다
    for (const m of CODEX4) expect(chatModeView("codex", null, m)).toMatchObject({ current: m, foreign: false, choices: CODEX4 });
  });

  it("Antigravity — Claude 와 같은 낱말 넷 · 띄우기 전 줄은 넷 다 · 알린 뒤에는 서버 목록", () => {
    expect(chatModeView("agy", null, null)).toEqual({ current: null, foreign: false, choices: ["default", "acceptEdits", "auto", "plan"] });
    expect(chatModeView("agy", { mode: "acceptEdits", choices: ["default", "acceptEdits", "auto", "plan"] }, "plan")).toEqual({
      current: "acceptEdits",
      foreign: false,
      choices: ["default", "acceptEdits", "auto", "plan"],
    });
    // 어댑터가 바꾸지 못한 CLI 낱말(`accept-edits`)이 오면 표지일 뿐 줄이 아니다
    expect(chatModeView("agy", { mode: "accept-edits", choices: ["default", "accept-edits"] }, null)).toEqual({ current: "accept-edits", foreign: true, choices: ["default"] });
    expect(["default", "acceptEdits", "auto", "plan"].map(cliModeWord)).toEqual(["Ask", "Edits", "Auto", "Plan"]);
  });

  it("Codex 가 알리지 않은 권한은 줄에서 빠진다", () => {
    expect(chatModeView("codex", { mode: "auto", choices: ["readOnly", "auto"] }, null)).toEqual({ current: "auto", foreign: false, choices: ["readOnly", "auto"] });
  });
});

describe("permModeOk — 명세 · open 에 실을 수 있는 값", () => {
  it("CLI 별 표", () => {
    for (const m of CLAUDE_MODES) expect(permModeOk("claude", m)).toBe(true);
    expect([...CODEX_MODES]).toEqual(CODEX4);
    for (const m of CODEX_MODES) expect(permModeOk("codex", m)).toBe(true);
    expect(permModeOk("claude", "readOnly")).toBe(false);
    expect(permModeOk("claude", "fullAccess")).toBe(false);
    expect(permModeOk("codex", "default")).toBe(false);
    expect(permModeOk("codex", "acceptEdits")).toBe(false);
    // Plan 은 Codex 권한이 아니다 — 작업 모드(collabModeOk)
    expect(permModeOk("codex", "plan")).toBe(false);
    for (const bad of ["bypassPermissions", "dontAsk", "never", "untrusted", "dangerFullAccess", "", "Ask", "Full Access", null, undefined, 3]) {
      expect(permModeOk("claude", bad)).toBe(false);
      expect(permModeOk("codex", bad)).toBe(false);
    }
    expect(permModeOk("gemini", "plan")).toBe(false);
    expect([...AGY_MODES]).toEqual(["default", "acceptEdits", "auto", "plan"]);
    for (const m of AGY_MODES) expect(permModeOk("agy", m)).toBe(true);
    for (const bad of ["accept-edits", "readOnly", "fullAccess", "bypassPermissions", "Ask", null]) expect(permModeOk("agy", bad)).toBe(false);
  });
});

describe("collabModeOk — Codex 작업 모드", () => {
  it("default · plan 만", () => {
    expect([...COLLAB_MODES]).toEqual(["default", "plan"]);
    expect(collabModeOk("default")).toBe(true);
    expect(collabModeOk("plan")).toBe(true);
    for (const bad of ["Plan", "auto", "fullAccess", "", null, undefined, 1, {}]) expect(collabModeOk(bad)).toBe(false);
  });
});

describe("codexControlsView — 칩 하나 · 두 축", () => {
  it("아직 모름 → 둘 다 null · 고를 수 있는 줄은 전부", () => {
    const v = codexControlsView(null, null, null, null);
    expect(v).toEqual({
      perm: { current: null, foreign: false, choices: CODEX4 },
      collab: { current: null, foreign: false, choices: ["default", "plan"] },
      plan: false,
      full: false,
    });
  });

  it("알린 것이 고른 것보다 먼저 · 알림이 없으면 고른 것", () => {
    const v = codexControlsView({ mode: "readOnly", choices: CODEX4 }, "auto", { mode: "plan", choices: ["default", "plan"] }, "default");
    expect([v.perm.current, v.collab.current, v.plan]).toEqual(["readOnly", "plan", true]);
    const w = codexControlsView(null, "autoReview", null, "plan");
    expect([w.perm.current, w.collab.current, w.plan]).toEqual(["autoReview", "plan", true]);
  });

  it("Full Access 는 Plan 이어도 표지 — 축은 서로 독립", () => {
    expect(codexControlsView(null, "fullAccess", null, "plan")).toMatchObject({ plan: true, full: true });
    expect(codexControlsView(null, "fullAccess", null, "default")).toMatchObject({ plan: false, full: true });
    expect(codexControlsView(null, "auto", null, "plan")).toMatchObject({ plan: true, full: false });
  });

  it("Plan 을 알리지 않은 Codex → choices 에 plan 없음 · custom 권한은 표지", () => {
    const v = codexControlsView({ mode: "custom", choices: CODEX4 }, null, { mode: "default", choices: ["default"] }, null);
    expect(v.collab.choices).toEqual(["default"]);
    expect(v.perm).toMatchObject({ current: "custom", foreign: true });
    expect(v.full).toBe(false);
  });

  it("모르는 작업 모드는 표지 · Plan 으로 읽지 않는다", () => {
    const v = codexControlsView(null, "auto", { mode: "pairing", choices: ["default", "plan", "pairing"] }, null);
    expect(v.collab).toEqual({ current: "pairing", foreign: true, choices: ["default", "plan"] });
    expect(v.plan).toBe(false);
  });

  it("고를 수 없는 Plan(고른 Plan 을 못 싣는 CLI · 옛 서버의 빈 choices)도 칩은 Plan · 표지는 아니다", () => {
    const v = codexControlsView(null, "fullAccess", { mode: "plan", choices: ["default"] }, "plan");
    expect(v).toMatchObject({ plan: true, full: true, collab: { current: "plan", foreign: false, choices: ["default"] } });
    const old = codexControlsView({ mode: "custom", choices: ["readOnly", "auto"] }, null, { mode: "plan", choices: [] }, null);
    expect(old).toMatchObject({ plan: true, collab: { current: "plan", foreign: false, choices: [] } });
  });

  it("영어 이름 — 번역하지 않는다", () => {
    expect(CODEX4.map(codexPermWord)).toEqual(["Ask", "Auto", "Full Access", "Read Only"]);
    expect([collabWord("default"), collabWord("plan"), collabWord("x"), codexPermWord("toString")]).toEqual(["Default", "Plan", "x", "toString"]);
  });
});

describe("옛 서버(판 44 미만)의 Codex 모드", () => {
  it("legacyCodexMode — choices · chosen 의 plan 또는 앞서 본 빈 협업 choices", () => {
    expect(legacyCodexMode(["readOnly", "auto", "plan"], undefined, null)).toBe(true);
    expect(legacyCodexMode(["readOnly", "auto"], "plan", null)).toBe(true);
    expect(legacyCodexMode(["readOnly", "auto"], "auto", { mode: "default", choices: [] })).toBe(true);
    // 판 44 서버는 협업 choices 에 늘 default 를 싣는다
    expect(legacyCodexMode(CODEX4, "auto", { mode: "plan", choices: ["default"] })).toBe(false);
    expect(legacyCodexMode(CODEX4, null, null)).toBe(false);
  });

  it("legacyCodexView — 스냅숏 고치기(legacy_codex_snapshot)와 같은 규칙", () => {
    const seen = { mode: "plan", choices: ["readOnly", "auto", "plan"] };
    expect(legacyCodexView(seen, true)).toEqual({ cliMode: { mode: "readOnly", choices: ["readOnly", "auto"] }, cliCollab: { mode: "plan", choices: [] } });
    expect(legacyCodexView(seen, false).cliMode.mode).toBe("custom");
    expect(legacyCodexView({ mode: "auto", choices: ["readOnly", "auto", "plan"] }, false)).toEqual({
      cliMode: { mode: "auto", choices: ["readOnly", "auto"] },
      cliCollab: { mode: "default", choices: [] },
    });
  });
});

describe("칩 낱말", () => {
  it("번역하지 않고 · 모르는 낱말은 그대로", () => {
    expect(CLI_MODE_WORD.default).toBe("Ask");
    expect(cliModeWord("readOnly")).toBe("Read Only");
    expect(cliModeWord("auto")).toBe("Auto");
    expect(codexPermWord("auto")).toBe("Ask");
    expect(cliModeWord("bypassPermissions")).toBe("Bypass");
    expect(cliModeWord("weird")).toBe("weird");
    expect(cliModeWord("toString")).toBe("toString");
  });
});

describe("계획", () => {
  it("isPlanItem — 항목 id 끝이 #plan", () => {
    expect(isPlanItem("i1#plan")).toBe(true);
    expect(isPlanItem("i1")).toBe(false);
    expect(isPlanItem("i1#image")).toBe(false);
    expect(isPlanItem(null)).toBe(false);
  });

  it("planOf — 입력의 plan · planFilePath, 없으면 detail", () => {
    expect(planOf({ plan: "## 1\n- a", planFilePath: "C:/u/.claude/plans/x.md" }, "잘린 글")).toEqual({ plan: "## 1\n- a", path: "C:/u/.claude/plans/x.md" });
    expect(planOf(undefined, "잘린 글")).toEqual({ plan: "잘린 글", path: null });
    expect(planOf({ planFilePath: "" }, "d")).toEqual({ plan: "d", path: null });
    expect(planOf(["x"], "d")).toEqual({ plan: "d", path: null });
  });
});

describe("값 import 없음 — check:cycles 가 이 모듈을 잎으로 둔다", () => {
  it("import 는 모두 import type", () => {
    const src = readFileSync(new URL("./chat-tile-mode.ts", import.meta.url), "utf8");
    const imports = [...src.matchAll(/^import\s.*$/gm)].map((m) => m[0]);
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).toMatch(/^import type /);
  });
});
