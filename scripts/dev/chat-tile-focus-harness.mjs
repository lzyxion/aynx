// 헤드리스 검증 — **채팅 타일 ↔ 터미널 AI 타일 Alt+화살표 포커스 이동**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// 한 탭에 채팅 타일(왼쪽) · 터미널 AI 타일(오른쪽). 터미널에서 Alt+← · 채팅에서 Alt+→ 로 오가며 앱의 포커스 타일 · 테두리 · 실제 키보드(activeElement)가
// 함께 옮겨 가는지 본다. 원격 창(거울 · 터미널은 시청자 · 크기 주인은 메인 PC) — 진짜 누름 · 거울 재방송 · TUI 출력 · 채팅 턴 중 거울이 잇따를 때 · 메인 PC 창.
//
//   node scripts/dev/run-harness.mjs chat-tile-focus-harness.mjs <outdir> --size 1280x860
import { errors, send, ev, evj, sleep, waitFor, check, emit, CHAT, CONV, bootPage, W, L, importApp, shot, setLabel, done } from "./chat-tile-kit.mjs";

const CHAT_PANE = { id: "home-1", kind: "chat", tileKey: "ck", chat: { chatId: CHAT, cli: "codex", model: "", effort: "", cwd: "C:/src/proj" } };
const TERM_PANE = { id: "home-2", kind: "local", tileKey: "lk", shell: "pwsh", historyStreamId: "s-l", autorun: "claude", injectMcpToken: true, agentLink: { agent: "claude", id: CONV } };

/** 원격 창 터미널 = 메인 PC 세션의 시청자(`probe_session` → `attach_session_viewer`) · 크기 주인은 메인 PC(데스크톱 원격 창은 붙기만으로 빼앗지 않는다) */
const viewerStub = `(() => { const inner = window.__TAURI_INTERNALS__.invoke; let next = 7;
  window.__TAURI_INTERNALS__.invoke = (cmd, args, opts) => {
    if (cmd === 'probe_session') return Promise.resolve({ state: 'attached', kind: 'local', sessionEpoch: 1, checkpoint: null });
    if (cmd === 'attach_session_viewer') { const id = next++; window.__chan[id] = { cb: args?.onData?.id, idx: 0 }; window.__viewer = id;
      return Promise.resolve({ id, kind: 'local', viewer: true, lease: { stream: args.stream, sessionEpoch: 1, leaseEpoch: 1 }, start: 0, end: 0, replayed: false,
        overrunBytes: 0, shell: 'pwsh', sizeOwner: false, ownerCols: 90, ownerRows: 24, ownerPrimary: true }); }
    if (cmd === 'ack_session' || cmd === 'detach_session_viewer') return Promise.resolve(null);
    return inner(cmd, args, opts);
  }; return 1; })()`;

/** 메인 PC 의 배치(채팅 | 터미널) · `n` 이면 명세 · 보기 칸이 바뀐 새 방송(채팅이 일하는 동안의 거울) */
const pushSplit = (focus, n = 0) =>
  ev(`(async () => {
    const s = await ${importApp("mirror/snapshot")};
    const chat = ${JSON.stringify(CHAT_PANE)}; const term = ${JSON.stringify(TERM_PANE)};
    if (${n}) { chat.chat.conv = '${CONV}'; chat.chat.model = 'm${n}'; term.lastCwd = 'C:/x/${n}'; }
    const tab = { id: 'home-tab', title: 'c${n}', tabKey: 'tk', workspaceId: 'w1',
      root: { type: 'split', dir: 'row', ratio: 0.5, a: { type: 'leaf', pane: chat }, b: { type: 'leaf', pane: term } } };
    const views = { 'home-1': { ai: 'codex', agent: ${n} % 2 ? 'working' : 'idle' }, 'home-2': { ai: 'claude', agent: 'working' } };
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs: [tab], activeTabId: 'home-tab',
      focusOf: () => '${focus}', viewOf: (p) => views[p.id] ?? null }));
  })()`);

/** 메인 PC 창 — 같은 배치를 탭으로 바로 세운다 */
const seedLocal = () =>
  ev(`(async () => {
    const t = await ${W}; const w = await ${importApp("app/workspaces.svelte.ts")};
    const tab = { id: 'tab-f', title: 'f', tabKey: 'tk', workspaceId: w.currentWorkspaceId(),
      root: { type: 'split', dir: 'row', ratio: 0.5, a: { type: 'leaf', pane: ${JSON.stringify({ ...CHAT_PANE, id: "p-chat" })} },
        b: { type: 'leaf', pane: ${JSON.stringify({ ...TERM_PANE, id: "p-term", historyStreamId: undefined })} } } };
    t.openTab(tab);
    return 1;
  })()`);

