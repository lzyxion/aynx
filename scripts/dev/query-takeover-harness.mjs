// 헤드리스 검증 — **쿼리 타일 가져오기 · 되찾기**(2026-12-05 — `query/takeover.ts` · `mirror/take.ts` · `pane/MirrorPlaceholder.svelte` ·
// `app/mirror.svelte.ts` 의 `takeOverTile` · `giveBackTile` · `QueryView` 의 빌려준 배너 · `app/mirror-requests` 의 `queryTabs`).
//
// 스텁: `query-edit-harness` 의 PG 표(`orders` 기본 키 id) 위에 가져오기 계약만 얹었다 — `db_open` 은 부를 때마다 임대 회차를 올린다
// (`window.__lastLease`). `window.__takeBusy` 면 `takeover` 열기를 `[takeover-busy]` 로, `window.__lentOpen` 이면 `takeover` 없는 열기를
// `[db-lent]` 로 거절한다. 서버 이벤트 `db-state`(moved · returned)는 하네스가 직접 쏜다(`__emit`). 메인 PC 창의 원격 요청 받기는
// `mirror_request_inbox` 의 Channel 에 하네스가 `queryTabs` 를 민다. 원격 창은 `__AYNX_REMOTE__` 로 띄우고 거울은 `mirror-layout` 으로 민다
// (`chat-tile-kit` 의 `pushMirror` 꼴). 진짜 서버 · DB 는 없다 — 서버가 임대를 옮기는지 · 메인 PC 에 `moved` 를 쏘는지는 보지 않는다(cargo 몫).
//
// 보는 것:
// 메인 PC 창 —
//   E 연결된 타일에 `moved{remote:true, 남의 회차}` = 빌려준 배너("원격 창에서 사용 중입니다.") · [되찾기] · 편집기 읽기 전용 · 실행 꺼짐 · 탭 줄 inert
//     빌려준 동안 온 `queryTabs` 는 명세에 적고 [되찾기] 가 그 탭 · 글로 선다 · [되찾기] = `db_open(takeover)` 한 번 → 연결됨 ·
//     쥔 동안 온 `queryTabs` 는 적지 않음 · `[takeover-busy]` = 빌려준 상태 그대로 + 바쁨 안내
//   F 빌려준 동안 `returned` = 보통 열기(takeover 없음) 한 번 → 연결됨
//   G 처음 열기가 `[db-lent]` = 오류 배너 없이 빌려준 상태 · 그 뒤 [되찾기] 로 연결
// 원격 창(넓은 창) —
//   A 자리 표시 + [가져오기](옛 [따로 열기] 없음) · 누르기 전 `db_open` 없음 · 누르면 `db_open(takeover, 같은 tileKey 의 stream)` 한 번 →
//     편집기 · 실행 단추 · 스크립트 탭이 거울의 것
//   B `[takeover-busy]` = 자리 표시로 돌아감 + 바쁨 안내
//   D 탭 더하기 = `mirror_request{queryTabs}` · 데이터 탭 셀 편집 → [적용] = `db_edit_apply`
//   C 내 회차의 `moved` 는 무시 · 남의 회차(`remote:false`) = 자리 표시로 · `db_close` 없음 · 다시 [가져오기] 가 된다
// 원격 창 브라우저 타일(판 2b · 2026-12-07 로컬 서버 보기) — 루프백 http 자리 표시의 단추 둘([여기서 보기] · [새 탭에서 열기]) · 꺼짐 글 ·
//   표 → 새 창 순서 · 타일 안의 틀(sandbox · src = 표) · 새로고침 · 닫기 · 자리마다 대상 하나(넷 나란히 · 자리 하나면 가져가기 · 같은 대상 함께) · 링크도 같은 길
//   L 로컬 서버 열기 상자(2026-12-08) — 팔레트 `>로컬` → 상자 → `5173` Enter = 같은 새 탭 길 · 최근 줄(연 것만) · 잘못된 글 = 까닭 줄 · 꺼짐 = 안내
//   S 브라우저 타일(2026-12-08 2단계) — 독의 브라우저 단추 = openPane(web · 주소 없음) 한 번 · 빈 타일 = 시작 화면(Enter = 여기서 보기 · ✕ · 새 탭 ·
//     잘못된 글 · 최근 칩 · 다시 서면 마지막 글 · 꺼짐) · 메인 PC 가 주소를 넣으면 지금의 자리 표시로
// 폰(400x844) — A 의 자리 표시 · 단추가 화면 안 · 가로 넘침 없음 · 로컬 서버 보기의 단추 · 얇은 줄 · 틀이 넘치지 않음 ·
//   시트 "기타" 의 로컬 서버 열기 → 상자(위쪽 · 가로 꽉 · [열기]) · '뒤로' = 닫힘 · 빈 브라우저 타일 시작 화면(포커스 없음 · 44px) · 시트에 브라우저 없음
// 메인 PC 창 팔레트에는 로컬 서버 열기가 없고 빈 브라우저 타일에 시작 화면이 없다(`--only=relay` 에서도 끝에 한 번 띄운다)
// H 판마다 콘솔 오류 · 예외 · Svelte 경고 0(`stub:` 거절 · 데이터 탭의 `binding_property_non_reactive` 는 query-edit 처럼 수만)
//
//   node scripts/dev/run-harness.mjs query-takeover-harness.mjs <outdir> --size 1400x900 [-- --only=relay]
//     → <outdir>/qt1-remote-placeholder.png · qt2-remote-taken.png · qt3-main-lent.png · qt4-phone-placeholder.png ·
//       qt5-remote-relay-placeholder.png · qt6-remote-relay-off.png · qt7-remote-relay-view.png · qt8-remote-relay-side.png ·
//       qt9-phone-relay-placeholder.png · qt10-phone-relay-view.png · qt11~qt14(로컬 서버 열기 상자 — 풀이 · 최근 · 잘못된 글 · 꺼짐) ·
//       qt15-phone-local-server-box.png · qt16~qt18(브라우저 타일 시작 화면 — 풀이 · 보는 중 · 꺼짐) · qt19-phone-web-start.png
//   `--only=relay` = 판 2b 와 폰의 로컬 서버 보기만(qt1~qt4 없음)
import { waitBoot } from "./boot-wait.mjs";
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import fs from "node:fs";
import path from "node:path";
const [outdir = "out", port = process.env.CDP_PORT ?? "9279"] = process.argv.slice(2);
/** `-- --only=relay` = 판 2b(로컬 서버 보기)와 폰의 그 판만 */
const ONLY = process.argv.slice(2).find((a) => a.startsWith("--only="))?.slice("--only=".length) ?? null;
if (ONLY !== null && ONLY !== "relay") throw new Error(`--only=${ONLY} 는 모른다(relay 만)`);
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
const KEYS = { Escape: 27, Enter: 13, Tab: 9 };
const key = async (code, wait = 220) => {
  const vk = KEYS[code];
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(wait);
};
const CTRL = 2;
const SHIFT = 8;
const chord = async (code, k, vk, modifiers, wait = 300) => {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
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
const SNAP = importApp("mirror/snapshot");

const CONN = { id: "qconn00000001", name: "shop", engine: "postgres", host: "127.0.0.1", port: 5432, database: "shop", user: "app" };
const COLS = [
  { name: "id", type: "int4" },
  { name: "customer", type: "text" },
  { name: "status", type: "text" },
  { name: "amount", type: "numeric" },
  { name: "memo", type: "text" },
];
/** 거울의 메인 PC 쿼리 타일 — 스크립트 탭 둘 + 데이터 탭 하나 · 고른 탭 2 */
const MIRROR_QUERY = {
  id: "home-q1",
  kind: "query",
  tileKey: "qk1",
  query: {
    connId: CONN.id,
    name: "shop",
    scripts: [
      { n: 1, title: "메인 글", sql: "select 1" },
      { n: 2, title: "둘째", sql: "select 2 from orders" },
      { n: 3, data: { kind: "table", schema: "public", name: "orders" } },
    ],
    active: 2,
  },
};

const stub = (remote) => `
  performance.setResourceTimingBufferSize(10000);
  ${remote ? "window.__AYNX_REMOTE__ = true;" : ""}
  try { localStorage.clear(); } catch {}
  const cbs = new Map(); let n = 0; window.__cbs = cbs; window.__calls = []; window.__requests = []; window.__responds = [];
  const evts = new Map();
  window.__emit = (name, payload) => { const ids = evts.get(name) ?? []; for (const id of ids) cbs.get(id)?.({ event: name, id, payload }); return ids.length; };
  // 메인 PC 창의 원격 요청 받기 — mirror_request_inbox 의 Channel(하네스가 \`__inboxPush\` 로 민다)
  window.__inbox = null; window.__inboxIdx = 0;
  window.__inboxPush = (message) => { const cb = cbs.get(window.__inbox); if (!cb) return false; cb({ index: window.__inboxIdx++, message }); return true; };
  let nextHandle = 1;
  const dbs = new Map();
  window.__lastLease = 0; window.__takeBusy = false; window.__lentOpen = false;
  window.__relay = { enabled: true, listening: true, publicPort: 8443, port: 47824 }; window.__ticketReject = null;
  // 중계 자리 흉내(Rust pick_slot) — 같은 대상 = 그 자리 · 빈 자리 · 다 차면 가장 오래 건 자리. 선 자리 수는 window.__slotCap
  window.__slotCap = 4; window.__placed = []; let placedAt = 0;
  window.__pickSlot = (url) => {
    const key = url.startsWith('file:') ? url : new URL(url).host;
    const ports = [8443, 8444, 8445, 8446].slice(0, window.__slotCap);
    const live = window.__placed.filter((p) => ports.includes(p.port));
    let hit = live.find((p) => p.key === key);
    if (!hit) {
      const free = ports.find((port) => !live.some((p) => p.port === port));
      const port = free ?? live.slice().sort((a, b) => a.at - b.at)[0].port;
      window.__placed = window.__placed.filter((p) => p.port !== port);
      hit = { port, key, at: ++placedAt };
      window.__placed.push(hit);
    }
    return hit.port;
  };
  const NONE = () => ({ id: 0, state: 'none', statements: 0, idleLimitMs: 600000, warnMs: 60000, warn: false });
  const COLS = ${q(COLS)};
  const ORDERS = Array.from({ length: 40 }, (_, k) => { const i = k + 1; return [i, 'cust-' + i, i % 3 === 0 ? 'paid' : 'pending', String(i * 100) + '.00', 'memo ' + i]; });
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
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true, mcp: true, remote: true }],
    mcp_status: { clis: [{ id: 'claude', name: 'Claude Code', installed: true, registered: true }] },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    session_stats: { bytes: 0 }, local_cwd: null, report_session: null, update_session_context: null,
    push_session_block: null, drop_session: null, send_input: null, reap_window_sessions: null, session_log_path: null,
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    codex_models: { configured: null, models: [] },
    agent_states_snapshot: [], local_home: 'C:\\\\Users\\\\h', projects_list: [], host_history_list: {},
    agent_conversation_links: [], save_settings: null, side_chat_list: [],
    local_roots: ['C:\\\\'],
    side_chats_load: { json: JSON.stringify({ v: 2, current: null, last: { cli: 'claude', model: '', effort: '' }, chats: [] }), rev: 1 },
    db_conn_list: { conns: ${q([CONN])}, warnings: [] },
    db_folders_load: null,
    db_schema: { schemas: [{ name: 'public' }] },
    db_objects: { objects: [{ kind: 'table', name: 'orders' }], truncated: [] },
    db_cancel: true,
    db_close: true,
  };
  /** 가져오기 계약 — 바쁨([takeover-busy]) · 빌려줌([db-lent]) · 그 밖은 늘 새 회차로 연다 */
  const dbOpen = (a) => {
    if (a.takeover === true && window.__takeBusy) return Promise.reject(new Error('[takeover-busy] a query is running in the window that holds this connection'));
    if (a.takeover !== true && window.__lentOpen) return Promise.reject(new Error('[db-lent] this connection is in use in a remote window'));
    const handle = nextHandle++;
    const lease = ++window.__lastLease;
    dbs.set(handle, { tx: NONE() });
    return Promise.resolve({ handle, lease, dialect: 'postgres', serverVersion: '16.2', writable: true, reattached: a.reattachOnly === true,
      scripts: true, autoCommit: true, tx: NONE(), rowEdit: true });
  };
  const db = (cmd, a) => {
    const d = dbs.get(a?.handle);
    if (!d) return undefined;
    if (cmd === 'db_table_detail') return details[a.table] ?? DETAIL([]);
    if (cmd === 'db_set_write') return { writable: true, autoCommit: true };
    if (cmd === 'db_tx') return { tx: d.tx };
    if (cmd === 'db_query') {
      if (!a.readOnly) return { columns: [{ name: 'n', type: 'int4' }], rows: [[1]], truncated: false, cellTruncated: false, elapsedMs: 2, tx: d.tx };
      const lim = a.sql.match(/LIMIT (\\d+) OFFSET (\\d+)/);
      const [take, skip] = lim ? [Number(lim[1]), Number(lim[2])] : [101, 0];
      return { columns: COLS, rows: structuredClone(window.__store.orders.slice(skip, skip + take)), truncated: false, cellTruncated: false, elapsedMs: 3 };
    }
    if (cmd === 'db_edit_apply') {
      for (const s of a.statements) applyStmt(window.__store.orders, s);
      return { outcome: 'committed', total: a.statements.length, results: [], elapsedMs: 4, tx: NONE() };
    }
    return undefined;
  };
  const label = ${remote ? "'remote-h-1'" : "'main'"};
  window.__label = label;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'db_open') return dbOpen(args);
      if (cmd.startsWith('db_') && !(cmd in answers)) {
        const r = db(cmd, args);
        if (r !== undefined) return Promise.resolve(JSON.parse(JSON.stringify(r)));
      }
      if (cmd === 'mirror_request') { window.__requests.push(args.request); return Promise.resolve(null); }
      if (cmd === 'mirror_request_inbox') { window.__inbox = args.channel.id; window.__inboxIdx = 0; return Promise.resolve(null); }
      if (cmd === 'mirror_respond') { window.__responds.push(args); return Promise.resolve(null); }
      if (cmd === 'probe_session') return Promise.resolve({ state: 'none', sessionEpoch: null, checkpoint: null });
      // 로컬 서버 보기(판 2b) — 중계 상태는 \`window.__relay\` · 표는 \`window.__ticketReject\` 면 그 문구로 거절
      if (cmd === 'remote_status') return Promise.resolve({ enabled: true, listening: true, port: 47821, host: '', funnel: 'off', tailscaleCli: true, relay: window.__relay });
      if (cmd === 'remote_relay_ticket') return window.__ticketReject ? Promise.reject(window.__ticketReject)
        : Promise.resolve({ url: window.__ticketUrl ?? 'http://127.0.0.1:9/.aynx-relay/open?t=T1', target: 'localhost:5173', publicPort: window.__pickSlot(args.url) });
      if (cmd === 'plugin:opener|open_url') return Promise.resolve(null);
      if (cmd === 'load_settings') return Promise.resolve({ terminal: { webgl: false, mark_after_secs: 1 }, app: { status_bar: 'bottom', tile_header: 'always' },
        automation: { auto_approve: false }, projects: { start_screen: 'off' } });
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      // 진짜로 거둔다 — 거절된 가져오기로 걷힌 타일의 리스너가 남으면 그 죽은 세션이 뒤의 moved 에 타일을 내놓는다
      if (cmd === 'plugin:event|unlisten') { const a = evts.get(args.event) ?? []; const i = a.indexOf(args.eventId); if (i >= 0) a.splice(i, 1); return Promise.resolve(); }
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
let scriptId = null;
/** 새 문서로 띄운다 — `performance.timeOrigin` 이 바뀐 뒤(옛 문서를 보고 끝나지 않게) 부팅 · 모듈 적재를 기다린다 */
const bootPage = async ({ remote, width, height, mobile = false }) => {
  if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
  scriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: stub(remote) })).result.identifier;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  const before = await ev(`performance.timeOrigin`);
  await send("Page.reload", { ignoreCache: true });
  for (let i = 0; i < 300; i++) {
    const now = await ev(`performance.timeOrigin`);
    if (typeof now === "number" && now !== before) break;
    await sleep(50);
  }
  if (mobile) await waitFor(`!!document.querySelector('.mobile-bar')`, 20000);
  else await waitBoot(ev);
  await send("Page.bringToFront");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (let i = 0; i < 50; i++) {
    if ((await ev(`(async () => { try { await ${W}; await ${S}; await ${Q}; ${remote ? `await ${SNAP};` : ""} return true; } catch { return false; } })()`)) === true) break;
    await sleep(300);
  }
  await sleep(800);
  errors.length = 0;
};

// ── 도우미 ────────────────────────────────────────────────────────────────────────
let cur = null;
const Qel = () => `document.querySelector('[data-query-pane="${cur}"]')`;
const IN = (sel) => `${Qel()}?.querySelector(${q(sel)})`;
const TABS = () => `(document.querySelector('[data-pane-head="${cur}"]')?.querySelector('[data-query-tabs]') ?? ${Qel()}?.querySelector('[data-query-tabs]'))`;
const DT = () => `${Qel()}?.querySelector('.data-tab.on [data-query-data]')`;
const CELL = (r, c) => `${DT()}?.querySelector('[data-query-result] .row[data-r="${r}"] .cell[data-c="${c}"]')`;
const PH = `document.querySelector('.mirror-placeholder')`;
const TAKE = `document.querySelector('[data-mirror-take]')`;
const LENT = () => IN('[data-query-banner="lent"]');
const TAKE_BACK = () => IN("[data-query-take-back]");
const callCount = () => ev(`window.__calls.length`);
const callsSince = (cmd, from) => evj(`JSON.stringify(window.__calls.slice(${from}).filter((c) => c[0] === '${cmd}').map((c) => c[1]))`);
/** `db_open` 인자 중 판정에 쓰는 칸 — `takeover` 칸이 없으면 null */
const opensSince = async (from) =>
  (await callsSince("db_open", from)).map((a) => ({ stream: a.stream, reattachOnly: a.reattachOnly, takeover: "takeover" in a ? a.takeover : null }));
const rectOf = (expr) =>
  evj(`(() => { const e = ${expr}; if (!e) return 'null'; const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }); })()`);
/** 진짜 마우스 — 자리가 가라앉은 뒤 가운데 */
const clickEl = async (expr, count = 1) => {
  let r = await rectOf(expr);
  for (let i = 0; i < 10 && r; i++) {
    await sleep(80);
    const r2 = await rectOf(expr);
    if (r2 && r2.x === r.x && r2.y === r.y) break;
    r = r2;
  }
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
/** 오른쪽 위 토스트가 덮을 수 있는 단추([되찾기] — 배너 오른쪽 끝)는 DOM click 으로 누른다 */
const domClick = async (expr) => {
  const ok = await ev(`(() => { const e = ${expr}; if (!e) return false; e.click(); return true; })()`);
  await sleep(250);
  return ok === true;
};
const toastHas = (text) => ev(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes(${q(text)}))`);
const panes = () =>
  evj(`(async () => { const w = await ${W}; const s = await ${S};
    return JSON.stringify(w.residentWindowTabs().flatMap((t) => s.listPanes(t.root)).map((p) => ({ id: p.id, kind: p.kind, tileKey: p.tileKey ?? null, query: p.query ?? null }))); })()`);
