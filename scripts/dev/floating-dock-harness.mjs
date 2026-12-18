// 하단 가운데 End-4 식 독 — 즐겨찾기 0개 · 몇 개 두 경우 펼친 모양 · 런처 단추 토글(10-18).
// 판 = 핀 | 즐겨찾기… | 런처(2026-10-23 · `StatusBar.svelte` — 구분선은 즐겨찾기 묶음 양옆, 비면 핀 | 런처 하나).
// 실행: node scripts/dev/run-harness.mjs floating-dock-harness.mjs <outdir>
import { reloadBoot } from "./boot-wait.mjs";
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import fs from "node:fs";
import path from "node:path";
const outDir = process.argv[2] ?? ".";
fs.mkdirSync(outDir, { recursive: true });
const port = process.argv[3] ?? process.env.CDP_PORT ?? "9327";
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const pagePort = process.env.PAGE_PORT ?? "1517";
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
  window.__chan = {};
  // 셸의 출력 한 조각을 그 세션의 채널로 민다 (blocks 판과 같은 모양) — OSC 9;9 로 폴더를 알린다
  window.__feed = (sid, text) => { const c = window.__chan[sid]; if (!c) return 'no session'; const cb = cbs.get(c.cb); if (!cb) return 'no cb'; cb({ message: new TextEncoder().encode(text).buffer, index: c.idx++ }); return 'ok'; };
  window.__listeners = {};
  performance.setResourceTimingBufferSize(5000);
  const HOSTS = [{ name: 'dev-01', host_name: '10.0.0.2', user: 'root', port: 22, identity_file: null, proxy_jump: null, meta: { tags: [], forwards: [], icon: null } }];
  const META = { tags: [], forwards: [], color: null, icon: null, group: null, scrollback: null, on_connect: null, log: false, shell_integration: null, tmux: false };
  const PROJECTS = [
    { id: 'P1', name: 'aynx', host: null, path: 'C:\\\\src\\\\proj', shell: null, command: '', tmux: false, worktreeDir: null },
    { id: 'P2', name: 'api', host: 'dev-01', path: '~/api', shell: null, command: '', tmux: false, worktreeDir: null },
    // ③ 판의 즐겨찾기 열 개를 채운다
    ...Array.from({ length: 7 }, (_, i) => ({ id: 'P' + (i + 3), name: 'proj' + (i + 3), host: 'dev-01', path: '~/p' + (i + 3), shell: null, command: '', tmux: false, worktreeDir: null })),
  ];
  const answers = {
    list_hosts: { hosts: HOSTS, warnings: [] },
    get_host_meta: META, list_group_meta: {}, list_host_meta: {},
    // cmd 의 라벨은 **한국어로 구운 글자**다 — 영어로 바꿔도 화면은 이 글자에 기대지 않아야 한다(기본 셸 판).
    // nushell 은 프런트가 모르는 셸 — 백엔드 글자 + 일반 터미널 아이콘으로 떨어진다.
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }, { id: 'powershell', label: 'Windows PowerShell' }, { id: 'cmd', label: '명령 프롬프트' }, { id: 'gitbash', label: 'Git Bash' }, { id: 'wsl:Ubuntu', label: 'WSL: Ubuntu' }, { id: 'nushell', label: 'Nushell' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true }, { id: 'codex', name: 'Codex', command: 'codex', installed: false }],
     load_snippets: null,
     save_snippets: null,
    save_settings: null,
    load_settings: { ai: { start_dir: 'D:\\\\ai-home' } },
    host_history_list: {},
    projects_list: PROJECTS,
    ssh_remote_home: '/root',
    session_stats: { bytes: 0 }, local_cwd: null, ssh_cwd: null,
    report_session: null, update_session_context: null, push_session_block: null,
    drop_session: null, drop_ssh: null, resize_session: null, resize_ssh: null,
    write_session: null, write_ssh: null, send_keepalive: 12, close_ssh: null, close_session: null,
    session_info: { auth: 'publickey', keyLabel: null, jump: null, banner: null, connectedAt: Date.now() },
    reap_window_sessions: null, vault_status: 'none', vault_list: [], vault_lock: null,
    mcp_status: { name: 'aynx-sessions-dev', running: true, url: 'http://127.0.0.1:43210/mcp' },
    agent_args_targets: [{ id: 'claude', display: 'Claude Code' }, { id: 'codex', display: 'Codex' }],
    agent_launch_preview: { line: 'claude', error: null, dangerous: [] },
    agent_mcp_validate: null,
    mcp_activity: null, list_forwards: [], session_log_path: null,
    audit_status: { state: 'off', written: 0, failed: 0 },
    operation_results: {}, list_console_sessions: [], delegation_list_targets: [],
    list_operations: { pending: [], recent: [] },
    agent_usage_scan: { files: 0, elapsedMs: 1, conversations: [] }, agent_usage_limits: [],
    agent_sessions_list: { groups: [], others: [], othersMore: false },
    'plugin:notification|is_permission_granted': true,
    'plugin:path|resolve_directory': 'C:\\\\Users\\\\me',
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' }, windows: [{ label: 'main' }], webviews: [{ label: 'main', windowLabel: 'main' }] },
    invoke: (cmd, args, options) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'vault_status') return Promise.resolve(window.__vaultStatus ?? { state: 'absent', hasMaster: false, entryCount: 0 });
      if (cmd === 'vault_create') { window.__vaultStatus = { state: 'unlocked', hasMaster: false, entryCount: 0 }; return Promise.resolve(null); }
      if (cmd === 'vault_store_mcp_env') return Promise.resolve(args.label + ':reference-' + window.__calls.filter(c=>c[0]==='vault_store_mcp_env').length);
      if (cmd === 'agent_mcp_validate' && args.existingNames.includes(args.server.name)) return Promise.resolve('같은 범위에 이미 등록된 이름입니다');
      if (cmd === 'save_settings' && window.__failSave) return Promise.reject(new Error('save failed'));
      // ③ 판이 상태바 자리를 바꿔 다시 띄운다
      if (cmd === 'load_settings' && localStorage.getItem('__harness_settings')) return Promise.resolve(JSON.parse(localStorage.getItem('__harness_settings')));
      if (cmd === 'plugin:event|listen') { (window.__listeners[args.event] ??= []).push(args.handler); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve(null);
      if (cmd === 'open_local_session') { const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0 }; return Promise.resolve({ id, shell: args?.shell ?? 'pwsh' }); }
      if (cmd === 'open_ssh_session') return Promise.resolve({ id: nextSession++ });
      if (cmd === 'stage_agent_attachment') { window.__staged ??= []; window.__staged.push({ bytes: [...args], name: decodeURIComponent(options.headers['x-file-name']) }); return Promise.resolve('C:/copies/' + window.__staged.length + '/' + decodeURIComponent(options.headers['x-file-name'])); }
      if (cmd === 'agent_autorun_command') return Promise.resolve(args.command);
      // 자동 승인 시험 칸 — Rust 판정을 흉내 낸 작은 표(초안의 bundle_off 를 본다)
      if (cmd === 'test_auto_approval') {
        const c = args.command; const a = args.automation; const off = (a.bundle_off ?? {}).files ?? [];
        const r = (verdict, code, extra) => Promise.resolve({ enabled: a.auto_approve, verdict, reasons: [{ code, args: { segment: c, ...extra } }] });
        if (c.includes('|')) return Promise.resolve({ enabled: a.auto_approve, verdict: 'excluded', reasons: [{ code: 'split_pipe', args: {} }] });
        if (/^tail .*-f/.test(c)) return r('manual', 'constraint', { bundle: 'files', key: 'tail', kind: 'deny', item: '-f' });
        if (/^cat /.test(c)) return off.includes('cat') ? r('manual', 'bundle_off', { bundle: 'files', key: 'cat' }) : r('auto', 'match_bundle', { bundle: 'files', key: 'cat' });
        // 사용자 규칙(허용 패턴 편집) — 초안의 allow 를 본다: 같은 exec 규칙이 있고 금지 플래그에 안 걸리면 자동
        { const exec = c.split(' ')[0]; const rule = (a.allow ?? []).find(x => x.exec === exec);
          if (rule) { const hit = (rule.deny_flags ?? []).find(f => c.split(' ').includes(f)); return hit ? r('manual', 'constraint', { exec, kind: 'deny', item: hit }) : r('auto', 'match_rule', { exec }); } }
        return r('manual', 'no_rule', {});
      }
      if (cmd === 'git_worktree_list') return Promise.resolve([]);
      // 에이전트 훅 — Claude 는 설치됨, Codex 는 업데이트 필요(접기 머리의 훅 배지 두 모양)
      if (cmd === 'agent_hooks_targets') return Promise.resolve([{ id: 'claude', display: 'Claude Code', needsTrustNote: false }, { id: 'codex', display: 'Codex', needsTrustNote: true }]);
      if (cmd === 'agent_hooks_status') return Promise.resolve({ installed: args.agent === 'claude', partial: args.agent === 'codex', settingsPath: '~/.' + args.agent + '/settings.json', scriptPath: '~/.aynx/hook', preview: '{}', error: null });
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
` });



const importApp = (file) => `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded: ${file}'); return await import(e); })()`;
const dockMod = importApp('app/dock.svelte.ts');
const size = JSON.parse(await ev(`JSON.stringify({ w: innerWidth, h: innerHeight })`) ?? '{"w":1200,"h":900}');
async function load(favs) {
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem('aynx:favorites', ${JSON.stringify(JSON.stringify(favs))}); } catch {}` });
  // 고정 4.5초 대신 새 문서의 부팅 끝까지(찬 vite — 2026-11-21)
  await reloadBoot(send, ev);
  for (let i = 0; i < 30 && !(await ev(`!!document.querySelector('[data-floating-status-dock]')`)); i++) await sleep(300);
  counting = true;
}
/** 감지 띠(독 뿌리 — 상태바가 아래면 그 위) 가운데로 커서를 옮긴다 */
async function reveal() {
  const z = JSON.parse(await ev(`(() => { const b = document.querySelector('[data-floating-status-dock]').getBoundingClientRect(); return JSON.stringify({ y: b.top + b.height / 2 }); })()`));
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: size.w / 2, y: z.y - 80 }); await sleep(60);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: size.w / 2, y: z.y }); await sleep(450);
}
async function capture(name) {
  const r = JSON.parse(await ev(`(() => { const p = document.querySelector('.floating-menu'); const b = p.getBoundingClientRect(); return JSON.stringify({ x: b.left, y: b.top, w: b.width, h: b.height }); })()`));
  const clip = { x: Math.max(0, r.x - 40), y: Math.max(0, r.y - 30), width: r.w + 80, height: r.h + 60, scale: 2 };
  const s = await send("Page.captureScreenshot", { format: "png", clip });
  const p = path.join(outDir, name); fs.writeFileSync(p, Buffer.from(s.result.data, "base64")); console.log("capture:", p);
  return r;
}

// ① 즐겨찾기 0개 — 핀 | 런처만 선 독이 뜬다(구분선은 둘 사이 하나 — 2026-10-23 판 순서)
await load([]);
await sleep(1500);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: size.w / 2, y: size.h / 2 }); await sleep(300);
await reveal();
if (await ev(`document.querySelector('[data-floating-status-dock]').dataset.expanded`) !== "true") { await sleep(800); await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: size.w / 2, y: size.h / 2 }); await sleep(300); await reveal(); }
let st = JSON.parse(await ev(`(() => { const d = document.querySelector('[data-floating-status-dock]'); const l = document.querySelector('[data-floating-launcher]'); return JSON.stringify({ hidden: d.hidden, expanded: d.dataset.expanded, launcher: !!l, favs: document.querySelectorAll('[data-dock-fav]').length, pin: !!document.querySelector('[data-floating-pin]'), sep: document.querySelectorAll('.floating-menu .fdock-sep').length, lbg: l ? getComputedStyle(l).backgroundColor : '', title: l?.title }); })()`));
check(!st.hidden && st.expanded === "true" && st.launcher && st.favs === 0 && st.pin === true && st.sep === 1, `즐겨찾기 0개 — 독이 뜨고 핀 | 런처 · 구분선 하나 (${JSON.stringify(st)})`);
await capture("floating-dock-empty.png");
// 글래스 — 내려가는 도중에도 패널 `opacity` 는 1(배경 뿌리가 되지 않아 흐림이 선다) · 판의 흐림은 켜진 채 · 내용만 페이드
{
  const mid = JSON.parse(await ev(`(async () => {
    const panel = document.querySelector('.floating-status-panel');
    const surface = panel.firstElementChild;
    const item = document.querySelector('[data-floating-launcher]');
    const settled = { panel: getComputedStyle(panel).opacity, item: getComputedStyle(item).opacity };
    panel.classList.remove('expanded');
    await new Promise((r) => setTimeout(r, 70));
    const out = {
      material: document.documentElement.dataset.material,
      settled,
      panel: getComputedStyle(panel).opacity,
      item: Number(getComputedStyle(item).opacity),
      blur: getComputedStyle(surface, '::before').backdropFilter,
    };
    panel.classList.add('expanded');
    await new Promise((r) => setTimeout(r, 260));
    out.back = getComputedStyle(item).opacity;
    return JSON.stringify(out);
  })()`));
  check(mid.material === "glass" && mid.settled.panel === "1" && mid.settled.item === "1", `글래스 · 펼침 — 패널 · 내용 불투명도 1 (${JSON.stringify(mid.settled)})`);
  check(mid.panel === "1" && mid.blur !== "none", `내려가는 도중 — 패널 불투명도 1 · 흐림 유지 (${mid.panel} / ${mid.blur})`);
  check(mid.item > 0 && mid.item < 1, `내려가는 도중 — 내용만 페이드 (${mid.item})`);
  check(mid.back === "1", `다시 펼치면 내용 불투명도 1 (${mid.back})`);
}
// 런처 단추 = 사이드 독 토글
await ev(`document.querySelector('[data-floating-launcher]').click()`); await sleep(400);
const k1 = await ev(`(async () => (await ${dockMod}).dockKind())()`);
await reveal();
await ev(`document.querySelector('[data-floating-launcher]').click()`); await sleep(400);
const k2 = await ev(`(async () => (await ${dockMod}).dockKind())()`);
check(k1 === "alerts" && k2 === null, `런처 단추: 누르면 사이드 독(알림 칸) · 다시 누르면 닫힘 (${k1} → ${k2})`);

// ② 즐겨찾기 셋(호스트 하나 · 프로젝트 둘)
await load([{ kind: "host", alias: "dev-01" }, { kind: "project", id: "P1" }, { kind: "project", id: "P2" }]);
await reveal();
st = JSON.parse(await ev(`(() => { const f = document.querySelector('[data-dock-fav] .fav-face'); return JSON.stringify({ favs: document.querySelectorAll('[data-dock-fav]').length, sep: document.querySelectorAll('.floating-menu .fdock-sep').length, cell: f ? Math.round(f.getBoundingClientRect().width) : 0, radius: f ? getComputedStyle(f).borderTopLeftRadius : '' }); })()`));
check(st.favs === 3 && st.sep === 2 && st.cell === 44 && st.radius === '50%', `즐겨찾기 셋 — 핀 | 즐겨찾기 | 런처 · 구분선 둘 · 44px 원 칸 (${JSON.stringify(st)})`);
await capture("floating-dock-favs.png");

// ③ 고정 — 타일 영역이 독 위에서 끝난다 · 세로 상태바(기본 왼쪽)는 비키고 남은 자리 가운데 · 넘치면 숨은 쪽 끝 흐림 + 휠로 가로 넘김
const MANY = [{ kind: "host", alias: "dev-01" }, ...Array.from({ length: 9 }, (_, i) => ({ kind: "project", id: `P${i + 1}` }))];
const geo = async () => JSON.parse(await ev(`(() => {
  const m = document.querySelector('.floating-menu').getBoundingClientRect();
  const c = document.querySelector('main .tile-canvas').getBoundingClientRect();
  const sb = document.querySelector('.statusbar').getBoundingClientRect();
  const favs = document.querySelector('[data-dock-favorites]');
  return JSON.stringify({ expanded: document.querySelector('[data-floating-status-dock]').dataset.expanded, top: m.top, bottom: m.bottom, l: m.left, r: m.right,
    canvas: c.bottom, sbL: sb.left, sbR: sb.right, sbTop: sb.top, w: innerWidth, favs: document.querySelectorAll('[data-dock-fav]').length,
    fadeL: favs.classList.contains('fade-l'), fadeR: favs.classList.contains('fade-r'), scroll: favs.scrollLeft });
})()`));
const wheelFavs = async (dy) => {
  const p = JSON.parse(await ev(`(() => { const b = document.querySelector('[data-dock-favorites]').getBoundingClientRect(); return JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2 }); })()`));
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: p.x, y: p.y, deltaX: 0, deltaY: dy }); await sleep(250);
};
await send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem('aynx:floating-dock-pinned', '1'); } catch {}` });
await load(MANY);
await sleep(800);
let g = await geo();
check(g.expanded === "true" && g.favs === 10, `고정 · 즐겨찾기 열 — 호버 없이 펼침 (${g.expanded} · ${g.favs})`);
check(g.top - g.canvas >= 6 && g.top - g.canvas <= 10, `고정 — 타일 영역이 독 위 틈 하나에서 끝남 (독 위 ${g.top.toFixed(1)} · 타일 바닥 ${g.canvas.toFixed(1)})`);
check(g.l >= g.sbR && Math.abs((g.l + g.r) / 2 - (g.sbR + g.w) / 2) <= 8, `왼쪽 상태바 — 독이 기둥을 비키고 남은 자리 가운데 (기둥 끝 ${g.sbR} · 독 ${g.l.toFixed(0)}–${g.r.toFixed(0)} · 창 ${g.w})`);
check(!g.fadeL && !g.fadeR, `넓은 창 — 다 들어가 흐림 없음 (${g.fadeL}/${g.fadeR})`);
await capture("floating-dock-pinned.png");
// 사이드 독도 고정한 하단 독 위 — 타일 영역과 같은 선에서 끝난다
await ev(`document.querySelector('[data-floating-launcher]').click()`); await sleep(500);
const side = JSON.parse(await ev(`(() => { const d = document.querySelector('[data-dock-kind]:not([hidden])'); const c = document.querySelector('main .tile-canvas').getBoundingClientRect(); const m = document.querySelector('.floating-menu').getBoundingClientRect(); return JSON.stringify({ open: !!d, bottom: d ? d.getBoundingClientRect().bottom : 0, canvas: c.bottom, top: m.top }); })()`));
check(side.open && Math.abs(side.bottom - side.canvas) <= 1 && side.bottom < side.top, `고정 — 사이드 독 바닥 = 타일 바닥 · 하단 독 위 (사이드 ${side.bottom.toFixed(1)} · 타일 ${side.canvas.toFixed(1)} · 독 위 ${side.top.toFixed(1)})`);
await ev(`document.querySelector('[data-floating-launcher]').click()`); await sleep(400);

