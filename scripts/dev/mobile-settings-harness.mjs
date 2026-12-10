// 헤드리스 검증 — **폰 설정의 전체 설정**(`mobile/MobileSettings.svelte` · `MobileFullSettings` · `Mobile*Settings` · `app/mobile-sheets` · `app/dock` 의 `setSettingsOpener`).
//
// 원격 창 흉내(`window.__AYNX_REMOTE__` · 400x844 · 터치). 설정은 가짜 `load_settings` 이고 `save_settings` 가 받은 payload 를 `__saves` 에 쌓는다.
// ① 첫 화면에 "메인 PC" 묶음 · 자동 승인 줄이 없다 ② [전체 설정 열기] → 전체 설정의 네 묶음 순서 ③ 하위 화면마다 들어가고 뒤로 →
// 전체 설정(터미널 테마는 터미널로) ④ 세터 넷(언어 · 커서 · 에이전트 스위치 · 자동 잠금)이 `save_settings` 로 나감 ⑤ Esc · 휴대폰 '뒤로' 가
// 한 칸씩 ⑥ 알림 화면 — 받을 곳이 없으면 규칙 두 줄이 흐림 · 폰 앱을 켜면 걷힘 ⑦ MCP 화면에 환경변수 값이 없음 · 채팅 모양을 끄면 여는 모양이 잠김
// ⑧ `openSettingsAt("mcp")` = 설정 창 없이 MCP 화면 ⑨ 폰 화면이 없는 섹션 = 전체 설정 + 알림 글 ⑩ 320 · 400 폭에서 가로로 넘치지 않음
// ⑪ 넓은 창(폰 배치 아님)은 예전대로 설정 창 · 마스터 확인 창은 이름표 옆 칸 · 오른쪽 작은 단추 ⑫ 예외 · console.error 0
// ⑬ 보안 들어가기 관문 — 마스터 있는 열린 볼트 = 관문 · 확인 창(덮개 위 · 화면 안 · 이름표 아래 전체 폭 칸 · 반씩 44px 단추 · 설명 글 없음) ·
//   취소 = 관문 그대로 · 틀림 = 창 남음 · 맞음 = 줄 ·
//   다시 들어오면 다시 관문 · 마스터 없음 = 한 번에 통과 · `openSettingsAt("credentials")` 도 관문 · 잠긴 볼트 = 잠금 해제 창 ·
//   관문 제목은 갈래마다 다르고 master 단추는 [암호 입력…] · 글은 nomaster 만 폰 문구(나머지는 메인 PC 문구)
// 원격 접속 화면 — 이 기기가 기기 목록 맨 위
// ⑭ 넓은 폭에서 연 설정 창이 폰 폭으로 줄면 닫히고 폰 덮개가 같은 섹션으로 이어받는다 · 다시 넓혀도 설정 창은 안 뜬다 ·
//   미저장 편집이면 닫기 물음 — [계속 편집] = 설정 창 남음 · [저장 안 함] = 넘어감
// ⑮ 앱 업데이트 — 다리 없음 = "앱 버전" 줄 없음 · 앱 다리 흉내(`__AYNX_DEVICE__` · 0.1.15 · update:true · 메인 PC 0.1.16) = 토스트 →
//   [업데이트] = 앱 업데이트 화면 · 줄 "업데이트 있음" → [업데이트] 가 `update-start` 를 그 버전으로 한 번 → 진행 = 막대 · 글 · [취소] →
//   설치하는 중 = 고리 · 실패 = 상자 + 단추 둘 · [다시 시도] · [건너뛰기] = 첫 화면 · 줄은 남음 → 같은 버전 = "최신"(누를 수 없음) ·
//   디버그(update:false) = 버전만 · `app` 없는 옛 앱 = [릴리스 페이지 열기]
//
//   node scripts/dev/run-harness.mjs mobile-settings-harness.mjs <outdir> --size 400x844
//     → <outdir>/ms-<화면>-<폭>.png · ms-security-gate-<폭>.png · ms-security-master-<폭>.png · ms-security-unlock-<폭>.png · ms-wide-master.png · ms-shrink-handover.png
//       · ms-app-update-{toast,row,available,downloading,installing,failed,latest,manual}.png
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
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  if (r.result?.data) {
    const p = path.join(outdir, name);
    fs.writeFileSync(p, Buffer.from(r.result.data, "base64"));
    console.log("PNG " + path.resolve(p));
  }
};
let failed = 0;
const check = (ok, label) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;

