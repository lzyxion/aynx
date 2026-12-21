// 헤드리스 검증 — **브라우저 타일 페이지 탭**(탭 줄 · 단축키 · 닫기 · 우클릭 메뉴 · 끌어 순서 · 상한 · 새 창 사건 · 저장/복원 · 좁은 타일 · 타일 밖 웹 링크를 열린 타일의 페이지 탭으로 · 페이지 탭 끌기 — 빈칸 · 다른 타일 · 가장자리 · 앱 탭 줄).
//
// 페이지(WebView2 자식 창)는 없다 — `web_tile_*` 는 스텁이 받고, 페이지 사건(`web-tile`)은 하네스가 흘린다. 보는 것은 앱 쪽 화면 · 호출 기록뿐이다.
//
//   node scripts/dev/run-harness.mjs web-tabs-harness.mjs <outdir> --size 1280x860
//   뒤로 · 앞으로 옆 새로고침(열기 전 흐림 · 읽는 중 중지 · 주소 칸 안에는 없음)은 ① 에서 본다
//     → <outdir>/tabs-1.png · tabs-2.png · tabs-many.png · tabs-menu.png · tabs-two-tiles.png · tabs-narrow.png · tabs-24.png · tabs-drag-gap.png · tabs-drag-apptab.png
import { reloadBoot } from "./boot-wait.mjs";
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
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") {
    const s = d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0];
    if (!/stub:/.test(s)) {
      errors.push("ERR " + s);
      const at = (d.params.stackTrace?.callFrames ?? []).slice(0, 4).map((f) => `${f.functionName}@${f.url.split("/").pop()}:${f.lineNumber}`);
      console.log(`info 콘솔 오류: ${s} ${JSON.stringify(at)}`);
    }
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
/** JSON 문자열을 돌려주는 식 — 예외 문자열이면 그대로 둬서 비교가 떨어지게 한다 */
const evj = async (e) => {
  const v = await ev(e);
  if (typeof v !== "string" || v.startsWith("EXC ")) return v;
  return JSON.parse(v);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (expr, ms = 8000) => {
  for (let i = 0; i < ms / 150; i++) {
    if ((await ev(expr)) === true) return true;
    await sleep(150);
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
const note = (name, v) => console.log(`info ${name}: ${JSON.stringify(v)}`);
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded: ${file}'); return await import(e); })()`;

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  const label = 'main';
  const cbs = new Map(); let n = 0; window.__calls = [];
  const evts = new Map();
  window.__persistWorkspace = true;
  if (sessionStorage.getItem('h.reload') && sessionStorage.getItem('h.ws')) window.__workspaceSeed = JSON.parse(sessionStorage.getItem('h.ws'));
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] }, projects_list: [],
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    list_ai_clis: [], list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_room_listen: null, side_chat_room_list: { rooms: [] }, side_chat_personas_list: [],
    agent_states_snapshot: [], mirror_publish: null, mirror_request_inbox: null, theme_profiles_edit: '{}',
    web_tile_open: null, web_tile_bounds: null, web_tile_visible: null, web_tile_control: null, web_tile_z: true, web_tile_bg: 'rgb(255, 255, 255)',
    web_tile_theme: null, web_tile_sink: null, web_tile_close: null, web_tile_focus: null, web_tile_focus_app: null, web_tile_history: null,
    web_tile_keys: null,
  };
  window.__emit = (name, payload) => { for (const h of evts.get(name) ?? []) cbs.get(h)?.({ event: name, id: 0, payload }); };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label }, windows: [{ label }], webviews: [{ label, windowLabel: label }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'load_settings') return Promise.resolve({ app: { status_bar: 'bottom' }, automation: { auto_approve: false } });
      if (cmd === 'web_tile_navigate') return Promise.resolve(args.url);
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') { evts.set(args.event, (evts.get(args.event) ?? []).filter((x) => x !== args.eventId)); return Promise.resolve(); }
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  // 타일 하나의 페이지 탭 상태를 읽는 도구
  window.__wt = {
    box: (id) => document.querySelector('.pane-box[data-pane="' + CSS.escape(id) + '"]'),
    strip: (id) => document.querySelector('[data-web-tabs="' + CSS.escape(id) + '"]'),
    tabs: (id) => [...(window.__wt.strip(id)?.querySelectorAll('.wtab') ?? [])],
    on: (id) => window.__wt.tabs(id).map((e) => e.classList.contains('on')),
    titles: (id) => window.__wt.tabs(id).map((e) => e.querySelector('.wt-title')?.textContent ?? ''),
    at: (id) => window.__wt.on(id).indexOf(true),
    addr: (id) => window.__wt.box(id)?.querySelector('.pane-head .addr-input, .web[data-web-current] .addr-input') ?? null,
    plus: (id) => window.__wt.box(id)?.querySelector('[data-web-tab-new]') ?? null,
    rect: (el) => { const r = el?.getBoundingClientRect(); return r ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } : null; },
  };
`,
});

const TABS = importApp("app/tabs.svelte.ts");
const PANES = importApp("app/panes.svelte.ts");
const I18N = importApp("i18n/i18n.svelte.ts");

const mark = () => ev(`window.__calls.length`);
/** `m` 뒤에 불린 `cmd` 의 인자들 */
const callsSince = (m, cmd) => evj(`JSON.stringify(window.__calls.slice(${m}).filter(([c]) => c === ${JSON.stringify(cmd)}).map(([, a]) => a ?? null))`);
const opensSince = (m) => callsSince(m, "web_tile_open").then((l) => (Array.isArray(l) ? l.map((a) => [a.id, a.url]) : l));
/** 보이던 페이지는 가라앉힌 뒤(두 프레임 + 지연) 닫힌다 — 하나라도 올 때까지(최대 2초) 기다린 뒤 닫힌 페이지 id 들 */
const closesSince = async (m) => {
  await waitFor(`window.__calls.slice(${m}).some(([c]) => c === 'web_tile_close')`, 2000);
  await sleep(200);
  return callsSince(m, "web_tile_close").then((l) => (Array.isArray(l) ? l.map((a) => a.id) : l));
};
const focusedId = () => ev(`(async () => (await ${TABS}).focusedPane()?.id ?? null)()`);
const spec = (id) => evj(`(async () => JSON.stringify((await ${TABS}).findPaneAnywhere(${JSON.stringify(id)})?.web ?? null))()`);
const W = (expr) => evj(`JSON.stringify((() => { const w = window.__wt; return ${expr}; })())`);
const tabsOn = (id) => W(`w.on(${JSON.stringify(id)})`);
const titles = (id) => W(`w.titles(${JSON.stringify(id)})`);
const webTileIds = () => W(`[...document.querySelectorAll('.pane-box')].filter((b) => b.querySelector('.web[data-web-current]')).map((b) => b.dataset.pane)`);
const key = async (k, code, vk, modifiers = 0) => {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(300);
};
const CTRL = 2;
const ALT_SHIFT = 1 | 8;
const ctrlT = () => key("t", "KeyT", 84, CTRL);
const ctrlW = () => key("w", "KeyW", 87, CTRL);
const nextTab = () => key("}", "BracketRight", 221, ALT_SHIFT);
const prevTab = () => key("{", "BracketLeft", 219, ALT_SHIFT);
const type = async (text) => {
  await send("Input.insertText", { text });
  await sleep(200);
};
/** 페이지가 섰다고 알린다 — 주소 · 제목 · 읽기 끝 */
const pageUp = async (id, url, title) => {
  for (const body of [{ kind: "url", url }, { kind: "title", title }, { kind: "loadEnd", success: true, errorStatus: 0 }]) {
    await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id, ...body })})`);
  }
  await sleep(300);
};
/** 64px 원을 그려 페이지 아이콘 사건으로 보낸다 */
const favicon = async (id, url, colour) => {
  await ev(`(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = ${JSON.stringify(colour)};
    g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
    const png = c.toDataURL('image/png').split(',')[1];
    window.__emit('web-tile', { window: 'main', id: ${JSON.stringify(id)}, kind: 'favicon', url: ${JSON.stringify(url)}, png });
  })()`);
  await sleep(400);
};
/** 그 타일의 고른 탭 주소 칸에 쳐서 연다 → 페이지 id(스텁이 받은 `web_tile_open`) */
const openIn = async (pid, url, title) => {
  await ev(`window.__wt.addr(${JSON.stringify(pid)})?.focus()`);
  await type(url);
  const m = await mark();
  await key("Enter", "Enter", 13);
  const ok = await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(url)})`);
  if (!ok) return null;
  const id = (await opensSince(m)).find(([, u]) => u === url)[0];
  await pageUp(id, url, title);
  return id;
};
const clickPlus = async (pid) => {
  await ev(`window.__wt.plus(${JSON.stringify(pid)})?.click()`);
  await sleep(350);
};
const clickTab = async (pid, i) => {
  await ev(`window.__wt.tabs(${JSON.stringify(pid)})[${i}]?.click()`);
  await sleep(350);
};
const rightClickTab = (pid, i) =>
  evj(`(() => {
    const el = window.__wt.tabs(${JSON.stringify(pid)})[${i}];
    const r = el.getBoundingClientRect();
    const x = r.left + Math.min(20, r.width / 2), y = r.top + r.height / 2;
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y }));
    return JSON.stringify({ x, y });
  })()`);
const menuState = () =>
  evj(`JSON.stringify((() => {
    const m = document.querySelector('[data-web-tab-menu]');
    if (!m) return null;
    return {
      items: [...m.querySelectorAll('[data-web-tab-action]')].map((b) => [b.dataset.webTabAction, b.disabled]),
      menus: document.querySelectorAll('[role="menu"]').length,
      rect: window.__wt.rect(m),
      vw: innerWidth, vh: innerHeight,
    };
  })())`);
const menuClick = async (action) => {
  await ev(`document.querySelector('[data-web-tab-action="${action}"]')?.click()`);
  await sleep(500);
};
const activeIsAddr = (pid) => ev(`document.activeElement === window.__wt.addr(${JSON.stringify(pid)}) && document.activeElement !== null`);
const URL_A = "https://example.com/";
const URL_B = "https://example.org/";
const URL_C = "https://example.net/";

// 새 문서 — 앞 판이 남긴 배치 · 다시 읽기 표시를 지운다
await ev(`sessionStorage.removeItem('h.reload'); sessionStorage.removeItem('h.ws')`);
await reloadBoot(send, ev);
// 러너가 처음 연 문서는 스텁 없이 떴다 — `Runtime.enable` 이 되돌려 준 그 문서의 오류는 세지 않는다
errors.length = 0;
const fullMsg = await ev(`(async () => (await ${I18N}).t('pane.web.tabs.full', { n: 24 }))()`);
note("상한 알림 문구", fullMsg);

// ── ① 빈 브라우저 타일 — 탭 하나여도 머리줄은 탭 줄(+ 포함) · 주소 칸은 아랫줄 ─────────────
await ev(`(async () => { (await ${PANES}).openWebPaneHere(); })()`);
check("① 빈 타일이 선다", await waitFor(`!!document.querySelector('.addr-input')`), true);
let P = await focusedId();
const oneTabRow = (id) =>
  W(`(() => { const b = w.box(${JSON.stringify(id)}); const head = b.querySelector('.pane-head'); const bar = b.querySelector('.web[data-web-current] .bar'); return [!!b.querySelector('.pane-head [data-web-tabs]'), w.tabs(${JSON.stringify(id)}).length, b.querySelectorAll('[data-web-tab-new]').length, !!b.querySelector('.pane-head .wstrip [data-web-tab-new]'), !!bar && !bar.closest('.pane-head') && !bar.querySelector('[data-web-tab-new]'), !!bar && bar.getBoundingClientRect().top >= head.getBoundingClientRect().bottom - 1]; })()`);
check("① 탭 하나짜리 탭 줄(머리줄 안) · + 는 탭 줄에 하나 · 도구줄은 머리줄 아랫줄(+ 없음)", await oneTabRow(P), [true, 1, 1, true, true, true]);
check("① 명세 = 옛 모양(탭 없음)", await spec(P), { url: "" });
/** 뒤로 · 앞으로 옆의 새로고침(읽는 중이면 중지) — 주소 칸 안에는 없다 */
const reloadBtn = (id) =>
  W(`(() => { const b = w.box(${JSON.stringify(id)}).querySelector('.web[data-web-current]'); const r = b.querySelector('[data-web-reload]');
    return { nav: [...b.querySelectorAll('.nav > button')].map((x) => x.getAttribute('aria-label')), disabled: r.disabled, inAddr: !!b.querySelector('.addr [aria-label="새로고침"], .addr [aria-label="중지"]') }; })()`);
check("① 열기 전 — 뒤로 · 앞으로 · 새로고침 순서 · 새로고침은 흐림 · 주소 칸 안에 없음", await reloadBtn(P), { nav: ["뒤로", "앞으로", "새로고침"], disabled: true, inAddr: false });
const pA = await openIn(P, URL_A, "Example Domain");
check("① 첫 탭에 페이지", typeof pA, "string");
check("① 열면 새로고침이 살아난다", await reloadBtn(P), { nav: ["뒤로", "앞으로", "새로고침"], disabled: false, inAddr: false });
{
  const RELOAD = `window.__wt.box(${JSON.stringify(P)}).querySelector('.web[data-web-current] [data-web-reload]')`;
  const histSince = (m) => W(`window.__calls.slice(${m}).filter(([c]) => c === 'web_tile_history').map(([, a]) => a.action)`);
  let m = await mark();
  await ev(`(${RELOAD}.click(), 1)`);
  await sleep(200);
  check("① 새로고침 → web_tile_history reload", await histSince(m), ["reload"]);
  await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: pA, kind: "loadStart", url: URL_A })})`);
  await sleep(250);
  check("① 읽는 중 — 같은 자리가 중지", (await reloadBtn(P)).nav, ["뒤로", "앞으로", "중지"]);
  m = await mark();
  await ev(`(${RELOAD}.click(), 1)`);
  await sleep(200);
  check("① 중지 → web_tile_history stop", await histSince(m), ["stop"]);
  await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: pA, kind: "loadEnd", success: true, errorStatus: 0 })})`);
  await sleep(250);
  check("① 다 읽으면 다시 새로고침", (await reloadBtn(P)).nav, ["뒤로", "앞으로", "새로고침"]);
}
/** 고른 탭 페이지 자리(구멍)의 top — 탭 수가 1 ↔ 2 로 바뀌어도 그대로여야 한다 */
const slotTop = (id) => W(`w.rect(w.box(${JSON.stringify(id)}).querySelector('.web[data-web-current] .slot'))?.t ?? null`);
const slot1 = await slotTop(P);
check("① 페이지 자리가 선다", typeof slot1, "number");
await shot("tabs-1.png");

// 실제 WebView2 대신 호스트에 보낼 자리와 인계 명령을 확인한다.
{
  const button = "document.querySelector('.web[data-web-current] [data-web-control]')";
  const control = async (state) => {
    await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: pA, kind: "control", state })})`);
    await waitFor(state === "idle" ? `!${button}` : `${button}?.dataset.webControl === '${state}'`, 2000);
  };
  const slot = () => W(`(() => {
    const el = w.box(${JSON.stringify(P)}).querySelector('.web[data-web-current] .slot');
    const s = el.getBoundingClientRect(), b = el.parentElement.getBoundingClientRect();
    return [Math.abs(s.width - s.height * 1.6) < 1, s.width === b.width && s.height === b.height,
      Math.abs(s.left+s.right-b.left-b.right)<1 && Math.abs(s.top+s.bottom-b.top-b.bottom)<1];
  })()`);
  const start = await mark();
  const light = "document.querySelector('.web[data-web-current] [data-web-control-light]')";
  await control("ai");
  check("인계 단추에 번역된 문구", await ev(`!!${button}.textContent.trim() && !${button}.textContent.includes('cast.')`), true);
  check("관찰 화면은 16:10 가운데 정렬", await slot().then(([ratio,,center]) => [ratio,center]), [true,true]);
  check("관찰 테두리는 WebView2 바깥 사방 2px · 포인터 통과", await ev(`(() => {
    const el = ${light}, rim = el.getBoundingClientRect();
    const s = el.parentElement.querySelector('.slot').getBoundingClientRect();
    return getComputedStyle(el).pointerEvents === 'none' &&
      [s.left-rim.left, s.top-rim.top, rim.right-s.right, rim.bottom-s.bottom].every(d => Math.abs(d-2)<0.1);
  })()`), true);
  await sleep(350);
  await shot("tabs-ai-light.png");
  const hit = `window.__emit('web-tile', ${JSON.stringify({ window: "main", id: pA, kind: "aiHit" })})`;
  await ev(hit);
  check("누름에 빛 강조", await waitFor(`!!${light}?.querySelector('[data-web-control-flash]')`, 1000), true);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  check("움직임 줄이기에서는 고정 테두리", await waitFor(`${light}?.getAnimations({subtree:true}).length === 0`, 1000), true);
  await send("Emulation.setEmulatedMedia", { features: [] });
  check("관찰만 하면 인계 없음", await callsSince(start, "web_tile_control"), []);
  await ev(`${button}.click()`);
  await control("pending");
  check("인계 대기 중 테두리 유지", await ev(`!!${light}`), true);
  check("인계 대기 중 중복 요청 차단", await ev(`${button}.disabled`), true);
  await control("local");
  check("직접 조작하면 테두리 해제", await ev(`!!${light}`), false);
  check("직접 조작하면 타일 전체", (await slot())[1], true);
  await ev(`${button}.click()`);
  await control("ai");
  check("돌려주면 고정 비율", (await slot())[0], true);
  check("돌려주면 이전 누름 없이 다시 빛남", await ev(`!!${light} && !${light}.querySelector('[data-web-control-flash]')`), true);
  check("원래 페이지에만 인계", await callsSince(start, "web_tile_control"), [{id:pA,take:true},{id:pA,take:false}]);
  await control("idle");
  check("작업 종료 시 테두리 해제", await ev(`!!${light}`), false);
  check("AI 종료 뒤 타일 전체", (await slot())[1], true);
}

