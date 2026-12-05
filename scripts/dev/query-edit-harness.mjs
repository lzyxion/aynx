// 헤드리스 검증 — **데이터 탭의 셀 직접 수정**(2026-12-04 — `query/cell-edit.ts` · `ResultGrid` 의 `edit` · `DataTab` 의 [적용] 줄 ·
// `query-session` 의 `applyEdits` · `app/db-edits`).
//
// 스텁: `query-runbar-harness` 의 상태 기계를 PG 로 옮겨 표를 쥐게 했다 — `db_open`(쓰기 · 자동 커밋 · 판 51 `rowEdit`) · `db_set_write` ·
// `db_tx`(커밋하면 작업 사본을 표에 얹는다) · `db_query`(데이터 탭의 읽기 전용 조회는 `LIMIT n OFFSET m` 대로 표에서 · 그 밖은 `n` 한 칸) ·
// `db_edit_apply`(커밋 방식과 상관없이 받은 UPDATE 를 표에 얹고 커밋 · 열린 작업이 있으면 거절. `window.__applyFail = i` 면 i 번째 줄이
// "정확히 한 행" 에 걸려 묶음 전체를 되돌린다). `orders`(기본 키 id · 150행 · 3번 행 memo 는 잘린 칸) · `audit_log`(기본 키 없음) · `order_view`(뷰). 진짜 DB 는 없다.
//
// 보는 것:
// (a) 편집할 수 있는 표 — 띠 없음 · 아래 줄에 "읽기만" 없음
// (b) 더블클릭 = 칸 안 입력 칸(칸 크기 · 포커스 테두리) · Enter 확정 → 바뀐 칸 표시(3차색 면 · 왼쪽 띠) · [적용] 줄 `변경 1개 · 1행`
// (c) Esc = 취소 · Tab = 확정 뒤 다음 칸 · Shift+Tab = 앞 칸 · 손대지 않고 떠나면 바뀌지 않음 · 원래 값으로 돌아오면 표시가 걷힘
// (d) 우클릭 메뉴 — 편집 · 값 자세히 보기 · NULL 로 · 원래 값으로 · (구분선) 복사 … · NOT NULL 열은 NULL 로가 흐림 · 잘린 칸은 편집이 흐림 ·
//     [NULL 로] · [원래 값으로] 를 실제로 누름
// (e) Enter(고른 칸) = 값 자세히 보기 · 잘린 칸 더블클릭 = 상세 카드(입력 칸 아님)
// (f) [SQL 보기] — 행마다 UPDATE 하나 · 기본 키로만 · `;` 로 끝 · [되돌리기] = 다 버림
// (g) 다음 쪽 전에 묻는다(적용 · 버리기 · 취소) — 취소 = 그대로 · 버리기 = 넘어가고 변경 없음
// (h) 자동 커밋 [적용] → `db_edit_apply` 한 번(문장 목록) · 다시 읽음 · 줄 걷힘 · 새 값
// (i) 실패(정확히 한 행이 아님) → 오류 띠 · 그 행 표시 · 모은 변경은 그대로
// (j) 수동 커밋이어도 [적용] → 바로 커밋 · 다시 읽음 · "커밋 전" 띠 없음 · 작업이 남지 않음 · 실패하면 전부 되돌림
// (k) 편집기에서 연 작업이면 막힘 띠 · 더블클릭 = 상세 카드 · 모은 변경은 보이지만 [적용] 꺼짐 · 작업이 끝나면 저절로 다시 읽음
// (l) 기본 키 없는 표 · 뷰 — 띠 · 더블클릭 = 상세 카드
// (m) 편집이 꺼진 표(쿼리 결과) — 더블클릭 = 상세 카드
// (n) 모은 변경이 있는 채 데이터 탭 닫기 = 묻는다 · 타일 닫기 = 묻는다(버리고 닫기 · 취소)
// (o) 옛 서버(`rowEdit` 없음) — 띠 없이 편집 꺼짐
// (p) 콘솔 오류 · 예외 · Svelte 경고 0(`stub:` 거절 제외)
//
//   node scripts/dev/run-harness.mjs query-edit-harness.mjs <outdir> --size 1400x900
//     → <outdir>/e1-editing.png · e2-changed.png · e3-menu.png · e4-sql.png · e5-ask.png · e6-failed.png · e7-manual.png ·
//       e8-nokey.png · e9-light.png
import { reloadBoot } from "./boot-wait.mjs";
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
  if (d.method === "Runtime.consoleAPICalled" && (d.params.type === "error" || d.params.type === "warning")) {
    const s = d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0];
    if (d.params.type === "warning" && !/svelte|effect_|state_/i.test(s)) return;
    if (!/stub:/.test(s)) errors.push(`console.${d.params.type} ${s}`);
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
const q = (s) => JSON.stringify(s);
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
  for (let i = 0; i < ms / 100; i++) {
    if ((await ev(expr)) === true) return true;
    await sleep(100);
  }
  return false;
};
const btn = (type, x, y, clickCount = 1) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount });
const hover = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
const KEYS = { Escape: 27, Enter: 13, Tab: 9, F2: 113, KeyA: 65, ArrowDown: 40 };
/** modifiers: Alt 1 · Ctrl 2 · Shift 8 */
const key = async (code, mod = 0, wait = 220) => {
  const vk = KEYS[code];
  const k = code.startsWith("Key") ? code.slice(3).toLowerCase() : code;
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
  await sleep(wait);
};
const typeText = async (text) => {
  await send("Input.insertText", { text });
  await sleep(150);
};

