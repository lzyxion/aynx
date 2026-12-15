// 헤드리스 검증 — **사이드 채팅의 계기**(2026-12-01 — 채팅 타일과 같은 부품: 맥락 칩 `ChatTileContextMeter` · 풍선 `ChatTileContextPopover` ·
// MCP 상태 풍선 `ChatTileMcpPopover` · 속도 줄(`ChatModelMenu` 의 `tiers`) · 칩 표 `ChatTileTierMark` · 실제 모델 이름 `chatTileModelChip` — `chat/side-meters`).
// 스텁은 `side-chat-perm-mode-harness.mjs` 와 같은 꼴 + 판 48 스냅숏 칸(`context` · `lastCompaction` · `mcpStatus` · `tier` · `tiers` · `cliModel` ·
// `cliDefault`) · 새 명령 넷(`side_chat_compact` · `side_chat_set_tier` · `side_chat_mcp_status` · `side_chat_cli_settings`).
// 보는 것:
// A 메인 PC · Claude(살아 있음) — ① 독 폭(380)은 맥락 고리만(숫자 접힘) · 넓히면(600) 수 ② 풍선의 수 · 출처 · MCP 요약 · [지금 압축] = `side_chat_compact`
//   ③ 거절 = 채팅 타일과 같은 문구 ④ 압축 표지(시작 → 끝 · 실패 · 멈춤) · 다음 턴이 표지를 걷어도 끝난 압축은 흔적 줄로 남는다 ⑤ 가득 참(85%) 색 · 곁 [압축] 없음(압축은 고리를 눌러 여는 풍선에서만) ⑥ `[+]` 에 MCP 줄 없음 · 맥락 고리 › MCP 요약 줄(서버 수) → 상태 풍선 ·
//   읽기 → 답(`mcpStatus{list}`) ⑦ CLI 기본 실제 이름(흐림) — 사건 전 Default · 사건 뒤 이름 · Default 줄 덧붙임 · CLI 별 기억(`aynx.sideChat.cliSeen` — 채팅 타일과 따로)에 남음
//   ⑧ 모델 메뉴를 열면 설정 읽기(`side_chat_cli_settings`) 한 번 · 답(`cliDefault{effort}`) 뒤 메뉴 강도 머리 · 칩 강도 낱말이 흐린 기본 강도
// B 옛 서버 꼴 스냅숏(칸 없음) + 기억 — 고리 · 속도 표가 없다 · 칩은 기억한 이름(흐림) · 메뉴를 열어도 깨지지 않는다 · 고른 모델이면 설정 읽기 없음
// C Codex — 설정 읽기 없음 · 속도 줄 고르기 → `side_chat_set_tier{tier}` · 칩 곁 번개 · 풍선에 지침 칸 없음 · MCP stale + 읽기 거절 문구
// D 원격 폰 — 맥락 칩은 짧은 % · 풍선 화면 안
// ⑪ 잡히지 않은 예외 · 콘솔 오류 0
//
//   node scripts/dev/run-harness.mjs scripts/dev/side-chat-meters-harness.mjs <outdir> --size 1280x860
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
  return r.result?.exceptionDetails ? "EXC " + (r.result.exceptionDetails.exception?.description ?? "").split("\n")[0] : r.result?.result?.value;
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
const VK = { Escape: 27, Enter: 13 };
const key = async (code) => {
  const vk = VK[code] ?? 0;
  await send("Input.dispatchKeyEvent", { type: "keyDown", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(200);
};
const mouse = (type, x, y, extra = {}) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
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
const SESS = importApp("app/sessions.svelte.ts");
const PANES = importApp("app/panes.svelte.ts");
const DOCK = importApp("app/chat-dock.svelte.ts");

const MCP_ROWS = [
  { name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true, picked: false },
  { name: "filesystem", state: "connected", auth: null, tools: 3, scope: "user", aynx: false, picked: true },
  { name: "github", state: "needsAuth", auth: "notLoggedIn", tools: null, scope: "user", aynx: false, picked: true },
];
const TIERS = { byModel: { "gpt-6.2-sol": [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }] }, thread: "default" };
/** 판 48 칸 — `null` 이면 옛 서버 꼴(칸 없음) */
const METERS = {
  claude: { context: { used: 36149, window: 200000, source: "turn" }, lastCompaction: null, mcpStatus: { source: "init", stale: false, servers: MCP_ROWS }, tier: null, tiers: null, cliModel: "claude-fable-5-2", cliDefault: null, defaultKnown: false },
  codex: { context: { used: 4800, window: 272000, source: "tokenUsage" }, lastCompaction: { trigger: "manual", preTokens: 90000, postTokens: 12000 }, mcpStatus: { source: "init", stale: true, servers: MCP_ROWS.slice(0, 2) }, tier: null, tiers: TIERS, cliModel: "gpt-6.2-sol", cliDefault: { model: "gpt-6.2-sol", effort: "high" }, defaultKnown: false },
};

const stub = ({ remote = false, cli = "claude", meters = METERS[cli], seen = null, status = "ready", model = "" }) => `
  performance.setResourceTimingBufferSize(10000);
  ${remote ? "window.__AYNX_REMOTE__ = true;" : ""}
  try { localStorage.clear(); ${seen ? `localStorage.setItem('aynx.sideChat.cliSeen', ${JSON.stringify(JSON.stringify(seen))});` : ""} } catch {}
  const cbs = new Map(); let n = 0; window.__cbs = cbs; window.__calls = [];
  const evts = new Map();
  window.__sideChan = null; window.__sideIdx = 0;
  window.__sideEmit = (msg) => { const cb = cbs.get(window.__sideChan); if (!cb) return false; cb({ index: window.__sideIdx++, message: msg }); return true; };
  window.__fail = {};
  const NOW = Date.now();
  const FILE = { v: 2, current: 'chat-a', last: { cli: '${cli}', model: '', effort: '' },
    chats: [{ id: 'chat-a', cli: '${cli}', model: '${model}', effort: '', title: '디스크 점검', createdAt: NOW - 600000, usedAt: NOW - 60000, used: [], links: {} }] };
  const METERS = ${JSON.stringify(meters)};
  const snap = (cli, model, effort) => ({
    link: null, chat: 'chat-a', cli, model, effort, epoch: 1, leaseEpoch: 1, seq: 2, status: '${status}',
    conversationId: null, cwd: null, mcpServers: ['filesystem', 'github'], permMode: 'manual', permAllow: [],
    liveTurn: [], pending: [], ...(METERS ?? {}),
  });
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true }, { id: 'codex', name: 'Codex', command: 'codex', installed: true }],
    mcp_status: { clis: [{ id: 'claude', name: 'Claude Code', installed: true, registered: true }, { id: 'codex', name: 'Codex', installed: true, registered: true }] },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null, reap_window_sessions: null, session_log_path: null,
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_dir: 'C:/Users/me/side-chats/chat-a',
    codex_models: { configured: 'gpt-6-sol', models: ['gpt-6.2-sol', 'gpt-6-sol'] },
    side_chat_list: [{ chat: 'chat-a', cli: '${cli}', model: '${model}', effort: null, epoch: 1, status: '${status}', conversationId: null, viewers: 1, detached: false }],
    agent_states_snapshot: [], local_home: 'C:\\\\Users\\\\h', projects_list: [], host_history_list: {},
    agent_conversation_transcript: { items: [], cursor: null },
  };
  const label = ${remote ? "'remote-h-1'" : "'main'"};
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args, opts) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      const failed = window.__fail[cmd];
      if (failed) { delete window.__fail[cmd]; return Promise.reject(new Error(failed)); }
      if (cmd === 'side_chat_compact' || cmd === 'side_chat_set_tier' || cmd === 'side_chat_mcp_status') return Promise.resolve(true);
      // 판 48 서버의 산 Claude 만 참 — Codex · 띄우기 전 · 옛 서버(프록시)는 조용히 거짓
      if (cmd === 'side_chat_cli_settings') return Promise.resolve(METERS !== null && '${cli}' === 'claude' && '${status}' !== 'stopped');
      if (cmd === 'side_chat_send') return Promise.resolve({ epoch: 1, link: null });
      if (cmd === 'probe_session') return Promise.resolve(${remote} ? { state: 'attached', kind: 'local', sessionEpoch: 1, checkpoint: null } : { state: 'none', sessionEpoch: null, checkpoint: null });
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false, mark_after_secs: 1 }, app: { status_bar: 'bottom', tile_header: 'always' }, automation: { auto_approve: false } });
      if (cmd === 'side_chats_load') return Promise.resolve({ json: JSON.stringify(FILE), rev: 1 });
      if (cmd === 'side_chats_save') return Promise.resolve({ rev: 2 });
      if (cmd === 'side_chat_subscribe') { window.__sideChan = args.channel.id; return Promise.resolve(null); }
      if (cmd === 'side_chat_attach') return Promise.resolve(snap('${cli}', '${model}', null));
      if (cmd === 'side_chat_open') return Promise.resolve({ ...snap(args.cli, args.model, args.effort), epoch: 2, leaseEpoch: 2 });
      if (cmd === 'side_chat_close' || cmd === 'side_chat_set_model' || cmd === 'side_chat_set_effort' || cmd === 'side_chat_interrupt') return Promise.resolve(true);
      if (cmd === 'side_chat_link') return Promise.resolve({ links: [], changed: false });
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
let evSeq = 2;
let LABEL = "main";
const bootPage = async (opt, { width = 1280, height = 860, mobile = false } = {}) => {
  if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
  scriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: stub(opt) })).result.identifier;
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
  evSeq = 2;
  LABEL = opt.remote ? "remote-h-1" : "main";
  errors.length = 0;
  await sleep(800);
};
const openDock = async () => {
  await ev(`(async () => (await ${DOCK}).openChatDock())()`);
  await waitFor(`!!document.querySelector('[data-chat-dock].open [data-chat-model-chip]')`);
  await sleep(500);
};
const callsOf = (cmd, from = 0) => evj(`JSON.stringify(window.__calls.slice(${from}).filter(([c]) => c === '${cmd}').map(([, a]) => a))`);
const callCount = () => ev(`window.__calls.length`);
const emit = (e) => ev(`window.__sideEmit(${JSON.stringify({ windows: [LABEL], chat: "chat-a", epoch: 1, seq: ++evSeq, ev: e })})`);
const D = "[data-chat-dock]";
const M = "[data-mobile-chat]";
const meter = (root) =>
  evj(`(() => { const c = document.querySelector('${root} [data-chat-tile-context]'); if (!c) return 'null'; const p = c.querySelector('[data-chat-tile-context-pct]');
    const inl = document.querySelector('${root} [data-chat-tile-compact-inline]');
    return JSON.stringify({ tone: c.dataset.chatTileContext, word: p ? p.textContent.trim() : null, gauge: document.querySelector('${root} [data-flip-gauge]')?.dataset.flipGauge ?? null,
      inline: !!inl && getComputedStyle(inl).display !== 'none', edge: !!c.closest('[data-flip-legend]') && !c.closest('[data-flip-leading]') }); })()`);
const chip = (root) =>
  evj(`(() => { const k = document.querySelector('${root} [data-chat-model-chip]'); const n = k?.querySelector('[data-chat-model-name]');
    return JSON.stringify({ name: n?.textContent.trim() ?? null, dim: !!n?.hasAttribute('data-cli-default'), tier: document.querySelector('${root} [data-chat-tile-tier-chip]')?.dataset.chatTileTierChip ?? null }); })()`);
const notices = () => evj(`JSON.stringify([...document.querySelectorAll('${D} [data-side-chat-notice]')].map((n) => [n.dataset.sideChatNotice, n.textContent.trim(), !!n.querySelector('[data-busy-ring]')]))`);
/** 맥락 고리를 눌러 풍선의 MCP 요약 줄 글자(없으면 null) — MCP 풍선은 이 줄로만 연다 */
const mcpRowFromRing = async () => {
  await clickAt(`document.querySelector('${D} [data-chat-tile-context]')`);
  await waitFor(`!!document.querySelector('[data-chat-tile-context-mcp]')`, 3000);
  return ev(`document.querySelector('[data-chat-tile-context-mcp]')?.textContent.trim() ?? null`);
};

// ═══ A. 메인 PC · Claude ═══════════════════════════════════════════════════════════
await bootPage({ cli: "claude" });
await openDock();
const m1 = await meter(D);
check("① 독 폭(380) — 윗변 새긴 글 18% · 게이지 · 곁 [압축] 없음", m1, { tone: "ok", word: "18%", gauge: "18", inline: false, edge: true });
check("⑦ 사건 전 — 고르지 않은 Claude 칩 = Default(CLI 를 미리 띄우지 않는다)", await chip(D), { name: "Default", dim: false, tier: null });
await shot("a1-dock-ring.png");
await ev(`(async () => (await ${DOCK}).setChatDockWidth(600))()`);
await sleep(500);
check("① 넓힌 독(600) — 수 그대로", (await meter(D)).word, "18%");
await ev(`(async () => (await ${DOCK}).setChatDockWidth(380))()`);
await sleep(500);

// ② 풍선
await clickAt(`document.querySelector('${D} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 3000);
await sleep(300);
const pop = await evj(`(() => { const p = document.querySelector('[data-chat-tile-context-popover]'); const d = document.querySelector('${D}').getBoundingClientRect(); const r = p.getBoundingClientRect();
  return JSON.stringify({ cli: p.dataset.chatTileContextPopover, tokens: p.querySelector('[data-chat-tile-context-tokens]').textContent.trim(), source: p.querySelector('[data-chat-tile-context-source]')?.dataset.chatTileContextSource ?? null,
    mcp: ['value', 'detail'].map((k) => p.querySelector('[data-chat-tile-context-mcp-' + k + ']')?.textContent.trim() ?? null).concat(p.querySelector('[data-chat-tile-context-mcp] [data-tone]')?.dataset.tone ?? null), instr: !!p.querySelector('[data-chat-tile-compact-instr]'), blocked: !!p.querySelector('[data-chat-tile-compact-blocked]'),
    inDock: r.left >= d.left - 1 && r.right <= d.right + 1 }); })()`);
check("② 풍선 — 수(36.1k / 200k · 18%) · 출처 · MCP 요약(로그인 필요는 경고색 아님) · 지침 칸 없음 · 막힘 없음 · 독 안", [pop.cli, pop.tokens, pop.source, pop.mcp, pop.instr, pop.blocked, pop.inDock], ["claude", "36.1k / 200k · 18%", "turn", ["2개 연결됨", "로그인 필요 1개", "ok"], false, false, true]);
await shot("a2-context-popover.png");
const c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-compact]')`);
await sleep(500);
check("② [지금 압축] = side_chat_compact{chat, epoch, instructions:null} · 풍선 닫힘", [await callsOf("side_chat_compact", c0), await ev(`!!document.querySelector('[data-chat-tile-context-popover]')`)], [[{ chat: "chat-a", epoch: 1, instructions: null }], false]);

// ③ 거절
await emit({ t: "turnStarted", turn: "t0" });
await emit({ t: "turnEnded", turn: "t0", outcome: "ok", message: null });
await sleep(300);
await ev(`window.__fail.side_chat_compact = '[turn-running] a turn is running'`);
await clickAt(`document.querySelector('${D} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-compact]')`, 3000);
await clickAt(`document.querySelector('[data-chat-tile-compact]')`);
await sleep(500);
check("③ 거절 = 채팅 타일과 같은 문구(턴이 끝난 뒤 다시 해 보세요)", await ev(`document.querySelector('${D} [data-side-chat-error] .error-text')?.textContent.trim() ?? null`), "턴이 끝난 뒤 다시 해 보세요");
await ev(`document.querySelector('${D} [data-side-chat-error] .error-x')?.click()`);

// ④ 압축 표지
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null });
await sleep(300);
check("④ 시작 = '압축하는 중' 줄(고리 스피너)", (await notices()).map((n) => [n[0], n[2]]), [["compacting", true]]);
await shot("a4-compacting.png");
await emit({ t: "compaction", phase: "done", trigger: "manual", preTokens: 36149, postTokens: 8000 });
await emit({ t: "contextUsage", used: 8000, window: 200000, source: "preCompact" });
await sleep(300);
const n2 = await notices();
check("④ 끝 = 같은 자리의 끝 줄(압축 전 수) · 칩은 흐림(preCompact)", [n2.length, n2[0][0], n2[0][1].includes("36.1k"), await ev(`document.querySelector('${D} [data-chat-tile-context]').hasAttribute('data-chat-tile-context-stale')`)], [1, "compacted", true, true]);
await shot("a4-compacted.png");
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null });
await emit({ t: "notice", code: "compact-failed", detail: "boom" });
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null });
await emit({ t: "notice", code: "compact-canceled", detail: null });
await sleep(300);
check("④ 실패 · 멈춤은 '압축하는 중' 줄을 갈음", (await notices()).map((n) => n[0]), ["compacted", "compact-failed", "compact-canceled"]);
check("④ 꼬리에 끝 줄이 있는 동안은 흔적 줄을 그리지 않는다", await ev(`document.querySelectorAll('${D} [data-side-chat-compact-trace]').length`), 0);
await emit({ t: "compaction", phase: "started", trigger: "auto", preTokens: null, postTokens: null });
await emit({ t: "turnStarted", turn: "t1" });
await emit({ t: "contextUsage", used: 9000, window: 200000, source: "turn" });
await emit({ t: "turnEnded", turn: "t1", outcome: "ok", message: null });
await sleep(400);
const traces = () => evj(`JSON.stringify([...document.querySelectorAll('${D} [data-side-chat-compact-trace]')].map((n) => n.textContent.trim()))`);
const tr1 = await traces();
check("④ 다음 턴 뒤 — 알림 줄(시작 · 끝 · 실패 · 멈춤)은 걷히고 끝난 압축만 흔적 줄로 남는다(채팅 타일과 같은 문구 · 그림)",
  [await notices(), tr1.length, !!tr1[0]?.includes("36.1k → 9k"), await ev(`!!document.querySelector('${D} [data-side-chat-compact-trace] svg')`)], [[], 1, true, true]);
