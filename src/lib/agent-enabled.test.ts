import { describe, expect, it } from "vitest";
import { USAGE_AGENTS, agentEnabled, allAgentsDisabled, mergeAgents, toggleDisabled, withoutDisabled } from "./agent-enabled";
import { anyFormMcpCapable, terminalMcpCapable, offeredAiClis, remoteCapable, type AiCli } from "./session";

const cli = (id: string, installed: boolean): AiCli => ({ id, name: id, command: id, installed });

describe("agent-enabled", () => {
  it("목록에 없으면 쓴다 — 기본은 모두 사용", () => {
    expect(agentEnabled("claude", undefined)).toBe(true);
    expect(agentEnabled("claude", [])).toBe(true);
    expect(agentEnabled("codex", ["codex"])).toBe(false);
  });

  it("withoutDisabled 는 순서를 지키고 끈 것만 뺀다", () => {
    const list = [{ agent: "claude" }, { agent: "codex" }, { agent: "x" }];
    expect(withoutDisabled(list, (l) => l.agent, ["codex"]).map((l) => l.agent)).toEqual(["claude", "x"]);
    expect(withoutDisabled(list, (l) => l.agent, null)).toHaveLength(3);
  });

  it("allAgentsDisabled — 아는 에이전트(agy 포함)가 모두 꺼졌을 때만", () => {
    expect(allAgentsDisabled(["codex"])).toBe(false);
    expect(allAgentsDisabled(["codex", "claude"])).toBe(false);
    expect(allAgentsDisabled(["codex", "claude", "agy"])).toBe(true);
    expect(allAgentsDisabled([])).toBe(false);
    expect(allAgentsDisabled(["codex", "claude"], USAGE_AGENTS)).toBe(false);
    expect(allAgentsDisabled(["codex", "claude", "agy"], USAGE_AGENTS)).toBe(true);
    expect(allAgentsDisabled(["agy"], USAGE_AGENTS)).toBe(false);
  });

  it("toggleDisabled — 더하고 빼며 아는 순서로 정렬, 모르는 id 는 뒤에 남긴다", () => {
    expect(toggleDisabled(undefined, "codex", false)).toEqual(["codex"]);
    expect(toggleDisabled(["codex"], "claude", false)).toEqual(["claude", "codex"]);
    expect(toggleDisabled(["gemini", "codex"], "claude", false)).toEqual(["claude", "codex", "gemini"]);
    expect(toggleDisabled(["gemini", "agy"], "codex", false)).toEqual(["codex", "agy", "gemini"]);
    expect(toggleDisabled(["codex"], "codex", true)).toEqual([]);
    expect(toggleDisabled(["codex"], "codex", false)).toEqual(["codex"]);
  });
});

describe("offeredAiClis + 끈 에이전트", () => {
  it("설치된 것 중 끈 것을 뺀다", () => {
    const clis = [cli("claude", true), cli("codex", true)];
    expect(offeredAiClis(clis, ["codex"]).map((c) => c.id)).toEqual(["claude"]);
    expect(offeredAiClis(clis).map((c) => c.id)).toEqual(["claude", "codex"]);
  });

  it("감지가 비었을 때의 claude 폴백도 끄면 사라진다 · 모두 끄면 빈 목록", () => {
    expect(offeredAiClis([], []).map((c) => c.id)).toEqual(["claude"]);
    expect(offeredAiClis([], ["claude"])).toEqual([]);
    expect(offeredAiClis([cli("claude", true), cli("codex", true)], ["claude", "codex"])).toEqual([]);
  });

  it("설치된 것을 모두 껐으면 폴백하지 않는다(빈 목록)", () => {
    expect(offeredAiClis([cli("claude", false), cli("codex", true)], ["codex"])).toEqual([]);
  });

  it("감지는 됐는데 하나도 안 깔렸으면 빈 목록(폴백은 감지 실패 — 빈 목록 — 때만 · 2026-11-03)", () => {
    expect(offeredAiClis([cli("claude", false), cli("codex", false)])).toEqual([]);
    expect(offeredAiClis([cli("claude", false), cli("codex", true)]).map((c) => c.id)).toEqual(["codex"]);
  });
});

describe("agy — list_ai_clis 의 보통 행", () => {
  it("깔렸으면 Claude · Codex 처럼 나오고 끄면 빠진다", () => {
    const clis = [cli("claude", true), cli("codex", false), { ...cli("agy", true), mcp: false, remote: false }];
    expect(offeredAiClis(clis).map((c) => c.id)).toEqual(["claude", "agy"]);
    expect(offeredAiClis(clis, ["agy"]).map((c) => c.id)).toEqual(["claude"]);
  });

  it("mcp · remote 칸 — 거짓일 때만 아니다(칸 없는 옛 행은 참)", () => {
    expect([terminalMcpCapable({ mcp: false }), terminalMcpCapable({ mcp: true }), terminalMcpCapable({}), terminalMcpCapable(null)]).toEqual([false, true, true, true]);
    expect([remoteCapable({ remote: false }), remoteCapable({ remote: true }), remoteCapable({}), remoteCapable(undefined)]).toEqual([false, true, true, true]);
  });

  it("chatMcp 칸 — 없으면 mcp 와 같고, 어느 모양이든 실으면 외부 서버 칩에 선다", () => {
    expect([
      anyFormMcpCapable({ mcp: false, chatMcp: true }),
      anyFormMcpCapable({ mcp: false }),
      anyFormMcpCapable({ mcp: false, chatMcp: false }),
      anyFormMcpCapable({ mcp: true, chatMcp: true }),
      anyFormMcpCapable({}),
      anyFormMcpCapable(null),
    ]).toEqual([true, false, false, true, true, true]);
  });

  it("두 칩 줄 — 세션 서버는 agy 를 빼고 외부 서버는 Claude · Codex · Antigravity 순서 그대로", () => {
    const rows = [
      { id: "claude", display: "Claude Code", mcp: true, chatMcp: true },
      { id: "codex", display: "Codex", mcp: true, chatMcp: true },
      { id: "agy", display: "Antigravity", mcp: false, chatMcp: true, remote: false },
    ];
    expect(rows.filter(terminalMcpCapable).map((r) => r.id)).toEqual(["claude", "codex"]);
    expect(rows.filter(anyFormMcpCapable).map((r) => r.id)).toEqual(["claude", "codex", "agy"]);
    // 옛 서버(chatMcp 없음) — agy 는 어느 칩에도 서지 않는다
    const old = rows.map(({ chatMcp: _c, ...r }) => r);
    expect(old.filter(anyFormMcpCapable).map((r) => r.id)).toEqual(["claude", "codex"]);
  });
});

describe("mergeAgents — 설정의 에이전트 줄", () => {
  it("앞선 출처의 이름 · 알려진 순서 먼저 · 모르는 id 는 뒤", () => {
    expect(
      mergeAgents([
        [{ id: "codex", display: "Codex" }],
        [{ id: "zed", display: "Zed" }, { id: "claude", display: "Claude Code" }],
        [{ id: "codex", display: "codex-cli" }, { id: "agy", display: "Antigravity" }],
      ]),
    ).toEqual([
      { id: "claude", display: "Claude Code" },
      { id: "codex", display: "Codex" },
      { id: "agy", display: "Antigravity" },
      { id: "zed", display: "Zed" },
    ]);
  });
});
