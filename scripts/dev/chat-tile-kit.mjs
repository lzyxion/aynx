// 채팅 모양 AI 타일 하네스의 **공용 모듈** — CDP 연결 · 키 · 마우스 · `shot` · `check`(집계) · 가짜 서버(스텁) · `bootPage` · 여러 조각이 함께 쓰는 도우미.
// 조각(`chat-tile-*-harness.mjs`)이 import 하면 러너가 띄운 페이지에 붙는다(위치 인자 `<outdir> <cdp>` · `PAGE_PORT` · `CDP_PORT`). 조각은 `done()` 으로 끝낸다.
// 서버는 없다 — `chat_tile_*` 명령은 스텁이 답하고 사건은 Channel 로 민다(`__ctEmit`). 스텁 꼴은 `side-chat-perm-mode-harness.mjs` 그대로.
// **스텁은 여기에만 둔다**(조각에 사본을 두면 한쪽이 낡는다). 두 조각 이상이 쓰는 도우미 · 자료도 여기에 — 한 조각만 쓰면 그 조각에 둔다.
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
export const errors = [];
/** Svelte 개발 경고(`[svelte] …`) — 판마다 골라 본다(전부 오류로 치지 않는다) */
export const svelteWarnings = [];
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
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "warning") {
    const s = d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0];
    if (s.includes("[svelte]")) svelteWarnings.push(s);
  }
};
export const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++seq;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
export const ev = async (e) => {
  const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true });
  return r.result?.exceptionDetails
    ? "EXC " + (r.result.exceptionDetails.exception?.description ?? "").split("\n")[0]
    : r.result?.result?.value;
};
export const evj = async (e) => {
  const v = await ev(e);
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const shot = async (name) => {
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
export const waitFor = async (expr, ms = 8000) => {
  for (let i = 0; i < ms / 200; i++) {
    if ((await ev(expr)) === true) return true;
    await sleep(200);
  }
  return false;
};
const VK = { Escape: 27, Enter: 13, Tab: 9 };
export const key = async (code) => {
  const vk = VK[code] ?? 0;
  await send("Input.dispatchKeyEvent", { type: "keyDown", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(200);
};
export const mouse = (type, x, y, extra = {}) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
/** 진짜 마우스로 누른다 — 자리가 가라앉은 뒤 가운데 */
export const clickAt = async (expr) => {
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

/** 진짜 마우스 오른쪽 단추 — 창 전역 `contextmenu` 차단까지 같은 길 */
export const rightClickAt = async (expr) => {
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
  await mouse("mousePressed", r.x, r.y, { button: "right", buttons: 2 });
  await mouse("mouseReleased", r.x, r.y, { button: "right", buttons: 0 });
  await sleep(250);
  return true;
};
export const DOCK_AI = (cli) => `.dock [data-launch="ai"][data-ai-id="${cli}"]`;
export const DOCK_MENU = `.dock [data-launch-menu="ai"]`;
/** 독 AI 칸 우클릭 → 모양 메뉴의 한 항목 */
export const dockOpenAs = async (cli, form) => {
  await rightClickAt(`document.querySelector('${DOCK_AI(cli)}')`);
  if (!(await waitFor(`!!document.querySelector('${DOCK_MENU} [data-launch-form="${form}"]')`, 3000))) return false;
  return clickAt(`document.querySelector('${DOCK_MENU} [data-launch-form="${form}"]')`);
};

let bad = 0;
export const check = (name, got, want) => {
  const okj = JSON.stringify(got) === JSON.stringify(want);
  if (!okj) bad += 1;
  console.log(`${okj ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${okj ? "" : ` (want ${JSON.stringify(want)})`}`);
};
export const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
export const W = importApp("app/tabs.svelte.ts");
export const SET = importApp("/src/lib/settings.svelte.ts");
export const DOCKM = importApp("app/dock.svelte.ts");

/** 답 속 그림 스텁(48px 그러데이션) — 1px 이면 그림에서 보이지 않는다 */
const PIC48 = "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";
const ESC = "\x1b", BEL = "\x07";
const PROMPT = `${ESC}]133;A${BEL}PS C:\\> ${ESC}]133;B${BEL}${ESC}[?2004h`;
export const CONV = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
export const CHAT = "ct-0f1e2d3c-4b5a-4697-8877-665544332211";

/** `list_ai_clis` 의 Antigravity 줄 — MCP · 원격 없음 · `bootPage({ agy: true })` 일 때만 */
export const AGY_ROW = { id: "agy", name: "Antigravity", command: "agy", installed: true, mcp: false, remote: false };
const stub = (remote, sc = false, agy = false) => `
  performance.setResourceTimingBufferSize(10000);
  ${remote ? "window.__AYNX_REMOTE__ = true;" : ""}
  try { localStorage.clear(); } catch {}
  const cbs = new Map(); let n = 0; window.__chan = {}; window.__calls = [];
  const evts = new Map();
  window.__emit = (name, payload) => { for (const h of evts.get(name) ?? []) cbs.get(h)?.({ event: name, id: 0, payload }); };
  // 리로드를 넘어 남는 기록 — 리로드 전 닫기가 없었는지 · 뒤의 open/subscribe 를 본다
  const keep = (cmd, args) => { const a = JSON.parse(sessionStorage.getItem('h.ct') || '[]'); a.push([cmd, args]); sessionStorage.setItem('h.ct', JSON.stringify(a)); };
  window.__persistWorkspace = true;
  // ㉔ 가 시계를 앞당긴다(1분 넘는 턴) — 페이지를 다시 띄우면 0
  { const realNow = Date.now.bind(Date); window.__skew = 0; Date.now = () => realNow() + window.__skew; }
  if (sessionStorage.getItem('h.reload') && sessionStorage.getItem('h.ws')) window.__workspaceSeed = JSON.parse(sessionStorage.getItem('h.ws'));
  window.__ctChan = null; window.__ctIdx = 0; window.__ctSeq = 0;
  // 작업안 대기 — list_operations 의 답(review-card-harness 가 갈아 끼운다) · 승인 · 거절은 그 줄을 걷는다
  window.__ops = { pending: [], recent: [] };
  const dropOp = (id) => { const op = window.__ops.pending.find((o) => o.operationId === id) ?? null; window.__ops = { pending: window.__ops.pending.filter((o) => o.operationId !== id), recent: window.__ops.recent }; return op; };
  // 자원 표본 — 장면이 __resTiles 를 바꾼 순간이 표본 시각이다(서버처럼 since 뒤의 것만 돌려준다)
  { let resTiles; Object.defineProperty(window, '__resTiles', { configurable: true, get: () => resTiles, set: (v) => { resTiles = v; window.__resAt = Date.now(); } }); }
  // 리로드 장면의 스냅숏 덧칸 — 서버 표가 리로드를 넘어 쥔 값
  window.__ctSnap = JSON.parse(sessionStorage.getItem('h.snap') || 'null');
  window.__ctGone = sessionStorage.getItem('h.gone') === '1';
  // 서버 표 — 모르는 채팅의 subscribe 는 [session-gone](잎이 open 으로 세운다) · 리로드를 넘어 남는다
  const known = new Set(JSON.parse(sessionStorage.getItem('h.known') || '["${CHAT}"]'));
  const know = (chat) => { known.add(chat); sessionStorage.setItem('h.known', JSON.stringify([...known])); };
  // 채팅마다 제 Channel(O 절 — 잎이 여럿 붙어 있을 때) · 아니면 마지막에 붙은 Channel
  window.__ctChans = {}; window.__ctIdxs = {};
  window.__ctEmit = (msg) => {
    const ch = window.__ctRoute && window.__ctChans[msg.chat] !== undefined ? window.__ctChans[msg.chat] : window.__ctChan;
    const cb = cbs.get(ch); if (!cb) return false;
    if (ch === window.__ctChan) { cb({ index: window.__ctIdx++, message: msg }); window.__ctIdxs[ch] = window.__ctIdx; } else cb({ index: window.__ctIdxs[ch]++, message: msg });
    return true; };
  // 실제 서버 계약의 판정 재료 — 프로세스(띄우는 op · 사건 ready/turnStarted · 스냅숏 status) · 이어 갈 대화(resume · 보내기 · turnStarted · 스냅숏) ·
  // CLI(open) · 답을 기다리는 설정 읽기 · 고른 모델 · 도는 턴 · 처음 모델을 아는지(사건 cliDefault 의 defaultKnown · 스냅숏).
  // 빈 모델(Default)은 프로세스 · 대화가 없으면 값만 비우고, 있으면 처음 모델을 알 때만 받는다([default-unknown] · 턴 중 [turn-running] · 이미 Default 면 false).
  // 설정 읽기는 Claude · 프로세스가 있을 때만 묻는다
  window.__ctProc = new Set(); window.__ctConv = new Set(); window.__ctAsked = new Set(); const cliOf = new Map();
  window.__ctFirst = new Set(); window.__ctRun = new Set(); const pickOf = new Map();
  const liveProc = (chat) => window.__ctProc.has(chat) || (!!window.__ctSnap?.status && window.__ctSnap.status !== 'stopped');
  const heldConv = (chat) => window.__ctConv.has(chat) || !!window.__ctSnap?.conversationId;
  const firstKnown = (chat) => window.__ctFirst.has(chat) || window.__ctSnap?.defaultKnown === true;
  const running = (chat) => window.__ctRun.has(chat) || window.__ctSnap?.status === 'running';
  const WORD = /^[A-Za-z0-9._:\\[\\]-]{1,64}$/;
  window.__transcript = { items: [], cursor: null };
  let subGen = 0;
  let nextSession = 100;
  window.__feed = (sid, text) => { const c = window.__chan[sid]; if (!c) return 'no session'; const cb = cbs.get(c.cb); if (!cb) return 'no cb'; cb({ message: new TextEncoder().encode(text).buffer, index: c.idx++ }); return 'ok'; };
  const boot = (id) => setTimeout(() => window.__feed(id, ${JSON.stringify(PROMPT)}), 300);
  // 스냅숏 덧칸(권한 모드 칸 \`permMode\` · \`cliMode\`) — 장면이 \`window.__ctSnap\` 로 고른다
  // 기본은 판 46 서버(턴 중 보내기 — \`steer\` · \`queued\`) · \`__ctOld\`(리로드를 넘어 남는다)면 옛 서버 — 두 칸이 없다
  window.__ctOld = sessionStorage.getItem('h.old') === '1';
  window.__ctSetOld = (v) => { window.__ctOld = !!v; if (v) sessionStorage.setItem('h.old', '1'); else sessionStorage.removeItem('h.old'); return true; };
  const snap = (a) => { const s = { chat: a?.chat ?? '${CHAT}', cli: a?.cli ?? 'claude', model: a?.model ?? '', effort: a?.effort ?? null, cwd: 'C:/src/proj',
    epoch: 0, seq: window.__ctSeq, status: 'stopped', conversationId: null, mcpServers: [], liveTurn: [], pending: [], steer: true, queued: [], ...(window.__ctSnap ?? {}) };
    if (window.__ctOld) { delete s.steer; delete s.queued; } return s; };
  // 턴 중 보내기 — 서버처럼 받아 둔 글(clientId →)을 쥐고 \`userQueued\` · \`userDropped\` 를 같은 통로에 민다(보내기 답보다 먼저)
  window.__ctQ = {};
  const qEmit = (chat, ev) => { window.__ctSeq += 1; window.__ctEmit({ chat, epoch: 1, seq: window.__ctSeq, ev, subs: [{ conn: 1, window: label, subGen }] }); };
  const baseName = (p) => String(p).split(/[\\\\/]/).pop();
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true, mcp: true, remote: true }, { id: 'codex', name: 'Codex', command: 'codex', installed: true, mcp: true, remote: true }${agy ? `, ${JSON.stringify(AGY_ROW).replace(/"/g, "'")}` : ""}],
    mcp_status: { clis: [{ id: 'claude', name: 'Claude Code', installed: true, registered: true }] },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null, reap_window_sessions: null, session_log_path: null,
    audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    codex_models: { configured: null, models: [] },
    side_chats_load: { json: null, rev: 1 }, side_chat_list: [],
    agent_states_snapshot: [], local_home: 'C:\\\\Users\\\\h', projects_list: [], host_history_list: {},
    agent_conversation_links: [], save_settings: null,
    messenger_send: null, messenger_bot_label: null,
    chat_tile_seen: { sent: true },
  };
  // ㉕ 사이드 채팅 하나 — 그 대화를 채팅 타일이 쥐고 있다고 서버가 거절한다
  const SC = { v: 2, current: 'sc-1', last: { cli: 'claude', model: '', effort: '' },
    chats: [{ id: 'sc-1', cli: 'claude', model: '', effort: '', title: 'held', createdAt: 1, usedAt: 2, used: [], links: { claude: '${CONV}' } }] };
  if (${sc ? "true" : "false"}) answers.side_chats_load = { json: JSON.stringify(SC), rev: 1 };
  let att = 0;
  const label = ${remote ? "'remote-h-1'" : "'main'"};
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args, opts) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd.startsWith('chat_tile_')) keep(cmd, cmd === 'chat_tile_subscribe' ? { chat: args.chat } : args);
      if (cmd === 'chat_tile_open' && window.__ctOpenFail && args.mode?.kind === 'resume') return Promise.reject(new Error(window.__ctOpenFail));
      if (cmd === 'chat_tile_open') { know(args.chat); cliOf.set(args.chat, args.cli); pickOf.set(args.chat, args.model ?? ''); if (args.mode?.kind === 'resume') window.__ctConv.add(args.chat); return Promise.resolve(snap(args)); }
      if (cmd === 'chat_tile_subscribe') {
        if (!known.has(args.chat)) return Promise.reject(new Error('[session-gone] no such chat tile'));
        if (window.__ctGone) { window.__ctGone = false; sessionStorage.removeItem('h.gone'); return Promise.reject(new Error('[session-gone] chat tile is gone')); }
        window.__ctChan = args.channel.id; window.__ctIdx = 0; window.__ctChans[args.chat] = args.channel.id; window.__ctIdxs[args.channel.id] = 0; return Promise.resolve({ subGen: ++subGen, snapshot: snap({ chat: args.chat, cli: cliOf.get(args.chat) }) });
      }
      if (cmd === 'chat_tile_close') {
        window.__ctProc.delete(args.chat); window.__ctConv.delete(args.chat); window.__ctAsked.delete(args.chat);
        if (window.__ctHoldClose === args.chat) return new Promise((ok) => { window.__ctFinishClose = () => ok(true); });
        return Promise.resolve(true);
      }
      if (cmd === 'chat_tile_unsubscribe' || cmd === 'chat_tile_decide' || cmd === 'chat_tile_interrupt' || cmd === 'chat_tile_set_effort') return Promise.resolve(true);
      if (cmd === 'chat_tile_set_model') {
        if (args.model !== '' && !WORD.test(args.model)) return Promise.reject(new Error('[bad-model] invalid model'));
        if (args.model === '' && (liveProc(args.chat) || heldConv(args.chat))) {
          if ((pickOf.get(args.chat) ?? window.__ctSnap?.model ?? '') === '') return Promise.resolve(false);
          if (!firstKnown(args.chat)) return Promise.reject(new Error('[default-unknown] the model this conversation started with is unknown'));
          if (running(args.chat)) return Promise.reject(new Error('[turn-running] a turn is running — change the model after it ends'));
        }
        pickOf.set(args.chat, args.model);
        return Promise.resolve(liveProc(args.chat));
      }
      if (cmd === 'chat_tile_cli_settings') {
        if (window.__ctSettingsFail) return Promise.reject(new Error(window.__ctSettingsFail));
        if ((cliOf.get(args.chat) ?? window.__ctSnap?.cli ?? 'claude') !== 'claude' || !liveProc(args.chat)) return Promise.resolve(false);
        if (window.__ctAsked.has(args.chat)) return Promise.reject(new Error('[cli-settings-busy] the CLI settings are still being read'));
        window.__ctAsked.add(args.chat);
        return Promise.resolve(true);
      }
      if (cmd === 'chat_tile_compact') return window.__ctCompactFail ? Promise.reject(new Error(window.__ctCompactFail)) : Promise.resolve(true);
      if (cmd === 'chat_tile_rewind') { if (window.__ctRewindFail) return Promise.reject(new Error(window.__ctRewindFail)); if (args.dryRun) window.__ctProc.add(args.chat); return Promise.resolve({ epoch: 1 }); }
      if (cmd === 'chat_tile_set_perm_mode') return window.__ctModeFail ? Promise.reject(new Error(window.__ctModeFail)) : Promise.resolve(true);
      if (cmd === 'chat_tile_set_collab_mode') return window.__ctModeFail ? Promise.reject(new Error(window.__ctModeFail)) : Promise.resolve(true);
      if (cmd === 'chat_tile_send') { if (window.__ctSendFail) return Promise.reject(new Error(window.__ctSendFail)); window.__ctProc.add(args.chat); window.__ctConv.add(args.chat);
        if (window.__ctOld) return Promise.resolve({ epoch: 1 });
        // 도는 턴(카드 대기 포함)이면 넘김 · \`__ctHold\` 면 쥠(압축 · 검토 턴) · 쉬면 새 턴 — 턴 중 \`/\` 글은 서버처럼 거절
        const way = window.__ctHold ? 'held' : running(args.chat) ? 'passed' : 'turn';
        if (way !== 'turn' && args.text.trimStart().startsWith('/')) return Promise.reject(new Error('[turn-running] a turn is running — send the command after it ends'));
        if (way !== 'turn') { const files = [...(args.images ?? []), ...(args.files ?? [])].map(baseName); window.__ctQ[args.clientId] = { chat: args.chat, text: args.text, files, state: way };
          qEmit(args.chat, { t: 'userQueued', clientId: args.clientId, text: args.text, files, state: way }); }
        return Promise.resolve({ epoch: 1, delivery: way }); }
      // 쥔 글 취소 — 쥔 글만(넘긴 글 [already-passed] · 모르는 글 [unknown-message]) · 답 전에 userDropped{canceled}
      if (cmd === 'chat_tile_cancel_held') { if (window.__ctOld) return Promise.reject(new Error('[server-outdated] the session server is an older version'));
        if (window.__ctCancelFail) return Promise.reject(new Error(window.__ctCancelFail));
        const w = window.__ctQ[args.clientId]; if (!w) return Promise.reject(new Error('[unknown-message] no such waiting message'));
        if (w.state !== 'held') return Promise.reject(new Error('[already-passed] the message was already passed to the CLI'));
        delete window.__ctQ[args.clientId]; qEmit(args.chat, { t: 'userDropped', clientId: args.clientId, reason: 'canceled', text: w.text, files: w.files }); return Promise.resolve(true); }
      // 7단계 — 검토 · 목표(시작/멈춤 두 명령) · 속도 · MCP 읽기
      if (cmd === 'chat_tile_review') { if (window.__ctReviewFail) return Promise.reject(new Error(window.__ctReviewFail)); window.__ctProc.add(args.chat); return Promise.resolve({ epoch: 1 }); }
      if (cmd === 'chat_tile_goal_start' || cmd === 'chat_tile_goal_stop') {
        if (window.__ctGoalFail) return Promise.reject(new Error(window.__ctGoalFail));
        if (cmd === 'chat_tile_goal_start') window.__ctProc.add(args.chat);
        return Promise.resolve({ epoch: 1 });
      }
      if (cmd === 'chat_tile_set_tier') return Promise.resolve(true);
      // 사람의 마지막 고르기(CLI 별) — 기본은 빈 표 · LS 절이 \`__ctLast\` 로 채운다
      if (cmd === 'chat_tile_last') return Promise.resolve(window.__ctLast ?? {});
      // 작업 [중지] — 서버처럼 지금 목록(사건 · 스냅숏 background)에 있는 id 만 받는다
      if (cmd === 'chat_tile_stop_task') {
        const bg = window.__ctBg ?? (window.__ctSnap?.background ?? []).map((b) => b.id);
        return bg.includes(args.taskId) ? Promise.resolve(true) : Promise.reject(new Error('[no-such-task] that background task is not running'));
      }
      // 셸 출력 꼬리 — 장면이 \`__ctOut\` 에 둔 작업만 · 그 밖은 [no-output]
      if (cmd === 'chat_tile_task_output') { const o = window.__ctOut?.[args.taskId];
        return o ? Promise.resolve(o) : Promise.reject(new Error('[no-output] no output yet')); }
      if (cmd === 'chat_tile_mcp_status') return window.__ctMcpFail ? Promise.reject(new Error(window.__ctMcpFail)) : Promise.resolve(window.__ctMcpAnswer ?? true);
      // 앱 첨부 자리의 사본 경로 — 채팅 타일은 이 경로만 싣는다
      if (cmd === 'stage_agent_attachment') { att += 1; const name = decodeURIComponent(opts?.headers?.['x-file-name'] ?? 'x');
        return Promise.resolve('C:/Users/h/AppData/Roaming/aynx-dev/attachments/' + String(att).padStart(64, '0') + '/' + name); }
      // 파일 타일 짐(로컬)을 타일에 놓기 — 앱 첨부 자리로 복사한 경로
      if (cmd === 'local_stat') return Promise.resolve({ name: String(args.path).split(/[\\\\/]/).pop(), path: args.path, kind: 'file', size: 20, mtime: null, mode: null, symlinkTarget: null, linkIsDir: false, hidden: false });
      // 답 속 그림(마크다운 그림 · 그림 링크) — 읽은 경로를 남기고 1px PNG 를 준다
      if (cmd === 'local_read_preview') { (window.__previews ??= []).push(args.path);
        return Promise.resolve(Uint8Array.from(atob('${PIC48}'), (c) => c.charCodeAt(0)).buffer); }
      if (cmd === 'create_agent_attachment_dir') { att += 1; return Promise.resolve('C:/Users/h/AppData/Roaming/aynx-dev/attachments/' + String(att).padStart(64, '0')); }
      if (cmd === 'local_copy') return Promise.resolve(args.paths.map((p) => args.destDir + '/' + String(p).split(/[\\\\/]/).pop()));
      // J 머리줄 칩 — git_head 는 Rust GitHead 꼴(장면이 \`__gitHead\` 를 정할 때만 브랜치) · 홈 · resource_snapshot 은 서버 op 의 답 꼴(타일 열쇠 = 스트림 · 채팅 id)
      if (cmd === 'git_head') return Promise.resolve(window.__gitHead ?? { kind: 'none' });
      if (cmd === 'plugin:path|resolve_directory') return Promise.resolve('C:/Users/h');
      if (cmd === 'resource_snapshot') { const tiles = window.__resTiles; return Promise.resolve({ intervalMs: 2000, keepMs: 1800000,
        samples: tiles && window.__resAt > (args?.since ?? 0) ? [{ at: window.__resAt, gui: { cpu: 1, mem: 1.1 * 2 ** 30 }, server: { cpu: 0.5, mem: 190 * 2 ** 20 }, tiles, system: { cpu: 10, memUsed: 17 * 2 ** 30, memTotal: 32 * 2 ** 30 } }] : [],
        top: { gui: [], server: [], tiles: {} } }); }
      if (cmd === 'side_chat_subscribe') return Promise.resolve(null);
      if (cmd === 'side_chat_attach') return Promise.reject(new Error('[session-gone] no such side chat'));
      if (cmd === 'side_chat_open') return Promise.reject(new Error('[conversation-in-chat-tile] this conversation is open in a chat tile'));
      if (cmd === 'agent_conversation_transcript') return Promise.resolve(window.__transcript);
      // O 지난 대화 — 터미널로 열기의 명세(폴더 = 그 대화의 폴더)
      if (cmd === 'agent_session_launch_spec') { (window.__launch ??= []).push(args); const s = (window.__convOthers ?? []).find((x) => x.id === args.id);
        return Promise.resolve({ cwd: s?.cwd ?? 'C:/src/proj', command: 'claude --resume ' + args.id + (args.mode === 'fork' ? ' --fork-session' : '') }); }
      // 지난 대화의 앨범 표식 — Run 장부 요약(장면이 \`__orchRuns\` 로 심는다)
      if (cmd === 'orchestration_snapshot') return Promise.resolve(window.__orchRuns ?? []);
      if (cmd === 'agent_sessions_list' && window.__convOthers) return Promise.resolve({ groups: args.cwds.map((c) => ({ cwd: c, exists: true, sessions: [], more: false })), others: window.__convOthers, othersMore: false });
      if (cmd === 'agent_conversation_image') return Promise.resolve(Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)).buffer);
      if (cmd === 'open_local_session') { const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0 }; boot(id); return Promise.resolve({ id, shell: 'pwsh' }); }
      if (cmd === 'probe_session') return Promise.resolve({ state: 'none', sessionEpoch: null, checkpoint: null });
      if (cmd === 'write_session') return Promise.resolve(null);
      if (cmd === 'resize_session' || cmd === 'claim_session_size') return Promise.resolve(true);
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false }, app: { status_bar: 'bottom', tile_header: 'always' }, automation: { auto_approve: false },
        // 도구 줄 묶기는 끈다 — 이 하네스들은 도구 줄을 하나씩 본다. 묶음은 project-start-harness 가 본다
        ai: { start_dir: 'C:\\\\src\\\\proj', fold_tools: false } });
      if (cmd === 'mirror_request') return Promise.resolve(null);
      if (cmd === 'list_operations') return Promise.resolve(window.__ops);
      if (cmd === 'reject_operation') { const op = dropOp(args.operationId); return Promise.resolve(op && { ...op, state: 'rejected' }); }
      if (cmd === 'approve_operation') { const op = dropOp(args.operationId); return Promise.resolve(op && { ...op, state: 'approved' }); }
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      // 실제처럼 끊는다 — 남겨 두면 사라진 컴포넌트의 듣기가 계속 불려 없는 경고(derived_inert)가 난다
      if (cmd === 'plugin:event|unlisten') { const a = evts.get(args.event); if (a) evts.set(args.event, a.filter((h) => h !== args.eventId)); return Promise.resolve(); }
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
/** `agy` = Antigravity 가 깔린 기기(`list_ai_clis` 에 셋째 줄) — 기본은 둘(다른 조각의 독 · 고르기 줄이 그대로) */
export const bootPage = async ({ remote, width, height, mobile = false, fresh = true, sc = false, agy = false }) => {
  if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
  scriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: stub(remote, sc, agy) })).result.identifier;
  if (fresh) await ev(`(sessionStorage.clear(), 1)`);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send("Page.reload", { ignoreCache: true });
  if (mobile) await waitFor(`!!document.querySelector('.mobile-bar')`, 15000);
  else await waitBoot(ev);
  await send("Page.bringToFront");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (let i = 0; i < 50; i++) {
    if ((await ev(`(async () => { try { await ${W}; return true; } catch { return false; } })()`)) === true) break;
    await sleep(300);
  }
  await sleep(800);
};
export const callsOf = (cmd, from = 0) => evj(`JSON.stringify(window.__calls.slice(${from}).filter(([c]) => c === '${cmd}').map(([, a]) => a))`);
export const kept = () => evj(`sessionStorage.getItem('h.ct') || '[]'`);
export const callCount = () => ev(`window.__calls.length`);
export let LABEL = "main";
export let subGenNow = 1;
/** 조각이 바꾸는 사건의 창 이름 · subGen — import 한 let 은 조각에서 대입할 수 없다 */
export const setLabel = (v) => { LABEL = v; };
export const setSubGen = (v) => { subGenNow = v; };
// 사건이 서버 표에 남기는 것 — 프로세스 · 대화 · 답을 받은 설정 읽기(스텁의 계약 판정이 본다)
export const emit = (e, chat) =>
  ev(`(() => { const c = ${JSON.stringify(chat)}, t = ${JSON.stringify(e.t)};
    if (t === 'ready' || t === 'turnStarted') window.__ctProc?.add(c); if (t === 'turnStarted') window.__ctConv?.add(c);
    if (t === 'exited') { window.__ctProc?.delete(c); window.__ctAsked?.delete(c); } if (t === 'cliDefault') window.__ctAsked?.delete(c);
    if (t === 'cliDefault' && ${JSON.stringify(e.defaultKnown === true)}) window.__ctFirst?.add(c);
    if (t === 'turnStarted') window.__ctRun?.add(c); if (t === 'turnEnded' || t === 'exited') window.__ctRun?.delete(c);
    if (t === 'backgroundTasks') window.__ctBg = ${JSON.stringify((e.tasks ?? []).map((x) => x.id))}; if (t === 'exited') window.__ctBg = [];
    window.__ctSeq += 1; return window.__ctEmit({ chat: ${JSON.stringify(chat)}, epoch: 1, seq: window.__ctSeq, ev: ${JSON.stringify(e)}, subs: [{ conn: 1, window: '${LABEL}', subGen: ${subGenNow} }] }); })()`);