let bad = 0;
const rows = [];
const check = (name, got, want) => {
  const okj = JSON.stringify(got) === JSON.stringify(want);
  if (!okj) bad += 1;
  rows.push([okj ? "PASS" : "FAIL", name, String(JSON.stringify(got)), okj ? "" : String(JSON.stringify(want))]);
  console.log(`${okj ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${okj ? "" : ` (want ${JSON.stringify(want)})`}`);
  return okj;
};
const observe = (name, got) => {
  rows.push(["관찰", name, String(JSON.stringify(got)), ""]);
  console.log(`obs  ${name}: ${JSON.stringify(got)}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const W = importApp("app/tabs.svelte.ts");
const S = importApp("lib/session.ts");
const Q = importApp("app/query.svelte.ts");

const CONN = { id: "qconn00000001", name: "shop", engine: "postgres", host: "127.0.0.1", port: 5432, database: "shop", user: "app" };
const COLS = [
  { name: "id", type: "int4" },
  { name: "customer", type: "text" },
  { name: "status", type: "text" },
  { name: "amount", type: "numeric" },
  { name: "memo", type: "text" },
];

const stub = () => `
  performance.setResourceTimingBufferSize(10000);
  try { localStorage.clear(); } catch {}
  const cbs = new Map(); let n = 0; window.__cbs = cbs; window.__calls = [];
  const evts = new Map();
  window.__emit = (name, payload) => { const ids = evts.get(name) ?? []; for (const id of ids) cbs.get(id)?.({ event: name, id, payload }); return ids.length; };
  let nextHandle = 1;
  const dbs = new Map();
  window.__applies = []; window.__applyFail = null; window.__rowEdit = true;
  const NONE = () => ({ id: 0, state: 'none', statements: 0, idleLimitMs: 600000, warnMs: 60000, warn: false });
  let txSeq = 0;
  const COLS = ${q(COLS)};
  const LONG = 'L'.repeat(400);
  const ORDERS = Array.from({ length: 150 }, (_, k) => { const i = k + 1; return [i, 'cust-' + i, i % 3 === 0 ? 'paid' : 'pending', String(i * 100) + '.00', i === 2 ? null : i === 3 ? LONG : 'memo ' + i]; });
  window.__store = { orders: ORDERS };
  const DETAIL = (cols) => ({ columns: cols, indexes: [], constraints: [], foreignKeys: [], referencedBy: [], triggers: [], partitions: [], truncated: [] });
  const details = {
    orders: DETAIL([
      { name: 'id', type: 'int4', notNull: true, default: null, pk: 1 },
      { name: 'customer', type: 'text', notNull: false, default: null, pk: 0 },
      { name: 'status', type: 'text', notNull: true, default: null, pk: 0 },
      { name: 'amount', type: 'numeric', notNull: false, default: null, pk: 0 },
      { name: 'memo', type: 'text', notNull: false, default: null, pk: 0 },
    ]),
    audit_log: DETAIL([
      { name: 'at', type: 'timestamptz', notNull: true, default: null, pk: 0 },
      { name: 'actor', type: 'text', notNull: false, default: null, pk: 0 },
    ]),
    order_view: DETAIL([
      { name: 'id', type: 'int4', notNull: false, default: null, pk: 0 },
      { name: 'total', type: 'numeric', notNull: false, default: null, pk: 0 },
    ]),
  };
  const others = {
    audit_log: { columns: [{ name: 'at', type: 'timestamptz' }, { name: 'actor', type: 'text' }], rows: [['2026-12-04 09:12', 'Kim'], ['2026-12-04 09:15', 'Lee']] },
    order_view: { columns: [{ name: 'id', type: 'int4' }, { name: 'total', type: 'numeric' }], rows: [[1, '100.00'], [2, '200.00']] },
  };
  /** 화면이 짓는 꼴만 — SET "열" = 값[, …] WHERE "id" = 수 */
  const applyStmt = (table, sql) => {
    const m = sql.match(/ SET (.*) WHERE "id" = (\\d+)$/);
    if (!m) return 0;
    const row = table.find((r) => r[0] === Number(m[2]));
    if (!row) return 0;
    for (const p of m[1].split(/, (?="[a-z_]+" = )/)) {
      const mm = p.match(/^"([a-z_]+)" = (.*)$/);
      const ci = COLS.findIndex((c) => c.name === mm[1]);
      row[ci] = mm[2] === 'NULL' ? null : mm[2].replace(/^E?'/, '').replace(/'$/, '').replace(/''/g, "'");
    }
    return 1;
  };
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    mcp_status: { clis: [{ id: 'claude', name: 'Claude Code', installed: true, registered: true }] },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null, reap_window_sessions: null, session_log_path: null,
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    agent_states_snapshot: [], local_home: 'C:\\\\Users\\\\h', projects_list: [], host_history_list: {},
    local_roots: ['C:\\\\'],
    side_chats_load: { json: JSON.stringify({ v: 2, current: null, last: { cli: 'claude', model: '', effort: '' }, chats: [] }), rev: 1 },
    db_conn_list: { conns: ${q([CONN])}, warnings: [] },
    db_folders_load: null,
    db_schema: { schemas: [{ name: 'public' }] },
    db_objects: { objects: [{ kind: 'table', name: 'orders' }, { kind: 'table', name: 'audit_log' }, { kind: 'view', name: 'order_view' }], truncated: [] },
    db_cancel: true,
    db_close: true,
  };
  const db = (cmd, a) => {
    if (cmd === 'db_open') {
      const handle = nextHandle++;
      dbs.set(handle, { autoCommit: true, tx: NONE(), shadow: null });
      const o = { handle, lease: 1, dialect: 'postgres', serverVersion: '16.2', writable: true, reattached: false, scripts: true, autoCommit: true, tx: NONE() };
      if (window.__rowEdit) o.rowEdit = true;
      return o;
    }
    const d = dbs.get(a?.handle);
    if (!d) return undefined;
    const open = () => { d.tx = { ...NONE(), id: ++txSeq, state: 'open', startedAgoMs: 0, idleLeftMs: 600000 }; d.shadow = structuredClone(window.__store.orders); };
    if (cmd === 'db_table_detail') return details[a.table] ?? DETAIL([]);
    if (cmd === 'db_set_write') {
      if (a.autoCommit !== null && a.autoCommit !== undefined) d.autoCommit = a.autoCommit;
      return { writable: true, autoCommit: d.autoCommit };
    }
    if (cmd === 'db_tx') {
      const t = d.tx;
      if (a.action === 'begin') open();
      else if (a.action === 'commit' || a.action === 'rollback') {
        if (a.action === 'commit' && d.shadow) window.__store.orders = d.shadow;
        d.shadow = null;
        d.tx = { ...NONE(), ended: { id: t.id, outcome: a.action === 'commit' ? 'committed' : 'rolledBack', statements: t.statements } };
      }
      return { tx: d.tx };
    }
    if (cmd === 'db_query') {
      if (!a.readOnly) return { columns: [{ name: 'n', type: 'int4' }], rows: [[1], [2]], truncated: false, cellTruncated: false, elapsedMs: 2, tx: d.tx };
      const lim = a.sql.match(/LIMIT (\\d+) OFFSET (\\d+)/);
      const [take, skip] = lim ? [Number(lim[1]), Number(lim[2])] : [101, 0];
      for (const name of ['audit_log', 'order_view']) if (a.sql.includes('"' + name + '"')) return { ...others[name], truncated: false, cellTruncated: false, elapsedMs: 1 };
      const page = structuredClone(window.__store.orders.slice(skip, skip + take));
      const cutCells = [];
      page.forEach((r, i) => { if (typeof r[4] === 'string' && r[4].length > 300) { r[4] = r[4].slice(0, 300); cutCells.push([i, 4]); } });
      return { columns: COLS, rows: page, truncated: false, cellTruncated: cutCells.length > 0, ...(cutCells.length ? { cutCells } : {}), elapsedMs: 3 };
    }
    if (cmd === 'db_edit_apply') {
      window.__applies.push({ statements: a.statements, txId: a.txId });
      // 서버(table::edit_apply)처럼 — 열린 작업이 있으면 거절, 없으면 커밋 방식과 상관없이 한 트랜잭션으로 커밋
      if (d.tx.state === 'open') return { outcome: 'refused', total: 0, results: [], message: 'stub: open work', elapsedMs: 0, tx: d.tx };
      const fail = window.__applyFail;
      window.__applyFail = null;
      if (fail !== null) {
        const failed = { index: fail, start: fail, end: fail + 1, message: '이 행을 기본 키로 정확히 하나 찾지 못했습니다(다른 곳에서 바뀌었거나 지워졌을 수 있습니다). 묶음 전체를 되돌렸습니다' };
        return { outcome: 'rolledBack', reason: 'rowCount', total: a.statements.length, results: [], failed, elapsedMs: 4, tx: NONE() };
      }
      for (const s of a.statements) applyStmt(window.__store.orders, s);
      return { outcome: 'committed', total: a.statements.length, results: [], elapsedMs: 4, tx: NONE() };
    }
    return undefined;
  };
  const label = 'main';
  window.__label = label;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd.startsWith('db_') && !(cmd in answers)) {
        const r = db(cmd, args);
        if (r !== undefined) return Promise.resolve(JSON.parse(JSON.stringify(r)));
      }
      if (cmd === 'probe_session') return Promise.resolve({ state: 'none', sessionEpoch: null, checkpoint: null });
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false, mark_after_secs: 1 }, app: { status_bar: 'bottom', tile_header: 'always' }, automation: { auto_approve: false } });
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve();
      return (cmd in answers) ? Promise.resolve(structuredClone(answers[cmd])) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
