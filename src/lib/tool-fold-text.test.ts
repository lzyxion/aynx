import { describe, expect, it } from "vitest";
import type { TranscriptTool } from "$lib/context";
import { translate } from "$lib/i18n/dict";
import { foldPhrases, linePhrase } from "./tool-fold-text";
import { foldTools } from "./tool-fold";
import type { McpWords } from "./transcript";

type T = Parameters<typeof foldPhrases>[1];
const ko: T = (k, p) => translate("ko", k, p);
const en: T = (k, p) => translate("en", k, p);

const tool = (name: string, summary: string, over: Partial<TranscriptTool> = {}): TranscriptTool => ({
  name,
  summary,
  input: null,
  inputTruncated: false,
  output: "ok",
  outputTruncated: false,
  error: false,
  ...over,
});
/** 그려진 문장 — 이름은 `*…*` */
function say(tools: TranscriptTool[], t: T = ko, words: McpWords | null = null): string {
  const flat = tools.map((x, i) => ({ id: String(i), running: false, item: { role: "tool" as const, text: null, truncated: false, images: 0, at: null, tool: x } }));
  const fold = [...foldTools(flat, { cards: new Set(), busy: false, copies: new Set() }).at.values()][0];
  return fold.parts
    .flatMap((p) => foldPhrases(p, t, words))
    .map((p) => `${p.pre}${p.names ? `*${p.names}*` : ""}${p.post}${p.failed ? ` !${p.failed}` : ""}${p.denied ? ` ?${p.denied}` : ""}`)
    .join(" · ");
}

describe("foldPhrases", () => {
  it("역할마다 한 조각 · 이름 둘까지 · 나머지는 외 N개 · 실패는 그 조각에", () => {
    const tools = [
      tool("Edit", "src/i18n/ko/pane.ts"),
      tool("Edit", "src/i18n/en/pane.ts"),
      tool("Edit", "src/web_tile.rs"),
      tool("Bash", "npm run check"),
      tool("Bash", "cargo test", { error: true }),
      tool("Bash", "cargo test"),
    ];
    expect(say(tools)).toBe("*ko/pane.ts, en/pane.ts* 외 1개 수정 · *npm run check, cargo test* 실행 !1");
    expect(say(tools, en)).toBe("Edited *ko/pane.ts, en/pane.ts* and 1 more · Ran *npm run check, cargo test* !1");
  });

  it("웹 = 도메인과 검색 수를 따로 · 실패는 마지막 조각에", () => {
    expect(say([tool("WebFetch", "https://svelte.dev/docs"), tool("WebSearch", "svelte 5 props", { error: true })])).toBe("*svelte.dev* 참고 · 웹 검색 1번 !1");
    expect(say([tool("WebSearch", "svelte 5 props")])).toBe("웹 검색 1번");
  });

  it("MCP = 서버 이름과 부른 수 · 할 일 · 모르는 도구는 이름 · 대상이 없으면 수", () => {
    expect(say([tool("mcp__aynx-sessions__list_sessions", ""), tool("mcp__aynx-sessions__get_scrollback", "")])).toBe("*aynx-sessions* 도구 2개 사용");
    expect(say([tool("TodoWrite", ""), tool("Foo", "x"), tool("Bash", "")])).toBe("할 일 정리 · *Foo* 사용 · 명령 1개 실행");
  });

  it("사람 말이 있는 MCP 는 서버말 도구말(같은 말은 한 번) · 모르는 도구는 이름 그대로", () => {
    const words: McpWords = { server: () => "Aynx", tool: (_s, n) => (n === "create_task" ? "트랙 만듦" : null) };
    const tools = [tool("mcp__a__create_task", ""), tool("mcp__a__create_task", ""), tool("mcp__a__odd", "", { denied: true })];
    expect(say(tools, ko, words)).toBe("*Aynx* 트랙 만듦, odd ?1");
  });

  it("이름 속 중괄호 · 달러는 그대로 나온다", () => {
    expect(say([tool("Grep", "{what} $& {n}")])).toBe("*{what} $& {n}* 찾기");
  });
});

describe("linePhrase", () => {
  it("도는 도구 = …중 · 끝난 최근 도구 = 문장과 같은 말 · 명령은 전체 · 파일은 이름만", () => {
    expect(linePhrase(tool("Bash", "cargo test --all"), true, ko)).toEqual({ pre: "", names: "cargo test --all", post: " 실행 중" });
    expect(linePhrase(tool("Bash", "cargo test --all"), false, en)).toEqual({ pre: "Ran ", names: "cargo test --all", post: "" });
    expect(linePhrase(tool("Read", "C:\\p\\src\\a.ts"), true, ko)).toEqual({ pre: "", names: "a.ts", post: " 읽는 중" });
  });

  it("에이전트 · MCP · 모르는 도구 · 대상이 없는 도구는 문장으로 쓰지 않는다", () => {
    for (const x of [tool("Agent", "일"), tool("mcp__a__b", "x"), tool("Foo", "x"), tool("Bash", "")]) expect(linePhrase(x, true, ko), x.name).toBeNull();
  });
});
