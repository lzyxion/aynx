import { describe, expect, it } from "vitest";
import CASES from "./cli-agent-call-cases.json";
import { cliAgentCall, commandDescription, foldTargets, roleShowsName, toolRole, webSites, type ToolRole } from "./tool-roles";

/** 요약만 보는 역할 — 이름은 비워 둔다 */
const ft = (role: ToolRole, summaries: string[]) => foldTargets(role, summaries.map((summary) => ({ name: "", summary })));

describe("cliAgentCall", () => {
  const RUN = 'cd C:/w/fix-1217; codex exec -m gpt-6.3-astra -C "C:/w/fix-1217" -s workspace-write -o "C:/t/last.md" - < "C:/t/c.md" > "C:/t/r.log" 2>&1; echo "exit $?"';

  it("AI CLI 의 비대화 호출이면 그 CLI 와 모델 — 명령 역할이 하위 에이전트가 된다", () => {
    expect(cliAgentCall(RUN)).toEqual({ cli: "codex", model: "gpt-6.3-astra" });
    expect(cliAgentCall('cd x && claude -p "fix it" --model=opus')).toEqual({ cli: "claude", model: "opus" });
    expect(cliAgentCall("& C:\\bin\\codex.exe e 'hi'")).toEqual({ cli: "codex", model: null });
    expect(toolRole("Bash", RUN)).toBe("agent");
    expect(toolRole("PowerShell", "claude --print hi")).toBe("agent");
  });

  it("대화형 실행 · 다른 명령 속 낱말 · 명령이 아닌 도구는 그대로", () => {
    for (const c of ["codex", "claude", "codex --version", "grep codex exec.log", "echo claude -p", "npm run codex"]) expect(cliAgentCall(c), c).toBeNull();
    expect(toolRole("Bash", "grep codex exec.log")).toBe("command");
    expect(toolRole("Grep", "codex exec")).toBe("search");
  });

  it("Rust `ai_cli_call` 과 같은 사례 표(cli-agent-call-cases.json)", () => {
    for (const c of CASES.yes) expect(cliAgentCall(c), c).not.toBeNull();
    for (const c of CASES.no) expect(cliAgentCall(c), c).toBeNull();
  });

  it("설명은 명령 도구 입력의 description", () => {
    expect(commandDescription(JSON.stringify({ command: "x", description: " 관문 압축 구현 " }))).toBe("관문 압축 구현");
    expect(commandDescription(JSON.stringify({ command: "x" }))).toBeNull();
    expect(commandDescription("not json")).toBeNull();
  });
});

describe("toolRole", () => {
  it("브라우저 도구는 Aynx 서버의 agy 접미사와 Codex 별칭도 같은 역할로 묶는다", () => {
    for (const tool of ["list_browser_pages", "read_browser_page", "act_browser_page", "navigate_browser_page", "open_browser_page"]) {
      expect(toolRole(tool)).toBe("page");
      for (const server of ["aynx-sessions", "aynx-sessions-dev", "aynx-sessions-a1b2", "aynx-sessions-dev-0fa3", "aynx_sessions", "aynx_sessions_dev"]) {
        expect(toolRole(`mcp__${server}__${tool}`), server).toBe("page");
      }
      expect(toolRole(`mcp__other__${tool}`)).toBe("mcp");
    }
    expect(toolRole("mcp__aynx_sessions_dev__list_sessions")).toBe("mcp");
  });

  it("CLI 마다 다른 이름을 같은 역할로", () => {
    for (const n of ["Bash", "PowerShell", "command", "shell", "exec_command", "exec", "run_command"]) expect(toolRole(n), n).toBe("command");
    for (const n of ["Read", "view_file"]) expect(toolRole(n), n).toBe("read");
    for (const n of ["Grep", "Glob", "grep_search"]) expect(toolRole(n), n).toBe("search");
    for (const n of ["Edit", "Write", "MultiEdit", "NotebookEdit", "fileChange", "apply_patch", "write_file", "replace_file_content", "write_to_file"])
      expect(toolRole(n), n).toBe("edit");
    for (const n of ["WebFetch", "WebSearch", "webSearch", "web_search"]) expect(toolRole(n), n).toBe("web");
    for (const n of ["TodoWrite", "update_plan"]) expect(toolRole(n), n).toBe("todo");
    for (const n of ["Agent", "Task", "invoke_subagent"]) expect(toolRole(n), n).toBe("agent");
  });

  it("mcp__ 는 MCP · 모르는 이름 · 빈 이름 · Object 의 이름은 그 밖", () => {
    expect(toolRole("mcp__aynx__list_sessions")).toBe("mcp");
    for (const n of ["ExitPlanMode", "imageGeneration", "", "constructor", "toString", "bash"]) expect(toolRole(n), n).toBe("other");
    expect(roleShowsName("mcp") && roleShowsName("other") && !roleShowsName("read")).toBe(true);
  });
});

