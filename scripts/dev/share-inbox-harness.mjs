// 공유 받기(원격 창) — 기기 앱의 이음매 `__AYNX_DEVICE__.share` 를 스텁으로 걸고, 시트 · 넣을 곳 · 넣기를 본다.
// 거울(메인 PC 화면)은 채팅 타일 · 터미널 AI 타일(Claude · 괄호 붙여넣기 켬) · 셸 타일(괄호 붙여넣기 꺼짐) 셋. 셸 스텁은 메아리를 내지 않아
// 넣은 바이트는 `window.__writes` 로 본다.
//
// ① 글만 → 시트(지금 보는 채팅 타일이 맨 위) → 채팅 타일 입력 칸에 글 · chat_tile_send 0 · done
// ② 글 + 그림 → 사이드 채팅(덮개가 채팅으로 · 입력 칸 글 · 첨부 칩 하나) · 진행 표시(파일 1/1) · 잘림 · 뺀 파일 줄
// ③ 터미널 AI 타일(다른 탭 · 폰이 시청자를 떼어 둔 뒤)에 여러 줄 — 괄호 붙여넣기로 감싼 바이트 하나 · 밖에 \r 없음
// ④ 셸 타일 · 괄호 붙여넣기 꺼짐 + 여러 줄 → 거절 안내 · 시트 · 공유 남음 · 쓴 바이트 없음
// ⑤ 파일이 있으면 셸 타일은 후보에 없다
// ⑥ 가림막이 서 있으면 안 뜨고 걷히면 뜬다
// ⑦ [버리기] → done
// ⑧ 휴대폰 '뒤로'(history.back) → 닫힘 = 버리기(폰 · 넓은 화면)
// ⑨ 이음매가 없는 브라우저 — 귀띔이 와도 아무 일 없음
// ⑩ 넓은 화면(1000x700 · 원격)에서도 뜬다 · 폭 제한 · 밝은 테마
// ⑪ peek 이 늦게 답해도 뜬다 · 떠 있는 중 새 공유 → 내용이 바뀌고 옛것은 done
// ⑫ 파일을 읽는 사이 새 공유 → 옛 sid 읽기 reject → 붙인 것 없이 새 공유로 바뀐다
// ⑬ 이벤트 없이 부팅 때 이미 대기 중 → 부팅 뒤 peek 한 번으로 뜬다
// ⑭ 상시 알림 수 — 거울이 비춘 타일 상태 점(실행 중 · 권한 대기)을 `__AYNX_DEVICE__.activity` 로 넘긴다
// 측정: 시트가 화면 안 · 가로 넘침 없음 · 누르는 대상 44px 이상. 콘솔 오류 0.
//
//   node scripts/dev/run-harness.mjs share-inbox-harness.mjs <outdir> --size 400x844
import { waitBoot } from "./boot-wait.mjs";
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import fs from "node:fs";
import path from "node:path";
const [outdir = "out", port = process.env.CDP_PORT ?? "9281"] = process.argv.slice(2);
const PAGE_PORT = process.env.PAGE_PORT ?? "1447";
fs.mkdirSync(outdir, { recursive: true });
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const target = list.find((x) => x.type === "page" && x.url.includes(`localhost:${PAGE_PORT}`));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
    return;
  }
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
const mouse = (type, x, y, extra = {}) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
/** 진짜 마우스로 누른다 — 자리가 가라앉은 뒤(시트가 미끄러져 드는 동안 재면 다른 곳을 누른다) 가운데 */
const clickAt = async (expr) => {
  await ev(`(${expr})?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
  const at = () => evj(`(() => { const e = ${expr}; if (!e) return 'null'; const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }); })()`);
  let r = await at();
  for (let i = 0; i < 20 && r; i++) {
    await sleep(120);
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
const rows = [];
const check = (name, got, want) => {
  const okj = JSON.stringify(got) === JSON.stringify(want);
  if (!okj) bad += 1;
  rows.push([okj ? "PASS" : "FAIL", name, JSON.stringify(got), okj ? "" : JSON.stringify(want)]);
  console.log(`${okj ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${okj ? "" : ` (want ${JSON.stringify(want)})`}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const W = importApp("app/tabs.svelte.ts");
const S = importApp("lib/session.ts");
const SESS = importApp("app/sessions.svelte.ts");
const VEIL = importApp("app/veil.svelte.ts");

const CHAT = "ct-0f1e2d3c-4b5a-4697-8877-665544332211";
const ESC = "\x1b", BEL = "\x07";
// AI 타일 · 셸 타일의 첫 화면 — 프롬프트 + 괄호 붙여넣기 켬(AI) / 그대로 꺼짐(셸)
const PROMPT_BR = `${ESC}]133;A${BEL}> ${ESC}]133;B${BEL}${ESC}[?2004h`;
const PROMPT_PLAIN = `${ESC}]133;A${BEL}PS C:\\> ${ESC}]133;B${BEL}`;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

const stub = ({ seam, pre = null, peekDelay = 0 }) => `
  performance.setResourceTimingBufferSize(10000);
  window.__AYNX_REMOTE__ = true;
  try { localStorage.clear(); } catch {}
  const cbs = new Map(); let n = 0; window.__chan = {}; window.__calls = []; window.__writes = [];
  const evts = new Map();
  window.__emit = (name, payload) => { const ids = evts.get(name) ?? []; for (const id of ids) cbs.get(id)?.({ event: name, id, payload }); return ids.length; };
  let nextSession = 100;
  window.__feed = (sid, text) => { const c = window.__chan[sid]; if (!c) return 'no session'; const cb = cbs.get(c.cb); if (!cb) return 'no cb'; cb({ message: new TextEncoder().encode(text).buffer, index: c.idx++ }); return 'ok'; };
  const PROMPTS = { 'hs-a': ${JSON.stringify(PROMPT_BR)}, 'hs-s': ${JSON.stringify(PROMPT_PLAIN)} };
  ${seam ? `
  // ── 기기 앱의 공유 이음매(폴리필이 거는 것) ──
  // pre = 이벤트 없이 부팅 때 이미 대기 중인 공유 · __peekDelay = 앱이 캐시에 복사하는 동안 peek 이 답을 미룬다
  window.__shareQ = ${JSON.stringify(pre)}; window.__shareFiles = []; window.__shareDone = []; window.__shareReads = []; window.__shareDelay = 0;
  window.__peekDelay = ${peekDelay};
  window.__activity = [];
  window.__AYNX_DEVICE__ = { activity: (r, w) => window.__activity.push([r, w]), share: {
    peek: () => new Promise((r) => setTimeout(() => r(window.__shareQ), window.__peekDelay)),
    // 앱은 새 공유가 오면 앞의 것을 버린다 — 옛 sid 읽기는 reject
    file: (sid, i, onProgress) => new Promise((ok, no) => {
      window.__shareReads.push([sid, i]);
      const f = window.__shareFiles[i]; const half = window.__shareDelay / 2;
      const stale = () => window.__shareQ?.sid !== sid;
      setTimeout(() => { if (!f || stale()) { no(new Error('gone')); return; } onProgress?.(Math.floor(f.size / 2)); setTimeout(() => { if (stale()) { no(new Error('gone')); return; } onProgress?.(f.size); ok(f); }, half); }, half);
    }),
    done: (sid) => { window.__shareDone.push(sid); if (window.__shareQ?.sid === sid) window.__shareQ = null; },
  } };
  window.__share = (q, files = []) => { window.__shareQ = q; window.__shareFiles = files; window.dispatchEvent(new Event('aynx-device-share')); return true; };
  ` : ""}
  const NOW = Date.now();
  const FILE = { v: 2, current: 'chat-a', last: { cli: 'claude', model: '', effort: '' },
    chats: [{ id: 'chat-a', cli: 'claude', model: '', effort: '', title: 'notes', createdAt: NOW - 600000, usedAt: NOW - 60000, used: [], links: {} }] };
  const sideSnap = () => ({ link: null, chat: 'chat-a', cli: 'claude', model: '', effort: null, epoch: 1, leaseEpoch: 1, seq: 0, status: 'idle',
    conversationId: null, cwd: null, mcpServers: [], liveTurn: [], pending: [] });
  const ctSnap = (chat) => ({ chat, cli: 'claude', model: '', effort: null, cwd: 'C:/src/proj', epoch: 0, seq: 0, status: 'stopped', conversationId: null,
    mcpServers: [], liveTurn: [], pending: [], steer: true, queued: [] });
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true, mcp: true, remote: true }],
    mcp_status: { clis: [{ id: 'claude', name: 'Claude Code', installed: true, registered: true }] },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null, reap_window_sessions: null, session_log_path: null,
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_dir: 'C:/Users/me/side-chats/chat-a',
    side_chat_list: [{ chat: 'chat-a', cli: 'claude', model: '', effort: null, epoch: 1, status: 'idle', conversationId: null, viewers: 1, detached: false }],
    agent_states_snapshot: [], local_home: 'C:\\\\Users\\\\h', projects_list: [], host_history_list: {},
    agent_conversation_links: [], save_settings: null, codex_models: { configured: null, models: [] },
    chat_tile_seen: { sent: true }, chat_tile_last: {},
  };
  let att = 0;
  const label = 'remote-h-1';
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args, opts) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'attach_session_viewer') {
        const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0, stream: args.stream };
        setTimeout(() => window.__feed(id, PROMPTS[args.stream] ?? ''), 300);
        return Promise.resolve({ id, kind: 'local', lease: { stream: args.stream, sessionEpoch: 1, leaseEpoch: 1 }, start: 0, end: 0, replayed: false, overrunBytes: 0, shell: 'pwsh', viewer: true, sizeOwner: false });
      }
      if (cmd === 'detach_session_viewer' || cmd === 'release_session_viewer') return Promise.resolve(null);
      if (cmd === 'probe_session') return Promise.resolve({ state: 'attached', kind: 'local', sessionEpoch: 1, checkpoint: null });
      if (cmd === 'write_session') { window.__writes.push({ stream: args.stream ?? null, data: args.data, source: args.source ?? null }); return Promise.resolve(null); }
      if (cmd === 'resize_session' || cmd === 'claim_session_size') return Promise.resolve(true);
      if (cmd === 'chat_tile_subscribe') return Promise.resolve({ subGen: 1, snapshot: ctSnap(args.chat) });
      if (cmd === 'chat_tile_unsubscribe') return Promise.resolve(true);
      if (cmd === 'chat_tile_send') return Promise.resolve({ epoch: 1, delivery: 'turn' });
      if (cmd === 'stage_agent_attachment') { att += 1; const name = decodeURIComponent(opts?.headers?.['x-file-name'] ?? 'x');
        return Promise.resolve('C:/Users/h/AppData/Roaming/aynx-dev/attachments/' + String(att).padStart(64, '0') + '/' + name); }
      if (cmd === 'agent_conversation_transcript') return Promise.resolve({ items: [], cursor: null });
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false }, app: { status_bar: 'bottom', tile_header: 'always' }, automation: { auto_approve: false } });
      if (cmd === 'side_chats_load') return Promise.resolve({ json: JSON.stringify(FILE), rev: 1 });
      if (cmd === 'side_chats_save') return Promise.resolve({ rev: 2 });
      if (cmd === 'side_chat_subscribe') return Promise.resolve(null);
      if (cmd === 'side_chat_attach') return Promise.resolve(sideSnap());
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
let scriptId = null;
const bootPage = async ({ width, height, mobile, seam = true, pre = null, peekDelay = 0 }) => {
  if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
  scriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: stub({ seam, pre, peekDelay }) })).result.identifier;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send("Page.reload", { ignoreCache: true });
  if (mobile) await waitFor(`!!document.querySelector('.mobile-bar')`, 15000);
  else await waitBoot(ev);
  await send("Page.bringToFront");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (let i = 0; i < 50; i++) {
    if ((await ev(`(async () => { try { await ${W}; await ${SESS}; return true; } catch { return false; } })()`)) === true) break;
    await sleep(300);
  }
  await sleep(800);
};

/** 메인 PC 화면 — 채팅 타일(지금 탭) · 터미널 AI 타일 · 셸 타일, 탭마다 하나 */
const installMirror = async () =>
  ev(`(async () => {
    const s = await ${importApp("mirror/snapshot")};
    const tab = (n, title, pane) => ({ id: 'home-tab-' + n, title, tabKey: 'tk' + n, workspaceId: 'w1', root: { type: 'leaf', pane } });
    const tabs = [
      tab(1, 'Chat', { id: 'home-c', kind: 'chat', tileKey: 'fk-c', chat: { chatId: '${CHAT}', cli: 'claude', model: '', effort: '', cwd: 'C:/src/proj' } }),
      tab(2, 'Claude', { id: 'home-a', kind: 'local', shell: 'pwsh', tileKey: 'fk-a', historyStreamId: 'hs-a' }),
      tab(3, 'Shell', { id: 'home-s', kind: 'local', shell: 'pwsh', tileKey: 'fk-s', historyStreamId: 'hs-s' }),
    ];
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs, activeTabId: 'home-tab-1',
      focusOf: (t) => t.root.pane.id, viewOf: (p) => (p.id === 'home-a' ? { ai: 'claude' } : null) }));
    return 'ok';
  })()`);

const panesNow = async () =>
  evj(`(async () => { const w = await ${W}; const s = await ${S}; const ss = await ${SESS};
    return JSON.stringify(w.residentWindowTabs().flatMap((t) => s.listPanes(t.root).map((p) => ({ id: p.id, tab: t.id, kind: p.kind, stream: p.historyStreamId ?? null, sid: ss.sessionOf(p.id) })))); })()`);
const ids = {};
const setupMirror = async (label) => {
  check(`${label} 거울 설치`, await installMirror(), "ok");
  // 원격 창의 안내 토스트("메인 PC 창이 닫혀 있어…")가 시트 단추를 덮는다 — 이 판만 토스트를 숨긴다(code-to-term-chat 과 같다)
  await ev(`(() => { const s = document.createElement('style'); s.textContent = '.toast { display: none !important; }'; document.head.append(s); })()`);
  let ps = [];
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    ps = await panesNow();
    if (ps.length === 3) break;
  }
  ids.chat = ps.find((p) => p.kind === "chat")?.id ?? null;
  ids.agent = ps.find((p) => p.stream === "hs-a")?.id ?? null;
  ids.shell = ps.find((p) => p.stream === "hs-s")?.id ?? null;
  check(`${label} 타일 셋`, [!!ids.chat, !!ids.agent, !!ids.shell], [true, true, true]);
  check(`${label} 채팅 타일 입력 칸이 섰다`, await waitFor(`!!document.querySelector('[data-chat-tile] [data-flip-input]')`, 8000), true);
};

const SHEET = "[data-share-sheet]";
const sheetUp = () => ev(`!!document.querySelector('${SHEET}')`);
const sheetRows = () =>
  evj(`JSON.stringify([...document.querySelectorAll('${SHEET} [data-share-target]')].map((b) => [b.dataset.shareTarget, b.dataset.shareForm, b.classList.contains('current')]))`);
const row = (key) => `document.querySelector('${SHEET} [data-share-target="${key}"]')`;
const done = () => evj(`JSON.stringify(window.__shareDone)`);
const pasteWrites = (stream, from = 0) => evj(`JSON.stringify(window.__writes.slice(${from}).filter((w) => w.stream === '${stream}' && w.source === 'paste').map((w) => w.data))`);
const callsOf = (cmd) => evj(`JSON.stringify(window.__calls.filter(([c]) => c === '${cmd}').map(([, a]) => a))`);
/** 시트가 화면 안 · 가로 넘침 없음 · 누르는 대상(단추) 모두 44px 이상 */
const measure = () =>
  evj(`(() => { const s = document.querySelector('${SHEET}'); if (!s) return 'null'; const R = s.getBoundingClientRect();
    const small = [...s.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.height < 44 || r.width < 44); }).map((b) => b.textContent.trim().slice(0, 20));
    const over = [...s.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > R.right + 0.5 || r.left < R.left - 0.5); }).length;
    return JSON.stringify({ inside: R.left >= -0.5 && R.right <= innerWidth + 0.5 && R.bottom <= innerHeight + 0.5 && R.top >= 0, scroll: document.documentElement.scrollWidth <= innerWidth + 1, small, over, width: Math.round(R.width) }); })()`);
const FILES = (names) => `[${names.map((n) => `new File([Uint8Array.from(atob('${PNG}'), (c) => c.charCodeAt(0))], ${JSON.stringify(n)}, { type: 'image/png' })`).join(", ")}]`;
const shareSize = () => ev(`atob('${PNG}').length`);

// ════════════════════════════════════════════════════════════════════════════════
// 판 1 — 원격 폰(400x844)
// ════════════════════════════════════════════════════════════════════════════════
await bootPage({ width: 400, height: 844, mobile: true });
errors.length = 0;
await setupMirror("폰");

// ① 글만 → 지금 보는 채팅 타일
const TEXT1 = "공유한 글입니다\nhttps://example.com/a";
await ev(`window.__share({ sid: 1, text: ${JSON.stringify(TEXT1)}, cut: false, files: [], skipped: 0 })`);
check("① 글만 — 시트가 뜬다", await waitFor(`!!document.querySelector('${SHEET}')`, 5000), true);
await sleep(400);
check("① 넣을 곳 — 지금 보는 채팅 타일 · 사이드 채팅 · 다른 탭의 AI 타일 · 셸 타일", await sheetRows(),
  [[ids.chat, "chat", true], ["side-chat", "side-chat", false], [ids.agent, "agent", false], [ids.shell, "shell", false]]);
check("① 미리 보기 글 · 설명 줄", [await ev(`document.querySelector('${SHEET} [data-share-text]')?.textContent`), await ev(`!!document.querySelector('${SHEET} .note')`)], [TEXT1, true]);
check("① 측정(폰)", await measure(), { inside: true, scroll: true, small: [], over: 0, width: 400 });
await shot("share-web-text.png");
await clickAt(row(ids.chat));
check("① 넣은 뒤 시트 닫힘", await waitFor(`!document.querySelector('${SHEET}')`, 5000), true);
check("① 채팅 타일 입력 칸에 글 · 보내기 0 · done[1]",
  [await ev(`document.querySelector('[data-chat-tile] [data-flip-input]')?.value`), (await callsOf("chat_tile_send")).length, await done()], [TEXT1, 0, [1]]);

// ② 글 + 그림 → 사이드 채팅 · ⑤ 셸 타일 없음 · 진행 표시
const size = await shareSize();
await ev(`(window.__shareDelay = 2400, 1)`);
await ev(`window.__share({ sid: 2, text: 'see picture', cut: true, files: [{ name: 'shot.png', mime: 'image/png', size: ${size} }], skipped: 2 }, ${FILES(["shot.png"])})`);
check("② 글 + 그림 — 시트", await waitFor(`!!document.querySelector('${SHEET}')`, 5000), true);
await sleep(400);
check("⑤ 파일이 있으면 셸 타일은 후보에 없다", (await sheetRows()).map((r) => r[1]), ["chat", "side-chat", "agent"]);
check("② 파일 줄 · 잘림 · 뺀 파일 줄", [await ev(`document.querySelectorAll('${SHEET} [data-share-file]').length`), await ev(`!!document.querySelector('${SHEET} [data-share-cut]')`), await ev(`document.querySelector('${SHEET} [data-share-skipped]')?.textContent.includes('2')`)], [1, true, true]);
check("② 측정(폰 · 파일)", await measure(), { inside: true, scroll: true, small: [], over: 0, width: 400 });
await shot("share-web-files.png");
await clickAt(row("side-chat"));
check("② 읽는 동안 진행 표시(파일 1/1)", await waitFor(`document.querySelector('${SHEET} [data-share-busy]')?.textContent.includes('1/1') ?? false`, 3000), true);
await sleep(500);
await shot("share-web-progress.png");
check("② 넣은 뒤 폰 덮개 = 사이드 채팅", await waitFor(`!document.querySelector('${SHEET}') && !!document.querySelector('[data-mobile-chat]')`, 8000), true);
await sleep(600);
check("② 사이드 채팅 입력 칸 글 · 첨부 칩 하나 · 이음매 읽기 한 번 · done[1,2]",
  [await ev(`document.querySelector('[data-mobile-chat] [data-flip-input]')?.value`), await ev(`document.querySelectorAll('[data-mobile-chat] [data-flip-attachment]').length`),
    await evj(`JSON.stringify(window.__shareReads)`), await done()],
  ["see picture", 1, [[2, 0]], [1, 2]]);
await ev(`(window.__shareDelay = 0, 1)`);
await ev(`history.back()`);
await waitFor(`!document.querySelector('[data-mobile-chat]')`, 3000);
await sleep(400);

// ③ 다른 탭의 터미널 AI 타일 — 폰이 시청자를 떼어 둔 뒤(3초)
await sleep(4000);
check("③ (준비) AI 타일의 시청자가 떼어져 있다", (await panesNow()).find((p) => p.id === ids.agent)?.sid ?? null, null);
const TEXT3 = "line one\nline two";
await ev(`window.__share({ sid: 3, text: ${JSON.stringify(TEXT3)}, cut: false, files: [], skipped: 0 })`);
await waitFor(`!!document.querySelector('${SHEET}')`, 5000);
await sleep(400);
let w0 = await ev(`window.__writes.length`);
await clickAt(row(ids.agent));
check("③ 넣은 뒤 시트 닫힘", await waitFor(`!document.querySelector('${SHEET}')`, 9000), true);
const w3 = await pasteWrites("hs-a", w0);
check("③ AI 타일 바이트 = 괄호 붙여넣기 하나 · 밖에 \\r 없음", w3, [`\x1b[200~line one\rline two\x1b[201~`]);
check("③ Enter 바이트 없음(다른 쓰기 0)", await evj(`JSON.stringify(window.__writes.slice(${w0}).filter((w) => w.source !== 'paste').length)`), 0);
check("③ 지금 타일 = AI 타일 · done[…3]", [await ev(`(async () => (await ${W}).focusedPane()?.id ?? null)()`), (await done()).includes(3)], [ids.agent, true]);

// ④ 셸 타일 · 괄호 붙여넣기 꺼짐 + 여러 줄 → 거절 · 시트 남음 · ⑦ [버리기]
await ev(`window.__share({ sid: 4, text: 'echo a\\necho b', cut: false, files: [], skipped: 0 })`);
await waitFor(`!!document.querySelector('${SHEET}')`, 5000);
await sleep(400);
w0 = await ev(`window.__writes.length`);
await clickAt(row(ids.shell));
check("④ 거절 안내 한 줄 · 시트 남음", await waitFor(`!!document.querySelector('${SHEET} [data-share-error]')`, 9000), true);
check("④ 쓴 바이트 없음 · 공유 남음(done 에 4 없음)", [(await pasteWrites("hs-s", w0)).length, (await done()).includes(4)], [0, false]);
check("④ 측정(폰 · 실패)", await measure(), { inside: true, scroll: true, small: [], over: 0, width: 400 });
await shot("share-web-fail.png");
await clickAt(`document.querySelector('${SHEET} [data-share-discard]')`);
check("⑦ [버리기] → 시트 닫힘 · done[…4]", [await waitFor(`!document.querySelector('${SHEET}')`, 3000), (await done()).includes(4)], [true, true]);

// ⑥ 가림막 — 서 있으면 안 뜨고 걷히면 뜬다 · ⑧ 휴대폰 '뒤로' = 버리기
await ev(`(async () => { (await ${VEIL}).openVeil(); return 1; })()`);
await sleep(300);
await ev(`window.__share({ sid: 5, text: 'while veiled', cut: false, files: [], skipped: 0 })`);
await sleep(1200);
check("⑥ 가림막이 서 있으면 시트 없음", await sheetUp(), false);
await ev(`(async () => { (await ${VEIL}).closeVeil(); return 1; })()`);
check("⑥ 걷히면 뜬다", await waitFor(`!!document.querySelector('${SHEET}')`, 4000), true);
await sleep(500);
await ev(`history.back()`);
check("⑧ 폰 '뒤로' → 닫힘 · done[…5]", [await waitFor(`!document.querySelector('${SHEET}')`, 3000), (await done()).includes(5)], [true, true]);
check("⑧ 같은 sid 는 다시 뜨지 않는다", await (async () => { await ev(`window.dispatchEvent(new Event('aynx-device-share'))`); await sleep(800); return sheetUp(); })(), false);

// ⑪ peek 이 늦게 답한다(앱이 복사하는 중) · 시트가 떠 있는 중 새 공유 → 내용이 바뀐다
const shareText = () => ev(`document.querySelector('${SHEET} [data-share-text]')?.textContent ?? null`);
await ev(`(window.__peekDelay = 1500, 1)`);
await ev(`window.__share({ sid: 6, text: 'first', cut: false, files: [], skipped: 0 })`);
await sleep(600);
check("⑪ peek 이 답하기 전에는 시트 없음", await sheetUp(), false);
check("⑪ 늦게 답하면 뜬다", await waitFor(`document.querySelector('${SHEET} [data-share-text]')?.textContent === 'first'`, 5000), true);
await ev(`window.__share({ sid: 7, text: 'second', cut: false, files: [], skipped: 0 })`);
check("⑪ 떠 있는 중 새 공유 → 시트 내용이 새 공유로", await waitFor(`document.querySelector('${SHEET} [data-share-text]')?.textContent === 'second'`, 5000), true);
check("⑪ 옛 공유는 끝냄(done 에 6)", (await done()).includes(6), true);
await clickAt(`document.querySelector('${SHEET} [data-share-discard]')`);
await waitFor(`!document.querySelector('${SHEET}')`, 3000);
await ev(`(window.__peekDelay = 0, 1)`);

// ⑫ 파일을 읽는 사이 새 공유 → 옛 sid 읽기 reject → 붙인 것 없이 새 공유로 바뀐다
await ev(`(window.__shareDelay = 3000, 1)`);
await ev(`window.__share({ sid: 8, text: 'old', cut: false, files: [{ name: 'c.png', mime: 'image/png', size: ${size} }], skipped: 0 }, ${FILES(["c.png"])})`);
await waitFor(`!!document.querySelector('${SHEET}')`, 5000);
await sleep(400);
await clickAt(row(ids.chat));
check("⑫ (준비) 읽는 중", await waitFor(`!!document.querySelector('${SHEET} [data-share-busy]')`, 3000), true);
await ev(`window.__share({ sid: 9, text: 'newer', cut: false, files: [], skipped: 0 })`);
check("⑫ 새 공유로 바뀐다 · 오류 줄 없음", await waitFor(`document.querySelector('${SHEET} [data-share-text]')?.textContent === 'newer' && !document.querySelector('${SHEET} [data-share-error]') && !document.querySelector('${SHEET} [data-share-busy]')`, 6000), true);
check("⑫ 옛 sid 읽기 시도 · 채팅 타일 첨부 0 · 입력 칸 그대로", [(await evj(`JSON.stringify(window.__shareReads)`)).some((r) => r[0] === 8), await ev(`document.querySelectorAll('[data-chat-tile] [data-flip-attachment]').length`), await ev(`document.querySelector('[data-chat-tile] [data-flip-input]')?.value`)], [true, 0, TEXT1]);
await clickAt(`document.querySelector('${SHEET} [data-share-discard]')`);
check("⑫ [버리기] → done[…9]", [await waitFor(`!document.querySelector('${SHEET}')`, 3000), (await done()).includes(9)], [true, true]);
await ev(`(window.__shareDelay = 0, 1)`);
check("폰 예외 0", errors.slice(), []);

// ════════════════════════════════════════════════════════════════════════════════
// 판 2 — 넓은 원격 창(1000x700) · ⑩ · ⑧ 넓은 배치의 '뒤로' · 밝은 테마
// ════════════════════════════════════════════════════════════════════════════════
await bootPage({ width: 1000, height: 700, mobile: false });
errors.length = 0;
await setupMirror("넓은 창");
await ev(`window.__share({ sid: 10, text: 'wide screen share', cut: false, files: [{ name: 'a.png', mime: 'image/png', size: ${size} }], skipped: 0 }, ${FILES(["a.png"])})`);
check("⑩ 넓은 화면에서도 뜬다", await waitFor(`!!document.querySelector('${SHEET}')`, 5000), true);
await sleep(500);
const m10 = await measure();
check("⑩ 측정(넓은 창) — 폭 520 이하 · 화면 안 · 44px", [m10?.inside, m10?.scroll, m10?.small, m10?.over, (m10?.width ?? 999) <= 520], [true, true, [], 0, true]);
check("⑩ 가운데", await ev(`(() => { const r = document.querySelector('${SHEET}').getBoundingClientRect(); return Math.abs(r.left - (innerWidth - r.right)) <= 1; })()`), true);
await shot("share-web-wide.png");
await ev(`(document.documentElement.dataset.theme = 'light', 1)`);
await sleep(400);
await shot("share-web-light.png");
await ev(`history.back()`);
check("⑧ 넓은 배치 '뒤로' → 닫힘 · done[10]", [await waitFor(`!document.querySelector('${SHEET}')`, 3000), await done()], [true, [10]]);
// 넓은 배치에서 채팅 타일에 그림 + 글 — 입력 칸 칩
await ev(`window.__share({ sid: 11, text: 'with picture', cut: false, files: [{ name: 'b.png', mime: 'image/png', size: ${size} }], skipped: 0 }, ${FILES(["b.png"])})`);
await waitFor(`!!document.querySelector('${SHEET}')`, 5000);
await sleep(400);
await clickAt(row(ids.chat));
check("⑩ 채팅 타일에 그림 + 글 — 칩 하나 · 글 · 보내기 0 · done[10,11]",
  [await waitFor(`!document.querySelector('${SHEET}')`, 5000), await ev(`document.querySelectorAll('[data-chat-tile] [data-flip-attachment]').length`),
    await ev(`document.querySelector('[data-chat-tile] [data-flip-input]')?.value`), (await callsOf("chat_tile_send")).length, await done()],
  [true, 1, "with picture", 0, [10, 11]]);
check("넓은 창 예외 0", errors.slice(), []);

// ════════════════════════════════════════════════════════════════════════════════
// 판 3 — ⑨ 이음매가 없는 브라우저(원격 폰)
// ════════════════════════════════════════════════════════════════════════════════
await bootPage({ width: 400, height: 844, mobile: true, seam: false });
errors.length = 0;
await ev(`window.dispatchEvent(new Event('aynx-device-share'))`);
await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
await sleep(1000);
check("⑨ 이음매 없음 — 귀띔이 와도 시트 없음 · 예외 0", [await sheetUp(), errors.slice()], [false, []]);

// ════════════════════════════════════════════════════════════════════════════════
// 판 4 — ⑬ 부팅 때 이미 대기 중(이벤트는 번들이 듣기 전에 지나갔다) · peek 이 늦게 답해도 부팅은 묶이지 않는다
// ════════════════════════════════════════════════════════════════════════════════
await bootPage({ width: 400, height: 844, mobile: true, pre: { sid: 30, text: "waiting at boot", cut: false, files: [], skipped: 0 }, peekDelay: 1500 });
errors.length = 0;
check("⑬ 이벤트 없이 부팅 뒤 peek 한 번으로 뜬다", await waitFor(`document.querySelector('${SHEET} [data-share-text]')?.textContent === 'waiting at boot'`, 6000), true);
await clickAt(`document.querySelector('${SHEET} [data-share-discard]')`);
check("⑬ [버리기] → done[30] · 예외 0", [await waitFor(`!document.querySelector('${SHEET}')`, 3000), await done(), errors.slice()], [true, [30], []]);

// ════════════════════════════════════════════════════════════════════════════════
// 판 5 — ⑭ 상시 알림 수(`__AYNX_DEVICE__.activity`) — 거울이 비춘 상태 점을 센다
// ════════════════════════════════════════════════════════════════════════════════
await bootPage({ width: 400, height: 844, mobile: true });
errors.length = 0;
const mirrorWith = (views) =>
  ev(`(async () => {
    const s = await ${importApp("mirror/snapshot")};
    const views = ${JSON.stringify(views)};
    const tab = (n, title, pane) => ({ id: 'home-tab-' + n, title, tabKey: 'tk' + n, workspaceId: 'w1', root: { type: 'leaf', pane } });
    const tabs = [
      tab(1, 'Chat', { id: 'home-c', kind: 'chat', tileKey: 'fk-c', chat: { chatId: '${CHAT}', cli: 'claude', model: '', effort: '', cwd: 'C:/src/proj' } }),
      tab(2, 'Claude', { id: 'home-a', kind: 'local', shell: 'pwsh', tileKey: 'fk-a', historyStreamId: 'hs-a' }),
      tab(3, 'Shell', { id: 'home-s', kind: 'local', shell: 'pwsh', tileKey: 'fk-s', historyStreamId: 'hs-s' }),
    ];
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs, activeTabId: 'home-tab-1',
      focusOf: (t) => t.root.pane.id, viewOf: (p) => views[p.id] ?? null }));
    return 'ok';
  })()`);
const lastActivity = () => evj(`JSON.stringify(window.__activity.at(-1) ?? null)`);
await mirrorWith({ "home-c": { ai: "claude", agent: "permission" }, "home-a": { ai: "claude", agent: "running" } });
check("⑭ 실행 중 1 · 권한 대기 1", [await waitFor(`JSON.stringify(window.__activity.at(-1)) === '[1,1]'`, 6000), await lastActivity()], [true, [1, 1]]);
await mirrorWith({ "home-c": { ai: "claude", agent: "finished" }, "home-a": { ai: "claude" } });
check("⑭ 끝나면 0 · 0 · 예외 0", [await waitFor(`JSON.stringify(window.__activity.at(-1)) === '[0,0]'`, 6000), await lastActivity(), errors.slice()], [true, [0, 0], []]);

console.log("\n| 판정 | 항목 | 본 값 | 기대 |\n| --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r[0]} | ${r[1]} | ${r[2].replace(/\|/g, "\\|")} | ${r[3].replace(/\|/g, "\\|")} |`);
console.log(bad === 0 ? "ALL OK" : `${bad} FAIL`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
