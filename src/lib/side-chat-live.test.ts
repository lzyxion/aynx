import { describe, expect, it } from "vitest";
import {
  addSent,
  clearEnded,
  compactNoticeDetail,
  emptyLive,
  entryItem,
  foldAll,
  foldLive,
  historyHold,
  liveBusy,
  markSendFailed,
  parseCompactNotice,
  parseTaskTurnDetail,
  pendingPermissions,
  TASK_TURN_NOTICE,
  taskTurnDetail,
  seedLive,
  setSentLink,
  type LiveEntry,
  type LiveState,
} from "$lib/side-chat-live";
import type { SideChatEv, SideChatSnapshot } from "$lib/side-chat-api";
import { liveCut } from "$lib/transcript";
import { sentMatches } from "$lib/pane/composer-keys";
import type { TranscriptItem } from "$lib/context";

/**
 * 사이드 채팅 v2 4단계 — 사건 → 꼬리 접기(순수). 턴 하나의 흐름 · 조각 모으기 · 도구 · 권한 · 끝(끊김은 실패가 아님) · 알림 · 종료 ·
 * 스냅숏 다시 세우기 · 기록 받은 뒤 걷기 · 겹침 자르기.
 */

const CONV = "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

const ready: SideChatEv = { t: "ready", cli: "claude", version: "2.1.309", model: "sonnet", models: ["default", "opus", "sonnet"], efforts: { "": ["low", "high"], sonnet: ["low", "high"] }, conversationId: CONV };

function kinds(s: LiveState): string[] {
  return s.entries.map((e) => e.kind);
}

function only<K extends LiveEntry["kind"]>(s: LiveState, kind: K): Extract<LiveEntry, { kind: K }>[] {
  return s.entries.filter((e): e is Extract<LiveEntry, { kind: K }> => e.kind === kind);
}

function snap(over: Partial<SideChatSnapshot> = {}): SideChatSnapshot {
  return {
    links: [],
    chat: "c1",
    cli: "claude",
    model: "sonnet",
    effort: null,
    epoch: 1,
    leaseEpoch: 1,
    seq: 0,
    status: "ready",
    conversationId: CONV,
    liveTurn: [],
    pending: [],
    ...over,
  };
}

it("출력 속도 사건은 대화 꼬리를 건드리지 않는다", () => {
  const s = foldLive(emptyLive(), { t: "textDelta", item: null, text: "hello" });
  expect(foldLive(s, { t: "turnSpeed", tokS: 54, tokens: 27, genMs: 500, samples: [54], live: true, paused: false, exact: false })).toBe(s);
});

describe("foldLive — cliMode · cliCollab", () => {
  it("꼬리에 항목을 남기지 않고 같은 객체를 돌려준다(채팅 타일 상태 층이 따로 쥔다)", () => {
    const s = foldLive(emptyLive(), ready);
    expect(foldLive(s, { t: "cliMode", mode: "plan", choices: ["default", "acceptEdits", "plan"], chosen: "plan" })).toBe(s);
    expect(foldLive(s, { t: "cliCollab", mode: "plan", choices: ["default", "plan"], chosen: "plan" })).toBe(s);
  });
});

describe("foldLive — 턴 하나", () => {
  it("준비 → 보냄 → 받음 → 글 조각이 한 항목으로 모이고 끝 덩어리가 갈음한다 → 잘 끝남(알림 없음)", () => {
    let s = foldLive(emptyLive(), ready);
    expect(s.status).toBe("ready");
    expect(s.ready?.models).toEqual(["default", "opus", "sonnet"]);
    expect(s.ready?.efforts.sonnet).toEqual(["low", "high"]);
    expect(s.effort).toBeNull();
    expect(foldLive(s, { t: "effortChanged", effort: "high" }).effort).toBe("high");
    expect(seedLive(snap({ effort: "low" })).effort).toBe("low");
    expect(s.model).toBe("sonnet");
    expect(s.conversationId).toBe(CONV);
    s = addSent(s, "안녕", "c1");
    expect(only(s, "user")[0]).toMatchObject({ text: "안녕", accepted: false, failed: false });
    s = foldAll(s, [
      { t: "turnStarted", turn: null },
      { t: "userAccepted", clientId: "c1" },
      { t: "textDelta", item: "m1", text: "안" },
      { t: "textDelta", item: "m1", text: "녕하" },
      { t: "textDelta", item: "m1", text: "세요" },
    ]);
    expect(liveBusy(s)).toBe(true);
    expect(only(s, "user")[0].accepted).toBe(true);
    expect(kinds(s)).toEqual(["user", "text"]);
    expect(only(s, "text")[0]).toMatchObject({ text: "안녕하세요", done: false });
    s = foldLive(s, { t: "text", item: "m1", text: "안녕하세요!" });
    expect(only(s, "text")).toHaveLength(1);
    expect(only(s, "text")[0]).toMatchObject({ text: "안녕하세요!", done: true });
    const before = s.ended;
    s = foldLive(s, { t: "turnEnded", turn: null, outcome: "ok", message: null });
    expect(s.status).toBe("ready");
    expect(s.ended).toBe(before + 1);
    expect(kinds(s)).toEqual(["user", "text"]);
  });

  it("다른 item 의 조각 · 도구 뒤의 조각은 새 항목", () => {
    const s = foldAll(foldLive(emptyLive(), ready), [
      { t: "turnStarted", turn: null },
      { t: "textDelta", item: "m1", text: "a" },
      { t: "toolStarted", item: "t1", name: "Read", summary: "x.ts" },
      { t: "textDelta", item: "m1", text: "b" },
      { t: "textDelta", item: "m2", text: "c" },
    ]);
    expect(kinds(s)).toEqual(["text", "tool", "text", "text"]);
    expect(only(s, "text").map((e) => e.text)).toEqual(["a", "b", "c"]);
  });

  it("조각 없이 온 끝 덩어리(item 없음)는 새 항목", () => {
    const s = foldAll(emptyLive("running"), [{ t: "text", item: null, text: "끝" }]);
    expect(only(s, "text")[0]).toMatchObject({ item: null, text: "끝", done: true });
  });

  it("clientId 가 없는 받음(Codex null)은 받지 않은 첫 말을 받는다", () => {
    let s = addSent(addSent(emptyLive("ready"), "하나", "a"), "둘", "b");
    s = foldLive(s, { t: "userAccepted", clientId: null });
    expect(only(s, "user").map((e) => e.accepted)).toEqual([true, false]);
  });

  it("다른 창이 보낸 글(본문이 얹힌 받음)은 곧바로 받은 말풍선 — 내 글은 겹치지 않는다(2026-11-01)", () => {
    let s = addSent(emptyLive("ready"), "내 말", "mine");
    s = foldLive(s, { t: "userAccepted", clientId: "theirs", text: "원격에서", files: ["a.png"] });
    s = foldLive(s, { t: "userAccepted", clientId: "mine", text: "내 말" });
    const users = only(s, "user");
    expect(users.map((e) => [e.text, e.clientId, e.accepted])).toEqual([
      ["내 말", "mine", true],
      ["원격에서", "theirs", true],
    ]);
    expect(users[1].files).toEqual(["a.png"]);
    // 다시 접기(스냅숏 꼬리) — 같은 clientId 는 하나
    s = foldLive(s, { t: "userAccepted", clientId: "theirs", text: "원격에서" });
    expect(only(s, "user")).toHaveLength(2);
    // 본문이 없는 받음(옛 꼴 · 프로듀서)은 그대로
    expect(only(foldLive(s, { t: "userAccepted", clientId: "x" }), "user")).toHaveLength(2);
  });
});

