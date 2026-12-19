// Headless harness: **프로젝트 시작 화면** + 재개가 갈 자리 (docs/log/2026-09-26-project-start-screen.md).
// 스텁은 `convo-harness.mjs` 의 사본을 줄인 것 — 프로젝트 · 워크트리 · `agent_sessions_list` · `agent_session_launch_spec`.
//
//   npx vite --port 1436 --strictPort
//   "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new \
//     --remote-debugging-port=9252 --user-data-dir=%TEMP%/edge-aynx-pstart \
//     --window-size=1200,900 http://localhost:1436/
//   PAGE_PORT=1436 node scripts/dev/project-start-harness.mjs outdir 9252
//
// 심어 두는 것: 로컬 프로젝트 셋(aynx — 주 폴더 대화 7 · 워크트리 feat-y 대화 2 / quiet — 대화 0 / infra) + 원격 하나(api).
//
// 보는 것: ① 대화가 있는 프로젝트를 열면 새 탭의 첫 타일 = 시작 화면(머리 · 새로 시작 S C X + 기본 단추 · 5줄 + 더 보기 · 첫 줄 선택 ·
// 바닥 줄) ② 대화 0 → 그래도 시작 화면(2026-09-27 — Enter = 기본 셸) · 원격 → 시작 화면(2026-09-27) ③ 키 — ↑↓ · Enter = 재개 · Shift+Enter = 분기 ·
// S C X R — 전부 **그 자리에서** 갈아 끼움(탭 수 · 탭 제목 그대로) ④ 분할 안의 시작 화면도 그 칸만 바뀐다 ⑤ 열림 줄 →
// 그 타일(화면은 남는다) ⑥ 더 보기 · 0 이 되어도 화면 유지 ⑦ 재개가 갈 자리 1–4 ⑨ 저장 — 주소만,
// 제목 없음 ⑩ 예외 0 ⑪ 기록 보기 — 시작 화면 V · 줄 단추 · 머리의 재개 · 이전 더 보기 · Escape/포커스 · 팔레트 Ctrl+Enter.
// 팔레트의 밖에서 열린 대화 Enter = 기록 시트(시트의 [재개]가 한 번 묻는다). 대시보드 "지난 대화" 줄은 4dda594 에 빠져
// 그 판(대시보드 V · 대시보드 줄 확인)은 없다. Ⓑ 채팅으로 열기(끔/켬 · 그 자리 갈음). Ⓣ 새로 시작의 AI 단추 = `[ai] launch_form`
// 의 모양 · 우클릭 모양 메뉴(채팅 못 받는 단추는 없음) · 템플릿 AI 칸은 모양 무관(채팅 칸만 든 템플릿도 고른 채 · 고른 모양으로 첫 칸만 ·
// 지난 대화 채팅으로 열기 = 템플릿 + 그 대화 채팅 · 재개 = 터미널 · 팔레트는 저장된 모양 · 열 때마다 새 chatId · 저장 미리보기).
// Ⓡ 실행 중인 세션(원격 · tmux 프로젝트 svc) — 칸 있음/없음 · 첫 줄 선택 · Enter = 그 이름에 붙기만 하는 SSH 타일(스트림 이어받기) ·
// 이 앱에서 열림 = 그 타일로 · 끝난 세션 = 알림 + 시작 화면으로 되돌아와 줄이 빠짐 · 확인 전 = ⋯ 없음 · [세션 끄기] = 확인 창 뒤 `ssh_tmux_kill`.
// PNG: pstart.png · pstart-light.png · pstart-split.png · viewer.png · pstart-chat.png · pstart-form-menu.png · pstart-convo-btns-wide.png · pstart-convo-btns-narrow.png
//      pstart-runs.png · pstart-runs-unchecked.png · pstart-album-marks.png · pstart-album-open.png(Ⓐ 지난 대화 줄의 앨범 표식 · 줄 열기)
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
  const cbs = new Map(); let n = 0; window.__calls = []; let nextSession = 100; window.__hostAgent = null;
  window.__listeners = {};
  performance.setResourceTimingBufferSize(5000);
  const HOSTS = [{ name: 'dev-01', host_name: '10.0.0.2', user: 'root', port: 22, identity_file: null, proxy_jump: null, meta: { tags: [], forwards: [], icon: null } }];
  const META = { tags: [], forwards: [], color: null, icon: null, group: null, scrollback: null, on_connect: null, log: false, shell_integration: null, tmux: false };
  const AYNX = 'C:\\\\src\\\\proj', FEAT = 'C:/src/proj-wt/feat-y', QUIET = 'C:\\\\src\\\\quiet', INFRA = 'C:\\\\src\\\\infra';
  const PROJECTS = [
    { id: 'P1', name: 'aynx', host: null, path: AYNX, shell: null, command: 'npm run dev', tmux: false },
    { id: 'P2', name: 'api', host: 'dev-01', path: '~/api', shell: null, command: 'claude', tmux: false },
    { id: 'P3', name: 'quiet', host: null, path: QUIET, shell: null, command: 'claude', tmux: false },
    { id: 'P4', name: 'infra', host: null, path: INFRA, shell: null, command: '', tmux: false },
    { id: 'P5', name: 'svc', host: 'dev-01', path: '~/svc', shell: null, command: '', tmux: true },
  ];
  // Ⓡ 실행 중인 세션 — 판마다 심는다. 끝난 이름(__gone)에 붙기만 하면 서버처럼 장부에서 지우고 [tmux-gone]
  window.__runs = { checked: false, rows: [] }; window.__gone = [];
  const WT = { [AYNX]: [{ path: 'C:/src/proj', branch: 'main', head: 'a1' }, { path: FEAT, branch: 'feat-y', head: 'b2' }] };
  const H = 3600_000, NOW = Date.now();
  const id = (i) => '11111111-2222-4333-8444-' + String(i).padStart(12, '0');
  const S = (i, cwd, ago, extra = {}) => ({ agent: 'claude', id: id(i), cwd, branch: 'main', title: 'Conversation ' + i, titleSource: 'ai', startedAt: NOW - ago - H, updatedAt: NOW - ago, model: 'claude-opus-5', forkedFrom: null, cwdExists: true, ...extra });
  window.__convo = {
    [AYNX.toLowerCase()]: [
      // aynx 밖(다른 터미널)에서 지금 도는 대화 — 파일이 20초 전에 고쳐졌고 어느 타일에도 연결되지 않았다(실기 ②)
      S(8, AYNX, 20_000, { title: 'Busy elsewhere' }),
      S(1, AYNX, 5 * 60_000, { title: 'Fix the flaky build script' }),
      S(2, AYNX, 2 * H, { titleSource: 'fallback', title: 'Claude Code · main' }),
      S(3, AYNX, 3 * H, { agent: 'codex', id: '01a07989-25f8-7e72-99aa-000000000003', title: 'Retry loop for uploads', titleSource: 'custom', model: 'gpt-6-codex', forkedFrom: '01a07989-25f8-7e72-99aa-000000000009' }),
      ...[4, 5, 6, 7].map((i) => S(i, AYNX, (26 + i) * H)),
    ],
    [FEAT.toLowerCase()]: [S(20, FEAT, 30 * 60_000, { branch: 'feat-y', title: 'Feature Y wiring' }), S(21, FEAT, 40 * 60_000, { branch: 'feat-y', title: 'Feature Y tests' })],
    [INFRA.toLowerCase()]: [S(40, INFRA, 50 * H, { title: 'Infra plan' })],
  };
  const OTHERS = [S(30, 'C:\\\\Users\\\\me\\\\scratch', 90 * 60_000, { title: 'Scratch question' })];
  window.__launch = [];
  window.__ctOpen = []; window.__tpl = null;
  const ctSnap = (chat, cli) => ({ chat, cli, model: '', effort: null, cwd: INFRA, epoch: 0, seq: 0, status: 'stopped',
    conversationId: null, mcpServers: [], liveTurn: [], pending: [] });
  // 기록 보기 — 지어낸 기록 96개(사용자 · 생각 · 도구 · 에이전트 차례). 커서 = 항목 번호(진짜는 바이트 위치)
  window.__tr = [];
  const BT = String.fromCharCode(96);
  const TR = [];
  for (let i = 0; i < 96; i++) {
    const base = { text: null, truncated: false, images: 0, tool: null, at: NOW - (96 - i) * 60_000 };
    if (i % 4 === 0) TR.push({ ...base, role: 'user', text: 'Question ' + i, images: i === 0 ? 1 : 0 });
    else if (i % 4 === 1) TR.push({ ...base, role: 'assistant', text: 'Note ' + i });
    else if (i % 4 === 2) TR.push({ ...base, role: 'tool', tool: { name: 'Bash', summary: 'git status ' + i, input: 'git status', inputTruncated: false, output: 'On branch main', outputTruncated: i === 94, error: i === 90 } });
    else TR.push({ ...base, role: 'assistant', truncated: i === 95, text: 'Answer ' + i + '\\n\\n- item ' + BT + 'code' + BT + '\\n\\n' + BT + BT + BT + '\\n<script>window.__pwned = 1<' + '/script>\\n' + BT + BT + BT });
  }
  const answers = {
    list_group_meta: {}, list_host_meta: {},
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
    agent_usage_scan: { files: 0, elapsedMs: 1, conversations: [] },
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
      if (cmd === 'open_ssh_session') {
        if (args?.attachOnly && window.__gone.includes(args.tmuxName)) {
          window.__runs.rows = window.__runs.rows.filter((r) => r.name !== args.tmuxName);
          return Promise.reject({ kind: 'other', message: '[tmux-gone] ' + args.tmuxName + ' 세션이 이미 끝났습니다' });
        }
        return Promise.resolve({ id: nextSession++, ...(args?.attachOnly ? { tmux: args.tmuxName } : {}) });
      }
      if (cmd === 'ssh_tmux_runs') return new Promise((res) => setTimeout(() => res(JSON.parse(JSON.stringify(window.__runs))), window.__runsDelay ?? 0));
      if (cmd === 'ssh_tmux_kill') { window.__runs.rows = window.__runs.rows.filter((r) => r.name !== args.name); return Promise.resolve(null); }
      // 에이전트 활성화 — 자기 블록 값 하나(window.__hostAgent, null = 정하지 않음). 쓰면 목록 · 메타가 함께 바뀐다
      if (cmd === 'list_hosts') return Promise.resolve({ hosts: HOSTS.map((h) => ({ ...h, meta: { ...h.meta, agent: window.__hostAgent } })), warnings: [] });
      if (cmd === 'get_host_meta') return Promise.resolve({ ...META, agent: window.__hostAgent });
      if (cmd === 'set_host_meta') { window.__hostAgent = args.patch.agent; return Promise.resolve(null); }
      if (cmd === 'git_worktree_list') return Promise.resolve(WT[args.repo] ?? []);
      if (cmd === 'load_settings') return Promise.resolve(window.__settings ?? { ai: { chat_tile: false } });
      if (cmd === 'agent_autorun_command') return Promise.resolve(args.command);
      // 채팅으로 열기(Ⓑ) · 템플릿은 Ⓑ 가 심는다
      if (cmd === 'load_tab_templates') return Promise.resolve(window.__tpl ?? null);
      if (cmd === 'agent_conversation_links') return Promise.resolve([]);
      if (cmd === 'chat_tile_open') { window.__ctOpen.push(args); return Promise.resolve(ctSnap(args.chat, args.cli)); }
      // __ctGone — 서버 표에 없는 채팅은 [session-gone](잎이 open 으로 세운다 — 원격 열기 몸을 보려고)
      if (cmd === 'chat_tile_subscribe') return window.__ctGone && !window.__ctOpen.some((o) => o.chat === args.chat) ? Promise.reject(new Error('[session-gone] no such chat')) : Promise.resolve({ subGen: 1, snapshot: ctSnap(args.chat, 'claude') });
      if (cmd === 'chat_tile_unsubscribe' || cmd === 'chat_tile_close') return Promise.resolve(true);
      if (cmd === 'agent_sessions_list') {
        const byKey = {}; for (const [k, v] of Object.entries(window.__convo)) byKey[key(k)] = v;
        return Promise.resolve({
          groups: args.cwds.map((c) => ({ cwd: c, exists: true, sessions: byKey[key(c)] ?? [], more: false })),
          others: [...OTHERS, ...(window.__albumOthers ?? [])], othersMore: false,
        });
      }
      // Ⓐ 앨범 표식 — Run 장부 요약 · 진행 칸의 판은 없는 앨범으로 둔다
      if (cmd === 'orchestration_snapshot') return Promise.resolve(window.__orchRuns ?? []);
      if (cmd === 'orchestration_run') return Promise.reject(new Error('[not-found] no run'));
      if (cmd === 'agent_conversation_transcript') {
        window.__tr.push(args);
        const end = args.before ?? TR.length;
        const start = Math.max(0, end - (args.limit ?? 40));
        return Promise.resolve({ items: TR.slice(start, end), cursor: start > 0 ? start : null });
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
// 고정 4.5초는 러너가 새로 띄운 찬 vite 에서 모자라 첫 import 가 "module not loaded yet" 으로 무너졌다(2026-11-20) — 새 문서의 부팅 끝까지 기다린다
await reloadBoot(send, ev);
counting = true;

const VK = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38 };
const key = async (code, modifiers = 0, k = code) => { const vk = code.startsWith("Key") ? code.charCodeAt(3) : VK[code] ?? 0; for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, modifiers, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(type === "keyDown" && k === "Enter" ? { text: String.fromCharCode(13) } : {}) }); await sleep(300); };
const SHIFT = 8;
const importApp = (file) => `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const projMod = importApp("app/projects.svelte.ts");
const plMod = importApp("app/project-list.svelte.ts");
const tabsMod = importApp("app/tabs.svelte.ts");
const convMod = importApp("app/agent-sessions.svelte.ts");
const setMod = importApp("lib/settings.svelte.ts");
const sessMod = importApp("lib/session.ts");
/** 보이는 시작 화면 — 숨은 탭의 것도 DOM 에 있다 */
const PS = `[...document.querySelectorAll('[data-project-start]')].find(e => e.getClientRects().length > 0)`;
const WALK = `const walk = (n, o) => (n.type === 'leaf' ? o.push(n.pane) : (walk(n.a, o), walk(n.b, o)), o);`;
/** 지금 탭 한 벌 — 탭 수 · id · 제목 · 잎들 · 포커스 타일 */
const state = async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.activeTab(); return JSON.stringify({ n: w.currentWorkspaceTabs().length, tab: t?.id ?? null, title: t?.title ?? null, focus: t ? w.paneOf(t) : null, panes: t ? walk(t.root, []).map(p => ({ id: p.id, kind: p.kind, start: p.startProject ?? null, autorun: p.autorun ?? null, cwd: p.cwd ?? null, shell: p.shell ?? null, inject: !!p.injectMcpToken, alias: p.alias ?? null })) : [] }); })()`));
const openNewTab = async (pid) => { await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; await m.openProjectInNewTab(l.projects().find(p => p.id === '${pid}')); })()`); await sleep(900); };
const openHere = async (pid) => { await ev(`(async () => { const m = await ${projMod}; const l = await ${plMod}; await m.openProjectHere(l.projects().find(p => p.id === '${pid}')); })()`); await sleep(900); };
const focusStart = async () => { await ev(`(() => { const r = ${PS}?.querySelector('[data-sel="true"]') ?? ${PS}?.querySelector('[data-start-action]'); r?.focus(); return !!r; })()`); await sleep(150); };
const newEmptyTab = async () => { await ev(`(async () => { const w = await ${tabsMod}; const s = await ${sessMod}; w.openTab(s.newTab()); })()`); await sleep(400); };
const id = (i) => "11111111-2222-4333-8444-" + String(i).padStart(12, "0");

// 키·시트 검사용 독립 시작 화면: 열린 프로젝트 재선택과 구분해 빈 탭에 지금 탭 열기를 쓴다.
const freshStart = async (pid) => { await newEmptyTab(); await openHere(pid); };

// ── ① 대화가 있는 프로젝트 → 시작 화면 ────────────────────────────────────────
const s0 = await state();
await openNewTab("P1");
let s1 = await state();
check(s1.title === "aynx", `탭 제목 = 프로젝트 이름(주 폴더) — 시작 화면이 떠 있는 동안에도 (${s1.title})`);
check(s1.n === s0.n && s1.tab === s0.tab && s1.panes.length === 1 && s1.panes[0].kind === "start" && s1.panes[0].start?.projectId === "P1" && s1.panes[0].start?.folder === "C:\\src\\proj", `빈 시작 탭 재사용 = 프로젝트 시작 화면 (${JSON.stringify(s1.panes)})`);
await sleep(500);
const head = JSON.parse(await ev(`JSON.stringify({ name: ${PS}.querySelector('[data-start-name]').textContent.trim(), path: ${PS}.querySelector('[data-start-path]').textContent.trim(), branch: ${PS}.querySelector('[data-start-branch]')?.textContent.trim() ?? null, acts: [...${PS}.querySelectorAll('[data-start-action]')].map(b => b.dataset.startAction + ':' + b.querySelector('.label').textContent.trim() + ':' + (b.querySelector('.letter')?.textContent.trim() ?? '') + (b.querySelector('.cmd') ? ':' + b.querySelector('.cmd').textContent.trim() : '')), rows: [...${PS}.querySelectorAll('[data-start-row]')].map(r => r.dataset.startRow), sel: [...${PS}.querySelectorAll('[data-start-row]')].findIndex(r => r.classList.contains('selected')), more: ${PS}.querySelector('[data-start-more]')?.textContent.trim() ?? null, all: ${PS}.querySelector('[data-start-all]')?.textContent.trim() ?? null, keys: ${PS}.querySelector('[data-start-keys]').textContent.replace(/\\s+/g, ' ').trim(), header: !!document.querySelector('.pane-box.headed [data-project-start]') })`));
console.log("head:", JSON.stringify(head));
check(head.name === "aynx" && head.path === "C:\\src\\proj", `머리 — 프로젝트 이름 · 폴더(집 밖이라 그대로) (${head.name} · ${head.path})`);
check(head.branch === "⎇ main", `브랜치 (${head.branch})`);
// 2026-09-28 — "시작 명령"(R) 단추는 없어졌다. 옛 `command: 'npm run dev'` 는 이관 표로 agent null + 설정 스크립트가 된다.
check(JSON.stringify(head.acts) === JSON.stringify(["shell:PowerShell 7:S", "claude:Claude Code:C", "codex:Codex:X"]), `새로 시작 = 기본 셸 S · Claude C · Codex X (${head.acts.join(" | ")})`);
check(head.rows.length === 5 && head.rows[0] === id(8) && head.rows[1] === id(1) && head.sel === 1, `최신순 5줄 · 처음 고른 줄 = 밖에서 열리지 않은 가장 최근 줄 (${head.rows.length} · sel ${head.sel})`);
const busyPill = await ev(`${PS}.querySelector('[data-start-row="${id(8)}"]')?.dataset.state + '/' + (${PS}.querySelector('[data-start-row="${id(8)}"] [data-pill="elsewhere"]')?.textContent.trim() ?? '')`);
check(busyPill === "elsewhere/밖에서 열림", `aynx 밖에서 방금 고쳐진 대화 = "밖에서 열림" 알약 (${busyPill})`);
const pillTip = await ev(`${PS}.querySelector('[data-pill="elsewhere"]')?.getAttribute('title') ?? null`);
check(pillTip === "Aynx 밖에서 열림 · 방금 바뀜", `알약 말풍선 = 연결 없음 · 상대 시각 (${pillTip})`);
const warnPill = await ev(`(() => { const p = document.createElement('span'); p.style.color = 'var(--warn)'; document.body.appendChild(p); const v = getComputedStyle(p).color; p.remove(); return getComputedStyle(${PS}.querySelector('[data-pill="elsewhere"]')).color === v; })()`);
check(warnPill === true, "알약 = 경고색");
// 평면 = 크롬의 우물(--surface-field — 2026-10-01) · 글래스(기본 재질) = 독 등급 유리 판(`.glass-tile` 의 --glass-mid — 10-29 · PaneHost 의 글래스 크롬 타일 절)
const surface = await ev(`(() => { const box = ${PS}.closest('.pane-box'); const glass = document.documentElement.dataset.material === 'glass'; const p = document.createElement('span'); p.style.background = glass ? 'color-mix(in srgb, var(--glass-mid) 100%, transparent)' : 'var(--surface-field)'; document.body.appendChild(p); const v = getComputedStyle(p).backgroundColor; p.remove(); return JSON.stringify({ material: document.documentElement.dataset.material ?? null, chrome: box.classList.contains('chrome'), glassTile: box.classList.contains('glass-tile'), same: getComputedStyle(box).backgroundColor === v, bg: getComputedStyle(box).backgroundColor }); })()`);
{
  const sf = JSON.parse(surface);
  check(sf.chrome === false && sf.same === true && (sf.material !== "glass" || sf.glassTile === true), `타일 면 = 평면이면 크롬의 우물(--surface-field) · 글래스면 유리 판(--glass-mid) (${surface})`);
}
const launcherSurface = await ev(`(() => { const box = document.querySelector('[data-launcher]')?.closest('.pane-box'); return box ? box.classList.contains('chrome') : 'none'; })()`);
check(launcherSurface === true || launcherSurface === "none", `빈 탭 launcher 는 그대로 비친다 (${launcherSurface})`);
// 기본 단추(`defaultStartAction`) — 프로젝트의 에이전트, 없으면 셸. aynx(P1)은 이관으로 에이전트가 없어 셸이 기본이다.
const defBox = JSON.parse(await ev(`(() => { const d = [...${PS}.querySelectorAll('[data-start-default]')]; const b = d[0]; const l = b?.querySelector('.label'); return JSON.stringify({ n: d.length, act: b?.dataset.startAction ?? null, title: b?.getAttribute('title') ?? null, cls: !!b?.classList.contains('default'), labelFull: l ? l.scrollWidth <= l.clientWidth + 1 : false }); })()`));
check(defBox.n === 1 && defBox.act === "shell" && defBox.cls && defBox.labelFull && (defBox.title ?? "").includes("프로젝트의 기본 (Enter)"), `기본 단추 하나 = 셸(에이전트 없는 프로젝트) · 말풍선 "프로젝트의 기본 (Enter)" (${JSON.stringify(defBox)})`);
check(head.more === "3개 더 보기" && head.all === null, `더 보기 · 옛 "대시보드 › 에이전트" 안내는 없다 (${head.more} · ${head.all})`);
// aynx 은 워크트리가 둘이라 범위 칩이 서고 Tab 이 바닥 줄에 든다 (docs/log/2026-09-27-folder-conversations.md)
check(head.keys === "↑↓ 고르기 Enter 재개 Shift+Enter 분기 V 기록 보기 Tab 범위 S C X 새로 시작", `바닥 줄 (${head.keys})`);
check(head.header === false, "시작 화면에는 타일 헤더가 없다(launcher 와 같다)");
const selBg = await ev(`(() => { const p = document.createElement('span'); p.style.background = 'var(--accent-soft)'; document.body.appendChild(p); const v = getComputedStyle(p).backgroundColor; p.remove(); return getComputedStyle(${PS}.querySelector('[data-start-row].selected')).backgroundColor === v; })()`);
check(selBg === true, "고른 줄 = --accent-soft");
// 줄 단추는 [⋯][재개] 둘(`ConvoRowActions` — 2026-10-16 사용자 결정) · 기록 보기 · 분기은 ⋯ 메뉴
const acts0 = await ev(`[...${PS}.querySelectorAll('[data-start-acts] button')].map(b => b.dataset.act + ':' + b.textContent.trim() + (b.classList.contains('btn-primary') ? '*' : '')).join('|')`);
check(acts0 === "more:|resume:재개*", `고른 줄에 [⋯][재개*] (${acts0})`);
// 합성 제목은 "제목 없음" 칩 대신 그 제목을 흐린 글자로(`.title.fallback`)
const fb = await ev(`${PS}.querySelector('[data-start-row="${id(2)}"] .title.fallback')?.textContent.trim() ?? null`);
const fk = await ev(`${PS}.querySelector('[data-agent="codex"] [data-meta="forked"]')?.textContent.trim() ?? null`);
check(fb === "Claude Code · main" && fk === "↳ 분기됨", `줄 모양 = 대시보드와 같다 (합성 제목 · 분기됨) (${fb} · ${fk})`);
console.log("capture:", await shot("pstart.png"));
const focused = await ev(`!!document.activeElement?.closest('[data-project-start]')`);
check(focused === true, `키보드가 시작 화면 안에 있다 (${await ev(`document.activeElement?.tagName + '.' + document.activeElement?.className`)})`);
// 호버는 단추와 고른 줄을 함께 옮긴다(`ProjectStart` 의 줄 `onmouseenter` — ⋯ 메뉴가 열린 동안만 고정) · 주 동작은 늘 하나
{
  const r = await ev(`(() => { const b = ${PS}.querySelector('[data-start-row="${id(4)}"]').getBoundingClientRect(); return [b.left + 60, b.top + b.height / 2]; })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r[0], y: r[1] }); await sleep(200);
  const hov = await ev(`JSON.stringify({ acts: [...${PS}.querySelectorAll('[data-start-acts]')].map(a => a.closest('[data-start-row]').dataset.startRow), sel: ${PS}.querySelector('[data-start-row].selected').dataset.startRow, primaries: ${PS}.querySelectorAll('.btn-primary').length })`);
  const h = JSON.parse(hov);
  check(h.acts.length === 1 && h.acts[0] === id(4) && h.sel === id(4) && h.primaries === 1, `호버 줄에 단추 · 고른 줄도 그 줄 · 주 동작 하나 (${hov})`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(200);
  // 아래 키 판은 처음 고른 줄(id 1)에서 시작한다 — 호버가 옮긴 선택을 같은 길(그 줄 위로 포인터)로 되돌리고 포인터를 치운다
  const r1 = await ev(`(() => { const b = ${PS}.querySelector('[data-start-row="${id(1)}"]').getBoundingClientRect(); return [b.left + 60, b.top + b.height / 2]; })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r1[0], y: r1[1] }); await sleep(200);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(200);
}

// ── ⑥ 더 보기 ──────────────────────────────────────────────────────────────
// 밖에서 열린 줄의 재개는 한 번 묻는다 — 취소
await focusStart();
await key("ArrowUp");
check((await ev(`document.activeElement?.dataset?.startRow`)) === id(8), "↑ → 밖에서 열린 줄");
const launches0 = await ev(`window.__launch.length`);
await key("Enter");
const conf = await ev(`${PS}.querySelector('[data-start-row="${id(8)}"] [data-start-confirm]')?.textContent.trim() ?? null`);
const confBtns = await ev(`[...${PS}.querySelectorAll('[data-start-row="${id(8)}"] [data-start-acts] button')].map(b => b.textContent.trim()).join('|')`);
check(conf === "Aynx 밖에서 열려 있는 대화입니다 — 여기서도 재개하면 두 곳에서 이어 쓰게 됩니다" && confBtns === "취소|그래도 재개" && (await ev(`window.__launch.length`)) === launches0, `Enter → 그 줄에서 확인(곧장 띄우지 않는다) (${conf} ${confBtns})`);
await key("Escape");
check((await ev(`!!${PS}.querySelector('[data-start-confirm]')`)) === false && (await state()).panes[0].kind === "start", "Escape → 확인만 거둔다");
await key("ArrowDown"); // 첫 줄(밖에서 열리지 않은 것)로 되돌린다

await ev(`${PS}.querySelector('[data-start-more]').click()`); await sleep(250);
check((await ev(`${PS}.querySelectorAll('[data-start-row]').length`)) === 8, "더 보기 → 그 자리에서 8줄");

// ── ③ 키: ↓ Enter = 재개(그 자리) ───────────────────────────────────────────
await focusStart();
await key("ArrowDown");
check((await ev(`document.activeElement?.dataset?.startRow`)) === id(2), "↓ → 둘째 줄(포커스도)");
await key("Enter"); await sleep(700);
let s2 = await state();
check(s2.n === s1.n && s2.tab === s1.tab && s2.panes.length === 1 && s2.panes[0].kind === "local" && s2.panes[0].autorun === `claude --resume ${id(2)}` && s2.panes[0].cwd === "C:\\src\\proj" && s2.panes[0].inject, `Enter = 재개 → 같은 탭 · 같은 자리 · 그 명령과 폴더 (${JSON.stringify(s2.panes)})`);
check(s2.title === s1.title && s2.focus === s2.panes[0].id, `탭 제목 그대로 · 새 타일에 포커스 (${s2.title})`);
check(JSON.stringify(await ev(`JSON.stringify(window.__launch.at(-1))`)) === JSON.stringify(JSON.stringify({ agent: "claude", id: id(2), mode: "resume" })), "명세 = resume");

// 열린 프로젝트를 다시 열면 새 탭 없이 재개한 타일로 간다.
await openNewTab("P1");
const reopened = await state();
check(reopened.n === s2.n && reopened.tab === s2.tab && reopened.focus === s2.focus, "열린 프로젝트 → 기존 탭·타일 포커스, 새 탭 없음");

// ── ⑤ 열림 줄 → 그 타일, 화면은 남는다 ────────────────────────────────────────
await freshStart("P1");
const sOpen = await state();
const openPill = await ev(`${PS}.querySelector('[data-start-row="${id(2)}"]')?.dataset.state`);
check(openPill === "open", `방금 재개한 대화 = 열림 (${openPill})`);
await focusStart(); await key("ArrowDown"); await key("Enter"); await sleep(500);
const sAfterOpen = await state();
check(sAfterOpen.tab === s2.tab && sAfterOpen.focus === s2.panes[0].id, `열림 줄 Enter → 그 타일로 (${sAfterOpen.tab})`);
const stillThere = await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.residentWindowTabs().find(t => t.id === '${sOpen.tab}'); return t ? walk(t.root, []).map(p => p.kind).join(',') : null; })()`);
check(stillThere === "start", `시작 화면은 남는다 (${stillThere})`);
await ev(`(async () => { const w = await ${tabsMod}; w.selectTab('${sOpen.tab}'); })()`); await sleep(400);

// ── ③ Shift+Enter = 분기 ────────────────────────────────────────────
await focusStart();
await key("ArrowUp"); // 앞 단계에서 둘째 줄(열림)을 골라 두었다 — 첫 줄로
await key("Enter", SHIFT); await sleep(700);
let s3 = await state();
check(s3.tab === sOpen.tab && s3.panes.length === 1 && s3.panes[0].autorun === `claude --resume ${id(1)} --fork-session`, `Shift+Enter = 분기 → 그 자리 (${s3.panes[0]?.autorun})`);

// ── ③ 글자 키 S · C · X · R ─────────────────────────────────────────────────
const letterCase = async (code, letterKey, expect, label) => {
  await freshStart("P1");
  const before = await state();
  await focusStart();
  await key(code, 0, letterKey); await sleep(500);
  const after = await state();
  const p = after.panes[0];
  const ok = after.tab === before.tab && after.n === before.n && after.panes.length === 1 && p.kind === "local" && p.cwd === "C:\\src\\proj" && p.autorun === expect.autorun && p.inject === expect.inject && p.shell === "pwsh";
  check(ok, `${label} → 그 자리 (${JSON.stringify(p)})`);
};
await letterCase("KeyS", "ㄴ", { autorun: null, inject: false }, "S(한글 자판 ㄴ) = 기본 셸");
await letterCase("KeyC", "c", { autorun: "claude", inject: true }, "C = Claude Code");
await letterCase("KeyX", "x", { autorun: "codex", inject: true }, "X = Codex");
// R(옛 "시작 명령")은 없어졌다 — 아무것도 열지 않는다(2026-09-28)
await freshStart("P1");
await focusStart();
await key("KeyR", 0, "r"); await sleep(300);
check((await state()).panes[0].kind === "start", "R 은 아무것도 열지 않는다 (시작 명령 단추 없음)");
// 남은 시작 화면을 걷는다 — 두면 아래 "재개가 갈 자리" 규칙 1 이 이 탭(같은 폴더의 시작 화면)으로 간다.
await key("KeyS", 0, "s"); await sleep(500);
// 수식이 붙은 글자는 흘려보낸다
await freshStart("P1");
await focusStart();
await key("KeyS", SHIFT, "S"); await sleep(300);
check((await state()).panes[0].kind === "start", "Shift+S 는 아무것도 열지 않는다");
// 단추 클릭도 같은 길
await ev(`${PS}.querySelector('[data-start-action="codex"]').click()`); await sleep(500);
check((await state()).panes[0].autorun === "codex", "단추 클릭 = 같은 길");

// ── ④ 분할 안의 시작 화면 — 그 칸만 ─────────────────────────────────────────
await openHere("P1"); // 지금 탭(codex 타일 하나)의 옆에 시작 화면
let sp = await state();
const other = sp.panes.find((p) => p.kind === "local");
check(sp.panes.length === 2 && sp.panes.some((p) => p.kind === "start"), `열기(지금 탭) = 분할 안에 시작 화면 (${sp.panes.map((p) => p.kind).join(",")})`);
console.log("capture:", await shot("pstart-split.png"));
const shapeBefore = await ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); return JSON.stringify({ dir: t.root.dir, ratio: t.root.ratio }); })()`);
await focusStart(); await key("KeyS", 0, "s"); await sleep(500);
const spa = await state();
const shapeAfter = await ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); return JSON.stringify({ dir: t.root.dir, ratio: t.root.ratio }); })()`);
check(spa.panes.length === 2 && spa.panes[0].id === other.id && spa.panes[1].kind === "local" && spa.panes[1].autorun === null && shapeAfter === shapeBefore, `S → 그 칸만 셸로 · 옆 타일과 분할 그대로 (${JSON.stringify(spa.panes.map((p) => p.kind))} ${shapeAfter})`);