/** 이 창의 채팅 잎 명세(없으면 null) */
export const chatSpec = () =>
  evj(`(async () => { const t = await ${W}; for (const tab of t.residentWindowTabs()) { const stack = [tab.root]; while (stack.length) { const x = stack.pop(); if (x.type === 'leaf') { if (x.pane.kind === 'chat') return JSON.stringify({ id: x.pane.id, tab: tab.id, chat: x.pane.chat }); } else stack.push(x.a, x.b); } } return 'null'; })()`);
export const L = "[data-chat-tile]";
/** [중지] — 턴 중 · 카드 대기 중 입력 칸의 보내기 자리(머리줄에는 없다) */
export const STOP = "[data-chat-tile-face] [data-flip-interrupt]";
/** 입력 칸 — 보이나 · 글 · 보내기 단추 · [중지] 의 자리 */
export const composerShape = () =>
  evj(`(() => { const r = document.querySelector('${L}'); const w = r?.querySelector('[data-flip-composer] .wrap'); const f = r?.querySelector('[data-flip-input]'); if (!w || !f) return 'null';
    const W = w.getBoundingClientRect(), s = r.querySelector('${STOP}'), S = s?.getBoundingClientRect();
    return JSON.stringify({ shown: W.height > 0 && getComputedStyle(w).visibility !== 'hidden' && W.bottom <= innerHeight + 0.5, value: f.value, readonly: f.readOnly,
      send: !!r.querySelector('[data-flip-send]'), stop: !!S && S.width >= 24 && S.height >= 24 && S.left >= W.left - 0.5 && S.right <= W.right + 0.5 && S.bottom <= innerHeight + 0.5 }); })()`);