const PROFILES = JSON.stringify({
  version: 1,
  active: "T1",
  profiles: [
    { id: "T1", name: "Midnight", savedAt: 3, appearance: { app: { accent: "#7aa2f7", mode: "dark" }, terminal: { theme: "aynx-dark" }, wallpaper: {} } },
    { id: "T2", name: "Forest", savedAt: 2, appearance: { app: { accent: "#6fbf73", mode: "dark" }, terminal: { theme: "aynx-dark" }, wallpaper: {} } },
    { id: "T3", name: "Paper", savedAt: 1, appearance: { app: { accent: "#b03a7c", mode: "light" }, terminal: { theme: "aynx-light" }, wallpaper: {} } },
  ],
});

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  window.__AYNX_REMOTE__ = true;
  window.__AYNX_REMOTE_DEVICE_ID__ = 'd1';
  window.__AYNX_REMOTE_DEVICE__ = 'Galaxy S24';
  const cbs = new Map(); let n = 0; window.__calls = []; window.__saves = []; let evId = 0;
  const evts = new Map();
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    // 메인 PC 버전 — 원격 창에서는 폴리필이 관문 ws hello 의 값을 돌려준다
    'plugin:app|version': '0.1.16',
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    list_ai_clis: [
      { id: 'claude', name: 'Claude Code', command: 'claude', installed: true },
      { id: 'codex', name: 'Codex', command: 'codex', installed: true },
      { id: 'agy', name: 'Antigravity', command: 'agy', installed: true, mcp: false, remote: false },
    ],
    agent_hooks_targets: [{ id: 'claude', display: 'Claude Code' }, { id: 'codex', display: 'Codex' }],
    agent_args_targets: [{ id: 'claude', display: 'Claude Code' }, { id: 'codex', display: 'Codex' }, { id: 'agy', display: 'Antigravity', mcp: false, chatMcp: true }],
    mcp_status: { name: 'aynx-sessions', running: true, url: 'http://127.0.0.1:43210/mcp' },
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    side_chats_load: { json: null, rev: 1 }, side_chat_list: [],
    term_theme_list: [], load_theme_profiles: ${JSON.stringify(PROFILES)}, theme_profiles_edit: ${JSON.stringify(PROFILES)},
    remote_status: { enabled: true, listening: true, port: 8765, host: 'mypc.tail1234.ts.net', funnel: 'off', tailscaleCli: true, error: null },
    // 이 기기(d1)를 일부러 맨 뒤에 — 화면이 맨 앞으로 올리는지 본다
    remote_devices_list: [
      { id: 'd2', name: '회사 노트북', created: '2026-11-30T00:00:00Z', lastSeen: '2026-12-09T01:00:00Z', unlocked: true, connected: 1 },
      { id: 'd3', name: 'iPad', created: '2026-11-12T00:00:00Z', lastSeen: '2026-11-20T01:00:00Z', unlocked: false, connected: 0 },
      { id: 'd1', name: 'Galaxy S24', created: '2026-12-08T00:00:00Z', lastSeen: '2026-12-10T01:00:00Z', unlocked: true, connected: 1 },
    ],
    remote_log: [],
    messenger_status: { configured: false, via: null },
    messenger_bot_status: { configured: false, bot: null, paired: false, pairName: null, pending: null, link: null },
    set_language: null,
    projects_list: [], host_history_list: {},
  };
  window.__vault = { state: 'unlocked', hasMaster: true, entryCount: 2 };
  window.__verify = 'ok';
  window.__settings = {
    app: { status_bar: 'bottom', language: 'ko', idle_lock_min: 10 },
    automation: { auto_approve: true },
    messenger: { phone_app: false },
    ai: {
      chat_tile: true,
      mcp_servers: [
        { name: 'context7', enabled: true, transport: 'stdio', command: 'npx', args: ['ctx7'], env: [{ name: 'CTX_KEY', secret_ref: 'SHOULD-NOT-SHOW-1' }] },
        { name: 'playwright', enabled: false, agents: ['claude'], transport: 'stdio', command: 'npx', env: [{ name: 'PW_TOKEN', secret_ref: 'SHOULD-NOT-SHOW-2' }] },
        { name: 'sentry', enabled: true, agents: ['codex'], project_id: 'p1', transport: 'http', url: 'https://SHOULD-NOT-SHOW-3.example/mcp', headers: [{ name: 'Authorization', secret_ref: 'SHOULD-NOT-SHOW-4' }] },
      ],
    },
  };
  window.__emit = (event, payload) => { const hs = evts.get(event) ?? []; for (const h of hs) cbs.get(h)?.({ event, id: ++evId, payload }); return hs.length; };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'remote-h-1' }, currentWebview: { label: 'remote-h-1', windowLabel: 'remote-h-1' }, windows: [{ label: 'remote-h-1' }], webviews: [{ label: 'remote-h-1', windowLabel: 'remote-h-1' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'load_settings') return Promise.resolve(window.__settings);
      if (cmd === 'vault_status') return Promise.resolve({ ...window.__vault });
      // 마스터 확인 — 친 값은 적지 않는다(길이만)
      if (cmd === 'vault_verify_master') { window.__calls[window.__calls.length - 1] = [cmd, { len: String(args.master).length }]; return Promise.resolve({ result: window.__verify }); }
      if (cmd === 'save_settings') { window.__saves.push(JSON.parse(JSON.stringify(args.settings))); return Promise.resolve(null); }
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

const S = importApp("app/mobile-sheets.svelte.ts");
const O = importApp("app/overlays.svelte.ts");
const TOAST = importApp("toast.svelte.ts");

async function bootAt(width, height, mobile) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 0 });
  await send("Page.reload", { ignoreCache: true });
  const sel = mobile ? ".mobile-bar" : "body";
  // 스플래시가 걷힐 때까지 — 그 전에는 SvelteKit 라우터가 안 서서 덮개의 `pushState` 가 던진다
  await waitFor(
    `performance.getEntriesByType('resource').some(r => r.name.includes('app/mobile-sheets.svelte.ts')) && !!document.querySelector('${sel}') && !document.querySelector('.splash')`,
    25000,
  );
  await sleep(1500);
}

await bootAt(400, 844, true);
counting = true;

const view = () => ev(`document.querySelector('.msettings')?.dataset.mobileSettingsView ?? null`);
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const savesFrom = async (from) => JSON.parse(await ev(`JSON.stringify(window.__saves.slice(${from}))`));
const saveMark = () => ev(`window.__saves.length`);
const lastSave = async (from) => {
  await waitFor(`window.__saves.length > ${from}`, 4000);
  await sleep(150);
  return (await savesFrom(from)).at(-1) ?? null;
};
const overflowX = () =>
  ev(`(() => { const b = document.querySelector('.msettings .body'); if (!b) return 'none'; return b.scrollWidth - b.clientWidth; })()`);
const backBtn = () => click(".msettings [data-mobile-back]");
const escape = () =>
  ev(`(() => { const el = document.querySelector('.msettings'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; })()`);
const D = importApp("app/dock.svelte.ts");
/** 설정 창은 독 안에 늘 그려져 있다 — 떠 있는지는 독 종류로 본다 */
const settingsModalOpen = () => ev(`(async () => (await ${D}).dockKind() === 'settings')()`);

// ── ① 첫 화면 ───────────────────────────────────────────────────────────────
await ev(`(async () => (await ${S}).openMobileSettings())()`);
check(await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`), "① 폰 설정 덮개가 첫 화면으로 열린다");
const labels = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.msettings .body h3.label')].map(h => h.textContent.trim()))`));
const bodyText = await ev(`document.querySelector('.msettings .body').innerText`);
check(
  JSON.stringify(labels) === JSON.stringify(["이 기기", "이 기기 관리"]) && !bodyText.includes("자동 승인"),
  `① 묶음은 이 기기 · 이 기기 관리뿐 · 자동 승인 줄 없음 ${JSON.stringify(labels)}`,
);
check((await settingsModalOpen()) === false, "① 설정 창은 없다");

