// 헤드리스 검증 — **쿼리(DB) 타일의 실행 띠 · 결과 칸 트랜잭션 표시**(2026-12-04 — 읽기/쓰기 모드를 걷고 Beekeeper 식 자동/수동 커밋).
// 몸은 `query/RunBar.svelte`(스위치 · [시작][커밋][되돌리기] · "트랜잭션 활성화" 칩) · `query/RunResults.svelte` + `query/TxClock.svelte`
// (결과 칸 상태 줄의 경과) · `QueryView.svelte`(방치 경고 줄 · [연장]) · `query/query-session`(친 BEGIN · COMMIT 번역 · 스크립트 앞뒤 떼기 ·
// 옛 서버 읽기 전용 연결을 조용히 쓰기로).
//
// 스텁: `query-side-harness` 의 바탕에 DB 명령의 작은 상태 기계를 더했다 — `db_open`(쓰기 · 자동 커밋 · 작업 없음 · 스크립트 지원.
// `window.__openWritable=false` 면 읽기 전용으로 연다 = 옛 서버) · `db_set_write`(자동 커밋 값을 쥔다) · `db_tx`(begin/commit/rollback/extend/
// state) · `db_query`(수동이면 쓰기 문장이 작업을 저절로 연다) · `db_script`(받은 SQL 을 `window.__scripts` 에 남긴다). 진짜 DB 는 없다.
//
// 보는 것:
// (a) 읽기 전용 알약 · 쓰기 확인 창이 없다 · `자동 | 수동` 스위치가 처음부터 보인다(자동) · 작업 단추 없음
// (b) [수동] → [시작](켜짐) [커밋] [되돌리기](꺼짐)
// (c) 편집기의 `begin;` + Ctrl+Enter → `db_tx begin` · 칩 "트랜잭션 활성화" · 스위치 숨김 · [시작] 꺼짐 · [커밋] [되돌리기] 켜짐 ·
//     빈 결과 칸에도 `● 트랜잭션 MM:SS`
// (d) 작업 중 UPDATE → 결과 요약 줄 끝에 경과 · "(커밋 전)"
// (e) 방치 경고(db-state 이벤트) → 칩 경고색 · 결과 칸 아래 경고 줄 · [연장] = `db_tx extend` · 실행 띠에는 [연장] 없음
// (f) `commit;` → `db_tx commit` · 칩 사라짐 · 스위치 다시 · 다시 `commit;` → 조용한 안내(오류 아님 · db_tx 안 감)
// (g) 자동 모드에서 `begin;` → 작업 열림 · 세 단추가 선다 → `rollback;` 로 되돌림
// (h) 스크립트(Alt+X) `BEGIN; …; COMMIT;` → 서버로 간 SQL 에 BEGIN · COMMIT 이 없다
// (i) Ctrl+Enter 에 여러 문장(전체 선택) → 스크립트 길(`db_script`)
// (h2) 수동에서 스크립트 `BEGIN; …; COMMIT;` → 앱이 `db_tx commit` · 요약은 "커밋됨" 한 줄(끝 알림 줄 없음)
// (j) 좁은 타일(440px) — 수동 · 작업 중 모두 실행 띠가 넘치지 않는다
// (k) 옛 서버(읽기 전용으로 연 연결) → `db_set_write{on:true}` 한 번 · 스위치가 선다 · `on:false` 는 어디에도 없다
// (m) 비밀번호 창이 떠 있는 채 그 타일을 닫으면 창도 거둔다(남은 창 · 답할 곳 없는 물음 없음)
// (n) [연결 테스트] 가 비밀번호 창을 띄운 채 연결 폼을 닫으면 창도 거둔다(`db_test` 를 더 보내지 않는다)
// (l) 콘솔 오류 · 예외 · Svelte 경고 0(`stub:` 거절 제외)
//
//   node scripts/dev/run-harness.mjs query-runbar-harness.mjs <outdir> --size 1400x900
//     → <outdir>/r1-auto.png · r2-manual.png · r3-working.png · r4-warn.png · r5-narrow.png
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
const mouse = (type, x, y) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
const hover = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
/** modifiers: Alt 1 · Ctrl 2 · Shift 8 */
const key = async (code, k, vk, modifiers = 0) => {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await sleep(250);
};

