import { describe, expect, it } from "vitest";
import type { BgTaskWire } from "$lib/side-chat-api";
import { chatTileBgDoneNotifyKind, chatTileClock, chatTileDot, chatTileResolvedBy, chatTileTime, chatTileTurnNotifyKind } from "./chat-tile-status";

const base = { status: "ready" as const, sending: false, pending: 0, unseen: false };

describe("chatTileDot — 권한 > 실행 > 끝남", () => {
  it("대기 카드가 있으면 실행 · 안 봄보다 권한", () => {
    expect(chatTileDot({ ...base, status: "running", sending: true, pending: 1, unseen: true })).toBe("permission");
  });

  it("running · starting · 보내는 중은 실행", () => {
    expect(chatTileDot({ ...base, status: "running", unseen: true })).toBe("running");
    expect(chatTileDot({ ...base, status: "starting" })).toBe("running");
    expect(chatTileDot({ ...base, status: "stopped", sending: true })).toBe("running");
  });

  it("쉼 + 안 봄 → finished · 쉼 → null", () => {
    expect(chatTileDot({ ...base, unseen: true })).toBe("finished");
    expect(chatTileDot({ ...base, status: "stopped", unseen: true })).toBe("finished");
    expect(chatTileDot(base)).toBeNull();
    expect(chatTileDot({ ...base, status: "stopped" })).toBeNull();
  });
});

describe("chatTileClock · chatTileTime — 점이 바뀐 순간만 기억한다", () => {
  it("쉬는 중에 처음 보면 시각 없음 · 도는 중에 처음 보면 턴 시작을 모른다(active)", () => {
    expect(chatTileTime(null, chatTileClock(null, null, 10))).toBeNull();
    expect(chatTileTime("finished", chatTileClock(null, null, 10))).toBeNull();
    expect(chatTileTime("running", chatTileClock(null, "running", 10))).toEqual({ kind: "active", at: 10 });
    expect(chatTileTime("permission", chatTileClock(null, "permission", 10))).toBeNull();
    expect(chatTileTime(null, null)).toBeNull();
  });

  it("쉼 → 실행 = 턴 시작 · 권한을 거쳐도 턴 시작은 그대로 · 끝나면 끝난 시각", () => {
    let c = chatTileClock(null, null, 0);
    c = chatTileClock(c, "running", 100);
    expect(chatTileTime("running", c)).toEqual({ kind: "turn", at: 100 });
    c = chatTileClock(c, "permission", 200);
    expect(chatTileTime("permission", c)).toEqual({ kind: "asked", at: 200 });
    c = chatTileClock(c, "running", 300);
    expect(chatTileTime("running", c)).toEqual({ kind: "turn", at: 100 });
    c = chatTileClock(c, null, 400);
    expect(chatTileTime("finished", c)).toEqual({ kind: "ended", at: 400 });
    expect(chatTileTime(null, c)).toEqual({ kind: "ended", at: 400 });
    c = chatTileClock(c, "running", 500);
    expect(chatTileTime("running", c)).toEqual({ kind: "turn", at: 500 });
  });

  it("같은 점이면 앞 기억을 그대로", () => {
    const c = chatTileClock(chatTileClock(null, null, 0), "running", 100);
    expect(chatTileClock(c, "running", 900)).toBe(c);
  });
});

describe("chatTileTurnNotifyKind", () => {
  it("ok → stop · error → failed · interrupted → null", () => {
    expect(chatTileTurnNotifyKind("ok")).toBe("stop");
    expect(chatTileTurnNotifyKind("error")).toBe("failed");
    expect(chatTileTurnNotifyKind("interrupted")).toBeNull();
  });
});

describe("chatTileResolvedBy", () => {
  it("턴이 서면 셋 다", () => {
    expect(chatTileResolvedBy({ turnStarted: true, permissionsCleared: false })).toEqual(["stop", "failed", "permission"]);
    expect(chatTileResolvedBy({ turnStarted: true, permissionsCleared: true })).toEqual(["stop", "failed", "permission"]);
  });

  it("대기 카드가 0 이 되면 권한만 · 그 밖은 없음", () => {
    expect(chatTileResolvedBy({ turnStarted: false, permissionsCleared: true })).toEqual(["permission"]);
    expect(chatTileResolvedBy({ turnStarted: false, permissionsCleared: false })).toEqual([]);
  });
});

describe("백그라운드 에이전트 — 도는 턴과 같다 · 셸만은 아니다", () => {
  it("bgAgents > 0 이면 실행 · 권한이 먼저", () => {
    expect(chatTileDot({ ...base, bgAgents: 1, unseen: true })).toBe("running");
    expect(chatTileDot({ ...base, bgAgents: 0, unseen: true })).toBe("finished");
    expect(chatTileDot({ ...base, bgAgents: 2, pending: 1 })).toBe("permission");
  });

  it("에이전트가 남은 채 끝난 턴은 알리지 않는다(알림 턴의 끝이 알린다) · 오류는 알린다", () => {
    expect(chatTileTurnNotifyKind("ok", 1)).toBeNull();
    expect(chatTileTurnNotifyKind("ok", 0)).toBe("stop");
    expect(chatTileTurnNotifyKind("error", 1)).toBe("failed");
  });
});

describe("Codex — 마지막 백그라운드 에이전트가 끝나면 알린다(CLI 가 턴을 열지 않는다)", () => {
  const ag = { id: "s1", kind: "agent" as const, description: "ping" };
  const sh = { id: "e1", kind: "shell" as const, description: "npm run dev" };
  const task = (status: "completed" | "failed" | "stopped") => ({ s1: { id: "s1", item: null, kind: "agent" as const, background: true, status, description: "ping", activity: null, tools: null, tokens: null, ms: null } });
  const x = { cli: "codex" as const, status: "ready" as const, before: [ag, sh], after: [sh] };

  it("완료 · 실패는 알리고 · 사람이 멈춘 것은 알리지 않는다", () => {
    expect(chatTileBgDoneNotifyKind({ ...x, tasks: task("completed") })).toBe("stop");
    expect(chatTileBgDoneNotifyKind({ ...x, tasks: task("failed") })).toBe("failed");
    expect(chatTileBgDoneNotifyKind({ ...x, tasks: task("stopped") })).toBeNull();
  });

  it("에이전트가 남았거나 · 턴이 돌거나 · 셸만 빠졌거나 · Claude 면 알리지 않는다", () => {
    expect(chatTileBgDoneNotifyKind({ ...x, after: [ag], tasks: task("completed") })).toBeNull();
    expect(chatTileBgDoneNotifyKind({ ...x, status: "running", tasks: task("completed") })).toBeNull();
    expect(chatTileBgDoneNotifyKind({ ...x, before: [sh], after: [], tasks: {} })).toBeNull();
    expect(chatTileBgDoneNotifyKind({ ...x, cli: "claude", tasks: task("completed") })).toBeNull();
  });

  it("`works` 를 주면 그 판정으로 센다 — AI CLI 를 부른 셸이 빠져도 알린다", () => {
    const cx = { ...sh, command: "codex exec -" };
    const works = (b: BgTaskWire) => b.kind === "agent" || !!b.command?.startsWith("codex exec");
    expect(chatTileBgDoneNotifyKind({ ...x, before: [cx], after: [], tasks: {}, works })).toBe("stop");
    expect(chatTileBgDoneNotifyKind({ ...x, before: [cx], after: [], tasks: {} })).toBeNull();
  });
});
