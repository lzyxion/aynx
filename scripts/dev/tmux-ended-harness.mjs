// Headless harness: **tmux 를 나온 뒤의 종료 배너** — tmux 가 마지막에 찍은 줄로 뗌 · 끝남을 가른다(`term/tmux-end.ts`).
// 스텁은 `project-start-harness.mjs` 를 줄인 것 — 원격 tmux 프로젝트 svc(dev-01) 하나 · 호스트 dev-01 하나.
//
//   node scripts/dev/run-harness.mjs tmux-ended-harness.mjs <outdir>
//
// 보는 것: E1 프로젝트 타일 + `[exited]` → "tmux 세션 NAME 이 끝났습니다" · [시작 화면][닫기] · 안내 줄 "tmux 세션이 끝났습니다." ·
// Enter → 그 자리에 그 프로젝트의 시작 화면(새 접속 없음) · E2 프로젝트 타일 + `[detached (from session NAME)]` → "에서 뗐습니다…" ·
// [다시 붙기] = 같은 이름으로 다시 연다 · E3 호스트 타일 + `[exited]` → [새 세션] = 같은 이름으로 다시 연다(옛 [다시 붙기] 길) ·
// E4 못 읽음 → 옛 배너 그대로 · 예외 0.
// PNG: tmux-ended-project.png · tmux-ended-detached.png · tmux-ended-host.png · tmux-ended-unknown.png
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { reloadBoot } from "./boot-wait.mjs";
import fs from "node:fs";
import path from "node:path";
const outDir = process.argv[2] ?? ".";
fs.mkdirSync(outDir, { recursive: true });
const port = process.argv[3] ?? process.env.CDP_PORT ?? "9252";
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const pagePort = process.env.PAGE_PORT ?? "1436";
const target = list.find((x) => x.type === "page" && x.url.includes(`localhost:${pagePort}`));
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? "EXC " + (r.result.exceptionDetails.exception?.description ?? "").split("\n")[0] : r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); const p = path.join(outDir, name); fs.writeFileSync(p, Buffer.from(r.result.data, "base64")); return p; };
let failed = 0;
const check = (ok, label) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };
await send("Page.enable"); await send("Runtime.enable");
const errors = [];
let counting = false;
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (counting && d.method === "Runtime.exceptionThrown") { const s = d.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "?"; if (!/stub:/.test(s)) errors.push(s); } });