let bad = 0;
const rows = [];
const check = (name, got, want) => {
  const okj = JSON.stringify(got) === JSON.stringify(want);
  if (!okj) bad += 1;
  rows.push([okj ? "PASS" : "FAIL", name, JSON.stringify(got), okj ? "" : JSON.stringify(want)]);
  console.log(`${okj ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${okj ? "" : ` (want ${JSON.stringify(want)})`}`);
  return okj;
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;
const W = importApp("app/tabs.svelte.ts");
const S = importApp("lib/session.ts");
const Q = importApp("app/query.svelte.ts");

const CONN = { id: "qconn00000001", name: "shop.db", engine: "sqlite", path: "C:\\data\\shop.db" };
const CONN2 = { id: "qconn00000002", name: "old.db", engine: "sqlite", path: "C:\\data\\old.db" };
const CONN3 = { id: "qconn00000003", name: "pw-shop", engine: "postgres", host: "127.0.0.1", port: 5432, database: "shop", user: "app" };

const stub = () => `
  performance.setResourceTimingBufferSize(10000);
  try { localStorage.clear(); } catch {}
  const cbs = new Map(); let n = 0; window.__cbs = cbs; window.__calls = [];
  const evts = new Map();
  window.__emit = (name, payload) => { const ids = evts.get(name) ?? []; for (const id of ids) cbs.get(id)?.({ event: name, id, payload }); return ids.length; };
  let nextHandle = 1;
  // 연결마다의 작은 DB — 자동 커밋 값 · 작업 상태만 쥔다
  const dbs = new Map();
  window.__dbs = dbs; window.__scripts = []; window.__streams = {};
  const NONE = () => ({ id: 0, state: 'none', statements: 0, idleLimitMs: 600000, warnMs: 60000, warn: false });
  let txSeq = 0;
  const dbOf = (h) => dbs.get(h);
  const isWrite = (sql) => /\\b(update|insert|delete|create|drop|alter)\\b/i.test(sql);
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
    db_conn_list: { conns: ${JSON.stringify([CONN, CONN2, CONN3])}, warnings: [] },
    db_folders_load: null,
    db_schema: { schemas: [{ name: 'main' }] },
    db_objects: { objects: [{ kind: 'table', name: 'orders' }], truncated: [] },
    db_cancel: true,
    db_close: true,
  };
  const db = (cmd, a) => {
    if (cmd === 'db_open') {
      const handle = nextHandle++;
      const writable = window.__openWritable !== false;
      dbs.set(handle, { writable, autoCommit: true, tx: NONE() });
      window.__streams[a.conn.id] = a.stream;
      return { handle, lease: 1, dialect: 'sqlite', serverVersion: '3.45.0', writable, reattached: false, scripts: true, autoCommit: true, tx: NONE() };
    }
    const d = dbOf(a?.handle);
    if (!d) return undefined;
    if (cmd === 'db_set_write') {
      d.writable = !!a.on;
      if (a.autoCommit !== null && a.autoCommit !== undefined) d.autoCommit = a.autoCommit;
      return { writable: d.writable, autoCommit: d.autoCommit };
    }
    if (cmd === 'db_tx') {
      const t = d.tx;
      if (a.action === 'begin') d.tx = { ...NONE(), id: ++txSeq, state: 'open', startedAgoMs: 0, idleLeftMs: 600000 };
      else if (a.action === 'commit' || a.action === 'rollback') d.tx = { ...NONE(), ended: { id: t.id, outcome: a.action === 'commit' ? 'committed' : 'rolledBack', statements: t.statements } };
      else if (a.action === 'extend') d.tx = { ...t, idleLeftMs: 600000, warn: false };
      return { tx: d.tx };
    }
    if (cmd === 'db_query') {
      if (isWrite(a.sql) && !d.autoCommit && d.tx.state !== 'open') d.tx = { ...NONE(), id: ++txSeq, state: 'open', startedAgoMs: 0, idleLeftMs: 600000 };
      const write = isWrite(a.sql);
      if (d.tx.state === 'open') d.tx = { ...d.tx, statements: d.tx.statements + 1 };
      return write
        ? { columns: [], rows: [], truncated: false, cellTruncated: false, affected: 3, elapsedMs: 8, tx: d.tx }
        : { columns: [{ name: 'n', type: 'integer' }], rows: [[1]], truncated: false, cellTruncated: false, elapsedMs: 2, tx: d.tx };
    }
    if (cmd === 'db_script') {
      window.__scripts.push(a.sql);
      const inWork = d.tx.state === 'open' || !d.autoCommit;
      if (inWork && d.tx.state !== 'open') d.tx = { ...NONE(), id: ++txSeq, state: 'open', startedAgoMs: 0, idleLeftMs: 600000 };
      const r = { index: 0, start: 0, end: a.sql.length, keyword: 'UPDATE', columns: [], rows: [], truncated: false, cellTruncated: false, affected: 1, elapsedMs: 2 };
      return { outcome: inWork ? 'work' : 'committed', total: 1, results: [r], elapsedMs: 5, tx: d.tx };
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
      if (cmd === 'db_open' && args?.conn?.id === ${JSON.stringify(CONN3.id)}) return Promise.reject('[db-password] 이 DB 는 비밀번호가 필요합니다');
      if (cmd === 'db_test') return Promise.reject('[db-password] 이 DB 는 비밀번호가 필요합니다');
      if (cmd.startsWith('db_') && !(cmd in answers)) {
        const r = db(cmd, args);
        if (r !== undefined) return Promise.resolve(JSON.parse(JSON.stringify(r)));
      }
      if (cmd === 'probe_session') return Promise.resolve({ state: 'none', sessionEpoch: null, checkpoint: null });
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false, mark_after_secs: 1 }, app: { status_bar: 'bottom', tile_header: 'always' }, automation: { auto_approve: false } });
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

const VW = 1400;
const VH = 900;
await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: stub() });
await send("Emulation.setDeviceMetricsOverride", { width: VW, height: VH, deviceScaleFactor: 1, mobile: false });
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
const RL = () => `${Qel()}?.querySelector('[data-query-runline]')`;
const IN = (sel) => `${Qel()}?.querySelector('${sel}')`;
const has = (sel) => ev(`!!${IN(sel)}`);
const disabled = (sel) => ev(`(() => { const e = ${IN(sel)}; return e ? e.disabled : null; })()`);
const text = (sel) => ev(`(${IN(sel)}?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const calls = (cmd) => evj(`JSON.stringify(window.__calls.filter((c) => c[0] === '${cmd}').map((c) => c[1]))`);
const rectOf = (expr) =>
  evj(`(() => { const e = ${expr}; if (!e) return 'null'; const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: Math.round(b.width) }); })()`);
const click = async (sel) => {
  const r = await rectOf(IN(sel));
  if (!r) return false;
  await hover(r.x, r.y);
  await mouse("mousePressed", r.x, r.y);
  await mouse("mouseReleased", r.x, r.y);
  await sleep(300);
  return true;
};
/** 편집기 글을 통째로 바꾸고 커서를 끝에 둔다 */
const setSql = async (sql) => {
  await ev(`(() => { const c = ${IN(".cm-content")}; c?.focus(); return !!c; })()`);
  await key("KeyA", "a", 65, 2);
  await send("Input.insertText", { text: sql });
  await sleep(200);
};
const runKey = () => key("Enter", "Enter", 13, 2);
const scriptKey = () => key("KeyX", "x", 88, 1);
const selectAll = () => key("KeyA", "a", 65, 2);
const panes = () =>
  evj(`(async () => { const w = await ${W}; const s = await ${S};
    const tab = w.residentWindowTabs().find((t) => t.id === w.activeTabId());
    return JSON.stringify(s.listPanes(tab.root).map((p) => ({ id: p.id, kind: p.kind, conn: p.query?.connId ?? null }))); })()`);
const fits = () => ev(`(() => { const e = ${RL()}; return e ? e.scrollWidth <= e.clientWidth + 1 : null; })()`);
const setW = async (w) => {
  for (let i = 0; i < 3; i++) {
    const got = await evj(`(async () => { const ws = await ${W};
      const tab = ws.residentWindowTabs().find((t) => t.id === ws.activeTabId());
      const root = tab.root; if (root.type !== 'split') return 'null';
      const el = ${Qel()}; if (!el) return 'null';
      const cw = el.getBoundingClientRect().width;
      const inA = root.a.type === 'leaf' && root.a.pane.id === ${JSON.stringify(cur)};
      const share = inA ? root.ratio : 1 - root.ratio;
      const total = cw / share;
      const want = Math.min(0.92, Math.max(0.08, ${w} / total));
      root.ratio = inA ? want : 1 - want;
      return JSON.stringify({ cw, total });
    })()`);
    await sleep(600);
    const now = await ev(`${Qel()}?.offsetWidth ?? 0`);
    if (got === "null" || Math.abs(now - w) < 6) return now;
  }
  return await ev(`${Qel()}?.offsetWidth ?? 0`);
};

// ── (a) 처음 — 자동 · 알약 없음 ─────────────────────────────────────────────────────
await ev(`(async () => { const q = await ${Q}; q.openQueryTile(${JSON.stringify(CONN.id)}, ${JSON.stringify(CONN.name)}); return true; })()`);
await sleep(1500);
cur = (await panes()).find((p) => p.kind === "query")?.id ?? null;
check("0 쿼리 타일이 섰다", typeof cur === "string", true);
check("0 연결이 열림", await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 8000), true);
await waitFor(`!!${IN("[data-query-autocommit]")}`, 4000);
check(
  "(a) 읽기 전용/쓰기 켬 알약 없음 · 쓰기 확인 창 없음",
  [await has(".ro"), await has("[data-query-readonly]"), await has("[data-query-writable]"), await ev(`!!document.querySelector('[data-db-write-confirm]')`)],
  [false, false, false, false],
);
check("(a) 자동 | 수동 스위치가 처음부터 보인다 — 자동", await ev(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit')`), "on");
check("(a) 자동이면 작업 단추 · 칩 없음", [await has("[data-query-tx-begin]"), await has("[data-query-tx-commit]"), await has("[data-query-tx]")], [false, false, false]);
check("(a) 단축키 줄 — 실행(고른 글 · 커서 문장) · 전체를 한 번에", [/고른 글/.test(await text(".out-note .keys")), /전체를 한 번에/.test(await text(".out-note .keys"))], [true, true]);
await shot("r1-auto.png");

// ── (b) 수동 ─────────────────────────────────────────────────────────────────────────
await click('[data-query-commit-mode="manual"]');
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'off'`, 3000);
check("(b) 수동으로 — 서버에 autoCommit:false · on:true", (await calls("db_set_write")).map((a) => [a.on, a.autoCommit]), [[true, false]]);
check(
  "(b) 수동 — [시작] 켜짐 · [커밋] [되돌리기] 꺼짐",
  [await disabled("[data-query-tx-begin]"), await disabled("[data-query-tx-commit]"), await disabled("[data-query-tx-rollback]")],
  [false, true, true],
);
await shot("r2-manual.png");

// ── (c) begin; 을 쳐서 작업 열기 ───────────────────────────────────────────────────────
await setSql("begin;");
await runKey();
await waitFor(`!!${IN("[data-query-tx]")}`, 3000);
check("(c) begin; → db_tx begin · db_query 로 보내지 않음", [(await calls("db_tx")).map((a) => a.action), (await calls("db_query")).length], [["begin"], 0]);
check("(c) 칩 = 트랜잭션 활성화(글자만)", await text("[data-query-tx]"), "트랜잭션 활성화");
check("(c) 스위치 숨김(잠금 아님)", await has("[data-query-autocommit]"), false);
check(
  "(c) [시작] 꺼짐 · [커밋] [되돌리기] 켜짐",
  [await disabled("[data-query-tx-begin]"), await disabled("[data-query-tx-commit]"), await disabled("[data-query-tx-rollback]")],
  [true, false, false],
);
check("(c) 실행 띠에 [연장] 없음", await ev(`!!${RL()}?.querySelector('[data-query-tx-extend]')`), false);
check("(c) 빈 결과 칸에도 ● 트랜잭션 MM:SS", /^트랜잭션 \d\d:\d\d$/.test(await text("[data-query-tx-elapsed]")), true);

// ── (d) 작업 중 실행 ──────────────────────────────────────────────────────────────────
await setSql("update orders set status = 'done' where id = 7;");
await runKey();
await waitFor(`!!${IN(".sum [data-query-tx-elapsed]")}`, 3000);
check("(d) 작업 중 UPDATE → 요약 줄 오른쪽 끝에 경과", await ev(`${IN(".sum")}?.lastElementChild?.hasAttribute('data-query-tx-elapsed') ?? null`), true);
check("(d) 덧말 (커밋 전)", await text(".sum-sub"), "(커밋 전)");
check("(d) db_query 에 작업 id 를 실었다", (await calls("db_query")).map((a) => a.txId > 0), [true]);
await shot("r3-working.png");

// ── (e) 방치 경고 ─────────────────────────────────────────────────────────────────────
const stream = await ev(`window.__streams[${JSON.stringify(CONN.id)}]`);
await ev(`(() => { const d = [...window.__dbs.values()][0]; d.tx = { ...d.tx, idleLeftMs: 58000, warn: true };
  return window.__emit('db-state', { stream: ${JSON.stringify(stream)}, state: 'tx', tx: d.tx }); })()`);
await waitFor(`!!${IN("[data-query-tx-idle-warn]")}`, 3000);
check("(e) 칩 경고색(data-query-tx-warn) · 글자는 그대로", [await has("[data-query-tx-warn]"), await text("[data-query-tx]")], [true, "트랜잭션 활성화"]);
check("(e) 결과 칸 아래 경고 줄 — 남은 시간 · [연장]", [/00:5\d 뒤 자동으로 되돌립니다/.test(await text("[data-query-tx-idle-warn]")), await has("[data-query-tx-idle-warn] [data-query-tx-extend]")], [true, true]);
check("(e) 실행 띠에는 여전히 [연장] 없음", await ev(`!!${RL()}?.querySelector('[data-query-tx-extend]')`), false);
await shot("r4-warn.png");
await click("[data-query-tx-idle-warn] [data-query-tx-extend]");
await waitFor(`!${IN("[data-query-tx-idle-warn]")}`, 3000);
check("(e) [연장] → db_tx extend · 경고 줄 걷힘", [(await calls("db_tx")).map((a) => a.action).at(-1), await has("[data-query-tx-idle-warn]")], ["extend", false]);

// ── (f) commit; ───────────────────────────────────────────────────────────────────────
await setSql("COMMIT ;");
await runKey();
await waitFor(`!${IN("[data-query-tx]")}`, 3000);
check("(f) commit; → db_tx commit · 칩 사라짐 · 스위치 다시", [(await calls("db_tx")).map((a) => a.action).at(-1), await has("[data-query-tx]"), await has("[data-query-autocommit]")], ["commit", false, true]);
check("(f) 커밋 알림 줄", await ev(`${IN("[data-query-tx-note]")}?.getAttribute('data-query-tx-note') ?? null`), "committed");
const txN = (await calls("db_tx")).length;
await setSql("commit");
await runKey();
await waitFor(`!!${IN("[data-query-tx-hint]")}`, 3000);
check("(f) 열린 작업 없이 commit → 조용한 안내 · db_tx 안 감 · 오류 아님", [await has("[data-query-tx-hint]"), (await calls("db_tx")).length === txN, await has("[data-query-error]")], [true, true, false]);

// ── (g) 자동 모드에서 begin; → rollback; ───────────────────────────────────────────────
await click('[data-query-commit-mode="auto"]');
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'on'`, 3000);
await setSql("-- 열기\nBEGIN WORK; -- 끝");
await runKey();
await waitFor(`!!${IN("[data-query-tx]")}`, 3000);
check("(g) 자동에서 begin → 작업 열림 · 세 단추가 선다", [await has("[data-query-tx-begin]"), await has("[data-query-tx-commit]"), await has("[data-query-tx-rollback]")], [true, true, true]);
await setSql("rollback;");
await runKey();
await waitFor(`!${IN("[data-query-tx]")}`, 3000);
check("(g) rollback; → db_tx rollback · 자동으로 돌아가 단추 걷힘", [(await calls("db_tx")).map((a) => a.action).at(-1), await has("[data-query-tx-begin]")], ["rollback", false]);

// ── (h) 스크립트 앞뒤 BEGIN · COMMIT 떼기 ───────────────────────────────────────────────
await setSql("BEGIN;\nupdate orders set status = 'x' where id = 1;\nCOMMIT;");
await scriptKey();
await waitFor(`window.__scripts.length === 1`, 3000);
const sent = await ev(`window.__scripts[0] ?? ''`);
check("(h) Alt+X — 서버로 간 SQL 에 BEGIN · COMMIT 없음 · UPDATE 는 있음", [/begin|commit/i.test(sent), /update orders/i.test(sent)], [false, true]);

// ── (i) Ctrl+Enter 에 여러 문장 → 스크립트 길 ─────────────────────────────────────────────
await setSql("select 1;\nselect 2;");
await selectAll();
const q0 = (await calls("db_query")).length;
await runKey();
await waitFor(`window.__scripts.length === 2`, 3000);
check("(i) 여러 문장 Ctrl+Enter → db_script(단문 거절 아님)", [await ev(`window.__scripts.length`), (await calls("db_query")).length === q0], [2, true]);

// ── (h2) 수동에서 스크립트 BEGIN … COMMIT → 앱이 대신 커밋 · 요약은 "커밋됨" 한 줄 ──────────────────
await click('[data-query-commit-mode="manual"]');
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'off'`, 3000);
await setSql("BEGIN;\nupdate orders set status = 'y' where id = 2;\nCOMMIT;");
await scriptKey();
await waitFor(`window.__scripts.length === 3 && !${IN("[data-query-tx]")}`, 3000);
await sleep(300);
check(
  "(h2) 수동 스크립트 → db_tx commit · 칩 없음 · 요약 '커밋됨' · 끝 알림 줄 없음",
  [(await calls("db_tx")).map((a) => a.action).at(-1), await has("[data-query-tx]"), await text("[data-query-script-sum]"), await has("[data-query-tx-note]")],
  ["commit", false, "1문장 커밋됨", false],
);
await click('[data-query-commit-mode="auto"]');
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'on'`, 3000);

// ── (k) 옛 서버 — 읽기 전용으로 연 연결 ────────────────────────────────────────────────
const sw0 = (await calls("db_set_write")).length;
await ev(`window.__openWritable = false`);
await ev(`(async () => { const q = await ${Q}; q.openQueryTile(${JSON.stringify(CONN2.id)}, ${JSON.stringify(CONN2.name)}); return true; })()`);
await sleep(1500);
const both = await panes();
const first = cur;
cur = both.find((p) => p.kind === "query" && p.conn === CONN2.id)?.id ?? null;
check("(k) 둘째 타일 연결이 열림", await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 8000), true);
await waitFor(`!!${IN("[data-query-autocommit]")}`, 3000);
const sw = (await calls("db_set_write")).slice(sw0);
check("(k) 읽기 전용으로 열린 연결 → db_set_write{on:true} 한 번(자동 커밋 칸 없이)", sw.map((a) => [a.on, a.autoCommit]), [[true, null]]);
check("(k) 쓰기로 바뀐 뒤 스위치가 선다", await has("[data-query-autocommit]"), true);
check("(k) on:false 는 어디에도 없다", (await calls("db_set_write")).filter((a) => a.on === false).length, 0);
await ev(`window.__openWritable = true`);

