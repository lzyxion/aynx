// 헤드리스 검증 — **사이드 채팅 권한 모드**(2026-11-20 — 권한 모드 목업 · `chat/ChatPermChip` ·
// `chat/ChatPermMenu` · `SideChatFace` 의 카드 단추 셋 · 대신 답한 줄 · 설정 › MCP 의 '묻지 않기' 걷음). 스텁은 `side-chat-composer-harness.mjs` 그대로 +
// 사건 통로 쏘기(`__sideEmit`) · 새 명령 `side_chat_set_perm_mode` · `side_chat_forget_allow` · 스냅숏 `permMode` · `permAllow` · 옛 설정 칸
// `side_chat_no_ask: true` 가 남은 외부 서버 하나.
// 보는 것: ① Manual 칩 모양 · 자리(모델 키워드 바로 왼쪽) ② 카드 [허용 한 번] [이 채팅에서 허용] [거절] · remember ③ 칩 메뉴(라디오 둘 · 허용한 것 · ×)
// ④ Auto(강조색) ⑤ 대신 답한 끝난 한 줄 ⑥ 독 320 ⑦ 설정 › MCP 에 묻지 않기 없음 · B 원격 데스크톱 · C 폰(44px · 화면 안).
// 2026-12-01 두 면 맞추기: 카드의 판 = 채팅 타일 카드(머리 · 무엇을 줄 · 경로 · 색 diff) · ⑧ 카드 키 Ctrl+1/2/3(단추 순서 · Ctrl 을 누르는 동안만 번호 ·
// 독 밖 포커스 · 메뉴는 안 받음) · Esc(턴 중 = 정지 · 메뉴 먼저 · 턴 없으면 독 닫기) · 입력 칸 글 · D Codex 채팅(독 320 · 파일 변경 · 명령 · 안내 줄).
// 2026-12-02 E Antigravity 채팅(목록에 agy 가 있는 것은 E 의 스텁뿐 — A~D 는 그대로): CLI 고르기 · 칩 · 메뉴 · 카드는 Claude · Codex 와 같다(메뉴 두 줄 ·
// 카드 단추 셋 · [이 채팅에서 허용] 뒤 허용 목록 줄 '셸 명령' · Auto 로 바꾸기) · 명령 · 파일 편집 카드 · 고정 허용 줄 · denied-by-policy 알림 ·
// 컨텍스트 풍선에 압축 · MCP 줄 없음 · 연결 칩 · 폰. 고정 허용은 Rust `side_chat/agy_side.rs` 처럼 `permissionAuto{by: fixed}` 하나만 쏜다.
//
//   node scripts/dev/run-harness.mjs side-chat-perm-mode-harness.mjs <outdir> --size 1280x860
import { waitBoot } from "./boot-wait.mjs";
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import fs from "node:fs";
import path from "node:path";
const [outdir = "out", port = process.env.CDP_PORT ?? "9279"] = process.argv.slice(2);
const PAGE_PORT = process.env.PAGE_PORT ?? "1446";
fs.mkdirSync(outdir, { recursive: true });
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const target = list.find((x) => x.type === "page" && x.url.includes(`localhost:${PAGE_PORT}`));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const errors = [];
let chooser = 0;
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
    return;
  }
  if (d.method === "Page.fileChooserOpened") chooser += 1;
  if (d.method === "Runtime.exceptionThrown") {
    const x = d.params.exceptionDetails;
    const s = (x.exception?.description ?? x.text ?? "").split("\n")[0];
    if (!/stub:/.test(s)) errors.push("EXC " + s);
  }
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") {
    const s = d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0];
    if (!/stub:/.test(s)) errors.push("console.error " + s);
  }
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
const evj = async (e) => {
  const v = await ev(e);
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  const p = path.join(outdir, name);
  for (let i = 0; i < 3; i += 1) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    if (r.result?.data) {
      fs.writeFileSync(p, Buffer.from(r.result.data, "base64"));
      console.log("PNG " + path.resolve(p));
      return;
    }
    await sleep(400);
  }
};
const waitFor = async (expr, ms = 8000) => {
  for (let i = 0; i < ms / 200; i++) {
    if ((await ev(expr)) === true) return true;
    await sleep(200);
  }
  return false;
};
const VK = { Escape: 27, Enter: 13, Tab: 9, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38 };
const key = async (code, shift = false) => {
  const vk = VK[code] ?? 0;
  const mods = shift ? 8 : 0;
  await send("Input.dispatchKeyEvent", { type: "keyDown", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
  await sleep(200);
};
const mouse = (type, x, y, extra = {}) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
/** 진짜 마우스로 누른다(포인터 → 바깥 누르기 판정까지 실제와 같게) — 자리가 가라앉은 뒤 가운데 */
const clickAt = async (expr) => {
  const at = () => evj(`(() => { const e = ${expr}; if (!e) return 'null'; const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }); })()`);
  let r = await at();
  for (let i = 0; i < 20 && r; i++) {
    await sleep(100);
    const r2 = await at();
    if (r2 && r2.x === r.x && r2.y === r.y) break;
    r = r2;
  }
  if (!r) return false;
  await mouse("mouseMoved", r.x, r.y, { buttons: 0 });
  await mouse("mousePressed", r.x, r.y);
  await mouse("mouseReleased", r.x, r.y);
  await sleep(250);
  return true;
};

let bad = 0;
const check = (name, got, want) => {
  const okj = JSON.stringify(got) === JSON.stringify(want);
  if (!okj) bad += 1;
  console.log(`${okj ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${okj ? "" : ` (want ${JSON.stringify(want)})`}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const W = importApp("app/tabs.svelte.ts");
const S = importApp("lib/session.ts");
const SESS = importApp("app/sessions.svelte.ts");
const PANES = importApp("app/panes.svelte.ts");
const DOCK = importApp("app/chat-dock.svelte.ts");

const ESC = "\x1b", BEL = "\x07";
const PROMPT = `${ESC}]133;A${BEL}PS C:\\> ${ESC}]133;B${BEL}${ESC}[?2004h`;

const stub = (remote, cli = "claude") => `
  performance.setResourceTimingBufferSize(10000);
  ${remote ? "window.__AYNX_REMOTE__ = true;" : ""}
  try { localStorage.clear(); } catch {}
  const cbs = new Map(); let n = 0; window.__cbs = cbs; window.__chan = {}; window.__calls = [];
  const evts = new Map();
  window.__sideChan = null; window.__sideIdx = 0;
  window.__sideEmit = (msg) => { const cb = cbs.get(window.__sideChan); if (!cb) return false; cb({ index: window.__sideIdx++, message: msg }); return true; };
  window.__allow = [];
  let nextSession = 100;
  window.__feed = (sid, text) => { const c = window.__chan[sid]; if (!c) return 'no session'; const cb = cbs.get(c.cb); if (!cb) return 'no cb'; cb({ message: new TextEncoder().encode(text).buffer, index: c.idx++ }); return 'ok'; };
  const boot = (id) => setTimeout(() => window.__feed(id, ${JSON.stringify(PROMPT)}), 300);
  const NOW = Date.now();
  const FILE = { v: 2, current: 'chat-a', last: { cli: '${cli}', model: '', effort: '' },
    chats: [{ id: 'chat-a', cli: '${cli}', model: '', effort: '', title: '디스크 점검', createdAt: NOW - 600000, usedAt: NOW - 60000, used: [], links: {} }] };
  const snap = (cli, model, effort) => ({
    link: null, chat: 'chat-a', cli, model, effort, epoch: 1, leaseEpoch: 1, seq: 2, status: 'stopped',
    conversationId: null, cwd: null, mcpServers: ['filesystem', 'github'], permMode: 'manual', permAllow: [],
    liveTurn: [], pending: [],
  });
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true }, { id: 'codex', name: 'Codex', command: 'codex', installed: true }${cli === "agy" ? ", { id: 'agy', name: 'Antigravity', command: 'agy', installed: true }" : ""}],
    mcp_status: { clis: [{ id: 'claude', name: 'Claude Code', installed: true, registered: true }, { id: 'codex', name: 'Codex', installed: true, registered: true }] },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null, reap_window_sessions: null, session_log_path: null,
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_dir: 'C:/Users/me/side-chats/chat-a',
    codex_models: { configured: 'gpt-6-sol', models: ['gpt-6.1-sol', 'gpt-6-sol'] },
    side_chat_list: [{ chat: 'chat-a', cli: '${cli}', model: '', effort: null, epoch: 1, status: 'stopped', conversationId: null, viewers: 1, detached: false }],
    agent_states_snapshot: [], local_home: 'C:\\\\Users\\\\h', projects_list: [], host_history_list: {},
    agent_conversation_transcript: { items: [], cursor: null },
  };
  const label = ${remote ? "'remote-h-1'" : "'main'"};
  let stageN = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args, opts) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'stage_agent_attachment') {
        const name = decodeURIComponent(opts?.headers?.['x-file-name'] ?? 'x');
        return Promise.resolve('C:/Users/me/AppData/Roaming/aynx-dev/attachments/' + String(++stageN).padStart(64, '0') + '/' + name);
      }
      if (cmd === 'side_chat_send') return Promise.resolve({ epoch: 1, link: null });
      if (cmd === 'side_chat_decide') return Promise.resolve(true);
      if (cmd === 'side_chat_set_perm_mode') return Promise.resolve({ mode: args.mode, allow: window.__allow });
      if (cmd === 'side_chat_forget_allow') { window.__allow = ['fileChange', 'mcp:github'].filter((k) => k !== args.kind); return Promise.resolve({ mode: 'manual', allow: window.__allow }); }
      if (cmd === 'open_local_session') { const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0 }; boot(id); return Promise.resolve({ id, shell: 'pwsh' }); }
      if (cmd === 'attach_session_viewer') {
        const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0, stream: args.stream }; boot(id);
        return Promise.resolve({ id, kind: 'local', lease: { stream: args.stream, sessionEpoch: 1, leaseEpoch: 1 }, start: 0, end: 0, replayed: false, overrunBytes: 0, shell: 'pwsh', viewer: true, sizeOwner: true });
      }
      if (cmd === 'probe_session') return Promise.resolve(${remote} ? { state: 'attached', kind: 'local', sessionEpoch: 1, checkpoint: null } : { state: 'none', sessionEpoch: null, checkpoint: null });
      if (cmd === 'write_session') return Promise.resolve(null);
      if (cmd === 'resize_session' || cmd === 'claim_session_size') return Promise.resolve(true);
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false, mark_after_secs: 1 }, app: { status_bar: 'bottom', tile_header: 'always' }, automation: { auto_approve: false },
        ai: { mcp_servers: [{ name: 'github', enabled: true, transport: 'stdio', command: 'npx', args: ['-y', 'gh-mcp'], side_chat: true, side_chat_no_ask: true }] } });
      if (cmd === 'side_chats_load') return Promise.resolve({ json: JSON.stringify(FILE), rev: 1 });
      if (cmd === 'side_chats_save') return Promise.resolve({ rev: 2 });
      if (cmd === 'side_chat_subscribe') { window.__sideChan = args.channel.id; return Promise.resolve(null); }
      if (cmd === 'side_chat_attach') return Promise.resolve(snap('${cli}', '', null));
      if (cmd === 'side_chat_interrupt') return Promise.resolve(true);
      if (cmd === 'side_chat_open') return Promise.resolve({ ...snap(args.cli, args.model, args.effort), epoch: 2, leaseEpoch: 2 });
      if (cmd === 'side_chat_close' || cmd === 'side_chat_set_model' || cmd === 'side_chat_set_effort') return Promise.resolve(true);
      if (cmd === 'side_chat_link') return Promise.resolve({ links: (args.streams ?? []).map((stream) => ({ stream, code: 'p1', label: 'PowerShell 7', kind: 'local', readable: true, closed: false })), changed: true });
      if (cmd === 'mirror_request') return Promise.resolve(null);
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve();
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
`;

await send("Page.enable");
await send("Runtime.enable");
await send("Page.setInterceptFileChooserDialog", { enabled: true });
let scriptId = null;
const bootPage = async ({ remote, width, height, mobile = false, cli = "claude" }) => {
  if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
  scriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: stub(remote, cli) })).result.identifier;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send("Page.reload", { ignoreCache: true });
  if (mobile) await waitFor(`!!document.querySelector('.mobile-bar')`, 15000);
  else await waitBoot(ev);
  await send("Page.bringToFront");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (let i = 0; i < 50; i++) {
    if ((await ev(`(async () => { try { await ${W}; await ${SESS}; await ${PANES}; return true; } catch { return false; } })()`)) === true) break;
    await sleep(300);
  }
  await sleep(800);
};
const callsOf = (cmd, from = 0) => evj(`JSON.stringify(window.__calls.slice(${from}).filter(([c]) => c === '${cmd}').map(([, a]) => a))`);
const callCount = () => ev(`window.__calls.length`);


// ── 권한 모드 조각 읽기 ─────────────────────────────────────────────────────────────
const D = "[data-chat-dock]";
const M = "[data-mobile-chat]";
let evSeq = 2;
let LABEL = "main";
const emit = (e) => ev(`window.__sideEmit(${JSON.stringify({ windows: [LABEL], chat: "chat-a", epoch: 1, seq: ++evSeq, ev: e })})`);
const chipInfo = (root) =>
  evj(`(() => {
    const r = document.querySelector('${root}'); const c = r?.querySelector('[data-chat-perm-chip]'); if (!c) return 'null';
    const kw = r.querySelector('[data-chat-model-chip]'); const plus = r.querySelector('[data-chat-plus]'); const snd = r.querySelector('[data-flip-send], [data-flip-interrupt], [data-flip-voice]');
    const b = (e) => e.getBoundingClientRect(); const C = b(c), K = b(kw), P = b(plus), S = b(snd);
    const cs = getComputedStyle(c); const probe = document.createElement('span'); probe.style.color = 'var(--accent)'; document.body.appendChild(probe);
    const accent = getComputedStyle(probe).color; probe.remove();
    const cy = (x) => (x.top + x.bottom) / 2;
    return JSON.stringify({ mode: c.dataset.chatPermChip, word: c.textContent.trim(), h: Math.round(C.height), w: Math.round(C.width),
      accentBg: cs.backgroundColor === accent, inField: !!c.closest('[data-flip-in-field]'), beforeKw: C.right <= K.left + 0.5, afterPlus: C.left >= P.right - 0.5,
      sameRow: Math.abs(cy(C) - cy(S)) <= 1.5, noOverlap: P.right <= C.left && C.right <= K.left && K.right <= S.left,
      title: c.getAttribute('title'), label: c.getAttribute('aria-label'), icon: !!c.querySelector('svg') });
  })()`);
const menuInfo = () =>
  evj(`(() => { const m = document.querySelector('[data-chat-perm-menu]'); if (!m) return 'null'; const r = m.getBoundingClientRect();
    return JSON.stringify({ modes: [...m.querySelectorAll('[data-perm-mode]')].map((b) => [b.dataset.permMode, b.getAttribute('role'), b.getAttribute('aria-checked') === 'true', b.querySelector('.pmm-desc')?.textContent.trim() ?? '']),
      head: m.querySelector('[data-perm-allowed-head]')?.textContent.trim() ?? null,
      allow: [...m.querySelectorAll('[data-perm-allow]')].map((c) => [c.dataset.permAllow, c.querySelector('.pmm-chip-name').textContent.trim()]),
      rowH: [...m.querySelectorAll('[data-perm-mode]')].map((b) => Math.round(b.getBoundingClientRect().height)),
      inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, focusIn: m.contains(document.activeElement) }); })()`);
const cardInfo = (root, id) =>
  evj(`(() => { const c = document.querySelector('${root} [data-side-chat-perm="${id}"]'); if (!c) return 'null'; const R = c.getBoundingClientRect();
    const btns = [...c.querySelectorAll('.perm-actions button')]; const auto = c.matches('[data-side-chat-perm-auto]');
    return JSON.stringify({ auto: auto ? c.dataset.sideChatPermAuto : null, buttons: btns.map((b) => [Object.keys(b.dataset).find((k) => k.startsWith('sideChat')), b.textContent.trim()]),
      inside: btns.every((b) => { const x = b.getBoundingClientRect(); return x.left >= R.left - 0.5 && x.right <= R.right + 0.5; }),
      result: c.querySelector('[data-side-chat-perm-result]')?.textContent.trim() ?? null, h: Math.round(R.height) }); })()`);
/** 카드의 판(2026-12-01 — 채팅 타일 카드와 같은 `chat/ChatPermCardBody`): 머리 · 무엇을 줄 · 경로 · 색 diff · 명령 · 이유 · 번호 배지 · 넘침 */
const bodyInfo = (root, id) =>
  evj(`(() => { const c = document.querySelector('${root} [data-side-chat-perm="${id}"]'); if (!c) return 'null'; const tx = (s) => c.querySelector(s)?.textContent.trim() ?? null;
    const bg = (s) => { const r = c.querySelector(s); return r ? getComputedStyle(r).backgroundColor : null; };
    const dock = c.closest('[data-chat-dock], [data-mobile-chat]').getBoundingClientRect(); const R = c.getBoundingClientRect();
    return JSON.stringify({ head: tx('.perm-title'), kind: tx('.perm-kind'), files: tx('[data-chat-tile-perm-patch-files]'), target: tx('[data-chat-tile-perm-target]'),
      command: tx('[data-chat-tile-perm-command]'), cwd: tx('[data-chat-tile-perm-cwd] .perm-path'), reason: tx('[data-chat-tile-perm-reason] .perm-reason-text'),
      rows: [...c.querySelectorAll('[data-chat-tile-perm-diff] .row')].map((r) => r.dataset.op + r.querySelector('.txt').textContent),
      addBg: bg('.row.add'), delBg: bg('.row.del'), tip: !!c.querySelector('.perm-tip'), pre: !!c.querySelector('[data-chat-tile-perm-text]'),
      hints: [...c.querySelectorAll('[data-key-hint]')].map((b) => b.dataset.keyHint + ':' + b.getAttribute('aria-keyshortcuts')),
      inDock: R.left >= dock.left - 0.5 && R.right <= dock.right + 0.5, noHScroll: [c, ...c.querySelectorAll('*')].every((x) => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).overflowX === 'visible') }); })()`);
// Ctrl+숫자는 진짜 CDP 키로(`chat-tile-kit.mjs` 와 같다)
const ctrlKey = async (code) => {
  const d = /\d$/.exec(code)[0];
  const vk = 48 + Number(d);
  const base = { code, key: d, modifiers: 2, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(250);
};
const ctrlDown = () => send("Input.dispatchKeyEvent", { type: "rawKeyDown", code: "ControlLeft", key: "Control", modifiers: 2, windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, location: 1 });
const ctrlUp = () => send("Input.dispatchKeyEvent", { type: "keyUp", code: "ControlLeft", key: "Control", modifiers: 0, windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, location: 1 });
/** 배지가 보이는가 — 면의 `data-card-keys-shown` · 단추마다 `::before` 의 opacity */
const badges = (root, id) =>
  evj(`(() => { const c = document.querySelector('${root} [data-side-chat-perm="${id}"]'); const f = c?.closest('[data-side-chat-face]');
    return JSON.stringify({ shown: !!f?.hasAttribute('data-card-keys-shown'), op: [...(c?.querySelectorAll('[data-key-hint]') ?? [])].map((b) => Number(getComputedStyle(b, '::before').opacity)) }); })()`);
const focusInput = () => ev(`(() => { const t = document.querySelector('${"[data-chat-dock]"} textarea[data-flip-input]'); t?.focus(); return document.activeElement === t; })()`);
const decides = async (from) => (await callsOf("side_chat_decide", from)).map((a) => [a.requestId, a.decision, a.remember]);

/** 메뉴 자리(2026-11-20 실기 — 칩 끝 정렬이면 독 왼쪽 밖으로 나갔다): 뿌리(독 · 폰 덮개) 안 · 오른쪽 끝 = 입력 칸 상자 오른쪽 끝(±2) · 폭 ≤ min(320, 상자) */
const menuFit = (root) =>
  evj(`(() => { const m = document.querySelector('[data-chat-perm-menu]'); const r = document.querySelector('${root}'); const w = r?.querySelector('[data-flip-composer] .wrap');
    if (!m || !r || !w) return 'null'; const M = m.getBoundingClientRect(), R = r.getBoundingClientRect(), W = w.getBoundingClientRect();
    return JSON.stringify({ inLeft: M.left >= R.left - 0.5, inRight: M.right <= R.right + 0.5, rightAlign: Math.abs(M.right - W.right) <= 2, width: M.width <= Math.min(320, W.width) + 0.5,
      m: [Math.round(M.left), Math.round(M.right)], root: [Math.round(R.left), Math.round(R.right)], box: [Math.round(W.left), Math.round(W.right)] }); })()`);
const fitWant = { inLeft: true, inRight: true, rightAlign: true, width: true };
const fitOf = (f) => (f && typeof f === "object" ? { inLeft: f.inLeft, inRight: f.inRight, rightAlign: f.rightAlign, width: f.width } : f);
const pendingDot = () => ev(`(async () => (await ${importApp("app/side-chat-live.svelte.ts")}).sideChatDot('chat-a'))()`);

// ═══ A. 메인 PC 창 ═══════════════════════════════════════════════════════════════════
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
await ev(`(async () => (await ${DOCK}).openChatDock())()`);
check("A 독 · 대화 면 · 모드 칩", await waitFor(`!!document.querySelector('${D}.open [data-chat-perm-chip]')`), true);
await sleep(600);
const a0 = await chipInfo(D);
console.log("info 칩(Manual):", JSON.stringify(a0));
check("① Manual 칩 — 24px · 글자 Manual · 중성 면(강조색 아님) · 그림 · 아래 줄 안 · [+] 뒤 모델 키워드 앞 · 같은 줄 · 겹침 없음",
  [a0.mode, a0.word, a0.h, a0.accentBg, a0.icon, a0.inField, a0.afterPlus, a0.beforeKw, a0.sameRow, a0.noOverlap], ["manual", "Manual", 24, false, true, true, true, true, true, true]);
check("① title = aria-label · 지금 모드를 풀어 적음", [a0.title === a0.label, a0.title?.includes("Manual") && a0.title?.includes("카드로 묻습니다")], [true, true]);
await shot("perm-chip-manual.png");

// ② 권한 카드 — 단추 셋 · [이 채팅에서 허용] = remember
await emit({ t: "turnStarted", turn: null });
// 설명 = Codex 꼴 `[이유\n]경로\n<diff>`(`side_chat/codex.rs`)
await emit({ t: "permission", requestId: "r1", kind: "fileChange", title: "src/main.ts", detail: "tidy imports\nsrc/main.ts\n@@ -1 +1 @@\n-a\n+b", toolName: "fileChange" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="r1"]')`, 3000);
const k1 = await cardInfo(D, "r1");
check("② 카드 단추 셋 = [허용 한 번] [거절] [이 채팅에서 허용](채팅 타일 카드와 같은 차례) · 카드 안", [k1.buttons, k1.inside],
  [[["sideChatAllow", "허용 한 번"], ["sideChatDeny", "거절"], ["sideChatAllowChat", "이 채팅에서 허용"]], true]);