`;

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: stub() });
await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await reloadBoot(send, ev);
await send("Page.bringToFront");
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
for (let i = 0; i < 50; i++) {
  if ((await ev(`(async () => { try { await ${W}; await ${S}; await ${Q}; return true; } catch { return false; } })()`)) === true) break;
  await sleep(300);
}
await sleep(800);
errors.length = 0;

// ── 도우미 ────────────────────────────────────────────────────────────────────────
let cur = null;
const Qel = () => `document.querySelector('[data-query-pane="${cur}"]')`;
const IN = (sel) => `${Qel()}?.querySelector(${q(sel)})`;
const DT = () => `${Qel()}?.querySelector('.data-tab.on [data-query-data]')`;
const DIN = (sel) => `${DT()}?.querySelector(${q(sel)})`;
const has = (sel) => ev(`!!${DIN(sel)}`);
const text = (sel) => ev(`(${DIN(sel)}?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const CELL = (r, c) => `${DT()}?.querySelector('[data-query-result] .row[data-r="${r}"] .cell[data-c="${c}"]')`;
const cellText = (r, c) => ev(`${CELL(r, c)}?.textContent ?? null`);
const cellMark = (r, c) =>
  evj(`(() => { const e = ${CELL(r, c)}; if (!e) return 'null'; return JSON.stringify({ changed: e.hasAttribute('data-query-cell-changed') }); })()`);
const INPUT = () => `${DT()}?.querySelector('[data-query-cell-input]')`;
const inputAt = () =>
  evj(`(() => { const i = ${INPUT()}; if (!i) return 'null'; const b = i.getBoundingClientRect(); return JSON.stringify({ value: i.value, focused: document.activeElement === i, top: Math.round(b.top), left: Math.round(b.left), w: Math.round(b.width), h: Math.round(b.height) }); })()`);
const calls = (cmd) => evj(`JSON.stringify(window.__calls.filter((c) => c[0] === '${cmd}').map((c) => c[1]))`);
const rectOf = (expr) =>
  evj(`(() => { const e = ${expr}; if (!e) return 'null'; const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + Math.min(b.width / 2, 40)), y: Math.round(b.top + b.height / 2), l: Math.round(b.left), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }); })()`);
const clickEl = async (expr, count = 1) => {
  const r = await rectOf(expr);
  if (!r) return false;
  await hover(r.x, r.y);
  for (let c = 1; c <= count; c++) {
    await btn("mousePressed", r.x, r.y, c);
    await btn("mouseReleased", r.x, r.y, c);
  }
  await sleep(250);
  return true;
};
const dblEl = (expr) => clickEl(expr, 2);
const ctxEl = async (expr) => {
  const ok = await ev(`(() => { const e = ${expr}; if (!e) return false; const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2, clientX: b.left + 20, clientY: b.top + b.height / 2 })); return true; })()`);
  await sleep(300);
  return ok === true;
};
const MENU = `document.querySelector('[role="menu"]')`;
const menuRows = () =>
  evj(`(() => { const m = ${MENU}; if (!m) return 'null'; return JSON.stringify([...m.querySelectorAll('[data-action], [aria-haspopup]')].map((b) => [b.dataset.action ?? 'flyout', b.disabled === true])); })()`);
const menuSeparatorBeforeCopy = () =>
  ev(`(() => { const b = ${MENU}?.querySelector('[data-action="tool:copy"]'); if (!b) return null; const p = b.previousElementSibling; return !!p && (p.getAttribute('role') === 'separator' || p.classList.contains('sep') || p.tagName === 'HR'); })()`);
const pickMenu = (action) => clickEl(`${MENU}?.querySelector('[data-action="${action}"]')`);
const DIALOG = `document.querySelector('[data-confirm-dialog]')`;
const dialogChoices = () => evj(`JSON.stringify([...(${DIALOG}?.querySelectorAll('[data-confirm-choice]') ?? [])].map((b) => [b.dataset.confirmChoice, b.textContent.trim()]))`);
const answer = async (result) => {
  await clickEl(`${DIALOG}?.querySelector('[data-confirm-choice="${result}"]')`);
  await sleep(300);
};
const barCount = () => text("[data-query-edit-count]");
const panes = () =>
  evj(`(async () => { const w = await ${W}; const s = await ${S};
    const tab = w.residentWindowTabs().find((t) => t.id === w.activeTabId());
    return JSON.stringify(s.listPanes(tab.root).map((p) => ({ id: p.id, kind: p.kind }))); })()`);
const LIST = () => `${Qel()}?.querySelector('.data-tab.on [data-query-list]')`;
const TREE_SCHEMA = () => `[...(${Qel()}?.querySelectorAll('.main .side [data-query-tree-row="schema"]') ?? [])].find((r) => (r.querySelector('.nm')?.textContent ?? '').trim() === 'public')`;
const TABS = () => `(document.querySelector('[data-pane-head="${cur}"]')?.querySelector('[data-query-tabs]') ?? ${Qel()}?.querySelector('[data-query-tabs]'))`;
/** 목록 탭(스키마 두 번 누르기)에서 그 객체를 두 번 눌러 데이터 탭을 연다 */
const openData = async (kind, name) => {
  if (!(await ev(`!!${TABS()}?.querySelector('[data-query-tab-list]')`))) {
    await waitFor(`!!(${TREE_SCHEMA()})`, 5000);
    await dblEl(TREE_SCHEMA());
  } else await clickEl(`${TABS()}?.querySelector('[data-query-tab-list]')`);
  await waitFor(`!!${LIST()}?.querySelector('[data-query-list-kind="${kind}"]')`, 4000);
  await clickEl(`${LIST()}?.querySelector('[data-query-list-kind="${kind}"]')`);
  await waitFor(`!!${LIST()}?.querySelector('[data-query-list-row="${name}"]')`, 4000);
  await dblEl(`${LIST()}?.querySelector('[data-query-list-row="${name}"]')`);
  await waitFor(`(${DT()}?.querySelector('.subs .obj')?.textContent ?? '').endsWith(${q(name)}) && !!${DT()}?.querySelector('[data-query-result]')`, 5000);
  await sleep(400);
};
/** 칸을 두 번 눌러 편집 칸을 열고 글을 통째로 바꾼다(열린 칸은 글이 다 골라져 있다) */
/** 실행 줄(RunBar)은 쿼리 탭에만 있다 — 커밋 방식 · 작업 단추는 쿼리 탭으로 가서 누른다 */
let ordersTab = null;
const toEditor = async () => {
  await clickEl(`${TABS()}?.querySelector('[data-query-tab-n]:not([data-query-tab-data]):not([data-query-tab-list])')`);
  await waitFor(`!!${IN("[data-query-commit-mode]")}`, 3000);
};
const toData = async () => {
  await clickEl(`${TABS()}?.querySelector('[data-query-tab-n="${ordersTab}"]')`);
  await waitFor(`!!${DT()}?.querySelector('[data-query-result]')`, 3000);
  await sleep(200);
};
const editCell = async (r, c, value) => {
  await dblEl(CELL(r, c));
  await waitFor(`!!${INPUT()}`, 2000);
  await typeText(value);
};

// ── 0 타일 · 데이터 탭 ─────────────────────────────────────────────────────────────
await ev(`(async () => { const m = await ${Q}; m.openQueryTile(${q(CONN.id)}, ${q(CONN.name)}); return true; })()`);
await sleep(1500);
cur = (await panes()).find((p) => p.kind === "query")?.id ?? null;
check("0 쿼리 타일 · 연결 열림", [typeof cur === "string", await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 8000)], [true, true]);
await openData("table", "orders");
ordersTab = await ev(`${TABS()}?.querySelector('[data-query-tab-n][aria-selected="true"]')?.dataset.queryTabN`);
check("0 orders 데이터 탭 · 첫 쪽 100행", await ev(`${DT()}?.querySelectorAll('[data-query-result] .row[data-r]').length > 10`), true);
await waitFor(`window.__calls.some((c) => c[0] === 'db_table_detail' && c[1].table === 'orders')`, 4000);
await sleep(400);