// ── ② + → 탭 둘 · 머리줄에 탭 줄 · 주소 칸은 아랫줄 ─────────────────────────
await clickPlus(P);
check("② 탭 둘 · 둘째를 고름", await tabsOn(P), [false, true]);
check(
  "② 탭 줄은 머리줄 안 · 보이는 페이지 자리 하나",
  await W(`(() => { const b = w.box(${JSON.stringify(P)}); return [!!b.querySelector('.pane-head [data-web-tabs]'), b.querySelectorAll('.web:not(.off)').length]; })()`),
  [true, 1],
);
{
  const r = await W(`(() => { const b = w.box(${JSON.stringify(P)}); return { head: w.rect(b.querySelector('.pane-head')), addr: w.rect(w.addr(${JSON.stringify(P)})), bar: w.rect(b.querySelector('.web[data-web-current] .bar')), plusInHead: !!b.querySelector('.pane-head [data-web-tab-new]') }; })()`);
  note("② 머리줄 · 주소 칸 · 도구줄 좌표", r);
  check("② 주소 칸은 머리줄 아래 줄 · + 는 탭 줄에", [r.addr !== null && r.addr.t >= r.head.b - 1, r.plusInHead], [true, true]);
}
check("② 새 빈 탭의 주소 칸에 포커스", await activeIsAddr(P), true);
check("② 명세 tabs 2 · at 1", await spec(P).then((s) => [s?.tabs?.length, s?.at, s?.url, s?.tabs?.[0]?.url]), [2, 1, "", URL_A]);
await shot("tabs-2.png");

// ── ③ 새 탭에서 열기 → 제목 · 명세 ───────────────────────────────────────
const pB = await openIn(P, URL_B, "Example Org");
check("③ 둘째 탭이 연다", typeof pB, "string");
check("③ 탭 제목", await titles(P), ["Example Domain", "Example Org"]);
check("③ 명세 — 탭마다 주소 · 제목 · 맨 위 = 고른 탭", await spec(P), { url: URL_B, title: "Example Org", tabs: [{ url: URL_A, title: "Example Domain" }, { url: URL_B, title: "Example Org" }], at: 1 });

