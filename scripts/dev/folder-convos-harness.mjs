// Headless harness: **이 폴더의 지난 대화** (docs/log/2026-09-27-folder-conversations.md).
// 스텁은 `project-start-harness.mjs` 의 사본 — 프로젝트 · 워크트리 · `agent_sessions_list` · `agent_session_launch_spec` ·
// `agent_conversation_transcript` · `git_worktree_add`.
//
//   npx vite --port 1487 --strictPort
//   "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new \
//     --remote-debugging-port=9297 --user-data-dir=%TEMP%/edge-aynx-fconv \
//     --window-size=1200,900 http://localhost:1487/
//   PAGE_PORT=1487 node scripts/dev/folder-convos-harness.mjs outdir 9297
//
// 심어 두는 것: 로컬 프로젝트 셋(aynx — 주 폴더 대화 7 · 워크트리 feat-y 대화 2 · 빈 워크트리 empty / quiet — 대화 0) +
// 원격 하나(api).
//
// 보는 것: ① 부팅에 읽지 않는다 · 상태바 칸(말풍선 둘 아이콘 · 배지/흐림 없음 · 말풍선 글자) ② Ctrl+Shift+Y →
// 팔레트 자리의 목록(칩 셋 — 끝은 모든 대화 · ⎇ 브랜치 · 폴더 · 첫 줄 선택 · 줄 모양 · 바닥 줄) ③ Tab 범위 ④ 거르기 ⑤ Enter = 지금 타일
// 옆에 분할(같은 탭 · 포커스 · 한 번 빛남) ⑥ 열린 타일 → 그 타일로만 ⑦ Shift+Enter = 분기(옆에) ⑧ Ctrl+Enter =
// 기록 보기 ⑨ 밖에서 열림 → 한 번 묻는다 ⑩ 독 지난 대화 칸 클릭 · ⋯ 메뉴(단축키 글자) · 팔레트 줄 — 같은 목록 ⑪ 빈 상태(quiet: 단추
// 없음 · 빈 워크트리: 이 프로젝트 전체 보기) · 0 이어도 흐리지 않음 ⑫ 폴더 없는 타일 → 탭의 프로젝트 폴더 · 빈 탭 → 모든 대화
// ⑬ 시작 화면(대화 0 인 프로젝트 · 새 워크트리도 선다 · 칩 · Tab · 빈 상태 단추 · Enter = 셸) ⑭ 예외 0.
// Ⓐ 채팅으로 열기(설정 끔 = 오늘 그대로 · 켬 = 두 단추 · open 먼저 · 거절 · 흐림 셋 · 기록 시트).
// PNG: fconv.png · fconv-split.png · fconv-empty.png · fconv-menu.png · pstart-empty.png · fconv-chat(-narrow · -blocked).png · fconv-viewer-chat.png
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { waitBoot } from "./boot-wait.mjs";
import fs from "node:fs";
import path from "node:path";
const outDir = process.argv[2] ?? ".";
fs.mkdirSync(outDir, { recursive: true });
const port = process.argv[3] ?? process.env.CDP_PORT ?? "9297";
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const pagePort = process.env.PAGE_PORT ?? "1487";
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
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (counting && d.method === "Runtime.exceptionThrown") { const s = d.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "?"; if (!/stub:/.test(s)) errors.push(s); } if (counting && d.method === "Runtime.consoleAPICalled" && d.params.type === "error") { const s = (d.params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0]; if (!/stub:/.test(s)) errors.push("console.error " + s); } });

