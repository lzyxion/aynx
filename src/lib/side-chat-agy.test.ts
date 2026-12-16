import { describe, expect, it, vi } from "vitest";
import type { Key } from "$lib/i18n/keys";

vi.mock("$lib/i18n/i18n.svelte.js", async () => {
  const { translate: tr } = await import("$lib/i18n/dict");
  return { t: (key: Key, p?: Record<string, string | number>) => tr("ko", key, p) };
});

import { allowKeyLabel } from "$lib/chat/perm-mode";
import { emptyLive, foldLive, pendingPermissions } from "$lib/side-chat-live";
import { sidePermView } from "$lib/chat/side-perm-view";
import { modelLabel, orderModels, orderModelsOf } from "$lib/model-order";
import { tierNowOf, tierRowsOf } from "$lib/chat-tile/spec";
import { cliSettingsWanted } from "$lib/chat/cli-settings-ask";

describe("agy 채팅의 권한 — 허용 목록과 카드", () => {
  it("허용 목록의 command 는 agy 에서 '셸 명령'(샌드박스가 없다) · 다른 열쇠와 다른 CLI 는 그대로", () => {
    const tr = (k: Key) => k;
    expect(allowKeyLabel("command", tr, "agy")).toBe("app.chatDock.permMode.kind.command.agy");
    expect(allowKeyLabel("command", tr, "codex")).toBe("app.chatDock.permMode.kind.command");
    expect(allowKeyLabel("fileChange", tr, "agy")).toBe("app.chatDock.permMode.kind.fileChange");
  });

  it("permissionAuto{by:fixed} 는 허용된 끝난 줄로 접힌다", () => {
    const s = foldLive(emptyLive("running"), {
      t: "permissionAuto",
      requestId: "r1",
      kind: "mcpTool",
      title: "list_sessions",
      toolName: "mcp_aynx-sessions_list_sessions",
      by: "fixed",
    });
    const e = s.entries.find((x) => x.kind === "permission");
    expect(e && e.kind === "permission" ? e.resolved : null).toEqual({ decision: "allow", by: "fixed" });
    expect(pendingPermissions(s)).toEqual([]);
  });

});

describe("agy 채팅에서 가린 것", () => {
  it("속도 등급 · CLI 설정 읽기는 그 CLI 가 아니면 없다", () => {
    expect(tierNowOf("agy", "fast", { byModel: { m: [{ id: "fast", name: "Fast", description: "" }] }, thread: null }, "m")).toBeNull();
    expect(tierRowsOf("agy", null, { byModel: { m: [{ id: "fast", name: "Fast", description: "" }] }, thread: null }, "m")).toEqual([]);
    expect(cliSettingsWanted("agy", "", "ready")).toBe(false);
  });
});

describe("agy 모델 목록 — CLI 가 알린 차례 · 표시 이름", () => {
  it("agy 는 차례를 바꾸지 않고 다른 CLI 는 orderModels", () => {
    const list = ["gemini-4-neon", "claude-sonnet-5-1", "gemini-pro-orchestrator"];
    expect(orderModelsOf("agy", list)).toEqual(list);
    expect(orderModelsOf("claude", list)).toEqual(orderModels(list));
    expect(orderModelsOf("agy", list)).not.toBe(list);
  });

  it("이름은 채팅 타일과 같은 표시 함수", () => {
    expect(modelLabel("gemini-4-neon")).not.toBe("gemini-4-neon");
  });
});

describe("agy 카드의 몸 — 서버의 제목 · 설명 글만으로", () => {
  const perm = (permKind: "command" | "fileChange" | "mcpTool" | "tool", toolName: string, title: string, detail: string) => ({ permKind, toolName, title, detail });

  it("셸 명령: 명령 = 설명 글(제목은 CLI 가 지은 한 줄)", () => {
    const v = sidePermView(perm("command", "run_command", "Run ls", "ls -la src"), "agy");
    expect(v.kind).toBe("command");
    expect(v.command).toEqual({ text: "ls -la src", cwd: null, truncated: false });
    expect(v.text).toBeNull();
  });

  it("파일 편집: 앞 줄들 = 파일 · 첫 @@ 부터 diff", () => {
    const v = sidePermView(perm("fileChange", "replace_file_content", "Edit a.ts", "src/a.ts\n@@ -1,1 +1,1 @@\n-old\n+new\n"), "agy");
    expect(v.kind).toBe("patch");
    expect(v.patch?.files).toEqual(["src/a.ts"]);
    expect(v.patch?.rows.map((r) => r.op + r.text)).toEqual(["hunk@@ -1,1 +1,1 @@", "-old", "+new"]);
  });

  it("파일 여럿: diff --git 머리부터", () => {
    const d = "a.ts\nb.ts\ndiff --git a/a.ts b/a.ts\n@@ -0,0 +1,1 @@\n+x\ndiff --git a/b.ts b/b.ts\n@@ -0,0 +1,1 @@\n+y\n";
    const v = sidePermView(perm("fileChange", "write_to_file", "Write files", d), "agy");
    expect(v.patch?.files).toEqual(["a.ts", "b.ts"]);
    expect(v.patch?.rows.filter((r) => r.op === "+").map((r) => r.text)).toEqual(["x", "y"]);
  });

  it("폴더 밖 읽기: 한 줄 경로는 read 대상, JSON 은 설명 글 그대로 · diff 없는 편집 · 외부 MCP 도구는 공통 길", () => {
    const r = sidePermView(perm("tool", "read_file", "File ../proj/package.json", "C:/proj/package.json"), "agy");
    expect([r.kind, r.target, r.text]).toEqual(["read", "C:/proj/package.json", null]);
    expect(sidePermView(perm("tool", "grep_search", "Search", '{\n  "q": "x"\n}'), "agy").text).toBe('{\n  "q": "x"\n}');
    expect(sidePermView(perm("fileChange", "edit", "Edit", '{\n  "path": "a"\n}'), "agy").text).toBe('{\n  "path": "a"\n}');
    const m = sidePermView(perm("mcpTool", "mcp__tavily__search", "search", '{"q":"x"}'), "agy");
    expect(m.kind).toBe("mcp");
    expect(m.mcp?.server).toBe("tavily");
  });

  it("같은 글이 Codex 면 Codex 꼴 그대로(제목 = 명령)", () => {
    expect(sidePermView(perm("command", "commandExecution", "ls -la src", "C:\\repo")).command?.text).toBe("ls -la src");
  });
});
