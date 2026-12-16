// 헤드리스 검증 — **원격 창의 하단 독 즐겨찾기가 메인 PC 목록을 따른다**.
//
// 원격 창 흉내(`__AYNX_REMOTE__`) — 목록은 스텁 `mirror_get` · 이벤트 `mirror-layout` 으로 진짜 받기 길을 지난다. 끝에 메인 PC 창 흉내로 올리기(`mirror_publish`)를 본다.
// 독은 고정(핀)으로 띄운다 — 호버 감지는 `floating-dock-harness.mjs` 가 본다.
//
//   node scripts/dev/run-harness.mjs dock-favorites-mirror-harness.mjs <outdir> --size 1280x860
//     → <outdir>/dock-favorites-remote.png
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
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
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded: ${file}'); return await import(e); })()`;

const HOST = { kind: "host", alias: "dev-01" };
const PROJECT = { kind: "project", id: "P1" };
/** 원격의 호스트 목록에 없는 별칭 — 그릴 때만 빠진다 */
const GHOST = { kind: "host", alias: "ghost" };
const snapshot = (favorites) => ({
  v: 2,
  source: "home",
  workspace: { id: "default", name: "기본" },
  workspaces: [{ id: "default", name: "기본", activeTabId: "h-tab" }],
  activeTabId: "h-tab",
  tabs: [
    {
      id: "h-tab",
      workspaceId: "default",
      tabKey: "k-tab",
      title: "새 탭",
      root: { type: "leaf", pane: { id: "h-start", kind: "start", tileKey: "k-start" } },
      focus: "h-start",
    },
  ],
  ...(favorites === undefined ? {} : { favorites }),
});

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  try { localStorage.setItem('aynx:floating-dock-pinned', '1'); } catch {}
  const home = sessionStorage.getItem('h.home') === '1';
  if (!home) window.__AYNX_REMOTE__ = true;
  const label = home ? 'main' : 'remote-h-1';
  const cbs = new Map(); let n = 0; window.__calls = [];
  const evts = new Map();
  const HOSTS = [{ name: 'dev-01', host_name: '10.0.0.2', user: 'root', port: 22, identity_file: null, proxy_jump: null, meta: { tags: [], forwards: [], icon: null } }];
  const PROJECTS = [{ id: 'P1', name: 'aynx', host: null, path: 'C:\\\\src\\\\proj', shell: null, command: '', tmux: false, worktreeDir: null }];
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: HOSTS, warnings: [] }, projects_list: PROJECTS,
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    list_ai_clis: [], list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_room_listen: null, side_chat_room_list: { rooms: [] }, side_chat_personas_list: [],
    agent_states_snapshot: [], mirror_publish: null, mirror_request: null, mirror_request_inbox: null, theme_profiles_edit: '{}',
  };
  window.__emit = (name, payload) => { for (const h of evts.get(name) ?? []) cbs.get(h)?.({ event: name, id: 0, payload }); };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'load_settings') return Promise.resolve({ app: { status_bar: 'bottom' }, automation: { auto_approve: false } });
      if (cmd === 'mirror_get') return Promise.resolve(JSON.parse(sessionStorage.getItem('h.mirror') ?? 'null'));
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') { evts.set(args.event, (evts.get(args.event) ?? []).filter((x) => x !== args.eventId)); return Promise.resolve(); }
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
`,
});

const F = importApp("favorites.svelte.ts");

const boot = async () => {
  // 옛 문서의 독을 새 문서로 잘못 보지 않게 표식을 남긴다
  await ev(`window.__stale = true`);
  await send("Page.reload", { ignoreCache: true });
  const ok = await waitFor(`!window.__stale && !!document.querySelector('[data-floating-status-dock]') && !!document.querySelector('[data-launcher]')`, 25000);
  await sleep(800);
  return ok;
};
const setMirror = (v) => ev(`sessionStorage.setItem('h.mirror', ${JSON.stringify(JSON.stringify(v))})`);
const emitLayout = async (v) => {
  await ev(`window.__emit('mirror-layout', ${JSON.stringify(v)})`);
  await sleep(350);
};
/** 그려진 칸 — 왼쪽에서 오른쪽 */
const cells = () => ev(`JSON.stringify([...document.querySelectorAll('[data-dock-fav]')].map((e) => e.dataset.dockFav))`).then(JSON.parse);
const waitCells = (want) => waitFor(`JSON.stringify([...document.querySelectorAll('[data-dock-fav]')].map((e) => e.dataset.dockFav)) === ${JSON.stringify(JSON.stringify(want))}`);
const stored = () => ev(`localStorage.getItem('aynx:favorites')`).then((s) => JSON.parse(s ?? "null"));
const memory = () => ev(`(async () => JSON.stringify((await ${F}).favorites()))()`).then(JSON.parse);
const rightClick = (selector) =>
  ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const r = el.getBoundingClientRect();
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 4, clientY: r.top + 4 });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  })()`);
const menus = () => ev(`document.querySelectorAll('[data-dock-fav-remove]').length`);
const center = (selector) =>
  ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`).then(JSON.parse);
const HOST_CELL = '[data-dock-fav="host:dev-01"]';
const PROJECT_CELL = '[data-dock-fav="project:P1"]';

// ── ① 거울로 온 목록 ────────────────────────────────────────────────────
await ev(`(() => { sessionStorage.removeItem('h.home'); localStorage.removeItem('aynx:favorites'); })()`);
await setMirror(snapshot([HOST, GHOST, PROJECT]));
check("① 원격 창이 선다", await boot(), true);
check("① 메인 PC 순서대로 · 못 찾은 칸은 그릴 때만 빠짐", (await waitCells(["host:dev-01", "project:P1"])) && (await cells()), ["host:dev-01", "project:P1"]);
check("① 이 브라우저에도 남음(받은 그대로)", await stored(), [HOST, GHOST, PROJECT]);
check("① 독이 떠 있다(고정)", await ev(`document.querySelector('[data-floating-status-dock]').dataset.expanded`), "true");
await shot("dock-favorites-remote.png");

// ── ② 고치는 입구 없음 ──────────────────────────────────────────────────
check("② 편집 판정", await ev(`(async () => (await ${F}).favoritesEditable())()`), false);
check("② 우클릭 = 브라우저 메뉴만 막음", await rightClick(HOST_CELL), true);
await sleep(200);
check("② [빼기] 메뉴 없음", await menus(), 0);
await ev(`document.querySelector(${JSON.stringify(HOST_CELL)}).focus()`);
await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, modifiers: 1 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, modifiers: 1 });
await sleep(250);
check("② Alt+→ 로 순서가 안 바뀜", await cells(), ["host:dev-01", "project:P1"]);
{
  const a = await center(HOST_CELL);
  const b = await center(PROJECT_CELL);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + 12, y: a.y, button: "left", buttons: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: b.x + 14, y: b.y, button: "left", buttons: 1 });
  await sleep(150);
  check("② 끌어도 잔상이 안 뜸", await ev(`document.querySelectorAll('.dock-fav-ghost').length`), 0);
  // 칸 밖에서 뗀다 — 뗀 자리가 칸이면 누르기가 된다
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: b.x + 14, y: b.y - 200, button: "left", buttons: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x + 14, y: b.y - 200, button: "left", clickCount: 1 });
  await sleep(250);
  check("② 끌어도 순서가 안 바뀜", await cells(), ["host:dev-01", "project:P1"]);
  check("② 저장도 그대로", await stored(), [HOST, GHOST, PROJECT]);
}

// ── ③ 메인 PC 변경 · 칸 없음 · 빈 목록 ──────────────────────────────────
await emitLayout(snapshot([PROJECT, HOST]));
check("③ 메인 PC 변경이 곧바로 반영", (await waitCells(["project:P1", "host:dev-01"])) && (await cells()), ["project:P1", "host:dev-01"]);
await emitLayout(snapshot(undefined));
check("③ 칸이 없으면 마지막 값 그대로", await cells(), ["project:P1", "host:dev-01"]);
await emitLayout(snapshot("nope"));
check("③ 망가진 값은 무시", await cells(), ["project:P1", "host:dev-01"]);
await emitLayout(snapshot([{ kind: "host", alias: "dev-01", name: "x", password: "y" }]));
check("③ 가리키는 말만 받는다", await memory(), [HOST]);
await emitLayout(snapshot([]));
check("③ 메인 PC 가 비우면 비움", (await waitCells([])) && (await cells()), []);
check("③ 저장도 비움", await stored(), []);

// ── ④ 누르면 연다 ───────────────────────────────────────────────────────
await emitLayout(snapshot([HOST, PROJECT]));
await waitCells(["host:dev-01", "project:P1"]);
await ev(`window.__calls.length = 0`);
await ev(`document.querySelector(${JSON.stringify(HOST_CELL)}).click()`);
check("④ 호스트 칸을 누르면 여는 길로 간다", await waitFor(`window.__calls.some(([c]) => c === 'mirror_request')`, 4000), true);

// ── ⑤ 다시 읽어도 — 메인 PC 창이 없으면 마지막 값 ───────────────────────
await setMirror(null);
await send("Page.reload", { ignoreCache: true });
await waitFor(`performance.getEntriesByType('resource').some(r => r.name.includes('favorites.svelte.ts'))`, 25000);
await sleep(1500);
check("⑤ 메인 PC 창 없음 = 마지막으로 받은 값", await memory(), [HOST, PROJECT]);

// ── ⑥ 메인 PC 주 창 — 올리기 · 같은 값은 안 보냄 · 편집은 그대로 ─────────
await ev(`(() => { sessionStorage.setItem('h.home', '1'); localStorage.setItem('aynx:favorites', ${JSON.stringify(JSON.stringify([HOST]))}); })()`);
check("⑥ 메인 PC 창이 선다", await boot(), true);
const publishes = () => ev(`JSON.stringify(window.__calls.filter(([c]) => c === 'mirror_publish').map(([, a]) => a.snapshot.favorites ?? null))`).then(JSON.parse);
check("⑥ 올리기에 목록이 실림", await waitFor(`window.__calls.some(([c, a]) => c === 'mirror_publish' && Array.isArray(a.snapshot.favorites))`), true);
await sleep(500);
check("⑥ 실린 값 = 가리키는 말", (await publishes()).at(-1), [HOST]);
const before = (await publishes()).length;
await sleep(700);
check("⑥ 안 바뀌면 다시 안 보냄", (await publishes()).length, before);
await ev(`(async () => { (await ${F}).addFavorites([${JSON.stringify(PROJECT)}]); })()`);
check("⑥ 더하면 재발행", await waitFor(`window.__calls.filter(([c]) => c === 'mirror_publish').length > ${before}`), true);
await sleep(400);
check("⑥ 더한 칸이 실림", (await publishes()).at(-1), [HOST, PROJECT]);
check("⑥ 메인 PC 는 편집 가능", await ev(`(async () => (await ${F}).favoritesEditable())()`), true);
await waitCells(["host:dev-01", "project:P1"]);
await rightClick(HOST_CELL);
await sleep(250);
check("⑥ 메인 PC 칸 우클릭 = [빼기] 메뉴", await menus(), 1);
await ev(`(() => { sessionStorage.removeItem('h.home'); localStorage.removeItem('aynx:favorites'); localStorage.removeItem('aynx:floating-dock-pinned'); })()`);

check("⑦ 예외 0", errors, []);
console.log(`${bad === 0 ? "ok" : "FAIL"} — 실패 ${bad}`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
