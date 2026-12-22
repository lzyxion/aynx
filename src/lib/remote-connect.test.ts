import { describe, expect, it } from "vitest";
import { START_KEYS, type StartKeyEvent } from "$lib/project-start";
import {
  CONNECT_KEY,
  CONNECT_QUIET_MS,
  CONNECT_QUIET_REMOTE_MS,
  connectOffer,
  isConnectKey,
  planConnect,
  promptForHost,
  stepConnect,
  tileLinkOf,
  type ConnectSeen,
  type HostTile,
} from "$lib/remote-connect";

const tile = (paneId: string, extra: Partial<HostTile> = {}): HostTile => ({ paneId, live: false, waiting: false, link: "none", ...extra });
const home = { own: null, prefer: null, remoteWindow: false };
const phone = { ...home, remoteWindow: true };

describe("무엇으로 연결하나", () => {
  it("타일이 없거나 끊긴 것뿐이면 새로 연다", () => {
    expect(planConnect([], home)).toEqual({ kind: "open" });
    expect(planConnect([tile("dead")], home)).toEqual({ kind: "open" });
  });

  it("이미 붙은 타일이 있으면 할 일이 없고, 여는 중이면 새로 열지 않고 기다린다", () => {
    expect(planConnect([tile("a"), tile("b", { live: true })], home)).toEqual({ kind: "none" });
    expect(planConnect([tile("w", { waiting: true }), tile("b", { link: "opening" })], home)).toEqual({ kind: "wait", paneId: "b" });
    // 서버에는 섰고 이 창이 아직 id 를 못 받은 사이
    expect(planConnect([tile("b", { link: "up" })], home)).toEqual({ kind: "wait", paneId: "b" });
  });

  it("연결 대기 타일은 다시 붙인다 — 목록을 연 타일이 먼저다", () => {
    const tiles = [tile("a", { waiting: true }), tile("b", { waiting: true })];
    expect(planConnect(tiles, home)).toEqual({ kind: "reconnect", paneId: "a" });
    expect(planConnect(tiles, { ...home, prefer: "b" })).toEqual({ kind: "reconnect", paneId: "b" });
  });

  it("이 길이 열었다 실패한 타일은 그 자리를 갈아 끼운다", () => {
    expect(planConnect([tile("dead"), tile("mine")], { ...home, own: "mine" })).toEqual({ kind: "replace", paneId: "mine" });
    // 그새 닫혔으면 새로
    expect(planConnect([tile("dead")], { ...home, own: "mine" })).toEqual({ kind: "open" });
  });

  it("원격 창은 메인 PC 에 이미 있는 타일을 보여 준다", () => {
    expect(planConnect([tile("b", { link: "up" })], phone)).toEqual({ kind: "reveal", paneId: "b" });
    expect(planConnect([tile("mine")], { ...phone, own: "mine" })).toEqual({ kind: "reveal", paneId: "mine" });
  });
});

describe("연결의 끝", () => {
  const seen = (extra: Partial<ConnectSeen> = {}): ConnectSeen => ({
    live: false, exists: true, deferred: false, link: "none", prompting: false, remoteWindow: false, ...extra,
  });

  it("붙음 · 타일 닫힘 · 대기로 되돌아옴은 곧바로 끝난다", () => {
    expect(stepConnect(null, seen({ live: true, exists: false }), 0)).toEqual({ state: "connected" });
    expect(stepConnect(null, seen({ exists: false }), 0)).toEqual({ state: "gone" });
    expect(stepConnect(null, seen({ deferred: true, link: "opening" }), 0)).toEqual({ state: "failed" });
  });

  it("여는 중 · 묻는 중은 아무리 길어도 실패가 아니고, 조용한 시간을 다시 센다", () => {
    expect(stepConnect(0, seen({ link: "opening" }), 60_000)).toEqual({ state: "connecting", quietSince: null });
    expect(stepConnect(0, seen({ prompting: true }), 60_000)).toEqual({ state: "connecting", quietSince: null });
    expect(stepConnect(0, seen({ link: "up" }), 60_000)).toEqual({ state: "connecting", quietSince: null });
  });

  it("아무 일도 없이 한동안 지나면 실패 — 다시 누를 수 있다", () => {
    expect(stepConnect(null, seen(), 100)).toEqual({ state: "connecting", quietSince: 100 });
    expect(stepConnect(100, seen(), 99 + CONNECT_QUIET_MS)).toEqual({ state: "connecting", quietSince: 100 });
    expect(stepConnect(100, seen(), 100 + CONNECT_QUIET_MS)).toEqual({ state: "failed" });
  });

  it("원격 창 — 더 오래 기다리되, 붙은 세션을 이 창이 못 보면 끝낸다", () => {
    const remote = seen({ remoteWindow: true, link: "up" });
    expect(stepConnect(0, remote, CONNECT_QUIET_MS)).toEqual({ state: "connecting", quietSince: 0 });
    expect(stepConnect(0, remote, CONNECT_QUIET_REMOTE_MS)).toEqual({ state: "failed" });
  });
});

it("단추 — 못 읽었으면 주 단추, 읽은 목록이 있으면 작게, 붙어 있으면 없다", () => {
  expect(connectOffer({ live: false, listed: false, phone: false })).toBe("main");
  expect(connectOffer({ live: false, listed: true, phone: false })).toBe("small");
  expect(connectOffer({ live: true, listed: false, phone: false })).toBe("none");
  expect(connectOffer({ live: false, listed: false, phone: true })).toBe("main");
  expect(connectOffer({ live: false, listed: true, phone: true })).toBe("none");
});

it("묻는 창 — 다른 호스트의 물음에는 물러나지 않는다", () => {
  const none = { hostKey: null, password: null, other: false };
  expect(promptForHost("web", none)).toBe(false);
  expect(promptForHost("web", { ...none, password: "db" })).toBe(false);
  expect(promptForHost("web", { ...none, password: "WEB" })).toBe(true);
  expect(promptForHost("web", { ...none, hostKey: "web" })).toBe(true);
  expect(promptForHost("web", { ...none, other: true })).toBe(true);
});

it("글자 키 — 새로 시작 · 기록 보기와 겹치지 않고 수식 · 조합 중에는 듣지 않는다", () => {
  const ev = (extra: Partial<StartKeyEvent> = {}): StartKeyEvent => ({
    code: CONNECT_KEY, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...extra,
  });
  expect([...Object.values(START_KEYS), "KeyV"]).not.toContain(CONNECT_KEY);
  expect(isConnectKey(ev())).toBe(true);
  // 모두 다시 연결(Ctrl+Shift+R)은 전역으로 흘러간다
  expect(isConnectKey(ev({ ctrlKey: true, shiftKey: true }))).toBe(false);
  expect(isConnectKey(ev({ isComposing: true }))).toBe(false);
  expect(isConnectKey(ev({ code: "Enter" }))).toBe(false);
});

it("서버의 답 — 끝난 세션은 없는 것과 같다", () => {
  expect(["opening", "attached", "detached", "exited", "disconnected", "none", undefined].map(tileLinkOf)).toEqual([
    "opening", "up", "up", "none", "none", "none", "none",
  ]);
});