const tabsShape = () =>
  evj(`(() => { const t = ${TABS()}; if (!t) return 'null'; const xs = [...t.querySelectorAll('[data-query-tab-n]')];
    return JSON.stringify({ names: xs.map((x) => (x.querySelector('.stab-name')?.textContent ?? '').trim()), on: xs.find((x) => x.getAttribute('aria-selected') === 'true')?.dataset.queryTabN ?? null }); })()`);
const editorText = () => ev(`${IN(".cm-content")}?.textContent ?? null`);
const state = () => ev(`${Qel()}?.getAttribute('data-query-state') ?? null`);
const emitDb = (payload) => ev(`window.__emit('db-state', ${q(payload)})`);
/** 거울에 탭 하나 — 타일 하나, 또는 둘이면 좌우로 나눈다(첫 타일이 초점) */
const pushMirror = (pane, other = null) =>
  ev(`(async () => {
    const s = await ${SNAP};
    const leaf = (p) => ({ type: 'leaf', pane: p });
    const root = ${q(other)} === null ? leaf(${q(pane)}) : { type: 'split', dir: 'row', ratio: 0.5, a: leaf(${q(pane)}), b: leaf(${q(other)}) };
    const tab = { id: 'home-tab', title: 'q', tabKey: 'tk', workspaceId: 'w1', root };
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs: [tab], activeTabId: 'home-tab', focusOf: () => ${q(pane.id)} }));
    return true;
  })()`);
let c0 = 0;
const errorsCheck = (name) => {
  const fresh = errors.filter((e) => !/binding_property_non_reactive/.test(e));
  if (errors.length !== fresh.length) observe(`${name} — 기존 경고(데이터 탭 dataRefs 의 binding_property_non_reactive) 수`, errors.length - fresh.length);
  if (fresh.length) console.log("ERRORS\n  " + fresh.join("\n  "));
  check(`H ${name} — 콘솔 오류 · 예외 · Svelte 경고 0`, fresh, []);
};