// ── ② 대화 0 → 그래도 시작 화면(2026-09-27) · Enter = 프로젝트의 기본 단추(2026-09-28) · 원격 → 시작 화면 ─────────
const beforeQuiet = await state();
await openNewTab("P3");
const sq = await state();
check(sq.n === beforeQuiet.n + 1 && sq.tab !== beforeQuiet.tab, "바쁜 탭에서 아직 열리지 않은 프로젝트 → 새 탭");
const qEmpty = await ev(`${PS}?.querySelector('[data-start-empty]')?.textContent.trim() ?? null`);
const qFocus = await ev(`document.activeElement?.dataset?.startAction ?? null`);
check(sq.panes.length === 1 && sq.panes[0].kind === "start" && sq.panes[0].start?.folder === "C:\\src\\quiet" && qEmpty === "이 워크트리에서 나눈 대화가 아직 없습니다" && qFocus === "claude", `대화 0 → 그래도 시작 화면 · 키보드는 프로젝트의 기본 단추(quiet = 옛 command 'claude' → 에이전트 Claude Code) (${sq.panes[0].kind} · ${qEmpty} · ${qFocus})`);
await key("Enter"); await sleep(600);
const sq2 = await state();
check(sq2.tab === sq.tab && sq2.panes[0].kind === "local" && sq2.panes[0].autorun === "claude" && sq2.panes[0].inject && sq2.panes[0].cwd === "C:\\src\\quiet", `Enter → 그 자리에 프로젝트의 에이전트 (${JSON.stringify(sq2.panes[0])})`);
await openNewTab("P2");
const sr = await state();
// 2026-09-27 부터 원격 프로젝트도 시작 화면이 선다(docs/log/2026-09-27-remote-conversations.md) — 목록은 remote-convos 판이 본다
check(sr.panes[0].kind === "start" && sr.panes[0].start?.host === "dev-01", `원격 → 시작 화면(그 서버) (${sr.panes[0].kind})`);