await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  const cbs = new Map(); let n = 0; window.__calls = []; let nextSession = 100;
  window.__listeners = {};
  performance.setResourceTimingBufferSize(5000);
  const HOSTS = [{ name: 'dev-01', host_name: '10.0.0.2', user: 'root', port: 22, identity_file: null, proxy_jump: null, meta: { tags: [], forwards: [], icon: null } }];
  const META = { tags: [], forwards: [], color: null, icon: null, group: null, scrollback: null, on_connect: null, log: false, shell_integration: null, tmux: false };
  const AYNX = 'C:\\\\src\\\\proj', FEAT = 'C:/src/proj-wt/feat-y', EMPTY = 'C:/src/proj-wt/empty', QUIET = 'C:\\\\src\\\\quiet';
  const PROJECTS = [
    // 옛 \`command\` 는 설정 스크립트로 옮겨진다(2026-09-28) — 스크립트가 있으면 새 워크트리가 시작 화면을 건너뛰므로 비워 둔다
    { id: 'P1', name: 'aynx', host: null, path: AYNX, shell: null, command: '', tmux: false, worktreeDir: null },
    { id: 'P2', name: 'api', host: 'dev-01', path: '~/api', shell: null, command: 'claude', tmux: false, worktreeDir: null },
    { id: 'P3', name: 'quiet', host: null, path: QUIET, shell: null, command: '', tmux: false, worktreeDir: null },
  ];
  window.__wt = { [AYNX]: [{ path: 'C:/src/proj', branch: 'main', head: 'a1' }, { path: FEAT, branch: 'feat-y', head: 'b2' }, { path: EMPTY, branch: 'empty', head: 'c3' }] };
  const H = 3600_000, NOW = Date.now();
  const id = (i) => '11111111-2222-4333-8444-' + String(i).padStart(12, '0');
  const S = (i, cwd, ago, extra = {}) => ({ agent: 'claude', id: id(i), cwd, branch: 'main', title: 'Conversation ' + i, titleSource: 'ai', startedAt: NOW - ago - H, updatedAt: NOW - ago, model: 'claude-opus-5', forkedFrom: null, cwdExists: true, ...extra });
  window.__convo = {
    [AYNX.toLowerCase()]: [
      S(1, AYNX, 5 * 60_000, { title: 'Fix the flaky build script' }),
      S(2, AYNX, 2 * H, { titleSource: 'fallback', title: 'Claude Code · main' }),
      S(3, AYNX, 3 * H, { agent: 'codex', id: '01a07989-25f8-7e72-99aa-000000000003', title: 'Retry loop for uploads', titleSource: 'custom', model: 'gpt-6-codex' }),
      ...[4, 5, 6, 7].map((i) => S(i, AYNX, (26 + i) * H)),
    ],
    [FEAT.toLowerCase()]: [
      S(20, FEAT, 30 * 60_000, { branch: 'feat-y', title: 'Feature Y wiring' }),
      S(21, FEAT, 40 * 60_000, { branch: 'feat-y', title: 'Feature Y tests' }),
      // aynx 밖(다른 터미널)에서 지금 도는 대화 — 파일이 20초 전에 고쳐졌다(밖에서 열림)
      S(22, FEAT, 50 * H, { branch: 'feat-y', title: 'Busy elsewhere' }),
    ],
  };
  const OTHERS = [S(30, 'C:\\\\Users\\\\me\\\\scratch', 90 * 60_000, { title: 'Scratch question' })];
  // Ⓑ 상한에 잘린 대화 — 작은 상한 읽기에는 hidden 으로만 세고, 큰 상한(limitPerCwd) 읽기에 실린다
  window.__S = S; window.__older = [];
  window.__launch = [];
  window.__tr = [];
  window.__ctOpen = []; window.__linksReads = 0; window.__ctHold = false; window.__ctFail = null;
  const ctCli = {};
  const ctSnap = (chat) => ({ chat, cli: ctCli[chat] ?? 'claude', model: '', effort: null, cwd: FEAT, epoch: 0, seq: 0, status: 'stopped',
    conversationId: null, mcpServers: [], liveTurn: [], pending: [] });
  const TR = [];
  for (let i = 0; i < 12; i++) TR.push({ role: i % 2 ? 'assistant' : 'user', text: 'Line ' + i, truncated: false, images: 0, tool: null, at: NOW - (12 - i) * 60_000 });
  const answers = {
    list_hosts: { hosts: HOSTS, warnings: [] },
    get_host_meta: META, list_group_meta: {}, list_host_meta: {},
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }, { id: 'cmd', label: 'Command Prompt' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true }, { id: 'codex', name: 'Codex', command: 'codex', installed: true }],
     load_snippets: null, 
     save_snippets: null, 
    save_settings: null,
    project_set_agent: null,
    host_history_list: {},
    projects_list: PROJECTS,
    ssh_remote_home: '/root',
    session_stats: { bytes: 0 }, local_cwd: null, ssh_cwd: null,
    report_session: null, update_session_context: null, push_session_block: null,
    drop_session: null, drop_ssh: null, resize_session: null, resize_ssh: null,
    write_session: null, write_ssh: null, send_keepalive: 12, close_ssh: null, close_session: null,
    session_info: { auth: 'publickey', keyLabel: null, jump: null, banner: null, connectedAt: Date.now() },
    reap_window_sessions: null, vault_status: 'none', vault_list: [], vault_lock: null,
    mcp_status: { clis: [] }, mcp_activity: null, list_forwards: [], session_log_path: null,
    audit_status: { state: 'off', written: 0, failed: 0 },
    operation_results: {}, list_console_sessions: [], delegation_list_targets: [],
    list_operations: { pending: [], recent: [] },
    agent_usage_scan: { files: 1, elapsedMs: 1, conversations: [{ agent: 'claude', id: id(20), total: 1900000, forked: false, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, days: {} }] },
    agent_usage_limits: [],
    'plugin:notification|is_permission_granted': true,
    'plugin:path|resolve_directory': 'C:\\\\Users\\\\me',
  };
  const key = (p) => p.replaceAll('\\\\', '/').replace(/\\/+$/, '').toLowerCase();
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' }, windows: [{ label: 'main' }], webviews: [{ label: 'main', windowLabel: 'main' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'plugin:event|listen') { (window.__listeners[args.event] ??= []).push(args.handler); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve(null);
      if (cmd === 'open_local_session') return Promise.resolve({ id: nextSession++, shell: args?.shell ?? 'pwsh' });
      if (cmd === 'open_ssh_session') return Promise.resolve({ id: nextSession++ });
      if (cmd === 'git_worktree_list') return Promise.resolve(window.__wt[args.repo] ?? []);
      if (cmd === 'git_worktree_add') return Promise.resolve({ path: 'C:/src/proj-wt/' + args.name, branch: args.name, branch_created: true });
      if (cmd === 'load_settings') return Promise.resolve(window.__settings ?? { ai: { chat_tile: false } });
      if (cmd === 'agent_autorun_command') return Promise.resolve(args.command);
      // 채팅으로 열기(Ⓐ) — open 은 __ctHold 면 풀릴 때까지 잡아 두고 __ctFail 이면 한 번 거절한다
      if (cmd === 'agent_conversation_links') { window.__linksReads++; return Promise.resolve([]); }
      if (cmd === 'chat_tile_open') {
        window.__ctOpen.push({ args, panes: document.querySelectorAll('[data-pane]').length });
        if (window.__ctFail) { const m = window.__ctFail; window.__ctFail = null; return Promise.reject(new Error(m)); }
        ctCli[args.chat] = args.cli;
        if (window.__ctHold) { window.__ctHold = false; return new Promise((r) => { window.__ctRelease = () => r(ctSnap(args.chat)); }); }
        return Promise.resolve(ctSnap(args.chat));
      }
      if (cmd === 'chat_tile_subscribe') return Promise.resolve({ subGen: 1, snapshot: ctSnap(args.chat) });
      if (cmd === 'chat_tile_unsubscribe' || cmd === 'chat_tile_close') return Promise.resolve(true);
      if (cmd === 'agent_sessions_list') {
        const byKey = {}; for (const [k, v] of Object.entries(window.__convo)) byKey[key(k)] = v;
        const big = args.limitPerCwd != null;
        return Promise.resolve({
          groups: args.cwds.map((c) => ({ cwd: c, exists: true, sessions: [...(byKey[key(c)] ?? []), ...(big ? window.__older.filter((o) => key(o.cwd) === key(c)) : [])], more: false })),
          others: OTHERS, othersMore: false,
          hidden: big ? [] : window.__older.map((o) => ({ cwd: o.cwd, count: 1 })),
        });
      }
      if (cmd === 'agent_conversation_transcript') {
        window.__tr.push(args);
        return Promise.resolve({ items: TR, cursor: null });
      }
      if (cmd === 'agent_session_launch_spec') {
        window.__launch.push(args);
        const all = [...Object.values(window.__convo).flat(), ...OTHERS];
        const s = all.find((x) => x.id === args.id);
        const cmdLine = s.agent === 'codex' ? 'codex ' + args.mode + ' ' + args.id : 'claude --resume ' + args.id + (args.mode === 'fork' ? ' --fork-session' : '');
        return Promise.resolve({ cwd: s.cwd, command: cmdLine });
      }
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
` });
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.reload", { ignoreCache: true }); await waitBoot(ev);
counting = true;

const VK = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Tab: 9 };
const key = async (code, modifiers = 0, k = code) => { const vk = code.startsWith("Key") ? code.charCodeAt(3) : VK[code] ?? 0; for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, modifiers, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(type === "keyDown" && k === "Enter" ? { text: String.fromCharCode(13) } : {}) }); await sleep(300); };
const CTRL = 2, SHIFT = 8;
const importApp = (file) => `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const projMod = importApp("app/projects.svelte.ts");
const plMod = importApp("app/project-list.svelte.ts");
const tabsMod = importApp("app/tabs.svelte.ts");
const sessMod = importApp("lib/session.ts");
const cwdMod = importApp("app/pane-cwd.svelte.ts");
const fcMod = importApp("app/folder-conversations.svelte.ts");
const PICK = `document.querySelector('[data-folder-convos]')`;
const PS = `[...document.querySelectorAll('[data-project-start]')].find(e => e.getClientRects().length > 0)`;
// 2026-10-18 통합 독 — 상태바 칸은 걷히고 독 실행 단추가 같은 일을 한다(배지 · 흐림 없음은 그대로). 2026-10-24 독 AI ▾ 는 걷히고
// 지난 대화는 독 실행 줄의 제 아이콘 칸(`DockLaunch.svelte` `data-launch="folder-conversations"` — 이름 + 조합은 툴팁)이다
const GLYPH = `document.querySelector('[data-dock-launch] [data-launch="folder-conversations"]')`;
const dockMod = importApp("app/dock.svelte.ts");
/** 독을 열어 실행 줄(지난 대화 칸)을 세운다 */
const openConvoItem = async () => {
  await ev(`(async () => (await ${dockMod}).openDock('alerts'))()`); await sleep(300);
};
const closeDockNow = async () => { await ev(`(async () => (await ${dockMod}).closeDock())()`); await sleep(250); };
const WALK = `const walk = (n, o) => (n.type === 'leaf' ? o.push(n.pane) : (walk(n.a, o), walk(n.b, o)), o);`;
const state = async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.activeTab(); return JSON.stringify({ n: w.currentWorkspaceTabs().length, tab: t?.id ?? null, title: t?.title ?? null, focus: t ? w.paneOf(t) : null, dir: t?.root.type === 'split' ? t.root.dir : null, panes: t ? walk(t.root, []).map(p => ({ id: p.id, kind: p.kind, start: p.startProject ?? null, autorun: p.autorun ?? null, cwd: p.cwd ?? null })) : [] }); })()`));
const id = (i) => "11111111-2222-4333-8444-" + String(i).padStart(12, "0");
const FEAT = "C:/src/proj-wt/feat-y";
/** 새 탭에 로컬 셸 하나(시작 폴더 = cwd) — 셸이 알려 준 폴더는 `report` 로 따로 심는다 */
const openShellTab = async (cwd, report) => {
  const pid = await ev(`(async () => { const w = await ${tabsMod}; const s = await ${sessMod}; const p = s.newLocalPane('pwsh'); ${cwd ? `p.cwd = ${JSON.stringify(cwd)};` : ""} w.openInNewTab(p, 'shell'); return p.id; })()`);
  await sleep(700);
  // 탭이 안 섰으면(EXC · 부팅 복원이 덮음) 뒤 판정이 줄줄이 무너진다 — 여기서 크게 멈춘다
  const ok = await ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); return !!t && w.paneOf(t) === ${JSON.stringify(pid)}; })()`);
  if (typeof pid !== "string" || pid.startsWith("EXC") || ok !== true) throw new Error(`openShellTab: 셸 탭이 서지 않았다 (${pid} · ${ok})`);
  if (report) await ev(`(async () => { const c = await ${cwdMod}; c.noteReportedCwd(${JSON.stringify(pid)}, ${JSON.stringify(report)}); })()`);
  await sleep(200);
  return pid;
};
const focusPaneBody = async (paneId) => { await ev(`(async () => { const w = await ${tabsMod}; const t = w.tabOfPane('${paneId}'); w.focusTile(t.id, '${paneId}'); document.querySelector('[data-pane="${paneId}"] .xterm-helper-textarea')?.focus(); })()`); await sleep(250); };
const picker = async () => JSON.parse(await ev(`(() => { const p = ${PICK}; if (!p) return JSON.stringify(null); return JSON.stringify({ scope: p.dataset.scope, source: p.dataset.source, chips: [...p.querySelectorAll('[data-scope-chip]')].map(c => c.textContent.trim() + (c.classList.contains('on') ? '*' : '')), where: p.querySelector('[data-fc-where]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null, rows: [...p.querySelectorAll('[data-fc-row]')].map(r => r.dataset.fcRow), sel: [...p.querySelectorAll('[data-fc-row]')].findIndex(r => r.dataset.sel === 'true'), empty: p.querySelector('[data-fc-empty]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null, keys: p.querySelector('[data-fc-keys]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null, focusIn: document.activeElement === p.querySelector('[data-fc-filter]') }); })()`));
const glyph = async () => { await openConvoItem(); const out = JSON.parse(await ev(`(() => { const g = ${GLYPH}; return JSON.stringify(g ? { badge: g.querySelector('.seg-badge')?.textContent.trim() ?? null, opacity: getComputedStyle(g).opacity, title: g.title } : null); })()`)); await closeDockNow(); return out; };
/** UiIcon `conversations` = Material `forum-outline-rounded`(말풍선 둘)의 첫 획 — 이 기능의 아이콘이 그려졌나.
 * (2026-11-20 — 11-04 UiIcon 의 Material Rounded 통일로 옛 Lucide `messages-square` 에서 옮김 · `ui-icons.generated.ts`) */
