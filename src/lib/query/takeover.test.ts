import { describe, expect, it } from "vitest";
import { moveAction, openRefusal, parseDbState, pendingMoveWins } from "./takeover";

describe("db-state 읽기", () => {
  it("이 stream 의 것만 · 모르는 상태는 버린다", () => {
    expect(parseDbState({ stream: "query:a", state: "disconnected" }, "query:a")).toEqual({ state: "disconnected" });
    expect(parseDbState({ stream: "query:b", state: "disconnected" }, "query:a")).toBeNull();
    expect(parseDbState({ stream: "query:a", state: "nope" }, "query:a")).toBeNull();
    expect(parseDbState(null, "query:a")).toBeNull();
  });

  it("moved 는 임대 회차가 있어야 하고 remote 는 참일 때만 참", () => {
    expect(parseDbState({ stream: "s", state: "moved", lease: 4, window: "remote-1", remote: true }, "s")).toEqual({
      state: "moved",
      lease: 4,
      window: "remote-1",
      remote: true,
    });
    expect(parseDbState({ stream: "s", state: "moved", lease: 4 }, "s")).toEqual({ state: "moved", lease: 4, window: "", remote: false });
    expect(parseDbState({ stream: "s", state: "moved", lease: "4" }, "s")).toBeNull();
    expect(parseDbState({ stream: "s", state: "returned" }, "s")).toEqual({ state: "returned" });
  });
});

describe("주인이 바뀐 연결", () => {
  it("내 임대와 같은 회차는 내가 가져온 것이다", () => {
    expect(moveAction({ remoteWindow: true, lease: 5, move: { lease: 5, remote: true } })).toBe("ignore");
    expect(moveAction({ remoteWindow: false, lease: 5, move: { lease: 5, remote: false } })).toBe("ignore");
  });

  it("메인 PC — 원격 창이 가져가면 빌려준 상태, 메인 PC 의 다른 창이면 다시 열기", () => {
    expect(moveAction({ remoteWindow: false, lease: 3, move: { lease: 4, remote: true } })).toBe("lend");
    expect(moveAction({ remoteWindow: false, lease: null, move: { lease: 4, remote: true } })).toBe("lend");
    expect(moveAction({ remoteWindow: false, lease: 3, move: { lease: 4, remote: false } })).toBe("reopen");
  });

  it("원격 창 — 누가 가져갔든 자리 표시로 돌아간다", () => {
    expect(moveAction({ remoteWindow: true, lease: 4, move: { lease: 5, remote: false } })).toBe("yield");
    expect(moveAction({ remoteWindow: true, lease: 4, move: { lease: 5, remote: true } })).toBe("yield");
  });

  it("여는 동안 온 것은 내 임대보다 나중 회차일 때만 친다", () => {
    expect(pendingMoveWins(null, 3)).toBe(false);
    expect(pendingMoveWins({ lease: 3 }, 3)).toBe(false);
    expect(pendingMoveWins({ lease: 2 }, 3)).toBe(false);
    expect(pendingMoveWins({ lease: 4 }, 3)).toBe(true);
  });
});

describe("열기 실패의 갈래", () => {
  it("메인 PC — [db-lent] 는 알림 없이 빌려준 상태로 선다", () => {
    expect(openRefusal("lent", { remoteWindow: false, wasLent: false })).toEqual({ lend: true, busyNotice: false });
    expect(openRefusal("lent", { remoteWindow: false, wasLent: true })).toEqual({ lend: true, busyNotice: false });
  });

  it("원격 창 — [db-lent] 는 보통 오류", () => {
    expect(openRefusal("lent", { remoteWindow: true, wasLent: false })).toEqual({ lend: false, kind: "error", busyNotice: false });
  });

  it("[takeover-busy] — 메인 PC 의 되찾기는 빌려준 상태로 돌아가 알리고 · 원격 창은 알리고 자리 표시로", () => {
    expect(openRefusal("takeoverBusy", { remoteWindow: false, wasLent: true })).toEqual({ lend: true, busyNotice: true });
    expect(openRefusal("takeoverBusy", { remoteWindow: true, wasLent: false })).toEqual({ lend: false, kind: "takeoverBusy", busyNotice: true });
  });

  it("그 밖의 실패는 그대로", () => {
    expect(openRefusal("password", { remoteWindow: false, wasLent: false })).toEqual({ lend: false, kind: "password", busyNotice: false });
  });
});
