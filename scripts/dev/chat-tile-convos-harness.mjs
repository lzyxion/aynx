// 헤드리스 검증 — **채팅 모양 AI 타일 · 지난 대화**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// O(지난 대화): ⋯ "대화 ▸ 이 폴더의 지난 대화"(눌러 콘솔 오류 0) · 입력 칸의 Ctrl+Shift+Y · 목록 폴더 = 타일 폴더(""= 홈) · [채팅] · [터미널] 은 그 타일 옆 · 원격 창.
//
//   node scripts/dev/run-harness.mjs chat-tile-convos-harness.mjs <outdir> --size 1280x860
import {
  errors, ev, evj, sleep, shot, waitFor, key, clickAt, check, importApp, W, bootPage, callsOf, callCount, emit, L, markFrame, frameKept,
  pushMirror, MIRROR_PANE, press, FIELD, setField, fieldState, openCT, CMODE, headOf, setLabel, setSubGen, done
} from "./chat-tile-kit.mjs";

// ═══ O. 채팅 타일의 "대화 ▸ 이 폴더의 지난 대화" — ⋯ 메뉴 · 단축키 · 목록의 폴더 = 그 타일 폴더 · 여는 자리 ═══════════════
setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const FCV = importApp("app/folder-conversations.svelte.ts");
const OID = (i) => `2b4e28ba-2fa1-41d2-883f-${String(i).padStart(12, "0")}`;
const oConv = (i, cwd, title, ago) => ({ agent: "claude", id: OID(i), cwd, branch: null, title, titleSource: "ai", startedAt: Date.now() - ago - 3600_000, updatedAt: Date.now() - ago, model: null, forkedFrom: null, cwdExists: true });
const O_LIST = [oConv(1, "C:/src/proj", "Here one", 3600_000), oConv(2, "C:/src/proj", "Here two", 7200_000), oConv(3, "C:/elsewhere", "Elsewhere", 1800_000), oConv(4, "C:/Users/h", "Home one", 900_000)];
await ev(`(window.__convOthers = ${JSON.stringify(O_LIST)}, 1)`);
const os = await openCT("claude", { cli: "claude", permMode: null, cliMode: CMODE });
let OP = os.id, OTAB = os.tab;
const O_HEAD = (paneId) => `document.querySelector('.pane-box[data-pane="${paneId}"] > [data-pane-head]')`;
const switchButton = (id) => `${O_HEAD(id)}?.querySelector('[data-flip-toggle]')`;
const switchTip = (id) => evj(`(() => { const b = ${switchButton(id)}; return JSON.stringify(b ? [b.getAttribute('aria-disabled'), b.title] : null); })()`);
check("새 채팅 전환 단추에 대화가 없는 까닭", await switchTip(OP), ["true", "아직 이어 갈 대화가 없습니다"]);
const picker = () => evj(`(async () => { const m = await ${FCV}; const p = document.querySelector('[data-folder-convos]'); if (!p) return 'null';
  return JSON.stringify({ anchor: m.folderConversationsAnchor()?.paneId ?? null, source: p.dataset.source, scope: p.dataset.scope, where: p.querySelector('[data-fc-where]')?.getAttribute('title') ?? p.querySelector('[data-fc-where]')?.dataset.tip ?? null,
    rows: [...p.querySelectorAll('[data-fc-row]')].map((r) => r.dataset.fcRow) }); })()`);
const tabPanes = () => evj(`(async () => { const t = await ${W}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(OTAB)}); if (!tab) return 'null'; const out = []; const st = [tab.root];
  while (st.length) { const x = st.pop(); if (x.type === 'leaf') out.push({ id: x.pane.id, kind: x.pane.kind, conv: x.pane.chat?.conv ?? null, autorun: x.pane.autorun ?? null, cwd: x.pane.cwd ?? x.pane.chat?.cwd ?? null }); else st.push(x.a, x.b); }
  return JSON.stringify({ panes: out, focus: t.paneOf(tab) }); })()`);
