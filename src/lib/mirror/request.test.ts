import { describe, expect, it } from "vitest";
import type { PaneSpec, TabSpec } from "$lib/session/spec";
import type { MirrorNode } from "./snapshot";
import {
  LAYOUT_OPS, MAX_TREE_DEPTH, MAX_TREE_LEAVES, anyWorkspace, findTabByKey, findTileByKey, homePane, parseLayoutRequest, refusalOf, requestPane, toWire, type LayoutRequest,
} from "./request";

// 원격 웹 R3 — 원격의 배치 바꾸기 요청: 원격 id → 메인 PC 열쇠, 허용 칸만, 받는 쪽의 다시 거르기.

const keys = {
  tile: (id: string) => ({ hpane1: "k:t1", hpane2: "i:pane-2" })[id] ?? null,
  tab: (id: string) => ({ htab1: "k:tab1", htab2: "i:tab-2" })[id] ?? null,
};

const replacement = {
  op: "replaceChat", tile: "k:t1", expectedChatId: "ct-00000000-0000-4000-8000-000000000001",
  chat: { chatId: "ct-00000000-0000-4000-8000-000000000002", cli: "codex", model: "", effort: "high", cwd: "C:/작업",
    conv: "conv-12345", permMode: "readOnly", collabMode: "plan", tier: "fast", seen: { model: "gpt-5" } },
} satisfies LayoutRequest;

const tileSwitch = {
  op: "switchTile", tile: "k:t1", expectedCli: "codex", expectedConv: "conv-12345", expectedStream: "s-1",
} satisfies LayoutRequest;

const ai: PaneSpec = {
  id: "pane-9",
  kind: "local",
  tileKey: "own",
  historyStreamId: "s-1",
  deferred: true,
  shell: "pwsh",
  cwd: "C:/work",
  autorun: "claude",
  injectMcpToken: true,
  setup: { projectId: "p", repo: "C:/r", agent: null, agentName: null },
  worktree: { repo: "C:/r", name: "w" },
  restart: { autorun: "x" },
  openDelay: 300,
};

const leaf = (pane: PaneSpec = { id: "", kind: "local" }): MirrorNode => ({ type: "leaf", pane });
const split = (a = leaf(), b = leaf()): Extract<MirrorNode, { type: "split" }> => ({ type: "split", dir: "row", ratio: 0.5, a, b });

describe("requestPane / homePane", () => {
  it("keeps the mirror fields plus cwd · autorun · MCP marker, never ids or run machinery", () => {
    const out = requestPane({ ...ai, sourcePaneId: "hpane1" }, keys.tile);
    expect(out).toEqual({
      id: "",
      kind: "local",
      shell: "pwsh",
      cwd: "C:/work",
      autorun: "claude",
      injectMcpToken: true,
      sourcePaneId: "k:t1",
    });
    expect(requestPane({ ...ai, sourcePaneId: "gone" }, keys.tile)).not.toHaveProperty("sourcePaneId");
  });

  it("re-filters on the home side and gives the home id", () => {
    const wire = { ...ai, sourcePaneId: "k:t1" };
    const home = homePane(wire, "pane-40", (k) => (k === "k:t1" ? "pane-3" : null));
    expect(home.id).toBe("pane-40");
    expect(home.sourcePaneId).toBe("pane-3");
    for (const k of ["tileKey", "historyStreamId", "setup", "worktree", "restart", "openDelay"]) {
      expect(home).not.toHaveProperty(k);
    }
    expect(homePane({ ...wire, sourcePaneId: "k:zz" }, "pane-41", () => null)).not.toHaveProperty("sourcePaneId");
  });
});

