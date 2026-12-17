// 오케스트레이션 2단계 단계 3 — 조정자 채팅(aynx-notes docs/log/2026-10-30-orchestration-structured-producer.md 4-2 · 5-1 · 5-2 · 2-4).
import { describe, expect, it } from "vitest";
import { listPanes, newProducerPane, newRunPane, adoptTab, type PaneSpec, type TabSpec } from "$lib/session";
import { deserialize, serialize } from "$lib/tabs";
import { buildSnapshot, parseSnapshot } from "$lib/mirror/snapshot";
import { mirrorTileMode } from "$lib/mirror/tile-policy";
import { newProducerChatId, parseProducerSpec, producerChatIdOk, saveProducerSpec } from "./orch-tab";
import {
  adoptKeepsPause,
  agyMcpName,
  eulReul,
  goneReadOnly,
  isAynxServer,
  producerActivity,
  queueRows,
  queueSummary,
  restartableWhy,
  updateTaskState,
  waitTracks,
} from "./model/producer";
import { isProducerEvent } from "./producer-api";

let seq = 0;
function tab(root: TabSpec["root"]): TabSpec {
  seq += 1;
  return { id: `t${seq}`, title: `탭 ${seq}`, root };
}
/** 조정자 채팅 타일 옆 진행 칸 — 보통 탭 */
function beside(p: PaneSpec, run: PaneSpec): TabSpec["root"] {
  return { type: "split", dir: "row", ratio: 0.5, a: { type: "leaf", pane: p }, b: { type: "leaf", pane: run } };
}
const producerOf = (t: TabSpec) => listPanes(t.root).find((x) => x.kind === "producer") ?? null;
function leaf(opened = false, extra: Partial<NonNullable<PaneSpec["producer"]>> = {}): PaneSpec {
  return newProducerPane({ chatId: newProducerChatId(), cli: "claude", model: "opus", effort: "high", studio: "C:/repo", ...(opened ? { opened } : {}), ...extra });
}

describe("조정자 잎 — 탭 모양 · 주소", () => {
  it("주소 모양 — 채팅 id 가 틀리면 버린다 · 낱말 칸은 비운다 · 키 순서 고정", () => {
    const id = newProducerChatId();
    expect(producerChatIdOk(id)).toBe(true);
    expect(producerChatIdOk("sc-1")).toBe(false);
    expect(parseProducerSpec({ chatId: "pc-../x" })).toBeNull();
    expect(parseProducerSpec({ chatId: id, cli: "claude", model: "a b", effort: "high", studio: "C:/r", opened: true, conv: "x" })).toEqual({
      chatId: id,
      cli: "claude",
      model: "",
      effort: "high",
      studio: "C:/r",
      opened: true,
    });
    expect(Object.keys(saveProducerSpec({ studio: "s", chatId: id, effort: "", model: "", cli: "codex", conv: "0199aabb-ccdd" }))).toEqual([
      "chatId",
      "cli",
      "model",
      "effort",
      "studio",
      "conv",
    ]);
  });

  it("저장 왕복 · 창 이관 · 원격 거울에 잎의 주소가 따라간다(토큰 없음)", () => {
    const p = leaf(true, { conv: "0199aabb-ccdd-eeff" });
    const a = tab(beside(p, newRunPane("run-3")));
    const back = deserialize(JSON.parse(JSON.stringify(serialize([a], a.id))));
    const got = producerOf(back.tabs[0]);
    expect(got?.producer).toEqual(p.producer);
    const moved = adoptTab(JSON.parse(JSON.stringify(a)) as TabSpec, () => undefined);
    expect(producerOf(moved)?.producer?.chatId).toBe(p.producer?.chatId);
    const snap = buildSnapshot({ source: "home", workspace: { id: "w1", name: "W" }, tabs: [{ ...a, workspaceId: "w1" }], activeTabId: a.id, focusOf: () => null });
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(snap)));
    const mp = parsed ? listPanes(parsed.tabs[0].root).find((x) => x.kind === "producer") : null;
    expect(mp?.producer?.chatId).toBe(p.producer?.chatId);
    expect(JSON.stringify(snap)).not.toMatch(/token/i);
    expect(mirrorTileMode("producer")).toBe("render");
  });
});

