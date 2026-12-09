// 헤드리스 검증 — **채팅 모양 AI 타일 · 여닫기 · 보내기 · 카드 · 첨부 · 알림**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// ① 독 [채팅](설정 켬 · 끄면 없음) ② 누르면 채팅 잎 · open{fresh} · subscribe ③ 보내기 → send{epoch:0, clientId} · 흐름 말풍선 ④ 도구 줄
// ⑤ 권한 카드 단추 둘 · diff · [허용] → decide{allow} · 카드가 떠도 입력 칸(빈 칸이면 보내기 자리 = [중지] · 글은 끼워 넣기로 보냄 — 카드 답 아님) ⑥ [중지] → interrupt ⑦ 모델 · 강도 → set_model · set_effort
// ⑧ needs-terminal 알림 줄 ⑨ 리로드 → 같은 id 로 subscribe(open 없음) · [session-gone] 이면 open{resume} ⑩ 턴 중 닫기 → 확인 상자 → close
// ⑬ Claude MCP · Write 카드 ⑭ 띄우는 중(보낸 뒤 턴 전) 닫기 → 확인 상자 · AI 고르기 상자의 모양 메뉴 ⑭-2 바쁜 채팅 타일이 든 탭 닫기 → 확인 상자(취소 · 확인 · 한가하면 묻지 않음).
// ⑲ [+] 메뉴 › 파일 업로드 → 파일 고르기 → 칩 · send{images, files} · 말풍선의 그림 · 파일 이름 ⑳ 빈 글 + 칩만 · 상한(8개 · 10 MB) ㉑ 붙여 넣기 · 입력 칸 · 대화 영역에 놓기(OS 파일 · 파일 짐 — 캔버스가 받아 한 번 · 미리보기 안 남음)
// ㉒ 판 거절 · 첨부 판정 오류 문구 ㉓ 숨은 탭의 점 실행 → 권한 → 끝남 · 배너 · 그 탭을 보면 풀림 · 끊긴 턴은 배너 없음
// ㉔ 메신저(채널 끔 → 0 · 권한 · 끝남 · 실패 = 와이어 stop · 1분 미만 버림 · 봇 이름표 · 미룬 턴의 걸린 시간) ㉕ 사이드 채팅 독 [conversation-in-chat-tile] 문구.
// ㉖ 턴이 끝나 기록으로 그린 첨부 말 — 파일 칩 · 그림(경로 글 없음) ㉗ Read 카드 경로 한 번 ㉘ 작은 타일(560×400)의 긴 카드 — 단추가 보이고 긴 몫만 구른다
// ㉙ 로컬 명령(/context) — 기록을 다시 받아도 말풍선 · 출력이 남는다 · 문단 나눔.
// H(머리줄): H1 몸 위 띠 없음 · 대화 영역이 머리줄 바로 아래 H2 이름 뒤 흐린 대화 제목(말줄임) · 머리줄에 [중지] 없음 H3 좁은 타일
// H4 카드가 떠도 [중지]는 입력 칸의 보내기 자리.
// K(카드 대기 중 입력 칸): 빈 칸이면 보내기 단추 대신 [중지] → interrupt · Enter = 끼워 넣기 send(카드 답 아님 — 옛 서버의 막힘은 steer 조각) · 턴 중에 쓴 글은 턴 뒤 그대로 보냄 ·
// 포커스가 없어도 [중지] · 주변 칩(모드 · 맥락 메뉴가 열린다 · 모델 칩 잠김).
//
//   node scripts/dev/run-harness.mjs chat-tile-basics-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, key, clickAt, rightClickAt, DOCK_AI, DOCK_MENU, dockOpenAs, check, importApp, W, SET, DOCKM,
  CONV, bootPage, callsOf, kept, callCount, emit, chatSpec, L, STOP, composerShape, clearField, CT_HEAD, headShape, tipOk, permCard,
  actionsSeen, DT, pickFiles, quietShot, setSubGen, openChatTile, done
} from "./chat-tile-kit.mjs";

// ═══ A. 메인 PC 창 ═══════════════════════════════════════════════════════════════════
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;

// ① 독 — 모양 단추는 없고 AI 칸은 예전 글 칸 그대로 · 우클릭 = 모양 메뉴(설정 켬일 때만)
await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
await waitFor(`!!document.querySelector('.dock [data-launch="ai"]')`, 6000);
const dockShape = () => ev(`JSON.stringify([document.querySelectorAll('.dock .tile.text[data-launch="ai"]').length, document.querySelectorAll('.dock [data-launch="ai-chat"], .dock [data-launch-pair], .dock .choice').length, [...document.querySelectorAll('.dock .tile.text[data-launch="ai"] .lbl')].every((l) => l.scrollWidth <= l.clientWidth)])`);
const offShape = JSON.parse(await dockShape());
check("① 설정 켬 — AI 칸 둘 · 모양 단추 없음", offShape.slice(0, 2), [2, 0]);
await shot("launcher-dock.png");
await rightClickAt(`document.querySelector('${DOCK_AI("claude")}')`);
check("① 우클릭 = 모양 메뉴 두 항목 · 기본(터미널) 표시", await evj(`JSON.stringify([...document.querySelectorAll('${DOCK_MENU} [data-launch-form]')].map((b) => [b.dataset.launchForm, b.hasAttribute('data-default'), b.textContent.trim()]))`),
  [["terminal", true, "터미널 기본"], ["chat", false, "채팅"]]);
check("① 메뉴가 첫 항목에 포커스", await ev(`document.activeElement?.dataset?.launchForm ?? null`), "terminal");
await shot("launcher-dock-menu.png");
await key("Escape");
check("① Esc = 메뉴만 닫힘 · 독은 그대로", await ev(`!document.querySelector('${DOCK_MENU}') && !!document.querySelector('${DOCK_AI("claude")}')`), true);
// 키보드 — 칸에 포커스 · Shift+F10 / 메뉴 키
await ev(`document.querySelector('${DOCK_AI("codex")}').focus()`);
for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "F10", key: "F10", modifiers: 8, windowsVirtualKeyCode: 121, nativeVirtualKeyCode: 121 });
await sleep(250);
check("① Shift+F10 = 같은 메뉴(Codex)", await ev(`document.querySelector('${DOCK_MENU}')?.dataset.aiId ?? null`), "codex");
await key("Escape");
await ev(`document.querySelector('${DOCK_AI("claude")}').focus()`);
for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "ContextMenu", key: "ContextMenu", windowsVirtualKeyCode: 93, nativeVirtualKeyCode: 93 });
await sleep(250);
check("① 메뉴 키 = 같은 메뉴(Claude)", await ev(`document.querySelector('${DOCK_MENU}')?.dataset.aiId ?? null`), "claude");
await key("Escape");
check("① 키로 연 메뉴를 닫으면 포커스가 칸으로", await ev(`document.activeElement?.dataset?.aiId ?? null`), "claude");
await ev(`(async () => (await ${SET}).setChatTile(false))()`);
await sleep(300);
check("① 설정 끔 — 칸은 켬과 같다(이름 잘림 여부까지)", JSON.parse(await dockShape()), offShape);
await rightClickAt(`document.querySelector('${DOCK_AI("claude")}')`);
check("① 설정 끔 — 우클릭해도 모양 메뉴 없음", await ev(`document.querySelectorAll('.dock [data-launch-menu]').length`), 0);
// 설정 끔 + 기본 채팅 — 누르기는 터미널
await ev(`(async () => (await ${SET}).setAiLaunchForm('chat'))()`);
await sleep(200);
const leafIds = () => evj(`(async () => { const t = await ${W}; const out = []; for (const tab of t.residentWindowTabs()) { const stack = [tab.root]; while (stack.length) { const x = stack.pop(); if (x.type === 'leaf') out.push([tab.id, x.pane.id, x.pane.kind ?? null, x.pane.autorun ?? null]); else stack.push(x.a, x.b); } } return JSON.stringify(out); })()`);
const leavesBefore = (await leafIds()).map((x) => x[1]);
let c0 = await callCount();
await clickAt(`document.querySelector('${DOCK_AI("claude")}')`);
await sleep(800);
const newLeaves = (await leafIds()).filter((x) => !leavesBefore.includes(x[1]));
check("① 설정 끔 · 기본 채팅 — 누르기 = 터미널 AI 타일(chat_tile_open 없음)", [(await callsOf("chat_tile_open", c0)).length, newLeaves.map((x) => [x[2] === "chat", /claude/.test(x[3] ?? "")])], [0, [[false, true]]]);
// 처음 판으로 — 연 터미널 타일 · 바꾼 설정을 걷는다(기본값 = 채팅 모양 켬 · 터미널로 열기)
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;

