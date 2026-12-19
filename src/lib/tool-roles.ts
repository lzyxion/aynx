import { mcpToolParts } from "$lib/transcript";
import { isAynxServer } from "$lib/orchestration/model/producer";

/**
 * 도구 이름 → 역할(기록 보기의 아이콘 · 묶음 문장). CLI 마다 이름이 달라 표 하나로 모은다.
 * 이름의 출처: Claude `side_chat/claude.rs` 의 `tool_summary` · Codex 실시간 `side_chat/codex.rs`(`command` · `fileChange` · `webSearch` · `Agent`)와
 * 기록 `agent_transcript.rs`(`shell` · `exec_command` · `apply_patch` · `web_search` · `exec` — `shown_tool` 이 실시간 이름으로 바꾸는 것 밖) ·
 * Antigravity `side_chat/agy.rs` 와 그 시험.
 */

export type ToolRole = "command" | "read" | "search" | "edit" | "web" | "page" | "todo" | "mcp" | "agent" | "other";

const ROLES = new Map<string, ToolRole>(Object.entries({
  // Claude
  Bash: "command",
  PowerShell: "command",
  BashOutput: "command",
  KillShell: "command",
  Read: "read",
  LS: "read",
  Grep: "search",
  Glob: "search",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  WebFetch: "web",
  WebSearch: "web",
  TodoWrite: "todo",
  Agent: "agent",
  Task: "agent",
  // Codex
  command: "command",
  shell: "command",
  exec_command: "command",
  write_stdin: "command",
  // 코드 모드 조각 — 안쪽 호출이 하나뿐이면 기록이 그 도구로 풀어 이 이름이 남지 않는다
  exec: "command",
  fileChange: "edit",
  apply_patch: "edit",
  webSearch: "web",
  web_search: "web",
  update_plan: "todo",
  spawn_agent: "agent",
  // Antigravity
  run_command: "command",
  command_status: "command",
  send_command_input: "command",
  view_file: "read",
  view_file_outline: "read",
  list_dir: "read",
  read_file: "read",
  grep_search: "search",
  find_by_name: "search",
  codebase_search: "search",
  write_file: "edit",
  write_to_file: "edit",
  replace_file_content: "edit",
  multi_replace_file_content: "edit",
  search_web: "web",
  read_url_content: "web",
  invoke_subagent: "agent",
} satisfies Record<string, ToolRole>));

/** 원래 이름(`mcp__서버__도구` 꼴 그대로)으로 본다. 명령이 AI CLI 를 비대화로 부르면(`cliAgentCall`) 하위 에이전트 */
export function toolRole(name: string, summary = ""): ToolRole {
  const parts = mcpToolParts(name);
  const tool = parts?.tool ?? name;
  if (["list_browser_pages", "read_browser_page", "act_browser_page", "navigate_browser_page", "open_browser_page"].includes(tool) && (!parts || isAynxServer(parts.server))) return "page";
  if (name.startsWith("mcp__")) return "mcp";
  const role = ROLES.get(name) ?? "other";
  return role === "command" && cliAgentCall(summary) ? "agent" : role;
}

/** 명령 속 AI CLI 의 비대화 호출 — 그 CLI 로고 · `-m` 모델로 하위 에이전트 줄을 그린다 */
export interface CliAgentCall {
  cli: "codex" | "claude";
  model: string | null;
}