// (a)
check("(a) 띠 없음 · 아래 줄에 '읽기만' 없음", [await has("[data-query-edit-blocked]"), /읽기만/.test(await text("[data-query-counts]"))], [false, false]);

// (b) 더블클릭 · Enter
const cellBox = await rectOf(CELL(1, 2));
await dblEl(CELL(1, 2));
await waitFor(`!!${INPUT()}`, 2000);
const in1 = await inputAt();
check("(b) 더블클릭 = 칸 안 입력 칸 · 처음 값 · 포커스", [in1?.value, in1?.focused], ["pending", true]);
check("(b) 입력 칸 = 칸 크기(자리 · 폭 · 높이)", [in1?.left === cellBox.l, in1?.top === cellBox.t, in1?.w === cellBox.w, in1?.h === cellBox.h], [true, true, true, true]);
check("(b) 입력 칸 테두리 = 포커스 테두리색", await ev(`(() => { const i = ${INPUT()}; const probe = document.createElement('span'); probe.style.color = 'var(--focus-border)'; document.body.append(probe); const want = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(i).outlineColor === want; })()`), true);
await typeText("shipped");
await shot("e1-editing.png");
await key("Enter");
check("(b) Enter 확정 — 입력 칸 닫힘 · 새 값 · 바뀐 표시", [await ev(`!!${INPUT()}`), await cellText(1, 2), (await cellMark(1, 2))?.changed], [false, "shipped", true]);
check("(b) [적용] 줄 — 변경 1개 · 1행 · 옅은 안내", [await barCount(), await text("[data-query-edit-bar] .ehint")], ["변경 1개 · 1행", "[적용]을 눌러야 반영됩니다"]);
const tone = await evj(`(() => { const c = ${CELL(1, 2)}; const s = getComputedStyle(c); const probe = document.createElement('span'); probe.style.color = 'var(--tertiary)'; document.body.append(probe); const t = getComputedStyle(probe).color; probe.remove();
  return JSON.stringify({ band: s.boxShadow.includes(t) && s.boxShadow.includes('inset'), count: getComputedStyle(${DIN("[data-query-edit-count]")}).color === t, bg: s.backgroundColor !== 'rgba(0, 0, 0, 0)' }); })()`);