describe("Aynx 도구 줄 — 서버 · agy 풀기 · 기다리는 작업", () => {
  it("Aynx 세션 서버 이름 — 인스턴스 · dev · agy 턴 꼬리 · Codex 별칭만", () => {
    for (const s of ["aynx-sessions", "aynx-sessions-dev", "aynx-sessions-0123456789ab", "aynx-sessions-dev-0123456789ab", "aynx_sessions_dev"]) expect(isAynxServer(s), s).toBe(true);
    for (const s of ["github", "aynx", "aynx-sessionsx", "my-aynx-sessions"]) expect(isAynxServer(s), s).toBe(false);
  });

  it("agy call_mcp_tool — 인자의 ServerName · ToolName, 없으면 '서버.도구' 꼴 제목 · 꼴이 틀리면 풀지 않는다", () => {
    const call = (input: unknown, summary = "") => agyMcpName({ name: "call_mcp_tool", summary, input: input === null ? null : JSON.stringify(input) });
    expect(call({ ServerName: "aynx-sessions-0123456789ab", ToolName: "get_run", Arguments: {} })).toBe("mcp__aynx-sessions-0123456789ab__get_run");
    expect(call(null, "github.create_issue")).toBe("mcp__github__create_issue");
    expect(call({ ServerName: "a b", ToolName: "x" })).toBeNull();
    expect(call({ ToolName: "x" }, "Call tool")).toBeNull();
    expect(agyMcpName({ name: "run_command", summary: "a.b", input: JSON.stringify({ ServerName: "s", ToolName: "t" }) })).toBeNull();
  });

  it("agy 실시간 — 서버가 푼 입력(server · tool) · 제목 'MCP Tool <도구>' 는 Aynx 조율 도구일 때만 Aynx", () => {
    const call = (input: unknown, summary = "") => agyMcpName({ name: "call_mcp_tool", summary, input: input === null ? null : JSON.stringify(input) });
    expect(call({ server: "aynx-sessions-0123456789ab", tool: "wait_run", arguments: {} }, "MCP Tool wait_run")).toBe("mcp__aynx-sessions-0123456789ab__wait_run");
    for (const tool of ["get_run", "create_task", "spawn_worker", "wait_run", "update_task", "complete_run"]) expect(call(null, `MCP Tool ${tool}`), tool).toBe(`mcp__aynx-sessions__${tool}`);
    expect(call("", "MCP Tool get_run")).toBe("mcp__aynx-sessions__get_run");
    for (const title of ["MCP Tool list_issues", "MCP Tool list_sessions", "MCP Tool get run", "Tool get_run"]) expect(call(null, title), title).toBeNull();
  });

  it("update_task — state 칸(agy 는 Arguments · arguments 안)만 · 모르는 낱말 · 없음은 null", () => {
    expect(updateTaskState(JSON.stringify({ taskId: "t1", version: 2, state: "accepted" }))).toBe("accepted");
    expect(updateTaskState(JSON.stringify({ ServerName: "aynx-sessions-1", ToolName: "update_task", Arguments: { state: "rejected" } }))).toBe("rejected");
    expect(updateTaskState(JSON.stringify({ server: "aynx-sessions-1", tool: "update_task", arguments: { state: "cancelled" } }))).toBe("cancelled");
    for (const v of [JSON.stringify({ title: "x" }), JSON.stringify({ state: "reported" }), "nope", null]) expect(updateTaskState(v)).toBeNull();
  });

  it("wait_run — attemptIds 의 작업 번호(같은 작업은 한 번 · 모르는 시도 · 다른 칸은 빼고)", () => {
    const d = { tasks: [{ id: "t1" }, { id: "t2" }], attempts: [{ id: "a1", taskId: "t1" }, { id: "a2", taskId: "t2" }, { id: "a3", taskId: "t2" }] };
    expect(waitTracks(JSON.stringify({ runId: "r", attemptIds: ["a2", "a3", "zz"] }), d)).toEqual([2]);
    expect(waitTracks(JSON.stringify({ ServerName: "aynx-sessions-0123", ToolName: "wait_run", Arguments: { attemptIds: ["a1"] } }), d)).toEqual([1]);
    expect(waitTracks(JSON.stringify({ server: "aynx-sessions-0123", tool: "wait_run", arguments: { attemptIds: ["a3"] } }), d)).toEqual([2]);
    expect(waitTracks(JSON.stringify({ attemptIds: ["zz"] }), d)).toEqual([]);
    expect(waitTracks(JSON.stringify({ attemptIds: ["a1"] }), null)).toEqual([]);
  });

  it("wait_run — attemptIds 가 없거나 못 찾으면(입력 없음 · 스웜 전체 · 상세가 아직 모르는 시도) 진행 중 작업 번호", () => {
    const d = { tasks: [{ id: "t1", state: "accepted" }, { id: "t2", state: "active" }, { id: "t3", state: "todo" }] };
    for (const input of [null, "", "not json", JSON.stringify({ runId: "r", until: "any" }), JSON.stringify({ attemptIds: ["new"] })]) expect(waitTracks(input, d), String(input)).toEqual([2]);
    expect(waitTracks(null, { tasks: [{ id: "t1", state: "active" }, { id: "t2", state: "active" }] })).toEqual([1, 2]);
    expect(waitTracks(null, { tasks: [{ id: "t1", state: "accepted" }] })).toEqual([]);
  });

  it("숫자 뒤 을/를", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(eulReul)).toEqual(["eul", "reul", "eul", "reul", "reul", "eul", "eul", "eul", "reul", "eul", "reul"]);
  });
});

