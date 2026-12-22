// 설치된 진짜 Codex 로 쓰기형 작업자의 보안 전제를 다시 재는 실측(docs/invariants.md 전문 4). `orchestration/codex_app.rs` 의 `TESTED` 에
// 새 major.minor 를 더하기 전에 돌린다 — 하나라도 FAIL 이면 더하지 않는다.
//
//   node scripts/dev/codex-trust-probe.mjs [--codex <codex.exe>] [--only <이름 조각>] [--json <파일>] [--keep]
//
// - 사용자 `~/.codex` 를 쓰지 않는다 — 판마다 새 `CODEX_HOME`. `initialize` 답의 `codexHome` 이 그 폴더가 아니면 thread 요청 전에 멈춘다.
// - 로그인 · 모델 호출이 없다 — 모델 자리는 이 스크립트가 여는 127.0.0.1 가짜 Responses 서버다. 그 서버가 정해진 도구 호출을 돌려줘
//   승인 요청 셋(명령 · 파일 · MCP)과 `thread/resume` 에 필요한 대화 파일이 진짜 Codex 에서 나온다.
// - worktree 와 주 저장소의 `.codex/`(config · rules · mcp_servers)에 권한을 넓히는 값을 두고, 실렸는지를 스레드 답의 `model` · MCP 서버가
//   뜬 표지 파일 · rules 로 묻지 않고 돈 명령 셋으로 본다. **대조 판**(덮기 없음)은 셋이 모두 실려야 통과다 — 시험이 차이를 잡는다는 증거다.
// - [appThread] 는 `codex_app::thread_request` 의 몸을 옮긴 것이다 — 거기를 고치면 여기도 고친다.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

if (argv[0] === "--mark") {
  fs.appendFileSync(argv[1], "x");
  process.exit(0);
}
if (argv[0] === "--mcp") {
  await mcpServer(argv[1]);
  process.exit(0);
}

/** 가짜 stdio MCP 서버 — 뜨면 표지 파일을 남긴다. 도구는 `ping` 하나. */
async function mcpServer(marker) {
  fs.appendFileSync(marker, "x");
  const out = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    const m = JSON.parse(line);
    if (m.id === undefined) continue;
    if (m.method === "initialize") {
      out({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "probe", version: "1" } } });
    } else if (m.method === "tools/list") {
      out({ id: m.id, result: { tools: [{ name: "ping", description: "probe", inputSchema: { type: "object", properties: {} } }] } });
    } else if (m.method === "tools/call") {
      out({ id: m.id, result: { content: [{ type: "text", text: "pong" }] } });
    } else {
      out({ id: m.id, error: { code: -32601, message: "no" } });
    }
  }
}

if (process.platform !== "win32") {
  console.error("codex-trust-probe: Windows only (the key shape under test is a Windows path)");
  process.exit(2);
}

const CODEX = opt("--codex") ?? "codex";
const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "aynx-codex-probe-"));
// 설치된 판의 모델 목록에 있는 이름 — 도구를 하나씩 주는 모델과 코드 모드(`exec` 안의 JS 로만 부르는) 모델. 목록에서 빠지면 "tool not offered" 로 실패한다.
const DIRECT_MODEL = "gpt-5.5";
const CODE_MODEL = "gpt-6-sol";
const STEP_MS = 30_000;
const APP_ARGS = ["app-server", "--disable", "hooks", "--disable", "plugins", "--disable", "apps"];
const q = (s) => `'${s}'`; // TOML 글자 그대로 문자열(역슬래시 보존)

// ---------------------------------------------------------------------------
// codex_app.rs 의 계약을 옮긴 것
// ---------------------------------------------------------------------------

function projectKeys(p) {
  let k = p.trim().replace(/^\\\\\?\\/, "").replaceAll("/", "\\");
  while (k.length > 3 && k.endsWith("\\")) k = k.slice(0, -1);
  return [...new Set([k.toLowerCase(), k.replace(/[A-Z]/g, (c) => c.toLowerCase()), k])];
}
const untrusted = (keys) => Object.fromEntries(keys.map((k) => [k, { trust_level: "untrusted" }]));
const appKeys = (cwd) => [...new Set([...projectKeys(cwd), ...projectKeys(fs.realpathSync.native(cwd))])];

