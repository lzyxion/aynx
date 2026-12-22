// 헤드리스 가짜 작업자(3차 3a) — **개발 빌드 전용**. 모델을 부르지 않고 오케스트레이션을 끝에서 끝까지 돌린다.
//
// 켜는 법(개발 앱을 띄우기 전 환경 변수):
//   AYNX_DEV_FAKE_AGENT=C:/<절대 경로>/scripts/dev/fake-agent-headless.mjs
// 그러면 세션 서버의 서버 손(`src-tauri/src/server/workers.rs` · `find_cli`)이 작업자 · 검토자 CLI 대신 `node <이 파일> <원래 CLI 인자…>` 를
// 띄운다(릴리스 빌드에는 이 길이 없다). 인자는 진짜 턴과 똑같다(`orchestration/turn.rs` 의 `turn_argv`) — 이 스크립트는 그것을 읽어
//   - Claude(`-p --output-format stream-json …`)면 stream-json 사건을, Codex 판정형(`-a never … exec --json …`)이면 `--json` 사건을 stdout 에 JSONL 로 내고,
//     Codex 쓰기형(`app-server …`)이면 stdin 의 JSON-RPC(initialize → thread/start · resume → turn/start)에 답하며 알림을 낸다,
//     agy(`acp --process-per-session`)면 stdin 의 ACP(initialize → session/new · resume → set_config_option · set_mode → session/prompt)에 답한다
//     (Aynx MCP 끝점 · 토큰은 세션 줄의 `mcpServers` 에서 — 권한 요청은 내지 않는다),
//   - 그 턴의 작업자 토큰으로 우리 MCP(`commit_changes` · `report_done` · 판정형은 `report_review`)를 부른다.
//     Claude: `--mcp-config` 파일의 url · Authorization 머리. Codex: `-c mcp_servers.<이름>.url=…` · `bearer_token_env_var=<환경 변수>`.
// 진짜 CLI 의 init 확인(대화 id · MCP 연결 · 권한 모드 · 내장 도구)을 지나도록 인자에서 값을 그대로 돌려준다.
//
// 지시문(마지막 인자 — `--` 뒤 `[` 로 시작하는 지시 · app-server 는 `turn/start` 의 글)에 표식을 넣어 갈래를 고른다(조정자가 보내는 글에 섞으면 된다):
//   [fake:blocked]   report_done{blocked}(필요: "fake needs a permission") — Attempt 는 idle · blocked 표지
//   [fake:noreport]  아무 보고 없이 턴을 끝낸다 — idle
//   [fake:mismatch]  init 의 대화 id 를 다르게 낸다 — 서버가 conversation-mismatch 로 끊는다(대화 끊김)
//   [fake:fail]      result 없이 끝 코드 1 — 턴 실패(no-result)
//   [fake:changes]   판정형이면 changes-requested(기본은 pass)
//   [fake:slow]      끝내기 전 20초 쉰다(busy · 중단 시험용)
// 표식이 없으면: 쓰기형은 cwd 에 `fake-<시각>.txt` 를 쓰고 commit_changes → report_done{success}, 판정형은 report_review{pass}.
//
// 의존성 없음 · Node 22+(전역 fetch). 본문 · 토큰은 stderr 에도 찍지 않는다.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
const opts = dash >= 0 ? argv.slice(0, dash) : argv;
let prompt = dash >= 0 ? argv.slice(dash + 1).join(" ") : "";
const has = (w) => opts.includes(w);
const after = (w) => {
  const i = opts.indexOf(w);
  return i >= 0 ? opts[i + 1] : undefined;
};
const mark = (m) => prompt.includes(`[fake:${m}]`);

const cli = has("-p") ? "claude" : has("exec") ? "codex" : opts[0] === "app-server" ? "codex-app" : opts[0] === "acp" ? "agy" : null;
if (!cli) {
  process.stderr.write("fake-agent-headless: unknown CLI arguments\n");
  process.exit(2);
}

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

// --- MCP 끝점 · 토큰 -------------------------------------------------------
let acpEndpoint = null;
function mcpEndpoint() {
  if (cli === "agy") return acpEndpoint;
  if (cli === "claude") {
    const file = after("--mcp-config");
    if (!file) return null;
    const cfg = JSON.parse(readFileSync(file, "utf8"));
    const [name, s] = Object.entries(cfg.mcpServers ?? {})[0] ?? [];
    if (!s) return null;
    return { name, url: s.url, auth: s.headers?.Authorization ?? "" };
  }
  let name = null;
  let url = null;
  let env = null;
  for (let i = 0; i < opts.length; i++) {
    if (opts[i] !== "-c") continue;
    const v = opts[i + 1] ?? "";
    let m = /^mcp_servers\.([^.]+)\.url='(.*)'$/.exec(v);
    if (m) [name, url] = [m[1], m[2]];
    m = /^mcp_servers\.([^.]+)\.bearer_token_env_var='(.*)'$/.exec(v);
    if (m) env = m[2];
  }
  if (!url || !env) return null;
  return { name, url, auth: `Bearer ${process.env[env] ?? ""}` };
}