if (ONLY === null) {
  // ══════════════════════════════════════════════════════════════════════════════════
  // 판 1 — 메인 PC 창(E · F · G)
  // ══════════════════════════════════════════════════════════════════════════════════
  await bootPage({ remote: false, width: 1400, height: 900 });
  await ev(`(async () => { const m = await ${Q}; m.openQueryTile(${q(CONN.id)}, ${q(CONN.name)}); return true; })()`);
  await sleep(1200);
  cur = (await panes()).find((p) => p.kind === "query")?.id ?? null;
  check("E (준비) 쿼리 타일 · 연결 열림", [typeof cur === "string", await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 8000)], [true, true]);
  const firstOpen = (await callsSince("db_open", 0))[0] ?? {};
  const stream = firstOpen.stream ?? "";
  const tileKey = stream.replace(/^query:/, "");
  check("E (준비) 메인 PC 의 처음 열기 = 다시 붙기 · takeover 칸 없음", [/^query:.+/.test(stream), firstOpen.reattachOnly, "takeover" in firstOpen], [true, true, false]);
  await ev(`(() => { const c = ${IN(".cm-content")}; c?.focus(); return !!c; })()`);
  await typeText("select 'main'");
  await sleep(1000);

  // E 빌려줌 — 남의 회차 · remote:true
  let lease = await ev(`window.__lastLease`);
  await emitDb({ stream, state: "moved", lease: lease + 1, window: "remote-h-1", remote: true });
  check("E moved{remote:true} = 빌려준 배너", await waitFor(`!!${LENT()}`, 3000), true);
  const lentShape = await evj(`(() => { const p = ${Qel()}; const b = ${LENT()}; const ed = ${IN(".cm-content")}; const run = ${IN("[data-query-run]")};
    return JSON.stringify({ state: p?.getAttribute('data-query-state'), text: (b?.querySelector('.msg')?.textContent ?? '').trim(), role: b?.getAttribute('role') ?? null,
      takeBack: (${TAKE_BACK()}?.textContent ?? '').trim(), alert: !!p?.querySelector('[role="alert"].banner'), readonly: ed?.getAttribute('aria-readonly') ?? null,
      runOff: run ? run.disabled : 'missing', tabsInert: ${TABS()}?.inert === true, dim: !!p?.querySelector('.main.lent') }); })()`);
  check("E 빌려준 상태 — 배너 글 · role=status · [되찾기] · 오류 배너 없음", [lentShape?.state, lentShape?.text, lentShape?.role, lentShape?.takeBack, lentShape?.alert],
    ["closed", "원격 창에서 사용 중입니다.", "status", "되찾기", false]);
  check("E 빌려준 상태 — 편집기 읽기 전용(aria-readonly) · 실행 꺼짐 · 탭 줄 inert · 본문 흐림", [lentShape?.readonly, lentShape?.runOff, lentShape?.tabsInert, lentShape?.dim],
    ["true", true, true, true]);
  await ev(`(() => { const c = ${IN(".cm-content")}; c?.focus(); return !!c; })()`);
  await typeText("zzz");
  observe("E 빌려준 동안 편집기에 친 글이 들어가지 않음(readOnly — CodeMirror 입력 경로)", !(await editorText())?.includes("zzz"));
  await shot("qt3-main-lent.png");

  // E 빌려준 동안 온 queryTabs = 명세에 적는다 → [되찾기] 가 그 탭 · 글로 선다
  const REMOTE_SCRIPTS = [{ n: 1, title: "원격 글", sql: "select 42" }];
  check("E (준비) 원격 요청 받기 통로가 열려 있다", await ev(`window.__inbox !== null`), true);
  await ev(`window.__inboxPush({ id: 7, device: 'phone', request: ${q({ op: "queryTabs", tile: `k:${tileKey}`, scripts: REMOTE_SCRIPTS, active: 1 })} })`);
  await waitFor(`window.__responds.some((r) => r.id === 7)`, 3000);
  check("E 빌려준 동안 queryTabs — 답 error null · 명세에 적힘",
    [await evj(`JSON.stringify(window.__responds.find((r) => r.id === 7)?.error ?? null)`), (await panes()).find((p) => p.id === cur)?.query?.scripts ?? null],
    [null, REMOTE_SCRIPTS]);
  c0 = await callCount();
  await domClick(TAKE_BACK());
  await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 5000);
  check("E [되찾기] = db_open(takeover:true) 한 번(같은 stream) · 연결됨 · 배너 걷힘",
    [await opensSince(c0), await state(), await ev(`!${LENT()}`)],
    [[{ stream, reattachOnly: true, takeover: true }], "open", true]);
  check("E [되찾기] 뒤 탭 · 글 = 원격 창이 보낸 것 · 편집기 다시 쓰기 가능", [await tabsShape(), await editorText(), await ev(`${IN(".cm-content")}?.getAttribute('aria-readonly') ?? null`)],
    [{ names: ["원격 글"], on: "1" }, "select 42", null]);

  // E 쥔 동안 온 queryTabs 는 적지 않는다
  await ev(`window.__inboxPush({ id: 8, device: 'phone', request: ${q({ op: "queryTabs", tile: `k:${tileKey}`, scripts: [{ n: 1, title: "낡은 글", sql: "select 0" }], active: 1 })} })`);
  await waitFor(`window.__responds.some((r) => r.id === 8)`, 3000);
  check("E 쥔 동안 온 queryTabs — 답 error null · 명세 그대로",
    [await evj(`JSON.stringify(window.__responds.find((r) => r.id === 8)?.error ?? null)`), ((await panes()).find((p) => p.id === cur)?.query?.scripts ?? []).map((s) => s.title ?? null)],
    [null, ["원격 글"]]);

  // E 바쁨 — [takeover-busy] 면 빌려준 상태 그대로 + 바쁨 안내
  lease = await ev(`window.__lastLease`);
  await emitDb({ stream, state: "moved", lease: lease + 5, window: "remote-h-1", remote: true });
  await waitFor(`!!${LENT()}`, 3000);
  await ev(`window.__takeBusy = true`);
  c0 = await callCount();
  await domClick(TAKE_BACK());
  await waitFor(`window.__calls.slice(${c0}).some((c) => c[0] === 'db_open')`, 3000);
  await sleep(500);
  check("E 바쁨 — db_open(takeover) 한 번 · 빌려준 배너 · [되찾기] 그대로 · 오류 배너 없음",
    [await opensSince(c0), await ev(`!!${LENT()}`), await ev(`!!${TAKE_BACK()}`), await ev(`!!${Qel()}?.querySelector('[role="alert"].banner')`)],
    [[{ stream, reattachOnly: true, takeover: true }], true, true, false]);
  check("E 바쁨 — 안내 토스트", await waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('원격 창에서 쿼리가 도는 중이라'))`, 3000), true);
  await ev(`window.__takeBusy = false`);

  // F returned — 보통 열기(takeover 없음)로 다시 붙는다
  c0 = await callCount();
  await emitDb({ stream, state: "returned" });
  await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 5000);
  check("F returned = 보통 열기 한 번(takeover 칸 없음) · 연결됨 · 배너 걷힘", [await opensSince(c0), await state(), await ev(`!${LENT()}`)],
    [[{ stream, reattachOnly: true, takeover: null }], "open", true]);
  c0 = await callCount();
  await emitDb({ stream, state: "returned" });
  await sleep(500);
  check("F 쥔 동안 온 returned 는 무시(열기 없음)", (await opensSince(c0)).length, 0);

  // G 처음 열기가 [db-lent] — 조용히 빌려준 상태
  await ev(`window.__lentOpen = true`);
  const before = new Set((await panes()).filter((p) => p.kind === "query").map((p) => p.id));
  c0 = await callCount();
  await ev(`(async () => { const m = await ${Q}; m.openQueryTile(${q(CONN.id)}, ${q(CONN.name)}); return true; })()`);
  await sleep(1200);
  const firstTile = cur;
  cur = (await panes()).find((p) => p.kind === "query" && !before.has(p.id))?.id ?? null;
  check("G (준비) 새 쿼리 타일", typeof cur === "string", true);
  await waitFor(`!!${LENT()}`, 5000);
  const gOpens = await opensSince(c0);
  check("G [db-lent] = 빌려준 배너 · [되찾기] · 오류 배너 · 바쁨 안내 없음",
    [await state(), await ev(`!!${LENT()}`), await ev(`!!${TAKE_BACK()}`), await ev(`!!${Qel()}?.querySelector('[role="alert"].banner')`), gOpens.length, gOpens[0]?.takeover ?? null],
    ["closed", true, true, false, 1, null]);
  await ev(`window.__lentOpen = false`);
  c0 = await callCount();
  await domClick(TAKE_BACK());
  await waitFor(`${Qel()}?.getAttribute('data-query-state') === 'open'`, 5000);
  check("G [되찾기] = takeover 열기 한 번 · 연결됨", [(await opensSince(c0)).map((o) => o.takeover), await state()], [[true], "open"]);
  cur = firstTile;
  check("E (뒤) 앞 타일은 그대로 연결됨", await state(), "open");
  errorsCheck("메인 PC 창");

  // ══════════════════════════════════════════════════════════════════════════════════
  // 판 2 — 원격 창(넓은 창 · A · B · D · C)
  // ══════════════════════════════════════════════════════════════════════════════════
  await bootPage({ remote: true, width: 1280, height: 860 });
  await pushMirror(MIRROR_QUERY);
  check("A 자리 표시 + [가져오기]", await waitFor(`!!${PH} && !!${TAKE}`, 8000), true);
  const phShape = await evj(`(() => { const p = ${PH}; if (!p) return 'null'; const t = (s) => (p.querySelector(s)?.textContent ?? '').trim();
    return JSON.stringify({ title: t('.title'), detail: t('.detail'), body: t('.body'), take: (${TAKE}?.textContent ?? '').trim(), openOwn: !!p.querySelector('.open'),
      ownText: p.textContent.includes('따로 열기'), query: !!document.querySelector('[data-query-pane]') }); })()`);
  check("A 자리 표시 — 연결 이름 · '메인 PC 에서 사용 중입니다.' · 단추 [가져오기] · [따로 열기] 없음 · 쿼리 타일 없음",
    [phShape?.detail, phShape?.body, phShape?.take, phShape?.openOwn, phShape?.ownText, phShape?.query], ["shop", "메인 PC 에서 사용 중입니다.", "가져오기", false, false, false]);
  observe("A 자리 표시 제목", phShape?.title);
  check("A 누르기 전 db_open 없음", (await callsSince("db_open", 0)).length, 0);
  await shot("qt1-remote-placeholder.png");

  // B 바쁨 — 자리 표시로 돌아가고 바쁨 안내
  await ev(`window.__takeBusy = true`);
  c0 = await callCount();
  await clickEl(TAKE);
  await waitFor(`window.__calls.slice(${c0}).some((c) => c[0] === 'db_open')`, 5000);
  await waitFor(`!!${TAKE} && !document.querySelector('[data-query-pane]')`, 5000);
  check("B [takeover-busy] — db_open(takeover) 한 번 · 자리 표시 · [가져오기] 다시 · 쿼리 타일 없음",
    [(await opensSince(c0)).map((o) => [o.stream, o.takeover]), await ev(`!!${PH}`), await ev(`!!${TAKE}`), await ev(`!document.querySelector('[data-query-pane]')`)],
    [[["query:qk1", true]], true, true, true]);
  check("B 바쁨 안내 토스트", await waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('메인 PC 에서 쿼리가 도는 중이라'))`, 3000), true);
  await ev(`window.__takeBusy = false`);

  // A 가져오기
  c0 = await callCount();
  await clickEl(TAKE);
  await waitFor(`!!document.querySelector('[data-query-pane]')?.matches('[data-query-state="open"]')`, 8000);
  cur = await ev(`document.querySelector('[data-query-pane]')?.dataset.queryPane ?? null`);
  check("A [가져오기] = db_open(takeover:true · 같은 tileKey 의 stream) 한 번 · 연결됨", [await opensSince(c0), await state()],
    [[{ stream: "query:qk1", reattachOnly: true, takeover: true }], "open"]);
  const takenShape = await evj(`(() => { const p = ${Qel()}; const run = ${IN("[data-query-run]")};
    return JSON.stringify({ ph: !!${PH}, editor: !!${IN(".cm-content")}, readonly: ${IN(".cm-content")}?.getAttribute('aria-readonly') ?? null, run: run ? !run.disabled : 'missing',
      lent: !!${LENT()}, takeBack: !!${TAKE_BACK()} }); })()`);
  check("A 가져온 뒤 — 자리 표시 없음 · 편집기(쓰기 가능) · 실행 단추 켜짐 · 빌려준 배너 · [되찾기] 없음", takenShape,
    { ph: false, editor: true, readonly: null, run: true, lent: false, takeBack: false });
  check("A 스크립트 탭 = 거울의 것(이름 · 고른 탭 2) · 편집기 글 = 그 탭의 글", [await tabsShape(), await editorText()],
    [{ names: ["메인 글", "둘째", "orders"], on: "2" }, "select 2 from orders"]);
  await shot("qt2-remote-taken.png");

  // D 탭 더하기 = mirror_request{queryTabs}
  const r0 = await ev(`window.__requests.length`);
  await ev(`(() => { const b = ${TABS()}?.querySelector('[data-query-tab-add]'); b?.click(); return !!b; })()`);
  await waitFor(`window.__requests.slice(${r0}).some((r) => r.op === 'queryTabs')`, 3000);
  await sleep(300);
  const qtReqs = await evj(`JSON.stringify(window.__requests.slice(${r0}).filter((r) => r.op === 'queryTabs'))`);
  const lastReq = qtReqs.at(-1) ?? {};
  const newOn = (await tabsShape())?.on;
  check("D 탭 더하기 → queryTabs 요청 — 대상 k:qk1 · 탭 넷 · 고른 탭 = 새 탭",
    [lastReq.tile, (lastReq.scripts ?? []).map((s) => s.n), String(lastReq.active), Object.keys(lastReq).sort()],
    ["k:qk1", [1, 2, 3, Number(newOn)], newOn, ["active", "op", "scripts", "tile"]]);
  observe("D queryTabs 요청 수(탭 더하기 한 번)", qtReqs.length);

  // D 데이터 탭 셀 편집 → db_edit_apply
  await clickEl(`${TABS()}?.querySelector('[data-query-tab-data]')`);
  await waitFor(`!!${DT()}?.querySelector('[data-query-result] .row[data-r="1"]')`, 6000);
  await waitFor(`window.__calls.some((c) => c[0] === 'db_table_detail' && c[1].table === 'orders')`, 4000);
  await sleep(500);
  check("D 데이터 탭 — 편집 막힘 띠 없음", await ev(`!${DT()}?.querySelector('[data-query-edit-blocked]')`), true);
  await dblEl(CELL(1, 2));
  const inputUp = await waitFor(`!!${DT()}?.querySelector('[data-query-cell-input]')`, 2000);
  check("D 두 번 누르기 = 칸 안 입력 칸(편집 잠기지 않음)", inputUp, true);
  if (inputUp) {
    await typeText("remote");
    await key("Enter");
    c0 = await callCount();
    await clickEl(`${DT()}?.querySelector('[data-query-edit-apply]')`);
    await waitFor(`window.__calls.slice(${c0}).some((c) => c[0] === 'db_edit_apply')`, 4000);
    check("D [적용] = db_edit_apply 한 번 · 그 문장", (await callsSince("db_edit_apply", c0)).map((a) => a.statements),
      [[`UPDATE "public"."orders" SET "status" = 'remote' WHERE "id" = 2`]]);
  }

  // C 내 회차의 moved 는 무시 · 남의 회차는 자리 표시로
  const myLease = await ev(`window.__lastLease`);
  await emitDb({ stream: "query:qk1", state: "moved", lease: myLease, window: "remote-h-1", remote: true });
  await sleep(600);
  check("C 내 회차의 moved = 무시(쿼리 타일 · 연결 그대로)", [await ev(`!!${Qel()}`), await state(), await ev(`!${PH}`)], [true, "open", true]);
  c0 = await callCount();
  await emitDb({ stream: "query:qk1", state: "moved", lease: myLease + 1, window: "main", remote: false });
  await waitFor(`!!${TAKE} && !document.querySelector('[data-query-pane]')`, 5000);
  await sleep(400);
  check("C 남의 회차의 moved = 자리 표시 · [가져오기] · 쿼리 타일 없음 · db_close 없음(메인 PC 연결을 닫지 않는다)",
    [await ev(`!!${PH}`), await ev(`!!${TAKE}`), await ev(`!document.querySelector('[data-query-pane]')`), (await callsSince("db_close", c0)).length], [true, true, true, 0]);
  c0 = await callCount();
  await clickEl(TAKE);
  await waitFor(`!!document.querySelector('[data-query-pane]')?.matches('[data-query-state="open"]')`, 8000);
  check("C 다시 [가져오기] = takeover 열기 한 번 · 연결됨", [(await opensSince(c0)).map((o) => o.takeover), await ev(`document.querySelector('[data-query-pane]')?.getAttribute('data-query-state') ?? null`)],
    [[true], "open"]);
  errorsCheck("원격 창");
}