// ② 우클릭 [채팅으로 열기] → 채팅 잎 · open{fresh} · subscribe
await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
await waitFor(`!!document.querySelector('${DOCK_AI("claude")}')`, 6000);
c0 = await callCount();
await dockOpenAs("claude", "chat");
check("② 채팅 잎이 선다", await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000), true);
await waitFor(`window.__calls.filter(([c]) => c === 'chat_tile_subscribe').length >= 2`, 4000);
const opened = await callsOf("chat_tile_open", c0);
let spec = await chatSpec();
check("② 명세 — ct- id · claude · 타일 폴더 · conv 없음", [/^ct-[0-9a-f-]{36}$/.test(spec?.chat?.chatId ?? ""), spec?.chat?.cli, spec?.chat?.cwd, "conv" in (spec?.chat ?? {})], [true, "claude", "C:\\src\\proj", false]);
check("② subscribe([session-gone]) → chat_tile_open{mode: fresh, cwd} 한 번 → subscribe", [opened.map((a) => [a.chat === spec.chat.chatId, a.cli, a.mode]), (await callsOf("chat_tile_subscribe", c0)).length],
  [[[true, "claude", { kind: "fresh", cwd: "C:\\src\\proj" }]], 2]);
check("② 머리줄 이름(CLI 이름 · '채팅' 글자 없음) · 터미널로 그리지 않음", [await ev(`(() => { const h = document.querySelector('[data-pane="${spec.id}"] [data-pane-head]')?.textContent ?? ''; return h.includes('Claude Code') && !h.includes('채팅'); })()`),
  await ev(`!document.querySelector('[data-pane="${spec.id}"] .xterm')`)], [true, true]);
// H1 머리줄 아래 띠 없음 — 형태 칩 · 띠가 없고 대화 영역이 머리줄 바로 아래에서 시작한다
check("H1 띠 · 형태 칩 없음 · 몸의 첫 칸이 머리줄 바로 아래", await evj(`(() => { const f = document.querySelector('${L} [data-chat-tile-face]'); const h = ${CT_HEAD};
  const first = f.firstElementChild; return JSON.stringify([!document.querySelector('[data-chat-tile-bar], [data-chat-tile-form]'), first?.hasAttribute('data-viewer-body') || !!first?.querySelector('[data-viewer-body]'),
    Math.abs(first.getBoundingClientRect().top - h.getBoundingClientRect().bottom) <= 1]); })()`), [true, true, true]);
const CH = spec.chat.chatId;
await shot("chat-tile-empty.png");

// ②-1 입력 칸에서도 앱 단축키 — Ctrl+Shift+P 가 팔레트를 연다
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "KeyP", key: "P", modifiers: 2 | 8, windowsVirtualKeyCode: 80, nativeVirtualKeyCode: 80 });
check("②-1 입력 칸에서 Ctrl+Shift+P → 팔레트", await waitFor(`!!document.querySelector('.palette')`, 3000), true);
await key("Escape");
check("②-1 Esc → 팔레트 닫힘", await waitFor(`!document.querySelector('.palette')`, 3000), true);

// ③ 보내기 → send{epoch:0, clientId} · 흐름 말풍선
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "src 폴더를 정리해 줘" });
c0 = await callCount();
await key("Enter");
await sleep(400);
const sent = await callsOf("chat_tile_send", c0);
check("③ chat_tile_send{chat, epoch:0, text, clientId}", sent.map((a) => [a.chat === CH, a.epoch, a.text, typeof a.clientId === "string" && a.clientId.length > 0]), [[true, 0, "src 폴더를 정리해 줘", true]]);
const cid = sent[0]?.clientId;
await emit({ t: "ready", cli: "claude", version: "2.1.300", model: "claude-sonnet-5-5", models: ["opus", "sonnet", "default"], efforts: { "": ["low", "medium", "high"] }, conversationId: CONV }, CH);
await emit({ t: "turnStarted", turn: "t1" }, CH);
await emit({ t: "userAccepted", clientId: cid, text: "src 폴더를 정리해 줘" }, CH);
await emit({ t: "textDelta", item: "a1", text: "먼저 파일을 살펴보겠습니다. " }, CH);
await emit({ t: "textDelta", item: "a1", text: "`src/main.ts:12` 를 봅니다." }, CH);
await sleep(400);
check("③ 사람 말풍선 · 흐름 글", [await ev(`[...document.querySelectorAll('${L} [data-item="user"]')].some((e) => e.textContent.includes('src 폴더를 정리해 줘'))`),
  await ev(`document.querySelector('${L}').textContent.includes('먼저 파일을 살펴보겠습니다')`)], [true, true]);
spec = await chatSpec();
check("③ 턴이 선 뒤 명세에 conv(메인 PC 창)", spec.chat.conv, CONV);
check("③ 모델 칩 = 고른 값(CLI 기본) — CLI 가 알린 실효 이름으로 바뀌지 않는다(사이드 채팅 칩과 같게)",
  await ev(`document.querySelector('${L} [data-chat-model-chip]')?.textContent.trim().split(/\\s+/)[0]`), "Default");

// ④ 도구 줄
await emit({ t: "toolStarted", item: "tool1", name: "Read", summary: "src/main.ts", input: { file_path: "C:/src/proj/src/main.ts" } }, CH);
await emit({ t: "toolFinished", item: "tool1", ok: true, output: "42 lines" }, CH);
await emit({ t: "toolStarted", item: "tool2", name: "Grep", summary: "TODO", input: { pattern: "TODO" } }, CH);
await sleep(400);
check("④ 도구 줄 둘(끝난 것 · 도는 것)", [await ev(`document.querySelectorAll('${L} [data-item="tool"]').length`), await ev(`document.querySelectorAll('${L} [data-tool-running]').length`)], [2, 1]);
check("④ [중지] 가 선다(턴 중)", await ev(`!!document.querySelector('${STOP}')`), true);
await shot("chat-tile-midturn.png");

// H2 머리줄 — 대화 제목이 이름 자리에(칩 뒤 제목 없음) · 머리줄에 [중지] 없음(입력 칸의 보내기 자리가 맡는다)
let hs = await headShape();
// 목록 · 기록의 제목을 받기 전에는 받아들여진 첫 사람 말이 이름 자리에 선다(`chatTileTitle` 의 `livePromptTitle`)
check("H2 (목록 제목 전) 이름 = 첫 사람 말 · 읽는 글 = CLI 이름 · 말풍선 = 첫 말 / 'CLI · 코드'",
  [hs?.name, hs?.sr, tipOk(hs?.tip, "src 폴더를 정리해 줘", "Claude Code"), hs?.oldTitle], ["src 폴더를 정리해 줘", "· Claude Code", true, false]);
const LONG_TITLE = "src 폴더 정리 — 오래된 유틸 파일을 모아 옮기고 테스트까지 다시 맞추는 아주 긴 대화 제목";
await ev(`(window.__convOthers = [{ agent: 'claude', id: '${CONV}', cwd: 'C:\\\\src\\\\proj', branch: null, title: ${JSON.stringify(LONG_TITLE)}, titleSource: 'ai', startedAt: Date.now() - 60000,
  updatedAt: Date.now(), model: null, forkedFrom: null, cwdExists: true }], 1)`);
