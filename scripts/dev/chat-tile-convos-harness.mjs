// 헤드리스 검증 — **채팅 모양 AI 타일 · 지난 대화**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// O(지난 대화): ⋯ "대화 ▸ 이 폴더의 지난 대화"(눌러 콘솔 오류 0) · 입력 칸의 Ctrl+Shift+Y · 목록 폴더 = 타일 폴더(""= 홈) · [채팅] · [터미널] 은 그 타일 옆 · 원격 창.
// OA: 지난 대화 줄의 앨범 표식 넷 · 앨범 하나에 줄 하나 · 끝난 앨범 줄 [채팅] = 옆에 채팅 + 진행 칸(`oa-album-marks.png` · `oa-album-open.png`).
//
//   node scripts/dev/run-harness.mjs chat-tile-convos-harness.mjs <outdir> --size 1280x860
import {
  errors, ev, evj, sleep, shot, waitFor, key, clickAt, check, importApp, W, bootPage, callsOf, callCount, emit, L, markFrame, frameKept,
  pushMirror, MIRROR_PANE, press, FIELD, setField, fieldState, openCT, CMODE, headOf, setLabel, setSubGen, done, rightClickAt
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
// 터미널 ⇄ 채팅 전환은 머리줄 단추가 아니라 ⋯ 메뉴의 줄(`data-action="flip"`)이다
const FLIP_ROW = `document.querySelector('.tilemenu [data-action="flip"]')`;
const openTileMenu = async (id) => {
  for (let i = 0; i < 2 && !(await ev(`!!document.querySelector('.tilemenu')`)); i++) {
    await clickAt(`${O_HEAD(id)}?.querySelector('[data-tile-menu-btn]')`);
    await waitFor(`!!document.querySelector('.tilemenu')`, 2000);
  }
};
const closeTileMenu = async (id) => {
  if (await ev(`!!document.querySelector('.tilemenu')`)) await clickAt(`${O_HEAD(id)}?.querySelector('[data-tile-menu-btn]')`);
  await waitFor(`!document.querySelector('.tilemenu')`, 2000);
};
/** [막힘, 까닭 글, 줄 이름] — 줄이 없으면 null */
const switchTip = async (id) => {
  await openTileMenu(id);
  const out = await evj(`(() => { const b = ${FLIP_ROW}; return JSON.stringify(b ? [String(b.disabled), b.title, [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()] : null); })()`);
  await closeTileMenu(id);
  return out;
};
const menuFlip = async (id) => {
  await openTileMenu(id);
  await waitFor(`${FLIP_ROW}?.disabled === false`, 5000);
  await clickAt(FLIP_ROW);
};
check("머리줄에 전환 단추 없음", await ev(`!!${O_HEAD(OP)}?.querySelector('[data-flip-toggle]')`), false);
check("새 채팅의 ⋯ 전환 줄에 대화가 없는 까닭", (await switchTip(OP))?.slice(0, 2), ["true", "아직 이어 갈 대화가 없습니다"]);
// 우클릭은 쓸 수 없는 줄을 숨긴다 — ⋯ 는 흐린 줄 · 까닭 그대로
await rightClickAt(O_HEAD(OP));
await waitFor(`!!document.querySelector('.tilemenu [data-action="folder-conversations"]')`, 2000);
const rcRows = await evj(`JSON.stringify([...document.querySelectorAll('.tilemenu > [data-flyout], .tilemenu > [data-action]')].map((b) => [b.dataset.flyout ?? b.dataset.action, b.disabled === true]))`);
check("머리줄 우클릭 — 흐린 전환 줄은 숨고 흐린 줄이 하나도 없다 · 지난 대화는 그대로", [rcRows.some(([a]) => a === "flip"), rcRows.some(([, d]) => d), rcRows.some(([a]) => a === "folder-conversations")], [false, false, true]);
await shot("o0-head-rightclick.png");
await key("Escape"); await waitFor(`!document.querySelector('.tilemenu')`, 2000);
const picker = () => evj(`(async () => { const m = await ${FCV}; const p = document.querySelector('[data-folder-convos]'); if (!p) return 'null';
  return JSON.stringify({ anchor: m.folderConversationsAnchor()?.paneId ?? null, source: p.dataset.source, scope: p.dataset.scope, where: p.querySelector('[data-fc-where]')?.getAttribute('title') ?? p.querySelector('[data-fc-where]')?.dataset.tip ?? null,
    rows: [...p.querySelectorAll('[data-fc-row]')].map((r) => r.dataset.fcRow) }); })()`);
const tabPanes = () => evj(`(async () => { const t = await ${W}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(OTAB)}); if (!tab) return 'null'; const out = []; const st = [tab.root];
  while (st.length) { const x = st.pop(); if (x.type === 'leaf') out.push({ id: x.pane.id, kind: x.pane.kind, conv: x.pane.chat?.conv ?? null, autorun: x.pane.autorun ?? null, cwd: x.pane.cwd ?? x.pane.chat?.cwd ?? null }); else st.push(x.a, x.b); }
  return JSON.stringify({ panes: out, focus: t.paneOf(tab) }); })()`);
/** ⋯ → 지난 대화(묶음 없이 바로) — 진짜 마우스로 */
const menuToConvos = async (paneId, shotName) => {
  // 새 타일이 막 선 직후에는 첫 누름이 빗나갈 수 있다 — 메뉴가 없을 때만 한 번 더
  for (let i = 0; i < 2 && !(await ev(`!!document.querySelector('.tilemenu')`)); i++) {
    await clickAt(`${O_HEAD(paneId)}?.querySelector('[data-tile-menu-btn]')`);
    await waitFor(`!!document.querySelector('.tilemenu [data-action="folder-conversations"]')`, 2000);
  }
  if (!(await ev(`!!document.querySelector('.tilemenu [data-action="folder-conversations"]')`))) return { ok: false, why: "no convo row" };
  const rows = await evj(`JSON.stringify([...document.querySelectorAll('.tilemenu > [data-flyout], .tilemenu > [data-action]')].map((b) => b.dataset.flyout ?? b.dataset.action))`);
  await sleep(300);
  const item = await evj(`(() => { const b = document.querySelector('.tilemenu [data-action="folder-conversations"]'); return JSON.stringify({ text: [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(), hint: b.querySelector('[data-menu-hint]')?.textContent.trim() ?? null, icon: !!b.querySelector('.mark svg'), all: [...document.querySelectorAll('.tilemenu > [data-action]')].map((x) => x.dataset.action).filter((a) => a === 'folder-conversations' || a === 'album-handoff') }); })()`);
  if (shotName) await shot(shotName);
  await clickAt(`document.querySelector('.tilemenu [data-action="folder-conversations"]')`);
  await waitFor(`!!document.querySelector('[data-folder-convos]')`, 3000);
  await sleep(500);
  return { ok: true, rows, item, menuGone: await ev(`!document.querySelector('.tilemenu')`) };
};

// O1 ⋯ 메뉴 — 지난 대화 줄(묶음 없이) · 이름 · 아이콘 · 단축키 글자 · 누르면 그 타일 폴더의 목록 · 콘솔 오류 0(runOnMenu)
let om = await menuToConvos(OP, "o1-chat-menu-convo.png");
check("O1 채팅 타일 ⋯ — 분할 · 분리 다음 터미널 전환 · 지난 대화 · 닫기", [om.ok, om.rows?.[0], om.rows?.[1], om.rows?.[2], om.rows?.at(-1)], [true, "split", "flip", "folder-conversations", "close"]);
check("O1 지난 대화 하나 · 아이콘 · Ctrl+Shift+Y", om.item, { text: "지난 대화", hint: "Ctrl+Shift+Y", icon: true, all: ["folder-conversations"] });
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
check("도는 턴의 ⋯ 전환 줄에 일하는 중인 까닭", (await switchTip(OP))?.slice(0, 2), ["true", "일하는 중에는 전환할 수 없습니다"]);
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
await openTileMenu(oTerm.id);
await waitFor(`${FLIP_ROW}?.disabled === false`, 5000);
await closeTileMenu(oTerm.id);
check("로컬 AI 터미널의 ⋯ 전환 줄", (await switchTip(oTerm.id))?.[2], "채팅으로 전환");
const sourceStream = await ev(`(async () => { const p = (await ${W}).findPaneAnywhere(${JSON.stringify(oTerm.id)}); return p.historyStreamId ?? p.id; })()`);
await ev(`(window.__ctOpenFail = '[conversation-busy] held', 1)`);
await menuFlip(oTerm.id);
await waitFor(`!!document.querySelector('.toasts .toast')`, 3000);
check("넘겨받기 거절 뒤 원래 터미널 유지", (await tabPanes()).panes.map((p) => [p.kind, p.id]), [["local", oTerm.id]]);
await dismissToasts();
await ev(`(window.__ctOpenFail = null, 1)`);
oc0 = await callCount();
// 두 번 불러도(메뉴 · 단축키가 겹쳐도) 넘겨받기는 한 번 — 전환 함수를 곧장 두 번
await ev(`(async () => { const s = await ${importApp("app/tile-switch.svelte.ts")}; const p = (await ${W}).findPaneAnywhere(${JSON.stringify(oTerm.id)}); void s.switchTile(p); void s.switchTile(p); return 1; })()`);
await waitFor(`!!document.querySelector('[data-chat-tile-face]')`, 5000);
otp = await tabPanes();
const switched = otp.panes[0];
check("터미널 → 채팅은 같은 대화 한 잎", otp.panes.map((p) => [p.kind, p.conv]), [["chat", OID(2)]]);
check("두 번 눌러도 넘겨받기 한 번", (await callsOf("chat_tile_open", oc0)).filter((a) => a.mode.handoffStream).map((a) => a.mode),
  [{ kind: "resume", conv: OID(2), handoffStream: sourceStream }]);
check("채팅 타일의 ⋯ 전환 줄", (await switchTip(switched.id))?.[2], "터미널로 전환");
ocChat = await chatIdOf(switched.id);
oc0 = await callCount();
await ev(`(window.__ctHoldClose = ${JSON.stringify(ocChat)}, 1)`);
await menuFlip(switched.id);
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

// OA 지난 대화 줄의 앨범 표식 — 표식 넷 · 병합한 앨범은 표식 없음 · 서버 자리의 Codex 프로듀서 대화가 이 폴더 줄로 · 앨범 하나에 줄 하나 ·
// 끝난 앨범 줄 [채팅] → 그 타일 옆에 채팅 타일(앨범 구간) + 진행 칸
{
  const SERVER = "C:/Users/h/AppData/Roaming/aynx-dev/producer/pc-1";
  const pid = (i) => `0199aaaa-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const aConv = (i, agent, cwd, ago) => ({ agent, id: pid(i), cwd, branch: null, title: `Album convo ${i}`, titleSource: "prompt", startedAt: Date.now() - ago - 3600_000, updatedAt: Date.now() - ago, model: null, forkedFrom: null, cwdExists: true });
  const aRun = (runId, extra) => ({ runId, name: runId, state: "running", orphaned: false, gen: 1, createdAt: Date.now() - 7200_000, updatedAt: Date.now(), repo: "C:/src/proj", latestSeq: 1,
    taskCount: 1, taskStates: {}, attemptCount: 1, coordinatorAttached: true, origin: { by: "human", producer: `pc-${runId}` }, running: { write: 1, judge: 0 }, hold: null,
    adoptable: { restore: false, autoResume: false, why: "running" }, coordinatorChat: `pc-${runId}`, producers: [`pc-${runId}`], producerConvs: [], merged: false, approvalsPending: 0, worktreesLeft: 1, wake: null, ...extra });
  const RUNS = [
    // 작업자 대화 — 장부의 고정 대화 id(pid11 · 저장소 폴더) · 대화 id 를 모르면 그 작업 자리 cwd(pid10)로 숨긴다(제목은 보지 않는다)
    aRun("r-live", { producerConvs: [pid(1), pid(2)], workerConvs: [pid(11)], workerDirs: ["C:/src/proj-wt/orch-live-1"] }),
    aRun("r-appr", { producerConvs: [pid(3)], approvalsPending: 3 }),
    aRun("r-pause", { name: "멈춘 앨범", producerConvs: [pid(4)], hold: { reason: "human" } }),
    aRun("r-merge", { producerConvs: [pid(5)], state: "done", worktreesLeft: 2, coordinatorAttached: false }),
    aRun("r-merged", { producerConvs: [pid(6)], state: "done", merged: true, worktreesLeft: 2, coordinatorAttached: false }),
    // [앨범 버리기] 한 앨범 — 작업 폴더가 남아도 표식 없음 · 앨범 뒤 agy 채팅이 갈라 온 대화(chatConvs)는 그 줄 하나로 묶임
    aRun("r-drop", { producerConvs: [pid(7)], state: "stopped", discarded: true, worktreesLeft: 2, coordinatorAttached: false }),
    aRun("r-agy", { producerConvs: [pid(8)], chatConvs: [pid(9)], state: "done", worktreesLeft: 1, coordinatorAttached: false }),
  ];
  // pid2 = 갈라 온 Codex 프로듀서 — 서버가 앨범 전 채팅의 제목을 준다 · pid4 = 그 제목을 모르는 프로듀서(대체 글) → 앨범 이름
  const ALIST = [aConv(1, "codex", SERVER, 3600_000), { ...aConv(2, "codex", SERVER, 60_000), title: "안녕. 한 줄로만 답해 줘", forkedFrom: pid(12) }, aConv(3, "claude", "C:/src/proj", 120_000),
    { ...aConv(4, "codex", SERVER, 180_000), title: "Codex · main", titleSource: "fallback" },
    aConv(5, "codex", SERVER, 240_000), aConv(6, "codex", SERVER, 300_000), aConv(7, "codex", SERVER, 310_000), aConv(8, "agy", SERVER, 320_000), aConv(9, "agy", "C:/src/proj", 330_000),
    { ...aConv(10, "claude", "C:/src/proj-wt/orch-live-1", 340_000), title: "[Aynx · worker att-1 · Task task-1]" }, { ...aConv(11, "claude", "C:/src/proj", 350_000), title: "[Aynx · worker att-2 · Task task-2]" }];
  await ev(`(window.__convOthers = ${JSON.stringify([...O_LIST, ...ALIST])}, window.__orchRuns = ${JSON.stringify(RUNS)}, 1)`);
  await ev(`(async () => { const o = await ${importApp("app/orch-coordinators.svelte.ts")}; await o.refreshCoordinators(); return 1; })()`);
  const oa = await openCT("claude", { cli: "claude", permMode: null, cliMode: CMODE });
  OP = oa.id;
  OTAB = oa.tab;
  await menuToConvos(OP);
  const marks = await evj(`JSON.stringify([...document.querySelectorAll('[data-folder-convos] [data-fc-row]')].map((r) => { const m = r.querySelector('[data-convo-album]'); return [r.dataset.fcRow, r.dataset.album ?? null, m?.dataset.convoAlbum ?? null, m?.dataset.convoAlbumN ?? null]; }))`);
  const want = [[pid(2), "r-live", "live", null], [pid(3), "r-appr", "approval", "3"], [pid(4), "r-pause", "paused", null], [pid(5), "r-merge", "merge", null], [pid(6), "r-merged", null, null],
    [OID(1), null, null, null], [OID(2), null, null, null]];
  const later = [pid(7), pid(8), pid(9)];
  check("OA ⋯ › 지난 대화 — 표식 넷 · 병합한 앨범은 표식 없음 · 서버 자리 Codex 프로듀서 대화가 이 폴더에 · 갈라지기 전 대화(pid1) 숨김", marks.filter((m) => !later.includes(m[0])), want);
  check("OA 버린 앨범은 표식 없음 · 앨범 뒤 agy 채팅 대화(chatConvs) 한 줄만(프로듀서 대화 숨김) · 병합 대기 표식",
    marks.filter((m) => later.includes(m[0])), [[pid(7), "r-drop", null, null], [pid(9), "r-agy", "merge", null]]);
  check("OA 작업자 대화 숨김 — Run 장부의 대화 id · 작업 자리 cwd", marks.filter((m) => [pid(10), pid(11)].includes(m[0])), []);
  // (12-14 실기 7) 앨범 대화 줄 제목 — 서버 제목(앨범 전 채팅의 것) 그대로 · 모르면 앨범 이름 · 앱 지침 글은 어디에도 없다
  const titles = await evj(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-folder-convos] [data-fc-row]')].map((r) => [r.dataset.fcRow, r.querySelector('.title')?.textContent.trim() ?? null])))`);
  check("OA 앨범 대화 제목 — 갈라 온 대화의 제목 · 대체 글이면 앨범 이름 · 지침 글 없음",
    [titles[pid(2)], titles[pid(4)], Object.values(titles).some((x) => (x ?? "").includes("[Aynx producer brief") || (x ?? "").includes("[Aynx app notice"))],
    ["안녕. 한 줄로만 답해 줘", "멈춘 앨범", false]);
  const allIds = await evj(`(async () => { const c = await ${importApp("app/convo-albums.svelte.ts")}; const a = await ${importApp("lib/agent-sessions.ts")};
    const list = { groups: [], others: ${JSON.stringify([...ALIST])}, othersMore: false }; return JSON.stringify(a.flatConversations(c.albumConvosOf(list).list).map((x) => x.id)); })()`);
  check("OA 작업자 대화 숨김 — 모든 대화 범위에서도", [allIds.includes(pid(10)), allIds.includes(pid(11)), allIds.includes(pid(9))], [false, false, true]);
  await shot("oa-album-marks.png");
  // 버린 직후 agy 대기 타일(첫 말 전 — `forkFrom` 만) — 그 줄이 열림으로 보여야 다시 눌러도 타일이 하나 더 서지 않는다. 앨범 구간 없는 보통 포크는 아니다
  const forkOpen = await evj(`(async () => { const t = await ${W}; const s = await ${importApp("lib/session.ts")}; const a = await ${AS};
    const base = { cli: 'agy', model: '', effort: '', cwd: 'C:/src/proj' };
    const tab = s.newTab(); t.openTab(tab);
    const after = s.newChatTilePane({ ...base, chatId: 'ct-fork-album', forkFrom: '${pid(7)}', albums: [{ runId: 'r-drop', chat: 'pc-r-drop', conv: '${pid(7)}' }] });
    const plain = s.newChatTilePane({ ...base, chatId: 'ct-fork-plain', forkFrom: '${pid(9)}' });
    t.openPaneBeside(tab.id, t.residentWindowTabs().find((x) => x.id === tab.id).root.pane.id, after, 'row', false);
    t.openPaneBeside(tab.id, after.id, plain, 'row', false);
    const r = [a.linkedTile('agy', '${pid(7)}')?.paneId === after.id, a.linkedTile('agy', '${pid(9)}') === null];
    t.closeTab(tab.id);
    return JSON.stringify(r); })()`);
  check("OA 앨범 뒤 agy 대기 타일(forkFrom 만) — 그 대화 줄은 열림 · 앨범 구간 없는 포크는 아님", forkOpen, [true, true]);
  const oc = await callCount();
  await pickConvo(pid(5), "resume-chat");
  await waitFor(`(async () => { const t = await ${W}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(OTAB)}); const st = [tab.root]; let run = false;
    while (st.length) { const x = st.pop(); if (x.type === 'leaf') run ||= x.pane.kind === 'run'; else st.push(x.a, x.b); } return run; })()`, 5000);
  const otpA = await evj(`(async () => { const t = await ${W}; const tab = t.residentWindowTabs().find((x) => x.id === ${JSON.stringify(OTAB)}); const out = []; const st = [tab.root];
    while (st.length) { const x = st.pop(); if (x.type === 'leaf') out.unshift([x.pane.kind, x.pane.chat?.conv ?? x.pane.run?.runId ?? null, x.pane.chat?.albums?.[0]?.runId ?? null]); else st.push(x.a, x.b); } return JSON.stringify(out); })()`);
  // 앞 판의 터미널 잎이 같은 탭에 남아 있다 — 뒤 셋만 본다
  check("OA 끝난 앨범 줄 [채팅] → 그 타일 옆에 채팅 타일(앨범 구간) + 진행 칸", otpA.slice(-3), [["chat", null, null], ["chat", pid(5), "r-merge"], ["run", "r-merge", null]]);
  check("OA 재개 — 같은 CLI(codex) · 저장소 폴더", (await callsOf("chat_tile_open", oc)).map((a) => [a.cli, a.mode?.kind, a.mode?.conv, a.mode?.cwd ?? null]), [["codex", "resume", pid(5), "C:/src/proj"]]);
  await shot("oa-album-open.png");
  check("OA 콘솔 오류 0", errors.slice(), []);
  await ev(`(window.__orchRuns = [], 1)`);
  await ev(`(async () => { const o = await ${importApp("app/orch-coordinators.svelte.ts")}; await o.refreshCoordinators(); return 1; })()`);
}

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
check("원격 웹 창의 ⋯ 에도 전환 줄 · 대화가 없으면 비활성 안내", (await switchTip(ORP))?.slice(0, 2), ["true", "아직 이어 갈 대화가 없습니다"]);
// 원격 창의 첫 알림(저장된 배치)이 메뉴 오른쪽 위를 덮는다 — 걷고 누른다
await ev(`([...document.querySelectorAll('.toasts .toast .x')].forEach((b) => b.click()), 1)`);
await waitFor(`!document.querySelector('.toasts .toast')`, 3000);
om = await menuToConvos(ORP, "o6-remote-menu.png");
opk = await picker();
check("O6 원격 창 — ⋯ › 지난 대화 · 누르면 그 타일 폴더의 목록", [om.ok, om.item?.all, opk?.anchor, opk?.where, opk?.rows], [true, ["folder-conversations"], ORP, "C:/src/proj", [OID(1), OID(2)]]);
await key("Escape");
// O6 원격 창(폰 포함)의 같은 목록에도 앨범 표식 — 원격 창도 Run 요약을 받아 둔다(변화 사건으로만 새로 읽음)
{
  const pid2 = "0199aaaa-0000-4000-8000-000000000002";
  const live = { runId: "r-live", name: "r-live", state: "running", orphaned: false, gen: 1, createdAt: Date.now() - 7200_000, updatedAt: Date.now(), repo: "C:/src/proj", latestSeq: 1, taskCount: 1, taskStates: {},
    attemptCount: 1, coordinatorAttached: true, origin: { by: "human", producer: "pc-r" }, running: { write: 1, judge: 0 }, hold: null, adoptable: { restore: false, autoResume: false, why: "running" },
    coordinatorChat: "pc-r", producers: ["pc-r"], producerConvs: [pid2], merged: false, approvalsPending: 0, worktreesLeft: 1, wake: null };
  const pconv = { agent: "codex", id: pid2, cwd: "C:/Users/h/AppData/Roaming/aynx-dev/producer/pc-r", branch: null, title: "Album convo 2", titleSource: "prompt", startedAt: Date.now() - 3600_000, updatedAt: Date.now() - 60_000, model: null, forkedFrom: null, cwdExists: true };
  await ev(`(window.__convOthers = ${JSON.stringify([...O_LIST, pconv])}, window.__orchRuns = ${JSON.stringify([live])}, window.__emit('orchestration-changed', { runId: 'r-live', seq: 1 }), 1)`);
  await sleep(1000);
  await menuToConvos(ORP);
  const rm = await evj(`JSON.stringify([...document.querySelectorAll('[data-folder-convos] [data-fc-row]')].map((r) => [r.dataset.fcRow, r.querySelector('[data-convo-album]')?.dataset.convoAlbum ?? null]))`);
  check("O6 원격 창 — 서버 자리 프로듀서 대화가 이 폴더에 · 표식 진행 중", rm, [[pid2, "live"], [OID(1), null], [OID(2), null]]);
  await shot("o6-remote-album-mark.png");
  await key("Escape");
  await ev(`(window.__orchRuns = [], 1)`);
}
await ev(`(window.__ctSnap = null, window.__convOthers = null, 1)`);
check("O6 원격 창 예외 0", errors.slice(), []);

done();