/** ⋯ → 대화 ▸ → 이 폴더의 지난 대화 — 진짜 마우스로 */
const menuToConvos = async (paneId, shotName) => {
  // 새 타일이 막 선 직후에는 첫 누름이 빗나갈 수 있다 — 메뉴가 없을 때만 한 번 더
  for (let i = 0; i < 2 && !(await ev(`!!document.querySelector('.tilemenu')`)); i++) {
    await clickAt(`${O_HEAD(paneId)}?.querySelector('[data-tile-menu-btn]')`);
    await waitFor(`!!document.querySelector('.tilemenu [data-flyout="convo"]')`, 2000);
  }
  if (!(await ev(`!!document.querySelector('.tilemenu [data-flyout="convo"]')`))) return { ok: false, why: "no convo row" };
  const rows = await evj(`JSON.stringify([...document.querySelectorAll('.tilemenu > [data-flyout], .tilemenu > [data-action]')].map((b) => b.dataset.flyout ?? b.dataset.action))`);
  const FLY = `!!document.querySelector('.flyout [data-action="folder-conversations"]')`;
  await sleep(300);
  await clickAt(`document.querySelector('.tilemenu [data-flyout="convo"]')`);
  await waitFor(FLY, 3000);
  if (!(await ev(FLY))) return { ok: false, why: "no flyout", rows };
  const item = await evj(`(() => { const b = document.querySelector('.flyout [data-action="folder-conversations"]'); return JSON.stringify({ text: [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(), hint: b.querySelector('[data-menu-hint]')?.textContent.trim() ?? null, icon: !!b.querySelector('.mark svg'), all: [...document.querySelectorAll('.flyout [data-action]')].map((x) => x.dataset.action) }); })()`);
  if (shotName) await shot(shotName);
  await clickAt(`document.querySelector('.flyout [data-action="folder-conversations"]')`);
  await waitFor(`!!document.querySelector('[data-folder-convos]')`, 3000);
  await sleep(500);
  return { ok: true, rows, item, menuGone: await ev(`!document.querySelector('.tilemenu')`) };
};

// O1 ⋯ 메뉴 — 대화 묶음 · 이름 · 아이콘 · 단축키 글자 · 누르면 그 타일 폴더의 목록 · 콘솔 오류 0(runOnMenu)
let om = await menuToConvos(OP, "o1-chat-menu-convo.png");
check("O1 채팅 타일 ⋯ — 분할 · 분리 다음 '대화 ▸' · 닫기", [om.ok, om.rows?.[0], om.rows?.[1], om.rows?.at(-1)], [true, "split", "convo", "close"]);
check("O1 대화 ▸ — 이 폴더의 지난 대화 하나 · 아이콘 · Ctrl+Shift+Y", om.item, { text: "이 폴더의 지난 대화", hint: "Ctrl+Shift+Y", icon: true, all: ["folder-conversations"] });
let opk = await picker();
check("O1 누름 → 메뉴 닫힘 · 목록이 그 채팅 타일 폴더로(자리 = 그 타일 · 이 폴더 범위)", [om.menuGone, opk?.anchor, opk?.source, opk?.scope, opk?.where, opk?.rows],
  [true, OP, "tile", "here", os.chat.cwd, [OID(1), OID(2)]]);
check("O1 콘솔 오류 0", errors.slice(), []);
await shot("o1-chat-picker.png");
await key("Escape");
await sleep(300);

// O2 단축키 — 채팅 타일 입력 칸에 포커스가 있어도 같은 목록
await ev(`${FIELD}.focus()`);
await press("KeyY", 2 | 8);
await waitFor(`!!document.querySelector('[data-folder-convos]')`, 3000);
opk = await picker();
check("O2 입력 칸에서 Ctrl+Shift+Y → 같은 목록(자리 = 그 타일)", [opk?.anchor, opk?.where, opk?.rows], [OP, os.chat.cwd, [OID(1), OID(2)]]);
await press("KeyY", 2 | 8);
check("O2 같은 키로 닫힘", await waitFor(`!document.querySelector('[data-folder-convos]')`, 2000), true);