await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  const cbs = new Map(); let n = 0; window.__calls = []; let nextSession = 100;
  window.__listeners = {}; window.__chan = {}; window.__opens = [];
  performance.setResourceTimingBufferSize(5000);
  const HOSTS = [{ name: 'dev-01', host_name: '10.0.0.2', user: 'root', port: 22, identity_file: null, proxy_jump: null, meta: { tags: [], forwards: [], icon: null, tmux: true } }];
  const META = { tags: [], forwards: [], color: null, icon: null, group: null, scrollback: null, on_connect: null, log: false, shell_integration: null, tmux: true, agent: false };
  const PROJECTS = [{ id: 'P5', name: 'svc', host: 'dev-01', path: '~/svc', shell: null, command: '', tmux: true }];
  const answers = {
    list_group_meta: {}, list_host_meta: {},
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true }],
    load_snippets: null, save_snippets: null, save_settings: null, project_set_agent: null,
    host_history_list: {}, projects_list: PROJECTS, ssh_remote_home: '/root',
    list_hosts: { hosts: HOSTS, warnings: [] }, get_host_meta: META,
    session_stats: { bytes: 0 }, local_cwd: null, ssh_cwd: null, ssh_tmux_cwd: null,
    report_session: null, update_session_context: null, push_session_block: null,
    drop_session: null, drop_ssh: null, resize_session: null, resize_ssh: null,
    write_session: null, write_ssh: null, send_keepalive: 12, close_ssh: null, close_session: null,
    session_info: { auth: 'publickey', keyLabel: null, jump: null, banner: null, connectedAt: Date.now() },
    reap_window_sessions: null, vault_status: 'none', vault_list: [], vault_lock: null,
    mcp_status: { clis: [] }, mcp_activity: null, list_forwards: [], session_log_path: null,
    audit_status: { state: 'off', written: 0, failed: 0 },
    operation_results: {}, list_console_sessions: [], delegation_list_targets: [],
    list_operations: { pending: [], recent: [] },
    agent_conversation_links: [], load_tab_templates: null, git_worktree_list: [],
    ssh_tmux_runs: { checked: false, rows: [] }, ssh_tmux_ended: null,
    // 터미널 줄을 DOM 에서 읽는다 — WebGL 이면 글자가 canvas 에만 있다
    load_settings: { terminal: { webgl: false }, ai: { chat_tile: false } },
    'plugin:notification|is_permission_granted': true,
    'plugin:path|resolve_directory': 'C:\\\\Users\\\\me',
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' }, windows: [{ label: 'main' }], webviews: [{ label: 'main', windowLabel: 'main' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'plugin:event|listen') { (window.__listeners[args.event] ??= []).push(args.handler); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve(null);
      if (cmd === 'open_ssh_session') {
        const id = nextSession++;
        const tmux = args?.tmuxName ?? ('aynx-' + id);
        window.__chan[id] = { cb: args?.onData?.id, idx: 0 };
        window.__opens.push({ id, tmux, alias: args?.alias });
        return Promise.resolve({ id, tmux });
      }
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__feed = (sid, text) => { const c = window.__chan[sid]; if (!c) return 'no session'; const cb = cbs.get(c.cb); if (!cb) return 'no cb'; cb({ message: new TextEncoder().encode(text).buffer, index: c.idx++ }); return 'ok'; };
  window.__emit = (event, payload) => (window.__listeners[event] ?? []).forEach((h) => cbs.get(h)?.({ event, id: h, payload }));
` });
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
await reloadBoot(send, ev);
counting = true;

const importApp = (file) => `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const projMod = importApp("app/projects.svelte.ts");
const plMod = importApp("app/project-list.svelte.ts");
const tabsMod = importApp("app/tabs.svelte.ts");
const hostsMod = importApp("app/hosts.svelte.ts");
const PS = `[...document.querySelectorAll('[data-project-start]')].find(e => e.getClientRects().length > 0)`;
/** 지금 탭의 포커스 타일 */
const focusPane = async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); const p = t ? w.findPaneAnywhere(w.paneOf(t)) : null; return JSON.stringify(p ? { id: p.id, kind: p.kind, tmux: p.tmux ?? null, cwd: p.cwd ?? null, alias: p.alias ?? null, start: p.startProject ?? null, tab: t.id, projectId: t.projectId ?? null } : null); })()`));
const opens = async () => JSON.parse(await ev(`JSON.stringify(window.__opens)`));
/** 그 타일의 배너 · 단추 · 터미널 줄 */
const view = async (paneId) => JSON.parse(await ev(`(() => { const box = document.querySelector('[data-pane="${paneId}"]'); if (!box) return 'null'; const b = box.querySelector('.reco'); return JSON.stringify({
  end: b?.dataset.tmuxEnd ?? null,
  head: b?.querySelector('.head')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
  code: b?.querySelector('.head code')?.textContent ?? null,
  codeFont: b?.querySelector('.head code') ? getComputedStyle(b.querySelector('.head code')).fontFamily : null,
  acts: [...(b?.querySelectorAll('.act') ?? [])].map((x) => x.textContent.trim()),
  rows: [...box.querySelectorAll('.xterm-rows > div')].map((d) => d.textContent.trim()).filter(Boolean),
}); })()`));
/** 그 타일의 세션을 tmux 처럼 끝낸다 — 마지막 출력 뒤 깨끗한 종료(`message: null`) */
const endTmux = async (sid, lastLines) => {
  await ev(`window.__feed(${sid}, ${JSON.stringify(lastLines)})`);
  await ev(`window.__emit('ssh-exit', { id: ${sid}, reason: 'exit', message: null })`);
  await sleep(900);
};
const pressEnterIn = async (paneId) => {
  await ev(`document.querySelector('[data-pane="${paneId}"] .xterm-helper-textarea')?.focus()`);
  await sleep(150);
  for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "Enter", key: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
  await sleep(1200);
};
const clickAct = async (paneId, label) => { const r = await ev(`(() => { const b = [...document.querySelectorAll('[data-pane="${paneId}"] .reco .act')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'missing'; b.click(); return 'clicked'; })()`); await sleep(1200); return r; };
const startShellFromProject = async () => {
  await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; await m.openProjectInNewTab(l.projects().find(p => p.id === 'P5')); })()`);
  await sleep(1200);
  await ev(`${PS}?.querySelector('[data-start-action="shell"]')?.click()`);
  await sleep(1500);
  const p = await focusPane();
  const o = (await opens()).at(-1);
  return { pane: p, sid: o?.id ?? null, name: o?.tmux ?? null };
};