describe("foldLive — 도구", () => {
  it("시작 → 흘러 온 출력 → 끝(ok) · 끝의 output 이 있으면 그것으로", () => {
    let s = foldAll(emptyLive("running"), [
      { t: "toolStarted", item: "t1", name: "Bash", summary: "ls", input: { command: "ls" } },
      { t: "toolOutput", item: "t1", text: "a\n" },
      { t: "toolOutput", item: "t1", text: "b\n" },
    ]);
    const t = only(s, "tool")[0];
    expect(t).toMatchObject({ name: "Bash", summary: "ls", output: "a\nb\n", finished: false, ok: null });
    expect(t.input).toContain('"command": "ls"');
    expect(entryItem(t)?.tool?.output).toBeNull(); // 도는 중
    s = foldLive(s, { t: "toolFinished", item: "t1", ok: true, output: null });
    expect(only(s, "tool")[0]).toMatchObject({ output: "a\nb\n", finished: true, ok: true });
    expect(entryItem(only(s, "tool")[0])?.tool).toMatchObject({ output: "a\nb\n", error: false });
    s = foldLive(s, { t: "toolStarted", item: "t2", name: "Read", summary: "y" });
    s = foldLive(s, { t: "toolFinished", item: "t2", ok: false, output: "nope" });
    expect(entryItem(only(s, "tool")[1])?.tool).toMatchObject({ output: "nope", error: true });
  });

  it("시작을 못 본 결과는 이름 없는 한 줄", () => {
    const s = foldLive(emptyLive("running"), { t: "toolFinished", item: "tx", ok: true, output: "r" });
    expect(only(s, "tool")[0]).toMatchObject({ name: "", finished: true, output: "r" });
  });

  it("문자열 입력은 그대로 · 입력 없음은 null", () => {
    let s = foldLive(emptyLive("running"), { t: "toolStarted", item: "t1", name: "X", summary: "", input: "raw" });
    s = foldLive(s, { t: "toolStarted", item: "t2", name: "Y", summary: "" });
    expect(only(s, "tool").map((e) => e.input)).toEqual(["raw", null]);
  });

  it("끊긴 턴의 흐르던 글은 턴 끝에 닫힌다 — 다음 턴의 item 없는 조각(Claude)이 거기 붙지 않는다", () => {
    let s = foldAll(emptyLive("running"), [
      { t: "textDelta", item: null, text: "…보고했습니다." },
      { t: "turnEnded", turn: null, outcome: "interrupted", message: null },
    ]);
    expect(only(s, "text")[0].done).toBe(true);
    s = foldAll(s, [{ t: "turnStarted", turn: null }, { t: "textDelta", item: null, text: "다만 Read 없이" }]);
    expect(only(s, "text").map((e) => e.text)).toEqual(["…보고했습니다.", "다만 Read 없이"]);
    const gone = foldAll(emptyLive("running"), [{ t: "textDelta", item: null, text: "a" }, { t: "exited", code: 1, reason: "crash" }]);
    expect(only(gone, "text")[0].done).toBe(true);
  });

  it("한 블록 안의 문단 나눔은 조각을 이어도 그대로 · 블록마다 끝 덩어리가 오면 블록마다 항목", () => {
    const s = foldAll(emptyLive("running"), [
      { t: "textDelta", item: null, text: "Edit 도구가 성공을 보고했습니다." },
      { t: "textDelta", item: null, text: "\n\n다만 Read 없이" },
      { t: "text", item: null, text: "Edit 도구가 성공을 보고했습니다.\n\n다만 Read 없이 바꿨습니다." },
      { t: "textDelta", item: null, text: "둘째 블록" },
      { t: "text", item: null, text: "둘째 블록." },
    ]);
    expect(only(s, "text").map((e) => e.text)).toEqual(["Edit 도구가 성공을 보고했습니다.\n\n다만 Read 없이 바꿨습니다.", "둘째 블록."]);
  });

  it("흐르는 글 사이에 알림 · 권한 카드 · 사람 글이 끼어도 글 줄은 하나(앞 토막이 두 번 보이지 않는다)", () => {
    const between: SideChatEv[][] = [
      [{ t: "notice", code: "mcp-status-failed", detail: "x" }],
      [{ t: "permission", requestId: "r1", kind: "tool", title: "Bash", detail: "ls", toolName: "Bash" }],
      [{ t: "userAccepted", clientId: "other", text: "끼어든 말" }],
    ];
    for (const item of [null, "m1"]) {
      for (const mid of between) {
        const s = foldAll(emptyLive("running"), [
          { t: "textDelta", item, text: "Hello " },
          ...mid,
          { t: "textDelta", item, text: "world" },
          { t: "text", item, text: "Hello world" },
        ]);
        expect(only(s, "text")).toEqual([expect.objectContaining({ text: "Hello world", done: true })]);
        expect(kinds(s)).toEqual(["text", mid[0].t === "userAccepted" ? "user" : mid[0].t]);
      }
    }
  });

  it("item 없는 글은 도구를 사이에 두면 섞지 않는다 · item 있는 글은 도구로 갈려도 끝 글이 첫 자리에 하나로", () => {
    const n = foldAll(emptyLive("running"), [
      { t: "textDelta", item: null, text: "a" },
      { t: "toolStarted", item: "t1", name: "Read", summary: "x" },
      { t: "textDelta", item: null, text: "b" },
    ]);
    expect(kinds(n)).toEqual(["text", "tool", "text"]);
    expect(only(n, "text").map((e) => e.text)).toEqual(["a", "b"]);

    const m = foldAll(emptyLive("running"), [
      { t: "textDelta", item: "m1", text: "a" },
      { t: "toolStarted", item: "t1", name: "Read", summary: "x" },
      { t: "textDelta", item: "m1", text: "b" },
      { t: "text", item: "m1", text: "ab" },
    ]);
    expect(kinds(m)).toEqual(["text", "tool"]);
    expect(only(m, "text")[0]).toMatchObject({ text: "ab", done: true });
  });

  it("지난 턴의 끝나지 않은 글에는 잇지 않는다", () => {
    // 옛 꼬리를 손으로 짓는다 — 턴 끝이 닫지 못한 글(n 1)이 경계(endedAt 2) 앞에 남았다
    const s: LiveState = { ...emptyLive("running"), entries: [{ n: 1, kind: "text", item: null, text: "old", done: false }], next: 2, endedAt: 2 };
    const out = foldAll(s, [{ t: "textDelta", item: null, text: "new" }]);
    expect(only(out, "text").map((e) => e.text)).toEqual(["old", "new"]);
  });

  it("끊긴 턴의 끝나지 않은 도구는 턴 끝에 끝난 것으로(영영 돌지 않게)", () => {
    const s = foldAll(emptyLive("running"), [
      { t: "toolStarted", item: "t1", name: "Bash", summary: "sleep" },
      { t: "turnEnded", turn: null, outcome: "interrupted", message: null },
    ]);
    expect(only(s, "tool")[0].finished).toBe(true);
  });
});

