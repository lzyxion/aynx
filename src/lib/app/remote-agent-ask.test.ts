import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostEntry, HostMeta, HostMetaPatch } from "$lib/hosts";

const state = vi.hoisted(() => ({
  hosts: [] as HostEntry[],
  own: { tags: [], forwards: [] } as HostMeta,
  answer: "cancel" as "on" | "off" | "cancel",
  writes: [] as { name: string; patch: HostMetaPatch }[],
  writeFails: false,
  readFails: false,
  order: [] as string[],
}));

vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({
  askRemoteAgent: vi.fn(async () => {
    state.order.push("ask");
    return state.answer;
  }),
}));
vi.mock("$lib/app/hosts/list.svelte.js", () => ({
  hostCache: () => state.hosts,
  setHostCache: (list: HostEntry[]) => (state.hosts = list),
  lookupHost: (name: string) => state.hosts.find((h) => h.name === name) ?? null,
  refreshHosts: vi.fn(),
}));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/hosts", async (orig) => ({
  ...(await orig<typeof import("$lib/hosts")>()),
  readHostMeta: vi.fn(async () => {
    if (state.readFails) throw new Error("ipc down");
    return state.own;
  }),
  setHostMeta: vi.fn(async (name: string, patch: HostMetaPatch) => {
    if (state.writeFails) throw new Error("disk full");
    state.writes.push({ name, patch });
    state.order.push("write");
  }),
}));

import { askRemoteAgent } from "$lib/app/confirm-dialog.svelte.js";
import { showNotice } from "$lib/app/notice";
import { lookupHost } from "$lib/app/hosts/list.svelte.js";
import type { PaneSpec } from "$lib/session/spec";
import { confirmRemoteAgentPanes, confirmRemoteAgentStart, remoteAgentAskAlias } from "./remote-agent-ask";

function host(name: string, agent?: boolean | null): HostEntry {
  return { name, meta: { tags: [], forwards: [], ...(agent === undefined ? {} : { agent }) } };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.hosts = [host("dev"), host("on", true), host("off", false)];
  state.own = { tags: ["web"], forwards: [], group: "prod" };
  state.answer = "cancel";
  state.writes = [];
  state.writeFails = false;
  state.readFails = false;
  state.order = [];
});

describe("confirmRemoteAgentStart", () => {
  it.each(["on", "off"])("정한 호스트(%s)는 묻지 않고 띄운다", async (alias) => {
    expect(await confirmRemoteAgentStart(alias)).toBe(true);
    expect(askRemoteAgent).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });

  it("설정에 없는 호스트(빠른 접속)는 묻지 않는다", async () => {
    expect(await confirmRemoteAgentStart("adhoc")).toBe(true);
    expect(askRemoteAgent).not.toHaveBeenCalled();
  });

  it("정하지 않은 호스트는 묻는다 · [취소] 는 아무것도 쓰지 않고 띄우지 않는다", async () => {
    expect(await confirmRemoteAgentStart("dev")).toBe(false);
    expect(askRemoteAgent).toHaveBeenCalledExactlyOnceWith("dev");
    expect(state.writes).toEqual([]);
    // 다음에 또 묻는다
    await confirmRemoteAgentStart("dev");
    expect(askRemoteAgent).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["on", true],
    ["off", false],
  ] as const)("[%s] 는 자기 블록의 다른 칸을 지키며 agent = %s 를 쓴 뒤 띄우고 다시 묻지 않는다", async (answer, value) => {
    state.answer = answer;
    expect(await confirmRemoteAgentStart("dev")).toBe(true);
    expect(state.writes).toEqual([
      { name: "dev", patch: expect.objectContaining({ agent: value, tags: ["web"], group: "prod" }) },
    ]);
    expect(state.order).toEqual(["ask", "write"]);
    expect(lookupHost("dev")?.meta?.agent).toBe(value);
    expect(await confirmRemoteAgentStart("dev")).toBe(true);
    expect(askRemoteAgent).toHaveBeenCalledOnce();
  });

  it("쓰기가 실패해도 알리고 띄운다", async () => {
    state.answer = "on";
    state.writeFails = true;
    expect(await confirmRemoteAgentStart("dev")).toBe(true);
    expect(showNotice).toHaveBeenCalledOnce();
  });

  it("자기 블록을 못 읽으면 쓰지 않는다 — 알리고 띄운다", async () => {
    state.answer = "on";
    state.readFails = true;
    expect(await confirmRemoteAgentStart("dev")).toBe(true);
    expect(state.writes).toEqual([]);
    expect(showNotice).toHaveBeenCalledOnce();
  });
});

function ssh(alias: string, autorun?: string, adhoc = false): PaneSpec {
  return { id: `p-${alias}-${autorun ?? "sh"}`, kind: "ssh", alias, ...(autorun ? { autorun } : {}), ...(adhoc ? { adhoc } : {}) } as PaneSpec;
}

describe("remoteAgentAskAlias", () => {
  it("정하지 않은 호스트의 AI 타일만 그 별칭", () => {
    expect(remoteAgentAskAlias(ssh("dev", "claude --model x"))).toBe("dev");
    expect(remoteAgentAskAlias(ssh("dev", "codex"))).toBe("dev");
  });

  it.each([
    ["셸 타일", ssh("dev")],
    ["AI 가 아닌 실행 줄", ssh("dev", "htop")],
    ["정한 호스트", ssh("on", "claude")],
    ["빠른 접속", ssh("dev", "claude", true)],
    ["설정에 없는 호스트", ssh("nope", "claude")],
    ["로컬 타일", { id: "l", kind: "local", autorun: "claude" } as PaneSpec],
  ])("%s 는 묻지 않는다", (_name, pane) => {
    expect(remoteAgentAskAlias(pane)).toBeNull();
  });
});

describe("confirmRemoteAgentPanes", () => {
  it("같은 호스트는 한 번만 묻는다", async () => {
    state.answer = "on";
    expect(await confirmRemoteAgentPanes([ssh("dev", "claude"), ssh("dev", "codex"), ssh("on", "claude")])).toBe(true);
    expect(askRemoteAgent).toHaveBeenCalledExactlyOnceWith("dev");
  });

  it("[취소] 면 false — 다음 호스트는 묻지 않는다", async () => {
    state.hosts.push(host("dev2"));
    expect(await confirmRemoteAgentPanes([ssh("dev", "claude"), ssh("dev2", "claude")])).toBe(false);
    expect(askRemoteAgent).toHaveBeenCalledExactlyOnceWith("dev");
  });

  it("물을 타일이 없으면 묻지 않고 true", async () => {
    expect(await confirmRemoteAgentPanes([ssh("dev"), ssh("on", "claude")])).toBe(true);
    expect(askRemoteAgent).not.toHaveBeenCalled();
  });
});
