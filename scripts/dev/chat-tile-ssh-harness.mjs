// 헤드리스 검증 — **원격 채팅 타일**(CLI 가 그 호스트에서 도는 채팅 타일 · `chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// S: 원격 프로젝트 시작 화면의 모양 메뉴(Claude · Codex 만 · agy 없음) · 열기 몸의 host · 묻는 상자 없음 · 머리줄 `제목 · 호스트` ·
// 원격 기록 읽기 · 되감기 없음 · 전환 숨김 · 접속 끊김(remote-lost) 줄 · MCP 건너뜀 알림 · 지난 대화 목록이 그 호스트를 본다 ·
// 길 끊김(원격 CLI 는 돈다) 띠 · [다시 연결] · 입력 잠금 · 다시 붙으면 띠가 걷힌다 · 원격에 CLI 없음은 문구 한 줄.
//
//   node scripts/dev/run-harness.mjs chat-tile-ssh-harness.mjs <outdir> --size 1280x860
import {
  errors, ev, evj, sleep, shot, waitFor, clickAt, rightClickAt, key, check, importApp, W, CONV, bootPage, callsOf, callCount, emit, L,
  chatSpec, setLabel, done, send, clearField, STOP
} from "./chat-tile-kit.mjs";
import { checkIconPair } from "./icon-pair-checks.mjs";

setLabel("main");
await bootPage({ remote: false, width: 1280, height: 860, agy: true });
errors.length = 0;

const HOST = "dev-01";
const FOLDER = "/srv/api";
const TITLE = "원격 API 의 헬스 체크 시간 초과 추적";
// 이 판이 스텁 앞에 끼우는 둘 — 원격 기록(서버가 이 타일의 원격 접속으로 읽는다) · agy 를 원격 가능으로(채팅 모양만 빠지는지 보려고)
await ev(`(() => { const inner = window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke = (cmd, args, opts) => {
    if (cmd === 'chat_tile_transcript_remote') { window.__calls.push([cmd, args]); return Promise.resolve(window.__remoteTx ?? null); }
    if (cmd === 'chat_tile_connect') { window.__calls.push([cmd, args]); return Promise.resolve({ remote: { host: ${JSON.stringify(HOST)}, link: true, detached: false } }); }
    if (cmd === 'list_ai_clis') return inner(cmd, args, opts).then((rows) => rows.map((r) => ({ ...r, remote: true })));
    return inner(cmd, args, opts); };
  return 1; })()`);
await ev(`(async () => { await (await ${importApp("app/panes.svelte.ts")}).refreshKnownAiClis(); return 1; })()`);
// 서버 스냅숏 — 그 호스트에 붙은 원격 항목
await ev(`(window.__ctSnap = { cwd: ${JSON.stringify(FOLDER)}, remote: { host: ${JSON.stringify(HOST)}, link: true } }, 1)`);

const PL = importApp("app/project-list.svelte.ts");
const PRJ = importApp("app/projects.svelte.ts");
const PS = `[...document.querySelectorAll('[data-project-start]')].find(e => e.getClientRects().length > 0)`;
const formMenu = () =>
  evj(`(() => { const m = document.querySelector('[data-start-form-menu]'); if (!m) return 'null';
    return JSON.stringify({ ai: m.dataset.startFormMenu, rows: [...m.querySelectorAll('[role="menuitem"]')].map((b) => b.dataset.launchForm) }); })()`);
const dialogUp = () => ev(`!!document.querySelector('[data-confirm-dialog]')`);

// ═══ S1. 원격 프로젝트 시작 화면 — Claude · Codex 는 채팅 모양도 · agy 는 터미널만 ═══════════════════════════════
await ev(`(async () => { const l = await ${PL}; l.putProjectLocal({ id: 'RP1', name: 'api', host: ${JSON.stringify(HOST)}, path: ${JSON.stringify(FOLDER)}, shell: null, command: '', tmux: false });
  const m = await ${PRJ}; await m.openProjectInNewTab(l.projects().find((p) => p.id === 'RP1')); return 1; })()`);
