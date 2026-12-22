import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaneNode, PaneSpec } from "$lib/session";

const state = vi.hoisted(() => ({ tab: null as unknown, tabTitle: "", ai: {} as Record<string, string> }));

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/tabs.svelte.js", () => ({ tabOfPane: () => state.tab }));
vi.mock("$lib/app/titles.svelte.js", () => ({
  displayTabTitle: () => state.tabTitle,
  paneAi: (p: PaneSpec) => state.ai[p.id] ?? null,
}));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => [] }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ worktreesOf: () => null }));
vi.mock("$lib/app/pane-cwd.svelte.js", () => ({ reportedCwd: () => "" }));
vi.mock("$lib/start-dir", () => ({ tabProjectFolder: () => null }));

import { bridgeLabel, messengerLabel, tileLabel, tileNames } from "./messenger-label";

const chat = (cwd: string) => ({ id: "pc", kind: "chat", chat: { chatId: "ct-x", cli: "claude", model: "", effort: "", cwd } }) as unknown as PaneSpec;

beforeEach(() => {
  state.tab = null;
  state.tabTitle = "";
  state.ai = {};
});

describe("bridgeLabel — 채팅 잎", () => {
  it("폴더는 명세 cwd — 터미널 타일과 같은 꼴(에이전트 · 폴더 이름)", () => {
    const local = { id: "pl", kind: "local", cwd: "C:/src/proj" } as unknown as PaneSpec;
    expect(bridgeLabel(chat("C:/src/proj"), "Claude Code")).toBe(bridgeLabel(local, "Claude Code"));
    expect(bridgeLabel(chat("C:\\src\\proj\\"), "Claude Code")).toBe("Claude Code · proj");
  });

  it("홈(\"\")이면 에이전트 이름만", () => {
    expect(bridgeLabel(chat(""), "Codex")).toBe("Codex");
  });
});

describe("tileNames · messengerLabel — 메신저 · 폰 알림의 이름(범위 없음)", () => {
  const shell = { id: "p1", kind: "local", shell: "pwsh" } as unknown as PaneSpec;
  const ai = { id: "p2", kind: "local", shell: "pwsh" } as unknown as PaneSpec;
  const leaf = (pane: PaneSpec): PaneNode => ({ type: "leaf", pane });
  const two = { type: "split", dir: "row", ratio: 0.5, a: leaf(shell), b: leaf(ai) } as PaneNode;

  it("고정 제목이 어디 · 메신저 이름은 어디 · 타일", () => {
    state.ai = { p2: "claude" };
    state.tab = { id: "t", title: "탭 1", pinnedTitle: "고정", projectId: "P", root: two };
    expect(tileNames(ai)).toEqual({ where: "고정", tile: "Claude Code" });
    expect(messengerLabel(ai)).toBe("고정 · Claude Code");
  });

  it("굳은 탭 제목은 어디가 아니다", () => {
    state.tab = { id: "t", title: "api 서버", root: leaf(ai) };
    expect(messengerLabel(ai)).toBe("PowerShell 7");
  });

  it("타일이 여럿인 이름 없는 탭 — 메신저 이름은 그 타일 이름(이어 붙인 탭 제목은 tileLabel 만)", () => {
    state.ai = { p2: "claude" };
    state.tab = { id: "t", title: "탭 1", root: two };
    state.tabTitle = "PowerShell 7, Claude Code";
    expect(tileNames(ai)).toEqual({ where: null, tile: "Claude Code" });
    expect(messengerLabel(ai)).toBe("Claude Code");
    expect(messengerLabel(shell)).toBe("PowerShell 7");
    expect(tileLabel(ai)).toBe("PowerShell 7, Claude Code");
  });

  it("AI 를 모르는 셸에 OSC 제목이 있어도 들어가지 않는다", () => {
    state.tab = { id: "t", title: "탭 1", root: leaf(shell) };
    state.tabTitle = "vim ~/notes.md";
    expect(messengerLabel(shell)).toBe("PowerShell 7");
    expect(tileLabel(shell)).toBe("vim ~/notes.md");
  });

  it("탭을 못 찾으면 타일 이름만", () => {
    expect(tileNames(shell)).toEqual({ where: null, tile: "PowerShell 7" });
  });

  it("대화 제목은 메신저 이름 조각에 없다(폰 이름표에만)", () => {
    state.tab = { id: "t", title: "탭 1", root: leaf(ai) };
    state.ai = { p2: "claude" };
    expect(Object.keys(tileNames(ai)).sort()).toEqual(["tile", "where"]);
    expect(messengerLabel(ai)).toBe("Claude Code");
  });
});