const CONVO_ICON = `svg path[d^="M21 20.6q-.2 0-.375-.075"]`;

// ── ① 부팅에 읽지 않는다 · 상태바 칸(배지 없음) ─────────────────────────────────
await sleep(1200);
const listCalls = await ev(`window.__calls.filter(c => c[0] === 'agent_sessions_list').length`);
check(listCalls === 0, `부팅은 지난 대화 목록을 읽지 않는다 — 목록이 뜰 때 읽는다 (${listCalls})`);
const shellA = await openShellTab(null, "C:\\src\\proj-wt\\feat-y\\src\\lib");
let g = await glyph();
check(g && g.badge === null && g.opacity === "1", `상태바 칸 — 배지 · 흐림 없음 (${JSON.stringify(g)})`);
check(g?.title === "지난 대화 (Ctrl+Shift+Y)", `말풍선 (${g?.title})`);
await openConvoItem();
check((await ev(`!!${GLYPH}?.querySelector('${CONVO_ICON}')`)) === true, "독 지난 대화 칸 아이콘 = conversations(forum · 말풍선 둘)");
await closeDockNow();
const callsAfterFocus = await ev(`window.__calls.filter(c => c[0] === 'agent_sessions_list').length`);
check(callsAfterFocus === 0, "포커스·폴더가 바뀌어도 디스크를 읽지 않는다");

// ── ② Ctrl+Shift+Y → 목록 ────────────────────────────────────────────────────
await focusPaneBody(shellA);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(500);
let pk = await picker();
console.log("picker:", JSON.stringify(pk));
check(pk !== null && pk.focusIn, "Ctrl+Shift+Y → 목록이 뜨고 거르는 칸에 포커스");
check((await ev(`!!${PICK}.querySelector('${CONVO_ICON}')`)) === true, "목록 머리 아이콘 = conversations(forum)");
// 끝의 "모든 대화" 칩 — 지난 대화 목록은 늘 `scopeChips(…, withAll)` (folder-conversations.ts)
check(JSON.stringify(pk?.chips) === JSON.stringify(["이 워크트리 · 3*", "이 프로젝트 전체 · 10", "모든 대화 · 11"]), `칩 — 이 워크트리 · 3 / 이 프로젝트 전체 · 10 / 모든 대화 · 11 (${pk?.chips})`);
check(pk?.where === "⎇ feat-y · C:/src/proj-wt/feat-y", `오른쪽 ⎇ 브랜치 · 폴더 (${pk?.where})`);
check(pk?.rows.length === 3 && pk.rows[0] === id(20) && pk.sel === 0, `최신순 3줄 · 첫 줄이 골라져 있다 (${pk?.rows.length} · sel ${pk?.sel})`);
check(pk?.keys === "Enter옆에서 이어서 Shift+Enter분기 Ctrl+Enter기록 보기 Tab범위", `바닥 줄 (${pk?.keys})`);
const row0 = JSON.parse(await ev(`(() => { const r = ${PICK}.querySelector('[data-fc-row="${id(20)}"]'); return JSON.stringify({ title: r.querySelector('.title').textContent.trim(), meta: r.querySelector('.cmeta').textContent.replace(/\\s+/g, ' ').trim(), time: r.querySelector('.time')?.textContent.trim() ?? null, acts: [...r.querySelectorAll('[data-convo-acts] [data-act]')].map(b => b.dataset.act), logo: !!r.querySelector('.logo svg, .logo img, .logo span'), agent: r.querySelector('.logo')?.title ?? null }); })()`));
check(row0.title === "Feature Y wiring" && row0.agent === "Claude Code" && row0.meta.includes("1.9M") && (row0.time === "30분 전" || row0.acts.includes("resume")), `줄 — 로고(툴팁 = 에이전트) · 제목 · 토큰 · 상대 시각(고른 줄이면 그 자리에 [⋯][재개]) (${JSON.stringify(row0)})`);
const place = JSON.parse(await ev(`(() => { const p = ${PICK}.getBoundingClientRect(); const c = document.querySelector('[data-tile-canvas]').getBoundingClientRect(); return JSON.stringify({ mid: Math.round(p.left + p.width / 2), cmid: Math.round(c.left + c.width / 2), top: Math.round(p.top - c.top) }); })()`));
check(Math.abs(place.mid - place.cmid) <= 2 && place.top > 0, `팔레트 자리 — 캔버스 가운데 위쪽 (${JSON.stringify(place)})`);
console.log("capture:", await shot("fconv.png"));

// ── ③ Tab 범위 ─────────────────────────────────────────────────────────────
await key("Tab"); await sleep(200);
pk = await picker();
check(pk.scope === "project" && pk.chips[1].endsWith("*") && pk.rows.length === 10 && pk.sel === 0, `Tab → 이 프로젝트 전체(10줄 · 첫 줄) (${pk.scope} · ${pk.rows.length})`);
// Shift+Tab 도 앞으로 돈다(`pickerActionForKey` — Tab 은 Shift 와 무관하게 "scope" · 끝이면 처음으로)
await key("Tab", SHIFT); await sleep(200);
pk = await picker();
check(pk.scope === "all" && pk.chips[2].endsWith("*") && pk.rows.length === 11, `Shift+Tab → 모든 대화(11줄) (${pk.scope} · ${pk.rows.length})`);
await key("Tab"); await sleep(200);
pk = await picker();
check(pk.scope === "here" && pk.rows.length === 3, `Tab 한 번 더 → 끝에서 처음(이 워크트리) (${pk.scope})`);

// ── ④ 거르기 ──────────────────────────────────────────────────────────────
await send("Input.insertText", { text: "tests" }); await sleep(300);
pk = await picker();
check(pk.rows.length === 1 && pk.rows[0] === id(21), `제목 거르기 — "tests" (${pk.rows.length})`);
await send("Input.insertText", { text: " zzz" }); await sleep(300);
pk = await picker();
check(pk.rows.length === 0 && pk.empty === "맞는 대화가 없습니다", `맞는 줄이 없으면 한 줄 (${pk.empty})`);
await ev(`(() => { const i = ${PICK}.querySelector('[data-fc-filter]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(250);
check((await picker()).rows.length === 3, "비우면 다시 3줄");

// ── ⑤ Enter = 지금 타일 옆에 분할 ───────────────────────────────────────────
const s0 = await state();
await key("Enter"); await sleep(900);
const s1 = await state();
const fresh = s1.panes.find((p) => p.id !== shellA);
check(!(await ev(`!!${PICK}`)), "Enter → 목록이 닫힌다");
check(s1.tab === s0.tab && s1.n === s0.n && s1.panes.length === 2 && s1.panes[0].id === shellA && fresh?.autorun === `claude --resume ${id(20)}` && fresh?.cwd === FEAT, `같은 탭 · 지금 타일 옆에 재개 타일 (${JSON.stringify(s1.panes)})`);
check(s1.dir === "row", `넓은 타일이면 옆으로(자동 방향 — 긴 변) (${s1.dir})`);
check(s1.focus === fresh?.id, "포커스가 새 타일로");
const glow = await ev(`document.querySelector('.pane-box[data-pane="${fresh?.id}"]')?.classList.contains('glow-ok') ?? null`);
check(glow === true, `새 타일이 한 번 빛난다 (${glow})`);
check((await ev(`JSON.stringify(window.__launch.at(-1))`)) === JSON.stringify({ agent: "claude", id: id(20), mode: "resume" }), "명세 = resume");
console.log("capture:", await shot("fconv-split.png"));

// ── ⑥ 열린 타일 → 그 타일로만 ───────────────────────────────────────────────
await focusPaneBody(shellA);
await openConvoItem(); await ev(`${GLYPH}.click()`); await sleep(500);
pk = await picker();
const openState = await ev(`${PICK}.querySelector('[data-fc-row="${id(20)}"]')?.dataset.state + '/' + (${PICK}.querySelector('[data-fc-row="${id(20)}"] [data-pill="open"]')?.textContent.trim() ?? '')`);
// 알약 글자는 시작 화면 · 대시보드 · 팔레트와 같은 "열림"(board.convo.open) — 한 사물에 한 단어
check(pk !== null && openState === "open/열림", `상태바 칸 클릭 → 같은 목록 · 방금 연 대화 = 열림 (${openState})`);
const l0 = await ev(`window.__launch.length`);
await key("Enter"); await sleep(600);
const s2 = await state();
check(s2.panes.length === 2 && s2.focus === fresh?.id && (await ev(`window.__launch.length`)) === l0, `열린 타일 Enter → 새로 열지 않고 그 타일로 (${s2.focus})`);

// ── ⑦ Shift+Enter = 분기(옆에) ────────────────────────────────────
await focusPaneBody(shellA);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(500);
await key("ArrowDown"); await sleep(150);
check((await picker()).sel === 1, "↓ → 둘째 줄");
await key("Enter", SHIFT); await sleep(900);
const s3 = await state();
const forked = s3.panes.find((p) => p.autorun === `claude --resume ${id(21)} --fork-session`);
check(s3.panes.length === 3 && !!forked && s3.focus === forked.id && s3.tab === s0.tab, `Shift+Enter → 분기이 같은 탭 옆에 (${s3.panes.length})`);
const splitOfShell = await ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); const find = (n) => n.type === 'leaf' ? null : ((n.a.type === 'leaf' && n.a.pane.id === '${shellA}' && n.b.type === 'leaf' && n.b.pane.id === '${forked?.id}') ? true : (find(n.a) || find(n.b))); return !!find(t.root); })()`);
check(splitOfShell === true, "분기 타일은 **부른 셸 타일**과 짝을 이룬다(그 옆)");