// ── ④ 탭 클릭으로 전환 ───────────────────────────────────────────────────
{
  const m = await mark();
  await clickTab(P, 0);
  check("④ 첫 탭 고름(.on · aria-selected)", await W(`w.tabs(${JSON.stringify(P)}).map((e) => [e.classList.contains('on'), e.getAttribute('aria-selected')])`), [[true, "true"], [false, "false"]]);
  check("④ 보이는 페이지 자리 하나", await W(`w.box(${JSON.stringify(P)}).querySelectorAll('.web:not(.off)').length`), 1);
  const hid = await waitFor(`window.__calls.slice(${m}).some(([c, a]) => (c === 'web_tile_visible' && a.id === ${JSON.stringify(pB)} && a.visible === false))`, 4000);
  check("④ 숨은 탭 페이지에 숨김(web_tile_visible false)", hid, true);
  check("④ 숨기기 앞에 가라앉힘(web_tile_sink)", (await callsSince(m, "web_tile_sink")).some((a) => a.id === pB), true);
  check("④ 고른 탭 페이지는 다시 보임", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_visible' && a.id === ${JSON.stringify(pA)} && a.visible === true)`, 4000), true);
  check("④ 이미 연 탭이라 web_tile_open 없음", await opensSince(m), []);
  check("④ 명세 at 0 · 맨 위 = 첫 탭", await spec(P).then((s) => [s.at, s.url, s.title]), [0, URL_A, "Example Domain"]);
  check("④ 탭이 둘이어도 페이지 자리 top 그대로", await slotTop(P), slot1);
  const m2 = await mark();
  await clickTab(P, 1);
  check("④ 되돌아가도 다시 열지 않는다", [await tabsOn(P), await opensSince(m2)], [[false, true], []]);
}

// ── ⑤ 단축키 ─────────────────────────────────────────────────────────────
// 상태 [A, B] · B 고름. 탭(머리줄의 탭 줄)에 포커스
await ev(`window.__wt.tabs(${JSON.stringify(P)})[1].focus()`);
await ctrlT();
check("⑤ 탭에서 Ctrl+T = 새 탭(셋째 · 고름)", await tabsOn(P), [false, false, true]);
check("⑤ 새 탭의 주소 칸에 포커스", await activeIsAddr(P), true);
await nextTab();
check("⑤ 주소 칸에서 Alt+Shift+] — 끝에서 처음으로", await tabsOn(P), [true, false, false]);
note("⑤ 키 뒤 포커스", await ev(`(() => { const a = document.activeElement; return a ? a.tagName + '.' + [...a.classList].join('.') + (a.hasAttribute('data-web-current') ? '[data-web-current]' : '') : null; })()`));
await nextTab();
check("⑤ Alt+Shift+] = 다음", await tabsOn(P), [false, true, false]);
await prevTab();
check("⑤ Alt+Shift+[ = 이전", await tabsOn(P), [true, false, false]);
await prevTab();
check("⑤ Alt+Shift+[ — 처음에서 끝으로", await tabsOn(P), [false, false, true]);
await ev(`window.__wt.tabs(${JSON.stringify(P)})[2].focus()`);
await prevTab();
check("⑤ 탭에 포커스가 있을 때도 Alt+Shift+[", await tabsOn(P), [false, true, false]);
await nextTab();
await ev(`window.__wt.addr(${JSON.stringify(P)})?.focus()`);
{
  const m = await mark();
  await ctrlW();
  check("⑤ 주소 칸에서 Ctrl+W = 고른 탭(빈 탭) 닫기 · 왼쪽 이웃", await tabsOn(P), [false, true]);
  check("⑤ 빈 탭이라 닫을 페이지 없음", await closesSince(m), []);
}

// ── ⑥ 닫기 단추 ───────────────────────────────────────────────────────────
await clickPlus(P);
const pC = await openIn(P, URL_C, "Example Net");
check("⑥ 셋째 탭 열림", [typeof pC, await tabsOn(P)], ["string", [false, false, true]]);
{
  let m = await mark();
  await ev(`window.__wt.tabs(${JSON.stringify(P)})[1].querySelector('.wt-x').click()`);
  await sleep(400);
  check("⑥ 고르지 않은 탭 ✕ → 그 페이지 web_tile_close", await closesSince(m), [pB]);
  check("⑥ 고른 탭 그대로", [await titles(P), await tabsOn(P)], [["Example Domain", "Example Net"], [false, true]]);
  m = await mark();
  await ev(`window.__wt.tabs(${JSON.stringify(P)})[1].querySelector('.wt-x').click()`);
  await sleep(500);
  check("⑥ 고른 탭 ✕ → 그 페이지 닫힘", await closesSince(m), [pC]);
  check(
    "⑥ 하나가 되어도 탭 하나짜리 탭 줄 · 도구줄은 아랫줄",
    await oneTabRow(P),
    [true, 1, 1, true, true, true],
  );
  check("⑥ 남은 탭 = 첫 페이지 · 명세 옛 모양", await spec(P), { url: URL_A, title: "Example Domain" });
  check("⑥ 남은 페이지가 다시 보임", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_visible' && a.id === ${JSON.stringify(pA)} && a.visible === true)`, 4000), true);
  check("⑥ 탭이 하나로 돌아와도 페이지 자리 top 그대로", await slotTop(P), slot1);
}
// 탭 하나일 때 탭 줄의 + 단추에서 Ctrl+T · 새 탭 주소 칸에서 Ctrl+W
await ev(`window.__wt.plus(${JSON.stringify(P)}).focus()`);
await ctrlT();
check("⑥ 탭 하나짜리 탭 줄의 + 에서 Ctrl+T = 탭 둘", await tabsOn(P), [false, true]);
await ctrlW();
check(
  "⑥ 탭 둘에서 Ctrl+W → 다시 탭 하나 · 타일은 남음(탭 줄 그대로)",
  [await ev(`!!window.__wt.box(${JSON.stringify(P)})`), await W(`w.box(${JSON.stringify(P)}).querySelectorAll('.pane-head [data-web-tabs]').length`), (await tabsOn(P)).length],
  [true, 1, 1],
);
/** 지금 고른 타일 옆에 빈 브라우저 타일을 새로 연다 → 그 타일 id */
const openFreshTile = async () => {
  const before = await webTileIds();
  await ev(`(async () => { (await ${PANES}).openWebPaneHere(); })()`);
  await waitFor(`[...document.querySelectorAll('.pane-box')].filter((b) => b.querySelector('.web[data-web-current]')).length > ${before.length}`);
  return (await webTileIds()).find((x) => !before.includes(x)) ?? null;
};
// 마지막 페이지 탭을 닫으면 타일이 닫힌다(머리줄의 타일 닫기 단추와 같은 길)
{
  await ev(`window.__wt.plus(${JSON.stringify(P)}).focus()`);
  const m = await mark();
  await ctrlW();
  await sleep(600);
  check("⑥ 마지막 탭에서 Ctrl+W → 페이지 닫힘", await closesSince(m), [pA]);
  check("⑥ 마지막 탭에서 Ctrl+W → 타일이 닫힘", [await ev(`!!window.__wt.box(${JSON.stringify(P)})`), await spec(P)], [false, null]);
}
{
  const X = await openFreshTile();
  check("⑥ 새 빈 타일", typeof X, "string");
  const pX = await openIn(X, URL_B, "Example Org");
  const m = await mark();
  await ev(`window.__wt.tabs(${JSON.stringify(X)})[0].querySelector('.wt-x').click()`);
  await sleep(600);
  check("⑥ 탭 하나짜리 타일의 탭 ✕ → 페이지 닫힘", await closesSince(m), [pX]);
  check("⑥ 탭 하나짜리 타일의 탭 ✕ → 타일이 닫힘", [await ev(`!!window.__wt.box(${JSON.stringify(X)})`), await spec(X)], [false, null]);
}
P = await openFreshTile();
check("⑥ 뒤 묶음을 위한 새 빈 타일", [typeof P, await spec(P)], ["string", { url: "" }]);

// ── ⑦ 우클릭 메뉴 ─────────────────────────────────────────────────────────
const pA2 = await openIn(P, URL_A, "Example Domain");
await clickPlus(P);
// 상태 [A, 빈] · 빈 탭 고름
{
  const at = await rightClickTab(P, 1);
  await sleep(250);
  const s = await menuState();
  check("⑦ 빈 탭 메뉴 — 넷 · 복제만 꺼짐 · 메뉴 하나만", s && [s.items, s.menus], [[["move-beside", false], ["duplicate", true], ["close-others", false], ["close", false]], 1]);
  check("⑦ 누른 자리에 · 화면 안", s && [Math.abs(s.rect.l - Math.round(at.x)) <= 2, Math.abs(s.rect.t - Math.round(at.y)) <= 2, s.rect.l >= 0 && s.rect.r <= s.vw && s.rect.t >= 0 && s.rect.b <= s.vh], [true, true, true]);
  await key("Escape", "Escape", 27);
  check("⑦ Esc 로 닫히고 포커스는 그 탭으로", [await ev(`!!document.querySelector('[data-web-tab-menu]')`), await ev(`document.activeElement === window.__wt.tabs(${JSON.stringify(P)})[1]`)], [false, true]);
}
// 빈 탭 [옆 타일로 빼기] — 옆에 빈 브라우저 타일 · 원래 탭 빠짐. 확인한 뒤 새 타일을 닫고 [A, 빈] 으로 되돌린다
{
  const before = await webTileIds();
  await rightClickTab(P, 1);
  await sleep(250);
  const m = await mark();
  await menuClick("move-beside");
  await sleep(600);
  const B0 = (await webTileIds()).find((x) => !before.includes(x)) ?? null;
  check(
    "⑦ 빈 탭 [옆 타일로 빼기] → 옆에 빈 브라우저 타일 · 원래 탭 빠짐 · 페이지 열기 없음",
    [typeof B0, B0 && (await spec(B0)), await spec(P), (await opensSince(m)).length],
    ["string", { url: "" }, { url: URL_A, title: "Example Domain" }, 0],
  );
  if (B0 !== null) await ev(`(async () => { const w = await ${TABS}; w.closePaneNow(w.tabOfPane(${JSON.stringify(B0)}).id, ${JSON.stringify(B0)}); })()`);
  await sleep(500);
  await clickPlus(P);
  check("⑦ 새 타일 닫고 [A, 빈] 으로", [(await webTileIds()).length, await tabsOn(P)], [1, [false, true]]);
}
{
  await rightClickTab(P, 0);
  await sleep(250);
  const s = await menuState();
  check("⑦ 페이지 탭 메뉴 — 모두 켜짐", s?.items, [["move-beside", false], ["duplicate", false], ["close-others", false], ["close", false]]);
  await shot("tabs-menu.png");
  const m = await mark();
  await menuClick("duplicate");
  check("⑦ 복제 → 바로 뒤에 같은 주소 · 고름", [await tabsOn(P), await spec(P).then((x) => x.tabs.map((t) => t.url))], [[false, true, false], [URL_A, URL_A, ""]]);
  check("⑦ 복제 탭이 같은 주소로 연다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(URL_A)})`), true);
  check("⑦ 메뉴 걷힘", await ev(`!!document.querySelector('[data-web-tab-menu]')`), false);
}
const pDup = (await opensSince(0)).filter(([, u]) => u === URL_A).at(-1)[0];
let Q;
{
  const before = await webTileIds();
  await rightClickTab(P, 1);
  await sleep(250);
  const m = await mark();
  await menuClick("move-beside");
  await sleep(600);
  const after = await webTileIds();
  Q = after.find((x) => !before.includes(x));
  check("⑦ 옆 타일로 빼기 → 새 브라우저 타일", [before.length, after.length, typeof Q], [1, 2, "string"]);
  check("⑦ 원래 타일에서 그 탭이 빠짐 · 페이지 닫힘", [await spec(P).then((x) => x.tabs.map((t) => t.url)), await closesSince(m)], [[URL_A, ""], [pDup]]);
  check("⑦ 새 타일이 그 주소로 연다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(URL_A)})`), true);
  check("⑦ 새 타일 명세", await spec(Q), { url: URL_A });
}
const pQ = (await opensSince(0)).filter(([, u]) => u === URL_A).at(-1)[0];
await pageUp(pQ, URL_A, "Example Domain");
{
  await clickPlus(P);
  const n = (await tabsOn(P)).length;
  await rightClickTab(P, n - 1);
  await sleep(250);
  await menuClick("close");
  check("⑦ 닫기", (await tabsOn(P)).length, n - 1);
  await rightClickTab(P, 1);
  await sleep(250);
  const m = await mark();
  await menuClick("close-others");
  check("⑦ 다른 페이지 탭 닫기 → 그 탭 하나(탭 하나짜리 탭 줄)", [await spec(P), (await tabsOn(P)).length], [{ url: "" }, 1]);
  check("⑦ 닫힌 페이지 web_tile_close", await closesSince(m), [pA2]);
}

// ── ⑧ 탭 여럿(제목 · 아이콘) · 끌어 순서 바꾸기 ─────────────────────────────
const U1 = "https://one.example.com/";
const U2 = "https://two.example.com/a/very/long/path";
const U3 = "https://three.example.com/";
const p1 = await openIn(P, U1, "One");
await clickPlus(P);
const p2 = await openIn(P, U2, "두 번째 페이지 — 아주 긴 제목이 잘리는지 보는 글");
await clickPlus(P);
const p3 = await openIn(P, U3, "Three");
await favicon(p1, U1, "#e5484d");
await favicon(p3, U3, "#30a46c");
check("⑧ 탭 셋 · 제목", await titles(P), ["One", "두 번째 페이지 — 아주 긴 제목이 잘리는지 보는 글", "Three"]);
check("⑧ 아이콘 — 받은 탭만 그림", await W(`w.tabs(${JSON.stringify(P)}).map((e) => !!e.querySelector('.wt-ico img'))`), [true, false, true]);
{
  const g = await W(`(() => { const id = ${JSON.stringify(P)}; const list = w.strip(id); return { strip: w.rect(list.closest('.wstrip')).w, list: w.rect(list).w, tabs: w.tabs(id).map((e) => [Math.round(e.getBoundingClientRect().width), getComputedStyle(e.querySelector('.wt-title')).display !== 'none']) }; })()`);
  note("⑧ 탭 셋일 때 탭 줄 · 탭 폭", g);
  check("⑧ 자리가 넉넉하면 탭마다 제목이 보인다(폭 > 40)", g.tabs.map(([wd, shown]) => wd > 40 && shown), [true, true, true]);
}
await shot("tabs-many.png");
const drag = (from, to) =>
  ev(`(() => {
    const t = window.__wt.tabs(${JSON.stringify(P)});
    const src = t[${from}], dst = t[${to}];
    const dt = new DataTransfer();
    // 놓을 자리는 커서로 정한다 — 받는 탭의 왼쪽 1/4(그 탭 앞)
    const r = dst.getBoundingClientRect();
    const x = r.left + r.width * 0.25, y = r.top + r.height / 2;
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
    fire(src, 'dragstart');
    const over = !fire(dst, 'dragover');
    fire(dst, 'drop');
    fire(src, 'dragend');
    return over;
  })()`);
check("⑧ 탭 위 dragover 를 받는다(preventDefault)", await drag(2, 0), true);
await sleep(300);
check("⑧ 끌어 놓으면 순서 · 고른 탭이 따라감", [await titles(P).then((l) => l.map((x) => x.slice(0, 5))), await tabsOn(P)], [["Three", "One", "두 번째 "], [true, false, false]]);
check("⑧ 명세에 순서 · at", await spec(P).then((s) => [s.tabs.map((t) => t.url), s.at]), [[U3, U1, U2], 0]);
await drag(2, 1);
await sleep(300);
check("⑧ 고르지 않은 탭 옮기기 — 고른 탭 그대로", [await spec(P).then((s) => [s.tabs.map((t) => t.url), s.at])], [[[U3, U2, U1], 0]]);
{
  // 다른 MIME(파일 등)은 받지 않는다
  const r = await ev(`(() => { const dst = window.__wt.tabs(${JSON.stringify(P)})[0]; const dt = new DataTransfer(); dt.setData('text/plain', 'x'); return !dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); })()`);
  check("⑧ 다른 끌기(text/plain)는 받지 않는다", r, false);
}

// ── ⑫ 브라우저 타일 둘 나란히 · 좁은 타일 ───────────────────────────────────
await clickPlus(Q);
check("⑫ 옆 타일도 탭 둘", await tabsOn(Q), [false, true]);
note("⑫ 포커스 타일", (await focusedId()) === Q ? "Q(오른쪽)" : (await focusedId()) === P ? "P(왼쪽)" : await focusedId());
{
  const look = await W(`[${JSON.stringify(P)}, ${JSON.stringify(Q)}].map((id) => { const on = w.strip(id)?.querySelector('.wtab.on'); const cs = on && getComputedStyle(on); return { box: w.rect(w.box(id)), on: cs && [cs.backgroundColor, cs.borderColor, cs.color], focus: w.box(id).querySelector('[data-tile-focus]') !== null && document.activeElement !== null && w.box(id).contains(document.activeElement) }; })`);
  note("⑫ 두 타일의 고른 탭 모양", look);
}
await shot("tabs-two-tiles.png");
await send("Emulation.setDeviceMetricsOverride", { width: 820, height: 860, deviceScaleFactor: 0, mobile: false });
await sleep(1200);
{
  const fit = await W(`[${JSON.stringify(P)}, ${JSON.stringify(Q)}].map((id) => {
    const b = w.box(id), br = b.getBoundingClientRect();
    const head = b.querySelector('.pane-head');
    const inside = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.left >= br.left - 1 && r.right <= br.right + 1; };
    return { w: Math.round(br.width), strip: inside(b.querySelector('.wstrip')), plus: inside(w.plus(id)), addr: inside(b.querySelector('.web[data-web-current] .addr')), bar: inside(b.querySelector('.web[data-web-current] .bar')), headOverflow: head.scrollWidth > head.clientWidth + 1 };
  })`);
  note("⑫ 좁은 타일 폭 · 넘침", fit);
  check("⑫ 좁은 타일(~400px)에서 탭 줄 · + · 주소 칸 · 도구줄이 타일 안 · 머리줄 넘침 없음", fit.map((f) => [f.strip, f.plus, f.addr, f.bar, f.headOverflow]), [[true, true, true, true, false], [true, true, true, true, false]]);
}
await shot("tabs-narrow.png");
await send("Emulation.clearDeviceMetricsOverride");
await sleep(1000);

// ── ⑨ 상한 24 ────────────────────────────────────────────────────────────
{
  const start = (await tabsOn(P)).length;
  for (let i = start; i < 24; i++) {
    await ev(`window.__wt.plus(${JSON.stringify(P)})?.click()`);
    await sleep(120);
  }
  await sleep(500);
  check("⑨ 24개까지 열림", (await tabsOn(P)).length, 24);
  await ev(`document.querySelectorAll('.toasts .toast').forEach((t) => t.remove())`);
  await clickPlus(P);
  check("⑨ 한 번 더 + → 늘지 않음", (await tabsOn(P)).length, 24);
  check("⑨ 알림 토스트", await waitFor(`[...document.querySelectorAll('.toasts .toast')].some((t) => t.textContent.includes(${JSON.stringify(fullMsg)}))`, 3000), true);
  await ev(`window.__wt.addr(${JSON.stringify(P)})?.focus()`);
  await ctrlT();
  check("⑨ Ctrl+T 도 늘지 않음", (await tabsOn(P)).length, 24);
  check("⑨ 명세도 24", await spec(P).then((s) => s.tabs.length), 24);
  const g = await W(`(() => {
    const id = ${JSON.stringify(P)}, b = w.box(id), br = b.getBoundingClientRect();
    const list = w.strip(id), lr = list.getBoundingClientRect(), pr = w.plus(id).getBoundingClientRect();
    const widths = w.tabs(id).map((e) => Math.round(e.getBoundingClientRect().width));
    return { box: [Math.round(br.left), Math.round(br.right)], list: [Math.round(lr.left), Math.round(lr.right)], plus: [Math.round(pr.left), Math.round(pr.right)], minW: Math.min(...widths), maxW: Math.max(...widths), titlesShown: w.tabs(id).filter((e) => getComputedStyle(e.querySelector('.wt-title')).display !== 'none').length, scroll: list.scrollWidth > list.clientWidth, onVisible: (() => { const o = list.querySelector('.wtab.on').getBoundingClientRect(); return o.left >= lr.left - 1 && o.right <= lr.right + 1; })() };
  })()`);
  note("⑨ 24개 탭 줄 좌표", g);
  check("⑨ 탭 줄 · + 가 타일 안 · 고른 탭이 보이는 자리", [g.list[1] <= g.box[1] + 1, g.plus[1] <= g.box[1] + 1, g.list[1] <= g.plus[0] + 1, g.onVisible], [true, true, true, true]);
  check("⑨ 탭 폭이 줄어 아이콘만(제목 숨김)", [g.minW <= 40, g.titlesShown], [true, 0]);
  await shot("tabs-24.png");
}

// ── ⑩ 페이지의 새 창 사건 ────────────────────────────────────────────────
{
  const before = await webTileIds();
  const m = await mark();
  await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: p3, kind: "newWindow", url: "https://popup.example.com/" })})`);
  await sleep(700);
  const after = await webTileIds();
  const R = after.find((x) => !before.includes(x));
  check("⑩ 꽉 찬 타일의 새 창 → 옆에 새 브라우저 타일", [after.length - before.length, (await tabsOn(P)).length], [1, 24]);
  check("⑩ 새 타일이 그 주소로", [R ? await spec(R) : null, await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === 'https://popup.example.com/')`)], [{ url: "https://popup.example.com/" }, true]);
}
{
  const before = await webTileIds();
  const m = await mark();
  await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: pQ, kind: "newWindow", url: "https://child.example.com/" })})`);
  await sleep(700);
  // Q 는 [A, 빈 탭] · 빈 탭 고름 — 새 탭은 고른 탭 바로 뒤
  check("⑩ 새 창 → 같은 타일의 새 페이지 탭(고른 탭 바로 뒤 · 고름)", [await tabsOn(Q), (await webTileIds()).length === before.length], [[false, false, true], true]);
  check("⑩ 그 주소로 연다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === 'https://child.example.com/')`), true);
  check("⑩ 명세", await spec(Q).then((s) => [s.tabs.map((t) => t.url), s.at]), [[URL_A, "", "https://child.example.com/"], 2]);
  const m2 = await mark();
  await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: pQ, kind: "newWindow", url: "file:///C:/secret.html" })})`);
  await sleep(500);
  check("⑩ 로컬 파일 새 창은 탭도 타일도 아님", [(await tabsOn(Q)).length, await opensSince(m2)], [3, []]);
}

// ── ⑪ 저장 · 복원 ─────────────────────────────────────────────────────────
await clickTab(P, 0); // P 는 첫 탭(Three)을 고른 채 저장
await ev(`(async () => { await (await ${TABS}).flushTabSave(); })()`);
await sleep(500);
const savedWeb = await evj(`JSON.stringify((() => { const out = []; const walk = (o) => { if (!o || typeof o !== 'object') return; if (o.web && typeof o.web === 'object' && typeof o.web.url === 'string') out.push(o.web); for (const v of Object.values(o)) walk(v); }; walk(JSON.parse(sessionStorage.getItem('h.ws') ?? 'null')); return out; })())`);
check("⑪ 배치 파일에 탭 목록이 든다(24 · 3 · 1)", Array.isArray(savedWeb) ? savedWeb.map((w) => w.tabs?.length ?? 1).sort((a, b) => b - a) : savedWeb, [24, 3, 1]);
{
  const liveSpecs = await evj(`(async () => { const T = await ${TABS}; return JSON.stringify(${JSON.stringify([P, Q])}.map((id) => T.findPaneAnywhere(id)?.web)); })()`);
  const wantOpens = savedWeb.map((w) => w.url).filter((u) => u !== "").sort();
  await ev(`sessionStorage.setItem('h.reload', '1')`);
  await reloadBoot(send, ev);
  await ev(`sessionStorage.removeItem('h.reload')`);
  const ids = await webTileIds();
  check("⑪ 브라우저 타일 셋 복원", ids.length, 3);
  const restored = await evj(`(async () => { const T = await ${TABS}; return JSON.stringify(${JSON.stringify(ids)}.map((id) => T.findPaneAnywhere(id)?.web)); })()`);
  check("⑪ 명세 그대로(P · Q)", liveSpecs.every((s) => restored.some((r) => JSON.stringify(r) === JSON.stringify(s))), true);
  const strips = await W(`${JSON.stringify(ids)}.map((id) => [w.tabs(id).length, w.at(id)])`);
  check("⑪ 탭 수 · 고른 탭", strips.slice().sort((a, b) => b[0] - a[0]), [[24, 0], [3, 2], [1, 0]]);
  await waitFor(`window.__calls.filter(([c]) => c === 'web_tile_open').length >= ${wantOpens.length}`, 8000);
  await sleep(800);
  check("⑪ web_tile_open 은 타일마다 고른 탭 하나만", (await opensSince(0)).map(([, u]) => u).sort(), wantOpens);
  const Q2 = ids.find((id) => restored[ids.indexOf(id)]?.tabs?.length === 3);
  const m = await mark();
  await clickTab(Q2, 0);
  check("④/⑪ 처음 고르는 탭은 그때 연다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(URL_A)})`), true);
  await clickTab(Q2, 1);
  await clickTab(Q2, 0);
  check("④/⑪ 빈 탭 · 다시 고른 탭은 열지 않는다", (await opensSince(m)).map(([, u]) => u), [URL_A]);
}