// ══════════════════════════════════════════════════════════════════════════════════
// 판 2b — 원격 창의 브라우저 타일 자리 표시 · 링크 · 로컬 서버 보기(중계)
//   R1 루프백 http + 중계 켜짐 = 안내 글 + 단추 둘 — [여기서 보기](강조) · [새 탭에서 열기](보통) · 옛 [이 기기에서 열기] 없음
//   R2 [새 탭에서 열기] = 빈 창 → remote_relay_ticket(그 주소) → opener 끊고 → 표 주소로(창은 진짜로 열지 않는다 — `window.open` 가짜)
//   R3 표 거절 = 그 창 닫음 · 대괄호 뗀 오류 줄
//   V1 [여기서 보기] = 표 한 번 → 틀(sandbox 에 allow-top-navigation* · allow-popups-to-escape-sandbox 없음 · allow 빈 값 ·
//      referrerpolicy no-referrer · src = 표 주소) · 얇은 줄(대상 · 새로고침 · 새 탭 · 닫기) · 저절로 띄우지 않음
//   V2 새로고침 = 처음 주소로 표를 다시 받아 새 틀 · 거절 = 누르기 전 화면 + 오류 줄
//   V3 닫기 = 누르기 전 화면(틀 없음)
//   V4 자리 넷 — 다른 대상 둘은 나란히 · 선 자리가 하나면 다른 대상이 가져가고 앞 타일은 누르기 전(안내 글 없음) · 같은 대상 타일 둘은 함께
//   V5 링크 · 새 탭 — 같은 대상이면 그대로 · 빈 자리가 있으면 다른 대상도 틀을 걷지 않음 · 그 자리를 갈아 끼우면 걷힌다
//   R4 중계 꺼짐(5초 폴링) = 안내 글만 · 단추 없음(보던 틀도 걷힘)
//   R5 루프백이 아닌 주소 = 지금 그대로([이 기기에서 열기] = 그 주소를 noopener 로)
//   R6 링크(openWebLink) — 중계 켜짐 = 같은 길 · 꺼진 줄 알면 지금 그대로(opener|open_url)
// ══════════════════════════════════════════════════════════════════════════════════
if (ONLY !== null) await bootPage({ remote: true, width: 1280, height: 860 });
const FAKE_OPEN = `(() => {
  window.__opened = [];
  window.open = (u, n, f) => {
    const w = { opener: window, log: [['open', u, n ?? null, f ?? null]] };
    w.location = { replace: (x) => w.log.push(['go', x, w.opener === null]) };
    w.close = () => w.log.push(['close']);
    window.__opened.push(w);
    return w;
  };
  return true;
})()`;
const opened = () => evj(`JSON.stringify(window.__opened.map((w) => w.log))`);
const WEB = (url, id = "home-w1", title = "Vite App") => ({ id, kind: "web", tileKey: `k-${id}`, web: { url, title } });
const RELAY_OPEN = `document.querySelector('[data-mirror-relay-open]')`;
const RELAY_VIEW = `document.querySelector('[data-mirror-relay-view]')`;
const FRAME = `document.querySelector('[data-mirror-relay-frame]')`;
const LOCAL_URL = "http://localhost:5173/";
const TICKET_URL = "http://127.0.0.1:9/.aynx-relay/open?t=T1";
const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads";
/** 거울 타일의 상자 — 원격 창의 pane id 는 메인 PC id 앞에 접두 한 글자(`hhome-…`)라 끝으로 맞춘다 */
const BOX = (id) => `document.querySelector('.pane-box[data-pane$="${id}"]')`;
const IN_BOX = (id, sel) => `${BOX(id)}?.querySelector(${q(sel)})`;
const frameShape = (expr = FRAME) =>
  evj(`(() => { const f = ${expr}; if (!f) return 'null'; const sb = f.getAttribute('sandbox') ?? '';
    return JSON.stringify({ sandbox: sb, topNav: /allow-top-navigation/.test(sb), escape: /allow-popups-to-escape-sandbox/.test(sb), allow: f.getAttribute('allow'),
      referrer: f.getAttribute('referrerpolicy'), src: f.getAttribute('src'), title: f.getAttribute('title') }); })()`);