const b1 = await bodyInfo(D, "r1");
console.log("info 카드 판:", JSON.stringify(b1));
check("② 카드 판 = 채팅 타일 카드 — 머리 · 무엇을 줄 · 경로 · 색 diff(지운 줄 · 더한 줄) · 이유 · 설명 pre 없음",
  [b1.head, b1.kind, b1.files, b1.rows, b1.reason, b1.pre, !!b1.addBg && b1.addBg !== "rgba(0, 0, 0, 0)", !!b1.delBg && b1.delBg !== "rgba(0, 0, 0, 0)" && b1.delBg !== b1.addBg],
  ["Claude Code가 권한을 묻고 있습니다", "패치를 적용하려 합니다", "src/main.ts", ["hunk@@ -1 +1 @@", "-a", "+b"], "tidy imports", false, true, true]);
check("② 가장 최근 대기 카드 = 번호 1 · 2 · 3(단추 순서) · aria-keyshortcuts", b1.hints, ["1:Control+1", "2:Control+2", "3:Control+3"]);
check("② 기다리는 카드 = 점 permission", await pendingDot(), "permission");
await shot("perm-card.png");
let c0 = await callCount();
await clickAt(`document.querySelector('${D} [data-side-chat-allow-chat]')`);
await sleep(400);
check("② [이 채팅에서 허용] = side_chat_decide{allow, remember: true}(종류 글자는 싣지 않는다)",
  (await callsOf("side_chat_decide", c0)).map((a) => [a.requestId, a.decision, a.remember, "kind" in a]), [["r1", "allow", true, false]]);