await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).loadConversations())()`);
await waitFor(`(${CT_HEAD})?.querySelector('.pane-name')?.classList.contains('lent') === true`, 4000);
const nameWeight = hs?.weight;
hs = await headShape();
check("H2 머리줄 — 이름 자리 = 대화 제목(같은 굵기) · 칩 뒤 제목 없음 · 넓은 타일에서도 상한(20em)에서 말줄임",
  [hs?.name, hs?.weight === nameWeight, hs?.oldTitle, hs?.nameCut, (hs?.nameEm ?? 99) <= 20.1], [LONG_TITLE, true, false, true, true]);
check("H2 읽는 글 = 제목 + CLI 이름 · 말풍선 = 전체 제목 / 'Claude Code · 코드'", [hs?.sr, tipOk(hs?.tip, LONG_TITLE, "Claude Code")], ["· Claude Code", true]);
check("H2 탭 제목 · 타일 이름(paneName)은 CLI 이름 그대로",
  await evj(`(async () => { const w = await ${W}; const ti = await ${importApp("app/titles.svelte.ts")}; const tab = w.activeTab(); return JSON.stringify([ti.displayTabTitle(tab).includes('Claude Code'), ti.displayTabTitle(tab).includes('src 폴더 정리')]); })()`), [true, false]);
check("H2 머리줄에 [중지] 없음 · 입력 칸 보내기 자리가 [중지] 하나 · 보내기 단추 없음",
  [hs?.stop, await ev(`document.querySelectorAll('${L} ${STOP}').length`), await ev(`!document.querySelector('${L} [data-flip-send]')`)], [false, 1, true]);
await shot("h2-head-title.png");
// H3 좁은 타일 — 제목이 먼저 준다
await send("Emulation.setDeviceMetricsOverride", { width: 400, height: 760, deviceScaleFactor: 1, mobile: false });
await sleep(700);
hs = await headShape();
check("H3 좁은 타일(400) — 이름 자리의 제목 말줄임 · 머리줄 [중지] 없음 · 입력 칸 [중지] 보임",
  [hs?.name, hs?.nameCut, hs?.stop, (await composerShape())?.stop], [LONG_TITLE, true, false, true]);
await shot("h3-narrow-head.png");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(500);
await emit({ t: "toolFinished", item: "tool2", ok: true, output: "3 matches" }, CH);

// ⑤ 권한 카드 — 단추 둘 · diff · [허용]
await emit({ t: "permission", requestId: "p1", kind: "tool", title: "Edit main.ts", detail: "edit src/main.ts", toolName: "Edit",
  input: { file_path: "C:/src/proj/src/main.ts", old_string: "const a = 1;\nconst b = 2;", new_string: "const a = 1;\nconst b = 3;" } }, CH);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="p1"]')`, 3000);
await sleep(300);
const card = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="p1"]'); const R = c.getBoundingClientRect(); const btns = [...c.querySelectorAll('.perm-actions button')];
  return JSON.stringify({ buttons: btns.map((b) => b.textContent.trim()), inside: btns.every((b) => { const x = b.getBoundingClientRect(); return x.left >= R.left - 0.5 && x.right <= R.right + 0.5; }),
    kind: c.dataset.chatTilePermKind, target: c.querySelector('[data-chat-tile-perm-target]')?.textContent.trim() ?? null,
    diff: [...c.querySelectorAll('[data-chat-tile-perm-diff] .row')].map((r) => r.dataset.op + r.textContent.trim().replace(/^[-+ ]/, '').trim()) }); })()`);
check("⑤ 카드 — [허용] [거절] 둘뿐 · 카드 안 · 파일 고치기 · 경로 · 줄 diff", [card.buttons, card.inside, card.kind, card.target, card.diff],
  [["허용", "거절"], true, "edit", "C:/src/proj/src/main.ts", [" const a = 1;", "-const b = 2;", "+const b = 3;"]]);
check("K 카드가 떠도 입력 칸이 그대로 · 안내 줄 없음 · 보내기 단추 대신 [중지]",
  [await composerShape(), await ev(`!document.querySelector('${L} [data-chat-tile-held]')`)], [{ shown: true, value: "", readonly: false, send: false, stop: true }, true]);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "카드 뒤에 할 일" });
c0 = await callCount();
await key("Enter");
await sleep(300);
// 판 46 서버 — 카드 대기 중에도 끼워 넣는다(카드 답은 아니다). 옛 서버의 "보내지 않는다" 는 steer 조각의 K(옛 서버)
const kCid = (await callsOf("chat_tile_send", c0))[0]?.clientId;
check("K 카드 대기 중 — Enter 는 끼워 넣기 send 하나 · 카드 답은 아님 · 칸 비움 · 카드 그대로",
  [(await callsOf("chat_tile_send", c0)).map((a) => a.text), (await callsOf("chat_tile_decide", c0)).length, (await composerShape())?.value, await ev(`!!document.querySelector('${L} [data-chat-tile-perm="p1"] [data-chat-tile-allow]')`)],
  [["카드 뒤에 할 일"], 0, "", true]);
hs = await headShape();
check("H4 카드가 떠도 머리줄 [중지] 없음 · 제목은 그대로", [hs?.stop, hs?.name], [false, LONG_TITLE]);
check("⑤ 늘 허용 · 모드 칩 · 사이드 채팅 [+] 메뉴 없음", await ev(`!document.querySelector('${L} [data-side-chat-allow-chat], ${L} [data-chat-perm-chip], ${L} [data-chat-plus]')`), true);
await shot("chat-tile-perm.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-allow]')`);
await sleep(300);
check("⑤ [허용] = chat_tile_decide{allow}", (await callsOf("chat_tile_decide", c0)).map((a) => [a.chat === CH, a.requestId, a.decision]), [[true, "p1", "allow"]]);
await emit({ t: "permissionResolved", requestId: "p1", decision: "allow", by: "human" }, CH);
await emit({ t: "userAccepted", clientId: kCid, text: "카드 뒤에 할 일", files: [] }, CH);
await sleep(300);
check("⑤ 답한 카드 = 끝난 한 줄 · 끼워 넣은 글은 답 뒤에 읽혀 보통 말풍선", [await ev(`document.querySelector('${L} [data-chat-tile-perm="p1"]')?.textContent.includes('허용함') ?? false`),
  await ev(`[...document.querySelectorAll('${L} [data-item="user"]')].filter((e) => !e.dataset.waiting && e.textContent.includes('카드 뒤에 할 일')).length`)], [true, 1]);

// ⑥ [중지]
c0 = await callCount();
await clickAt(`document.querySelector('${STOP}')`);
await sleep(300);
check("⑥ [중지] = chat_tile_interrupt{chat, epoch}", (await callsOf("chat_tile_interrupt", c0)).map((a) => [a.chat === CH, a.epoch]), [[true, 1]]);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "카드 뒤에 할 일" });
await emit({ t: "text", item: "a1", text: "먼저 파일을 살펴보겠습니다. `src/main.ts:12` 를 봅니다." }, CH);
await ev(`(window.__transcript = { items: [
  { role: 'user', text: 'src 폴더를 정리해 줘', truncated: false, images: 0, tool: null, at: Date.now() - 5000 },
  { role: 'assistant', text: '먼저 파일을 살펴보겠습니다. \`src/main.ts:12\` 를 봅니다.', truncated: false, images: 0, tool: null, at: Date.now() - 4000 },
], cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: "t1", outcome: "interrupted", message: null }, CH);
await sleep(800);
check("⑥ 턴 끝 — [중지] 걷힘 · 기록에서 받은 말 · 경로 링크", [await ev(`!document.querySelector('${STOP}')`),
  await ev(`document.querySelector('${L}').textContent.includes('먼저 파일을 살펴보겠습니다')`), await ev(`!!document.querySelector('${L} [data-path-link]')`)], [true, true, true]);
check("K 턴 끝 — 턴 중에 쓰던(보내지 않은) 글이 남고 보내기 단추가 살아 있다", [(await composerShape())?.value, await ev(`document.querySelector('${L} [data-flip-send]')?.disabled === false`)], ["카드 뒤에 할 일", true]);
await clearField();

// ⑦ 모델 · 강도
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
check("⑦ 모델 메뉴가 열린다", await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000), true);
check("⑦ CLI 기본 줄은 하나 — `default` 별칭 줄 없음", await ev(`[...document.querySelectorAll('[data-flip-model]')].map((b) => b.dataset.flipModel).filter((v) => v === '' || v === 'default').join('|')`), "");
await shot("chat-tile-model-menu.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-flip-model="opus"]')`);
await sleep(300);
await clickAt(`document.querySelector('[data-flip-model-menu] [data-chat-effort="high"]')`);
await sleep(400);
check("⑦ set_model{opus} · set_effort{high}", [(await callsOf("chat_tile_set_model", c0)).map((a) => a.model), (await callsOf("chat_tile_set_effort", c0)).map((a) => a.effort)], [["opus"], ["high"]]);
spec = await chatSpec();
check("⑦ 메인 PC 창 명세에 모델 · 강도", [spec.chat.model, spec.chat.effort], ["opus", "high"]);
await key("Escape");
await sleep(200);

