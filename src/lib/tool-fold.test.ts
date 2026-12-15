import { describe, expect, it } from "vitest";
import type { TranscriptItem } from "$lib/context";
import { foldTools, foldUnit, type FoldEntry } from "./tool-fold";

const tool = (id: string, name: string, over: { error?: boolean; denied?: boolean; running?: boolean } = {}): FoldEntry => ({
  id,
  running: over.running ?? false,
  item: {
    role: "tool",
    text: null,
    truncated: false,
    images: 0,
    at: null,
    tool: { name, summary: id, input: null, inputTruncated: false, output: "ok", outputTruncated: false, error: over.error ?? false, denied: over.denied },
  },
});
const say = (id: string, role: TranscriptItem["role"] = "assistant"): FoldEntry => ({
  id,
  running: false,
  item: { role, text: "글", truncated: false, images: 0, at: null, tool: null },
});
const card = (id: string): FoldEntry => ({ id, item: null, running: false });
const none = { cards: new Set<string>(), busy: false, copies: new Set<string>() };
const order = (l: ReturnType<typeof foldTools>, flat: FoldEntry[]) =>
  flat.flatMap((f) => (l.at.has(f.id) ? [l.at.get(f.id)!.parts.map((p) => `${p.role}:${p.ids.length}`).join("+")] : l.hidden.has(f.id) ? [] : [f.id]));

describe("foldTools", () => {
  it("run 마다 한 줄 · 첫 도구 자리 · 조각은 역할마다 처음 나온 차례 · 에이전트는 제 차례 자리", () => {
    const flat = [say("a"), tool("1", "Bash"), tool("2", "Read"), tool("3", "Agent"), tool("4", "Bash"), tool("5", "Grep"), say("b")];
    const l = foldTools(flat, none);
    expect(order(l, flat)).toEqual(["a", "command:2+read:1+search:1", "3", "b"]);
    expect(l.at.get("1")!.ids).toEqual(["1", "2", "4", "5"]);
    expect(l.at.get("1")!.parts[0].ids).toEqual(["1", "4"]);
  });

  it("사람 말 · 글 · 중단 줄 · 카드 줄은 run 을 끊는다 · item 없는 줄은 끊지 않는다", () => {
    const flat = [tool("1", "Bash"), say("u", "user"), tool("2", "Bash"), card("c"), tool("3", "Bash"), say("i", "interrupted"), tool("4", "Bash"), tool("p", "ExitPlanMode"), tool("5", "Bash")];
    const l = foldTools(flat, { ...none, cards: new Set(["p"]) });
    expect([...l.at.values()].map((g) => g.ids)).toEqual([["1"], ["2", "3"], ["4"], ["5"]]);
    expect(l.hidden.has("p")).toBe(false);
  });

  it("MCP 는 서버마다 · 그 밖과 서버를 못 가른 MCP 이름은 이름마다 따로", () => {
    const flat = [
      tool("1", "mcp__aynx-sessions__list_sessions"),
      tool("2", "mcp__my_db__query"),
      tool("3", "mcp__aynx-sessions__db_query"),
      tool("4", "Foo"),
      tool("5", "mcp__my_db__query"),
      tool("6", "Bar"),
      tool("7", "mcp__odd"),
      tool("8", "Foo"),
    ];
    const l = foldTools(flat, none);
    expect(l.at.get("1")!.parts.map((g) => [g.name, g.ids])).toEqual([
      ["mcp__aynx-sessions__list_sessions", ["1", "3"]],
      ["mcp__my_db__query", ["2", "5"]],
      ["Foo", ["4", "8"]],
      ["Bar", ["6"]],
      ["mcp__odd", ["7"]],
    ]);
  });

  it("실패 · 거절을 센다(낱개로 빼지 않는다)", () => {
    const flat = [tool("1", "Bash", { error: true }), tool("2", "Bash", { denied: true, error: true }), tool("3", "Bash")];
    const g = foldTools(flat, none).at.get("1")!.parts[0];
    expect([g.ids.length, g.failed, g.denied]).toEqual([3, 1, 1]);
  });

  it("도는 도구는 제 줄 · 턴이 도는 동안 맨 끝 run 의 마지막 도구도", () => {
    const flat = [say("a"), tool("1", "Bash"), tool("2", "Bash"), tool("3", "Bash")];
    expect(order(foldTools(flat, { ...none, busy: true }), flat)).toEqual(["a", "command:2", "3"]);
    expect(order(foldTools(flat, none), flat)).toEqual(["a", "command:3"]);
    const running = [say("a"), tool("1", "Bash"), tool("2", "Bash", { running: true }), card("c")];
    expect(order(foldTools(running, { ...none, busy: true }), running)).toEqual(["a", "command:1", "2", "c"]);
  });

  it("맨 끝이 글이면 마지막 도구도 접힌다", () => {
    const flat = [tool("1", "Bash"), tool("2", "Read"), say("b")];
    expect(order(foldTools(flat, { ...none, busy: true }), flat)).toEqual(["command:1+read:1", "b"]);
  });

  it("접힌 도구의 말 복사는 run 의 마지막 보이는 자리로", () => {
    const flat = [tool("1", "Bash"), tool("2", "Agent"), tool("3", "Read"), tool("4", "Bash")];
    expect(foldTools(flat, { ...none, copies: new Set(["4"]) }).copyAt).toEqual(new Map([["2", "4"]]));
    const last = [tool("1", "Agent"), tool("2", "Read"), tool("3", "Bash")];
    expect(foldTools(last, { ...none, copies: new Set(["3"]) }).copyAt).toEqual(new Map([[foldUnit("2"), "3"]]));
    const own = [tool("1", "Bash"), tool("2", "Agent")];
    expect(foldTools(own, { ...none, copies: new Set(["1"]) }).copyAt).toEqual(new Map([["2", "1"]]));
    expect(foldTools(own, { ...none, copies: new Set(["2"]) }).copyAt.size).toBe(0);
  });

  it("묶음 열쇠는 run 첫 도구로 — 뒤에 도구가 붙어도 그대로", () => {
    const a = foldTools([tool("1", "Bash"), tool("2", "Read")], none);
    const b = foldTools([tool("1", "Bash"), tool("2", "Read"), tool("3", "Bash")], none);
    expect([...a.at.values()].map((g) => g.key)).toEqual([...b.at.values()].map((g) => g.key));
  });
});