let sessionHeader = null;
let rpcId = 1;
async function rpc(ep, method, params) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: ep.auth };
  if (sessionHeader) headers["mcp-session-id"] = sessionHeader;
  const res = await fetch(ep.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }) });
  const sid = res.headers.get("mcp-session-id");
  if (sid) sessionHeader = sid;
  const text = await res.text();
  // JSON 이거나 SSE(`data: {…}`) 한 덩이.
  const body = text.trim().startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5);
  try {
    return JSON.parse(body);
  } catch {
    return { error: { message: `http ${res.status}` } };
  }
}

async function tool(ep, name, args) {
  const r = await rpc(ep, "tools/call", { name, arguments: args });
  const err = r.error?.message ?? (r.result?.isError ? r.result?.content?.[0]?.text : null);
  if (err) process.stderr.write(`fake-agent-headless: ${name} refused: ${String(err).slice(0, 200)}\n`);
  return !err;
}

// --- 턴 ------------------------------------------------------------------
let judge = cli === "claude" ? after("--tools") === "Read,Grep,Glob" : cli === "codex";
const resumeId = cli === "claude" ? after("--resume") : has("resume") ? opts[opts.length - 1] : undefined;
const pinned = cli === "claude" ? resumeId ?? after("--session-id") : resumeId ?? randomUUID();
let conv = mark("mismatch") ? randomUUID() : pinned;
let cwd = cli === "codex" && !resumeId ? after("-C") ?? process.cwd() : process.cwd();
let ep = mcpEndpoint();

if (cli === "claude") {
  const tools = (after("--tools") ?? "").split(",").filter(Boolean);
  if (ep) tools.push(...["get_task", "commit_changes", "report_done", "get_diff", "report_review"].map((t) => `mcp__${ep.name}__${t}`));
  out({
    type: "system",
    subtype: "init",
    session_id: conv,
    model: "fake-headless",
    permissionMode: after("--permission-mode") ?? "default",
    claude_code_version: "0.0.0-fake",
    mcp_servers: ep ? [{ name: ep.name, status: "connected" }] : [],
    tools,
  });
} else if (cli === "codex") {
  out({ type: "thread.started", thread_id: conv });
  out({ type: "turn.started" });
}

const toolEvent = (name) =>
  cli === "claude"
    ? out({ type: "assistant", message: { content: [{ type: "tool_use", name: `mcp__${ep?.name}__${name}` }] } })
    : cli === "codex-app"
      ? out({ method: "item/completed", params: { threadId: conv, item: { type: "mcpToolCall", id: randomUUID(), tool: name, status: "completed" } } })
      : cli === "agy"
        ? out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: conv, update: { sessionUpdate: "tool_call", toolCallId: randomUUID(), name: "call_mcp_tool", kind: "execute" } } })
        : out({ type: "item.completed", item: { type: "mcp_tool_call", tool: name } });

// Codex app-server 한 턴 — 서버(`orchestration/codex_app.rs`)가 짓는 줄에 답한다. stdin 이 닫히면 끝난다.
async function appServer() {
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin });
  const sandboxType = { "workspace-write": "workspaceWrite", "danger-full-access": "dangerFullAccess", "read-only": "readOnly" };
  for await (const line of rl) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    const p = m.params ?? {};
    if (m.method === "initialize") {
      out({ id: m.id, result: { userAgent: "aynx/0.179.0 (fake-agent-headless)", codexHome: "", platformOs: process.platform } });
    } else if (m.method === "thread/start" || m.method === "thread/resume") {
      conv = mark("mismatch") ? randomUUID() : (p.threadId ?? randomUUID());
      cwd = p.cwd ?? cwd;
      out({ id: m.id, result: { thread: { id: conv, cliVersion: "0.179.0" }, model: "fake-headless", approvalPolicy: p.approvalPolicy,
        approvalsReviewer: p.approvalsReviewer ?? "user", sandbox: { type: sandboxType[p.sandbox] ?? "readOnly" } } });
    } else if (m.method === "turn/start") {
      prompt = p.input?.[0]?.text ?? "";
      out({ id: m.id, result: { turn: { id: "fake-turn", status: "inProgress" } } });
      out({ method: "turn/started", params: { threadId: conv, turn: { id: "fake-turn" } } });
      await work().catch((e) => process.stderr.write(`fake-agent-headless: ${String(e?.message ?? e).slice(0, 200)}\n`));
      if (mark("slow")) await new Promise((r) => setTimeout(r, 20_000));
      if (mark("fail")) process.exit(1);
      out({ method: "item/completed", params: { threadId: conv, item: { type: "agentMessage", id: randomUUID(), text: "fake turn finished" } } });
      out({ method: "turn/completed", params: { threadId: conv, turn: { id: "fake-turn", status: "completed" } } });
    } else if (m.method === "turn/interrupt") {
      out({ id: m.id, result: {} });
      out({ method: "turn/completed", params: { threadId: conv, turn: { id: "fake-turn", status: "interrupted" } } });
    } else if (m.id !== undefined && m.method) {
      out({ id: m.id, error: { code: -32601, message: "fake-agent-headless: not handled" } });
    }
  }
}