await waitFor(`!!(${PS})?.querySelector('[data-start-action="claude"]')`, 8000);
await sleep(600);
const acts = await evj(`JSON.stringify([...(${PS})?.querySelectorAll('[data-start-action]') ?? []].map((b) => b.dataset.startAction))`);
check("S1 원격 시작 화면 — 셸 · Claude · Codex · Antigravity 단추", acts, ["shell", "claude", "codex", "agy"]);
const menus = {};
for (const ai of ["claude", "codex", "agy"]) {
  await rightClickAt(`(${PS})?.querySelector('[data-start-action="${ai}"]')`);
  await sleep(300);
  menus[ai] = (await formMenu())?.rows ?? null;
  if (menus[ai]) await key("Escape");
  await sleep(200);
}
check("S1 모양 메뉴 — Claude · Codex 는 터미널 · 채팅 · agy 는 메뉴 없음(원격에 서지 않는다)", menus, { claude: ["terminal", "chat"], codex: ["terminal", "chat"], agy: null });
await shot("s1-remote-start.png");

// S2 [채팅으로 열기] — 묻는 상자 없이 그 자리에 원격 채팅 타일 · 열기 몸에 host
let from = await callCount();
await rightClickAt(`(${PS})?.querySelector('[data-start-action="claude"]')`);
await waitFor(`!!document.querySelector('[data-start-form-menu] [data-launch-form="chat"]')`, 3000);
await clickAt(`document.querySelector('[data-start-form-menu] [data-launch-form="chat"]')`);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
await sleep(800);
const opened = await callsOf("chat_tile_open", from);
const sp = await chatSpec();
check("S2 묻는 상자(에이전트 활성화) 없음", await dialogUp(), false);
check("S2 chat_tile_open — host · 빠른 접속 아님 · 첫 시도의 관문 답은 비었다 · fresh(프로젝트 폴더)",
  opened.map((a) => [a.cli, a.host, a.adhoc, a.ssh ? a.ssh.hostKeyDecision : "none", a.ssh ? a.ssh.password : "none", a.mode]),
  [["claude", HOST, null, null, null, { kind: "fresh", cwd: FOLDER }]]);
check("S2 잎 명세 — host · 폴더 = 그 호스트의 경로", [sp?.chat?.cli, sp?.chat?.host, sp?.chat?.cwd], ["claude", { alias: HOST }, FOLDER]);
const PANE = sp?.id;
const CHATID = sp?.chat?.chatId;

// ═══ S3. 머리줄 — 대화 제목 · 호스트(SSH AI 타일의 A안) · 기록은 원격으로 읽는다 ═══════════════════════════════
await ev(`(window.__remoteTx = { items: [{ role: 'user', text: '헬스 체크가 왜 늦지?', truncated: false, images: 0, tool: null, at: Date.now(), anchor: 'u-1' },
  { role: 'assistant', text: '타임아웃 설정을 봅니다', truncated: false, images: 0, tool: null, at: Date.now() }], cursor: null, title: ${JSON.stringify(TITLE)} }, 1)`);
from = await callCount();
await emit({ t: "ready", cli: "claude", version: "2.1.300", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: CONV }, CHATID);
await emit({ t: "rewindCaps", files: true, conversation: true }, CHATID);
await emit({ t: "turnStarted", turn: "s3" }, CHATID);
await emit({ t: "turnEnded", turn: "s3", outcome: "ok", message: null }, CHATID);
await waitFor(`!!document.querySelector('.pane-box[data-pane="${PANE}"] > [data-pane-head] .pane-name.lent')`, 6000);
await sleep(600);
const head = await evj(`(() => { const h = document.querySelector('.pane-box[data-pane="${PANE}"] > [data-pane-head]'); const n = h?.querySelector('.pane-name');
  return JSON.stringify({ name: n ? [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim() : null, host: h?.querySelector('.lent-host')?.textContent.trim() ?? null }); })()`);
check("S3 머리줄 — 제목 · 호스트", head, { name: TITLE, host: `· ${HOST}` });
const tx = await callsOf("chat_tile_transcript_remote", from);
const localTx = (await callsOf("agent_conversation_transcript", from)).length;
check("S3 기록 — chat_tile_transcript_remote(채팅 id 만) · 이 PC 기록 읽기 없음",
  [tx.length > 0, tx.every((a) => a.chat === CHATID && Object.keys(a).sort().join() === "before,chat,limit"), localTx], [true, true, 0]);
