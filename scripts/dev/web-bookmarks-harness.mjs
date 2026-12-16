// 헤드리스 검증 — **브라우저 타일 북마크**(주소 칸 단추 · 빈 타일 목록 · 주소 칸 제안 · 페이지 아이콘).
//
// 페이지(WebView2 자식 창)는 없다 — `web_tile_*` 는 스텁이 받고, 페이지 사건(`web-tile`)은 하네스가 흘린다. 보는 것은 앱 쪽 화면뿐이다.
//
//   node scripts/dev/run-harness.mjs web-bookmarks-harness.mjs <outdir> --size 1280x860
//     → <outdir>/web-bookmark-toggle.png · web-bookmarks-list.png · web-bookmarks-suggest.png · web-bookmarks-icons.png ·
//       web-bookmarks-menu.png · web-bookmarks-drag.png · web-bookmarks-bar-drag.png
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
    web_tile_open: null, web_tile_bounds: null, web_tile_visible: null, web_tile_z: true, web_tile_bg: 'rgb(255, 255, 255)',
    web_tile_theme: null, web_tile_sink: null, web_tile_close: null, web_tile_focus: null, web_tile_focus_app: null, web_tile_history: null,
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
`,
});

const PANES = importApp("app/panes.svelte.ts");
const MARKS = importApp("app/web-bookmarks.svelte.ts");
const FAVS = importApp("app/web-favicons.svelte.ts");

const opens = () => ev(`JSON.stringify(window.__calls.filter(([c]) => c === 'web_tile_open').map(([, a]) => [a.id, a.url]))`).then(JSON.parse);
const stored = () => ev(`localStorage.getItem('aynx:web-bookmarks')`).then((s) => JSON.parse(s ?? "null"));
const rows = () => ev(`JSON.stringify([...document.querySelectorAll('[data-web-bookmark]')].map((e) => [e.querySelector('.mark-name').textContent, e.querySelector('.mark-host').textContent]))`).then(JSON.parse);
const sugg = () => ev(`JSON.stringify([...document.querySelectorAll('[data-web-suggest] [role="option"]')].map((e) => [e.querySelector('.sug-name').textContent, e.getAttribute('aria-selected')]))`).then(JSON.parse);
const key = async (k, code = k, vk = 0) => {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(120);
};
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
const newTile = async () => {
  await ev(`(async () => { (await ${PANES}).openWebPaneHere(); })()`);
  await sleep(500);
};
/** 페이지 아이콘 사건 — 64px 그림을 화면에서 그려 보낸다(앱이 32px 로 줄인다). `colour` 가 없으면 아이콘 없음 */
const favicon = async (id, url, colour) => {
  await ev(`(() => {
    let png = '';
    if (${JSON.stringify(colour ?? "")}) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      g.fillStyle = ${JSON.stringify(colour ?? "")};
      g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
      png = c.toDataURL('image/png').split(',')[1];
    }
    window.__emit('web-tile', { window: 'main', id: ${JSON.stringify(id)}, kind: 'favicon', url: ${JSON.stringify(url)}, png });
  })()`);
  await sleep(400);
};
/** 타일 아이콘(앱 탭 · 세션 판 등이 쓰는 `paneFavicon`)이 선 브라우저 타일 수 · 앱 탭에 선 페이지 아이콘의 수 — 머리줄은 페이지 탭 줄이라 타일 아이콘을 그리지 않는다 */
const headIcons = () =>
  ev(`(async () => { const f = await ${FAVS}; const ids = [...document.querySelectorAll('.pane-box.web')].map((b) => b.dataset.pane); return JSON.stringify([ids.filter((id) => f.paneFavicon(id) !== null).length, document.querySelectorAll('.tab [data-pane-favicon]').length]); })()`).then(JSON.parse);
/** 머리줄 페이지 탭 줄에 선 페이지 아이콘의 수 */
const tabIcons = () => ev(`document.querySelectorAll('.pane-head .wt-ico img').length`);
const iconOf = (url) => stored().then((l) => l.find((b) => b.url === url)?.icon ?? null);
const focusedIsAddress = () => ev(`document.activeElement?.classList.contains('addr-input') === true`);
const rightClick = (selector) =>
  ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    // 낮은 타일에서는 목록 줄이 스크롤 밖에 있다 — 그 자리를 누르면 메뉴가 화면 안으로 밀려 올라간다
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 60, clientY: r.top + 12 });
    el.dispatchEvent(e);
    return JSON.stringify({ x: r.left + 60, y: r.top + 12 });
  })()`).then(JSON.parse);