// ── ⑧ Ctrl+Enter = 기록 보기 ───────────────────────────────────────────────
await focusPaneBody(shellA);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(500);
await key("ArrowDown"); await sleep(150);
const l1 = await ev(`window.__launch.length`);
await key("Enter", CTRL); await sleep(700);
const vw = JSON.parse(await ev(`JSON.stringify({ picker: !!${PICK}, id: document.querySelector('[data-convo-viewer]')?.dataset.convoViewer ?? null })`));
check(vw.picker === false && vw.id === id(21) && (await ev(`window.__launch.length`)) === l1, `Ctrl+Enter → 목록이 닫히고 기록 시트 · 재개하지 않는다 (${JSON.stringify(vw)})`);
await key("Escape"); await sleep(300);
check((await ev(`!!document.querySelector('[data-convo-viewer]')`)) === false, "Escape → 시트 닫힘");

// ── ⑨ 밖에서 열림 → 한 번 묻는다 ───────────────────────────────────────────
await ev(`Object.values(window.__convo).flat().find(x => x.title === 'Busy elsewhere').updatedAt = Date.now() - 20000`);
await focusPaneBody(shellA);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(900); // 여는 순간 다시 읽는다
pk = await picker();
check(pk.rows[0] === id(22), `다시 읽어 방금 고쳐진 대화가 맨 위 (${pk.rows[0]})`);
const pill = await ev(`${PICK}.querySelector('[data-fc-row="${id(22)}"] [data-pill="elsewhere"]')?.textContent.trim() ?? null`);
check(pill === "밖에서 열림", `밖에서 열림 알약 (${pill})`);
const l2 = await ev(`window.__launch.length`);
await key("Enter"); await sleep(300);
const conf = await ev(`${PICK}?.querySelector('[data-fc-confirm]')?.textContent.trim() ?? null`);
check(conf === "Aynx 밖에서 열려 있는 대화입니다 — 여기서도 재개하면 두 곳에서 이어 쓰게 됩니다" && (await ev(`window.__launch.length`)) === l2, `Enter → 한 번 묻는다 (${conf})`);
await key("Escape"); await sleep(200);
check((await ev(`!!${PICK} && !${PICK}.querySelector('[data-fc-confirm]')`)) === true, "Escape → 묻기만 거두고 목록은 남는다");
await key("Escape"); await sleep(300);
check((await ev(`!!${PICK}`)) === false, "Escape 한 번 더 → 닫힘");
const backFocus = await ev(`document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null`);
check(backFocus === shellA, `닫으면 키보드는 연 타일로 (${backFocus})`);

// ── ⑩ ⋯ 메뉴 · 팔레트 줄 ──────────────────────────────────────────────────
await ev(`document.querySelector('.pane-box[data-pane="${shellA}"] [data-tile-menu-btn]').click()`); await sleep(400);
// 지난 대화는 묶음 없이 ⋯ 에 바로 선다
const menuRow = await ev(`(() => { const b = document.querySelector('.tilemenu [data-action="folder-conversations"]'); return b ? b.textContent.replace(/\\s+/g, ' ').trim() + '|' + (b.querySelector('[data-menu-hint]')?.textContent.trim() ?? '') : null; })()`);
check(menuRow === "지난 대화Ctrl+Shift+Y|Ctrl+Shift+Y", `⋯ 메뉴에 "지난 대화" + 단축키 글자 (${menuRow})`);
const menuFits = await ev(`(() => { const b = document.querySelector('.tilemenu [data-action="folder-conversations"]'); return b.scrollWidth <= b.clientWidth + 1; })()`);
check(menuFits === true, "메뉴 줄이 잘리지 않는다");
check((await ev(`!!document.querySelector('.tilemenu [data-action="folder-conversations"] ${CONVO_ICON}')`)) === true, "⋯ 메뉴 아이콘 = conversations(forum)");
console.log("capture:", await shot("fconv-menu.png"));
await ev(`document.querySelector('.tilemenu [data-action="folder-conversations"]').click()`); await sleep(500);
const anchor = await ev(`(async () => { const f = await ${fcMod}; return f.folderConversationsAnchor()?.paneId ?? null; })()`);
check((await ev(`!!${PICK}`)) && anchor === shellA && (await picker()).focusIn, `⋯ 메뉴 → 같은 목록 · 그 타일 기준 · 입력칸 포커스 (${anchor})`);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(300);
check((await ev(`!!${PICK}`)) === false, "같은 단축키로 닫힌다(토글)");
// 팔레트 줄
await focusPaneBody(shellA);
await key("KeyP", CTRL | SHIFT, "P"); await sleep(500);
await send("Input.insertText", { text: "지난 대화" }); await sleep(500);
const palRow = await ev(`document.querySelector('.palette [data-row].sel .label')?.textContent.trim() ?? null`);
check(palRow === "지난 대화", `팔레트 명령 줄 (${palRow})`);
await key("Enter"); await sleep(700);
pk = await picker();
check(pk !== null && pk.focusIn && !(await ev(`!!document.querySelector('.palette')`)), `팔레트 Enter → 팔레트가 닫히고 목록 · 입력칸 포커스 (${JSON.stringify(pk?.focusIn)})`);
await key("Escape"); await sleep(300);

// ── ⑪ 빈 상태 ─────────────────────────────────────────────────────────────
const quietShell = await openShellTab("C:\\src\\quiet", null);
g = await glyph();
check(g.badge === null && g.opacity === "1" && g.title === "지난 대화 (Ctrl+Shift+Y)", `대화 0 인 폴더도 칸은 그대로 — 배지 · 흐림 없음 (${JSON.stringify(g)})`);
await focusPaneBody(quietShell);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(600);
pk = await picker();
check(JSON.stringify(pk.chips) === JSON.stringify(["이 워크트리 · 0*", "모든 대화 · 11"]) && pk.empty === "이 워크트리에서 나눈 대화가 아직 없습니다" && (await ev(`${PICK}.querySelectorAll('[data-fc-empty] svg').length === 1 && !${PICK}.querySelector('[data-fc-empty] button')`)), `폴더 하나뿐인 프로젝트의 빈 상태 — 칩 둘(이 워크트리 · 모든 대화) · 가운데 아이콘 · 글만 (${pk.chips} · ${pk.empty})`);
await key("Escape"); await sleep(300);
const emptyShell = await openShellTab(null, "C:/src/proj-wt/empty");
await focusPaneBody(emptyShell);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(600);
pk = await picker();
const emptyBtns = await ev(`${PICK}.querySelectorAll('[data-fc-empty] button').length`);
check(pk.empty === "이 워크트리에서 나눈 대화가 아직 없습니다" && emptyBtns === 0 && pk.chips[1] === "이 프로젝트 전체 · 10", `빈 워크트리 — 아이콘 · 글만(단추 없음) · 다른 범위는 칩 (${pk.empty} · ${pk.chips})`);
console.log("capture:", await shot("fconv-empty.png"));
await key("Tab"); await sleep(300);
pk = await picker();
check(pk.scope === "project" && pk.rows.length === 10 && pk.focusIn, `Tab → 이 프로젝트 전체 · 입력칸 포커스 그대로 (${pk.rows.length})`);
await key("Escape"); await sleep(300);

