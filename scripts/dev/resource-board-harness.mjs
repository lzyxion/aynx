// Headless harness: **자원 화면**(`console/ResourceBoard.svelte` · 차트 `console/ResourceChart.svelte` — 2026-12-14 평평한 판).
// `branch-graph-harness.mjs` 스텁의 사본 — 표와 시나리오만 다르다.
//
//   node scripts/dev/run-harness.mjs resource-board-harness.mjs <outdir> --size 1200x900
//
// 심어 두는 것: `resource_snapshot` 이 지난 30분 표본(2초 간격 · 이 PC 전체 32GB 중 18GB 안팎 · 타일 넷 — 하나는 메모리가 늘어남).
// 보는 것: ① 요약 띠 칸 셋(직각 점 · 큰 수) ② CPU 차트 — 선 셋 · 이 PC 전체만 면 · 끝 점 셋 · 오른쪽 눈금 · 시간 축 넷 · 범례 ·
// 말풍선 이름 차례 · ←/End 키 ③ 메모리 도넛 — 조각 넷 · 합 = 전체 · 가운데 사용률 · 조각 호버가 범례 줄을 켬 · 30분 선
// ④ 지금 표 — 묶음 차례 · 막대(최댓값 = 100%) · 무거운 프로세스 줄 · 떠 있던 프로세스 칸 없음 · 10분 선 ⑤ 폰 폭(390) 넘침 없음 · 카드 쌓임 ⑥ 예외 0.
// 표본은 **부팅이 끝난 뒤에만** 준다(`__resOn`) — 부팅 중에 표본이 하나라도 오면 이 스텁에서는 페이지가 멈춘다(10-27 · 원인 미확인 —
// 실제 앱에서 재현된 적은 없다).
// PNG: `resources-dark.png` · `resources-hover.png` · `resources-light.png` · `resources-phone.png` · `resources-phone-table.png`.
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import fs from "node:fs";
import path from "node:path";
const outDir = process.argv[2] ?? ".";
fs.mkdirSync(outDir, { recursive: true });
const port = process.argv[3] ?? process.env.CDP_PORT ?? "9401";
const pagePort = process.env.PAGE_PORT ?? "1591";
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const target = list.find((x) => x.type === "page" && x.url.includes(`localhost:${pagePort}`));
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "?"); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push("console.error: " + (d.params.args?.[0]?.value ?? d.params.args?.[0]?.description ?? "?")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (e) => { const r = await Promise.race([send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }), sleep(15000).then(() => ({ result: { exceptionDetails: { exception: { description: "TIMEOUT " + e.slice(0, 60) } } } }))]); return r.result?.exceptionDetails ? "EXC " + (r.result.exceptionDetails.exception?.description ?? "").split("\n")[0] : r.result?.result?.value; };
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); const p = path.join(outDir, name); fs.writeFileSync(p, Buffer.from(r.result.data, "base64")); return p; };
let failed = 0;
const check = (ok, label) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };
await send("Page.enable"); await send("Runtime.enable");