// ⑧ needs-terminal 알림 줄
await emit({ t: "turnStarted", turn: "t2" }, CH);
await emit({ t: "notice", code: "needs-terminal", detail: "AskUserQuestion" }, CH);
await sleep(400);
const note = await ev(`document.querySelector('${L} [data-chat-tile-notice="needs-terminal"]')?.textContent.trim() ?? ''`);
check("⑧ needs-terminal 알림 줄 = 터미널 모양 안내(도구 이름)", [note.includes("터미널 모양"), note.includes("AskUserQuestion")], [true, true]);
await shot("chat-tile-needs-terminal.png");
await emit({ t: "turnEnded", turn: "t2", outcome: "ok", message: null }, CH);
await sleep(500);

// ⑬ Claude MCP 카드 — 서버 · 도구 · 인자(사람이 허용하는 것 자체)
await emit({ t: "turnStarted", turn: "t5" }, CH);
await emit({ t: "permission", requestId: "p5", kind: "mcpTool", title: "tavily · search", detail: '{\n  "query": "tauri plugin",\n  "max_results": 3\n}', toolName: "mcp__tavily__search",
  input: { query: "tauri plugin", max_results: 3 } }, CH);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="p5"]')`, 3000);
await sleep(300);
let pc = await permCard("p5");
check("⑬ Claude MCP 카드 — 서버 · 도구 · 인자 · 단추 둘 · 타일 안", [pc.kind, pc.server, pc.tool, pc.args?.includes('"query": "tauri plugin"'), pc.buttons, pc.inside],
  ["mcp", "서버tavily", "도구search", true, ["허용", "거절"], true]);
await shot("chat-tile-claude-mcp.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="p5"] [data-chat-tile-deny]')`);
await emit({ t: "permissionResolved", requestId: "p5", decision: "deny", by: "human" }, CH);
// ⑬ Claude Write 카드 — 대상 경로 · 새 내용이 + 줄
await emit({ t: "permission", requestId: "p6", kind: "tool", title: "Write", detail: "", toolName: "Write", input: { file_path: "C:/src/proj/note.txt", content: "hello\nworld\n" } }, CH);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="p6"]')`, 3000);
await sleep(300);
pc = await permCard("p6");
check("⑬ Claude Write 카드 — 경로 · 새 내용 + 줄", [pc.kind, pc.target, pc.diff, pc.inside], ["write", "C:/src/proj/note.txt", ["+hello", "+world"], true]);
await shot("chat-tile-claude-write.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="p6"] [data-chat-tile-deny]')`);
await emit({ t: "permissionResolved", requestId: "p6", decision: "deny", by: "human" }, CH);
// ㉗ Read 카드 — Claude 의 설명 글이 같은 경로(홈을 `~` 로 줄인 꼴)면 경로는 한 번만
const READ_PATH = "C:\\Users\\h\\AppData\\Roaming\\aynx-dev\\attachments\\" + "ab".repeat(32) + "\\memo-heron.txt";
await emit({ t: "permission", requestId: "p7", kind: "tool", title: "Read", detail: "~\\AppData\\Roaming\\aynx-dev\\attachments\\" + "ab".repeat(32) + "\\memo-heron.txt",
  toolName: "Read", input: { file_path: READ_PATH } }, CH);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="p7"]')`, 3000);
await sleep(300);
pc = await permCard("p7");
check("㉗ Read 카드 — 경로 한 번(대상 칸) · 설명 글 칸 없음 · 경로 글이 카드에 한 번", [pc.kind, pc.target, pc.text,
  await ev(`document.querySelector('${L} [data-chat-tile-perm="p7"]').textContent.split('memo-heron.txt').length - 1`)], ["read", READ_PATH, null, 1]);
await shot("chat-tile-read-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="p7"] [data-chat-tile-deny]')`);
await emit({ t: "permissionResolved", requestId: "p7", decision: "deny", by: "human" }, CH);
// ㉘ 작은 타일 — 긴 Write 카드도 [허용] [거절] 이 대화 칸 안에 보이고 긴 몫만 카드 안에서 구른다
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
const LONG = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n");
await emit({ t: "permission", requestId: "p8", kind: "tool", title: "Write", detail: "", toolName: "Write", input: { file_path: "C:/src/proj/long.txt", content: LONG } }, CH);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="p8"]')`, 3000);
await sleep(800);
check("㉘ 작은 타일(560×400) — 긴 카드의 단추 줄이 보임 · 카드가 대화 칸 안 · 긴 몫이 구른다", await actionsSeen("p8"), { actions: true, fits: true, bodyScrolls: true });
await shot("chat-tile-small-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="p8"] [data-chat-tile-deny]')`);
check("㉘ 작은 타일 — [거절] 을 바로 누를 수 있다", (await callsOf("chat_tile_decide")).some((a) => a.requestId === "p8" && a.decision === "deny"), true);
await emit({ t: "permissionResolved", requestId: "p8", decision: "deny", by: "human" }, CH);
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await emit({ t: "turnEnded", turn: "t5", outcome: "ok", message: null }, CH);
await sleep(500);

// ⑨ 리로드 — 같은 id 로 subscribe(open 없음) · 그다음 [session-gone] 이면 open{resume}
await ev(`(sessionStorage.setItem('h.reload', '1'), sessionStorage.setItem('h.ct', '[]'), 1)`);
await bootPage({ remote: false, width: 1280, height: 860, fresh: false });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000);
await waitFor(`window.__calls.some(([c]) => c === 'chat_tile_subscribe')`, 4000);
let k = await kept();
check("⑨ 리로드 — 같은 chatId 로 subscribe · open 없음 · close 없음", [k.filter(([c]) => c === "chat_tile_subscribe").map(([, a]) => a.chat === CH), k.some(([c]) => c === "chat_tile_open" || c === "chat_tile_close")], [[true], false]);
await ev(`(sessionStorage.setItem('h.gone', '1'), sessionStorage.setItem('h.ct', '[]'), 1)`);
await bootPage({ remote: false, width: 1280, height: 860, fresh: false });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000);
await waitFor(`(JSON.parse(sessionStorage.getItem('h.ct') || '[]')).filter(([c]) => c === 'chat_tile_subscribe').length >= 2`, 5000);
k = await kept();
// 잎이 마운트하며 읽는 마지막 고르기(`chat_tile_last`)는 이 순서의 판정 밖이다
check("⑨ [session-gone] → open{resume conv} → 다시 subscribe", k.map(([c, a]) => (c === "chat_tile_open" ? [c, a.mode, a.model, a.effort] : [c])).filter(([c]) => c !== "chat_tile_unsubscribe" && c !== "chat_tile_last"),
  [["chat_tile_subscribe"], ["chat_tile_open", { kind: "resume", conv: CONV }, "opus", "high"], ["chat_tile_subscribe"]]);
setSubGen(2);

// ⑩ 턴 중 닫기 → 확인 상자 → close
spec = await chatSpec();
await emit({ t: "turnStarted", turn: "t3" }, CH);
await sleep(300);
c0 = await callCount();
await ev(`(async () => (await ${W}).closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}))()`);
check("⑩ 턴 중 닫기 = 확인 상자", await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000), true);
check("⑩ 상자 문구", await ev(`document.querySelector('[data-confirm-dialog]').textContent.includes('타일을 닫을까요?')`), true);
await shot("chat-tile-close-busy.png");
check("⑩ 묻는 동안은 닫지 않음", (await callsOf("chat_tile_close", c0)).length, 0);
await clickAt(`document.querySelector('[data-confirm-dialog] [data-confirm-choice="Ok"]')`);
await sleep(500);
check("⑩ [닫기] = chat_tile_close{chat} · 잎 걷힘", [(await callsOf("chat_tile_close", c0)).map((a) => a.chat === CH), await ev(`!document.querySelector('${L}')`)], [[true], true]);

// AI 고르기 상자 — 모양 단추 없음 · 우클릭 = 모양 메뉴 · Alt+Enter = 기본이 아닌 모양
const PICK = importApp("app/ai-launch.svelte.ts");
await ev(`(async () => (await ${PICK}).openAiLaunchPicker())()`);
await waitFor(`!!document.querySelector('[data-ai-launch-picker] [data-ai-launch-row]')`, 4000);
await sleep(500);
check("고르기 상자 — 모양 단추 없음", await ev(`document.querySelectorAll('[data-ai-launch-forms], [data-ai-launch-picker] [data-ai-launch-form]').length`), 0);
await shot("launcher-picker.png");
await rightClickAt(`document.querySelector('[data-ai-launch-row][aria-selected="true"]')`);
check("고르기 상자 — 우클릭 = 모양 메뉴 · 기본(터미널) 표시 · 다른 쪽은 Alt+Enter", await evj(`JSON.stringify([...document.querySelectorAll('[data-ai-launch-menu] [data-ai-launch-form]')].map((b) => [b.dataset.aiLaunchForm, b.hasAttribute('data-default'), b.textContent.trim()]))`),
  [["terminal", true, "터미널 기본"], ["chat", false, "채팅 Alt+Enter"]]);