await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 760, deviceScaleFactor: 1, mobile: false }); await sleep(700);
g = await geo();
check(g.expanded === "true" && g.l >= g.sbR + 8 && g.r <= g.w - 8, `좁은 창 — 고정 유지 · 독이 기둥과 창 끝에 닿지 않음 (${g.l.toFixed(0)}–${g.r.toFixed(0)} / ${g.sbR}–${g.w})`);
check(g.fadeR && !g.fadeL && g.scroll === 0, `좁은 창 — 처음엔 오른쪽 끝만 흐림 (${g.fadeL}/${g.fadeR} · ${g.scroll})`);
await capture("floating-dock-overflow-start.png");
await wheelFavs(120);
g = await geo();
check(g.scroll > 0 && g.fadeL && g.fadeR, `휠 — 가로로 넘어가고 양쪽 끝 흐림 (${g.scroll} · ${g.fadeL}/${g.fadeR})`);
await capture("floating-dock-overflow-mid.png");
await wheelFavs(3000);
g = await geo();
check(g.fadeL && !g.fadeR, `끝까지 — 왼쪽 끝만 흐림 (${g.scroll} · ${g.fadeL}/${g.fadeR})`);
await capture("floating-dock-overflow-end.png");
await send("Emulation.clearDeviceMetricsOverride"); await sleep(500);

