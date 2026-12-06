import { describe, expect, it } from "vitest";
import { backTarget, RECENT_MS, restoreVerdict, wantVerdict, type FocusCheck } from "./page-focus";

const base = { had: false, focused: null, recent: null, now: 10_000, pending: null };

describe("뒤로 갈 때 되돌릴 곳", () => {
  it("Rust 가 쥐고 있었다고 한 페이지가 먼저다", () => {
    expect(backTarget({ ...base, had: true, focused: "w1", recent: { id: "w2", at: 9_999 } })).toBe("w1");
  });

  it("이미 놓쳤으면 방금 놓친 · 방금 키를 넘긴 페이지 — 독 단추를 누르면 포커스가 먼저 앱으로 간다", () => {
    expect(backTarget({ ...base, recent: { id: "w2", at: 10_000 - RECENT_MS } })).toBe("w2");
    expect(backTarget({ ...base, had: true, recent: { id: "w2", at: 9_000 } })).toBe("w2");
  });

  it("오래전에 놓친 페이지는 아니다 — 기다리던 곳은 남긴다", () => {
    expect(backTarget({ ...base, recent: { id: "w2", at: 10_000 - RECENT_MS - 1 } })).toBeNull();
    expect(backTarget({ ...base, recent: { id: "w2", at: 0 }, pending: "w3" })).toBe("w3");
  });
});

describe("풀릴 때 되돌릴지", () => {
  const ok: FocusCheck = { live: true, sunk: false, tileActive: true, editing: false };

  it("그 타일이 아직 포커스 타일이고 글 칸에 있지 않으면 되돌린다", () => {
    expect(restoreVerdict(ok)).toBe("focus");
  });

  it("그사이 다른 타일을 골랐거나 글 칸에 있으면 하지 않는다", () => {
    expect(restoreVerdict({ ...ok, tileActive: false })).toBe("drop");
    expect(restoreVerdict({ ...ok, editing: true })).toBe("drop");
    expect(restoreVerdict({ ...ok, live: false })).toBe("drop");
  });

  it("아직 가라앉았으면 다시 보일 때까지 미룬다", () => {
    expect(restoreVerdict({ ...ok, sunk: true })).toBe("wait");
    expect(restoreVerdict({ ...ok, sunk: true, tileActive: false })).toBe("drop");
  });
});

describe("부탁받은 포커스", () => {
  const ok: FocusCheck = { live: true, sunk: false, tileActive: true, editing: true };

  it("글 칸은 보지 않는다 — 주소 칸 Enter 가 부탁이다", () => {
    expect(wantVerdict(ok)).toBe("focus");
    expect(wantVerdict({ ...ok, tileActive: false })).toBe("focus");
  });

  it("가라앉은 동안은 그 타일이 포커스 타일일 때만 미룬다", () => {
    expect(wantVerdict({ ...ok, sunk: true })).toBe("wait");
    expect(wantVerdict({ ...ok, sunk: true, tileActive: false })).toBe("drop");
    expect(wantVerdict({ ...ok, live: false })).toBe("drop");
  });
});
