import { describe, expect, it } from "vitest";
import { dropView, relayTileState, retargetView, takeView, type RelayBook } from "$lib/web/relay-view";

const A = "localhost:5173";
const B = "localhost:8080";
const C = "file:///C:/site/index.html";
const D = "localhost:3000";

describe("장부 — 자리마다 대상 하나", () => {
  it("빈 장부에 가져가기 = 그 자리 · 그 대상 · 그 타일", () => {
    expect(takeView([], 8443, "t1", A)).toEqual([{ slot: 8443, target: A, tiles: ["t1"] }]);
  });

  it("같은 자리 · 같은 대상의 다른 타일은 함께 본다 · 같은 타일을 다시 넣어도 하나", () => {
    const b = takeView(takeView([], 8443, "t1", A), 8443, "t2", A);
    expect(b).toEqual([{ slot: 8443, target: A, tiles: ["t1", "t2"] }]);
    expect(takeView(b, 8443, "t2", A)).toEqual(b);
  });

  it("타일 넷이 서로 다른 자리에서 나란히 본다", () => {
    let b: RelayBook = [];
    b = takeView(b, 8443, "t1", A);
    b = takeView(b, 8444, "t2", B);
    b = takeView(b, 8445, "t3", C);
    b = takeView(b, 8446, "t4", D);
    expect(b).toHaveLength(4);
    for (const [tile, target] of [
      ["t1", A],
      ["t2", B],
      ["t3", C],
      ["t4", D],
    ] as const) {
      expect(relayTileState({ usable: true, tile, target, book: b })).toEqual({ kind: "viewing" });
    }
  });

  it("같은 자리에 다른 대상이 들어오면 그 자리의 타일만 걷힌다", () => {
    let b: RelayBook = takeView(takeView(takeView([], 8443, "t1", A), 8443, "t2", A), 8444, "t3", B);
    b = takeView(b, 8443, "t4", D);
    expect(b).toEqual([
      { slot: 8444, target: B, tiles: ["t3"] },
      { slot: 8443, target: D, tiles: ["t4"] },
    ]);
  });

  it("타일이 다른 자리로 옮겨 가면 앞 자리에서 빠진다", () => {
    const b = takeView(takeView([], 8443, "t1", A), 8444, "t1", B);
    expect(b).toEqual([{ slot: 8444, target: B, tiles: ["t1"] }]);
  });

  it("걷기 — 그 타일만 빠지고, 마지막이면 그 자리가 빈다 · 없는 타일은 그대로", () => {
    const b = takeView(takeView(takeView([], 8443, "t1", A), 8443, "t2", A), 8444, "t3", B);
    expect(dropView(b, "t1")).toEqual([
      { slot: 8443, target: A, tiles: ["t2"] },
      { slot: 8444, target: B, tiles: ["t3"] },
    ]);
    expect(dropView(b, "t3")).toEqual([{ slot: 8443, target: A, tiles: ["t1", "t2"] }]);
    expect(dropView(b, "zz")).toBe(b);
  });

  it("새 탭 · 링크가 그 자리의 대상을 바꾸면 그 자리만 걷히고, 같은 대상이거나 다른 자리면 그대로", () => {
    const b: RelayBook = [
      { slot: 8443, target: A, tiles: ["t1"] },
      { slot: 8444, target: B, tiles: ["t2"] },
    ];
    expect(retargetView(b, 8443, D)).toEqual([{ slot: 8444, target: B, tiles: ["t2"] }]);
    expect(retargetView(b, 8443, A)).toBe(b);
    expect(retargetView(b, 8445, D)).toBe(b);
    expect(retargetView([], 8443, A)).toEqual([]);
  });
});

describe("relayTileState — 타일 하나의 화면", () => {
  const at = (usable: boolean | null, book: RelayBook, tile = "t1", target = A) => relayTileState({ usable, tile, target, book });

  it("꺼짐 · 모름 = off(장부와 상관없이)", () => {
    expect(at(false, [])).toEqual({ kind: "off" });
    expect(at(null, [])).toEqual({ kind: "off" });
    expect(at(false, [{ slot: 8443, target: A, tiles: ["t1"] }])).toEqual({ kind: "off" });
  });

  it("빈 장부 = 누르기 전", () => {
    expect(at(true, [])).toEqual({ kind: "idle" });
  });

  it("이 타일이 그 대상으로 장부에 있으면 보는 중", () => {
    expect(at(true, [{ slot: 8444, target: A, tiles: ["t1"] }])).toEqual({ kind: "viewing" });
  });

  it("같은 대상을 다른 타일이 보는 중 · 다른 대상을 보는 중 = 누르기 전", () => {
    expect(at(true, [{ slot: 8443, target: A, tiles: ["t2"] }])).toEqual({ kind: "idle" });
    expect(at(true, [{ slot: 8443, target: B, tiles: ["t2"] }])).toEqual({ kind: "idle" });
  });
});