describe("foldLive — 권한", () => {
  const perm: SideChatEv = { t: "permission", requestId: "r1", kind: "command", title: "Run git push", detail: "git push", toolName: "Bash" };

  it("묻기 → 기다림 → 사람이 허용 · 같은 요청이 두 번 와도 카드 하나", () => {
    let s = foldAll(emptyLive("running"), [perm, perm]);
    expect(pendingPermissions(s)).toHaveLength(1);
    expect(pendingPermissions(s)[0]).toMatchObject({ requestId: "r1", permKind: "command", title: "Run git push", detail: "git push", toolName: "Bash" });
    s = foldLive(s, { t: "permissionResolved", requestId: "r1", decision: "allow", by: "human" });
    expect(pendingPermissions(s)).toHaveLength(0);
    expect(only(s, "permission")[0].resolved).toEqual({ decision: "allow", by: "human" });
  });

  it("CLI 가 거둔 것 · 프로세스가 끝나 닫힌 것", () => {
    let s = foldAll(emptyLive("running"), [perm, { t: "permissionResolved", requestId: "r1", decision: null, by: "cli" }]);
    expect(only(s, "permission")[0].resolved).toEqual({ decision: null, by: "cli" });
    s = foldAll(emptyLive("running"), [{ ...perm, requestId: "r2" }, { t: "exited", code: 1, reason: "crash" }]);
    expect(only(s, "permission")[0].resolved).toEqual({ decision: null, by: "closed" });
  });

  it("파일 바꾸기(diff) 카드 · 모르는 요청 결과는 무시", () => {
    let s = foldLive(emptyLive("running"), { t: "permission", requestId: "f1", kind: "fileChange", title: "Edit a.ts", detail: "--- a\n+++ b", toolName: "apply_patch" });
    expect(only(s, "permission")[0].permKind).toBe("fileChange");
    const same = foldLive(s, { t: "permissionResolved", requestId: "zz", decision: "deny", by: "human" });
    expect(same).toBe(s);
  });

  it("다음 턴이 서면 끝난 카드는 걷히고 기다리는 카드는 남는다", () => {
    const s = foldAll(emptyLive("ready"), [
      perm,
      { t: "permissionResolved", requestId: "r1", decision: "deny", by: "human" },
      { ...perm, requestId: "r9" },
      { t: "turnStarted", turn: null },
    ]);
    expect(only(s, "permission").map((e) => e.requestId)).toEqual(["r9"]);
  });
});

