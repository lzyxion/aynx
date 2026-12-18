// 로컬 터미널 AI 타일의 머리줄 제목 · 신호로 확정된 연결 · F5 재부착.
import { waitBoot } from "./boot-wait.mjs";
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { fakeAgentSignal } from "./agent-signal-fake.mjs";
import fs from "node:fs";
import path from "node:path";
const [outdir = "out", port = process.env.CDP_PORT ?? "9277"] = process.argv.slice(2);
const PAGE_PORT = process.env.PAGE_PORT ?? "1444";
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  const p = path.join(outdir, name);
  const r = await send("Page.captureScreenshot", { format: "png" });
  if (r.result?.data) {
    fs.writeFileSync(p, Buffer.from(r.result.data, "base64"));
    console.log("PNG " + path.resolve(p));
  }
};
let bad = 0;
const check = (name, got, want) => {
  const okj = JSON.stringify(got) === JSON.stringify(want);
  if (!okj) bad += 1;
  console.log(`${okj ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${okj ? "" : ` (want ${JSON.stringify(want)})`}`);
};

/** 앱이 실제로 쓰는 모듈 인스턴스 */
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  const cbs = new Map(); let n = 0; window.__cbs = cbs; window.__chan = {}; window.__calls = []; window.__writes = []; window.__resizes = [];
  const evts = new Map();
  window.__emit = (name, payload) => { const ids = evts.get(name) ?? []; for (const id of ids) cbs.get(id)?.({ event: name, id, payload }); return ids.length; };
  let nextSession = 100;
  window.__tx = [{ role: 'user', text: '첫 질문', truncated: false, images: 0, tool: null, at: Date.now() }];
  window.__txCalls = [];
  window.__txTitle = '탭 전환 슬라이드 끝을 천천히 멈추게 하기';
  const answers = {
    list_hosts: { hosts: [], warnings: [] },
    list_shells: {shells:[{id:'pwsh',label:'PowerShell 7'}], default_id:'pwsh'},
    list_ai_clis: [{id:'claude',name:'Claude Code',command:'claude',installed:true},{id:'codex',name:'Codex',command:'codex',installed:true}],
    mcp_status: { clis: [{id:'claude',name:'Claude Code',installed:true,registered:true},{id:'codex',name:'Codex',installed:true,registered:true}] },
    list_group_meta: {}, list_host_meta: {},
    session_stats: {bytes:0}, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null,
    reap_window_sessions: null, session_log_path: null, list_snippets: [], list_forwards: [],
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' }, windows: [{label:'main'}], webviews: [{label:'main', windowLabel:'main'}] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'open_local_session') { const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0, args }; return Promise.resolve({ id, shell: 'pwsh' }); }
      // F5 재부착 흉내 — 리로드 전에 적어 둔 스트림만 "떨어진 세션" 으로 답하고 붙여 준다
      if (cmd === 'probe_session') {
        const want = sessionStorage.getItem('h.attach');
        return Promise.resolve(want && args.stream === want ? { state: 'detached', kind: 'local', sessionEpoch: 1, checkpoint: null } : { state: 'none', sessionEpoch: null, checkpoint: null });
      }
      if (cmd === 'attach_session') {
        const id = nextSession++; window.__chan[id] = { cb: args?.onData?.id, idx: 0, args }; window.__attached = (window.__attached ?? 0) + 1;
        return Promise.resolve({ id, kind: 'local', lease: { stream: args.stream, sessionEpoch: 1, leaseEpoch: 2 }, start: 0, end: 0, replayed: false, overrunBytes: 0, shell: 'pwsh' });
      }
      if (cmd === 'write_session') { window.__writes.push([args.id, args.data]); return Promise.resolve(null); }
      if (cmd === 'resize_session') { window.__resizes.push([args.id, args.cols, args.rows]); return Promise.resolve(null); }
      if (cmd === 'agent_conversation_transcript') {
        window.__txCalls.push(args);
        const all = window.__tx; const lim = args.limit ?? 40;
        const end = args.before ?? all.length; const start = Math.max(0, end - lim);
        // 최신 쪽만 제목을 싣는다(Rust 와 같음)
        return Promise.resolve({ items: all.slice(start, end), cursor: start > 0 ? start : null, ...(args.before == null && window.__txTitle ? { title: window.__txTitle } : {}) });
      }
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false, mark_after_secs: 1 }, app: { status_bar: 'bottom', tile_header: 'always' } });
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve();
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__feed = (sid, text) => { const c = window.__chan[sid]; if (!c) return 'no session'; const cb = cbs.get(c.cb); if (!cb) return 'no cb'; const buf = new TextEncoder().encode(text).buffer; cb({ message: buf, index: c.idx++ }); return 'ok'; };
  try { if (!sessionStorage.getItem('h.reload')) localStorage.clear(); } catch {}
  // 배치를 리로드 너머로(F5 시험) — workspace-stub 이 apply 마다 sessionStorage 에 적는다
  window.__persistWorkspace = true;
  if (sessionStorage.getItem('h.reload') && sessionStorage.getItem('h.ws')) window.__workspaceSeed = JSON.parse(sessionStorage.getItem('h.ws'));
