// 시작 화면 — 시계 · 런처 편집, 실행, 한글 IME와 팔레트 위치, 탭 유무에 따른 배치.
// node scripts/dev/run-harness.mjs launcher-harness.mjs <outdir> --size 1100x800
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { reloadBoot } from "./boot-wait.mjs";
import { ALL_START_WIDGETS } from "./start-widgets-seed.mjs";
import fs from "node:fs";
import path from "node:path";
const outDir = process.argv[2] ?? ".";
fs.mkdirSync(outDir, { recursive: true });
const port = process.argv[3] ?? process.env.CDP_PORT ?? "9224";
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const pagePort = process.env.PAGE_PORT ?? "1420";
const t = list.find((x) => x.type === "page" && x.url.includes(`localhost:${pagePort}`));
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? "EXC " + (r.result.exceptionDetails.exception?.description ?? "").split("\n")[0] : r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); const p = path.join(outDir, name); fs.writeFileSync(p, Buffer.from(r.result.data, "base64")); return p; };
let failed = 0;
const check = (ok, label) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };
await send("Page.enable"); await send("Runtime.enable");
const errors = [];
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "?"); });

await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  const cbs = new Map(); let n = 0; window.__calls = []; let nextSession = 100;
  window.__listeners = {};
  // 가짜 Rust 방송 — agent-signal-fake.mjs 가 이것으로 쏜다
  window.__emit = (event, payload) => (window.__listeners[event] ?? []).forEach((h) => cbs.get(h)?.({ event, id: h, payload }));
  // 앱 모듈을 URL 로 다시 찾는다(importApp) — 기본 버퍼(250)는 모듈 수보다 작아 뒤에 올린 모듈이 빠진다.
  performance.setResourceTimingBufferSize(5000);
  // 빈 사용자 판(⑧)은 sessionStorage 표식으로 고른다 — 이력·프로젝트·즐겨찾기가 없다.
  const EMPTY = sessionStorage.getItem('launcher-empty') === '1';
  try {
    // 값 끝의 빈칸은 앱이 다시 저장하면 사라진다.
    localStorage.setItem('aynx:start-widgets', ${JSON.stringify(ALL_START_WIDGETS + " ")});
    localStorage.removeItem('aynx:start-clock');
    if (EMPTY) localStorage.removeItem('aynx:favorites');
    else localStorage.setItem('aynx:favorites', JSON.stringify([{ kind: 'host', alias: 'web-01' }]));
    // 최근 연 워크트리 둘 — feat-x(2시간 전, 살아 있다) · gone(폴더가 없다 → local_stat 이 실패해 조용히 빠진다)
    // (docs/log/2026-09-27-launcher-worktrees.md)
    if (EMPTY) localStorage.removeItem('aynx:projects:recentOpens');
    else localStorage.setItem('aynx:projects:recentOpens', JSON.stringify([
      { projectId: 'P1', worktree: 'C:\\\\src\\\\proj-wt\\\\feat-x', label: 'feat-x', at: Date.now() - 2 * 3600e3 },
      { projectId: 'P1', worktree: 'C:\\\\src\\\\proj-wt\\\\gone', label: 'gone', at: Date.now() - 3 * 3600e3 },
    ]));
  } catch {}
  const host = (name, ip) => ({ name, host_name: ip, user: 'root', port: 22, identity_file: null, proxy_jump: null, meta: { tags: [], forwards: [], icon: null } });
  const HOSTS = [host('web-01', '10.0.0.1'), host('dev-01', '10.0.0.2'), host('db-02', '10.0.0.3'), host('stage', '10.0.0.4')];
  const META = { tags: [], forwards: [], color: null, icon: null, group: null, scrollback: null, on_connect: null, log: false, shell_integration: null, tmux: false };
  const NOW = Date.now();
  const ok = (ago, count) => ({ last_ok_at: NOW - ago, last_fail_at: null, last_fail_cause: null, last_fail_message: null, count });
  const HISTORY = EMPTY ? {} : { 'web-01': ok(2 * 60e3, 12), 'dev-01': ok(60 * 60e3, 4), 'db-02': ok(26 * 3600e3, 2) };
  const PROJECTS = EMPTY ? [] : [
    { id: 'P1', name: 'aynx', host: null, path: 'C:\\\\src\\\\proj', shell: null, command: 'claude', tmux: false },
    { id: 'P2', name: 'api', host: 'dev-01', path: '~/api', shell: null, command: 'claude', tmux: false },
    { id: 'P3', name: 'infra', host: null, path: 'C:\\\\src\\\\infra', shell: null, command: '', tmux: false },
  ];
  const answers = {
    list_hosts: { hosts: HOSTS, warnings: [] },
    get_host_meta: META, list_group_meta: {}, list_host_meta: {},
    // 백엔드 라벨은 일부러 화면 이름과 다르다 — 셸 단은 id 로 지금 언어의 이름을 고른다(shellInfoLabel)
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }, { id: 'wsl:Ubuntu', label: 'Ubuntu (WSL)' }, { id: 'cmd', label: 'Command Prompt' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'codex', name: 'Codex', command: 'codex', installed: true }],
     load_snippets: null, 
     save_snippets: null, 
    load_settings: {}, save_settings: null,
    project_set_agent: null,
    host_history_list: HISTORY,
    projects_list: PROJECTS,
    git_worktree_list: [], ssh_remote_home: '/root',
    session_stats: { bytes: 0 }, local_cwd: null, ssh_cwd: null,
    report_session: null, update_session_context: null, push_session_block: null,
    drop_session: null, drop_ssh: null, resize_session: null, resize_ssh: null,
    write_session: null, write_ssh: null, send_keepalive: 12,
    session_info: { auth: 'publickey', keyLabel: null, jump: null, banner: null, connectedAt: Date.now() },
    reap_window_sessions: null, vault_status: 'none', vault_list: [],
    mcp_status: { clis: [] },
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
      if (cmd === 'open_ssh_session') return Promise.resolve({ id: nextSession++, tmux: null });
      if (cmd === 'local_stat') return String(args?.path).includes('gone') ? Promise.reject(new Error('not found')) : Promise.resolve({ name: 'x', kind: 'dir' });
      // aynx 시작 화면이 목록을 읽는다 — 읽힌 목록에 없는 최근 워크트리는 빠지므로 feat-x 를 싣는다(gone 은 없다)
      if (cmd === 'git_worktree_list' && args?.repo === 'C:\\\\src\\\\proj') return Promise.resolve([
        { path: 'C:\\\\src\\\\proj', branch: 'main', head: 'a1', bare: false, detached: false },
        { path: 'C:\\\\src\\\\proj-wt\\\\feat-x', branch: 'feat-x', head: 'b2', bare: false, detached: false },
      ]);
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
` });
await ev(`sessionStorage.removeItem('launcher-empty')`);
await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
await reloadBoot(send, ev, { timeout: 45000 });

const VK = { Enter: 13, Escape: 27, Backspace: 8, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, F10: 121 };
const key = async (code, modifiers = 0, k = code) => { const vk = code.startsWith("Key") ? code.charCodeAt(3) : VK[code] ?? 0; for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, modifiers, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(type === "keyDown" && k.length === 1 ? { text: k } : {}) }); await sleep(200); };
const importApp = (file) => `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
/** 보이는 launcher (여러 탭이면 활성 탭의 것) */
const L = `[...document.querySelectorAll('[data-launcher]')].find(el => el.getClientRects().length > 0)`;
const newStartTab = async () => { await key("KeyT", 10, "T"); await sleep(900); };
/** 위젯 하나의 줄 이름 · 뒷글자 */
const untouched = async () => (await ev(`localStorage.getItem('aynx:start-widgets')`)) === ALL_START_WIDGETS + " ";
const stored = async () => JSON.parse((await ev(`localStorage.getItem('aynx:start-widgets')`)) ?? "null");
/** 화면의 위젯 사각형 */
const rectOf = (kind) => ev(`(() => { const r = ${L}?.querySelector('[data-start-widget="${kind}"]')?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, w: r.width, h: r.height } : null; })()`);
const centerOf = (sel) => ev(`(() => { const e = ${L}.querySelector('${sel}'); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const mouse = (type, x, y, button = "left", buttons = 1) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && buttons === 0 ? "none" : button, buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
/** 손잡이를 (dx, dy) 만큼 끈다 — 놓기 직전에 `during()` 으로 화면을 본다 */
const dragBy = async (sel, dx, dy, during) => {
  const c = await centerOf(sel);
  if (!c) return { missing: true };
  const [x, y] = c;
  await mouse("mouseMoved", x, y, "none", 0);
  await mouse("mousePressed", x, y);
  for (let i = 1; i <= 6; i++) { await mouse("mouseMoved", x + (dx * i) / 6, y + (dy * i) / 6); await sleep(16); }
  await sleep(120);
  const mid = during ? await during() : null;
  await mouse("mouseReleased", x + dx, y + dy, "left", 0);
  await sleep(250);
  return mid;
};
/** 판의 빈 자리 우클릭 — 판 왼쪽 위 모서리 근처(처음 배치 · 정리 배치의 위젯은 가운데에 선다) */
const rightClickEmpty = async () => {
  const r = await ev(`(() => { const r = ${L}.getBoundingClientRect(); return [r.left + 60, r.top + 40]; })()`);
  await mouse("mouseMoved", r[0], r[1], "none", 0);
  await mouse("mousePressed", r[0], r[1], "right", 2);
  await mouse("mouseReleased", r[0], r[1], "right", 0);
  await sleep(300);
  return r;
};
const overlapFree = (rs) => rs.every((a, i) => rs.every((b, j) => i === j || a.left + a.w <= b.left || b.left + b.w <= a.left || a.top + a.h <= b.top || b.top + b.h <= a.top));
/** 칸 없이 연 자리 = 타일 캔버스 기준 — [판 가운데 − 캔버스 가운데, 판 위 − (캔버스 위 + 캔버스 높이 12%)] (1px 안) */
const canvasDiff = () => ev(`(() => { const p = document.querySelector('.palette')?.getBoundingClientRect(); const c = document.querySelector('[data-tile-canvas]')?.getBoundingClientRect(); if (!p || !c) return null; return [p.left + p.width / 2 - (c.left + c.width / 2), p.top - (c.top + c.height * 0.12)].map(v => Math.round(v * 10) / 10); })()`);
const within1 = (d) => Array.isArray(d) && d.every((v) => Math.abs(v) <= 1);

const tabsMod = importApp("app/tabs.svelte.ts");
const kinds = () => ev(`[...${L}.querySelectorAll('[data-start-widget]')].map(e => e.dataset.startWidget).join('|')`);
const actions = () => ev(`[...${L}.querySelectorAll('[data-action]')].map(e => e.dataset.action).join('|')`);
const click = async (selector) => {
  check(await ev(`(() => { const b = document.querySelector('${selector}'); if (!b || b.disabled) return false; b.click(); return true; })()`) === true, selector);
  await sleep(200);
};
const launcherMenu = async () => {
  const [x, y] = await centerOf('[data-start-widget="launcher"]');
  await mouse("mouseMoved", x, y, "none", 0);
  await mouse("mousePressed", x, y, "right", 2);
  await mouse("mouseReleased", x, y, "right", 0);
  await sleep(250);
};
await sleep(600);
check(await kinds() === "clock|launcher" && await untouched(), "시계와 런처, 저장값 유지");
check(await actions() === "ai:codex|terminal|folder", "감지한 에이전트와 기본 동작");
await shot("launcher-dark.png");
await launcherMenu();
await click('[data-launch-menu="search"]');
check(await ev(`!${L}.querySelector('[data-quick-start] .search')`) && (await stored()).widgets[1].only === "actions", "검색창 숨기기");
await launcherMenu();
await click('[data-launch-menu="search"]');
await launcherMenu();
await click('[data-launch-menu="choose"]');
await click('[data-launch-choice="ai:codex"]');
await click('[data-launch-choice="terminal"]');
await click('[data-launch-choice="terminal"]');
await click('[data-launch-menu="save"]');
check(await actions() === "folder|terminal", "선택한 순서대로 표시");
await launcherMenu();
await click('[data-launch-menu="choose"]');
await click('[data-launch-menu="auto"]');
check(await actions() === "ai:codex|terminal|folder", "자동 구성 복원");
await ev(`${L}.querySelector('[data-quick-start] .search').click()`); await sleep(400);
check(await ev(`!!document.querySelector('.palette input.q')`), "검색창으로 팔레트 열기");
await key("Escape");
const b = await ev(`window.__calls.length`);
await ev(`${L}.querySelector('[data-action="terminal"]').click()`); await sleep(1200);
check(await ev(`window.__calls.slice(${b}).some(c => c[0] === 'open_local_session')`), "터미널 열기");
check((await ev(`!!${L}`)) === false, "시작 타일이 셸 타일로 교체됐다");

// ── ⑤ 글자를 치면 팔레트 — 기본 자리에 ───────────────────────────────────────
await newStartTab();
await key("KeyW", 0, "w"); await sleep(500);
const pal = await ev(`(() => { const i = document.activeElement; return i && i.tagName === 'INPUT' ? i.value : null; })()`);
check(pal === "w", `'w' → 팔레트가 'w' 를 실은 채 열린다 (${pal})`);
let dp = await canvasDiff();
check(within1(dp), `시작 화면에서 연 팔레트 = 기본 자리(캔버스 가운데 · 위 12%) (차 ${JSON.stringify(dp)})`);
await key("KeyE", 0, "e"); await sleep(200);
check((await ev(`document.activeElement?.value`)) === "we", "이어 친 글자가 뒤에 붙는다(커서가 끝에)");
await key("Escape"); await sleep(400);
check(await ev(`!!document.activeElement?.closest('[data-launcher]')`), "팔레트를 닫으면 포커스가 시작 화면으로");

// ── ⑤-4 포커스 주인 · 한글 IME 모의 ───────────────────────────────────────────
const act = () => ev(`(() => { const a = document.activeElement; return { holder: !!a?.hasAttribute('data-ime-proxy'), q: !!a?.matches('.palette input.q'), value: a?.value ?? null, tile: a?.hasAttribute('data-tile-focus') ?? false }; })()`);
await ev(`${L}.querySelector('[data-ime-proxy]').focus()`);
let a = await act();
check(a.holder && a.tile && a.value === "", `포커스 = 숨은 입력칸(편집 요소 · 타일의 키보드 몸) (${JSON.stringify(a)})`);
await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "KeyG", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
for (const c of ["ㅎ", "하", "한", "한ㄱ", "한그", "한글"]) {
  await send("Input.imeSetComposition", { text: c, selectionStart: c.length, selectionEnd: c.length });
  await sleep(60);
}
const mirrored = await ev(`JSON.stringify({ pal: !!document.querySelector('.palette'), q: document.querySelector('.palette input.q')?.value, holder: !!document.activeElement?.hasAttribute('data-ime-proxy') })`);
check(mirrored === JSON.stringify({ pal: true, q: "한글", holder: true }), `조합 중 = 팔레트가 비춘다 · 포커스는 주인에 (${mirrored})`);
await send("Input.insertText", { text: "한글" }); await sleep(150);
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Process", code: "KeyG", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
await key("ArrowDown");
a = await act();
check(a.q && a.value === "한글", `조합 아닌 첫 키(↓) → 팔레트 입력칸이 '한글' 을 넘겨받는다 (${JSON.stringify(a)})`);
await key("Escape"); await sleep(400);
a = await act();
check(a.holder && a.value === "" && (await ev(`!!document.querySelector('.palette')`)) === false, `Escape = 팔레트 닫고 주인으로 · 칸은 비어 있다 (${JSON.stringify(a)})`);
await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "KeyG", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
await send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 }); await sleep(60);
await send("Input.insertText", { text: "한" }); await sleep(100);
await key("KeyA", 0, "a"); a = await act();
check(a.q && a.value === "한a", `확정 뒤 라틴 글자 → '한a' (${a.value})`);
await key("Backspace"); a = await act();
check(a.q && a.value === "한", `Backspace 는 팔레트 입력칸에서 (${a.value})`);
await key("Escape"); await sleep(400);
await key("KeyG", 0, "g"); await key("KeyI", 0, "i"); await sleep(200);
a = await act();
check(a.q && a.value === "gi", `라틴 'gi' = 예전 그대로 'gi' (${a.value})`);
await key("Escape"); await sleep(400);
const nLaunchers = await ev(`document.querySelectorAll('[data-launcher]').length`);
await key("KeyT", 10, "T"); await sleep(900);
check((await ev(`document.querySelectorAll('[data-launcher]').length`)) === nLaunchers + 1 && (await act()).holder, "주인 위에서도 전역 단축키(Ctrl+Shift+T = 새 탭)가 먹는다");

// ── ⑤-3 팔레트는 어디서 열든 기본 자리 — 상태바 넷 · 독 · 대시보드 · 터미널 탭 · 분할 · 125% ─────────────
const setMod = importApp("src/lib/settings.svelte.ts");
const setBar = async (pos) => { await ev(`(async () => (await ${setMod}).setStatusBar('${pos}'))()`); await sleep(600); };
// 2026-10-18 통합 독 — 상태바 팔레트 칸은 걷히고 독 머리 아이콘 줄의 팔레트 단추가 같은 일을 한다
const barItem = `document.querySelector('.dock [data-dock-tool="palette"]')`;
for (const pos of ["left", "bottom"]) {
  await setBar(pos);
  await key("KeyP", 10, "P"); await sleep(500);
  dp = await canvasDiff();
  check(within1(dp), `시작 화면 · 상태바 ${pos} · Ctrl+Shift+P → 기본 자리 (차 ${JSON.stringify(dp)})`);
  if (pos === "left") console.log("capture:", await shot("launcher-key-left.png"));
  await key("Escape"); await sleep(400);
  await ev(`(async()=>{const e=performance.getEntriesByType('resource').map(r=>r.name).find(u=>u.includes('app/dock.svelte'));(await import(e)).openDock('alerts');})()`); await sleep(300);
  // 독 머리 줄의 팔레트 단추는 2026-10-24 화면 잠금 단추가 그 자리를 받으며 걷혔다 — 있으면 보고, 없으면 건너뛴다
  const hasItem = await ev(`!!${barItem}`);
  if (!hasItem) console.log(`SKIP 상태바 ${pos} · 독 머리 줄에 팔레트 단추가 없다(2026-10-24 걷힘)`);
  if (hasItem) {
    await ev(`${barItem}.click()`); await sleep(500);
    dp = await canvasDiff();
    check(within1(dp), `상태바 ${pos} · 독 팔레트 단추 → 기본 자리 (차 ${JSON.stringify(dp)})`);
    await key("Escape"); await sleep(400);
  }
}
await setBar("top");
const conMod = importApp("app/console.svelte.ts");
await ev(`(async () => (await ${conMod}).openConsole())()`); await sleep(600);
await ev(`(async () => (await ${importApp("app/overlays.svelte.ts")}).openPalette(''))()`); await sleep(500);
dp = await canvasDiff();
check(within1(dp), `대시보드 위 → 기본 자리 (차 ${JSON.stringify(dp)})`);
await key("Escape"); await sleep(400);
await ev(`(async () => (await ${conMod}).closeConsole())()`); await sleep(600);
await ev(`${L}.querySelector('[data-action="terminal"]').click()`); await sleep(1200);
check((await ev(`!!${L}`)) === false, "터미널 탭이 활성 — 보이는 launcher 없음");
const dockMod = importApp("app/dock.svelte.ts");
for (const pos of ["left", "right", "top", "bottom"]) {
  await setBar(pos);
  for (const dock of [false, true]) {
    if (dock) { await ev(`(async () => (await ${dockMod}).openDock('hosts'))()`); await sleep(500); }
    // 독이 떠 있으면 포커스가 독의 입력칸이라 조합이 창 핸들러에 안 온다(편집 필드 가드) — 액션을 직접 부른다
    if (dock) await ev(`(async () => (await ${importApp("app/overlays.svelte.ts")}).togglePalette())()`);
    else await key("KeyP", 10, "P");
    await sleep(500);
    dp = await canvasDiff();
    const w = await ev(`Math.round(document.querySelector('.palette').getBoundingClientRect().width)`);
    check(within1(dp) && w === 560, `터미널 탭 · 상태바 ${pos}${dock ? " · 독 열림" : ""} · Ctrl+Shift+P → 캔버스 가운데 · 위 12% · 560 (차 ${JSON.stringify(dp)}, 폭 ${w})`);
    if (pos === "left" && !dock) console.log("capture:", await shot("palette-default-left.png"));
    await key("Escape"); await sleep(400);
    if (dock) { await ev(`(async () => (await ${dockMod}).closeDock(false))()`); await sleep(400); }
  }
}
await setBar("top");
// 분할 안의 시작 타일에서 타자 → 그래도 기본 자리(타일 자리가 아니다)
await newStartTab();
await ev(`${L}.querySelector('[data-action="terminal"]').click()`); await sleep(1200);
await ev(`(async () => { const w = await ${tabsMod}; const s = await ${importApp("src/lib/session.ts")}; w.openPaneHere(s.newStartPane()); })()`); await sleep(1200);
const splitW = await ev(`Math.round(${L}.getBoundingClientRect().width)`);
const splitScale = await ev(`Number(${L}.querySelector('[data-start-scale]')?.getAttribute('data-start-scale'))`);
const splitNarrow = await ev(`${L}.hasAttribute('data-start-narrow')`);
check(splitW < 1000 && !splitNarrow && splitScale >= 0.5 && splitScale <= 1, "분할 안에서 위젯 배율 조정");
const splitRects = await Promise.all(["clock", "launcher"].map(rectOf));
const splitBox = await ev(`(() => { const r = ${L}.getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height }; })()`);
check(splitRects.every((r) => r && r.left >= splitBox.left - 0.5 && r.left + r.w <= splitBox.left + splitBox.w + 0.5) && overlapFree(splitRects), `줄어든 위젯이 타일 안 · 겹치지 않는다 (${JSON.stringify(splitRects.map((r) => Math.round(r?.w ?? 0)))})`);
check(splitRects[0].top < splitRects[1].top, "분할 후에도 시계 아래 런처");
check((await ev(`${L}.scrollWidth <= ${L}.clientWidth`)) === true, "가로로는 굴리지 않는다(넘침 없음)");
await ev(`${L}.querySelector('[data-ime-proxy]').focus()`);
await key("KeyW", 0, "w"); await sleep(500);
dp = await canvasDiff();
check(within1(dp), `분할 안에서 연 팔레트도 기본 자리 (차 ${JSON.stringify(dp)})`);
await key("Escape"); await sleep(400);
// UI 크기 125% — 웹뷰 확대와 같은 좌표계: 1100×800 창이 CSS 880×640 · dpr 1.25
await send("Emulation.setDeviceMetricsOverride", { width: 880, height: 640, deviceScaleFactor: 1.25, mobile: false }); await sleep(700);
await key("KeyP", 10, "P"); await sleep(500);
const inView = await ev(`(() => { const p = document.querySelector('.palette').getBoundingClientRect(); return p.bottom <= innerHeight && p.right <= innerWidth && p.left >= 0; })()`);
check(inView === true, "125% 에서 판이 화면 안");
await key("Escape"); await sleep(400);
await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(500);

// ── ⑦ 위젯 판 — 옮기기 · 크기 · 빼기 · 우클릭 메뉴 · 빈 판 · 작은 창 ──────────────────────
await newStartTab();
check((await ev(`Number(${L}.querySelector('[data-start-scale]').getAttribute('data-start-scale'))`)) === 1, "넓은 창 = 배율 1(키우지 않는다)");
const enterEdit = async () => { await rightClickEmpty(); await ev(`document.querySelector('[data-board-menu="edit"]').click()`); await sleep(300); };
await enterEdit();
const before = await rectOf("launcher");
const landed = await dragBy('[data-start-widget="launcher"][data-widget-grip]', 72, 80,
  () => ev(`!!${L}.querySelector('[data-widget-landing]')`));
const moved = await rectOf("launcher");
check(landed && moved.top > before.top && moved.left > before.left, "런처 이동");
await dragBy('[data-start-widget="launcher"] [data-widget-resize]', -80, 24);
const resized = await rectOf("launcher");
check(resized.w < moved.w && resized.h > moved.h, "런처 크기 변경");
await shot("launcher-moved.png");
await ev(`${L}.querySelector('[data-start-widget="launcher"] [data-widget-remove]').click()`); await sleep(250);
check(await kinds() === "clock", "런처 제거");
await rightClickEmpty();
await click('[data-board-menu="add"]');
check(await ev(`[...document.querySelectorAll('[data-board-add]')].map(e => e.dataset.boardAdd).join('|')`) === "clock|launcher", "추가 메뉴에 시계와 런처만");
await click('[data-board-add="launcher"]');
check(await kinds() === "clock|launcher", "런처 추가");
await ev(`${L}.querySelector('[data-start-edit-reset]').click()`); await sleep(400);
check(await kinds() === "clock|launcher" && !(await stored()), "기본 배치 복원");
// 시계 위 우클릭 = 시계 메뉴(판 메뉴가 아니다) — 24시간 ✓ · 12시간 · 초 표시 · 날짜, 편집 중이라 [배치 편집] 없음 · 고르면 닫히고 저장 · 숫자가 바뀐다
await ev(`(() => { const r = ${L}.querySelector('[data-start-widget="clock"] [data-start-clock]').getBoundingClientRect(); ${L}.querySelector('[data-start-clock]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20, button: 2 })); })()`); await sleep(300);
const cm = await ev(`[...document.querySelectorAll('[data-start-widget-menu="clock"] [data-clock-menu]')].map(e => e.dataset.clockMenu + ':' + e.getAttribute('aria-checked')).join('|')`);
check(cm === "h24:true|h12:false|seconds:false|date:true" && !(await ev(`!!document.querySelector('[data-start-board-menu], [data-widget-menu-edit]')`)), `시계 우클릭 = 시계 메뉴(판 메뉴 아님 · 편집 중 [배치 편집] 없음) (${cm})`);
await ev(`document.querySelector('[data-clock-menu="seconds"]').click()`); await sleep(300);
const secs = await ev(`${L}.querySelector('[data-start-clock-time]').textContent.trim()`);
check(/^\d{2}:\d{2}:\d{2}$/.test(secs) && !(await ev(`!!document.querySelector('[data-start-widget-menu]')`)) && (await ev(`localStorage.getItem('aynx:start-clock')`)) === '{"hour12":false,"seconds":true,"date":true,"size":88}' && errors.length === 0, `초 표시 = HH:MM:SS · 메뉴 닫힘 · 저장 (${secs})`);
const clockW = await ev(`Math.round(${L}.querySelector('[data-start-widget="clock"]').getBoundingClientRect().width)`);
check(clockW > 264, `초를 켜면 시계 박스가 넓어진다 (${clockW})`);
// 크기 모서리 = 글자 크기 — 끌면 숫자가 커지고 박스가 따라간다 · 저장(size)
const font0 = await ev(`parseFloat(getComputedStyle(${L}.querySelector('[data-start-clock-time]')).fontSize)`);
await dragBy('[data-start-widget="clock"] [data-widget-resize]', 40, 20);
const font1 = await ev(`parseFloat(getComputedStyle(${L}.querySelector('[data-start-clock-time]')).fontSize)`);
const savedSize = JSON.parse((await ev(`localStorage.getItem('aynx:start-clock')`)) ?? "{}").size;
check(font1 > font0 && savedSize === font1, `시계 모서리 = 글자 크기 (${font0} → ${font1} · 저장 ${savedSize})`);
await ev(`localStorage.removeItem('aynx:start-clock'); (async () => (await ${importApp("start-widgets.svelte.ts")}).setClockOptions({ hour12: false, seconds: false, date: true, size: 88 }))()`); await sleep(200);
await ev(`localStorage.removeItem('aynx:start-clock')`);
// 빈 판 — 넷 다 빼면 안내 · 단추 없이 빈 판 그대로(위젯은 우클릭으로만 더한다)
for (const k of ["clock", "launcher"]) { await ev(`${L}.querySelector('[data-start-widget="${k}"] [data-widget-remove]').click()`); await sleep(150); }
check((await ev(`!${L}.querySelector('[data-start-empty]') && !${L}.querySelector('[data-start-add]')`)) === true, "빈 판 = 안내 · [위젯 추가] 없음");
check(JSON.stringify((await stored())?.widgets) === "[]", "빈 배치도 저장된다(다시 열어도 빈 판)");
console.log("capture:", await shot("launcher-empty-board.png"));
await rightClickEmpty(); await ev(`document.querySelector('[data-board-menu="add"]').click()`); await sleep(300);
// 옆목록은 판 메뉴 밖의 형제 요소다(`[data-start-board-flyout]` — StartBoardMenu.svelte)
await ev(`document.querySelector('[data-start-board-flyout] [data-board-add="launcher"]').click()`); await sleep(300);
const addedEmpty = await ev(`[...${L}.querySelectorAll('[data-start-widget]')].map(e => e.dataset.startWidget).join('|')`);
check(addedEmpty === "launcher", `빈 판에서 런처을 더했다 (${addedEmpty})`);
await ev(`${L}.querySelector('[data-start-edit-reset]').click()`); await sleep(400);
// 편집 모드 나오기 — Esc · [완료] (각각 다시 들어가서) · 빈 자리 누르기로는 나오지 않는다
const editingNow = () => ev(`${L}.hasAttribute('data-start-editing')`);
if (!(await editingNow())) await enterEdit();
await ev(`${L}.querySelector('[data-ime-proxy]').focus()`); await key("Escape"); await sleep(200);
check((await editingNow()) === false, "Esc = 편집 모드 나오기");
await enterEdit();
const emptyAt = await ev(`(() => { const r = ${L}.getBoundingClientRect(); return [r.left + 60, r.bottom - 40]; })()`);
await mouse("mouseMoved", emptyAt[0], emptyAt[1], "none", 0); await mouse("mousePressed", emptyAt[0], emptyAt[1]); await mouse("mouseReleased", emptyAt[0], emptyAt[1], "left", 0); await sleep(200);
check((await editingNow()) === true, "위젯 밖 빈 자리 누르기 = 편집 모드 그대로");
await ev(`${L}.querySelector('[data-start-edit-done]').click()`); await sleep(200);
check((await editingNow()) === false && (await ev(`${L}.querySelectorAll('[data-widget-remove]').length`)) === 0, "[완료] = 편집 모드 나오기(× 가 걷힌다)");
// 잠긴 평소 메뉴 = 배치 편집 한 줄(위젯 추가 · 되돌리기 · 리셋은 편집 중에만)
await rightClickEmpty();
check((await ev(`[...document.querySelectorAll('[data-start-board-menu] .menu-row')].map(e => e.textContent.replace(/\\s+/g, ' ').trim()).join('|')`)) === "배치 편집", "잠긴 메뉴 = 배치 편집 한 줄");
await key("Escape"); await sleep(200);
await launcherMenu();
await ev(`document.querySelector('[data-widget-menu-edit]').click()`); await sleep(300);
check((await editingNow()) === true, "위젯 메뉴 [배치 편집] = 편집 모드");
await key("Escape"); await sleep(200);

// ── 라이트 ─────────────────────────────────────────────────────────────────
const modeMod = importApp("mode.svelte.ts");
await ev(`(async () => { const m = await ${modeMod}; m.setAppMode('light'); })()`); await sleep(500);
console.log("capture:", await shot("launcher-light.png"));
await ev(`(async () => { const m = await ${modeMod}; m.setAppMode('dark'); })()`); await sleep(300);

// ── ⑧ 빈 사용자 ─────────────────────────────────────────────────────────────
await ev(`sessionStorage.setItem('launcher-empty', '1')`);
await reloadBoot(send, ev, { timeout: 45000 });
check(await kinds() === "clock|launcher", "빈 사용자에게도 시계와 런처");
check(await ev(`!!document.activeElement?.hasAttribute('data-ime-proxy')`), "빈 본문의 입력 포커스");
console.log("capture:", await shot("launcher-empty.png"));
await ev(`sessionStorage.removeItem('launcher-empty')`);

// ── ⑨ 탭 없음 ↔ 시작 타일: 위젯의 좌표가 그대로다 ───────────────────────────
const fieldRect = () => ev(`(() => { const el = ${L}; const r = el?.querySelector('[data-start-widget="launcher"]')?.getBoundingClientRect(); return r ? { top: r.top, left: r.left, tile: !!el.closest('.pane-box') } : null; })()`);
for (const width of [1100, 720]) {
  await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(700);
  for (const style of ["flat", "panel"]) {
    await ev(`(async () => (await ${setMod}).setStatusBarStyle('${style}'))()`); await sleep(300);
    for (const pos of ["top", "bottom", "left", "right"]) {
      await setBar(pos);
      await ev(`(async () => { const w = await ${tabsMod}; for (const id of w.currentWorkspaceTabs().map(t => t.id)) w.closeTab(id); })()`); await sleep(400);
      const noTabs = await fieldRect();
      await newStartTab();
      const startTile = await fieldRect();
      check(noTabs && startTile && !noTabs.tile && startTile.tile
        && Math.abs(startTile.top - noTabs.top) <= 0.5 && Math.abs(startTile.left - noTabs.left) <= 0.5,
      `탭 없음 ↔ 시작 타일 · ${width}px · 상태바 ${pos}/${style} · 런처 위젯 top/left ±0.5px (${JSON.stringify(noTabs)} → ${JSON.stringify(startTile)})`);
    }
  }
}
await ev(`(async () => (await ${setMod}).setStatusBarStyle('flat'))()`);
await setBar("top");
await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });

check(errors.length === 0, `콘솔 예외 0 (${errors.join(" / ")})`);
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
ws.close();
process.exit(failed === 0 ? 0 : 1);
