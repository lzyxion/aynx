import { describe, expect, it, vi } from "vitest";
import type { Key } from "$lib/i18n/keys";

vi.mock("$lib/i18n/i18n.svelte.js", async () => {
  const { translate: tr } = await import("$lib/i18n/dict");
  return { t: (key: Key, p?: Record<string, string | number>) => tr("ko", key, p) };
});

import { sidePermView } from "./side-perm-view";
import type { PermKind } from "$lib/side-chat-api";

const perm = (permKind: PermKind, toolName: string, title: string, detail: string) => ({ permKind, toolName, title, detail });

describe("sidePermView — Codex 파일 변경", () => {
  it("경로 줄 뒤의 diff 를 색 줄로 · 앞의 글은 이유 · 경로는 제목에서", () => {
    const v = sidePermView(perm("fileChange", "fileChange", "src/a.ts", "tidy up\nsrc/a.ts\n@@ -1 +1 @@\n-old\n+new"));
    expect(v.kind).toBe("patch");
    expect(v.patch?.files).toEqual(["src/a.ts"]);
    expect(v.patch?.rows.map((r) => r.op + r.text)).toEqual(["hunk@@ -1 +1 @@", "-old", "+new"]);
    expect(v.reason).toBe("tidy up");
    expect(v.text).toBeNull();
  });

  it("파일이 여럿이면 덩어리마다 경로 머리", () => {
    const v = sidePermView(perm("fileChange", "fileChange", "a.ts, b.ts", "a.ts\n-x\n+y\nb.ts\n+z"));
    expect(v.patch?.files).toEqual(["a.ts", "b.ts"]);
    expect(v.patch?.rows.map((r) => r.op + r.text)).toEqual(["hunka.ts", "-x", "+y", "hunkb.ts", "+z"]);
    expect(v.reason).toBeNull();
  });

  it("경로 줄을 못 찾으면 설명 글 그대로", () => {
    const v = sidePermView(perm("fileChange", "fileChange", "src/main.ts", "--- a\n+++ b"));
    expect(v.patch).toBeNull();
    expect(v.text).toBe("--- a\n+++ b");
    expect(sidePermView(perm("fileChange", "fileChange", "README.md", "")).text).toBeNull();
  });
});

describe("sidePermView — Codex 명령", () => {
  it("제목 = 명령(잘리지 않음) · 마지막 절대 경로 줄 = 폴더 · 나머지 = 이유", () => {
    const v = sidePermView(perm("command", "commandExecution", "npm test", "needs network\nC:\\src\\proj"));
    expect(v.command).toEqual({ text: "npm test", cwd: "C:\\src\\proj", truncated: false });
    expect(v.reason).toBe("needs network");
    expect(v.text).toBeNull();
  });

  it("설명이 없으면 명령만", () => {
    const v = sidePermView(perm("command", "commandExecution", "Remove-Item build -Recurse", ""));
    expect(v.command).toEqual({ text: "Remove-Item build -Recurse", cwd: null, truncated: false });
    expect(v.reason).toBeNull();
  });
});

describe("sidePermView — Claude · MCP", () => {
  it("읽기 · 웹의 한 줄 설명 = 대상", () => {
    const v = sidePermView(perm("tool", "Read", "Read", "C:/elsewhere/a.txt"));
    expect([v.kind, v.target, v.text]).toEqual(["read", "C:/elsewhere/a.txt", null]);
    expect(sidePermView(perm("tool", "WebFetch", "WebFetch", "https://x.test")).target).toBe("https://x.test");
  });

  it("MCP — 서버 · 도구는 제목에서 · 인자는 설명 글", () => {
    const v = sidePermView(perm("mcpTool", "mcp__github__search", "github · search", '{\n  "q": "x"\n}'));
    expect(v.mcp).toEqual({ server: "github", tool: "search", args: '{\n  "q": "x"\n}' });
  });

  it("모르는 도구는 설명 글 그대로", () => {
    const v = sidePermView(perm("tool", "Agent", "Agent", "do things"));
    expect([v.kind, v.text, v.target]).toEqual(["other", "do things", null]);
  });
});