check("(b) 바뀐 칸 = 면 + 3차색 왼쪽 띠 · 개수 글은 3차색", tone, { band: true, count: true, bg: true });
await clickEl(CELL(1, 1));
const selBand = await ev(`(() => { const s = getComputedStyle(${CELL(1, 2)}); return s.boxShadow.includes('inset'); })()`);
await clickEl(`${DT()}?.querySelector('[data-query-row-pick="1"]')`);
const rowBand = await ev(`(() => { const e = ${CELL(1, 2)}; return e.classList.contains('sel') && getComputedStyle(e).boxShadow.includes('inset'); })()`);
check("(b) 띠는 칸 고름 · 행 고름 위에서도 남는다", [selBand, rowBand], [true, true]);

// (c) Esc · Tab · Shift+Tab · 손대지 않음 · 원래 값으로
await editCell(1, 1, "XXX");
await key("Escape");
check("(c) Esc = 취소(값 · 개수 그대로 · 입력 칸 닫힘)", [await cellText(1, 1), await barCount(), await ev(`!!${INPUT()}`)], ["cust-2", "변경 1개 · 1행", false]);
await editCell(4, 1, "Park");
await key("Tab");
const afterTab = await inputAt();
check("(c) Tab = 확정 뒤 다음 칸(같은 행 status)", [await cellText(4, 1), afterTab?.value, afterTab?.focused], ["Park", "pending", true]);
await key("Tab", 8);
const afterShiftTab = await inputAt();
check("(c) Shift+Tab = 앞 칸 · 손대지 않은 칸은 바뀌지 않음", [afterShiftTab?.value, (await cellMark(4, 2))?.changed], ["Park", false]);
await key("Escape");
check("(c) 개수 — 변경 2개 · 2행", await barCount(), "변경 2개 · 2행");
await editCell(4, 1, "cust-5");
await key("Enter");
check("(c) 원래 값으로 돌아오면 표시가 걷힌다", [(await cellMark(4, 1))?.changed, await barCount()], [false, "변경 1개 · 1행"]);
// NULL 칸을 열고 손대지 않고 떠나면 빈 글로 바뀌지 않는다
await dblEl(CELL(1, 4));
await waitFor(`!!${INPUT()}`, 2000);
await clickEl(CELL(5, 1));
check("(c) NULL 칸을 열고 그냥 떠나면 그대로(NULL)", [await cellText(1, 4), (await cellMark(1, 4))?.changed], ["NULL", false]);
// F2
await clickEl(CELL(6, 1));
await key("F2");
check("(c) F2 = 고른 칸 편집", (await inputAt())?.value, "cust-7");
await key("Escape");
await shot("e2-changed.png");