// ── ② 전체 설정 ──────────────────────────────────────────────────────────────
check(await click(".msettings [data-mobile-full]"), "② [전체 설정 열기]를 누른다");
check(await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'full'`), "② 전체 설정 화면");
await sleep(300);
const panels = JSON.parse(
  await ev(`JSON.stringify([...document.querySelectorAll('[data-mobile-full-settings] .panel')].map(p => [...p.querySelectorAll(':scope > .row .row-name')].map(n => n.textContent.trim())))`),
);
const WANT = [["테마", "언어"], ["터미널"], ["AI 에이전트", "MCP", "자동 승인", "알림"], ["보안", "원격 접속"]];
check(JSON.stringify(panels) === JSON.stringify(WANT), `② 네 묶음 순서 ${JSON.stringify(panels)}`);
const subs = await ev(`[...document.querySelectorAll('[data-mobile-full-settings] .row-sub')].map(s => s.textContent.trim()).join(' | ')`);
console.log("   아래 글: " + subs);
check(
  /Midnight/.test(subs) && /블럭 커서/.test(subs) && /Claude Code · Codex · Antigravity/.test(subs) && /4개 · 보기만/.test(subs) && /켜짐/.test(subs) && /볼트 열림 · 자동 잠금 10분/.test(subs) && /기기 3대/.test(subs),
  "② 아래 글(프로필 · 터미널 · 에이전트 · MCP 수 · 자동 승인 · 보안 · 기기 수)",
);
check(
  (await ev(`document.querySelector('[data-mobile-full-settings]').innerText.includes('메인 PC 와 함께 쓰는 설정입니다')`)) === true &&
    (await ev(`document.querySelector('[data-mobile-full-settings] .note')?.textContent.trim()`)) === "그 밖의 설정은 메인 PC 에서 바꿀 수 있습니다.",
  "② 머리 안내 · 맨 아래 글",
);

// ── ③ 하위 화면 들어가기 · 뒤로 ─────────────────────────────────────────────
for (const v of ["theme", "terminal", "ai", "mcp", "notify", "security", "remote"]) {
  await click(`[data-mobile-open="${v}"]`);
  const inOk = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === '${v}'`, 3000);
  await sleep(250);
  await backBtn();
  const outOk = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'full'`, 3000);
  check(inOk && outOk, `③ ${v} 들어가고 뒤로 → 전체 설정`);
}
await click(`[data-mobile-open="terminal"]`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'terminal'`, 3000);
await click(`[data-mobile-open="term-theme"]`);
const ttIn = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'term-theme'`, 3000);
const groupsTT = await ev(`[...document.querySelectorAll('[data-mobile-term-theme] h3.label')].map(h => h.textContent.trim()).join(',')`);
await backBtn();
check(ttIn && (await view()) === "terminal", `③ 터미널 테마(${groupsTT}) → 뒤로 = 터미널`);

// ── ④ 세터 → save_settings ───────────────────────────────────────────────────
let from = await saveMark();
await click(`[data-cursor="bar"]`);
let s = await lastSave(from);
check(s?.terminal?.cursor_style === "bar", `④ 커서 모양 세로선 → save_settings terminal.cursor_style=${s?.terminal?.cursor_style}`);
await backBtn();

await click(`[data-mobile-open="ai"]`);
await waitFor(`!!document.querySelector('[data-switch="agent-codex"]')`, 4000);
from = await saveMark();
await click(`[data-switch="agent-codex"]`);
s = await lastSave(from);
check(JSON.stringify(s?.ai?.disabled_agents) === JSON.stringify(["codex"]), `④ Codex 끄기 → save_settings ai.disabled_agents=${JSON.stringify(s?.ai?.disabled_agents)}`);
from = await saveMark();
await click(`[data-switch="chat-tile"]`);
s = await lastSave(from);
const launchLocked = await ev(`[...document.querySelectorAll('[data-launch-form]')].every(b => b.disabled) && document.querySelector('[data-row="launch-form"]').classList.contains('dim')`);
check(s?.ai?.chat_tile === false && launchLocked === true, `⑦ 채팅 모양 끄기 → 저장(chat_tile=${s?.ai?.chat_tile}) · 여는 모양 잠김(${launchLocked})`);
await click(`[data-switch="chat-tile"]`);
await lastSave(await saveMark());
await backBtn();

// ── ⑬ 보안 들어가기 관문 — 데스크톱 보안 섹션과 같은 규칙(`passVaultGate`) ─────────
const gateShown = () => ev(`document.querySelector('[data-mobile-gate]')?.dataset.mobileGate ?? null`);
const idleRow = () => ev(`!!document.querySelector('[data-row="idle-lock"]')`);
const masterOpen = () => ev(`!!document.querySelector('#vault-master-current')`);
const gateNote = () => ev(`document.querySelector('#m-gate-note')?.textContent.trim() ?? null`);
const gateTitle = () => ev(`document.querySelector('#m-gate-title')?.textContent.trim() ?? null`);
const gateButton = () => ev(`document.querySelector('[data-mobile-gate-pass]')?.textContent.trim() ?? null`);
/** 갈래 → 본 제목. 끝에서 갈래마다 다른지 본다 */
const titles = {};
/** 폰 화면에 없는 것(저장된 항목 · AI 권한)이나 마스터 암호를 어디서 설정하는지 말하지 않는다 */
const phoneNoteOk = (s) => typeof s === "string" && s.length > 0 && !/AI 권한|저장된 항목|안에서 설정|메인 PC 에서 설정/.test(s);
const typeMaster = (v) =>
  ev(`(() => { const el = document.querySelector('#vault-master-current'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.form.requestSubmit(); return true; })()`);
/** 확인 창이 폰 설정 덮개 위에 있고 화면 안에 들어오는가 — 가운데 점을 누가 받는지 본다 */
/** 마스터 확인 창의 배치 — 이름표 · 칸 · 단추 둘 · 안쪽 폭 · 설명 글 */
const masterLayout = async () => {
  const x = await ev(`(() => {
    const m = document.querySelector('[aria-labelledby="vault-master-title"]'); if (!m) return 'null';
    const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
    const sc = m.querySelector('.glass-scroll'); const pad = parseFloat(getComputedStyle(sc).paddingLeft);
    return JSON.stringify({
      label: box(m.querySelector('label[for="vault-master-current"]')), input: box(m.querySelector('#vault-master-current')),
      cancel: box(m.querySelector('.actions .ghost')), ok: box(m.querySelector('.actions .primary')),
      inner: sc.getBoundingClientRect().width - 2 * pad, innerR: sc.getBoundingClientRect().right - pad, lead: !!m.querySelector('.lead'),
    });
  })()`);
  return x === "null" ? null : JSON.parse(x);
};
const dialogOnTop = (sel) =>
  ev(`(() => { const m = document.querySelector(${JSON.stringify(sel)})?.closest('[role="dialog"]'); if (!m) return 'none'; const r = m.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 12); const inView = r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; return JSON.stringify({ top: m.contains(hit), inView, w: Math.round(r.width), vw: innerWidth }); })()`).then(
    (x) => (x === "none" ? null : JSON.parse(x)),
  );

await click(`[data-mobile-open="security"]`);
await waitFor(`!!document.querySelector('[data-mobile-gate]')`, 3000);
check((await gateShown()) === "master" && (await idleRow()) === false, `⑬ 마스터 있는 열린 볼트 → 관문(${await gateShown()}) · 자동 잠금 줄 없음`);
const masterNote = await gateNote();
check(masterNote === "이 화면은 열 때마다 마스터 암호를 묻습니다.", `⑬ master 관문 글은 메인 PC 문구 그대로 (${masterNote})`);
titles.master = await gateTitle();
check(titles.master === "마스터 암호를 확인합니다", `⑬ master 관문 제목 (${titles.master})`);
const masterBtn = await gateButton();
check(masterBtn === "암호 입력…", `⑬ master 관문 단추 = [암호 입력…] (${masterBtn})`);
await click(`[data-mobile-gate-pass]`);
check(await waitFor(`!!document.querySelector('#vault-master-current')`, 3000), "⑬ [암호 입력…] → 마스터 확인 창");
const onTop = await dialogOnTop("#vault-master-current");
check(onTop?.top === true && onTop?.inView === true, `⑬ 확인 창이 덮개 위 · 화면 안 ${JSON.stringify(onTop)}`);
await click(`[role="dialog"] .actions .ghost`);
await sleep(300);
check((await masterOpen()) === false && (await gateShown()) === "master" && (await idleRow()) === false, "⑬ 확인을 취소하면 관문 그대로");
await ev(`window.__verify = 'wrong'`);
await click(`[data-mobile-gate-pass]`);
await waitFor(`!!document.querySelector('#vault-master-current')`, 3000);
await typeMaster("nope");
await sleep(400);
const wrongStays = (await masterOpen()) === true && (await idleRow()) === false;
await ev(`window.__verify = 'ok'`);
await typeMaster("right-one");
const passedOk = await waitFor(`!!document.querySelector('[data-row="idle-lock"]')`, 3000);
check(wrongStays && passedOk && (await masterOpen()) === false, `⑬ 틀린 마스터는 창이 남고(${wrongStays}) · 맞으면 줄이 보인다(${passedOk})`);
const leaked = await ev(`JSON.stringify(window.__calls.filter(([c]) => c === 'vault_verify_master'))`);
check(!/nope|right-one/.test(leaked), `⑬ 친 마스터는 IPC 기록에도 남지 않는다(길이만) ${leaked}`);
from = await saveMark();
await click(`[data-idle-step="1"]`);
s = await lastSave(from);
const idleText = await ev(`document.querySelector('[data-idle-value]')?.textContent.trim()`);
check(s?.app?.idle_lock_min === 15 && idleText === "15분", `④ 자동 잠금 + → save_settings app.idle_lock_min=${s?.app?.idle_lock_min} · 칸 ${idleText}`);
check((await ev(`!!document.querySelector('[data-vault-lock]')`)) === true, "④ 볼트가 열려 있으면 [잠그기]가 있다");
await backBtn();
await click(`[data-mobile-open="security"]`);
await waitFor(`!!document.querySelector('[data-mobile-gate]')`, 3000);
check((await gateShown()) === "master" && (await idleRow()) === false, "⑬ 나갔다 다시 들어오면 다시 관문");
await backBtn();
await ev(`window.__vault = { state: 'unlocked', hasMaster: false, entryCount: 2 }`);
await click(`[data-mobile-open="security"]`);
await waitFor(`document.querySelector('[data-mobile-gate]')?.dataset.mobileGate === 'nomaster'`, 3000);
const nomasterNote = await gateNote();
check(
  phoneNoteOk(nomasterNote) && nomasterNote === "이 기기를 쥔 사람은 누구나 이 화면을 열 수 있습니다.",
  `⑬ nomaster 관문 글은 폰 문구 (${nomasterNote})`,
);
titles.nomaster = await gateTitle();
check(titles.nomaster === "마스터 암호가 없습니다" && (await gateButton()) === "열기", `⑬ nomaster 관문 제목 · [열기] (${titles.nomaster})`);
await click(`[data-mobile-gate-pass]`);
const oneTap = await waitFor(`!!document.querySelector('[data-row="idle-lock"]')`, 3000);
check(oneTap && (await masterOpen()) === false, "⑬ 마스터 없는 볼트는 [열기] 한 번에 통과");
await backBtn();
await ev(`window.__vault = { state: 'absent', hasMaster: false, entryCount: 0 }`);
await click(`[data-mobile-open="security"]`);
await waitFor(`document.querySelector('[data-mobile-gate]')?.dataset.mobileGate === 'absent'`, 3000);
const absentNote = await gateNote();
titles.absent = await gateTitle();
check(
  phoneNoteOk(absentNote) && absentNote === "지킬 비밀이 없어 확인 없이 엽니다." && titles.absent === "볼트가 아직 없습니다",
  `⑬ absent 관문 제목 · 글은 메인 PC 문구 그대로 (${titles.absent} / ${absentNote})`,
);
await backBtn();
await ev(`window.__vault = { state: 'unlocked', hasMaster: true, entryCount: 2 }`);

// ── 원격 접속 — 이 기기가 맨 위 ─────────────────────────────────────────────
const fakeFirst = await ev(`(async () => (await window.__TAURI_INTERNALS__.invoke('remote_devices_list'))[0]?.id)()`);
await click(`[data-mobile-open="remote"]`);
// 데스크톱 설정 창(`RemoteSection`)도 독 안에 늘 그려져 같은 표식을 쓴다 — 폰 화면 안만 본다
await waitFor(`document.querySelectorAll('[data-mobile-remote] [data-remote-device]').length === 3`, 3000);
const shownOrder = await ev(`[...document.querySelectorAll('[data-mobile-remote] [data-remote-device]')].map(r => r.dataset.remoteDevice).join(',')`);
check(fakeFirst !== "d1" && shownOrder === "d1,d2,d3", `원격 접속 — 가짜 목록 첫째(${fakeFirst})와 달리 이 기기가 맨 위 · 나머지 순서 그대로 (${shownOrder})`);
await backBtn();
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'full'`, 3000);