// ── (j) 좁은 타일 ──────────────────────────────────────────────────────────────────────
cur = first;
await ev(`(async () => { const w = await ${W}; w.focusPane(w.activeTabId(), ${JSON.stringify(cur)}); return true; })()`);
const wN = await setW(440);
console.log("narrow width", wN);
await click('[data-query-commit-mode="manual"]');
await waitFor(`${IN("[data-query-autocommit]")}?.getAttribute('data-query-autocommit') === 'off'`, 3000);
check("(j) 440px · 수동 — 실행 띠가 넘치지 않음", await fits(), true);
await setSql("begin;");
await runKey();
await waitFor(`!!${IN("[data-query-tx]")}`, 3000);
check("(j) 440px · 작업 중 — 실행 띠가 넘치지 않음 · 칩은 남음", [await fits(), await has("[data-query-tx]")], [true, true]);
await shot("r5-narrow.png");
await click("[data-query-tx-rollback]");
await waitFor(`!${IN("[data-query-tx]")}`, 3000);

// ── (m) 비밀번호 창이 뜬 채 타일 닫기 ─────────────────────────────────────────────────────
const pwShown = `!!document.querySelector('[aria-labelledby="pw-title"]')`;
await ev(`(async () => { const q = await ${Q}; q.openQueryTile(${JSON.stringify(CONN3.id)}, ${JSON.stringify(CONN3.name)}); return true; })()`);
check("(m) 비밀번호가 필요한 연결 → 창이 뜬다", await waitFor(pwShown, 5000), true);
const pwOpens = (await calls("db_open")).filter((a) => a.conn?.id === CONN3.id).length;
const pwPane = (await panes()).find((p) => p.kind === "query" && p.conn === CONN3.id)?.id ?? null;
await ev(`(async () => { const w = await ${W}; w.closePaneNow(w.activeTabId(), ${JSON.stringify(pwPane)}); return true; })()`);
check("(m) 그 타일을 닫으면 창도 사라진다", await waitFor(`!${pwShown}`, 3000), true);
await sleep(400);
check("(m) 닫은 뒤 다시 열지 않는다(db_open 수 그대로)", (await calls("db_open")).filter((a) => a.conn?.id === CONN3.id).length, pwOpens);

