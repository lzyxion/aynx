import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostEntry, HostMeta, HostMetaPatch } from "$lib/hosts";

const state = vi.hoisted(() => ({
  hosts: [] as HostEntry[],
  own: { tags: [], forwards: [] } as HostMeta,
  readFails: false,
  writes: [] as { name: string; patch: HostMetaPatch }[],
  added: [] as string[],
}));

vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: vi.fn() }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/app/host-remove", () => ({ hostsRemoved: vi.fn() }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("./list.svelte.js", () => ({
  hostCache: () => state.hosts,
  lookupHost: (name: string) => state.hosts.find((h) => h.name === name) ?? null,
  refreshHosts: vi.fn(),
}));
vi.mock("$lib/hosts", async (orig) => ({
  ...(await orig<typeof import("$lib/hosts")>()),
  // 실패를 삼키는 쪽 — 되쓰는 길에서 부르면 안 된다
  getHostMeta: vi.fn(async () => ({ tags: [], forwards: [] })),
  readHostMeta: vi.fn(async () => {
    if (state.readFails) throw new Error("ipc down");
    return state.own;
  }),
  setHostMeta: vi.fn(async (name: string, patch: HostMetaPatch) => {
    state.writes.push({ name, patch });
  }),
  addHost: vi.fn(async (h: { name: string }) => {
    state.added.push(h.name);
  }),
}));

import { showNotice } from "$lib/app/notice";
import { assignGroupMany, duplicateHostsInto } from "./row-actions";

beforeEach(() => {
  vi.clearAllMocks();
  state.hosts = [{ name: "dev", host_name: "10.0.0.1", meta: { tags: [], forwards: [] } }];
  state.own = { tags: ["web"], forwards: [], group: "old", agent: true, on_connect: "cd /srv" };
  state.readFails = false;
  state.writes = [];
  state.added = [];
});

describe("그룹 옮기기", () => {
  it("원본 메타를 펼치고 group 만 바꾼다", async () => {
    await assignGroupMany(["dev"], "prod");
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].patch).toMatchObject({
      group: "prod",
      tags: ["web"],
      agent: true,
      on_connect: "cd /srv",
    });
  });

  it("메타를 못 읽으면 쓰지 않고 실패를 알린다", async () => {
    state.readFails = true;
    await assignGroupMany(["dev"], "prod");
    expect(state.writes).toEqual([]);
    expect(showNotice).toHaveBeenCalledWith("files.host.move.failed");
  });
});

describe("복제", () => {
  it("메타를 못 읽으면 호스트를 만들지 않는다", async () => {
    state.readFails = true;
    await duplicateHostsInto([{ name: "dev", group: null }]);
    expect(state.added).toEqual([]);
    expect(state.writes).toEqual([]);
    expect(showNotice).toHaveBeenCalledWith("files.host.duplicate.failed");
  });

  it("읽으면 원본 메타를 그대로 옮긴다", async () => {
    await duplicateHostsInto([{ name: "dev", group: null }]);
    expect(state.added).toHaveLength(1);
    expect(state.writes[0].patch).toMatchObject({ group: null, tags: ["web"], agent: true });
  });
});