from = await saveMark();
await click(`[data-lang="en"]`);
s = await lastSave(from);
const enOk = s?.app?.language === "en" && (await waitFor(`document.querySelector('[data-mobile-full-settings] .note')?.textContent.includes('main PC')`, 3000));
from = await saveMark();
await click(`[data-lang="ko"]`);
const s2 = await lastSave(from);
check(enOk && s2?.app?.language === "ko", `④ 언어 English → 저장 · 글이 바뀜 · 다시 한국어(${s?.app?.language} → ${s2?.app?.language})`);
await waitFor(`document.querySelector('[data-mobile-full-settings] .note')?.textContent.includes('메인 PC')`, 3000);

// ── ⑤ Esc · 휴대폰 '뒤로' 가 한 칸씩 ─────────────────────────────────────────
await click(`[data-mobile-open="terminal"]`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'terminal'`, 3000);
await click(`[data-mobile-open="term-theme"]`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'term-theme'`, 3000);
const escTrail = [];
for (let i = 0; i < 4; i++) {
  await escape();
  await sleep(250);
  escTrail.push(await view());
}
check(JSON.stringify(escTrail) === JSON.stringify(["terminal", "full", "main", null]), `⑤ Esc 한 칸씩 ${JSON.stringify(escTrail)}`);