await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  performance.setResourceTimingBufferSize(10000);
  const cbs = new Map(); let n = 0; window.__calls = [];
  window.__listeners = {};
  const MB = 1024 * 1024, GB = 1024 * MB;
  const now = Date.now();
  const samples = []; window.__samples = samples;
  for (let i = 0; i < 900; i++) {
    const at = now - (899 - i) * 2000;
    const w = Math.sin(i / 27);
    samples.push({
      at,
      gui: { cpu: 2 + w, mem: 1.1 * GB },
      server: { cpu: 0.5, mem: 190 * MB },
      tiles: {
        s1: { cpu: 12 + 6 * w, mem: (1.0 + 0.6 * i / 899) * GB },
        s2: { cpu: 7 + 2 * Math.cos(i / 15), mem: 980 * MB },
        s3: { cpu: 3, mem: (160 + 10 * w) * MB },
        ...(i > 450 ? { s4: { cpu: 1, mem: 120 * MB } } : {}),
      },
      system: { cpu: 35 + 10 * w, memUsed: (17.5 + 0.8 * w) * GB, memTotal: 31.8 * GB },
    });
  }
  const answers = {
    list_hosts: { hosts: [], warnings: [] },
    list_group_meta: {}, list_host_meta: {},
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_ai_clis: [], load_snippets: null, save_snippets: null,
    load_settings: {}, save_settings: null,
    host_history_list: {}, projects_list: [],
    reap_window_sessions: null, vault_status: 'none', vault_list: [], mcp_status: { clis: [] },
    resource_snapshot: () => !window.__resOn ? { intervalMs: 2000, keepMs: 30 * 60 * 1000, samples: [], top: { gui: [], server: [], tiles: {} } } : ({
      intervalMs: 2000, keepMs: 30 * 60 * 1000, samples,
      top: { gui: [{ name: 'msedgewebview2.exe', cpu: 2.1, mem: 760 * MB }], server: [{ name: 'aynx.exe', cpu: 0, mem: 190 * MB }],
        tiles: { s1: [{ name: 'node.exe', cpu: 13, mem: 1.4 * GB }], s2: [{ name: 'claude.exe', cpu: 7.9, mem: 900 * MB }] } },
    }),
    'plugin:notification|is_permission_granted': true,
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' }, windows: [{ label: 'main' }], webviews: [{ label: 'main', windowLabel: 'main' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      if (cmd === 'plugin:event|listen') { (window.__listeners[args.event] ??= []).push(args.handler); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') return Promise.resolve(null);
      if (!(cmd in answers)) return Promise.reject(new Error('stub: ' + cmd));
      const a = answers[cmd];
      return Promise.resolve(typeof a === 'function' ? a(args ?? {}) : a);
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
` });
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.reload", { ignoreCache: true }); await sleep(4500);
for (let i = 0; i < 60 && !(await ev(`performance.getEntriesByType('resource').some((r) => r.name.includes('app/tabs.svelte.ts')) && !!document.querySelector('[data-tile-canvas]')`)); i++) await sleep(250);
await sleep(800);
errors.length = 0; // 스텁을 심기 전 첫 적재의 잡음은 세지 않는다

await ev(`window.__resOn = true`);
await ev(`import('/src/lib/app/usage-view.svelte.ts').then((m) => { m.openResourceView(); return 'ok'; })`);
await sleep(120);
// 열 때 덩어리(띠 · 차트 카드 둘 · 지금 표)가 시차를 두고 떠오른다 — CoverPanel 의 playOpen
const rising = await ev(`[...document.querySelectorAll('[data-resource-board] > :not(.charts), [data-resource-board] > .charts > *')].map((el) => el.getAnimations().length > 0)`);
check(rising.length >= 4 && rising.every(Boolean), `여는 움직임 — 덩어리마다 (${JSON.stringify(rising)})`);
for (let i = 0; i < 40 && !(await ev(`[...document.querySelectorAll('[data-resource-board] [data-chart-line]')].some((p) => (p.getAttribute('d') ?? '').length > 0)`)); i++) await sleep(250);
await sleep(1500);

const B = `document.querySelector('[data-resource-board]')`;
const NAMES = ["이 PC 전체", "앱 (화면 · 세션 서버)", "로컬 타일 4개"];

// ── ① 요약 띠 ─────────────────────────────────────────────────────────────
const cells = await ev(`[...${B}.querySelectorAll('.strip .cell .k')].map((k) => k.textContent.trim())`);
check(JSON.stringify(cells) === JSON.stringify(NAMES), `칸 차례 = 차트 차례 (${JSON.stringify(cells)})`);
const marks = await ev(`[...${B}.querySelectorAll('.strip .mark')].map((m) => { const r = m.getBoundingClientRect(); return r.width > 0 && r.width === r.height; })`);
check(marks.length === 3 && marks.every(Boolean), `칸마다 직각 점 (${JSON.stringify(marks)})`);
const bigV = await ev(`parseFloat(getComputedStyle(${B}.querySelector('.strip .cell .v')).fontSize)`);
check(bigV >= 20, `띠 숫자 크게 (${bigV}px)`);
check((await ev(`${B}.querySelectorAll('.strip > :not(.cell)').length`)) === 0, "띠에는 칸뿐(설명 글 · ⓘ 없음)");

// ── ② CPU 차트 ────────────────────────────────────────────────────────────
const CPU = `${B}.querySelector('[data-resource-cpu]')`;
const lines = await ev(`[...${CPU}.querySelectorAll('[data-chart-line]')].map((p) => [p.dataset.chartLine, (p.getAttribute('d') ?? '').length > 0])`);
check(JSON.stringify(lines) === JSON.stringify([["@system", true], ["@app", true], ["@tiles", true]]), `선 셋 (${JSON.stringify(lines)})`);
check((await ev(`${CPU}.querySelectorAll('path.area').length`)) === 1, "이 PC 전체만 옅은 면");
check((await ev(`${CPU}.querySelectorAll('[data-chart-end]').length`)) === 3, "선 끝 점 셋");
const yRight = await ev(`(() => {
  const svg = ${CPU}.querySelector('svg'); const base = svg.querySelector('.base');
  const right = base.getBoundingClientRect().right;
  const labels = [...svg.querySelectorAll('.g-label')];
  return labels.length >= 2 && labels.every((l) => l.getBoundingClientRect().left >= right);
})()`);
check(yRight === true, "y 눈금은 오른쪽");
const axis = await ev(`[...${CPU}.querySelectorAll('.axis .tick')].map((t) => t.textContent.trim())`);
check(JSON.stringify(axis) === JSON.stringify(["30분 전", "20분 전", "10분 전", "지금"]), `시간 축 (${JSON.stringify(axis)})`);
const legend = await ev(`[...${CPU}.querySelectorAll('[data-cpu-legend] li')].map((l) => l.textContent.trim())`);
check(JSON.stringify(legend) === JSON.stringify(["이 PC 전체", "앱", "로컬 타일"]), `범례는 차트 아래 (${JSON.stringify(legend)})`);
const head = await ev(`[${CPU}.querySelector('[data-cpu-avg]')?.textContent.trim() ?? '', ${CPU}.querySelector('.c-total')?.textContent.trim() ?? '']`);
check(/^지난 30분 · 평균 \d+(\.\d)?%$/.test(head[0]) && /^\d+(\.\d)?%$/.test(head[1]), `머리 — 평균 · 지금 큰 수 (${JSON.stringify(head)})`);
// 말풍선 — 차트 가운데에 올리면 이름 셋이 같은 차례로
const tip = await ev(`(() => {
  const plot = ${CPU}.querySelector('.plot');
  const r = plot.getBoundingClientRect();
  plot.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
  return new Promise((ok) => requestAnimationFrame(() => ok([...document.querySelectorAll('[data-chart-tip] .p-name')].map((n) => n.textContent.trim()))));
})()`);
check(JSON.stringify(tip) === JSON.stringify(NAMES), `말풍선 이름 차례 (${JSON.stringify(tip)})`);
console.log("capture:", await shot("resources-hover.png"));
await ev(`${CPU}.querySelector('.plot').dispatchEvent(new PointerEvent('pointerleave', { bubbles: false })), 0`);
await sleep(100);
check((await ev(`document.querySelectorAll('[data-chart-tip]').length`)) === 0, "올림을 빼면 말풍선이 사라짐");
// 키 — 포커스하면 맨 끝, ← 로 한 칸 앞, Home 으로 맨 앞
const keys = await ev(`(async () => {
  const plot = ${CPU}.querySelector('.plot');
  const frame = () => new Promise((ok) => requestAnimationFrame(ok));
  const head = () => document.querySelector('[data-chart-tip] .p-head')?.textContent ?? null;
  plot.focus(); await frame();
  const a = head();
  plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await frame();
  const b = head();
  plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); await frame();
  const c = head();
  plot.blur(); await frame();
  return [a, b, c, head()];
})()`);
check(Array.isArray(keys) && keys[0] && keys[1] && keys[2] && keys[0] !== keys[1] && keys[1] !== keys[2] && keys[3] === null, `키 ← · Home · 흐림 (${JSON.stringify(keys)})`);

// ── ③ 메모리 도넛 ─────────────────────────────────────────────────────────
const MEM = `${B}.querySelector('[data-resource-mem]')`;
const donut = await ev(`(() => {
  const s = window.__samples[window.__samples.length - 1].system;
  const parts = [...${MEM}.querySelectorAll('[data-mem-part]')].map((li) => [li.dataset.memPart, Number(li.dataset.bytes)]);
  const sum = parts.reduce((n, [, b]) => n + b, 0);
  return {
    arcs: [...${MEM}.querySelectorAll('[data-donut-arc]')].map((a) => a.dataset.donutArc),
    parts: parts.map(([k]) => k),
    sumOk: Math.abs(sum - s.memTotal) < 1,
    center: ${MEM}.querySelector('.d-v').textContent.trim(),
    want: Math.round((s.memUsed / s.memTotal) * 100) + '%',
    total: ${MEM}.querySelector('.c-total').textContent.trim(),
    spark: (${MEM}.querySelector('[data-mem-spark]').getAttribute('d') ?? '').length > 0,
  };
})()`);
check(JSON.stringify(donut.arcs) === JSON.stringify(["app", "tiles", "other", "free"]), `도넛 조각 넷 (${JSON.stringify(donut.arcs)})`);
check(JSON.stringify(donut.parts) === JSON.stringify(["app", "tiles", "other", "free"]) && donut.sumOk, `범례 넷 · 합 = 전체 메모리 (${JSON.stringify(donut.parts)} · ${donut.sumOk})`);
check(donut.center === donut.want, `가운데 사용률 (${donut.center} = ${donut.want})`);
check(new RegExp(`^\\d+(\\.\\d)?GB · ${donut.want}$`).test(donut.total), `머리 큰 수 (${donut.total})`);
check(donut.spark === true, "지난 30분 메모리 선");
const hoverOn = await ev(`(async () => {
  const arc = ${MEM}.querySelector('[data-donut-arc="tiles"]');
  arc.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
  await new Promise((ok) => requestAnimationFrame(ok));
  const on = [...${MEM}.querySelectorAll('[data-mem-part].on')].map((li) => li.dataset.memPart);
  const dim = ${MEM}.querySelectorAll('[data-donut-arc].dim').length;
  arc.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }));
  await new Promise((ok) => requestAnimationFrame(ok));
  return { on, dim, after: ${MEM}.querySelectorAll('[data-mem-part].on').length };
})()`);
check(JSON.stringify(hoverOn.on) === '["tiles"]' && hoverOn.dim === 3 && hoverOn.after === 0, `조각에 올리면 그 범례 줄만 켜짐 (${JSON.stringify(hoverOn)})`);

// ── ④ 지금 표 ─────────────────────────────────────────────────────────────
const NOW = `${B}.querySelector('[data-resource-now]')`;
const groups = await ev(`[...${NOW}.querySelectorAll('.group')].map((g) => g.textContent.trim())`);
check(JSON.stringify(groups) === JSON.stringify([NAMES[1], NAMES[2]]), `앱 묶음이 위 · 타일 묶음이 아래 (${JSON.stringify(groups)})`);
const headCells = await ev(`[...${NOW}.querySelectorAll('.row.head > *')].map((c) => c.textContent.trim())`);
check(JSON.stringify(headCells) === JSON.stringify(["이름 · 가장 무거운 프로세스", "CPU", "메모리", "10분 메모리"]), `머리 줄 (${JSON.stringify(headCells)})`);
const table = await ev(`(() => {
  const rows = [...${NOW}.querySelectorAll('.row:not(.head)')];
  const w = (col) => rows.map((r) => parseFloat(r.querySelectorAll('.track i')[col].style.width) || 0);
  return {
    n: rows.length,
    bars: rows.every((r) => r.querySelectorAll('.track').length === 2 && Math.round(r.querySelector('.track').getBoundingClientRect().height) === 6),
    cpuMax: Math.max(...w(0)), memMax: Math.max(...w(1)),
    procs: rows.map((r) => r.querySelector('.proc')?.textContent.trim() ?? ''),
    sparks: rows.map((r) => (r.querySelector('.spark path')?.getAttribute('d') ?? '').length > 0),
    floating: ${NOW}.querySelectorAll('.tops').length,
    count: ${NOW}.querySelector('.c-total')?.textContent.trim(),
  };
})()`);
check(table.n === 6 && table.bars, `줄 여섯 · 줄마다 6px 막대 둘 (${table.n} · ${table.bars})`);
check(table.cpuMax === 100 && table.memMax === 100, `막대는 표 안 최댓값 기준 (${table.cpuMax} · ${table.memMax})`);
check(table.procs.filter(Boolean).length === 4 && table.procs[0].startsWith("msedgewebview2.exe") && table.procs.slice(4).every((p) => p === ""),
  `가장 무거운 프로세스는 이름 밑 · 없으면 줄 없음 (${JSON.stringify(table.procs)})`);
check(table.floating === 0, "오른쪽에 떠 있던 프로세스 칸 없음");
check(table.sparks.every(Boolean), `줄마다 10분 선 (${JSON.stringify(table.sparks)})`);
check(table.count === "6개", `머리 큰 수 = 줄 수 (${table.count})`);
console.log("capture:", await shot("resources-dark.png"));
await ev(`document.documentElement.dataset.theme = 'light'`); await sleep(600);
console.log("capture:", await shot("resources-light.png"));
await ev(`delete document.documentElement.dataset.theme`); await sleep(200);

// ── ⑤ 폰 폭 — 차트 카드 · 표가 옆으로 넘치지 않는다 ─────────────────────────
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
await sleep(1500);
const spill = await ev(`(() => {
  const board = ${B};
  const out = [];
  if (board.scrollWidth > board.clientWidth + 1) out.push('board ' + board.scrollWidth + '>' + board.clientWidth);
  for (const card of board.querySelectorAll('.card')) {
    const cr = card.getBoundingClientRect();
    for (const el of card.querySelectorAll('.row > *, .meter > *, .r-chart, .r-chart svg, .axis, .donut, .parts li, .c-head > *')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > cr.right + 1) out.push((el.className?.baseVal ?? el.className) + ' ' + Math.round(r.right) + '>' + Math.round(cr.right));
    }
  }
  return out;
})()`);
check(Array.isArray(spill) && spill.length === 0, `폰 폭에서 넘침 없음 (${JSON.stringify(spill).slice(0, 200)})`);
const stacked = await ev(`(() => { const [a, b] = [...${B}.querySelectorAll('.charts > .card')].map((c) => c.getBoundingClientRect()); return Math.abs(a.left - b.left) < 1 && b.top >= a.bottom; })()`);
check(stacked === true, "폰 폭에서 차트 카드 세로 쌓임");
check((await ev(`[...${NOW}.querySelectorAll('.row:not(.head) .spark')].every((s) => getComputedStyle(s).display === 'none')`)) === true, "폰 폭에서 10분 선은 숨김");
const nameLine = await ev(`[...${NOW}.querySelectorAll('.row:not(.head)')].every((r) => { const n = r.querySelector('.name').getBoundingClientRect(); const m = r.querySelector('.meter').getBoundingClientRect(); return n.width > r.clientWidth * 0.8 && m.top >= n.bottom; })`);
check(nameLine === true, "폰 폭에서 이름은 제 줄 · 막대는 그 아래");
console.log("capture:", await shot("resources-phone.png"));
await ev(`${NOW}.scrollIntoView({ block: 'end' })`); await sleep(300);
console.log("capture:", await shot("resources-phone-table.png"));
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(300);

// ── ⑥ 예외 ─────────────────────────────────────────────────────────────────
check(errors.length === 0, `예외 0 (${errors.slice(0, 3).join(" / ")})`);
console.log(failed === 0 ? "ALL PASS" : `${failed} FAIL`);
ws.close();
process.exit(failed === 0 ? 0 : 1);