describe("foldLive — 끝 · 알림 · 종료", () => {
  it("끊김은 실패가 아니라 '중단함' 알림 · 오류는 그 글과 함께", () => {
    let s = foldLive(emptyLive("running"), { t: "turnEnded", turn: null, outcome: "interrupted", message: null });
    expect(only(s, "outcome")[0]).toMatchObject({ outcome: "interrupted" });
    s = foldLive(emptyLive("running"), { t: "turnEnded", turn: null, outcome: "error", message: "overloaded" });
    expect(only(s, "outcome")[0]).toMatchObject({ outcome: "error", message: "overloaded" });
  });

  it("확인하지 않은 버전은 항목이 아니라 칩 경고 · 대화 바뀜은 대화 id 만", () => {
    let s = foldLive(emptyLive(), { t: "notice", code: "untested-version", detail: "2.2.0" });
    expect(s.untested).toBe("2.2.0");
    expect(s.entries).toHaveLength(0);
    s = foldLive(s, { t: "notice", code: "conversation-changed", detail: "11111111-2222-4333-8444-555555555555" });
    expect(s.conversationId).toBe("11111111-2222-4333-8444-555555555555");
    expect(s.entries).toHaveLength(0);
    s = foldLive(s, { t: "notice", code: "stderr", detail: "boom" });
    expect(only(s, "notice")[0]).toMatchObject({ code: "stderr", detail: "boom" });
  });

  it("모델 바뀜", () => {
    expect(foldLive(emptyLive(), { t: "modelChanged", model: "opus" }).model).toBe("opus");
  });

  it("실린 외부 MCP — 사건이 이름 목록을 갈아 끼우고(꼬리 항목 없음) · 스냅숏이 다시 세운다", () => {
    const s = foldLive(emptyLive(), { t: "mcpServers", names: ["tavily", "context7"] });
    expect(s.mcp).toEqual(["tavily", "context7"]);
    expect(s.entries).toHaveLength(0);
    expect(foldLive(s, { t: "mcpServers", names: [] }).mcp).toEqual([]);
    expect(seedLive(snap({ mcpServers: ["tavily"] })).mcp).toEqual(["tavily"]);
    // 옛 서버(칸 없음)는 알던 것을 잇는다
    expect(seedLive(snap({}), s).mcp).toEqual(["tavily", "context7"]);
    expect(emptyLive().mcp).toEqual([]);
  });

  it("종료 — 상태 멈춤 · 이유 · 악수 정보 비움 · 도는 턴이었으면 턴 끝으로 센다", () => {
    let s = foldAll(emptyLive(), [ready, { t: "turnStarted", turn: null }, { t: "toolStarted", item: "t1", name: "Read", summary: "" }]);
    const ended = s.ended;
    s = foldLive(s, { t: "exited", code: null, reason: "protocol" });
    expect(s.status).toBe("stopped");
    expect(s.ready).toBeNull();
    expect(s.ended).toBe(ended + 1);
    expect(only(s, "tool")[0].finished).toBe(true);
    expect(only(s, "exited")[0]).toMatchObject({ reason: "protocol", code: null });
    // 쉬던 프로세스의 종료는 턴 끝이 아니다
    const idle = foldLive(foldLive(emptyLive(), ready), { t: "exited", code: 0, reason: "exit" });
    expect(idle.ended).toBe(0);
  });

  it("다시 준비되면 종료 알림은 걷힌다 · 다음 턴은 지난 알림을 걷는다", () => {
    let s = foldAll(emptyLive(), [{ t: "exited", code: 0, reason: "exit" }, { t: "notice", code: "stderr", detail: "x" }]);
    s = foldLive(s, ready);
    expect(kinds(s)).toEqual(["notice"]);
    s = foldLive(s, { t: "turnStarted", turn: null });
    expect(kinds(s)).toEqual([]);
  });
});

describe("clearEnded — 기록을 받은 뒤 끝난 턴의 꼬리 걷기", () => {
  it("끝난 턴의 본문 · 카드는 걷고, 알림과 그 뒤에 보낸 말은 남는다", () => {
    let s = addSent(foldLive(emptyLive(), ready), "하나", "a");
    s = foldAll(s, [
      { t: "turnStarted", turn: null },
      { t: "userAccepted", clientId: "a" },
      { t: "textDelta", item: "m", text: "답" },
      { t: "permission", requestId: "r1", kind: "tool", title: "WebFetch", detail: "https://x", toolName: "WebFetch" },
      { t: "permissionResolved", requestId: "r1", decision: "deny", by: "human" },
      { t: "turnEnded", turn: null, outcome: "error", message: "overloaded" },
    ]);
    s = addSent(s, "둘", "b"); // 기록을 받는 사이 보낸 다음 말
    const c = clearEnded(s);
    expect(kinds(c)).toEqual(["outcome", "user"]);
    expect(only(c, "user")[0].text).toBe("둘");
    expect(clearEnded(c)).toBe(c); // 걷을 것이 없으면 그대로
  });

  it("끝난 턴의 '중단함' 은 걷는다 — 기록이 끊김 표식으로 같은 줄을 그린다(F5 뒤와 같은 그림 · 겹치지 않게)", () => {
    let s = addSent(foldLive(emptyLive(), ready), "길게", "a");
    s = foldAll(s, [
      { t: "turnStarted", turn: null },
      { t: "textDelta", item: "m", text: "부분" },
      { t: "turnEnded", turn: null, outcome: "interrupted", message: null },
      { t: "notice", code: "stderr", detail: "x" },
    ]);
    expect(kinds(s)).toEqual(["user", "text", "outcome", "notice"]);
    s = addSent(s, "다음", "b");
    const c = clearEnded(s);
    expect(kinds(c)).toEqual(["notice", "user"]);
    // 기록을 받기 전(턴 끝의 한 번이 실패)에는 그대로 남는다
    expect(only(s, "outcome")).toHaveLength(1);
  });
});

