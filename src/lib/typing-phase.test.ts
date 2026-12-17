import { describe, expect, it } from "vitest";
import type { TranscriptItem } from "$lib/context";
import { typingPhase, type TypingHint, type TypingRow } from "./typing-phase";

const say = (role: TranscriptItem["role"], text = "x"): TranscriptItem => ({ role, text, truncated: false, images: 0, at: null, tool: null });
const call = (name: string): TranscriptItem => ({
  ...say("tool", ""),
  tool: { name, summary: "", input: null, inputTruncated: false, output: null, outputTruncated: false, error: false },
});
const row = (item: TranscriptItem | null, running = false, streaming = false): TypingRow => ({ item, running, streaming });
const go = (rows: TypingRow[], permission = false, hint: TypingHint = null) => typingPhase(rows, { permission, hint });

describe("typingPhase", () => {
  it("보낸 직후 · 도구가 끝난 뒤 · 다 쓴 글 뒤는 생각하는 중", () => {
    expect(go([row(say("user"))])).toBe("thinking");
    expect(go([])).toBe("thinking");
    expect(go([row(call("Bash"))])).toBe("thinking");
    expect(go([row(say("assistant"))])).toBe("thinking");
  });

  it("마지막 답 줄이 흐르는 글이면 답을 쓰는 중 · 뒤에 붙은 사람 말 · 카드 줄은 건너뛴다", () => {
    expect(go([row(say("assistant"), false, true), row(say("user")), row(null)])).toBe("writing");
  });

  it("도는 도구는 역할로 — 웹 · 찾기는 찾아보는 중 · 하위 에이전트 · 그 밖은 작업하는 중", () => {
    for (const n of ["WebSearch", "webSearch", "Grep", "Glob"]) expect(go([row(call(n), true)]), n).toBe("finding");
    expect(go([row(call("Agent"), true)])).toBe("agent");
    expect(go([row({ ...call("Bash"), tool: { ...call("Bash").tool!, summary: "codex exec -m gpt-6.3 -" } }, true)])).toBe("agent");
    for (const n of ["Bash", "Read", "Edit", "mcp__a__b"]) expect(go([row(call(n), true)]), n).toBe("working");
  });

  it("보낸 글을 받을 CLI 가 뜨는 중이면 시작하는 중", () => {
    expect(go([row(say("user"))], false, "starting")).toBe("starting");
  });

  it("승인 대기가 가장 앞 · 그다음 채팅 타일이 아는 압축 · 다시 시도", () => {
    expect(go([row(call("Bash"), true)], true, "compacting")).toBe("approval");
    expect(go([row(say("assistant"), false, true)], false, "compacting")).toBe("compacting");
    expect(go([row(call("Bash"), true)], false, "retrying")).toBe("retrying");
  });
});