/** 입력 칸 글 비우기 — 글 넣기와 같은 길(값 + input 사건) */
export const clearField = () => ev(`(() => { const f = document.querySelector('${L} [data-flip-input]'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
/** 채팅 잎이 선 타일 상자 · 머리줄 */
const CT_BOX = `document.querySelector('${L}')?.closest('[data-pane]')`;
export const CT_HEAD = `${CT_BOX}?.querySelector(':scope > [data-pane-head]')`;
/** 새 채팅(CLI 바꾸기 · /clear) 전에 타일 상자 · 머리줄 DOM 에 표지를 단다 — 뒤에 같은 노드인지 본다 */
export const markFrame = () => ev(`(() => { const b = ${CT_BOX}; const h = ${CT_HEAD}; if (!b || !h) return false; b.__ctMark = 1; h.__ctMark = 1; return true; })()`);
export const frameKept = () => evj(`(() => { const b = ${CT_BOX}; const h = ${CT_HEAD}; return JSON.stringify([b?.__ctMark === 1, h?.__ctMark === 1]); })()`);
/** 상자 · 머리줄 자신에 걸린 애니메이션 수(등장 `in:` · 머리줄 head-in — 호버 전환은 뺀다) */
export const frameAnims = () => ev(`(() => { const b = ${CT_BOX}; const h = ${CT_HEAD}; const n = (e) => e ? e.getAnimations().filter((x) => !(x instanceof CSSTransition)).length : -1; return n(b) + n(h); })()`);
/**
 * 머리줄 — 이름 자리의 글(대화 제목이 있으면 제목 · 읽는 글 꼬리 `.sr-info` 는 뺀다) · 잘림 · 폭(em) · 읽는 글 · 말풍선 ·
 * 칩 뒤 옛 제목 칸이 남았나 · 중지 단추가 끼었나(옛 머리줄 [중지] 표지까지)
 */
export const headShape = () =>
  evj(`(() => { const h = ${CT_HEAD}; if (!h) return 'null';
    const name = h.querySelector('.pane-name'); if (!name) return 'null';
    const fs = parseFloat(getComputedStyle(name).fontSize) || 13;
    return JSON.stringify({ name: [...name.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
      sr: name.querySelector('.sr-info')?.textContent.trim() ?? null, tip: name.getAttribute('title') ?? name.getAttribute('data-tip'),
      nameCut: name.scrollWidth > name.clientWidth, nameEm: Math.round((name.getBoundingClientRect().width / fs) * 10) / 10,
      oldTitle: !!h.querySelector('[data-chat-tile-title], .conv-title'), weight: getComputedStyle(name).fontWeight,
      stop: !!h.querySelector('[data-chat-tile-stop], [data-flip-interrupt]') }); })()`);
/** 말풍선 둘째 줄 = "CLI 이름 · 타일 코드"(코드는 창마다 달라 꼴만 본다) */
export const tipOk = (tip, title, cli) => { const [a, b] = (tip ?? "").split("\n"); return a === title && new RegExp(`^${cli} · \\S+$`).test(b ?? ""); };

// ─── 여러 조각이 함께 쓰는 도우미 · 자료 ─────────────────────────────────────────────
/** 카드 읽기 — 칸 글 · 카드가 타일 몸 안 · 가로 넘침 없음 */
export const permCard = (id) =>
  evj(`(() => { const c = document.querySelector('[data-chat-tile-perm="${id}"]'); if (!c) return 'null'; const F = c.closest('[data-chat-tile-face]').getBoundingClientRect(); const R = c.getBoundingClientRect();
    const tx = (s) => c.querySelector(s)?.textContent.trim() ?? null; const pre = c.querySelector('pre');
    return JSON.stringify({ kind: c.dataset.chatTilePermKind, command: tx('[data-chat-tile-perm-command]'), cwd: tx('[data-chat-tile-perm-cwd]'), reason: tx('[data-chat-tile-perm-reason]'),
      server: tx('[data-chat-tile-perm-mcp-server]'), tool: tx('[data-chat-tile-perm-mcp-tool]'), args: tx('[data-chat-tile-perm-mcp-args]'), text: tx('[data-chat-tile-perm-text]'), target: tx('[data-chat-tile-perm-target]'),
      diff: [...c.querySelectorAll('[data-chat-tile-perm-diff] .row')].map((r) => r.dataset.op + r.textContent.trim().replace(/^[-+ ]/, '').trim()),
      buttons: [...c.querySelectorAll('.perm-actions button')].map((b) => b.textContent.trim()),
      inside: R.left >= F.left - 0.5 && R.right <= F.right + 0.5, wrap: !pre || pre.scrollWidth <= pre.clientWidth + 1 }); })()`);
/** 단추 줄이 대화 칸(구르는 몸)의 보이는 자리 안 · 카드 몸이 구른다 · 카드가 대화 칸보다 높지 않다 */
export const actionsSeen = (id) =>
  evj(`(() => { const c = document.querySelector('[data-chat-tile-perm="${id}"]'); if (!c) return 'null'; let sc = c.parentElement;
    while (sc && !/auto|scroll/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    const S = sc.getBoundingClientRect(), A = c.querySelector('[data-chat-tile-perm-actions]').getBoundingClientRect(), R = c.getBoundingClientRect(), b = c.querySelector('[data-chat-tile-perm-body]');
    return JSON.stringify({ actions: A.top >= S.top - 0.5 && A.bottom <= S.bottom + 0.5 && A.bottom <= innerHeight + 0.5, fits: R.height <= S.height + 0.5,
      bodyScrolls: b.scrollHeight > b.clientHeight + 1 || [...b.querySelectorAll('pre, [data-chat-tile-perm-diff]')].some((x) => x.scrollHeight > x.clientHeight + 1) }); })()`);
export const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
/** 파일 몇 개를 DataTransfer 로 — `big` 이면 10 MB 를 넘는 것 하나를 더한다 */
export const DT = (names, big = false) => `(() => { const dt = new DataTransfer(); const png = Uint8Array.from(atob('${PNG}'), (c) => c.charCodeAt(0));
  for (const n of ${JSON.stringify(names)}) dt.items.add(n.endsWith('.png') ? new File([png], n, { type: 'image/png' }) : new File(['export const a = 1;\\n'], n, { type: 'text/plain' }));
  ${big ? "dt.items.add(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'huge.bin'));" : ""} return dt; })()`;
export const pickFiles = (names, big = false) => ev(`(() => { const i = document.querySelector('${L} [data-chat-tile-pick]'); i.files = ${DT(names, big)}.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
/** 스텁 환경의 저장 실패 토스트가 말풍선을 가린다 — 캡처 때만 숨긴다 */
export const quietShot = async (name) => {
  await ev(`(() => { const st = document.createElement('style'); st.id = 'h-quiet'; st.textContent = '.toast { display: none !important; }'; document.head.append(st); return 1; })()`);
  await shot(name);
  await ev(`(document.getElementById('h-quiet')?.remove(), 1)`);
};
// Codex 는 두 축 — 실행 권한 넷(메뉴 순서) · 작업 모드(Default/Plan). Plan 은 권한이 아니다
export const CODEX_PERMS = ["auto", "autoReview", "fullAccess", "readOnly"];
export const COLLAB = ["default", "plan"];
export const COLLAB_CMD = "chat_tile_set_collab_mode";
/** 채팅 잎 하나를 독 우클릭 [채팅으로 열기] 로 연다 — 스냅숏 덧칸은 열기 전에 고른다 */
export const openChatTile = async (cli, extra) => {
  await ev(`(window.__ctSnap = ${JSON.stringify(extra)}, 1)`);
  // 독이 늦게 서면 누름이 빗나간다 — 한 번 더 연다(`openCT` 와 같다)
  for (let tries = 0; tries < 2; tries++) {
    await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
    await waitFor(`!!document.querySelector('${DOCK_AI(cli)}')`, 6000);
    await sleep(300);
    const from = await callCount();
    await dockOpenAs(cli, "chat");
    const up = await waitFor(`!!document.querySelector('${L} [data-chat-tile-mode-chip]') && window.__calls.slice(${from}).filter(([c]) => c === 'chat_tile_subscribe').length >= 2`, 6000);
    await sleep(500);
    const sp = await chatSpec();
    if (up && sp) return sp;
  }
  return chatSpec();
};
export const modeChip = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-mode-chip]'); return b ? JSON.stringify({ mode: b.dataset.chatTileModeChip, foreign: b.dataset.foreign, text: b.textContent.trim(), accent: b.classList.contains('accent'), disabled: b.disabled }) : 'null'; })()`);
export const openModeMenu = async () => {
  await clickAt(`document.querySelector('${L} [data-chat-tile-mode-chip]')`);
  return waitFor(`!!document.querySelector('[data-chat-tile-mode-menu]')`, 3000);
};
export const keysOf = (o) => Object.keys(o ?? {}).sort();
/** 카드의 단추 글 · 모든 단추가 카드 안 */
export const cardButtons = (id) =>
  evj(`(() => { const c = document.querySelector('[data-chat-tile-perm="${id}"]'); if (!c) return 'null'; const R = c.getBoundingClientRect(); const bs = [...c.querySelectorAll('[data-chat-tile-perm-actions] button')];
    return JSON.stringify({ buttons: bs.map((b) => b.textContent.trim()), inside: bs.every((b) => { const x = b.getBoundingClientRect(); return x.left >= R.left - 0.5 && x.right <= R.right + 0.5 && x.bottom <= R.bottom + 0.5; }),
      scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
export const cardUp = async (id) => {
  await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="${id}"]')`, 3000);
  await sleep(500);
};
export const resolve = (id, decision, chat) => emit({ t: "permissionResolved", requestId: id, decision, by: "human" }, chat);
export const SESSION_LABEL = { mode: "허용 · 이 대화를 편집 자동 허용(Accept edits)으로", rules: "허용 · 이 대화에서 Bash(npm test:*) 늘 허용", dirs: "허용 · 이 대화에서 이 폴더 허용: C:\\src\\other", command: "허용 · 이 대화에서 같은 명령은 늘" };
export const menuIn = () => evj(`(() => { const m = document.querySelector('[data-chat-tile-mode-menu]'); if (!m) return 'null'; const r = m.getBoundingClientRect(); return JSON.stringify({ inside: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5, rows: m.querySelectorAll('button[data-chat-tile-mode]').length }); })()`);
// Ctrl+숫자 · Ctrl+Enter 는 진짜 CDP 키로 보낸다 — Chromium 의 예약 단축키(Ctrl+W 등)가 아니라 페이지가 먼저 받는다
export const ctrlKey = async (code, extra = {}) => {
  const enter = code === "Enter" || code === "NumpadEnter";
  const d = /\d$/.exec(code)?.[0];
  const vk = enter ? 13 : code.startsWith("Numpad") ? 96 + Number(d) : 48 + Number(d);
  const base = { code, key: enter ? "Enter" : d, modifiers: 2, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, location: code.startsWith("Numpad") ? 3 : 0 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base, ...extra });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(250);
};
/** 그 카드의 번호 배지(단추 · 선택지 줄) — 가상 요소가 그려지는지까지(보이는지는 `badgesOf` — Ctrl 을 누르는 동안만) */
export const hintsOf = (id) =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="${id}"]'); if (!c) return 'null';
    return JSON.stringify([...c.querySelectorAll('[data-key-hint]')].map((b) => { const s = getComputedStyle(b, '::before');
      const drawn = s.content !== 'none' && s.content !== 'normal' && parseFloat(s.width) >= 15.5 && parseFloat(s.height) >= 15.5;
      return b.dataset.keyHint + (drawn ? '' : '(안 그림)') + (b.getAttribute('aria-keyshortcuts') ? '' : '(aria 없음)'); })); })()`);
/** Ctrl 하나만 누르고 있기 · 떼기(물리 키 ControlLeft) — `extra` 로 되풀이(autoRepeat) */
export const ctrlDown = (extra = {}) =>
  send("Input.dispatchKeyEvent", { type: "rawKeyDown", code: "ControlLeft", key: "Control", modifiers: 2, windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, location: 1, ...extra });
export const ctrlUp = () => send("Input.dispatchKeyEvent", { type: "keyUp", code: "ControlLeft", key: "Control", modifiers: 0, windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, location: 1 });
/**
 * 그 카드의 배지 상태 — `shown` = 얼굴의 `data-card-keys-shown` · `op` = 배지마다 opacity · `clipped` = 단추는 다 보이는데 배지가 overflow 로 자르는 조상(얼굴까지) 밖으로 나간 것 ·
 * `layout` = 단추 상자와 단추 글자(가상 요소 뺀 Range)의 자리 — 뜨고 질 때 밀리지 않는지 비교한다
 */
export const badgesOf = (id) =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="${id}"]'); if (!c) return 'null'; const face = c.closest('[data-chat-tile-face]');
    const r4 = (r) => [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',');
    const els = [...c.querySelectorAll('[data-key-hint]')];
    const clipped = els.filter((b) => { const B = b.getBoundingClientRect(); const s = getComputedStyle(b, '::before');
      const x = B.left + b.clientLeft + parseFloat(s.left), y = B.top + b.clientTop + parseFloat(s.top), w = parseFloat(s.width), h = parseFloat(s.height);
      for (let a = b.parentElement; a && a !== face.parentElement; a = a.parentElement) { const o = getComputedStyle(a); if (o.overflowX === 'visible' && o.overflowY === 'visible') continue;
        const A = a.getBoundingClientRect(); const L0 = A.left + a.clientLeft, T0 = A.top + a.clientTop;
        // 굴러서 가려진 줄은 따지지 않는다 — 단추 자신이 다 보일 때 배지만 잘리는지
        if (B.top < T0 - 0.5 || B.bottom > T0 + a.clientHeight + 0.5) return false;
        if (x < L0 - 0.5 || y < T0 - 0.5 || x + w > L0 + a.clientWidth + 0.5 || y + h > T0 + a.clientHeight + 0.5) return true; }
      return false; }).map((b) => b.dataset.keyHint);
    return JSON.stringify({ shown: face.hasAttribute('data-card-keys-shown'), op: els.map((b) => getComputedStyle(b, '::before').opacity), clipped,
      layout: els.map((b) => { const g = document.createRange(); g.selectNodeContents(b); return r4(b.getBoundingClientRect()) + '|' + r4(g.getBoundingClientRect()); }) }); })()`);