await shot("launcher-picker-menu.png");
await key("Escape");
check("고르기 상자 — Esc 가 메뉴만 닫는다", await ev(`!document.querySelector('[data-ai-launch-menu]') && !!document.querySelector('[data-ai-launch-picker]')`), true);
for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "F10", key: "F10", modifiers: 8, windowsVirtualKeyCode: 121, nativeVirtualKeyCode: 121 });
await sleep(250);
check("고르기 상자 — Shift+F10 = 같은 메뉴", await ev(`!!document.querySelector('[data-ai-launch-menu]')`), true);
await key("Escape");
c0 = await callCount();
for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "Enter", key: "Enter", modifiers: 1, windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
check("고르기 상자 — Alt+Enter(기본 터미널) = 채팅 잎 · open{fresh}", [await waitFor(`!!document.querySelector('${L}') && window.__calls.slice(${c0}).some(([c]) => c === 'chat_tile_open')`, 5000), (await callsOf("chat_tile_open", c0)).map((a) => a.mode.kind)], [true, ["fresh"]]);

// ⑭ 띄우는 중 닫기 — 첫 보내기를 받은 뒤 턴이 서기 전(Claude ≈5초)에도 묻는다 · 둘째 글은 막힌다
await waitFor(`!!document.querySelector('${L} [data-flip-input]') && window.__calls.filter(([c]) => c === 'chat_tile_subscribe').length > 0`, 4000);
await sleep(400);
spec = await chatSpec();
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "시작하자마자 닫기" });
c0 = await callCount();
await key("Enter");
await waitFor(`window.__calls.slice(${c0}).some(([c]) => c === 'chat_tile_send')`, 3000);
await sleep(300);
check("⑭ 보낸 뒤 턴 전 — 입력 칸 대신 '시작하는 중' 줄 · [중지] 없음", [await ev(`document.querySelector('${L} [data-flip-gate]')?.textContent.trim() ?? null`), await ev(`!document.querySelector('${STOP}')`)],
  ["Claude Code 시작하는 중…", true]);
await ev(`(async () => (await ${W}).closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}))()`);
check("⑭ 띄우는 중 닫기 = 확인 상자", await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000), true);
await shot("chat-tile-close-starting.png");
check("⑭ 묻는 동안은 닫지 않음", [(await callsOf("chat_tile_close", c0)).length, await ev(`!!document.querySelector('${L}')`)], [0, true]);
await clickAt(`document.querySelector('[data-confirm-dialog] [data-confirm-choice="Ok"]')`);
await sleep(500);
check("⑭ [닫기] = chat_tile_close · 잎 걷힘", [(await callsOf("chat_tile_close", c0)).length, await ev(`!document.querySelector('${L}')`)], [1, true]);

// ⑭-2 탭 닫기(여럿을 한꺼번에 닫는 길 `closeTabsAsked`) — 바쁜 채팅 타일이 든 탭은 한 번 묻는다 · 취소면 남고 · 확인이면 닫히고 · 한가하면 묻지 않는다
const snapWas = await ev(`JSON.stringify(window.__ctSnap ?? null)`);
const tabAlive = (id) => ev(`(async () => (await ${W}).residentWindowTabs().some((t) => t.id === ${JSON.stringify(id)}))()`);
const closeTabNoWait = (id) => ev(`(async () => { void (await ${W}).closeTabsAsked([${JSON.stringify(id)}]); return 1; })()`);
spec = await openChatTile("claude", {});
await emit({ t: "turnStarted", turn: "tt1" }, spec.chat.chatId);
await sleep(300);
c0 = await callCount();
await closeTabNoWait(spec.tab);
check("⑭-2 바쁜 채팅 타일이 든 탭 닫기 = 확인 상자(타일 하나 문구)", [await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000),
  await ev(`document.querySelector('[data-confirm-dialog]')?.textContent.includes('타일을 닫을까요?') ?? false`)], [true, true]);
await shot("chat-tile-close-tab-busy.png");
await clickAt(`document.querySelector('[data-confirm-dialog] [data-confirm-choice="Cancel"]')`);
await sleep(400);
check("⑭-2 [취소] = 탭 · 잎이 남고 close 없음", [await tabAlive(spec.tab), await ev(`!!document.querySelector('${L}')`), (await callsOf("chat_tile_close", c0)).length], [true, true, 0]);
await closeTabNoWait(spec.tab);
await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
await clickAt(`document.querySelector('[data-confirm-dialog] [data-confirm-choice="Ok"]')`);
await sleep(500);
check("⑭-2 [닫기] = 탭이 닫히고 chat_tile_close 한 번", [await tabAlive(spec.tab), (await callsOf("chat_tile_close", c0)).length], [false, 1]);
spec = await openChatTile("claude", {});
c0 = await callCount();
await closeTabNoWait(spec.tab);
await sleep(600);
check("⑭-2 한가한 채팅 타일이 든 탭 닫기 = 묻지 않고 닫힘", [await ev(`!!document.querySelector('[data-confirm-dialog]')`), await tabAlive(spec.tab), (await callsOf("chat_tile_close", c0)).length], [false, false, 1]);
await ev(`(window.__ctSnap = ${snapWas}, 1)`);
// ═══ D. 첨부 · 탭 점 · 배너 ═══════════════════════════════════════════════════════════════
// 기본 모양 = 채팅 — 고르기 상자의 Enter 가 채팅으로 연다
await ev(`(async () => (await ${SET}).setAiLaunchForm('chat'))()`);
await ev(`(async () => (await ${importApp("app/ai-launch.svelte.ts")}).openAiLaunchPicker())()`);
await waitFor(`!!document.querySelector('[data-ai-launch-picker] [data-ai-launch-row]')`, 4000);
await sleep(400);
await rightClickAt(`document.querySelector('[data-ai-launch-row][aria-selected="true"]')`);
check("D 기본 채팅 — 메뉴의 기본 표시가 채팅으로", await evj(`JSON.stringify([...document.querySelectorAll('[data-ai-launch-menu] [data-ai-launch-form]')].map((b) => [b.dataset.aiLaunchForm, b.hasAttribute('data-default')]))`), [["terminal", false], ["chat", true]]);
await key("Escape");
c0 = await callCount();
await key("Enter");
await ev(`(async () => (await ${SET}).setAiLaunchForm('terminal'))()`);
await waitFor(`!!document.querySelector('${L} [data-flip-input]') && window.__calls.slice(${c0}).filter(([c]) => c === 'chat_tile_subscribe').length > 0`, 6000);
await sleep(500);
spec = await chatSpec();
const CHD = spec.chat.chatId;
const PANED = spec.id;
const TABD = spec.tab;
const chips = () => evj(`JSON.stringify([...document.querySelectorAll('${L} [data-flip-attachment]')].map((li) => [li.querySelector('.att-name')?.textContent.trim(), li.classList.contains('staging')]))`);
const toasts = () => evj(`JSON.stringify([...document.querySelectorAll('.toast')].map((e) => e.textContent.trim()))`);
const endTurn = async (turn) => {
  await emit({ t: "turnStarted", turn }, CHD);
  await emit({ t: "turnEnded", turn, outcome: "ok", message: null }, CHD);
  await sleep(400);
};

