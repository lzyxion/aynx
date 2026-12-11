import { describe, expect, it } from "vitest";
import { tmuxEndIn, tmuxEndOf } from "./tmux-end";
import type { TailBuffer } from "./screen-tail";

/** 화면 줄 — `wrapped` 는 그 줄이 윗줄에서 이어진 것 */
function buffer(rows: (string | { text: string; wrapped: true })[]): TailBuffer {
  const lines = rows.map((r) => (typeof r === "string" ? { text: r, wrapped: false } : { text: r.text, wrapped: true }));
  return {
    length: lines.length,
    getLine: (i) => {
      const l = lines[i];
      return l ? { isWrapped: l.wrapped, translateToString: (trim?: boolean) => (trim ? l.text.trimEnd() : l.text) } : undefined;
    },
  };
}

describe("tmuxEndOf — tmux 가 마지막에 찍은 줄로 뗌 · 끝남을 가른다", () => {
  it("세션이 끝났다 — [exited] · [server exited]", () => {
    expect(tmuxEndOf(["me@ops-01:~$ exit", "[exited]"])).toBe("exited");
    expect(tmuxEndOf(["[server exited]"])).toBe("exited");
    expect(tmuxEndOf(["[server exited unexpectedly]"])).toBe("exited");
  });

  it("뗐다 — [detached 로 시작하는 줄", () => {
    expect(tmuxEndOf(["[detached (from session aynx-1)]"])).toBe("detached");
    expect(tmuxEndOf(["[detached and SIGHUP]"])).toBe("detached");
  });

  it("뒤의 빈 줄 · 앞뒤 공백은 건너뛴다", () => {
    expect(tmuxEndOf(["[exited]   ", "", "   ", ""])).toBe("exited");
    expect(tmuxEndOf(["  [detached (from session work)]", "", ""])).toBe("detached");
  });

  it("뒤에 프롬프트가 한두 줄 붙어도 가까운 표지를 읽는다", () => {
    expect(tmuxEndOf(["[detached (from session aynx-1)]", "me@ops-01:~$ "])).toBe("detached");
    expect(tmuxEndOf(["[exited]", "logout", "me@ops-01:~$"])).toBe("exited");
  });

  it("가장 아래의 표지가 이긴다", () => {
    expect(tmuxEndOf(["[detached (from session a)]", "[exited]"])).toBe("exited");
    expect(tmuxEndOf(["[exited]", "[detached (from session a)]"])).toBe("detached");
  });

  it("못 읽으면 null — 표지가 없거나 · 너무 위에 있거나 · 줄 가운데에 있다", () => {
    expect(tmuxEndOf([])).toBeNull();
    expect(tmuxEndOf(["", "  "])).toBeNull();
    expect(tmuxEndOf(["build ok", "me@ops-01:~$"])).toBeNull();
    expect(tmuxEndOf(["[exited]", "a", "b", "c"])).toBeNull();
    expect(tmuxEndOf(["echo [exited]"])).toBeNull();
    expect(tmuxEndOf(["[exited] later"])).toBeNull();
    expect(tmuxEndOf(["[lost tty]"])).toBeNull();
  });
});

describe("tmuxEndIn — xterm 버퍼에서 읽는다", () => {
  it("화면을 다 채운 뒤의 빈 줄을 떼고 마지막 줄을 본다", () => {
    expect(tmuxEndIn(buffer(["Last login: today", "[exited]", "", "", ""]))).toBe("exited");
  });

  it("줄바꿈된 긴 줄은 이어서 읽는다(긴 세션 이름)", () => {
    const b = buffer(["old output", "[detached (from session a-very-long-", { text: "session-name)]", wrapped: true }, ""]);
    expect(tmuxEndIn(b)).toBe("detached");
  });

  it("빈 버퍼 · 다른 글은 null", () => {
    expect(tmuxEndIn(buffer([]))).toBeNull();
    expect(tmuxEndIn(buffer(["$ ls", "a b c", ""]))).toBeNull();
  });
});
