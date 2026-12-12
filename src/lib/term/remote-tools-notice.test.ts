import { describe, expect, it } from "vitest";
import { agentAtDrop, DROP_GRACE_MS, liveRemoteAgent, remoteToolsNotice, trackRemoteAgent } from "./remote-tools-notice";

const tr = (key: string, vars: { host: string; agent: string }) => `${key}:${vars.host}:${vars.agent}`;

describe("liveRemoteAgent", () => {
  it("원격 타일에 살아 있던 claude · codex 만", () => {
    expect(liveRemoteAgent("ssh", true, "claude")).toBe("claude");
    expect(liveRemoteAgent("ssh", true, "codex")).toBe("codex");
  });

  it("CLI 가 없었거나 끝났으면 없다", () => {
    expect(liveRemoteAgent("ssh", false, "claude")).toBeNull();
    expect(liveRemoteAgent("ssh", true, null)).toBeNull();
  });

  it("로컬 타일 · agy 는 없다", () => {
    expect(liveRemoteAgent("local", true, "claude")).toBeNull();
    expect(liveRemoteAgent("ssh", true, "agy")).toBeNull();
  });
});

describe("remoteToolsNotice", () => {
  it("살아 있던 CLI 가 있고 다시 붙은 열기가 세션 도구를 실었을 때 하나", () => {
    expect(remoteToolsNotice("claude", true, true, "ops-01", tr)).toBe("pane.notice.remote_tools:ops-01:claude");
    expect(remoteToolsNotice("codex", true, true, "ops-01", tr)).toBe("pane.notice.remote_tools:ops-01:codex");
  });

  it("CLI 가 없었으면 띄우지 않는다", () => {
    expect(remoteToolsNotice(null, true, true, "ops-01", tr)).toBeNull();
  });

  it("세션 도구를 싣지 않은 열기면 띄우지 않는다", () => {
    expect(remoteToolsNotice("claude", false, true, "ops-01", tr)).toBeNull();
    expect(remoteToolsNotice("claude", undefined, true, "ops-01", tr)).toBeNull();
  });
});

describe("remoteToolsNotice — 심 없는 호스트", () => {
  it("다시 띄워도 켜지지 않으니 잃었다고 알린다", () => {
    expect(remoteToolsNotice("claude", true, false, "ops-01", tr)).toBe("pane.notice.remote_tools_lost:ops-01:claude");
    expect(remoteToolsNotice("codex", true, undefined, "ops-01", tr)).toBe("pane.notice.remote_tools_lost:ops-01:codex");
  });
});

describe("agentAtDrop", () => {
  it("끊김 처리 전에 판정이 먼저 비어도 방금 살아 있던 CLI 를 받는다", () => {
    let seen = trackRemoteAgent(null, "claude", 1000);
    seen = trackRemoteAgent(seen, null, 1600);
    expect(agentAtDrop(null, seen, 1700)).toBe("claude");
  });

  it("사라짐을 아직 못 본 기록도 받는다", () => {
    expect(agentAtDrop(null, trackRemoteAgent(null, "codex", 1000), 9000)).toBe("codex");
  });

  it("오래전에 끝난 CLI 는 받지 않는다", () => {
    let seen = trackRemoteAgent(null, "claude", 1000);
    seen = trackRemoteAgent(seen, null, 2000);
    expect(agentAtDrop(null, seen, 2000 + DROP_GRACE_MS + 1)).toBeNull();
    expect(agentAtDrop(null, null, 5000)).toBeNull();
  });

  it("사라진 뒤 다시 비어도 처음 사라진 때를 쥔다", () => {
    let seen = trackRemoteAgent(null, "claude", 1000);
    seen = trackRemoteAgent(seen, null, 2000);
    seen = trackRemoteAgent(seen, null, 4000);
    expect(seen?.goneAt).toBe(2000);
  });

  it("지금 살아 있으면 그대로", () => {
    expect(agentAtDrop("codex", trackRemoteAgent(null, "claude", 1000), 1000)).toBe("codex");
  });
});
