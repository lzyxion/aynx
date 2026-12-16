// 헤드리스 검증 — **폰 배치의 타일 셋**(2026-11-15): ① 다시 읽으면 마지막으로 보던 타일 ② 같은 탭에 타일 열기 ③ 고르기 화면의 타일 ✕ ④ 좌우로 밀어 옆 타일로 · 탭의 끝에서는 옆 탭으로(진짜 터치 입력) ⑤ 이미지 타일 두 손가락 확대 · 축소 ⑥ 키 띠는 터미널에서만 · 시트 끌어내려 닫기 ⑦ 위 띠 점 줄 ⑧ 두 손가락 글자 크기.
// ③ 의 닫기 물음(2026-11-30)은 메인 PC 와 같은 규칙 — 쉬는 셸 타일은 묻지 않고 · 실행 중인 셸 · 턴이 도는 AI 타일은 묻는다.
//
// 원격 창 흉내(`__AYNX_REMOTE__` · 390x844 · 터치) — 배치는 스텁 `mirror_get`(sessionStorage 에 둔 스냅숏 — 다시 읽어도 남는다) ·
// 이벤트 `mirror-layout` 으로 진짜 받기 길을 지난다. `mirror_request` 는 스텁이 받아 적고, 메인 PC 처럼 적용한 거울을 하네스가 다시 민다.
// 실제 GUI · 주 창 왕복은 아니다(메인 PC 쪽 적용은 `mirror-requests` 의 기존 길 그대로).
//
//   node scripts/dev/run-harness.mjs phone-tiles-harness.mjs <outdir> --size 390x844
//     → <outdir>/1-before.png · 1-reload-keeps.png · 1-gone-follows.png · …
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { fakeAgentSignal } from "./agent-signal-fake.mjs";
import fs from "node:fs";
import path from "node:path";

const [outdir = "out", port = process.env.CDP_PORT ?? "9277"] = process.argv.slice(2);
const PAGE_PORT = process.env.PAGE_PORT ?? "1444";
const ONLY = process.env.ONLY ?? ""; // 예: "1" · "12" — 비우면 전부
const want = (n) => ONLY === "" || ONLY.includes(String(n));
fs.mkdirSync(outdir, { recursive: true });
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const target = list.find((x) => x.type === "page" && x.url.includes(`localhost:${PAGE_PORT}`));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));

let seq = 0;
const pending = new Map();
const errors = [];
let booted = false;
const IGNORE = /stub:|mirror-|\[aynx\]/;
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
    if (!IGNORE.test(s)) errors.push("EXC " + s);
  }
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") {
    const s = d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0];
    if (!IGNORE.test(s)) errors.push("ERR " + s);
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
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  if (r.result?.data) {
    const p = path.join(outdir, name);
    fs.writeFileSync(p, Buffer.from(r.result.data, "base64"));
    console.log("PNG " + path.resolve(p));
  }
};
let bad = 0;
const check = (name, got, wantV) => {
  const ok = JSON.stringify(got) === JSON.stringify(wantV);
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(wantV)})`}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded: ${file}'); return await import(e); })()`;
const T = importApp("app/tabs.svelte");

// ── 메인 PC 배치 흉내 ───────────────────────────────────────────────────────
const fsPane = (id, key) => ({ id, kind: "localfs", tileKey: key, path: "C:\\h" });
const shPane = (id, key) => ({ id, kind: "local", tileKey: key, historyStreamId: `s-${key}` });
const leaf = (pane) => ({ type: "leaf", pane });
const split = (a, b) => ({ type: "split", dir: "row", ratio: 0.5, a: leaf(a), b: leaf(b) });
/**
 * `tabs`: [{ id, key, ws, root, focus }] · `home` = 메인 PC 가 보는 워크스페이스 · `active` = 워크스페이스 → 활성 탭 · `cold` = cold 워크스페이스 id 들
 */
