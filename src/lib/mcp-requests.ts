/**
 * 에이전트의 외부 MCP 서버 등록 요청 — 순수 모듈. 카드는 요청을 낸 타일 안에만 선다(작업안 카드와 같은 짝짓기 `plan-tiles`).
 * 등록은 사람의 [등록] 뿐이고 비밀 값은 카드에서 사람이 볼트로 넣는다(서버 `src-tauri/src/mcp_requests.rs`).
 */

import type { AiMcpServer } from "$lib/settings/model/schema";
import type { PlanOrigin } from "$lib/operations";
import { originKey, paneOriginKey, type PlanTilePane } from "$lib/plan-tiles";
import type { Key } from "$lib/i18n/keys";

export interface McpRequest {
  requestId: string;
  /** 설정 모양 그대로 — `env` · `headers` 의 `secret_ref` 는 빈 글자 */
  server: AiMcpServer;
  /** AI 가 쓴 설명 — AI 표지 없이 그리지 않는다 */
  summary: string;
  requestedBy: string | null;
  origin: PlanOrigin;
  createdMs: number;
  expiresMs: number;
}

/** 타일마다 그 타일이 낸 요청 — 오래된 것부터. 짝이 없는 요청은 빠진다 */
export function requestsByPane(list: readonly McpRequest[], panes: readonly PlanTilePane[]): Map<string, McpRequest[]> {
  const paneOf = new Map<string, string>();
  for (const p of panes) {
    const k = paneOriginKey(p);
    if (k !== null && !paneOf.has(k)) paneOf.set(k, p.id);
  }
  const out = new Map<string, McpRequest[]>();
  for (const r of [...list].sort((a, b) => a.createdMs - b.createdMs)) {
    const k = originKey(r.origin);
    const id = k === null ? undefined : paneOf.get(k);
    if (id === undefined) continue;
    const l = out.get(id);
    if (l) l.push(r);
    else out.set(id, [r]);
  }
  return out;
}

/** 비밀 칸 이름 — stdio 는 환경변수, HTTP 는 머리글 */
export function secretNames(server: AiMcpServer): string[] {
  return (server.transport === "http" ? server.headers : server.env)?.map((e) => e.name) ?? [];
}

/** 앱이 보여 주는 실행 모양 전문(잘라 내지 않는다) */
export function launchLine(server: AiMcpServer): string {
  return server.transport === "http" ? (server.url ?? "") : [server.command ?? "", ...(server.args ?? [])].join(" ");
}

const SHELLS = new Set(["cmd", "powershell", "pwsh", "bash", "sh", "zsh", "wsl"]);
/** 패키지를 받아 곧바로 실행하는 실행기 — 판을 고정하지 않으면 다음 실행에서 다른 코드가 돈다 */
const NPX_LIKE = new Set(["npx", "bunx", "pnpx"]);

function base(cmd: string): string {
  const last = cmd.trim().split(/[\\/]/).pop() ?? "";
  return last.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
}

/** 실행기 뒤 첫 비깃발 낱말(패키지) — `npx -y pkg` · `uvx --from x pkg` 의 `--from` 값은 그 패키지로 본다 */
function packageArg(args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--from" || a === "-p" || a === "--package") return args[i + 1] ?? null;
    if (!a.startsWith("-")) return a;
  }
  return null;
}

function npmPinned(pkg: string): boolean {
  // `@scope/name@1.2.3` · `name@1.2.3` — 맨 앞 `@` 는 범위 표시라 건너뛴다. 태그(`@latest`)는 고정이 아니다
  const at = pkg.indexOf("@", 1);
  if (at < 0) return false;
  const ver = pkg.slice(at + 1);
  return /^\d/.test(ver);
}

function isLoopback(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "::1" || /^127\./.test(h);
}

export type McpRequestNote = "unpinned" | "shell" | "plainHttp" | "external" | "local" | "mayNeedLogin";

/** "Aynx 검토" 줄 — 앱이 원문만 보고 단 표시(AI 설명과 무관) */
export function mcpRequestNotes(server: AiMcpServer): McpRequestNote[] {
  const out: McpRequestNote[] = [];
  if (server.transport === "stdio") {
    const exe = base(server.command ?? "");
    const args = server.args ?? [];
    if (SHELLS.has(exe)) out.push("shell");
    if (NPX_LIKE.has(exe) || (exe === "npm" && args[0] === "exec") || (exe === "pnpm" && args[0] === "dlx")) {
      const rest = exe === "npm" || exe === "pnpm" ? args.slice(1) : args;
      const pkg = packageArg(rest);
      if (pkg !== null && !npmPinned(pkg)) out.push("unpinned");
    } else if (exe === "uvx" || exe === "pipx") {
      const rest = exe === "pipx" && args[0] === "run" ? args.slice(1) : args;
      const pkg = packageArg(rest);
      if (pkg !== null && !/==\d/.test(pkg) && !/@\d/.test(pkg)) out.push("unpinned");
    }
    return out;
  }
  let url: URL | null = null;
  try {
    url = new URL(server.url ?? "");
  } catch {
    return out;
  }
  const local = isLoopback(url.hostname);
  out.push(local ? "local" : "external");
  if (url.protocol === "http:" && !local) out.push("plainHttp");
  if ((server.headers ?? []).length === 0 && !local) out.push("mayNeedLogin");
  return out;
}

export const NOTE_KEYS: Record<McpRequestNote, Key> = {
  unpinned: "app.mcpRequest.note.unpinned",
  shell: "app.mcpRequest.note.shell",
  plainHttp: "app.mcpRequest.note.plainHttp",
  external: "app.mcpRequest.note.external",
  local: "app.mcpRequest.note.local",
  mayNeedLogin: "app.mcpRequest.note.mayNeedLogin",
};

/** 위험 쪽 표시 — 카드 테두리 색만 가른다 */
export function notesWarn(notes: readonly McpRequestNote[]): boolean {
  return notes.some((n) => n === "unpinned" || n === "shell" || n === "plainHttp");
}

/** 등록할 서버 — 대상 칩 · 볼트 참조만 바꾼다(그 밖은 요청 그대로). 칩이 전부면 생략(= 모두) */
export function registeredServer(
  server: AiMcpServer,
  agents: string[] | undefined,
  refs: { name: string; secret_ref: string }[],
): AiMcpServer {
  const { agents: _a, env: _e, headers: _h, ...rest } = server;
  const out: AiMcpServer = { ...rest, enabled: true };
  if (agents !== undefined) out.agents = agents;
  if (refs.length > 0) {
    if (server.transport === "http") out.headers = refs;
    else out.env = refs;
  }
  return out;
}