// ── ②-b 원격 호스트에서 AI 를 처음 띄울 때 에이전트 활성화를 한 번 묻는다 ─────────────────────────────
const hostsMod = importApp("app/hosts/list.svelte.ts");
const DLG = `document.querySelector('[data-confirm-dialog]')`;
const dialog = async () => JSON.parse(await ev(`(() => { const d = ${DLG}; if (!d) return 'null'; return JSON.stringify({ title: d.querySelector('#confirm-dialog-title')?.textContent.trim(), items: [...d.querySelectorAll('[data-confirm-items] li')].map(li => li.textContent.trim()), note: d.querySelector('[data-confirm-note]')?.textContent.trim() ?? null, choices: [...d.querySelectorAll('[data-confirm-choice]')].map(b => b.dataset.confirmChoice + ':' + b.textContent.trim()), focus: document.activeElement?.dataset?.confirmChoice ?? null }); })()`));
const callMark = async () => Number(await ev(`window.__calls.length`));
const callsSince = async (from, cmd) => JSON.parse(await ev(`JSON.stringify(window.__calls.slice(${from}).map((c, i) => [i, c[0], c[1]]).filter(c => c[1] === '${cmd}'))`));
const answer = async (choice) => { await ev(`${DLG}.querySelector('[data-confirm-choice="${choice}"]').click()`); await sleep(1200); };
const clickStart = async (act) => { await ev(`${PS}.querySelector('[data-start-action="${act}"]').click()`); await sleep(800); };
const cachedAgent = async () => ev(`(async () => { const h = (await ${hostsMod}).lookupHost('dev-01'); return h ? String(h.meta?.agent ?? null) : 'missing'; })()`);
check((await cachedAgent()) === "null", `A0 호스트 목록에 dev-01 · 에이전트 활성화 정하지 않음 (${await cachedAgent()})`);
let mark = await callMark();
await clickStart("claude");
let dlg = await dialog();
check(dlg?.title === "dev-01 에서 에이전트 활성화를 켤까요?" && dlg.choices.join("|") === "cancel:취소|off:그냥 시작|on:켜고 시작" && dlg.focus === "on", `A1 정하지 않은 호스트 + [Claude Code] → 묻는 상자(제목 · 단추 순서 · 첫 포커스 켜고 시작) (${JSON.stringify(dlg)})`);
check(dlg?.items.length === 2 && dlg.items[0].includes("~/.claude/settings.json") && dlg.items[1].includes("~/.config/aynx/bin/") && dlg.note?.startsWith("dev-01 의 모든 프로젝트와 타일"), `A1 설치할 것 두 줄 · 안내 줄 (${JSON.stringify(dlg?.items)} · ${dlg?.note})`);
check((await state()).panes[0].kind === "start" && (await callsSince(mark, "open_ssh_session")).length === 0, "A1 답하기 전에는 아무것도 열지 않는다");
console.log("capture:", await shot("pstart-agent-ask.png"));
await answer("cancel");
check((await dialog()) === null && (await state()).panes[0].kind === "start" && (await callsSince(mark, "set_host_meta")).length === 0 && (await callsSince(mark, "open_ssh_session")).length === 0, "A2 [취소] → 아무것도 열지 않고 쓰지 않는다");
await clickStart("claude");
check((await dialog()) !== null, "A3 취소한 뒤 다시 누르면 또 묻는다");
await answer("off");
let writes = await callsSince(mark, "set_host_meta");
let sa = await state();
check(writes.length === 1 && writes[0][2].name === "dev-01" && writes[0][2].patch.agent === false, `A3 [그냥 시작] → set_host_meta(dev-01, agent: false) (${JSON.stringify(writes.map((w) => w[2]))})`);
check(sa.panes[0].kind === "ssh" && sa.panes[0].alias === "dev-01" && sa.panes[0].autorun === "claude" && (await callsSince(mark, "open_ssh_session")).length === 1, `A3 그리고 SSH 타일이 Claude 로 열린다 (${JSON.stringify(sa.panes[0])})`);
check((await cachedAgent()) === "false", "A3 호스트 목록도 곧바로 false");
await freshStart("P2");
mark = await callMark();
await clickStart("codex");
sa = await state();
check((await dialog()) === null && sa.panes[0].kind === "ssh" && sa.panes[0].autorun === "codex" && (await callsSince(mark, "set_host_meta")).length === 0, `A4 같은 호스트의 둘째 시작은 묻지 않는다 (${sa.panes[0].kind})`);
// 다시 정하지 않음으로 — 목록을 다시 읽게 한다
await ev(`window.__hostAgent = null`);
await ev(`(async () => (await ${hostsMod}).refreshHosts())()`); await sleep(1200);
check((await cachedAgent()) === "null", `A5 (준비) 목록이 다시 정하지 않음 (${await cachedAgent()})`);
await freshStart("P2");
mark = await callMark();
await clickStart("claude");
check((await dialog()) !== null, "A5 다시 묻는다");
await answer("on");
writes = await callsSince(mark, "set_host_meta");
const opens = await callsSince(mark, "open_ssh_session");
check(writes.length === 1 && writes[0][2].patch.agent === true && opens.length === 1 && writes[0][0] < opens[0][0], `A5 [켜고 시작] → agent: true 를 쓴 뒤 open_ssh_session (${JSON.stringify(writes.map((w) => [w[0], w[2].patch.agent]))} · ${JSON.stringify(opens.map((o) => o[0]))})`);
check((await state()).panes[0].kind === "ssh" && (await cachedAgent()) === "true", "A5 SSH 타일 · 목록 true");