// ── (n) 연결 테스트 중 폼 닫기 ─────────────────────────────────────────────────────────
await ev(`(async () => { const q = await ${Q}; await q.openConnForm({ id: ${JSON.stringify(CONN3.id)} }); return true; })()`);
await sleep(400);
await ev(`(async () => { const q = await ${Q}; void q.startConnTest(); return true; })()`);
check("(n) [연결 테스트] → 비밀번호 창", await waitFor(pwShown, 5000), true);
const tests = (await calls("db_test")).length;
await ev(`(async () => { const q = await ${Q}; q.closeDbPicker(); return true; })()`);
check("(n) 연결 폼을 닫으면 창도 사라진다", await waitFor(`!${pwShown}`, 3000), true);
await sleep(400);
check("(n) 닫은 뒤 db_test 를 더 보내지 않는다", (await calls("db_test")).length, tests);

// (l) 콘솔 오류
if (errors.length) console.log("ERRORS\n  " + errors.join("\n  "));
check("(l) 콘솔 오류 · 예외 · Svelte 경고 0", errors, []);
const used = await evj(`JSON.stringify([...new Set(window.__calls.map((c) => c[0]).filter((c) => c.startsWith('db_')))])`);
console.log("db calls", JSON.stringify(used));
console.log("\n| 판정 | 항목 | 본 값 | 기대 |\n| --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r[0]} | ${r[1]} | ${r[2].replace(/\|/g, "\\|")} | ${r[3].replace(/\|/g, "\\|")} |`);
console.log(bad === 0 ? "ALL OK" : `${bad} FAIL`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