describe("toWire", () => {
  it("maps remote ids to home keys", () => {
    expect(toWire({ op: "split", tile: "hpane1", dir: "row" }, keys)).toEqual({ op: "split", tile: "k:t1", dir: "row" });
    expect(toWire({ op: "moveTile", tile: "hpane1", target: "hpane2", dir: "col", side: "before" }, keys)).toEqual({
      op: "moveTile", tile: "k:t1", target: "i:pane-2", dir: "col", side: "before",
    });
    expect(toWire({ op: "reorderTab", tab: "htab2", before: null }, keys)).toEqual({ op: "reorderTab", tab: "i:tab-2", before: null });
    expect(toWire({ op: "closeTabs", tabs: ["htab1", "rtab-own", "htab2"] }, keys)).toEqual({ op: "closeTabs", tabs: ["k:tab1", "i:tab-2"] });
    expect(toWire({ op: "openPane", tab: "htab1", near: "nope", pane: ai, title: undefined }, keys)).toEqual({
      op: "openPane", tab: "k:tab1", pane: requestPane(ai, keys.tile),
    });
    expect(toWire({ op: "newTab" }, keys)).toEqual({ op: "newTab" });
    expect(toWire({ op: "newTab", workspace: "w2" }, keys)).toEqual({ op: "newTab", workspace: "w2" });
  });

  it("refuses targets the mirror does not know", () => {
    const bad: LayoutRequest[] = [
      { op: "closeTile", tile: "rpane-5" },
      { op: "closeTabs", tabs: ["x"] },
      { op: "renameTab", tab: "x", name: "a" },
      { op: "reorderTab", tab: "htab1", before: "x" },
      { op: "moveTile", tile: "hpane1", target: "x", dir: "row", side: "after" },
      { op: "openPane", tab: "x", pane: ai },
    ];
    for (const r of bad) expect(toWire(r, keys), r.op).toBeNull();
  });
});

describe("anyWorkspace", () => {
  it("화면을 옮기지 않는 요청은 메인 PC 가 보지 않는 워크스페이스에서도 적용한다", () => {
    expect(anyWorkspace({ op: "closeTile", tile: "k:a" })).toBe(true);
    expect(anyWorkspace({ op: "closeTabs", tabs: ["k:t"] })).toBe(true);
    expect(anyWorkspace({ op: "renameTab", tab: "k:t", name: "x" })).toBe(true);
    expect(anyWorkspace({ op: "fileUi", tile: "k:a", hidden: true })).toBe(true);
    expect(anyWorkspace(replacement)).toBe(true);
    expect(anyWorkspace(tileSwitch)).toBe(true);
    for (const req of [
      { op: "openPane", tab: "k:t", pane: ai },
      { op: "split", tile: "k:a" },
      { op: "tmuxTile", tile: "k:a", name: null },
      { op: "swapTile", tile: "k:a", dir: "up" },
      { op: "expandTile", tile: "k:a", dir: "up" },
      { op: "openBeside", tile: "k:a", pane: ai },
      { op: "replaceTile", tile: "k:a", pane: ai },
      { op: "replaceTree", tile: "k:a", root: split() },
      { op: "reorderTab", tab: "k:t", before: null },
      { op: "moveTile", tile: "k:a", target: "k:b", dir: "row", side: "after" },
      { op: "promoteTile", tile: "k:a", before: "k:t" },
      { op: "mergeTab", tab: "k:t", target: "k:a", dir: "row", side: "after" },
    ] satisfies LayoutRequest[]) expect(anyWorkspace(req), req.op).toBe(true);
    expect(anyWorkspace({ op: "openPane", pane: ai })).toBe(false);
    expect(anyWorkspace({ op: "newTab", workspace: "w" })).toBe(false);
    expect(anyWorkspace({ op: "openOrchTab", workspace: "w" })).toBe(false);
  });
});