// O3 쉬는 채팅 타일에서 [채팅] → 그 자리에서 대화를 갈아 끼운다 — 타일 수 · 잎 id 그대로 · open{resume} 한 번 · 옛 항목 close · 제목 · 쓰던 글
const AS = importApp("app/agent-sessions.svelte.ts");
/** 지금 잎의 채팅 id */
const chatIdOf = (paneId) => ev(`document.querySelector('[data-pane="${paneId}"] [data-chat-tile]')?.dataset.chatTile ?? null`);
const cliOfPane = (paneId) => ev(`document.querySelector('[data-pane="${paneId}"] [data-chat-tile]')?.dataset.chatTileCli ?? null`);
/** 갈아 끼우기를 기다린다 — 옛 항목 close · 새 항목 subscribe */
const waitInPlace = async (paneId, oldChat, from) => {
  await waitFor(`(() => { const c = document.querySelector('[data-pane="${paneId}"] [data-chat-tile]')?.dataset.chatTile; return !!c && c !== ${JSON.stringify(oldChat)}
    && window.__calls.slice(${from}).some(([k, a]) => k === 'chat_tile_close' && a.chat === ${JSON.stringify(oldChat)})
    && window.__calls.slice(${from}).some(([k, a]) => k === 'chat_tile_subscribe' && a.chat === c); })()`, 6000);
  await sleep(500);
};
const closeOthers = async () => {
  await ev(`(async () => { const t = await ${W}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(OTAB)}); const st = [tab.root]; const ids = [];
    while (st.length) { const x = st.pop(); if (x.type === 'leaf') { if (x.pane.id !== ${JSON.stringify(OP)}) ids.push(x.pane.id); } else st.push(x.a, x.b); }
    for (const id of ids) t.closePaneIn(tab.id, id); return 1; })()`);
  await sleep(600);
};
const toastText = () => ev(`[...document.querySelectorAll('.toasts .toast')].map((x) => x.textContent.trim()).join(' | ')`);
const dismissToasts = async () => {
  await ev(`([...document.querySelectorAll('.toasts .toast .x')].forEach((b) => b.click()), 1)`);
  await waitFor(`!document.querySelector('.toasts .toast')`, 3000);
};

/** 줄 단추는 고른 줄(호버 · 선택)에만 보인다 — 줄을 먼저 고르고 누른다 */
const pickConvo = async (id, act) => {
  await ev(`document.querySelector('[data-fc-row="${id}"] .main')?.click()`);
  await sleep(300);
  await clickAt(`document.querySelector('[data-fc-row="${id}"] [data-act="${act}"]')`);
};

await ev(`(window.__ctRoute = true, 1)`);
let oc0 = await callCount();
let ocChat = await chatIdOf(OP);
await setField("쓰던 글");
await markFrame();
await menuToConvos(OP);
const footKeys = () => ev(`document.querySelector('[data-folder-convos]')?.textContent.includes('이 자리에서 이어서') ? 'inPlace' : document.querySelector('[data-folder-convos]')?.textContent.includes('옆에서 이어서') ? 'beside' : null`);
check("O3 바닥 줄 Enter = 이 자리에서 이어서(쉬는 채팅 타일)", await footKeys(), "inPlace");
await shot("o3-before-pick.png");
await pickConvo(OID(1), "resume-chat");
await waitInPlace(OP, ocChat, oc0);
let otp = await tabPanes();
check("O3 쉬는 채팅 타일 [채팅] → 그 자리 — 타일 수 1 · 같은 잎 id · conv · 포커스 · 틀 · 머리줄 DOM 그대로",
  [otp?.panes.length, otp?.panes[0]?.id === OP, otp?.panes[0]?.kind, otp?.panes[0]?.conv, otp?.focus === OP, ...(await frameKept())], [1, true, "chat", OID(1), true, true, true]);
check("O3 서버 — open{resume · conv} 한 번 · 옛 항목 close · 새 항목은 send 없음",
  [(await callsOf("chat_tile_open", oc0)).map((a) => [a.cli, a.mode]), (await callsOf("chat_tile_close", oc0)).map((a) => a.chat === ocChat), (await callsOf("chat_tile_send", oc0)).length],
  [[["claude", { kind: "resume", conv: OID(1) }]], [true], 0]);