await ev(`(async () => (await ${S}).openMobileSettings())()`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`, 3000);
await click(".msettings [data-mobile-full]");
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'full'`, 3000);
await click(`[data-mobile-open="terminal"]`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'terminal'`, 3000);
await click(`[data-mobile-open="term-theme"]`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'term-theme'`, 3000);
await sleep(300);
const backTrail = [];
for (let i = 0; i < 4; i++) {
  await ev(`history.back()`);
  await sleep(400);
  backTrail.push(await view());
}
check(JSON.stringify(backTrail) === JSON.stringify(["terminal", "full", "main", null]), `⑤ 휴대폰 '뒤로' 한 칸씩 ${JSON.stringify(backTrail)}`);

await ev(`(async () => (await ${S}).openMobileSettings())()`);
check(await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`, 3000), "⑤ 닫았다 다시 열면 첫 화면");

// ── ⑥ 알림 화면 흐림 ─────────────────────────────────────────────────────────
await ev(`(async () => (await ${S}).setMobileSettingsView('notify'))()`);
await waitFor(`document.querySelectorAll('.msettings .nset .row.dim').length > 0`, 5000);
const dimBefore = await ev(`document.querySelectorAll('.msettings .nset .row.dim').length`);
from = await saveMark();
await click(`[data-switch="phone-app"]`);
await lastSave(from);
await sleep(200);
const dimAfter = await ev(`document.querySelectorAll('.msettings .nset .row.dim').length`);
check(dimBefore === 2 && dimAfter === 0, `⑥ 받을 곳이 없으면 규칙 두 줄 흐림(${dimBefore}) · 폰 앱을 켜면 걷힘(${dimAfter})`);
await click(`[data-switch="phone-app"]`);
await lastSave(await saveMark());

// ── ⑧ openSettingsAt("mcp") ─────────────────────────────────────────────────
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);
await sleep(400);
await ev(`(async () => (await ${O}).openSettingsAt('mcp'))()`);
const mcpOk = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'mcp'`, 3000);
await waitFor(`document.querySelectorAll('[data-mcp-row]').length >= 4`, 4000);
const mcpRows = await ev(`[...document.querySelectorAll('[data-mcp-row]')].map(r => r.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')`);
const mcpText = await ev(`document.querySelector('[data-mobile-mcp]').innerText`);
check(mcpOk && (await settingsModalOpen()) === false, "⑧ openSettingsAt('mcp') → 설정 창 없이 MCP 화면");
check(
  !/SHOULD-NOT-SHOW|CTX_KEY|PW_TOKEN|Authorization|npx|https?:/.test(mcpText) && /context7/.test(mcpRows) && /playwright/.test(mcpRows) && /sentry/.test(mcpRows) && /프로젝트 · /.test(mcpText),
  `⑦ MCP 줄에 값 없음 · 범위별 묶음 — ${mcpRows}`,
);

