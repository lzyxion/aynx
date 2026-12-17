// 원격 창에 붙은 SSH 타일의 머리줄 제목 · 재조회 시점 · 좁은 머리줄의 호스트 표기.
import { WORKSPACE_STUB } from "./workspace-stub.mjs";
import { fakeAgentSignal } from "./agent-signal-fake.mjs";
import { checkIconPair } from "./icon-pair-checks.mjs";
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
let bad = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`);
};
const importApp = (file) =>
  `(async () => { const e = performance.getEntriesByType('resource').map(r => r.name).find(u => u.includes('${file}')); if (!e) throw new Error('module not loaded yet: ${file}'); return await import(e); })()`;

const CONVS = "01a07989-25f8-7e72-99aa-0000000000d3";
await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  performance.setResourceTimingBufferSize(10000);
  window.__AYNX_REMOTE__ = true;
  const cbs = new Map(); window.__cbsRef = cbs; let n = 0; window.__calls = []; window.__viewerIds = {}; window.__titleCalls = []; window.__rTitles = {};
  const evts = new Map();
  window.__emit = (name, payload) => { const ids = evts.get(name) ?? []; for (const id of ids) cbs.get(id)?.({ event: name, id, payload }); return ids.length; };
  const answers = {
    restore_done_sessions: { closed: 0, unclaimed: 0 },
    list_hosts: { hosts: [], warnings: [] },
    list_shells: { shells: [{ id: 'pwsh', label: 'PowerShell 7' }], default_id: 'pwsh' },
    list_group_meta: {}, list_host_meta: {}, list_snippets: [], list_forwards: [],
    list_ai_clis: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true }],
    list_operations: { pending: [], recent: [] }, audit_runs: [],
    audit_status: { running: true, written: 0, failed: 0, lastOkAt: 0, dir: '' },
    list_console_sessions: [], delegation_list_targets: [], vault_list: [], mcp_activity: null,
    vault_status: { state: 'unlocked', hasMaster: false, entryCount: 0 },
    side_chat_room_listen: null, side_chat_room_list: { rooms: [] }, side_chat_personas_list: [],
    session_info: { server_version: 'OpenSSH_9.6', auth_method: 'agent', identity: null, jump: null, connected_at_ms: Date.now(), keepalive_secs: 30, rtt_ms: 20 },
    resize_session: null, claim_session_size: true, ack_session: null, detach_session_viewer: null,
  };
  let nextViewer = 7;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'remote-h-1' }, currentWebview: { label: 'remote-h-1', windowLabel: 'remote-h-1' }, windows: [{ label: 'remote-h-1' }], webviews: [{ label: 'remote-h-1', windowLabel: 'remote-h-1' }] },
    invoke: (cmd, args) => {
      ${WORKSPACE_STUB}
      window.__calls.push([cmd, args]);
      // SSH 타일(스트림 s-s)은 kind 'ssh' 로 답한다 — 아니면 붙지 않는다
      if (cmd === 'probe_session') return Promise.resolve({ state: 'attached', kind: args.kind ?? 'local', sessionEpoch: 1, checkpoint: null });
      if (cmd === 'attach_session_viewer') { const id = nextViewer++; window.__viewerIds[args.stream] = id; return Promise.resolve({ id, kind: args.stream === 's-s' ? 'ssh' : 'local', viewer: true, lease: { stream: args.stream, sessionEpoch: 1, leaseEpoch: 1 }, start: 0, end: 0, replayed: false, overrunBytes: 0, shell: 'pwsh', sizeOwner: true }); }
      // ⑬ 원격 제목 — 대화 id 마다 \`window.__rTitles\` · 부른 인자는 \`__titleCalls\`
      if (cmd === 'agent_conversation_title_remote') { window.__titleCalls.push(args); return Promise.resolve(window.__rTitles[args.conversation] ?? null); }
      if (cmd === 'load_settings') return Promise.resolve({ app: { status_bar: 'bottom' }, automation: { auto_approve: false } });
      if (cmd === 'plugin:event|listen') { const a = evts.get(args.event) ?? []; a.push(args.handler); evts.set(args.event, a); return Promise.resolve(args.handler); }
      if (cmd === 'plugin:event|unlisten') { evts.set(args.event, (evts.get(args.event) ?? []).filter((x) => x !== args.eventId)); return Promise.resolve(); }
      return (cmd in answers) ? Promise.resolve(answers[cmd]) : Promise.reject(new Error('stub: ' + cmd));
    },
    transformCallback: (cb) => { const id = ++n; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p, plugins: {}, postMessage: () => {}, ipc: () => {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  try { localStorage.clear(); } catch {}
`,
});

