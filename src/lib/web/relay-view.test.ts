import { describe, expect, it } from "vitest";
import { dropView, relayTileState, retargetView, takeView, type RelayBook } from "$lib/web/relay-view";

const A = "localhost:5173";
const B = "localhost:8080";

describe("장부 — 한 창에 대상 하나", () => {
  it("빈 장부에 가져가기 = 그 대상 · 그 타일", () => {
    expect(takeView(null, "t1", A)).toEqual({ target: A, tiles: ["t1"] });
  });

  it("같은 대상의 다른 타일은 함께 본다 · 같은 타일을 다시 넣어도 하나", () => {
    const b = takeView(takeView(null, "t1", A), "t2", A);
    expect(b).toEqual({ target: A, tiles: ["t1", "t2"] });
    expect(takeView(b, "t2", A)).toBe(b);
  });

  it("다른 대상을 가져가면 앞 타일은 모두 걷힌다", () => {
    const b = takeView(takeView(null, "t1", A), "t2", A);
    expect(takeView(b, "t3", B)).toEqual({ target: B, tiles: ["t3"] });
    // 보던 타일이 다른 대상으로 옮겨 가도 같다
    expect(takeView(b, "t1", B)).toEqual({ target: B, tiles: ["t1"] });
  });

  it("걷기 — 그 타일만 빠지고, 마지막이면 장부가 빈다 · 없는 타일은 그대로", () => {
    const b = takeView(takeView(null, "t1", A), "t2", A);
    expect(dropView(b, "t1")).toEqual({ target: A, tiles: ["t2"] });
    expect(dropView(dropView(b, "t1"), "t2")).toBeNull();
    expect(dropView(b, "zz")).toBe(b);
    expect(dropView(null, "t1")).toBeNull();
  });

  it("새 탭 · 링크로 다른 대상을 열면 걷히고, 같은 대상이면 그대로", () => {
    const b: RelayBook = { target: A, tiles: ["t1"] };
    expect(retargetView(b, B)).toBeNull();
    expect(retargetView(b, A)).toBe(b);
    expect(retargetView(null, A)).toBeNull();
  });
});

describe("relayTileState — 타일 하나의 화면", () => {
  const at = (usable: boolean | null, book: RelayBook, tile = "t1", target = A) => relayTileState({ usable, tile, target, book });

  it("꺼짐 · 모름 = off(장부와 상관없이)", () => {
    expect(at(false, null)).toEqual({ kind: "off" });
    expect(at(null, null)).toEqual({ kind: "off" });
    expect(at(false, { target: A, tiles: ["t1"] })).toEqual({ kind: "off" });
  });

  it("빈 장부 = 누르기 전", () => {
    expect(at(true, null)).toEqual({ kind: "idle" });
  });

  it("이 타일이 장부에 있으면 보는 중", () => {
    expect(at(true, { target: A, tiles: ["t1"] })).toEqual({ kind: "viewing" });
  });

  it("같은 대상을 다른 타일이 보는 중 = 누르기 전(함께 볼 수 있다)", () => {
    expect(at(true, { target: A, tiles: ["t2"] })).toEqual({ kind: "idle" });
  });

  it("다른 대상을 보는 중 = other(그 대상)", () => {
    expect(at(true, { target: B, tiles: ["t2"] })).toEqual({ kind: "other", viewing: B });
  });
});