// 아래 상태바 — 독은 상태바 위 · 창 가운데 · 타일은 독 위에서 끝 / 핀을 풀면 그만큼 다시 내려온다
await send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem('__harness_settings', JSON.stringify({ app: { status_bar: 'bottom' } })); } catch {}` });
await load(MANY);
await sleep(800);
g = await geo();
check(g.bottom <= g.sbTop && Math.abs((g.l + g.r) / 2 - g.w / 2) <= 4, `아래 상태바 — 독이 상태바 위 · 창 가운데 (독 바닥 ${g.bottom.toFixed(0)} · 상태바 위 ${g.sbTop.toFixed(0)})`);
check(g.top - g.canvas >= 6 && g.top - g.canvas <= 10, `아래 상태바 · 고정 — 타일이 독 위 틈 하나에서 끝남 (${g.top.toFixed(1)} · ${g.canvas.toFixed(1)})`);
const pinnedCanvas = g.canvas, menuH = g.bottom - g.top;
await ev(`document.querySelector('[data-floating-pin]').click()`); await sleep(400);
g = await geo();
check(Math.abs(g.canvas - pinnedCanvas - (menuH + 8)) <= 2, `핀 풀기 — 타일 바닥이 독 높이 + 틈만큼 내려옴 (${pinnedCanvas.toFixed(1)} → ${g.canvas.toFixed(1)} · 독 ${menuH.toFixed(0)})`);

// ④ 즐겨찾기 편집 모드 — 우클릭 [즐겨찾기 편집] · 길게 누르기로 들어가 × 로 빼고 토스트 [되돌리기] · ✓ · Esc · 바깥 누르기로 나온다
const THREE = [{ kind: "host", alias: "dev-01" }, { kind: "project", id: "P1" }, { kind: "project", id: "P2" }];
await load(THREE);
await sleep(800);
const center = async (sel) => JSON.parse(await ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2 }); })()`));
const mouse = async (type, p, button = "left") => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button, buttons: type === "mousePressed" ? (button === "left" ? 1 : 2) : 0, clickCount: 1 });
const edit = async () => JSON.parse(await ev(`JSON.stringify({ xs: document.querySelectorAll('[data-dock-fav-x]').length, done: !!document.querySelector('[data-dock-fav-done]'), launcher: !!document.querySelector('[data-floating-launcher]'),
  keys: [...document.querySelectorAll('[data-dock-fav]')].map((e) => e.dataset.dockFav), toast: !!document.querySelector('[data-toast="dock-fav-removed"]'), focus: document.activeElement?.dataset?.dockFavX ?? null })`));
