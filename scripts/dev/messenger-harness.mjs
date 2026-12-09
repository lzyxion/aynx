// 헤드리스 검증 — **AI 타일 메신저 알림은 창이 보내지 않는다**(2026-12-09 GUI Rust `messenger/agent.rs` 로 옮김).
//
// `agent-banner-harness.mjs` 의 스텁 사본. AI 타일 하나를 등록 프로젝트의 워크트리 폴더에 두고 `agent-signal` 을 흉내 낸다:
// ① start · tool-done ×3 · stop(61초 뒤) · ② 권한 물음 → `messenger_send` 0 · `git_change_snapshot` 0 ·
//   다리 이름표(`messenger_bot_label`)는 그 타일 스트림으로 계속 간다 · ③ 메신저를 꺼도 이름표는 간다 · 마지막에 콘솔 예외 0.
// 보내기 몸 · 30초 묶음 · 대화 가리킴은 `cargo test` 의 `messenger::agent` · `remote::alerts` 가 본다.
//
// usage (권장):
//   node scripts/dev/run-harness.mjs messenger-harness.mjs <outdir>
// 예비(손으로 — Edge 를 반드시 직접 끈다):
//   npx vite --port 1557 --strictPort
//   "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new \
//     --remote-debugging-port=9367 --user-data-dir=%TEMP%/edge-aynx-messenger \
//     --window-size=1200,800 http://localhost:1557/
//   PAGE_PORT=1557 node scripts/dev/messenger-harness.mjs 9367
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { fakeAgentSignal } from "./agent-signal-fake.mjs";
import { waitBoot } from "./boot-wait.mjs";
const [port = process.env.CDP_PORT ?? "9367"] = process.argv.slice(2);
const pagePort = process.env.PAGE_PORT ?? "1557";
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const target0 = list.find((x) => x.type === "page" && x.url.includes(`localhost:${pagePort}`));
const ws = new WebSocket(target0.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const errors = [];
let collecting = false;
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
  }
  if (!collecting) return;
  if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails?.exception?.description ?? "exception");
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error")
    errors.push(d.params.args.map((a) => a.value ?? a.description).join(" "));
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++seq;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const ev = async (e) => {
  const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true });
  return r.result?.exceptionDetails
    ? "EXC " + (r.result.exceptionDetails.exception?.description ?? "").split("\n")[0]
    : r.result?.result?.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, label) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
};
/** 부팅이 끝나고 쓸 모듈들이 자원 목록에 오를 때까지 */
const reloadSettled = async () => {
  await waitBoot(ev);
  for (let i = 0; i < 50; i++) {
    if ((await ev(`performance.getEntriesByType('resource').some(r => r.name.includes('app/tabs.svelte.ts'))`)) === true) break;
    await sleep(100);
  }
  await sleep(500);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;

const REPO = "C:\\w\\aynx";
const WT = "C:\\w\\aynx-wt\\feat-message";
const CONVO = "11111111-2222-4333-8444-5555555555aa";

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  // 시계 앞당기기 — 판이 \`stop\` 앞에서 \`__skew\` 를 61초 늘린다(1분 넘는 턴).
  { const realNow = Date.now.bind(Date); window.__skew = 0; Date.now = () => realNow() + window.__skew; }
  const cbs = new Map(); let n = 0; window.__calls = []; let nextSession = 100;
  window.__listeners = {};
  window.__focus = true; document.hasFocus = () => window.__focus;
  window.Notification = class { static permission = 'granted'; static requestPermission() { return Promise.resolve('granted'); }
    constructor(title, opts) { window.__calls.push(['Notification', { title, body: opts?.body ?? null }]); } };
  window.__emit = (event, payload) => (window.__listeners[event] ?? []).forEach((h) => cbs.get(h)?.({ event, id: h, payload }));
  window.__ops = { pending: [], recent: [] };
  window.__settings = { app: { status_bar: 'bottom' }, automation: { auto_approve: false }, ai: { notify_turn_end: true },
    messenger: { when: 'always', include_conversation: true } };
  const answers = {
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_group_meta: {}, list_host_meta: {},  load_snippets: null, 
     save_snippets: null,  save_settings: null,
    host_history_list: {},
    projects_list: [{ id: 'p1', name: 'Aynx', host: null, path: ${JSON.stringify(REPO)}, shell: null, command: '', tmux: false, worktree_dir: null }],
    git_worktree_list: [
      { path: 'C:/w/aynx', branch: 'main', head: 'a', bare: false, detached: false, created_by_app: false },
      { path: 'C:/w/aynx-wt/feat-message', branch: 'feat-message', head: 'b', bare: false, detached: false, created_by_app: true },
    ],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, resize_session: null, write_session: null, close_session: null,
    reap_window_sessions: null, vault_status: 'none', vault_list: [], mcp_status: { clis: [] },
    list_ai_clis: [], operation_results: {}, list_console_sessions: [], delegation_list_targets: [],
    audit_status: { state: 'off', written: 0, failed: 0 }, mcp_activity: null, list_forwards: [],
    messenger_send: null, messenger_bot_label: null, messenger_status: { configured: true }, git_change_snapshot: [],
    term_theme_list: [], restore_done_sessions: { closed: 0, unclaimed: 0 },
    'plugin:notification|is_permission_granted': true,
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' }, windows: [{ label: 'main' }], webviews: [{ label: 'main', windowLabel: 'main' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'plugin:event|listen') { (window.__listeners[args.event] ??= []).push(args.handler); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve(null);
      if (cmd === 'open_local_session') return Promise.resolve({ id: nextSession++, shell: args?.shell ?? 'pwsh' });
      if (cmd === 'list_operations') return Promise.resolve(window.__ops);
      if (cmd === 'load_settings') return Promise.resolve(window.__settings);
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
`,
});
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
collecting = true;
await send("Page.reload", { ignoreCache: true });
// 고정 sleep 은 찬 vite 에서 모자랐다("module not loaded yet: app/tabs.svelte.ts" — 2026-11-19) — 부팅이 끝날 때까지 본다
await reloadSettled();

const tabsMod = importApp("app/tabs.svelte.ts");
const panesMod = importApp("app/panes.svelte.ts");
const cwdMod = importApp("app/pane-cwd.svelte.ts");
const setMod = importApp("lib/settings.svelte.ts");

// ── 준비: AI 타일 하나 · 워크트리 목록을 읽어 둔다 · 셸이 워크트리 폴더를 알려 왔다 ─────────────
await ev(`(async () => { const p = await ${panesMod}; await p.openAiPaneHere({ command: 'claude', id: 'claude' }); })()`);
await sleep(900);
const tile = JSON.parse(
  await ev(`(async () => { const w = await ${tabsMod}; const walk = (n, out) => (n.type === 'leaf' ? out.push(n.pane) : (walk(n.a, out), walk(n.b, out)), out); for (const tab of w.residentWindowTabs()) for (const p of walk(tab.root, [])) if (p.autorun === 'claude') return JSON.stringify({ pane: p.id, stream: p.historyStreamId ?? null }); return 'null'; })()`),
);
check(!!tile?.stream, "AI 타일 · 스트림 id 있음");
const wtLoaded = await ev(
  `(async () => { const l = await ${importApp("app/project-list.svelte.ts")}; await l.refreshProjects(); const w = await ${importApp("app/worktrees.svelte.ts")}; const p = l.projects()[0]; if (!p) return 'no project'; await w.loadWorktrees(p); return w.worktreesOf(p.id)?.state; })()`,
);
check(wtLoaded === "ok", `워크트리 목록 읽음 (${wtLoaded})`);
await ev(`(async () => { const c = await ${cwdMod}; c.noteReportedCwd('${tile.pane}', ${JSON.stringify(WT + "\\src")}); })()`);

const calls = async (cmd) => JSON.parse(await ev(`JSON.stringify(window.__calls.filter(c => c[0] === '${cmd}').map(c => c[1]))`));
const resetCalls = () => ev(`window.__calls.length = 0`);
const emit = async (event, extra = {}) => {
  if (event === "stop") await ev(`window.__skew += 61000`);
  await ev(fakeAgentSignal({ stream: tile.stream, ...extra, event }));
  await sleep(120);
};
/** 그 타일 스트림으로 간 이름표 수 */
const labels = async () => (await calls("messenger_bot_label")).filter((a) => a.stream === tile.stream && /Claude Code/.test(a.label ?? ""));

// ── ① 턴 하나 ────────────────────────────────────────────────────────────────
await resetCalls();
await emit("start", { session: CONVO });
for (let i = 0; i < 3; i++) await emit("tool-done");
await emit("stop", { session: CONVO });
await sleep(600);
check((await calls("messenger_send")).length === 0, "턴 끝 → 창은 메신저로 보내지 않는다");
check((await calls("git_change_snapshot")).length === 0, "턴마다 git 도장을 찍지 않는다");
check((await labels()).length >= 1, `턴 끝 → 다리 이름표는 그 타일 스트림으로 (${JSON.stringify(await calls("messenger_bot_label"))})`);

// ── ② 권한 물음 ─────────────────────────────────────────────────────────────
await resetCalls();
await emit("start", { session: CONVO });
await emit("waiting", { detail: "permission" });
await sleep(600);
check((await calls("messenger_send")).length === 0, "권한 물음 → 창은 메신저로 보내지 않는다");
check((await labels()).length >= 1, "권한 물음 → 다리 이름표");
await emit("stop", { session: CONVO });
await sleep(300);

// ── ③ 메신저 끔 → 이름표는 그대로 ───────────────────────────────────────────
await ev(`(async () => { const s = await ${setMod}; s.setMessengerChannel('discord', false); s.setMessengerChannel('slack', false); s.setMessengerChannel('telegram', false); })()`);
await resetCalls();
await emit("start", { session: CONVO });
await emit("stop", { session: CONVO });
await sleep(600);
check((await calls("messenger_send")).length === 0, "메신저 끔 → 보내지 않는다");
check((await labels()).length >= 1, "메신저 끔 → 이름표는 간다(다리 판정은 Rust 몫)");

check(errors.length === 0, `콘솔 예외 0 (${errors.length}) ${errors.slice(0, 3).join(" | ")}`);
console.log(failed === 0 ? "ALL PASS" : `${failed} FAIL`);
ws.close();
process.exit(failed === 0 ? 0 : 1);