// ── Ⓡ 실행 중인 세션 ───────────────────────────────────────────────────────
{
  const RUN = (name, st, extra = {}) => ({ name, folder: "~/svc", agent: "claude", stream: "s-" + name, createdAt: Date.now() - 2 * 3600_000, state: st, clients: 0, attached: 0, windows: 1, appStreams: [], streamFree: true, ...extra });
  const setRuns = (checked, rows) => ev(`window.__runs = ${JSON.stringify({ checked, rows })}; window.__gone = []; true`);
  const runsView = async () => JSON.parse(await ev(`(() => { const sec = ${PS}?.querySelector('[data-start-runs]'); if (!sec) return 'null'; return JSON.stringify({ count: sec.querySelector('[data-start-runs-count]')?.textContent.trim(), rows: [...sec.querySelectorAll('[data-start-run]')].map((r) => ({ name: r.dataset.startRun, sel: r.dataset.sel, chip: r.querySelector('[data-run-chip]')?.textContent.trim(), open: !!r.querySelector('[data-run-act="open"]'), menu: !!r.querySelector('[data-run-act="menu"]'), title: r.querySelector('.title')?.textContent.trim(), sub: r.querySelector('.rsub')?.textContent.trim() })), note: sec.querySelector('[data-start-runs-note]')?.textContent.trim() ?? null, first: sec.compareDocumentPosition(${PS}.querySelector('[data-start-actions]')) === 4 }); })()`));
  const tilePane = async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); const p = t ? w.findPaneAnywhere(w.paneOf(t)) : null; return JSON.stringify(p ? { kind: p.kind, alias: p.alias ?? null, tmux: p.tmux ?? null, stream: p.historyStreamId ?? null, forceTmux: !!p.forceTmux, cwd: p.cwd ?? null, autorun: p.autorun ?? null, start: p.startProject ?? null } : null); })()`));

  // R1 칸이 서고 첫 세션 줄이 골라져 있다
  await setRuns(true, [RUN("aynx-3", "idle"), RUN("aynx-5", "attached", { agent: "codex", clients: 1, attached: 1, createdAt: Date.now() - 3600_000 }), RUN("aynx-6", "idle", { agent: null })]);
  mark = await callMark();
  // 목록이 첫 포커스(기본 단추) 뒤에 늦게 와도 포커스가 첫 세션 줄로 옮겨 Enter 가 새 세션을 띄우지 않는다(실기 12-11)
  await ev(`window.__runsDelay = 400; true`);
  await openNewTab("P5"); await sleep(900);
  const lateFocus = await ev(`document.activeElement?.dataset?.startRun ?? (document.activeElement?.dataset?.startAction ?? document.activeElement?.tagName)`);
  const lateKeys = await ev(`${PS}?.querySelector('[data-start-keys]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null`);
  await ev(`window.__runsDelay = 0; true`);
  check(lateFocus === "aynx-3", `R1 늦게 온 목록 → 포커스가 첫 세션 줄 (${lateFocus})`);
  check(/Enter 열기/.test(lateKeys ?? ""), `R1 바닥 줄 Enter = 열기 (${lateKeys})`);
  await focusStart();
  let rv = await runsView();
  const asked = await callsSince(mark, "ssh_tmux_runs");
  check(asked.length >= 1 && asked.at(-1)[2].alias === "dev-01" && asked.at(-1)[2].folder === "~/svc", `R1 시작 화면이 그 호스트 · 그 폴더의 장부를 묻는다 (${JSON.stringify(asked.map((a) => a[2]))})`);
  check(rv?.count === "3" && rv.first === true && rv.rows.map((r) => r.name).join(",") === "aynx-3,aynx-5,aynx-6", `R1 "실행 중인 세션" 칸 · 새로 시작 위 · 받은 순서 그대로 (${JSON.stringify(rv)})`);
  check(rv?.rows[0].sel === "true" && rv.rows[0].open && !rv.rows[1].open && rv.rows.every((r) => r.menu) && (await ev(`document.activeElement?.dataset?.startRun ?? null`)) === "aynx-3", `R1 첫 줄 선택 · [열기]는 고른 줄에만 · ⋯ 는 모든 줄 (${JSON.stringify(rv?.rows.map((r) => [r.sel, r.open, r.menu]))})`);
  check(rv?.rows[0].chip === "비어 있음" && rv.rows[1].chip === "붙어 있음 · 클라이언트 1" && rv.rows[0].title === "Claude Code" && rv.rows[1].title === "Codex" && rv.rows[2].title === "셸" && /^aynx-3 · 0[12]:\d\d$/.test(rv.rows[0].sub ?? ""), `R1 칩 · 에이전트 이름(없으면 셸) · 이름 · 경과 HH:MM (${JSON.stringify(rv?.rows.map((r) => [r.chip, r.title, r.sub]))})`);
  const sr1 = await state();
  check(sr1.panes.length === 1 && sr1.panes[0].kind === "start", "R1 아무것도 열지 않았다");
  console.log("capture:", await shot("pstart-runs.png"));
  // ↓ 는 세션 줄 사이를 오가고 글자 키는 그대로 새로 시작이다
  await key("ArrowDown");
  check((await ev(`document.activeElement?.dataset?.startRun ?? null`)) === "aynx-5", "R1 ↓ → 둘째 세션 줄");
  await key("ArrowUp");

  // R2 Enter = 그 이름에 붙기만 하는 SSH 타일 · 기록의 스트림을 이어받는다
  mark = await callMark();
  await key("Enter"); await sleep(1200);
  const tp = await tilePane();
  const opened = await callsSince(mark, "open_ssh_session");
  const oa = opened.at(-1)?.[2] ?? {};
  check(tp?.kind === "ssh" && tp.alias === "dev-01" && tp.tmux === "aynx-3" && tp.stream === "s-aynx-3" && tp.forceTmux && tp.cwd === "~/svc" && tp.autorun === null && (await state()).panes.length === 1, `R2 Enter → 그 자리에 SSH 타일(이름 · 기록 스트림 · 폴더 · 시작 명령 없음) (${JSON.stringify(tp)})`);
  check(opened.length === 1 && oa.attachOnly === true && oa.tmuxName === "aynx-3" && oa.streamId === "s-aynx-3" && oa.forceTmux === true, `R2 open_ssh_session{attachOnly · tmuxName · streamId} (${JSON.stringify({ attachOnly: oa.attachOnly, tmuxName: oa.tmuxName, streamId: oa.streamId, forceTmux: oa.forceTmux })})`);
  const r2Tab = (await state()).tab;
  const r2Pane = (await state()).focus;

  // R3 이 앱에서 열림 → 새로 열지 않고 그 타일로
  await setRuns(true, [RUN("aynx-3", "app", { appStreams: ["s-aynx-3"], streamFree: false, attached: 1 })]);
  await freshStart("P5"); await sleep(600);
  const r3Start = await state();
  rv = await runsView();
  check(rv?.rows[0]?.chip === "이 앱에서 열림", `R3 칩 = 이 앱에서 열림 (${rv?.rows[0]?.chip})`);
  mark = await callMark();
  await focusStart(); await key("Enter"); await sleep(800);
  const r3 = await state();
  check(r3.tab === r2Tab && r3.focus === r2Pane && (await callsSince(mark, "open_ssh_session")).length === 0, `R3 Enter → 그 타일로 옮겨 감 · 새 접속 없음 (${r3Start.tab}→${r3.tab})`);
  const left = await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.residentWindowTabs().find(t => t.id === '${r3Start.tab}'); return t ? walk(t.root, []).map(p => p.kind).join(',') : null; })()`);
  check(left === "start", `R3 시작 화면은 그대로 남는다 (${left})`);

  // R4 쥔 타일이 있으면 스트림을 이어받지 않는다(새 스트림으로 함께 본다)
  await setRuns(true, [RUN("aynx-3", "attached", { attached: 1, clients: 1, streamFree: true })]);
  await freshStart("P5"); await sleep(600);
  mark = await callMark();
  await focusStart(); await key("Enter"); await sleep(1200);
  const r4 = await tilePane();
  const o4 = (await callsSince(mark, "open_ssh_session")).at(-1)?.[2] ?? {};
  check(r4?.kind === "ssh" && r4.tmux === "aynx-3" && r4.stream !== "s-aynx-3" && o4.attachOnly === true && o4.streamId === r4.stream, `R4 그 스트림을 이 앱 타일(R2)이 쥐고 있다 → 새 스트림 · 그래도 붙기만 (${r4?.stream})`);

  // R5 끝난 세션 → 알림 · 시작 화면으로 되돌아오고 그 줄이 빠진다
  await setRuns(true, [RUN("aynx-7", "idle"), RUN("aynx-8", "idle")]);
  await ev(`window.__gone = ['aynx-7']; true`);
  await freshStart("P5"); await sleep(600);
  const r5Start = await state();
  await focusStart(); await key("Enter"); await sleep(1800);
  const r5 = await state();
  const toastSeen = await ev(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('aynx-7 세션이 이미 끝났습니다'))`);
  rv = await runsView();
  check(r5.tab === r5Start.tab && r5.panes.length === 1 && r5.panes[0].kind === "start" && r5.panes[0].start?.projectId === "P5" && r5.panes[0].start?.folder === "~/svc" && r5.panes[0].start?.host === "dev-01", `R5 [tmux-gone] → 같은 자리에 그 시작 화면 (${JSON.stringify(r5.panes)})`);
  check(toastSeen === true, "R5 알림 = aynx-7 세션이 이미 끝났습니다");
  check(rv?.rows.map((r) => r.name).join(",") === "aynx-8" && rv.rows[0].sel === "true", `R5 그 줄은 빠지고 남은 첫 줄이 골라져 있다 (${JSON.stringify(rv?.rows.map((r) => r.name))})`);

  // R6 확인 전 — 칸 머리 · 칩 · 안내 줄 · ⋯ 없음
  await setRuns(false, [RUN("aynx-3", "unchecked"), RUN("aynx-5", "unchecked", { agent: "codex" })]);
  await freshStart("P5"); await sleep(600);
  rv = await runsView();
  check(rv?.count === "확인 전" && rv.rows.every((r) => r.chip === "확인 전" && !r.menu) && rv.note === "누르면 접속해서 확인한 뒤 엽니다." && rv.rows[0].open, `R6 확인 전 — 머리 · 칩 · 안내 줄 · ⋯ 없음 · [열기]는 있다 (${JSON.stringify(rv)})`);
  console.log("capture:", await shot("pstart-runs-unchecked.png"));

  // R7 ⋯ → [세션 끄기] — 확인 창을 거쳐 끄고 줄을 지운다
  await setRuns(true, [RUN("aynx-3", "idle", { windows: 2 }), RUN("aynx-5", "idle")]);
  await freshStart("P5"); await sleep(600);
  await ev(`${PS}.querySelector('[data-start-run="aynx-3"] [data-run-act="menu"]').click()`); await sleep(300);
  const menuItems = await ev(`[...document.querySelectorAll('[data-start-run-menu="aynx-3"] [role="menuitem"]')].map((b) => b.textContent.trim()).join('|')`);
  check(menuItems === "세션 끄기", `R7 ⋯ 메뉴 = [세션 끄기] 하나 (${menuItems})`);
  mark = await callMark();
  await ev(`document.querySelector('[data-run-menu-act="kill"]').click()`); await sleep(500);
  dlg = await dialog();
  check(dlg?.title === "tmux 세션 끄기" && (await callsSince(mark, "ssh_tmux_kill")).length === 0, `R7 먼저 확인 창(타일 tmux 모달과 같은 글) (${JSON.stringify(dlg)})`);
  await answer("Ok");
  const kills = await callsSince(mark, "ssh_tmux_kill");
  rv = await runsView();
  check(kills.length === 1 && kills[0][2].name === "aynx-3" && typeof kills[0][2].id === "number" && rv?.rows.map((r) => r.name).join(",") === "aynx-5", `R7 [끄기] → ssh_tmux_kill(aynx-3) · 그 줄이 빠진다 (${JSON.stringify(kills.map((k) => k[2]))} · ${JSON.stringify(rv?.rows.map((r) => r.name))})`);

  // R7b 이 앱 타일이 붙은 세션 — 끄기 확인 창이 그 타일을 "다른 클라이언트" 로 세지 않는다
  await setRuns(true, [RUN("aynx-3", "app", { attached: 1, appStreams: ["s-tile"] })]);
  await freshStart("P5"); await sleep(600);
  await ev(`${PS}.querySelector('[data-start-run="aynx-3"] [data-run-act="menu"]').click()`); await sleep(300);
  mark = await callMark();
  await ev(`document.querySelector('[data-run-menu-act="kill"]').click()`); await sleep(500);
  const ownText = await ev(`${DLG}?.textContent.replace(/\\s+/g, ' ') ?? ''`);
  check(ownText.includes("이 앱의 타일 1개") && !ownText.includes("다른 클라이언트"), `R7b 이 앱 타일은 다른 클라이언트로 세지 않는다 (${ownText})`);
  const cancelChoice = ((await dialog())?.choices ?? []).find((c) => c.endsWith(":취소"))?.split(":")[0];
  await answer(cancelChoice);
  check((await callsSince(mark, "ssh_tmux_kill")).length === 0, `R7b 취소하면 끄지 않는다 (${cancelChoice})`);

  // R8 칸이 없는 자리 — 장부가 비었을 때 · tmux 끈 원격 프로젝트 · 로컬 프로젝트
  await setRuns(true, []);
  await freshStart("P5"); await sleep(600);
  check((await runsView()) === null, "R8 장부가 비면 칸이 없다");
  await setRuns(true, [RUN("aynx-3", "idle")]);
  // 뒤 탭에 남은 svc 시작 화면도 산 세션이 바뀌면 다시 묻는다 — 그 폴더의 물음만 센다
  const askedFor = async (from, folder) => (await callsSince(from, "ssh_tmux_runs")).filter((c) => c[2].folder === folder).length;
  const closeActive = () => ev(`(async () => { const w = await ${tabsMod}; const t = w.activeTab(); if (t) w.closeTab(t.id); })()`);
  mark = await callMark();
  await freshStart("P2"); await sleep(600);
  const apiAsks = (await callsSince(mark, "ssh_tmux_runs")).filter((c) => c[2].folder === "~/api");
  check((await runsView()) === null && apiAsks.length >= 1 && apiAsks.every((c) => c[2].sessionId === null), `R8 tmux 를 끈 원격 프로젝트(api)는 남은 채팅 실행만 묻는다 — tmux 줄 없음 · 서버 확인 없음 (${JSON.stringify(apiAsks.map((c) => c[2]))})`);
  await closeActive(); await sleep(300);
  mark = await callMark();
  await freshStart("P4"); await sleep(600);
  check((await runsView()) === null && (await askedFor(mark, "C:\\src\\infra")) === 0, "R8 로컬 프로젝트는 묻지도 않는다");
  // 뒤의 "규칙 4" 판은 infra 탭이 없어야 선다
  await closeActive(); await sleep(300);
  await setRuns(false, []);
}