describe("seedLive — 스냅숏으로 다시 세우기", () => {
  it("처음 붙기(F5) — 꼬리를 접고 기다리는 권한을 더한다 · 상태는 스냅숏의 것", () => {
    const perm: SideChatEv = { t: "permission", requestId: "r1", kind: "tool", title: "Bash", detail: "rm x", toolName: "Bash" };
    const s = seedLive(
      snap({
        status: "running",
        liveTurn: [{ t: "turnStarted", turn: null }, { t: "userAccepted", clientId: "c1" }, { t: "textDelta", item: "m", text: "생각 중" }],
        pending: [perm as Extract<SideChatEv, { t: "permission" }>],
      }),
    );
    expect(s.status).toBe("running");
    expect(kinds(s)).toEqual(["text", "permission"]);
    expect(pendingPermissions(s)).toHaveLength(1);
    expect(s.conversationId).toBe(CONV);
    expect(s.model).toBe("sonnet");
  });

  it("꼬리에 이미 든 권한 요청은 겹치지 않는다", () => {
    const perm = { t: "permission", requestId: "r1", kind: "tool", title: "Bash", detail: "", toolName: "Bash" } as const;
    const s = seedLive(snap({ status: "running", liveTurn: [{ t: "turnStarted", turn: null }, perm], pending: [perm] }));
    expect(only(s, "permission")).toHaveLength(1);
  });

  it("같은 페이지의 다시 맞추기 — 악수 정보 · 버전 경고 · 지금 턴의 내 말을 잇는다", () => {
    let prev = foldAll(emptyLive(), [ready, { t: "notice", code: "untested-version", detail: "9" }]);
    prev = addSent(prev, "질문", "c1");
    prev = foldAll(prev, [{ t: "turnStarted", turn: null }, { t: "textDelta", item: "m", text: "부분" }]);
    const s = seedLive(snap({ status: "running", liveTurn: [{ t: "turnStarted", turn: null }, { t: "textDelta", item: "m", text: "부분과 더" }] }), prev);
    expect(s.ready?.models).toEqual(ready.t === "ready" ? ready.models : []);
    expect(s.untested).toBe("9");
    expect(kinds(s)).toEqual(["user", "text"]);
    expect(only(s, "text")[0].text).toBe("부분과 더");
    expect(s.next).toBeGreaterThan(prev.next - 1); // 번호는 이어진다(화면 열쇠가 겹치지 않게)
  });

  it("빈틈 사이 턴이 끝났으면 ended 를 늘린다(기록을 다시 받게)", () => {
    let prev = foldAll(emptyLive(), [ready, { t: "turnStarted", turn: null }, { t: "textDelta", item: "m", text: "부분" }]);
    prev = { ...prev };
    const s = seedLive(snap({ status: "ready" }), prev);
    expect(s.ended).toBe(prev.ended + 1);
    expect(s.entries).toEqual([]);
  });

  it("쉬는 채팅의 다시 맞추기 — 아직 받지 않은 내 말만 남는다", () => {
    let prev = addSent(foldLive(emptyLive(), ready), "보내는 중", "c9");
    prev = markSendFailed(addSent(prev, "실패", "c8"), "c8");
    const s = seedLive(snap({ status: "ready" }), prev);
    expect(only(s, "user").map((e) => e.text)).toEqual(["보내는 중"]);
  });
});

describe("setSentLink — 서버가 붙인 연결 머리글의 칩", () => {
  it("그 말에만 붙고 entryItem 이 기록 항목처럼 싣는다 · 없거나 모르는 clientId 는 그대로", () => {
    const s = addSent(addSent(emptyLive(), "첫", "a"), "둘", "b");
    const link = { labels: ["PowerShell 7", "Claude Code"], unlinked: false };
    const linked = setSentLink(s, "b", link);
    expect(only(linked, "user").map((e) => e.link ?? null)).toEqual([null, link]);
    expect(entryItem(only(linked, "user")[1])?.link).toEqual(link);
    expect(entryItem(only(linked, "user")[0])?.link).toBeNull();
    expect(setSentLink(s, "b", null)).toBe(s);
    expect(setSentLink(s, "zz", { labels: [], unlinked: true })).toBe(s);
  });
});

describe("markSendFailed · entryItem", () => {
  it("보내지 못한 말에 표시 · 모르는 clientId 는 그대로", () => {
    const s = addSent(emptyLive(), "x", "a");
    expect(only(markSendFailed(s, "a"), "user")[0].failed).toBe(true);
    expect(markSendFailed(s, "zz")).toBe(s);
  });

  it("본문만 기록 항목 꼴 — 카드 · 알림은 null", () => {
    const s = foldAll(addSent(emptyLive("running"), "q", "a"), [
      { t: "text", item: null, text: "a" },
      { t: "permission", requestId: "r", kind: "tool", title: "", detail: "", toolName: "" },
      { t: "notice", code: "stderr", detail: null },
    ]);
    expect(s.entries.map((e) => entryItem(e)?.role ?? null)).toEqual(["user", "assistant", null, null]);
  });
});

describe("historyHold · liveCut — 턴이 도는 동안 받은 기록의 겹침 자르기", () => {
  const u = (text: string): TranscriptItem => ({ role: "user", text, truncated: false, images: 0, tool: null, at: 1 });
  const a = (text: string): TranscriptItem => ({ role: "assistant", text, truncated: false, images: 0, tool: null, at: 2 });

  it("돌지 않으면 자르지 않는다", () => {
    expect(historyHold(foldLive(emptyLive(), ready))).toBeNull();
    expect(liveCut([u("x"), a("y")], null, sentMatches)).toBeNull();
  });

  it("이 페이지에서 보낸 말 — 기록의 마지막 사람 말이 그 글이면 거기서부터, 아니면(아직 안 적힘) 자르지 않는다", () => {
    let s = addSent(foldLive(emptyLive(), ready), "새 질문", "c");
    s = foldLive(s, { t: "turnStarted", turn: null });
    const hold = historyHold(s);
    expect(hold).toEqual({ userText: "새 질문" });
    expect(liveCut([u("옛 질문"), a("옛 답"), u("새 질문"), a("부분")], hold, sentMatches)).toBe(2);
    expect(liveCut([u("옛 질문"), a("옛 답")], hold, sentMatches)).toBeNull();
  });

  it("그림만 보낸 말(2026-10-24) — 꼬리에 이름이 실리고, 기록의 글 없는 사람 말에서 자른다", () => {
    let s = addSent(foldLive(emptyLive(), ready), "", "c", ["a.png", "b.webp"]);
    const e = s.entries[s.entries.length - 1];
    expect(e.kind === "user" && e.files).toEqual(["a.png", "b.webp"]);
    expect("files" in addSent(emptyLive(), "글", "d").entries[0]).toBe(false);
    s = foldLive(s, { t: "turnStarted", turn: null });
    const hold = historyHold(s);
    const pic: TranscriptItem = { role: "user", text: null, truncated: false, images: 1, tool: null, at: 1 };
    expect(liveCut([u("옛 질문"), a("옛 답"), pic, a("부분")], hold, sentMatches)).toBe(2);
  });

  it("F5(꼬리에 내 말이 없다) — 마지막 사람 말 뒤부터 자른다 · 사람 말이 없으면 자르지 않는다", () => {
    const s = seedLive(snap({ status: "running", liveTurn: [{ t: "turnStarted", turn: null }, { t: "textDelta", item: "m", text: "부분" }] }));
    const hold = historyHold(s);
    expect(hold).toEqual({ userText: null });
    expect(liveCut([u("옛"), a("옛 답"), u("지금"), a("부분")], hold, sentMatches)).toBe(3);
    expect(liveCut([a("머리")], hold, sentMatches)).toBeNull();
  });

  it("채팅 타일의 끼워 넣은 말(earlier) — 턴 첫 말부터 자른다 · 뒤 말이 아직 안 적혔어도 · 차례가 다르면 자르지 않는다", () => {
    const hold = { userText: "끼움", earlier: ["처음"] };
    expect(liveCut([u("옛"), a("옛 답"), u("처음"), a("도구 뒤"), u("끼움"), a("부분")], hold, sentMatches)).toBe(2);
    expect(liveCut([u("옛"), a("옛 답"), u("처음"), a("부분")], hold, sentMatches)).toBe(2);
    expect(liveCut([u("처음"), a("답"), u("다른 말")], hold, sentMatches)).toBeNull();
    expect(liveCut([u("옛"), u("끼움")], hold, sentMatches)).toBeNull();
  });

  it("끝난 턴의 내 말은 근거가 아니다(경계 뒤의 것만)", () => {
    let s = addSent(foldLive(emptyLive(), ready), "옛 질문", "c1");
    s = foldAll(s, [{ t: "turnStarted", turn: null }, { t: "turnEnded", turn: null, outcome: "ok", message: null }, { t: "turnStarted", turn: null }]);
    expect(historyHold(s)).toEqual({ userText: null });
  });
});