describe("queryTabs", () => {
  it("원격 id 를 메인 PC 열쇠로 바꾸고 모양 · 개수 · 칸을 양쪽에서 거른다", () => {
    const req = { op: "queryTabs", tile: "hpane1", scripts: [{ n: 1, sql: "x" }], active: 1 } as const satisfies LayoutRequest;
    expect(toWire(req, keys)).toEqual({ ...req, tile: "k:t1" });
    expect(toWire(req, { tile: () => null, tab: () => null })).toBeNull();
    expect(anyWorkspace(req)).toBe(true);
    const wire = { op: "queryTabs", tile: "k:t1", scripts: [{ n: 1 }], active: 1 };
    expect(parseLayoutRequest(wire)).toEqual(wire);
    expect(parseLayoutRequest({ ...wire, extra: 1 })).toBeNull();
    expect(parseLayoutRequest({ ...wire, active: 1.5 })).toBeNull();
    expect(parseLayoutRequest({ ...wire, scripts: ["x"] })).toBeNull();
    expect(parseLayoutRequest({ ...wire, scripts: Array.from({ length: 21 }, (_, i) => ({ n: i + 1 })) })).toBeNull();
    expect(parseLayoutRequest({ ...wire, tile: "q" })).toBeNull();
  });
});

describe("parseLayoutRequest", () => {
  it("accepts every op in its wire shape", () => {
    const p: PaneSpec = { id: "", kind: "local" };
    const samples: LayoutRequest[] = [
      { op: "newTab" },
      { op: "openPane", pane: p },
      { op: "openBeside", tile: "k:a", pane: p, dir: "row", side: "after" },
      { op: "replaceTile", tile: "k:a", pane: p },
      { op: "replaceTree", tile: "k:a", root: split(), loneName: "build" },
      { op: "split", tile: "k:a" },
      { op: "tmuxTile", tile: "k:a", name: null },
      { op: "closeTile", tile: "k:a" },
      { op: "closeTabs", tabs: ["k:t"] },
      { op: "renameTab", tab: "k:t", name: "" },
      { op: "reorderTab", tab: "k:t", before: null },
      { op: "moveTile", tile: "k:a", target: "k:b", dir: "col", side: "before" },
      { op: "promoteTile", tile: "k:a", before: "k:t" },
      { op: "mergeTab", tab: "k:t", target: "k:b", dir: "row", side: "after" },
      { op: "swapTile", tile: "k:a", dir: "up" },
      { op: "expandTile", tile: "k:a", dir: "right" },
      { op: "openOrchTab", runId: "run-1", workspace: "w2" },
      { op: "fileUi", tile: "k:a", view: "icons", zoom: 3, places: false, preview: true, hidden: true },
      replacement,
      tileSwitch,
      { op: "queryTabs", tile: "k:q", scripts: [{ n: 1, sql: "select 1" }, { n: 2, title: "b" }], active: 2 },
    ];
    expect(samples.map((s) => s.op)).toEqual([...LAYOUT_OPS]);
    expect(parseLayoutRequest({ op: "openOrchTab" })).toEqual({ op: "openOrchTab" });
    expect(toWire({ op: "openOrchTab", runId: "run-1" }, { tile: () => null, tab: () => null })).toEqual({ op: "openOrchTab", runId: "run-1" });
    expect(parseLayoutRequest({ op: "newTab", workspace: "w2" })).toEqual({ op: "newTab", workspace: "w2" });
    for (const s of samples) expect(parseLayoutRequest(s), s.op).toEqual(s);
  });

  it("트리 요청에서 모든 잎을 거르고 분할과 이름을 보존한다", () => {
    const input = { ...split(leaf({ ...ai, sourcePaneId: "hpane1" })), px: -24 };
    const root = { ...input, a: leaf(requestPane({ ...ai, sourcePaneId: "hpane1" }, keys.tile)) };
    expect(toWire({ op: "newTab", root: input, workspace: "w2" }, keys)).toEqual({ op: "newTab", root, workspace: "w2" });
    const replace = { op: "replaceTree", tile: "hpane1", root: input, loneName: "group" } as const;
    const wire = { ...replace, tile: "k:t1", root };
    expect(toWire(replace, keys)).toEqual(wire);
    expect(parseLayoutRequest(wire)).toEqual(wire);
    expect(toWire({ op: "newTab", root, pane: ai }, keys)).toBeNull();
    expect(parseLayoutRequest({ op: "newTab", root, pane: ai })).toBeNull();
    expect(parseLayoutRequest({ op: "newTab", root, extra: true })).toBeNull();
    expect(parseLayoutRequest({ op: "newTab", root: leaf({ ...ai, unknown: true } as PaneSpec) })).toBeNull();
  });

  it("트리 깊이 · 잎 수와 분할 형식을 양쪽에서 검사한다", () => {
    let comb = leaf();
    for (let i = 1; i < MAX_TREE_DEPTH; i += 1) comb = split(comb);
    const balanced = (leaves: number): MirrorNode => {
      if (leaves === 1) return leaf();
      const half = Math.floor(leaves / 2);
      return split(balanced(half), balanced(leaves - half));
    };
    for (const root of [comb, balanced(MAX_TREE_LEAVES)]) {
      expect(parseLayoutRequest({ op: "newTab", root })).not.toBeNull();
      expect(toWire({ op: "newTab", root }, keys)).not.toBeNull();
    }
    for (const root of [
      split(comb), balanced(MAX_TREE_LEAVES + 1), { ...split(), dir: "diag" }, { ...split(), ratio: 0.96 },
      { ...split(), ratio: NaN }, { ...split(), px: Infinity }, { ...split(), px: 0 }, { ...split(), extra: true },
      { ...leaf(), extra: true }, { type: "leaf", pane: { kind: "" } },
    ]) {
      expect(parseLayoutRequest({ op: "newTab", root })).toBeNull();
      expect(toWire({ op: "replaceTree", tile: "hpane1", root: root as MirrorNode }, keys)).toBeNull();
    }
  });

  it("오케스트레이션 보기의 조합을 검사하고 기존 runId 요청도 받는다", () => {
    for (const req of [
      { op: "openOrchTab", runId: "r" },
      { op: "openOrchTab", view: "library" },
      { op: "openOrchTab", view: "artists", workspace: "w2" },
      { op: "openOrchTab", view: "album", runId: "r", newTab: true, fromRepo: "C:/repo" },
    ] satisfies LayoutRequest[]) {
      expect(parseLayoutRequest(req)).toEqual(req);
      expect(toWire(req, keys)).toEqual(req);
    }
    for (const shape of [
      { view: "track" }, { view: "album" }, { view: "artists", runId: "r" }, { view: "library", fromRepo: "C:/repo" },
      { runId: "r", fromRepo: "C:/repo" }, { view: "album", runId: "r", fromRepo: "한".repeat(86) },
      { newTab: false }, { newTab: null }, { extra: true },
    ]) {
      const req = { op: "openOrchTab", ...shape };
      expect(parseLayoutRequest(req)).toBeNull();
      expect(toWire(req as LayoutRequest, keys)).toBeNull();
    }
  });

  it("replaceChat — 열쇠 변환 · 명세 정규화 · 모르는 칸과 틀린 값 거절", () => {
    const fromRemote = { ...replacement, tile: "hpane1" };
    expect(toWire(fromRemote, keys)).toEqual(replacement);
    expect(toWire({ ...fromRemote, tile: "missing" }, keys)).toBeNull();
    const legacy = { ...replacement.chat, permMode: "plan", collabMode: undefined };
    expect(toWire({ ...fromRemote, chat: legacy }, keys)).toEqual(replacement);
    expect(parseLayoutRequest({ ...replacement, chat: legacy })).toEqual(replacement);
    for (const bad of [
      { ...replacement, tile: "pane-3" },
      { ...replacement, tile: "k:" },
      { ...replacement, expectedChatId: "ct-invalid" },
      { ...replacement, unexpected: true },
      { ...replacement, chat: null },
      ...[
        { chatId: replacement.expectedChatId }, { cli: "other" }, { cwd: "😀".repeat(2049) },
        { model: "x".repeat(65) }, { effort: "two words" }, { conv: "bad id" },
        { permMode: "bypassPermissions" }, { tier: "x".repeat(33) }, { seen: { model: "gpt-5", token: "no" } }, { token: "no" },
      ].map((patch) => ({ ...replacement, chat: { ...replacement.chat, ...patch } })),
    ]) expect(parseLayoutRequest(bad)).toBeNull();
    expect(toWire({ ...fromRemote, chat: { ...fromRemote.chat, ...{ token: "no" } } }, keys)).toBeNull();
  });

  it("replaceChat — 원격 채팅 타일의 호스트는 받은 그대로만 · agy 는 원격에 서지 않는다", () => {
    const remote = { ...replacement, chat: { ...replacement.chat, cwd: "/srv/api", host: { alias: "dev-01" } } };
    expect(parseLayoutRequest(remote)).toEqual(remote);
    const adhoc = { ...replacement, chat: { ...replacement.chat, cwd: "/srv/api", host: { alias: "me@box:2222", adhoc: { host: "box", user: "me", port: 2222 } } } };
    expect(parseLayoutRequest(adhoc)).toEqual(adhoc);
    for (const host of [{ alias: " dev-01" }, { alias: "" }, { alias: "a\nb" }, { alias: "dev-01", adhoc: { host: "" } }, { alias: "dev-01", token: "no" }, "dev-01"]) {
      expect(parseLayoutRequest({ ...remote, chat: { ...remote.chat, host } }), JSON.stringify(host)).toBeNull();
    }
    expect(parseLayoutRequest({ ...remote, chat: { ...remote.chat, cli: "agy", collabMode: undefined, permMode: undefined } })).toBeNull();
  });

  it("switchTile — 원격 타일 id 만 바꾸고 기대값과 허용 칸을 검사한다", () => {
    expect(toWire({ ...tileSwitch, tile: "hpane1" }, keys)).toEqual(tileSwitch);
    expect(toWire({ ...tileSwitch, tile: "gone" }, keys)).toBeNull();
    const legacy = { ...tileSwitch, tile: "i:pane-2", expectedStream: "" };
    expect(parseLayoutRequest(legacy)).toEqual(legacy);
    for (const patch of [
      { tile: "pane-3" }, { tile: "i:" }, { tile: `k:${"한".repeat(85)}` },
      { expectedCli: "other" }, { expectedConv: "bad id" }, { expectedStream: undefined },
      { expectedStream: null }, { expectedStream: "한".repeat(86) }, { autorun: "claude" },
    ]) expect(parseLayoutRequest({ ...tileSwitch, ...patch })).toBeNull();
    expect(refusalOf("[mirror-switch-busy]")).toBe("switch-busy");
    expect(refusalOf("[mirror-switch-close-failed]")).toBe("switch-close-failed");
  });

  it("moveTile 의 stay 는 true 만 — 없으면 예전 그대로(세션 판 끌기 · 2026-11-04)", () => {
    const base = { op: "moveTile", tile: "k:a", target: "k:b", dir: "col", side: "before" };
    expect(parseLayoutRequest({ ...base, stay: true })).toEqual({ ...base, stay: true });
    expect(parseLayoutRequest(base)).toEqual(base);
    for (const stay of [false, 1, "true", null]) expect(parseLayoutRequest({ ...base, stay }), String(stay)).toBeNull();
    const keys = { tile: (id: string) => `k:${id}`, tab: (id: string) => `k:${id}` };
    expect(toWire({ op: "moveTile", tile: "a", target: "b", dir: "row", side: "after", stay: true }, keys)).toMatchObject({ stay: true });
  });

  it("fileUi — 값까지 엄격하게 · 열쇠로 바꿔 보낸다(파일 타일 보기 · 2026-11-04)", () => {
    expect(parseLayoutRequest({ op: "fileUi", tile: "k:a", hidden: false })).toEqual({ op: "fileUi", tile: "k:a", hidden: false });
    expect(parseLayoutRequest({ op: "fileUi", tile: "k:a", zoom: 0 })).toEqual({ op: "fileUi", tile: "k:a", zoom: 0 });
    for (const bad of [
      { op: "fileUi", tile: "k:a" },
      { op: "fileUi", hidden: true },
      { op: "fileUi", tile: "k:a", view: "tree" },
      { op: "fileUi", tile: "k:a", zoom: 5 },
      { op: "fileUi", tile: "k:a", zoom: -1 },
      { op: "fileUi", tile: "k:a", zoom: 1.5 },
      { op: "fileUi", tile: "k:a", zoom: "2" },
      { op: "fileUi", tile: "k:a", places: 1 },
      { op: "fileUi", tile: "k:a", preview: "yes" },
      { op: "fileUi", tile: "k:a", hidden: null },
      { op: "fileUi", tile: "k:a", hidden: true, autorun: "rm" },
    ]) expect(parseLayoutRequest(bad), JSON.stringify(bad)).toBeNull();
    const keys = { tile: (id: string) => (id === "a" ? "k:a" : null), tab: () => null };
    expect(toWire({ op: "fileUi", tile: "a", view: "compact", hidden: true }, keys)).toEqual({ op: "fileUi", tile: "k:a", view: "compact", hidden: true });
    expect(toWire({ op: "fileUi", tile: "own", hidden: true }, keys)).toBeNull();
  });

  it("빈 브라우저 타일만 — web 칸이 없거나 {} · { url: '' } 일 때만 받고 주소(루프백도) · 다른 칸은 거절", () => {
    const web = (w?: unknown) => ({ id: "", kind: "web", ...(w === undefined ? {} : { web: w }) });
    for (const pane of [web(), web({}), web({ url: "" })]) {
      expect(parseLayoutRequest({ op: "openPane", pane }), JSON.stringify(pane)).not.toBeNull();
      expect(parseLayoutRequest({ op: "openBeside", tile: "k:a", pane })).not.toBeNull();
      expect(parseLayoutRequest({ op: "replaceTile", tile: "k:a", pane })).not.toBeNull();
      expect(parseLayoutRequest({ op: "newTab", pane })).not.toBeNull();
    }
    for (const w of [
      { url: "http://localhost:5173/" }, { url: "http://127.0.0.1:3000" }, { url: "https://a.com/" }, { url: " " },
      { url: "", title: "x" }, { title: "x" }, { url: 0 }, { url: null }, null, "http://localhost:5173/", [],
      // 페이지 탭을 실은 요청도 — 빈 주소 탭뿐이어도 거절
      { url: "", tabs: [{ url: "https://a.com/" }, { url: "" }], at: 1 }, { url: "", tabs: [{ url: "" }, { url: "" }], at: 0 },
    ]) {
      const pane = web(w);
      for (const req of [
        { op: "openPane", pane }, { op: "openBeside", tile: "k:a", pane }, { op: "replaceTile", tile: "k:a", pane }, { op: "newTab", pane },
      ]) expect(parseLayoutRequest(req), JSON.stringify(req)).toBeNull();
    }
    // 다른 종류에 실린 web 칸도 거절
    expect(parseLayoutRequest({ op: "openPane", pane: { id: "", kind: "local", web: { url: "" } } })).toBeNull();
    // 나무 속 — 빈 잎(web 칸 없음)만 · 주소 실린 잎은 거절
    expect(parseLayoutRequest({ op: "newTab", root: split(leaf(web() as PaneSpec)) })).not.toBeNull();
    for (const w of [{ url: "http://localhost:5173/" }, { url: "" }]) {
      const root = split(leaf(web(w) as PaneSpec));
      expect(parseLayoutRequest({ op: "newTab", root }), JSON.stringify(w)).toBeNull();
      expect(parseLayoutRequest({ op: "replaceTree", tile: "k:a", root })).toBeNull();
    }
  });

  it("보내는 쪽은 브라우저 타일의 주소를 싣지 않고 받는 쪽은 빈 주소로 세운다", () => {
    const page: PaneSpec = { id: "hpane1", kind: "web", web: { url: "http://localhost:5173/", title: "Vite" } };
    expect(requestPane(page, keys.tile)).toEqual({ id: "", kind: "web" });
    const opened = toWire({ op: "openPane", tab: "htab1", pane: page }, keys);
    expect(opened).toEqual({ op: "openPane", tab: "k:tab1", pane: { id: "", kind: "web" } });
    expect(parseLayoutRequest(opened)).toEqual(opened);
    // 나무는 보내기 전에 잎마다 같은 문을 지난다 — 주소 실린 잎이 있으면 통째로 보내지 않는다 · 빈 잎은 web 칸 없이
    expect(toWire({ op: "newTab", root: split(leaf(page), leaf()) }, keys)).toBeNull();
    const blank: PaneSpec = { id: "hpane2", kind: "web", web: { url: "" } };
    expect(toWire({ op: "newTab", root: split(leaf(blank), leaf()) }, keys)).toEqual({ op: "newTab", root: split(leaf({ id: "", kind: "web" }), leaf()) });
    expect(homePane(page, "pane-50", () => null)).toEqual({ id: "pane-50", kind: "web", web: { url: "" } });
    expect(homePane({ id: "", kind: "local", web: { url: "http://localhost:5173/" } }, "pane-51", () => null)).not.toHaveProperty("web");
  });

  it("refuses unknown ops and broken shapes", () => {
    for (const bad of [
      null,
      "split",
      { op: "exec", tile: "k:a" },
      { op: "split" },
      { op: "split", tile: "" },
      { op: "split", tile: "k:a", dir: "diag" },
      { op: "openPane", pane: { id: "" } },
      // 주소가 실린 브라우저 타일은 원격 창이 열지 못한다 — 빈 것만(아래 "빈 브라우저 타일" 시험)
      { op: "openPane", pane: { id: "", kind: "web", web: { url: "https://a.com/" } } },
      { op: "openBeside", tile: "k:a", pane: { id: "", kind: "web", web: { url: "https://a.com/" } } },
      { op: "newTab", pane: { id: "", kind: "web", web: { url: "https://a.com/" } } },
      { op: "closeTabs", tabs: [] },
      { op: "swapTile", tile: "k:a", dir: "row" },
      { op: "renameTab", tab: "k:t", name: "x".repeat(201) },
      { op: "newTab", title: null },
      { op: "newTab", workspace: "" },
      { op: "openOrchTab", runId: "" },
      { op: "openOrchTab", runId: 3 },
      { op: "newTab", workspace: 3 },
    ]) {
      expect(parseLayoutRequest(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("findTileByKey / findTabByKey", () => {
  const tabs: TabSpec[] = [
    {
      id: "tab-1",
      tabKey: "tab1",
      title: "a",
      root: {
        type: "split",
        dir: "row",
        ratio: 0.5,
        a: { type: "leaf", pane: { id: "pane-1", kind: "local", tileKey: "t1" } },
        b: { type: "leaf", pane: { id: "pane-2", kind: "local" } },
      },
    },
    { id: "tab-2", title: "b", root: { type: "leaf", pane: { id: "pane-3", kind: "start" } } },
  ];
  it("finds by persistent key or by id", () => {
    expect(findTileByKey(tabs, "k:t1")).toEqual({ tabId: "tab-1", paneId: "pane-1" });
    expect(findTileByKey(tabs, "i:pane-3")).toEqual({ tabId: "tab-2", paneId: "pane-3" });
    expect(findTileByKey(tabs, "k:pane-2")).toBeNull();
    expect(findTileByKey(tabs, "pane-2")).toBeNull();
    expect(findTabByKey(tabs, "k:tab1")).toBe("tab-1");
    expect(findTabByKey(tabs, "i:tab-2")).toBe("tab-2");
    expect(findTabByKey(tabs, "tab-2")).toBeNull();
  });
});

it("reads refusal heads", () => {
  expect(refusalOf("[mirror-no-home] closed")).toBe("no-home");
  expect(refusalOf(new Error("[mirror-unsaved]"))).toBe("unsaved");
  expect(refusalOf("[mirror-weird]")).toBeNull();
  expect(refusalOf("boom")).toBeNull();
});