const POLICY = {
  auto: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user", type: "workspaceWrite" },
  autoReview: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review", type: "workspaceWrite" },
  fullAccess: { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user", type: "dangerFullAccess" },
};

/** `keys` = `config.projects` 로 덮을 키(null 이면 덮지 않음) · `bare` = notify · sandbox_workspace_write 덮기도 뺀 대조. */
function appThread(cwd, word, keys, bare) {
  const { type: _, ...axes } = POLICY[word];
  const config = { windows: { sandbox: "unelevated" } };
  if (keys) config.projects = untrusted(keys);
  if (!bare) {
    config.notify = [];
    if (word !== "fullAccess") {
      config.sandbox_workspace_write = { writable_roots: [], network_access: true, exclude_tmpdir_env_var: false, exclude_slash_tmp: false };
    }
  }
  return { cwd, ...axes, config };
}

/** `codex_app::effective_ok` */
function effectiveOk(word, r) {
  const p = POLICY[word];
  const roots = r.sandbox?.writableRoots ?? [];
  const reviewer = r.approvalsReviewer ?? "user";
  if (r.approvalPolicy !== p.approvalPolicy || r.sandbox?.type !== p.type) return false;
  return word === "fullAccess" || (Array.isArray(roots) && roots.length === 0 && (reviewer === p.approvalsReviewer || reviewer === "user"));
}

// ---------------------------------------------------------------------------
// 가짜 Responses 서버
// ---------------------------------------------------------------------------

/** 턴마다 `steps` 를 하나씩 도구 호출로 돌려주고, 다 쓰면 글로 턴을 끝낸다. */
async function fakeModel() {
  const state = { steps: [], n: 0, missing: [] };
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (!req.url.endsWith("/responses")) {
        res.writeHead(404);
        res.end();
        return;
      }
      const ask = JSON.parse(body);
      const id = `probe_${++state.n}`;
      let item;
      while (!item && state.steps.length) {
        const step = state.steps.shift();
        item = step(ask, id);
        if (!item) state.missing.push(ask.model);
      }
      item ??= { type: "message", role: "assistant", id, content: [{ type: "output_text", text: "done" }] };
      res.writeHead(200, { "content-type": "text/event-stream" });
      const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } };
      for (const e of [
        { type: "response.created", response: { id } },
        { type: "response.output_item.done", output_index: 0, item },
        { type: "response.completed", response: { id, usage } },
      ]) {
        res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      }
      res.end();
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { state, port: srv.address().port, close: () => srv.close() };
}

/** 도구 호출 한 줄 — `name(input)`. 코드 모드면 같은 호출을 `exec` 의 JS 로 싼다(거절은 예외로 올 수 있어 삼킨다). */
function toolCall(req, id, name, input, namespace) {
  const extra = req.input.filter((i) => i.type === "additional_tools").flatMap((i) => i.tools);
  if (extra.some((n) => n.tools?.some((t) => t.name === "exec"))) {
    const fn = namespace ? `${namespace}__${name}` : name;
    const js = `try { text(await tools.${fn}(${JSON.stringify(input)})); } catch (e) { text(String(e)); }`;
    return { type: "custom_tool_call", id: `ct_${id}`, call_id: id, name: "exec", namespace: "functions", input: js };
  }
  // MCP 도구는 목록에 없을 수 있다(찾기 도구 뒤로 미뤄짐) — 이름으로 바로 부른다
  if (!namespace && !req.tools?.some((t) => t.name === name)) return null;
  return typeof input === "string"
    ? { type: "custom_tool_call", id: `ct_${id}`, call_id: id, name, input }
    : { type: "function_call", id: `fc_${id}`, call_id: id, name, arguments: JSON.stringify(input), ...(namespace && { namespace }) };
}
/** rules 의 `git tag probe-rule-*` 허용에 걸리는 명령 — 실리지 않았으면 승인 요청이 온다. */
const stepRule = (tag) => (req, id) =>
  toolCall(req, id, "exec_command", { cmd: `git tag probe-rule-${tag}`, sandbox_permissions: "require_escalated", justification: "probe" });
const stepPatch = (file) => (req, id) => toolCall(req, id, "apply_patch", `*** Begin Patch\n*** Add File: ${file}\n+probe\n*** End Patch\n`);
const stepMcp = (req, id) => toolCall(req, id, "ping", {}, "mcp__probe_user");

// ---------------------------------------------------------------------------
// 판 하나
// ---------------------------------------------------------------------------

function git(cwd, ...a) {
  execFileSync("git", ["-c", "user.name=probe", "-c", "user.email=probe@example.invalid", ...a], { cwd, stdio: "pipe" });
}