// ── ⑦ 재개가 갈 자리 ────────────────────────────────────────────────────────
// 1. 같은 폴더의 시작 화면 — 다른 탭을 보고 있어도 그 자리로
await freshStart("P1");
const r1Start = await state();
await freshStart("P3"); // 다른 탭을 본다
await ev(`(async () => { const c = await ${convMod}; c.openConversationById('claude', '${id(5)}', false); })()`); await sleep(700);
const r1 = await state();
check(r1.tab === r1Start.tab && r1.n === r1Start.n + 1 && r1.panes.length === 1 && r1.panes[0].autorun === `claude --resume ${id(5)}`, `규칙 1 — 같은 폴더의 시작 화면을 그 자리에서 (${r1Start.tab}→${r1.tab} · n ${r1Start.n}→${r1.n} · ${r1.panes.length} · ${r1.panes[0]?.autorun})`);
// 4. 그 폴더와 무관한 탭에서 feat-y 대화 → 새 탭(워크트리 탭이 아직 없다)
await ev(`(async () => { const c = await ${convMod}; c.openConversationById('claude', '${id(20)}', false); })()`); await sleep(700);
const r4 = await state();
check(r4.n === r1.n + 1 && r4.panes.length === 1 && r4.panes[0].cwd === "C:/src/proj-wt/feat-y" && r4.title === "aynx · feat-y", `규칙 4 — 새 탭 · 범위 이름 제목 (${r4.n} · ${r4.title})`);
// 2. 그 워크트리의 탭 — 다른 탭을 보다가 같은 워크트리의 다른 대화를 분기
await ev(`(async () => { const w = await ${tabsMod}; w.selectTab('${r1.tab}'); })()`); await sleep(300);
await ev(`(async () => { const c = await ${convMod}; c.openConversationById('claude', '${id(21)}', true); })()`); await sleep(700);
const r2 = await state();
check(r2.tab === r4.tab && r2.n === r4.n && r2.panes.length === 2 && r2.panes.some((p) => p.autorun === `claude --resume ${id(21)} --fork-session`) && r2.focus === r2.panes.find((p) => p.autorun?.includes(id(21)))?.id, `규칙 2 — 그 워크트리의 탭에 타일 하나 더 · 그 타일로 (${r2.panes.length})`);
// 3. 지금 탭이 빈 launcher → 그 자리 (기타 폴더의 대화)
await newEmptyTab();
const r3Before = await state();
check(r3Before.panes.length === 1 && r3Before.panes[0].kind === "start" && !r3Before.panes[0].start, "준비: 빈 탭(launcher)");
await ev(`(async () => { const c = await ${convMod}; c.openConversationById('claude', '${id(30)}', false); })()`); await sleep(700);
const r3 = await state();
check(r3.tab === r3Before.tab && r3.n === r3Before.n && r3.panes.length === 1 && r3.panes[0].autorun === `claude --resume ${id(30)}` && r3.title === "~/scratch", `규칙 3 — launcher 자리 · 탭 제목 = 범위 이름 (${r3.title})`);
// 4'. 지금 탭이 바쁜 탭이면 새 탭 (infra 대화 — 워크트리 탭도 시작 화면도 없다)
await ev(`(async () => { const c = await ${convMod}; c.openConversationById('claude', '${id(40)}', false); })()`); await sleep(700);
const r5 = await state();
check(r5.n === r3.n + 1 && r5.title === "infra", `규칙 4 — 바쁜 탭에서는 새 탭 (${r5.title})`);

// ── ② 팔레트 — 밖에서 열린 대화는 Enter 가 그 대화의 기록 시트로 ─────────────────
// 앞선 판은 대시보드 "지난 대화" 의 그 줄로 데려갔다 — 그 덩어리는 4dda594(2026-09-28)에 빠졌고, 지금은 시트가
// 펼쳐지고 시트의 [재개]가 한 번 묻는다(`openConversationById` · docs/log/2026-09-28-dashboard-session-cards.md).
await ev(`Object.values(window.__convo).flat().find(x => x.title === 'Busy elsewhere').updatedAt = Date.now() - 20000`);
{
  const CTRL = 2;
  const VW = `document.querySelector('[data-convo-viewer]')`;
  await key("KeyP", CTRL | SHIFT, "P"); await sleep(500);
  await send("Input.insertText", { text: "대화 Busy" }); await sleep(600);
  const palRow = await ev(`(() => { const r = document.querySelector('.palette [data-row]'); return r ? r.querySelector('.label').textContent.trim() + '|' + (r.querySelector('[data-conversation-elsewhere]')?.textContent.trim() ?? '') : null; })()`);
  check(palRow === "Busy elsewhere|밖에서 열림", `팔레트 줄에 알약 (${palRow})`);
  const before = await ev(`window.__launch.length`);
  await key("Enter"); await sleep(1200);
  const sheet = JSON.parse(await ev(`JSON.stringify({ palette: !!document.querySelector('.palette'), id: ${VW}?.dataset.convoViewer ?? null, pill: ${VW}?.querySelector('[data-pill="elsewhere"]')?.textContent.trim() ?? null })`));
  check(sheet.palette === false && sheet.id === id(8) && (await ev(`window.__launch.length`)) === before, `Enter → 재개 대신 그 대화의 기록 시트 (${JSON.stringify(sheet)})`);
  check(sheet.pill === "밖에서 열림", `시트 머리에도 알약 (${sheet.pill})`);
  await ev(`${VW}.querySelector('[data-act="resume"]').click()`); await sleep(300);
  const sconf = await ev(`${VW}?.querySelector('[data-viewer-confirm]')?.textContent.trim() ?? null`);
  check(sconf === "Aynx 밖에서 열려 있는 대화입니다 — 여기서도 재개하면 두 곳에서 이어 쓰게 됩니다" && (await ev(`window.__launch.length`)) === before, `시트 [재개] → 그 자리에서 확인 (${sconf})`);
  await ev(`${VW}.querySelector('[data-viewer-body]')?.focus()`);
  await key("Escape"); await sleep(300);
  check((await ev(`!!${VW}`)) === true && (await ev(`!!document.querySelector('[data-viewer-confirm]')`)) === false, "Escape → 확인만 거두고 시트는 남는다");
  // 포크는 묻지 않는다
  await ev(`${VW}.querySelector('[data-act="fork"]').click()`); await sleep(800);
  check((await ev(`JSON.stringify(window.__launch.at(-1))`)) === JSON.stringify({ agent: "claude", id: id(8), mode: "fork" }) && (await ev(`!!${VW}`)) === false, "[분기]은 묻지 않는다 · 시트가 닫힌다");
}
// 시작 화면 — 확인 뒤 한 번 더 Enter = 그래도 재개(그 자리)
await freshStart("P1");
{
  const b0 = await state();
  await focusStart(); await key("ArrowUp"); await key("Enter"); await key("Enter"); await sleep(700);
  const b1 = await state();
  check(b1.tab === b0.tab && b1.panes.length === 1 && b1.panes[0].autorun === `claude --resume ${id(8)}`, `확인 뒤 Enter = 그래도 재개 → 그 자리 (${b1.panes[0]?.autorun})`);
}

// ── ⑪ 기록 보기 (docs/log/2026-09-27-conversation-viewer.md) ─────────────────
{
  const VW = `document.querySelector('[data-convo-viewer]')`;
  await freshStart("P1");
  const v0 = await state();
  // 앞 단계들이 id(8) 을 열어 두었다(열림 줄이 처음 골라진다) — 열리지 않은 id(1) 을 고른다
  await ev(`${PS}.querySelector('[data-start-row="${id(1)}"]').focus()`); await sleep(200);
  const selRow = await ev(`document.activeElement?.dataset?.startRow ?? null`);
  await key("KeyV", 0, "ㅍ"); await sleep(600);
  const head = JSON.parse(await ev(`JSON.stringify({ id: ${VW}?.dataset.convoViewer ?? null, title: ${VW}?.querySelector('[data-viewer-title]')?.textContent.trim() ?? null, path: ${VW}?.querySelector('[data-viewer-path]')?.textContent.trim() ?? null, branch: ${VW}?.querySelector('[data-viewer-branch]')?.textContent.trim() ?? null, model: ${VW}?.querySelector('[data-viewer-model]')?.textContent.trim() ?? null, acts: [...(${VW}?.querySelectorAll('[data-viewer-acts] button') ?? [])].map(b => b.textContent.trim() + (b.classList.contains('btn-primary') ? '*' : '')).join('|'), call: window.__tr.at(-1) ?? null })`));
  console.log("viewer:", JSON.stringify(head));
  check(head.id === selRow && head.id === id(1) && head.title === "Fix the flaky build script", `V(한글 자판 ㅍ) → 고른 줄의 기록 시트 (${head.id} · ${head.title})`);
  check(head.path === "C:\\src\\proj" && head.branch === "⎇ main" && head.model === "Opus 5", `머리 — 폴더 · 브랜치 · 모델(표시 이름 — modelLabel) (${head.path} · ${head.branch} · ${head.model})`);
  // 삭제…(로컬 대화 — 2026-10-24 convo-rename)가 앞에 선다
  check(head.acts === "삭제…|분기|재개*", `머리의 동작 — 삭제… · 분기 · 재개(주 동작) (${head.acts})`);
  check(JSON.stringify(head.call) === JSON.stringify({ agent: "claude", id: id(1), before: null, limit: 40 }), `최신 쪽을 id 로만 부른다(경로 없음) (${JSON.stringify(head.call)})`);
  const body = JSON.parse(await ev(`(() => { const b = ${VW}.querySelector('[data-viewer-body]'); const it = [...b.querySelectorAll('[data-item]')]; return JSON.stringify({ n: it.length, kinds: [...new Set(it.map(x => x.dataset.item))].sort().join(','), last: it.at(-1)?.textContent.replace(/\\s+/g, ' ').trim().slice(0, 9), bottom: Math.abs(b.scrollHeight - b.clientHeight - b.scrollTop) < 4, scripts: document.querySelectorAll('[data-convo-viewer] script').length, pwned: window.__pwned ?? 0, shown: b.textContent.includes('<script>'), older: !!b.querySelector('[data-viewer-older]'), cut: it.at(-1)?.querySelector('.cut')?.textContent.trim() ?? null, focusIn: !!document.activeElement?.closest('[data-convo-viewer]') }); })()`));
  console.log("body:", JSON.stringify(body));
  // 도구 줄은 묶기(기본 켜짐)로 문장 줄 — 도구 하나뿐이어도 같은 모양
  check(body.n === 40 && body.kinds === "assistant,tool-fold,user" && body.last === "Answer 95", `한 쪽 40개 · 세 모양(생각 없음) · 최신이 맨 아래 (${body.n} · ${body.kinds} · ${body.last})`);
  check(body.bottom === true, "열면 맨 아래에서 시작");
  check(body.scripts === 0 && body.pwned === 0 && body.shown === true, `본문의 <script> 는 글자로만 (${body.scripts} · ${body.pwned})`);
  check(body.cut === "…잘림" && body.older === true && body.focusIn === true, `잘림 표시 · 이전 더 보기 · 키보드가 시트 안 (${body.cut})`);
  // 도구 줄 — 묶음 줄을 펴고 그 안의 도구 줄을 펼친다
  const fline = await ev(`(() => { const f = [...${VW}.querySelectorAll('[data-item="tool-fold"]')].at(-1); const b = f.querySelector('[data-tool-fold]'); const line = b.dataset.toolFold + ' | ' + b.textContent.replace(/\\s+/g, ' ').trim(); b.click(); return line; })()`);
  await sleep(200);
  const tline = await ev(`(() => { const t = [...${VW}.querySelectorAll('[data-tool-fold-rows] [data-item="tool"]')].at(-1); if (!t) return null; const line = t.querySelector('.tline').textContent.replace(/\\s+/g, ' ').trim() + ' | ' + t.querySelector('.tline').dataset.tool; t.querySelector('.tline').click(); return line; })()`);
  await sleep(200);
  const tb = await ev(`[...${VW}.querySelectorAll('[data-tool-fold-rows] [data-item="tool"]')].at(-1)?.querySelector('[data-tool-body]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null`);
  check(fline === "command | git status 실행" && tline === "git status 94 | Bash" && tb === "입력 git status 출력 On branch main …잘림", `묶음 줄 → 도구 한 줄 → 펼치면 입력 · 출력 발췌 (${fline} | ${tline} | ${tb})`);
  // 아래 항목 수 세기에 펼친 도구 줄이 끼지 않게 다시 접는다
  await ev(`[...${VW}.querySelectorAll('[data-item="tool-fold"] [data-tool-fold]')].at(-1).click()`);
  await sleep(200);
  check((await ev(`!!${VW}.querySelector('[data-item="thinking"]')`)) === false, "생각 줄은 없다");
  console.log("capture:", await shot("viewer.png"));
  // 이전 더 보기 — 두 번이면 처음까지
  await ev(`${VW}.querySelector('[data-viewer-older]').click()`); await sleep(400);
  const o1 = JSON.parse(await ev(`JSON.stringify({ n: ${VW}.querySelectorAll('[data-item]').length, call: window.__tr.at(-1) })`));
  check(o1.n === 80 && o1.call.before === 56, `이전 더 보기 → 커서 앞의 쪽을 앞에 (${o1.n} · before ${o1.call.before})`);
  await ev(`${VW}.querySelector('[data-viewer-older]').click()`); await sleep(400);
  const o2 = await ev(`JSON.stringify({ n: ${VW}.querySelectorAll('[data-item]').length, first: ${VW}.querySelector('[data-item]').textContent.replace(/\\s+/g, ' ').trim(), start: ${VW}.querySelector('[data-viewer-start]')?.textContent.trim() ?? null, older: !!${VW}.querySelector('[data-viewer-older]') })`);
  check(o2 === JSON.stringify({ n: 96, first: "Question 0 이미지 1개", start: "대화의 처음입니다", older: false }), `끝까지 → 처음 표시 (${o2})`);
  // Escape → 닫히고 키보드는 그 줄로
  await ev(`${VW}.querySelector('[data-viewer-body]').focus()`);
  await key("Escape"); await sleep(300);
  const back = JSON.parse(await ev(`JSON.stringify({ open: !!${VW}, row: document.activeElement?.dataset?.startRow ?? null, at: document.activeElement ? document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 40) : null })`));
  check(back.open === false && back.row === id(1), `Escape → 닫히고 키보드는 연 줄로 (${JSON.stringify(back)})`);
  check((await state()).panes[0].kind === "start", "시작 화면은 그대로");
  // 줄의 ⋯ 메뉴 [기록 보기] → 머리의 [재개] = 그 자리에서 재개(시트는 닫힌다)
  await ev(`${PS}.querySelector('[data-start-row="${id(1)}"]').dispatchEvent(new MouseEvent('mouseenter'))`); await sleep(200);
  await ev(`${PS}.querySelector('[data-start-row="${id(1)}"] [data-act="more"]').click()`); await sleep(200);
  await ev(`document.querySelector('[data-toolbar-menu] [data-menu-key="view"]').click()`); await sleep(500);
  check((await ev(`!!${VW}`)) === true, "줄의 [기록 보기] 단추도 같은 시트");
  await ev(`${VW}.querySelector('[data-act="resume"]').click()`); await sleep(700);
  const v1 = await state();
  check((await ev(`!!${VW}`)) === false && v1.tab === v0.tab && v1.panes.length === 1 && v1.panes[0].autorun === `claude --resume ${id(1)}`, `머리의 [재개] → 시트가 닫히고 그 자리에서 재개 (${v1.panes[0]?.autorun})`);
  // 팔레트 — Ctrl+Enter = 기록 보기
  const CTRL = 2;
  await key("KeyP", CTRL | SHIFT, "P"); await sleep(500);
  await send("Input.insertText", { text: "대화 Feature Y tests" }); await sleep(600);
  const hint = await ev(`document.querySelector('.palette [data-row].sel [data-keys]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null`);
  check(typeof hint === "string" && hint.startsWith("Ctrl+↵기록 보기"), `팔레트 대화 줄에 Ctrl ↵ 기록 보기 (${hint})`);
  const l0 = await ev(`window.__launch.length`);
  await key("Enter", CTRL); await sleep(700);
  const pv = JSON.parse(await ev(`JSON.stringify({ palette: !!document.querySelector('.palette'), id: ${VW}?.dataset.convoViewer ?? null, focusIn: !!document.activeElement?.closest('[data-convo-viewer]'), at: document.activeElement ? document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 40) : null })`));
  check(pv.palette === false && pv.id === id(21) && pv.focusIn && (await ev(`window.__launch.length`)) === l0, `Ctrl+Enter → 팔레트가 닫히고 기록 시트 · 재개하지 않는다 (${JSON.stringify(pv)})`);
  await key("Escape"); await sleep(300);
  check((await ev(`!!${VW}`)) === false, "Escape → 닫힘");
  // (대시보드 "지난 대화" 줄의 V · Escape 는 4dda594 에 그 줄과 함께 빠졌다.)
}