await ev(FAKE_OPEN);
await pushMirror(WEB(LOCAL_URL));
check("R1 루프백 http + 중계 켜짐 = 단추 둘", await waitFor(`!!${RELAY_OPEN} && !!${RELAY_VIEW}`, 8000), true);
const r1 = await evj(`(() => { const p = ${PH}; if (!p) return 'null'; return JSON.stringify({ body: (p.querySelector('.body')?.textContent ?? '').trim(),
  view: (${RELAY_VIEW}?.textContent ?? '').trim(), viewAccent: !!${RELAY_VIEW}?.matches('.take'),
  tab: (${RELAY_OPEN}?.textContent ?? '').trim(), tabPlain: !!${RELAY_OPEN}?.matches('.open'),
  buttons: p.querySelectorAll('button').length, oldText: p.textContent.includes('이 기기에서 열기'), url: (p.querySelector('.url')?.textContent ?? '').trim() }); })()`);
check("R1 글 · [여기서 보기](강조) · [새 탭에서 열기](보통) · 단추 둘뿐 · 옛 단추 없음 · 주소 줄", r1, {
  body: "메인 PC 의 로컬 서버입니다. 이 기기에서 메인 PC 를 거쳐 엽니다.",
  view: "여기서 보기",
  viewAccent: true,
  tab: "새 탭에서 열기",
  tabPlain: true,
  buttons: 2,
  oldText: false,
  url: LOCAL_URL,
});
check("R1 저절로 띄우지 않음 — 틀 · 표 없음", [await ev(`!${FRAME}`), (await callsSince("remote_relay_ticket", 0)).length], [true, 0]);
await shot("qt5-remote-relay-placeholder.png");
c0 = await callCount();
await domClick(RELAY_OPEN);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
check("R2 빈 창 먼저(noopener 없음) → opener 끊고 표 주소로", await opened(), [[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]]);
check("R2 remote_relay_ticket 한 번 · 그 주소", await callsSince("remote_relay_ticket", c0), [{ url: LOCAL_URL }]);
await ev(`window.__opened = []; window.__ticketReject = '[relay-app-port] 5173 포트는 Aynx 가 쓰고 있어 열 수 없습니다.'; true`);
await domClick(RELAY_OPEN);
await waitFor(`!!document.querySelector('[data-mirror-relay-error]')`, 3000);
check("R3 표 거절 = 창 닫음 · 오류 줄(대괄호 뗌)", [await opened(), await ev(`document.querySelector('[data-mirror-relay-error]')?.textContent.trim() ?? null`)],
  [[[["open", "about:blank", "_blank", null], ["close"]]], "5173 포트는 Aynx 가 쓰고 있어 열 수 없습니다."]);
// [여기서 보기] 도 같은 거절 = 틀 없이 누르기 전 + 오류 줄
await domClick(RELAY_VIEW);
await sleep(300);
check("R3 [여기서 보기] 거절 = 틀 없음 · 단추 둘 · 오류 줄", [await ev(`!${FRAME}`), await ev(`!!${RELAY_VIEW} && !!${RELAY_OPEN}`),
  await ev(`document.querySelector('[data-mirror-relay-error]')?.textContent.trim() ?? null`)], [true, true, "5173 포트는 Aynx 가 쓰고 있어 열 수 없습니다."]);
await ev(`window.__ticketReject = null; true`);

// V1 [여기서 보기]
c0 = await callCount();
await clickEl(RELAY_VIEW);
await waitFor(`!!${FRAME}`, 3000);
check("V1 [여기서 보기] = 표 한 번(그 주소) · 자리 표시 걷힘 · 오류 줄 걷힘",
  [await callsSince("remote_relay_ticket", c0), await ev(`!${PH}`), await ev(`!document.querySelector('[data-mirror-relay-error]')`)], [[{ url: LOCAL_URL }], true, true]);
check("V1 틀 — sandbox · 위로 가기 없음 · 탈출 없음 · allow 빈 값 · no-referrer · src = 표 주소", await frameShape(), {
  sandbox: SANDBOX, topNav: false, escape: false, allow: "", referrer: "no-referrer", src: TICKET_URL, title: "메인 PC 의 로컬 서버 localhost:5173",
});
const bar = await evj(`(() => { const b = document.querySelector('[data-mirror-relay-bar]'); if (!b) return 'null';
  return JSON.stringify({ where: (b.querySelector('.where')?.textContent ?? '').replace(/\\s+/g, ' ').trim(), reload: !!b.querySelector('[data-mirror-relay-reload]'),
    tab: !!b.querySelector('[data-mirror-relay-tab]'), close: !!b.querySelector('[data-mirror-relay-close]'),
    reloadTip: b.querySelector('[data-mirror-relay-reload]')?.title.split('\\n')[0] ?? null }); })()`);
check("V1 얇은 줄 — 대상 · 메인 PC · 새로고침 · 새 탭 · 닫기", bar, { where: "localhost:5173· 메인 PC", reload: true, tab: true, close: true, reloadTip: "새로고침" });
await shot("qt7-remote-relay-view.png");

// V2 새로고침 — 처음 주소로 표를 다시 · 새 틀
await ev(`window.__ticketUrl = 'http://127.0.0.1:9/.aynx-relay/open?t=T2'; true`);
c0 = await callCount();
await domClick(`document.querySelector('[data-mirror-relay-reload]')`);
await waitFor(`${FRAME}?.getAttribute('src')?.endsWith('T2') === true`, 3000);
check("V2 새로고침 = 처음 주소로 표 한 번 · 틀 src = 새 표", [await callsSince("remote_relay_ticket", c0), await ev(`${FRAME}?.getAttribute('src') ?? null`)],
  [[{ url: LOCAL_URL }], "http://127.0.0.1:9/.aynx-relay/open?t=T2"]);
await ev(`window.__ticketUrl = undefined; window.__ticketReject = '[relay-target] 대상 서버에 닿지 못했습니다.'; true`);
await domClick(`document.querySelector('[data-mirror-relay-reload]')`);
await waitFor(`!${FRAME} && !!document.querySelector('[data-mirror-relay-error]')`, 3000);
check("V2 새로고침 거절 = 누르기 전 화면 · 단추 둘 · 오류 줄", [await ev(`!${FRAME}`), await ev(`!!${RELAY_VIEW} && !!${RELAY_OPEN}`),
  await ev(`document.querySelector('[data-mirror-relay-error]')?.textContent.trim() ?? null`)], [true, true, "대상 서버에 닿지 못했습니다."]);
await ev(`window.__ticketReject = null; true`);

// V3 닫기
await clickEl(RELAY_VIEW);
await waitFor(`!!${FRAME}`, 3000);
await domClick(`document.querySelector('[data-mirror-relay-close]')`);
await sleep(200);
check("V3 닫기 = 누르기 전 화면(틀 없음 · 단추 둘 · 안내 글)", [await ev(`!${FRAME}`), await ev(`!!${RELAY_VIEW} && !!${RELAY_OPEN}`),
  await ev(`(${PH}?.querySelector('.body')?.textContent ?? '').trim()`)], [true, true, "메인 PC 의 로컬 서버입니다. 이 기기에서 메인 PC 를 거쳐 엽니다."]);

// H1 메인 PC 가 연 로컬 html 타일 — 같은 단추 둘 · html 안내 글 · [새 탭에서 열기] = 그 file 주소로 표 한 번
const PAGE_URL = "file:///C:/proj/out/report.html";
await pushMirror(WEB(PAGE_URL, "home-wh", "report.html"));
check("H1 로컬 html 타일 = 단추 둘", await waitFor(`!!${IN_BOX("home-wh", "[data-mirror-relay-view]")} && !!${IN_BOX("home-wh", "[data-mirror-relay-open]")}`, 8000), true);
check("H1 html 안내 글", await ev(`(${BOX("home-wh")}?.querySelector('.body')?.textContent ?? '').trim()`),
  "메인 PC 의 html 파일입니다. 이 기기에서 메인 PC 를 거쳐 읽기 전용으로 엽니다.");
await ev(`window.__opened = []; true`);
c0 = await callCount();
await domClick(IN_BOX("home-wh", "[data-mirror-relay-open]"));
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
check("H1 [새 탭에서 열기] = 빈 창 → 표(그 file 주소) → 표 주소", [await opened(), await callsSince("remote_relay_ticket", c0)],
  [[[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]], [{ url: PAGE_URL }]]);