const T = importApp("app/tabs.svelte.ts");
const WS = importApp("app/workspaces.svelte.ts");
const seedTabs = `(async () => {
  const [t, w] = await Promise.all([${T}, ${WS}]);
  const ws = w.currentWorkspaceId();
  const tab = (id, pane) => ({ id, title: id, tabKey: 'k-' + id, workspaceId: ws, root: { type: 'leaf', pane: { tileKey: 'tk-' + pane.id, ...pane } } });
  t.applyMirrorTabs([
    tab('tab-s', { id: 'cx-s', kind: 'ssh', alias: 'dev', historyStreamId: 's-s', autorun: 'codex', agentLink: { agent: 'codex', id: ${JSON.stringify(CONVS)} } }),
  ], 'tab-s', {});
})()`;
// ── ⑬ SSH 타일 머리줄 대화 제목(A안 — `제목 · 호스트`, 좁으면 제목만 말줄임) ──
const CONVS2 = "01a07989-25f8-7e72-99aa-0000000000d4";
const RTITLE = "탭 전환 슬라이드 끝을 천천히 멈추게 하기";
const HEAD = `.pane-box[data-pane="cx-s"] > [data-pane-head]`;
/** 머리줄 이름 칸(직계 글자 · 읽는 글 뺌) · 호스트 조각 · 잘림 · 굵기 · 색 · 이름 카드의 읽는 글 */
const sshHead = async () =>
  JSON.parse(await ev(`(() => { const h = document.querySelector('${HEAD}'); const n = h?.querySelector('.pane-name'); if (!n) return 'null';
    const host = h.querySelector('.lent-host'); const nb = n.getBoundingClientRect(), hb = host?.getBoundingClientRect(), H = h.getBoundingClientRect();
    const f = (e) => { const s = getComputedStyle(e); return [s.fontWeight, s.color, s.fontStyle]; };
    return JSON.stringify({ text: [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim(), lent: n.classList.contains('lent'),
      host: host ? host.textContent.trim() : null, hostCut: host ? host.scrollWidth > host.clientWidth + 0.5 : null,
      hostIn: hb ? hb.width > 0 && hb.right <= H.right + 0.5 && hb.left >= nb.right - 1 : null,
      nameCut: n.scrollWidth > n.clientWidth + 0.5, nameW: Math.round(nb.width), hostW: hb ? Math.round(hb.width) : null, em: parseFloat(getComputedStyle(n).fontSize), w: Math.round(H.width),
      font: f(n), hostFont: host ? f(host) : null, desc: document.getElementById('session-info-cx-s')?.textContent ?? null }); })()`));