check("O3 머리줄 이름 = 새 대화 제목 · CLI Claude · 쓰던 글 · 입력 칸 포커스", [await headOf(OP), await cliOfPane(OP), ...(await fieldState().then((f) => [f.value, f.focus]))], ["Here one", "claude", "쓰던 글", true]);
check("O3 연결 — 그 타일이 새 대화를 쥔다", await evj(`(async () => JSON.stringify((await ${AS}).linkedTile('claude', ${JSON.stringify(OID(1))})?.paneId ?? null))()`), OP);
await shot("o3-after-pick.png");

// O3b 지금 타일이 연 대화를 다시 고름 → [타일로 가기] · 아무것도 다시 세우지 않음
oc0 = await callCount();
ocChat = await chatIdOf(OP);
await menuToConvos(OP);
await pickConvo(OID(1), "goto");
await sleep(800);
otp = await tabPanes();
check("O3b 이미 이 타일의 대화 → 그 타일로 · open · close · launch 없음 · 잎 그대로",
  [otp?.panes.length, await chatIdOf(OP) === ocChat, (await callsOf("chat_tile_open", oc0)).length, (await callsOf("chat_tile_close", oc0)).length, (await callsOf("agent_session_launch_spec", oc0)).length],
  [1, true, 0, 0, 0]);

// O3c 다른 CLI 의 대화 → 그 타일이 Codex 대화가 된다
const xConv = (i, title, ago) => ({ ...oConv(i, "C:/src/proj", title, ago), agent: "codex" });
await ev(`(window.__convOthers = ${JSON.stringify([...O_LIST, xConv(5, "Codex one", 600_000), oConv(6, "C:/src/proj", "Busy turn", 500_000), oConv(7, "C:/src/proj", "Busy bg", 400_000), oConv(8, "C:/src/proj", "Refused", 300_000)])}, window.__ctSnap = { cli: 'codex' }, 1)`);
oc0 = await callCount();
ocChat = await chatIdOf(OP);
await setField("코덱스로 가져갈 글");
await menuToConvos(OP);
await pickConvo(OID(5), "resume-chat");
await waitInPlace(OP, ocChat, oc0);
otp = await tabPanes();
check("O3c Claude 타일에서 Codex 대화 → 같은 잎 · CLI codex · open{codex · resume} · 옛 항목 close · 제목 · 쓰던 글",
  [otp?.panes.length, otp?.panes[0]?.id === OP, otp?.panes[0]?.conv, await cliOfPane(OP), (await callsOf("chat_tile_open", oc0)).map((a) => [a.cli, a.mode?.conv]),
    (await callsOf("chat_tile_close", oc0)).map((a) => a.chat === ocChat), await headOf(OP), (await fieldState()).value],
  [1, true, OID(5), "codex", [["codex", OID(5)]], [true], "Codex one", "코덱스로 가져갈 글"]);
check("O3c 옛 대화(OID1)는 풀림 · 새 대화가 열림", await evj(`(async () => { const m = await ${AS}; return JSON.stringify([m.linkedTile('claude', ${JSON.stringify(OID(1))}), m.linkedTile('codex', ${JSON.stringify(OID(5))})?.paneId ?? null]); })()`), [null, OP]);
await shot("o3c-codex-in-place.png");
await setField("");
await ev(`(window.__ctSnap = ${JSON.stringify({ cli: "claude", permMode: null, cliMode: CMODE })}, 1)`);
check("O3 콘솔 오류 0", errors.slice(), []);