if (cli === "codex-app") {
  await appServer();
  process.exit(0);
}

// agy ACP 한 턴 — 서버(`orchestration/agy_acp.rs`)가 짓는 줄에 답한다. 판정형 = `set_mode` 의 `default`. stdin 이 닫히면 끝난다.
async function acp() {
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    const p = m.params ?? {};
    if (m.method === "initialize") {
      out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: 1, agentInfo: { name: "agy", version: "1.5.30" },
        agentCapabilities: { mcpCapabilities: { http: true }, _meta: { antigravity: { systemPrompt: { append: true } } } } } });
    } else if (m.method === "session/new" || m.method === "session/resume") {
      conv = mark("mismatch") ? randomUUID() : (p.sessionId ?? randomUUID());
      cwd = p.cwd ?? cwd;
      const s = (p.mcpServers ?? [])[0];
      if (s?.url) {
        acpEndpoint = { name: s.name, url: s.url, auth: (s.headers ?? []).find((h) => h.name === "Authorization")?.value ?? "" };
        ep = acpEndpoint;
      }
      out({ jsonrpc: "2.0", id: m.id, result: { sessionId: conv, configOptions: [{ id: "model", currentValue: "fake-headless" }] } });
    } else if (m.method === "session/set_config_option") {
      out({ jsonrpc: "2.0", id: m.id, result: {} });
    } else if (m.method === "session/set_mode") {
      judge = p.modeId === "default";
      out({ jsonrpc: "2.0", id: m.id, result: {} });
    } else if (m.method === "session/prompt") {
      prompt = p.prompt?.[0]?.text ?? "";
      await work().catch((e) => process.stderr.write(`fake-agent-headless: ${String(e?.message ?? e).slice(0, 200)}\n`));
      if (mark("slow")) await new Promise((r) => setTimeout(r, 20_000));
      if (mark("fail")) process.exit(1);
      out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: conv, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "fake turn finished" } } } });
      out({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
    } else if (m.method === "session/cancel") {
      // 알림 — 지시 답은 위에서 이미 냈다
    } else if (m.id !== undefined && m.method) {
      out({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "fake-agent-headless: not handled" } });
    }
  }
}

if (cli === "agy") {
  await acp();
  process.exit(0);
}

async function work() {
  if (mark("mismatch")) return; // 서버가 init 에서 끊는다.
  if (!ep) {
    process.stderr.write("fake-agent-headless: no MCP endpoint in the arguments\n");
    return;
  }
  await rpc(ep, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-agent-headless", version: "0" } });
  const req = (k) => `fake-${k}-${Date.now()}`;
  if (judge) {
    toolEvent("report_review");
    await tool(ep, "report_review", {
      requestId: req("v"),
      verdict: mark("changes") ? "changes-requested" : "pass",
      summary: "fake judge looked at the fixed commit",
      findings: mark("changes") ? ["fake: please change something"] : [],
    });
    return;
  }
  if (mark("noreport")) return;
  if (mark("blocked")) {
    toolEvent("report_done");
    await tool(ep, "report_done", { requestId: req("b"), outcome: "blocked", summary: "fake blocked", notes: "fake needs a permission" });
    return;
  }
  const file = join(cwd, `fake-${Date.now()}.txt`);
  writeFileSync(file, `fake work at ${new Date().toISOString()}\n`);
  toolEvent("commit_changes");
  const ok = await tool(ep, "commit_changes", { requestId: req("c"), message: "fake: add a file", selection: "all" });
  toolEvent("report_done");
  await tool(ep, "report_done", { requestId: req("r"), outcome: ok ? "success" : "failure", summary: ok ? "fake done" : "fake commit failed" });
}

await work().catch((e) => process.stderr.write(`fake-agent-headless: ${String(e?.message ?? e).slice(0, 200)}\n`));
if (mark("slow")) await new Promise((r) => setTimeout(r, 20_000));
if (mark("fail") || mark("mismatch")) process.exit(1);
if (cli === "claude") {
  out({ type: "assistant", message: { content: [{ type: "text", text: "fake turn finished" }] } });
  out({ type: "result", subtype: "success", is_error: false, session_id: conv, permission_denials: [] });
} else {
  out({ type: "item.completed", item: { type: "agent_message", text: "fake turn finished" } });
  out({ type: "turn.completed", usage: {} });
}