check("S3 기록 본문이 선다", await waitFor(`[...document.querySelectorAll('${L} [data-chat-tile-face] *')].some((e) => e.textContent.trim() === '타임아웃 설정을 봅니다')`, 4000), true);
const names = await evj(`(async () => { const ti = await ${importApp("app/titles.svelte.ts")}; const w = await ${W}; const tab = w.tabOfPane(${JSON.stringify(PANE)});
  const stack = [tab.root]; let pane = null; while (stack.length) { const x = stack.pop(); if (x.type === 'leaf') { if (x.pane.id === ${JSON.stringify(PANE)}) pane = x.pane; } else stack.push(x.a, x.b); }
  return JSON.stringify(ti.displayName(pane)); })()`);
check("S3 타일 이름 — CLI · 호스트(SSH AI 타일과 같다)", names, `Claude Code · ${HOST}`);
await shot("s3-remote-head.png");
await checkIconPair({ ev, send, sleep, check, sel: `.pane-box[data-pane="${PANE}"] > [data-pane-head]`, label: "S3 머리줄", shot: (n) => shot(`s3-pair-${n}.png`) });

// S4 되감기 · 전환 — 원격도 로컬과 같다(되감기는 원격 기록 기준 · 전환은 원격 터미널 AI 타일로)
check("S4 되감기 단추 — 원격에서도 사람 메시지마다", await ev(`document.querySelectorAll('${L} [data-chat-tile-rewind]').length`), 1);
const sw = await ev(`(async () => { const s = await ${importApp("app/tile-switch.svelte.ts")}; const w = await ${W}; const tab = w.tabOfPane(${JSON.stringify(PANE)});
  const stack = [tab.root]; let pane = null; while (stack.length) { const x = stack.pop(); if (x.type === 'leaf') { if (x.pane.id === ${JSON.stringify(PANE)}) pane = x.pane; } else stack.push(x.a, x.b); }
  return s.tileSwitchOf(pane); })()`);
check("S4 터미널 ⇄ 채팅 전환 — 쉬는 원격 채팅 타일은 열림", sw, "ok");

// ═══ S5. 알림 · 끊김 — 이미 있는 알림 줄 · 끝 줄로 ════════════════════════════════════════════════════════════
await emit({ t: "notice", code: "mcp-remote-skip", detail: null }, CHATID);
check("S5 외부 MCP 건너뜀 알림", await waitFor(`document.querySelector('${L} [data-chat-tile-notice="mcp-remote-skip"]')?.textContent.includes('외부 MCP') === true`, 4000), true);
await emit({ t: "notice", code: "mcp-remote-forward", detail: null }, CHATID);
check("S5 포워딩 막힘 알림 — Aynx 세션 도구 없이", await waitFor(`document.querySelector('${L} [data-chat-tile-notice="mcp-remote-forward"]')?.textContent.includes('Aynx 세션 도구 없이') === true`, 4000), true);
const errText = await ev(`(async () => (await ${importApp("chat-tile/chat-tile-text.ts")}).chatTileErrorText(new Error('[remote-disconnected] the connection to the remote host is down')))()`);
check("S5 서버 거절 [remote-disconnected] → 문구", errText, "호스트 연결이 끊겼습니다");
await emit({ t: "exited", code: null, reason: "remote-lost" }, CHATID);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-exited="remote-lost"]')`, 4000);
const lost = await evj(`(() => { const e = document.querySelector('${L} [data-chat-tile-exited="remote-lost"]'); return e ? JSON.stringify({ text: e.textContent.trim(), err: e.classList.contains('err') }) : 'null'; })()`);
check("S5 접속 끊김(remote-lost) — 끝 줄 · 오류 색", lost, { text: "호스트 연결이 끊겨 CLI가 끝났습니다", err: true });
await shot("s5-remote-lost.png");

// S6 지난 대화 목록 — 원격 채팅 타일에서 열면 그 호스트의 목록
const fc = importApp("app/folder-conversations.svelte.ts");
await ev(`(async () => { const w = await ${W}; const tab = w.tabOfPane(${JSON.stringify(PANE)}); (await ${fc}).openFolderConversations({ tabId: tab.id, paneId: ${JSON.stringify(PANE)} }); return 1; })()`);
await waitFor(`!!document.querySelector('[data-folder-convos]')`, 4000);
check("S6 지난 대화 목록 — 기준 = 그 호스트 · 그 폴더", await evj(`(() => { const p = document.querySelector('[data-folder-convos]'); return JSON.stringify(p ? [p.dataset.remote ?? null, p.dataset.source ?? null] : null); })()`), [HOST, "tile"]);
await ev(`(async () => (await ${fc}).closeFolderConversations())()`);
await sleep(300);