// ⑲ [+] = 파일 업로드(2026-12-01 — 메뉴 없음 · MCP 는 맥락 풍선으로) → 파일 고르기 → 칩 → send{images, files}
await ev(`(() => { const i = document.querySelector('${L} [data-chat-tile-pick]'); window.__picked = 0; i.click = () => { window.__picked += 1; }; return 1; })()`);
const plusAt = await evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-plus]'); return b ? JSON.stringify({ label: b.getAttribute('aria-label'), menu: b.hasAttribute('aria-haspopup') }) : 'null'; })()`);
check("⑲ [+] 단추 — 이름 '파일 업로드' · 메뉴 아님", plusAt, { label: "파일 업로드", menu: false });
await clickAt(`document.querySelector('${L} [data-chat-tile-plus]')`);
await sleep(300);
check("⑲ [+] 누름 = 숨은 파일 고르기 · 메뉴 안 열림", [await ev(`window.__picked`), await ev(`!document.querySelector('[data-toolbar-menu]')`)], [1, true]);
await pickFiles(["shot.png", "main.ts"]);
check("⑲ 칩 둘 · 준비됨", await waitFor(`[...document.querySelectorAll('${L} [data-flip-attachment]')].length === 2 && !document.querySelector('${L} [data-flip-attachment].staging')`, 4000), true);
check("⑲ 칩 이름", (await chips()).map(([n]) => n), ["shot.png", "main.ts"]);
check("⑲ 앱 첨부 자리에 올림 — stage_agent_attachment 둘", (await callsOf("stage_agent_attachment", c0)).length, 2);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "이거 봐 줘" });
await quietShot("chat-tile-attach-chips.png");
c0 = await callCount();
await key("Enter");
await sleep(500);
let sends = await callsOf("chat_tile_send", c0);
check("⑲ chat_tile_send{images:[…png], files:[…ts]} — 앱 첨부 자리의 경로만",
  sends.map((a) => [a.chat === CHD, a.text, a.images.map((x) => x.replace(/^.*\/attachments\/0+\d+\//, "@/")), a.files.map((x) => x.replace(/^.*\/attachments\/0+\d+\//, "@/"))]),
  [[true, "이거 봐 줘", ["@/shot.png"], ["@/main.ts"]]]);
check("⑲ 보낸 뒤 칩 비움", (await chips()).length, 0);
const bubble = await evj(`(() => { const u = [...document.querySelectorAll('${L} [data-item="user"]')].pop(); return JSON.stringify({ pics: u?.querySelectorAll('[data-sent-pic]').length ?? -1, files: [...(u?.querySelectorAll('[data-sent-file]') ?? [])].map((e) => e.textContent.trim()) }); })()`);
check("⑲ 말풍선 — 그림 미리 보기 하나 · 파일 이름", bubble, { pics: 1, files: ["main.ts"] });
await quietShot("chat-tile-attach-sent.png");
await emit({ t: "userAccepted", clientId: sends[0]?.clientId, text: "이거 봐 줘" }, CHD);
// ㉖ 턴이 끝나면 기록이 그린다 — 기록 읽기가 서버 꼬리(`Attached file: …`)를 파일 칩으로 걷어 준 꼴 · 그림은 기록의 그림 블록
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: "claude-haiku-5-5", models: [], efforts: {}, conversationId: "2c5f0d1e-7a8b-4c9d-9e0f-112233445566" }, CHD);
await ev(`(window.__transcript = { items: [
  { role: 'user', text: '이거 봐 줘', truncated: false, images: 1, pictures: [{ at: 0, len: 68, n: 0, mime: 'image/png' }], files: ['main.ts'], tool: null, at: Date.now() - 2000 },
  { role: 'assistant', text: '첨부 파일 이름은 main.ts 입니다.', truncated: false, images: 0, tool: null, at: Date.now() - 1000 },
], cursor: null }, 1)`);
await endTurn("d1");
await sleep(600);
const recBubble = await evj(`(() => { const u = [...document.querySelectorAll('${L} [data-item="user"]')].pop(); return JSON.stringify({ text: u?.querySelector('.utext')?.textContent.trim() ?? null,
  files: [...(u?.querySelectorAll('[data-sent-file]') ?? [])].map((e) => e.textContent.trim()), pics: u?.querySelectorAll('img.upic:not([data-sent-pic])').length ?? -1, answer: document.querySelector('${L}').textContent.includes('첨부 파일 이름은'),
  countChip: [...(u?.querySelectorAll('.chip') ?? [])].some((e) => /그림|이미지/.test(e.textContent)), path: document.querySelector('${L}').textContent.includes('Attached file') }); })()`);
check("㉖ 기록으로 그린 첨부 말 — 글 · 파일 칩 · 기록의 그림 한 장 · 답 · 개수 칩 · 경로 글 없음", recBubble, { text: "이거 봐 줘", files: ["main.ts"], pics: 1, answer: true, countChip: false, path: false });
await quietShot("chat-tile-attach-record.png");

// ㉙ 로컬 명령 — 모델 턴 없이 CLI 가 답한 /context 는 기록 읽기가 숨긴다. 기록을 다시 받아도 타일이 떠 있는 동안 말풍선 · 출력이 남는다
const CTX_OUT = "## Context Usage\n\n**Model:** claude-haiku-5-5\n\n다만 이 줄은 둘째 문단";
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "/context" });
// `/` 메뉴가 열려 있으면 Enter 는 줄을 고른다(넣기만) — 닫고 보낸다
await key("Escape");
c0 = await callCount();
await key("Enter");
await sleep(300);
sends = await callsOf("chat_tile_send", c0);
await emit({ t: "turnStarted", turn: null }, CHD);
await emit({ t: "userAccepted", clientId: sends[0]?.clientId, text: "/context" }, CHD);
await emit({ t: "text", item: null, text: CTX_OUT }, CHD);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, CHD);
await sleep(1500);
const localSeen = async () => evj(`(() => { const r = document.querySelector('${L}'); const us = [...r.querySelectorAll('[data-item="user"]')].map((e) => e.querySelector('.utext')?.textContent.trim());
  const out = [...r.querySelectorAll('[data-item="assistant"]')].find((e) => e.textContent.includes('Context Usage'));
  return JSON.stringify({ user: us.filter((x) => x === '/context').length, out: !!out, blocks: out ? out.querySelectorAll('h1, h2, h3, h4, h5, h6, p').length : 0, last: us[us.length - 1] ?? null }); })()`);
check("㉙ /context — 기록을 다시 받은 뒤에도 말풍선 하나 · 출력 · 문단 셋(제목 · 문단 둘 — 붙지 않는다)", await localSeen(), { user: 1, out: true, blocks: 3, last: "/context" });
await quietShot("chat-tile-local-command.png");
// 다음 턴의 기록이 와도 제자리(때 순서) — 뒤 턴이 그 뒤에 선다
await ev(`(window.__transcript.items.push({ role: 'user', text: '다음 말', truncated: false, images: 0, tool: null, at: Date.now() + 1000 },
  { role: 'assistant', text: '다음 답', truncated: false, images: 0, tool: null, at: Date.now() + 2000 }), 1)`);
await endTurn("d1b");
await sleep(600);
check("㉙ 다음 턴 뒤에도 남고 자리는 그 턴 앞", await localSeen(), { user: 1, out: true, blocks: 3, last: "다음 말" });

// ⑳ 빈 글 + 칩만 → 보냄 · 상한
await pickFiles(["notes.md"]);
await waitFor(`[...document.querySelectorAll('${L} [data-flip-attachment]')].length === 1 && !document.querySelector('${L} [data-flip-attachment].staging')`, 4000);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
c0 = await callCount();
await key("Enter");
await sleep(400);
sends = await callsOf("chat_tile_send", c0);
check("⑳ 빈 글 + 칩 하나 → 보냄(files 만)", sends.map((a) => [a.text, a.images.length, a.files.length]), [["", 0, 1]]);
await endTurn("d2");
c0 = await callCount();
await pickFiles(["a1.ts", "a2.ts", "a3.ts", "a4.ts", "a5.ts", "a6.ts", "a7.ts", "a8.ts", "a9.ts"]);
await sleep(400);
check("⑳ 9개 → 칩 없음 · 올리지 않음 · 알림(8개까지)", [(await chips()).length, (await callsOf("stage_agent_attachment", c0)).length, (await toasts()).some((x) => x.includes("8"))], [0, 0, true]);
await pickFiles(["ok.ts"], true);
await sleep(500);
check("⑳ 10 MB 넘는 것은 빼고 알림 · 나머지는 칩", [(await chips()).map(([n]) => n), (await toasts()).some((x) => x.includes("huge.bin"))], [["ok.ts"], true]);
await shot("chat-tile-attach-caps.png");
await ev(`document.querySelector('${L} [data-flip-attachment-remove]').click()`);
await sleep(200);

// ㉑ 붙여 넣기 · 입력 칸에 놓기 — 놓기는 타일 캔버스가 받는다(입력 칸이 따로 받지 않아 한 번만 들어간다 · 미리보기가 남지 않는다)
const overlay = () => ev(`document.querySelectorAll('.drop:not(.outline)').length`);
const dropOn = (sel, dtExpr, overOnly = false) => ev(`(() => { const c = document.querySelector(${JSON.stringify(sel)}); if (!c) return 0; const dt = ${dtExpr};
  c.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); ${overOnly ? "" : "c.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));"} return 1; })()`);