await emit({ t: "permissionResolved", requestId: "r1", decision: "allow", by: "human" });
await emit({ t: "permPolicy", mode: "manual", allow: ["fileChange", "mcp:github"] });
await sleep(300);
check("② 사람이 답한 카드 = 허용했습니다 · 점 없음", [(await cardInfo(D, "r1")).result, await pendingDot()], ["허용했습니다", "running"]);

// ③ 칩 메뉴 — 라디오 둘 + 허용한 것
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
await sleep(300);
const m1 = await menuInfo();
check("③ 메뉴 — 라디오 둘(Manual ✓) · 설명 · \"이 채팅에서 허용한 것\" · 항목 칩 둘 · 포커스 안 · 화면 안", [m1.modes, m1.head, m1.allow, m1.focusIn, m1.inView], [
  [["manual", "menuitemradio", true, "권한이 필요한 일은 카드로 묻습니다"], ["auto", "menuitemradio", false, "파일 바꾸기 · 명령 · MCP 도구까지 묻지 않습니다"]],
  "이 채팅에서 허용한 것", [["fileChange", "파일 바꾸기"], ["mcp:github", "MCP · github"]], true, true]);
const fit1 = await menuFit(D);
console.log("info 메뉴 자리(독 380):", JSON.stringify(fit1));
check("③ 메뉴 자리(독 380) — 독 안(왼 · 오) · 오른쪽 끝 = 입력 칸 상자 오른쪽 끝 · 폭 ≤ min(320, 상자)", fitOf(fit1), fitWant);
await shot("perm-menu-allowed.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-perm-forget="fileChange"]')`);
await sleep(500);
const m2 = await menuInfo();
check("③ × = side_chat_forget_allow{fileChange} · 메뉴는 열린 채 · 칩 하나", [(await callsOf("side_chat_forget_allow", c0)).map((a) => a.kind), m2 !== null, m2?.allow.map((x) => x[0])], [["fileChange"], true, ["mcp:github"]]);
await key("ArrowDown");
await key("ArrowUp");
check("③ ↑↓ 는 메뉴 안에서 돈다", await ev(`!!document.activeElement?.closest('[data-chat-perm-menu]')`), true);
await key("Escape");
check("③ Esc = 닫힘 · 포커스 = 칩", [await ev(`!!document.querySelector('[data-chat-perm-menu]')`), await ev(`document.activeElement?.hasAttribute('data-chat-perm-chip') ?? false`)], [false, true]);

// ④ Auto 로
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
c0 = await callCount();
await clickAt(`document.querySelector('[data-perm-mode="auto"]')`);
await sleep(500);
const a1 = await chipInfo(D);
check("④ Auto 고르기 = side_chat_set_perm_mode{auto} · 메뉴 닫힘 · 칩 Auto · 강조색 면 · 그림",
  [(await callsOf("side_chat_set_perm_mode", c0)).map((a) => [a.chat, a.mode]), await ev(`!!document.querySelector('[data-chat-perm-menu]')`), a1.mode, a1.word, a1.accentBg, a1.icon, a1.noOverlap],
  [[["chat-a", "auto"]], false, "auto", "Auto", true, true, true]);
check("④ Auto 칩의 title", a1.title?.includes("Auto") && a1.title?.includes("묻지 않습니다"), true);
await shot("perm-chip-auto.png");

// ⑤ 서버가 대신 답한 줄
await emit({ t: "permissionAuto", requestId: "r2", kind: "command", title: "npm test", toolName: "commandExecution", by: "auto" });
await emit({ t: "permissionResolved", requestId: "r2", decision: "allow", by: "auto" });
await emit({ t: "permissionAuto", requestId: "r3", kind: "mcpTool", title: "github · search", toolName: "mcp__github__search", by: "remembered" });
await emit({ t: "permissionResolved", requestId: "r3", decision: "allow", by: "remembered" });
await sleep(400);
const l2 = await cardInfo(D, "r2");
const l3 = await cardInfo(D, "r3");
console.log("info 대신 답한 줄:", JSON.stringify([l2, l3]));
check("⑤ 대신 답한 요청 = 끝난 한 줄(단추 없음 · 낮은 높이) · 글자 · 점 없음",
  [l2.auto, l2.buttons.length, l2.result, l2.h <= 24, l3.auto, l3.result, await pendingDot()],
  ["auto", 0, "Auto 로 허용했습니다", true, "remembered", "이 채팅에서 허용한 종류라 허용했습니다", "running"]);
await shot("perm-auto-line.png");

// ⑥ 좁은 독 320 — 칩은 줄지 않고 모델 이름이 줄임표 · 카드 단추는 카드 안
const wide = (await chipInfo(D)).w;
await ev(`(async () => { const m = await ${importApp("app/side-chats.svelte.ts")}; m.setSideChatPick('chat-a', 'claude', 'my-custom-research-model-preview-20261101'); })()`);
await ev(`(async () => (await ${DOCK}).setChatDockWidth(320))()`);
await sleep(600);
const a2 = await chipInfo(D);
const nm = await evj(`(() => { const n = document.querySelector('${D} [data-chat-model-name]'); return JSON.stringify({ clipped: n.scrollWidth > n.clientWidth }); })()`);
await emit({ t: "permission", requestId: "r4", kind: "command", title: "Remove-Item build -Recurse", detail: "", toolName: "commandExecution" });
await sleep(400);
const k4 = await cardInfo(D, "r4");
console.log("info 320:", JSON.stringify([a2, nm, k4]));
check("⑥ 독 320 — 칩 폭 그대로 · 이름 줄임표 · 아래 줄 겹침 없음 · 카드 단추 셋이 카드 안", [a2.w === wide, nm.clipped, a2.noOverlap, a2.sameRow, k4.buttons.length, k4.inside], [true, true, true, true, 3, true]);
const b4 = await bodyInfo(D, "r4");
check("⑥ 독 320 — 명령 카드(무엇을 줄 · 명령 · 잘림 경고 없음) · 독 안 · 가로 넘침 없음 · 번호는 이 카드만",
  [b4.kind, b4.command, await ev(`!document.querySelector('${D} [data-side-chat-perm="r4"] [data-chat-tile-perm-truncated]')`), b4.inDock, b4.noHScroll, b4.hints.length, (await bodyInfo(D, "r1")).hints.length],
  ["명령을 실행하려 합니다", "Remove-Item build -Recurse", true, true, true, 3, 0]);
await shot("perm-320.png");
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
await sleep(300);
const fit2 = await menuFit(D);
console.log("info 메뉴 자리(독 320):", JSON.stringify(fit2));
check("⑥ 메뉴 자리(독 320) — 독 안(왼 · 오) · 오른쪽 끝 = 입력 칸 상자 오른쪽 끝 · 폭 ≤ min(320, 상자)", fitOf(fit2), fitWant);
await shot("perm-menu-320.png");
await key("Escape");
await ev(`(async () => (await ${DOCK}).setChatDockWidth(380))()`);
await sleep(300);

// ⑦ 설정 › MCP — '사이드 채팅에서 묻지 않기' 가 없다(옛 설정 칸이 남아 있어도)
await ev(`(async () => (await ${importApp("app/overlays.svelte.ts")}).openSettingsAt('mcp', 'ai-mcp-servers'))()`);
check("⑦ 설정 › MCP 서버 목록", await waitFor(`!!document.querySelector('[data-mcp-row]')`, 6000), true);
await sleep(400);
check("⑦ 목록 줄 — 사이드 채팅 칩 켜짐 · 묻지 않기 초록 점 없음 · 문구 없음",
  [await ev(`!!document.querySelector('[data-mcp-row] .agent-dot')`), await ev(`document.body.innerText.includes('묻지 않기')`)], [false, false]);
await shot("settings-mcp-list.png");
await clickAt(`document.querySelector('[data-mcp-row] .mcp-open')`);
check("⑦ 편집 화면", await waitFor(`!!document.getElementById('ai-mcp-enabled')`, 4000), true);
await sleep(300);
check("⑦ 편집 화면 — 묻지 않기 토글 · 이름 없음", [await ev(`!!document.getElementById('ai-mcp-no-ask')`), await ev(`document.body.innerText.includes('사이드 채팅에서 묻지 않기')`)], [false, false]);
await shot("settings-mcp-editor.png");
await key("Escape");
await key("Escape");

// ⑧ 카드 키(Ctrl+1/2/3 = 단추 순서) · Ctrl 을 누르는 동안만 번호 · 포커스가 독 밖이면 안 받음 · Esc(턴 중 = 정지 · 메뉴 먼저 · 턴 없으면 독 닫기) · 입력 칸 글
await ev(`(async () => (await ${DOCK}).openChatDock())()`);
check("⑧ 독 다시 열림", await waitFor(`!!document.querySelector('${D}.open textarea[data-flip-input]')`, 4000), true);
await sleep(400);
check("⑧ 입력 칸 글 = 채팅 타일과 같은 \"<CLI>에게 메시지 보내기\" · 정지 단추 툴팁 \"중단 (Esc)\"",
  [await ev(`document.querySelector('${D} textarea[data-flip-input]').placeholder`), await ev(`document.querySelector('${D} [data-flip-interrupt]')?.title ?? null`)],
  ["Claude Code에게 메시지 보내기", "중단 (Esc)"]);
await emit({ t: "permissionResolved", requestId: "r4", decision: "deny", by: "human" });
await emit({ t: "permission", requestId: "k1", kind: "tool", title: "Read", detail: "C:/elsewhere/notes.md", toolName: "Read" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="k1"]')`, 3000);
await focusInput();
await sleep(200);
const bk = await bodyInfo(D, "k1");
check("⑧ 읽기 카드 — 무엇을 줄 · 대상 경로 줄(설명 pre 없음)", [bk.kind, bk.target, bk.pre], ["파일을 읽으려 합니다", "C:/elsewhere/notes.md", false]);
check("⑧ 평소에는 번호가 안 보인다", await badges(D, "k1"), { shown: false, op: [0, 0, 0] });
await ctrlDown();
await sleep(400);
const bOn = await badges(D, "k1");
await shot("perm-card-keys.png");
await ctrlUp();
await sleep(200);
check("⑧ Ctrl 을 누르는 동안만 번호(0.15초 뒤) · 떼면 사라짐", [bOn, await badges(D, "k1")], [{ shown: true, op: [1, 1, 1] }, { shown: false, op: [0, 0, 0] }]);
await ev(`(document.documentElement.dataset.theme = 'light', 1)`);
await ctrlDown();
await sleep(400);
await shot("perm-card-keys-light.png");
await ctrlUp();
await ev(`(delete document.documentElement.dataset.theme, 1)`);
await sleep(200);
c0 = await callCount();
check(
  "⑧ 단추 차례 = 채팅 타일과 같다(허용 한 번 · 거절 · 이 채팅에서 허용)",
  await ev(`[...document.querySelectorAll('${D} [data-side-chat-perm="k1"] button[data-key-hint]')].map((b) => b.hasAttribute("data-side-chat-allow") ? "allow" : b.hasAttribute("data-side-chat-deny") ? "deny" : b.hasAttribute("data-side-chat-allow-chat") ? "allow-chat" : "?")`),
  ["allow", "deny", "allow-chat"],
);
await ctrlKey("Digit2");
check("⑧ Ctrl+2 = 둘째 단추 [거절] — 채팅 타일의 Ctrl+2 와 같은 뜻", await decides(c0), [["k1", "deny", false]]);
await emit({ t: "permissionResolved", requestId: "k1", decision: "deny", by: "human" });
await emit({ t: "permission", requestId: "k2", kind: "tool", title: "WebFetch", detail: "https://example.test/a", toolName: "WebFetch" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="k2"] [data-key-hint]')`, 3000);
c0 = await callCount();
await ctrlKey("Digit3");
check("⑧ Ctrl+3 = 셋째 단추 [이 채팅에서 허용] = decide{allow, remember}", await decides(c0), [["k2", "allow", true]]);
await emit({ t: "permissionResolved", requestId: "k2", decision: "allow", by: "human" });
await emit({ t: "permission", requestId: "k3", kind: "mcpTool", title: "github · search", detail: '{\n  "q": "aynx"\n}', toolName: "mcp__github__search" });
await emit({ t: "permission", requestId: "k4", kind: "tool", title: "Grep", detail: "TODO", toolName: "Grep" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="k4"] [data-key-hint]')`, 3000);
const b3 = await bodyInfo(D, "k3");
check("⑧ MCP 카드 — 서버 · 도구 · 인자 · 외부 MCP 표지 · 번호 없음(가장 최근 카드가 아님)",
  [await ev(`document.querySelector('${D} [data-side-chat-perm="k3"] [data-chat-tile-perm-mcp-server] .perm-path')?.textContent ?? null`), await ev(`document.querySelector('${D} [data-side-chat-perm="k3"] .perm-badge')?.textContent ?? null`), b3.hints.length],
  ["github", "외부 MCP", 0]);
// 포커스가 독 밖 — 받지 않는다
await ev(`(document.activeElement?.blur(), 1)`);
c0 = await callCount();
await ctrlKey("Digit1");
check("⑧ 포커스가 독 밖이면 Ctrl+1 을 받지 않는다", await decides(c0), []);
await focusInput();
c0 = await callCount();
await ctrlKey("Digit1");
check("⑧ 대기 카드 둘이면 가장 최근(아래) 카드만 — Ctrl+1 = [허용 한 번]", await decides(c0), [["k4", "allow", false]]);
await emit({ t: "permissionResolved", requestId: "k4", decision: "allow", by: "human" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="k3"] [data-key-hint]')`, 3000);
// 메뉴가 떠 있으면 키를 흘린다 · Esc 는 메뉴만
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
c0 = await callCount();
await ctrlKey("Digit1");
check("⑧ 모드 메뉴가 떠 있으면 Ctrl+1 을 받지 않는다", await decides(c0), []);
await key("Escape");
check("⑧ 턴 중 · 메뉴가 열린 Esc = 메뉴만 닫힘(정지 없음 · 독 그대로)",
  [await ev(`!!document.querySelector('[data-chat-perm-menu]')`), (await callsOf("side_chat_interrupt", c0)).length, await ev(`!!document.querySelector('${D}.open')`)], [false, 0, true]);
await emit({ t: "permissionResolved", requestId: "k3", decision: "deny", by: "human" });
await focusInput();
c0 = await callCount();
await key("Escape");
check("⑧ 턴 중 Esc = 정지 op 한 번 · 독은 열린 채", [(await callsOf("side_chat_interrupt", c0)).map((a) => a.chat), await ev(`!!document.querySelector('${D}.open')`)], [["chat-a"], true]);
await key("Escape");
check("⑧ 곧바로 한 번 더 = 삼키기만(정지 다시 안 보냄 · 독 그대로)", [(await callsOf("side_chat_interrupt", c0)).length, await ev(`!!document.querySelector('${D}.open')`)], [1, true]);
await emit({ t: "turnEnded", turn: null, outcome: "interrupted", message: null });
await sleep(1100);
await focusInput();
c0 = await callCount();
await key("Escape");
await sleep(300);
check("⑧ 턴이 없으면 Esc = 독 닫기(정지 없음)", [(await callsOf("side_chat_interrupt", c0)).length, await ev(`!!document.querySelector('${D}.open')`)], [0, false]);

// ═══ B. 원격 데스크톱 ═════════════════════════════════════════════════════════════
await bootPage({ remote: true, width: 1400, height: 900 });
LABEL = "remote-h-1";
errors.length = 0;
evSeq = 2;
await ev(`(async () => (await ${DOCK}).openChatDock())()`);
check("B 원격 데스크톱 — 모드 칩", await waitFor(`!!document.querySelector('${D}.open [data-chat-perm-chip]')`), true);
await sleep(500);
const b0 = await chipInfo(D);
check("B 칩 모양 같음(Manual · 24 · 겹침 없음)", [b0.mode, b0.h, b0.noOverlap, b0.sameRow], ["manual", 24, true, true]);
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
await shot("remote-perm-menu.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-perm-mode="auto"]')`);
await sleep(500);
check("B 원격 창에서도 모드 바꾸기 = side_chat_set_perm_mode", (await callsOf("side_chat_set_perm_mode", c0)).map((a) => a.mode), ["auto"]);
await emit({ t: "permission", requestId: "q1", kind: "tool", title: "Read", detail: "C:/elsewhere/a.txt", toolName: "Read" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="q1"]')`, 3000);
c0 = await callCount();
await clickAt(`document.querySelector('${D} [data-side-chat-allow-chat]')`);
await sleep(400);
check("B 원격 창 [이 채팅에서 허용] = decide{remember}", (await callsOf("side_chat_decide", c0)).map((a) => a.remember), [true]);
await shot("remote-perm-card.png");

// ═══ C. 원격 폰 ═══════════════════════════════════════════════════════════════════
await bootPage({ remote: true, width: 390, height: 844, mobile: true });
errors.length = 0;
evSeq = 2;
await waitFor(`!!document.querySelector('[data-signal="side-chat"]')`, 8000);
await ev(`document.querySelector('[data-signal="side-chat"]').click()`);
check("C 폰 덮개 — 모드 칩", await waitFor(`!!document.querySelector('${M} [data-chat-perm-chip]')`), true);
await sleep(600);
const p0 = await chipInfo(M);
check("C 폰 칩 — 24px · 아래 줄 겹침 없음 · 누르는 자리 넓힘", [p0.h, p0.noOverlap, p0.sameRow, await ev(`getComputedStyle(document.querySelector('${M} [data-chat-perm-chip]'), '::after').content !== 'none'`)], [24, true, true, true]);
await shot("phone-perm-chip.png");
await clickAt(`document.querySelector('${M} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
await sleep(300);
const pm = await menuInfo();
check("C 폰 메뉴 — 화면 안 · 라디오 줄 ≥ 44px", [pm.inView, pm.rowH.every((h) => h >= 44)], [true, true]);
const fit3 = await menuFit(M);
console.log("info 메뉴 자리(폰):", JSON.stringify(fit3));
check("C 폰 메뉴 자리 — 덮개 안(왼 · 오) · 오른쪽 끝 = 입력 칸 상자 오른쪽 끝 · 폭 ≤ min(320, 상자)", fitOf(fit3), fitWant);
await shot("phone-perm-menu.png");
await key("Escape");
await emit({ t: "permission", requestId: "f1", kind: "fileChange", title: "README.md", detail: "", toolName: "fileChange" });
await waitFor(`!!document.querySelector('${M} [data-side-chat-perm="f1"]')`, 3000);
await sleep(300);
const pk = await cardInfo(M, "f1");
check("C 폰 카드 — 단추 셋 · 카드 안", [pk.buttons.length, pk.inside], [3, true]);
const pb = await bodyInfo(M, "f1");
check("C 폰 카드 — 같은 판(머리 · 경로 · 가로 넘침 없음) · 번호 배지 없음", [pb.head, pb.files ?? pb.kind, pb.noHScroll, pb.hints], ["Claude Code가 권한을 묻고 있습니다", "패치를 적용하려 합니다", true, []]);
await shot("phone-perm-card.png");

// ═══ D. Codex 채팅 · 독 320 — 명령 · 파일 변경 카드 · Codex 안내 줄 ═════════════════════════════
await bootPage({ remote: false, width: 1280, height: 860, cli: "codex" });
LABEL = "main";
errors.length = 0;
evSeq = 2;
await ev(`(async () => (await ${DOCK}).openChatDock())()`);
check("D Codex 독", await waitFor(`!!document.querySelector('${D}.open textarea[data-flip-input]')`), true);
await ev(`(async () => (await ${DOCK}).setChatDockWidth(320))()`);
await sleep(500);
check("D 입력 칸 글 = \"Codex에게 메시지 보내기\"", await ev(`document.querySelector('${D} textarea[data-flip-input]').placeholder`), "Codex에게 메시지 보내기");
await emit({ t: "turnStarted", turn: null });
await emit({ t: "permission", requestId: "x1", kind: "fileChange", title: "src/a.ts, src/b.ts",
  detail: "rename helper\nsrc/a.ts\n@@ -1,2 +1,2 @@\n-export const oldName = 1;\n+export const newName = 1;\n keep();\nsrc/b.ts\n@@ -3 +3 @@\n-oldName();\n+newName();", toolName: "fileChange" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="x1"]')`, 3000);
await sleep(300);
const x1 = await bodyInfo(D, "x1");
console.log("info Codex 파일 변경:", JSON.stringify(x1));
check("D 파일 변경 카드 — 경로 둘 · 덩어리마다 경로 머리 · 색 줄 · 이유 · Codex 안내 · 독 안 · 가로 넘침 없음",
  [x1.head, x1.files, x1.rows.filter((r) => /^[-+]/.test(r)), x1.rows.filter((r) => r.startsWith("hunksrc/")), x1.reason, x1.tip, x1.inDock, x1.noHScroll],
  ["Codex가 권한을 묻고 있습니다", "src/a.ts · src/b.ts", ["-export const oldName = 1;", "+export const newName = 1;", "-oldName();", "+newName();"], ["hunksrc/a.ts", "hunksrc/b.ts"], "rename helper", true, true, true]);
check("D 단추 셋이 카드 안(320)", (await cardInfo(D, "x1")).inside, true);
await shot("codex-perm-320.png");
await ev(`(document.documentElement.dataset.theme = 'light', 1)`);
await sleep(200);
await shot("codex-perm-320-light.png");
await ev(`(delete document.documentElement.dataset.theme, 1)`);
await emit({ t: "permissionResolved", requestId: "x1", decision: "allow", by: "human" });
await emit({ t: "permission", requestId: "x2", kind: "command", title: "npm install --save-dev left-pad", detail: "needs network to install packages\nC:\\src\\proj", toolName: "commandExecution" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="x2"]')`, 3000);
await sleep(300);
const x2 = await bodyInfo(D, "x2");
check("D 명령 카드 — 명령 · 폴더 · 이유 따로 · 잘림 경고 없음 · Codex 안내",
  [x2.kind, x2.command, x2.cwd, x2.reason, await ev(`!document.querySelector('${D} [data-side-chat-perm="x2"] [data-chat-tile-perm-truncated]')`), x2.tip, x2.noHScroll],
  ["명령을 실행하려 합니다", "npm install --save-dev left-pad", "C:\\src\\proj", "needs network to install packages", true, true, true]);
check("D 답한 카드 = 흐린 카드 + 허용했습니다 줄", (await cardInfo(D, "x1")).result, "허용했습니다");
await shot("codex-perm-command-320.png");

// ═══ E. Antigravity 채팅 — 칩 · 메뉴 · 카드는 Claude · Codex 와 같다 · 압축 · MCP 줄 없음 · 연결 칩 그대로 ═══════════════
await bootPage({ remote: false, width: 1280, height: 860, cli: "agy" });
LABEL = "main";
errors.length = 0;
evSeq = 2;
const e0 = await callCount();
await ev(`(async () => (await ${DOCK}).openChatDock())()`);
check("E agy 독 · 모드 칩", await waitFor(`!!document.querySelector('${D}.open [data-chat-perm-chip]')`), true);
await sleep(500);
check("E 입력 칸 글 = \"Antigravity에게 메시지 보내기\"", await ev(`document.querySelector('${D} textarea[data-flip-input]').placeholder`), "Antigravity에게 메시지 보내기");
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu] [data-flip-cli-row]')`, 3000);
await sleep(300);
check("E CLI 고르기 = Claude Code · Codex · Antigravity(차례) · 지금 = Antigravity",
  await evj(`JSON.stringify([...document.querySelectorAll('[data-flip-model-menu] [data-flip-cli]')].map((b) => [b.dataset.flipCli, b.querySelector('.seg-name').textContent.trim(), b.getAttribute('aria-checked') === 'true']))`),
  [["claude", "Claude Code", false], ["codex", "Codex", false], ["agy", "Antigravity", true]]);
await shot("agy-cli-picker.png");
await key("Escape");
const g0 = await chipInfo(D);
check("E 칩 = Manual · 중성 면 · 겹침 없음", [g0.mode, g0.word, g0.accentBg, g0.noOverlap], ["manual", "Manual", false, true]);
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
await sleep(300);
const gm = await menuInfo();
check("E 메뉴 = 라디오 둘(Manual ✓ · agy 설명 / Auto · 기존 설명) · 허용 목록 없음 · 화면 안",
  [gm.modes, gm.head, gm.allow, gm.inView],
  [[["manual", "menuitemradio", true, "셸 명령 · 파일 바꾸기는 카드로 묻습니다 — Antigravity 가 신뢰한 폴더에서는 파일 바꾸기를 묻지 않습니다"],
    ["auto", "menuitemradio", false, "파일 바꾸기 · 명령 · MCP 도구까지 묻지 않습니다"]], null, [], true]);
await shot("agy-perm-menu.png");
await key("Escape");
// 셸 명령 카드 — 단추 셋 · 명령 = 설명 글
await emit({ t: "turnStarted", turn: null });
await emit({ t: "permission", requestId: "g1", kind: "command", title: "Run command", detail: "npm test -- --run", toolName: "run_command" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="g1"]')`, 3000);
await focusInput();
await sleep(300);
const gk1 = await cardInfo(D, "g1");
const gb1 = await bodyInfo(D, "g1");
console.log("info agy 명령 카드:", JSON.stringify([gk1, gb1]));
check("E 명령 카드 — 단추 셋(Claude · Codex 와 같은 차례) · 머리 · 명령 · 번호 1 · 2 · 3", [gk1.buttons, gb1.head, gb1.kind, gb1.command, gb1.hints],
  [[["sideChatAllow", "허용 한 번"], ["sideChatDeny", "거절"], ["sideChatAllowChat", "이 채팅에서 허용"]], "Antigravity가 권한을 묻고 있습니다", "명령을 실행하려 합니다", "npm test -- --run",
    ["1:Control+1", "2:Control+2", "3:Control+3"]]);
await shot("agy-perm-command.png");
let ge = await callCount();
await ctrlKey("Digit3");
check("E Ctrl+3 = [이 채팅에서 허용] = decide{allow, remember: true}", await decides(ge), [["g1", "allow", true]]);
await emit({ t: "permissionResolved", requestId: "g1", decision: "allow", by: "human" });
await emit({ t: "permPolicy", mode: "manual", allow: ["command"] });
await sleep(300);
check("E 허용 목록이 서면 칩 = Manual 그대로", (await chipInfo(D)).mode, "manual");
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
await sleep(300);
const gm2 = await menuInfo();
check("E 메뉴의 허용 목록 = \"이 채팅에서 허용한 것\" · 셸 명령(샌드박스 낱말 아님)", [gm2.head, gm2.allow], ["이 채팅에서 허용한 것", [["command", "셸 명령"]]]);
await shot("agy-perm-menu-allowed.png");
await key("Escape");
// 파일 편집 카드 — 설명 = 경로 줄 + unified diff(`side_chat/agy.rs` 의 edit_card)
await emit({ t: "permission", requestId: "g2", kind: "fileChange", title: "Edit main.ts", detail: "src/main.ts\n@@ -1,1 +1,1 @@\n-a\n+b\n", toolName: "replace_file_content" });
await waitFor(`!!document.querySelector('${D} [data-side-chat-perm="g2"]')`, 3000);
await focusInput();
await sleep(300);
const gb2 = await bodyInfo(D, "g2");
check("E 파일 편집 카드 — 경로 · 색 diff · 단추 셋 · 가로 넘침 없음",
  [gb2.files, gb2.rows, (await cardInfo(D, "g2")).buttons.length, gb2.noHScroll], ["src/main.ts", ["hunk@@ -1,1 +1,1 @@", "-a", "+b"], 3, true]);
await shot("agy-perm-file.png");
ge = await callCount();
await ctrlKey("Digit2");
check("E Ctrl+2 = [거절]", await decides(ge), [["g2", "deny", false]]);
await emit({ t: "permissionResolved", requestId: "g2", decision: "deny", by: "human" });
// Auto 로 — 같은 op · 칩 강조색
await clickAt(`document.querySelector('${D} [data-chat-perm-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-perm-menu]')`, 3000);
ge = await callCount();
await clickAt(`document.querySelector('[data-perm-mode="auto"]')`);
await sleep(500);
const ga = await chipInfo(D);
check("E Auto 고르기 = side_chat_set_perm_mode{auto} · 메뉴 닫힘 · 칩 Auto · 강조색 면",
  [(await callsOf("side_chat_set_perm_mode", ge)).map((a) => [a.chat, a.mode]), await ev(`!!document.querySelector('[data-chat-perm-menu]')`), ga.mode, ga.word, ga.accentBg],
  [[["chat-a", "auto"]], false, "auto", "Auto", true]);
await shot("agy-perm-chip-auto.png");
// 서버가 Auto 로 대신 답한 줄 · 고정 허용(Aynx 읽기 도구 — `permissionResolved` 없음) · 고정 거절 알림
await emit({ t: "permissionAuto", requestId: "g4", kind: "command", title: "Run command", toolName: "run_command", by: "auto" });
await emit({ t: "permissionResolved", requestId: "g4", decision: "allow", by: "auto" });
await emit({ t: "permissionAuto", requestId: "g3", kind: "mcpTool", title: "aynx · list_sessions", toolName: "mcp_aynx-sessions_list_sessions", by: "fixed" });
await emit({ t: "notice", code: "denied-by-policy", detail: "tool" });
await sleep(400);
const gl4 = await cardInfo(D, "g4");
const gl3 = await cardInfo(D, "g3");
check("E Auto 로 대신 답한 줄 = 기존 글", [gl4.auto, gl4.buttons.length, gl4.result], ["auto", 0, "Auto 로 허용했습니다"]);
check("E 고정 허용 = 끝난 한 줄 · 고정 허용 글 · 그림이 Auto 줄과 다름(방패)",
  [gl3.auto, gl3.buttons.length, gl3.result, await ev(`document.querySelector('${D} [data-side-chat-perm="g3"] .perm-auto-icon svg')?.outerHTML === document.querySelector('${D} [data-side-chat-perm="g4"] .perm-auto-icon svg')?.outerHTML`)],
  ["fixed", 0, "Aynx 읽기 도구라 묻지 않고 허용했습니다", false]);
check("E denied-by-policy 알림 글", await ev(`document.querySelector('${D} [data-side-chat-notice="denied-by-policy"]')?.textContent.trim() ?? null`), "사이드 채팅에서 허용하지 않는 요청이라 묻지 않고 거절했습니다.");
await shot("agy-policy-lines.png");
// 컨텍스트 고리 풍선 — 압축 · MCP 줄 없음
await emit({ t: "contextUsage", used: 40000, window: 200000, source: "tokenUsage" });
await waitFor(`!!document.querySelector('${D} [data-chat-tile-context]')`, 3000);
await clickAt(`document.querySelector('${D} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 3000);
await sleep(300);
check("E 컨텍스트 풍선 = agy 꼴 · 압축 단추 · 지침 칸 · MCP 줄 없음",
  [await ev(`document.querySelector('[data-chat-tile-context-popover]').dataset.chatTileContextPopover`), await ev(`!!document.querySelector('[data-chat-tile-compact], [data-chat-tile-compact-instr]')`), await ev(`!!document.querySelector('[data-chat-tile-context-mcp]')`)],
  ["agy", false, false]);
await shot("agy-context.png");
await key("Escape");
// 타일 연결 줄 — agy 채팅에도 다른 CLI 와 같이 선다(고르기 · 칩은 `side-chat-composer-harness` ④ 가 CLI 와 무관하게 본다 — 이 판에는 연결할 타일이 없다)
await clickAt(`document.querySelector('${D} [data-chat-plus]')`);
await waitFor(`!!document.querySelector('[data-toolbar-menu]')`, 3000);
check("E [+] 메뉴에 타일 연결 줄", await ev(`(() => { const b = document.querySelector('[data-toolbar-menu] [data-menu-key="link"]'); return !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true'; })()`), true);
await shot("agy-plus-menu.png");
for (let i = 0; i < 3 && (await ev(`!!document.querySelector('[data-toolbar-menu]')`)); i++) await key("Escape");
check("E 부르지 않은 op — 압축 · MCP 상태 · CLI 설정 읽기 (모드 바꾸기는 Auto 고르기 한 번뿐)",
  await Promise.all(["side_chat_set_perm_mode", "side_chat_compact", "side_chat_mcp_status", "side_chat_cli_settings"].map(async (c) => (await callsOf(c, e0)).length)),
  [1, 0, 0, 0]);

// 폰 — 같은 문 · 같은 칩 · 단추 셋
await bootPage({ remote: true, width: 390, height: 844, mobile: true, cli: "agy" });
LABEL = "remote-h-1";
errors.length = 0;
evSeq = 2;
await waitFor(`!!document.querySelector('[data-signal="side-chat"]')`, 8000);
await ev(`document.querySelector('[data-signal="side-chat"]').click()`);
check("E 폰 덮개 — 모드 칩 Manual", await waitFor(`document.querySelector('${M} [data-chat-perm-chip]')?.dataset.chatPermChip === 'manual'`), true);
await emit({ t: "permission", requestId: "gp", kind: "command", title: "Run command", detail: "dir", toolName: "run_command" });
await waitFor(`!!document.querySelector('${M} [data-side-chat-perm="gp"]')`, 3000);
await sleep(300);
const gpk = await cardInfo(M, "gp");
check("E 폰 카드 — 단추 셋 · 카드 안", [gpk.buttons.length, gpk.inside], [3, true]);
await shot("agy-phone-card.png");

if (errors.length) console.log("ERRORS\n  " + errors.join("\n  "));
check("잡히지 않은 예외 · 콘솔 오류 0", errors.length, 0);
console.log(bad === 0 ? "ALL OK" : `${bad} FAILED`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
