import { describe, expect, it } from "vitest";
import { emptyMeters, foldMeters, metersOf, sideModelNow, type SideMeters } from "./side-meters";
import type { SideChatSnapshot } from "$lib/side-chat-api";

const base: SideChatSnapshot = {
  links: [],
  chat: "c1",
  cli: "codex",
  model: "",
  effort: null,
  epoch: 1,
  leaseEpoch: 1,
  seq: 0,
  status: "stopped",
  conversationId: null,
  liveTurn: [],
  pending: [],
};

const TIERS = { byModel: { "gpt-x": [{ id: "priority", name: "Fast", description: "2x speed" }] }, thread: "default" };

describe("metersOf — 판 48 스냅숏 칸", () => {
  it("옛 서버(칸 없음)는 모두 모름", () => {
    expect(metersOf(base, null)).toEqual(emptyMeters());
  });

  it("채팅 타일과 같은 칸을 읽는다", () => {
    const m = metersOf(
      {
        ...base,
        context: { used: 4800, window: 272000, source: "tokenUsage" },
        lastCompaction: { trigger: "manual", preTokens: 9000, postTokens: 1200 },
        mcpStatus: { source: "init", stale: true, servers: [{ name: "fs", state: "connected", auth: null, tools: 3, scope: "user", aynx: false, picked: true, url: "x" }] },
        tier: "priority",
        tiers: TIERS,
        cliModel: "gpt-x",
        cliDefault: { model: "gpt-x", effort: "high" },
        defaultKnown: false,
      },
      null,
    );
    expect(m.context).toEqual({ used: 4800, window: 272000, source: "tokenUsage" });
    expect(m.lastCompaction).toEqual({ trigger: "manual", preTokens: 9000, postTokens: 1200 });
    expect(m.mcpStatus).toEqual({ source: "init", stale: true, servers: [{ name: "fs", state: "connected", auth: null, tools: 3, scope: "user", picked: true }] });
    expect([m.tier, m.tiers?.thread, m.cliModel, m.cliDefault]).toEqual(["priority", "default", "gpt-x", { model: "gpt-x", effort: "high" }]);
  });

  it("고른 모델이 있으면 CLI 기본을 받지 않는다 · Claude 에는 등급이 없다", () => {
    expect(metersOf({ ...base, model: "gpt-y", cliDefault: { model: "gpt-x", effort: null } }, null).cliDefault).toBeNull();
    expect(metersOf({ ...base, cli: "claude", tier: "priority" }, null).tier).toBeNull();
  });

  it("묻는 중 표시 · 이 창이 본 모델은 잇고, 턴이 돌면 압축 바쁨을 푼다", () => {
    const prev = { ...emptyMeters(), mcpAsk: "asking" as const, cliModel: "gpt-x", compactBusy: true };
    const m = metersOf({ ...base, status: "running" }, prev);
    expect([m.mcpAsk, m.cliModel, m.compactBusy]).toEqual(["asking", "gpt-x", false]);
  });
});

describe("foldMeters — 사건", () => {
  it("스냅숏 · 속도 사건을 읽고 새 턴과 프로세스 종료를 반영한다", () => {
    const speed = { tokS: 54, tokens: 27, genMs: 500, ttftMs: 800, samples: [48, 59], live: true, paused: false, exact: false };
    const m = metersOf({ ...base, status: "running", speed }, null);
    expect(m.speed).toEqual(speed);
    const paused = foldMeters(m, { t: "turnSpeed", ...speed, paused: true }, "");
    expect(paused.speed).toEqual({ ...speed, paused: true });
    const exited = foldMeters(paused, { t: "exited", code: 0, reason: "exit" }, "");
    expect(exited.speed).toEqual({ ...speed, live: false });
    // 새 턴은 속도를 지우지 않는다 — 끝난 값은 그대로(같은 객체) · 실시간 값은 끝난 값으로 · 새 턴의 첫 속도가 바꾼다
    expect(foldMeters(exited, { t: "turnStarted", turn: "t2" }, "")).toBe(exited);
    const started = foldMeters(paused, { t: "turnStarted", turn: "t2" }, "");
    expect(started.speed).toEqual({ ...speed, live: false });
    const next = { ...speed, tokS: 61, samples: [61] };
    expect(foldMeters(started, { t: "turnSpeed", ...next }, "").speed).toEqual(next);
  });

  it("맥락 · 압축 끝 · 등급 표 · 준비의 모델", () => {
    let m = emptyMeters();
    m = foldMeters(m, { t: "contextUsage", used: 10, window: 100, source: "turn" }, "");
    m = foldMeters(m, { t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, "");
    expect(m.lastCompaction).toBeNull();
    m = foldMeters(m, { t: "compaction", phase: "done", trigger: "manual", preTokens: 90, postTokens: 10 }, "");
    m = foldMeters(m, { t: "serviceTiers", ...TIERS }, "");
    m = foldMeters(m, { t: "ready", cli: "codex", version: null, model: "gpt-x", models: [], efforts: {}, conversationId: null }, "");
    expect([m.context?.used, m.lastCompaction?.preTokens, m.tiers?.byModel["gpt-x"]?.[0]?.id, m.cliModel]).toEqual([10, 90, "priority", "gpt-x"]);
  });

  it("MCP 목록 답이 묻기를 끝내고 앞 줄의 표를 물려받는다 · 실패 알림은 묻는 중일 때만", () => {
    let m: SideMeters = { ...emptyMeters(), mcpAsk: "asking", mcpStatus: { source: "init" as const, stale: true, servers: [{ name: "a", state: "connected" as const, auth: null, tools: 1, scope: "app", aynx: true }] } };
    m = foldMeters(m, { t: "mcpStatus", source: "list", servers: [{ name: "a", state: "failed", auth: null, tools: null, scope: "app" }] }, "");
    expect([m.mcpAsk, m.mcpStatus?.stale, m.mcpStatus?.servers[0]]).toEqual([null, false, { name: "a", state: "failed", auth: null, tools: null, scope: "app", aynx: true }]);
    expect(foldMeters(m, { t: "notice", code: "mcp-status-failed", detail: null }, "").mcpAsk).toBeNull();
    expect(foldMeters({ ...m, mcpAsk: "slow" }, { t: "notice", code: "mcp-status-failed", detail: null }, "").mcpAsk).toBe("failed");
  });

  it("CLI 기본은 고르지 않았을 때만 · 끝나면 지운다", () => {
    const ev = { t: "cliDefault" as const, model: "claude-haiku-5-5", effort: null, defaultKnown: false };
    expect(foldMeters(emptyMeters(), ev, "").cliDefault).toEqual({ model: "claude-haiku-5-5", effort: null });
    expect(foldMeters(emptyMeters(), ev, "opus").cliDefault).toBeNull();
    const on = foldMeters(emptyMeters(), ev, "");
    expect(foldMeters(on, { t: "exited", code: 0, reason: "exit" }, "").cliDefault).toBeNull();
  });

  it("등급 표의 열쇠 — 고른 모델 → CLI 가 알린 모델 → 상태의 모델", () => {
    const m = { ...emptyMeters(), cliModel: "gpt-x" };
    expect([sideModelNow(m, "gpt-y", "z"), sideModelNow(m, "", "z"), sideModelNow(emptyMeters(), "", "z")]).toEqual(["gpt-y", "gpt-x", "z"]);
  });
});