const dropLabelText = () => ev(`document.querySelector('.drop .drop-label')?.textContent.trim() ?? null`);
c0 = await callCount();
await ev(`(() => { const i = document.querySelector('${L} [data-flip-input]'); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: ${DT(["paste.png"])}, bubbles: true, cancelable: true })); return 1; })()`);
await dropOn(`${L} [data-flip-composer]`, DT(["drop.ts"]));
await waitFor(`[...document.querySelectorAll('${L} [data-flip-attachment]')].length === 2 && !document.querySelector('${L} [data-flip-attachment].staging')`, 4000);
await sleep(300);
check("㉑ 붙여 넣기 · 놓기 → 칩", (await chips()).map(([n]) => n), ["paste.png", "drop.ts"]);
check("㉑ 입력 칸에 놓아도 한 번만 — stage_agent_attachment 둘(붙여 넣기 하나 · 놓기 하나) · 미리보기 없음", [(await callsOf("stage_agent_attachment", c0)).length, await overlay()], [2, 0]);

// ㉑b 대화 영역에 놓은 OS 파일 → 같은 칩 · 미리보기 문구는 AI 타일의 첨부 · 놓은 뒤 입력 칸에 포커스
const CONVO = `${L} [data-item="user"]`;
await ev(`(document.activeElement?.blur(), 1)`);
c0 = await callCount();
await dropOn(CONVO, DT(["convo.ts"]), true);
await sleep(100);
check("㉑b 대화 영역 위 — 미리보기 문구 '첨부'", await dropLabelText(), "AI 입력창에 파일 첨부");
await dropOn(CONVO, DT(["convo.ts"]));
await waitFor(`[...document.querySelectorAll('${L} [data-flip-attachment]')].length === 3 && !document.querySelector('${L} [data-flip-attachment].staging')`, 4000);
await sleep(300);
check("㉑b 대화 영역에 놓기 → 칩 · 한 번 · 미리보기 없음 · 입력 칸 포커스",
  [(await chips()).map(([n]) => n), (await callsOf("stage_agent_attachment", c0)).length, await overlay(), await ev(`document.activeElement === document.querySelector('${L} [data-flip-input]')`)],
  [["paste.png", "drop.ts", "convo.ts"], 1, 0, true]);

// ㉑c 파일 타일 짐(로컬) — 대화 영역 · 입력 칸 어디에 놓아도 사본 칩(복사 한 번)
const FS = (p) => `(() => { const dt = new DataTransfer(); dt.setData('application/x-aynx-files', ${JSON.stringify(JSON.stringify({ backendKey: "local", paths: [p] }))}); return dt; })()`;
c0 = await callCount();
await dropOn(CONVO, FS("C:\\src\\proj\\notes-fs.md"), true);
await sleep(100);
check("㉑c 파일 짐 — 미리보기 문구 '첨부'", await dropLabelText(), "AI 입력창에 파일 첨부");
await dropOn(CONVO, FS("C:\\src\\proj\\notes-fs.md"));
await dropOn(`${L} [data-flip-composer]`, FS("C:\\src\\proj\\box-fs.md"));
await waitFor(`[...document.querySelectorAll('${L} [data-flip-attachment]')].length === 5 && !document.querySelector('${L} [data-flip-attachment].staging')`, 4000);
await sleep(300);
check("㉑c 파일 짐 → 칩 둘 · local_copy 둘 · 미리보기 없음",
  [(await chips()).map(([n]) => n).slice(3), (await callsOf("local_copy", c0)).length, await overlay()],
  [["notes-fs.md", "box-fs.md"], 2, 0]);
await quietShot("chat-tile-attach-drop.png");
// 뒤 절(㉒)은 칩 둘에서 시작한다
for (let i = 0; i < 3; i++) await ev(`[...document.querySelectorAll('${L} [data-flip-attachment-remove]')].pop()?.click()`);
await sleep(200);
check("㉑c 정리 — 칩 둘로", (await chips()).map(([n]) => n), ["paste.png", "drop.ts"]);