describe("foldTargets", () => {
  it("읽기 · 수정 = 파일 이름 · 요약의 여러 경로를 나눈다 · 같은 이름은 윗폴더까지", () => {
    expect(ft("read", ["scripts/dev/README.md", "C:\\p\\src\\lib\\PaneHost.svelte", "scripts/dev/README.md"]).names).toEqual(["README.md", "PaneHost.svelte"]);
    expect(ft("edit", ["src/i18n/ko/pane.ts, src/i18n/en/pane.ts", "src/web_tile.rs"]).names).toEqual(["ko/pane.ts", "en/pane.ts", "web_tile.rs"]);
  });

  it("명령 = 첫 낱말 둘 · 둘째가 - 로 시작하면 첫 낱말만 · 스크립트는 이름까지 · 앞의 cd 는 뗀다", () => {
    expect(ft("command", ["npm run tauri dev", "npm run check", "git status", "ls -la", "node scripts/dev/cdp.mjs eval x"]).names).toEqual([
      "npm run tauri",
      "npm run check",
      "git status",
      "ls",
      "node scripts/dev/cdp.mjs",
    ]);
    expect(ft("command", ['cd "C:/my proj" && cargo test', "cd src-tauri; cargo clippy --all", "cd src"]).names).toEqual(["cargo test", "cargo clippy", "cd src"]);
  });

  it("Antigravity 제목 꼴 `File …` 은 접두를 떼고 경로로", () => {
    expect(ft("read", ["File package.json", "File /C:/proj/probe.txt", "File AGENTS.md"]).names).toEqual(["package.json", "probe.txt", "AGENTS.md"]);
  });

  it("Codex 코드 모드 조각 = 안쪽 exec_command 명령마다 머리 · 잘린 글자열도 · 그런 호출이 없으면 없다", () => {
    const multi =
      'const results = await Promise.allSettled([tools.exec_command({cmd:"Get-Content -LiteralPath package.json -TotalCount 20"}),tools.exec_command({cmd:"Get-Content -LiteralPath AGE…';
    expect(ft("command", [multi]).names).toEqual(["Get-Content"]);
    const lines = 'text(await tools.exec_command({cmd:"git status --short"})); text(await tools.exec_command({cmd:"git nosuchcmd"}));';
    expect(ft("command", [lines, "npm run check"]).names).toEqual(["git status", "git nosuchcmd", "npm run check"]);
    expect(ft("command", ['const results = await Promise.allSettled([tools.web__run({search_query:[{q:"x"}]})]);']).names).toEqual([]);
  });

  it("찾기 = 찾은 글을 짧게", () => {
    const { names } = ft("search", ["http · https 만", "a".repeat(40)]);
    expect(names[0]).toBe("http · https 만");
    expect(names[1].length).toBeLessThanOrEqual(24);
    expect(names[1].endsWith("…")).toBe(true);
  });

  it("웹 = 주소면 호스트(www. 뺌) · 검색어는 센다", () => {
    expect(ft("web", ["https://www.svelte.dev/docs/svelte/snippet", "svelte 5 snippet props", "github.com/sveltejs/svelte/issues/97", "svelte"])).toEqual({
      names: ["svelte.dev", "github.com"],
      searches: 2,
    });
  });

  it("웹 검색 결과의 사이트 = 글 속 http(s) 주소의 호스트 · 같은 것은 한 번 · 따옴표 · 괄호에서 끊는다", () => {
    expect(webSites('[{"url":"https://www.a.dev/x"}] (https://b.io/y) https://a.dev/z ftp://c.dev')).toEqual(["a.dev", "b.io"]);
    expect(webSites(null)).toEqual([]);
    expect(foldTargets("web", [{ name: "webSearch", summary: "q", output: "https://a.dev/1\nhttps://b.dev/2" }, { name: "webSearch", summary: "q2" }])).toEqual({
      names: ["a.dev", "b.dev"],
      searches: 1,
    });
  });

  it("MCP = 도구 이름 조각 · 같은 것은 한 번 · 처음 나온 차례 · 서버를 못 가른 이름은 없다", () => {
    const tools = ["mcp__aynx-sessions__list_sessions", "mcp__aynx-sessions__get_scrollback", "mcp__aynx-sessions__list_sessions", "mcp__aynx-sessions__db_query", "mcp__odd"];
    expect(foldTargets("mcp", tools.map((name) => ({ name, summary: "x" }))).names).toEqual(["list_sessions", "get_scrollback", "db_query"]);
    expect(foldTargets("mcp", [{ name: "mcp__my_db__query_rows", summary: "" }]).names).toEqual(["query_rows"]);
  });

  it("할 일 · 그 밖은 없다", () => {
    for (const r of ["todo", "other"] as const) expect(ft(r, ["x"]).names).toEqual([]);
  });
});