// ── ⑫ 폴더 없는 타일 → 탭의 프로젝트 폴더 · 빈 탭 → 모든 대화 ──────────────────────
await focusPaneBody(shellA);
await ev(`(async () => { const w = await ${tabsMod}; const s = await ${sessMod}; const t = w.activeTab(); const lf = s.newLocalFsPane ? s.newLocalFsPane() : null; if (lf) { w.openPaneInTab(t.id, lf); } })()`); await sleep(700);
const sLf = await state();
const lfPane = sLf.panes.find((p) => p.kind === "localfs");
check(!!lfPane && sLf.focus === lfPane.id, `준비: 같은 탭의 파일 타일에 포커스 (${sLf.focus})`);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(500);
pk = await picker();
check(pk.source === "tab" && pk.chips[0] === "이 워크트리 · 3*" && pk.where?.includes("feat-y"), `폴더 없는 타일 → 그 탭의 프로젝트 폴더(feat-y) (${pk.source} · ${pk.chips})`);
await key("Escape"); await sleep(300);
await ev(`(async () => { const w = await ${tabsMod}; const s = await ${sessMod}; w.openTab(s.newTab()); })()`); await sleep(500);
await key("KeyY", CTRL | SHIFT, "Y"); await sleep(500);
pk = await picker();
check(pk.source === "none" && JSON.stringify(pk.chips) === JSON.stringify(["모든 대화 · 11*"]) && pk.where === null, `빈 탭 → 모든 대화 하나 (${pk.chips})`);
await key("Escape"); await sleep(300);

// ── ⑬ 시작 화면 — 대화 0 · 새 워크트리도 선다 ────────────────────────────────
// 프로젝트 · 워크트리 열기는 이 워크스페이스에 그 폴더의 타일이 이미 있으면 그 타일로 간다(`projectOpenPlan` — 새로 열지 않는다).
// 위에서 연 셸 탭(feat-y · quiet · empty)을 걷어 시작 화면이 서는 길을 본다
const closeAllTabs = async () => { await ev(`(async () => { const w = await ${tabsMod}; for (const t of [...w.currentWorkspaceTabs()]) w.closeTab(t.id); })()`); await sleep(500); };
await closeAllTabs();
await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; await m.openProjectInNewTab(l.projects().find(p => p.id === 'P3')); })()`); await sleep(1000);
let st = await state();
check(st.panes.length === 1 && st.panes[0].kind === "start" && st.panes[0].start?.projectId === "P3", `대화 0 인 프로젝트도 시작 화면 (${st.panes[0]?.kind})`);
const pe = JSON.parse(await ev(`JSON.stringify({ empty: ${PS}.querySelector('[data-start-empty]')?.textContent.trim() ?? null, btn: !!${PS}.querySelector('[data-start-show-project]'), chips: ${PS}.querySelectorAll('[data-scope-chip]').length, focus: document.activeElement?.dataset?.startAction ?? null })`));
check(pe.empty === "이 워크트리에서 나눈 대화가 아직 없습니다" && !pe.btn && pe.chips === 2 && pe.focus === "shell", `빈 상태 · 칩 둘(이 워크트리 · 모든 대화) · 단추 없음 · 키보드는 기본 셸 단추 (${JSON.stringify(pe)})`);
await key("Enter"); await sleep(700);
st = await state();
check(st.panes[0].kind === "local" && st.panes[0].cwd === "C:\\src\\quiet" && st.panes[0].autorun === null, `Enter → 곧장 셸 (${JSON.stringify(st.panes[0])})`);
// 빈 워크트리(aynx/empty) — 칩 둘 · 이 프로젝트 전체 보기
await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; const p = l.projects().find(p => p.id === 'P1'); await m.openProjectWorktree(p, { path: 'C:/src/proj-wt/empty', branch: 'empty', head: 'c3', bare: false, detached: false }); })()`); await sleep(1000);
st = await state();
check(st.panes[0].kind === "start" && st.title === "aynx · empty", `워크트리 열기 → 시작 화면 (${st.title})`);
const pe2 = JSON.parse(await ev(`JSON.stringify({ empty: ${PS}.querySelector('[data-start-empty]')?.textContent.trim() ?? null, btn: ${PS}.querySelector('[data-start-show-project]')?.textContent.trim() ?? null, chips: [...${PS}.querySelectorAll('[data-scope-chip]')].map(c => c.textContent.trim() + (c.classList.contains('on') ? '*' : '')), keys: ${PS}.querySelector('[data-start-keys]').textContent.replace(/\\s+/g, ' ').trim(), focus: document.activeElement?.dataset?.startAction ?? null })`));
console.log("pstart empty:", JSON.stringify(pe2));
check(pe2.btn === null && pe2.empty === "이 워크트리에서 나눈 대화가 아직 없습니다" && (await ev(`${PS}.querySelectorAll('[data-start-empty] svg').length`)) === 1 && JSON.stringify(pe2.chips) === JSON.stringify(["이 워크트리 · 0*", "이 프로젝트 전체 · 10", "모든 대화 · 11"]) && pe2.focus === "shell", `빈 워크트리 — 칩 셋 · 가운데 아이콘 · 글만(단추 없음) · 키보드는 셸 (${JSON.stringify(pe2)})`);
// R(시작 명령 단추)은 2026-09-28 에 걷혔다(project-start.ts — 시작 명령이 에이전트 선택으로)
check(pe2.keys === "Tab 범위 S C X 새로 시작", `바닥 줄에 Tab 범위 (${pe2.keys})`);
console.log("capture:", await shot("pstart-empty.png"));
await key("Tab"); await sleep(300);
const pe3 = JSON.parse(await ev(`JSON.stringify({ rows: ${PS}.querySelectorAll('[data-start-row]').length, on: ${PS}.querySelector('[data-scope-chip].on')?.dataset.scopeChip ?? null, more: ${PS}.querySelector('[data-start-more]')?.textContent.trim() ?? null })`));
check(pe3.on === "project" && pe3.rows === 5 && pe3.more === "5개 더 보기", `Tab → 이 프로젝트 전체(5줄 + 더 보기) (${JSON.stringify(pe3)})`);
await key("Tab"); await sleep(300);
check((await ev(`${PS}.querySelector('[data-scope-chip].on')?.dataset.scopeChip`)) === "all", "Tab 한 번 더 → 모든 대화");
await key("Tab"); await sleep(300);
check((await ev(`${PS}.querySelector('[data-scope-chip].on')?.dataset.scopeChip`)) === "here", "Tab 한 번 더 → 끝에서 처음(이 워크트리)");
// 대화가 있는 워크트리 — 칩이 서도 예전처럼 첫 줄이 골라져 있다
await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; const p = l.projects().find(p => p.id === 'P1'); await m.openProjectWorktree(p, { path: '${FEAT}', branch: 'feat-y', head: 'b2', bare: false, detached: false }); })()`); await sleep(1000);
const pf = JSON.parse(await ev(`JSON.stringify({ chips: [...${PS}.querySelectorAll('[data-scope-chip]')].map(c => c.textContent.trim() + (c.classList.contains('on') ? '*' : '')), sel: ${PS}.querySelector('[data-start-row].selected')?.dataset.startRow ?? null })`));
check(JSON.stringify(pf.chips) === JSON.stringify(["이 워크트리 · 3*", "이 프로젝트 전체 · 10", "모든 대화 · 11"]) && pf.sel === id(20), `대화가 있는 워크트리 — 칩 셋 · 사용 중 아닌 첫 줄 (${JSON.stringify(pf)})`);
// 새 워크트리 — 만들자마자 시작 화면
await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; await m.openProjectInNewWorktree(l.projects().find(p => p.id === 'P1'), 'brand-new'); })()`); await sleep(1200);
st = await state();
check(st.panes[0].kind === "start" && st.panes[0].start?.folder === "C:/src/proj-wt/brand-new" && st.title === "aynx · brand-new", `새 워크트리 → 시작 화면 (${JSON.stringify(st.panes[0])})`);