// ── ⑭ 타일 밖 웹 링크(터미널 등) → 같은 탭의 열린 브라우저 타일에 페이지 탭 ─────────────
{
  const SESS = importApp("lib/session.ts");
  const LINKS = importApp("app/web-links.svelte.ts");
  const GEN = importApp("settings/model/actions-general.ts");
  /** 새 앱 탭의 터미널 타일 — 링크를 누르는 쪽 */
  const T = await ev(`(async () => { const w = await ${TABS}; const s = await ${SESS}; const p = s.newLocalPane(); w.openInNewTab(p); return p.id; })()`);
  check("⑭ 새 탭에 터미널 타일", typeof T, "string");
  await sleep(500);
  /** 지금 앱 탭의 브라우저 타일 id(배치 순서) */
  const webs = () =>
    evj(`(async () => { const t = (await ${TABS}).activeTab(); const walk = (n) => n.type === 'leaf' ? [n.pane] : [...walk(n.a), ...walk(n.b)]; return JSON.stringify(walk(t.root).filter((p) => p.kind === 'web').map((p) => p.id)); })()`);
  const link = async (url, opts) => {
    const r = await ev(`(async () => (await ${LINKS}).openWebLink(${JSON.stringify(url)}, ${JSON.stringify(opts)}))()`);
    await sleep(500);
    return r;
  };
  const focusOn = async (id) => {
    await ev(`(async () => { const w = await ${TABS}; w.focusTile(w.activeTabId(), ${JSON.stringify(id)}); })()`);
    await sleep(300);
  };
  const urls = (id) => spec(id).then((s) => (s && s.tabs ? [s.tabs.map((t) => t.url), s.at] : s && [[s.url], 0]));
  const L1 = "https://l1.example.com/";
  const L2 = "https://l2.example.com/";
  const L3 = "https://l3.example.com/";
  const L4 = "https://l4.example.com/";
  const L5 = "https://l5.example.com/";

  check("⑭ 브라우저 타일이 없으면 → 새 타일", [await link(L1, { near: T }), (await webs()).length], [true, 1]);
  const [W1] = await webs();
  await waitFor(`!!window.__wt.box(${JSON.stringify(W1)})?.querySelector('.web[data-web-current]')`);
  await focusOn(T);
  await link(L2, { near: T });
  check("⑭ 있으면 → 타일 수 그대로 · 그 타일에 페이지 탭 하나 더 · 고름", [(await webs()).length, await urls(W1)], [1, [[L1, L2], 1]]);
  check("⑭ 포커스는 그 브라우저 타일", await focusedId(), W1);
  check("⑭ 탭 줄도 그 탭을 고름", await tabsOn(W1), [false, true]);
  await focusOn(T);
  await link(L1, { near: T });
  check("⑭ 같은 주소 → 탭 수 그대로 · 그 탭을 고름", [await urls(W1), await focusedId()], [[[L1, L2], 0], W1]);

  await focusOn(T);
  await ev(`(async () => (await ${GEN}).setWebReuseTile(false))()`);
  await link(L3, { near: T });
  await ev(`(async () => (await ${GEN}).setWebReuseTile(true))()`);
  const W2 = (await webs()).find((x) => x !== W1);
  check("⑭ 스위치를 끄면 → 새 타일", [(await webs()).length, W2 ? await urls(W2) : null, await urls(W1)], [2, [[L3], 0], [[L1, L2], 0]]);
  await waitFor(`!!window.__wt.box(${JSON.stringify(W2)})?.querySelector('.web[data-web-current]')`);

  // 가장 최근에 쓴 브라우저 타일 — W2(방금 열림) → W1 을 포커스한 뒤면 W1
  await focusOn(T);
  await link(L4, { near: T });
  check("⑭ 여럿이면 가장 최근에 쓴 것(W2)", [await urls(W2), await urls(W1)], [[[L3, L4], 1], [[L1, L2], 0]]);
  await focusOn(W1);
  await focusOn(T);
  await link(L5, { near: T });
  check("⑭ W1 을 포커스한 뒤면 W1", [await urls(W1), await urls(W2)], [[[L1, L5, L2], 1], [[L3, L4], 1]]);

  // 꽉 찬 타일(가장 최근) → 새 타일
  for (let i = (await tabsOn(W1)).length; i < 24; i++) {
    await ev(`window.__wt.plus(${JSON.stringify(W1)})?.click()`);
    await sleep(100);
  }
  await sleep(400);
  check("⑭ W1 24개", (await tabsOn(W1)).length, 24);
  await focusOn(T);
  await link("https://full.example.com/", { near: T });
  check("⑭ 꽉 찼으면 → 새 타일(W1 · W2 는 그대로)", [(await webs()).length, (await tabsOn(W1)).length, (await urls(W2))[0].length], [3, 24, 2]);

  // [옆 타일로 빼기] 는 스위치와 상관없이 새 타일
  {
    const before = (await webs()).length;
    await rightClickTab(W2, 0);
    await sleep(250);
    await menuClick("move-beside");
    await sleep(600);
    check("⑭ [옆 타일로 빼기] → 새 타일(다른 브라우저 타일에 붙지 않음)", [(await webs()).length - before, await urls(W2)], [1, [[L4], 0]]);
  }
}