/** 그 카드 둘레만 2배로 찍는다(배지가 작다) */
export const cardShot = async (id, name) => {
  const r = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="${id}"]'); const R = c.getBoundingClientRect(); return JSON.stringify({ x: Math.max(0, R.left - 16), y: Math.max(0, R.top - 16), width: R.width + 32, height: R.height + 32 }); })()`);
  const res = await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 2 } });
  const p = path.join(outdir, name);
  fs.writeFileSync(p, Buffer.from(res.result.data, "base64"));
  console.log("PNG " + path.resolve(p));
};
export const PATCH = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-const old = 1;\n+const neu = 2;\n*** End Patch";
export const PATCH_CMD = `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command '$patch = "*** Begin Patch\`n*** Update File: src/a.ts\`n@@\`n-const old = 1;\`n+const neu = 2;\`n*** End Patch"\n& C:\\codex\\codex.exe --codex-run-as-apply-patch $patch'`;
export const setRecord = (items) => ev(`(window.__transcript = { items: ${JSON.stringify(items)}, cursor: null }, 1)`);
export const nowMs = async () => Number(await ev(`Date.now()`));
export const tool = (name, input, output, extra = {}) => ({ name, summary: "", input, inputTruncated: false, output, outputTruncated: false, error: false, ...extra });
export const rec = (role, text, at, extra = {}) => ({ role, text, truncated: false, images: 0, tool: null, at, ...extra });
export const pushMirror = (pane) =>
  ev(`(async () => {
    const s = await ${importApp("mirror/snapshot")};
    const tab = { id: 'home-tab', title: 'c', tabKey: 'tk', workspaceId: 'w1', root: { type: 'leaf', pane: ${JSON.stringify(pane)} } };
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs: [tab], activeTabId: 'home-tab', focusOf: () => 'home-1' }));
  })()`);