// O7 바쁨 — 턴이 도는 중 → 옆에 새 타일(도는 일을 죽이지 않는다)
let curChat = await chatIdOf(OP);
await emit({ t: "turnStarted", turn: "o7" }, curChat);
await sleep(400);
check("도는 턴의 전환 단추에 일하는 중인 까닭", await switchTip(OP), ["true", "일하는 중에는 전환할 수 없습니다"]);
oc0 = await callCount();
await menuToConvos(OP);
check("O7 바닥 줄 Enter = 옆에서 이어서(턴 중)", await footKeys(), "beside");
await pickConvo(OID(6), "resume-chat");
await sleep(1500);
otp = await tabPanes();
let oBeside = otp?.panes.find((p) => p.id !== OP);
check("O7 턴 중 [채팅] → 옆에 새 채팅 타일 · 원래 잎 그대로(close 없음)",
  [otp?.panes.length, oBeside?.kind, oBeside?.conv, await chatIdOf(OP) === curChat, (await callsOf("chat_tile_close", oc0)).length, otp?.focus === oBeside?.id], [2, "chat", OID(6), true, 0, true]);
await emit({ t: "turnEnded", turn: "o7", outcome: "ok", message: null }, curChat);
await closeOthers();

// O8 바쁨 — 권한 카드 대기 → [터미널] 도 옆에
await emit({ t: "permission", requestId: "o8", kind: "command", title: "Bash", detail: "ls", toolName: "Bash" }, curChat);
await sleep(400);
oc0 = await callCount();
await menuToConvos(OP);
await pickConvo(OID(7), "resume");
await sleep(1500);
otp = await tabPanes();
oBeside = otp?.panes.find((p) => p.id !== OP);
check("O8 카드 대기 중 [터미널] → 옆에 셸 타일 · 원래 잎 그대로", [otp?.panes.length, oBeside?.kind, oBeside?.autorun?.includes(OID(7)) ?? false, await chatIdOf(OP) === curChat, (await callsOf("chat_tile_close", oc0)).length],
  [2, "local", true, true, 0]);
await emit({ t: "permissionResolved", requestId: "o8", decision: "deny", by: "human" }, curChat);
await closeOthers();

// O9 바쁨 — 살아 있는 백그라운드 에이전트 → 옆에 / 셸만 남으면 쉼 → 그 자리
await emit({ t: "backgroundTasks", tasks: [{ id: "oa1", kind: "agent", description: "sub", startedAt: Date.now() }] }, curChat);
await sleep(400);
oc0 = await callCount();
await menuToConvos(OP);
await pickConvo(OID(7), "resume-chat");
await sleep(1500);
otp = await tabPanes();
oBeside = otp?.panes.find((p) => p.id !== OP);
check("O9 백그라운드 에이전트 중 [채팅] → 옆에 · 원래 잎 그대로", [otp?.panes.length, oBeside?.kind, oBeside?.conv, await chatIdOf(OP) === curChat], [2, "chat", OID(7), true]);
await closeOthers();
await emit({ t: "backgroundTasks", tasks: [{ id: "os1", kind: "shell", description: "dev", startedAt: Date.now() }] }, curChat);
await sleep(400);
oc0 = await callCount();
await menuToConvos(OP);
await pickConvo(OID(7), "resume-chat");
await waitInPlace(OP, curChat, oc0);
otp = await tabPanes();
check("O9 셸만 남음 = 쉼 → 그 자리(타일 수 1 · conv · CLI claude)", [otp?.panes.length, otp?.panes[0]?.id === OP, otp?.panes[0]?.conv, await cliOfPane(OP)], [1, true, OID(7), "claude"]);
check("O7 · O8 · O9 콘솔 오류 0", errors.slice(), []);

// O10 서버가 거절 → 타일 그대로 · 알림
await dismissToasts();
await ev(`(window.__ctOpenFail = '[conversation-elsewhere] that conversation is open elsewhere', 1)`);
curChat = await chatIdOf(OP);
oc0 = await callCount();
await menuToConvos(OP);
await pickConvo(OID(8), "resume-chat");
await sleep(1200);
otp = await tabPanes();
check("O10 open 거절 → 타일 수 1 · 잎 · conv 그대로 · close 없음 · 알림", [otp?.panes.length, await chatIdOf(OP) === curChat, otp?.panes[0]?.conv, (await callsOf("chat_tile_close", oc0)).length, (await toastText()) !== ""],
  [1, true, OID(7), 0, true]);