// ── ⑭ 저장 짐 — 대화 제목 없음 ───────────────────────────────────────────────
await sleep(2500);
const saved = await ev(`(() => { const c = window.__calls.filter(c => c[0] === 'workspaces_apply' && c[1]?.mutation?.op === 'putTabs').at(-1); return c ? JSON.stringify(c[1]) : null; })()`);
check(typeof saved === "string" && !/Feature Y|Busy elsewhere|Fix the flaky|Conversation \d|Scratch question/.test(saved), `workspaces.json 에 대화 제목 없음 (${saved ? saved.length + " B" : "저장 없음"})`);

// ── Ⓐ 채팅으로 열기 — 설정 [ai] chat_tile 끔/켬 ─────────────────────────────────
// 같은 대화를 채팅 모양으로(fork 아님) · 서버 open 이 먼저 · 거절이면 잎 없음(docs/log/2026-11-28-chat-tile-stage2-contract.md 5-3 · 5-4)
const ALT = 1;
const setMod = importApp("lib/settings.svelte.ts");
const chatPanes =async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; ${WALK} return JSON.stringify(w.currentWorkspaceTabs().flatMap(t => walk(t.root, [])).filter(p => p.kind === 'chat').map(p => ({ id: p.id, chat: p.chat }))); })()`));
const focusOf = async () => ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); return t ? w.paneOf(t) : null; })()`);
const BTNS = (sel) => `JSON.stringify([...${sel}].map(b => ({ act: b.dataset.act, cls: [...b.classList].filter(c => !/^s(velte)?-/.test(c)).join(' '), disabled: b.disabled, title: b.title, aria: b.getAttribute('aria-label'), text: b.textContent.trim(), shown: b.innerText.trim(), icon: !!b.querySelector('svg'), fits: b.scrollWidth <= b.clientWidth + 1 })))`;
const acts = async (rid) => JSON.parse(await ev(`(() => { const r = ${PICK}?.querySelector('[data-fc-row="${rid}"]'); return r ? ${BTNS(`r.querySelectorAll('[data-convo-acts] [data-act]')`)} : 'null'; })()`));
const selectRow = async (rid) => { await ev(`${PICK}.querySelector('[data-fc-row="${rid}"] .main').click()`); await sleep(200); };
const openPicker = async (pane) => { await focusPaneBody(pane); await key("KeyY", CTRL | SHIFT, "Y"); await sleep(900); };
const setChat = async (on) => { await ev(`(async () => { const s = await ${setMod}; s.setChatTile(${on}); })()`); await sleep(200); };
const toasts = async () => JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.toasts .toast')].map(t => t.textContent.replace(/\\s+/g, ' ').trim()))`));
const opens = async () => JSON.parse(await ev(`JSON.stringify(window.__ctOpen)`));
// 줄 셋을 더 둔다 — 23 경로 없음 · 24 일반 대화 · 22 는 밖에서 열리지 않게 되돌린다
await ev(`(() => { const L = window.__convo[${JSON.stringify(FEAT.toLowerCase())}]; const b = L.find(x => x.id === '${id(21)}'); L.find(x => x.id === '${id(22)}').updatedAt = Date.now() - 50 * 3600_000; L.push({ ...b, id: '${id(23)}', title: 'Gone folder', updatedAt: b.updatedAt - 60_000, cwdExists: false }, { ...b, id: '${id(24)}', title: 'Side chat convo', updatedAt: b.updatedAt - 120_000 }); })()`);
const shellC = await openShellTab(null, "C:\\src\\proj-wt\\feat-y\\src");
const tabC = (await state()).tab;

// A1 끔 → 오늘 그대로
await setChat(false);
await openPicker(shellC);
let a = await acts(id(20));
check(JSON.stringify(a?.map((b) => b.act)) === JSON.stringify(["more", "resume"]) && a[1].cls === "btn btn-primary btn-sm" && a[1].text === "재개", `A1 끔 → 고른 줄 단추 [⋯][재개] 그대로 (${JSON.stringify(a?.map((b) => b.act + ":" + b.cls))})`);
pk = await picker();
check(pk.keys === "Enter옆에서 이어서 Shift+Enter분기 Ctrl+Enter기록 보기 Tab범위" && !(await ev(`!!${PICK}.querySelector('[data-fc-chat]')`)), `A1 끔 → 바닥 줄 그대로 (${pk.keys})`);
await key("Enter", ALT); await sleep(400);
check((await opens()).length === 0 && (await ev(`!!${PICK}`)) === true, "A1 끔 → Alt+Enter 는 아무것도 하지 않는다");
await key("Escape"); await sleep(300);