// (d) 우클릭 메뉴
await ctxEl(CELL(1, 2));
const m1 = await menuRows();
check(
  "(d) 메뉴 차례 — 편집 · 값 자세히 보기 · NULL 로 · 원래 값으로 · 복사 …",
  (m1 ?? []).slice(0, 5).map((x) => x[0]),
  ["tool:edit", "tool:detail", "tool:null", "tool:revert", "tool:copy"],
);
check("(d) NOT NULL 열(status) = NULL 로 흐림 · 바뀐 칸 = 원래 값으로 켜짐", [(m1 ?? [])[2]?.[1], (m1 ?? [])[3]?.[1]], [true, false]);
observe("(d) 복사 앞 구분선(PaneMenu 의 구분 꼴)", await menuSeparatorBeforeCopy());
await shot("e3-menu.png");
await pickMenu("tool:revert");
check("(d) [원래 값으로] = 그 칸만 걷힘", [await cellText(1, 2), (await cellMark(1, 2))?.changed, await has("[data-query-edit-bar]")], ["pending", false, false]);
await ctxEl(CELL(5, 4));
const m2 = await menuRows();
check("(d) 고치지 않은 NULL 허용 칸 — NULL 로 켜짐 · 원래 값으로 흐림", [(m2 ?? [])[2]?.[1], (m2 ?? [])[3]?.[1]], [false, true]);
await pickMenu("tool:null");
check("(d) [NULL 로] = NULL 로 바뀜", [await cellText(5, 4), (await cellMark(5, 4))?.changed], ["NULL", true]);
await ctxEl(CELL(2, 4));
const m3 = await menuRows();
check("(d) 잘린 칸 — 편집 · NULL 로 흐림 · 값 자세히 보기 켜짐", [(m3 ?? [])[0]?.[1], (m3 ?? [])[1]?.[1], (m3 ?? [])[2]?.[1]], [true, false, true]);
await key("Escape");
await sleep(200);

// (e) Enter = 상세 카드 · 잘린 칸 더블클릭 = 상세 카드
await clickEl(CELL(0, 1));
await key("Enter");
check("(e) Enter = 값 자세히 보기(편집 칸 아님)", [await has("[data-query-detail]"), await ev(`!!${INPUT()}`), (await text("[data-query-detail] .detail-body"))], [true, false, "cust-1"]);
await key("Escape");
await dblEl(CELL(2, 4));
check("(e) 잘린 칸 더블클릭 = 상세 카드", [await has("[data-query-detail]"), await ev(`!!${INPUT()}`)], [true, false]);
await key("Escape");

// (f) SQL 보기 · 되돌리기
await editCell(1, 2, "it's \\ok");
await key("Enter");
await clickEl(DIN("[data-query-edit-sql]"));
const sql = await ev(`${DIN("[data-query-edit-sql-card] pre")}?.textContent ?? null`);
check("(f) [SQL 보기] — 행마다 UPDATE 하나 · 기본 키로만 · 백슬래시는 E'' · `;`", sql, [
  `UPDATE "public"."orders" SET "status" = E'it''s \\\\ok' WHERE "id" = 2;`,
  `UPDATE "public"."orders" SET "memo" = NULL WHERE "id" = 6;`,
].join("\n"));
check("(f) 단추 글 — SQL 숨기기 · 되돌리기 · 적용", [await text("[data-query-edit-sql]"), await text("[data-query-edit-discard]"), await text("[data-query-edit-apply]")], ["SQL 숨기기", "되돌리기", "적용"]);
await shot("e4-sql.png");
await clickEl(DIN("[data-query-edit-discard]"));
check("(f) [되돌리기] = 다 버림", [await has("[data-query-edit-bar]"), (await cellMark(1, 2))?.changed, await cellText(5, 4)], [false, false, "memo 6"]);

// (g) 다음 쪽 전에 묻는다
await editCell(0, 1, "Choi");
await key("Enter");
await clickEl(DIN("[data-query-data-next]"));
await waitFor(`!!${DIALOG}`, 2000);
check("(g) 묻는 창 — 취소 · 버리기 · 적용", await dialogChoices(), [["cancel", "취소"], ["discard", "버리기"], ["apply", "적용"]]);
await shot("e5-ask.png");
await answer("cancel");
check("(g) 취소 = 그 쪽 그대로 · 변경 그대로", [await ev(`${DIN("[data-query-data-page]")}?.dataset.queryDataPage`), await barCount()], ["0", "변경 1개 · 1행"]);
await clickEl(DIN("[data-query-data-next]"));
await waitFor(`!!${DIALOG}`, 2000);
await answer("discard");
await waitFor(`${DIN("[data-query-data-page]")}?.dataset.queryDataPage === '1'`, 4000);
check("(g) 버리기 = 다음 쪽 · 변경 없음 · 적용 안 함", [await has("[data-query-edit-bar]"), (await calls("db_edit_apply")).length], [false, 0]);
await clickEl(DIN("[data-query-data-prev]"));
await waitFor(`${DIN("[data-query-data-page]")}?.dataset.queryDataPage === '0'`, 4000);
check("(g) 변경이 없으면 묻지 않는다", await ev(`!!${DIALOG}`), false);

