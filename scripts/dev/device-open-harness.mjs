// 헤드리스 검증 — **폰 알림을 눌러 온 열 곳**(`app/device-open.svelte.ts`). Android 앱 → 폴리필 → `__AYNX_DEVICE__.takeOpen()` 은
// 여기서 스텁이다(`window.__open` 을 한 번 내준다). 원격 창 흉내(400x844)에 거울 탭 셋을 `applyMirrorTabs` 로 세운다.
// ① 뜰 때 받은 열 곳(채팅 id) — 거울이 늦게 와도 오면 그 탭 · 타일을 고른다 ② 이벤트로 온 스트림 id — 나눈 탭의 둘째 타일
// ③ 고르기 창이 열려 있으면 닫고 고른다 ④ 작업안 알림 → 작업안 화면 ⑤ 없는 타일 → 아무것도 바꾸지 않는다 ⑥ 예외 0
//
//   node scripts/dev/run-harness.mjs device-open-harness.mjs <outdir> --size 400x844
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import fs from "node:fs";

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
let counting = false;
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
    return;
  }
  if (!counting) return;
  if (d.method === "Runtime.exceptionThrown") {
    const x = d.params.exceptionDetails;
    const s = (x.exception?.description ?? x.text ?? "").split("\n")[0];
    if (!/stub:/.test(s)) errors.push("EXC " + s);
  }
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") {
    const s = (d.params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0];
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
const waitFor = async (expr, ms = 8000) => {
  for (let i = 0; i < ms / 200; i++) {
    if ((await ev(expr)) === true) return true;
    await sleep(200);
  }
  return false;
};
let failed = 0;
const check = (ok, label) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  window.__AYNX_REMOTE__ = true;
  // 폴리필의 앱 껍데기 절 흉내 — 뜨기 전에 알림을 눌러 왔다
  window.__open = { chat: 'c-b' };
  window.__AYNX_DEVICE__ = { takeOpen() { const o = window.__open; window.__open = null; return o; } };
  const cbs = new Map(); let n = 0; let evId = 0;
  const evts = new Map();
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    list_ai_clis: [], list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_room_listen: null, side_chat_room_list: { rooms: [] }, side_chat_personas_list: [],
    probe_session: { state: 'attached', kind: 'local', sessionEpoch: 1, checkpoint: null },
    resize_session: null, claim_session_size: true, ack_session: null, write_session: null, detach_session_viewer: null,
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'remote-h-1' }, currentWebview: { label: 'remote-h-1', windowLabel: 'remote-h-1' }, windows: [{ label: 'remote-h-1' }], webviews: [{ label: 'remote-h-1', windowLabel: 'remote-h-1' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      if (cmd === 'load_settings') return Promise.resolve({ app: { status_bar: 'bottom' }, automation: { auto_approve: false } });
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') { evts.set(args.event, (evts.get(args.event) ?? []).filter((x) => x !== args.eventId)); return Promise.resolve(); }
      if (cmd === 'attach_session_viewer') {
        return Promise.resolve({ id: 7, kind: 'local', viewer: true, lease: { stream: args.stream, sessionEpoch: 1, leaseEpoch: 11 }, start: 0, end: 0, replayed: false, overrunBytes: 0, shell: 'pwsh',
          sizeOwner: false, ownerCols: 120, ownerRows: 40, ownerPrimary: true });
      }
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
`,
});

const T = importApp("app/tabs.svelte.ts");
const WS = importApp("app/workspaces.svelte.ts");
const SH = importApp("app/mobile-sheets.svelte.ts");

await send("Emulation.setDeviceMetricsOverride", { width: 400, height: 844, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await send("Page.reload", { ignoreCache: true });
await waitFor(`performance.getEntriesByType('resource').some(r => r.name.includes('app/tabs.svelte.ts')) && !!document.querySelector('.mobile-bar')`, 25000);
await sleep(1200);
counting = true;

const where = () => ev(`(async () => { const t = await ${T}; return JSON.stringify([t.activeTabId(), t.focusedPane()?.id ?? null]); })()`).then(JSON.parse);
const overlay = () => ev(`(async () => (await ${SH}).mobileOverlay())()`);
const ring = (open) => ev(`(() => { window.__open = ${JSON.stringify(open)}; window.dispatchEvent(new Event('aynx-device-open')); return true; })()`);

// ① 열 곳은 뜰 때 받았고 거울은 이제 온다 — 첫 탭(sh)이 고른 탭으로 오지만 곧 채팅 탭으로 넘어가야 한다
check((await ev(`window.__open === null`)) === true, "① 뜰 때 takeOpen() 으로 가져갔다");
await ev(`(async () => {
  const [t, w] = await Promise.all([${T}, ${WS}]);
  const ws = w.currentWorkspaceId();
  t.applyMirrorTabs([
    { id: 'tab-a', title: 'sh', tabKey: 'k-a', workspaceId: ws, root: { type: 'leaf', pane: { id: 'sh', kind: 'local', historyStreamId: 's-a', tileKey: 'tk-a' } } },
    { id: 'tab-b', title: 'chat', tabKey: 'k-b', workspaceId: ws, root: { type: 'leaf', pane: { id: 'cb', kind: 'chat', tileKey: 'tk-b', chat: { chatId: 'c-b', cli: 'claude', model: '', effort: '', cwd: 'C:/src/proj' } } } },
    { id: 'tab-c', title: 'split', tabKey: 'k-c', workspaceId: ws, root: { type: 'split', dir: 'row', ratio: 0.5,
      a: { type: 'leaf', pane: { id: 'c1', kind: 'local', historyStreamId: 's-c1', tileKey: 'tk-c1' } },
      b: { type: 'leaf', pane: { id: 'c2', kind: 'local', historyStreamId: 's-c2', tileKey: 'tk-c2' } } } },
  ], 'tab-a', { 'tab-a': 'sh', 'tab-b': 'cb', 'tab-c': 'c1' });
})()`);
check(await waitFor(`(async () => { const t = await ${T}; return t.activeTabId() === 'tab-b' && t.focusedPane()?.id === 'cb'; })()`, 4000),
  `① 거울이 온 뒤 채팅 탭 · 타일 → ${JSON.stringify(await where())}`);

// ② 이벤트로 온 스트림 id — 나눈 탭의 둘째 타일
await ring({ stream: "s-c2" });
check(await waitFor(`(async () => { const t = await ${T}; return t.activeTabId() === 'tab-c' && t.focusedPane()?.id === 'c2'; })()`, 3000),
  `② 스트림 s-c2 → ${JSON.stringify(await where())}`);

// ③ 고르기 창이 열려 있으면 닫는다
await ev(`(async () => (await ${SH}).openMobilePicker())()`);
check((await overlay()) === "picker", "③ 고르기 창을 열어 둠");
await ring({ stream: "s-a" });
check(await waitFor(`(async () => { const t = await ${T}; return t.activeTabId() === 'tab-a' && t.focusedPane()?.id === 'sh'; })()`, 3000),
  `③ 스트림 s-a → ${JSON.stringify(await where())}`);
check((await overlay()) === null, `③ 고르기 창 닫힘 → ${await overlay()}`);

// ④ 작업안 알림 → 작업안 화면
await ring({ plans: true });
check(await waitFor(`(async () => (await ${SH}).mobileOverlay() === 'plans')()`, 3000), `④ 작업안 화면 → ${await overlay()}`);
await ev(`(async () => (await ${SH}).closeMobileOverlay())()`);

// ⑤ 없는 타일 — 고른 것 그대로
const before = await where();
await ring({ stream: "s-gone" });
await sleep(800);
check(JSON.stringify(await where()) === JSON.stringify(before), `⑤ 없는 타일 → 그대로 ${JSON.stringify(await where())}`);

check(errors.length === 0, `⑥ 예외 0${errors.length ? " — " + errors.join(" | ") : ""}`);
console.log(failed ? `FAILED ${failed}` : "ALL PASS");
ws.close();
process.exit(failed ? 1 : 0);