const titleCalls = async () => JSON.parse(await ev(`JSON.stringify(window.__titleCalls.map((a) => [a.id, a.agent, a.conversation]))`));
/** 머리줄 띠만(아래 몇 px 포함) 2배로 */
const headShot = async (name) => {
  const r = JSON.parse(await ev(`(() => { const b = document.querySelector('${HEAD}').getBoundingClientRect(); return JSON.stringify({ x: b.left, y: b.top, width: b.width, height: b.height + 6 }); })()`));
  const s = await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 2 } });
  if (s.result?.data) {
    const p = path.join(outdir, name);
    fs.writeFileSync(p, Buffer.from(s.result.data, "base64"));
    console.log("PNG " + path.resolve(p));
  }
};
async function titleChecks() {
  const sid = await ev(`window.__viewerIds['s-s'] ?? null`);
  await waitFor(`window.__titleCalls.length > 0`, 5000);
  const h0 = await sshHead();
  check("⑬ 제목 전 — 머리줄 = CLI · 별칭 · 호스트 조각 없음", [h0?.text, h0?.lent, h0?.host], ["Codex · dev", false, null]);
  const tab0 = await ev(`(async () => { const t = await ${T}; const ti = await ${importApp("app/titles.svelte.ts")}; return ti.displayTabTitle(t.tabOfPane('cx-s')); })()`);
  const c0 = await titleCalls();
  console.log(`info ⑬ 붙을 때 읽은 수: ${c0.length}`);
  check("⑬ 연결 · 세션이 서면 읽음 — 인자 = 타일 세션 번호 · CLI · 대화 id", [c0.length >= 1, c0.every((a) => JSON.stringify(a) === JSON.stringify([sid, "codex", CONVS]))], [true, true]);

  // 새 연결(시작 신호의 대화 id) → 그 대화의 제목
  await ev(`(window.__rTitles[${JSON.stringify(CONVS2)}] = ${JSON.stringify(RTITLE)}, 1)`);
  const n0 = c0.length;
  await ev(fakeAgentSignal({ stream: "s-s", event: "start", session: CONVS2, cli: "codex" }));
  await waitFor(`!!document.querySelector('${HEAD} .lent-host')`, 5000);
  await sleep(300);
  const h1 = await sshHead();
  check("⑬ 연결 뒤 — 머리줄 = 제목 조각 + 호스트 조각", [h1?.text, h1?.lent, h1?.host], [RTITLE, true, "· dev"]);
  await checkIconPair({ ev, send, sleep, check, sel: HEAD, label: "⑬ 머리줄", shot: (n) => headShot(`ssh-pair-${n}.png`) });
  await checkIconPair({ ev, send, sleep, check, sel: '.tab[data-tab="tab-s"]', label: "⑬ 탭" });
  const c1 = await titleCalls();
  check("⑬ 신호 하나에 읽기 하나 · 인자 = 세션 번호 · codex · 새 대화 id", [c1.length - n0, c1.at(-1)], [1, [sid, "codex", CONVS2]]);
  check("⑬ 호스트 조각 — 이름과 같은 굵기 · 색", h1?.hostFont, h1?.font);
  check("⑬ 이름 읽는 글 — 머리는 CLI · 별칭 · 대화 줄", [h1?.desc?.startsWith("Codex · dev"), h1?.desc?.includes(`대화: ${RTITLE}`)], [true, true]);
  // 원격 창 흉내의 탭 이름은 심은 글(`tab-s`)이다 — 제목 전과 같은지만 본다
  const tab1 = await ev(`(async () => { const t = await ${T}; const ti = await ${importApp("app/titles.svelte.ts")}; return ti.displayTabTitle(t.tabOfPane('cx-s')); })()`);
  check("⑬ 탭 제목은 그대로", [tab1, tab1?.includes(RTITLE)], [tab0, false]);
  console.log("info ⑬ 넓은 머리줄:", JSON.stringify(h1));
  await headShot("ssh-title-wide.png");

  // 제목을 아는 채 시작 신호 → 읽지 않음 · 멈춤 신호 → 읽음
  const n1 = (await titleCalls()).length;
  await ev(fakeAgentSignal({ stream: "s-s", event: "start", session: CONVS2, cli: "codex" }));
  await sleep(800);
  check("⑬ 제목을 아는 채 시작 신호 → 다시 읽지 않음", (await titleCalls()).length - n1, 0);
  await ev(fakeAgentSignal({ stream: "s-s", event: "stop", session: CONVS2, cli: "codex" }));
  await sleep(800);
  check("⑬ 멈춤 신호 → 읽음", (await titleCalls()).length - n1, 1);

  // 좁은 타일(420 — 더 좁으면 고정된 AI 칩 · "+N" 때문에 8em 을 못 지킨다 — 칩 접기 규칙은 채팅 타일과 한 벌) — 칩이 먼저 접히고 제목만 잘린다 · 호스트는 온전
  await ev(`(document.querySelector('.pane-box[data-pane="cx-s"]').style.width = '420px', 1)`);
  await sleep(900);
  const h2 = await sshHead();
  console.log("info ⑬ 좁은 머리줄:", JSON.stringify(h2), await ev(`JSON.stringify([...document.querySelectorAll('${HEAD} [data-fit-chip]')].map((c) => c.dataset.fitChip + ':' + c.dataset.fit))`));
  check("⑬ 좁은 폭 — 제목만 말줄임 · 호스트 조각 온전히 보임 · 제목 몫 8em", [h2?.w <= 420, h2?.text, h2?.nameCut, h2?.hostCut, h2?.hostIn, (h2?.nameW ?? 0) >= Math.floor(8 * (h2?.em ?? 0)) - 1], [true, RTITLE, true, false, true, true]);
  await headShot("ssh-title-narrow.png");
  await ev(`(document.querySelector('.pane-box[data-pane="cx-s"]').style.width = '', 1)`);
  await sleep(500);

  // 제목을 끝내 모르는 대화(스텁이 null) — 턴 시작에 읽고 묶인 다시 읽기(2초 · 5초)가 끝난 뒤엔 도구 신호로 읽지 않는다
  const CONVS3 = "01a07989-25f8-7e72-99aa-0000000000d5";
  const n2 = (await titleCalls()).length;
  await ev(fakeAgentSignal({ stream: "s-s", event: "start", session: CONVS3, cli: "codex" }));
  await sleep(8500);
  const c3 = await titleCalls();
  check("⑬ 모르는 대화 — 한 번 + 묶인 다시 읽기 둘 · 모두 그 대화", [c3.length - n2, c3.slice(n2).every((a) => a[2] === CONVS3)], [3, true]);
  for (let i = 0; i < 3; i++) {
    await ev(fakeAgentSignal({ stream: "s-s", event: "tool", cli: "codex" }));
    await sleep(120);
    await ev(fakeAgentSignal({ stream: "s-s", event: "tool-done", cli: "codex" }));
    await sleep(120);
  }
  await sleep(600);
  check("⑬ 제목을 몰라도 도구 신호 ×3 → 다시 읽지 않음", (await titleCalls()).length - c3.length, 0);

  // CLI 가 끝나면 걷힌다
  await ev(fakeAgentSignal({ stream: "s-s", event: "session-end", cli: "codex" }));
  await sleep(800);
  const h3 = await sshHead();
  check("⑬ CLI 끝 → 제목 · 호스트 조각 걷힘", [h3?.lent, h3?.host, h3?.text === RTITLE, h3?.desc?.includes(RTITLE) ?? false], [false, null, false, false]);
}

await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await send("Page.reload", { ignoreCache: true });
await waitFor("!!document.querySelector('.app')", 20000);
await sleep(1200);
await ev(seedTabs);
await waitFor("window.__viewerIds['s-s'] != null", 8000);
await titleChecks();
check("console errors", errors, []);
console.log(bad === 0 ? "ALL OK" : `${bad} FAIL`);
ws.close();
process.exit(bad === 0 ? 0 : 1);