// ── E1 프로젝트 타일 · 세션이 끝났다 ─────────────────────────────────────────────
{
  const { pane, sid, name } = await startShellFromProject();
  check(pane?.kind === "ssh" && pane.alias === "dev-01" && pane.cwd === "~/svc" && pane.tmux === name && pane.projectId === "P5", `E1 (준비) 시작 화면의 셸 → 프로젝트 탭의 tmux SSH 타일 (${JSON.stringify(pane)} · ${name})`);
  await endTmux(sid, "me@svc:~$ exit\r\n[exited]\r\n");
  const v = await view(pane.id);
  check(v.end === "exited" && v.head === `tmux 세션 ${name} 이 끝났습니다` && v.code === name && /Cascadia|Consolas|mono/i.test(v.codeFont ?? ""), `E1 배너 = "tmux 세션 ${name} 이 끝났습니다"(이름은 고정폭) (${JSON.stringify({ end: v.end, head: v.head, code: v.code, font: v.codeFont })})`);
  check(JSON.stringify(v.acts) === JSON.stringify(["시작 화면", "닫기"]), `E1 단추 = [시작 화면][닫기] (${JSON.stringify(v.acts)})`);
  check(v.rows.at(-1) === "tmux 세션이 끝났습니다." && v.rows.includes("[exited]") && v.rows.indexOf("[exited]") < v.rows.length - 1, `E1 안내 줄은 [exited] 뒤에 "tmux 세션이 끝났습니다." (${JSON.stringify(v.rows.slice(-3))})`);
  const forgot = JSON.parse(await ev(`JSON.stringify(window.__calls.filter((c) => c[0] === 'ssh_tmux_ended').map((c) => c[1]))`));
  check(forgot.length === 1 && forgot[0].alias === "dev-01" && forgot[0].name === name, `E1 끝난 세션을 장부에서 뺀다(ssh_tmux_ended) (${JSON.stringify(forgot)})`);
  console.log("capture:", await shot("tmux-ended-project.png"));
  const before = (await opens()).length;
  await pressEnterIn(pane.id);
  const after = await focusPane();
  check(after?.kind === "start" && after.tab === pane.tab && after.start?.projectId === "P5" && after.start?.folder === "~/svc" && after.start?.host === "dev-01" && (await opens()).length === before, `E1 Enter = [시작 화면] → 같은 탭 · 같은 자리에 svc 시작 화면 · 새 접속 없음 (${JSON.stringify(after)})`);
}

