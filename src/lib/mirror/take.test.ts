import { describe, expect, it } from "vitest";
import type { PaneSpec } from "$lib/session/spec";
import type { MirrorNode, MirrorSnapshot } from "./snapshot";
import { claimNewQueryTiles, queryTileKeys, TAKE_WINDOW_MS } from "./take";

function snap(panes: { id: string; kind: string; tileKey?: string }[]): MirrorSnapshot {
  return {
    v: 2,
    source: "home",
    workspace: { id: "w", name: "" },
    workspaces: [{ id: "w", name: "", activeTabId: "t" }],
    activeTabId: "t",
    tabs: [
      {
        id: "t",
        workspaceId: "w",
        title: "",
        focus: null,
        root: panes
          .map((p): MirrorNode => ({ type: "leaf", pane: p as PaneSpec }))
          .reduce((a, b): MirrorNode => ({ type: "split", dir: "row", ratio: 0.5, a, b })),
      },
    ],
  } as MirrorSnapshot;
}

describe("원격 창이 연 쿼리 타일 자동 가져오기", () => {
  it("열쇠가 있는 쿼리 타일만 센다", () => {
    const s = snap([
      { id: "1", kind: "query", tileKey: "q1" },
      { id: "2", kind: "query" },
      { id: "3", kind: "local", tileKey: "t3" },
    ]);
    expect([...queryTileKeys(s)]).toEqual(["k:q1"]);
    expect(queryTileKeys(null).size).toBe(0);
  });

  it("요청 때 없던 열쇠 하나를 기다림 하나가 갖는다", () => {
    const now = 1000;
    const a = { until: now + TAKE_WINDOW_MS, known: new Set(["k:old"]) };
    const b = { until: now + TAKE_WINDOW_MS, known: new Set(["k:old"]) };
    const r1 = claimNewQueryTiles([a, b], new Set(["k:old", "k:new1"]), now);
    expect(r1.claimed).toEqual(["k:new1"]);
    expect(r1.rest).toEqual([b]);
    const r2 = claimNewQueryTiles(r1.rest, new Set(["k:new2"]), now + 10);
    expect(r2.claimed).toEqual(["k:new2"]);
    expect(r2.rest).toEqual([]);
  });

  it("시한이 지난 기다림은 버린다", () => {
    const e = { until: 1000, known: new Set<string>() };
    expect(claimNewQueryTiles([e], new Set(["k:x"]), 1001)).toEqual({ claimed: [], rest: [] });
  });

  it("새 열쇠가 아직 없으면 기다림을 남긴다", () => {
    const e = { until: 5000, known: new Set(["k:a"]) };
    expect(claimNewQueryTiles([e], new Set(["k:a"]), 10)).toEqual({ claimed: [], rest: [e] });
  });
});