`,
});
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await send("Page.reload", { ignoreCache: true });
await waitBoot(ev);
// 헤드리스 창은 포커스를 못 받는 판이 있다 — 키 이벤트가 페이지에 닿게
await send("Page.bringToFront");
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
errors.length = 0;

const W = importApp("app/tabs.svelte.ts");
const S = importApp("lib/session.ts");
const SESS = importApp("app/sessions.svelte.ts");

const ESC = "\x1b", BEL = "\x07";
const prompt = `${ESC}]133;A${BEL}PS C:\\> ${ESC}]133;B${BEL}`;
const panesNow = async () =>
  JSON.parse(await ev(`(async () => { const w = await ${W}; const s = await ${S}; const ss = await ${SESS};
    return JSON.stringify(w.residentWindowTabs().map((t) => ({ tab: t.id, panes: s.listPanes(t.root).map((p) => ({ id: p.id, autorun: p.autorun ?? null, stream: p.historyStreamId ?? null, sid: ss.sessionOf(p.id) })) }))); })()`));
/** 머리줄 이름 칸 — 글자(읽는 글 `.sr-info` 뺌) · 맡긴 이름(`lent`) · 이름 카드의 읽는 글 */
const headName = async (paneId) =>
  JSON.parse(await ev(`(() => { const n = document.querySelector('.pane-box[data-pane="${paneId}"] > [data-pane-head] .pane-name'); if (!n) return 'null';
    return JSON.stringify({ text: [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim(), lent: n.classList.contains('lent'),
      desc: document.getElementById('session-info-${paneId}')?.textContent ?? null }); })()`));
const TX_TITLE = "탭 전환 슬라이드 끝을 천천히 멈추게 하기";

// ── 셸 타일 하나 + AI 타일 하나 ──────────────────────────────────────────────
for (let i = 0; i < 50; i++) {
  if ((await ev(`(async () => { try { await ${W}; await ${SESS}; return true; } catch { return false; } })()`)) === true) break;
  await sleep(300);
}
// 셸 타일 — 기본 셸 열기(`new-shell` 과 같은 몸통). 헤드리스 판에서 시작 화면 위의 Ctrl+Shift+N 이 안 먹는 일이 있어
// (ask-ai-harness 도 같은 자리에서 멈춘다 — 이 판과 무관) 몸통을 곧장 부른다.
await ev(`(async () => (await ${importApp("app/panes.svelte.ts")}).openDefaultShell())()`);
let shell = null;
for (let i = 0; i < 50; i++) {
  await sleep(300);
  let tabs;
  try { tabs = await panesNow(); } catch { continue; }
  shell = tabs[0]?.panes.find((p) => !p.autorun && p.sid != null) ?? null;
  if (shell) break;
}
console.log("shell tile:", JSON.stringify(shell));
await ev(`window.__feed(${shell.sid}, ${JSON.stringify(prompt)})`);
await ev(`(async () => { const w = await ${W}; const s = await ${S}; w.openPaneHere(s.newAiPane('claude')); })()`);
let ai = null;
for (let i = 0; i < 50; i++) {
  await sleep(300);
  const tabs = await panesNow();
  ai = tabs.flatMap((t) => t.panes).find((p) => p.autorun === "claude" && p.sid != null) ?? null;
  if (ai) break;
  if (i === 49) console.log("panes:", JSON.stringify(tabs), await ev(`JSON.stringify(window.__calls.map((c) => c[0]).filter((c) => !c.startsWith('plugin:') && !c.startsWith('resource') && !c.startsWith('session_server')).slice(-20))`));
}
console.log("ai tile:", JSON.stringify(ai));
// CLI 가 떴다 — 프롬프트 · 명령 시작 · TUI 그림
await ev(`window.__feed(${ai.sid}, ${JSON.stringify(`${prompt}claude\r\n${ESC}]133;C${BEL}`)})`);
await sleep(650);
await ev(`window.__feed(${ai.sid}, ${JSON.stringify(`${ESC}[?2004h╭─ Claude Code ─╮\r\n│ > │\r\n╰───────────────╯\r\n`)})`);
await sleep(300);

check("① no tile head has a switch toggle (it lives in the ⋯ menu)", await ev(`!!document.querySelector('[data-flip-toggle]')`), false);
// ⑳ 머리줄 대화 제목 — 대화를 모르는 AI 타일 · 셸 타일은 맡긴 이름이 없다
check("⑳ unknown conversation · shell tile → no lent title", [(await headName(ai.id)).lent, (await headName(ai.id)).text, (await headName(shell.id)).lent], [false, "Claude Code", false]);

// 훅 신호 — 이 타일 = 이 대화
const CONV = "11111111-2222-4333-8444-000000000001";
// 훅 10판 `session`(Claude SessionStart) — 이 타일 = 이 대화. 상태 점은 그대로(실행 중이 아니다)
await ev(fakeAgentSignal({ stream: ai.stream, event: "session", session: CONV, cli: "claude" }));
await sleep(300);
const AS = importApp("app/agent-sessions.svelte.ts");
const ST = importApp("app/agent-status.svelte.ts");
check("⑯ session signal links the tile · state stays idle", await ev(`(async () => { const a = await ${AS}; const st = await ${ST}; const w = await ${W}; const p = w.findPaneAnywhere(${JSON.stringify(ai.id)}); return JSON.stringify([a.agentLinkOf(${JSON.stringify(ai.id)})?.id ?? null, st.agentStatusOf(p), p.agentLink?.id ?? null]); })()`), JSON.stringify([CONV, null, CONV]));
for (let i = 0; i < 20 && !(await headName(ai.id)).lent; i++) await sleep(200);
const tHead = await headName(ai.id);
check("head name = conversation title", [tHead.text, tHead.lent], [TX_TITLE, true]);
check("⑳ light read — latest page, limit 1, this conversation", await ev(`JSON.stringify(window.__txCalls.filter((a) => a.limit === 1).map((a) => [a.id, a.before ?? null]).slice(-1))`), JSON.stringify([[CONV, null]]));
check("title read confirms the conversation for switching", await ev(`(async () => (await ${AS}).confirmedAgentLinkOf(${JSON.stringify(ai.id)})?.id ?? null)()`), CONV);
check("⑳ name card carries the title line · CLI name stays in its head", [tHead.desc?.includes(`대화: ${TX_TITLE}`), tHead.desc?.startsWith("Claude Code")], [true, true]);
check("⑳ tab title stays the CLI name", await ev(`(async () => { const w = await ${W}; const ti = await ${importApp("app/titles.svelte.ts")}; const s = ti.displayTabTitle(w.tabOfPane(${JSON.stringify(ai.id)})); return [s.includes('Claude Code'), s.includes(${JSON.stringify(TX_TITLE)})]; })()`), [true, false]);
check("⑳ shell tile still no lent", (await headName(shell.id)).lent, false);
await shot("flip-title-head.png");
const CONV2 = "11111111-2222-4333-8444-000000000002";
await ev(fakeAgentSignal({ stream: ai.stream, event: "session", session: CONV2, cli: "claude" }));
await sleep(1200);
check("⑰ new session id → title lookup reads that conversation", await ev(`window.__txCalls[window.__txCalls.length - 1]?.id ?? null`), CONV2);
// ⑱ F5 — 산 세션에 다시 붙은 타일은 연결을 그대로 안다(타일 명세의 사본 → 표)
await sleep(800); // 배치 자동 저장
check("⑱ link persisted in workspace file", await ev(`JSON.stringify(window.__workspaceFile).includes(${JSON.stringify(CONV2)})`), true);
await ev(`(sessionStorage.setItem('h.reload', '1'), sessionStorage.setItem('h.attach', ${JSON.stringify(ai.stream)}), 1)`);
errors.length = 0;
await send("Page.reload", { ignoreCache: false });
await sleep(4000);
let back = null;
for (let i = 0; i < 40; i++) {
  try {
    back = (await panesNow()).flatMap((t) => t.panes).find((p) => p.stream === ai.stream && p.sid != null) ?? null;
  } catch { back = null; }
  if (back) break;
  await sleep(300);
}
check("⑱ reattached (no new shell)", [!!back, await ev(`window.__attached ?? 0`)], [true, 1]);
check("⑱ link survives F5", await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).agentLinkOf(${JSON.stringify(back?.id ?? "")})?.id ?? null)()`), CONV2);
await ev(`(sessionStorage.clear(), 1)`);