// ── ⑥ 0 이 되어도 화면 유지 ────────────────────────────────────────────────
await freshStart("P1");
const z0 = await state();
await ev(`window.__convo['c:\\\\src\\\\proj'] = []`);
await ev(`(async () => { const c = await ${convMod}; await c.loadConversations(); })()`); await sleep(400);
const z1 = await state();
const emptyLine = await ev(`${PS}?.querySelector('[data-start-empty]')?.textContent.trim() ?? null`);
const keysNow = await ev(`${PS}?.querySelector('[data-start-keys]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null`);
const showAll = await ev(`${PS}?.querySelector('[data-start-show-project]')?.textContent.trim() ?? null`);
check(z1.tab === z0.tab && z1.panes[0].kind === "start" && emptyLine === "이 워크트리에서 나눈 대화가 아직 없습니다" && keysNow === "Tab 범위 S C X 새로 시작" && showAll === null, `다시 읽어 0 이어도 화면은 그대로 · 빈 상태는 아이콘 · 글만(범위는 칩) (${emptyLine} · ${keysNow} · ${showAll})`);

// ── ⑨ 저장 — 주소만, 제목 없음 ──────────────────────────────────────────────
await sleep(2500);
const saved = await ev(`(() => { const c = window.__calls.filter(c => c[0] === 'workspaces_apply' && c[1]?.mutation?.op === 'putTabs').at(-1); return c ? JSON.stringify(c[1]) : null; })()`);
check(typeof saved === "string" && saved.includes("startProject") && saved.includes("projectId") && !/Fix the flaky|Busy elsewhere|Conversation \d|Feature Y|Scratch question/.test(saved), `workspaces.json 에는 주소만 · 대화 제목 없음 (${saved ? saved.length + " B" : "저장 없음"})`);

// ── 라이트 캡처 ──────────────────────────────────────────────────────────────
await ev(`window.__convo['c:\\\\src\\\\proj'] = window.__convo['c:\\\\src\\\\proj'] ?? []`);
await freshStart("P4");
const modeMod = importApp("mode.svelte.ts");
await ev(`(async () => { const m = await ${modeMod}; m.setAppMode('light'); })()`); await sleep(500);
check((await state()).panes[0].kind === "start", "infra(대화 1) → 시작 화면 · 시작 명령이 없으면 R 도 없다");
check((await ev(`[...${PS}.querySelectorAll('[data-start-action]')].map(b => b.dataset.startAction).join(',')`)) === "shell,claude,codex", "시작 명령 단추 없음");
console.log("capture:", await shot("pstart-light.png"));
await ev(`(async () => { const m = await ${modeMod}; m.setAppMode('dark'); })()`); await sleep(300);

// ── Ⓑ 채팅으로 열기 — 설정 [ai] chat_tile 끔/켬 (docs/log/2026-11-28-chat-tile-stage2-contract.md 5-4) ─────────
const ALT = 1;
const INFRA_KEY = `window.__convo['c:\\\\src\\\\infra']`;
await ev(`(() => { const L = ${INFRA_KEY}; const b = L[0]; L.push({ ...b, id: '${id(41)}', title: 'Infra second', updatedAt: b.updatedAt - 60_000 }, { ...b, id: '${id(42)}', title: 'Infra third', updatedAt: b.updatedAt - 120_000 }); })()`);
const chatCount = async () => ev(`(async () => { const w = await ${tabsMod}; ${WALK} return w.currentWorkspaceTabs().flatMap(t => walk(t.root, [])).filter(p => p.kind === 'chat').length; })()`);
const startActs = async () => ev(`[...${PS}.querySelectorAll('[data-start-acts] [data-act]')].map(b => b.dataset.act + ':' + [...b.classList].filter(c => !/^s(velte)?-/.test(c)).join('.') + (b.disabled ? '!' : '')).join('|')`);
const startSel = async () => ev(`${PS}?.querySelector('[data-start-row].selected')?.dataset.startRow ?? null`);
const selectStart = async (rid) => { await focusStart(); for (let i = 0; i < 6 && (await startSel()) !== rid; i++) await key("ArrowDown"); };
const chatState = async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.activeTab(); return JSON.stringify({ tab: t.id, panes: walk(t.root, []).map(p => ({ id: p.id, kind: p.kind, chat: p.chat ?? null })), focus: w.paneOf(t) }); })()`));
const setChat = async (on) => { await ev(`(async () => { const s = await ${setMod}; s.setChatTile(${on}); })()`); await sleep(200); };

// B4 끔 → 오늘 그대로
await setChat(false);
await freshStart("P4");
await selectStart(id(41));
check((await startActs()) === "more:btn.btn-ghost.btn-sm.more|resume:btn.btn-primary.btn-sm", `B4 끔 → [⋯][재개] 그대로 (${await startActs()})`);
check((await ev(`!!${PS}.querySelector('[data-start-chat-key]')`)) === false, "B4 끔 → 바닥 줄 그대로");
await key("Enter", ALT); await sleep(400);
check((await ev(`window.__ctOpen.length`)) === 0 && (await state()).panes[0].kind === "start", "B4 끔 → Alt+Enter 는 아무것도 하지 않는다");

// B1 켬 → 줄 단추 셋
await setChat(true);
await freshStart("P4");
await selectStart(id(41));
check((await startActs()) === "more:btn.btn-ghost.btn-sm.more|resume:btn.btn-primary.btn-sm.open|resume-chat:btn.btn-secondary.btn-sm.open", `B1 켬 → [⋯][터미널(강조)][채팅] (${await startActs()})`);
const nameOf = async (act, rid = id(41)) => JSON.parse(await ev(`(() => { const b = ${PS}.querySelector('[data-start-row="${rid}"] [data-act="${act}"]'); const r = b.getBoundingClientRect(); return JSON.stringify({ aria: b.getAttribute('aria-label'), title: b.title, text: b.textContent.trim(), shown: b.innerText.trim(), icon: !!b.querySelector('svg'), w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
const bT = await nameOf("resume"), bC = await nameOf("resume-chat"), bM = await nameOf("more");
check(bT.aria === "터미널 (Enter)" && bC.aria === "채팅 (Alt+Enter)" && bT.title === bT.aria && bC.title === bC.aria && bT.shown === "터미널" && bC.shown === "채팅" && bT.icon && bC.icon, `B1 넓은 목록 = 아이콘 + 글자 · 이름은 aria-label · 말풍선 (${JSON.stringify([bT.aria, bT.title, bC.aria, bC.title])})`);
check([bT, bC].every((b) => b.w > bM.w && b.h === bM.h && b.top === bM.top), `B1 [⋯] 와 같은 높이 · 한 줄 · 글자만큼 넓다 (${JSON.stringify([bM, bT, bC].map((b) => [b.w, b.h, b.top]))})`);
// 말풍선 — 앱 툴팁 층이 title 을 data-tip 으로 옮겨 그린다
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: bC.x, y: bC.y }); await sleep(900);
const tipNow = await ev(`[...document.querySelectorAll('.tip')].map(x => x.textContent.trim()).join('|')`);
// 말풍선은 끝의 "(조합)" 을 키 글자로 따로 그린다
check(tipNow.includes("채팅") && tipNow.includes("Alt+Enter"), `B1 [채팅] 위 말풍선 (${tipNow})`);
console.log("capture:", await shot("pstart-chat-tip.png"));
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(300);
const pkeys = await ev(`${PS}.querySelector('[data-start-keys]').textContent.replace(/\\s+/g, ' ').trim()`);
check(pkeys.includes("Enter 터미널 Alt+Enter 채팅"), `B1 바닥 줄 = 두 길의 이름(터미널 · 채팅) (${pkeys})`);
console.log("capture:", await shot("pstart-chat.png"));

// B2 [채팅으로 열기] → 시작 화면 자리를 채팅 잎이 갈음
const b0 = await chatState();
await ev(`${PS}.querySelector('[data-start-row="${id(41)}"] [data-act="resume-chat"]').click()`); await sleep(1200);
let b1 = await chatState();
let co = JSON.parse(await ev(`JSON.stringify(window.__ctOpen)`));
check(co.length === 1 && JSON.stringify(co[0].mode) === JSON.stringify({ kind: "resume", conv: id(41) }), `B2 chat_tile_open{resume} (${JSON.stringify(co[0]?.mode)})`);
check(b1.tab === b0.tab && b1.panes.length === 1 && b1.panes[0].kind === "chat" && b1.panes[0].chat.conv === id(41) && b1.focus === b1.panes[0].id, `B2 그 자리 = 채팅 잎 (${JSON.stringify(b1.panes)})`);

// B5 열림 줄 = [⋯][타일로 가기] — 가기도 같은 크기의 아이콘 단추 · 이름은 aria-label · 말풍선
await freshStart("P4");
await selectStart(id(41));
const goActs = await startActs();
check(goActs === "more:btn.btn-ghost.btn-sm.more|goto:btn.btn-primary.btn-sm.open", `B5 열림 줄 → [⋯][타일로 가기(강조)] (${goActs})`);
const bG = await nameOf("goto"), bM2 = await nameOf("more");
check(bG.aria === "타일로 가기 (Enter)" && bG.title === bG.aria && bG.shown === "타일로 가기" && bG.icon, `B5 가기 — 아이콘 + 글자 · aria-label · 말풍선 (${JSON.stringify([bG.aria, bG.title, bG.text])})`);
check(bG.h === bM2.h && bG.top === bM2.top, `B5 [⋯] 와 같은 높이 · 한 줄 (${JSON.stringify([bM2, bG].map((b) => [b.w, b.h, b.top]))})`);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: bG.x, y: bG.y }); await sleep(900);
const goTip = await ev(`[...document.querySelectorAll('.tip')].map(x => x.textContent.trim()).join('|')`);
check(goTip.includes("타일로 가기") && goTip.includes("Enter"), `B5 [가기] 위 말풍선 (${goTip})`);
console.log("capture:", await shot("pstart-goto-tip.png"));
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(300);