describe("채팅 타일 — 목록 · 사용량 · 압축 사건", () => {
  it("commands · contextUsage 는 꼬리를 바꾸지 않는다(같은 객체)", () => {
    const s = foldLive(emptyLive(), ready);
    expect(foldLive(s, { t: "commands", commands: [{ name: "compact", description: "", hint: "", kind: "builtin", aliases: [] }], terminal: ["doctor"] })).toBe(s);
    expect(foldLive(s, { t: "contextUsage", used: 36149, window: 1000000, source: "turn" })).toBe(s);
  });

  it("rewindCaps · rewind 는 꼬리를 바꾸지 않는다(같은 객체)", () => {
    const s = foldLive(emptyLive(), ready);
    expect(foldLive(s, { t: "rewindCaps", files: true, conversation: true })).toBe(s);
    for (const phase of ["preview", "done", "failed"] as const) {
      const ev = { t: "rewind" as const, phase, anchor: "30b5bc5c-33b6-47d1-802c-c06d0d28a93a", scope: "both" as const, can: phase !== "failed", files: ["src/a.ts"], moreFiles: 0, insertions: 1, deletions: 1, turns: null, skippedLinks: null, error: null };
      expect(foldLive(s, ev)).toBe(s);
    }
  });

  it("started → 알림 compacting · done → 그 항목을 compacted 로 갈음", () => {
    let s = foldAll(foldLive(emptyLive(), ready), [{ t: "turnStarted", turn: null }, { t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }]);
    expect(only(s, "notice")).toEqual([expect.objectContaining({ code: "compacting", detail: "manual" })]);
    const n = only(s, "notice")[0].n;
    s = foldLive(s, { t: "compaction", phase: "done", trigger: "manual", preTokens: 36241, postTokens: 8335 });
    expect(only(s, "notice")).toEqual([{ n, kind: "notice", code: "compacted", detail: "36241>8335" }]);
  });

  it("started 없이 done → 새 항목 · 지난 턴의 compacting 은 걷고 결과는 새 줄", () => {
    let s = foldAll(foldLive(emptyLive(), ready), [{ t: "turnStarted", turn: null }, { t: "compaction", phase: "done", trigger: null, preTokens: null, postTokens: 8335 }]);
    expect(only(s, "notice").map((e) => [e.code, e.detail])).toEqual([["compacted", ">8335"]]);
    s = foldAll(s, [
      { t: "compaction", phase: "started", trigger: null, preTokens: null, postTokens: null },
      { t: "turnEnded", turn: null, outcome: "ok", message: null },
      { t: "compaction", phase: "done", trigger: null, preTokens: null, postTokens: null },
    ]);
    expect(only(s, "notice").map((e) => e.code)).toEqual(["compacted", "compacted"]);
  });

  it("started 가 되풀이돼도 compacting 줄은 하나 · done → compacted 하나(그 자리)", () => {
    const started = { t: "compaction" as const, phase: "started" as const, trigger: "auto", preTokens: null, postTokens: null };
    let s = foldAll(foldLive(emptyLive(), ready), [{ t: "turnStarted", turn: null }, started, started, started]);
    expect(only(s, "notice").map((e) => e.code)).toEqual(["compacting"]);
    const n = only(s, "notice")[0].n;
    expect(foldLive(s, started)).toBe(s);
    s = foldLive(s, { t: "compaction", phase: "done", trigger: "auto", preTokens: 390600, postTokens: null });
    expect(only(s, "notice")).toEqual([{ n, kind: "notice", code: "compacted", detail: "390600>" }]);
  });

  it("이미 쌓인 compacting 여럿(지난 턴 것 포함) → 끝 사건 하나에 전부 걷히고 결과 줄 하나", () => {
    for (const code of ["compacted", "compact-failed", "compact-canceled"]) {
      // 옛 서버가 낸 꼬리를 손으로 짓는다 — 지난 턴 하나 · 이 턴 둘
      const base = foldLive(emptyLive(), ready);
      const s: LiveState = {
        ...base,
        entries: [
          { n: 1, kind: "notice", code: "compacting", detail: null },
          { n: 2, kind: "text", item: "a", text: "x", done: true },
          { n: 3, kind: "notice", code: "compacting", detail: null },
          { n: 4, kind: "notice", code: "compacting", detail: null },
        ],
        next: 5,
        endedAt: 2,
      };
      const ev: SideChatEv =
        code === "compacted" ? { t: "compaction", phase: "done", trigger: null, preTokens: 1, postTokens: 2 } : { t: "notice", code, detail: null };
      const out = foldLive(s, ev);
      expect(out.entries.map((e) => [e.n, e.kind === "notice" ? e.code : e.kind])).toEqual([[2, "text"], [4, code]]);
    }
  });

  it("한 턴 안에서 압축 두 번 → 완료 줄 둘", () => {
    const started = { t: "compaction" as const, phase: "started" as const, trigger: "manual", preTokens: null, postTokens: null };
    const done = { t: "compaction" as const, phase: "done" as const, trigger: "manual", preTokens: 10, postTokens: 5 };
    const s = foldAll(foldLive(emptyLive(), ready), [{ t: "turnStarted", turn: null }, started, done, started, done]);
    expect(only(s, "notice").map((e) => e.code)).toEqual(["compacted", "compacted"]);
  });

  it("실패 · 멈춤 알림은 이 턴의 compacting 줄을 갈음 · 없으면 새 줄", () => {
    for (const code of ["compact-failed", "compact-canceled"]) {
      let s = foldAll(foldLive(emptyLive(), ready), [{ t: "turnStarted", turn: null }, { t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }]);
      const n = only(s, "notice")[0].n;
      s = foldLive(s, { t: "notice", code, detail: code === "compact-failed" ? "Not enough messages to compact." : null });
      expect(only(s, "notice")).toEqual([{ n, kind: "notice", code, detail: code === "compact-failed" ? "Not enough messages to compact." : null }]);
      s = foldAll(s, [{ t: "turnEnded", turn: null, outcome: "ok", message: null }, { t: "notice", code, detail: null }]);
      expect(only(s, "notice").map((e) => e.code)).toEqual([code, code]);
    }
    // 그 밖 알림은 갈음하지 않는다
    let s = foldAll(foldLive(emptyLive(), ready), [{ t: "turnStarted", turn: null }, { t: "compaction", phase: "started", trigger: null, preTokens: null, postTokens: null }]);
    s = foldLive(s, { t: "notice", code: "stderr", detail: "x" });
    expect(only(s, "notice").map((e) => e.code)).toEqual(["compacting", "stderr"]);
  });

  it("끝 사건 없이 턴이 끝나거나 CLI 가 죽으면 compacting 줄은 걷히고 결과 줄은 짓지 않는다", () => {
    const begin = foldAll(foldLive(emptyLive(), ready), [
      { t: "turnStarted", turn: null },
      { t: "compaction", phase: "started", trigger: "auto", preTokens: null, postTokens: null },
    ]);
    for (const end of [
      { t: "turnEnded", turn: null, outcome: "ok", message: null },
      { t: "turnEnded", turn: null, outcome: "interrupted", message: null },
      { t: "exited", code: 1, reason: "crash" },
    ] as SideChatEv[]) {
      const s = foldLive(begin, end);
      expect(only(s, "notice")).toEqual([]);
      expect(kinds(s)).not.toContain("text");
    }
  });

  it("원격 채팅 타일의 이어 보는 중 줄 — 턴이 끝나도 남고 따라가던 실행이 끝나면 걷힌다(그 밖 알림은 그대로)", () => {
    let s = foldAll(foldLive(emptyLive(), ready), [
      { t: "turnStarted", turn: null },
      { t: "notice", code: "remote-observing", detail: null },
      { t: "notice", code: "remote-observe-ask", detail: null },
      { t: "turnEnded", turn: null, outcome: "ok", message: null },
    ]);
    expect(only(s, "notice").map((e) => e.code)).toEqual(["remote-observing", "remote-observe-ask"]);
    s = foldLive(s, { t: "exited", code: 143, reason: "remote-observed" });
    expect(only(s, "notice").map((e) => e.code)).toEqual(["remote-observe-ask"]);
  });

  it("턴 끝 뒤에 늦게 온 압축 끝 사건은 꼬리 끝에 새 줄로", () => {
    const late: SideChatEv[] = [
      { t: "notice", code: "compact-failed", detail: "x" },
      { t: "notice", code: "compact-canceled", detail: null },
      { t: "compaction", phase: "done", trigger: null, preTokens: 1, postTokens: 2 },
    ];
    for (const ev of late) {
      let s = foldAll(foldLive(emptyLive(), ready), [
        { t: "turnStarted", turn: null },
        { t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null },
        { t: "text", item: "m", text: "답" },
        { t: "turnEnded", turn: null, outcome: "ok", message: null },
      ]);
      s = foldLive(s, ev);
      const code = ev.t === "notice" ? ev.code : "compacted";
      expect(s.entries.map((e) => (e.kind === "notice" ? e.code : e.kind))).toEqual(["text", code]);
    }
  });

  it("compactNoticeDetail ↔ parseCompactNotice 왕복 · 빈 쪽", () => {
    for (const [pre, post] of [[36241, 8335], [null, 8335], [36241, null], [null, null], [0, 0]] as const) {
      expect(parseCompactNotice(compactNoticeDetail(pre, post))).toEqual({ pre, post });
    }
    expect(compactNoticeDetail(null, null)).toBe("");
    expect(compactNoticeDetail(null, 8335)).toBe(">8335");
    expect(parseCompactNotice(null)).toEqual({ pre: null, post: null });
    expect(parseCompactNotice("manual")).toEqual({ pre: null, post: null });
  });
});