// (h) 자동 커밋 [적용]
const q0 = (await calls("db_query")).length;
await editCell(0, 1, "한글 😀");
await key("Enter");
await editCell(2, 2, "done");
await key("Enter");
await clickEl(DIN("[data-query-edit-apply]"));
await waitFor(`!${DIN("[data-query-edit-bar]")}`, 4000);
const ap = await calls("db_edit_apply");
check("(h) db_edit_apply 한 번 · 행마다 문장 · 작업 id 0", [ap.length, ap[0]?.statements, ap[0]?.txId], [1, [`UPDATE "public"."orders" SET "customer" = '한글 😀' WHERE "id" = 1`, `UPDATE "public"."orders" SET "status" = 'done' WHERE "id" = 3`], 0]);
await waitFor(`(${CELL(0, 1)}?.textContent ?? '') === '한글 😀'`, 3000);
check("(h) 다시 읽음 · 새 값 · 표시 없음", [(await calls("db_query")).length > q0, await cellText(0, 1), (await cellMark(0, 1))?.changed, await has("[data-query-edit-error]")], [true, "한글 😀", false, false]);

// (i) 실패 — 모은 변경은 그대로
await editCell(3, 1, "A");
await key("Enter");
await editCell(7, 1, "B");
await key("Enter");
await ev(`window.__applyFail = 1`);
await clickEl(DIN("[data-query-edit-apply]"));
await waitFor(`!!${DIN("[data-query-edit-error]")}`, 3000);
check("(i) 오류 띠 · 그 행(8번째) 표시 · 변경 그대로", [/정확히 하나/.test(await text("[data-query-edit-error]")), await ev(`${DT()}?.querySelector('[data-query-row-failed]')?.dataset.queryRowPick ?? null`), await barCount()], [true, "7", "변경 2개 · 2행"]);
check("(i) 서버 표는 그대로", await ev(`window.__store.orders[3][1]`), "cust-4");
await shot("e6-failed.png");
await clickEl(DIN("[data-query-edit-discard]"));

// (j) 수동 커밋이어도 [적용] 은 바로 커밋한다
await toEditor();
await clickEl(IN('[data-query-commit-mode="manual"]'));
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'off'`, 3000);
await toData();
const qm = (await calls("db_query")).length;
const am = (await calls("db_edit_apply")).length;
await editCell(0, 2, "hold");
await key("Enter");
await clickEl(DIN("[data-query-edit-apply]"));
await waitFor(`!${DIN("[data-query-edit-bar]")}`, 4000);
await waitFor(`(${CELL(0, 2)}?.textContent ?? '') === 'hold'`, 4000);
check(
  "(j) 수동 [적용] = 적용 한 번 · 작업 id 0 · 커밋됨 · 다시 읽음",
  [(await calls("db_edit_apply")).length - am, await ev(`window.__applies.at(-1).txId`), await ev(`window.__store.orders[0][2]`), (await calls("db_query")).length > qm],
  [1, 0, "hold", true],
);
check(
  "(j) '커밋 전' 띠 없음 · 막힘 띠 없음 · 새 값 · 표시 없음",
  [await has("[data-query-data-uncommitted]"), await has('[data-query-data-blocked="tx"]'), await cellText(0, 2), (await cellMark(0, 2))?.changed],
  [false, false, "hold", false],
);
await editCell(1, 2, "more");
await key("Enter");
await editCell(4, 2, "gone");
await key("Enter");
await ev(`window.__applyFail = 1`);
await clickEl(DIN("[data-query-edit-apply]"));
await waitFor(`!!${DIN("[data-query-edit-error]")}`, 3000);
check(
  "(j) 실패 = 오류 띠 · 그 행 · 변경 그대로 · 서버 표 그대로",
  [
    /정확히 하나/.test(await text("[data-query-edit-error]")),
    await ev(`${DT()}?.querySelector('[data-query-row-failed]')?.dataset.queryRowPick ?? null`),
    await barCount(),
    await evj(`JSON.stringify([window.__store.orders[1][2], window.__store.orders[4][2]])`),
  ],
  [true, "4", "변경 2개 · 2행", ["pending", "pending"]],
);
await shot("e7-manual.png");
await clickEl(DIN("[data-query-edit-discard]"));
await toEditor();
check("(j) 실행 줄 — 작업 없음", await ev(`!!${IN("[data-query-tx]")}`), false);
await toData();

// (k) 편집기에서 연 작업이면 막힌다 — 모은 변경은 보이지만 [적용] 은 꺼진다
const ak = (await calls("db_edit_apply")).length;
await editCell(0, 1, "wait");
await key("Enter");
await toEditor();
await clickEl(IN("[data-query-tx-begin]"));
await toData();
await waitFor(`!!${DIN('[data-query-data-blocked="tx"]')}`, 3000);
check(
  "(k) 편집기 작업 = 막힘 띠 · 모은 변경 보임 · [적용] 꺼짐",
  [await has('[data-query-data-blocked="tx"]'), await barCount(), await ev(`${DIN("[data-query-edit-apply]")}?.disabled ?? null`)],
  [true, "변경 1개 · 1행", true],
);
await clickEl(DIN("[data-query-edit-apply]"));
await clickEl(DIN("[data-query-edit-discard]"));
await dblEl(CELL(0, 1));
check("(k) 더블클릭 = 상세 카드 · 적용 보내지 않음", [await ev(`!!${INPUT()}`), await has("[data-query-detail]"), (await calls("db_edit_apply")).length - ak], [false, true, 0]);
await key("Escape");
const qk = (await calls("db_query")).length;
await toEditor();
await clickEl(IN("[data-query-tx-rollback]"));
await clickEl(IN('[data-query-commit-mode="auto"]'));
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'on'`, 3000);
await toData();
check("(k) 되돌린 뒤 막힘 띠 걷힘", await has('[data-query-data-blocked="tx"]'), false);
await waitFor(`window.__calls.filter((c) => c[0] === 'db_query').length > ${qk}`, 3000);
await sleep(300);
check("(k) 작업이 끝나면 저절로 다시 읽음", (await calls("db_query")).length > qk, true);