// ㉒ 판 거절 · 첨부 판정 → 오류 줄 문구
await ev(`(window.__ctSendFail = '[server-outdated] 세션 서버가 이전 판이라 채팅 타일에 파일을 붙일 수 없습니다', 1)`);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "옛 서버" });
await key("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-error]')`, 3000);
check("㉒ [server-outdated] → 오류 줄(다시 시작 안내) · 말풍선 실패", [await ev(`document.querySelector('${L} [data-chat-tile-error]')?.textContent.trim()`),
  await ev(`[...document.querySelectorAll('${L} [data-item="user"]')].pop()?.textContent.includes('보내지 못했습니다') ?? false`)],
  ["세션 서버가 이전 판입니다 — 설정 › 세션 서버에서 [다시 시작] 하세요", true]);
await quietShot("chat-tile-attach-outdated.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-error] .banner-x')`);
await ev(`(window.__ctSendFail = '[file-outside] attachment is outside the attachment folder', 1)`);
await pickFiles(["x.ts"]);
await waitFor(`[...document.querySelectorAll('${L} [data-flip-attachment]')].length === 1 && !document.querySelector('${L} [data-flip-attachment].staging')`, 4000);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await key("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-error]')`, 3000);
check("㉒ [file-outside] → 첨부 실패 문구", await ev(`document.querySelector('${L} [data-chat-tile-error]')?.textContent.trim()`), "붙인 파일을 보내지 못했습니다 — 다시 붙여 보세요.");
await clickAt(`document.querySelector('${L} [data-chat-tile-error] .banner-x')`);
await ev(`(window.__ctSendFail = null, 1)`);

// ㉓ 숨은 탭의 점 · 배너
const tabDot = () => ev(`document.querySelector('[data-tab="${TABD}"] [data-agent-dot]')?.dataset.agentDot ?? null`);
const banner = () => evj(`JSON.stringify([...document.querySelectorAll('[data-agent-banner][data-pane="${PANED}"]')].map((b) => b.dataset.kind))`);
await ev(`(async () => { const w = await ${W}; const s = await ${importApp("lib/session.ts")}; w.openTab(s.newTab()); })()`);
await sleep(800);
const OTHER = await ev(`(async () => (await ${W}).activeTabId())()`);
// ㉓ 는 메신저 채널을 끈 채 — ㉔ 첫 장면(꺼져 있으면 0)
const messengerSet = (body) => ev(`(async () => { const s = await ${SET}; ${body}; return true; })()`);
await messengerSet(`for (const c of ['discord', 'slack', 'telegram']) s.setMessengerChannel(c, false)`);
const c5 = await callCount();
check("㉓ 빈 탭을 본다", OTHER !== TABD, true);
await emit({ t: "turnStarted", turn: "d5" }, CHD);
await sleep(300);
check("㉓ turnStarted → 그 탭 점 running", await tabDot(), "running");
await emit({ t: "permission", requestId: "dp1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash", input: { command: "ls" } }, CHD);
await waitFor(`!!document.querySelector('[data-agent-banner][data-pane="${PANED}"]')`, 3000);
check("㉓ permission → 점 permission · 권한 배너(paneId)", [await tabDot(), await banner()], ["permission", ["permission"]]);
await quietShot("chat-tile-tab-permission.png");
await emit({ t: "permissionResolved", requestId: "dp1", decision: "allow", by: "human" }, CHD);
await waitFor(`!document.querySelector('[data-agent-banner][data-pane="${PANED}"]')`, 3000);
check("㉓ permissionResolved → 배너 풀림 · 점 running", [await banner(), await tabDot()], [[], "running"]);
await emit({ t: "turnEnded", turn: "d5", outcome: "ok", message: null }, CHD);
await waitFor(`!!document.querySelector('[data-agent-banner][data-pane="${PANED}"]')`, 3000);
check("㉓ turnEnded ok → 점 finished · 끝남 배너", [await tabDot(), await banner()], ["finished", ["stop"]]);
await quietShot("chat-tile-tab-finished.png");
await ev(`(async () => (await ${W}).pickTab(${JSON.stringify(TABD)}))()`);
await waitFor(`!document.querySelector('[data-agent-banner][data-pane="${PANED}"]')`, 3000);
check("㉓ 그 탭을 보면 점 · 배너 풀림", [await tabDot(), await banner()], [null, []]);
await ev(`(async () => (await ${W}).pickTab(${JSON.stringify(OTHER)}))()`);
await sleep(300);
await emit({ t: "turnStarted", turn: "d6" }, CHD);
await emit({ t: "turnEnded", turn: "d6", outcome: "interrupted", message: null }, CHD);
await sleep(600);
check("㉓ 끊긴 턴 → 배너 없음 · 점 없음", [await banner(), await tabDot()], [[], null]);
await emit({ t: "turnStarted", turn: "d7" }, CHD);
await emit({ t: "turnEnded", turn: "d7", outcome: "error", message: "boom" }, CHD);
await waitFor(`!!document.querySelector('[data-agent-banner][data-pane="${PANED}"]')`, 3000);
check("㉓ 실패한 턴 → 실패 배너", await banner(), ["failed"]);
await ev(`(async () => (await ${W}).pickTab(${JSON.stringify(TABD)}))()`);
await waitFor(`!document.querySelector('[data-agent-banner][data-pane="${PANED}"]')`, 3000);

// ㉔ 메신저 — 터미널 타일과 같은 분업(`app/chat-tile-notify` → `messengerAgent`). 보내기 몸은 스텁이 받는다(실제 전송 · 대화 발췌는 Rust)
// 봇 이름표(`messenger_bot_label`)는 알림 판정과 무관하게 신호마다 간다(다리는 봇을 연결한 채널에서 늘 켜짐) — 보내기 꼴에서는 뺀다
const messengerCalls = (from) => evj(`JSON.stringify(window.__calls.slice(${from}).filter(([c]) => c.startsWith('messenger_') && c !== 'messenger_bot_label'))`);
const labelCalls = (from) => evj(`JSON.stringify(window.__calls.slice(${from}).filter(([c]) => c === 'messenger_bot_label').map(([, a]) => a.stream))`);
check("㉔ 채널을 끄면 점 · 배너 사이 messenger_ 보내기 0", await messengerCalls(c5), []);
await messengerSet(`for (const c of ['discord', 'slack', 'telegram']) s.setMessengerChannel(c, true); s.setMessengerWhen('always')`);
/** 보낸 것의 꼴 — 몸(글자)은 등급 · 종류만 본다 */
const sentShape = async (from) => (await messengerCalls(from)).map(([c, a]) => c === "messenger_send" ? [c, a.stream === CHD, a.kind, a.message?.grade] : [c, a.stream === CHD]);
const waitMessenger = (from, n) => waitFor(`window.__calls.slice(${from}).filter(([c]) => c.startsWith('messenger_') && c !== 'messenger_bot_label').length >= ${n}`, 3000);
let c6 = await callCount();
await emit({ t: "turnStarted", turn: "m1" }, CHD);
await emit({ t: "permission", requestId: "mp1", kind: "command", title: "Bash", detail: "ls", toolName: "Bash", input: { command: "ls" } }, CHD);
await waitMessenger(c6, 1);
await emit({ t: "permissionResolved", requestId: "mp1", decision: "allow", by: "human" }, CHD);
await ev(`(window.__skew += 61000, 1)`);
await emit({ t: "turnEnded", turn: "m1", outcome: "ok", message: null }, CHD);
await waitMessenger(c6, 2);
await sleep(300);
check("㉔ 채널 켬 · 늘 보냄 → 권한 · 끝남이 한 통씩(스트림 = 채팅 id · 와이어 kind · 등급)", await sentShape(c6),
  [["messenger_send", true, "permission", "action"], ["messenger_send", true, "stop", "done"]]);
c6 = await callCount();
await emit({ t: "turnStarted", turn: "m2" }, CHD);
// 30초 묶음은 넘기고 1분은 못 넘긴다
await ev(`(window.__skew += 31000, 1)`);
await emit({ t: "turnEnded", turn: "m2", outcome: "ok", message: null }, CHD);
await sleep(600);
check("㉔ 1분 미만 턴(31초) → 보내지 않는다", await sentShape(c6), []);
c6 = await callCount();
await emit({ t: "turnStarted", turn: "m3" }, CHD);
await ev(`(window.__skew += 61000, 1)`);
await emit({ t: "turnEnded", turn: "m3", outcome: "error", message: "boom" }, CHD);
await waitMessenger(c6, 1);
await sleep(300);
check("㉔ 실패한 턴 → 와이어 kind stop · 등급 failed", await sentShape(c6), [["messenger_send", true, "stop", "failed"]]);
c6 = await callCount();
await emit({ t: "turnStarted", turn: "m4" }, CHD);
await ev(`(window.__skew += 61000, 1)`);
await emit({ t: "turnEnded", turn: "m4", outcome: "ok", message: null }, CHD);
await waitMessenger(c6, 1);
await sleep(300);
check("㉔ 봇 이름표는 스위치 없이 늘 · 그 채팅 id 로 → 끝남 한 통", [(await labelCalls(c6)).every((s) => s === CHD) && (await labelCalls(c6)).length > 0, await sentShape(c6)],
  [true, [["messenger_send", true, "stop", "done"]]]);
// ㉔ 걸린 시간 — 백그라운드 에이전트가 남아 미룬 턴 → CLI 가 연 짧은 알림 턴의 끝은 처음 턴부터 잰다(1분 규칙을 넘는다)
const DG = { id: "dg1", item: "call_dg1", kind: "agent", background: true, status: "running", description: "ping", activity: null, tools: null, ms: null };
c6 = await callCount();
await emit({ t: "turnStarted", turn: "m5" }, CHD);
await emit({ t: "task", task: DG }, CHD);
await emit({ t: "backgroundTasks", tasks: [{ id: "dg1", kind: "agent", description: "ping" }] }, CHD);
await emit({ t: "turnEnded", turn: "m5", outcome: "ok", message: null }, CHD);
await sleep(600);
check("㉔ 에이전트가 남은 턴 끝 → 보내지 않는다(미룸)", await sentShape(c6), []);
await ev(`(window.__skew += 61000, 1)`);
await emit({ t: "task", task: { ...DG, status: "completed", ms: 60_000 } }, CHD);
await emit({ t: "backgroundTasks", tasks: [] }, CHD);
await emit({ t: "turnStarted", turn: "m6" }, CHD);
await emit({ t: "taskTurn", tasks: [{ kind: "agent", status: "completed", description: "ping" }] }, CHD);
await emit({ t: "turnEnded", turn: "m6", outcome: "ok", message: null }, CHD);
await waitMessenger(c6, 1);
await sleep(300);
check("㉔ 알림 턴 끝 → 한 통 · 둘째 줄의 시간은 처음 턴부터(1분 넘음)", [await sentShape(c6),
  /^1분/.test((await callsOf("messenger_send", c6))[0]?.message?.second ?? "")], [[["messenger_send", true, "stop", "done"]], true]);
await messengerSet(`s.setMessengerWhen('away')`);
// 하네스가 만든 탭 정리 — 채팅 잎은 쉬는 중이라 묻지 않고 닫힌다
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(TABD)}, ${JSON.stringify(PANED)}); })()`);
await sleep(500);
check("D 채팅 잎 닫힘 = chat_tile_close", [(await callsOf("chat_tile_close")).some((a) => a.chat === CHD), await ev(`!document.querySelector('${L}')`)], [true, true]);
check("A 예외 0", errors.slice(), []);
// ㉕ 사이드 채팅 독 — 그 대화를 채팅 타일이 쥐면 서버가 거절하고 독 오류 줄이 그 문구다
await bootPage({ remote: false, width: 1280, height: 860, sc: true });
errors.length = 0;
const CHATS = importApp("app/side-chats.svelte.ts");
const CDOCK = importApp("app/chat-dock.svelte.ts");
await ev(`(async () => { (await ${CHATS}).selectSideChat('sc-1'); (await ${CDOCK}).openChatDockAt('chat'); })()`);
await waitFor(`!!document.querySelector('[data-side-chat-error]')`, 6000);
check("㉕ side_chat_open [conversation-in-chat-tile] → 독 오류 줄 문구",
  [await ev(`document.querySelector('[data-side-chat-error] .error-text')?.textContent.trim() ?? null`), [...new Set((await callsOf("side_chat_open")).map((a) => JSON.stringify(a.mode)))]],
  ["이 대화는 채팅 타일에 열려 있습니다 — 그 타일을 닫은 뒤 다시 해 보세요", [JSON.stringify({ kind: "resume", conv: CONV })]]);
await sleep(1500);
// 거절은 곧바로 와도 독이 open 을 되풀이하지 않는다
check("㉕ 거절이 이어져도 side_chat_open 한 번", (await callsOf("side_chat_open")).length, 1);
await shot("side-chat-in-chat-tile.png");
check("㉕ 예외 0", errors.slice(), []);

done();
