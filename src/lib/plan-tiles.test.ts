import { describe, expect, it } from "vitest";
import type { Operation } from "$lib/operations";
import { freshPlanTiles, originKey, paneOriginKey, planAutoOpen, planCardTakesKeys, planStripModel, plansByPane, type PlanTilePane } from "$lib/plan-tiles";

/** 작업안 ↔ 낸 타일 짝짓기 · 타일별 대기 · 한 줄 띠 재료 (docs/log/2026-12-11-plan-card-in-tile.md) */

const NOW = 1_700_000_000_000;

function op(over: Partial<Operation> = {}): Operation {
  return {
    operationId: "op-1",
    command: "uptime",
    targets: ["s1"],
    cwd: null,
    validate: null,
    mode: "exec",
    strategy: "sequential",
    concurrency: 1,
    timeoutSeconds: 60,
    state: "awaitingApproval",
    createdAt: NOW,
    requestedAt: NOW,
    expiresAt: null,
    title: null,
    reason: null,
    idempotencyKey: null,
    ...over,
  };
}

const term = (id: string, historyStreamId?: string): PlanTilePane => ({ id, kind: "local", historyStreamId });
const ssh = (id: string): PlanTilePane => ({ id, kind: "ssh" });
const chat = (id: string, chatId: string): PlanTilePane => ({ id, kind: "chat", chat: { chatId, cli: "claude" } as PlanTilePane["chat"] });

describe("originKey · paneOriginKey", () => {
  it("터미널 모양은 세션 스트림(`historyStreamId ?? id`) · 채팅 타일은 chatId", () => {
    expect(originKey({ kind: "tile", stream: "s-9" })).toBe("tile:s-9");
    expect(originKey({ kind: "chatTile", chat: "ct-1" })).toBe("chat:ct-1");
    expect(paneOriginKey(term("pane-1", "s-9"))).toBe("tile:s-9");
    expect(paneOriginKey(term("pane-2"))).toBe("tile:pane-2");
    expect(paneOriginKey(chat("pane-3", "ct-1"))).toBe("chat:ct-1");
  });

  it("없는 · 빈 출처와 세션 없는 타일은 열쇠가 없다", () => {
    expect(originKey(undefined)).toBeNull();
    expect(originKey(null)).toBeNull();
    expect(originKey({ kind: "tile", stream: "" })).toBeNull();
    expect(paneOriginKey({ id: "pane-4", kind: "doc" })).toBeNull();
    expect(paneOriginKey({ id: "pane-5", kind: "chat" })).toBeNull();
  });
});

describe("plansByPane", () => {
  const panes = [term("pane-1", "s-1"), chat("pane-2", "ct-2"), ssh("pane-3")];

  it("타일마다 그 타일이 낸 대기 — 목록 순서(오래된 것부터) 그대로", () => {
    const a = op({ operationId: "a", origin: { kind: "tile", stream: "s-1" } });
    const b = op({ operationId: "b", origin: { kind: "chatTile", chat: "ct-2" } });
    const c = op({ operationId: "c", origin: { kind: "tile", stream: "s-1" } });
    const m = plansByPane([a, b, c], panes);
    expect([...m.keys()]).toEqual(["pane-1", "pane-2"]);
    expect(m.get("pane-1")?.map((o) => o.operationId)).toEqual(["a", "c"]);
    expect(m.get("pane-2")?.map((o) => o.operationId)).toEqual(["b"]);
  });

  it("출처가 없거나 · 타일을 못 찾거나(닫힌 타일) · 모양이 다르면 짝이 없다 — 작업안 독에서만 승인", () => {
    const none = op({ operationId: "none" });
    const gone = op({ operationId: "gone", origin: { kind: "tile", stream: "s-closed" } });
    // 채팅 id 를 터미널 열쇠로 · 스트림을 채팅 열쇠로 보낸 것은 다른 타일이다
    const crossA = op({ operationId: "x1", origin: { kind: "tile", stream: "ct-2" } });
    const crossB = op({ operationId: "x2", origin: { kind: "chatTile", chat: "s-1" } });
    expect(plansByPane([none, gone, crossA, crossB], panes).size).toBe(0);
  });

  it("같은 열쇠의 타일이 둘이면 처음 것 하나에만", () => {
    const m = plansByPane([op({ origin: { kind: "tile", stream: "s-1" } })], [term("pane-1", "s-1"), term("pane-9", "s-1")]);
    expect([...m.keys()]).toEqual(["pane-1"]);
  });
});