// openSettingsAt("credentials") 로 바로 들어와도 같은 관문
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);
await sleep(300);
await ev(`(async () => (await ${O}).openSettingsAt('credentials', 'lock-idle'))()`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'security'`, 3000);
await sleep(300);
check((await gateShown()) === "master" && (await idleRow()) === false && (await settingsModalOpen()) === false, "⑬ openSettingsAt('credentials') → 보안 화면의 관문");

// ── ⑨ 폰 화면이 없는 섹션 ───────────────────────────────────────────────────
for (const section of ["keys", "automation", "general"]) {
  await ev(`(async () => { (await ${S}).closeMobileOverlay(); const T = await ${TOAST}; T.toasts.splice(0); })()`);
  await sleep(300);
  await ev(`(async () => (await ${O}).openSettingsAt('${section}'))()`);
  const fullOk = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'full'`, 3000);
  const notice = await ev(`(async () => (await ${TOAST}).toasts.map(t => t.message ?? t.text ?? '').join('|'))()`);
  check(fullOk && /이 설정은 메인 PC 에서 바꿀 수 있습니다/.test(notice) && (await settingsModalOpen()) === false, `⑨ ${section} → 전체 설정 + 알림(${notice})`);
}
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);
await sleep(300);
await ev(`(async () => (await ${D}).openDock('settings'))()`);
check(
  (await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`, 3000)) && (await settingsModalOpen()) === false,
  "⑨ 섹션 없이 openDock('settings') → 첫 화면 · 설정 창 없음",
);

// ── ⑩ 캡처 · 넘침 ───────────────────────────────────────────────────────────
const VIEWS = ["main", "full", "theme", "terminal", "term-theme", "ai", "mcp", "notify", "security", "remote"];
for (const [w, h] of [[400, 844], [320, 640]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  const over = [];
  for (const v of VIEWS) {
    await ev(`(async () => { const s = await ${S}; if (s.mobileOverlay() !== 'settings') s.openMobileSettings('${v}'); else s.setMobileSettingsView('${v}'); })()`);
    await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === '${v}'`, 3000);
    await sleep(500);
    await ev(`(async () => { (await ${TOAST}).toasts.splice(0); })()`);
    await sleep(200);
    const o = await overflowX();
    if (o !== 0) over.push(`${v}:${o}`);
    await shot(`ms-${v}-${w}.png`);
    if (v === "security") {
      await shot(`ms-security-gate-${w}.png`);
      await click(`[data-mobile-gate-pass]`);
      await waitFor(`!!document.querySelector('#vault-master-current')`, 3000);
      await sleep(400);
      const m = await dialogOnTop("#vault-master-current");
      check(m?.top === true && m?.inView === true, `⑬ ${w}px — 마스터 확인 창이 덮개 위 · 화면 안 ${JSON.stringify(m)}`);
      // 폰 배치 — 이름표 아래 한 줄 전체 칸 · [취소] · [확인] 반씩 44px · 설명 글 없음
      const L = await masterLayout();
      check(
        !!L?.cancel && !!L?.ok && L.cancel.h >= 44 && L.ok.h >= 44 && Math.abs(L.cancel.w - L.ok.w) <= 2,
        `⑬ ${w}px — 마스터 확인 창 [취소] · [확인] 44 이상 · 폭 같음 ${JSON.stringify([L?.cancel, L?.ok])}`,
      );
      check(
        !!L?.label && !!L?.input && L.input.t > L.label.b && Math.abs(L.input.w - L.inner) <= 2,
        `⑬ ${w}px — 마스터 확인 창 칸이 이름표 아래 · 안쪽 폭 전체 ${JSON.stringify([L?.label, L?.input, L?.inner])}`,
      );
      check(L?.lead === false, `⑬ ${w}px — 마스터 확인 창에 설명 글 없음`);
      await shot(`ms-security-master-${w}.png`);
      await click(`[role="dialog"] .actions .ghost`);
      await sleep(300);
      // 잠긴 볼트 — 잠금 해제 창
      await ev(`window.__vault = { state: 'locked', hasMaster: true, entryCount: 2 }`);
      await ev(`(async () => { const s = await ${S}; s.setMobileSettingsView('full'); })()`);
      await sleep(200);
      await ev(`(async () => { const s = await ${S}; s.setMobileSettingsView('security'); })()`);
      await waitFor(`document.querySelector('[data-mobile-gate]')?.dataset.mobileGate === 'locked'`, 3000);
      const lockedNote = await gateNote();
      titles.locked = await gateTitle();
      check(
        lockedNote === "잠금을 해제하면 볼 수 있습니다." && titles.locked === "볼트가 잠겨 있습니다" && (await gateButton()) === "잠금 해제…",
        `⑬ ${w}px — locked 관문 제목 · 글 · [잠금 해제…] (${titles.locked} / ${lockedNote})`,
      );
      await shot(`ms-security-gate-locked-${w}.png`);
      await click(`[data-mobile-gate-pass]`);
      await waitFor(`!!document.querySelector('#vault-input')`, 3000);
      await sleep(400);
      const u = await dialogOnTop("#vault-input");
      check(u?.top === true && u?.inView === true, `⑬ ${w}px — 볼트 잠금 해제 창이 덮개 위 · 화면 안 ${JSON.stringify(u)}`);
      await shot(`ms-security-unlock-${w}.png`);
      await click(`[role="dialog"] .actions .lock-skip`);
      await sleep(400);
      check((await gateShown()) === "locked" && (await idleRow()) === false, `⑬ ${w}px — 잠금 해제를 건너뛰면 관문 그대로`);
      // 마스터 없이 잠긴 볼트(가림막이 건 잠금) — 잠긴 관문은 마스터 유무를 말하지 않으니 카드가 글자 하나 다르지 않다
      const lockedCard = await ev(`document.querySelector('[data-mobile-gate]')?.outerHTML ?? null`);
      await ev(`window.__vault = { state: 'locked', hasMaster: false, entryCount: 2 }`);
      await ev(`(async () => { const s = await ${S}; s.setMobileSettingsView('full'); })()`);
      await sleep(200);
      await ev(`(async () => { const s = await ${S}; s.setMobileSettingsView('security'); })()`);
      await waitFor(`document.querySelector('[data-mobile-gate]')?.dataset.mobileGate === 'locked'`, 3000);
      await sleep(300);
      const vaultNow = await ev(`JSON.stringify(window.__vault)`);
      const bareCard = await ev(`document.querySelector('[data-mobile-gate]')?.outerHTML ?? null`);
      check(
        /"hasMaster":false/.test(vaultNow) && bareCard !== null && bareCard === lockedCard,
        `⑬ ${w}px — 마스터 있는/없는 잠긴 볼트의 관문 카드가 같다 (${await gateNote()})`,
      );
      // 가장 긴 관문 글(nomaster)이 좁은 폭에서 넘치지 않는가
      await ev(`window.__vault = { state: 'unlocked', hasMaster: false, entryCount: 2 }`);
      await ev(`(async () => { const s = await ${S}; s.setMobileSettingsView('full'); })()`);
      await sleep(200);
      await ev(`(async () => { const s = await ${S}; s.setMobileSettingsView('security'); })()`);
      await waitFor(`document.querySelector('[data-mobile-gate]')?.dataset.mobileGate === 'nomaster'`, 3000);
      await sleep(300);
      const noteLines = await ev(`(() => { const p = document.querySelector('#m-gate-note'); return Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)); })()`);
      check((await overflowX()) === 0, `⑩ ${w}px — nomaster 관문 카드가 가로로 넘치지 않음 (글 ${noteLines}줄)`);
      await shot(`ms-security-gate-nomaster-${w}.png`);
      await ev(`window.__vault = { state: 'unlocked', hasMaster: true, entryCount: 2 }`);
    }
  }
  check(over.length === 0, `⑩ ${w}px 폭에서 가로로 넘치는 화면 없음 ${JSON.stringify(over)}`);
}
check(new Set(Object.values(titles)).size === 4, `⑬ 관문 제목은 갈래마다 다르다 ${JSON.stringify(titles)}`);
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);

// ── ⑮ 앱 업데이트(Aynx 폰 앱) ───────────────────────────────────────────────
const appVersionRow = () =>
  ev(`(() => { const r = document.querySelector('[data-app-version]'); return r ? JSON.stringify({ kind: r.dataset.appVersion, tag: r.tagName, sub: r.querySelector('.row-sub')?.textContent.trim(), chev: !!r.querySelector('svg') }) : null; })()`).then(
    (x) => (x ? JSON.parse(x) : null),
  );