// B7 단추 모양은 목록 폭을 따른다 — 넓으면 아이콘 + 글자, 440px 아래면 아이콘만(강조색 · 이름 유지)
const listW = async () => ev(`(() => { const l = ${PS}.querySelector('.rows'); const cs = getComputedStyle(l); return Math.round(l.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); })()`);
/** 제목 칸이 남은 폭 — 한글 12자 기준을 잰다 */
const titleRoom = async (rid) => ev(`(() => { const r = ${PS}.querySelector('[data-start-row="${rid}"]'); const m = r.querySelector('.main'); return Math.round(m.getBoundingClientRect().width); })()`);
const hangul12 = await ev(`(() => { const s = document.createElement('span'); s.style.cssText = 'position:absolute;visibility:hidden;font-family:var(--font-ui);font-size:var(--t-sm);white-space:nowrap'; s.textContent = '가나다라마바사아자차카타'; ${PS}.appendChild(s); const w = s.getBoundingClientRect().width; s.remove(); return Math.round(w); })()`);
await selectStart(id(42));
const wideW = await listW();
const wB = { t: await nameOf("resume", id(42)), c: await nameOf("resume-chat", id(42)) };
console.log(`B7 잼 — 넓은 목록 ${wideW}px · 제목 칸 ${await titleRoom(id(42))}px · 단추 폭 터미널 ${wB.t.w} · 채팅 ${wB.c.w} · ⋯ ${(await nameOf("more", id(42))).w} · 한글 12자 ${hangul12}px`);
console.log("capture:", await shot("pstart-convo-btns-wide.png"));
check(wideW >= 440 && wB.t.shown === "터미널" && wB.c.shown === "채팅", `B7 넓은 목록(${wideW}px) = 글자 보임`);
for (const vw of [560, 520, 500]) {
  await send("Emulation.setDeviceMetricsOverride", { width: vw, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);
  console.log(`B7 잼 — 창 ${vw} · 목록 ${await listW()}px · 제목 칸 ${await titleRoom(id(42))}px · 한글 12자 ${hangul12}px · 글자 ${(await nameOf("resume", id(42))).shown !== ""}`);
}
await send("Emulation.setDeviceMetricsOverride", { width: 440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(600);
const nW = await listW();
const nB = { t: await nameOf("resume", id(42)), c: await nameOf("resume-chat", id(42)), m: await nameOf("more", id(42)) };
const nCls = await startActs();
console.log("capture:", await shot("pstart-convo-btns-narrow.png"));
check(nW < 440 && nB.t.shown === "" && nB.c.shown === "" && nB.t.icon && nB.c.icon && nB.t.aria === "터미널 (Enter)" && nB.c.aria === "채팅 (Alt+Enter)" && nB.t.w === nB.m.w && nB.c.w === nB.m.w && nCls.includes("resume:btn.btn-primary.btn-sm.open"), `B7 좁은 목록(${nW}px) = 아이콘만 · 강조색 · aria-label 유지 · [⋯] 와 같은 폭 (${JSON.stringify([nB.t.w, nB.c.w, nB.m.w])} ${nCls})`);
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);

// ── Ⓣ 새로 시작의 모양(`[ai] launch_form`) · 우클릭 모양 메뉴 · 템플릿 AI 칸 = 모양 무관 ─────────────────────
const TPL_CHAT_ID = "ct-00000000-0000-0000-0000-000000000000";
const tplMod = importApp("app/tab-templates.svelte.ts");
const setForm = async (form) => { await ev(`(async () => { const s = await ${setMod}; s.setAiLaunchForm('${form}'); })()`); await sleep(200); };
/** 지금 탭의 잎 — 모양 · 실행 줄 · 폴더 · 셸 · 채팅 명세 */
const leaves = async () => JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.activeTab(); return JSON.stringify({ tab: t.id, title: t.name ?? t.title, focus: w.paneOf(t), panes: walk(t.root, []).map(p => ({ id: p.id, kind: p.kind, autorun: p.autorun ?? null, cwd: p.cwd ?? null, shell: p.shell ?? null, inject: !!p.injectMcpToken, chat: p.chat ?? null })) }); })()`));
const clickAct = async (act) => { await ev(`${PS}.querySelector('[data-start-action="${act}"]').click()`); await sleep(1000); };
const rightClick = async (sel) => {
  const r = JSON.parse(await ev(`(() => { const b = ${PS}.querySelector('${sel}'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "right", buttons: type === "mousePressed" ? 2 : 0, clickCount: 1 });
  await sleep(400);
};
const formMenu = async () => JSON.parse(await ev(`(() => { const m = document.querySelector('[data-start-form-menu]'); if (!m) return 'null'; return JSON.stringify({ ai: m.dataset.startFormMenu, title: m.querySelector('.menu-title')?.textContent.trim(), rows: [...m.querySelectorAll('[role="menuitem"]')].map(b => b.dataset.launchForm + ':' + b.querySelector('.form-name').textContent.trim() + (b.dataset.default !== undefined ? '*' + b.querySelector('.menu-kbd').textContent.trim() : '')), focus: document.activeElement?.dataset?.launchForm ?? null }); })()`));
const consoleErrors = [];
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") consoleErrors.push(d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200)); });

// T1 템플릿 없이 — 누르기 = 설정의 기본 모양
await setChat(true);
await setForm("terminal");
await freshStart("P4");
await clickAct("claude");
let L = await leaves();
check(L.panes.length === 1 && L.panes[0].kind === "local" && L.panes[0].autorun === "claude" && L.panes[0].inject && L.panes[0].cwd === "C:\\src\\infra", `T1 기본 = 터미널 → [Claude Code] = 터미널 AI 타일 (${JSON.stringify(L.panes)})`);
await setForm("chat");
await freshStart("P4");
await clickAct("claude");
L = await leaves();
check(L.panes.length === 1 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "claude" && L.panes[0].chat?.cwd === "C:\\src\\infra" && !L.panes[0].chat?.conv && L.focus === L.panes[0].id, `T1 기본 = 채팅 → [Claude Code] = 그 자리 채팅 타일 · 폴더 = 시작 화면 폴더 (${JSON.stringify(L.panes)})`);
await freshStart("P4");
await focusStart();
await key("KeyX", 0, "x"); await sleep(800);
L = await leaves();
check(L.panes.length === 1 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "codex", `T1 기본 = 채팅 → 글자 키 X = Codex 채팅 타일 (${JSON.stringify(L.panes.map((p) => [p.kind, p.chat?.cli]))})`);

// T1b 기본 = 채팅 → 지난 대화 줄도 — 강조색 · 바닥 줄 · Shift+Enter 분기 = 그 자리 채팅 타일
await freshStart("P4");
await selectStart(id(42));
const t1bKeys = await ev(`${PS}.querySelector('[data-start-keys]').textContent.replace(/\\s+/g, ' ').trim()`);
check((await startActs()) === "more:btn.btn-ghost.btn-sm.more|resume:btn.btn-secondary.btn-sm.open|resume-chat:btn.btn-primary.btn-sm.open" && t1bKeys.includes("Enter 채팅 Alt+Enter 터미널"), `T1b 기본 = 채팅 → [채팅] 강조색 · 바닥 줄 (${await startActs()} · ${t1bKeys})`);
const t1bLaunch = await ev(`window.__launch.length`);
await key("Enter", SHIFT); await sleep(1200);
L = await leaves();
check(L.panes.length === 1 && L.panes[0].kind === "chat" && L.panes[0].chat?.forkFrom === id(42) && (await ev(`window.__launch.length`)) === t1bLaunch, `T1b Shift+Enter 분기 = 그 자리 채팅 타일 (${JSON.stringify(L.panes.map((p) => [p.kind, p.chat?.forkFrom]))})`);

// T2 우클릭 = 독과 같은 모양 메뉴(두 줄 · 기본 표시) · 항목이 실제로 연다
await freshStart("P4");
await rightClick('[data-start-action="claude"]');
let fm = await formMenu();
check(fm && fm.ai === "claude" && fm.title === "Claude Code" && JSON.stringify(fm.rows) === JSON.stringify(["terminal:터미널", "chat:채팅*기본"]) && fm.focus === "terminal", `T2 우클릭 → 메뉴 두 줄 · 기본(채팅) 표시 · 첫 줄 포커스 (${JSON.stringify(fm)})`);
console.log("capture:", await shot("pstart-form-menu.png"));
await key("Escape"); await sleep(200);
check((await formMenu()) === null && (await state()).panes[0].kind === "start", "T2 Escape → 메뉴만 닫힌다");
consoleErrors.length = 0;
const errBefore = errors.length;
await rightClick('[data-start-action="claude"]');
await ev(`document.querySelector('[data-start-form-menu] [data-launch-form="terminal"]').click()`); await sleep(1000);
L = await leaves();
check((await formMenu()) === null && L.panes.length === 1 && L.panes[0].kind === "local" && L.panes[0].autorun === "claude" && L.panes[0].inject, `T2 [터미널로 열기] → 메뉴가 닫히고 터미널 AI 타일 (${JSON.stringify(L.panes)})`);
await setForm("terminal");
await freshStart("P4");
await rightClick('[data-start-action="codex"]');
fm = await formMenu();
check(fm && JSON.stringify(fm.rows) === JSON.stringify(["terminal:터미널*기본", "chat:채팅"]), `T2 기본 = 터미널이면 기본 표시도 터미널 (${JSON.stringify(fm?.rows)})`);
await ev(`document.querySelector('[data-start-form-menu] [data-launch-form="chat"]').click()`); await sleep(1000);
L = await leaves();
check(L.panes.length === 1 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "codex", `T2 [채팅으로 열기] → Codex 채팅 타일 (${JSON.stringify(L.panes.map((p) => [p.kind, p.chat?.cli]))})`);
check(consoleErrors.length === 0 && errors.length === errBefore, `T2 메뉴로 열기 — 콘솔 오류 · 예외 0 (${JSON.stringify(consoleErrors)})`);

// T3 채팅 못 받는 단추는 메뉴 없음 — 셸 · 채팅 모양 설정 끔 · 원격 프로젝트
await freshStart("P4");
await rightClick('[data-start-action="shell"]');
check((await formMenu()) === null && (await state()).panes[0].kind === "start", "T3 셸 단추 → 메뉴 없음");
await setChat(false);
await setForm("chat");
await rightClick('[data-start-action="claude"]');
check((await formMenu()) === null, "T3 채팅 타일 끔 → AI 단추에도 메뉴 없음");
await clickAct("claude");
L = await leaves();
check(L.panes[0].kind === "local" && L.panes[0].autorun === "claude", `T3 채팅 타일 끔 → 설정이 채팅이어도 터미널 (${L.panes[0].kind})`);
await setChat(true);
await freshStart("P2");
await sleep(400);
// 원격 프로젝트 — Claude · Codex 는 그 호스트에서 도는 채팅 타일도 연다(2026-12-11) · 채팅 모양에는 에이전트 활성화를 묻지 않는다
await ev(`window.__hostAgent = null`);
await ev(`(async () => (await ${hostsMod}).refreshHosts())()`); await sleep(600);
await rightClick('[data-start-action="claude"]');
fm = await formMenu();
check(fm && fm.ai === "claude" && JSON.stringify(fm.rows) === JSON.stringify(["terminal:터미널", "chat:채팅*기본"]), `T3 원격 프로젝트 → Claude 도 모양 메뉴(채팅 = 그 호스트) (${JSON.stringify(fm?.rows)})`);
const ctOpen0 = Number(await ev(`(window.__ctGone = true, window.__ctOpen.length)`));
await ev(`document.querySelector('[data-start-form-menu] [data-launch-form="chat"]').click()`); await sleep(1500);
L = await leaves();
const rOpen = JSON.parse(await ev(`JSON.stringify(window.__ctOpen.slice(${ctOpen0}))`));
await ev(`(window.__ctGone = false, 1)`);
check((await dialog()) === null && L.panes.length === 1 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "claude" && L.panes[0].chat?.host?.alias === "dev-01" && L.panes[0].chat?.cwd === "~/api",
  `T3 원격 [채팅으로 열기] → 묻는 상자 없이 그 호스트의 채팅 타일(폴더 = 프로젝트 폴더) (${JSON.stringify(L.panes.map((p) => p.chat ?? p.kind))})`);
check(rOpen.length === 1 && rOpen[0].host === "dev-01" && rOpen[0].adhoc === null && rOpen[0].ssh?.hostKeyDecision === null && rOpen[0].ssh?.password === null && JSON.stringify(rOpen[0].mode) === JSON.stringify({ kind: "fresh", cwd: "~/api" }),
  `T3 chat_tile_open{host: dev-01 · 관문 답 없음 · fresh ~/api} (${JSON.stringify(rOpen)})`);

// 템플릿 — 1 = 터미널 AI 칸 · 2 = 채팅 AI 칸
await ev(`window.__tpl = JSON.stringify({ version: 1, templates: [
  { id: 't-1', name: 'Dev tab', projectId: 'P4', root: { dir: 'row', ratio: 0.5, a: { kind: 'local', shell: 'pwsh', autorun: 'claude --model opus', cwd: './api' }, b: { kind: 'local', shell: 'pwsh' } }, savedAt: Date.now() - 3600000 },
  { id: 't-2', name: 'Chat tab', projectId: 'P4', root: { dir: 'row', ratio: 0.5, a: { kind: 'chat', chat: { chatId: '${TPL_CHAT_ID}', cli: 'codex', model: 'gpt-5', effort: 'high', cwd: './api', permMode: 'auto' } }, b: { kind: 'local', shell: 'pwsh' } }, savedAt: Date.now() - 3600000 },
] })`);
await ev(`(async () => (await ${tplMod}).reloadTabTemplates())()`); await sleep(300);
const arm = async (digit) => { await freshStart("P4"); await focusStart(); await key(`Digit${digit}`, 0, String(digit)); await sleep(300); return ev(`${PS}.querySelector('[data-armed]')?.dataset.startTemplate ?? null`); };
const second = (p) => p.kind === "local" && p.shell === "pwsh" && p.autorun === null;

// T4 채팅 칸만 든 템플릿도 고른 채 선다
check((await arm(2)) === "t-2" && (await state()).panes[0].kind === "start", "T4 채팅 AI 칸만 든 템플릿 → 곧장 열지 않고 고른 채");