export const MIRROR_PANE = { id: "home-1", kind: "chat", tileKey: "ck", chat: { chatId: CHAT, cli: "codex", model: "", effort: "", cwd: "C:/src/proj" } };
export const GVK = { Escape: 27, Enter: 13, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowRight: 39 };
export const press = async (code, modifiers = 0) => {
  const vk = GVK[code] ?? 0;
  await send("Input.dispatchKeyEvent", { type: "keyDown", code, key: code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(220);
};
export const FIELD = `document.querySelector('${L} [data-flip-input]')`;
/** 칸을 통째로 바꾼다(지우기 · 붙여 넣기 흉내) — 안의 `bind:value` 가 받도록 input 사건까지 */
export const setField = (text) =>
  ev(`(() => { const el = ${FIELD}; el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.setSelectionRange(el.value.length, el.value.length); return el.value; })()`);
export const typeIn = async (text) => {
  await ev(`${FIELD}.focus()`);
  await send("Input.insertText", { text });
  await sleep(250);
};
export const fieldState = () => evj(`(() => { const el = ${FIELD}; return JSON.stringify({ value: el.value, caret: el.selectionStart, focus: document.activeElement === el }); })()`);
export const slashMenu = () =>
  evj(`(() => { const m = document.querySelector('[data-chat-tile-slash-menu]'); if (!m) return 'null'; const rows = [...m.querySelectorAll('[role="option"]')];
    return JSON.stringify({ rows: rows.map((r) => r.dataset.chatTileSlash), sel: rows.find((r) => r.getAttribute('aria-selected') === 'true')?.dataset.chatTileSlash ?? null,
      off: rows.filter((r) => r.getAttribute('aria-disabled') === 'true').map((r) => r.dataset.chatTileSlash), groups: [...m.querySelectorAll('[data-chat-tile-slash-group]')].map((g) => g.dataset.chatTileSlashGroup),
      labels: rows.map((r) => r.querySelector('.csm-name')?.textContent.trim()), pending: !!m.querySelector('[data-chat-tile-slash-pending]'), empty: !!m.querySelector('[data-chat-tile-slash-empty]'),
      descs: Object.fromEntries(rows.map((r) => [r.dataset.chatTileSlash, r.querySelector('.csm-desc')?.textContent.trim() ?? ''])), more: m.querySelector('[data-chat-tile-slash-more]')?.textContent.trim() ?? null }); })()`);
export const slashNoteOf = () => evj(`(() => { const n = document.querySelector('${L} [data-chat-tile-slash-note]'); return n ? JSON.stringify({ kind: n.dataset.chatTileSlashNote, text: n.textContent.trim() }) : 'null'; })()`);
export const noticeOf = (code) => ev(`[...document.querySelectorAll('${L} [data-chat-tile-notice="${code}"]')].map((n) => n.textContent.trim()).pop() ?? null`);
export const openPop = async () => {
  await clickAt(`document.querySelector('${L} [data-chat-tile-context]')`);
  return waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 3000);
};
/** 채팅 잎 하나를 독 우클릭 [채팅으로 열기] 로 연다 — 스냅숏 덧칸은 열기 전에 고른다 */
export const openCT = async (cli, extra) => {
  await ev(`(window.__ctSnap = ${JSON.stringify(extra)}, 1)`);
  // 독이 늦게 서면 누름이 빗나간다 — 한 번 더 연다
  for (let tries = 0; tries < 2; tries++) {
    await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
    await waitFor(`!!document.querySelector('${DOCK_AI(cli)}')`, 6000);
    await sleep(300);
    const from = await callCount();
    await dockOpenAs(cli, "chat");
    const up = await waitFor(`!!document.querySelector('${L} [data-chat-tile-mode-chip]') && window.__calls.slice(${from}).filter(([c]) => c === 'chat_tile_subscribe').length >= 2`, 10000);
    await sleep(500);
    const sp = await chatSpec();
    if (up && sp) return sp;
  }
  return chatSpec();
};
export const closeCT = async (s) => {
  await ev(`(async () => (await ${W}).closePaneIn(${JSON.stringify(s.tab)}, ${JSON.stringify(s.id)}))()`);
  await sleep(500);
};
export const CMODE = { mode: "default", choices: ["default", "acceptEdits", "plan"] };
export const CLAUDE_CMDS = {
  commands: [
    { name: "compact", description: "Free up context by summarizing the conversation so far", hint: "<optional custom summarization instructions>", kind: "builtin", aliases: [] },
    { name: "context", description: "Visualize current context usage as a colored grid", hint: "", kind: "builtin", aliases: [] },
    { name: "model", description: "Set the AI model for Claude Code", hint: "[model]", kind: "builtin", aliases: [] },
    { name: "clear", description: "Clear conversation history and free up context", hint: "", kind: "builtin", aliases: ["reset", "new"] },
    { name: "code-review", description: "Review the current diff for correctness bugs", hint: "[target]", kind: "builtin", aliases: ["review"] },
    { name: "docs", description: "(anthropic-skills) Editable docs people share and comment on", hint: "", kind: "skill", aliases: ["anthropic-skills:docs"] },
    { name: "heron-notes", description: "Summarize the heron notes folder (user)", hint: "<topic>", kind: "command", aliases: [] },
    { name: "doctor", description: "Diagnose and verify your Claude Code installation and settings", hint: "", kind: "skill", aliases: [] },
    { name: "config", description: "Open config panel", hint: "", kind: "builtin", aliases: ["settings"] },
  ],
  terminal: ["doctor", "color"],
};
// Antigravity(`agy acp`) — 서버가 고쳐 싣는 꼴(docs/log/2026-12-01-agy-chat-tile-contract.md §2): 모델 = 밑 이름 · 강도는 밑 이름마다(없으면 빈 목록) ·
// 권한 모드는 Claude 와 같은 id 넷 · 권한 카드는 늘 허용 없이 둘. 견본 값은 `src-tauri/src/side_chat/fixtures/agy-1.5.21-handshake.jsonl` 에서
export const AGY_CONV = "0a000000-0000-4000-8000-000000000001";
export const READY_A = {
  t: "ready", cli: "agy", version: "1.5.21", model: "gemini-4-neon",
  models: ["gemini-4-neon", "gemini-4-carbon", "gemini-pro-orchestrator", "claude-opus-5-5"],
  efforts: { "": ["low", "medium", "high", "xhigh"], "gemini-4-neon": ["low", "medium", "high", "xhigh"], "gemini-4-carbon": ["low", "medium", "high"], "gemini-pro-orchestrator": [], "claude-opus-5-5": ["low", "medium", "high"] },
  conversationId: AGY_CONV,
};
export const AMODE = { mode: "default", choices: ["default", "acceptEdits", "auto", "plan"] };
export const CLI_DEFAULT_A = { t: "cliDefault", model: "gemini-4-neon", effort: "high", defaultKnown: true };
/** 셸 명령 카드(`run_command` · kind execute) — `sessionAllow` 칸 없음 */
export const AGY_PERM = (requestId) => ({
  t: "permission", requestId, kind: "command", title: "echo aynx-probe", detail: "", toolName: "run_command",
  input: { CommandLine: "echo aynx-probe", WaitMsBeforeAsync: 5000, toolSummary: "Echo probe string" },
});
/** 독의 Antigravity 칸 우클릭 → [채팅] — 기본 모양(`[ai] launch_form`)과 상관없이 채팅 타일 */
export const openAgy = async (extra) => {
  await ev(`(window.__ctSnap = ${JSON.stringify(extra)}, 1)`);
  await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
  if (!(await waitFor(`!!document.querySelector('${DOCK_AI("agy")}')`, 6000))) return null;
  await sleep(300);
  const from = await callCount();
  if (!(await dockOpenAs("agy", "chat"))) return null;
  await waitFor(`!!document.querySelector('${L} [data-chat-tile-mode-chip]') && window.__calls.slice(${from}).filter(([c]) => c === 'chat_tile_subscribe').length >= 2`, 10000);
  await sleep(500);
  return chatSpec();
};
export const READY_C = { t: "ready", cli: "claude", version: "2.1.332", model: "claude-sonnet-5-5", models: ["opus", "sonnet"], efforts: {}, conversationId: CONV };
export const keysOfG = (o) => Object.keys(o ?? {}).sort();
export const CODEX_CMDS = {
  commands: [
    { name: "review-agent", description: "Review with a subagent", hint: "", kind: "skill", aliases: [] },
    { name: "heron-review", description: "Review the change like a heron watching the pond", hint: "", kind: "skill", aliases: [] },
    { name: "tidy-imports", description: "Sort and group imports", hint: "", kind: "skill", aliases: [] },
  ],
  terminal: [],
};
export const UA = ["30b5bc5c-33b6-47d1-802c-c06d0d28a931", "30b5bc5c-33b6-47d1-802c-c06d0d28a932"];
export const TA = ["01a21d10-b57d-73b3-b3c6-f273fd0ffb11", "01a21d10-b57d-73b3-b3c6-f273fd0ffb12"];
export const U2_TEXT = "둘째 메시지 — README 도 고쳐 줘\n둘째 줄";
// 되감기 기록의 시각 기준 — 조각이 이 모듈을 불러온 때
export const RT0 = await nowMs();
export const claudeRec = [
  rec("user", "첫 메시지 — src/a.ts 를 고쳐 줘", RT0 - 9000, { anchor: UA[0] }),
  rec("assistant", "src/a.ts 를 고쳤습니다.", RT0 - 8000),
  rec("user", U2_TEXT, RT0 - 7000, { anchor: UA[1] }),
  rec("tool", null, RT0 - 6900, { tool: tool("Edit", JSON.stringify({ file_path: "C:/src/proj/README.md", old_string: "a", new_string: "b" }), "ok") }),
  rec("assistant", "README 도 고쳤습니다.", RT0 - 6000),
  rec("user", "기준점 없는 사람 말", RT0 - 5000),
  rec("assistant", "알겠습니다.", RT0 - 4000),
];
export const codexRec = [
  rec("user", "첫 턴 — 계획을 세워 줘", RT0 - 9000, { anchor: TA[0] }),
  rec("assistant", "계획입니다.", RT0 - 8000),
  rec("user", "둘째 턴 — README 를 고쳐 줘", RT0 - 7000, { anchor: TA[1] }),
  rec("tool", null, RT0 - 6900, { tool: tool("apply_patch", "*** Begin Patch\n*** Update File: C:/src/proj/README.md\n@@\n-a\n+b\n*** End Patch", "ok") }),
  rec("assistant", "README 를 고쳤습니다.", RT0 - 6000),
];
export const RVC = "5c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";
export const pv = (anchor, scope, extra = {}) => ({ t: "rewind", phase: "preview", anchor, scope, can: true, files: [], moreFiles: 0, insertions: null, deletions: null, turns: null, skippedLinks: null, error: null, ...extra });
export const rwDone = (anchor, scope, extra = {}) => ({ ...pv(anchor, scope), phase: "done", ...extra });
export const rwCalls = (from) => callsOf("chat_tile_rewind", from);
export const rwCard = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-rewind-card]'); if (!c) return 'null'; const conf = c.querySelector('[data-chat-tile-rewind-confirm]'); const cancel = c.querySelector('[data-chat-tile-rewind-cancel]');
    const retry = c.querySelector('[data-chat-tile-rewind-retry]'); const a = document.activeElement;
    return JSON.stringify({ phase: c.dataset.chatTileRewindCard, scope: c.dataset.scope, title: c.querySelector('#' + c.getAttribute('aria-labelledby'))?.textContent.trim() ?? null, role: c.getAttribute('role'),
      quote: c.querySelector('[data-chat-tile-rewind-quote]')?.textContent.trim() ?? null, lines: [...c.querySelectorAll('[data-chat-tile-rewind-line]')].map((l) => l.dataset.chatTileRewindLine),
      files: [...c.querySelectorAll('[data-chat-tile-rewind-files] li:not(.more)')].map((l) => l.textContent.trim()), more: c.querySelector('[data-chat-tile-rewind-more]')?.textContent.trim() ?? null,
      confirm: conf ? { text: conf.textContent.trim(), disabled: conf.disabled, danger: conf.classList.contains('danger') && getComputedStyle(conf).backgroundColor !== 'rgba(0, 0, 0, 0)' } : null,
      cancelOff: cancel?.disabled ?? null, retry: retry ? (retry.disabled ? 'off' : 'on') : null, error: c.querySelector('[data-chat-tile-rewind-error]')?.textContent.trim() ?? null,
      scopes: [...c.querySelectorAll('[data-chat-tile-rewind-scope]')].map((b) => [b.dataset.chatTileRewindScope, b.getAttribute('aria-checked')]), group: c.querySelector('[role="radiogroup"]') ? true : false,
      focus: a === c ? 'card' : a?.hasAttribute('data-chat-tile-rewind-cancel') ? 'cancel' : a?.hasAttribute('data-chat-tile-rewind-confirm') ? 'confirm' : a?.dataset?.chatTileRewindScope ? 'scope:' + a.dataset.chatTileRewindScope : a?.hasAttribute('data-flip-input') ? 'input' : (a?.tagName ?? null) }); })()`);
export const rwTraces = () => evj(`JSON.stringify([...document.querySelectorAll('${L} [data-chat-tile-rewind-trace]')].map((t) => [t.dataset.chatTileRewindTrace, t.textContent.trim(), !!t.closest('[data-item="note"]')]))`);
export const rwPicker = () =>
  evj(`(() => { const m = document.querySelector('[data-chat-tile-rewind-picker]'); if (!m) return 'null'; const rows = [...m.querySelectorAll('[role="option"]')]; const R = m.getBoundingClientRect(); const w = document.querySelector('${L} [data-flip-composer] .wrap').getBoundingClientRect();
    return JSON.stringify({ rows: rows.map((r) => r.dataset.chatTileRewindPick), sel: rows.find((r) => r.getAttribute('aria-selected') === 'true')?.dataset.chatTileRewindPick ?? null, quotes: rows.map((r) => r.querySelector('.crp-quote')?.textContent.trim()),
      empty: m.querySelector('[data-chat-tile-rewind-pick-empty]')?.textContent.trim() ?? null, focus: m.contains(document.activeElement), above: R.bottom <= w.top + 0.5,
      inside: R.left >= -0.5 && R.right <= innerWidth + 0.5 && R.top >= -0.5, minH: rows.length ? Math.min(...rows.map((r) => r.getBoundingClientRect().height)) : null }); })()`);
/** 기록을 깔고 한 턴을 끝내 기록 보기를 세운다 */
export const seedRecord = async (chat, items, ready, users) => {
  await setRecord(items);
  await emit(ready, chat);
  await emit({ t: "turnStarted", turn: "r0" }, chat);
  await emit({ t: "turnEnded", turn: "r0", outcome: "ok", message: null }, chat);
  return waitFor(`document.querySelectorAll('${L} [data-item="user"]').length === ${users}`, 6000);
};
export const RW_KEYS = ["anchor", "chat", "dryRun", "epoch", "scope"];
export const rwShape = (a) => [keysOfG(a), a.anchor, a.scope, a.dryRun];
export const tierMenu = () =>
  evj(`(() => { const m = document.querySelector('[data-flip-model-menu]'); if (!m) return 'null'; const rows = [...m.querySelectorAll('[data-flip-tier]')]; const R = m.getBoundingClientRect();
    return JSON.stringify({ rows: rows.map((r) => r.dataset.flipTier), checked: rows.find((r) => r.getAttribute('aria-checked') === 'true')?.dataset.flipTier ?? null,
      names: rows.map((r) => r.querySelector('.tier-name')?.textContent.trim()), descs: rows.map((r) => r.querySelector('.tier-desc')?.textContent.trim() ?? null),
      focus: document.activeElement?.dataset?.flipTier ?? null, inside: R.left >= -0.5 && R.right <= innerWidth + 0.5 && R.top >= -0.5 && R.bottom <= innerHeight + 0.5 }); })()`);
export const TIERS = { byModel: { "gpt-6.2-sol": [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }], "gpt-mini": [] }, thread: "default" };
export const CXMODE = { mode: "readOnly", choices: CODEX_PERMS };
export const gMirror = (pane) =>
  ev(`(async () => {
    const s = await ${importApp("mirror/snapshot")};
    const tab = { id: 'home-tab', title: 'c', tabKey: 'tk', workspaceId: 'w1', root: { type: 'leaf', pane: ${JSON.stringify(pane)} } };
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs: [tab], activeTabId: 'home-tab', focusOf: () => 'home-1' }));
  })()`);
export const G_PANE = { id: "home-1", kind: "chat", tileKey: "ck", chat: { chatId: CHAT, cli: "claude", model: "", effort: "", cwd: "C:/src/proj" } };
/** 이름 자리에 보이는 글(읽는 글 꼬리 `.sr-info` 는 뺀다) */
export const headOf = (paneId) => ev(`(() => { const n = document.querySelector('[data-pane="${paneId}"] > [data-pane-head] .pane-name'); return n ? [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim() : null; })()`);

/** 스냅숏 덧칸을 남기고 같은 페이지를 다시 띄운다(리로드 장면) — 채팅 잎이 다시 subscribe 할 때까지 */
export const reloadSnap = async (snapExtra) => {
  await ev(`(sessionStorage.setItem('h.snap', ${JSON.stringify(JSON.stringify(snapExtra))}), sessionStorage.setItem('h.reload', '1'), sessionStorage.setItem('h.ct', '[]'), 1)`);
  await bootPage({ remote: false, width: 1280, height: 860, fresh: false });
  await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000);
  await waitFor(`(JSON.parse(sessionStorage.getItem('h.ct') || '[]')).some(([c]) => c === 'chat_tile_subscribe')`, 5000);
  await sleep(600);
};
/** 조각 끝 — 집계를 찍고 끝낸다 */
export const done = () => {
  console.log(bad === 0 ? "ALL OK" : `${bad} FAILED`);
  ws.close();
  process.exit(bad === 0 ? 0 : 1);
};