const updView = () => ev(`document.querySelector('[data-app-update]')?.dataset.appUpdate ?? null`);
const ring = (js) => ev(`(() => { ${js}; window.dispatchEvent(new Event('aynx-device-update')); return true; })()`);
await ev(`(async () => { (await ${TOAST}).toasts.splice(0); (await ${S}).openMobileSettings(); })()`);
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`, 3000);
await sleep(300);
check((await appVersionRow()) === null, "⑮ 다리 없음 → 앱 버전 줄 없음");
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);
await sleep(300);

// 앱 다리 흉내 — 폴리필의 `__AYNX_DEVICE__` 와 같은 모양 · 앱에 간 것은 `__updCalls` 에 쌓는다
await ev(`(() => {
  window.__updCalls = [];
  window.__dev = { app: { version: '0.1.15', update: true }, state: null };
  window.__AYNX_DEVICE__ = {
    get app() { return window.__dev.app; },
    update: {
      start: (v) => window.__updCalls.push(['update-start', v]),
      cancel: () => window.__updCalls.push(['update-cancel']),
      get state() { return window.__dev.state; },
    },
  };
  try { sessionStorage.removeItem('aynx.remote.appUpdateToasted'); localStorage.removeItem('aynx.remote.appUpdateSkipped'); } catch {}
  return true;
})()`);
await ring("");
const toastOk = await waitFor(`!!document.querySelector('[data-toast="app-update"]')`, 4000);
const toastText = await ev(`document.querySelector('[data-toast="app-update"]')?.innerText ?? ''`);
check(
  toastOk && toastText.includes("Aynx 폰 앱 0.1.16 이 나왔습니다") && toastText.includes("지금은 0.1.15 입니다.") && toastText.includes("업데이트") && toastText.includes("나중에"),
  `⑮ 접속 직후 토스트 (${toastText.replace(/\n/g, " / ")})`,
);
await sleep(400);
await shot("ms-app-update-toast.png");
await click(`[data-toast-action="app-update-go"]`);
check(await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'app-update'`, 3000), "⑮ 토스트 [업데이트] → 앱 업데이트 화면");
await backBtn();
await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`, 3000);
await sleep(300);
let row = await appVersionRow();
check(row?.kind === "available" && row.tag === "BUTTON" && row.sub === "0.1.16 업데이트 있음" && row.chev, `⑮ 앱 버전 줄 = 업데이트 있음 ${JSON.stringify(row)}`);
const lastInDevice = await ev(`(() => { const p = document.querySelector('.msettings .body .panel'); return p.lastElementChild?.hasAttribute('data-app-version') === true; })()`);
check(lastInDevice === true, "⑮ 줄은 이 기기 묶음 맨 아래");
await shot("ms-app-update-row.png");
await click(`[data-app-version]`);
await waitFor(`document.querySelector('[data-app-update]')?.dataset.appUpdate === 'available'`, 3000);
await sleep(300);
const availText = await ev(`document.querySelector('[data-app-update]').innerText`);
check(
  /Aynx 폰 앱\s*0\.1\.15/.test(availText) && /메인 PC\s*0\.1\.16/.test(availText) && availText.includes("내려받은 뒤 바로 설치합니다. 기기에 따라 Android 확인 창이 한 번 뜹니다."),
  `⑮ 하위 화면 — 두 줄 · 안내 (${availText.replace(/\n/g, " / ")})`,
);
check((await overflowX()) === 0, "⑮ 앱 업데이트 화면이 가로로 넘치지 않음");
await shot("ms-app-update-available.png");
await click(`[data-app-update-act="update"]`);
await sleep(200);
check((await ev(`JSON.stringify(window.__updCalls)`)) === JSON.stringify([["update-start", "0.1.16"]]), `⑮ [업데이트] → update-start 0.1.16 한 번 ${await ev(`JSON.stringify(window.__updCalls)`)}`);

await ring(`window.__dev.state = { phase: 'downloading', version: '0.1.16', received: 12400000, total: 31000000, reason: null }`);
await waitFor(`document.querySelector('[data-app-update]')?.dataset.appUpdate === 'downloading'`, 3000);
const prog = JSON.parse(
  await ev(`JSON.stringify({ w: document.querySelector('[data-app-update] .fill')?.style.width, line: document.querySelector('[data-app-update] .line')?.innerText.replace(/\\n/g, ' | '), acts: [...document.querySelectorAll('[data-app-update] [data-app-update-act]')].map(b => b.dataset.appUpdateAct) })`),
);
check(prog.w === "40%" && /내려받는 중 · 40%/.test(prog.line) && /12\.4 \/ 31\.0 MB/.test(prog.line) && JSON.stringify(prog.acts) === '["cancel"]', `⑮ 내려받는 중 = 막대 · 글 · [취소] ${JSON.stringify(prog)}`);
await shot("ms-app-update-downloading.png");
await click(`[data-app-update-act="cancel"]`);
await sleep(150);
check((await ev(`JSON.stringify(window.__updCalls.at(-1))`)) === '["update-cancel"]', "⑮ [취소] → update-cancel");

await ring(`window.__dev.state = { phase: 'installing', version: '0.1.16', received: 31000000, total: 31000000, reason: null }`);
await waitFor(`document.querySelector('[data-app-update]')?.dataset.appUpdate === 'installing'`, 3000);
check(
  (await ev(`!!document.querySelector('[data-app-update] [data-busy-ring]') && document.querySelector('[data-app-update] .busy').innerText.trim() === '설치하는 중'`)) === true,
  "⑮ 설치하는 중 = 고리 + 글 한 줄",
);
await shot("ms-app-update-installing.png");

await ring(`window.__dev.state = { phase: 'failed', version: '0.1.16', received: 0, total: null, reason: 'network' }`);
await waitFor(`document.querySelector('[data-app-update]')?.dataset.appUpdate === 'failed'`, 3000);
const fail = JSON.parse(
  await ev(`JSON.stringify({ text: document.querySelector('[data-app-update] .fail')?.textContent.trim(), bg: getComputedStyle(document.querySelector('[data-app-update] .fail')).backgroundColor, acts: [...document.querySelectorAll('[data-app-update] [data-app-update-act]')].map(b => b.dataset.appUpdateAct) })`),
);
check(fail.text === "내려받지 못했습니다. 아무것도 설치하지 않았습니다." && JSON.stringify(fail.acts) === '["skip","retry"]', `⑮ 실패 = 상자 + [이 버전 건너뛰기] [다시 시도] ${JSON.stringify(fail)}`);
await shot("ms-app-update-failed.png");
await click(`[data-app-update-act="retry"]`);
await sleep(150);
check((await ev(`window.__updCalls.filter(c => c[0] === 'update-start').length`)) === 2, "⑮ [다시 시도] → update-start 한 번 더");
await click(`[data-app-update-act="skip"]`);
const skippedOk = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'main'`, 3000);
row = await appVersionRow();
check(
  skippedOk && (await ev(`localStorage.getItem('aynx.remote.appUpdateSkipped')`)) === "0.1.16" && row?.kind === "available",
  `⑮ [건너뛰기] → 첫 화면 · 기기에 0.1.16 저장 · 줄은 남음 ${JSON.stringify(row)}`,
);

await ring(`window.__dev.app = { version: '0.1.16', update: true }; window.__dev.state = null`);
await sleep(300);
row = await appVersionRow();
check(row?.kind === "latest" && row.tag === "DIV" && row.sub === "0.1.16 · 최신" && !row.chev, `⑮ 같은 버전 = 최신 · 누를 수 없음 ${JSON.stringify(row)}`);
await shot("ms-app-update-latest.png");

await ring(`window.__dev.app = { version: '0.1.15', update: false }`);
await sleep(300);
row = await appVersionRow();
check(row?.kind === "plain" && row.tag === "DIV" && row.sub === "0.1.15", `⑮ 디버그 빌드 = 버전만 ${JSON.stringify(row)}`);

await ring(`window.__dev.app = null`);
await sleep(300);
row = await appVersionRow();
check(row?.kind === "manual" && row.tag === "BUTTON" && row.sub === "업데이트 있음", `⑮ 옛 앱 = 업데이트 있음 ${JSON.stringify(row)}`);
await click(`[data-app-version]`);
await waitFor(`document.querySelector('[data-app-update]')?.dataset.appUpdate === 'manual'`, 3000);
await sleep(300);
const manual = JSON.parse(
  await ev(`JSON.stringify({ text: document.querySelector('[data-app-update]').innerText.replace(/\\n/g, ' / '), acts: [...document.querySelectorAll('[data-app-update] [data-app-update-act]')].map(b => b.dataset.appUpdateAct) })`),
);
check(
  manual.text.includes("이 앱은 스스로 업데이트하지 못합니다. 릴리스 페이지에서 새 APK 를 받아 설치하세요.") && JSON.stringify(manual.acts) === '["releases"]',
  `⑮ 옛 앱 화면 = 안내 + [릴리스 페이지 열기] ${JSON.stringify(manual)}`,
);
await shot("ms-app-update-manual.png");
const opened = await ev(`(() => { const n = window.__calls.length; document.querySelector('[data-app-update-act="releases"]').click(); return new Promise((r) => setTimeout(() => r(JSON.stringify(window.__calls.slice(n).filter(c => c[0] === 'plugin:opener|open_url').map(c => c[1]?.url))), 300)); })()`);
check(opened === JSON.stringify(["https://github.com/lzyxion/aynx/releases/latest"]), `⑮ [릴리스 페이지 열기] → open_url ${opened}`);