check("O10 콘솔 오류 0", errors.slice(), []);
await ev(`(window.__ctOpenFail = null, 1)`);
await dismissToasts();

// O11 목록 → 기록 보기 시트 → [채팅] 도 같은 규칙(그 자리)
oc0 = await callCount();
await menuToConvos(OP);
await ev(`document.querySelector('[data-fc-row="${OID(8)}"] .main').click()`);
await sleep(300);
await press("Enter", 2);
await waitFor(`!!document.querySelector('[data-convo-viewer] [data-act="resume-chat"]')`, 4000);
await clickAt(`document.querySelector('[data-convo-viewer] [data-act="resume-chat"]')`);
await waitInPlace(OP, curChat, oc0);
otp = await tabPanes();
check("O11 기록 보기 [채팅] → 그 자리(타일 수 1 · 같은 잎 · conv · 옛 항목 close)", [otp?.panes.length, otp?.panes[0]?.id === OP, otp?.panes[0]?.conv, (await callsOf("chat_tile_close", oc0)).map((a) => a.chat === curChat)],
  [1, true, OID(8), [true]]);
check("O11 콘솔 오류 0", errors.slice(), []);

// O4 [터미널] → 그 채팅 타일 자리에 셸 타일(타일 수 그대로 · 옛 채팅 항목 close)
curChat = await chatIdOf(OP);
oc0 = await callCount();
await menuToConvos(OP);
await pickConvo(OID(2), "resume");
await sleep(1500);
otp = await tabPanes();
const oTerm = otp?.panes.find((p) => p.kind === "local");
check("O4 터미널로 열기 → launch_spec{resume} · 그 자리 셸 타일(타일 수 1 · 재개 한 줄) · 포커스 · 옛 채팅 항목 close",
  [(await callsOf("agent_session_launch_spec", oc0)).map((a) => a.id + ":" + a.mode), otp?.panes.length, oTerm?.autorun?.includes(OID(2)) ?? false, otp?.focus === oTerm?.id,
    (await callsOf("chat_tile_close", oc0)).map((a) => a.chat === curChat)],
  [[`${OID(2)}:resume`], 1, true, true, [true]]);
check("O4 콘솔 오류 0", errors.slice(), []);

// 같은 대화를 양방향으로 전환한다. 거절 뒤에도 같은 터미널에서 다시 누를 수 있다.
const termSwitch = switchButton(oTerm.id);
await waitFor(`${termSwitch}?.getAttribute('aria-disabled') === 'false'`, 5000);
check("로컬 AI 터미널의 전환 단추", await ev(`${termSwitch}?.getAttribute('aria-label')`), "채팅으로 전환");
const sourceStream = await ev(`(async () => { const p = (await ${W}).findPaneAnywhere(${JSON.stringify(oTerm.id)}); return p.historyStreamId ?? p.id; })()`);
await ev(`(window.__ctOpenFail = '[conversation-busy] held', 1)`);
await clickAt(termSwitch);
await waitFor(`!!document.querySelector('.toasts .toast')`, 3000);
check("넘겨받기 거절 뒤 원래 터미널 유지", (await tabPanes()).panes.map((p) => [p.kind, p.id]), [["local", oTerm.id]]);
await dismissToasts();
await ev(`(window.__ctOpenFail = null, 1)`);
oc0 = await callCount();
await ev(`(() => { const b = ${termSwitch}; b.click(); b.click(); })()`);
await waitFor(`!!document.querySelector('[data-chat-tile-face]')`, 5000);
otp = await tabPanes();
const switched = otp.panes[0];
check("터미널 → 채팅은 같은 대화 한 잎", otp.panes.map((p) => [p.kind, p.conv]), [["chat", OID(2)]]);
check("두 번 눌러도 넘겨받기 한 번", (await callsOf("chat_tile_open", oc0)).filter((a) => a.mode.handoffStream).map((a) => a.mode),
  [{ kind: "resume", conv: OID(2), handoffStream: sourceStream }]);