// ── E2 프로젝트 타일 · 뗐다 ───────────────────────────────────────────────────
{
  const { pane, sid, name } = await startShellFromProject();
  await endTmux(sid, `[detached (from session ${name})]\r\n`);
  const v = await view(pane.id);
  check(v.end === "detached" && v.head === `tmux 세션 ${name} 에서 뗐습니다. 세션은 서버에서 계속 돕니다` && v.code === name, `E2 배너 = "tmux 세션 ${name} 에서 뗐습니다. 세션은 서버에서 계속 돕니다" (${v.head})`);
  check(JSON.stringify(v.acts) === JSON.stringify(["다시 붙기", "닫기"]), `E2 단추 = [다시 붙기][닫기] (${JSON.stringify(v.acts)})`);
  check(v.rows.at(-1) === "tmux 에서 나왔습니다.", `E2 안내 줄은 그대로 "tmux 에서 나왔습니다." (${JSON.stringify(v.rows.slice(-2))})`);
  const forgot2 = JSON.parse(await ev(`JSON.stringify(window.__calls.filter((c) => c[0] === 'ssh_tmux_ended' && c[1]?.name === ${JSON.stringify(name)}))`));
  check(forgot2.length === 0, `E2 뗀 세션은 장부에 그대로 (${JSON.stringify(forgot2)})`);
  console.log("capture:", await shot("tmux-ended-detached.png"));
  const before = (await opens()).length;
  check((await clickAct(pane.id, "다시 붙기")) === "clicked", "E2 [다시 붙기] 누름");
  const o = await opens();
  const v2 = await view(pane.id);
  check(o.length === before + 1 && o.at(-1).tmux === name && v2.end === null && v2.head === null && v2.rows.at(-1) === "tmux 세션에 다시 붙었습니다.", `E2 [다시 붙기] = 같은 이름으로 다시 연다 · 배너 걷힘 (${JSON.stringify({ opens: o.slice(before), head: v2.head, last: v2.rows.at(-1) })})`);
}

// ── E3 호스트 타일(프로젝트 아님) · 세션이 끝났다 ─────────────────────────────────
let hostPane = null;
{
  await ev(`(async () => { const h = await ${hostsMod}; h.connectInNewTab(h.lookupHost('dev-01') ?? { name: 'dev-01', meta: { tags: [], forwards: [], tmux: true } }); })()`);
  await sleep(1500);
  const pane = await focusPane();
  const o0 = (await opens()).at(-1);
  hostPane = pane;
  check(pane?.kind === "ssh" && pane.projectId === null && pane.cwd === null && pane.tmux === o0?.tmux, `E3 (준비) 호스트 탭의 tmux SSH 타일 (${JSON.stringify(pane)})`);
  await endTmux(o0.id, "[exited]\r\n\r\n");
  const v = await view(pane.id);
  check(v.end === "exited" && v.head === `tmux 세션 ${o0.tmux} 이 끝났습니다`, `E3 배너 = 끝났습니다 (${v.head})`);
  check(JSON.stringify(v.acts) === JSON.stringify(["새 세션", "닫기"]), `E3 단추 = [새 세션][닫기] (${JSON.stringify(v.acts)})`);
  console.log("capture:", await shot("tmux-ended-host.png"));
  const before = (await opens()).length;
  check((await clickAct(pane.id, "새 세션")) === "clicked", "E3 [새 세션] 누름");
  const o = await opens();
  const v2 = await view(pane.id);
  check(o.length === before + 1 && o.at(-1).tmux === o0.tmux && v2.head === null && v2.rows.at(-1) === "접속했습니다.", `E3 [새 세션] = 옛 [다시 붙기] 길(같은 이름으로 연다) · 배너 걷힘 (${JSON.stringify({ opens: o.slice(before), last: v2.rows.at(-1) })})`);
}

// ── E4 못 읽음 → 옛 배너 그대로 ────────────────────────────────────────────────
{
  const o0 = (await opens()).at(-1);
  await endTmux(o0.id, "bye\r\n");
  const v = await view(hostPane.id);
  check(v.end === null && (v.head ?? "").startsWith("tmux 에서 나왔습니다 —") && (v.head ?? "").includes("로 떼면 세션은 살아 있습니다") && v.code === null, `E4 배너 = 옛 문구 (${v.head})`);
  check(JSON.stringify(v.acts) === JSON.stringify(["다시 붙기", "닫기"]) && v.rows.at(-1) === "tmux 에서 나왔습니다.", `E4 단추 = [다시 붙기][닫기] · 안내 줄 그대로 (${JSON.stringify(v.acts)} · ${v.rows.at(-1)})`);
  console.log("capture:", await shot("tmux-ended-unknown.png"));
}

check(errors.length === 0, `예외 없음 (${JSON.stringify(errors)})`);
console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
ws.close();
process.exit(failed === 0 ? 0 : 1);