// ⑳ CLI 가 끝나면(session-end) 제목이 걷힌다 — 머리줄은 타일 이름으로
for (let i = 0; i < 20 && !(await headName(back?.id))?.lent; i++) await sleep(200);
check("⑳ after F5, term face: head name = title", [(await headName(back?.id)).text, (await headName(back?.id)).lent], [TX_TITLE, true]);
// ⑳ 읽는 때 — 도구 신호(시작 시각이 바뀐다)로는 다시 읽지 않고 멈춤에서 한 번
const lightReads = async () => Number(await ev(`window.__txCalls.filter((a) => a.limit === 1).length`));
const r0 = await lightReads();
for (let i = 0; i < 3; i++) {
  await ev(fakeAgentSignal({ stream: ai.stream, event: "tool", cli: "claude" }));
  await sleep(120);
  await ev(fakeAgentSignal({ stream: ai.stream, event: "tool-done", cli: "claude" }));
  await sleep(120);
}
await sleep(500);
check("⑳ title known: tool · tool-done ×3 → no light read", (await lightReads()) - r0, 0);
await ev(fakeAgentSignal({ stream: ai.stream, event: "stop", cli: "claude" }));
await sleep(700);
check("⑳ stop → one light read", (await lightReads()) - r0, 1);
await ev(fakeAgentSignal({ stream: ai.stream, event: "session-end", cli: "claude" }));
await sleep(600);
const ended = await headName(back?.id);
check("⑳ session-end → title gone", [ended.lent, ended.text === TX_TITLE, ended.desc?.includes(TX_TITLE) ?? false], [false, false, false]);

// ⑩ 콘솔 오류
check("⑩ console errors", errors, []);
console.log(bad === 0 ? "ALL OK" : `${bad} FAIL`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