describe("foldLive — 채팅 타일 검토 · 목표 · 속도 · MCP 상태", () => {
  const started = (s: LiveState) => foldAll(foldLive(s, ready), [{ t: "turnStarted", turn: "B" }]);

  it("mcpStatus · goal · serviceTiers 는 꼬리를 바꾸지 않는다(같은 객체)", () => {
    const s = started(emptyLive());
    expect(foldLive(s, { t: "mcpStatus", source: "init", servers: [{ name: "blender", state: "connecting", auth: null, tools: null, scope: "user" }] })).toBe(s);
    expect(foldLive(s, { t: "goal", goal: { objective: "x", status: "active", tokensUsed: 0, tokenBudget: 500000, secondsUsed: 0, auto: false } })).toBe(s);
    expect(foldLive(s, { t: "goal", goal: null })).toBe(s);
    expect(foldLive(s, { t: "serviceTiers", byModel: { "gpt-6.2-sol": [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }] }, thread: "default" })).toBe(s);
  });

  it("review started → 알림 reviewing · 끝 → reviewing 을 걷고 결과 글 뒤에 reviewed(글 항목은 글이 있을 때만)", () => {
    let s = foldLive(started(emptyLive()), { t: "review", phase: "started", label: "current changes", text: null });
    const at = s.entries.length - 1;
    expect(s.entries[at]).toMatchObject({ kind: "notice", code: "reviewing", detail: "current changes" });
    s = foldLive(s, { t: "text", item: "m1", text: "중간 글" });
    s = foldLive(s, { t: "review", phase: "done", label: "current changes", text: "1. [P1] 고칠 것" });
    expect(s.entries.filter((e) => e.kind === "notice" && e.code === "reviewing")).toEqual([]);
    const tail = s.entries.slice(-3);
    expect(tail.map((e) => (e.kind === "text" ? e.text : e.kind === "notice" ? e.code : e.kind))).toEqual(["중간 글", "1. [P1] 고칠 것", "reviewed"]);
    expect(tail[1]).toMatchObject({ kind: "text", item: `review:${tail[1].n}`, done: true });
    expect(tail[2]).toMatchObject({ kind: "notice", code: "reviewed", detail: "current changes" });

    const t = foldLive(started(emptyLive()), { t: "review", phase: "started", label: "main", text: null });
    const before = t.entries.length;
    expect(foldLive(t, { t: "review", phase: "done", label: "main", text: null }).entries.length).toBe(before);
    expect(foldLive(t, { t: "review", phase: "done", label: "main", text: "  " }).entries.length).toBe(before);
  });

  it("끊긴 검토의 끝 → review-stopped(마쳤다고 하지 않는다) · 결과 글 뒤", () => {
    let s = foldLive(started(emptyLive()), { t: "review", phase: "started", label: "current changes", text: null });
    s = foldLive(s, { t: "text", item: "m1", text: "Review was interrupted." });
    s = foldLive(s, { t: "review", phase: "stopped", label: "current changes", text: null });
    const codes = s.entries.map((e) => (e.kind === "notice" ? e.code : e.kind));
    expect(codes.slice(-2)).toEqual(["text", "review-stopped"]);
    expect(codes).not.toContain("reviewed");
    expect(codes).not.toContain("reviewing");
  });

  it("started 없이 done → reviewed 를 덧붙인다 · 지난 턴의 reviewing 도 걷는다", () => {
    let s = foldLive(started(emptyLive()), { t: "review", phase: "done", label: "commit abc", text: "결과" });
    const tail = s.entries.slice(-2);
    expect(tail[0]).toMatchObject({ kind: "text", item: `review:${tail[0].n}`, text: "결과" });
    expect(tail[1]).toMatchObject({ kind: "notice", code: "reviewed", detail: "commit abc" });

    s = foldLive(started(emptyLive()), { t: "review", phase: "started", label: "old", text: null });
    s = foldLive(s, { t: "turnEnded", turn: "B", outcome: "ok", message: null });
    s = foldLive(s, { t: "review", phase: "done", label: "new", text: null });
    expect(s.entries.filter((e) => e.kind === "notice").map((e) => (e.kind === "notice" ? e.code : ""))).toEqual(["reviewed"]);
  });

  it("started 가 되풀이돼도 reviewing 줄은 하나 · 쌓인 reviewing 여럿은 끝 하나에 전부 걷힌다", () => {
    const st = { t: "review" as const, phase: "started" as const, label: "x", text: null };
    const s = foldAll(started(emptyLive()), [st, st, st]);
    expect(only(s, "notice").map((e) => e.code)).toEqual(["reviewing"]);
    expect(foldLive(s, st)).toBe(s);
    for (const phase of ["done", "stopped"] as const) {
      const base = foldLive(emptyLive(), ready);
      const piled: LiveState = {
        ...base,
        entries: [
          { n: 1, kind: "notice", code: "reviewing", detail: null },
          { n: 2, kind: "text", item: "a", text: "x", done: true },
          { n: 3, kind: "notice", code: "reviewing", detail: null },
          { n: 4, kind: "notice", code: "reviewing", detail: null },
        ],
        next: 5,
        endedAt: 2,
      };
      const out = foldLive(piled, { t: "review", phase, label: "x", text: null });
      expect(out.entries.map((e) => (e.kind === "notice" ? e.code : e.kind))).toEqual(["text", phase === "done" ? "reviewed" : "review-stopped"]);
    }
  });
});