const unquote = (w: string) => w.replace(/^(["'])(.*)\1$/, "$2");

/** `cd 폴더;` · `&&` 로 이은 조각마다 첫 낱말이 `codex`(`exec` · `e` 와 함께) · `claude`(`-p` · `--print` 와 함께)인가 */
export function cliAgentCall(command: string): CliAgentCall | null {
  if (!/codex|claude/i.test(command)) return null;
  for (const seg of command.split(/;|&&|\|\||\|/)) {
    const words = (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote);
    const head = words[0]?.replace(/^&$/, "") === "" ? words[1] : words[0];
    const base = head?.split(/[\\/]/).pop()?.toLowerCase().replace(/\.(exe|cmd|ps1)$/, "");
    const cli = base === "codex" && words.some((w) => w === "exec" || w === "e") ? "codex" : base === "claude" && words.some((w) => w === "-p" || w === "--print") ? "claude" : null;
    if (!cli) continue;
    const i = words.findIndex((w) => w === "-m" || w === "--model");
    const eq = words.find((w) => w.startsWith("--model="));
    return { cli, model: (i >= 0 ? words[i + 1] : eq?.slice("--model=".length)) || null };
  }
  return null;
}

/** 명령 도구 입력의 설명(Claude `Bash` · `PowerShell` 의 `description`) — 하위 에이전트 줄의 글 */
export function commandDescription(input: string | null): string | null {
  if (!input) return null;
  try {
    const d = (JSON.parse(input) as { description?: unknown }).description;
    return typeof d === "string" && d.trim() !== "" ? d.trim() : null;
  } catch {
    return null;
  }
}

export const ROLE_ICON: Readonly<Record<Exclude<ToolRole, "agent">, string>> = {
  command: "terminal-2",
  read: "file-text",
  search: "search",
  edit: "edit",
  web: "globe",
  page: "ai-read",
  todo: "list-checks",
  mcp: "mcp",
  other: "command",
};

/** 이름 글자를 함께 적는 역할 — 아는 역할은 아이콘만 */
export const roleShowsName = (role: ToolRole): boolean => role === "mcp" || role === "other";

const SEARCH_MAX = 24;
const COMMAND_MAX = 40;

const pathParts = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter((x) => x !== "");

/** 같은 이름이 다른 경로에 있으면 윗폴더까지(`ko/pane.ts`) */
function fileNames(summaries: readonly string[]): string[] {
  const paths: string[] = [];
  for (const s of summaries) {
    for (const raw of s.split(/,\s+/)) {
      // Antigravity 실시간 줄은 ACP 제목(`File package.json`)이다
      const p = raw.trim().replace(/^File\s+/, "");
      if (p !== "" && !paths.includes(p)) paths.push(p);
    }
  }
  const parts = paths.map(pathParts).filter((x) => x.length > 0);
  const count = new Map<string, Set<string>>();
  for (const x of parts) {
    const base = x[x.length - 1];
    count.set(base, (count.get(base) ?? new Set()).add(x.join("/")));
  }
  return parts.map((x) => {
    const base = x[x.length - 1];
    return (count.get(base)?.size ?? 0) > 1 && x.length > 1 ? `${x[x.length - 2]}/${base}` : base;
  });
}

/** 앞에 붙은 자리 옮기기(`cd 폴더 &&`)는 한 일이 아니다 */
const CD_HEAD = /^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*(?=\S)/;
/** `npm run` 만으로는 무엇을 돌렸는지 모른다 — 스크립트 이름까지 */
const RUNNERS = new Set(["npm run", "pnpm run", "yarn run", "bun run"]);

function commandHead(s: string): string {
  const w = s.trim().replace(CD_HEAD, "").split(/\s+/).filter((x) => x !== "");
  if (w.length === 0) return "";
  if (w.length === 1 || w[1].startsWith("-")) return clip(w[0], COMMAND_MAX);
  const two = `${w[0]} ${w[1]}`;
  return clip(RUNNERS.has(two) && w.length > 2 && !w[2].startsWith("-") ? `${two} ${w[2]}` : two, COMMAND_MAX);
}

/** 따옴표가 닫히지 않아도(요약이 잘림) 거기까지를 명령으로 본다 */
const EXEC_CMD = /tools\.exec_command\(\s*\{\s*["']?cmd["']?\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])*)/g;

/** Codex 코드 모드 조각(`tools.` 를 품은 요약)은 그 안의 `exec_command` 명령들만 — 그 밖의 JS 글은 보이지 않는다 */
const commandHeads = (s: string): string[] =>
  s.includes("tools.") ? Array.from(s.matchAll(EXEC_CMD), (m) => commandHead(m[2])) : [commandHead(s)];

/** 주소면 호스트(`www.` 뺌), 아니면 `null`(검색어) */
function webHost(s: string): string | null {
  const t = s.trim();
  if (t === "" || /\s/.test(t)) return null;
  const scheme = /^https?:\/\//i.test(t);
  let host: string;
  try {
    host = new URL(scheme ? t : `https://${t}`).hostname;
  } catch {
    return null;
  }
  if (!scheme && !/\.[a-z]{2,}$/i.test(host)) return null;
  return host.replace(/^www\./, "");
}

/** 결과 글(Claude 의 링크 목록 · Codex 의 `제목\n주소` 줄)에 나온 주소 */
const URL_IN_TEXT = /https?:\/\/[^\s"'`<>()[\]{}]+/gi;

/** 결과 글에 나온 사이트들 — 같은 것은 한 번 · 처음 나온 차례 */
export function webSites(output: string | null | undefined): string[] {
  if (!output) return [];
  const hosts = Array.from(output.matchAll(URL_IN_TEXT), (m) => webHost(m[0])).filter((h): h is string => !!h);
  return [...new Set(hosts)];
}

/** 웹 요약이 주소면 그 호스트, 검색어면 `null` */
export const webSummaryHost = (summary: string): string | null => webHost(summary);

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** 문장 조각의 "무엇을" — 같은 것은 한 번 · 처음 나온 차례. MCP 는 도구 이름 조각.
 * 웹 역할의 검색(주소 아닌 요약)은 결과에 나온 사이트들, 결과에 주소가 없으면 `searches` 로 센다 */
export function foldTargets(
  role: ToolRole,
  tools: readonly { name: string; summary: string; output?: string | null }[],
): { names: string[]; searches: number } {
  const summaries = tools.map((x) => x.summary);
  let names: string[] = [];
  let searches = 0;
  if (role === "mcp") names = tools.map((x) => mcpToolParts(x.name)?.tool ?? "");
  else if (role === "read" || role === "edit") names = fileNames(summaries);
  else if (role === "command") names = summaries.flatMap(commandHeads);
  else if (role === "search") names = summaries.map((s) => clip(s.trim(), SEARCH_MAX));
  else if (role === "web") {
    for (const x of tools) {
      const h = webHost(x.summary);
      const sites = h === null ? webSites(x.output) : [];
      if (h !== null) names.push(h);
      else if (sites.length > 0) names.push(...sites);
      else if (x.summary.trim() !== "") searches++;
    }
  }
  return { names: [...new Set(names.filter((n) => n !== ""))], searches };
}