await shot("a4-compact-trace-after-turn.png");

// ⑤ 가득 참
await emit({ t: "contextUsage", used: 180000, window: 200000, source: "turn" });
await sleep(300);
check("⑤ 90% = high 색 · 곁 [압축] 없음", [(await meter(D)).tone, (await meter(D)).inline], ["high", false]);
await ev(`(async () => (await ${DOCK}).setChatDockWidth(500))()`);
await sleep(500);
const m5 = await meter(D);
check("⑤ 독 500 — 수는 보이고 곁 [압축]은 없다", [m5.word, m5.inline], ["90%", false]);
await shot("a5-high-wide.png");
await ev(`(async () => (await ${DOCK}).setChatDockWidth(380))()`);
await sleep(500);

// ⑥ 맥락 고리 › MCP 요약 줄 → 풍선(2026-12-01 — [+] 에는 MCP 줄이 없다)
await clickAt(`document.querySelector('${D} [data-chat-plus]')`);
await waitFor(`!!document.querySelector('[data-toolbar-menu]')`, 3000);
check("⑥ [+] 줄 = 파일 · 타일 연결(MCP 줄 없음)", await evj(`JSON.stringify([...document.querySelectorAll('[data-toolbar-menu] [data-menu-key]')].map((b) => b.dataset.menuKey))`), ["attach", "link"]);
await shot("a6-plus.png");
await key("Escape");
await sleep(200);
check("⑥ 맥락 고리 › MCP 요약 줄", await mcpRowFromRing().then((t) => !!t && t.includes("2개 연결됨")), true);
const c6 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-context-mcp]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 3000);
await sleep(200);
check("⑥ MCP = 상태 풍선 · side_chat_mcp_status 한 번 · 묻는 중 줄 · 받은 줄 셋(aynx 먼저) · 로그인 줄의 '터미널 모양' 안내 없음",
  [(await callsOf("side_chat_mcp_status", c6)).length, await ev(`!!document.querySelector('[data-chat-tile-mcp-asking]')`),
   await evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-mcp-row]')].map((r) => r.dataset.chatTileMcpRow))`), await ev(`!!document.querySelector('[data-chat-tile-mcp-login]')`)],
  [1, true, ["aynx-sessions", "github", "filesystem"], false]);