const snapshot = ({ tabs, home = "w1", active, cold = [] }) => ({
  v: 2,
  source: "home",
  workspace: { id: home, name: home },
  workspaces: [
    { id: "w1", name: "기본", activeTabId: active.w1 ?? null },
    { id: "w2", name: "회사", activeTabId: active.w2 ?? null },
    ...cold.map((id) => ({ id, name: "개인", cold: true, tabCount: 2, activeTabId: null })),
  ],
  activeTabId: active[home] ?? null,
  tabs: tabs.map((t) => ({ id: t.id, workspaceId: t.ws ?? "w1", tabKey: t.key, title: t.id, root: t.root, focus: t.focus ?? null })),
});

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  window.__AYNX_REMOTE__ = true;
  if (!sessionStorage.getItem('h.booted')) { try { localStorage.clear(); } catch {} sessionStorage.setItem('h.booted', '1'); }
  const label = 'remote-h-1';
  const cbs = new Map(); let n = 0; window.__calls = []; window.__requests = [];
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
    agent_states_snapshot: [], mirror_publish: null, mirror_request_inbox: null, theme_profiles_edit: '{}',
    local_home: 'C:\\\\h', local_roots: ['C:\\\\'], local_places: [], local_free_space: null, local_list: [], local_conflicts: [],
    projects_list: [], host_history_list: {}, local_cwd: null,
  };
  window.__buzz = [];
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (ms) => (window.__buzz.push(ms), true) });
  window.__emit = (name, payload) => { for (const h of evts.get(name) ?? []) cbs.get(h)?.({ event: name, id: 0, payload }); };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'load_settings') return Promise.resolve({ app: { status_bar: 'bottom' }, automation: { auto_approve: false } });
      if (cmd === 'local_stat' && /pic[.]svg$/.test(args.path)) return Promise.resolve({ name: 'pic.svg', path: args.path, kind: 'file', size: 400, mtime: 1 });
      if (cmd === 'local_stat' && /note[.]md$/.test(args.path)) return Promise.resolve({ name: 'note.md', path: args.path, kind: 'file', size: 60, mtime: 1 });
      if (cmd === 'local_read_text' && /note[.]md$/.test(args.path)) return Promise.resolve({ text: '# 제목\\n\\n첫 줄입니다. 두 손가락으로 벌리면 글자가 커집니다.\\n\\n둘째 문단입니다.', size: 60, truncated: false, binary: false, lossy: false, version: 'v1' });
      if (cmd === 'local_read_preview' && /pic[.]svg$/.test(args.path)) return Promise.resolve(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 16 12"><rect width="16" height="12" fill="#356"/><circle cx="8" cy="6" r="4" fill="#fc8"/><rect x="1" y="1" width="3" height="2" fill="#8d8"/></svg>').buffer);
      if (cmd === 'mirror_get') return Promise.resolve(JSON.parse(sessionStorage.getItem('h.mirror') ?? 'null'));
      if (cmd === 'mirror_request') { window.__requests.push(args.request); return window.__reject ? Promise.reject(window.__reject) : Promise.resolve(null); }
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve();
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
`,
});

const setMirror = (v) => ev(`sessionStorage.setItem('h.mirror', ${JSON.stringify(JSON.stringify(v))})`);
/** 메인 PC 가 바꾼 것처럼 — 저장(다시 읽기용)하고 방송 */
const push = async (v) => {
  await setMirror(v);
  await ev(`window.__emit('mirror-layout', ${JSON.stringify(v)})`);
  await sleep(350);
};
const boot = async () => {
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const before = await ev(`performance.timeOrigin`);
  await send("Page.reload", { ignoreCache: true });
  await waitFor(`performance.timeOrigin !== ${before}`, 15000);
  // 러너가 스텁 없이 띄운 첫 적재의 콘솔 오류(`Runtime.enable` 이 되돌려 준다)는 세지 않는다 — 스텁을 건 첫 새로고침부터 센다.
  if (!booted) errors.length = 0;
  booted = true;
  const ok = await waitFor(`!!document.querySelector('.mobile-bar') && !document.querySelector('.splash') && performance.getEntriesByType('resource').some(r => r.name.includes('app/tabs.svelte'))`, 25000);
  await sleep(900);
  return ok;
};
/** 원격 창의 지금 고름 — [활성 탭 id, 포커스 타일 id] */
const view = () => ev(`(async () => { const t = await ${T}; return JSON.stringify([t.activeTabId(), t.focusedPane()?.id ?? null]); })()`).then(JSON.parse);
const lastView = () => ev(`localStorage.getItem('aynx.remote.lastView')`).then((s) => (s ? JSON.parse(s) : null));

// ═════════════════════════════════════════════════════════════════════════
// ① 다시 읽으면 마지막으로 보던 타일
// ═════════════════════════════════════════════════════════════════════════
if (want(1)) {
  const TABS = [
    { id: "tA", key: "A", root: leaf(fsPane("a1", "ka1")), focus: "a1" },
    { id: "tB", key: "B", root: split(fsPane("b1", "kb1"), fsPane("b2", "kb2")), focus: "b1" },
    { id: "tC", key: "C", root: leaf(fsPane("c1", "kc1")), focus: "c1" },
  ];
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tA" } }));
  check("① 폰이 선다", await boot(), true);
  check("① 처음은 메인 PC 를 따른다", await view(), ["htA", "ha1"]);
  // 폰에서 B 탭의 둘째 타일을 고른다(원격 로컬 — 메인 PC 는 그대로 A)
  await ev(`(async () => { const t = await ${T}; t.pickTab('htB'); t.focusPane('htB', 'hb2'); })()`);
  await sleep(300);
  check("① 폰이 B · b2 를 본다", await view(), ["htB", "hb2"]);
  check("① 이 기기에 남는다", await lastView(), { tab: "k:B", tile: "k:kb2" });
  await shot("1-before.png");
  // 폰을 내린 사이 메인 PC 가 C 로 옮겨 갔다 — 방송은 못 받고(페이지가 숨었다) 다시 읽는다
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tC" } }));
  check("① 다시 읽기", await boot(), true);
  check("① 다시 읽은 첫 화면 = 폰의 마지막 타일(메인 PC 는 C)", await view(), ["htB", "hb2"]);
  await shot("1-reload-keeps.png");
  // 같은 배치가 다시 와도 끌려가지 않는다(기억 = 메인 PC 값)
  await push(snapshot({ tabs: TABS, active: { w1: "tC" } }));
  check("① 같은 거울 갱신에 끌려가지 않는다", await view(), ["htB", "hb2"]);
  // 메인 PC 가 탭을 바꾸면 따라간다(지금 규칙 그대로)
  await push(snapshot({ tabs: TABS, active: { w1: "tA" } }));
  check("① 다시 읽은 뒤 메인 PC 가 탭을 바꾸면 따라간다", await view(), ["htA", "ha1"]);
  check("① 따라간 것도 남는다", await lastView(), { tab: "k:A", tile: "k:ka1" });
  // 다른 워크스페이스의 타일 — 다시 읽어도 그 워크스페이스로
  const TABS2 = [...TABS, { id: "tD", key: "D", ws: "w2", root: leaf(fsPane("d1", "kd1")), focus: "d1" }];
  await push(snapshot({ tabs: TABS2, active: { w1: "tA", w2: "tD" } }));
  await ev(`(async () => { const t = await ${T}; t.pickTab('htD'); })()`);
  await sleep(300);
  check("① 폰이 다른 워크스페이스의 D 를 본다", await view(), ["htD", "hd1"]);
  check("① 다시 읽기(워크스페이스)", await boot(), true);
  check("① 다른 워크스페이스의 마지막 타일로", await view(), ["htD", "hd1"]);
  // 마지막 타일(B 탭째)이 닫혔다 — 다시 읽으면 메인 PC 를 따른다
  await ev(`(async () => { const t = await ${T}; t.pickTab('htB'); t.focusPane('htB', 'hb2'); })()`);
  await sleep(300);
  check("① 다시 B · b2", await view(), ["htB", "hb2"]);
  await setMirror(snapshot({ tabs: TABS2.filter((t) => t.id !== "tB"), active: { w1: "tC", w2: "tD" } }));
  check("① 다시 읽기(닫힘)", await boot(), true);
  check("① 마지막 타일이 사라졌으면 메인 PC 를 따른다", await view(), ["htC", "hc1"]);
  await shot("1-gone-follows.png");
  check("① 저장소가 막혀도 뜬다(첫 화면 = 메인 PC)", await ev(`(() => { try { localStorage.setItem('aynx.remote.lastView', '{bad'); return true; } catch { return false; } })()`), true);
  check("① 다시 읽기(망가진 값)", await boot(), true);
  check("① 망가진 값 = 메인 PC", await view(), ["htC", "hc1"]);
}

// ═════════════════════════════════════════════════════════════════════════
// ② 같은 탭에 타일 열기
// ═════════════════════════════════════════════════════════════════════════
const M = importApp("app/mobile-sheets");
const requests = () => ev(`JSON.stringify(window.__requests)`).then(JSON.parse);
const clearRequests = () => ev(`(window.__requests = [], 1)`);
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const closeOverlay = async () => {
  await ev(`(async () => (await ${M}).closeMobileOverlay())()`);
  await sleep(400);
};
const sheetState = () =>
  ev(`JSON.stringify({
    place: document.querySelector('[data-sheet-place]')?.dataset.sheetPlace ?? null,
    hereDisabled: document.querySelector('[data-place="here"]')?.disabled ?? null,
    note: !!document.querySelector('[data-sheet-note]'),
  })`).then(JSON.parse);
const leavesOf = (tabId) =>
  ev(`(async () => { const t = await ${T}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(tabId)}); if (!tab) return -1; const n = (x) => x.type === 'leaf' ? 1 : n(x.a) + n(x.b); return n(tab.root); })()`);

if (want(2)) {
  const base = [
    { id: "tA", key: "A", root: leaf(fsPane("a1", "ka1")), focus: "a1" },
    { id: "tB", key: "B", root: leaf(fsPane("b1", "kb1")), focus: "b1" },
    { id: "tD", key: "D", ws: "w2", root: leaf(fsPane("d1", "kd1")), focus: "d1" },
  ];
  await setMirror(snapshot({ tabs: base, active: { w1: "tB", w2: "tD" }, cold: ["w3"] }));
  await ev(`localStorage.removeItem('aynx.remote.lastView')`);
  check("② 폰이 선다", await boot(), true);
  check("② 폰이 B 를 본다", await view(), ["htB", "hb1"]);
  await clearRequests();
  // 위 띠 + → "지금 탭에"
  check("② 위 띠 + 를 누른다", await click(".mobile-bar .plus"), true);
  check("② 시트가 선다", await waitFor(`!!document.querySelector('[data-sheet-place]')`), true);
  check("② 위 띠 + = 지금 탭에(켜짐)", await sheetState(), { place: "here", hereDisabled: false, note: false });
  await sleep(300);
  await shot("2-sheet-here.png");
  check("② 셸을 고른다", await click('[data-launch="shell"]'), true);
  check("② 요청이 나간다", await waitFor(`window.__requests.length > 0`), true);
  const [req] = await requests();
  check("② openPane 요청(새 탭 요청이 아님) · 지금 탭 열쇠", [req?.op, req?.tab, req?.pane?.kind], ["openPane", "k:B", "local"]);
  check("② 요청은 하나", (await requests()).length, 1);
  check("② 시트가 닫힌다", await waitFor(`!document.querySelector('[data-sheet-place]')`, 3000), true);
  // 메인 PC 가 적용한 것처럼 — 그 탭에 자동 배치 · 포커스는 새 타일
  const opened = [
    base[0],
    { id: "tB", key: "B", root: split(fsPane("b1", "kb1"), shPane("n1", "kn1")), focus: "n1" },
    base[2],
  ];
  await push(snapshot({ tabs: opened, active: { w1: "tB", w2: "tD" }, cold: ["w3"] }));
  check("② 그 탭의 타일이 하나 는다", await leavesOf("htB"), 2);
  check("② 새 타일이 화면에 뜬다", await view(), ["htB", "hn1"]);
  check("② 위 띠 위치 칩 = 2/2", await ev(`document.querySelector('.mobile-bar .chip')?.getAttribute('aria-label') ?? ''`), "2 · 2/2");
  await sleep(300);
  await shot("2-after-open.png");

  // 고르기 화면 [+ 새 탭] → "새 탭에"
  await clearRequests();
  check("② 알약 → 고르기 화면", await click(".mobile-bar .pill"), true);
  check("② 고르기 화면이 선다", await waitFor(`!!document.querySelector('.picker .add')`), true);
  check("② [+ 새 탭]", await click(".picker .add"), true);
  check("② 시트가 선다(새 탭)", await waitFor(`!!document.querySelector('[data-sheet-place]')`), true);
  check("② 고르기 화면의 새 탭 = 새 탭에(지금 탭에도 고를 수 있음)", await sheetState(), { place: "new", hereDisabled: false, note: false });
  await sleep(300);
  await shot("2-sheet-new.png");
  check("② 파일을 고른다", await click('[data-launch="localfs"]'), true);
  check("② 요청이 나간다(새 탭)", await waitFor(`window.__requests.length > 0`), true);
  check("② 새 탭 요청", (await requests()).map((r) => r.op), ["newTab"]);

  // 다른 워크스페이스 칩 · cold 칩 → 지금 탭에 꺼짐
  await click(".mobile-bar .pill");
  await waitFor(`!!document.querySelector('.picker .add')`);
  check("② cold 칩", await click('[data-ws-chip="w3"]'), true);
  await sleep(200);
  check("② cold 워크스페이스는 [+ 새 탭] 이 꺼진다", await ev(`document.querySelector('.picker .add').disabled`), true);
  check("② 다른 워크스페이스 칩", await click('[data-ws-chip="w2"]'), true);
  await sleep(200);
  await click(".picker .add");
  check("② 시트(다른 워크스페이스)", await waitFor(`!!document.querySelector('[data-sheet-place]')`), true);
  check("② 다른 워크스페이스로 여는 시트 = 지금 탭에 꺼짐", await sheetState(), { place: "new", hereDisabled: true, note: false });
  check("② 꺼진 칸을 눌러도 그대로", (await click('[data-place="here"]'), await sheetState()).place, "new");
  await closeOverlay();

  // 메인 PC 가 다른 워크스페이스를 보는 중이어도 상주 워크스페이스면 지금 탭에 열 수 있다
  await push(snapshot({ tabs: opened, home: "w2", active: { w1: "tB", w2: "tD" }, cold: ["w3"] }));
  check("② 메인 PC 를 따라 w2 로", await view(), ["htD", "hd1"]);
  await ev(`(async () => { const t = await ${T}; t.pickTab('htB'); })()`);
  await sleep(300);
  check("② 폰은 w1 의 B 로 돌아온다(메인 PC 는 w2)", (await view())[0], "htB");
  await click(".mobile-bar .plus");
  check("② 시트(메인 PC 가 다른 워크스페이스)", await waitFor(`!!document.querySelector('[data-sheet-place]')`), true);
  check("② 메인 PC 가 다른 워크스페이스여도 상주 워크스페이스 = 지금 탭에 활성", await sheetState(), { place: "here", hereDisabled: false, note: false });
  await sleep(300);
  await shot("2-sheet-elsewhere.png");
  await closeOverlay();
}

// ═════════════════════════════════════════════════════════════════════════
// ③ 고르기 화면의 타일 ✕
// ═════════════════════════════════════════════════════════════════════════
const D = importApp("app/doc-dirty");
const dialog = () => ev(`(() => { const d = document.querySelector('[data-confirm-dialog]'); return d ? d.querySelector('.body')?.textContent ?? '' : null; })()`);
const answer = async (result) => {
  await click(`[data-confirm-choice="${result}"]`);
  await sleep(400);
};
const openPicker = async () => {
  await click(".mobile-bar .pill");
  return waitFor(`!!document.querySelector('.picker [data-tile-row]')`);
};
if (want(3)) {
  const TABS = [
    { id: "tA", key: "A", root: split(fsPane("a1", "ka1"), shPane("s1", "ks1")), focus: "a1" },
    { id: "tB", key: "B", root: leaf(fsPane("b1", "kb1")), focus: "b1" },
  ];
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tA" } }));
  await ev(`localStorage.removeItem('aynx.remote.lastView')`); // 앞 장면의 마지막 타일(B)이 씨앗이 되지 않게
  check("③ 폰이 선다", await boot(), true);
  await closeOverlay();
  check("③ 고르기 화면", await openPicker(), true);
  check(
    "③ 타일 줄마다 ✕(줄 단추와 형제)",
    await ev(`JSON.stringify([...document.querySelectorAll('.picker [data-tile-row]')].map((r) => [r.dataset.tileRow, !!r.querySelector(':scope > button.row'), r.querySelector(':scope > button.x')?.dataset.tileClose ?? null]))`).then(JSON.parse),
    [["ha1", true, "ha1"], ["hs1", true, "hs1"], ["hb1", true, "hb1"]],
  );
  const size = await ev(`(() => { const b = document.querySelector('[data-tile-close="ha1"]').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })()`);
  check("③ ✕ 누르는 자리 ≥ 44px", size[0] >= 44 && size[1] >= 44, true);
  // 고른 줄의 ✕ 대비(선택 면 위)
  await sleep(500); // 밀어 넣는 움직임(280ms)이 끝난 뒤
  const contrastOf = (sel) => ev(`(() => {
    const row = document.querySelector('${sel}');
    const x = row.querySelector('.x');
    const rgb = (s) => { const n = (s.match(/[\\d.]+/g) ?? []).slice(0, 3).map(Number); return s.startsWith('color(') ? n.map((c) => c * 255) : n; };
    const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const fg = rgb(getComputedStyle(x).color), bg = rgb(getComputedStyle(row.classList.contains('picked') ? row : row.closest('.group')).backgroundColor);
    const op = Number(getComputedStyle(x).opacity);
    const mix = fg.map((c, i) => c * op + bg[i] * (1 - op));
    const [a, b] = [lum(mix), lum(bg)].sort((p, q) => q - p);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  })()`);
  const contrast = await contrastOf(".picker .tile-row.picked");
  console.log(`info 고른 줄 ✕ 대비 ${contrast}:1 · 고르지 않은 줄 ✕ 대비 ${await contrastOf(".picker .tile-row:not(.picked)")}:1(묶음 면 기준)`);
  check("③ 고른 줄 ✕ 대비 ≥ 3:1", contrast >= 3, true);
  await shot("3-picker-x.png");

  // 줄을 누르면 고르기만(✕ 와 겹치지 않음)
  await clearRequests();
  check("③ 세션 타일 줄을 누른다", await click('[data-tile-row="hs1"] > button.row'), true);
  check("③ 고르기 화면이 닫힌다", await waitFor(`!document.querySelector('.picker')`, 3000), true);
  check("③ 줄 = 고르기만(요청 없음 · 확인 없음)", [await view(), (await requests()).length, await dialog()], [["htA", "hs1"], 0, null]);

  // 세션 없는 타일 ✕ — 묻지 않고 closeTile
  await openPicker();
  await clearRequests();
  await click('[data-tile-close="ha1"]');
  check("③ 파일 타일 ✕ = closeTile 요청", await waitFor(`window.__requests.length > 0`, 3000), true);
  check("③ 요청 = closeTile · 메인 PC 열쇠 · 확인 없음", [(await requests()).map((r) => [r.op, r.tile]), await dialog()], [[["closeTile", "k:ka1"]], null]);
  check("③ ✕ 뒤에도 고르기 화면은 그대로", await ev(`!!document.querySelector('.picker')`), true);

  // 쉬는 셸 타일 ✕ — 묻지 않고 closeTile(스텁은 거울을 바꾸지 않아 줄이 남는다)
  const shellStatus = (s) => ev(`(async () => (await ${T}).noteStatus('htA', 'hs1', ${JSON.stringify(s)}))()`);
  const workingBody = () => ev(`${importApp("i18n/i18n.svelte")}.then((m) => m.t('pane.closeWorking.body'))`);
  await clearRequests();
  await click('[data-tile-close="hs1"]');
  check("③ 쉬는 셸 타일 ✕ = 확인 없이 closeTile", [await waitFor(`window.__requests.some((r) => r.op === 'closeTile' && r.tile === 'k:ks1')`, 3000), await dialog()], [true, null]);

  // 명령이 도는 셸 타일 ✕ — 확인 상자
  await shellStatus("running");
  await clearRequests();
  await click('[data-tile-close="hs1"]');
  check("③ 실행 중인 셸 타일 ✕ = 확인 상자", await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000), true);
  check("③ 일하는 타일 문구", (await dialog()).startsWith(await workingBody()), true);
  await sleep(300);
  await shot("3-confirm-session.png");
  await answer("Cancel");
  check("③ 취소 = 요청 없음", (await requests()).length, 0);
  await click('[data-tile-close="hs1"]');
  await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
  await answer("Ok");
  check("③ 확인 = closeTile", await waitFor(`window.__requests.some((r) => r.op === 'closeTile' && r.tile === 'k:ks1')`, 3000), true);
  await shellStatus("ok");

  // 턴이 도는 AI 타일 ✕ — 확인 상자 · 턴이 끝나면 셸에게 CLI 가 도는 명령이어도 묻지 않는다
  await ev(fakeAgentSignal({ stream: "s-ks1", event: "start", cli: "claude" }));
  await sleep(300);
  await clearRequests();
  await click('[data-tile-close="hs1"]');
  check("③ 턴이 도는 AI 타일 ✕ = 확인 상자", await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000), true);
  check("③ AI 타일도 같은 문구", (await dialog()).startsWith(await workingBody()), true);
  await answer("Cancel");
  check("③ 취소 = 요청 없음", (await requests()).length, 0);
  await ev(fakeAgentSignal({ stream: "s-ks1", event: "stop", cli: "claude" }));
  await shellStatus("running");
  await sleep(300);
  await clearRequests();
  await click('[data-tile-close="hs1"]');
  check("③ 턴이 끝난 AI 타일 ✕ = 셸 상태와 관계없이 확인 없이 closeTile", [await waitFor(`window.__requests.some((r) => r.op === 'closeTile' && r.tile === 'k:ks1')`, 3000), await dialog()], [true, null]);

  // 원격 창 자신의 저장 안 한 문서 — 데스크톱 닫기와 같은 물음
  await clearRequests();
  await ev(`(async () => (await ${D}).setDocDirty('hb1', true))()`);
  await click('[data-tile-close="hb1"]');
  check("③ 저장 안 한 문서 ✕ = 확인 상자", await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000), true);
  check("③ 저장 안 한 문서 문구", (await dialog()).startsWith(await ev(`${importApp("i18n/i18n.svelte")}.then((m) => m.t('app.unsaved.confirm', { count: 1 }))`)), true);
  await sleep(300);
  await shot("3-confirm-unsaved.png");
  await answer("Cancel");
  check("③ 취소 = 요청 없음", (await requests()).length, 0);
  await click('[data-tile-close="hb1"]');
  await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
  await answer("No"); // 버리고 닫기
  check("③ 버리고 닫기 = closeTile", await waitFor(`window.__requests.some((r) => r.op === 'closeTile' && r.tile === 'k:kb1')`, 3000), true);
  check("③ 일하는 타일 물음은 없다(파일 타일)", await dialog(), null);
  // 탭 ✕(closeTabs)도 같은 물음 — 위에서 hs1 의 셸 상태를 running 으로 두었지만 AI 가 살아 있어 쉬는 중이다 · AI 가 걷히면 셸 상태로 본다
  await clearRequests();
  await click(`.picker .group-head .round.small`);
  check("③ 탭 ✕ — 쉬는 탭은 묻지 않고 closeTabs", [await waitFor(`window.__requests.some((r) => r.op === 'closeTabs')`, 3000), await dialog()], [true, null]);
  await ev(fakeAgentSignal({ stream: "s-ks1", event: "session-end", cli: "claude" }));
  await sleep(300);
  await clearRequests();
  await click(`.picker .group-head .round.small`);
  check("③ 탭 ✕ — 그 탭에 실행 중인 셸이 있으면 묻는다", await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000), true);
  await answer("Cancel");
  check("③ 취소 = 요청 없음", (await requests()).length, 0);
  await shellStatus("ok");
  await ev(`(async () => (await ${D}).setDocDirty('hb1', false))()`);
  await closeOverlay();
}

// ═════════════════════════════════════════════════════════════════════════
// ④ 좌우로 밀어 같은 탭의 옆 타일로
// ═════════════════════════════════════════════════════════════════════════
if (want(4)) {
  const three = {
    type: "split", dir: "row", ratio: 0.5, a: leaf(fsPane("b1", "kb1")),
    b: { type: "split", dir: "col", ratio: 0.5, a: leaf(fsPane("b2", "kb2")), b: leaf(fsPane("b3", "kb3")) },
  };
  const TABS = [
    { id: "tA", key: "A", root: leaf(fsPane("a1", "ka1")), focus: "a1" },
    { id: "tB", key: "B", root: three, focus: "b1" },
  ];
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tB" } }));
  await ev(`localStorage.removeItem('aynx.remote.lastView')`);
  check("④ 폰이 선다", await boot(), true);
  check("④ 처음은 B · b1", await view(), ["htB", "hb1"]);

  const touch = (type, x, y) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const pull = async (x0, x1, y, y1 = y) => {
    await touch("touchStart", x0, y);
    for (let i = 1; i <= 8; i++) {
      await touch("touchMove", x0 + ((x1 - x0) * i) / 8, y + ((y1 - y) * i) / 8);
      await sleep(16);
    }
  };
  /** `hold` — 튕기기로 읽히지 않게 멈췄다 뗀다 */
  const swipe = async (x0, x1, y, { hold = 0, y1 = y } = {}) => {
    await pull(x0, x1, y, y1);
    if (hold) await sleep(hold);
    await touch("touchEnd");
    await sleep(420);
  };
  /** 알약이 가리키는 타일 — 점 줄에서 몇 번째인가 */
  const chip = () => ev(`[...document.querySelectorAll('.mobile-bar .tdot')].findIndex((d) => d.classList.contains('current')) + 1`);
  const shown = () => ev(`JSON.stringify([...document.querySelectorAll('.pane-box')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.dataset.pane).sort())`).then(JSON.parse);
  const leftovers = () => ev(`[...document.querySelectorAll('.pane-box')].filter((b) => b.style.translate !== '').length`);
  const Y = 420;

  await pull(330, 90, Y);
  check("④ 미는 동안 두 타일이 함께 보인다", await shown(), ["hb1", "hb2"]);
  check("④ 들어오는 타일은 나가는 타일 오른쪽에 붙어 있다", await ev(`(() => {
    const r = (id) => document.querySelector('[data-pane="' + id + '"]').getBoundingClientRect();
    return Math.round(r('hb2').left - r('hb1').right) === 10 && r('hb1').left < -150 && Math.round(r('hb2').width) === innerWidth;
  })()`), true);
  check("④ 절반을 넘으면 알약이 들어오는 타일을 가리킨다", await chip(), 2);
  check("④ 떼기 전에는 고름이 그대로", await view(), ["htB", "hb1"]);
  await shot("4-dragging.png");
  await touch("touchEnd");
  await sleep(420);
  check("④ 왼쪽으로 밀면 다음 타일", [await view(), await shown(), await leftovers()], [["htB", "hb2"], ["hb2"], 0]);
  check("④ 넘겨도 입력 칸에 포커스가 가지 않는다", await ev(`document.activeElement?.matches('input, textarea') ?? false`), false);
  await swipe(60, 300, Y);
  check("④ 오른쪽으로 밀면 이전 타일", await view(), ["htB", "hb1"]);

  // 탭의 끝 — 옆 탭의 가까운 쪽 타일로 이어진다
  const crossing = () => ev(`document.querySelector('.mobile-bar .chip').classList.contains('cross')`);
  const tabNo = () => ev(`document.querySelector('.mobile-bar .chip').textContent.trim().slice(0, 1)`);
  await pull(60, 330, Y);
  check("④ 첫 타일에서 이전 쪽으로 밀면 앞 탭의 타일이 들어온다", await shown(), ["ha1", "hb1"]);
  check("④ 탭이 바뀌는 중 = 앞 탭 번호 · 강조", [await tabNo(), await crossing()], ["1", true]);
  await shot("4-crossing-tab.png");
  await touch("touchEnd");
  await sleep(420);
  check("④ 떼면 앞 탭", [await view(), await shown(), await leftovers()], [["htA", "ha1"], ["ha1"], 0]);
  check("④ 넘어온 직후에는 번호가 강조된 채", await crossing(), true);
  await sleep(600);
  check("④ 잠시 뒤 강조가 걷힌다", await crossing(), false);
  await swipe(60, 300, Y);
  check("④ 첫 탭의 첫 타일에서는 되돌아온다", [await view(), await shown(), await leftovers()], [["htA", "ha1"], ["ha1"], 0]);
  // 그 탭에서 마지막으로 본 타일이 아니라 가까운 쪽 끝이다
  await ev(`(async () => { const t = await ${T}; t.focusPane('htB', 'hb3'); })()`);
  await swipe(330, 90, Y);
  check("④ 타일이 하나인 탭에서 다음 탭의 첫 타일로", [await view(), await shown(), await leftovers()], [["htB", "hb1"], ["hb1"], 0]);
  await swipe(300, 230, Y, { hold: 200 });
  check("④ 조금 밀고 멈췄다 떼면 되돌아온다", [await view(), await shown(), await leftovers()], [["htB", "hb1"], ["hb1"], 0]);
  await swipe(200, 180, Y, { y1: Y - 200 });
  check("④ 세로로 밀면 넘어가지 않는다", await view(), ["htB", "hb1"]);
  await swipe(385, 120, Y);
  check("④ 화면 가장자리에서 시작하면 넘어가지 않는다", await view(), ["htB", "hb1"]);

  // 가로로 더 볼 것이 남은 상자가 먼저 — 끝에 닿은 뒤 다시 밀면 넘어간다
  await ev(`(() => {
    const d = document.createElement('div');
    d.id = 'h-wide';
    d.style.cssText = 'position:absolute;inset:200px 0 200px 0;overflow-x:auto;z-index:9;background:#234';
    d.innerHTML = '<div style="width:560px;height:100%"></div>';
    document.querySelector('[data-pane="hb1"] .pane-body').append(d);
  })()`);
  const left = () => ev(`Math.round(document.getElementById('h-wide').scrollLeft)`);
  await swipe(330, 60, Y, { hold: 120 });
  check("④ 넓은 내용이 먼저 움직인다", [await view(), (await left()) > 100], [["htB", "hb1"], true]);
  await ev(`document.getElementById('h-wide').scrollLeft = 9999`);
  await sleep(100);
  await swipe(330, 90, Y);
  check("④ 끝에서 다시 밀면 넘어간다", await view(), ["htB", "hb2"]);
  await ev(`document.getElementById('h-wide').remove()`);

  // 알약 — 본문과 상관없이 넘어가고 고르기 화면은 열리지 않는다 · 누르기는 그대로
  await swipe(200, 60, 26);
  check("④ 알약을 밀면 넘어간다", [await view(), await ev(`!!document.querySelector('.picker')`)], [["htB", "hb3"], false]);
  await swipe(300, 90, Y);
  check("④ 마지막 탭의 끝에서는 되돌아온다", await view(), ["htB", "hb3"]);
  await touch("touchStart", 80, 26);
  await touch("touchEnd");
  check("④ 알약 누르기는 고르기 화면", await waitFor(`!!document.querySelector('.picker')`, 3000), true);
  await ev(`(async () => (await ${M}).closeMobileOverlay())()`);
  await sleep(400);

  // 터미널로 넘겨도 입력 칸 · xterm 이 포커스를 잡지 않는다(잡으면 폰 키보드가 올라온다)
  const TERMS = [{ id: "tS", key: "S", root: split(shPane("s1", "ks1"), shPane("s2", "ks2")), focus: "s1" }];
  const typing = () => ev(`document.activeElement?.matches('input, textarea') ?? false`);
  await push(snapshot({ tabs: [...TABS, ...TERMS], active: { w1: "tS" } }));
  await sleep(500);
  await ev(`document.activeElement?.blur()`);
  await swipe(60, 300, Y);
  check("④ 터미널 탭에서 이전 쪽으로 밀면 앞 탭의 마지막 타일", await view(), ["htB", "hb3"]);
  await swipe(330, 90, Y);
  await sleep(300);
  check("④ 다음 탭의 터미널로 넘겨도 키보드가 없다", [await view(), await typing()], [["htS", "hs1"], false]);
  await swipe(330, 270, Y, { hold: 200 });
  await sleep(300);
  check("④ 밀다 말아도 포커스가 없다", [await view(), await typing()], [["htS", "hs1"], false]);
  await swipe(330, 90, Y);
  await sleep(300);
  check("④ 터미널로 넘겨도 키보드가 올라올 자리에 포커스가 없다", [await view(), await typing()], [["htS", "hs2"], false]);
  await ev(`document.querySelector('form input.field')?.focus()`);
  check("④ 입력 칸에 치던 중", await typing(), true);
  await swipe(60, 300, Y);
  await sleep(300);
  check("④ 치던 중이면 넘겨도 입력 칸에 그대로", [await view(), await typing()], [["htS", "hs1"], true]);
  await ev(`document.activeElement?.blur()`);
  // 밀기 말고 다른 길 — 고르기 화면의 줄 · 탭 바꾸기 · 앱이 타일로 데려가는 길(알림 · 세션 시트)
  await touch("touchStart", 80, 26);
  await touch("touchEnd");
  await waitFor(`!!document.querySelector('.picker')`, 3000);
  await sleep(500);
  const row = JSON.parse(await ev(`(() => { const b = document.querySelector('.picker [data-tile-row="hs2"] .row'); if (!b) return 'null'; const r = b.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
  await touch("touchStart", ...(row ?? [0, 0]));
  await touch("touchEnd");
  await sleep(700);
  check("④ 고르기 화면에서 터미널을 골라도 키보드가 없다", [await view(), await typing()], [["htS", "hs2"], false]);
  await ev(`(async () => { const t = await ${T}; t.pickTab('htB'); })()`);
  await sleep(400);
  await ev(`(async () => { const t = await ${T}; t.focusTile('htS', 'hs1'); })()`);
  await sleep(700);
  check("④ 앱이 터미널로 데려가도 키보드가 없다", [await view(), await typing()], [["htS", "hs1"], false]);
  await ev(`document.querySelector('[data-pane="hs1"] textarea.xterm-helper-textarea')?.focus()`);
  await sleep(200);
  check("④ 터미널을 누르면(xterm 이 포커스를 잡으면) 입력 칸으로 간다", await typing(), true);
  await ev(`document.activeElement?.blur()`);
  await push(snapshot({ tabs: TABS, active: { w1: "tB" } }));

  // 미는 도중 메인 PC 가 다른 탭으로 갔다
  await pull(60, 200, Y);
  await push(snapshot({ tabs: TABS, active: { w1: "tA" } }));
  check("④ 미는 도중 보던 타일이 바뀌면 걷는다", [await view(), await shown(), await leftovers()], [["htA", "ha1"], ["ha1"], 0]);
  await touch("touchEnd");
  await sleep(420);
  check("④ 떼어도 그대로", await view(), ["htA", "ha1"]);
  check("④ 메인 PC 에 요청을 보내지 않는다", (await requests()).length, 0);
}

// ═════════════════════════════════════════════════════════════════════════
// ⑤ 이미지 타일 — 두 손가락 확대 · 축소
// ═════════════════════════════════════════════════════════════════════════
if (want(5)) {
  const picPane = { id: "p1", kind: "image", tileKey: "kp1", path: "C:\\h\\pic.svg" };
  const TABS = [{ id: "tP", key: "P", root: split(picPane, fsPane("f1", "kf1")), focus: "p1" }];
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tP" } }));
  await ev(`localStorage.removeItem('aynx.remote.lastView')`);
  check("⑤ 폰이 선다", await boot(), true);
  check("⑤ 그림이 선다", await waitFor(`(document.querySelector('.stage .pic')?.getBoundingClientRect().width ?? 0) > 50`, 6000), true);

  const points = (type, ...pts) => send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  /** 그림의 화면 자리 — [왼쪽, 위, 폭] */
  const pic = () => ev(`(() => { const r = document.querySelector('.stage .pic').getBoundingClientRect(); return JSON.stringify([r.left, r.top, r.width]); })()`).then(JSON.parse);
  const pct = () => ev(`document.querySelector('[data-image-zoom] .pct-txt > span')?.textContent ?? ''`);
  /** 두 손가락을 가운데 `at` 에서 거리 d0 → d1 로 — 놓지 않는다 */
  const pinchTo = async (at, d0, d1) => {
    const two = (d) => [[at[0] - d / 2, at[1]], [at[0] + d / 2, at[1]]];
    await points("touchStart", two(d0)[0]);
    await points("touchStart", ...two(d0));
    for (let i = 1; i <= 8; i++) {
      await points("touchMove", ...two(d0 + ((d1 - d0) * i) / 8));
      await sleep(16);
    }
    await sleep(60);
    return two(d1);
  };
  await ev(`window.__touchIds = []; addEventListener('pointerdown', (e) => window.__touchIds.push(e.pointerId), true); 0`);
  const before = await pic();
  const at = [150, before[1] + 100];
  const spot = (p) => (at[0] - p[0]) / p[2];
  await shot("5-fit.png");
  const held = await pinchTo(at, 80, 240);
  const big = await pic();
  check("⑤ 벌린 만큼 커진다(세 배)", Math.round((big[2] / before[2]) * 10) / 10, 3);
  check("⑤ 손가락 가운데의 그림 자리가 그대로다", Math.abs(spot(big) - spot(before)) < 0.01, true);
  check("⑤ 배율 글자가 따라온다", parseInt(await pct(), 10), Math.round((big[2] / 1600) * 100));
  await shot("5-zoomed.png");
  // 한 손가락을 떼면 남은 손가락으로 이어서 끈다 — 튀지 않는다
  // CDP 는 손가락 하나만 떼지 못한다 — 둘째 손가락의 `pointerup` 만 직접 보낸다
  await ev(`document.querySelector('.stage').dispatchEvent(new PointerEvent('pointerup', { pointerId: window.__touchIds.at(-1), pointerType: 'touch', clientX: ${held[1][0]}, clientY: ${held[1][1]}, bubbles: true }))`);
  await sleep(60);
  check("⑤ 한 손가락을 떼도 튀지 않는다", (await pic()).map(Math.round), big.map(Math.round));
  for (const dx of [10, 20, 30]) await points("touchMove", [held[0][0] - dx, held[0][1]], held[1]);
  await sleep(60);
  check("⑤ 남은 손가락으로 끈다", Math.round((await pic())[0] - big[0]), -30);
  await points("touchEnd");
  await sleep(200);
  check("⑤ 벌리고 끌어도 타일은 넘어가지 않는다", await view(), ["htP", "hp1"]);
  await pinchTo(at, 260, 30);
  const small = await pic();
  check("⑤ 오므리면 맞춤까지만 작아진다", small.map(Math.round), before.map(Math.round));
  await points("touchEnd");
  await sleep(200);
  const swipeBody = async (x0, x1) => {
    await points("touchStart", [x0, at[1]]);
    for (let i = 1; i <= 8; i++) {
      await points("touchMove", [x0 + ((x1 - x0) * i) / 8, at[1]]);
      await sleep(16);
    }
    await points("touchEnd");
    await sleep(420);
  };
  check("⑤ 맞춤 보기로 돌아온다", [(await pic()).map(Math.round), await ev(`!!document.querySelector('[data-image-minimap]')`)], [before.map(Math.round), false]);
  check("⑤ 여기까지 진동 없음", await ev(`window.__buzz.length`), 0);
  await swipeBody(330, 60);
  check("⑤ 맞춤이면 본문을 밀어 다음 타일 · 진동 한 번", [await view(), await ev(`window.__buzz.length`)], [["htP", "hf1"], 1]);
  await ev(`(async () => { const t = await ${T}; t.focusPane('htP', 'hp1'); })()`);
  await sleep(300);
  await swipeBody(60, 330);
  check("⑤ 옆 타일이 없으면 되돌아온다 · 진동 없음", [await view(), await ev(`window.__buzz.length`)], [["htP", "hp1"], 1]);
  await pinchTo(at, 80, 240);
  await points("touchEnd");
  await sleep(200);
  await swipeBody(330, 60);
  check("⑤ 키워 둔 그림은 끌기가 먼저", await view(), ["htP", "hp1"]);
}

// ═════════════════════════════════════════════════════════════════════════
// ⑥ 키 띠는 터미널에서만 · 열기 시트 끌어내려 닫기
// ═════════════════════════════════════════════════════════════════════════
if (want(6)) {
  const TABS = [{ id: "tK", key: "K", root: split(fsPane("k1", "kk1"), shPane("k2", "kk2")), focus: "k1" }];
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tK" } }));
  await ev(`localStorage.removeItem('aynx.remote.lastView')`);
  check("⑥ 폰이 선다", await boot(), true);
  const strip = () => ev(`getComputedStyle(document.querySelector('.mobile-keys')).display !== 'none'`);
  const bottom = () => ev(`Math.round(innerHeight - document.querySelector('.pane-box:not(.hidden)').getBoundingClientRect().bottom)`);
  check("⑥ 파일 타일 = 띠 없음 · 타일이 화면 아래까지", [await strip(), await bottom()], [false, 0]);
  await shot("6-files-full.png");
  await ev(`(async () => { const t = await ${T}; t.focusPane('htK', 'hk2'); })()`);
  await sleep(300);
  check("⑥ 터미널 = 띠가 선다", [await strip(), (await bottom()) > 60], [true, true]);

  const touch = (type, x, y) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const pullTo = async (y0, y1, hold = 0) => {
    await touch("touchStart", 200, y0);
    for (let i = 1; i <= 8; i++) {
      await touch("touchMove", 200, y0 + ((y1 - y0) * i) / 8);
      await sleep(16);
    }
    if (hold) await sleep(hold);
  };
  const top = () => ev(`Math.round(document.querySelector('.sheet')?.getBoundingClientRect().top ?? -1)`);
  const openSheet = async () => {
    await ev(`(async () => (await ${M}).openMobileSheet(undefined, "here"))()`);
    await sleep(500);
    return top();
  };
  const at = await openSheet();
  await pullTo(at + 12, at + 92, 150);
  check("⑥ 시트가 손가락을 따라온다", (await top()) - at > 50, true);
  await shot("6-sheet-pulled.png");
  await touch("touchEnd");
  await sleep(400);
  check("⑥ 조금 끌고 떼면 제자리", await top(), at);
  await pullTo(at + 12, at + 400, 150);
  await touch("touchEnd");
  await sleep(500);
  check("⑥ 많이 끌어내리면 닫힌다", await ev(`!!document.querySelector('.sheet')`), false);
  await openSheet();
  await ev(`document.querySelector('.sheet').style.maxHeight = '360px'`);
  await sleep(150);
  await ev(`document.querySelector('.sheet .body').scrollTop = 120`);
  const low = await top();
  await pullTo(low + 200, low + 290, 150);
  check("⑥ 목록이 내려가 있으면 목록이 먼저 움직인다", [await top(), (await ev(`document.querySelector('.sheet .body').scrollTop`)) < 120], [low, true]);
  await touch("touchEnd");
  await ev(`(async () => (await ${M}).closeMobileOverlay())()`);
  await sleep(400);
}

// ═════════════════════════════════════════════════════════════════════════
// ⑦ 위 띠 위치 칩 — 타일마다 점 · 기다리는 타일의 색
// ═════════════════════════════════════════════════════════════════════════
if (want(7)) {
  const three = { type: "split", dir: "row", ratio: 0.5, a: leaf(shPane("w1", "kw1")), b: split(shPane("w2", "kw2"), shPane("w3", "kw3")) };
  const many = (n) => (n === 1 ? leaf(fsPane("m1", "km1")) : { type: "split", dir: "row", ratio: 0.5, a: leaf(fsPane("m" + n, "km" + n)), b: many(n - 1) });
  const TABS = [
    { id: "tW", key: "W", root: three, focus: "w1" },
    { id: "tX", key: "X", root: leaf(shPane("x1", "kx1")), focus: "x1" },
    { id: "tM", key: "M", root: many(6), focus: "m6" },
  ];
  /** 거울의 보이는 모습(`views`)에 AI 상태를 싣는다 */
  const withAgents = (agents, active = "tW") => ({
    ...snapshot({ tabs: TABS, active: { w1: active } }),
    views: Object.fromEntries(Object.entries(agents).map(([id, agent]) => [id, { ai: "claude", agent }])),
  });
  await setMirror(withAgents({}));
  await ev(`localStorage.removeItem('aynx.remote.lastView')`);
  check("⑦ 폰이 선다", await boot(), true);
  const marks = () => ev(`(() => { const c = document.querySelector('.mobile-bar .chip'); return JSON.stringify([
    [...c.querySelectorAll('.tdot')].map((d) => d.classList.contains('current') ? 'on' : d.dataset.tileDot), c.querySelector('.elsewhere')?.dataset.elsewhere ?? null]); })()`).then(JSON.parse);
  check("⑦ 타일 셋 = 점 셋 · 첫째가 지금", await marks(), [["on", "", ""], null]);
  await push(withAgents({ w2: "running", w3: "permission" }));
  check("⑦ 셋째가 권한 대기 · 도는 중은 색 없음", await marks(), [["on", "", "permission"], null]);
  check("⑦ 이름에 낱말로 싣는다", await ev(`/3.*권한 대기/.test(document.querySelector('.mobile-bar .chip').getAttribute('aria-label'))`), true);
  await shot("7-dots-permission.png");
  await push(withAgents({ w2: "finished", x1: "permission" }));
  check("⑦ 둘째 완료 · 다른 탭의 권한 대기는 모서리", await marks(), [["on", "finished", ""], "permission"]);
  await shot("7-dots-elsewhere.png");
  await ev(`(async () => { const t = await ${T}; t.focusPane('htW', 'hw2'); })()`);
  await sleep(300);
  check("⑦ 그 타일을 보면 색이 없다", (await marks())[0], ["", "on", ""]);
  await push(withAgents({ m1: "finished" }, "tM"));
  check("⑦ 타일 여섯 = 숫자 + 모서리 점", [await marks(), await ev(`document.querySelector('.mobile-bar .chip').textContent.trim()`)], [[[], "finished"], "3 · 1/6"]);
}

// ═════════════════════════════════════════════════════════════════════════
// ⑧ 두 손가락 글자 크기 — 터미널(이 기기 값) · 문서(그 타일의 배율)
// ═════════════════════════════════════════════════════════════════════════
if (want(8)) {
  const docPane = { id: "n1", kind: "doc", tileKey: "kn1", path: "C:\\h\\note.md" };
  const TABS = [{ id: "tN", key: "N", root: split(docPane, shPane("n2", "kn2")), focus: "n1" }];
  await setMirror(snapshot({ tabs: TABS, active: { w1: "tN" } }));
  await ev(`localStorage.removeItem('aynx.remote.lastView'); localStorage.removeItem('aynx.remote.fontSize')`);
  check("⑧ 폰이 선다", await boot(), true);
  check("⑧ 문서가 선다", await waitFor(`/첫 줄/.test(document.querySelector('.pane-box:not(.hidden) .body.md')?.textContent ?? '')`, 6000), true);
  const points = (type, ...pts) => send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const pinch = async (y, d0, d1) => {
    const two = (d) => [[195 - d / 2, y], [195 + d / 2, y]];
    await points("touchStart", two(d0)[0]);
    await points("touchStart", ...two(d0));
    for (let i = 1; i <= 10; i++) {
      await points("touchMove", ...two(d0 + ((d1 - d0) * i) / 10));
      await sleep(16);
    }
    await points("touchEnd");
    await sleep(300);
  };
  const docSize = () => ev(`parseFloat(getComputedStyle(document.querySelector('.pane-box:not(.hidden) .body.md p')).fontSize)`);
  const doc0 = await docSize();
  await pinch(300, 100, 108);
  check("⑧ 문서 — 거리가 거의 그대로면 크기도 그대로", await docSize(), doc0);
  await pinch(300, 100, 180);
  const doc1 = await docSize();
  check("⑧ 문서 — 벌리면 커진다", doc1 > doc0 * 1.2, true);
  await shot("8-doc-big.png");
  await pinch(300, 240, 60);
  check("⑧ 문서 — 오므리면 작아진다", (await docSize()) < doc1 * 0.7, true);
  check("⑧ 문서 — 화면 전체가 확대되지 않는다", await ev(`visualViewport.scale`), 1);
  check("⑧ 문서 — 메인 PC 에 요청을 보내지 않는다 · 타일은 그대로", [await ev(`window.__requests.length`), await view()], [0, ["htN", "hn1"]]);
  await ev(`(async () => { const t = await ${T}; t.focusPane('htN', 'hn2'); })()`);
  await sleep(500);
  const font = () => ev(`(async () => (await import('/src/lib/app/mobile.svelte.ts')).terminalFontSize())()`);
  const f0 = await font();
  await pinch(300, 100, 160);
  const f1 = await font();
  check("⑧ 터미널 — 벌리면 커지고 이 기기에 남는다", [f1 > f0, await ev(`localStorage.getItem('aynx.remote.fontSize')`)], [true, String(f1)]);
  await pinch(300, 300, 30);
  check("⑧ 터미널 — 오므려도 가장 작은 크기까지", await font(), 8);
  check("⑧ 터미널 — 화면 전체가 확대되지 않는다 · 타일은 그대로", [await ev(`visualViewport.scale`), await view()], [1, ["htN", "hn2"]]);
  await ev(`localStorage.removeItem('aynx.remote.fontSize')`);
}

check("콘솔 오류 · 예외 0", errors, []);
console.log(`${bad === 0 ? "ok" : "FAIL"} — 실패 ${bad}`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