await clickEl(IN_BOX("home-wh", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wh", "[data-mirror-relay-frame]")}`, 3000);
check("H1 [여기서 보기] = 틀 · 제목에 파일 이름", (await frameShape(IN_BOX("home-wh", "[data-mirror-relay-frame]")))?.title ?? null, "메인 PC 의 html 파일 report.html");
await ev(`window.__opened = []; true`);

// V4 자리 넷 — 다른 대상 둘은 나란히 · 선 자리가 하나면 가져가기 · 같은 대상은 함께
await ev(`window.__placed = []; window.__slotCap = 4; true`);
await pushMirror(WEB(LOCAL_URL, "home-wa", "App A"), WEB("http://localhost:8080/", "home-wb", "API B"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-view]")} && !!${IN_BOX("home-wb", "[data-mirror-relay-view]")}`, 8000);
await clickEl(IN_BOX("home-wa", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`, 3000);
check("V4 (준비) A 가 5173 을 보는 중 · B 는 누르기 전", [await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`), await ev(`!!${IN_BOX("home-wb", "[data-mirror-relay-view]")}`)], [true, true]);
await clickEl(IN_BOX("home-wb", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wb", "[data-mirror-relay-frame]")}`, 3000);
await sleep(200);
check("V4 자리 넷 — B(8080)는 다른 자리 · A 와 B 가 나란히", [await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`), await ev(`!!${IN_BOX("home-wb", "[data-mirror-relay-frame]")}`),
  await ev(`window.__placed.map((p) => p.port + '=' + p.key).sort().join(' ')`)], [true, true, "8443=localhost:5173 8444=localhost:8080"]);
await shot("qt8-remote-relay-side.png");
// 선 자리가 하나(8444–8446 을 건너뛴 경우) — 한 대상씩 가져가기
await domClick(`${BOX("home-wa")}?.querySelector('[data-mirror-relay-close]')`);
await domClick(`${BOX("home-wb")}?.querySelector('[data-mirror-relay-close]')`);
await ev(`window.__placed = []; window.__slotCap = 1; true`);
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-view]")} && !!${IN_BOX("home-wb", "[data-mirror-relay-view]")}`, 3000);
await clickEl(IN_BOX("home-wa", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`, 3000);
await clickEl(IN_BOX("home-wb", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wb", "[data-mirror-relay-frame]")} && !${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`, 3000);
const v4 = await evj(`JSON.stringify({ aFrame: !!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}, bFrame: !!${IN_BOX("home-wb", "[data-mirror-relay-frame]")},
  aButtons: !!${IN_BOX("home-wa", "[data-mirror-relay-view]")} && !!${IN_BOX("home-wa", "[data-mirror-relay-open]")} })`);
check("V4 자리 하나 — B 가 8443 을 가져감 · A 는 누르기 전 · 단추 둘 그대로", v4, { aFrame: false, bFrame: true, aButtons: true });
await clickEl(IN_BOX("home-wa", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")} && !${IN_BOX("home-wb", "[data-mirror-relay-frame]")}`, 3000);
check("V4 A 를 다시 누르면 가져온다 — B 는 누르기 전", [await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`),
  await ev(`!!${IN_BOX("home-wb", "[data-mirror-relay-view]")}`)], [true, true]);
await ev(`window.__slotCap = 4; true`);
// 같은 대상 둘
await pushMirror(WEB(LOCAL_URL, "home-wa", "App A"), WEB("http://localhost:5173/docs", "home-wc", "Docs C"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-view]")} && !!${IN_BOX("home-wc", "[data-mirror-relay-view]")}`, 8000);
await clickEl(IN_BOX("home-wa", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`, 3000);
c0 = await callCount();
await clickEl(IN_BOX("home-wc", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wc", "[data-mirror-relay-frame]")}`, 3000);
await sleep(200);
check("V4 같은 대상 타일 둘 = 함께 본다 · 각자 표(C 의 주소)", [await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`), await ev(`!!${IN_BOX("home-wc", "[data-mirror-relay-frame]")}`),
  await callsSince("remote_relay_ticket", c0)], [true, true, [{ url: "http://localhost:5173/docs" }]]);

// 초점 — 틀 안을 누르면 그 타일이 초점 타일(헤드리스 초점 흉내라 관찰만)
await clickEl(`${BOX("home-wa")}?.querySelector('[data-mirror-relay-bar] .where')`);
const focusedOf = () => ev(`document.querySelector('.pane-box.focused')?.dataset.pane ?? null`);
const fBefore = await focusedOf();
const fr = await rectOf(IN_BOX("home-wc", "[data-mirror-relay-frame]"));
if (fr) {
  await btn("mousePressed", fr.x, fr.y);
  await btn("mouseReleased", fr.x, fr.y);
}
await sleep(400);
observe("초점 — 틀 안을 누르기 전 → 뒤 초점 타일 · activeElement 가 틀", [fBefore, await focusedOf(), await ev(`document.activeElement?.hasAttribute('data-mirror-relay-frame') ?? false`)]);

// V5 링크로 같은 대상 = 그대로 · 다른 대상 = 틀이 걷힌다
const LINKS = importApp("app/web-links.svelte.ts");
await ev(`window.__opened = []; (async () => { (await ${LINKS}).openWebLink('http://localhost:5173/other'); return true; })()`);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
await sleep(200);
check("V5 링크 — 같은 대상(5173) = 두 틀 그대로", [await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`), await ev(`!!${IN_BOX("home-wc", "[data-mirror-relay-frame]")}`)], [true, true]);
// 빈 자리가 있으면 다른 대상(9000)은 제 자리로 — 틀은 그대로
await ev(`window.__opened = []; (async () => { (await ${LINKS}).openWebLink('http://localhost:9000/'); return true; })()`);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
await sleep(200);
check("V5 링크 — 빈 자리가 있으면 다른 대상(9000)도 두 틀 그대로", [await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`), await ev(`!!${IN_BOX("home-wc", "[data-mirror-relay-frame]")}`)], [true, true]);
// 선 자리 하나 = 그 자리를 갈아 끼움
await ev(`window.__slotCap = 1; window.__placed = window.__placed.filter((p) => p.port === 8443); true`);
await ev(`window.__opened = []; (async () => { (await ${LINKS}).openWebLink('http://localhost:8080/x'); return true; })()`);
await waitFor(`!${FRAME}`, 3000);
check("V5 링크 — 자리 하나에서 다른 대상(8080) = 두 틀 걷힘 · 누르기 전", [await ev(`!${FRAME}`),
  await ev(`document.querySelectorAll('[data-mirror-relay-view]').length`)], [true, 2]);
await clickEl(IN_BOX("home-wa", "[data-mirror-relay-view]"));
await waitFor(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`, 3000);
await ev(`window.__opened = []; true`);
await domClick(`${BOX("home-wa")}?.querySelector('[data-mirror-relay-tab]')`);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
await sleep(200);
check("V5 줄의 [새 탭] = 처음 주소로 새 창 · 같은 대상이라 틀 그대로", [await opened(), await ev(`!!${IN_BOX("home-wa", "[data-mirror-relay-frame]")}`)],
  [[[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]], true]);
await ev(`window.__slotCap = 4; true`);

// R4 중계 꺼짐 — 보던 틀도 걷힌다
await ev(`window.__relay = { ...window.__relay, enabled: false, listening: false }; true`);
check("R4 중계 꺼짐(폴링) = 안내 글만 · 단추 없음 · 틀 걷힘", await waitFor(`!!document.querySelector('[data-mirror-relay-off]') && !${RELAY_OPEN} && !${RELAY_VIEW} && !${FRAME}`, 8000), true);
check("R4 안내 글", await ev(`document.querySelector('[data-mirror-relay-off]')?.textContent.trim() ?? null`),
  "메인 PC 의 로컬 서버입니다. 메인 PC 의 설정 › 원격 접속에서 \"로컬 서버 보기\"를 켜면 이 기기에서 열 수 있습니다.");
await pushMirror(WEB(LOCAL_URL));
await waitFor(`!!document.querySelector('[data-mirror-relay-off]')`, 5000);
await shot("qt6-remote-relay-off.png");
await ev(`window.__opened = []; true`);
await pushMirror(WEB("https://example.com/"));
await waitFor(`!!${PH}?.querySelector('button.open')`, 5000);
await domClick(`${PH}?.querySelector('button.open')`);
check("R5 루프백이 아닌 주소 = 지금 그대로(그 주소를 noopener 로) · 중계 글 · 단추 없음",
  [await opened(), await ev(`!document.querySelector('[data-mirror-relay-off]') && !${RELAY_OPEN} && !${RELAY_VIEW}`)],
  [[[["open", "https://example.com/", "_blank", "noopener,noreferrer"]]], true]);
c0 = await callCount();
await ev(`window.__opened = []; (async () => { (await ${LINKS}).openWebLink('http://localhost:5173/x'); return true; })()`);
await sleep(400);
check("R6 링크 — 중계가 꺼진 줄 알면 지금 그대로(opener|open_url) · 표 없음",
  [(await callsSince("plugin:opener|open_url", c0)).map((a) => a.url), (await callsSince("remote_relay_ticket", c0)).length, await opened()],
  [["http://localhost:5173/x"], 0, []]);
await ev(`window.__relay = { ...window.__relay, enabled: true, listening: true }; true`);
await pushMirror(WEB(LOCAL_URL));
await waitFor(`!!${RELAY_OPEN}`, 8000);
c0 = await callCount();
await ev(`window.__opened = []; (async () => { (await ${LINKS}).openWebLink('http://localhost:5173/x'); return true; })()`);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
check("R6 링크 — 중계 켜짐 = 빈 창 → 표(그 주소) → 이동 · opener|open_url 없음",
  [await opened(), await callsSince("remote_relay_ticket", c0), (await callsSince("plugin:opener|open_url", c0)).length],
  [[[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]], [{ url: "http://localhost:5173/x" }], 0]);

// L — 로컬 서버 열기 상자(2026-12-08 · `LocalServerBox` · `app/local-server-open`) — 팔레트 명령 → 상자 → 포트를 적어 Enter = 같은 새 탭 길
const BOXQ = `document.querySelector('[data-local-server]')`;
const LS_INPUT = `document.querySelector('[data-ls-input]')`;
const LS_HINT = `(document.querySelector('[data-ls-hint]')?.textContent ?? '').trim()`;
const recentStored = () => evj(`localStorage.getItem('aynx.remote.relayRecent') ?? 'null'`);
const openBoxFromPalette = async () => {
  await chord("KeyP", "P", 80, CTRL | SHIFT);
  await waitFor(`!!document.querySelector('[data-palette-foot]')`, 3000);
  await typeText(">로컬");
  const row = `document.querySelector('[data-action="open-local-server"]')`;
  const found = await waitFor(`!!${row}`, 3000);
  const label = await ev(`(${row}?.querySelector('.label')?.textContent ?? '').trim()`);
  if (found) await clickEl(row);
  await waitFor(`!!${BOXQ}`, 3000);
  return { found, label };
};
await ev(`window.__opened = []; true`);
const lp = await openBoxFromPalette();
check("L 원격 창 팔레트 '>로컬' = '로컬 서버 열기…' 줄", [lp.found, lp.label.includes("로컬 서버 열기…")], [true, true]);
const boxShape = await evj(`(() => { const b = ${BOXQ}; if (!b) return 'null'; return JSON.stringify({ role: b.getAttribute('role'), focus: document.activeElement === ${LS_INPUT},
  placeholder: ${LS_INPUT}?.getAttribute('placeholder') ?? null, inputmode: ${LS_INPUT}?.getAttribute('inputmode') ?? null, keys: !!b.querySelector('[data-ls-keys]'),
  go: !!b.querySelector('[data-ls-open]'), recent: b.querySelectorAll('[data-ls-recent]').length }); })()`);
check("L 상자 — dialog · 입력 칸 포커스 · 자리 글 · inputmode url · 키 안내 줄(데스크톱) · [열기] 없음 · 최근 없음", boxShape,
  { role: "dialog", focus: true, placeholder: "포트 또는 localhost 주소", inputmode: "url", keys: true, go: false, recent: 0 });
c0 = await callCount();
await typeText("5173");
check("L '5173' 풀이 줄", await ev(LS_HINT), "새 탭으로 엽니다 · 메인 PC 의 localhost:5173");
await shot("qt11-remote-local-server-box.png");
await key("Enter");
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
await sleep(200);
check("L Enter = 빈 창 → 표(http://localhost:5173/) 한 번 → 이동 · 상자 닫힘",
  [await opened(), await callsSince("remote_relay_ticket", c0), await ev(`!${BOXQ}`)],
  [[[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]], [{ url: LOCAL_URL }], true]);
check("L 최근 = 연 주소 하나(이 브라우저의 localStorage)", await recentStored(), [LOCAL_URL]);
await ev(`window.__opened = []; true`);
await openBoxFromPalette();
const recentRow = `document.querySelector('[data-ls-recent="${LOCAL_URL}"]')`;
check("L 다시 열면 최근 줄 — localhost:5173", await ev(`(${recentRow}?.querySelector('.name')?.textContent ?? '').trim()`), "localhost:5173");
await shot("qt12-remote-local-server-recent.png");
c0 = await callCount();
await clickEl(recentRow);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
check("L 최근 줄 클릭 = 그 주소로 바로 · 상자 닫힘", [await callsSince("remote_relay_ticket", c0), await ev(`!${BOXQ}`)], [[{ url: LOCAL_URL }], true]);
// 거절된 주소는 최근에 쌓이지 않는다
await ev(`window.__opened = []; window.__ticketReject = '[relay-target] 대상 서버에 닿지 못했습니다.'; true`);
await openBoxFromPalette();
await typeText("8000/docs");
await key("Enter");
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
await sleep(300);
check("L 표 거절 = 창 닫음 · 토스트 · 최근에 넣지 않음", [await opened(), await toastHas("대상 서버에 닿지 못했습니다."), await recentStored()],
  [[[["open", "about:blank", "_blank", null], ["close"]]], true, [LOCAL_URL]]);
await ev(`window.__ticketReject = null; window.__opened = []; true`);
for (const [typed, want] of [["192.168.0.10:3000", "메인 PC 의 localhost 주소만 열 수 있습니다."], ["https://localhost", "https 주소는 열 수 없습니다. http 로 적으세요."]]) {
  await openBoxFromPalette();
  c0 = await callCount();
  await typeText(typed);
  await key("Enter");
  await sleep(200);
  check(`L 잘못된 글 '${typed}' = 창 · 표 없음 · 상자 그대로 · 까닭 줄`,
    [await opened(), (await callsSince("remote_relay_ticket", c0)).length, await ev(`!!${BOXQ}`), await ev(`document.querySelector('[data-ls-hint]')?.dataset.lsHint ?? null`), await ev(LS_HINT)],
    [[], 0, true, "err", want]);
  if (typed.startsWith("192")) await shot("qt13-remote-local-server-invalid.png");
  await key("Escape");
  check(`L Esc = 상자 닫힘('${typed}')`, await ev(`!${BOXQ}`), true);
}
await ev(`window.__relay = { ...window.__relay, enabled: false, listening: false }; true`);
await openBoxFromPalette();
check("L 중계 꺼짐 = 안내 · 입력 막힘", [await waitFor(`!!document.querySelector('[data-ls-off]')`, 8000), await ev(`${LS_INPUT}?.disabled ?? null`),
  await ev(`(document.querySelector('[data-ls-off]')?.textContent ?? '').trim()`)],
  [true, true, "로컬 서버 보기가 꺼져 있습니다. 메인 PC 의 설정 › 원격 접속에서 켜세요."]);
await shot("qt14-remote-local-server-off.png");
await key("Escape");
await ev(`window.__relay = { ...window.__relay, enabled: true, listening: true }; true`);

// S — 원격 창의 브라우저 타일(2026-12-08 2단계) — 독의 브라우저 단추 = 빈 타일 요청(주소 없음) · 빈 브라우저 타일 = 로컬 서버 보기 시작 화면
const DOCKM = importApp("app/dock.svelte.ts");
await ev(`(async () => { (await ${DOCKM}).openDock('alerts'); return true; })()`);
check("S 원격 창 독에 브라우저 단추", await waitFor(`!!document.querySelector('.dock [data-launch="web"]')`, 4000), true);
const rq0 = await ev(`window.__requests.length`);
await domClick(`document.querySelector('.dock [data-launch="web"]')`);
await waitFor(`window.__requests.length > ${rq0}`, 3000);
await sleep(200);
const webReqs = await evj(`JSON.stringify(window.__requests.slice(${rq0}))`);
check("S 브라우저 단추 = mirror_request openPane 한 번 · 종류 web · 주소 없음",
  [webReqs.length, webReqs[0]?.op, webReqs[0]?.pane], [1, "openPane", { id: "", kind: "web" }]);
const START = `document.querySelector('[data-mirror-relay-start]')`;
const S_INPUT = `document.querySelector('[data-mirror-start-input]')`;
const S_HINT = `(document.querySelector('[data-mirror-start-hint]')?.textContent ?? '').trim()`;
const S_VIEW = `${START}?.querySelector('[data-mirror-relay-view]')`;
const S_OPEN = `${START}?.querySelector('[data-mirror-relay-open]')`;
const setStartText = async (text) => {
  await ev(`(() => { const i = ${S_INPUT}; if (!i) return false; i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); return true; })()`);
  if (text) await typeText(text);
};
const BLANK = WEB("", "home-wn", "");
await pushMirror(BLANK);
check("S 빈 브라우저 타일 = 시작 화면", await waitFor(`!!${START}`, 8000), true);
const st = await evj(`(() => { const s = ${START}; if (!s) return 'null'; const t = (q) => (s.querySelector(q)?.textContent ?? '').trim();
  return JSON.stringify({ title: t('.title'), body: t('.body'), mark: !!s.querySelector('.mark'), placeholder: ${S_INPUT}?.getAttribute('placeholder') ?? null,
    viewOff: ${S_VIEW}?.disabled ?? null, openOff: ${S_OPEN}?.disabled ?? null, recent: s.querySelectorAll('[data-mirror-start-recent]').length }); })()`);
check("S 시작 화면 — 제목 · 본문 · 톤 원 · 자리 글 · 빈 글이면 단추 꺼짐 · 최근 칩(L 에서 연 것 하나)", st, {
  title: "메인 PC 의 로컬 서버 보기", body: "원격 창의 브라우저 타일은 메인 PC 에서 돌고 있는 localhost 서버를 엽니다.", mark: true,
  placeholder: "포트 또는 localhost 주소", viewOff: true, openOff: true, recent: 1,
});
observe("S 방금 연 타일(초점 타일)이면 입력 칸에 포커스 · activeElement · 초점 타일", [await ev(`document.activeElement === ${S_INPUT}`),
  await ev(`document.activeElement?.tagName + '.' + (document.activeElement?.className ?? '')`), await ev(`document.querySelector('.pane-box.focused')?.dataset.pane ?? null`)]);
await setStartText("8000/docs");
check("S '8000/docs' 풀이 줄(조사 없이)", await ev(S_HINT), "메인 PC 의 localhost:8000/docs");
await shot("qt16-remote-web-start.png");
c0 = await callCount();
const rq1 = await ev(`window.__requests.length`);
await key("Enter");
await waitFor(`!!${FRAME}`, 3000);
await sleep(200);
check("S Enter = 여기서 보기 — 표 한 번(그 주소) · 틀 src = 표 · 시작 화면 걷힘 · 메인 PC 로 가는 요청 없음",
  [await callsSince("remote_relay_ticket", c0), await ev(`${FRAME}?.getAttribute('src') ?? null`), await ev(`!${START}`), await ev(`window.__requests.length - ${rq1}`)],
  [[{ url: "http://localhost:8000/docs" }], TICKET_URL, true, 0]);
check("S 틀로 연 주소가 최근 맨 앞", (await recentStored())[0], "http://localhost:8000/docs");
check("S 얇은 줄 대상 = localhost:8000", await ev(`(document.querySelector('[data-mirror-relay-bar] .where b')?.textContent ?? '').trim()`), "localhost:8000");
await shot("qt17-remote-web-start-view.png");
await domClick(`document.querySelector('[data-mirror-relay-close]')`);
await sleep(200);
check("S ✕ = 시작 화면 · 칸에 방금 주소", [await ev(`!!${START}`), await ev(`!${FRAME}`), await ev(`${S_INPUT}?.value ?? null`)], [true, true, "8000/docs"]);
await ev(`window.__opened = []; true`);
c0 = await callCount();
await domClick(S_OPEN);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
check("S [새 탭에서 열기] = 빈 창 → 표 → 이동", [await opened(), await callsSince("remote_relay_ticket", c0)],
  [[[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]], [{ url: "http://localhost:8000/docs" }]]);
await ev(`window.__opened = []; true`);
c0 = await callCount();
await setStartText("192.168.0.10:3000");
await key("Enter");
await domClick(S_OPEN);
await sleep(200);
check("S 잘못된 글 = 표 · 창 없음 · 까닭 줄 · 단추 꺼짐",
  [(await callsSince("remote_relay_ticket", c0)).length, await opened(), await ev(`document.querySelector('[data-mirror-start-hint]')?.dataset.mirrorStartHint ?? null`), await ev(S_HINT),
    await ev(`${S_VIEW}?.disabled ?? null`), await ev(`${S_OPEN}?.disabled ?? null`)],
  [0, [], "err", "메인 PC 의 localhost 주소만 열 수 있습니다.", true, true]);
c0 = await callCount();
await clickEl(`document.querySelector('[data-mirror-start-recent="${LOCAL_URL}"]')`);
await waitFor(`!!${FRAME}`, 3000);
check("S 최근 칩 = 칸에 넣고 바로 여기서 보기", [await callsSince("remote_relay_ticket", c0), await ev(`!!${FRAME}`)], [[{ url: LOCAL_URL }], true]);
// 다른 타일로 갔다 돌아오면 — 틀은 다시 띄우지 않고 칸에는 마지막 글
await pushMirror(WEB("https://example.com/", "home-wx", "x"));
await waitFor(`!${START}`, 3000);
await pushMirror(BLANK);
await waitFor(`!!${START}`, 5000);
check("S 다시 선 시작 화면 — 틀 없음 · 칸에 이 타일의 마지막 글", [await ev(`!${FRAME}`), await ev(`${S_INPUT}?.value ?? null`)], [true, "localhost:5173"]);
await ev(`window.__relay = { ...window.__relay, enabled: false, listening: false }; true`);
check("S 중계 꺼짐 = 안내 · 입력 · 단추 막힘", [await waitFor(`!!${START}?.querySelector('[data-mirror-relay-off]')`, 8000), await ev(`${S_INPUT}?.disabled ?? null`),
  await ev(`${S_VIEW}?.disabled ?? null`), await ev(`(${START}?.querySelector('[data-mirror-relay-off]')?.textContent ?? '').trim()`)],
  [true, true, true, "로컬 서버 보기가 꺼져 있습니다. 메인 PC 의 설정 › 원격 접속에서 켜세요."]);
await shot("qt18-remote-web-start-off.png");
await ev(`window.__relay = { ...window.__relay, enabled: true, listening: true }; true`);
await waitFor(`${S_INPUT}?.disabled === false`, 8000);
// 메인 PC 가 그 타일에 주소를 넣으면 지금의 자리 표시로 · 시작 화면에서 연 틀은 걷힌다
await ev(`(() => { const i = ${S_INPUT}; i?.focus(); return true; })()`);
await key("Enter");
await waitFor(`!!${FRAME}`, 3000);
await pushMirror(WEB(LOCAL_URL, "home-wn", "Vite App"));
await waitFor(`!${FRAME} && !${START}`, 3000);
check("S 메인 PC 가 루프백 주소를 넣음 = 틀 걷힘 · 지금의 자리 표시(단추 둘)",
  [await ev(`!${FRAME}`), await ev(`!${START}`), await ev(`!!${RELAY_VIEW} && !!${RELAY_OPEN}`)], [true, true, true]);
await pushMirror(WEB("https://example.com/", "home-wn", "Example"));
await waitFor(`!!${PH}?.querySelector('button.open')`, 3000);
check("S 비 루프백 주소 = [이 기기에서 열기] · 시작 화면 없음", [await ev(`(${PH}?.querySelector('button.open')?.textContent ?? '').trim()`), await ev(`!${START}`)],
  ["이 기기에서 열기", true]);
errorsCheck("원격 창 로컬 서버 보기");

// ══════════════════════════════════════════════════════════════════════════════════
// 판 3 — 원격 폰(400x844) · A 의 자리 표시가 화면 안 · 로컬 서버 보기(단추 둘 · 틀 · 얇은 줄)가 넘치지 않음
// ══════════════════════════════════════════════════════════════════════════════════
await bootPage({ remote: true, width: 400, height: 844, mobile: true });
if (ONLY === null) {
  await pushMirror(MIRROR_QUERY);
  check("폰 자리 표시 + [가져오기]", await waitFor(`!!${PH} && !!${TAKE}`, 8000), true);
  await sleep(400);
  const fit = await evj(`(() => { const p = ${PH}; const b = ${TAKE}; if (!p || !b) return 'null'; const P = p.getBoundingClientRect(), B = b.getBoundingClientRect(); const body = p.querySelector('.body');
    return JSON.stringify({ ph: P.left >= -0.5 && P.right <= innerWidth + 0.5, take: B.left >= 0 && B.right <= innerWidth + 0.5 && B.bottom <= innerHeight + 0.5 && B.width > 0 && B.height > 0,
      body: !body || body.scrollWidth <= body.clientWidth + 1, scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
  check("폰 — 자리 표시 · [가져오기] 화면 안 · 글 넘침 없음 · 가로 넘침 없음", fit, { ph: true, take: true, body: true, scroll: true });
  check("폰 — 누르기 전 db_open 없음", (await callsSince("db_open", 0)).length, 0);
  await shot("qt4-phone-placeholder.png");
}
await pushMirror(WEB("http://localhost:5173/a-rather-long-path/that/should/not/push/the/phone/sideways?with=query&and=more"));
check("폰 로컬 서버 — 단추 둘", await waitFor(`!!${RELAY_VIEW} && !!${RELAY_OPEN}`, 8000), true);
await sleep(300);
const inView = (sel) => `(() => { const e = ${sel}; if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; })()`;
check("폰 로컬 서버 — 단추 둘 화면 안 · 가로 넘침 없음", [await ev(inView(RELAY_VIEW)), await ev(inView(RELAY_OPEN)), await ev(`document.documentElement.scrollWidth <= innerWidth + 1`)], [true, true, true]);
await shot("qt9-phone-relay-placeholder.png");
await clickEl(RELAY_VIEW);
await waitFor(`!!${FRAME}`, 3000);
await sleep(300);
const pfit = await evj(`(() => { const b = document.querySelector('[data-mirror-relay-bar]'); const f = ${FRAME}; if (!b || !f) return 'null'; const B = b.getBoundingClientRect(), F = f.getBoundingClientRect();
  const btns = [...b.querySelectorAll('button')].map((x) => x.getBoundingClientRect());
  return JSON.stringify({ bar: B.left >= -0.5 && B.right <= innerWidth + 0.5 && b.scrollWidth <= b.clientWidth + 1, buttons: btns.length === 3 && btns.every((r) => r.width > 0 && r.right <= innerWidth + 0.5),
    frame: F.width > 0 && F.height > 100 && F.right <= innerWidth + 0.5 && F.top >= B.bottom - 0.5, scroll: document.documentElement.scrollWidth <= innerWidth + 1,
    sandbox: f.getAttribute('sandbox'), src: f.getAttribute('src') }); })()`);
check("폰 로컬 서버 보는 중 — 얇은 줄 · 단추 셋 화면 안 · 틀이 줄 아래 · 가로 넘침 없음 · sandbox · src", pfit,
  { bar: true, buttons: true, frame: true, scroll: true, sandbox: SANDBOX, src: TICKET_URL });
await shot("qt10-phone-relay-view.png");
await domClick(`document.querySelector('[data-mirror-relay-close]')`);
await sleep(200);
check("폰 닫기 = 누르기 전 화면", [await ev(`!${FRAME}`), await ev(`!!${RELAY_VIEW}`)], [true, true]);

// 폰 L — 시트 "기타" 의 로컬 서버 열기 줄 → 같은 상자(위쪽 · 가로 꽉) → [열기]
await ev(FAKE_OPEN);
const openBoxFromSheet = async () => {
  await clickEl(`document.querySelector('.mobile-bar .plus')`);
  await waitFor(`!!document.querySelector('[data-sheet="local-server"]')`, 3000);
  await clickEl(`document.querySelector('[data-sheet="local-server"]')`);
  return waitFor(`!!${BOXQ} && !document.querySelector('[data-sheet="local-server"]')`, 3000);
};
check("폰 L 시트 줄 → 상자", await openBoxFromSheet(), true);
await sleep(300);
const pbox = await evj(`(() => { const b = ${BOXQ}; if (!b) return 'null'; const r = b.getBoundingClientRect(); const go = b.querySelector('[data-ls-open]');
  return JSON.stringify({ wide: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.width >= innerWidth - 32, top: r.top < innerHeight / 3, focus: document.activeElement === ${LS_INPUT},
    go: !!go && go.disabled, keys: !!b.querySelector('[data-ls-keys]'), scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("폰 L 상자 — 화면 위쪽 · 가로를 채움 · 입력 칸 포커스 · [열기](빈 글이면 꺼짐) · 키 안내 줄 없음 · 가로 넘침 없음", pbox,
  { wide: true, top: true, focus: true, go: true, keys: false, scroll: true });
c0 = await callCount();
await typeText("5173");
await shot("qt15-phone-local-server-box.png");
await clickEl(`document.querySelector('[data-ls-open]')`);
await waitFor(`window.__opened.length === 1 && window.__opened[0].log.length >= 2`, 3000);
await sleep(200);
check("폰 L [열기] = 빈 창 → 표 한 번 → 이동 · 상자 닫힘",
  [await opened(), await callsSince("remote_relay_ticket", c0), await ev(`!${BOXQ}`)],
  [[[["open", "about:blank", "_blank", null], ["go", TICKET_URL, true]]], [{ url: LOCAL_URL }], true]);
await openBoxFromSheet();
await sleep(300);
const prow = await rectOf(`document.querySelector('[data-ls-recent]')`);
check("폰 L 최근 줄 높이 44 이상", (prow?.h ?? 0) >= 44, true);
await ev(`history.back(); true`);
check("폰 L 휴대폰 '뒤로' = 상자 닫힘", await waitFor(`!${BOXQ}`, 3000), true);

// 폰 S — 빈 브라우저 타일도 같은 시작 화면 · 저절로 포커스 없음 · 누르는 자리 44 · 시트 "새 타일" 에 브라우저 없음
await pushMirror(WEB("", "home-wn", ""));
check("폰 S 빈 브라우저 타일 = 시작 화면", await waitFor(`!!document.querySelector('[data-mirror-relay-start]')`, 8000), true);
await sleep(300);
const ps = await evj(`(() => { const s = document.querySelector('[data-mirror-relay-start]'); if (!s) return 'null'; const i = s.querySelector('[data-mirror-start-input]');
  const tall = [i, s.querySelector('[data-mirror-relay-view]'), s.querySelector('[data-mirror-relay-open]'), ...s.querySelectorAll('[data-mirror-start-recent]')].every((e) => e && e.getBoundingClientRect().height >= 44);
  return JSON.stringify({ focus: document.activeElement === i, tall, scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("폰 S — 저절로 포커스 없음 · 칸 · 단추 · 칩 44 이상 · 가로 넘침 없음", ps, { focus: false, tall: true, scroll: true });
await shot("qt19-phone-web-start.png");
await clickEl(`document.querySelector('.mobile-bar .plus')`);
await waitFor(`!!document.querySelector('[data-sheet="local-server"]')`, 3000);
check("폰 S 시트 '새 타일' 칸에 브라우저 없음", await evj(`JSON.stringify([...document.querySelectorAll('.sheet [data-launch]')].map((b) => b.dataset.launch).filter((k) => k === 'web'))`), []);
await key("Escape");
await waitFor(`!document.querySelector('[data-sheet="local-server"]')`, 3000);
errorsCheck("폰");

// 메인 PC 창 — 팔레트에 로컬 서버 열기가 없다(브라우저 타일을 연다)
await bootPage({ remote: false, width: 1280, height: 860 });
await chord("KeyP", "P", 80, CTRL | SHIFT);
await waitFor(`!!document.querySelector('[data-palette-foot]')`, 3000);
await typeText(">로컬");
await sleep(300);
check("메인 PC 창 팔레트 '>로컬' = 로컬 서버 열기 없음", [await ev(`!!document.querySelector('[data-palette-foot]')`), await ev(`!document.querySelector('[data-action="open-local-server"]')`)], [true, true]);
await key("Escape");
const PANESM = importApp("app/panes.svelte.ts");
await ev(`(async () => { (await ${PANESM}).openWebPaneHere(); return true; })()`);
await sleep(800);
check("메인 PC 창 빈 브라우저 타일 = 시작 화면 없음(지금 그대로)",
  [(await panes()).some((p) => p.kind === "web"), await ev(`!document.querySelector('[data-mirror-relay-start]')`)], [true, true]);
errorsCheck("메인 PC 창 팔레트");

console.log("\n| 판정 | 항목 | 본 값 | 기대 |\n| --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r[0]} | ${r[1]} | ${r[2].replace(/\|/g, "\\|")} | ${r[3].replace(/\|/g, "\\|")} |`);
console.log(bad === 0 ? "ALL OK" : `${bad} FAIL`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