await ev(`(async () => {
  delete window.__AYNX_DEVICE__;
  window.dispatchEvent(new Event('aynx-device-update'));
  try { sessionStorage.removeItem('aynx.remote.appUpdateToasted'); localStorage.removeItem('aynx.remote.appUpdateSkipped'); } catch {}
  (await ${S}).closeMobileOverlay();
  (await ${TOAST}).toasts.splice(0);
  return true;
})()`);
await sleep(300);

// ── ⑪ 넓은 창은 예전대로 설정 창 ─────────────────────────────────────────────
await bootAt(1200, 900, false);
await ev(`(async () => (await ${O}).openSettingsAt('mcp'))()`);
check(
  (await waitFor(`(async () => (await ${D}).dockKind() === 'settings')()`, 6000)) && (await ev(`!document.querySelector('.msettings')`)) === true,
  "⑪ 넓은 원격 창 → openSettingsAt('mcp') 는 설정 창",
);
await shot("ms-wide-settings.png");
// 넓은 폭의 마스터 확인 창은 예전 배치 — 이름표 옆 칸 · 오른쪽에 붙은 작은 단추 · 설명 글은 없다
await ev(`(async () => (await ${D}).closeDock())()`);
await sleep(300);
await ev(`(async () => (await ${importApp("app/vault.svelte.ts")}).openMasterPrompt('verify'))()`);
await waitFor(`!!document.querySelector('#vault-master-current')`, 3000);
await sleep(400);
const WL = await masterLayout();
check(
  !!WL?.label && !!WL?.input && WL.input.l > WL.label.r && Math.abs((WL.input.t + WL.input.b) / 2 - (WL.label.t + WL.label.b) / 2) < 2,
  `⑪ 넓은 폭 — 마스터 확인 창 칸은 이름표 옆 ${JSON.stringify([WL?.label, WL?.input])}`,
);
check(
  !!WL?.ok && !!WL?.cancel && WL.ok.h < 44 && Math.abs(WL.ok.r - WL.innerR) <= 1 && WL.cancel.w + WL.ok.w < WL.inner / 2,
  `⑪ 넓은 폭 — 마스터 확인 창 단추는 오른쪽에 붙은 작은 단추 ${JSON.stringify([WL?.cancel, WL?.ok, WL?.inner])}`,
);
check(WL?.lead === false, "⑪ 넓은 폭 — 마스터 확인 창에 설명 글 없음");
await shot("ms-wide-master.png");
await click(`[role="dialog"] .actions .ghost`);
await sleep(300);

// ── ⑭ 설정 창을 연 채 폰 폭으로 줄면 폰 설정 덮개가 이어받는다 ─────────────────
const resizeTo = (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: w < 720 ? 2 : 1, mobile: w < 720 });
const ST = importApp("settings/model/store.svelte.ts");
await ev(`(async () => { (await ${TOAST}).toasts.splice(0); (await ${O}).openSettingsAt('credentials'); })()`);
await waitFor(`(async () => (await ${D}).dockKind() === 'settings')()`, 4000);
await sleep(300);
await resizeTo(400, 844);
const handedOver = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'security'`, 4000);
const shrinkToasts = await ev(`(async () => (await ${TOAST}).toasts.length)()`);
check(
  handedOver && (await settingsModalOpen()) === false && (await ev(`!!document.querySelector('.settings-modal:not([hidden])')`)) === false && shrinkToasts === 0,
  `⑭ 보안 섹션을 연 채 폰 폭으로 → 설정 창 닫힘 · 폰 보안 화면(${handedOver}) · 알림 없음(${shrinkToasts})`,
);
await shot("ms-shrink-handover.png");
await resizeTo(1200, 900);
await sleep(600);
check(
  (await settingsModalOpen()) === false && (await ev(`!document.querySelector('.msettings')`)) === true,
  "⑭ 다시 넓히면 설정 창은 다시 뜨지 않는다(폰 덮개도 숨음)",
);
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);

// 저장 안 한 편집이 있으면 닫기 문이 묻는다 — [계속 편집]이면 설정 창이 남고, [저장 안 함]이면 넘어간다
await ev(`(async () => (await ${O}).openSettingsAt('general'))()`);
await waitFor(`(async () => (await ${D}).dockKind() === 'settings')()`, 4000);
await ev(`(async () => { (await ${ST}).settings.current.app.idle_lock_min = 33; })()`);
await sleep(200);
await resizeTo(400, 844);
const asked = await waitFor(`!!document.querySelector('[data-confirm-dialog] [data-confirm-choice="Cancel"]')`, 4000);
check(asked && (await settingsModalOpen()) === true && (await ev(`!document.querySelector('.msettings')`)) === true, `⑭ 미저장 편집 → 닫기 물음(${asked}) · 설정 창 그대로`);
await click(`[data-confirm-dialog] [data-confirm-choice="Cancel"]`);
await sleep(400);
check((await settingsModalOpen()) === true && (await ev(`!document.querySelector('.msettings')`)) === true, "⑭ [계속 편집] → 설정 창이 남는다");
await resizeTo(1200, 900);
await sleep(500);
await resizeTo(400, 844);
await waitFor(`!!document.querySelector('[data-confirm-dialog] [data-confirm-choice="No"]')`, 4000);
await click(`[data-confirm-dialog] [data-confirm-choice="No"]`);
const discarded = await waitFor(`document.querySelector('.msettings')?.dataset.mobileSettingsView === 'full'`, 4000);
check(
  discarded && (await settingsModalOpen()) === false && (await ev(`(async () => (await ${ST}).settings.dirty)()`)) === false,
  `⑭ [저장 안 함] → 폰 전체 설정(폰 화면이 없는 섹션)(${discarded}) · 편집 버림`,
);
await ev(`(async () => (await ${S}).closeMobileOverlay())()`);
await resizeTo(1200, 900);
await sleep(300);

// ── ⑫ 예외 ─────────────────────────────────────────────────────────────────
check(errors.length === 0, `⑫ 예외 · console.error 0 (${errors.length}${errors.length ? " — " + errors.slice(0, 4).join(" | ") : ""})`);
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
ws.close();
process.exit(failed === 0 ? 0 : 1);