// ── ⑮ 페이지 탭 끌기 — 빈칸 표시 · 다른 브라우저 타일 · 타일 가장자리 · 앱 탭 줄 · 꽉 찬 타일 ─────────────
{
  const SESS = importApp("lib/session.ts");
  const D = (n) => `https://${n.toLowerCase()}.drag.example.com/`;
  const specOf = (names, at = 0) => ({ url: D(names[at]), title: names[at], tabs: names.map((n) => ({ url: D(n), title: n })), at });
  /** 새 앱 탭 — X [A B C] · 옆에 Y [D E] · 그 아래 S [F](탭 하나) · FULL(24) */
  const ids = await evj(`(async () => {
    const w = await ${TABS}; const s = await ${SESS};
    const x = s.newWebPaneOf(${JSON.stringify(specOf(["A", "B", "C"]))});
    w.openInNewTab(x);
    const tab = w.tabOfPane(x.id);
    const y = s.newWebPaneOf(${JSON.stringify(specOf(["D", "E"]))});
    w.openPaneBeside(tab.id, x.id, y, 'row');
    const one = s.newWebPane(${JSON.stringify(D("F"))}, 'F');
    w.openPaneBeside(tab.id, y.id, one, 'col');
    const full = s.newWebPaneOf(${JSON.stringify(specOf(Array.from({ length: 24 }, (_, i) => `N${i}`)))});
    w.openPaneBeside(tab.id, x.id, full, 'col');
    return JSON.stringify({ X: x.id, Y: y.id, S: one.id, F: full.id, tab: tab.id });
  })()`);
  check("⑮ 끌기 판이 선다", typeof ids?.X, "string");
  const { X, Y, S, F } = ids;
  await waitFor(`[${JSON.stringify(X)}, ${JSON.stringify(Y)}, ${JSON.stringify(F)}].every((id) => window.__wt.tabs(id).length > 1) && !!window.__wt.box(${JSON.stringify(S)})?.querySelector('[data-pane-tools]')`);
  await sleep(600);
  // 끌기 한 벌 — DataTransfer 는 시작부터 놓기까지 같은 것을 쓴다(창에 둔다)
  await ev(`window.__dd = {
    at: (el, fx = 0.5, fy = 0.5) => { const r = el.getBoundingClientRect(); return [r.left + r.width * fx, r.top + r.height * fy]; },
    fire: (el, type, [x, y]) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.__dd.dt, clientX: x, clientY: y })),
    start: (el) => { window.__dd.dt = new DataTransfer(); window.__dd.src = el; return window.__dd.fire(el, 'dragstart', window.__dd.at(el)); },
    over: (el, fx, fy) => !window.__dd.fire(el, 'dragover', window.__dd.at(el, fx, fy)),
    drop: (el, fx, fy) => window.__dd.fire(el, 'drop', window.__dd.at(el, fx, fy)),
    end: () => { const s = window.__dd.src; if (s?.isConnected) window.__dd.fire(s, 'dragend', window.__dd.at(s)); },
  }; true`);
  const tabSel = (id, i) => `window.__wt.tabs(${JSON.stringify(id)})[${i}]`;
  const urlsOf = (id) => spec(id).then((s) => (s && s.tabs ? [s.tabs.map((t) => t.title), s.at] : s && [[s.title], 0]));

  // ⓐ 자기 탭 줄 — 끄는 동안 빈칸 · 놓으면 순서
  check("ⓐ 끌기 시작(A)", await ev(`window.__dd.start(${tabSel(X, 0)})`), true);
  check("ⓐ 자기 탭 줄 끝(C 오른쪽) 위를 받는다", await ev(`window.__dd.over(${tabSel(X, 2)}, 0.85)`), true);
  await sleep(250);
  check(
    "ⓐ 끄는 탭은 비운 칸 · 이웃(B C)이 비켜섬 · 캔버스 놓기 표시 없음",
    await W(`(() => { const t = w.tabs(${JSON.stringify(X)}); return [t[0].classList.contains('lifted'), !!t[1].style.transform, !!t[2].style.transform, !!w.box(${JSON.stringify(X)}).querySelector('.drop')]; })()`),
    [true, true, true, false],
  );
  await shot("tabs-drag-gap.png");
  await ev(`window.__dd.drop(${tabSel(X, 2)}, 0.85)`);
  await ev(`window.__dd.end()`);
  await sleep(400);
  check("ⓐ 놓으면 순서가 바뀐다(A 가 끝) · 고른 탭(A) 따라감", await urlsOf(X), [["B", "C", "A"], 2]);
  check("ⓐ 끝나면 비켜섬 · 빈칸 걷힘", await W(`w.tabs(${JSON.stringify(X)}).map((e) => !!e.style.transform || e.classList.contains('lifted') || e.classList.contains('away'))`), [false, false, false]);

  // ⓑ 다른 브라우저 타일의 탭 줄 — 빈칸 · 끼어들어 고름 · 원래 탭 빠짐
  {
    await ev(`window.__dd.start(${tabSel(X, 0)})`); // B
    check("ⓑ Y 탭 줄(E 앞) 위를 받는다", await ev(`window.__dd.over(${tabSel(Y, 1)}, 0.2)`), true);
    await sleep(250);
    check(
      "ⓑ Y 에 빈칸(E 가 비켜섬 · 자리 칸) · 캔버스 놓기 표시 없음",
      await W(`(() => { const b = w.box(${JSON.stringify(Y)}); const t = w.tabs(${JSON.stringify(Y)}); return [!t[0].style.transform, !!t[1].style.transform, !!w.strip(${JSON.stringify(Y)}).querySelector('.wt-slot'), !!b.querySelector('.drop')]; })()`),
      [true, true, true, false],
    );
    check("ⓑ 출처 탭은 흐리게(줄 밖)", await W(`w.tabs(${JSON.stringify(X)})[0].classList.contains('away')`), true);
    const m = await mark();
    await ev(`window.__dd.drop(${tabSel(Y, 1)}, 0.2)`);
    await ev(`window.__dd.end()`);
    await sleep(500);
    check("ⓑ Y = D B E · B 고름", await urlsOf(Y), [["D", "B", "E"], 1]);
    check("ⓑ X 에서 B 가 빠짐", await urlsOf(X), [["C", "A"], 1]);
    check("ⓑ 새 자리에서 B 주소를 다시 읽는다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(D("B"))})`, 4000), true);
    check("ⓑ 놓은 뒤 빈칸 걷힘", await W(`[!!w.strip(${JSON.stringify(Y)}).querySelector('.wt-slot'), w.tabs(${JSON.stringify(Y)}).some((e) => !!e.style.transform)]`), [false, false]);
  }

  // ⓒ 꽉 찬 타일은 받지 않는다(탭 줄 · 캔버스 둘 다)
  {
    await ev(`window.__dd.start(${tabSel(X, 0)})`); // C
    check("ⓒ 꽉 찬 타일 탭 줄 위는 받지 않는다", await ev(`window.__dd.over(${tabSel(F, 3)}, 0.3)`), false);
    check("ⓒ 꽉 찬 타일에 빈칸 · 놓기 표시 없음", await W(`[!!w.strip(${JSON.stringify(F)}).querySelector('.wt-slot'), !!w.box(${JSON.stringify(F)}).querySelector('.drop')]`), [false, false]);
    await ev(`window.__dd.end()`);
    await sleep(300);
    check("ⓒ 아무것도 옮겨지지 않음", [await urlsOf(X), (await spec(F)).tabs.length], [[["C", "A"], 1], 24]);
  }

  // ⓓ 탭 하나짜리 타일의 탭 줄(그 탭 뒤) — 그 타일의 페이지 탭으로
  {
    await ev(`window.__dd.start(${tabSel(Y, 0)})`); // D
    check("ⓓ 탭 하나짜리 탭 줄(F 뒤) 위를 받는다", await ev(`window.__dd.over(${tabSel(S, 0)}, 0.8)`), true);
    await sleep(200);
    check("ⓓ 탭 줄에 빈칸 · 캔버스 놓기 표시 없음", await W(`[!!w.strip(${JSON.stringify(S)}).querySelector('.wt-slot'), !!w.box(${JSON.stringify(S)}).querySelector('.drop')]`), [true, false]);
    await ev(`window.__dd.drop(${tabSel(S, 0)}, 0.8)`);
    await ev(`window.__dd.end()`);
    await sleep(500);
    check("ⓓ S = F D · D 고름 · Y 에서 D 빠짐", [await urlsOf(S), await urlsOf(Y), (await tabsOn(S)).length], [[["F", "D"], 1], [["B", "E"], 0], 2]);
  }

  // ⓔ 타일 가장자리 — 그 자리를 나눠 새 브라우저 타일 · 원래 탭 빠짐
  {
    const before = await webTileIds();
    const body = `window.__wt.box(${JSON.stringify(Y)}).querySelector('.pane-body')`;
    await ev(`window.__dd.start(${tabSel(X, 1)})`); // A
    check("ⓔ Y 아래 가장자리 위를 받는다", await ev(`window.__dd.over(${body}, 0.5, 0.95)`), true);
    await sleep(250);
    check("ⓔ 타일 끌기와 같은 놓기 표시(아래 절반 · 또는 배치 미리보기)", await ev(`!!window.__wt.box(${JSON.stringify(Y)}).querySelector('.drop.bottom') || !!document.querySelector('.drop-ghost')`), true);
    await ev(`window.__dd.drop(${body}, 0.5, 0.95)`);
    await ev(`window.__dd.end()`);
    await sleep(800);
    const after = await webTileIds();
    const Z = after.find((x) => !before.includes(x));
    check("ⓔ 새 브라우저 타일이 선다 · 그 주소 · X 에서 A 빠짐(탭 하나)", [typeof Z, Z ? await spec(Z) : null, await spec(X), (await tabsOn(X)).length], ["string", { url: D("A"), title: "A" }, { url: D("C"), title: "C" }, 1]);
    const zr = await W(`[w.rect(w.box(${JSON.stringify(Y)})), w.rect(w.box(${JSON.stringify(Z)}))]`);
    check("ⓔ 새 타일은 Y 아래", zr[1].t >= zr[0].b - 2, true);
  }

  // ⓕ 앱 탭 줄 — 새 앱 탭에 브라우저 타일 하나
  {
    const tabCount = () => ev(`(async () => (await ${TABS}).currentWorkspaceTabs().length)()`);
    const n0 = await tabCount();
    const firstTab = `document.querySelector('.tabs .strip [data-tab]')`;
    const firstId = await ev(`${firstTab}?.dataset.tab ?? null`);
    await ev(`window.__dd.start(${tabSel(S, 1)})`); // D
    check("ⓕ 앱 탭 줄(첫 탭 앞) 위를 받는다", await ev(`window.__dd.over(${firstTab}, 0.1)`), true);
    await sleep(250);
    check("ⓕ 앱 탭 줄에 빈칸(타일을 끌 때와 같은 자리 칸)", await ev(`!!${firstTab}.closest('.strip').querySelector('.drop-ghost')`), true);
    await shot("tabs-drag-apptab.png");
    await ev(`window.__dd.drop(${firstTab}, 0.1)`);
    await ev(`window.__dd.end()`);
    await sleep(600);
    const r = await evj(`(async () => { const w = await ${TABS}; const t = w.activeTab(); const list = w.currentWorkspaceTabs(); return JSON.stringify({ leaf: t.root.type === 'leaf' ? [t.root.pane.kind, t.root.pane.web] : null, at: list.findIndex((x) => x.id === t.id), next: list[list.findIndex((x) => x.id === t.id) + 1]?.id ?? null }); })()`);
    check("ⓕ 새 앱 탭 · 브라우저 타일 하나 · 놓은 자리(첫 탭 앞)", [(await tabCount()) - n0, r?.leaf, r?.at, r?.next === firstId], [1, ["web", { url: D("D"), title: "D" }], 0, true]);
    check("ⓕ S 에서 D 빠짐(탭 하나)", [await spec(S), (await tabsOn(S)).length], [{ url: D("F"), title: "F" }, 1]);
  }

  // ⓖ 빈 탭도 옮긴다(새 자리에서도 빈 탭 · 페이지를 열지 않음) · 로컬 html 탭은 자기 탭 줄 밖으로 옮기지 않는다
  {
    await ev(`(async () => (await ${TABS}).selectTab(${JSON.stringify(ids.tab)}))()`);
    await sleep(600);
    const untitled = await ev(`(async () => (await ${I18N}).t('pane.web.tabs.untitled'))()`);
    const ybody = `window.__wt.box(${JSON.stringify(Y)}).querySelector('.pane-body')`;
    await clickPlus(Y); // 고른 탭(B) 바로 뒤 — Y = B [빈] E
    check("ⓖ 빈 탭이 둘째", await spec(Y).then((s) => s.tabs.map((t) => t.url)), [D("B"), "", D("E")]);

    // 다른 타일(X — 탭 하나)의 탭 줄로
    let m = await mark();
    await ev(`window.__dd.start(${tabSel(Y, 1)})`);
    check("ⓖ 빈 탭을 X 탭 줄(C 뒤)이 받는다", await ev(`window.__dd.over(${tabSel(X, 0)}, 0.8)`), true);
    await sleep(200);
    check("ⓖ X 탭 줄에 빈칸", await W(`!!w.strip(${JSON.stringify(X)}).querySelector('.wt-slot')`), true);
    await ev(`window.__dd.drop(${tabSel(X, 0)}, 0.8)`);
    await ev(`window.__dd.end()`);
    await sleep(500);
    check(
      "ⓖ X = C [빈] · 빈 탭 고름 · 이름은 새 페이지 · Y 에서 빠짐 · 페이지 열기 없음(Y 가 처음 고른 E 만)",
      [
        await spec(X).then((s) => s.tabs && [s.tabs.map((t) => [t.url, t.title ?? ""]), s.at]),
        (await titles(X))[1],
        await spec(Y).then((s) => s.tabs.map((t) => t.url)),
        (await opensSince(m)).filter(([, u]) => u !== D("E")).length,
      ],
      [[[[D("C"), "C"], ["", ""]], 1], untitled, [D("B"), D("E")], 0],
    );

    // 타일 가장자리(Y 아래)로 — 빈 브라우저 타일이 새로 선다. 확인한 뒤 닫아 판을 되돌린다
    const before = await webTileIds();
    m = await mark();
    await ev(`window.__dd.start(${tabSel(X, 1)})`);
    check("ⓖ 빈 탭을 Y 아래 가장자리가 받는다", await ev(`window.__dd.over(${ybody}, 0.5, 0.95)`), true);
    await sleep(250);
    await ev(`window.__dd.drop(${ybody}, 0.5, 0.95)`);
    await ev(`window.__dd.end()`);
    await sleep(800);
    const Z0 = (await webTileIds()).find((x) => !before.includes(x)) ?? null;
    check(
      "ⓖ 새 빈 브라우저 타일 · X 에서 빠짐(탭 하나) · 페이지 열기 없음",
      [typeof Z0, Z0 && (await spec(Z0)), await spec(X), (await opensSince(m)).length],
      ["string", { url: "" }, { url: D("C"), title: "C" }, 0],
    );
    if (Z0 !== null) await ev(`(async () => { const w = await ${TABS}; w.closePaneNow(${JSON.stringify(ids.tab)}, ${JSON.stringify(Z0)}); })()`);
    await sleep(500);

    // 로컬 html 탭 — 다른 타일 탭 줄 · 가장자리가 받지 않는다(고른 탭은 http 라 file: 페이지는 열지 않는다)
    const local = "file:///C:/aynx-harness/local.html";
    const L = await ev(`(async () => {
      const w = await ${TABS}; const s = await ${SESS};
      const l = s.newWebPaneOf(${JSON.stringify({ url: D("L2"), title: "L2", tabs: [{ url: local, title: "L" }, { url: D("L2"), title: "L2" }], at: 1 })});
      w.openPaneBeside(${JSON.stringify(ids.tab)}, ${JSON.stringify(S)}, l, 'row');
      return l.id;
    })()`);
    await waitFor(`window.__wt.tabs(${JSON.stringify(L)}).length === 2`);
    await sleep(400);
    check("ⓖ 로컬 html 탭 타일", await spec(L).then((s) => s?.tabs?.map((t) => t.url)), [local, D("L2")]);
    await ev(`window.__dd.start(${tabSel(L, 0)})`);
    check(
      "ⓖ 로컬 html 탭은 X 탭 줄 · Y 가장자리가 받지 않는다",
      [await ev(`window.__dd.over(${tabSel(X, 0)}, 0.8)`), await ev(`window.__dd.over(${ybody}, 0.5, 0.95)`)],
      [false, false],
    );
    await ev(`window.__dd.end()`);
    await sleep(300);
    check("ⓖ 아무것도 옮겨지지 않음", [await spec(L).then((s) => s?.tabs?.length), await spec(X)], [2, { url: D("C"), title: "C" }]);
    await ev(`(async () => (await ${TABS}).closePaneNow(${JSON.stringify(ids.tab)}, ${JSON.stringify(L)}))()`);
    await sleep(500);

    // 자기 탭 줄 안 순서 — 빈 탭을 맨 앞으로(뒤 묶음은 Y = [빈] B E 에서 시작한다)
    await clickPlus(Y); // 고른 탭(E) 뒤 — Y = B E [빈]
    check("ⓖ 빈 탭이 셋째", await spec(Y).then((s) => s.tabs.map((t) => t.url)), [D("B"), D("E"), ""]);
    await ev(`window.__dd.start(${tabSel(Y, 2)})`);
    check("ⓖ 자기 탭 줄 안 순서는 바꾼다", await ev(`window.__dd.over(${tabSel(Y, 0)}, 0.2)`), true);
    await ev(`window.__dd.drop(${tabSel(Y, 0)}, 0.2)`);
    await ev(`window.__dd.end()`);
    await sleep(300);
    check("ⓖ 빈 탭이 맨 앞으로", await urlsOf(Y).then((s) => s && s[0].length), 3);
    check("ⓖ 명세 순서", await spec(Y).then((s) => s.tabs.map((t) => t.url)), ["", D("B"), D("E")]);
  }

  // ⓗ 나누기 미리보기가 타일을 밀어낸 뒤에도 머리줄 자리가 받는다 — 진짜 끌기처럼 커서 밑의 요소(`elementFromPoint`)에 쏜다
  {
    await ev(`window.__dd.pt = (type, x, y) => !window.__dd.fire(document.elementFromPoint(x, y), type, [x, y]); true`);
    const under = (x, y, sel) => ev(`!!document.elementFromPoint(${x}, ${y})?.closest(${JSON.stringify(sel)})`);
    const ghost = (id) => ev(`!!document.querySelector('.drop-ghost') || !!window.__wt.box(${JSON.stringify(id)}).querySelector('.drop:not(.box)')`);

    // 탭 하나짜리 타일(S)의 탭 줄 — 왼쪽 띠로 들어와 미리보기가 S 를 밀어낸 뒤 그 탭(F) 오른쪽이 있던 곳으로
    const f0 = await W(`w.rect(w.tabs(${JSON.stringify(S)})[0])`);
    const st0 = await W(`w.rect(w.strip(${JSON.stringify(S)}).closest('[data-web-tab-drop]'))`);
    const sr = await W(`w.rect(w.box(${JSON.stringify(S)}))`);
    const [tx, ty] = [Math.round(f0.l + f0.w * 0.8), Math.round((f0.t + f0.b) / 2)];
    const before = await webTileIds();
    await ev(`window.__dd.start(${tabSel(Y, 1)})`); // B
    check("ⓗ S 왼쪽 띠(탭 줄 아래)를 받는다", await ev(`window.__dd.pt('dragover', ${sr.l + 15}, ${st0.b + 30})`), true);
    await sleep(450);
    check("ⓗ 미리보기가 S 를 밀어내 탭 줄이 커서 밑을 떠난다", [await ghost(S), await under(tx, ty, "[data-web-tab-drop]")], [true, false]);
    check("ⓗ S 탭 줄이 있던 곳은 나누기로 받지 않는다", await ev(`window.__dd.pt('dragover', ${tx}, ${ty})`), false);
    await sleep(450);
    check("ⓗ 미리보기가 걷혀 S 탭 줄이 제자리로", [await ghost(S), await under(tx, ty, "[data-web-tab-drop]")], [false, true]);
    check("ⓗ 돌아온 S 탭 줄이 받는다(빈칸)", [await ev(`window.__dd.pt('dragover', ${tx}, ${ty})`), await W(`!!w.strip(${JSON.stringify(S)}).querySelector('.wt-slot')`)], [true, true]);
    await sleep(250);
    await ev(`window.__dd.pt('drop', ${tx}, ${ty})`);
    await ev(`window.__dd.end()`);
    await sleep(500);
    check("ⓗ S = F B · 새 타일 없음 · Y 에서 B 빠짐", [await urlsOf(S), (await webTileIds()).length - before.length, await spec(Y).then((s) => s.tabs.map((t) => t.url))], [[["F", "B"], 1], 0, ["", D("E")]]);

    // 탭 줄(Y) — 왼쪽 띠로 들어와 밀려나 있으면 미리보기만 걷고, 돌아온 탭 줄이 스스로 받는다
    const e0 = await W(`w.rect(w.tabs(${JSON.stringify(Y)})[1])`);
    const s0 = await W(`w.rect(w.strip(${JSON.stringify(Y)}).closest('[data-web-tab-drop]'))`);
    const yr = await W(`w.rect(w.box(${JSON.stringify(Y)}))`);
    const [ex, ey] = [Math.round(e0.l + e0.w * 0.2), Math.round((e0.t + e0.b) / 2)];
    await ev(`window.__dd.start(${tabSel(S, 1)})`); // B
    check("ⓗ Y 왼쪽 띠(탭 줄 아래)를 받는다", await ev(`window.__dd.pt('dragover', ${yr.l + 15}, ${s0.b + 30})`), true);
    await sleep(450);
    check("ⓗ 미리보기가 Y 를 밀어내 탭 줄이 커서 밑을 떠난다", [await ghost(Y), await under(ex, ey, "[data-web-tab-drop]")], [true, false]);
    check("ⓗ 탭 줄이 있던 곳은 나누기로 받지 않는다", await ev(`window.__dd.pt('dragover', ${ex}, ${ey})`), false);
    await sleep(450);
    check("ⓗ 미리보기가 걷혀 탭 줄이 제자리로", [await ghost(Y), await under(ex, ey, "[data-web-tab-drop]")], [false, true]);
    check("ⓗ 돌아온 탭 줄이 받는다", await ev(`window.__dd.pt('dragover', ${ex}, ${ey})`), true);
    await sleep(250);
    await ev(`window.__dd.pt('drop', ${ex}, ${ey})`);
    await ev(`window.__dd.end()`);
    await sleep(500);
    check("ⓗ Y = [빈] B E · S 에서 B 빠짐(탭 하나)", [await spec(Y).then((s) => s.tabs.map((t) => t.url)), await spec(S)], [["", D("B"), D("E")], { url: D("F"), title: "F" }]);
  }

  // ⓘ 브라우저 타일째 끌어 다른 브라우저 타일 머리줄에 — 페이지 탭이 모두 들어가고 끌던 타일은 닫힌다
  {
    const head = (id) => `window.__wt.box(${JSON.stringify(id)}).querySelector('[data-pane-head]')`;
    const ghost = (id) => ev(`!!document.querySelector('.drop-ghost') || !!window.__wt.box(${JSON.stringify(id)}).querySelector('.drop:not(.box)')`);
    const under = (x, y, sel) => ev(`!!document.elementFromPoint(${x}, ${y})?.closest(${JSON.stringify(sel)})`);
    const Z = (await Promise.all((await webTileIds()).map(async (id) => [id, await spec(id)]))).find(([id, s]) => ![X, Y, S, F].includes(id) && s?.url === D("A") && !s.tabs)?.[0];
    check("ⓘ 판 — X [C] · Y [빈 B E] · S [F] · Z [A]", [await urlsOf(X), await spec(Y).then((s) => s?.tabs?.map((t) => t.url)), await urlsOf(S), typeof Z], [[["C"], 0], ["", D("B"), D("E")], [["F"], 0], "string"]);

    // ⓘ-1 탭 하나짜리 타일(S)을 탭 줄 있는 타일(Y)의 탭 줄(E 앞)에
    {
      check("ⓘ-1 S 타일 끌기 시작", await ev(`window.__dd.start(${head(S)})`), true);
      check("ⓘ-1 Y 탭 줄(E 앞) 위를 받는다", await ev(`window.__dd.over(${tabSel(Y, 2)}, 0.2)`), true);
      await sleep(250);
      check(
        "ⓘ-1 Y 에 빈칸(E 가 비켜섬 · 자리 칸) · 캔버스 놓기 표시 없음",
        await W(`(() => { const t = w.tabs(${JSON.stringify(Y)}); return [!t[1].style.transform, !!t[2].style.transform, !!w.strip(${JSON.stringify(Y)}).querySelector('.wt-slot'), !!w.box(${JSON.stringify(Y)}).querySelector('.drop'), !!document.querySelector('.drop-ghost')]; })()`),
        [true, true, true, false, false],
      );
      await shot("tabs-drag-tile-strip.png");
      const m = await mark();
      await ev(`window.__dd.drop(${tabSel(Y, 2)}, 0.2)`);
      await ev(`window.__dd.end()`);
      await sleep(600);
      check("ⓘ-1 Y = [빈] B F E · F 고름", [await spec(Y).then((s) => s?.tabs?.map((t) => t.url)), await spec(Y).then((s) => s?.at)], [["", D("B"), D("F"), D("E")], 2]);
      check("ⓘ-1 S 타일이 닫힌다", [await spec(S), await ev(`!!window.__wt.box(${JSON.stringify(S)})`)], [null, false]);
      check("ⓘ-1 새 자리에서 F 주소를 다시 읽는다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(D("F"))})`, 4000), true);
      check("ⓘ-1 놓은 뒤 빈칸 걷힘", await W(`[!!w.strip(${JSON.stringify(Y)}).querySelector('.wt-slot'), w.tabs(${JSON.stringify(Y)}).some((e) => !!e.style.transform)]`), [false, false]);
    }

    // ⓘ-2 탭 여럿인 타일(Y)을 탭 하나짜리 타일(X)의 탭 줄(C 뒤)에 — 왼쪽 띠의 미리보기가 X 를 밀어낸 뒤 끌기 시작 때의 자리로
    {
      const c0 = await W(`w.rect(w.tabs(${JSON.stringify(X)})[0])`);
      const xs = await W(`w.rect(w.strip(${JSON.stringify(X)}).closest('[data-web-tab-drop]'))`);
      const xr = await W(`w.rect(w.box(${JSON.stringify(X)}))`);
      const [tx, ty] = [Math.round(c0.l + c0.w * 0.8), Math.round((c0.t + c0.b) / 2)];
      check("ⓘ-2 Y 타일 끌기 시작", await ev(`window.__dd.start(${head(Y)})`), true);
      check("ⓘ-2 X 왼쪽 띠(탭 줄 아래)를 받는다", await ev(`window.__dd.pt('dragover', ${xr.l + 15}, ${xs.b + 30})`), true);
      await sleep(450);
      check("ⓘ-2 미리보기가 X 를 밀어내 탭 줄이 커서 밑을 떠난다", [await ghost(X), await under(tx, ty, "[data-web-tab-drop]")], [true, false]);
      check("ⓘ-2 탭 줄이 있던 곳은 나누기로 받지 않는다", await ev(`window.__dd.pt('dragover', ${tx}, ${ty})`), false);
      await sleep(450);
      check("ⓘ-2 미리보기가 걷혀 탭 줄이 제자리로", [await ghost(X), await under(tx, ty, "[data-web-tab-drop]")], [false, true]);
      check("ⓘ-2 돌아온 탭 줄이 받는다(빈칸)", [await ev(`window.__dd.pt('dragover', ${tx}, ${ty})`), await W(`!!w.strip(${JSON.stringify(X)}).querySelector('.wt-slot')`)], [true, true]);
      await sleep(250);
      await ev(`window.__dd.pt('drop', ${tx}, ${ty})`);
      await ev(`window.__dd.end()`);
      await sleep(600);
      check("ⓘ-2 X = C B F E(빈 탭은 버림) · F 고름 · 탭 넷", [await urlsOf(X), (await tabsOn(X)).length], [[["C", "B", "F", "E"], 2], 4]);
      check("ⓘ-2 Y 타일이 닫힌다", [await spec(Y), await ev(`!!window.__wt.box(${JSON.stringify(Y)})`)], [null, false]);
    }

    // ⓘ-3 꽉 찬 타일(F)은 받지 않는다 — 탭 줄 위도 지금의 나누기 판정
    {
      check("ⓘ-3 X 타일 끌기 시작", await ev(`window.__dd.start(${head(X)})`), true);
      check("ⓘ-3 F 탭 줄 위는 나누기로 받는다", await ev(`window.__dd.over(${tabSel(F, 3)}, 0.3)`), true);
      await sleep(300);
      check(
        "ⓘ-3 F 에 빈칸 없음 · 도구 자리 표시 없음 · 나누기 표시",
        [await W(`[!!w.strip(${JSON.stringify(F)}).querySelector('.wt-slot'), !!w.box(${JSON.stringify(F)}).querySelector('.drop.box')]`), await ghost(F)],
        [[false, false], true],
      );
      await ev(`window.__dd.end()`);
      await sleep(400);
      check("ⓘ-3 아무것도 옮겨지지 않음", [(await urlsOf(X))?.[0], (await spec(F))?.tabs?.length], [["C", "B", "F", "E"], 24]);
    }

    // ⓘ-4 본문 가장자리는 지금처럼 타일 옮기기(합치지 않는다)
    {
      const body = `window.__wt.box(${JSON.stringify(Z)}).querySelector('.pane-body')`;
      check("ⓘ-4 X 타일 끌기 시작", await ev(`window.__dd.start(${head(X)})`), true);
      check("ⓘ-4 Z 아래 가장자리 위를 받는다", await ev(`window.__dd.over(${body}, 0.5, 0.95)`), true);
      await sleep(250);
      check("ⓘ-4 타일 옮기기 놓기 표시 · 도구 자리 표시 없음", [await ev(`!!window.__wt.box(${JSON.stringify(Z)}).querySelector('.drop.bottom') || !!document.querySelector('.drop-ghost')`), await W(`!!w.box(${JSON.stringify(Z)}).querySelector('.drop.box')`)], [true, false]);
      await ev(`window.__dd.drop(${body}, 0.5, 0.95)`);
      await ev(`window.__dd.end()`);
      await sleep(800);
      check("ⓘ-4 X · Z 그대로(탭 수) · 둘 다 살아 있음", [(await urlsOf(X))?.[0], await spec(Z)], [["C", "B", "F", "E"], { url: D("A"), title: "A" }]);
      const zr = await W(`[w.rect(w.box(${JSON.stringify(Z)})), w.rect(w.box(${JSON.stringify(X)}))]`);
      check("ⓘ-4 X 는 Z 아래로 옮겨졌다", Array.isArray(zr) && zr[0] !== null && zr[1] !== null && zr[1].t >= zr[0].b - 2, true);
    }
  }

  // ⓙ 받을 수 있는 브라우저 타일이어도 본문은 어디든(가운데 · 위쪽 포함) 나누기 — 페이지 탭으로 합치기는 머리줄(탭 줄)에 놓을 때만
  {
    /** 새 앱 탭 — J1 [P Q] · 옆에 J2 [R] · 그 아래 J3 [T] · J1 아래 JF(24) */
    const j = await evj(`(async () => {
      const w = await ${TABS}; const s = await ${SESS};
      const a = s.newWebPaneOf(${JSON.stringify(specOf(["P", "Q"]))});
      w.openInNewTab(a);
      const tab = w.tabOfPane(a.id);
      const b = s.newWebPane(${JSON.stringify(D("R"))}, 'R');
      w.openPaneBeside(tab.id, a.id, b, 'row');
      const c = s.newWebPane(${JSON.stringify(D("T"))}, 'T');
      w.openPaneBeside(tab.id, b.id, c, 'col');
      const full = s.newWebPaneOf(${JSON.stringify(specOf(Array.from({ length: 24 }, (_, i) => `M${i}`)))});
      w.openPaneBeside(tab.id, a.id, full, 'col');
      return JSON.stringify({ J1: a.id, J2: b.id, J3: c.id, JF: full.id });
    })()`);
    check("ⓙ 판이 선다", typeof j?.J2, "string");
    const { J1, J2, J3, JF } = j;
    await waitFor(`[${JSON.stringify(J1)}, ${JSON.stringify(JF)}].every((id) => window.__wt.tabs(id).length > 1) && [${JSON.stringify(J2)}, ${JSON.stringify(J3)}].every((id) => !!window.__wt.box(id)?.querySelector('[data-pane-tools]'))`);
    await sleep(600);
    const ghostAny = () => ev(`!!document.querySelector('.drop-ghost') || [...document.querySelectorAll('.pane-box .drop:not(.box)')].length > 0`);
    const joinOn = (id) => W(`!!w.box(${JSON.stringify(id)}).querySelector('.drop.box')`);
    const rectOf = (id) => W(`w.rect(w.box(${JSON.stringify(id)}))`);
    const head = (id) => `window.__wt.box(${JSON.stringify(id)}).querySelector('[data-pane-head]')`;
    const r2 = await rectOf(J2);
    const [cx, cy] = [Math.round((r2.l + r2.r) / 2), Math.round((r2.t + r2.b) / 2)];

    // ⓙ-1 페이지 탭(Q) — J2 본문 가운데는 나누기 미리보기, J2 탭 줄(R 뒤)에 놓으면 페이지 탭
    {
      const before = (await webTileIds()).length;
      await ev(`window.__dd.start(${tabSel(J1, 1)})`); // Q
      check("ⓙ-1 J2 가운데를 받는다", await ev(`window.__dd.pt('dragover', ${cx}, ${cy})`), true);
      await sleep(400);
      check("ⓙ-1 가운데 = 나누기 미리보기 · 머리줄 강조 없음", [await ghostAny(), await joinOn(J2)], [true, false]);
      await shot("tabs-drag-body-split.png");
      await ev(`window.__dd.end()`);
      await sleep(500);
      check("ⓙ-1 놓지 않으면 그대로", [await urlsOf(J1), await urlsOf(J2), (await webTileIds()).length - before], [[["P", "Q"], 0], [["R"], 0], 0]);
      await ev(`window.__dd.start(${tabSel(J1, 1)})`);
      check("ⓙ-1 J2 탭 줄(R 뒤)을 받는다", await ev(`window.__dd.over(${tabSel(J2, 0)}, 0.8)`), true);
      await sleep(250);
      check("ⓙ-1 J2 탭 줄에 빈칸 · 나누기 미리보기 없음", [await W(`!!w.strip(${JSON.stringify(J2)}).querySelector('.wt-slot')`), await ghostAny()], [true, false]);
      await ev(`window.__dd.drop(${tabSel(J2, 0)}, 0.8)`);
      await ev(`window.__dd.end()`);
      await sleep(600);
      check("ⓙ-1 J2 = R Q(끝) · Q 고름 · J1 에서 Q 빠짐 · 새 타일 없음", [await urlsOf(J2), await spec(J1), (await webTileIds()).length - before], [[["R", "Q"], 1], { url: D("P"), title: "P" }, 0]);
    }

    // ⓙ-2 브라우저 타일째(J3) — J2 본문 가운데는 나누기 미리보기, J2 탭 줄(Q 뒤)에 놓으면 페이지 탭
    {
      const before = (await webTileIds()).length;
      const r = await rectOf(J2);
      const [x, y] = [Math.round((r.l + r.r) / 2), Math.round((r.t + r.b) / 2)];
      check("ⓙ-2 J3 타일 끌기 시작", await ev(`window.__dd.start(${head(J3)})`), true);
      check("ⓙ-2 J2 가운데를 받는다", await ev(`window.__dd.pt('dragover', ${x}, ${y})`), true);
      await sleep(400);
      check("ⓙ-2 가운데 = 나누기 미리보기 · 머리줄 강조 없음", [await ghostAny(), await joinOn(J2)], [true, false]);
      await ev(`window.__dd.end()`);
      await sleep(500);
      check("ⓙ-2 놓지 않으면 그대로", [await urlsOf(J2), await spec(J3), (await webTileIds()).length - before], [[["R", "Q"], 1], { url: D("T"), title: "T" }, 0]);
      await ev(`window.__dd.start(${head(J3)})`);
      check("ⓙ-2 J2 탭 줄(Q 뒤)을 받는다", await ev(`window.__dd.over(${tabSel(J2, 1)}, 0.8)`), true);
      await sleep(250);
      check("ⓙ-2 J2 탭 줄에 빈칸 · 나누기 미리보기 없음", [await W(`!!w.strip(${JSON.stringify(J2)}).querySelector('.wt-slot')`), await ghostAny()], [true, false]);
      await ev(`window.__dd.drop(${tabSel(J2, 1)}, 0.8)`);
      await ev(`window.__dd.end()`);
      await sleep(700);
      check("ⓙ-2 J2 = R Q T · T 고름 · J3 닫힘 · 새 타일 없음", [await urlsOf(J2), await spec(J3), (await webTileIds()).length - before], [[["R", "Q", "T"], 2], null, -1]);
    }

    // ⓙ-3 머리줄 바로 아래(위쪽)도 · 왼쪽 · 오른쪽 · 아래도 나누기
    {
      const r = await rectOf(J2);
      const t = await W(`w.rect(w.box(${JSON.stringify(J2)}).querySelector('[data-pane-tools]'))`);
      const mx = Math.round((r.l + r.r) / 2);
      await ev(`window.__dd.start(${tabSel(JF, 0)})`); // M0
      const band = async (name, x, y) => {
        const got = await ev(`window.__dd.pt('dragover', ${x}, ${y})`);
        await sleep(400);
        check(`ⓙ-3 ${name} = 나누기`, [got, await ghostAny(), await joinOn(J2)], [true, true, false]);
      };
      await band("머리줄 바로 아래", mx, t.b + 8);
      await band("왼쪽", r.l + 12, Math.round((r.t + r.b) / 2));
      await band("오른쪽", r.r - 12, Math.round((r.t + r.b) / 2));
      await band("아래", mx, r.b - 12);
      await ev(`window.__dd.end()`);
      await sleep(400);
      check("ⓙ-3 끝나면 그대로", [await urlsOf(J2), (await spec(JF))?.tabs?.length], [[["R", "Q", "T"], 2], 24]);
    }

    // ⓙ-4 받을 수 없는 타일(꽉 찬 JF)의 가운데는 지금처럼 나누기
    {
      const r = await rectOf(JF);
      const [x, y] = [Math.round((r.l + r.r) / 2), Math.round((r.t + r.b) / 2)];
      await ev(`window.__dd.start(${tabSel(J2, 0)})`); // R
      check("ⓙ-4 꽉 찬 타일 가운데를 나누기로 받는다", await ev(`window.__dd.pt('dragover', ${x}, ${y})`), true);
      await sleep(400);
      check("ⓙ-4 나누기 미리보기 · 머리줄 강조 없음", [await ghostAny(), await joinOn(JF)], [true, false]);
      await ev(`window.__dd.end()`);
      await sleep(400);
      check("ⓙ-4 아무것도 옮겨지지 않음", [(await spec(JF))?.tabs?.length, await urlsOf(J2)], [24, [["R", "Q", "T"], 2]]);
    }

    // ⓙ-5 탭 하나짜리 타일(J1)의 마지막 탭을 다른 타일로 — 출처 타일은 닫힌다
    {
      check("ⓙ-5 J1 은 탭 하나짜리 탭 줄", [(await tabsOn(J1)).length, await spec(J1)], [1, { url: D("P"), title: "P" }]);
      await ev(`window.__dd.start(${tabSel(J1, 0)})`); // P
      check("ⓙ-5 J2 탭 줄(T 뒤)을 받는다", await ev(`window.__dd.over(${tabSel(J2, 2)}, 0.8)`), true);
      await sleep(250);
      await ev(`window.__dd.drop(${tabSel(J2, 2)}, 0.8)`);
      await ev(`window.__dd.end()`);
      await sleep(500);
      check("ⓙ-5 J2 = R Q T P · J1 은 닫힘", [await urlsOf(J2), !!(await ev(`!!window.__wt.box(${JSON.stringify(J1)})`)), await spec(J1)], [[["R", "Q", "T", "P"], 3], false, null]);
    }
  }

  // ⓚ 앱 탭째 — 타일 하나짜리 브라우저 타일 앱 탭을 다른 앱 탭 브라우저 타일의 머리줄에 놓으면 페이지 탭으로 들어가고 그 앱 탭은 닫힌다
  {
    const local = "file:///C:/aynx-harness/k.html";
    const k = await evj(`(async () => {
      const w = await ${TABS}; const s = await ${SESS};
      const one = (spec) => { const p = s.newWebPaneOf(spec); w.openInNewTab(p); return p; };
      const a1 = one(${JSON.stringify(specOf(["U", "V"], 1))});
      const a5 = one(${JSON.stringify(specOf(["Y"]))});
      const a6 = one(${JSON.stringify(specOf(["Z1"]))});
      const a3 = one(${JSON.stringify({ url: D("L"), title: "L", tabs: [{ url: local, title: "K" }, { url: D("L"), title: "L" }], at: 1 })});
      const a4 = one(${JSON.stringify(specOf(["N1"]))});
      w.openPaneBeside(w.tabOfPane(a4.id).id, a4.id, s.newWebPane(${JSON.stringify(D("N2"))}, 'N2'), 'row');
      const k2 = one(${JSON.stringify(specOf(["G", "H"]))});
      const tab2 = w.tabOfPane(k2.id);
      const k3 = s.newWebPane(${JSON.stringify(D("I"))}, 'I');
      w.openPaneBeside(tab2.id, k2.id, k3, 'row');
      w.selectTab(tab2.id);
      const t = (p) => w.tabOfPane(p.id).id;
      return JSON.stringify({ K1: a1.id, A1: t(a1), K5: a5.id, A5: t(a5), A6: t(a6), A3: t(a3), A4: t(a4), K2: k2.id, K3: k3.id, A2: tab2.id });
    })()`);
    check("ⓚ 판이 선다", typeof k?.K2, "string");
    const { K1, A1, K5, A5, A6, A3, A4, K2, K3 } = k;
    await waitFor(`window.__wt.tabs(${JSON.stringify(K2)}).length === 2 && !!window.__wt.box(${JSON.stringify(K3)})`);
    await sleep(600);
    const appTab = (id) => `document.querySelector('.tabs .strip [data-tab="${id}"]')`;
    const tabIds = () => ev(`(async () => JSON.stringify((await ${TABS}).currentWorkspaceTabs().map((t) => t.id)))()`).then((v) => (typeof v === "string" && !v.startsWith("EXC ") ? JSON.parse(v) : v));
    const ghostAny = () => ev(`!!document.querySelector('.drop-ghost') || [...document.querySelectorAll('.pane-box .drop:not(.box)')].length > 0`);
    const joinOn = (id) => W(`!!w.box(${JSON.stringify(id)}).querySelector('.drop.box')`);
    const slotOn = (id) => W(`!!w.strip(${JSON.stringify(id)}).querySelector('.wt-slot')`);
    const tools = (id) => `window.__wt.box(${JSON.stringify(id)}).querySelector('[data-pane-tools]')`;

    // ⓚ-1 탭 줄(G 뒤) — 빈칸 · 놓으면 그 자리 · 끌던 탭에서 고른 V 를 고름 · 앱 탭 A1 닫힘
    {
      const m = await mark();
      check("ⓚ-1 앱 탭 A1 끌기 시작", await ev(`window.__dd.start(${appTab(A1)})`), true);
      check("ⓚ-1 K2 탭 줄(G 뒤)을 받는다", await ev(`window.__dd.over(${tabSel(K2, 0)}, 0.8)`), true);
      await sleep(250);
      check("ⓚ-1 K2 탭 줄에 빈칸 · 병합 미리보기 없음", [await slotOn(K2), await ghostAny()], [true, false]);
      await ev(`window.__dd.drop(${tabSel(K2, 0)}, 0.8)`);
      await ev(`window.__dd.end()`);
      await sleep(700);
      check(
        "ⓚ-1 K2 = G U V H · V 고름 · 타일 K1 · 앱 탭 A1 닫힘",
        [await urlsOf(K2), await spec(K1), (await tabIds()).includes(A1)],
        [[["G", "U", "V", "H"], 2], null, false],
      );
      check("ⓚ-1 새 자리에서 V 주소를 다시 읽는다", await waitFor(`window.__calls.slice(${m}).some(([c, a]) => c === 'web_tile_open' && a.url === ${JSON.stringify(D("V"))})`, 4000), true);
    }

    // ⓚ-2 탭 줄 밖 도구 자리 — 머리줄 강조 · 놓으면 끝에 · 앱 탭 A5 닫힘
    {
      await ev(`window.__dd.start(${appTab(A5)})`);
      check("ⓚ-2 K3 도구 자리를 받는다", await ev(`window.__dd.over(${tools(K3)}, 0.98, 0.5)`), true);
      await sleep(250);
      check("ⓚ-2 머리줄 강조 · 병합 미리보기 없음", [await joinOn(K3), await ghostAny()], [true, false]);
      await ev(`window.__dd.drop(${tools(K3)}, 0.98, 0.5)`);
      await ev(`window.__dd.end()`);
      await sleep(700);
      check("ⓚ-2 K3 = I Y · Y 고름 · 앱 탭 A5 닫힘", [await urlsOf(K3), await spec(K5), (await tabIds()).includes(A5)], [[["I", "Y"], 1], null, false]);
    }

    // ⓚ-3 받지 않는 앱 탭 — 타일 둘짜리(A4) · 로컬 html 이 든 탭(A3): 머리줄에도 빈칸 · 강조 없이 지금처럼 병합 판정
    for (const [name, id] of [["타일 둘짜리", A4], ["로컬 html", A3]]) {
      await ev(`window.__dd.start(${appTab(id)})`);
      await ev(`window.__dd.over(${tabSel(K2, 0)}, 0.8)`);
      await sleep(250);
      const strip = [await slotOn(K2), await joinOn(K2)];
      await ev(`window.__dd.over(${tools(K3)}, 0.98, 0.5)`);
      await sleep(250);
      check(`ⓚ-3 ${name} 앱 탭은 머리줄이 받지 않는다(빈칸 · 강조 없음)`, [...strip, await joinOn(K3)], [false, false, false]);
      await ev(`window.__dd.end()`);
      await sleep(400);
    }
    check("ⓚ-3 아무것도 옮겨지지 않음", [(await urlsOf(K2))?.[0], (await urlsOf(K3))?.[0]], [["G", "U", "V", "H"], ["I", "Y"]]);
    check("ⓚ-3 두 앱 탭 그대로", await tabIds().then((ids) => Array.isArray(ids) && ids.includes(A3) && ids.includes(A4)), true);

    // ⓚ-4 본문은 지금처럼 앱 탭 병합(타일로) 미리보기 · 머리줄 강조 없음
    {
      const r = await W(`w.rect(w.box(${JSON.stringify(K2)}))`);
      const [x, y] = [Math.round((r.l + r.r) / 2), Math.round((r.t + r.b) / 2)];
      await ev(`window.__dd.start(${appTab(A6)})`);
      check("ⓚ-4 K2 가운데를 받는다", await ev(`window.__dd.pt('dragover', ${x}, ${y})`), true);
      await sleep(400);
      check("ⓚ-4 병합 미리보기 · 빈칸 · 강조 없음", [await ghostAny(), await slotOn(K2), await joinOn(K2)], [true, false, false]);
      await ev(`window.__dd.end()`);
      await sleep(400);
      check("ⓚ-4 놓지 않으면 그대로", [(await urlsOf(K2))?.[0], (await tabIds()).includes(A6)], [["G", "U", "V", "H"], true]);
    }

    // ⓚ-5 본문 왼쪽에서 들어와 미리보기가 K2 를 밀어낸 뒤에도 K2 탭 줄 자리가 받는다(밀려나 있으면 미리보기만 걷고 돌아온 탭 줄이 받는다)
    {
      const under = (x, y, sel) => ev(`!!document.elementFromPoint(${x}, ${y})?.closest(${JSON.stringify(sel)})`);
      const f0 = await W(`w.rect(w.tabs(${JSON.stringify(K2)})[0])`);
      const st = await W(`w.rect(w.strip(${JSON.stringify(K2)}).closest('[data-web-tab-drop]'))`);
      const kr = await W(`w.rect(w.box(${JSON.stringify(K2)}))`);
      const [tx, ty] = [Math.round(f0.l + f0.w * 0.8), Math.round((f0.t + f0.b) / 2)];
      await ev(`window.__dd.start(${appTab(A6)})`);
      check("ⓚ-5 K2 본문 왼쪽을 받는다", await ev(`window.__dd.pt('dragover', ${kr.l + 15}, ${st.b + 40})`), true);
      await sleep(450);
      note("ⓚ-5 미리보기가 K2 를 밀어냈나", !(await under(tx, ty, "[data-web-tab-drop]")));
      let got = await ev(`window.__dd.pt('dragover', ${tx}, ${ty})`);
      if (got !== true) {
        await sleep(450);
        got = await ev(`window.__dd.pt('dragover', ${tx}, ${ty})`);
      }
      check("ⓚ-5 탭 줄 자리가 받는다(빈칸) · 병합 미리보기 걷힘", [got, await slotOn(K2), await ghostAny()], [true, true, false]);
      await sleep(250);
      await ev(`window.__dd.pt('drop', ${tx}, ${ty})`);
      await ev(`window.__dd.end()`);
      await sleep(700);
      check("ⓚ-5 K2 = G Z1 U V H · Z1 고름 · 앱 탭 A6 닫힘", [await urlsOf(K2), (await tabIds()).includes(A6)], [[["G", "Z1", "U", "V", "H"], 1], false]);
    }
  }
}

await sleep(300);
check("⑬ 콘솔 오류 · 예외 0", errors, []);
await ev(`sessionStorage.removeItem('h.ws')`);
console.log(`${bad === 0 ? "ok" : "FAIL"} — 실패 ${bad}`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