let p1 = await center('[data-dock-fav="project:P1"]');
await mouse("mousePressed", p1, "right"); await mouse("mouseReleased", p1, "right"); await sleep(250);
check((await ev(`!!document.querySelector('[data-dock-fav-edit]')`)) === true, "우클릭 메뉴에 [즐겨찾기 편집]");
await ev(`document.querySelector('[data-dock-fav-edit]').click()`); await sleep(400);
let e = await edit();
check(e.xs === 3 && e.done && !e.launcher && e.focus === "project:P1", `편집 모드 — 칸마다 × · 런처 자리에 ✓ · 고른 칸의 × 에 포커스 (${JSON.stringify(e)})`);
await capture("floating-dock-edit.png");
await ev(`document.querySelector('[data-dock-fav-x="project:P1"]').click()`); await sleep(400);
e = await edit();
const saved = JSON.parse(await ev(`localStorage.getItem('aynx:favorites')`) ?? "[]");
check(e.keys.join() === "host:dev-01,project:P2" && e.toast && e.xs === 2 && !saved.some((f) => f.id === "P1"), `× — 그 칸만 빠지고 저장 · 토스트 (${e.keys.join()} · toast ${e.toast})`);
await ev(`document.querySelector('[data-toast-action="dock-fav-undo"]').click()`); await sleep(400);
e = await edit();
check(e.keys.join() === "host:dev-01,project:P1,project:P2" && e.xs === 3, `[되돌리기] — 같은 자리에 되살아남 · 편집 모드 유지 (${e.keys.join()} · × ${e.xs})`);
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(300);
e = await edit();
check(e.xs === 0 && !e.done && e.launcher, `Esc — 편집 끝 · 런처 돌아옴 (${JSON.stringify({ xs: e.xs, launcher: e.launcher })})`);
p1 = await center('[data-dock-fav="project:P2"]');
await mouse("mousePressed", p1); await sleep(700); await mouse("mouseReleased", p1); await sleep(300);
e = await edit();
check(e.xs === 3 && e.done, `길게 누르기 — 편집 모드 (× ${e.xs})`);
await ev(`document.querySelector('[data-dock-fav-done]').click()`); await sleep(300);
e = await edit();
check(e.xs === 0 && e.launcher, `✓ — 편집 끝 (× ${e.xs})`);
await mouse("mousePressed", p1); await sleep(700); await mouse("mouseReleased", p1); await sleep(300);
await mouse("mousePressed", { x: size.w / 2, y: 120 }); await mouse("mouseReleased", { x: size.w / 2, y: 120 }); await sleep(300);
e = await edit();
check(e.xs === 0 && e.launcher, `독 바깥 누르기 — 편집 끝 (× ${e.xs})`);
p1 = await center('[data-dock-fav="project:P2"]');
await mouse("mousePressed", p1); await sleep(120); await mouse("mouseReleased", p1); await sleep(300);
e = await edit();
check(e.xs === 0, `짧게 누르기 — 편집 모드 아님 (× ${e.xs})`);

console.log(errors.length ? "errors: " + errors.join(" / ") : "no page errors");
console.log(failed ? `FAILED ${failed}` : "ALL PASS");
ws.close(); process.exit(failed ? 1 : 0);