const chatSwitch = switchButton(switched.id);
check("채팅 타일의 전환 단추", await ev(`${chatSwitch}?.getAttribute('aria-label')`), "터미널로 전환");
ocChat = await chatIdOf(switched.id);
oc0 = await callCount();
await ev(`(window.__ctHoldClose = ${JSON.stringify(ocChat)}, 1)`);
await clickAt(chatSwitch);
check("채팅 닫기 응답을 기다리는 동안 셸 열기 없음", [
  await waitFor(`typeof window.__ctFinishClose === 'function'`, 5000),
  (await callsOf("open_local_session", oc0)).length,
  (await callsOf("chat_tile_close", oc0)).length,
], [true, 0, 1]);
await ev(`(window.__ctHoldClose = null, window.__ctFinishClose(), 1)`);
check("닫기 응답 뒤 셸이 선다", await waitFor(`window.__calls.slice(${oc0}).some(([cmd]) => cmd === 'open_local_session')`, 5000), true);
otp = await tabPanes();
check("채팅 → 터미널은 같은 대화 한 잎 · 고정 재개 명령", [otp.panes.length, otp.panes[0].kind, otp.panes[0].autorun, (await callsOf("agent_session_launch_spec", oc0)).map((a) => [a.id, a.mode])],
  [1, "local", "claude --resume " + OID(2), [[OID(2), "resume"]]]);

// O5 폴더 "" = 홈 — 목록의 폴더 = 홈(머리줄 폴더 칩과 같은 판정) · 채팅 타일을 새로 연다
await ev(`(window.__convOthers = ${JSON.stringify(O_LIST)}, 1)`);
const os2 = await openCT("claude", { cli: "claude", permMode: null, cliMode: CMODE });
OP = os2.id;
OTAB = os2.tab;
await ev(`(async () => { const t = await ${W}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(OTAB)}); const st = [tab.root];
  while (st.length) { const x = st.pop(); if (x.type === 'leaf') { if (x.pane.id === ${JSON.stringify(OP)}) x.pane.chat.cwd = ''; } else st.push(x.a, x.b); } return 1; })()`);
await sleep(300);
await menuToConvos(OP);
opk = await picker();
check("O5 타일 폴더 \"\" → 목록 폴더 = 홈", [opk?.anchor, opk?.where, opk?.rows], [OP, "C:/Users/h", [OID(4)]]);
await key("Escape");
check("O 예외 0", errors.slice(), []);

// O6 원격 창 — 터미널 타일과 같은 규칙(줄이 선다 · 눌러도 오류 없음)
setLabel("remote-h-1");
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__convOthers = ${JSON.stringify(O_LIST)}, window.__ctSnap = { cli: 'claude', status: 'ready', cliMode: ${JSON.stringify(CMODE)} }, 1)`);
await pushMirror({ ...MIRROR_PANE, chat: { ...MIRROR_PANE.chat, cli: "claude" } });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
const ORP = await ev(`document.querySelector('${L}')?.closest('[data-pane]')?.dataset.pane ?? ''`);
check("원격 웹 창에서도 전환 단추가 보이고 대화가 없으면 비활성 안내", await switchTip(ORP), ["true", "아직 이어 갈 대화가 없습니다"]);
// 원격 창의 첫 알림(저장된 배치)이 메뉴 오른쪽 위를 덮는다 — 걷고 누른다
await ev(`([...document.querySelectorAll('.toasts .toast .x')].forEach((b) => b.click()), 1)`);
await waitFor(`!document.querySelector('.toasts .toast')`, 3000);
om = await menuToConvos(ORP, "o6-remote-menu.png");
opk = await picker();
check("O6 원격 창 — 대화 ▸ 이 폴더의 지난 대화 · 누르면 그 타일 폴더의 목록", [om.ok, om.item?.all, opk?.anchor, opk?.where, opk?.rows], [true, ["folder-conversations"], ORP, "C:/src/proj", [OID(1), OID(2)]]);
await key("Escape");
await ev(`(window.__ctSnap = null, window.__convOthers = null, 1)`);
check("O6 원격 창 예외 0", errors.slice(), []);

done();