// A2 켬 → [⋯][터미널][채팅] 아이콘 단추 — 이름은 aria-label · 말풍선
await setChat(true);
await openPicker(shellC);
a = await acts(id(20));
check(JSON.stringify(a?.map((b) => b.act)) === JSON.stringify(["more", "resume", "resume-chat"]), `A2 켬 → 단추 셋 (${JSON.stringify(a?.map((b) => b.act))})`);
// 단추 글자는 목록 폭을 따른다(440px 아래면 아이콘만) — 지금 폭을 재서 그쪽을 본다
const fcW = await ev(`(() => { const l = ${PICK}.querySelector('.rows'); const cs = getComputedStyle(l); return Math.round(l.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); })()`);
const fcWide = fcW >= 440;
console.log(`A2 상태줄 목록 폭 ${fcW}px → ${fcWide ? "아이콘 + 글자" : "아이콘만"}`);
check(a?.[1].cls === "btn btn-primary btn-sm open" && a[2].cls === "btn btn-secondary btn-sm open" && a[1].icon && a[2].icon && (fcWide ? a[1].shown === "터미널" && a[2].shown === "채팅" : a[1].shown === "" && a[2].shown === ""), `A2 터미널 = 강조색 · 채팅 = 테두리 · 글자는 폭(${fcW}px)대로 (${a?.[1].cls} | ${a?.[2].cls} | ${JSON.stringify(a?.map((b) => b.shown))})`);
check(a?.[1].aria === "터미널 (Enter)" && a[2].aria === "채팅 (Alt+Enter)" && a[1].title === a[1].aria && a[2].title === a[2].aria && !a[1].disabled && !a[2].disabled && a.every((b) => b.fits), `A2 aria-label · 말풍선 · 잘림 없음 (${a?.map((b) => b.aria + "|" + b.title)})`);
const box = JSON.parse(await ev(`JSON.stringify([...${PICK}.querySelectorAll('[data-fc-row="${id(20)}"] [data-convo-acts] [data-act]')].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.top)]; }))`));
check(box.length === 3 && box.every((x) => x[1] === box[0][1] && x[2] === box[0][2] && (fcWide || x[0] === box[0][0])), `A2 [⋯][터미널][채팅] 같은 높이 · 한 줄(아이콘만이면 같은 폭) (${JSON.stringify(box)})`);
pk = await picker();
check(pk.keys === "Enter옆에서 이어서 Alt+Enter채팅 Shift+Enter분기 Ctrl+Enter기록 보기 Tab범위", `A2 바닥 줄에 Alt+Enter (${pk.keys})`);
console.log("capture:", await shot("fconv-chat.png"));
// 좁은 창 — 줄 안에 단추가 다 들어간다
await send("Emulation.setDeviceMetricsOverride", { width: 640, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(600);
const narrow = JSON.parse(await ev(`(() => { const p = ${PICK}.getBoundingClientRect(); const r = ${PICK}.querySelector('[data-fc-row="${id(20)}"]').getBoundingClientRect(); const bs = [...${PICK}.querySelectorAll('[data-fc-row="${id(20)}"] [data-convo-acts] [data-act]')].map(b => { const x = b.getBoundingClientRect(); return { l: Math.round(x.left), r: Math.round(x.right), fits: b.scrollWidth <= b.clientWidth + 1 }; }); return JSON.stringify({ pr: Math.round(p.right), rr: Math.round(r.right), bs }); })()`));
check(narrow.bs.length === 3 && narrow.bs.every((b) => b.fits && b.r <= narrow.rr + 1 && b.r <= narrow.pr), `A2 좁은 창(640) — 단추가 줄 · 목록 안 · 글자 안 잘림 (${JSON.stringify(narrow)})`);
console.log("capture:", await shot("fconv-chat-narrow.png"));
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);

// A3 [채팅으로 열기] → chat_tile_open{resume} 이 잎보다 먼저 · 옆에 채팅 잎
const launches0 = await ev(`window.__launch.length`);
await ev(`window.__ctHold = true`);
await ev(`${PICK}.querySelector('[data-fc-row="${id(20)}"] [data-act="resume-chat"]').click()`); await sleep(500);
let o = await opens();
check(o.length === 1 && JSON.stringify(o[0].args.mode) === JSON.stringify({ kind: "resume", conv: id(20) }) && o[0].args.cli === "claude" && o[0].args.model === "claude-opus-5" && o[0].args.permMode === null && o[0].args.chat.startsWith("ct-"), `A3 chat_tile_open{mode:resume · conv} · 그 대화의 모델 · 권한은 CLI 설정 (${JSON.stringify(o[0]?.args)})`);
check((await chatPanes()).length === 0, "A3 서버 답 전에는 잎이 없다");
await ev(`window.__ctRelease()`); await sleep(1200);
let cp = await chatPanes();
let s4 = await state();
check(cp.length === 1 && cp[0].chat.conv === id(20) && cp[0].chat.cwd === FEAT && cp[0].chat.chatId === o[0].args.chat && cp[0].chat.cli === "claude", `A3 kind:"chat" 잎 · conv = 그 id · cwd = 스냅숏 cwd (${JSON.stringify(cp[0]?.chat)})`);
check(s4.tab === tabC && s4.panes.length === 2 && s4.focus === cp[0]?.id && (await ev(`window.__launch.length`)) === launches0, `A3 같은 탭 셸 옆 · 포커스 · 터미널 명세를 묻지 않는다 (${s4.panes.length} · ${s4.focus})`);
await openPicker(shellC);
a = await acts(id(20));
const pill20 = await ev(`${PICK}.querySelector('[data-fc-row="${id(20)}"] [data-pill="open"]')?.textContent.trim() ?? null`);
check(pill20 === "열림" && JSON.stringify(a?.map((b) => b.act)) === JSON.stringify(["more", "goto"]), `A3 줄 = 열림 + [타일로 가기] (${pill20} · ${JSON.stringify(a?.map((b) => b.act))})`);
const goB = a?.find((b) => b.act === "goto");
check(!!goB && goB.cls === "btn btn-primary btn-sm open" && goB.icon && goB.shown === (fcWide ? "타일로 가기" : "") && goB.aria === "타일로 가기 (Enter)" && goB.title === goB.aria, `A3 [타일로 가기] = 강조색 · aria-label · 말풍선 (${JSON.stringify(goB)})`);
const goBox = JSON.parse(await ev(`JSON.stringify([...${PICK}.querySelectorAll('[data-fc-row="${id(20)}"] [data-convo-acts] [data-act]')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.top)]; }))`));
check(goBox.length === 2 && goBox[0][1] === goBox[1][1] && goBox[0][2] === goBox[1][2], `A3 [⋯] [가기] 같은 높이 · 한 줄 (${JSON.stringify(goBox)})`);
await ev(`${PICK}.querySelector('[data-fc-row="${id(20)}"] [data-act="goto"]').click()`); await sleep(500);
check((await focusOf()) === cp[0]?.id && (await opens()).length === 1 && (await chatPanes()).length === 1, "A3 [타일로 가기] → 그 채팅 잎에 포커스 · 새로 열지 않는다");

// A4 Alt+Enter 도 같다
await openPicker(shellC);
await selectRow(id(21));
await key("Enter", ALT); await sleep(1200);
o = await opens();
cp = await chatPanes();
check(o.length === 2 && o[1].args.mode.conv === id(21) && cp.length === 2 && cp.some((p) => p.chat.conv === id(21)) && !(await ev(`!!${PICK}`)), `A4 Alt+Enter → 채팅 잎 (${o.length} · ${cp.length})`);

// A5 거절 → 알림 하나 · 잎 없음 · 장부 다시 읽기
await openPicker(shellC);
await selectRow(id(22));
const reads0 = await ev(`window.__linksReads`);
const toasts0 = (await toasts()).length;
const refuse = "[conversation-in-side-chat] this conversation is held by a side chat";
const ctText = importApp("chat-tile/chat-tile-text.ts");
const want = await ev(`(async () => (await ${ctText}).chatTileErrorText(new Error(${JSON.stringify(refuse)})))()`);
await ev(`window.__ctFail = ${JSON.stringify(refuse)}`);
await ev(`${PICK}.querySelector('[data-fc-row="${id(22)}"] [data-act="resume-chat"]').click()`); await sleep(900);
const ts = await toasts();
check((await opens()).length === 3 && (await chatPanes()).length === 2, `A5 거절 → 잎 수 그대로 (${(await chatPanes()).length})`);
check(ts.length === toasts0 + 1 && typeof want === "string" && ts.at(-1)?.includes(want), `A5 알림 하나 = chatTileErrorText (${JSON.stringify(ts.at(-1))} · ${want})`);
check((await ev(`window.__linksReads`)) > reads0, `A5 agent_conversation_links 다시 읽음 (${reads0} → ${await ev(`window.__linksReads`)})`);

// A6 밖에서 열림 → [채팅으로 열기] 흐림 · Enter 는 오늘의 한 번 묻기
await ev(`window.__convo[${JSON.stringify(FEAT.toLowerCase())}].find(x => x.id === '${id(22)}').updatedAt = Date.now() - 20000`);
await openPicker(shellC);
await selectRow(id(22));
a = await acts(id(22));
check(a?.[1].act === "resume" && !a[1].disabled && a[2].act === "resume-chat" && a[2].disabled && a[2].title === "Aynx 밖에서 열려 있는 대화는 채팅으로 열 수 없습니다" && a[2].aria === "채팅 (Alt+Enter)", `A6 밖에서 열림 → 채팅 흐림 · 툴팁 (${JSON.stringify(a?.[2])})`);
await key("Enter"); await sleep(300);
check((await ev(`!!${PICK}?.querySelector('[data-fc-confirm]')`)) === true && (await opens()).length === 3, "A6 Enter → 한 번 묻는다(터미널)");
await key("Escape"); await sleep(200);
await key("Enter", ALT); await sleep(300);
check((await opens()).length === 3, "A6 Alt+Enter → 아무것도 안 함");

// A7 경로 없음 → 둘 다 흐림
await selectRow(id(23));
a = await acts(id(23));
check(a?.[1].disabled && a[2].disabled && a[2].title === "시작한 폴더가 없습니다" && (await ev(`!!${PICK}.querySelector('[data-fc-row="${id(23)}"] [data-pill="missing"]')`)), `A7 경로 없음 → 둘 다 흐림 (${JSON.stringify(a?.map((b) => b.disabled))})`);

await key("Escape"); await sleep(300);

// A9 기록 보기 시트 머리 [분기][터미널][채팅] — 줄과 같은 아이콘 단추(시트에는 Enter 가 없어 이름에 키 없음)
await ev(`window.__convo[${JSON.stringify(FEAT.toLowerCase())}].find(x => x.id === '${id(22)}').updatedAt = Date.now() - 50 * 3600_000`);
await openPicker(shellC);
await selectRow(id(22));
await key("Enter", CTRL); await sleep(800);
const va = JSON.parse(await ev(`${BTNS(`document.querySelectorAll('[data-viewer-acts] [data-act]')`)}`));
check(JSON.stringify(va.filter((b) => b.act !== "delete").map((b) => b.act)) === JSON.stringify(["fork", "resume", "resume-chat"]) && va.filter((b) => b.act !== "delete").every((b) => b.cls.startsWith(b.act === "resume" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm") && !b.disabled), `A9 시트 머리 단추 셋 · 터미널만 강조색 (${JSON.stringify(va.map((b) => b.act + ":" + b.cls))})`);
const vIco = va.filter((b) => b.act === "resume" || b.act === "resume-chat");
const VHEAD_W = `(() => { const h = document.querySelector('[data-convo-viewer] .head'); const cs = getComputedStyle(h); return Math.round(h.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); })()`;
const vW = await ev(VHEAD_W);
console.log(`A9 기록 보기 머리 폭 ${vW}px`);
check(vIco.length === 2 && vIco.every((b) => b.cls.endsWith("btn-sm open") && b.icon && b.shown === (vW >= 440 ? b.aria : "")) && vIco[0].aria === "터미널" && vIco[0].title === "터미널" && vIco[1].aria === "채팅" && vIco[1].title === "채팅" && va.find((b) => b.act === "fork")?.text === "분기", `A9 시트의 터미널 · 채팅 = 아이콘 단추 · 이름 (${JSON.stringify(vIco)})`);
console.log("capture:", await shot("fconv-viewer-chat.png"));
// 좁은 창 — 기록 보기 머리도 아이콘만(강조색 · 이름 유지)
await send("Emulation.setDeviceMetricsOverride", { width: 440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(600);
const vWn = await ev(VHEAD_W);
const van = JSON.parse(await ev(`${BTNS(`document.querySelectorAll('[data-viewer-acts] [data-act]')`)}`)).filter((b) => b.act === "resume" || b.act === "resume-chat");
console.log("capture:", await shot("fconv-viewer-narrow.png"));
check(vWn < 440 && van.length === 2 && van.every((b) => b.shown === "" && b.icon) && van[0].cls.startsWith("btn btn-primary") && van[0].aria === "터미널" && van[1].aria === "채팅", `A9 좁은 기록 보기(${vWn}px) = 아이콘만 · 터미널 강조색 · aria-label (${JSON.stringify(van.map((b) => [b.cls, b.shown]))})`);
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);
await ev(`document.querySelector('[data-viewer-acts] [data-act="resume-chat"]').click()`); await sleep(1200);
o = await opens();
cp = await chatPanes();
check(o.length === 4 && JSON.stringify(o[3].args.mode) === JSON.stringify({ kind: "resume", conv: id(22) }) && cp.length === 3 && !(await ev(`!!document.querySelector('[data-convo-viewer]')`)), `A9 시트의 채팅 → 같은 호출 · 시트 닫힘 · 잎 (${o.length} · ${cp.length})`);
// A10 설정의 모양 = 채팅 → Enter · 더블클릭 · 분기가 채팅으로, Alt+Enter 가 터미널로
const setForm = async (form) => { await ev(`(async () => { const s = await ${setMod}; s.setAiLaunchForm('${form}'); })()`); await sleep(200); };
await setForm("chat");
await openPicker(shellC);
await selectRow(id(24));
a = await acts(id(24));
pk = await picker();
check(a?.[1].cls === "btn btn-secondary btn-sm open" && a[2].cls === "btn btn-primary btn-sm open" && a[1].aria === "터미널 (Alt+Enter)" && a[2].aria === "채팅 (Enter)" && pk.keys.includes("Alt+Enter터미널"), `A10 기본 채팅 → 강조색 · 키 이름이 채팅 쪽으로 (${JSON.stringify(a?.map((b) => b.aria + ":" + b.cls))} · ${pk.keys})`);
console.log("capture:", await shot("fconv-form-chat.png"));
const launches10 = await ev(`window.__launch.length`);
await key("Enter", SHIFT); await sleep(1200);
o = await opens();
cp = await chatPanes();
check(o.length === 5 && JSON.stringify(o[4].args.mode) === JSON.stringify({ kind: "fork", from: id(24), cwd: null }) && cp.some((p) => p.chat.forkFrom === id(24)) && (await ev(`window.__launch.length`)) === launches10, `A10 Shift+Enter 분기 → 채팅 타일 · 터미널 명세 없음 (${JSON.stringify(o[4]?.args.mode)})`);
await openPicker(shellC);
await selectRow(id(24));
await key("Enter", ALT); await sleep(1200);
check((await opens()).length === 5 && JSON.stringify(await ev(`window.__launch.at(-1)`)) === JSON.stringify({ agent: "claude", id: id(24), mode: "resume" }), `A10 Alt+Enter → 터미널 재개 (${JSON.stringify(await ev(`window.__launch.at(-1)`))})`);
await ev(`(() => { const L = window.__convo[${JSON.stringify(FEAT.toLowerCase())}]; const b = L.find(x => x.id === '${id(24)}'); L.push({ ...b, id: '${id(25)}', title: 'Enter convo', updatedAt: b.updatedAt - 60_000 }); })()`);
await openPicker(shellC);
await selectRow(id(25));
await key("Enter"); await sleep(1200);
o = await opens();
check(o.length === 6 && JSON.stringify(o[5].args.mode) === JSON.stringify({ kind: "resume", conv: id(25) }) && (await chatPanes()).some((p) => p.chat.conv === id(25)), `A10 Enter → 채팅으로 재개 (${JSON.stringify(o[5]?.args.mode)})`);
await setForm("terminal");
// 아래 Ⓑ 는 목록 줄 수를 센다 — 장면용 대화를 걷는다
await ev(`(() => { const L = window.__convo[${JSON.stringify(FEAT.toLowerCase())}]; L.splice(L.findIndex(x => x.id === '${id(25)}'), 1); })()`);
// ── Ⓑ 이전 대화 더 보기 — 칩은 불러온 수 · 끝 줄 · 찾기 결과가 0 이면 단추 없이 큰 상한으로 이어 읽기 ──
await ev(`window.__older = [40, 41].map((i) => window.__S(i, ${JSON.stringify(FEAT)}, (200 + i) * 3600_000, { branch: 'feat-y', title: 'Old thread ' + i }))`);
const olderRow = async () => JSON.parse((await ev(`(() => { const o = ${PICK}?.querySelector('[data-fc-older]'); return JSON.stringify(o ? { n: o.dataset.fcOlder, sel: o.dataset.sel, text: o.textContent.replace(/\\s+/g, ' ').trim() } : null); })()`)) ?? "null");
const bigReads = () => ev(`window.__calls.filter(c => c[0] === 'agent_sessions_list' && c[1].limitPerCwd === 500).length`);
// 시작 화면 — 불러온 것을 다 펼친 자리(5줄 · [N개 더 보기] 없음)에 같은 [이전 대화 더 보기]
const startOlder = async () => {
  await ev(`(async () => { const w = await ${tabsMod}; const s = await ${sessMod}; w.openInNewTab(s.newProjectStartPane('P1', ${JSON.stringify(FEAT)}), 'older-start'); })()`); await sleep(900);
  const out = JSON.parse(await ev(`JSON.stringify({ rows: ${PS}.querySelectorAll('[data-start-row]').length, more: !!${PS}.querySelector('[data-start-more]'), older: ${PS}.querySelector('[data-start-older]')?.textContent.trim() ?? null })`));
  return out;
};
const closeStart = async () => { await ev(`(async () => { const w = await ${tabsMod}; const t = w.currentWorkspaceTabs().filter(t => t.title === 'older-start'); if (t.length === 1) w.closeTab(t[0].id); })()`); await sleep(400); };
let so = await startOlder();
check(so.rows === 5 && !so.more && so.older === "이전 대화 더 보기", `B0 시작 화면 — 다 보인 목록 끝에 [이전 대화 더 보기] (${JSON.stringify(so)})`);
console.log("capture:", await shot("pstart-older.png"));
await closeStart();
await openPicker(shellC);
pk = await picker();
const r0 = pk.rows.length;
let ol = await olderRow();
check(pk.scope === "here" && pk.chips[0] === `이 워크트리 · ${r0}*` && ol?.n === "2" && ol.text === "이전 대화 더 보기" && ol.sel === "false", `B1 칩 = 불러온 수(${r0}) · 끝 줄 [이전 대화 더 보기](수 없음) (${pk.chips[0]} · ${JSON.stringify(ol)})`);
console.log("capture:", await shot("fconv-older.png"));
await send("Input.insertText", { text: "Old thread" }); await sleep(900);
pk = await picker();
check((await bigReads()) === 1 && pk.rows.length === 2 && pk.rows.includes(id(40)) && (await olderRow()) === null && pk.empty === null, `B2 찾기 — 불러온 것에 없으면 단추 없이 큰 상한으로 한 번 이어 읽고 같은 글자로 두 줄 (${pk.rows.length})`);
console.log("capture:", await shot("fconv-older-search.png"));
await send("Input.insertText", { text: " zzz" }); await sleep(400);
pk = await picker();
check(pk.empty === "맞는 대화가 없습니다" && (await ev(`${PICK}.querySelector('[data-fc-empty] svg') !== null && !${PICK}.querySelector('[data-fc-empty] button')`)), `B3 다 읽은 뒤에도 없으면 아이콘 · 글만 · 다시 읽지 않음 (${pk.empty} · ${await bigReads()})`);
check((await bigReads()) === 1, "B3 큰 상한 읽기는 한 번뿐");
await key("Escape"); await sleep(300);
await openPicker(shellC);
pk = await picker();
check(pk.chips[0] === `이 워크트리 · ${r0 + 2}*` && pk.rows.length === r0 + 2 && (await olderRow()) === null && (await bigReads()) === 2, `B4 다시 열어도 큰 상한으로 읽는다(창이 사는 동안) (${pk.chips[0]} · ${pk.rows.length})`);
await key("Escape"); await sleep(300);
so = await startOlder();
check(so.rows === 5 && so.more && !so.older, `B5 읽은 뒤의 새 시작 화면 — 늘어난 7줄은 [2개 더 보기] 로 · 이전 대화 단추 걷힘 (${JSON.stringify(so)})`);
await closeStart();

// 끝 — 만든 탭을 걷고 빈 탭 하나
await closeAllTabs();
await ev(`(async () => { const w = await ${tabsMod}; const s = await ${sessMod}; w.openTab(s.newTab()); })()`); await sleep(300);

console.log(errors.length ? "exceptions:\n  " + errors.join("\n  ") : "no exceptions");
check(errors.length === 0, `예외 0 (${errors.length})`);
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
ws.close();
process.exit(failed === 0 ? 0 : 1);