describe("대기열 줄", () => {
  it("서버 보기(글 없음) + 이 창이 보낸 글 — 보낸 것 · 취소한 것은 빼고, 아직 보내지 않은 것만 [취소]", () => {
    const rows = queueRows(
      {
        items: [
          { clientId: "a", state: "queued" },
          { clientId: "b", state: "failed" },
          { clientId: "c", state: "sent" },
          { clientId: "d", state: "queued" },
        ],
        held: true,
      },
      { a: "첫째", b: "둘째" },
    );
    expect(rows).toEqual([
      { clientId: "a", state: "queued", text: "첫째", cancellable: true },
      { clientId: "b", state: "failed", text: "둘째", cancellable: false },
      { clientId: "d", state: "queued", text: null, cancellable: true },
    ]);
    expect(queueSummary(rows, true)).toEqual({ count: 3, held: true, failed: 1 });
    expect(queueSummary([], true)).toEqual({ count: 0, held: false, failed: 0 });
    expect(queueRows(null, {})).toEqual([]);
  });

  it("첨부만 보낸 글도 새 창과 보낸 창에 이름이 보인다", () => {
    const queue = { items: [{ clientId: "a", state: "queued" as const, files: ["a.png", "b.txt"] }], held: false };
    expect(queueRows(queue, {})[0].text).toBe("a.png · b.txt");
    expect(queueRows(queue, { a: "  " })[0].text).toBe("a.png · b.txt");
    expect(queueRows(queue, { a: "확인" })[0].text).toBe("확인 · a.png · b.txt");
  });
});

describe("머리 상태 낱말 · 끝 · 이어받기", () => {
  const base = { readOnly: false, life: "live" as const, gone: false, status: "ready", sending: false, pending: 0, album: null };
  it("기록만 > 끝남 > 권한 > 응답 중 > 시작 중 > 작업자 기다림 > 쉼", () => {
    expect(producerActivity({ ...base, readOnly: true, status: "running" })).toBe("readOnly");
    expect(producerActivity({ ...base, gone: true })).toBe("ended");
    expect(producerActivity({ ...base, life: "ended" })).toBe("ended");
    expect(producerActivity({ ...base, status: "running", pending: 1 })).toBe("permission");
    expect(producerActivity({ ...base, status: "running" })).toBe("responding");
    expect(producerActivity({ ...base, sending: true })).toBe("starting");
    expect(producerActivity({ ...base, album: { state: "running" } })).toBe("waiting");
    expect(producerActivity({ ...base, album: { state: "paused" } })).toBe("idle");
    expect(producerActivity(base)).toBe("idle");
  });

  it("다시 말하면 이어 가는 끝 — 닫기 · 모두 닫기만 아니다", () => {
    for (const w of ["exited", "crashed", "ttl", "album-ended", "server-restarted", "start-failed"]) expect(restartableWhy(w)).toBe(true);
    expect(restartableWhy("closed")).toBe(false);
    expect(restartableWhy("close-all")).toBe(false);
  });

  it("이어받기 판정 — 멈춤 그대로", () => {
    expect(adoptKeepsPause({ adoptable: { restore: true, autoResume: false } })).toBe(true);
    expect(adoptKeepsPause({ adoptable: { restore: true, autoResume: true } })).toBe(false);
    expect(adoptKeepsPause(null)).toBe(false);
  });

  it("서버 표에 없는 채팅 — 귀속 스웜이 orphaned 이고 되찾을 수 없으면 처음부터 기록만", () => {
    expect(goneReadOnly({ state: "orphaned", adoptable: { restore: false, autoResume: false, why: "orphaned" } })).toBe(true);
    expect(goneReadOnly({ state: "orphaned", adoptable: { restore: true, autoResume: false } })).toBe(false);
    expect(goneReadOnly({ state: "paused", adoptable: { restore: false, autoResume: false } })).toBe(false);
    expect(goneReadOnly(null)).toBe(false);
  });
});

describe("구독 통로", () => {
  it("그 채팅의 봉투만 믿는다(다른 채팅 · 모르는 꼬리표 · 모양이 틀린 값은 버린다)", () => {
    const ok = { chat: "pc-a", epoch: 2, seq: 5, ev: { t: "text", item: null, text: "답" }, subs: [] };
    expect(isProducerEvent(ok, "pc-a")).toBe(true);
    expect(isProducerEvent(ok, "pc-b")).toBe(false);
    expect(isProducerEvent({ ...ok, ev: { t: "wake" } }, "pc-a")).toBe(false);
    expect(isProducerEvent({ ...ok, seq: "5" }, "pc-a")).toBe(false);
    expect(isProducerEvent(null, "pc-a")).toBe(false);
  });
});