describe("채팅 타일 자동 턴 표시 줄 — `taskTurn`", () => {
  const ended = (s: LiveState) => foldLive(s, { t: "turnEnded", turn: null, outcome: "ok", message: null });
  it("턴 시작 바로 뒤 · 말풍선 없이 · 그 턴의 답과 함께 걷힌다(알림처럼 남지 않는다)", () => {
    let s = foldAll(emptyLive("ready"), [
      { t: "turnStarted", turn: null },
      { t: "taskTurn", tasks: [{ kind: "agent", status: "completed", description: "머리줄 칩: 고침" }] },
      { t: "text", item: null, text: "끝났습니다" },
    ]);
    expect(s.entries.map((e) => e.kind)).toEqual(["notice", "text"]);
    const n = s.entries[0];
    expect(n.kind === "notice" && n.code).toBe(TASK_TURN_NOTICE);
    expect(n.kind === "notice" ? parseTaskTurnDetail(n.detail) : null).toEqual({ status: "completed", kind: "agent", description: "머리줄 칩: 고침" });
    s = clearEnded(ended(s));
    expect(s.entries).toEqual([]);
    expect(taskTurnDetail([])).toBeNull();
    expect(parseTaskTurnDetail(null)).toBeNull();
  });

  it("작업 사건은 꼬리에 줄을 만들지 않는다 · 도구 줄은 호출 id 를 싣는다", () => {
    const s = foldAll(emptyLive("ready"), [
      { t: "turnStarted", turn: null },
      { t: "toolStarted", item: "toolu_1", name: "Agent", summary: "Run checks" },
      { t: "task", task: { id: "a1", item: "toolu_1", kind: "agent", background: true, status: "running", description: "Run checks", activity: null, tools: null, tokens: null, ms: null } },
      { t: "backgroundTasks", tasks: [{ id: "a1", kind: "agent", description: "Run checks" }] },
    ]);
    expect(s.entries.map((e) => e.kind)).toEqual(["tool"]);
    expect(entryItem(s.entries[0])?.tool?.id).toBe("toolu_1");
  });
});