// (n) 데이터 탭 닫기 · 타일 닫기 전에 묻는다
await editCell(0, 1, "keep");
await key("Enter");
const dataTabN = await ev(`${TABS()}?.querySelector('[data-query-tab-n][aria-selected="true"]')?.dataset.queryTabN`);
await clickEl(`${TABS()}?.querySelector('[data-query-tab-n="${dataTabN}"] .stab-x')`);
await waitFor(`!!${DIALOG}`, 2000);
check("(n) 데이터 탭 × = 적용 · 버리기 · 취소를 묻는다", (await dialogChoices()).map((x) => x[0]), ["cancel", "discard", "apply"]);
await answer("cancel");
check("(n) 취소 = 탭 그대로 · 변경 그대로", [await ev(`!!${TABS()}?.querySelector('[data-query-tab-n="${dataTabN}"]')`), await barCount()], [true, "변경 1개 · 1행"]);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(w.activeTabId(), ${q(cur)}); return true; })()`);
await waitFor(`!!${DIALOG}`, 2000);
check("(n) 타일 닫기 = 묻는다(버리고 닫기 · 취소)", [/셀 변경이 1개/.test(await ev(`${DIALOG}?.textContent ?? ''`)), (await dialogChoices()).map((x) => x[1])], [true, ["취소", "버리고 닫기"]]);
await answer("Cancel");
check("(n) 취소 = 타일 그대로", await ev(`!!${Qel()}`), true);
await clickEl(DIN("[data-query-edit-discard]"));

// (l) 기본 키 없는 표 · 뷰
await openData("table", "audit_log");
await waitFor(`!!${DIN("[data-query-edit-blocked]")}`, 4000);
check("(l) 기본 키 없음 — 띠 글 · 아래 줄 '읽기만'", [await text("[data-query-edit-blocked]"), /읽기만/.test(await text("[data-query-counts]"))], ["기본 키가 없어 편집할 수 없습니다", true]);
await dblEl(CELL(0, 1));
check("(l) 더블클릭 = 상세 카드", [await has("[data-query-detail]"), await ev(`!!${INPUT()}`)], [true, false]);
await key("Escape");
await shot("e8-nokey.png");
await openData("view", "order_view");
await waitFor(`!!${DIN("[data-query-edit-blocked]")}`, 4000);
check("(l) 뷰 — 띠 글", await text("[data-query-edit-blocked]"), "뷰는 편집할 수 없습니다");

// (m) 쿼리 결과 표는 편집하지 않는다
await clickEl(`${TABS()}?.querySelector('[data-query-tab-n]:not([data-query-tab-data]):not([data-query-tab-list])')`);
await ev(`(() => { const c = ${IN(".cm-content")}; c?.focus(); return !!c; })()`);
await key("KeyA", 2);
await typeText("select n from t");
await key("Enter", 2);
await waitFor(`!!${Qel()}?.querySelector('.out [data-query-result] .row[data-r="0"] .cell[data-c="0"]')`, 4000);
await dblEl(`${Qel()}?.querySelector('.out [data-query-result] .row[data-r="0"] .cell[data-c="0"]')`);
check(
  "(m) 쿼리 결과 더블클릭 = 상세 카드 · 입력 칸 없음",
  [await ev(`!!${Qel()}?.querySelector('.out [data-query-detail]')`), await ev(`!!${Qel()}?.querySelector('.out [data-query-cell-input]')`)],
  [true, false],
);

// (o) 옛 서버 — 편집 꺼짐 · 띠 없음
await ev(`window.__rowEdit = false`);
await ev(`(async () => { const m = await ${Q}; m.openQueryTile(${q(CONN.id)}, ${q(CONN.name)}); return true; })()`);
await sleep(1500);
const prev = cur;
cur = (await panes()).filter((p) => p.kind === "query").map((p) => p.id).find((id) => id !== prev) ?? null;
await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 8000);
await openData("table", "orders");
await sleep(400);
await dblEl(CELL(0, 1));
check("(o) 옛 서버 — 띠 없음 · 더블클릭 = 상세 카드 · '읽기만'", [await has("[data-query-edit-blocked]"), await ev(`!!${INPUT()}`), await has("[data-query-detail]"), /읽기만/.test(await text("[data-query-counts]"))], [false, false, true, true]);
await key("Escape");
cur = prev;

// 라이트 테마의 바뀐 칸
await openData("table", "orders");
await editCell(1, 2, "light");
await key("Enter");
await ev(`document.documentElement.dataset.theme = 'light'`);
await sleep(400);
await shot("e9-light.png");
await ev(`delete document.documentElement.dataset.theme`);
await clickEl(DIN("[data-query-edit-discard]"));

// (p)
const fresh = errors.filter((e) => !/binding_property_non_reactive/.test(e));
observe("(p) 기존 경고(데이터 탭 dataRefs 의 binding_property_non_reactive — 이 기능 밖) 수", errors.length - fresh.length);
if (fresh.length) console.log("ERRORS\n  " + fresh.join("\n  "));
check("(p) 콘솔 오류 · 예외 · Svelte 경고 0", fresh, []);
console.log("\n| 판정 | 항목 | 본 값 | 기대 |\n| --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r[0]} | ${r[1]} | ${r[2].replace(/\|/g, "\\|")} | ${r[3].replace(/\|/g, "\\|")} |`);
console.log(bad === 0 ? "ALL OK" : `${bad} FAIL`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