describe("planStripModel", () => {
  it("대기가 없으면 띠가 없다", () => {
    expect(planStripModel([], NOW, () => undefined)).toBeNull();
  });

  it("맨 앞 작업안 — 제목 · 대상 둘까지 · 나머지 수 · 남은 분 · 대기 수 · 판정 색", () => {
    const a = op({
      operationId: "a",
      title: "api 서비스 재시작",
      command: "touch /srv/api/restart.flag",
      targets: ["s1", "s2", "s3"],
      expiresAt: NOW + 13.2 * 60_000,
      analysis: { effect: "write" },
      effect: "write",
    });
    const m = planStripModel([a, op({ operationId: "b" })], NOW, (x) => ({ s1: "api-01", s2: "api-02" })[x]);
    expect(m).toEqual({
      operationId: "a",
      headline: "api 서비스 재시작",
      targets: ["api-01", "api-02"],
      moreTargets: 1,
      minutes: 14,
      count: 2,
      tone: "neutral",
    });
  });

  it("제목이 없으면 명령 첫 줄 발췌(알림과 같은 한 줄) · 모르는 대상은 원래 글 · 만료 없음 null · 지난 것 0", () => {
    const m = planStripModel([op({ command: "df -h\nrm -rf /tmp/x", targets: ["delegated:web-01"], expiresAt: NOW - 1 })], NOW, () => undefined);
    expect([m?.headline, m?.targets, m?.minutes]).toEqual(["df -h…", ["delegated:web-01"], 0]);
    expect(planStripModel([op()], NOW, () => undefined)?.minutes).toBeNull();
  });

  it("DB 작업안은 연결 이름이 대상", () => {
    const db = { connId: "c1", connName: "prod-pg", engine: "postgres", throughSsh: false, statements: [{ sql: "DELETE FROM t" }], maxAffected: 10 };
    const m = planStripModel([op({ targets: ["db:c1"], db: db as Operation["db"] })], NOW, () => undefined);
    expect(m?.targets).toEqual(["prod-pg"]);
  });

  it("위험한 명령은 띠도 실패색", () => {
    expect(planStripModel([op({ command: "rm -rf /var/www" })], NOW, () => undefined)?.tone).toBe("err");
  });
});

describe("freshPlanTiles", () => {
  const a = op({ operationId: "a" });
  const b = op({ operationId: "b" });

  it("처음 본 대기 중 짝이 선 것만 새것 · 본 집합은 지금 대기로 다시 짓는다(자라지 않는다)", () => {
    const r = freshPlanTiles(new Set(["a", "old"]), [a, b], new Map([["pane-1", [a, b]]]));
    expect(r.fresh.map((f) => [f.paneId, f.op.operationId])).toEqual([["pane-1", "b"]]);
    expect([...r.seen].sort()).toEqual(["a", "b"]);
  });

  it("짝 없이 먼저 본 대기는 뒤에 타일이 서도 새것이 아니다(부팅 뒤 늦게 복원된 탭)", () => {
    const first = freshPlanTiles(new Set(), [a], new Map());
    expect(first.fresh).toEqual([]);
    const later = freshPlanTiles(first.seen, [a], new Map([["pane-1", [a]]]));
    expect(later.fresh).toEqual([]);
  });
});

describe("planAutoOpen — 터미널 카드는 새 머리 작업안마다 한 번", () => {
  it("처음 온 머리는 연다 · 같은 머리가 다시 와도(재조회 · 다시 그림) 열지 않는다", () => {
    expect(planAutoOpen(null, "a", false)).toEqual({ open: true, last: "a" });
    expect(planAutoOpen("a", "a", false)).toEqual({ open: false, last: "a" });
  });
  it("머리가 바뀌면 다시 한 번 연다(뒤에 붙은 둘째는 머리를 바꾸지 않는다)", () => {
    expect(planAutoOpen("a", "b", false)).toEqual({ open: true, last: "b" });
  });
  it("빈 목록은 열지 않고 본 머리를 지우지 않는다 — 같은 작업안이 돌아와도 다시 열지 않는다", () => {
    expect(planAutoOpen("a", null, false)).toEqual({ open: false, last: "a" });
    expect(planAutoOpen(null, null, false)).toEqual({ open: false, last: null });
  });
  it("가림막 아래 온 머리는 열지 않고 본 것으로 친다 — 걷힌 뒤에도 그 작업안으로는 열지 않는다", () => {
    const under = planAutoOpen(null, "a", true);
    expect(under).toEqual({ open: false, last: "a" });
    expect(planAutoOpen(under.last, "a", false).open).toBe(false);
  });
});

describe("planCardTakesKeys — 보이는 카드만", () => {
  const on = { shown: true, veiled: false, touch: false, otherCard: false };
  it("펼친 카드 · 데스크톱 · 다른 카드 없음이면 받는다", () => {
    expect(planCardTakesKeys(on)).toBe(true);
  });
  it("접힘 · 가림막 · 터치 · 다른 카드가 기다림 중 하나라도면 받지 않는다", () => {
    expect(planCardTakesKeys({ ...on, shown: false })).toBe(false);
    expect(planCardTakesKeys({ ...on, veiled: true })).toBe(false);
    expect(planCardTakesKeys({ ...on, touch: true })).toBe(false);
    expect(planCardTakesKeys({ ...on, otherCard: true })).toBe(false);
  });
});