// ═══ S7. 길 끊김 — 원격 CLI 는 돈다: 띠 · [다시 연결] · 입력 잠금 → 다시 붙으면 띠가 걷힌다 ════════════════════════════
const LOCKED = "연결되면 보낼 수 있습니다";
const bandNow = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-detached]'); const f = document.querySelector('${L} [data-flip-input]');
    return JSON.stringify({ text: b?.querySelector('.grow')?.textContent.trim() ?? null, btn: b?.querySelector('[data-chat-tile-reconnect]')?.textContent.trim() ?? null,
      ph: f?.getAttribute('placeholder') ?? null, line: !!document.querySelector('${L} [data-flip-gate="line"]'), stop: !!document.querySelector('${STOP}'),
      note: !!document.querySelector('${L} [data-chat-tile-notice^="remote-"]') }); })()`);
await emit({ t: "turnStarted", turn: "s7" }, CHATID);
await emit({ t: "notice", code: "remote-detached", detail: null }, CHATID);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-detached]')`, 4000);
await sleep(300);
check("S7 끊김 띠 · [다시 연결] · 입력 칸 자리 글 · 게이트 줄 · 중지 단추 · 대화의 알림 줄 없음", await bandNow(),
  { text: `${HOST} 연결이 끊겼습니다. 원격에서 계속 실행 중입니다.`, btn: "다시 연결", ph: LOCKED, line: false, stop: false, note: false });
let f7 = await callCount();
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "끊긴 동안" });
await key("Enter");
await sleep(400);
check("S7 잠긴 입력 칸 — Enter 가 보내지 않는다", (await callsOf("chat_tile_send", f7)).length, 0);
await clearField();
await shot("s7-remote-detached.png");
f7 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-reconnect]')`);
await waitFor(`!document.querySelector('${L} [data-chat-tile-detached]')`, 4000);
check("S7 [다시 연결] → chat_tile_connect(채팅 id · 첫 시도의 관문 답은 비었다) · 띠가 걷힌다",
  (await callsOf("chat_tile_connect", f7)).map((a) => [a.chat, a.ssh ? a.ssh.hostKeyDecision : "none", a.ssh ? a.ssh.password : "none"]), [[CHATID, null, null]]);
check("S7 다시 붙은 뒤 입력 칸 — 잠금 풀림", await ev(`document.querySelector('${L} [data-flip-input]')?.getAttribute('placeholder') !== ${JSON.stringify(LOCKED)}`), true);
// 다른 창이 다시 붙인 경우 — 알림 사건만으로 띠가 걷힌다
await emit({ t: "notice", code: "remote-detached", detail: null }, CHATID);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-detached]')`, 4000);
await emit({ t: "notice", code: "remote-attached", detail: null }, CHATID);
check("S7 remote-attached 알림 → 띠가 걷힌다", await waitFor(`!document.querySelector('${L} [data-chat-tile-detached]')`, 4000), true);
await emit({ t: "turnEnded", turn: "s7", outcome: "ok", message: null }, CHATID);

// ═══ S8. 원격에 CLI 없음 — 영어 두 줄 대신 문구 한 줄(까닭 낱말 `remote-cli-missing`) ══════════════════════════════
const exitedN = await ev(`document.querySelectorAll('${L} [data-chat-tile-exited]').length`);
await emit({ t: "exited", code: 127, reason: "remote-cli-missing" }, CHATID);
await ev(`(window.__ctSendFail = '[remote-cli-missing] claude is not installed on the remote host', 1)`);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "안녕" });
await key("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-error]')`, 3000);
await sleep(300);
const miss = await evj(`JSON.stringify({ band: document.querySelector('${L} [data-chat-tile-error] .grow')?.textContent.trim() ?? null,
  exited: document.querySelectorAll('${L} [data-chat-tile-exited]').length - ${exitedN}, en: /not installed|exited before/.test(document.querySelector('${L}')?.textContent ?? '') })`);
check("S8 CLI 없음 — 띠 한 줄(현지 문구) · 끝 줄 없음 · 영어 글 없음", miss, { band: "이 호스트에 claude가 없습니다.", exited: 0, en: false });
await shot("s8-remote-cli-missing.png");
await ev(`(window.__ctSendFail = null, 1)`);

check("S 예외 0", errors.slice(), []);
done();