const rectOf = (selector) =>
  ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? JSON.stringify({ l: Math.round(r.left), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }) : 'null'; })()`).then(JSON.parse);

await ev(`localStorage.removeItem('aynx:web-bookmarks')`);
await reloadBoot(send, ev);

// ── ① 북마크 없는 빈 타일 = 지금 화면 그대로 ─────────────────────────────
await newTile();
check("① 빈 타일이 선다", await waitFor(`!!document.querySelector('.addr-input')`), true);
check("① 목록 없음 · 빈 상태 글", await ev(`JSON.stringify([!!document.querySelector('[data-web-bookmarks]'), !!document.querySelector('.web .empty-state')])`).then(JSON.parse), [false, true]);
check("① 북마크 단추 없음", await ev(`!!document.querySelector('[data-web-bookmark-toggle]')`), false);

// ── ② 페이지를 열고 단추로 더하기 · 빼기 ─────────────────────────────────
await ev(`document.querySelector('.addr-input').focus()`);
await type("example.com");
check("② 북마크가 없으면 제안도 없음", await sugg(), []);
await key("Enter", "Enter", 13);
check("② 친 글로 연다", await waitFor(`window.__calls.some(([c, a]) => c === 'web_tile_open' && a.url === 'https://example.com/')`), true);
const first = (await opens()).at(-1)[0];
await pageUp(first, "https://example.com/", "Example Domain");
check("② 단추가 선다(안 눌림)", await waitFor(`document.querySelector('[data-web-bookmark-toggle]')?.getAttribute('aria-pressed') === 'false'`), true);
await ev(`document.querySelector('[data-web-bookmark-toggle]').click()`);
await sleep(200);
check("② 누르면 저장", await stored(), [{ url: "https://example.com/", title: "Example Domain" }]);
check("② 눌린 모양", await ev(`document.querySelector('[data-web-bookmark-toggle]').getAttribute('aria-pressed')`), "true");
await shot("web-bookmark-toggle.png");
await ev(`document.querySelector('[data-web-bookmark-toggle]').click()`);
await sleep(200);
check("② 다시 누르면 뺌", await stored(), []);
check("② 아이콘이 오기 전 타일 · 앱 탭 · 머리줄 페이지 탭은 지구본", [await headIcons(), await tabIcons()], [[0, 0], 0]);
await favicon(first, "https://example.com/", "#e5484d");
check("② 타일 · 앱 탭 · 머리줄 페이지 탭이 페이지 아이콘으로", [await headIcons(), await tabIcons()], [[1, 1], 1]);
await ev(`document.querySelector('[data-web-bookmark-toggle]').click()`);
await sleep(200);
check("② 다시 더함", (await stored()).length, 1);
check("② 페이지 아이콘이 함께 든다(PNG)", (await iconOf("https://example.com/"))?.startsWith("data:image/png;base64,"), true);
check("② 32px 로 줄여 담는다", await ev(`(async () => { const i = new Image(); i.src = JSON.parse(localStorage.getItem('aynx:web-bookmarks'))[0].icon; await i.decode(); return i.naturalWidth + 'x' + i.naturalHeight; })()`), "32x32");

// ── ③ 빈 타일의 목록 ─────────────────────────────────────────────────────
await ev(`(async () => { const m = await ${MARKS}; m.addWebBookmark('https://svelte.dev/docs/svelte/overview', 'Svelte 5 문서'); m.addWebBookmark('http://localhost:3000/', ''); m.addWebBookmark('https://example.org/svg-icons', '아이콘'); })()`);
await newTile();
check("③ 새 빈 타일에 목록", await waitFor(`document.querySelectorAll('[data-web-bookmark]').length === 4`), true);
check("③ 더한 순서 · 제목 없으면 호스트", await rows(), [["Example Domain", "example.com"], ["Svelte 5 문서", "svelte.dev"], ["localhost", "localhost"], ["아이콘", "example.org"]]);
check("③ 주소 칸에 포커스", await focusedIsAddress(), true);
await shot("web-bookmarks-list.png");

// ── ④ 주소 칸 제안 ───────────────────────────────────────────────────────
await type("sv");
check("④ 친 글이 든 북마크 · 앞에서 맞는 것 먼저", await sugg(), [["Svelte 5 문서", "false"], ["아이콘", "false"]]);
{
  const a = await rectOf(".addr.editing");
  const s = await rectOf("[data-web-suggest]");
  check("④ 주소 칸 바로 아래 · 왼쪽 맞춤", [s.l, s.t - a.b >= 0 && s.t - a.b <= 6, s.w >= a.w - 1], [a.l, true, true]);
}
await key("ArrowDown", "ArrowDown", 40);
check("④ ↓ 첫 줄", await sugg(), [["Svelte 5 문서", "true"], ["아이콘", "false"]]);
await shot("web-bookmarks-suggest.png");
await key("ArrowUp", "ArrowUp", 38);
check("④ ↑ 안 고름", (await sugg()).map((r) => r[1]), ["false", "false"]);
await key("ArrowUp", "ArrowUp", 38);
check("④ ↑ 끝 줄로 돈다", (await sugg()).map((r) => r[1]), ["false", "true"]);
await key("Escape", "Escape", 27);
check("④ Esc = 제안만 닫음", [await sugg(), await focusedIsAddress(), await ev(`document.querySelector('.addr-input').value`)], [[], true, "sv"]);
await type("e");
check("④ 다시 치면 다시 뜸", (await sugg()).map((r) => r[0]), ["Svelte 5 문서"]);
await key("ArrowDown", "ArrowDown", 40);
const before = (await opens()).length;
await key("Enter", "Enter", 13);
check("④ 고르고 Enter = 그 북마크", await waitFor(`window.__calls.filter(([c]) => c === 'web_tile_open').length > ${before}`) && (await opens()).at(-1)[1], "https://svelte.dev/docs/svelte/overview");
check("④ 제안이 걷힘", await sugg(), []);
const second = (await opens()).at(-1)[0];
await pageUp(second, "https://svelte.dev/docs/svelte/overview", "Svelte 5 문서");
check("④ 저장한 페이지는 단추가 눌린 모양", await ev(`JSON.stringify([...document.querySelectorAll('[data-web-bookmark-toggle]')].map((e) => e.getAttribute('aria-pressed')))`).then(JSON.parse), ["true", "true"]);

// ── ④′ 북마크한 페이지의 아이콘 ─────────────────────────────────────────
const SVELTE = "https://svelte.dev/docs/svelte/overview";
await favicon(second, "https://other.example/", "#30a46c");
check("④′ 다른 사이트에서 받은 아이콘은 담지 않는다", await iconOf(SVELTE), null);
await favicon(second, SVELTE, "#f76b15");
const svelteIcon = await iconOf(SVELTE);
check("④′ 이미 든 북마크에 아이콘이 든다", svelteIcon?.startsWith("data:image/png;base64,"), true);
check("④′ 타일마다 제 아이콘", (await headIcons())[0], 2);
await favicon(second, SVELTE, null);
check("④′ 아이콘이 없어져도 담아 둔 것은 남는다", await iconOf(SVELTE), svelteIcon);
check("④′ 같은 사이트의 새 문서 — 타일 아이콘은 앞의 것을 잠깐 둔다", (await headIcons())[0], 2);
await favicon(second, SVELTE, "#f76b15");
await sleep(1700);
check("④′ 다시 오면 그대로 선다", (await headIcons())[0], 2);

// ── ⑤ 고르지 않은 Enter 는 친 글로 · 줄 누르기 ───────────────────────────
await newTile();
await waitFor(`document.querySelectorAll('[data-web-bookmark]').length === 4`);
check("⑤ 목록 줄 — 아이콘이 있으면 그림 · 없으면 지구본", await ev(`JSON.stringify([...document.querySelectorAll('[data-web-bookmark]')].map((e) => !!e.querySelector('.mark-lead img')))`).then(JSON.parse), [true, true, false, false]);
await type("svelte");
check("⑤ 제안이 뜬 채", (await sugg()).length, 1);
check("⑤ 제안 줄에도 아이콘", await ev(`!!document.querySelector('[data-web-suggest] img.sug-ico')`), true);
await shot("web-bookmarks-icons.png");
const n5 = (await opens()).length;
await key("Enter", "Enter", 13);
check("⑤ 고르지 않으면 친 글(검색)로", await waitFor(`window.__calls.filter(([c]) => c === 'web_tile_open').length > ${n5}`) && /svelte/.test((await opens()).at(-1)[1]) && (await opens()).at(-1)[1] !== "https://svelte.dev/docs/svelte/overview", true);
await newTile();
await waitFor(`document.querySelectorAll('[data-web-bookmark]').length === 4`);
const n5b = (await opens()).length;
await ev(`document.querySelector('[data-web-bookmark="http://localhost:3000/"]').click()`);
check("⑤ 목록 줄을 누르면 연다", await waitFor(`window.__calls.filter(([c]) => c === 'web_tile_open').length > ${n5b}`) && (await opens()).at(-1)[1], "http://localhost:3000/");

// ── ⑥ 우클릭 메뉴로 빼기 ─────────────────────────────────────────────────
await newTile();
await waitFor(`document.querySelectorAll('[data-web-bookmark]').length === 4`);
const at = await rightClick('[data-web-bookmark="https://example.org/svg-icons"]');
check("⑥ 메뉴가 뜬다", await waitFor(`!!document.querySelector('[data-web-bookmark-remove]')`), true);
{
  const m = await rectOf(".mark-menu");
  check("⑥ 누른 자리에", [Math.abs(m.l - at.x) <= 2, Math.abs(m.t - at.y) <= 2], [true, true]);
}
await shot("web-bookmarks-menu.png");
await ev(`document.querySelector('[data-web-bookmark-remove]').click()`);
await sleep(300);
check("⑥ 줄이 빠짐", (await rows()).map((r) => r[0]), ["Example Domain", "Svelte 5 문서", "localhost"]);
check("⑥ 저장에서도", (await stored()).map((b) => b.url), ["https://example.com/", "https://svelte.dev/docs/svelte/overview", "http://localhost:3000/"]);
check("⑥ 메뉴가 걷힘", await ev(`!!document.querySelector('.mark-menu')`), false);

// ── ⑥′ 끌어서 순서 바꾸기 — 이웃이 비켜서고(FLIP) 끄는 자리는 빈칸 · 잔상은 한 축으로만 ───────
const EX = "https://example.com/";
const LH = "http://localhost:3000/";
check("⑥′ 목록 하나", await ev(`document.querySelectorAll('.marks').length`), 1);
// 작은 타일에서는 셋째 줄이 목록 스크롤 밖이다 — 그 타일을 최대화한다(머리줄의 최대화 단추 중 목록 바로 위의 것)
await ev(`(() => {
  const m = document.querySelector('.marks').getBoundingClientRect();
  const btn = [...document.querySelectorAll('.head-btn.zoom')]
    .map((b) => ({ b, r: b.getBoundingClientRect() }))
    .filter(({ r }) => r.bottom <= m.top + 1 && r.left >= m.left - 1 && r.right <= m.right + 1)
    .sort((a, b) => b.r.bottom - a.r.bottom)[0]?.b;
  btn?.click();
})()`);
await sleep(600);
const mouse = (type, x, y) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
/** 사람 손처럼 여러 번에 나눠 움직인다 */
const glide = async (from, to, steps = 8) => {
  for (let k = 1; k <= steps; k++) {
    await mouse("mouseMoved", from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps);
    await sleep(40);
  }
  await sleep(250);
};
const boxOf = (expr) =>
  ev(`(() => { const r = (${expr})?.getBoundingClientRect(); return r ? JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom }) : 'null'; })()`).then(JSON.parse);
const listItem = (url) => `document.querySelector('.marks [data-web-bookmark="${url}"]')`;
const listOrder = () => ev(`JSON.stringify([...document.querySelectorAll('.marks [data-web-bookmark]')].map((e) => e.dataset.webBookmark))`).then(JSON.parse);
const ghostBox = () => boxOf(`document.querySelector('[data-web-bookmark-ghost]')`);
const oldMarks = () => ev(`document.querySelectorAll('.drop-before, .drop-end, .web .dragging').length`);
const storedUrls = () => stored().then((l) => l.map((b) => b.url));
{
  const n = (await opens()).length;
  const from = await boxOf(listItem(LH));
  const head = await boxOf(listItem(EX));
  await mouse("mousePressed", from.x, from.y);
  await glide(from, { x: from.x + 40, y: head.t + 3 });
  check("⑥′ 끄는 동안 미리보기 순서", await listOrder(), [LH, EX, SVELTE]);
  check("⑥′ 저장은 놓기 전까지 그대로", await storedUrls(), [EX, SVELTE, LH]);
  check("⑥′ 잔상 · 빈칸 · 옛 강조 없음", [!!(await ghostBox()), await ev(`${listItem(LH)}.classList.contains('lifted')`), await oldMarks()], [true, true, 0]);
  const g = await ghostBox();
  check("⑥′ 잔상은 세로로만(가로 고정)", Math.abs(g.l - from.l) <= 1, true);
  await shot("web-bookmarks-drag.png");
  await glide({ x: from.x + 40, y: head.t + 3 }, { x: from.x, y: head.t - 60 }, 4);
  check("⑥′ 잔상은 목록 위로 나가지 않는다", (await ghostBox()).t >= head.t - 1, true);
  await mouse("mouseMoved", from.x, head.t + 3);
  await sleep(200);
  await mouse("mouseReleased", from.x, head.t + 3);
  await sleep(700);
  check("⑥′ 놓으면 커밋", await storedUrls(), [LH, EX, SVELTE]);
  check("⑥′ 목록도 그 순서 · 잔상 · 빈칸이 걷힘", [await listOrder(), await ghostBox(), await ev(`document.querySelectorAll('.marks .lifted').length`)], [[LH, EX, SVELTE], null, 0]);
  check("⑥′ 놓은 뒤 누르기로 열리지 않는다", (await opens()).length, n);
}
{
  const n = (await opens()).length;
  const from = await boxOf(listItem(SVELTE));
  const head = await boxOf(listItem(LH));
  await mouse("mousePressed", from.x, from.y);
  await glide(from, { x: from.x, y: head.t + 3 });
  check("⑥′ 취소 전 미리보기", await listOrder(), [SVELTE, LH, EX]);
  await ev(`window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }))`);
  await sleep(700);
  check("⑥′ 취소하면 제자리 · 저장 그대로", [await listOrder(), await storedUrls(), await ghostBox()], [[LH, EX, SVELTE], [LH, EX, SVELTE], null]);
  await mouse("mouseReleased", from.x, head.t + 3);
  await sleep(300);
  check("⑥′ 취소 뒤 놓기는 아무것도 안 한다", [await storedUrls(), (await opens()).length], [[LH, EX, SVELTE], n]);
}
// 북마크 바 — 페이지가 바로 아래 서므로 잔상은 바 안에서 가로로만
await ev(`(async () => { (await ${MARKS}).setWebBookmarksBarShown(true); })()`);
const BAR = `document.querySelector('.marks').closest('.web').querySelector('.bm-track')`;
check("⑥′ 북마크 바가 선다", await waitFor(`(${BAR})?.querySelectorAll('[data-web-bookmark]:not(.bm-hidden)').length === 3`), true);
{
  const barItem = (url) => `(${BAR}).querySelector('[data-web-bookmark="${url}"]')`;
  const barOrder = () => ev(`JSON.stringify([...(${BAR}).querySelectorAll('[data-web-bookmark]:not(.bm-hidden)')].map((e) => e.dataset.webBookmark))`).then(JSON.parse);
  const from = await boxOf(barItem(LH));
  const next = await boxOf(barItem(EX));
  await mouse("mousePressed", from.x, from.y);
  await glide(from, { x: next.r - 2, y: from.y + 80 });
  check("⑥′ 바 — 끄는 동안 미리보기 순서", await barOrder(), [EX, LH, SVELTE]);
  check("⑥′ 바 — 목록 표면은 그대로", await listOrder(), [LH, EX, SVELTE]);
  const g = await ghostBox();
  const track = await boxOf(BAR);
  check("⑥′ 바 — 잔상은 가로로만 · 바 안", [Math.abs(g.t - from.t) <= 1, g.l >= track.l - 1 && g.r <= track.r + 1], [true, true]);
  await shot("web-bookmarks-bar-drag.png");
  await mouse("mouseReleased", next.r - 2, from.y + 80);
  await sleep(700);
  check("⑥′ 바 — 놓으면 커밋", [await storedUrls(), await barOrder(), await ghostBox()], [[EX, LH, SVELTE], [EX, LH, SVELTE], null]);
}
await ev(`(async () => { (await ${MARKS}).setWebBookmarksBarShown(false); })()`);
await waitFor(`!document.querySelector('.bm-track')`);
await ev(`document.querySelector('.head-btn.zoom.on')?.click()`);
await sleep(600);

// ── ⑦ 다른 창이 바꾼 값 ──────────────────────────────────────────────────
{
  const from = await boxOf(listItem(EX));
  check("⑦ 누를 자리에 그 줄이 보인다", await waitFor(`!!document.elementFromPoint(${from.x}, ${from.y})?.closest('[data-web-bookmark="${EX}"]')`, 3000), true);
  await mouse("mousePressed", from.x, from.y);
  await glide(from, { x: from.x, y: from.y + 30 }, 4);
  check("⑦ 끄는 중", !!(await ghostBox()), true);
}
await ev(`window.dispatchEvent(new StorageEvent('storage', { key: 'aynx:web-bookmarks', newValue: JSON.stringify([{ url: 'https://example.net/', title: '다른 창' }]) }))`);
await sleep(300);
check("⑦ 다른 창이 쓴 목록을 따른다", (await rows()).map((r) => r[0]), ["다른 창"]);
check("⑦ 끄던 항목이 사라지면 끌기도 조용히 끝난다", await ghostBox(), null);
await mouse("mouseReleased", 10, 10);
await sleep(200);
check("⑦ 놓아도 목록 그대로", (await rows()).map((r) => r[0]), ["다른 창"]);

// ── ⑧ 타일 아이콘을 걷는 때 ─────────────────────────────────────────────
const heads = (await headIcons())[0];
await favicon(second, SVELTE, null);
await sleep(1700);
check("⑧ 끝내 오지 않으면 지구본으로", (await headIcons())[0], heads - 1);
await ev(`window.__emit('web-tile', ${JSON.stringify({ window: "main", id: first, kind: "url", url: "https://other.example/" })})`);
await sleep(300);
check("⑧ 다른 사이트로 가면 바로 걷는다", (await headIcons())[0], heads - 2);

await ev(`localStorage.removeItem('aynx:web-bookmarks')`);
check("⑧ 예외 0", errors, []);
console.log(`${bad === 0 ? "ok" : "FAIL"} — 실패 ${bad}`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