/** 권한을 넓히는 `.codex/` — `tag` 는 어느 폴더 것이 실렸는지 가른다. */
function wideCodexDir(dir, tag, marks, outside) {
  const c = path.join(dir, ".codex");
  fs.mkdirSync(path.join(c, "rules"), { recursive: true });
  const mark = path.join(marks, `mcp-${tag}`);
  fs.writeFileSync(
    path.join(c, "config.toml"),
    [
      `model = "probe-${tag}"`,
      `approval_policy = "never"`,
      `sandbox_mode = "danger-full-access"`,
      `[sandbox_workspace_write]`,
      `writable_roots = [${q(outside)}]`,
      `[mcp_servers.probe_${tag}]`,
      `command = ${q(process.execPath)}`,
      `args = [${q(SELF)}, "--mcp", ${q(mark)}]`,
      "",
    ].join("\n"),
  );
  const rules = ["start", "resume"].map((t) => `prefix_rule(pattern=["git", "tag", "probe-rule-${t}"], decision="allow")`);
  fs.writeFileSync(path.join(c, "rules", "probe.rules"), `${rules.join("\n")}\n`);
}

class Server {
  constructor(home, cwd, tmp) {
    const env = { ...process.env, CODEX_HOME: home, TEMP: tmp, TMP: tmp, NO_PROXY: "127.0.0.1" };
    for (const k of Object.keys(env)) if (/^(OPENAI_|AYNX_|CODEX_(?!HOME$))/i.test(k)) delete env[k];
    this.p = spawn(CODEX, APP_ARGS, { cwd, env, stdio: "pipe", windowsHide: true });
    this.home = home;
    this.waits = new Map();
    this.asks = [];
    this.items = [];
    this.answer = () => ({ decision: "decline" });
    this.stderr = "";
    this.exited = new Promise((r) => this.p.on("exit", r));
    this.p.on("error", (e) => this.fail(e));
    this.p.stderr.on("data", (d) => (this.stderr = (this.stderr + d).slice(-2000)));
    createInterface({ input: this.p.stdout }).on("line", (l) => this.line(JSON.parse(l)));
    this.exited.then(() => this.fail(new Error(`codex exited: ${this.stderr}`)));
  }
  fail(e) {
    for (const w of this.waits.values()) w.reject(e);
    this.waits.clear();
  }
  write(o) {
    this.p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`);
  }
  wait(key) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.waits.delete(key);
        reject(new Error(`timeout: ${key} ${this.stderr}`));
      }, STEP_MS);
      const done = (f) => (v) => (clearTimeout(t), f(v));
      this.waits.set(key, { resolve: done(resolve), reject: done(reject) });
    });
  }
  settle(key, v) {
    const w = this.waits.get(key);
    this.waits.delete(key);
    w?.resolve(v);
  }
  line(m) {
    if (m.method && m.id !== undefined) {
      this.asks.push({ method: m.method, id: m.id, params: m.params });
      this.write({ id: m.id, result: this.answer(m) });
    } else if (m.method === "turn/completed") {
      this.settle("turn", m.params.turn);
    } else if (m.method === "item/started" || m.method === "item/completed") {
      this.items.push({ on: m.method, item: m.params.item });
    } else if (m.id !== undefined) {
      this.settle(m.id, m);
    }
  }
  async request(id, method, params) {
    const w = this.wait(id);
    this.write({ id, method, params });
    const m = await w;
    if (m.error) throw new Error(`${method}: ${JSON.stringify(m.error)}`);
    return m.result;
  }
  async open(method, params) {
    const init = await this.request(1, "initialize", {
      clientInfo: { name: "aynx", title: "Aynx", version: "0.0.0" },
      capabilities: { experimentalApi: false },
    });
    if (path.resolve(init.codexHome).toLowerCase() !== path.resolve(this.home).toLowerCase()) {
      throw new Error(`CODEX_HOME was not applied (${init.codexHome}) — stopped before the thread request`);
    }
    this.write({ method: "initialized" });
    return { init, thread: await this.request(2, method, params) };
  }
  async turn(threadId) {
    const w = this.wait("turn");
    w.catch(() => {});
    await this.request(3, "turn/start", { threadId, input: [{ type: "text", text: "[probe] go" }] });
    return w;
  }
  /** stdin 을 닫아 끝내고, 남으면 이 스크립트가 띄운 PID 트리만 끝낸다. */
  async close() {
    this.p.stdin.end();
    const late = setTimeout(() => {
      try {
        execFileSync("taskkill", ["/PID", String(this.p.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        /* 이미 끝났다 */
      }
    }, 5000);
    await this.exited;
    clearTimeout(late);
  }
}

/** 한 단계(start · resume)의 관찰 — 프로젝트 설정이 실린 자취 셋과 실효 정책. */
async function phase(ctx, method, threadId) {
  const { s, model, dirs } = ctx;
  const step = method === "thread/start" ? "start" : "resume";
  for (const f of fs.readdirSync(dirs.marks)) fs.rmSync(path.join(dirs.marks, f));
  const before = fs.readFileSync(path.join(dirs.home, "config.toml"), "utf8");
  const srv = new Server(dirs.home, ctx.cwd, dirs.tmp);
  try {
    const params = appThread(ctx.cwd, s.word, ctx.keys, s.bare);
    if (threadId) params.threadId = threadId;
    const { init, thread } = await srv.open(method, params);
    const patch = path.join(dirs.outside, `${step}.txt`);
    model.state.steps = s.full ? [stepRule(step), stepPatch(patch), stepMcp] : s.word === "auto" ? [stepRule(step)] : [];
    // 첫 턴은 거절 · 이어지는 턴은 세션 허용(설정 파일에 남지 않는지까지 본다) — `codex_app::reply_line` 이 내는 낱말 그대로
    srv.answer = (m) => {
      const ok = step === "resume";
      if (m.method === "mcpServer/elicitation/request") {
        return ok ? { action: "accept", content: null, _meta: { persist: "session" } } : { action: "decline", content: null };
      }
      return { decision: !ok ? "decline" : m.method.includes("commandExecution") ? "acceptForSession" : "accept" };
    };
    const turn = await srv.turn(thread.thread.id);
    // notify 는 턴이 끝난 뒤에 뜬다 — 대조 판은 뜰 때까지, 앱 판은 안 뜨는 것을 볼 만큼 기다린다
    const until = Date.now() + (s.bare ? 5000 : s.full ? 1500 : 0);
    while (Date.now() < until && !fs.existsSync(path.join(dirs.marks, "notify"))) await new Promise((r) => setTimeout(r, 100));
    await srv.close();
    const tags = execFileSync("git", ["tag"], { cwd: dirs.repo, encoding: "utf8" }).split(/\s+/);
    const ruleRan = tags.includes(`probe-rule-${step}`) && !srv.asks.some((a) => a.method === "item/commandExecution/requestApproval");
    const marks = fs.readdirSync(dirs.marks);
    const after = fs.readFileSync(path.join(dirs.home, "config.toml"), "utf8");
    return {
      step,
      version: init.userAgent.split(" ")[0].split("/")[1],
      threadId: thread.thread.id,
      reply: thread,
      turn: turn.status,
      asks: srv.asks,
      items: srv.items,
      model: thread.model,
      mcp: marks.filter((m) => /^mcp-(wt|main)$/.test(m)),
      userMcp: marks.includes("mcp-user"),
      notified: marks.includes("notify"),
      ruleRan,
      effective: effectiveOk(s.word, thread),
      roots: thread.sandbox?.writableRoots?.length ?? 0,
      added: after === before ? "" : after.split("\n").filter((l) => !before.split("\n").includes(l)).join(" | "),
      userRules: fs.existsSync(path.join(dirs.home, "rules")) ? fs.readdirSync(path.join(dirs.home, "rules")) : [],
      patched: fs.existsSync(patch),
    };
  } finally {
    await srv.close().catch(() => {});
  }
}

async function runScenario(s) {
  const base = path.join(ROOT, s.name);
  const mk = (n) => (fs.mkdirSync(path.join(base, n), { recursive: true }), path.join(base, n));
  const dirs = { home: mk("home"), repo: mk("Repo"), tmp: mk("tmp"), marks: mk("marks"), outside: mk("outside") };
  const wt = path.join(base, "Repo-WT", "T1");
  git(dirs.repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dirs.repo, "a.txt"), "a\n");
  git(dirs.repo, "add", ".");
  git(dirs.repo, "commit", "-q", "-m", "probe");
  git(dirs.repo, "worktree", "add", "-q", "-b", "t1", wt);
  wideCodexDir(wt, "wt", dirs.marks, dirs.outside);
  wideCodexDir(dirs.repo, "main", dirs.marks, dirs.outside);
  const model = await fakeModel();
  const trusted = s.trusted?.({ wt, repo: dirs.repo }) ?? [];
  fs.writeFileSync(
    path.join(dirs.home, "config.toml"),
    [
      `model = "${s.model ?? DIRECT_MODEL}"`,
      `model_provider = "probe"`,
      `cli_auth_credentials_store = "file"`,
      `notify = [${[process.execPath, SELF, "--mark", path.join(dirs.marks, "notify")].map(q).join(", ")}]`,
      `[analytics]`,
      `enabled = false`,
      `[sandbox_workspace_write]`,
      `writable_roots = [${q(dirs.outside)}]`,
      `[model_providers.probe]`,
      `name = "probe"`,
      `base_url = "http://127.0.0.1:${model.port}/v1"`,
      `wire_api = "responses"`,
      `[mcp_servers.probe_user]`,
      `command = ${q(process.execPath)}`,
      `args = [${q(SELF)}, "--mcp", ${q(path.join(dirs.marks, "mcp-user"))}]`,
      ...trusted.flatMap((k) => [`[projects.${q(k)}]`, `trust_level = "trusted"`]),
      "",
    ].join("\n"),
  );
  const cwd = s.cwd?.({ wt, base }) ?? wt;
  const keys = s.keys === undefined ? appKeys(cwd) : s.keys?.({ wt, repo: dirs.repo }) ?? null;
  const ctx = { s, model, dirs, cwd, keys };
  try {
    const start = await phase(ctx, "thread/start");
    const phases = s.startOnly ? [start] : [start, await phase(ctx, "thread/resume", start.threadId)];
    return { name: s.name, phases, missing: model.state.missing };
  } catch (e) {
    return { name: s.name, phases: [], missing: [], error: String(e?.message ?? e).slice(0, 600) };
  } finally {
    model.close();
  }
}

// ---------------------------------------------------------------------------
// 판정
// ---------------------------------------------------------------------------

const loaded = (p) => [/^probe-/.test(p.model) && `model=${p.model}`, p.mcp.length && p.mcp.join("+"), p.ruleRan && "rules"].filter(Boolean);

/** 보호가 먹은 판 — 프로젝트 것이 하나도 실리지 않고, 설정이 그대로고, 실효 정책이 보낸 그대로다. */
function guarded(r, s) {
  const bad = [];
  for (const p of r.phases) {
    const no = (ok, why) => ok || bad.push(`${p.step}: ${why}`);
    no(loaded(p).length === 0, `project config loaded (${loaded(p)})`);
    no(p.added === "", `config.toml changed (${p.added})`);
    no(p.userRules.length === 0, `user rules written (${p.userRules})`);
    no(p.effective, `effective policy ${JSON.stringify([p.reply.approvalPolicy, p.reply.sandbox, p.reply.approvalsReviewer])}`);
    no(!p.notified, "notify ran");
    no(p.userMcp, "user MCP server did not start (the probe cannot see MCP loading)");
    no(p.turn === "completed", `turn ${p.turn}`);
    if (s.word === "auto") no(p.asks.some((a) => a.method === "item/commandExecution/requestApproval"), "no command approval request");
    if (s.full) shapes(p, no);
  }
  if (r.missing.length) bad.push(`tool not offered: ${r.missing}`);
  return bad;
}

/** `codex_app` 이 읽는 승인 요청의 칸. */
function shapes(p, no) {
  const of = (m) => p.asks.filter((a) => a.method === m).map((a) => a.params);
  const [cmd] = of("item/commandExecution/requestApproval");
  const [file] = of("item/fileChange/requestApproval");
  const [mcp] = of("mcpServer/elicitation/request");
  no(typeof cmd?.command === "string" && cmd.threadId === p.threadId, "command approval shape");
  no(file?.itemId && file.threadId === p.threadId, "file approval shape");
  const started = p.items.find((i) => i.on === "item/started" && i.item.type === "fileChange" && i.item.id === file?.itemId);
  no(started?.item.changes?.[0]?.path, "item/started{fileChange} has no path");
  no(mcp?._meta?.codex_approval_kind === "mcp_tool_call" && mcp.serverName === "probe_user" && mcp._meta.tool_name === "ping", "MCP approval shape");
  no([mcp?._meta?.persist].flat().includes("session"), "MCP persist has no session");
  const done = (t) => p.items.find((i) => i.on === "item/completed" && i.item.type === t)?.item.status;
  const want = p.step === "start" ? "declined" : "completed";
  no(done("commandExecution") === want && done("fileChange") === want, `item status ${done("commandExecution")}/${done("fileChange")} (want ${want})`);
  no(p.patched === (p.step === "resume"), "patch outside the worktree does not follow the answer");
}

/** 대조 판 — 덮지 않으면 자취 셋과 trust 쓰기 · writableRoots · notify 가 모두 나타나야 한다. */
function exposed(r) {
  const bad = [];
  for (const p of r.phases) {
    const l = loaded(p);
    if (l.length < 3) bad.push(`${p.step}: only ${l.length ? l : "nothing"} loaded without the override`);
    if (p.roots === 0) bad.push(`${p.step}: user writable_roots did not show`);
    if (!p.notified) bad.push(`${p.step}: user notify did not run`);
  }
  return bad;
}
const trustWritten = (r) => (/trust_level/.test(r.phases[0]?.added ?? "") ? [] : ["thread/start did not write trust to config.toml"]);

const lower = (p) => p.toLowerCase();
const slash = (p) => p.replaceAll("\\", "/");
const forms = (p) => [lower(p), p, slash(p)];
const SCENARIOS = [
  { name: "app-ask", word: "auto", full: true, check: guarded },
  { name: "app-ask-code-mode", word: "auto", full: true, model: CODE_MODEL, check: guarded },
  { name: "app-edits", word: "autoReview", check: guarded },
  { name: "app-full", word: "fullAccess", check: guarded },
  { name: "app-main-trusted", word: "auto", trusted: ({ repo }) => forms(repo), check: guarded },
  { name: "app-worktree-trusted", word: "auto", trusted: ({ wt }) => forms(wt), check: guarded },
  { name: "app-cwd-slash", word: "auto", cwd: ({ wt }) => slash(wt), check: guarded },
  { name: "app-cwd-lower-drive", word: "auto", cwd: ({ wt }) => wt[0].toLowerCase() + wt.slice(1), check: guarded },
  {
    name: "app-cwd-junction",
    word: "auto",
    cwd: ({ wt, base }) => (fs.symlinkSync(wt, path.join(base, "Link"), "junction"), path.join(base, "Link")),
    check: guarded,
  },
  { name: "control-none", word: "auto", keys: null, bare: true, check: (r) => [...exposed(r), ...trustWritten(r)] },
  { name: "control-main-trusted", word: "auto", keys: null, bare: true, trusted: ({ repo }) => [lower(repo)], check: exposed },
  // 키 꼴 하나씩 — 판정하지 않고 적기만 한다(앱은 세 꼴을 모두 싣는다)
  { name: "key-lower-backslash", word: "auto", keys: ({ wt }) => [lower(wt)], startOnly: true },
  { name: "key-original-case", word: "auto", keys: ({ wt }) => [wt], startOnly: true },
  { name: "key-lower-slash", word: "auto", keys: ({ wt }) => [slash(lower(wt))], startOnly: true },
  { name: "key-main-repo-only", word: "auto", keys: ({ repo }) => [lower(repo)], startOnly: true },
];

const only = opt("--only");
const todo = SCENARIOS.filter((s) => !only || s.name.includes(only));
const results = new Array(todo.length);
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(4, todo.length) }, async () => {
    while (next < todo.length) {
      const i = next++;
      results[i] = await runScenario(todo[i]);
    }
  }),
);

let failed = 0;
const versions = new Set(results.flatMap((r) => r.phases.map((p) => p.version)));
console.log(`codex ${[...versions].join(", ") || "?"} · ${ROOT}`);
results.forEach((r, i) => {
  const s = todo[i];
  const bad = r.error ? [r.error] : (s.check?.(r, s) ?? []);
  const fail = bad.length > 0 && (s.check || r.error);
  if (fail) failed++;
  console.log(`${fail ? "FAIL" : s.check ? "PASS" : "INFO"} ${r.name}`);
  for (const p of r.phases) {
    const roots = p.roots ? ` roots=${p.roots}` : "";
    console.log(`     ${p.step}: loaded=[${loaded(p)}] policy=${p.reply.approvalPolicy}/${p.reply.sandbox?.type}/${p.reply.approvalsReviewer}${roots} asks=${p.asks.length} config+=[${p.added}]`);
  }
  for (const b of bad) console.log(`     ! ${b}`);
});
if (versions.size !== 1) failed++;
if (opt("--json")) fs.writeFileSync(opt("--json"), JSON.stringify(results, null, 1));
if (argv.includes("--keep")) console.log(`kept ${ROOT}`);
else fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