/** 앱의 포커스 타일 · 테두리 · 키보드가 든 타일 · 그 요소 */
const focusState = () =>
  evj(`(async () => { const t = await ${W}; const tab = t.activeTab();
    const a = document.activeElement;
    const what = a?.classList?.contains('xterm-helper-textarea') ? 'xterm' : a?.hasAttribute?.('data-flip-input') ? 'composer' : (a?.tagName ?? null);
    return JSON.stringify({ app: tab ? t.paneOf(tab) : null, ring: document.querySelector('.pane-box.focused')?.dataset.pane ?? null,
      dom: a?.closest?.('[data-pane]')?.dataset.pane ?? null, what }); })()`);
const at = (id, what) => ({ app: id, ring: id, dom: id, what });

/** 사람 손처럼 — Alt 를 누른 채 화살표, 화살표를 120ms 쥐었다 뗀다 */
const altArrow = async (code) => {
  const vk = code === "ArrowLeft" ? 37 : 39;
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code: "AltLeft", key: "Alt", modifiers: 1, windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18 });
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key: code, modifiers: 1, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(120);
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code, modifiers: 1, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code: "AltLeft", key: "Alt", modifiers: 0, windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18 });
  await sleep(600);
};

/** 터미널 화면 가운데를 진짜 마우스로 누른다 */
const clickTerm = async (id) => {
  const r = await evj(`(() => { const b = document.querySelector('[data-pane="${id}"] .xterm-screen').getBoundingClientRect();
    return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }); })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y, button: "none", buttons: 0 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", buttons: 1, clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x, y: r.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(500);
};

/** 터미널을 눌러 들어간 뒤 Alt+← → 채팅 · Alt+→ → 터미널 */
async function round(tag, chatId, termId) {
  await clickTerm(termId);
  check(`${tag} 터미널을 누름 — 터미널 AI 타일에 포커스`, await focusState(), at(termId, "xterm"));
  await altArrow("ArrowLeft");
  check(`${tag} Alt+← — 채팅 타일로(앱 · 테두리 · 키보드)`, await focusState(), at(chatId, "composer"));
  await altArrow("ArrowRight");
  check(`${tag} Alt+→ — 터미널 AI 타일로 되돌아감`, await focusState(), at(termId, "xterm"));
}

// ═══ A. 원격 창 ═══
setLabel("remote-h-1");
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(viewerStub);
await pushSplit("home-2");
await waitFor(`!!document.querySelector('${L} [data-flip-input]') && !!document.querySelector('[data-pane="hhome-2"] textarea.xterm-helper-textarea')`, 8000);
await sleep(600);
await round("원격", "hhome-1", "hhome-2");
await shot("focus-remote.png");

// 거울 재방송(메인 PC 포커스는 그대로 터미널) — 원격의 고름이 남는다
await clickTerm("hhome-2");
await altArrow("ArrowLeft");
for (let i = 0; i < 3; i++) {
  await pushSplit("home-2");
  await sleep(250);
}
await sleep(500);
check("원격 거울 재방송 — 원격이 고른 채팅 타일 그대로", await focusState(), at("hhome-1", "composer"));

// TUI(대체 화면 · 포커스 보고 · 괄호 붙여넣기 · kitty 키보드 · 마우스 추적)가 선 터미널
const TUI = "\x1b[?1049h\x1b[?1004h\x1b[?2004h\x1b[>1u\x1b[?1000h\x1b[?1006h\x1b[?25l\x1b[2J\x1b[H\x1b]0;✳ Claude Code\x07> Try \"refactor\"\r\n";
check("원격 TUI 출력", await ev(`window.__feed(window.__viewer, ${JSON.stringify(TUI)})`), "ok");
await sleep(400);
await round("원격 TUI", "hhome-1", "hhome-2");

// 채팅 턴 중 — 터미널 출력 · 채팅 글 · 바뀐 명세의 거울이 잇따른다
await emit({ t: "ready", cli: "codex", version: "0.80.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: CONV }, CHAT);
await emit({ t: "turnStarted", turn: "w1" }, CHAT);
let n = 1;
const snaps = setInterval(() => void pushSplit("home-2", n++), 150);
const flow = setInterval(() => {
  void ev(`window.__feed(window.__viewer, '\\x1b[2;1H working ' + Date.now() + '\\r\\n')`);
  void emit({ t: "textDelta", item: "m1", text: "글 " }, CHAT);
}, 120);
await round("원격 턴 중", "hhome-1", "hhome-2");
clearInterval(snaps);
clearInterval(flow);
check("원격 예외 0", errors, []);

// ═══ B. 메인 PC 창 ═══
setLabel("main");
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
await seedLocal();
await waitFor(`!!document.querySelector('${L} [data-flip-input]') && !!document.querySelector('[data-pane="p-term"] textarea.xterm-helper-textarea')`, 8000);
await sleep(600);
await round("메인 PC", "p-chat", "p-term");

done();
