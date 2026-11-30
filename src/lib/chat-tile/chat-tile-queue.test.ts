import { describe, expect, it } from "vitest";
import { addSent, emptyLive, foldLive } from "$lib/side-chat-live";
import { adoptQueued, cancellable, delivered, enqueue, queuedOf, slashText, takeQueued, type ChatTileQueued } from "./chat-tile-queue";

const q = (clientId: string, state: ChatTileQueued["state"], extra: Partial<ChatTileQueued> = {}): ChatTileQueued => ({ clientId, text: `글 ${clientId}`, files: [], state, ...extra });

describe("slashText — 서버 slash_text 와 같다", () => {
  it("앞 공백을 건너 `/` 로 시작하면 명령", () => {
    expect([slashText("/compact"), slashText("  /goal x"), slashText("a /b"), slashText("")]).toEqual([true, true, false, false]);
  });
});

describe("queuedOf — 스냅숏 queued", () => {
  it("꼴이 맞는 줄만 · 상태는 passed · held 뿐", () => {
    expect(
      queuedOf([
        { clientId: "a", text: "x", files: ["a.png", 3], state: "held" },
        { clientId: "b", text: "y", files: [], state: "sending" },
        { clientId: 1, text: "z", state: "passed" },
        null,
      ]),
    ).toEqual([{ clientId: "a", text: "x", files: ["a.png"], state: "held" }]);
    expect(queuedOf(undefined)).toEqual([]);
  });
});

describe("enqueue — userQueued · 보내기 답", () => {
  it("모르는 글은 끝에 · 같은 글은 자리 그대로 상태만", () => {
    let s = emptyLive("running");
    let r = enqueue(s, [], { clientId: "a", text: "A", files: [], state: "passed" });
    r = enqueue(r.state, r.queued, { clientId: "b", text: "B", files: [], state: "held" });
    r = enqueue(r.state, r.queued, { clientId: "a", text: "A", files: [], state: "held" });
    expect(r.queued.map((x) => [x.clientId, x.state])).toEqual([["a", "held"], ["b", "held"]]);
    s = r.state;
    expect(s.entries).toEqual([]);
  });

  it("꼬리의 읽히지 않은 보낸 말은 대기로 옮긴다 · 읽힌 말은 그대로", () => {
    let s = addSent(emptyLive("ready"), "보냄", "c1", ["a.ts"]);
    let r = enqueue(s, [], { clientId: "c1", text: "보냄", files: [], state: "held" });
    expect([r.state.entries, r.queued]).toEqual([[], [{ clientId: "c1", text: "보냄", files: ["a.ts"], state: "held" }]]);
    s = foldLive(addSent(emptyLive("running"), "읽힘", "c2"), { t: "userAccepted", clientId: "c2" });
    r = enqueue(s, [], { clientId: "c2", text: "읽힘", files: [], state: "passed" });
    expect([r.state, r.queued]).toEqual([s, []]);
  });

  it("넘어가면 취소 중 표지를 걷고 · 다시 쥐면 [취소] 를 다시 보인다", () => {
    const s = emptyLive("running");
    let r = enqueue(s, [q("h", "held", { canceling: true })], { clientId: "h", text: "", files: [], state: "passed" });
    expect([r.queued[0].canceling, cancellable(r.queued[0])]).toEqual([false, false]);
    r = enqueue(s, [q("h", "passed", { noCancel: true })], { clientId: "h", text: "", files: [], state: "held" });
    expect(cancellable(r.queued[0])).toBe(true);
  });
});

describe("delivered — 보내기 답의 길", () => {
  it("sending 만 고친다 · turn 은 꼬리로 보낼 글을 돌려준다", () => {
    const s = emptyLive("running");
    expect(delivered(s, [q("a", "sending")], "a", "held").queued.map((x) => x.state)).toEqual(["held"]);
    expect(delivered(s, [q("a", "passed")], "a", "held").queued.map((x) => x.state)).toEqual(["passed"]);
    const t = delivered(s, [q("a", "sending"), q("b", "passed")], "a", "turn");
    expect([t.queued.map((x) => x.clientId), t.toEntry?.clientId]).toEqual([["b"], "a"]);
    expect(delivered(s, [q("a", "sending")], "a", undefined).toEntry?.clientId).toBe("a");
  });
});

describe("adoptQueued — 다시 붙기", () => {
  it("스냅숏이 기준 · 답 못 받은 이 창 글은 남김 · 읽힌 글 · 넘어간 다른 글은 버림 · 취소 중 표지는 쥔 글에만 잇는다", () => {
    const s = foldLive(addSent(emptyLive("running"), "읽힘", "r"), { t: "userAccepted", clientId: "r" });
    const prev = [q("h", "held", { canceling: true }), q("m", "sending"), q("r", "sending"), q("old", "passed")];
    expect(adoptQueued(prev, [q("h", "held")], s)).toEqual([q("h", "held", { canceling: true }), q("m", "sending")]);
    expect(adoptQueued(prev, [q("h", "passed")], s)[0].canceling).toBeUndefined();
  });
});

describe("takeQueued", () => {
  it("뺀 글을 돌려준다 · 없으면 null", () => {
    expect(takeQueued([q("a", "passed"), q("b", "held")], "b")).toEqual({ queued: [q("a", "passed")], taken: q("b", "held") });
    expect(takeQueued([q("a", "passed")], null).taken).toBeNull();
  });
});

describe("사이드 채팅 접기는 새 사건을 버린다", () => {
  it("userQueued · userDropped · userBounced — 꼬리 그대로", () => {
    const s = addSent(emptyLive("running"), "말", "c1");
    expect(foldLive(s, { t: "userQueued", clientId: "c9", text: "x", files: [], state: "passed" })).toBe(s);
    expect(foldLive(s, { t: "userDropped", clientId: "c1", reason: "exited", text: "말", files: [] })).toBe(s);
    expect(foldLive(s, { t: "userBounced", clientId: "c1" })).toBe(s);
  });
});
