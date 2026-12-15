// 조정자 대화의 사람 말 — Aynx 도구 낱말 · 기다리는 작업 · `on` 이 가른 줄만(돌아온 채팅 타일의 조정자 구간)
import { describe, expect, it, vi } from "vitest";

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}${JSON.stringify(p)}` : key) }));

const { aynxToolWord, producerMcpWords, wakeWhatText } = await import("./producer-words");

describe("Aynx 도구 낱말", () => {
  it("공용 보드 도구와 멘션 · 승인 대기 깨움은 화면 문구로 풀고 모르는 낱말은 보존한다", () => {
    for (const name of ["post_board", "read_board"]) {
      expect(aynxToolWord(name, null)).toBe(`orch.producer.tool.${name}`);
    }
    for (const what of ["board-mention", "worker-awaiting-approval"]) {
      expect(wakeWhatText(what)).toBe(`orch.producer.wake.what.${what}`);
    }
    expect(wakeWhatText("unknown-event")).toBe("unknown-event");
  });

  it("update_task — state 가 있으면 수락 · 반려 · 취소, 없으면 작업 고침", () => {
    expect(aynxToolWord("update_task", JSON.stringify({ state: "accepted" }))).toBe("orch.producer.tool.update_task.accepted");
    expect(aynxToolWord("update_task", JSON.stringify({ Arguments: { state: "rejected" } }))).toBe("orch.producer.tool.update_task.rejected");
    expect(aynxToolWord("update_task", JSON.stringify({ title: "x" }))).toBe("orch.producer.tool.update_task");
    expect(aynxToolWord("update_task", null)).toBe("orch.producer.tool.update_task");
  });

  it("조율 밖 도구 — 세션 목록은 있는 말 · 나머지는 원어(null)", () => {
    expect(aynxToolWord("get_run", null)).toBe("orch.producer.tool.get_run");
    expect(aynxToolWord("list_sessions", null)).toBe("app.sheet.aria");
    for (const x of ["get_scrollback", "db_query", "create_execution_plan"]) expect(aynxToolWord(x, null), x).toBeNull();
  });

  it("mcpWords — Aynx 서버만 · 기다리는 작업은 진행 중 작업 · on 은 그대로 넘긴다", () => {
    const d = { tasks: [{ id: "t1", state: "active" }] };
    const w = producerMcpWords({ detail: () => d });
    expect([w.server("aynx-sessions-dev"), w.server("github")]).toEqual(["Aynx", null]);
    expect([w.tool("aynx-sessions-dev", "update_task", JSON.stringify({ state: "accepted" })), w.tool("github", "get_run", null)]).toEqual(["orch.producer.tool.update_task.accepted", null]);
    expect(w.doing?.("aynx-sessions-0123", "wait_run", null)).toBe('orch.producer.tool.waiting.track.eul{"n":1}');
    expect(w.on).toBeUndefined();
    const on = () => false;
    expect(producerMcpWords({ detail: () => null, on }).on).toBe(on);
    expect(producerMcpWords({ detail: () => null }).doing?.("aynx-sessions", "wait_run", null)).toBe("orch.producer.tool.waiting");
  });
});