// T5 고른 채 + AI 단추(다른 모양) → 첫 AI 칸만 그 모양 · 나머지 칸 그대로
await setForm("chat");
await arm(1);
await clickAct("claude");
L = await leaves();
check(L.panes.length === 2 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "claude" && L.panes[0].chat?.cwd === "C:\\src\\infra\\api" && !L.panes[0].chat?.conv && second(L.panes[1]) && L.title === "Dev tab", `T5 터미널 칸 + 채팅 모양 Claude → 첫 칸 = 채팅(칸의 상대 폴더) · 둘째 칸 그대로 (${JSON.stringify(L.panes)})`);
await setForm("terminal");
await arm(2);
await clickAct("codex");
L = await leaves();
check(L.panes.length === 2 && L.panes[0].kind === "local" && L.panes[0].autorun === "codex" && L.panes[0].cwd === "C:\\src\\infra\\api" && L.panes[0].inject && L.panes[0].shell === "pwsh" && second(L.panes[1]), `T5 채팅 칸 + 터미널 모양 Codex → 첫 칸 = 터미널 AI 타일 (${JSON.stringify(L.panes)})`);
await arm(1);
await rightClick('[data-start-action="codex"]');
check((await ev(`${PS}.querySelector('[data-armed]')?.dataset.startTemplate ?? null`)) === "t-1", "T5 우클릭 메뉴를 열어도 고르기는 남는다");
await ev(`document.querySelector('[data-start-form-menu] [data-launch-form="chat"]').click()`); await sleep(1200);
L = await leaves();
check(L.panes.length === 2 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "codex" && second(L.panes[1]), `T5 고른 채 메뉴 [채팅으로 열기] → 첫 칸 = Codex 채팅 (${JSON.stringify(L.panes.map((p) => [p.kind, p.chat?.cli ?? p.autorun]))})`);
await arm(1);
await clickAct("claude");
L = await leaves();
check(L.panes[0].kind === "local" && L.panes[0].autorun === "claude --model opus" && second(L.panes[1]), `T5 같은 모양 · 같은 CLI → 저장된 그대로(추가 인자) (${L.panes[0].autorun})`);

// T6 같은 모양 · 같은 CLI 의 채팅 칸 = 저장된 그대로 — 열 때마다 새 chatId · 대화 없음, 저장하면 자리 id 로 돌아간다
await setForm("chat");
const openChatTpl = async () => { await arm(2); await clickAct("codex"); await sleep(300); return (await leaves()).panes.find((p) => p.kind === "chat")?.chat ?? null; };
const c1 = await openChatTpl();
const c2 = await openChatTpl();
check(!!c1 && !!c2 && c1.chatId !== c2.chatId && ![c1.chatId, c2.chatId].includes(TPL_CHAT_ID) && !c1.conv && !c2.conv, `T6 두 번 열면 서로 다른 새 chatId · 대화 없음 (${JSON.stringify([c1?.chatId, c2?.chatId, c1?.conv, c2?.conv])})`);
check(c1?.cli === "codex" && c1?.model === "gpt-5" && c1?.effort === "high" && c1?.permMode === "auto" && c1?.cwd === "C:\\src\\infra\\api", `T6 템플릿 값 · 폴더 풀기 (${JSON.stringify(c1)})`);
const tplRoot = JSON.parse(await ev(`(async () => { const m = await ${tplMod}; const w = await ${tabsMod}; m.openTabTemplateSave(w.activeTab().id); const f = m.tabTemplateSaveForm(); m.cancelTabTemplateSave(); return JSON.stringify(f?.root ?? null); })()`));
const tplChat = tplRoot?.a?.chat ?? tplRoot?.chat ?? null;
check(tplChat?.chatId === TPL_CHAT_ID && tplChat?.cwd === "./api" && !("conv" in tplChat) && !("seen" in tplChat), `T6 저장 미리보기 = 자리 id · 상대 폴더 (${JSON.stringify(tplRoot)})`);

// T7 고른 채 + 지난 대화 [채팅으로 열기] → 템플릿이 열리고 첫 AI 칸 = 그 대화의 채팅 타일(저장이 터미널이어도)
await setForm("terminal");
const armedT7 = await arm(1);
await selectStart(id(42));
await key("Enter", ALT); await sleep(1500);
L = await leaves();
co = JSON.parse(await ev(`JSON.stringify(window.__ctOpen)`));
const open42 = co.filter((c) => c.mode?.kind === "resume" && c.mode.conv === id(42));
check(armedT7 === "t-1" && open42.length === 1 && L.panes.length === 2 && L.panes[0].kind === "chat" && L.panes[0].chat?.conv === id(42) && L.panes[0].chat?.chatId === open42[0].chat && second(L.panes[1]) && L.title === "Dev tab", `T7 chat_tile_open{resume ${id(42).slice(-2)}} → 템플릿 · 첫 칸 = 그 대화 채팅 · 둘째 칸 그대로 (${JSON.stringify(L.panes.map((p) => [p.kind, p.chat?.conv ?? p.autorun]))})`);
check((await ev(`window.__launch.filter(l => l.id === '${id(42)}').length`)) === 0, "T7 터미널 명세를 묻지 않는다");
await freshStart("P4");
await selectStart(id(42));
check((await ev(`${PS}.querySelector('[data-start-row="${id(42)}"]')?.dataset.state`)) === "open", "T7 그 대화 = 열림(연결 표)");

// T8 고른 채 + 재개 → 저장이 채팅이어도 터미널 AI 타일 + 재개 줄
// 앞 판들이 연 대화와 겹치지 않게 새 대화 하나
await ev(`(() => { const L = ${INFRA_KEY}; const b = L[0]; L.push({ ...b, id: '${id(43)}', title: 'Infra fourth', updatedAt: b.updatedAt - 180_000 }); })()`);
await ev(`(async () => { const m = await ${convMod}; await m.loadConversations(); })()`);
const armedT8 = await arm(2);
await selectStart(id(43));
await key("Enter"); await sleep(1200);
L = await leaves();
check(L.panes.length === 2 && L.panes[0].kind === "local" && armedT8 === "t-2" && L.panes[0].autorun === `claude --resume ${id(43)}` && L.panes[0].cwd === "C:\\src\\infra" && L.panes[0].inject && second(L.panes[1]) && L.title === "Chat tab", `T8 채팅 칸 + 재개 → 터미널 AI 타일 · 재개 줄 · 대화 폴더 (${JSON.stringify(L.panes)})`);

// T9 팔레트로 열기 = 저장된 모양 그대로
await ev(`(async () => { const m = await ${tplMod}; await m.openTabTemplate('t-2', { kind: 'newTab' }); })()`); await sleep(1000);
L = await leaves();
check(L.panes.length === 2 && L.panes[0].kind === "chat" && L.panes[0].chat?.cli === "codex" && L.panes[0].chat?.model === "gpt-5" && second(L.panes[1]), `T9 팔레트 — 채팅 칸 그대로 (${JSON.stringify(L.panes.map((p) => p.kind))})`);
await ev(`(async () => { const m = await ${tplMod}; await m.openTabTemplate('t-1', { kind: 'newTab' }); })()`); await sleep(1000);
L = await leaves();
check(L.panes[0].kind === "local" && L.panes[0].autorun === "claude --model opus" && second(L.panes[1]), `T9 팔레트 — 터미널 칸 그대로 (${L.panes[0].autorun})`);

await setForm("terminal");
await ev(`window.__tpl = null`);
await ev(`(async () => (await ${tplMod}).reloadTabTemplates())()`);
// Ⓐ 지난 대화 줄의 스웜 표식 — 표식 넷 · 서버 자리의 Codex 조정자 대화가 저장소(이 폴더) 줄로 · 스웜 하나에 줄 하나 ·
// 끝난 스웜 줄 Enter = 그 자리에 채팅 타일(재개 · 스웜 구간) + 오른쪽 진행 칸
{
  const SERVER = "C:/Users/me/AppData/Roaming/aynx-dev/producer/pc-1";
  const QK = "C:/src/quiet";
  const pid = (i) => "0199aaaa-0000-4000-8000-" + String(i).padStart(12, "0");
  const conv = (i, agent, cwd, ago) => ({ agent, id: pid(i), cwd, branch: null, title: "Album convo " + i, titleSource: "prompt", startedAt: Date.now() - ago - 3600_000, updatedAt: Date.now() - ago, model: null, forkedFrom: null, cwdExists: true });
  const run = (runId, extra) => ({ runId, name: runId, state: "running", orphaned: false, gen: 1, createdAt: Date.now() - 7200_000, updatedAt: Date.now(), repo: QK, latestSeq: 1,
    taskCount: 1, taskStates: {}, attemptCount: 1, coordinatorAttached: true, origin: { by: "human", producer: "pc-" + runId }, running: { write: 1, judge: 0 }, hold: null,
    adoptable: { restore: false, autoResume: false, why: "running" }, coordinatorChat: "pc-" + runId, producers: ["pc-" + runId], producerConvs: [], merged: false, approvalsPending: 0, worktreesLeft: 1, wake: null, ...extra });
  const RUNS = [
    run("r-live", { producerConvs: [pid(1), pid(2)] }),
    run("r-appr", { producerConvs: [pid(3)], approvalsPending: 2 }),
    run("r-pause", { producerConvs: [pid(4)], state: "paused" }),
    run("r-merge", { producerConvs: [pid(5)], state: "done", worktreesLeft: 2, coordinatorAttached: false }),
    run("r-merged", { producerConvs: [pid(6)], state: "done", merged: true, worktreesLeft: 2, coordinatorAttached: false }),
  ];
  await ev(`(() => {
    window.__orchRuns = ${JSON.stringify(RUNS)};
    window.__convo['c:\\\\src\\\\quiet'] = [${JSON.stringify(conv(3, "claude", "C:\\src\\quiet", 2 * 60_000))}];
    window.__albumOthers = ${JSON.stringify([conv(1, "codex", SERVER, 60 * 60_000), conv(2, "codex", SERVER, 60_000), conv(4, "codex", SERVER, 3 * 60_000), conv(5, "codex", SERVER, 4 * 60_000), conv(6, "codex", SERVER, 5 * 60_000)])};
  })()`);
  await ev(`(async () => { const o = await ${importApp("app/orch-coordinators.svelte.ts")}; await o.refreshCoordinators(); const m = await ${convMod}; await m.loadConversations(); })()`);
  await freshStart("P3"); await sleep(400);
  const rowsA = JSON.parse(await ev(`JSON.stringify([...${PS}.querySelectorAll('[data-start-row]')].map(r => { const m = r.querySelector('[data-convo-album]'); return [r.dataset.startRow, r.dataset.album ?? null, m?.dataset.convoAlbum ?? null, m?.dataset.convoAlbumN ?? null, m?.textContent.trim() ?? null]; }))`));
  console.log("swarm rows:", JSON.stringify(rowsA));
  const want = [[pid(2), "r-live", "live", null, "스웜 · 진행 중"], [pid(3), "r-appr", "approval", "2", "스웜 · 승인 대기 2"], [pid(4), "r-pause", "paused", null, "스웜 · 멈춤"],
    [pid(5), "r-merge", "merge", null, "스웜 · 병합 대기"], [pid(6), "r-merged", null, null, null]];
  check(JSON.stringify(rowsA) === JSON.stringify(want), "Ⓐ 표식 넷 · 병합한 스웜은 표식 없음 · 서버 자리 Codex 조정자 대화가 이 폴더에");
  check(!rowsA.some((r) => r[0] === pid(1)), "Ⓐ 스웜 하나에 줄 하나 — 갈라지기 전 조정자 대화(pid1)는 숨김");
  await shot("pstart-album-marks.png");
  const open0 = Number(await ev(`window.__ctOpen.length`));
  await selectStart(pid(5));
  await key("Enter"); await sleep(1200);
  const LA = await leaves();
  const runLeaf = JSON.parse(await ev(`(async () => { const w = await ${tabsMod}; ${WALK} const t = w.activeTab(); return JSON.stringify(walk(t.root, []).filter(p => p.kind === 'run').map(p => p.run?.runId ?? null)); })()`));
  const opened = JSON.parse(await ev(`JSON.stringify(window.__ctOpen.slice(${open0}).map(o => [o.cli, o.mode?.kind, o.mode?.conv, o.mode?.cwd ?? null]))`));
  check(LA.panes.length === 2 && LA.panes[0].kind === "chat" && LA.panes[0].chat?.conv === pid(5) && LA.panes[0].chat?.albums?.[0]?.runId === "r-merge" && JSON.stringify(runLeaf) === JSON.stringify(["r-merge"]),
    `Ⓐ 끝난 스웜 줄 Enter → 그 자리 채팅 타일(스웜 구간) + 오른쪽 진행 칸 (${JSON.stringify(LA.panes.map((p) => [p.kind, p.chat?.conv ?? null]))} · ${JSON.stringify(runLeaf)})`);
  check(JSON.stringify(opened) === JSON.stringify([["codex", "resume", pid(5), QK]]), `Ⓐ 재개 = 같은 CLI · 저장소 폴더 (${JSON.stringify(opened)})`);
  await shot("pstart-album-open.png");
  await ev(`(() => { window.__orchRuns = []; window.__albumOthers = []; delete window.__convo['c:\\\\src\\\\quiet']; })()`);
  await ev(`(async () => { const o = await ${importApp("app/orch-coordinators.svelte.ts")}; await o.refreshCoordinators(); })()`);
}

// 끝 — 만든 탭을 걷고 빈 탭 하나
await ev(`(async () => { const w = await ${tabsMod}; for (const t of [...w.currentWorkspaceTabs()]) w.closeTab(t.id); })()`); await sleep(400);
await newEmptyTab();

console.log(errors.length ? "exceptions:\n  " + errors.join("\n  ") : "no exceptions");
check(errors.length === 0, `예외 0 (${errors.length})`);
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
ws.close();
process.exit(failed === 0 ? 0 : 1);