await emit({ t: "mcpStatus", source: "list", servers: [{ name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app" }, { name: "github", state: "connected", auth: "oauth", tools: 30, scope: "user" }] });
await sleep(300);
check("⑥ 답 = 묻는 중이 걷히고 줄이 바뀜 · aynx 표는 앞 줄에서 물려받음", [await ev(`!!document.querySelector('[data-chat-tile-mcp-asking]')`),
  await evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-mcp-row]')].map((r) => [r.dataset.chatTileMcpRow, r.dataset.state, !!r.querySelector('[data-chat-tile-mcp-tag="aynx"]')]))`)],
  [false, [["aynx-sessions", "connected", true], ["github", "connected", false]]]);
await shot("a6-mcp-popover.png");
await key("Escape");
await sleep(200);

// ⑦ CLI 기본 실제 이름
await emit({ t: "cliDefault", model: "claude-haiku-5-5", effort: null, defaultKnown: false });
await sleep(300);
check("⑦ 사건 뒤 — 칩 = 실제 이름(흐림) · CLI 별 기억에 남음", [await chip(D), await ev(`localStorage.getItem('aynx.sideChat.cliSeen')`)], [{ name: "Haiku 5.5", dim: true, tier: null }, JSON.stringify({ claude: { model: "claude-haiku-5-5", effort: null } })]);
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
check("⑦ 모델 메뉴 Default 줄에 실제 이름 · Claude 는 속도 줄 없음", [await ev(`document.querySelector('[data-flip-model=""] [data-flip-model-hint]')?.textContent.trim() ?? null`), await ev(`!!document.querySelector('[data-flip-tiers]')`)], ["Haiku 5.5", false]);
await shot("a7-model-default-hint.png");
check("⑧ 메뉴를 열면 설정 읽기 한 번 — {chat, epoch}", await callsOf("side_chat_cli_settings"), [{ chat: "chat-a", epoch: 1 }]);
await key("Escape");
await shot("a7-dock-composer.png");
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
check("⑧ 답 전에 다시 열어도 둘째 없음", (await callsOf("side_chat_cli_settings")).length, 1);
await emit({ t: "cliDefault", model: "claude-haiku-5-5", effort: "high", defaultKnown: false });
await sleep(400);
const gauge = () => evj(`(() => { const m = document.querySelector('[data-flip-model-menu]'); if (!m) return 'null';
  return JSON.stringify({ now: m.querySelector('[data-chat-effort-now]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null, def: m.querySelector('[data-chat-effort-default]')?.textContent.trim() ?? null,
    ghost: m.querySelectorAll('[data-chat-effort-gauge] .seg.ghost').length }); })()`);
const g8 = await gauge();
check("⑧ 답 — 메뉴 강도 머리 Default High · 흐린 칸(채팅 타일과 같은 모양)", [g8.now, g8.def, g8.ghost > 0], ["Default High", "High", true]);
await shot("a8-claude-default-effort-menu.png");
await key("Escape");
await sleep(200);
const bars = () => evj(`(() => { const g = document.querySelector('${D} [data-chat-model-chip] [data-chat-effort-bars]'); return JSON.stringify({ filled: Number(g?.dataset.chatEffortBars ?? 0), ghost: Number(g?.dataset.chatEffortGhost ?? 0) }); })()`);
const b8 = await bars();
check("⑧ 칩 — 흐린 이름 · 흐린 강도 낱말(고른 칸 없음)", [(await chip(D)).dim, b8.filled, b8.ghost > 0], [true, 0, true]);
await shot("a8-claude-default-effort-chip.png");

if (errors.length) console.log("ERRORS A\n  " + errors.join("\n  "));
check("⑪ A 예외 · 콘솔 오류 0", errors.length, 0);

// ═══ B. 옛 서버 꼴 + 기억 ═══════════════════════════════════════════════════════════
await bootPage({ cli: "claude", meters: null, seen: { claude: { model: "claude-opus-5-5" } }, status: "stopped" });
await openDock();
check("B 옛 서버 — 맥락 고리 없음 · 속도 표 없음 · 칩은 CLI 별 기억(흐림)", [await meter(D), await chip(D)], [null, { name: "Opus 5.5", dim: true, tier: null }]);
await shot("b-old-server.png");
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
check("B 옛 서버 · 띄우기 전 — 메뉴를 열어도 묻지 않는다 · 메뉴는 열린다", [(await callsOf("side_chat_cli_settings")).length, await ev(`!!document.querySelector('[data-flip-model-menu]')`)], [0, true]);
await key("Escape");
await bootPage({ cli: "claude", meters: null });
await openDock();
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
await sleep(300);
check("B 옛 서버 · 산 Claude — 읽기는 거짓(오류 줄 없음) · 강도 머리 Default", [(await callsOf("side_chat_cli_settings")).length, await ev(`!!document.querySelector('${D} [data-side-chat-error]')`), (await gauge()).now], [1, false, "Default"]);
await key("Escape");
await bootPage({ cli: "claude", model: "opus" });
await openDock();
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
check("B' 고른 모델(opus) — 메뉴를 열어도 설정 읽기 없음", (await callsOf("side_chat_cli_settings")).length, 0);
await key("Escape");
if (errors.length) console.log("ERRORS B\n  " + errors.join("\n  "));
check("⑪ B 예외 · 콘솔 오류 0", errors.length, 0);

// ═══ C. Codex ═══════════════════════════════════════════════════════════════════════
await bootPage({ cli: "codex" });
await openDock();
check("C Codex — 칩 = CLI 가 알린 GPT-6.2-Sol(흐림)", await chip(D), { name: "GPT-6.2-Sol", dim: true, tier: null });
await clickAt(`document.querySelector('${D} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu] [data-flip-tiers]')`, 3000);
check("C Codex — 메뉴를 열어도 설정 읽기 없음(스레드 값을 이미 안다)", (await callsOf("side_chat_cli_settings")).length, 0);
check("C 속도 줄 = CLI 기본(✓) · Fast", await evj(`JSON.stringify([...document.querySelectorAll('[data-flip-model-menu] [data-flip-tier]')].map((b) => [b.dataset.flipTier, b.getAttribute('aria-checked') === 'true']))`), [["default", true], ["priority", false]]);
await shot("c1-codex-model-tiers.png");
const cT = await callCount();
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-tier="priority"]')`);
await sleep(500);
check("C Fast = side_chat_set_tier{tier:priority} · 메뉴 열린 채 · ✓ 옮김 · 칩 곁 번개", [await callsOf("side_chat_set_tier", cT), await ev(`document.querySelector('[data-flip-model-menu] [data-flip-tier="priority"]')?.getAttribute('aria-checked')`), (await chip(D)).tier],
  [[{ chat: "chat-a", epoch: 1, tier: "priority" }], "true", "priority"]);
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-tier="default"]')`);
await sleep(400);
check("C CLI 기본 = side_chat_set_tier{tier:null} · 번개 걷힘", [(await callsOf("side_chat_set_tier", cT)).at(-1), (await chip(D)).tier], [{ chat: "chat-a", epoch: 1, tier: null }, null]);
await key("Escape");
await clickAt(`document.querySelector('${D} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 3000);
check("C Codex 풍선 — 지침 칸 없음 · 마지막 압축 줄", [await ev(`!!document.querySelector('[data-chat-tile-compact-instr]')`), await ev(`!!document.querySelector('[data-chat-tile-context-last]')`)], [false, true]);
await key("Escape");
await ev(`window.__fail.side_chat_mcp_status = '[mcp-status-busy] an earlier read is still waiting'`);
await mcpRowFromRing();
await clickAt(`document.querySelector('[data-chat-tile-context-mcp]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 3000);
await sleep(300);
check("C MCP — 다시 띄운 뒤의 지난 줄(stale) 안내 · 읽기 거절 문구", [await ev(`document.querySelector('[data-chat-tile-mcp-dim]')?.dataset.chatTileMcpDim ?? null`), await ev(`document.querySelector('[data-chat-tile-mcp-error]')?.textContent.trim() ?? null`)], ["stale", "조금 뒤 다시 눌러 주세요"]);
await shot("c2-codex-mcp-stale.png");
await key("Escape");
if (errors.length) console.log("ERRORS C\n  " + errors.join("\n  "));
check("⑪ C 예외 · 콘솔 오류 0", errors.length, 0);

// ═══ D. 원격 폰 ═════════════════════════════════════════════════════════════════════
await bootPage({ cli: "claude", remote: true }, { width: 390, height: 844, mobile: true });
await waitFor(`!!document.querySelector('[data-signal="side-chat"]')`, 8000);
await ev(`document.querySelector('[data-signal="side-chat"]').click()`);
check("D 폰 덮개 · 대화 면", await waitFor(`!!document.querySelector('${M} [data-chat-tile-context]')`), true);
await sleep(600);
check("D 폰 — 맥락 칩은 짧은 %(18%)", (await meter(M)).word, "18%");
await clickAt(`document.querySelector('${M} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 3000);
await sleep(300);
check("D 폰 풍선 — 화면 안", await ev(`(() => { const r = document.querySelector('[data-chat-tile-context-popover]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`), true);
await shot("d-phone-context.png");
await key("Escape");
if (errors.length) console.log("ERRORS D\n  " + errors.join("\n  "));
check("⑪ D 예외 · 콘솔 오류 0", errors.length, 0);

console.log(bad === 0 ? "ALL OK" : `${bad} FAILED`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
